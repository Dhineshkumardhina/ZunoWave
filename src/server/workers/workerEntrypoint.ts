import 'dotenv/config';
import http from 'http';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { validateServerEnv, checkRuntimeConnectivity } from '../config/env.ts';
import { prisma } from '../db/prisma.ts';
import { executeMediaJob, type MediaQueuePayload } from '../media/mediaQueue.ts';

/**
 * Containerized background worker entrypoint for ZunoWave.
 * Processes BullMQ media/FFmpeg/Python jobs with graceful SIGTERM shutdown
 * and exposes an internal health endpoint on WORKER_HEALTH_PORT (default 3001).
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
      await executeMediaJob(job.data.workspaceId, job.data.jobId);
    },
    {
      connection,
      concurrency,
      lockDuration: 120_000,
      stalledInterval: 30_000,
    }
  );

  mediaWorker.on('failed', async (job, err) => {
    console.error(`[worker] job=${job?.id ?? 'unknown'} failed:`, err.message);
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

  // Worker heartbeat in Redis (30s TTL refreshed every 10s)
  const heartbeatKey = `zunowave:worker:heartbeat:${process.pid}`;
  const heartbeatTimer = setInterval(() => {
    void connection.set(heartbeatKey, new Date().toISOString(), 'PX', 30_000).catch(() => {});
  }, 10_000);
  heartbeatTimer.unref();

  const healthPort = Number(process.env.WORKER_HEALTH_PORT || 3001);
  const healthServer = http.createServer(async (req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, role: 'worker' }));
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
    console.log(`ZunoWave worker ready (concurrency=${concurrency}, health=:${healthPort})`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] Received ${signal}, draining active jobs...`);
    clearInterval(heartbeatTimer);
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
