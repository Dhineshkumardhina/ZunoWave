import type { NextFunction, Response } from 'express';
import { MembershipStatus, WorkspaceType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db/prisma.ts';
import type { AuthenticatedRequest } from '../auth/middleware.ts';
import type { PermissionKey } from './permissions.ts';

const uuidSchema = z.string().uuid();

export interface WorkspaceContext {
  workspaceId: string;
  workspaceSlug: string;
  workspaceType: WorkspaceType;
  ownerId: string;
  membershipId: string;
  roleKey: string;
  permissions: Set<string>;
  scopedClientLabel: string | null;
}

export interface TenantAuthenticatedRequest extends AuthenticatedRequest {
  workspaceContext?: WorkspaceContext;
}

/**
 * Derives workspace access strictly from the authenticated user's verified
 * ACTIVE membership in PostgreSQL. Never trusts frontend workspace claims.
 * Returns 403 for non-members (avoiding workspace existence enumeration).
 */
export async function requireWorkspaceContext(
  req: TenantAuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const parsedId = uuidSchema.safeParse(req.params.workspaceId);
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid workspace identifier.' });
    return;
  }

  const membership = await prisma.workspaceMembership.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId: parsedId.data,
        userId: req.authUser.id,
      },
    },
    include: {
      workspace: {
        select: {
          id: true,
          slug: true,
          type: true,
          ownerId: true,
          deletedAt: true,
        },
      },
      role: {
        include: {
          permissions: {
            include: {
              permission: { select: { key: true } },
            },
          },
        },
      },
    },
  });

  if (
    !membership ||
    membership.status !== MembershipStatus.ACTIVE ||
    membership.workspace.deletedAt !== null
  ) {
    res.status(403).json({ error: 'Access to this workspace is denied.' });
    return;
  }

  req.workspaceContext = {
    workspaceId: membership.workspace.id,
    workspaceSlug: membership.workspace.slug,
    workspaceType: membership.workspace.type,
    ownerId: membership.workspace.ownerId,
    membershipId: membership.id,
    roleKey: membership.role.key,
    permissions: new Set(membership.role.permissions.map((rp) => rp.permission.key)),
    scopedClientLabel: membership.scopedClientLabel,
  };

  next();
}

/**
 * Centralized permission enforcement middleware.
 * Checks permissions loaded from the user's verified workspace role.
 */
export function requirePermission(permission: PermissionKey) {
  return (
    req: TenantAuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void => {
    const ctx = req.workspaceContext;
    if (!ctx) {
      res.status(403).json({ error: 'Workspace context is required.' });
      return;
    }
    if (!ctx.permissions.has(permission)) {
      res.status(403).json({ error: 'Insufficient permissions for this action.' });
      return;
    }
    next();
  };
}
