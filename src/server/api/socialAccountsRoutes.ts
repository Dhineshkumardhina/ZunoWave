import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { withTenantDb } from '../db/prisma.ts';
import { asyncHandler } from '../http/errors.ts';
import { validateBody } from '../http/validate.ts';
import { listAllSocialCapabilities } from '../publishing/adapters/platformAdapters.ts';
import {
  SOCIAL_PLATFORMS,
  type SocialPlatformKey,
} from '../publishing/adapters/socialProvider.ts';
import {
  checkSocialConnectionHealth,
  completeSocialOAuthCallback,
  disconnectSocialConnection,
  initiateSocialOAuth,
  refreshSocialConnection,
} from '../publishing/services/socialAccountService.ts';

const platformParamSchema = z.enum(SOCIAL_PLATFORMS);

const startOAuthSchema = z.object({
  redirectUri: z.string().url(),
});

const callbackOAuthSchema = z.object({
  state: z.string().min(8),
  code: z.string().min(2),
});

export function createSocialAccountsRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);

  router.get(
    '/platforms',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler(async (_req, res) => {
      res.json({ platforms: listAllSocialCapabilities() });
    })
  );

  router.get(
    '/connections',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const connections = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.socialAccountConnection.findMany({
          include: {
            socialAccount: true,
            capability: true,
            credential: {
              select: {
                accessExpiresAt: true,
                refreshExpiresAt: true,
                keyVersion: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        })
      );
      res.json({ connections });
    })
  );

  router.post(
    '/oauth/:platform/start',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(startOAuthSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const platform = platformParamSchema.parse(String(req.params.platform).toUpperCase());
      const body = req.body as z.infer<typeof startOAuthSchema>;
      const result = await initiateSocialOAuth({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        platform: platform as SocialPlatformKey,
        redirectUri: body.redirectUri,
      });
      res.json(result);
    })
  );

  router.post(
    '/oauth/:platform/callback',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(callbackOAuthSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const platform = platformParamSchema.parse(String(req.params.platform).toUpperCase());
      const body = req.body as z.infer<typeof callbackOAuthSchema>;
      const result = await completeSocialOAuthCallback({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        platform: platform as SocialPlatformKey,
        state: body.state,
        code: body.code,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/connections/:connectionId/refresh',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const updated = await refreshSocialConnection({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        connectionId: String(req.params.connectionId),
      });
      res.json({ connection: updated });
    })
  );

  router.post(
    '/connections/:connectionId/health',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const health = await checkSocialConnectionHealth({
        workspaceId: req.workspaceContext!.workspaceId,
        connectionId: String(req.params.connectionId),
      });
      res.json(health);
    })
  );

  router.post(
    '/connections/:connectionId/disconnect',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const updated = await disconnectSocialConnection({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        connectionId: String(req.params.connectionId),
      });
      res.json({ connection: updated });
    })
  );

  router.get(
    '/audit-events',
    requirePermission(PERMISSIONS.AUDIT_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const events = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.publishingAuditEvent.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      );
      res.json({ events });
    })
  );

  return router;
}
