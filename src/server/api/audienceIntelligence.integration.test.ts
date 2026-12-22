import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { withTenantDb } from '../db/prisma.ts';

const RUN = `an-9c-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 9C Audience Intelligence & Performance Analysis (Integration)', () => {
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
        name: `Intel ${tag}`,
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

    // Seed controlled YouTube & X snapshots within the last 10 days
    const now = Date.now();
    await withTenantDb(workspaceA, async (tx) => {
      for (let i = 0; i < 6; i++) {
        const d = new Date(now - (6 - i) * 86_400_000);
        await tx.contentMetricSnapshot.create({
          data: {
            workspaceId: workspaceA,
            platform: 'YOUTUBE',
            externalAccountId: 'ch-controlled',
            externalContentId: `yt-${i}`,
            metricDate: d,
            granularity: 'DAY',
            views: BigInt(100 * (i + 1)),
            likes: BigInt(10 * (i + 1)),
            comments: BigInt(2),
            shares: BigInt(1),
            watchTimeSec: BigInt(300 * (i + 1)),
            executionMode: 'SYNTHETIC_FIXTURE',
          },
        });
      }

      await tx.contentMetricSnapshot.create({
        data: {
          workspaceId: workspaceA,
          platform: 'X',
          externalAccountId: 'x-controlled',
          externalContentId: 'x-post-1',
          metricDate: new Date(now - 2 * 86_400_000),
          granularity: 'DAY',
          impressions: BigInt(2000),
          likes: BigInt(80),
          comments: BigInt(10),
          shares: BigInt(10),
          clicks: BigInt(40),
          executionMode: 'SYNTHETIC_FIXTURE',
        },
      });
    });
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('computes per-platform intelligence without mixing incompatible definitions, persists reports, and isolates tenants', async () => {
    const ovRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/analytics/performance/overview?period=30d&timezone=Asia/Kolkata`
    );
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as {
      platformSummaries: Array<{
        platform: string;
        observedTotals: { views: number | null; impressions: number | null };
        calculatedMetrics: {
          engagementRate: { value: number | null; status: string };
          clickThroughRate: { value: number | null; status: string };
        };
        trend: { status: string; direction: string };
      }>;
    };

    const yt = ov.platformSummaries.find((p) => p.platform === 'YOUTUBE')!;
    const x = ov.platformSummaries.find((p) => p.platform === 'X')!;

    expect(yt.observedTotals.views).toBe(2100); // 100+200+300+400+500+600
    expect(yt.trend.status).toBe('DETECTED');
    expect(yt.trend.direction).toBe('UPWARD');
    expect(yt.calculatedMetrics.clickThroughRate.status).toBe('MISSING_INPUT');

    expect(x.observedTotals.impressions).toBe(2000);
    expect(x.calculatedMetrics.engagementRate.value).toBe(5); // (80+10+10)/2000 * 100
    expect(x.calculatedMetrics.clickThroughRate.value).toBe(2); // 40/2000 * 100

    // Content cohorts & breakdowns
    const cohRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/analytics/performance/content?period=30d&timezone=America/New_York`
    );
    expect(cohRes.status).toBe(200);
    const coh = (await cohRes.json()) as {
      topPerforming: Array<{ externalContentId: string; views: number }>;
    };
    expect(coh.topPerforming[0].externalContentId).toBe('yt-5');
    expect(coh.topPerforming[0].views).toBe(600);

    // Audience overview
    const audRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/analytics/audience/overview`
    );
    expect(audRes.status).toBe(200);

    // Generate & persist ContentPerformanceReport
    const repRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/reports/generate`,
      { period: '30d', timeZone: 'UTC' }
    );
    expect(repRes.status).toBe(201);

    // Cross-tenant isolation: User B gets 403
    const crossRes = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/analytics/performance/overview`
    );
    expect(crossRes.status).toBe(403);
  });
});
