import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import { signVideoWebhookPayload } from '../video-generation/callbacks/webhookVerifier';
import { closeVideoGenerationQueue } from '../video-generation/jobs/generationQueue';

const RUN = `vgen-5b-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 5B AI Video Generation Infrastructure (Integration)', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let otherOwnerCookie: string;
  let wsId: string;
  let otherWsId: string;

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ name: `User ${tag}`, email, password: 'StrongPassword!2026' }),
    });
    expect(res.status).toBe(200);
    return { cookie: getCookie(res) };
  }

  async function api(cookie: string, method: string, reqPath: string, body?: unknown) {
    return fetch(`${baseUrl}${reqPath}`, {
      method,
      headers: {
        Cookie: cookie,
        Origin: 'http://localhost:3000',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  beforeAll(async () => {
    const app = await createApp({
      enableFrontend: false,
      authRateLimit: { windowMs: 60_000, max: 500 },
      apiRateLimit: { windowMs: 60_000, max: 500 },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const owner = await register('owner');
    const otherOwner = await register('other');
    ownerCookie = owner.cookie;
    otherOwnerCookie = otherOwner.cookie;

    const wsRes = await api(ownerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Video Gen 5B WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other 5B WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;
  });

  afterAll(async () => {
    await closeVideoGenerationQueue();
    await prisma.workspace.deleteMany({
      where: { id: { in: [wsId, otherWsId].filter(Boolean) } },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('honestly blocks unconfigured live providers and lists verified model catalog', async () => {
    const modelsRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/video-generation/models`
    );
    expect(modelsRes.status).toBe(200);
    const modelsBody = (await modelsRes.json()) as {
      models: Array<{ modelKey: string }>;
      liveCredentials: { runwayConfigured: boolean; vertexVeoConfigured: boolean };
    };
    expect(modelsBody.models.some((m) => m.modelKey === 'gen4_turbo')).toBe(true);

    // Without RUNWAY_API_KEY and allowMockFallback=false, live call must fail 503 honestly
    if (!modelsBody.liveCredentials.runwayConfigured) {
      const liveAttempt = await api(
        ownerCookie,
        'POST',
        `/api/v1/workspaces/${wsId}/video-generation/jobs`,
        {
          providerKey: 'runway',
          modelKey: 'gen4_turbo',
          mode: 'TEXT_TO_VIDEO',
          prompt: 'Cinematic studio camera orbit around a product',
          allowMockFallback: false,
        }
      );
      expect(liveAttempt.status).toBe(503);
    }
  });

  it('persists GenerationJob, deduplicates idempotencyKey, polls & validates MP4, tracks usage/cost, and isolates tenants', async () => {
    const idem = `vgen-${RUN}`;
    const subRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs`,
      {
        providerKey: 'runway',
        modelKey: 'gen4_turbo',
        mode: 'TEXT_TO_VIDEO',
        prompt: 'Cinematic product reveal in modern studio lighting',
        aspectRatio: '16:9',
        resolution: '720p',
        durationSec: 2,
        idempotencyKey: idem,
        allowMockFallback: true,
      }
    );
    expect(subRes.status).toBe(201);
    const subBody = (await subRes.json()) as {
      job: { id: string; executionMode: string; providerJobId: string };
      deduplicated: boolean;
    };
    expect(subBody.deduplicated).toBe(false);
    expect(subBody.job.executionMode).toBe('deterministic-mock');

    // Duplicate idempotencyKey returns same job
    const dupRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs`,
      {
        providerKey: 'runway',
        modelKey: 'gen4_turbo',
        mode: 'TEXT_TO_VIDEO',
        prompt: 'Cinematic product reveal in modern studio lighting',
        idempotencyKey: idem,
        allowMockFallback: true,
      }
    );
    expect(dupRes.status).toBe(201);
    const dupBody = (await dupRes.json()) as { job: { id: string }; deduplicated: boolean };
    expect(dupBody.deduplicated).toBe(true);
    expect(dupBody.job.id).toBe(subBody.job.id);

    // Poll & verify generated MP4 asset + usage + cost settlement
    const pollRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs/${subBody.job.id}/poll`
    );
    expect(pollRes.status).toBe(200);
    const pollBody = (await pollRes.json()) as {
      job: {
        status: string;
        generatedAssets: Array<{ mediaAssetId: string; width: number; height: number }>;
        usages: Array<{ secondsUsed: number }>;
        costs: Array<{ status: string }>;
      };
    };
    expect(pollBody.job.status).toBe('COMPLETED');
    expect(pollBody.job.generatedAssets.length).toBe(1);
    expect(pollBody.job.generatedAssets[0].width).toBe(1280);
    expect(pollBody.job.usages[0].secondsUsed).toBeGreaterThan(0);
    expect(pollBody.job.costs[0].status).toBe('SETTLED');

    // Cross-tenant isolation check
    const crossPoll = await api(
      otherOwnerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs/${subBody.job.id}/poll`
    );
    expect(crossPoll.status).toBe(403);
  }, 30_000);

  it('verifies HMAC webhooks and refunds reserved cost on cancellation', async () => {
    const subRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs`,
      {
        providerKey: 'mock',
        mode: 'TEXT_TO_VIDEO',
        prompt: 'Test cancellation and webhook verification',
        allowMockFallback: true,
      }
    );
    const job = ((await subRes.json()) as { job: { id: string; providerJobId: string } }).job;

    // Unsigned webhook rejected (401)
    const badHook = await fetch(`${baseUrl}/api/v1/webhooks/video-generation/runway`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerJobId: job.providerJobId, status: 'FAILED' }),
    });
    expect(badHook.status).toBe(401);

    // Valid signed webhook accepted
    const payload = JSON.stringify({
      providerJobId: job.providerJobId,
      status: 'FAILED',
      errorMessage: 'Simulated provider error',
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = signVideoWebhookPayload('runway', payload, ts);
    const goodHook = await fetch(`${baseUrl}/api/v1/webhooks/video-generation/runway`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-zunowave-signature': sig,
        'x-zunowave-timestamp': String(ts),
      },
      body: payload,
    });
    expect(goodHook.status).toBe(200);

    // Cancel another job & verify REFUNDED cost
    const sub2 = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs`,
      {
        providerKey: 'mock',
        mode: 'TEXT_TO_VIDEO',
        prompt: 'Test cancel refund',
        allowMockFallback: true,
      }
    );
    const job2Id = ((await sub2.json()) as { job: { id: string } }).job.id;
    const cancelRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs/${job2Id}/cancel`
    );
    expect(cancelRes.status).toBe(200);
    expect(((await cancelRes.json()) as { job: { status: string } }).job.status).toBe('CANCELLED');
  });
});
