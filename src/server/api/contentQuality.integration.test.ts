import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { prisma } from '../db/prisma.ts';

const RUN = `cqual-7c-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 7C Content Evaluation, Fact Verification & Approval Invalidation (Integration)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let workspaceA = '';
  let workspaceB = '';
  let projectA = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `CQ ${tag}`,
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

    cookieA = await register('owner-a');
    cookieB = await register('owner-b');

    const wsResA = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: 'Content QA WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsResA.json()) as { workspace: { id: string } }).workspace.id;

    const wsResB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Content QA WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsResB.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Content QA Project',
    });
    projectA = ((await projRes.json()) as { project: { id: string } }).project.id;
  }, 60_000);

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceA, workspaceB] } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await prisma.$disconnect();
  });

  it('persists 15-dimension evaluation, blocks SSRF claim checks, enforces approval, and invalidates on edit', async () => {
    const evalRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/content-quality/evaluate`,
      {
        projectId: projectA,
        scriptText:
          'In 2025, 78% of teams automated video workflows. This is 100% guaranteed to save time.',
        hasCaptions: false,
      }
    );
    expect(evalRes.status).toBe(201);
    const body = (await evalRes.json()) as {
      evaluation: {
        id: string;
        externalVerifyStatus: string;
        legalCertProvided: boolean;
        claims: Array<{ id: string; status: string }>;
        recommendations: Array<{ id: string; category: string }>;
      };
    };

    expect(body.evaluation.externalVerifyStatus).toBe('BLOCKED');
    expect(body.evaluation.legalCertProvided).toBe(false);
    expect(body.evaluation.claims.length).toBeGreaterThanOrEqual(1);
    expect(body.evaluation.claims[0].status).toBe('NOT_EVALUATED');
    expect(body.evaluation.recommendations.length).toBeGreaterThanOrEqual(1);

    // SSRF protection on claim verification
    const ssrfRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/content-quality/claims/${body.evaluation.claims[0].id}/verify-source`,
      { sourceUrl: 'https://169.254.169.254/latest/meta-data' }
    );
    expect(ssrfRes.status).toBe(400);

    // Applying recommendation without humanApproved=true returns 403
    const unapprovedRec = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/content-quality/recommendations/${body.evaluation.recommendations[0].id}/apply`,
      { humanApproved: false }
    );
    expect(unapprovedRec.status).toBe(403);

    // Approve evaluation
    const appRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/content-quality/evaluations/${body.evaluation.id}/approve`
    );
    expect(appRes.status).toBe(200);

    // Editing content invalidates outdated approval
    const invRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/content-quality/invalidate-approvals`,
      { projectId: projectA, newContentText: 'Updated script text without old claims.' }
    );
    expect(invRes.status).toBe(200);
    expect(((await invRes.json()) as { invalidatedCount: number }).invalidatedCount).toBe(1);

    const refetched = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/content-quality/evaluations/${body.evaluation.id}`
    );
    expect(
      ((await refetched.json()) as { evaluation: { approvalStatus: string } }).evaluation
        .approvalStatus
    ).toBe('INVALIDATED_BY_EDIT');

    // Cross-tenant isolation check
    const cross = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/content-quality/evaluations/${body.evaluation.id}`
    );
    expect(cross.status).toBe(403);
    expect(workspaceB).not.toBe(workspaceA);
  });
});
