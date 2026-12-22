import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'crypto';

const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6389';
const QUEUE_NAME = 'zunowave-agent-workflows';

export interface WorkflowJobPayload {
  workspaceId: string;
  userId: string;
  runId: string;
  allowFallback: boolean;
}

let sharedRedis: Redis | null = null;
let sharedQueue: Queue<WorkflowJobPayload> | null = null;

// Fail-safe local lock map when Redis is unavailable
const localLocks = new Map<string, { token: string; expiresAt: number }>();

function getRedisUrl(): string {
  return process.env.REDIS_URL?.trim() || DEFAULT_REDIS_URL;
}

function getRedisClient(): Redis | null {
  if (sharedRedis) return sharedRedis;
  try {
    sharedRedis = new Redis(getRedisUrl(), {
      maxRetriesPerRequest: null,
      connectTimeout: 1500,
      lazyConnect: true,
    });
    sharedRedis.on('error', () => {
      // Handled via fail-safe fallback
    });
    return sharedRedis;
  } catch {
    return null;
  }
}

export async function acquireWorkflowLock(
  runId: string,
  ttlMs = 120_000
): Promise<string | null> {
  const token = randomUUID();
  const key = `zunowave:workflow:lock:${runId}`;
  const client = getRedisClient();

  if (client) {
    try {
      if (client.status === 'wait') {
        await client.connect();
      }
      const res = await client.set(key, token, 'PX', ttlMs, 'NX');
      return res === 'OK' ? token : null;
    } catch {
      // Fall through to local lock if Redis is unreachable
    }
  }

  const now = Date.now();
  const existing = localLocks.get(key);
  if (existing && existing.expiresAt > now) {
    return null;
  }
  localLocks.set(key, { token, expiresAt: now + ttlMs });
  return token;
}

export async function releaseWorkflowLock(runId: string, token: string): Promise<void> {
  const key = `zunowave:workflow:lock:${runId}`;
  const client = getRedisClient();

  if (client && client.status === 'ready') {
    try {
      const current = await client.get(key);
      if (current === token) {
        await client.del(key);
      }
      return;
    } catch {
      // Fall through
    }
  }

  const existing = localLocks.get(key);
  if (existing?.token === token) {
    localLocks.delete(key);
  }
}

export function getWorkflowQueue(): Queue<WorkflowJobPayload> | null {
  if (sharedQueue) return sharedQueue;
  const client = getRedisClient();
  if (!client) return null;

  sharedQueue = new Queue<WorkflowJobPayload>(QUEUE_NAME, {
    connection: client,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 200,
    },
  });
  return sharedQueue;
}

export async function enqueueWorkflowJob(
  payload: WorkflowJobPayload
): Promise<{ jobId: string; queuedInRedis: boolean }> {
  const queue = getWorkflowQueue();
  if (!queue) {
    return { jobId: `local-${payload.runId}`, queuedInRedis: false };
  }

  try {
    const job = await queue.add('execute-workflow', payload, {
      jobId: payload.runId, // Prevents duplicate BullMQ jobs for the same workflow run
    });
    return { jobId: String(job.id ?? payload.runId), queuedInRedis: true };
  } catch {
    return { jobId: `local-${payload.runId}`, queuedInRedis: false };
  }
}

export async function closeWorkflowQueue(): Promise<void> {
  if (sharedQueue) {
    await sharedQueue.close().catch(() => {});
    sharedQueue = null;
  }
  if (sharedRedis) {
    await sharedRedis.quit().catch(() => {});
    sharedRedis = null;
  }
}
