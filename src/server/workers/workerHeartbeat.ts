import crypto from 'crypto';
import os from 'os';

export interface WorkerHeartbeatRecord {
  service: string;
  instanceId: string;
  workerRole: string;
  startedAt: string;
  lastHeartbeatAt: string;
  expiresAt: string;
  status: 'RUNNING' | 'STOPPED';
}

export interface HeartbeatStore {
  set(key: string, value: string, ttlMs: number): Promise<void>;
}

export function buildWorkerInstanceId(
  env: NodeJS.ProcessEnv = process.env,
  hostname = os.hostname(),
  pid = process.pid
): string {
  const explicit = env.WORKER_INSTANCE_ID?.trim();
  if (explicit) return explicit;
  return `${hostname}-${pid}-${crypto.randomUUID().slice(0, 8)}`;
}

export function isHeartbeatStale(
  record: WorkerHeartbeatRecord,
  nowMs = Date.now()
): boolean {
  if (record.status === 'STOPPED') return true;
  return Date.parse(record.expiresAt) <= nowMs;
}

export function createWorkerHeartbeatTracker(params: {
  store: HeartbeatStore;
  service?: string;
  workerRole?: string;
  instanceId?: string;
  ttlMs?: number;
}) {
  const service = params.service ?? 'zunowave-worker';
  const workerRole = params.workerRole ?? 'media-ffmpeg';
  const instanceId = params.instanceId ?? buildWorkerInstanceId();
  const ttlMs = params.ttlMs ?? 30_000;
  const startedAt = new Date().toISOString();
  const key = `zunowave:worker:heartbeat:${instanceId}`;

  async function writeRecord(status: 'RUNNING' | 'STOPPED', nowMs = Date.now()) {
    const record: WorkerHeartbeatRecord = {
      service,
      instanceId,
      workerRole,
      startedAt,
      lastHeartbeatAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + ttlMs).toISOString(),
      status,
    };
    await params.store.set(key, JSON.stringify(record), ttlMs);
    return record;
  }

  return {
    key,
    instanceId,
    beat: (nowMs?: number) => writeRecord('RUNNING', nowMs),
    markStopped: (nowMs?: number) => writeRecord('STOPPED', nowMs),
  };
}
