import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { withTenantDb } from '../db/prisma.ts';

const RUN = `an-9d-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 9D Performance Optimization, Experimentation & Memory Feedback (Integration)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let workspaceA = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `Opt ${tag}`,
        email,
        password: 'StrongPassword!2026',
      }),
    });
    expect(res.status).toBe(200);
    return getCookie(res);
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

    cookieA = await register('a');
    cookieB = await register('b');

    const wsA = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: `${RUN} WS A`,
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsA.json()) as { workspace: { id: string } }).workspace.id;

    await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: `${RUN} WS B`,
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });

    // Seed 7 days of YouTube analytics snapshots
    const now = Date.now();
    await withTenantDb(workspaceA, async (tx) => {
      for (let i = 0; i < 7; i++) {
        await tx.contentMetricSnapshot.create({
          data: {
            workspaceId: workspaceA,
            platform: 'YOUTUBE',
            externalAccountId: 'ch-opt',
            externalContentId: `opt-vid-${i}`,
            metricDate: new Date(now - (7 - i) * 86_400_000),
            granularity: 'DAY',
            views: BigInt(1000 - i * 80), // downward trend
            likes: BigInt(40),
            comments: BigInt(5),
            shares: BigInt(2),
            executionMode: 'SYNTHETIC_FIXTURE',
          },
        });
      }
    });
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('generates evidence-backed recommendations, gates memory updates on human approval, and evaluates experiments', async () => {
    // 1. Generate recommendations
    const recRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/recommendations/generate`,
      { period: '30d', timeZone: 'UTC' }
    );
    expect(recRes.status).toBe(201);
    const recBody = (await recRes.json()) as {
      recommendations: Array<{ id: string; category: string; status: string }>;
    };
    expect(recBody.recommendations.length).toBeGreaterThan(0);
    const targetRec = recBody.recommendations[0];
    expect(targetRec.status).toBe('OPEN');

    // 2. Accept recommendation -> writes to workspace agent memory
    const accRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/recommendations/${targetRec.id}/review`,
      { action: 'ACCEPT', editedRationale: 'Human-edited hook test strategy.' }
    );
    expect(accRes.status).toBe(200);

    const memRow = await withTenantDb(workspaceA, (tx) =>
      tx.memoryEntry.findFirst({
        where: { memoryKey: `perf_insight_${targetRec.id}`, deletedAt: null },
      })
    );
    expect(memRow).not.toBeNull();

    // 3. Revert recommendation -> removes memory entry
    const revRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/recommendations/${targetRec.id}/review`,
      { action: 'REVERT' }
    );
    expect(revRes.status).toBe(200);
    const memAfterRevert = await withTenantDb(workspaceA, (tx) =>
      tx.memoryEntry.findFirst({
        where: { memoryKey: `perf_insight_${targetRec.id}`, deletedAt: null },
      })
    );
    expect(memAfterRevert).toBeNull();

    // 4. Forecasting endpoint
    const fcRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/forecast`,
      { platform: 'YOUTUBE', period: '30d', horizonDays: 5 }
    );
    expect(fcRes.status).toBe(200);
    const fcBody = (await fcRes.json()) as { forecast: { status: string; predictions: unknown[] } };
    expect(fcBody.forecast.status).toBe('FORECASTED');
    expect(fcBody.forecast.predictions).toHaveLength(5);

    // 5. Controlled Experimentation: insufficient sample vs statistically significant randomized test
    const expRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/experiments`,
      {
        name: 'Hook Test A vs B',
        hypothesis: 'Question hook improves CTR over statement hook',
        variableType: 'HOOK',
        variants: [
          { key: 'A', label: 'Statement Hook', experimentType: 'RANDOMIZED' },
          { key: 'B', label: 'Question Hook', experimentType: 'RANDOMIZED' },
        ],
        primaryMetric: 'engagement_rate',
        minSampleSize: 200,
      }
    );
    expect(expRes.status).toBe(201);
    const expId = ((await expRes.json()) as { experiment: { id: string } }).experiment.id;

    // Small sample -> INSUFFICIENT_SAMPLE
    const smallEval = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/experiments/${expId}/evaluate`,
      {
        observations: [
          { variantKey: 'A', trials: 20, successes: 2, isRandomized: true },
          { variantKey: 'B', trials: 20, successes: 6, isRandomized: true },
        ],
      }
    );
    expect(smallEval.status).toBe(201);
    const smallBody = (await smallEval.json()) as {
      result: { isStatisticallySignificant: boolean; conclusionNote: string };
    };
    expect(smallBody.result.isStatisticallySignificant).toBe(false);
    expect(smallBody.result.conclusionNote).toMatch(/INSUFFICIENT_SAMPLE/);

    // Large randomized sample -> significant winner B
    const bigEval = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/experiments/${expId}/evaluate`,
      {
        observations: [
          { variantKey: 'A', trials: 500, successes: 25, isRandomized: true },
          { variantKey: 'B', trials: 500, successes: 65, isRandomized: true },
        ],
      }
    );
    expect(bigEval.status).toBe(201);
    const bigBody = (await bigEval.json()) as {
      result: { isStatisticallySignificant: boolean; winningVariantKey: string };
    };
    expect(bigBody.result.isStatisticallySignificant).toBe(true);
    expect(bigBody.result.winningVariantKey).toBe('B');

    // Stop experiment
    const stopRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/experiments/${expId}/stop`
    );
    expect(stopRes.status).toBe(200);

    // Cross-tenant isolation: User B gets 403
    const crossRes = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/analytics/recommendations`
    );
    expect(crossRes.status).toBe(403);
  });
});
