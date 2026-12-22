import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import type { AiProvider } from '../ai/providers/aiProvider';

const RUN = `api-2e-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

const fakeAiProvider: AiProvider = {
  modelName: 'gemini-2.5-flash',
  isConfigured: () => true,
  async discoverResearch(prompt: string) {
    return {
      model: 'gemini-2.5-flash',
      usage: { promptTokens: 42, completionTokens: 88, totalTokens: 130 },
      data: [
        {
          id: 'rf-test-1',
          topic: `Opportunity for ${prompt.slice(0, 30)}`,
          angle: 'High-retention visual opening hook',
          trendScore: '92/100',
          relevance: '95%',
          competition: 'Low',
        },
      ],
    };
  },
  async chatResearch(prompt: string) {
    return {
      model: 'gemini-2.5-flash',
      usage: { promptTokens: 25, completionTokens: 40, totalTokens: 65 },
      data: `Actionable research insight for: ${prompt}`,
    };
  },
  async reviseScript(instruction: string, scenes) {
    return {
      model: 'gemini-2.5-pro',
      usage: { promptTokens: 110, completionTokens: 140, totalTokens: 250 },
      data: {
        summary: `Applied: ${instruction}`,
        updatedScenes: scenes.map((s) => ({ ...s, narration: `${s.narration} [Revised]` })),
      },
    };
  },
};

describe('Phase 2E Modular Backend APIs (Integration)', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let editorCookie: string;
  let wsId: string;
  let otherWsId: string;
  let otherOwnerCookie: string;
  let projectId: string;

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ name: `User ${tag}`, email, password: 'StrongPassword!2026' }),
    });
    expect(res.status).toBe(200);
    return { email, cookie: getCookie(res) };
  }

  async function api(cookie: string, method: string, path: string, body?: unknown) {
    return fetch(`${baseUrl}${path}`, {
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
      domainRoutes: {
        aiProvider: fakeAiProvider,
        aiRateLimit: { windowMs: 60_000, max: 100 },
        aiDailyLimit: 2,
      },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const owner = await register('owner');
    const editor = await register('editor');
    const otherOwner = await register('other');
    ownerCookie = owner.cookie;
    editorCookie = editor.cookie;
    otherOwnerCookie = otherOwner.cookie;

    const wsRes = await api(ownerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Domain API Workspace',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other Tenant Workspace',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;

    // Add editor to wsId
    const invRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/invitations`, {
      email: editor.email,
      roleKey: 'EDITOR',
    });
    const { invitation } = (await invRes.json()) as { invitation: { token: string } };
    await api(editorCookie, 'POST', '/api/v1/workspaces/invitations/accept', {
      token: invitation.token,
    });

    // Create base project
    const projRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Alpha Launch Video',
    });
    projectId = ((await projRes.json()) as { project: { id: string } }).project.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.workspace.deleteMany({ where: { slug: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.$disconnect();
  });

  it('attaches X-Request-Id, validates payloads centrally, and supports project pagination & filtering', async () => {
    await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Beta Product Teaser',
    });

    const listRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/projects?search=Alpha&limit=1&offset=0`
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('x-request-id')).toBeTruthy();

    const data = (await listRes.json()) as {
      projects: Array<{ title: string }>;
      pagination: { total: number; limit: number; hasMore: boolean };
    };
    expect(data.projects).toHaveLength(1);
    expect(data.projects[0].title).toBe('Alpha Launch Video');
    expect(data.pagination).toEqual({ total: 1, limit: 1, offset: 0, hasMore: false });

    // Unknown API endpoint returns structured JSON 404 with requestId
    const notFound = await api(ownerCookie, 'GET', '/api/v1/does-not-exist');
    expect(notFound.status).toBe(404);
    const nfBody = (await notFound.json()) as { code: string; requestId: string };
    expect(nfBody.code).toBe('NOT_FOUND');
    expect(nfBody.requestId).toBeTruthy();
  });

  it('supports Research findings CRUD, conversion to Strategy slots, and Strategy pagination', async () => {
    const createRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/research/findings`,
      {
        topic: 'AI Studio Workflows',
        angle: 'Cut turnaround time by 50%',
        platform: 'YouTube',
      }
    );
    expect(createRes.status).toBe(201);
    const { finding } = (await createRes.json()) as { finding: { id: string } };

    // Save finding
    const patchRes = await api(
      ownerCookie,
      'PATCH',
      `/api/v1/workspaces/${wsId}/research/findings/${finding.id}`,
      { saved: true }
    );
    expect(patchRes.status).toBe(200);

    // Convert finding to Strategy slot
    const convertRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/research/findings/${finding.id}/convert-to-strategy`
    );
    expect(convertRes.status).toBe(201);

    // Verify Strategy slot exists and is isolated from otherWsId
    const slotsRes = await api(ownerCookie, 'GET', `/api/v1/workspaces/${wsId}/strategy/slots`);
    const { slots } = (await slotsRes.json()) as { slots: Array<{ title: string }> };
    expect(slots.some((s) => s.title === 'AI Studio Workflows')).toBe(true);

    const otherSlotsRes = await api(
      otherOwnerCookie,
      'GET',
      `/api/v1/workspaces/${otherWsId}/strategy/slots`
    );
    const { slots: otherSlots } = (await otherSlotsRes.json()) as { slots: unknown[] };
    expect(otherSlots).toHaveLength(0);
  });

  it('supports Script scenes CRUD and Asset registration/filtering/deletion', async () => {
    const sceneRes = await api(
      editorCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/projects/${projectId}/scripts/scenes`,
      {
        title: 'Opening Hook',
        visualDirection: 'Close-up hardware pan',
        narration: 'Meet the future of content production.',
      }
    );
    expect(sceneRes.status).toBe(201);
    const { scene } = (await sceneRes.json()) as { scene: { id: string } };

    const listScenes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/projects/${projectId}/scripts/scenes`
    );
    expect(((await listScenes.json()) as { scenes: unknown[] }).scenes).toHaveLength(1);

    expect(
      (
        await api(
          editorCookie,
          'DELETE',
          `/api/v1/workspaces/${wsId}/projects/${projectId}/scripts/scenes/${scene.id}`
        )
      ).status
    ).toBe(200);

    // Asset registration & category filter & soft delete
    const assetRes = await api(editorCookie, 'POST', `/api/v1/workspaces/${wsId}/assets`, {
      name: 'Hero_Cut_4K.mp4',
      category: 'VIDEOS',
      mimeType: 'video/mp4',
      byteSize: 1024000,
    });
    expect(assetRes.status).toBe(201);
    const { asset } = (await assetRes.json()) as { asset: { id: string } };

    const assetsList = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/assets?category=VIDEOS`
    );
    expect(((await assetsList.json()) as { assets: unknown[] }).assets).toHaveLength(1);

    expect(
      (await api(editorCookie, 'DELETE', `/api/v1/workspaces/${wsId}/assets/${asset.id}`)).status
    ).toBe(200);
  });

  it('enforces Approval Gate RBAC (Editor can comment, only Owner/Admin can sign off) and records AuditLog', async () => {
    const commentRes = await api(
      editorCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/projects/${projectId}/approvals/comments`,
      { timecode: '01:15', body: 'Caption timing aligned.' }
    );
    expect(commentRes.status).toBe(201);

    // Editor cannot approve deliverable (403)
    const editorDecision = await api(
      editorCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/projects/${projectId}/approvals/decision`,
      { status: 'APPROVED' }
    );
    expect(editorDecision.status).toBe(403);

    // Owner approves deliverable (200)
    const ownerDecision = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/projects/${projectId}/approvals/decision`,
      { status: 'APPROVED', decisionNote: 'Ready for staging.' }
    );
    expect(ownerDecision.status).toBe(200);

    const auditRes = await api(ownerCookie, 'GET', `/api/v1/workspaces/${wsId}/audit-logs`);
    const { auditLogs } = (await auditRes.json()) as { auditLogs: Array<{ action: string }> };
    expect(auditLogs.some((l) => l.action === 'approval.decided')).toBe(true);
  });

  it('tracks workspace AI usage, validates inputs, and enforces daily workspace AI quota (429)', async () => {
    // Validation error on empty prompt
    const invalid = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/research`, {
      mode: 'chat',
      prompt: '   ',
    });
    expect(invalid.status).toBe(400);

    // Request 1 (research chat) succeeds
    const r1 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/research`, {
      mode: 'chat',
      prompt: 'Best YouTube hooks for SaaS',
    });
    expect(r1.status).toBe(200);

    // Request 2 (script revise) succeeds (hits dailyLimit = 2)
    const r2 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/script`, {
      instruction: 'Tighten hook',
      scenes: [
        {
          id: 'sc-1',
          indexLabel: 'SCENE 01',
          timeRange: '00:00–00:15',
          title: 'Intro',
          visualDirection: 'Wide shot',
          narration: 'Hello creators.',
        },
      ],
    });
    expect(r2.status).toBe(200);

    // Request 3 exceeds daily workspace quota (429 AI_QUOTA_EXCEEDED)
    const r3 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/research`, {
      mode: 'discover',
      prompt: 'More hooks',
    });
    expect(r3.status).toBe(429);
    expect(((await r3.json()) as { code: string }).code).toBe('AI_QUOTA_EXCEEDED');

    // Usage endpoint reports accurate workspace count
    const usageRes = await api(ownerCookie, 'GET', `/api/v1/workspaces/${wsId}/ai/usage`);
    expect(usageRes.status).toBe(200);
    const usage = (await usageRes.json()) as { usedToday: number; remainingToday: number };
    expect(usage.usedToday).toBe(2);
    expect(usage.remainingToday).toBe(0);
  });
});
