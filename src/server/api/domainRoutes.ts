import { Router } from 'express';
import { ApprovalStatus, AssetCategory } from '@prisma/client';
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
import {
  buildPaginationMeta,
  paginationQuerySchema,
  uuidParamSchema,
  validateBody,
} from '../http/validate.ts';
import { type ApiRateLimitOptions, createAiRateLimiter } from '../http/rateLimit.ts';
import type { AiProvider } from '../ai/providers/aiProvider.ts';
import { defaultAiProvider } from '../ai/providers/geminiProvider.ts';
import {
  aiResearchRequestSchema,
  aiScriptRequestSchema,
} from '../ai/schemas/aiSchemas.ts';
import { AiOrchestrationService } from '../ai/services/aiOrchestrationService.ts';

const createResearchFindingSchema = z.object({
  topic: z.string().trim().min(2).max(200),
  angle: z.string().trim().min(2).max(400),
  trendScore: z.string().trim().max(32).default('85/100'),
  relevance: z.string().trim().max(32).default('90%'),
  competition: z.enum(['Low', 'Medium', 'High']).default('Medium'),
  platform: z.string().trim().max(80).optional(),
  audience: z.string().trim().max(160).optional(),
  source: z.enum(['manual', 'gemini']).default('manual'),
});

const patchResearchFindingSchema = z.object({
  saved: z.boolean().optional(),
  topic: z.string().trim().min(2).max(200).optional(),
  angle: z.string().trim().min(2).max(400).optional(),
});

const createStrategySlotSchema = z.object({
  scheduledDate: z.string().trim().min(1).max(64),
  platform: z.enum(['YouTube', 'Reels', 'LinkedIn', 'TikTok']),
  title: z.string().trim().min(2).max(200),
  audience: z.string().trim().min(1).max(160),
  pillar: z.string().trim().max(160).optional(),
  campaign: z.string().trim().max(160).optional(),
});

const patchStrategySlotSchema = createStrategySlotSchema.partial();

const createScriptSceneSchema = z.object({
  indexLabel: z.string().trim().min(1).max(32).default('SCENE 01'),
  timeRange: z.string().trim().min(1).max(32).default('00:00–00:30'),
  title: z.string().trim().min(1).max(200),
  visualDirection: z.string().trim().min(1).max(2000),
  narration: z.string().trim().min(1).max(4000),
  dialogue: z.string().trim().max(2000).optional(),
  position: z.number().int().min(1).max(200).optional(),
});

const patchScriptSceneSchema = createScriptSceneSchema.partial();

const createAssetSchema = z.object({
  name: z.string().trim().min(1).max(200),
  category: z.nativeEnum(AssetCategory).default(AssetCategory.VIDEOS),
  folderName: z.string().trim().min(1).max(120).default('General'),
  mimeType: z.string().trim().min(3).max(120).default('video/mp4'),
  byteSize: z.number().int().min(0).max(5_000_000_000).default(0),
});

const addReviewCommentSchema = z.object({
  timecode: z.string().trim().min(1).max(32).default('00:00'),
  body: z.string().trim().min(1).max(2000),
});

const approvalDecisionSchema = z.object({
  status: z.enum([
    ApprovalStatus.APPROVED,
    ApprovalStatus.CHANGES_REQUESTED,
    ApprovalStatus.REJECTED,
  ]),
  decisionNote: z.string().trim().max(1000).optional(),
});

export interface DomainRoutesOptions {
  aiProvider?: AiProvider;
  aiRateLimit?: ApiRateLimitOptions;
  aiDailyLimit?: number;
}

export function createWorkspaceDomainRouter(options: DomainRoutesOptions = {}): Router {
  const router = Router({ mergeParams: true });
  const aiProvider = options.aiProvider ?? defaultAiProvider;
  const aiRateLimiter = createAiRateLimiter(options.aiRateLimit);
  const aiService = new AiOrchestrationService({
    provider: aiProvider,
    dailyLimitOverride: options.aiDailyLimit,
  });

  // Enforce authentication and verified workspace membership for every domain route
  router.use(requireAuth, requireWorkspaceContext);

  // =========================================================================
  // 1. RESEARCH API FOUNDATION
  // =========================================================================
  router.get(
    '/research/findings',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const { limit, offset } = paginationQuerySchema.parse(req.query);
      const savedOnly = req.query.saved === 'true';
      const ctx = req.workspaceContext!;

      const where = savedOnly ? { saved: true } : {};
      const [findings, total] = await withTenantDb(ctx.workspaceId, (tx) =>
        Promise.all([
          tx.researchFinding.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            take: limit,
            skip: offset,
          }),
          tx.researchFinding.count({ where }),
        ])
      );

      res.json({ findings, pagination: buildPaginationMeta(total, limit, offset) });
    })
  );

  router.post(
    '/research/findings',
    requirePermission(PERMISSIONS.PROJECTS_CREATE),
    validateBody(createResearchFindingSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const ctx = req.workspaceContext!;
      const finding = await withTenantDb(ctx.workspaceId, (tx) =>
        tx.researchFinding.create({
          data: {
            ...req.body,
            workspaceId: ctx.workspaceId,
            createdById: req.authUser!.id,
          },
        })
      );
      res.status(201).json({ finding });
    })
  );

  router.patch(
    '/research/findings/:findingId',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    validateBody(patchResearchFindingSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const findingId = uuidParamSchema.parse(req.params.findingId);
      const ctx = req.workspaceContext!;

      const finding = await withTenantDb(ctx.workspaceId, async (tx) => {
        const existing = await tx.researchFinding.findUnique({ where: { id: findingId } });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Research finding not found.');
        return tx.researchFinding.update({ where: { id: findingId }, data: req.body });
      });

      res.json({ finding });
    })
  );

  router.post(
    '/research/findings/:findingId/convert-to-strategy',
    requirePermission(PERMISSIONS.PROJECTS_CREATE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const findingId = uuidParamSchema.parse(req.params.findingId);
      const ctx = req.workspaceContext!;

      const result = await withTenantDb(ctx.workspaceId, async (tx) => {
        const finding = await tx.researchFinding.findUnique({ where: { id: findingId } });
        if (!finding) throw new HttpError(404, 'NOT_FOUND', 'Research finding not found.');

        const slot = await tx.strategySlot.create({
          data: {
            workspaceId: ctx.workspaceId,
            createdById: req.authUser!.id,
            scheduledDate: 'Upcoming',
            platform: finding.platform || 'YouTube',
            title: finding.topic,
            audience: finding.audience || 'Marketing Leads',
            pillar: 'Research Conversion',
          },
        });

        const updatedFinding = await tx.researchFinding.update({
          where: { id: findingId },
          data: { converted: true },
        });

        return { finding: updatedFinding, slot };
      });

      res.status(201).json(result);
    })
  );

  // =========================================================================
  // 2. STRATEGY API FOUNDATION
  // =========================================================================
  router.get(
    '/strategy/slots',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const { limit, offset } = paginationQuerySchema.parse(req.query);
      const platform = typeof req.query.platform === 'string' ? req.query.platform : undefined;
      const where = platform ? { platform } : {};
      const ctx = req.workspaceContext!;

      const [slots, total] = await withTenantDb(ctx.workspaceId, (tx) =>
        Promise.all([
          tx.strategySlot.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            take: limit,
            skip: offset,
          }),
          tx.strategySlot.count({ where }),
        ])
      );

      res.json({ slots, pagination: buildPaginationMeta(total, limit, offset) });
    })
  );

  router.post(
    '/strategy/slots',
    requirePermission(PERMISSIONS.PROJECTS_CREATE),
    validateBody(createStrategySlotSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const ctx = req.workspaceContext!;
      const slot = await withTenantDb(ctx.workspaceId, (tx) =>
        tx.strategySlot.create({
          data: {
            ...req.body,
            workspaceId: ctx.workspaceId,
            createdById: req.authUser!.id,
          },
        })
      );
      res.status(201).json({ slot });
    })
  );

  router.patch(
    '/strategy/slots/:slotId',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    validateBody(patchStrategySlotSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const slotId = uuidParamSchema.parse(req.params.slotId);
      const ctx = req.workspaceContext!;

      const slot = await withTenantDb(ctx.workspaceId, async (tx) => {
        const existing = await tx.strategySlot.findUnique({ where: { id: slotId } });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Strategy slot not found.');
        return tx.strategySlot.update({ where: { id: slotId }, data: req.body });
      });

      res.json({ slot });
    })
  );

  router.delete(
    '/strategy/slots/:slotId',
    requirePermission(PERMISSIONS.PROJECTS_DELETE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const slotId = uuidParamSchema.parse(req.params.slotId);
      const ctx = req.workspaceContext!;

      await withTenantDb(ctx.workspaceId, async (tx) => {
        const existing = await tx.strategySlot.findUnique({ where: { id: slotId } });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Strategy slot not found.');
        await tx.strategySlot.delete({ where: { id: slotId } });
      });

      res.json({ ok: true, deletedSlotId: slotId });
    })
  );

  // =========================================================================
  // 3. SCRIPT API FOUNDATION
  // =========================================================================
  router.get(
    '/projects/:projectId/scripts/scenes',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const ctx = req.workspaceContext!;

      const scenes = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const proj = await tx.project.findFirst({
            where: { id: projectId, deletedAt: null },
          });
          if (!proj) throw new HttpError(404, 'NOT_FOUND', 'Project not found.');
          return tx.scriptScene.findMany({
            where: { projectId },
            orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          });
        }
      );

      res.json({ scenes });
    })
  );

  router.post(
    '/projects/:projectId/scripts/scenes',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    validateBody(createScriptSceneSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const ctx = req.workspaceContext!;

      const scene = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const proj = await tx.project.findFirst({
            where: { id: projectId, deletedAt: null },
          });
          if (!proj) throw new HttpError(404, 'NOT_FOUND', 'Project not found.');
          const count = await tx.scriptScene.count({ where: { projectId } });
          return tx.scriptScene.create({
            data: {
              ...req.body,
              position: req.body.position ?? count + 1,
              workspaceId: ctx.workspaceId,
              projectId,
            },
          });
        }
      );

      res.status(201).json({ scene });
    })
  );

  router.patch(
    '/projects/:projectId/scripts/scenes/:sceneId',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    validateBody(patchScriptSceneSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const sceneId = uuidParamSchema.parse(req.params.sceneId);
      const ctx = req.workspaceContext!;

      const scene = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const existing = await tx.scriptScene.findFirst({
            where: { id: sceneId, projectId },
          });
          if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Script scene not found.');
          return tx.scriptScene.update({ where: { id: sceneId }, data: req.body });
        }
      );

      res.json({ scene });
    })
  );

  router.delete(
    '/projects/:projectId/scripts/scenes/:sceneId',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const sceneId = uuidParamSchema.parse(req.params.sceneId);
      const ctx = req.workspaceContext!;

      await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const existing = await tx.scriptScene.findFirst({
            where: { id: sceneId, projectId },
          });
          if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Script scene not found.');
          await tx.scriptScene.delete({ where: { id: sceneId } });
        }
      );

      res.json({ ok: true, deletedSceneId: sceneId });
    })
  );

  // =========================================================================
  // 4. ASSET API FOUNDATION (Metadata + Tenant-Scoped Listing; S3 workers in Phase 5)
  // =========================================================================
  router.get(
    '/assets',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const { limit, offset } = paginationQuerySchema.parse(req.query);
      const categoryParam =
        typeof req.query.category === 'string' ? req.query.category.toUpperCase() : undefined;
      const category =
        categoryParam && Object.values(AssetCategory).includes(categoryParam as AssetCategory)
          ? (categoryParam as AssetCategory)
          : undefined;

      const where = { deletedAt: null, ...(category ? { category } : {}) };
      const ctx = req.workspaceContext!;

      const [assets, total] = await withTenantDb(ctx.workspaceId, (tx) =>
        Promise.all([
          tx.asset.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            take: limit,
            skip: offset,
          }),
          tx.asset.count({ where }),
        ])
      );

      res.json({ assets, pagination: buildPaginationMeta(total, limit, offset) });
    })
  );

  router.post(
    '/assets',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(createAssetSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const ctx = req.workspaceContext!;
      const asset = await withTenantDb(ctx.workspaceId, async (tx) => {
        const created = await tx.asset.create({
          data: {
            ...req.body,
            workspaceId: ctx.workspaceId,
            uploadedById: req.authUser!.id,
            status: 'Pending',
          },
        });
        await tx.auditLog.create({
          data: {
            workspaceId: ctx.workspaceId,
            actorUserId: req.authUser!.id,
            action: 'asset.registered',
            resourceType: 'Asset',
            resourceId: created.id,
            ipAddress: req.ip,
            metadata: { name: created.name, category: created.category },
          },
        });
        return created;
      });

      res.status(201).json({ asset });
    })
  );

  router.delete(
    '/assets/:assetId',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const assetId = uuidParamSchema.parse(req.params.assetId);
      const ctx = req.workspaceContext!;

      await withTenantDb(ctx.workspaceId, async (tx) => {
        const existing = await tx.asset.findFirst({ where: { id: assetId, deletedAt: null } });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.');
        await tx.asset.update({ where: { id: assetId }, data: { deletedAt: new Date() } });
        await tx.auditLog.create({
          data: {
            workspaceId: ctx.workspaceId,
            actorUserId: req.authUser!.id,
            action: 'asset.deleted',
            resourceType: 'Asset',
            resourceId: assetId,
            ipAddress: req.ip,
          },
        });
      });

      res.json({ ok: true, deletedAssetId: assetId });
    })
  );

  // =========================================================================
  // 5. APPROVAL API FOUNDATION (Human-in-the-Loop Gate + Immutable Audit)
  // =========================================================================
  router.get(
    '/projects/:projectId/approvals',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const ctx = req.workspaceContext!;

      const approval = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const proj = await tx.project.findFirst({
            where: { id: projectId, deletedAt: null },
          });
          if (!proj) throw new HttpError(404, 'NOT_FOUND', 'Project not found.');

          let gate = await tx.approvalGate.findUnique({
            where: { workspaceId_projectId: { workspaceId: ctx.workspaceId, projectId } },
            include: { comments: { orderBy: { createdAt: 'asc' } } },
          });

          if (!gate) {
            gate = await tx.approvalGate.create({
              data: { workspaceId: ctx.workspaceId, projectId },
              include: { comments: { orderBy: { createdAt: 'asc' } } },
            });
          }
          return gate;
        }
      );

      res.json({ approval });
    })
  );

  router.post(
    '/projects/:projectId/approvals/comments',
    requirePermission(PERMISSIONS.REVIEW_COMMENT),
    validateBody(addReviewCommentSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const ctx = req.workspaceContext!;

      const comment = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const proj = await tx.project.findFirst({
            where: { id: projectId, deletedAt: null },
          });
          if (!proj) throw new HttpError(404, 'NOT_FOUND', 'Project not found.');

          const gate = await tx.approvalGate.upsert({
            where: { workspaceId_projectId: { workspaceId: ctx.workspaceId, projectId } },
            update: {},
            create: { workspaceId: ctx.workspaceId, projectId },
          });

          return tx.reviewComment.create({
            data: {
              workspaceId: ctx.workspaceId,
              approvalGateId: gate.id,
              authorUserId: req.authUser!.id,
              timecode: req.body.timecode,
              body: req.body.body,
            },
          });
        }
      );

      res.status(201).json({ comment });
    })
  );

  router.post(
    '/projects/:projectId/approvals/decision',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    validateBody(approvalDecisionSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const ctx = req.workspaceContext!;
      const { status, decisionNote } = req.body as z.infer<typeof approvalDecisionSchema>;

      const approval = await withTenantDb(
        { workspaceId: ctx.workspaceId, scopedClientLabel: ctx.scopedClientLabel },
        async (tx) => {
          const proj = await tx.project.findFirst({
            where: { id: projectId, deletedAt: null },
          });
          if (!proj) throw new HttpError(404, 'NOT_FOUND', 'Project not found.');

          const updated = await tx.approvalGate.upsert({
            where: { workspaceId_projectId: { workspaceId: ctx.workspaceId, projectId } },
            update: {
              status,
              decidedById: req.authUser!.id,
              decidedAt: new Date(),
              decisionNote: decisionNote ?? null,
            },
            create: {
              workspaceId: ctx.workspaceId,
              projectId,
              status,
              decidedById: req.authUser!.id,
              decidedAt: new Date(),
              decisionNote: decisionNote ?? null,
            },
          });

          await tx.auditLog.create({
            data: {
              workspaceId: ctx.workspaceId,
              actorUserId: req.authUser!.id,
              action: 'approval.decided',
              resourceType: 'ApprovalGate',
              resourceId: updated.id,
              ipAddress: req.ip,
              metadata: { projectId, status },
            },
          });

          return updated;
        }
      );

      res.json({ approval });
    })
  );

  // =========================================================================
  // 6. AI PROVIDER API FOUNDATION (Model Catalog, Streaming, Quotas & Tokens)
  // =========================================================================
  router.get(
    '/ai/models',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (_req, res) => {
      res.json(aiService.getModelCatalogSummary());
    })
  );

  router.get(
    '/ai/usage',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const ctx = req.workspaceContext!;
      const usage = await aiService.getWorkspaceUsage(ctx.workspaceId);
      res.json(usage);
    })
  );

  router.post(
    '/ai/research',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(aiResearchRequestSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const ctx = req.workspaceContext!;
      const { mode, prompt, history, modelTier, model } = req.body as z.infer<
        typeof aiResearchRequestSchema
      >;

      if (mode === 'discover') {
        const result = await aiService.discoverResearch({
          workspaceId: ctx.workspaceId,
          userId: req.authUser!.id,
          prompt,
          modelTier,
          model,
        });
        res.json(result);
        return;
      }

      const result = await aiService.chatResearch({
        workspaceId: ctx.workspaceId,
        userId: req.authUser!.id,
        prompt,
        history,
        modelTier,
        model,
      });
      res.json(result);
    })
  );

  router.post(
    '/ai/research/stream',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(aiResearchRequestSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const ctx = req.workspaceContext!;
      const { prompt, history, modelTier, model } = req.body as z.infer<
        typeof aiResearchRequestSchema
      >;

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      try {
        for await (const chunk of aiService.streamResearchChat({
          workspaceId: ctx.workspaceId,
          userId: req.authUser!.id,
          prompt,
          history,
          modelTier,
          model,
        })) {
          res.write(`data: ${JSON.stringify(chunk)}\n\n`);
        }
        res.end();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Streaming failed.';
        const code =
          err && typeof err === 'object' && 'code' in err ? String(err.code) : 'AI_STREAM_ERROR';
        res.write(`event: error\ndata: ${JSON.stringify({ error: message, code })}\n\n`);
        res.end();
      }
    })
  );

  router.post(
    '/ai/script',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(aiScriptRequestSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const ctx = req.workspaceContext!;
      const { instruction, scenes, config, modelTier, model } = req.body as z.infer<
        typeof aiScriptRequestSchema
      >;

      const result = await aiService.reviseScript({
        workspaceId: ctx.workspaceId,
        userId: req.authUser!.id,
        instruction,
        scenes,
        config,
        modelTier,
        model,
      });
      res.json(result);
    })
  );

  return router;
}
