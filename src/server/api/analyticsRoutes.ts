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
import { requireRecoveryGuard } from '../billing/entitlementService.ts';
import { asyncHandler } from '../http/errors.ts';
import { validateBody } from '../http/validate.ts';
import { listAnalyticsCapabilitySpecs } from '../analytics/adapters/platformAnalyticsAdapters.ts';
import {
  connectAnalyticsAccount,
  createAnalyticsSyncJob,
  disconnectAnalyticsAccount,
  recoverInterruptedAnalyticsSyncs,
  runAnalyticsSyncJob,
} from '../analytics/services/analyticsCollectionService.ts';
import {
  computeCampaignPerformance,
  generateContentPerformanceReport,
  getAudienceIntelligence,
  getContentCohortsAndBreakdowns,
  getWorkspacePerformanceOverview,
  type PeriodKey,
} from '../analytics/intelligence/audienceIntelligenceService.ts';
import {
  forecastMetricSeries,
  generateOptimizationRecommendations,
} from '../analytics/optimization/optimizationEngine.ts';
import {
  createContentExperiment,
  evaluateContentExperiment,
  reviewAnalyticsRecommendation,
  stopContentExperiment,
} from '../analytics/optimization/experimentService.ts';

function serializeBigInts<T>(data: T): T {
  return JSON.parse(
    JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? Number(v) : v))
  ) as T;
}

export function createAnalyticsRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);
  router.use(requireRecoveryGuard('analytics_live_sync'));

  router.get(
    '/providers',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (_req, res) => {
      res.json({ providers: listAnalyticsCapabilitySpecs() });
    })
  );

  router.get(
    '/connections',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const connections = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.analyticsConnection.findMany({
          include: { provider: true },
          orderBy: { createdAt: 'desc' },
        })
      );
      res.json({ connections });
    })
  );

  router.post(
    '/connections',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    validateBody(z.object({ socialAccountConnectionId: z.string().uuid() })),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await connectAnalyticsAccount({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        socialAccountConnectionId: req.body.socialAccountConnectionId,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/connections/:connectionId/disconnect',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const connection = await disconnectAnalyticsAccount({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        analyticsConnectionId: String(req.params.connectionId),
      });
      res.json({ connection });
    })
  );

  router.post(
    '/sync',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    validateBody(
      z.object({
        analyticsConnectionId: z.string().uuid(),
        syncType: z.enum(['BACKFILL', 'INCREMENTAL', 'MANUAL', 'SCHEDULED']).default('MANUAL'),
        windowStart: z.string().datetime().optional(),
        windowEnd: z.string().datetime().optional(),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const job = await createAnalyticsSyncJob({
        workspaceId: req.workspaceContext!.workspaceId,
        analyticsConnectionId: req.body.analyticsConnectionId,
        syncType: req.body.syncType,
        windowStart: req.body.windowStart ? new Date(req.body.windowStart) : undefined,
        windowEnd: req.body.windowEnd ? new Date(req.body.windowEnd) : undefined,
      });
      res.status(201).json({ syncJob: job });
    })
  );

  router.post(
    '/sync/:syncJobId/run',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await runAnalyticsSyncJob({
        workspaceId: req.workspaceContext!.workspaceId,
        syncJobId: String(req.params.syncJobId),
        workerId: 'api-sync-worker',
      });
      res.json(result);
    })
  );

  router.post(
    '/sync/recover',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await recoverInterruptedAnalyticsSyncs({
        workspaceId: req.workspaceContext!.workspaceId,
        workerId: 'recovery-worker',
      });
      res.json(result);
    })
  );

  router.get(
    '/sync-jobs',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const syncJobs = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.analyticsSyncJob.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      );
      res.json({ syncJobs });
    })
  );

  router.get(
    '/snapshots/content',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const snapshots = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.contentMetricSnapshot.findMany({
          orderBy: { metricDate: 'desc' },
          take: 200,
        })
      );
      res.json(serializeBigInts({ snapshots }));
    })
  );

  router.get(
    '/snapshots/accounts',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const snapshots = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.accountMetricSnapshot.findMany({
          orderBy: { metricDate: 'desc' },
          take: 100,
        })
      );
      res.json(serializeBigInts({ snapshots }));
    })
  );

  router.get(
    '/snapshots/demographics',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const demographics = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.audienceDemographicSnapshot.findMany({
          orderBy: { metricDate: 'desc' },
          take: 50,
        })
      );
      res.json({ demographics });
    })
  );

  // ── Phase 9C: Content Performance & Audience Intelligence ───────────────

  router.get(
    '/performance/overview',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const period = (String(req.query.period ?? '30d') as PeriodKey) || '30d';
      const platform = req.query.platform ? String(req.query.platform) : undefined;
      const timeZone = req.query.timezone ? String(req.query.timezone) : 'UTC';
      const overview = await getWorkspacePerformanceOverview({
        workspaceId: req.workspaceContext!.workspaceId,
        period,
        platform,
        timeZone,
      });
      res.json(overview);
    })
  );

  router.get(
    '/performance/content',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const period = (String(req.query.period ?? '30d') as PeriodKey) || '30d';
      const timeZone = req.query.timezone ? String(req.query.timezone) : 'UTC';
      const cohorts = await getContentCohortsAndBreakdowns({
        workspaceId: req.workspaceContext!.workspaceId,
        period,
        timeZone,
      });
      res.json(cohorts);
    })
  );

  router.get(
    '/performance/campaigns/:campaignId',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const perf = await computeCampaignPerformance(
        req.workspaceContext!.workspaceId,
        String(req.params.campaignId)
      );
      res.json(serializeBigInts({ campaignPerformance: perf }));
    })
  );

  router.get(
    '/audience/overview',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const audience = await getAudienceIntelligence(req.workspaceContext!.workspaceId);
      res.json(audience);
    })
  );

  router.post(
    '/reports/generate',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    validateBody(
      z.object({
        projectId: z.string().uuid().optional(),
        period: z.enum(['7d', '30d', '90d']).default('30d'),
        timeZone: z.string().default('UTC'),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const report = await generateContentPerformanceReport({
        workspaceId: req.workspaceContext!.workspaceId,
        ...req.body,
      });
      res.status(201).json({ report });
    })
  );

  router.get(
    '/reports',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const reports = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.contentPerformanceReport.findMany({
          orderBy: { generatedAt: 'desc' },
          take: 20,
        })
      );
      res.json({ reports });
    })
  );

  // ── Phase 9D: Optimization, Forecasting, Experiments & Memory Feedback ──

  router.post(
    '/recommendations/generate',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    validateBody(
      z.object({
        projectId: z.string().uuid().optional(),
        period: z.enum(['7d', '30d', '90d']).default('30d'),
        timeZone: z.string().default('UTC'),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const recommendations = await generateOptimizationRecommendations({
        workspaceId: req.workspaceContext!.workspaceId,
        ...req.body,
      });
      res.status(201).json({ recommendations });
    })
  );

  router.get(
    '/recommendations',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const recommendations = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.analyticsRecommendation.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      );
      res.json({ recommendations });
    })
  );

  router.post(
    '/recommendations/:recommendationId/review',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    validateBody(
      z.object({
        action: z.enum(['ACCEPT', 'REJECT', 'REVERT']),
        editedRationale: z.string().max(1000).optional(),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const recommendation = await reviewAnalyticsRecommendation({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        recommendationId: String(req.params.recommendationId),
        action: req.body.action,
        editedRationale: req.body.editedRationale,
      });
      res.json({ recommendation });
    })
  );

  router.post(
    '/forecast',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    validateBody(
      z.object({
        platform: z.string().default('YOUTUBE'),
        period: z.enum(['7d', '30d', '90d']).default('30d'),
        horizonDays: z.number().int().min(1).max(30).default(7),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const overview = await getWorkspacePerformanceOverview({
        workspaceId: req.workspaceContext!.workspaceId,
        period: req.body.period,
        platform: req.body.platform,
      });
      const plat = overview.platformSummaries[0];
      const series = plat ? plat.timeSeries.map((t) => t.views) : [];
      const forecast = forecastMetricSeries(series, req.body.horizonDays);
      res.json({ platform: req.body.platform, forecast });
    })
  );

  router.post(
    '/experiments',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    validateBody(
      z.object({
        projectId: z.string().uuid().optional(),
        name: z.string().trim().min(2).max(160),
        hypothesis: z.string().trim().min(5).max(1000),
        variableType: z.string().min(2).max(32),
        variants: z
          .array(
            z.object({
              key: z.string().min(1).max(64),
              label: z.string().min(1).max(120),
              experimentType: z.enum(['RANDOMIZED', 'OBSERVATIONAL']).default('RANDOMIZED'),
            })
          )
          .min(2),
        primaryMetric: z.string().min(2).max(48),
        minSampleSize: z.number().int().min(20).max(100000).default(100),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const experiment = await createContentExperiment({
        workspaceId: req.workspaceContext!.workspaceId,
        ...req.body,
      });
      res.status(201).json({ experiment });
    })
  );

  router.get(
    '/experiments',
    requirePermission(PERMISSIONS.ANALYTICS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const experiments = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.experiment.findMany({
          include: { results: { orderBy: { computedAt: 'desc' }, take: 5 } },
          orderBy: { createdAt: 'desc' },
        })
      );
      res.json({ experiments });
    })
  );

  router.post(
    '/experiments/:experimentId/evaluate',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    validateBody(
      z.object({
        observations: z
          .array(
            z.object({
              variantKey: z.string().min(1),
              trials: z.number().int().min(0),
              successes: z.number().int().min(0),
              isRandomized: z.boolean().optional(),
            })
          )
          .min(2),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await evaluateContentExperiment({
        workspaceId: req.workspaceContext!.workspaceId,
        experimentId: String(req.params.experimentId),
        observations: req.body.observations,
      });
      res.status(201).json({ result });
    })
  );

  router.post(
    '/experiments/:experimentId/stop',
    requirePermission(PERMISSIONS.ANALYTICS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const experiment = await stopContentExperiment(
        req.workspaceContext!.workspaceId,
        String(req.params.experimentId)
      );
      res.json({ experiment });
    })
  );

  return router;
}
