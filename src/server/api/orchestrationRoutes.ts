import { Router } from 'express';
import { requireFeatureEntitlement } from '../billing/entitlementService.ts';
import { withTenantDb } from '../db/prisma.ts';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { asyncHandler } from '../http/errors.ts';
import { uuidParamSchema, validateBody } from '../http/validate.ts';
import { type ApiRateLimitOptions, createAiRateLimiter } from '../http/rateLimit.ts';
import type { AiProvider } from '../ai/providers/aiProvider.ts';
import { defaultAiProvider } from '../ai/providers/geminiProvider.ts';
import {
  cancelWorkflowRun,
  createWorkflowRun,
  createWorkflowRunSchema,
  enqueueWorkflowExecution,
  executeWorkflowRun,
  pauseWorkflowRun,
  resumeWorkflowRun,
  reviewWorkflowRun,
  reviewWorkflowSchema,
} from '../ai/agents/orchestrator.ts';
import { listSpecialistAgentsMetadata } from '../ai/agents/specialistAgents.ts';

export interface OrchestrationRoutesOptions {
  aiProvider?: AiProvider;
  aiRateLimit?: ApiRateLimitOptions;
}

export function createOrchestrationRouter(options: OrchestrationRoutesOptions = {}): Router {
  const router = Router({ mergeParams: true });
  const aiProvider = options.aiProvider ?? defaultAiProvider;
  const aiRateLimiter = createAiRateLimiter(options.aiRateLimit);

  router.use(requireAuth, requireWorkspaceContext);
  router.use(requireFeatureEntitlement('allowAgentExecution'));

  router.get(
    '/agents',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (_req, res) => {
      res.json({ agents: listSpecialistAgentsMetadata() });
    })
  );

  router.get(
    '/runs',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runs = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.agentWorkflowRun.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: { tasks: { orderBy: { stepOrder: 'asc' } } },
        })
      );
      res.json({ runs });
    })
  );

  router.get(
    '/runs/:runId',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.agentWorkflowRun.findUnique({
          where: { id: runId },
          include: { tasks: { orderBy: { stepOrder: 'asc' } } },
        })
      );
      if (!run) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Workflow run not found.' } });
        return;
      }
      res.json({ run });
    })
  );

  router.post(
    '/runs',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(createWorkflowRunSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const created = await createWorkflowRun({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: req.body,
      });

      if (req.body.autoStart) {
        const executed = await executeWorkflowRun({
          workspaceId: req.workspaceContext!.workspaceId,
          userId: req.authUser!.id,
          runId: created.id,
          provider: aiProvider,
          allowFallback: Boolean(req.body.allowFallback),
        });
        res.status(201).json({ run: executed });
        return;
      }

      res.status(201).json({ run: created });
    })
  );

  router.post(
    '/runs/:runId/execute',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await executeWorkflowRun({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        runId,
        provider: aiProvider,
        allowFallback: Boolean(req.body?.allowFallback),
      });
      res.json({ run });
    })
  );

  router.post(
    '/runs/:runId/pause',
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await pauseWorkflowRun(
        req.workspaceContext!.workspaceId,
        req.authUser!.id,
        runId
      );
      res.json({ run });
    })
  );

  router.post(
    '/runs/:runId/cancel',
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await cancelWorkflowRun(
        req.workspaceContext!.workspaceId,
        req.authUser!.id,
        runId
      );
      res.json({ run });
    })
  );

  router.post(
    '/runs/:runId/resume',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await resumeWorkflowRun({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        runId,
        provider: aiProvider,
        allowFallback: Boolean(req.body?.allowFallback),
      });
      res.json({ run });
    })
  );

  router.post(
    '/runs/:runId/enqueue',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const enqueued = await enqueueWorkflowExecution({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        runId,
        allowFallback: Boolean(req.body?.allowFallback),
      });
      res.status(202).json(enqueued);
    })
  );

  router.post(
    '/runs/:runId/review',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    validateBody(reviewWorkflowSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await reviewWorkflowRun({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        runId,
        decision: req.body.decision,
        note: req.body.note,
      });
      res.json({ run });
    })
  );

  return router;
}
