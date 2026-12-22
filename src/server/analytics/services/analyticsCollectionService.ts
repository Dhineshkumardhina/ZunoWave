import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { Prisma } from '@prisma/client';
import { prisma, withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { decryptToken, withTokenRefreshLock } from '../../publishing/security/tokenVault.ts';
import { getSocialAdapter } from '../../publishing/adapters/platformAdapters.ts';
import type { SocialPlatformKey } from '../../publishing/adapters/socialProvider.ts';
import {
  AnalyticsPermissionError,
  AnalyticsRateLimitError,
  type AnalyticsPlatformKey,
  type AnalyticsProviderAdapter,
} from '../adapters/analyticsProvider.ts';
import {
  getAnalyticsAdapter,
  listAnalyticsCapabilitySpecs,
} from '../adapters/platformAnalyticsAdapters.ts';
import { normalizeContentMetrics } from '../normalization/metricNormalizer.ts';

const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6389';
const ANALYTICS_QUEUE_NAME = 'zunowave-analytics-sync';
const LOCK_TTL_MS = 120_000;

let analyticsRedis: Redis | null = null;
let analyticsQueue: Queue<{ workspaceId: string; syncJobId: string }> | null = null;

function getAnalyticsRedis(): Redis | null {
  if (analyticsRedis) return analyticsRedis;
  try {
    analyticsRedis = new Redis(process.env.REDIS_URL?.trim() || DEFAULT_REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 1000,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    analyticsRedis.on('error', () => {});
    return analyticsRedis;
  } catch {
    return null;
  }
}

export async function closeAnalyticsSyncQueue(): Promise<void> {
  if (analyticsQueue) {
    await analyticsQueue.close().catch(() => {});
    analyticsQueue = null;
  }
  if (analyticsRedis) {
    await analyticsRedis.quit().catch(() => {});
    analyticsRedis = null;
  }
}

export async function ensureAnalyticsCatalogSeeded() {
  const specs = listAnalyticsCapabilitySpecs();
  const providers = [];
  for (const spec of specs) {
    const p = await prisma.analyticsProvider.upsert({
      where: { platform: spec.platform },
      update: {
        displayName: spec.displayName,
        supportsDemographics: spec.supportsDemographics,
        supportsRetentionCurve: spec.supportsRetentionCurve,
        supportsTimeSeries: spec.supportsTimeSeries,
        maxBackfillDays: spec.maxBackfillDays,
        typicalLatencyHours: spec.typicalLatencyHours,
      },
      create: {
        platform: spec.platform,
        displayName: spec.displayName,
        supportsDemographics: spec.supportsDemographics,
        supportsRetentionCurve: spec.supportsRetentionCurve,
        supportsTimeSeries: spec.supportsTimeSeries,
        maxBackfillDays: spec.maxBackfillDays,
        typicalLatencyHours: spec.typicalLatencyHours,
      },
    });
    providers.push(p);
  }
  return providers;
}

export async function connectAnalyticsAccount(params: {
  workspaceId: string;
  userId: string;
  socialAccountConnectionId: string;
}) {
  await ensureAnalyticsCatalogSeeded();

  return withTenantDb(params.workspaceId, async (tx) => {
    const socialConn = await tx.socialAccountConnection.findUnique({
      where: { id: params.socialAccountConnectionId },
      include: { socialAccount: true },
    });
    if (!socialConn) {
      throw new HttpError(404, 'CONNECTION_NOT_FOUND', 'Social account connection not found.');
    }
    if (socialConn.status !== 'ACTIVE') {
      throw new HttpError(409, 'CONNECTION_NOT_ACTIVE', `Social connection is ${socialConn.status}.`);
    }

    const platform = socialConn.socialAccount.platform as AnalyticsPlatformKey;
    const provider = await tx.analyticsProvider.findUnique({ where: { platform } });
    if (!provider) {
      throw new HttpError(404, 'PROVIDER_NOT_FOUND', `Analytics provider ${platform} not found.`);
    }

    const spec = getAnalyticsAdapter(platform).getCapabilitySpec();
    const granted = Array.isArray(socialConn.grantedScopes)
      ? (socialConn.grantedScopes as string[])
      : [];
    const missingScopes = spec.requiredScopes.filter((reqScope) => !granted.includes(reqScope));
    const status = missingScopes.length > 0 ? 'INSUFFICIENT_SCOPES' : 'ACTIVE';

    const existing = await tx.analyticsConnection.findUnique({
      where: { socialAccountConnectionId: socialConn.id },
    });

    const conn = existing
      ? await tx.analyticsConnection.update({
          where: { id: existing.id },
          data: {
            grantedAnalyticsScopes: granted,
            status,
          },
        })
      : await tx.analyticsConnection.create({
          data: {
            workspaceId: params.workspaceId,
            socialAccountConnectionId: socialConn.id,
            providerId: provider.id,
            grantedAnalyticsScopes: granted,
            status,
          },
        });

    await tx.publishingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: 'ANALYTICS_CONNECTED',
        metadataJson: {
          analyticsConnectionId: conn.id,
          platform,
          status,
          missingScopes,
        },
      },
    });

    return { connection: conn, missingScopes };
  });
}

export async function disconnectAnalyticsAccount(params: {
  workspaceId: string;
  userId: string;
  analyticsConnectionId: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const conn = await tx.analyticsConnection.findUnique({
      where: { id: params.analyticsConnectionId },
    });
    if (!conn) {
      throw new HttpError(404, 'ANALYTICS_CONNECTION_NOT_FOUND', 'Analytics connection not found.');
    }

    const updated = await tx.analyticsConnection.update({
      where: { id: conn.id },
      data: { status: 'DISCONNECTED', nextSyncAt: null },
    });

    await tx.analyticsSyncJob.updateMany({
      where: { analyticsConnectionId: conn.id, status: 'QUEUED' },
      data: { status: 'FAILED', errorCode: 'DISCONNECTED', errorMessage: 'Connection disconnected.' },
    });

    await tx.publishingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: 'ANALYTICS_DISCONNECTED',
        metadataJson: { analyticsConnectionId: conn.id },
      },
    });

    return updated;
  });
}

export async function createAnalyticsSyncJob(params: {
  workspaceId: string;
  analyticsConnectionId: string;
  syncType: 'BACKFILL' | 'INCREMENTAL' | 'MANUAL' | 'SCHEDULED';
  windowStart?: Date;
  windowEnd?: Date;
}) {
  const now = new Date();
  const windowEnd = params.windowEnd ?? now;
  const defaultLookbackDays = params.syncType === 'BACKFILL' ? 90 : 3;
  const windowStart =
    params.windowStart ?? new Date(windowEnd.getTime() - defaultLookbackDays * 86_400_000);

  const job = await withTenantDb(params.workspaceId, async (tx) => {
    const conn = await tx.analyticsConnection.findUnique({
      where: { id: params.analyticsConnectionId },
    });
    if (!conn) {
      throw new HttpError(404, 'ANALYTICS_CONNECTION_NOT_FOUND', 'Analytics connection not found.');
    }
    if (conn.status !== 'ACTIVE') {
      throw new HttpError(
        409,
        'ANALYTICS_CONNECTION_NOT_ACTIVE',
        `Cannot sync analytics connection in ${conn.status} state.`
      );
    }

    return tx.analyticsSyncJob.create({
      data: {
        workspaceId: params.workspaceId,
        analyticsConnectionId: conn.id,
        syncType: params.syncType,
        windowStart,
        windowEnd,
        status: 'QUEUED',
      },
    });
  });

  // Enqueue in BullMQ with fail-safe Redis fallback
  if (!analyticsQueue) {
    const client = getAnalyticsRedis();
    if (client) {
      analyticsQueue = new Queue(ANALYTICS_QUEUE_NAME, {
        connection: client,
        defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 2000 } },
      });
    }
  }
  let bullmqJobId = `local-analytics-${job.id}`;
  if (analyticsQueue) {
    try {
      const bJob = await Promise.race([
        analyticsQueue.add(
          'sync-analytics',
          { workspaceId: params.workspaceId, syncJobId: job.id },
          { jobId: `an-sync-${job.id}` }
        ),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1000)),
      ]);
      bullmqJobId = String(bJob.id ?? bullmqJobId);
    } catch {
      // Fail-safe
    }
  }

  return withTenantDb(params.workspaceId, (tx) =>
    tx.analyticsSyncJob.update({
      where: { id: job.id },
      data: { bullmqJobId },
    })
  );
}

export async function runAnalyticsSyncJob(params: {
  workspaceId: string;
  syncJobId: string;
  workerId: string;
  adapterOverride?: AnalyticsProviderAdapter;
}) {
  const now = new Date();
  const lockExpiresAt = new Date(now.getTime() + LOCK_TTL_MS);

  // 1. Acquire distributed worker lock atomically
  const lockState = await withTenantDb(params.workspaceId, async (tx) => {
    const job = await tx.analyticsSyncJob.findUnique({
      where: { id: params.syncJobId },
      include: { connection: { include: { provider: true } } },
    });
    if (!job) throw new HttpError(404, 'SYNC_JOB_NOT_FOUND', 'Analytics sync job not found.');
    if (job.status === 'COMPLETED') {
      return { acquired: false as const, reason: 'ALREADY_COMPLETED', job };
    }
    if (job.connection.status !== 'ACTIVE') {
      return { acquired: false as const, reason: `CONNECTION_${job.connection.status}`, job };
    }
    if (
      job.lockExpiresAt &&
      job.lockExpiresAt.getTime() > now.getTime() &&
      job.lockOwner !== params.workerId
    ) {
      return { acquired: false as const, reason: 'LOCK_HELD_BY_OTHER_WORKER', job };
    }

    const updated = await tx.analyticsSyncJob.updateMany({
      where: {
        id: job.id,
        status: { in: ['QUEUED', 'RUNNING', 'PARTIAL', 'FAILED'] },
        OR: [{ lockExpiresAt: null }, { lockExpiresAt: { lt: now } }, { lockOwner: params.workerId }],
      },
      data: {
        status: 'RUNNING',
        lockOwner: params.workerId,
        lockExpiresAt,
        startedAt: job.startedAt ?? now,
        attemptCount: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      return { acquired: false as const, reason: 'CONCURRENT_LOCK_CONFLICT', job };
    }
    return { acquired: true as const, job };
  });

  if (!lockState.acquired) {
    return { executed: false, reason: lockState.reason, job: lockState.job };
  }

  const job = lockState.job;
  const platform = job.connection.provider.platform as AnalyticsPlatformKey;
  const adapter = params.adapterOverride ?? getAnalyticsAdapter(platform);

  // 2. Decrypt & refresh OAuth token if expired
  const socialConn = await withTenantDb(params.workspaceId, (tx) =>
    tx.socialAccountConnection.findUnique({
      where: { id: job.connection.socialAccountConnectionId },
      include: { credential: true, socialAccount: true },
    })
  );
  if (!socialConn || !socialConn.credential) {
    throw new HttpError(404, 'CREDENTIAL_NOT_FOUND', 'OAuth credential not found.');
  }

  let accessToken = decryptToken({
    ciphertext: socialConn.credential.encryptedAccessToken,
    ivHex: socialConn.credential.ivHex,
    authTagHex: socialConn.credential.authTagHex,
    keyVersion: socialConn.credential.keyVersion,
  });

  if (
    socialConn.credential.accessExpiresAt &&
    socialConn.credential.accessExpiresAt.getTime() <= Date.now() &&
    socialConn.credential.encryptedRefreshToken &&
    socialConn.credential.refreshIvHex &&
    socialConn.credential.refreshAuthTagHex
  ) {
    await withTokenRefreshLock(socialConn.id, async () => {
      const refreshTok = decryptToken({
        ciphertext: socialConn.credential!.encryptedRefreshToken!,
        ivHex: socialConn.credential!.refreshIvHex!,
        authTagHex: socialConn.credential!.refreshAuthTagHex!,
        keyVersion: socialConn.credential!.keyVersion,
      });
      const socialAdapter = getSocialAdapter(platform as SocialPlatformKey);
      const refreshed = await socialAdapter.refreshToken(refreshTok);
      accessToken = refreshed.accessToken;
    });
  }

  // 3. Paginate with cursor checkpointing & bounded rate-limit retries
  let cursor: string | null =
    job.cursorStateJson &&
    typeof job.cursorStateJson === 'object' &&
    !Array.isArray(job.cursorStateJson) &&
    'nextCursor' in job.cursorStateJson
      ? (job.cursorStateJson as { nextCursor: string | null }).nextCursor
      : null;

  let recordsUpserted = job.recordsUpserted;
  let pages = 0;

  try {
    do {
      pages++;
      let pageResult;
      let retries = 0;
      while (true) {
        try {
          pageResult = await adapter.fetchPage({
            accessToken,
            externalAccountId: socialConn.socialAccount.externalAccountId,
            windowStart: job.windowStart,
            windowEnd: job.windowEnd,
            cursor,
            includeDemographics: job.connection.provider.supportsDemographics,
          });
          break;
        } catch (err) {
          if (err instanceof AnalyticsRateLimitError && retries < 2) {
            retries++;
            await new Promise((r) => setTimeout(r, 25));
            continue;
          }
          throw err;
        }
      }

      // Persist page atomically + checkpoint cursor
      await withTenantDb(params.workspaceId, async (tx) => {
        for (const rec of pageResult.contentRecords) {
          const norm = normalizeContentMetrics(platform, rec);
          const freshness =
            Date.now() - rec.metricDate.getTime() <
            job.connection.provider.typicalLatencyHours * 3600_000
              ? 'DELAYED'
              : 'FRESH';

          await tx.contentMetricSnapshot.upsert({
            where: {
              workspaceId_platform_externalContentId_metricDate_granularity: {
                workspaceId: params.workspaceId,
                platform,
                externalContentId: rec.externalContentId,
                metricDate: rec.metricDate,
                granularity: rec.granularity,
              },
            },
            update: {
              views: norm.views,
              impressions: norm.impressions,
              reach: norm.reach,
              likes: norm.likes,
              comments: norm.comments,
              shares: norm.shares,
              saves: norm.saves,
              clicks: norm.clicks,
              watchTimeSec: norm.watchTimeSec,
              avgViewDurationSec: norm.avgViewDurationSec,
              completionRatePct: norm.completionRatePct,
              engagementRatePct: norm.engagementRatePct,
              conversions: norm.conversions,
              metricStatusesJson: norm.metricStatuses as Prisma.InputJsonValue,
              rawMetricsJson: rec.rawMetrics as Prisma.InputJsonValue,
              provenanceJson: norm.provenance as Prisma.InputJsonValue,
              freshnessStatus: freshness,
              executionMode: rec.executionMode,
              sourceApiVersion: rec.sourceApiVersion,
              platformDataAsOf: rec.platformDataAsOf ?? new Date(),
              fetchedAt: new Date(),
            },
            create: {
              workspaceId: params.workspaceId,
              platform,
              externalAccountId: rec.externalAccountId,
              externalContentId: rec.externalContentId,
              metricDate: rec.metricDate,
              granularity: rec.granularity,
              views: norm.views,
              impressions: norm.impressions,
              reach: norm.reach,
              likes: norm.likes,
              comments: norm.comments,
              shares: norm.shares,
              saves: norm.saves,
              clicks: norm.clicks,
              watchTimeSec: norm.watchTimeSec,
              avgViewDurationSec: norm.avgViewDurationSec,
              completionRatePct: norm.completionRatePct,
              engagementRatePct: norm.engagementRatePct,
              conversions: norm.conversions,
              metricStatusesJson: norm.metricStatuses as Prisma.InputJsonValue,
              rawMetricsJson: rec.rawMetrics as Prisma.InputJsonValue,
              provenanceJson: norm.provenance as Prisma.InputJsonValue,
              freshnessStatus: freshness,
              executionMode: rec.executionMode,
              sourceApiVersion: rec.sourceApiVersion,
              platformDataAsOf: rec.platformDataAsOf ?? new Date(),
            },
          });
          recordsUpserted++;

          if (rec.retentionBuckets && rec.retentionBuckets.length > 0) {
            await tx.videoRetentionSnapshot.upsert({
              where: {
                workspaceId_platform_externalContentId: {
                  workspaceId: params.workspaceId,
                  platform,
                  externalContentId: rec.externalContentId,
                },
              },
              update: {
                elapsedRatioBucketsJson: rec.retentionBuckets as Prisma.InputJsonValue,
                fetchedAt: new Date(),
              },
              create: {
                workspaceId: params.workspaceId,
                platform,
                externalContentId: rec.externalContentId,
                elapsedRatioBucketsJson: rec.retentionBuckets as Prisma.InputJsonValue,
              },
            });
          }
        }

        for (const acc of pageResult.accountRecords) {
          await tx.accountMetricSnapshot.upsert({
            where: {
              analyticsConnectionId_metricDate: {
                analyticsConnectionId: job.analyticsConnectionId,
                metricDate: acc.metricDate,
              },
            },
            update: {
              followersTotal: acc.followersTotal !== null ? BigInt(acc.followersTotal) : null,
              followerDelta: acc.followerDelta !== null ? BigInt(acc.followerDelta) : null,
              subscribersTotal: acc.subscribersTotal !== null ? BigInt(acc.subscribersTotal) : null,
              subscriberDelta: acc.subscriberDelta !== null ? BigInt(acc.subscriberDelta) : null,
              profileViews: acc.profileViews !== null ? BigInt(acc.profileViews) : null,
              rawMetricsJson: acc.rawMetrics as Prisma.InputJsonValue,
              executionMode: acc.executionMode,
              fetchedAt: new Date(),
            },
            create: {
              workspaceId: params.workspaceId,
              analyticsConnectionId: job.analyticsConnectionId,
              metricDate: acc.metricDate,
              followersTotal: acc.followersTotal !== null ? BigInt(acc.followersTotal) : null,
              followerDelta: acc.followerDelta !== null ? BigInt(acc.followerDelta) : null,
              subscribersTotal: acc.subscribersTotal !== null ? BigInt(acc.subscribersTotal) : null,
              subscriberDelta: acc.subscriberDelta !== null ? BigInt(acc.subscriberDelta) : null,
              profileViews: acc.profileViews !== null ? BigInt(acc.profileViews) : null,
              rawMetricsJson: acc.rawMetrics as Prisma.InputJsonValue,
              executionMode: acc.executionMode,
            },
          });
          recordsUpserted++;
        }

        for (const dem of pageResult.demographicRecords) {
          await tx.audienceDemographicSnapshot.upsert({
            where: {
              analyticsConnectionId_metricDate_dimensionType: {
                analyticsConnectionId: job.analyticsConnectionId,
                metricDate: dem.metricDate,
                dimensionType: dem.dimensionType,
              },
            },
            update: {
              bucketsJson: dem.buckets as Prisma.InputJsonValue,
              minFollowerThresholdMet: dem.minFollowerThresholdMet,
              executionMode: dem.executionMode,
              fetchedAt: new Date(),
            },
            create: {
              workspaceId: params.workspaceId,
              analyticsConnectionId: job.analyticsConnectionId,
              metricDate: dem.metricDate,
              dimensionType: dem.dimensionType,
              bucketsJson: dem.buckets as Prisma.InputJsonValue,
              minFollowerThresholdMet: dem.minFollowerThresholdMet,
              executionMode: dem.executionMode,
            },
          });
        }

        cursor = pageResult.nextCursor;
        await tx.analyticsSyncJob.update({
          where: { id: job.id },
          data: {
            recordsUpserted,
            cursorStateJson: { nextCursor: cursor, pages } as Prisma.InputJsonValue,
          },
        });
      });
    } while (cursor && pages < 50);

    const completedJob = await withTenantDb(params.workspaceId, async (tx) => {
      const done = await tx.analyticsSyncJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          recordsUpserted,
          lockOwner: null,
          lockExpiresAt: null,
          completedAt: new Date(),
          errorCode: null,
          errorMessage: null,
        },
      });
      await tx.analyticsConnection.update({
        where: { id: job.analyticsConnectionId },
        data: {
          lastSyncedAt: new Date(),
          nextSyncAt: new Date(Date.now() + 6 * 3600_000),
          backfillCompletedUntil:
            job.syncType === 'BACKFILL' ? job.windowStart : job.connection.backfillCompletedUntil,
        },
      });
      return done;
    });

    return { executed: true, job: completedJob, pages };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code =
      err instanceof AnalyticsPermissionError
        ? 'PERMISSION_DENIED'
        : err instanceof AnalyticsRateLimitError
          ? 'RATE_LIMITED'
          : 'SYNC_FAILED';

    await withTenantDb(params.workspaceId, async (tx) => {
      await tx.analyticsSyncJob.update({
        where: { id: job.id },
        data: {
          status: cursor ? 'PARTIAL' : 'FAILED',
          lockOwner: null,
          lockExpiresAt: null,
          errorCode: code,
          errorMessage: msg,
        },
      });
      if (err instanceof AnalyticsPermissionError) {
        await tx.analyticsConnection.update({
          where: { id: job.analyticsConnectionId },
          data: { status: 'INSUFFICIENT_SCOPES' },
        });
      }
    });
    throw err;
  }
}

export async function recoverInterruptedAnalyticsSyncs(params: {
  workspaceId: string;
  workerId: string;
  adapterOverride?: AnalyticsProviderAdapter;
}) {
  const now = new Date();
  const interrupted = await withTenantDb(params.workspaceId, (tx) =>
    tx.analyticsSyncJob.findMany({
      where: {
        status: { in: ['RUNNING', 'PARTIAL'] },
        OR: [{ lockExpiresAt: null }, { lockExpiresAt: { lt: now } }],
      },
      orderBy: { createdAt: 'asc' },
    })
  );

  const results = [];
  for (const job of interrupted) {
    const res = await runAnalyticsSyncJob({
      workspaceId: params.workspaceId,
      syncJobId: job.id,
      workerId: params.workerId,
      adapterOverride: params.adapterOverride,
    });
    results.push({ syncJobId: job.id, executed: res.executed });
  }
  return { recoveredCount: results.length, results };
}
