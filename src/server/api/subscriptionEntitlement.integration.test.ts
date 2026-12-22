import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { withTenantDb } from '../db/prisma.ts';
import {
  expireDueSubscriptions,
  transitionSubscriptionPaymentFailure,
} from '../billing/subscriptionService.ts';

const RUN = `sub-10b-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 10B Subscription & Entitlement Engine (Integration)', () => {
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
        name: `Sub ${tag}`,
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
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces trial limits, upgrades, preserves data on downgrade, handles cancellation/grace/expiration, and isolates tenants', async () => {
    // 1. List plans
    const plansRes = await api(cookieA, 'GET', `/api/v1/workspaces/${workspaceA}/billing/plans`);
    expect(plansRes.status).toBe(200);
    const plansBody = (await plansRes.json()) as { plans: Array<{ code: string }> };
    expect(plansBody.plans.map((p) => p.code)).toEqual([
      'FREE_TRIAL',
      'PERSONAL',
      'BUSINESS',
      'AGENCY',
    ]);

    // 2. Start FREE_TRIAL (maxProjects = 2, maxExportResolution = '720p')
    const trialRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/billing/subscription/trial`,
      { trialDays: 14 }
    );
    expect(trialRes.status).toBe(201);

    // Create 2 allowed projects, 3rd is blocked (403 ENTITLEMENT_LIMIT_EXCEEDED)
    const p1 = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Trial Proj 1',
    });
    expect(p1.status).toBe(201);
    const p2 = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Trial Proj 2',
    });
    expect(p2.status).toBe(201);
    const p3 = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Trial Proj 3 Blocked',
    });
    expect(p3.status).toBe(403);

    // 4K render is blocked on FREE_TRIAL
    const render4k = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/video/render-jobs`,
      {
        projectId: ((await p1.json()) as { project: { id: string } }).project.id,
        aspectRatio: '16:9',
        resolution: '4K',
        clips: [{ assetId: '00000000-0000-4000-8000-000000000001', startSec: 0, endSec: 5, transition: 'none' }],
      }
    );
    expect(render4k.status).toBe(403);

    // 3. Activate PERSONAL, then UPGRADE to BUSINESS -> 3rd project now succeeds
    const actRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/billing/subscription/activate`,
      { planCode: 'PERSONAL', billingInterval: 'MONTHLY' }
    );
    expect(actRes.status).toBe(201);

    const upgRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/billing/subscription/upgrade`,
      { targetPlanCode: 'BUSINESS', billingInterval: 'ANNUAL' }
    );
    expect(upgRes.status).toBe(200);

    const p3After = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Business Proj 3',
    });
    expect(p3After.status).toBe(201);

    // 4. Schedule DOWNGRADE to PERSONAL and renew -> existing 3 projects remain accessible!
    const downRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/billing/subscription/downgrade`,
      { targetPlanCode: 'PERSONAL', billingInterval: 'MONTHLY' }
    );
    expect(downRes.status).toBe(200);

    const renewRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/billing/subscription/renew`,
      {}
    );
    expect(renewRes.status).toBe(200);
    const renewBody = (await renewRes.json()) as {
      subscription: { planVersion: { plan: { code: string } } };
    };
    expect(renewBody.subscription.planVersion.plan.code).toBe('PERSONAL');

    const projList = await api(cookieA, 'GET', `/api/v1/workspaces/${workspaceA}/projects`);
    expect(projList.status).toBe(200);
    const projListBody = (await projList.json()) as { projects: unknown[] };
    expect(projListBody.projects.length).toBeGreaterThanOrEqual(3);

    // 5. Cancellation request separates cancelAtPeriodEnd from CANCELLED
    const cancelReq = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/billing/subscription/cancel`,
      { immediate: false }
    );
    expect(cancelReq.status).toBe(200);
    const cancelBody = (await cancelReq.json()) as {
      subscription: { status: string; cancelAtPeriodEnd: boolean };
    };
    expect(cancelBody.subscription.status).toBe('ACTIVE');
    expect(cancelBody.subscription.cancelAtPeriodEnd).toBe(true);

    // 6. Payment failure -> GRACE_PERIOD -> EXPIRED blocks new project creation
    await transitionSubscriptionPaymentFailure({ workspaceId: workspaceA, stage: 'GRACE_PERIOD' });
    await withTenantDb(workspaceA, (tx) =>
      tx.subscription.updateMany({
        data: { graceEndsAt: new Date(Date.now() - 60_000) },
      })
    );
    const expRes = await expireDueSubscriptions(workspaceA);
    expect(expRes.expiredCount).toBe(1);

    const blockedAfterExp = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/projects`,
      { title: 'Expired Blocked' }
    );
    expect(blockedAfterExp.status).toBe(403);

    // 7. Billing audit history & Cross-tenant isolation (403)
    const histRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/billing/history`
    );
    expect(histRes.status).toBe(200);
    const histBody = (await histRes.json()) as { history: unknown[] };
    expect(histBody.history.length).toBeGreaterThanOrEqual(6);

    const crossRes = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/billing/subscription`
    );
    expect(crossRes.status).toBe(403);
  });
});
