import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6389';
const VIDEO_GEN_QUEUE_NAME = 'zunowave-video-generation';

export interface VideoGenQueuePayload {
  workspaceId: string;
  jobId: string;
}

let vgenRedis: Redis | null = null;
let vgenQueue: Queue<VideoGenQueuePayload> | null = null;

function getVgenRedis(): Redis | null {
  if (vgenRedis) return vgenRedis;
  try {
    vgenRedis = new Redis(process.env.REDIS_URL?.trim() || DEFAULT_REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 1500,
      lazyConnect: true,
    });
    vgenRedis.on('error', () => {
      // Fail-safe
    });
    return vgenRedis;
  } catch {
    return null;
  }
}

export async function enqueueVideoGenerationJob(
  payload: VideoGenQueuePayload
): Promise<{ bullmqJobId: string; queuedInRedis: boolean }> {
  if (!vgenQueue) {
    const client = getVgenRedis();
    if (client) {
      vgenQueue = new Queue<VideoGenQueuePayload>(VIDEO_GEN_QUEUE_NAME, {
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

  if (!vgenQueue) {
    return { bullmqJobId: `local-${payload.jobId}`, queuedInRedis: false };
  }

  try {
    const job = await vgenQueue.add('generate-video', payload, { jobId: payload.jobId });
    return { bullmqJobId: String(job.id ?? payload.jobId), queuedInRedis: true };
  } catch {
    return { bullmqJobId: `local-${payload.jobId}`, queuedInRedis: false };
  }
}

export async function closeVideoGenerationQueue(): Promise<void> {
  if (vgenQueue) {
    await vgenQueue.close().catch(() => {});
    vgenQueue = null;
  }
  if (vgenRedis) {
    await vgenRedis.quit().catch(() => {});
    vgenRedis = null;
  }
}
