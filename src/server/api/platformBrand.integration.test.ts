import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { prisma } from '../db/prisma.ts';

const RUN = `pbrand-7d-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 7D Brand Intelligence & Multi-Platform Variants (Integration)', () => {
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
        name: `PB ${tag}`,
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
      name: 'Brand Platform WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsResA.json()) as { workspace: { id: string } }).workspace.id;

    const wsResB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Brand Platform WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsResB.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Multi-Platform Launch',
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

  it('versions brand profiles, checks brand consistency, creates multi-platform variants, and enforces approval & tenant isolation', async () => {
    // 1. Create Brand Profile v1
    const bp1 = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/brand-profiles`,
      {
        brandName: 'ZunoWave',
        approvedTerminology: ['studio', 'workflow'],
        prohibitedTerminology: ['cheap', 'hack'],
        approvedCtas: ['Start your ZunoWave studio today'],
      }
    );
    expect(bp1.status).toBe(201);
    expect(((await bp1.json()) as { profile: { version: number } }).profile.version).toBe(1);

    // 2. Brand consistency flags prohibited term
    const badCheck = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/brand-consistency/evaluate`,
      { scriptText: 'Use this cheap hack to make videos fast.' }
    );
    expect(badCheck.status).toBe(200);
    const badReport = ((await badCheck.json()) as { report: { compliant: boolean; score: number } }).report;
    expect(badReport.compliant).toBe(false);
    expect(badReport.score).toBeLessThan(80);

    // 3. Create YOUTUBE (16:9) & INSTAGRAM_REELS (9:16) variants for same project
    const ytRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/variants`,
      {
        projectId: projectA,
        platform: 'YOUTUBE',
        aspectRatio: '16:9',
        durationSec: 180,
        baseScript: 'ZunoWave studio transforms your workflow.',
      }
    );
    expect(ytRes.status).toBe(201);
    const ytVar = ((await ytRes.json()) as { variant: { id: string } }).variant;

    const igRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/variants`,
      {
        projectId: projectA,
        platform: 'INSTAGRAM_REELS',
        aspectRatio: '9:16',
        durationSec: 45,
        baseScript: 'ZunoWave studio transforms your workflow.',
      }
    );
    expect(igRes.status).toBe(201);

    // 4. Approve YouTube variant
    const appRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/variants/${ytVar.id}/approve`
    );
    expect(appRes.status).toBe(200);
    expect(
      ((await appRes.json()) as { variant: { approvalStatus: string } }).variant.approvalStatus
    ).toBe('APPROVED');

    // 5. Cross-tenant isolation check
    const cross = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/platform-brand/projects/${projectA}/variants`
    );
    expect(cross.status).toBe(403);
    expect(workspaceB).not.toBe(workspaceA);
  });
});
