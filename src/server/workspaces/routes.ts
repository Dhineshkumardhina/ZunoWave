import crypto from 'crypto';
import { Router, type Response } from 'express';
import {
  InvitationStatus,
  MembershipStatus,
  Prisma,
  ProjectStatus,
  WorkspaceType,
} from '@prisma/client';
import { z } from 'zod';
import { prisma, withTenantDb } from '../db/prisma.ts';
import { type AuthenticatedRequest, requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { assertWorkspaceEntitlement } from '../billing/entitlementService.ts';
import { HttpError } from '../http/errors.ts';
import {
  PERMISSIONS,
  ROLE_KEYS,
  ensureSystemRbac,
  getAdminRoleForWorkspaceType,
  getOwnerRoleForWorkspaceType,
  isOwnerRole,
  isRoleAllowedInWorkspace,
} from '../authz/permissions.ts';

import {
  buildPaginationMeta,
  paginationQuerySchema,
} from '../http/validate.ts';

const uuidSchema = z.string().uuid();

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens.'),
  type: z.nativeEnum(WorkspaceType),
  goal: z.string().trim().max(300).optional(),
});

const createInvitationSchema = z.object({
  email: z.string().trim().email().max(320),
  roleKey: z.string().trim().min(2).max(64),
  scopedClientLabel: z.string().trim().min(1).max(160).optional(),
  expiresInHours: z.number().int().min(1).max(168).default(72),
});

const acceptInvitationSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

const updateMemberRoleSchema = z.object({
  roleKey: z.string().trim().min(2).max(64),
  scopedClientLabel: z.string().trim().min(1).max(160).nullable().optional(),
});

const transferOwnershipSchema = z.object({
  targetUserId: z.string().uuid(),
  confirmWorkspaceSlug: z.string().trim().min(1),
});

const createProjectSchema = z.object({
  title: z.string().trim().min(1).max(200),
  format: z.string().trim().min(1).max(80).default('Product Video'),
  category: z.string().trim().min(1).max(80).default('Product Ad'),
  language: z.string().trim().min(1).max(64).default('English'),
  platform: z.string().trim().min(1).max(80).default('YouTube 16:9'),
  ratio: z.string().trim().min(1).max(16).default('16:9'),
  brief: z.string().trim().max(4000).optional(),
  clientLabel: z.string().trim().max(160).optional(),
});

const updateProjectSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  status: z.nativeEnum(ProjectStatus).optional(),
  progress: z.number().int().min(0).max(100).optional(),
  brief: z.string().trim().max(4000).optional(),
});

async function recordAuditLog(
  tx: Prisma.TransactionClient,
  params: {
    workspaceId: string;
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    ipAddress?: string | null;
    metadata?: Prisma.InputJsonValue;
  }
): Promise<void> {
  await tx.auditLog.create({
    data: {
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId ?? null,
      ipAddress: params.ipAddress ?? null,
      metadata: params.metadata ?? {},
    },
  });
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function createWorkspacesRouter(): Router {
  const router = Router();

  // 1. List workspaces for authenticated user (strictly membership-derived)
  router.get('/', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const memberships = await prisma.workspaceMembership.findMany({
      where: {
        userId: req.authUser!.id,
        status: MembershipStatus.ACTIVE,
        workspace: { deletedAt: null },
      },
      include: {
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
            type: true,
            goal: true,
            ownerId: true,
            createdAt: true,
          },
        },
        role: {
          select: {
            key: true,
            name: true,
            permissions: {
              select: { permission: { select: { key: true } } },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    res.json({
      workspaces: memberships.map((m) => ({
        ...m.workspace,
        roleKey: m.role.key,
        roleName: m.role.name,
        scopedClientLabel: m.scopedClientLabel,
        permissions: m.role.permissions.map((rp) => rp.permission.key),
      })),
    });
  });

  // 2. Create workspace (PERSONAL, BUSINESS, AGENCY)
  router.post('/', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = createWorkspaceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid workspace payload.' });
      return;
    }

    const { name, slug, type, goal } = parsed.data;
    const roleIds = await ensureSystemRbac(prisma);
    const ownerRoleKey = getOwnerRoleForWorkspaceType(type);
    const ownerRoleId = roleIds.get(ownerRoleKey);

    if (!ownerRoleId) {
      res.status(500).json({ error: 'Workspace role catalog is unavailable.' });
      return;
    }

    try {
      const workspace = await prisma.$transaction(async (tx) => {
        const ws = await tx.workspace.create({
          data: {
            name,
            slug,
            type,
            goal,
            ownerId: req.authUser!.id,
            requireHumanApproval: type !== WorkspaceType.PERSONAL,
          },
        });

        await tx.workspaceMembership.create({
          data: {
            workspaceId: ws.id,
            userId: req.authUser!.id,
            roleId: ownerRoleId,
            status: MembershipStatus.ACTIVE,
          },
        });

        if (req.authSession?.id) {
          await tx.session.update({
            where: { id: req.authSession.id },
            data: { activeWorkspaceId: ws.id },
          });
        }

        await recordAuditLog(tx, {
          workspaceId: ws.id,
          actorUserId: req.authUser!.id,
          action: 'workspace.created',
          resourceType: 'Workspace',
          resourceId: ws.id,
          ipAddress: req.ip,
          metadata: { type, slug },
        });

        return ws;
      });

      res.status(201).json({
        workspace: {
          id: workspace.id,
          name: workspace.name,
          slug: workspace.slug,
          type: workspace.type,
          ownerId: workspace.ownerId,
          roleKey: ownerRoleKey,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        res.status(409).json({ error: 'A workspace with this slug already exists.' });
        return;
      }
      res.status(500).json({ error: 'Failed to create workspace.' });
    }
  });

  // 3. Accept workspace invitation (verified against authenticated user's email & expiry)
  router.post(
    '/invitations/accept',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = acceptInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid invitation token.' });
        return;
      }

      const tokenHash = hashToken(parsed.data.token);
      const invitation = await prisma.workspaceInvitation.findUnique({
        where: { tokenHash },
        include: {
          workspace: { select: { id: true, name: true, slug: true, type: true, deletedAt: true } },
          role: { select: { id: true, key: true } },
        },
      });

      if (!invitation || invitation.workspace.deletedAt !== null) {
        res.status(404).json({ error: 'Invitation not found.' });
        return;
      }

      if (invitation.status !== InvitationStatus.PENDING) {
        res.status(410).json({ error: 'Invitation is no longer valid.' });
        return;
      }

      if (invitation.expiresAt <= new Date()) {
        await prisma.workspaceInvitation.update({
          where: { id: invitation.id },
          data: { status: InvitationStatus.EXPIRED },
        });
        res.status(410).json({ error: 'Invitation has expired.' });
        return;
      }

      // Prevent invitation hijacking: only the invited email may accept
      if (invitation.email.toLowerCase() !== req.authUser!.email.toLowerCase()) {
        res.status(403).json({ error: 'This invitation was issued to a different email address.' });
        return;
      }

      const result = await prisma.$transaction(async (tx) => {
        const membership = await tx.workspaceMembership.upsert({
          where: {
            workspaceId_userId: {
              workspaceId: invitation.workspaceId,
              userId: req.authUser!.id,
            },
          },
          update: {
            roleId: invitation.roleId,
            status: MembershipStatus.ACTIVE,
            scopedClientLabel: invitation.scopedClientLabel,
          },
          create: {
            workspaceId: invitation.workspaceId,
            userId: req.authUser!.id,
            roleId: invitation.roleId,
            status: MembershipStatus.ACTIVE,
            scopedClientLabel: invitation.scopedClientLabel,
          },
        });

        await tx.workspaceInvitation.update({
          where: { id: invitation.id },
          data: {
            status: InvitationStatus.ACCEPTED,
            acceptedAt: new Date(),
          },
        });

        await recordAuditLog(tx, {
          workspaceId: invitation.workspaceId,
          actorUserId: req.authUser!.id,
          action: 'invitation.accepted',
          resourceType: 'WorkspaceMembership',
          resourceId: membership.id,
          ipAddress: req.ip,
          metadata: { roleKey: invitation.role.key },
        });

        return membership;
      });

      res.status(200).json({
        membership: {
          id: result.id,
          workspaceId: invitation.workspaceId,
          roleKey: invitation.role.key,
          scopedClientLabel: result.scopedClientLabel,
        },
      });
    }
  );

  // 4. Switch active workspace (strictly verified membership)
  router.post(
    '/:workspaceId/switch',
    requireAuth,
    requireWorkspaceContext,
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      await prisma.$transaction(async (tx) => {
        if (req.authSession?.id) {
          await tx.session.update({
            where: { id: req.authSession.id },
            data: { activeWorkspaceId: ctx.workspaceId },
          });
        }
        await recordAuditLog(tx, {
          workspaceId: ctx.workspaceId,
          actorUserId: req.authUser!.id,
          action: 'workspace.switched',
          resourceType: 'Workspace',
          resourceId: ctx.workspaceId,
          ipAddress: req.ip,
        });
      });

      res.json({
        activeWorkspaceId: ctx.workspaceId,
        workspaceType: ctx.workspaceType,
        roleKey: ctx.roleKey,
      });
    }
  );

  // 5. List workspace members (RLS-scoped)
  router.get(
    '/:workspaceId/members',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.MEMBERS_READ),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const members = await withTenantDb(ctx.workspaceId, (tx) =>
        tx.workspaceMembership.findMany({
          include: {
            user: { select: { id: true, email: true, name: true, status: true } },
            role: { select: { key: true, name: true } },
          },
          orderBy: { createdAt: 'asc' },
        })
      );

      res.json({
        members: members.map((m) => ({
          id: m.id,
          userId: m.userId,
          email: m.user.email,
          name: m.user.name,
          roleKey: m.role.key,
          roleName: m.role.name,
          status: m.status,
          scopedClientLabel: m.scopedClientLabel,
        })),
      });
    }
  );

  // 6. Invite member to workspace
  router.post(
    '/:workspaceId/invitations',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.MEMBERS_INVITE),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      if (ctx.workspaceType === WorkspaceType.PERSONAL) {
        res.status(400).json({ error: 'Personal workspaces do not support additional members.' });
        return;
      }

      const parsed = createInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid invitation payload.' });
        return;
      }

      const { email, roleKey, scopedClientLabel, expiresInHours } = parsed.data;
      if (!isRoleAllowedInWorkspace(ctx.workspaceType, roleKey)) {
        res.status(400).json({ error: 'Role is not allowed in this workspace type.' });
        return;
      }

      // Prevent privilege escalation: cannot invite directly as Owner/Agency Owner
      if (isOwnerRole(roleKey)) {
        res.status(403).json({
          error: 'Cannot invite directly as Owner. Use ownership transfer instead.',
        });
        return;
      }

      if (roleKey === ROLE_KEYS.CLIENT && !scopedClientLabel) {
        res.status(400).json({ error: 'Client invitations require a scopedClientLabel.' });
        return;
      }

      const roleIds = await ensureSystemRbac(prisma);
      const targetRoleId = roleIds.get(roleKey);
      if (!targetRoleId) {
        res.status(400).json({ error: 'Unknown role.' });
        return;
      }

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000);

      const invitation = await withTenantDb(ctx.workspaceId, async (tx) => {
        const created = await tx.workspaceInvitation.create({
          data: {
            workspaceId: ctx.workspaceId,
            email: email.toLowerCase(),
            roleId: targetRoleId,
            invitedByUserId: req.authUser!.id,
            tokenHash,
            scopedClientLabel: roleKey === ROLE_KEYS.CLIENT ? scopedClientLabel : null,
            expiresAt,
          },
        });

        await recordAuditLog(tx, {
          workspaceId: ctx.workspaceId,
          actorUserId: req.authUser!.id,
          action: 'invitation.created',
          resourceType: 'WorkspaceInvitation',
          resourceId: created.id,
          ipAddress: req.ip,
          metadata: { email: created.email, roleKey },
        });

        return created;
      });

      res.status(201).json({
        invitation: {
          id: invitation.id,
          email: invitation.email,
          roleKey,
          scopedClientLabel: invitation.scopedClientLabel,
          expiresAt: invitation.expiresAt.toISOString(),
          // Token returned only in non-production for test/local delivery; prod sends via email only
          ...(process.env.NODE_ENV !== 'production' ? { token: rawToken } : {}),
        },
      });
    }
  );

  // 7. Update member role (with privilege escalation safeguards)
  router.patch(
    '/:workspaceId/members/:memberId/role',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.MEMBERS_UPDATE_ROLE),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const memberIdParsed = uuidSchema.safeParse(req.params.memberId);
      if (!memberIdParsed.success) {
        res.status(400).json({ error: 'Invalid member identifier.' });
        return;
      }

      const parsed = updateMemberRoleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid role update payload.' });
        return;
      }

      const { roleKey, scopedClientLabel } = parsed.data;
      if (!isRoleAllowedInWorkspace(ctx.workspaceType, roleKey)) {
        res.status(400).json({ error: 'Role is not allowed in this workspace type.' });
        return;
      }
      if (isOwnerRole(roleKey)) {
        res.status(403).json({
          error: 'Owner role can only be assigned through workspace ownership transfer.',
        });
        return;
      }
      if (roleKey === ROLE_KEYS.CLIENT && !scopedClientLabel) {
        res.status(400).json({ error: 'Client role requires a scopedClientLabel.' });
        return;
      }

      const roleIds = await ensureSystemRbac(prisma);
      const nextRoleId = roleIds.get(roleKey);
      if (!nextRoleId) {
        res.status(400).json({ error: 'Unknown role.' });
        return;
      }

      const result = await withTenantDb(ctx.workspaceId, async (tx) => {
        const target = await tx.workspaceMembership.findUnique({
          where: { id: memberIdParsed.data },
          include: { role: { select: { key: true } } },
        });
        if (!target) {
          return { error: 'Member not found.', status: 404 as const };
        }
        if (target.userId === req.authUser!.id) {
          return { error: 'You cannot change your own role.', status: 403 as const };
        }
        if (isOwnerRole(target.role.key) || target.userId === ctx.ownerId) {
          return { error: 'Cannot modify the workspace owner role directly.', status: 403 as const };
        }

        const updated = await tx.workspaceMembership.update({
          where: { id: target.id },
          data: {
            roleId: nextRoleId,
            scopedClientLabel: roleKey === ROLE_KEYS.CLIENT ? scopedClientLabel : null,
          },
        });

        await recordAuditLog(tx, {
          workspaceId: ctx.workspaceId,
          actorUserId: req.authUser!.id,
          action: 'member.role_updated',
          resourceType: 'WorkspaceMembership',
          resourceId: updated.id,
          ipAddress: req.ip,
          metadata: { previousRole: target.role.key, nextRole: roleKey },
        });

        return { status: 200 as const, updated };
      });

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      res.json({
        member: {
          id: result.updated.id,
          roleKey,
          scopedClientLabel: result.updated.scopedClientLabel,
        },
      });
    }
  );

  // 8. Remove member (immediate access revocation)
  router.delete(
    '/:workspaceId/members/:memberId',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.MEMBERS_REMOVE),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const memberIdParsed = uuidSchema.safeParse(req.params.memberId);
      if (!memberIdParsed.success) {
        res.status(400).json({ error: 'Invalid member identifier.' });
        return;
      }

      const removed = await withTenantDb(ctx.workspaceId, async (tx) => {
        const target = await tx.workspaceMembership.findUnique({
          where: { id: memberIdParsed.data },
          include: { role: { select: { key: true } } },
        });
        if (!target) {
          return { error: 'Member not found.', status: 404 as const };
        }
        if (isOwnerRole(target.role.key) || target.userId === ctx.ownerId) {
          return {
            error: 'Transfer workspace ownership before removing the owner.',
            status: 403 as const,
          };
        }

        await tx.workspaceMembership.delete({ where: { id: target.id } });
        await recordAuditLog(tx, {
          workspaceId: ctx.workspaceId,
          actorUserId: req.authUser!.id,
          action: 'member.removed',
          resourceType: 'WorkspaceMembership',
          resourceId: target.id,
          ipAddress: req.ip,
          metadata: { removedUserId: target.userId, roleKey: target.role.key },
        });

        return { status: 200 as const, removedUserId: target.userId };
      });

      if ('error' in removed) {
        res.status(removed.status).json({ error: removed.error });
        return;
      }

      // Clear removed user's activeWorkspaceId on any live sessions
      await prisma.session.updateMany({
        where: { userId: removed.removedUserId, activeWorkspaceId: ctx.workspaceId },
        data: { activeWorkspaceId: null },
      });

      res.json({ ok: true, removedUserId: removed.removedUserId });
    }
  );

  // 9. Transfer workspace ownership (owner-only with slug confirmation & safeguards)
  router.post(
    '/:workspaceId/transfer-ownership',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.WORKSPACE_TRANSFER_OWNERSHIP),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      if (ctx.ownerId !== req.authUser!.id || !isOwnerRole(ctx.roleKey)) {
        res.status(403).json({ error: 'Only the current workspace owner may transfer ownership.' });
        return;
      }

      const parsed = transferOwnershipSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid ownership transfer payload.' });
        return;
      }

      const { targetUserId, confirmWorkspaceSlug } = parsed.data;
      if (confirmWorkspaceSlug !== ctx.workspaceSlug) {
        res.status(400).json({ error: 'Workspace slug confirmation does not match.' });
        return;
      }
      if (targetUserId === req.authUser!.id) {
        res.status(400).json({ error: 'Target user is already the workspace owner.' });
        return;
      }

      const roleIds = await ensureSystemRbac(prisma);
      const ownerRoleKey = getOwnerRoleForWorkspaceType(ctx.workspaceType);
      const adminRoleKey = getAdminRoleForWorkspaceType(ctx.workspaceType);
      const ownerRoleId = roleIds.get(ownerRoleKey)!;
      const adminRoleId = roleIds.get(adminRoleKey)!;

      const targetMembership = await prisma.workspaceMembership.findUnique({
        where: {
          workspaceId_userId: { workspaceId: ctx.workspaceId, userId: targetUserId },
        },
        include: { role: { select: { key: true } } },
      });

      if (!targetMembership || targetMembership.status !== MembershipStatus.ACTIVE) {
        res.status(404).json({ error: 'Target user must be an active member of this workspace.' });
        return;
      }
      if (
        targetMembership.role.key === ROLE_KEYS.CLIENT ||
        targetMembership.role.key === ROLE_KEYS.VIEWER
      ) {
        res.status(400).json({ error: 'Cannot transfer ownership to a Client or Viewer role.' });
        return;
      }

      await prisma.$transaction(async (tx) => {
        await tx.workspace.update({
          where: { id: ctx.workspaceId },
          data: { ownerId: targetUserId },
        });
        await tx.workspaceMembership.update({
          where: { id: targetMembership.id },
          data: { roleId: ownerRoleId, scopedClientLabel: null },
        });
        await tx.workspaceMembership.update({
          where: { id: ctx.membershipId },
          data: { roleId: adminRoleId },
        });
        await recordAuditLog(tx, {
          workspaceId: ctx.workspaceId,
          actorUserId: req.authUser!.id,
          action: 'workspace.ownership_transferred',
          resourceType: 'Workspace',
          resourceId: ctx.workspaceId,
          ipAddress: req.ip,
          metadata: { previousOwnerId: req.authUser!.id, newOwnerId: targetUserId },
        });
      });

      res.json({ ok: true, workspaceId: ctx.workspaceId, newOwnerId: targetUserId });
    }
  );

  // 10. Tenant-scoped Projects CRUD (enforced by BOTH RBAC and PostgreSQL RLS + client scope)
  router.get(
    '/:workspaceId/projects',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.PROJECTS_READ),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const pageParsed = paginationQuerySchema.safeParse(req.query);
      const { limit, offset } = pageParsed.success ? pageParsed.data : { limit: 25, offset: 0 };

      const statusParam =
        typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
      const statusFilter =
        statusParam && Object.values(ProjectStatus).includes(statusParam as ProjectStatus)
          ? (statusParam as ProjectStatus)
          : undefined;
      const searchParam =
        typeof req.query.search === 'string' && req.query.search.trim()
          ? req.query.search.trim()
          : undefined;

      const where: Prisma.ProjectWhereInput = {
        deletedAt: null,
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(searchParam
          ? { title: { contains: searchParam, mode: 'insensitive' } }
          : {}),
      };

      const [projects, total] = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        (tx) =>
          Promise.all([
            tx.project.findMany({
              where,
              orderBy: { updatedAt: 'desc' },
              take: limit,
              skip: offset,
            }),
            tx.project.count({ where }),
          ])
      );

      res.json({
        projects,
        pagination: buildPaginationMeta(total, limit, offset),
      });
    }
  );

  router.post(
    '/:workspaceId/projects',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.PROJECTS_CREATE),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const parsed = createProjectSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid project payload.' });
        return;
      }

      try {
        await assertWorkspaceEntitlement(ctx.workspaceId, { kind: 'CREATE_PROJECT' });
      } catch (err) {
        if (err instanceof HttpError) {
          res.status(err.status).json({ error: err.message, code: err.code });
          return;
        }
        throw err;
      }

      const project = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const created = await tx.project.create({
            data: {
              ...parsed.data,
              workspaceId: ctx.workspaceId,
              createdByUserId: req.authUser!.id,
            },
          });

          await recordAuditLog(tx, {
            workspaceId: ctx.workspaceId,
            actorUserId: req.authUser!.id,
            action: 'project.created',
            resourceType: 'Project',
            resourceId: created.id,
            ipAddress: req.ip,
            metadata: { title: created.title, clientLabel: created.clientLabel },
          });

          return created;
        }
      );

      res.status(201).json({ project });
    }
  );

  router.get(
    '/:workspaceId/projects/:projectId',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.PROJECTS_READ),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const projectId = uuidSchema.safeParse(req.params.projectId);
      if (!projectId.success) {
        res.status(400).json({ error: 'Invalid project identifier.' });
        return;
      }

      const project = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        (tx) =>
          tx.project.findFirst({
            where: { id: projectId.data, deletedAt: null },
          })
      );

      if (!project) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }

      res.json({ project });
    }
  );

  router.patch(
    '/:workspaceId/projects/:projectId',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const projectId = uuidSchema.safeParse(req.params.projectId);
      if (!projectId.success) {
        res.status(400).json({ error: 'Invalid project identifier.' });
        return;
      }

      const parsed = updateProjectSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid project update payload.' });
        return;
      }

      const updated = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const existing = await tx.project.findFirst({
            where: { id: projectId.data, deletedAt: null },
          });
          if (!existing) return null;

          const next = await tx.project.update({
            where: { id: existing.id },
            data: parsed.data,
          });

          await recordAuditLog(tx, {
            workspaceId: ctx.workspaceId,
            actorUserId: req.authUser!.id,
            action: 'project.updated',
            resourceType: 'Project',
            resourceId: next.id,
            ipAddress: req.ip,
          });

          return next;
        }
      );

      if (!updated) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }

      res.json({ project: updated });
    }
  );

  router.delete(
    '/:workspaceId/projects/:projectId',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.PROJECTS_DELETE),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const projectId = uuidSchema.safeParse(req.params.projectId);
      if (!projectId.success) {
        res.status(400).json({ error: 'Invalid project identifier.' });
        return;
      }

      const deleted = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const existing = await tx.project.findFirst({
            where: { id: projectId.data, deletedAt: null },
          });
          if (!existing) return null;

          await tx.project.update({
            where: { id: existing.id },
            data: { deletedAt: new Date() },
          });

          await recordAuditLog(tx, {
            workspaceId: ctx.workspaceId,
            actorUserId: req.authUser!.id,
            action: 'project.deleted',
            resourceType: 'Project',
            resourceId: existing.id,
            ipAddress: req.ip,
          });

          return existing.id;
        }
      );

      if (!deleted) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }

      res.json({ ok: true, deletedProjectId: deleted });
    }
  );

  // 11. Workspace-specific immutable Audit Logs (read-only)
  router.get(
    '/:workspaceId/audit-logs',
    requireAuth,
    requireWorkspaceContext,
    requirePermission(PERMISSIONS.AUDIT_READ),
    async (req: TenantAuthenticatedRequest, res: Response) => {
      const ctx = req.workspaceContext!;
      const logs = await withTenantDb(ctx.workspaceId, (tx) =>
        tx.auditLog.findMany({
          orderBy: { createdAt: 'desc' },
          take: 100,
        })
      );

      res.json({ auditLogs: logs });
    }
  );

  return router;
}
