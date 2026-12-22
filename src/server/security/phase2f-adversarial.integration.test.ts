import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';

const RUN = `adv-2f-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 2F Independent Adversarial Security Verification', () => {
  let server: Server;
  let baseUrl: string;
  let userACookie: string;
  let userAId: string;
  let userBCookie: string;
  let userBId: string;
  let wsAId: string;
  let wsBId: string;

  async function register(tag: string, extraBody: Record<string, unknown> = {}) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `User ${tag}`,
        email,
        password: 'StrongPassword!2026',
        ...extraBody,
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { user: { id: string; email: string } };
    return { id: data.user.id, email: data.user.email, cookie: getCookie(res) };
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

    // Attempt mass assignment during registration (status/emailVerified)
    const userA = await register('a', { emailVerified: true, status: 'DISABLED' });
    const userB = await register('b');
    userAId = userA.id;
    userACookie = userA.cookie;
    userBId = userB.id;
    userBCookie = userB.cookie;

    const wsARes = await fetch(`${baseUrl}/api/v1/workspaces`, {
      method: 'POST',
      headers: {
        Cookie: userACookie,
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Adv WS A', slug: `${RUN}-ws-a`, type: 'BUSINESS' }),
    });
    wsAId = ((await wsARes.json()) as { workspace: { id: string } }).workspace.id;

    const wsBRes = await fetch(`${baseUrl}/api/v1/workspaces`, {
      method: 'POST',
      headers: {
        Cookie: userBCookie,
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Adv WS B', slug: `${RUN}-ws-b`, type: 'BUSINESS' }),
    });
    wsBId = ((await wsBRes.json()) as { workspace: { id: string } }).workspace.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.workspace.deleteMany({ where: { slug: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.$disconnect();
  });

  it('prevents mass assignment on registration, project creation, project update, and asset registration', async () => {
    // Registration ignored injected emailVerified=true and status=DISABLED
    const dbUserA = await prisma.user.findUniqueOrThrow({ where: { id: userAId } });
    expect(dbUserA.emailVerified).toBe(false);
    expect(dbUserA.status).toBe('ACTIVE');

    // Project creation strips injected workspaceId, createdByUserId, and deletedAt
    const projRes = await fetch(`${baseUrl}/api/v1/workspaces/${wsAId}/projects`, {
      method: 'POST',
      headers: {
        Cookie: userACookie,
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Mass Assignment Test',
        workspaceId: wsBId,
        createdByUserId: userBId,
        deletedAt: new Date().toISOString(),
      }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as {
      project: { id: string; workspaceId: string; createdByUserId: string; deletedAt: string | null };
    };
    expect(project.workspaceId).toBe(wsAId);
    expect(project.createdByUserId).toBe(userAId);
    expect(project.deletedAt).toBeNull();

    // Project update strips injected workspaceId override
    const patchRes = await fetch(`${baseUrl}/api/v1/workspaces/${wsAId}/projects/${project.id}`, {
      method: 'PATCH',
      headers: {
        Cookie: userACookie,
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Updated Safe', workspaceId: wsBId }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { project: { workspaceId: string } };
    expect(patched.project.workspaceId).toBe(wsAId);

    // Asset creation strips injected status, storageKey, and uploadedById
    const assetRes = await fetch(`${baseUrl}/api/v1/workspaces/${wsAId}/assets`, {
      method: 'POST',
      headers: {
        Cookie: userACookie,
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'safe.mp4',
        status: 'Approved',
        storageKey: '../../../etc/passwd',
        uploadedById: userBId,
      }),
    });
    expect(assetRes.status).toBe(201);
    const { asset } = (await assetRes.json()) as {
      asset: { status: string; storageKey: string | null; uploadedById: string };
    };
    expect(asset.status).toBe('Pending');
    expect(asset.storageKey).toBeNull();
    expect(asset.uploadedById).toBe(userAId);
  });

  it('defends against SQL injection payloads in search queries and route parameters', async () => {
    const sqliPayload = encodeURIComponent("' OR '1'='1'; DROP TABLE projects; --");

    const searchRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${wsAId}/projects?search=${sqliPayload}`,
      { headers: { Cookie: userACookie } }
    );
    expect(searchRes.status).toBe(200);
    const data = (await searchRes.json()) as { projects: unknown[] };
    expect(data.projects).toHaveLength(0);

    // SQLi in UUID route param is rejected with 400
    const paramSqli = await fetch(
      `${baseUrl}/api/v1/workspaces/${sqliPayload}/projects`,
      { headers: { Cookie: userACookie } }
    );
    expect(paramSqli.status).toBe(400);

    // Confirm projects table is intact
    expect(await prisma.project.count()).toBeGreaterThanOrEqual(1);
  });

  it('handles malformed JSON requests cleanly with 400 (not 500 or stack trace leakage)', async () => {
    const res = await fetch(`${baseUrl}/api/v1/workspaces`, {
      method: 'POST',
      headers: {
        Cookie: userACookie,
        Origin: 'http://localhost:3000',
        'Content-Type': 'application/json',
      },
      body: '{"name": "broken json',
    });

    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toMatch(/SyntaxError|at\s+\S+\s+\(|node_modules/i);
    const json = JSON.parse(text) as { error: string; code: string };
    expect(json.code).toBe('INVALID_JSON');
  });

  it('never leaks sensitive credentials or internal errors in health or auth endpoints', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthText = await healthRes.text();
    expect(healthText).not.toMatch(/postgresql:\/\/|zunowave_local_dev_pw|BETTER_AUTH_SECRET|GEMINI_API_KEY/i);
  });
});
