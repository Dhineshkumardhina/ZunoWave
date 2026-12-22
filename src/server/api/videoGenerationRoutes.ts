import { Router, type Request, type Response } from 'express';
import { requireFeatureEntitlement } from '../billing/entitlementService.ts';
import { prisma, withTenantDb } from '../db/prisma.ts';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { HttpError, asyncHandler } from '../http/errors.ts';
import { uuidParamSchema, validateBody } from '../http/validate.ts';
import { verifyVideoWebhookSignature } from '../video-generation/callbacks/webhookVerifier.ts';
import { VIDEO_MODEL_CATALOG } from '../video-generation/models/modelCatalog.ts';
import {
  createVideoGenerationSchema,
  providerWebhookPayloadSchema,
} from '../video-generation/schemas/generationSchemas.ts';
import {
  cancelGenerationJob,
  pollAndFinalizeGenerationJob,
  submitVideoGeneration,
} from '../video-generation/services/videoGenerationService.ts';
import { z } from 'zod';
import {
  approveFinalAutomatedProduction,
  assembleAndRenderFinalProduction,
  assembleProductionSchema,
  authorizeAndGenerateScenes,
  authorizeProductionSchema,
  cancelAutomatedProduction,
  pauseAutomatedProduction,
  startAutomatedProduction,
  startProductionSchema,
} from '../video-generation/services/productionOrchestrator.ts';
import {
  breakdownScriptSchema,
  breakdownScriptToScenes,
  generateClipForScene,
  generateSceneClipSchema,
  reorderProjectScenes,
  reorderScenesSchema,
  replaceSceneAsset,
  replaceSceneAssetSchema,
  reviewSceneItem,
  reviewSceneSchema,
} from '../video-generation/services/sceneGenerationEngine.ts';

export function createVideoGenerationRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);
  router.use(requireFeatureEntitlement('allowAiVideo'));

  router.get(
    '/models',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (_req, res) => {
      res.json({
        models: Object.values(VIDEO_MODEL_CATALOG),
        liveCredentials: {
          runwayConfigured: Boolean(process.env.RUNWAY_API_KEY?.trim()),
          vertexVeoConfigured: Boolean(
            process.env.GOOGLE_CLOUD_PROJECT?.trim() &&
              process.env.GOOGLE_CLOUD_ACCESS_TOKEN?.trim()
          ),
        },
      });
    })
  );

  router.get(
    '/jobs',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobs = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.generationJob.findMany({
          orderBy: { createdAt: 'desc' },
          take: 25,
          include: { generatedAssets: true, costs: true, usages: true },
        })
      );
      res.json({ jobs });
    })
  );

  router.post(
    '/jobs',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(createVideoGenerationSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await submitVideoGeneration({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: req.body,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/jobs/:jobId/poll',
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobId = uuidParamSchema.parse(req.params.jobId);
      const job = await pollAndFinalizeGenerationJob(req.workspaceContext!.workspaceId, jobId);
      res.json({ job });
    })
  );

  router.post(
    '/jobs/:jobId/cancel',
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobId = uuidParamSchema.parse(req.params.jobId);
      const job = await cancelGenerationJob(req.workspaceContext!.workspaceId, jobId);
      res.json({ job });
    })
  );

  // Phase 5C: Scene Analysis, Breakdown, Clip Generation & Review
  router.get(
    '/projects/:projectId/scenes',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const scenes = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.videoSceneItem.findMany({
          where: { projectId },
          orderBy: { sceneNumber: 'asc' },
        })
      );
      res.json({ scenes });
    })
  );

  router.post(
    '/projects/:projectId/scenes/breakdown',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(breakdownScriptSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const scenes = await breakdownScriptToScenes({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        projectId,
        input: req.body,
      });
      res.status(201).json({ scenes });
    })
  );

  router.post(
    '/scenes/:sceneId/generate',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(generateSceneClipSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sceneId = uuidParamSchema.parse(req.params.sceneId);
      const result = await generateClipForScene({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        sceneId,
        input: req.body,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/scenes/:sceneId/review',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    validateBody(reviewSceneSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sceneId = uuidParamSchema.parse(req.params.sceneId);
      const scene = await reviewSceneItem({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        sceneId,
        decision: req.body.decision,
      });
      res.json({ scene });
    })
  );

  router.put(
    '/scenes/:sceneId/replace-asset',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(replaceSceneAssetSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sceneId = uuidParamSchema.parse(req.params.sceneId);
      const scene = await replaceSceneAsset({
        workspaceId: req.workspaceContext!.workspaceId,
        sceneId,
        mediaAssetId: req.body.mediaAssetId,
      });
      res.json({ scene });
    })
  );

  router.put(
    '/projects/:projectId/scenes/reorder',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    validateBody(reorderScenesSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const scenes = await reorderProjectScenes({
        workspaceId: req.workspaceContext!.workspaceId,
        projectId,
        orderedSceneIds: req.body.orderedSceneIds,
      });
      res.json({ scenes });
    })
  );

  // Phase 5D: 18-Step End-to-End Automated Production Orchestrator
  router.get(
    '/production-runs',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runs = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.automatedProductionRun.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
      );
      res.json({ runs });
    })
  );

  router.post(
    '/production-runs',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(startProductionSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const run = await startAutomatedProduction({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: req.body,
      });
      res.status(201).json({ run });
    })
  );

  router.post(
    '/production-runs/:runId/authorize',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(authorizeProductionSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await authorizeAndGenerateScenes({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        runId,
        input: req.body,
      });
      res.json({ run });
    })
  );

  router.post(
    '/production-runs/:runId/assemble',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(assembleProductionSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await assembleAndRenderFinalProduction({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        runId,
        input: req.body,
      });
      res.json({ run });
    })
  );

  router.post(
    '/production-runs/:runId/pause',
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await pauseAutomatedProduction(req.workspaceContext!.workspaceId, runId);
      res.json({ run });
    })
  );

  router.post(
    '/production-runs/:runId/cancel',
    requirePermission(PERMISSIONS.AI_RUN),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await cancelAutomatedProduction(req.workspaceContext!.workspaceId, runId);
      res.json({ run });
    })
  );

  router.post(
    '/production-runs/:runId/approve',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    validateBody(z.object({ decision: z.enum(['APPROVE', 'REJECT']) })),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const runId = uuidParamSchema.parse(req.params.runId);
      const run = await approveFinalAutomatedProduction({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        runId,
        decision: req.body.decision,
      });
      res.json({ run });
    })
  );

  return router;
}

export function createVideoGenerationWebhookHandler() {
  return asyncHandler(async (req: Request, res: Response) => {
    const providerKey = String(req.params.provider || '').toLowerCase();
    const rawBody = JSON.stringify(req.body ?? {});
    verifyVideoWebhookSignature({
      providerKey,
      rawBody,
      signatureHeader: req.header('x-zunowave-signature'),
      timestampHeader: req.header('x-zunowave-timestamp'),
    });

    const payload = providerWebhookPayloadSchema.parse(req.body);
    const job = await prisma.generationJob.findFirst({
      where: { providerJobId: payload.providerJobId },
      select: { id: true, workspaceId: true },
    });
    if (!job) {
      throw new HttpError(404, 'NOT_FOUND', 'Provider job ID not found.');
    }

    if (payload.status === 'FAILED') {
      await withTenantDb(job.workspaceId, async (tx) => {
        await tx.generationJob.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            errorCategory: 'PROVIDER_ERROR',
            errorMessage: payload.errorMessage ?? 'Provider webhook reported failure.',
            completedAt: new Date(),
          },
        });
        await tx.generationCost.updateMany({
          where: { jobId: job.id, status: 'RESERVED' },
          data: { status: 'REFUNDED' },
        });
      });
    }

    res.json({ received: true, jobId: job.id });
  });
}
