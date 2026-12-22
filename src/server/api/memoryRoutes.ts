import { Router } from 'express';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { asyncHandler } from '../http/errors.ts';
import { uuidParamSchema, validateBody } from '../http/validate.ts';
import {
  MEMORY_SCOPES,
  type MemoryScope,
  deleteMemoryEntry,
  deleteProjectMemory,
  listMemoryEntries,
  purgeExpiredMemory,
  retrieveSafePromptContext,
  upsertMemoryEntry,
  upsertMemorySchema,
} from '../ai/memory/memoryService.ts';

export function createMemoryRouter(): Router {
  const router = Router({ mergeParams: true });

  router.use(requireAuth, requireWorkspaceContext);

  router.get(
    '/',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const rawScope = typeof req.query.scope === 'string' ? req.query.scope : undefined;
      const scope =
        rawScope && (MEMORY_SCOPES as readonly string[]).includes(rawScope)
          ? (rawScope as MemoryScope)
          : undefined;
      const projectId =
        typeof req.query.projectId === 'string'
          ? uuidParamSchema.parse(req.query.projectId)
          : undefined;

      const entries = await listMemoryEntries({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        scope,
        projectId,
      });
      res.json({ entries });
    })
  );

  router.get(
    '/context',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId =
        typeof req.query.projectId === 'string'
          ? uuidParamSchema.parse(req.query.projectId)
          : undefined;
      const context = await retrieveSafePromptContext({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        projectId,
      });
      res.json({ context });
    })
  );

  router.put(
    '/',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    validateBody(upsertMemorySchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const entry = await upsertMemoryEntry({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: req.body,
      });
      res.status(200).json({ entry });
    })
  );

  router.delete(
    '/projects/:projectId',
    requirePermission(PERMISSIONS.PROJECTS_DELETE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const result = await deleteProjectMemory({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        projectId,
      });
      res.json(result);
    })
  );

  router.delete(
    '/:memoryId',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const memoryId = uuidParamSchema.parse(req.params.memoryId);
      const hard = req.query.hard === 'true';
      const result = await deleteMemoryEntry({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        memoryId,
        hard,
      });
      res.json(result);
    })
  );

  router.post(
    '/purge-expired',
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await purgeExpiredMemory(
        req.workspaceContext!.workspaceId,
        req.authUser!.id
      );
      res.json(result);
    })
  );

  return router;
}
