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
import { asyncHandler, HttpError } from '../http/errors.ts';
import { validateBody } from '../http/validate.ts';
import {
  authorizePublishingJob,
  cancelPublishingJob,
  createMultiPlatformCampaign,
  executePublishingJob,
  reconcilePublishingJob,
} from '../publishing/services/publishingEngineService.ts';
import {
  cancelScheduledPublishingJob,
  createRecurringPolicy,
  deletePublishedExternalPost,
  dispatchScheduledJob,
  recommendDistributionSchedule,
  recoverMissedAndPendingSchedules,
  reschedulePublishingJob,
  schedulePublishingJob,
  SchedulingError,
  updateRecurringPolicyStatus,
} from '../publishing/scheduling/publishingScheduler.ts';
import { TimezoneValidationError } from '../publishing/scheduling/timezoneService.ts';

const createCampaignSchema = z.object({
  projectId: z.string().uuid(),
  title: z.string().trim().min(2).max(200),
  destinations: z
    .array(
      z.object({
        platformVariantId: z.string().uuid(),
        connectionId: z.string().uuid(),
        privacyStatus: z.enum(['private', 'unlisted', 'public']).default('private'),
        idempotencyKey: z.string().trim().min(4).max(128).optional(),
      })
    )
    .min(1)
    .max(10),
});

const authorizeJobSchema = z.object({
  privacyStatus: z.enum(['private', 'unlisted', 'public']).optional(),
  scheduledAtUtc: z.string().datetime().optional().nullable(),
});

const executeJobSchema = z.object({
  publicHttpsMediaUrl: z.string().url().optional(),
});

export function createPublishingRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);
  router.use(requireRecoveryGuard('publishing_external_action'));

  router.post(
    '/campaigns',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(createCampaignSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof createCampaignSchema>;
      const result = await createMultiPlatformCampaign({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });
      res.status(201).json(result);
    })
  );

  router.get(
    '/jobs',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobs = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.publishingJob.findMany({
          include: { published: true, attempts: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      );
      res.json({ jobs });
    })
  );

  router.get(
    '/jobs/:jobId',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const job = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.publishingJob.findUnique({
          where: { id: String(req.params.jobId) },
          include: { published: true, attempts: true, authorization: true },
        })
      );
      if (!job) throw new HttpError(404, 'NOT_FOUND', 'Publishing job not found.');
      res.json({ job });
    })
  );

  router.post(
    '/jobs/:jobId/authorize',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(authorizeJobSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof authorizeJobSchema>;
      const job = await authorizePublishingJob({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        jobId: String(req.params.jobId),
        privacyStatus: body.privacyStatus,
        scheduledAtUtc: body.scheduledAtUtc ? new Date(body.scheduledAtUtc) : null,
      });
      res.json({ job });
    })
  );

  router.post(
    '/jobs/:jobId/execute',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(executeJobSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof executeJobSchema>;
      const job = await executePublishingJob({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        jobId: String(req.params.jobId),
        publicHttpsMediaUrl: body.publicHttpsMediaUrl,
      });
      res.json({ job });
    })
  );

  router.post(
    '/jobs/:jobId/reconcile',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const job = await reconcilePublishingJob({
        workspaceId: req.workspaceContext!.workspaceId,
        jobId: String(req.params.jobId),
      });
      res.json({ job });
    })
  );

  router.post(
    '/jobs/:jobId/cancel',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const job = await cancelPublishingJob(
        req.workspaceContext!.workspaceId,
        String(req.params.jobId)
      );
      res.json({ job });
    })
  );

  router.get(
    '/history',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const items = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.publishedContent.findMany({
          orderBy: { publishedAt: 'desc' },
          take: 50,
        })
      );
      res.json({ history: items });
    })
  );

  // ── Phase 8D: Scheduling & Distribution Automation ──────────────────────

  const scheduleSchema = z.object({
    localWallTime: z.string().min(10).max(32),
    userTimezone: z.string().min(1).max(100),
    disambiguation: z.enum(['earlier', 'later', 'reject']).optional(),
    privacyStatus: z.enum(['private', 'unlisted', 'public']).optional(),
  });

  function mapSchedulingError(err: unknown): never {
    if (err instanceof TimezoneValidationError || err instanceof SchedulingError) {
      throw new HttpError(err.statusCode, err.code, err.message);
    }
    throw err;
  }

  router.post(
    '/jobs/:jobId/schedule',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(scheduleSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      try {
        const result = await schedulePublishingJob({
          workspaceId: req.workspaceContext!.workspaceId,
          userId: req.authUser!.id,
          jobId: String(req.params.jobId),
          ...req.body,
        });
        res.status(201).json(result);
      } catch (err) {
        mapSchedulingError(err);
      }
    })
  );

  router.patch(
    '/jobs/:jobId/reschedule',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(
      z.object({
        localWallTime: z.string().min(10).max(32),
        userTimezone: z.string().min(1).max(100),
        disambiguation: z.enum(['earlier', 'later', 'reject']).optional(),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      try {
        const result = await reschedulePublishingJob({
          workspaceId: req.workspaceContext!.workspaceId,
          userId: req.authUser!.id,
          jobId: String(req.params.jobId),
          ...req.body,
        });
        res.json(result);
      } catch (err) {
        mapSchedulingError(err);
      }
    })
  );

  router.post(
    '/jobs/:jobId/cancel-schedule',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      try {
        const result = await cancelScheduledPublishingJob({
          workspaceId: req.workspaceContext!.workspaceId,
          jobId: String(req.params.jobId),
        });
        res.json(result);
      } catch (err) {
        mapSchedulingError(err);
      }
    })
  );

  router.post(
    '/jobs/:jobId/dispatch',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(
      z.object({
        workerId: z.string().min(1).max(120).default('api-worker'),
        publicHttpsMediaUrl: z.string().url().optional(),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      try {
        const result = await dispatchScheduledJob({
          workspaceId: req.workspaceContext!.workspaceId,
          userId: req.authUser!.id,
          jobId: String(req.params.jobId),
          workerId: req.body.workerId,
          publicHttpsMediaUrl: req.body.publicHttpsMediaUrl,
        });
        res.json(result);
      } catch (err) {
        mapSchedulingError(err);
      }
    })
  );

  router.post(
    '/recover-schedules',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(
      z.object({
        workerId: z.string().min(1).max(120).default('recovery-worker'),
        missedPolicy: z.enum(['MARK_MISSED', 'DISPATCH_NOW']).default('MARK_MISSED'),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      try {
        const result = await recoverMissedAndPendingSchedules({
          workspaceId: req.workspaceContext!.workspaceId,
          userId: req.authUser!.id,
          workerId: req.body.workerId,
          missedPolicy: req.body.missedPolicy,
        });
        res.json(result);
      } catch (err) {
        mapSchedulingError(err);
      }
    })
  );

  router.get(
    '/calendar',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const schedules = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.publishingSchedule.findMany({
          orderBy: { scheduledAtUtc: 'asc' },
          include: {
            publishingJob: {
              select: {
                id: true,
                platform: true,
                status: true,
                campaignId: true,
              },
            },
          },
          take: 100,
        })
      );
      res.json({ schedules });
    })
  );

  router.get(
    '/notifications',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const notifications = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.publishingNotification.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      );
      res.json({ notifications });
    })
  );

  router.post(
    '/recurring-policies',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(
      z.object({
        name: z.string().trim().min(2).max(120),
        cronExpression: z.string().trim().min(5).max(80),
        userTimezone: z.string().min(1).max(100),
        permittedAccountIds: z.array(z.string().uuid()).min(1),
        contentScope: z.string().trim().min(2).max(200),
        maxExecutions: z.number().int().min(1).max(365),
        expiresAt: z.string().datetime(),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      try {
        const policy = await createRecurringPolicy({
          workspaceId: req.workspaceContext!.workspaceId,
          authorizedById: req.authUser!.id,
          name: req.body.name,
          cronExpression: req.body.cronExpression,
          userTimezone: req.body.userTimezone,
          permittedAccountIds: req.body.permittedAccountIds,
          contentScope: req.body.contentScope,
          maxExecutions: req.body.maxExecutions,
          expiresAt: new Date(req.body.expiresAt),
        });
        res.status(201).json({ policy });
      } catch (err) {
        mapSchedulingError(err);
      }
    })
  );

  router.get(
    '/recurring-policies',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const policies = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.recurringSchedulePolicy.findMany({ orderBy: { createdAt: 'desc' } })
      );
      res.json({ policies });
    })
  );

  for (const action of ['pause', 'resume', 'cancel'] as const) {
    router.post(
      `/recurring-policies/:policyId/${action}`,
      requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
      asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
        try {
          const policy = await updateRecurringPolicyStatus({
            workspaceId: req.workspaceContext!.workspaceId,
            policyId: String(req.params.policyId),
            action: action.toUpperCase() as 'PAUSE' | 'RESUME' | 'CANCEL',
          });
          res.json({ policy });
        } catch (err) {
          mapSchedulingError(err);
        }
      })
    );
  }

  router.post(
    '/recommend-schedule',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    validateBody(
      z.object({
        platforms: z.array(z.string().min(1)).min(1),
        userTimezone: z.string().min(1).max(100),
        startDateIso: z.string().datetime().optional(),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      try {
        const recommendation = recommendDistributionSchedule(req.body);
        res.json(recommendation);
      } catch (err) {
        mapSchedulingError(err);
      }
    })
  );

  router.post(
    '/published/:publishedContentId/delete-external',
    requirePermission(PERMISSIONS.PUBLISHING_PUBLISH),
    validateBody(
      z.object({
        confirmExternalDeletion: z.literal(true),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      try {
        const record = await deletePublishedExternalPost({
          workspaceId: req.workspaceContext!.workspaceId,
          userId: req.authUser!.id,
          publishedContentId: String(req.params.publishedContentId),
          confirmExternalDeletion: req.body.confirmExternalDeletion,
        });
        res.json({ publishedContent: record });
      } catch (err) {
        mapSchedulingError(err);
      }
    })
  );

  return router;
}
