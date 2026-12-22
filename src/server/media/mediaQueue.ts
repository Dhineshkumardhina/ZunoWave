import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { withTenantDb } from '../db/prisma.ts';
import { assertWorkspaceEntitlement } from '../billing/entitlementService.ts';
import { HttpError } from '../http/errors.ts';
import { generateTraceId } from '../observability/logger.ts';
import type { SupportedMediaType } from './magicBytes.ts';
import { extractMediaMetadata } from './mediaMetadata.ts';
import { readMediaObject, resolveSafeStoragePath } from './mediaStorage.ts';

export const MEDIA_JOB_TYPES = [
  'MEDIA_INSPECT',
  'THUMBNAIL_GENERATION',
  'AUDIO_METADATA',
  'VIDEO_METADATA',
  'RENDER_JOB',
] as const;

export type MediaJobType = (typeof MEDIA_JOB_TYPES)[number];

export interface MediaQueuePayload {
  workspaceId: string;
  jobId: string;
  mediaAssetId: string;
  jobType: MediaJobType;
  traceId?: string;
}

const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6389';
const MEDIA_QUEUE_NAME = 'zunowave-media-processing';

let mediaRedis: Redis | null = null;
let mediaQueue: Queue<MediaQueuePayload> | null = null;

function getMediaRedis(): Redis | null {
  if (mediaRedis) return mediaRedis;
  try {
    mediaRedis = new Redis(process.env.REDIS_URL?.trim() || DEFAULT_REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 1500,
      lazyConnect: true,
    });
    mediaRedis.on('error', () => {
      // Fail-safe: DB job record remains recoverable even if Redis disconnects
    });
    return mediaRedis;
  } catch {
    return null;
  }
}

export function getMediaQueue(): Queue<MediaQueuePayload> | null {
  if (mediaQueue) return mediaQueue;
  const client = getMediaRedis();
  if (!client) return null;
  mediaQueue = new Queue<MediaQueuePayload>(MEDIA_QUEUE_NAME, {
    connection: client,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 200,
    },
  });
  return mediaQueue;
}

export async function enqueueMediaJob(params: {
  workspaceId: string;
  userId: string;
  mediaAssetId: string;
  jobType: MediaJobType;
  idempotencyKey?: string;
  traceId?: string;
}) {
  const maxPerWorkspace = Math.max(1, Number(process.env.MAX_ACTIVE_MEDIA_JOBS_PER_WORKSPACE || '10'));
  const maxGlobalDepth = Math.max(10, Number(process.env.MAX_GLOBAL_MEDIA_QUEUE_DEPTH || '500'));

  await assertWorkspaceEntitlement(params.workspaceId, { kind: 'CONCURRENT_JOBS' });

  const queue = getMediaQueue();
  const checkBackpressure =
    process.env.ENFORCE_QUEUE_BACKPRESSURE === 'true' ||
    (process.env.NODE_ENV !== 'test' && !process.env.VITEST);
  if (queue && checkBackpressure) {
    try {
      const waiting = await queue.getWaitingCount();
      if (waiting >= maxGlobalDepth) {
        throw new HttpError(
          503,
          'QUEUE_BACKPRESSURE',
          'Media processing queue is at capacity; please retry shortly.'
        );
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
    }
  }

  const job = await withTenantDb(params.workspaceId, async (tx) => {
    if (params.idempotencyKey) {
      const existing = await tx.mediaProcessingJob.findFirst({
        where: { idempotencyKey: params.idempotencyKey },
      });
      if (existing) return existing;
    }

    const activeCount = await tx.mediaProcessingJob.count({
      where: { status: { in: ['QUEUED', 'PROCESSING'] } },
    });
    if (activeCount >= maxPerWorkspace) {
      throw new HttpError(
        429,
        'TENANT_QUEUE_LIMIT_EXCEEDED',
        `Workspace active media job limit (${maxPerWorkspace}) reached.`
      );
    }

    return tx.mediaProcessingJob.create({
      data: {
        workspaceId: params.workspaceId,
        mediaAssetId: params.mediaAssetId,
        createdById: params.userId,
        jobType: params.jobType,
        status: 'QUEUED',
        progressPct: 0,
        idempotencyKey: params.idempotencyKey ?? null,
      },
    });
  });

  let bullmqJobId = `local-${job.id}`;
  if (queue) {
    try {
      const queued = await queue.add(
        params.jobType,
        {
          workspaceId: params.workspaceId,
          jobId: job.id,
          mediaAssetId: params.mediaAssetId,
          jobType: params.jobType,
          traceId: params.traceId ?? generateTraceId(),
        },
        { jobId: job.id }
      );
      bullmqJobId = String(queued.id ?? job.id);
    } catch {
      // Keep local fallback ID
    }
  }

  return withTenantDb(params.workspaceId, (tx) =>
    tx.mediaProcessingJob.update({
      where: { id: job.id },
      data: { bullmqJobId },
    })
  );
}

export async function executeMediaJob(workspaceId: string, jobId: string) {
  const job = await withTenantDb(workspaceId, (tx) =>
    tx.mediaProcessingJob.findUnique({
      where: { id: jobId },
      include: { mediaAsset: true },
    })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Media job not found.');

  await withTenantDb(workspaceId, (tx) =>
    tx.mediaProcessingJob.update({
      where: { id: jobId },
      data: {
        status: 'PROCESSING',
        progressPct: 25,
        attempts: { increment: 1 },
        startedAt: job.startedAt ?? new Date(),
        errorMessage: null,
      },
    })
  );

  try {
    const buffer = await readMediaObject(job.mediaAsset.storageKey);
    const resolvedPath = resolveSafeStoragePath(job.mediaAsset.storageKey);
    const meta = await extractMediaMetadata(
      buffer,
      job.mediaAsset.mediaType as SupportedMediaType,
      resolvedPath
    );

    await withTenantDb(workspaceId, async (tx) => {
      await tx.mediaAsset.update({
        where: { id: job.mediaAssetId },
        data: {
          durationSec: meta.durationSec,
          width: meta.width,
          height: meta.height,
          sampleRate: meta.sampleRate,
          channels: meta.channels,
          metadataJson: meta.extra as object,
        },
      });

      await tx.mediaProcessingJob.update({
        where: { id: jobId },
        data: {
          status: 'COMPLETED',
          progressPct: 100,
          resultJson: {
            jobType: job.jobType,
            probeEngine: meta.probeEngine,
            ...meta.extra,
          } as object,
          completedAt: new Date(),
        },
      });
    });

    return withTenantDb(workspaceId, (tx) =>
      tx.mediaProcessingJob.findUniqueOrThrow({ where: { id: jobId } })
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Media job failed';
    await withTenantDb(workspaceId, (tx) =>
      tx.mediaProcessingJob.update({
        where: { id: jobId },
        data: {
          status: 'FAILED',
          errorMessage: msg,
          completedAt: new Date(),
        },
      })
    );
    throw err;
  }
}

export async function recoverMediaJob(workspaceId: string, jobId: string) {
  const job = await withTenantDb(workspaceId, (tx) =>
    tx.mediaProcessingJob.findUnique({ where: { id: jobId } })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Media job not found.');
  if (job.attempts >= job.maxAttempts) {
    throw new HttpError(409, 'MAX_ATTEMPTS_EXCEEDED', 'Media job exceeded maximum retry attempts.');
  }
  return executeMediaJob(workspaceId, jobId);
}

export async function closeMediaQueue(): Promise<void> {
  if (mediaQueue) {
    await mediaQueue.close().catch(() => {});
    mediaQueue = null;
  }
  if (mediaRedis) {
    await mediaRedis.quit().catch(() => {});
    mediaRedis = null;
  }
}
