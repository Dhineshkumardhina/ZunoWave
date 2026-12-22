import { describe, expect, it } from 'vitest';
import {
  buildWorkerInstanceId,
  createWorkerHeartbeatTracker,
  isHeartbeatStale,
  type WorkerHeartbeatRecord,
} from './workerHeartbeat.ts';

describe('Worker Heartbeat Correctness (Phase 11E.1)', () => {
  it('assigns distinct heartbeat keys when two containers share PID 1', async () => {
    const storeMap = new Map<string, string>();
    const store = {
      set: async (key: string, value: string) => {
        storeMap.set(key, value);
      },
    };

    const id1 = buildWorkerInstanceId({}, 'worker-a', 1);
    const id2 = buildWorkerInstanceId({}, 'worker-b', 1);
    expect(id1).not.toBe(id2);

    const w1 = createWorkerHeartbeatTracker({ store, instanceId: id1, ttlMs: 30_000 });
    const w2 = createWorkerHeartbeatTracker({ store, instanceId: id2, ttlMs: 30_000 });

    const r1 = await w1.beat(1_000_000);
    const r2 = await w2.beat(1_000_000);

    expect(storeMap.size).toBe(2);
    expect(r1.status).toBe('RUNNING');
    expect(r2.status).toBe('RUNNING');
    expect(isHeartbeatStale(r1, 1_010_000)).toBe(false);
    expect(isHeartbeatStale(r1, 1_035_000)).toBe(true);

    const stopped = await w1.markStopped(1_015_000);
    expect(stopped.status).toBe('STOPPED');
    expect(isHeartbeatStale(stopped as WorkerHeartbeatRecord, 1_015_000)).toBe(true);
  });
});
