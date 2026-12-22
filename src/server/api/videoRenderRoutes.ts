import { Router } from 'express';
import { ApprovalStatus } from '@prisma/client';
import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import { withTenantDb } from '../db/prisma.ts';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { HttpError, asyncHandler } from '../http/errors.ts';
import { assertWorkspaceEntitlement } from '../billing/entitlementService.ts';
import { uuidParamSchema, validateBody } from '../http/validate.ts';
import { defaultAiProvider } from '../ai/providers/geminiProvider.ts';
import { upsertMemoryEntry, listMemoryEntries } from '../ai/memory/memoryService.ts';
import { videoRenderRequestSchema } from '../media/ffmpegCommandBuilder.ts';
import {
  cancelVideoRenderJob,
  createVideoRenderJob,
  detectAssetScenesAndSilences,
  executeVideoRenderJob,
  probeAndThumbnailAsset,
  recoverVideoRenderJob,
} from '../media/videoRenderWorker.ts';

const timelineSaveSchema = z.object({
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:5']),
  resolution: z.enum(['480p', '720p', '1080p', '4K']),
  fps: z.number().int(),
  tracks: z.record(z.string(), z.unknown()),
});

const aiEditPlanRequestSchema = z.object({
  scriptSummary: z.string().trim().max(2000).default(''),
  clips: z
    .array(
      z.object({
        id: z.string().min(1).max(120),
        name: z.string().min(1).max(200),
        durationSec: z.number().min(0.1).max(3600).default(10),
        tag: z.string().max(64).default('Video'),
      })
    )
    .min(1)
    .max(30),
  allowFallback: z.boolean().default(true),
});

const aiEditPlanOutputSchema = z.object({
  usefulScenes: z.array(z.string()).min(1).max(8),
  removeSuggestions: z.array(z.string()).max(8),
  arrangementOrder: z.array(z.string()).min(1),
  brollRecommendations: z.array(z.string()).max(6),
  transitionSuggestions: z.array(
    z.object({
      clipId: z.string(),
      transition: z.enum(['none', 'fade']),
    })
  ),
  subtitleCues: z.array(z.string()).min(1).max(6),
});

const GEMINI_EDIT_PLAN_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    usefulScenes: { type: Type.ARRAY, items: { type: Type.STRING } },
    removeSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
    arrangementOrder: { type: Type.ARRAY, items: { type: Type.STRING } },
    brollRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
    transitionSuggestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          clipId: { type: Type.STRING },
          transition: { type: Type.STRING },
        },
        required: ['clipId', 'transition'],
      },
    },
    subtitleCues: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'usefulScenes',
    'removeSuggestions',
    'arrangementOrder',
    'brollRecommendations',
    'transitionSuggestions',
    'subtitleCues',
  ],
};

export function createVideoRenderRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);

  // Probe video metadata (duration, resolution, fps, audio stream) + generate thumbnail
  router.post(
    '/assets/:assetId/probe',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const assetId = uuidParamSchema.parse(req.params.assetId);
      const result = await probeAndThumbnailAsset({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        assetId,
      });
      res.json(result);
    })
  );

  // Detect scenes & silence cut intervals via Python + FFmpeg worker
  router.post(
    '/assets/:assetId/scenes',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const assetId = uuidParamSchema.parse(req.params.assetId);
      const analysis = await detectAssetScenesAndSilences(
        req.workspaceContext!.workspaceId,
        assetId
      );
      res.json(analysis);
    })
  );

  // List render jobs
  router.get(
    '/render-jobs',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobs = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.videoRenderJob.findMany({
          orderBy: { createdAt: 'desc' },
          take: 25,
        })
      );
      res.json({ jobs });
    })
  );

  // Get single render job
  router.get(
    '/render-jobs/:jobId',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobId = uuidParamSchema.parse(req.params.jobId);
      const job = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.videoRenderJob.findUnique({ where: { id: jobId } })
      );
      if (!job) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Render job not found.' } });
        return;
      }
      res.json({ job });
    })
  );

  // Create & optionally execute a render job
  router.post(
    '/render-jobs',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(videoRenderRequestSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const userId = req.authUser!.id;
      await assertWorkspaceEntitlement(workspaceId, {
        kind: 'RENDER_RESOLUTION',
        resolution: req.body.resolution,
      });
      const created = await createVideoRenderJob({
        workspaceId,
        userId,
        input: req.body,
      });

      const runSync = req.query.sync !== 'false';
      if (runSync && created.status === 'QUEUED') {
        const completed = await executeVideoRenderJob(workspaceId, userId, created.id);
        res.status(201).json({ job: completed });
        return;
      }

      res.status(201).json({ job: created });
    })
  );

  // Cancel render job
  router.post(
    '/render-jobs/:jobId/cancel',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobId = uuidParamSchema.parse(req.params.jobId);
      const job = await cancelVideoRenderJob(req.workspaceContext!.workspaceId, jobId);
      res.json({ job });
    })
  );

  // Recover / retry failed render job
  router.post(
    '/render-jobs/:jobId/recover',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobId = uuidParamSchema.parse(req.params.jobId);
      const job = await recoverVideoRenderJob(
        req.workspaceContext!.workspaceId,
        req.authUser!.id,
        jobId
      );
      res.json({ job });
    })
  );

  // Approve final rendered video (updates project ApprovalGate)
  router.post(
    '/render-jobs/:jobId/approve',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const userId = req.authUser!.id;
      const jobId = uuidParamSchema.parse(req.params.jobId);

      const job = await withTenantDb(workspaceId, async (tx) => {
        const existing = await tx.videoRenderJob.findUnique({ where: { id: jobId } });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Render job not found.');
        if (existing.status !== 'COMPLETED') {
          throw new HttpError(409, 'CONFLICT', 'Only completed render jobs can be approved.');
        }

        if (existing.projectId) {
          await tx.approvalGate.upsert({
            where: {
              workspaceId_projectId: { workspaceId, projectId: existing.projectId },
            },
            update: {
              status: ApprovalStatus.APPROVED,
              decidedById: userId,
              decidedAt: new Date(),
              decisionNote: `Final video approved (renderJob=${jobId})`,
            },
            create: {
              workspaceId,
              projectId: existing.projectId,
              status: ApprovalStatus.APPROVED,
              decidedById: userId,
              decidedAt: new Date(),
              decisionNote: `Final video approved (renderJob=${jobId})`,
            },
          });
        }

        await tx.auditLog.create({
          data: {
            workspaceId,
            actorUserId: userId,
            action: 'VIDEO_FINAL_APPROVED',
            resourceType: 'VideoRenderJob',
            resourceId: jobId,
            metadata: { outputAssetId: existing.outputAssetId },
          },
        });

        return existing;
      });

      res.json({ approved: true, job });
    })
  );

  // Save & restore Video Studio timeline session
  router.get(
    '/projects/:projectId/timeline',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const entries = await listMemoryEntries({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        scope: 'PROJECT_CONTEXT',
        projectId,
      });
      const timelineEntry = entries.find((e) => e.memoryKey === 'video-studio-timeline');
      res.json({ timeline: timelineEntry?.valueJson ?? null });
    })
  );

  router.put(
    '/projects/:projectId/timeline',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    validateBody(timelineSaveSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const entry = await upsertMemoryEntry({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: {
          scope: 'PROJECT_CONTEXT',
          projectId,
          memoryKey: 'video-studio-timeline',
          summary: `Video Studio timeline (${req.body.aspectRatio} @ ${req.body.resolution})`,
          valueJson: req.body,
          sensitivity: 'PUBLIC_INTERNAL',
          trustLevel: 'UNTRUSTED_USER_DATA',
        },
      });
      res.json({ saved: true, timelineId: entry.id });
    })
  );

  // Structured AI editing plan (never generates arbitrary shell commands)
  router.post(
    '/ai-edit-plan',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(aiEditPlanRequestSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof aiEditPlanRequestSchema>;
      if (defaultAiProvider.isConfigured()) {
        const aiRes = await defaultAiProvider.generateStructuredJson({
          modelTier: 'reasoning',
          systemInstruction:
            'You are ZunoWave AI Video Editor. Return ONLY structured editing suggestions. Never output shell or FFmpeg commands.',
          userPrompt: `Script Summary: ${body.scriptSummary || 'Product launch video'}\nClips: ${JSON.stringify(body.clips)}`,
          zodSchema: aiEditPlanOutputSchema,
          responseSchema: GEMINI_EDIT_PLAN_SCHEMA,
        });
        res.json({ plan: aiRes.data, executionMode: 'live-ai' });
        return;
      }

      if (!body.allowFallback) {
        throw new HttpError(503, 'AI_UNCONFIGURED', 'GEMINI_API_KEY is not configured.');
      }

      const plan = aiEditPlanOutputSchema.parse({
        usefulScenes: body.clips.map(
          (c) => `Keep ${c.name} (0.0s–${Math.min(c.durationSec, 4).toFixed(1)}s) for opening hook`
        ),
        removeSuggestions: ['Trim trailing dead-air silences (>0.5s) between scene cuts'],
        arrangementOrder: body.clips.map((c) => c.id),
        brollRecommendations: [
          'Overlay Studio_Desk_Dolly.mp4 on V2 B-Roll during narration bridge',
        ],
        transitionSuggestions: body.clips.map((c, idx) => ({
          clipId: c.id,
          transition: idx === 0 ? 'fade' : 'none',
        })),
        subtitleCues: [
          body.scriptSummary
            ? body.scriptSummary.slice(0, 72)
            : 'Seven specialized AI agents keep you in creative control.',
          'Export ready across 16:9, 9:16, 1:1, and 4:5.',
        ],
      });

      res.json({ plan, executionMode: 'deterministic-fallback' });
    })
  );

  return router;
}
