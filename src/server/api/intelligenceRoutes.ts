import { Router } from 'express';
import { requireFeatureEntitlement } from '../billing/entitlementService.ts';
import { z } from 'zod';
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
  brandContextInputSchema,
  getWorkspaceBrandContext,
  upsertWorkspaceBrandContext,
} from '../ai/intelligence/brandContextService.ts';
import {
  contentUnderstandingInputSchema,
  runContentUnderstanding,
} from '../ai/intelligence/contentUnderstandingEngine.ts';
import {
  researchEngineInputSchema,
  runResearchEngine,
} from '../ai/intelligence/researchEngine.ts';
import {
  runStrategyEngine,
  strategyEngineInputSchema,
} from '../ai/intelligence/strategyEngine.ts';
import {
  SCRIPT_FORMATS,
  runScriptGenerationEngine,
  scriptGenerationInputSchema,
} from '../ai/intelligence/scriptEngine.ts';
import {
  repurposeInputSchema,
  runRepurposingEngine,
} from '../ai/intelligence/repurposingEngine.ts';

const pipelineRunSchema = z.object({
  projectId: z.string().uuid(),
  instructions: z.string().trim().min(3).max(3000),
  objective: z.string().trim().min(2).max(300),
  targetAudience: z.string().trim().min(2).max(200),
  platform: z.enum(['YouTube', 'Reels', 'LinkedIn', 'TikTok']).default('YouTube'),
  language: z.string().trim().max(64).default('English'),
  format: z.enum(SCRIPT_FORMATS).default('YouTube Script'),
  duration: z.string().trim().max(64).default('90 seconds'),
  tone: z.string().trim().max(120).default('Authoritative & Clear'),
  allowFallback: z.boolean().default(false),
});

export interface IntelligenceRoutesOptions {
  aiProvider?: AiProvider;
  aiRateLimit?: ApiRateLimitOptions;
}

export function createIntelligenceRouter(options: IntelligenceRoutesOptions = {}): Router {
  const router = Router({ mergeParams: true });
  const aiProvider = options.aiProvider ?? defaultAiProvider;
  const aiRateLimiter = createAiRateLimiter(options.aiRateLimit);

  router.use(requireAuth, requireWorkspaceContext);
  router.use(requireFeatureEntitlement('allowAiText'));

  // 1. Brand Context (strictly workspace-isolated)
  router.get(
    '/brand-context',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const brandContext = await getWorkspaceBrandContext(req.workspaceContext!.workspaceId);
      res.json({ brandContext });
    })
  );

  router.put(
    '/brand-context',
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(brandContextInputSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const brandContext = await upsertWorkspaceBrandContext(
        req.workspaceContext!.workspaceId,
        req.body
      );
      res.json({ brandContext });
    })
  );

  // 2. Content Understanding Engine
  router.get(
    '/projects/:projectId/briefs',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const briefs = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.contentBrief.findMany({
          where: { projectId },
          orderBy: { version: 'desc' },
        })
      );
      res.json({ briefs });
    })
  );

  router.post(
    '/projects/:projectId/understand',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(contentUnderstandingInputSchema.omit({ projectId: true })),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const result = await runContentUnderstanding({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: { ...req.body, projectId },
        provider: aiProvider,
      });
      res.status(201).json(result);
    })
  );

  // 3. Research Engine
  router.post(
    '/research/run',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(researchEngineInputSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await runResearchEngine({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: req.body,
        provider: aiProvider,
      });
      res.status(201).json(result);
    })
  );

  // 4. Content Strategy Engine
  router.get(
    '/strategy/plans',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const plans = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.contentStrategyPlan.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
      );
      res.json({ plans });
    })
  );

  router.post(
    '/strategy/generate',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(strategyEngineInputSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await runStrategyEngine({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: req.body,
        provider: aiProvider,
      });
      res.status(201).json(result);
    })
  );

  // 5. Script Generation Engine (versioned + requires human approval)
  router.get(
    '/projects/:projectId/scripts/versions',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const versions = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.scriptVersion.findMany({
          where: { projectId },
          orderBy: { versionNumber: 'desc' },
        })
      );
      res.json({ versions });
    })
  );

  router.post(
    '/projects/:projectId/scripts/generate',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(scriptGenerationInputSchema.omit({ projectId: true })),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const result = await runScriptGenerationEngine({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: { ...req.body, projectId },
        provider: aiProvider,
      });
      res.status(201).json(result);
    })
  );

  // 6. Content Repurposing Engine
  router.get(
    '/repurpose',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const outputs = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.repurposedOutput.findMany({
          orderBy: { createdAt: 'desc' },
          take: 25,
        })
      );
      res.json({ outputs });
    })
  );

  router.post(
    '/repurpose',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(repurposeInputSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await runRepurposingEngine({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: req.body,
        provider: aiProvider,
      });
      res.status(201).json(result);
    })
  );

  // 7. End-to-End Content Intelligence Pipeline (stops at Human Review gate)
  router.post(
    '/pipeline/run',
    aiRateLimiter,
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(pipelineRunSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const input = req.body as z.infer<typeof pipelineRunSchema>;
      const workspaceId = req.workspaceContext!.workspaceId;
      const userId = req.authUser!.id;

      const understanding = await runContentUnderstanding({
        workspaceId,
        userId,
        input: {
          projectId: input.projectId,
          instructions: input.instructions,
          objective: input.objective,
          targetAudience: input.targetAudience,
          platform: input.platform,
          language: input.language,
          format: input.format,
          duration: input.duration,
          tone: input.tone,
          allowFallback: input.allowFallback,
        },
        provider: aiProvider,
      });

      const research = await runResearchEngine({
        workspaceId,
        userId,
        input: {
          mode: 'discover',
          topic: understanding.structuredBrief.coreThesis,
          audience: input.targetAudience,
          platform: input.platform,
          allowFallback: input.allowFallback,
        },
        provider: aiProvider,
      });

      const strategy = await runStrategyEngine({
        workspaceId,
        userId,
        input: {
          objective: input.objective,
          targetAudience: input.targetAudience,
          platforms: [input.platform],
          researchContext: research.summary,
          persistCalendarSlots: true,
          allowFallback: input.allowFallback,
        },
        provider: aiProvider,
      });

      const script = await runScriptGenerationEngine({
        workspaceId,
        userId,
        input: {
          projectId: input.projectId,
          format: input.format,
          topic: understanding.structuredBrief.coreThesis,
          objective: input.objective,
          targetAudience: input.targetAudience,
          platform: input.platform,
          language: input.language,
          duration: input.duration,
          tone: input.tone,
          sceneCount: 3,
          allowFallback: input.allowFallback,
        },
        provider: aiProvider,
      });

      res.status(201).json({
        stage: 'AWAITING_HUMAN_REVIEW',
        understanding,
        research,
        strategy,
        script,
      });
    })
  );

  return router;
}
