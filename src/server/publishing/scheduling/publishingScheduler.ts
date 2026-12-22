import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { withTenantDb } from '../../db/prisma.ts';
import {
  authorizePublishingJob,
  cancelPublishingJob,
  executePublishingJob,
} from '../services/publishingEngineService.ts';
import type { PublishingExecutor } from '../adapters/publishingExecutors.ts';
import {
  assertValidIanaTimezone,
  localWallTimeToUtc,
  formatUtcForTimezone,
  type DstDisambiguation,
} from './timezoneService.ts';

const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6389';
const SCHEDULER_QUEUE_NAME = 'zunowave-publishing-schedule';
const LEASE_DURATION_MS = 120_000;
const DEFAULT_MISSED_GRACE_MS = 15 * 60_000;

export interface ScheduleQueuePayload {
  workspaceId: string;
  jobId: string;
  scheduleId: string;
  userId: string;
}

let schedRedis: Redis | null = null;
let schedQueue: Queue<ScheduleQueuePayload> | null = null;

function getSchedRedis(): Redis | null {
  if (schedRedis) return schedRedis;
  try {
    schedRedis = new Redis(process.env.REDIS_URL?.trim() || DEFAULT_REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 1000,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    schedRedis.on('error', () => {
      // Fail-safe when Redis is unavailable
    });
    return schedRedis;
  } catch {
    return null;
  }
}

async function enqueueDelayedPublishJob(
  payload: ScheduleQueuePayload,
  scheduledAtUtc: Date
): Promise<{ bullmqJobId: string; queuedInRedis: boolean }> {
  if (!schedQueue) {
    const client = getSchedRedis();
    if (client) {
      schedQueue = new Queue<ScheduleQueuePayload>(SCHEDULER_QUEUE_NAME, {
        connection: client,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 100,
          removeOnFail: 200,
        },
      });
    }
  }

  const delay = Math.max(0, scheduledAtUtc.getTime() - Date.now());

  if (!schedQueue) {
    return { bullmqJobId: `local-sched-${payload.scheduleId}`, queuedInRedis: false };
  }

  try {
    const job = await Promise.race([
      schedQueue.add('scheduled-publish', payload, {
        jobId: `sched-${payload.scheduleId}-${scheduledAtUtc.getTime()}`,
        delay,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Redis enqueue timeout')), 1200)
      ),
    ]);
    return { bullmqJobId: String(job.id ?? payload.scheduleId), queuedInRedis: true };
  } catch {
    return { bullmqJobId: `local-sched-${payload.scheduleId}`, queuedInRedis: false };
  }
}

async function removeBullmqJob(bullmqJobId: string | null | undefined): Promise<void> {
  if (!bullmqJobId || bullmqJobId.startsWith('local-sched-') || !schedQueue) return;
  try {
    const existing = await Promise.race([
      schedQueue.getJob(bullmqJobId),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
    if (existing) {
      await existing.remove().catch(() => {});
    }
  } catch {
    // Fail-safe
  }
}

export async function closePublishingSchedulerQueue(): Promise<void> {
  if (schedQueue) {
    await schedQueue.close().catch(() => {});
    schedQueue = null;
  }
  if (schedRedis) {
    await schedRedis.quit().catch(() => {});
    schedRedis = null;
  }
}

export class SchedulingError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'SchedulingError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export async function schedulePublishingJob(params: {
  workspaceId: string;
  userId: string;
  jobId: string;
  localWallTime: string;
  userTimezone: string;
  disambiguation?: DstDisambiguation;
  privacyStatus?: 'private' | 'unlisted' | 'public';
  now?: Date;
}) {
  const resolved = localWallTimeToUtc({
    localWallTime: params.localWallTime,
    userTimezone: params.userTimezone,
    disambiguation: params.disambiguation,
    allowPast: false,
    now: params.now,
  });

  // Authorize the publishing job with the canonical UTC scheduled timestamp
  const authorizedJob = await authorizePublishingJob({
    workspaceId: params.workspaceId,
    userId: params.userId,
    jobId: params.jobId,
    privacyStatus: params.privacyStatus,
    scheduledAtUtc: resolved.scheduledAtUtc,
  });

  const schedule = await withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.publishingSchedule.findUnique({
      where: { publishingJobId: params.jobId },
    });

    if (existing && existing.status === 'DISPATCHED') {
      throw new SchedulingError(409, 'ALREADY_DISPATCHED', 'Publishing schedule already dispatched.');
    }

    const record = existing
      ? await tx.publishingSchedule.update({
          where: { id: existing.id },
          data: {
            scheduledAtUtc: resolved.scheduledAtUtc,
            userTimezone: resolved.userTimezone,
            localWallTime: resolved.localWallTime,
            dstNotice: resolved.dstNotice,
            status: 'SCHEDULED',
            cancelledAt: null,
            leaseOwner: null,
            leaseExpiresAt: null,
          },
        })
      : await tx.publishingSchedule.create({
          data: {
            workspaceId: params.workspaceId,
            publishingJobId: params.jobId,
            scheduledAtUtc: resolved.scheduledAtUtc,
            userTimezone: resolved.userTimezone,
            localWallTime: resolved.localWallTime,
            dstNotice: resolved.dstNotice,
            status: 'SCHEDULED',
          },
        });

    await tx.publishingNotification.create({
      data: {
        workspaceId: params.workspaceId,
        publishingJobId: params.jobId,
        type: 'REMINDER_SCHEDULED',
        message: `Scheduled for ${resolved.localWallTime} (${resolved.userTimezone}) / ${resolved.scheduledAtUtc.toISOString()}.`,
      },
    });

    return record;
  });

  const queueRes = await enqueueDelayedPublishJob(
    {
      workspaceId: params.workspaceId,
      jobId: params.jobId,
      scheduleId: schedule.id,
      userId: params.userId,
    },
    resolved.scheduledAtUtc
  );

  const updated = await withTenantDb(params.workspaceId, (tx) =>
    tx.publishingSchedule.update({
      where: { id: schedule.id },
      data: { bullmqJobId: queueRes.bullmqJobId },
    })
  );

  return {
    schedule: updated,
    job: authorizedJob,
    queuedInRedis: queueRes.queuedInRedis,
    dstNotice: resolved.dstNotice,
  };
}

export async function reschedulePublishingJob(params: {
  workspaceId: string;
  userId: string;
  jobId: string;
  localWallTime: string;
  userTimezone: string;
  disambiguation?: DstDisambiguation;
  now?: Date;
}) {
  const resolved = localWallTimeToUtc({
    localWallTime: params.localWallTime,
    userTimezone: params.userTimezone,
    disambiguation: params.disambiguation,
    allowPast: false,
    now: params.now,
  });

  const { oldBullmqJobId, schedule } = await withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.publishingSchedule.findUnique({
      where: { publishingJobId: params.jobId },
    });
    if (!existing) {
      throw new SchedulingError(404, 'SCHEDULE_NOT_FOUND', 'No schedule found for this job.');
    }
    if (existing.status === 'DISPATCHED' || existing.status === 'CANCELLED') {
      throw new SchedulingError(
        409,
        'SCHEDULE_IMMUTABLE',
        `Cannot reschedule a schedule in ${existing.status} state.`
      );
    }

    const updated = await tx.publishingSchedule.update({
      where: { id: existing.id },
      data: {
        scheduledAtUtc: resolved.scheduledAtUtc,
        userTimezone: resolved.userTimezone,
        localWallTime: resolved.localWallTime,
        dstNotice: resolved.dstNotice,
        status: 'SCHEDULED',
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    });

    await tx.publishingJob.update({
      where: { id: params.jobId },
      data: { status: 'SCHEDULED' },
    });

    return { oldBullmqJobId: existing.bullmqJobId, schedule: updated };
  });

  await removeBullmqJob(oldBullmqJobId);
  const queueRes = await enqueueDelayedPublishJob(
    {
      workspaceId: params.workspaceId,
      jobId: params.jobId,
      scheduleId: schedule.id,
      userId: params.userId,
    },
    resolved.scheduledAtUtc
  );

  const finalSchedule = await withTenantDb(params.workspaceId, (tx) =>
    tx.publishingSchedule.update({
      where: { id: schedule.id },
      data: { bullmqJobId: queueRes.bullmqJobId },
    })
  );

  return { schedule: finalSchedule, queuedInRedis: queueRes.queuedInRedis, dstNotice: resolved.dstNotice };
}

export async function cancelScheduledPublishingJob(params: {
  workspaceId: string;
  jobId: string;
}) {
  const result = await withTenantDb(params.workspaceId, async (tx) => {
    const job = await tx.publishingJob.findUnique({ where: { id: params.jobId } });
    if (!job) {
      throw new SchedulingError(404, 'JOB_NOT_FOUND', 'Publishing job not found.');
    }
    if (job.status === 'PUBLISHED') {
      throw new SchedulingError(
        409,
        'ALREADY_PUBLISHED_USE_EXPLICIT_DELETE',
        'Job is already PUBLISHED. Use explicit external post deletion instead of schedule cancellation.'
      );
    }

    const sched = await tx.publishingSchedule.findUnique({
      where: { publishingJobId: params.jobId },
    });

    if (sched && sched.status === 'SCHEDULED') {
      await tx.publishingSchedule.update({
        where: { id: sched.id },
        data: { status: 'CANCELLED', cancelledAt: new Date(), leaseOwner: null, leaseExpiresAt: null },
      });
    }

    return { bullmqJobId: sched?.bullmqJobId ?? null, previousStatus: job.status };
  });

  await removeBullmqJob(result.bullmqJobId);
  const cancelledJob = await cancelPublishingJob(params.workspaceId, params.jobId);

  return {
    job: cancelledJob,
    cancellationScope:
      result.previousStatus === 'UPLOADING' || result.previousStatus === 'PLATFORM_PROCESSING'
        ? 'IN_FLIGHT_LOCAL_CANCELLED'
        : 'SCHEDULED_CANCELLED',
  };
}

export async function dispatchScheduledJob(params: {
  workspaceId: string;
  userId: string;
  jobId: string;
  workerId: string;
  executor?: PublishingExecutor;
  publicHttpsMediaUrl?: string;
}) {
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + LEASE_DURATION_MS);

  // 1. Acquire distributed worker lease atomically
  const leaseAcquired = await withTenantDb(params.workspaceId, async (tx) => {
    const sched = await tx.publishingSchedule.findUnique({
      where: { publishingJobId: params.jobId },
    });
    if (!sched) {
      throw new SchedulingError(404, 'SCHEDULE_NOT_FOUND', 'Schedule not found.');
    }
    if (sched.status !== 'SCHEDULED') {
      return { acquired: false as const, reason: `SCHEDULE_${sched.status}` };
    }
    if (sched.leaseExpiresAt && sched.leaseExpiresAt.getTime() > now.getTime() && sched.leaseOwner !== params.workerId) {
      return { acquired: false as const, reason: 'LEASE_HELD_BY_OTHER_WORKER' };
    }

    const updated = await tx.publishingSchedule.updateMany({
      where: {
        id: sched.id,
        status: 'SCHEDULED',
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lt: now } }, { leaseOwner: params.workerId }],
      },
      data: {
        leaseOwner: params.workerId,
        leaseExpiresAt,
      },
    });

    if (updated.count === 0) {
      return { acquired: false as const, reason: 'CONCURRENT_LEASE_CONFLICT' };
    }
    return { acquired: true as const, scheduleId: sched.id };
  });

  if (!leaseAcquired.acquired) {
    return { dispatched: false, reason: leaseAcquired.reason };
  }

  // 2. Execute publishing with full pre-execution revalidation
  try {
    const result = await executePublishingJob({
      workspaceId: params.workspaceId,
      userId: params.userId,
      jobId: params.jobId,
      executor: params.executor,
      publicHttpsMediaUrl: params.publicHttpsMediaUrl,
    });

    await withTenantDb(params.workspaceId, async (tx) => {
      await tx.publishingSchedule.update({
        where: { id: leaseAcquired.scheduleId },
        data: {
          status: 'DISPATCHED',
          dispatchedAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      });
      await tx.publishingNotification.create({
        data: {
          workspaceId: params.workspaceId,
          publishingJobId: params.jobId,
          type: 'PUBLISH_SUCCEEDED',
          message: `Scheduled publishing job dispatched (${result.status}).`,
        },
      });
    });

    return { dispatched: true, result };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await withTenantDb(params.workspaceId, async (tx) => {
      await tx.publishingSchedule.update({
        where: { id: leaseAcquired.scheduleId },
        data: {
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      });
      await tx.publishingNotification.create({
        data: {
          workspaceId: params.workspaceId,
          publishingJobId: params.jobId,
          type: msg.toLowerCase().includes('reauth') || msg.toLowerCase().includes('token')
            ? 'REAUTH_REQUIRED'
            : 'PUBLISH_FAILED',
          message: `Scheduled dispatch failed: ${msg}`,
        },
      });
    });
    throw err;
  }
}

export async function recoverMissedAndPendingSchedules(params: {
  workspaceId: string;
  userId: string;
  workerId: string;
  missedPolicy?: 'MARK_MISSED' | 'DISPATCH_NOW';
  missedGraceMs?: number;
  executor?: PublishingExecutor;
  publicHttpsMediaUrl?: string;
}) {
  const now = new Date();
  const graceMs = params.missedGraceMs ?? DEFAULT_MISSED_GRACE_MS;
  const policy = params.missedPolicy ?? 'MARK_MISSED';

  const pending = await withTenantDb(params.workspaceId, (tx) =>
    tx.publishingSchedule.findMany({
      where: {
        status: 'SCHEDULED',
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lt: now } }],
      },
      orderBy: { scheduledAtUtc: 'asc' },
    })
  );

  const recovered: Array<{ scheduleId: string; action: string }> = [];

  for (const sched of pending) {
    const overdueMs = now.getTime() - sched.scheduledAtUtc.getTime();
    if (overdueMs > graceMs) {
      if (policy === 'MARK_MISSED') {
        await withTenantDb(params.workspaceId, async (tx) => {
          await tx.publishingSchedule.update({
            where: { id: sched.id },
            data: { status: 'MISSED', leaseOwner: null, leaseExpiresAt: null },
          });
          await tx.publishingNotification.create({
            data: {
              workspaceId: params.workspaceId,
              publishingJobId: sched.publishingJobId,
              type: 'MISSED_SCHEDULE',
              message: `Schedule ${sched.localWallTime} (${sched.userTimezone}) was missed by ${Math.round(overdueMs / 60000)} minutes.`,
            },
          });
        });
        recovered.push({ scheduleId: sched.id, action: 'MARKED_MISSED' });
      } else {
        await dispatchScheduledJob({
          workspaceId: params.workspaceId,
          userId: params.userId,
          jobId: sched.publishingJobId,
          workerId: params.workerId,
          executor: params.executor,
          publicHttpsMediaUrl: params.publicHttpsMediaUrl,
        });
        recovered.push({ scheduleId: sched.id, action: 'DISPATCHED_OVERDUE' });
      }
    } else {
      await enqueueDelayedPublishJob(
        {
          workspaceId: params.workspaceId,
          jobId: sched.publishingJobId,
          scheduleId: sched.id,
          userId: params.userId,
        },
        sched.scheduledAtUtc
      );
      recovered.push({ scheduleId: sched.id, action: 'REENQUEUED' });
    }
  }

  return { checked: pending.length, recovered };
}

export async function createRecurringPolicy(params: {
  workspaceId: string;
  authorizedById: string;
  name: string;
  cronExpression: string;
  userTimezone: string;
  permittedAccountIds: string[];
  contentScope: string;
  maxExecutions: number;
  expiresAt: Date;
}) {
  const tz = assertValidIanaTimezone(params.userTimezone);
  const cronFields = params.cronExpression.trim().split(/\s+/);
  if (cronFields.length !== 5) {
    throw new SchedulingError(400, 'INVALID_CRON', 'Cron expression must have exactly 5 fields.');
  }
  if (!params.permittedAccountIds || params.permittedAccountIds.length === 0) {
    throw new SchedulingError(400, 'NO_PERMITTED_ACCOUNTS', 'Recurring policy requires at least one permitted account.');
  }
  if (!Number.isInteger(params.maxExecutions) || params.maxExecutions < 1 || params.maxExecutions > 365) {
    throw new SchedulingError(
      400,
      'INVALID_MAX_EXECUTIONS',
      'Unlimited autonomous posting is forbidden; maxExecutions must be between 1 and 365.'
    );
  }
  if (params.expiresAt.getTime() <= Date.now()) {
    throw new SchedulingError(400, 'PAST_EXPIRATION', 'Policy expiresAt must be in the future.');
  }

  return withTenantDb(params.workspaceId, (tx) =>
    tx.recurringSchedulePolicy.create({
      data: {
        workspaceId: params.workspaceId,
        authorizedById: params.authorizedById,
        name: params.name.trim(),
        cronExpression: params.cronExpression.trim(),
        userTimezone: tz,
        permittedAccountIdsJson: params.permittedAccountIds,
        contentScope: params.contentScope.trim(),
        maxExecutions: params.maxExecutions,
        expiresAt: params.expiresAt,
        status: 'ACTIVE',
      },
    })
  );
}

export async function updateRecurringPolicyStatus(params: {
  workspaceId: string;
  policyId: string;
  action: 'PAUSE' | 'RESUME' | 'CANCEL';
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const policy = await tx.recurringSchedulePolicy.findUnique({
      where: { id: params.policyId },
    });
    if (!policy) {
      throw new SchedulingError(404, 'POLICY_NOT_FOUND', 'Recurring policy not found.');
    }
    if (policy.status === 'CANCELLED' || policy.status === 'EXPIRED') {
      throw new SchedulingError(409, 'POLICY_TERMINAL', `Policy is ${policy.status} and cannot be modified.`);
    }

    const nextStatus =
      params.action === 'PAUSE' ? 'PAUSED' : params.action === 'RESUME' ? 'ACTIVE' : 'CANCELLED';

    if (nextStatus === 'ACTIVE' && (policy.expiresAt.getTime() <= Date.now() || policy.executedCount >= policy.maxExecutions)) {
      await tx.recurringSchedulePolicy.update({
        where: { id: policy.id },
        data: { status: 'EXPIRED' },
      });
      throw new SchedulingError(409, 'POLICY_EXPIRED', 'Policy has expired or reached maxExecutions.');
    }

    return tx.recurringSchedulePolicy.update({
      where: { id: policy.id },
      data: { status: nextStatus },
    });
  });
}

export async function consumeRecurringPolicyExecution(params: {
  workspaceId: string;
  policyId: string;
  accountId: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const policy = await tx.recurringSchedulePolicy.findUnique({
      where: { id: params.policyId },
    });
    if (!policy) {
      throw new SchedulingError(404, 'POLICY_NOT_FOUND', 'Recurring policy not found.');
    }
    if (policy.status !== 'ACTIVE') {
      throw new SchedulingError(409, 'POLICY_NOT_ACTIVE', `Recurring policy is ${policy.status}.`);
    }
    if (policy.expiresAt.getTime() <= Date.now() || policy.executedCount >= policy.maxExecutions) {
      await tx.recurringSchedulePolicy.update({
        where: { id: policy.id },
        data: { status: 'EXPIRED' },
      });
      throw new SchedulingError(409, 'POLICY_LIMIT_REACHED', 'Recurring policy reached maxExecutions or expiresAt.');
    }

    const permitted = Array.isArray(policy.permittedAccountIdsJson)
      ? (policy.permittedAccountIdsJson as string[])
      : [];
    if (!permitted.includes(params.accountId)) {
      throw new SchedulingError(403, 'ACCOUNT_NOT_PERMITTED', 'Account is not authorized under this recurring policy.');
    }

    return tx.recurringSchedulePolicy.update({
      where: { id: policy.id },
      data: {
        executedCount: { increment: 1 },
        status: policy.executedCount + 1 >= policy.maxExecutions ? 'EXPIRED' : 'ACTIVE',
      },
    });
  });
}

export async function deletePublishedExternalPost(params: {
  workspaceId: string;
  userId: string;
  publishedContentId: string;
  confirmExternalDeletion: boolean;
  externalDeleter?: (record: { platform: string; externalPostId: string }) => Promise<void>;
}) {
  if (!params.confirmExternalDeletion) {
    throw new SchedulingError(
      400,
      'EXPLICIT_CONFIRMATION_REQUIRED',
      'External post deletion requires confirmExternalDeletion: true.'
    );
  }

  const record = await withTenantDb(params.workspaceId, (tx) =>
    tx.publishedContent.findUnique({
      where: { id: params.publishedContentId },
    })
  );

  if (!record) {
    throw new SchedulingError(404, 'PUBLISHED_CONTENT_NOT_FOUND', 'Published content record not found.');
  }

  if (params.externalDeleter) {
    await params.externalDeleter({
      platform: record.platform,
      externalPostId: record.externalPostId,
    });
  }

  return withTenantDb(params.workspaceId, async (tx) => {
    const updated = await tx.publishedContent.update({
      where: { id: record.id },
      data: {
        deletedExternallyAt: new Date(),
      },
    });

    await tx.publishingNotification.create({
      data: {
        workspaceId: params.workspaceId,
        publishingJobId: record.publishingJobId,
        type: 'EXTERNAL_POST_DELETED',
        message: `External ${record.platform} post (${record.externalPostId}) marked as deleted by user.`,
      },
    });

    return updated;
  });
}

export function recommendDistributionSchedule(params: {
  platforms: string[];
  userTimezone: string;
  startDateIso?: string;
}) {
  const tz = assertValidIanaTimezone(params.userTimezone);
  const baseDate = params.startDateIso ? new Date(params.startDateIso) : new Date(Date.now() + 24 * 3600_000);
  if (Number.isNaN(baseDate.getTime())) {
    throw new SchedulingError(400, 'INVALID_START_DATE', 'Invalid startDateIso.');
  }

  const defaultHours: Record<string, number> = {
    YOUTUBE: 14,
    INSTAGRAM: 11,
    FACEBOOK: 13,
    TIKTOK: 18,
    LINKEDIN: 9,
    X: 12,
  };

  const suggestions = params.platforms.map((platform, idx) => {
    const slotUtc = new Date(baseDate.getTime() + idx * 4 * 3600_000);
    const localTime = formatUtcForTimezone(slotUtc, tz);
    return {
      platform,
      suggestedLocalWallTime: localTime,
      userTimezone: tz,
      suggestedUtc: slotUtc.toISOString(),
      preferredHourHint: defaultHours[platform.toUpperCase()] ?? 12,
      rationale: `Staggered multi-platform spacing (+${idx * 4}h) to avoid simultaneous audience overlap.`,
    };
  });

  return {
    advisoryOnly: true,
    disclaimer:
      'Advisory schedule suggestion only. Does not represent proven optimal publishing times; historical audience performance analytics belong to Phase 9.',
    suggestions,
  };
}
