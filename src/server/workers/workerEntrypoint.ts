import 'dotenv/config';
import http from 'http';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { validateServerEnv, checkRuntimeConnectivity } from '../config/env.ts';
import { prisma } from '../db/prisma.ts';
import { executeMediaJob, type MediaQueuePayload } from '../media/mediaQueue.ts';
import { logStructured } from '../observability/logger.ts';
import { recordWorkerJob } from '../observability/metrics.ts';
import { createWorkerHeartbeatTracker } from './workerHeartbeat.ts';

/**
 * Containerized background worker entrypoint for ZunoWave.
 * Processes BullMQ media/FFmpeg/Python jobs with unique instance heartbeats,
 * traceId propagation, dead-letter routing, and graceful SIGTERM shutdown.
 */
async function main() {
  const env = validateServerEnv();
  if (!env.redisUrl) {
    throw new Error('REDIS_URL must be configured to run the ZunoWave worker.');
  }

  const connection = new Redis(env.redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });

  const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY || '2'));
  const dlq = new Queue('zunowave-media-dlq', { connection });
  const mediaWorker = new Worker<MediaQueuePayload>(
    'zunowave-media-processing',
    async (job) => {
      const startedAt = Date.now();
      logStructured('info', {
        event: 'worker_job_started',
        jobId: job.data.jobId,
        traceId: job.data.traceId,
        workspaceId: job.data.workspaceId,
        jobType: job.data.jobType,
      });
      await executeMediaJob(job.data.workspaceId, job.data.jobId);
      recordWorkerJob(true);
      logStructured('info', {
        event: 'worker_job_completed',
        jobId: job.data.jobId,
        traceId: job.data.traceId,
        workspaceId: job.data.workspaceId,
        durationMs: Date.now() - startedAt,
      });
    },
    {
      connection,
      concurrency,
      lockDuration: 120_000,
      stalledInterval: 30_000,
    }
  );

  mediaWorker.on('failed', async (job, err) => {
    recordWorkerJob(false);
    logStructured('error', {
      event: 'worker_job_failed',
      jobId: job?.data?.jobId ?? String(job?.id ?? 'unknown'),
      traceId: job?.data?.traceId,
      workspaceId: job?.data?.workspaceId,
      errorClassification: err.name || 'WORKER_JOB_ERROR',
      message: err.message,
    });
    if (job && job.attemptsMade >= (job.opts.attempts ?? 3)) {
      await dlq
        .add('dead-letter', {
          originalJobId: job.id,
          payload: job.data,
          error: err.message,
          failedAt: new Date().toISOString(),
        })
        .catch(() => {});
    }
  });

  const heartbeat = createWorkerHeartbeatTracker({
    service: 'zunowave-worker',
    workerRole: process.env.WORKER_ROLE || 'media-ffmpeg',
    ttlMs: 30_000,
    store: {
      set: async (key, value, ttlMs) => {
        await connection.set(key, value, 'PX', ttlMs);
      },
    },
  });

  await heartbeat.beat().catch(() => {});
  const heartbeatTimer = setInterval(() => {
    void heartbeat.beat().catch(() => {});
  }, 10_000);
  heartbeatTimer.unref();

  const healthPort = Number(process.env.WORKER_HEALTH_PORT || 3001);
  const healthServer = http.createServer(async (req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, role: 'worker', instanceId: heartbeat.instanceId }));
      return;
    }
    if (req.url === '/readyz') {
      const status = await checkRuntimeConnectivity(env);
      res.writeHead(status.ok ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(status));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  healthServer.listen(healthPort, '0.0.0.0', () => {
    console.log(
      `ZunoWave worker ready (instance=${heartbeat.instanceId}, concurrency=${concurrency}, health=:${healthPort})`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] Received ${signal}, draining active jobs...`);
    clearInterval(heartbeatTimer);
    await heartbeat.markStopped().catch(() => {});
    healthServer.close();
    await mediaWorker.close();
    await dlq.close().catch(() => {});
    connection.disconnect();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[worker] Fatal startup error:', err);
  process.exit(1);
});
