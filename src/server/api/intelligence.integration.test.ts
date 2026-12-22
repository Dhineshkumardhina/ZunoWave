import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';

const RUN = `intel-3b-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 3B Content Intelligence Engines (Integration)', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let otherOwnerCookie: string;
  let wsId: string;
  let otherWsId: string;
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
      name: 'Intelligence Studio WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    expect(wsRes.status).toBe(201);
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other Intelligence WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    expect(otherWsRes.status).toBe(201);
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Q1 Product Launch Campaign',
      platform: 'YouTube 16:9',
      ownerName: 'User owner',
      dueDate: '2026-12-30',
    });
    expect(projRes.status).toBe(201);
    projectId = ((await projRes.json()) as { project: { id: string } }).project.id;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({
      where: { id: { in: [wsId, otherWsId].filter(Boolean) } },
    });
    await prisma.user.deleteMany({
      where: { email: { startsWith: RUN } },
    });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('persists workspace Brand Context and enforces strict tenant isolation', async () => {
    const putRes = await api(
      ownerCookie,
      'PUT',
      `/api/v1/workspaces/${wsId}/intelligence/brand-context`,
      {
        brandName: 'ZunoWave Pro',
        brandVoice: 'Sharp, practical, and data-backed',
        guidelines: 'Always end with a concrete next step.',
        targetAudience: 'Growth & Content Teams',
        preferredVocab: ['pipeline', 'velocity'],
        restrictedVocab: ['hype', 'spam'],
        contentPrefs: { maxHookSeconds: 5 },
      }
    );
    expect(putRes.status).toBe(200);

    const getRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/intelligence/brand-context`
    );
    expect(getRes.status).toBe(200);
    const body = (await getRes.json()) as {
      brandContext: { brandName: string; restrictedVocab: string[] };
    };
    expect(body.brandContext.brandName).toBe('ZunoWave Pro');
    expect(body.brandContext.restrictedVocab).toEqual(['hype', 'spam']);

    // Cross-tenant isolation check
    const crossTenantRes = await api(
      otherOwnerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/intelligence/brand-context`
    );
    expect(crossTenantRes.status).toBe(403);
  });

  it('runs Content Understanding Engine and versions ContentBrief records', async () => {
    const res1 = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/intelligence/projects/${projectId}/understand`,
      {
        instructions: 'Explain how ZunoWave cuts video turnaround from 5 days to 2 hours.',
        objective: 'Drive trial signups',
        targetAudience: 'B2B Marketing Leads',
        platform: 'YouTube 16:9',
        language: 'English',
        format: 'YouTube Script',
        duration: '2 minutes',
        tone: 'Confident & Practical',
        allowFallback: true,
      }
    );
    expect(res1.status).toBe(201);
    const b1 = (await res1.json()) as { brief: { version: number }; executionMode: string };
    expect(b1.brief.version).toBe(1);
    expect(b1.executionMode).toBe('deterministic-fallback');

    const res2 = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/intelligence/projects/${projectId}/understand`,
      {
        instructions: 'Updated brief: emphasize multi-tenant agency approval workflows.',
        objective: 'Drive agency expansion',
        targetAudience: 'Agency Operations Leads',
        platform: 'YouTube 16:9',
        format: 'YouTube Script',
        allowFallback: true,
      }
    );
    expect(res2.status).toBe(201);
    const b2 = (await res2.json()) as { brief: { version: number } };
    expect(b2.brief.version).toBe(2);

    const listRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/intelligence/projects/${projectId}/briefs`
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { briefs: Array<{ version: number }> };
    expect(listBody.briefs.length).toBe(2);
  });

  it('runs Research Engine with honest sourceType and zero fabricated citations', async () => {
    const res = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/intelligence/research/run`,
      {
        mode: 'discover',
        topic: 'Multi-tenant AI content pipelines',
        audience: 'Agency Owners',
        platform: 'YouTube',
        allowFallback: true,
      }
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      executionMode: string;
      findings: Array<{
        sourceType: string;
        confidenceScore: number;
        citations: unknown[];
      }>;
    };
    expect(body.executionMode).toBe('deterministic-fallback');
    expect(body.findings.length).toBeGreaterThanOrEqual(1);
    expect(body.findings[0].sourceType).toBe('MODEL_SYNTHESIS_NO_LIVE_WEB');
    expect(body.findings[0].citations).toEqual([]);
    expect(body.findings[0].confidenceScore).toBeGreaterThanOrEqual(0);
    expect(body.findings[0].confidenceScore).toBeLessThanOrEqual(100);
  });

  it('generates Content Strategy Plans and persists calendar slots', async () => {
    const res = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/intelligence/strategy/generate`,
      {
        objective: 'Increase qualified agency demos by 30%',
        targetAudience: 'Agency Creative Directors',
        platforms: ['YouTube', 'Reels', 'LinkedIn'],
        persistCalendarSlots: true,
        allowFallback: true,
      }
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      strategyPlan: { id: string; pillars: unknown[] };
    };
    expect(Array.isArray(body.strategyPlan.pillars)).toBe(true);

    const slotsRes = await api(ownerCookie, 'GET', `/api/v1/workspaces/${wsId}/strategy/slots`);
    expect(slotsRes.status).toBe(200);
    const slotsBody = (await slotsRes.json()) as { slots: Array<{ id: string }> };
    expect(slotsBody.slots.length).toBeGreaterThanOrEqual(1);

    const plansRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/intelligence/strategy/plans`
    );
    expect(plansRes.status).toBe(200);
    const plansBody = (await plansRes.json()) as { plans: Array<{ id: string }> };
    expect(plansBody.plans.length).toBeGreaterThanOrEqual(1);
  });

  it('generates versioned Script outputs and resets ApprovalGate to PENDING', async () => {
    const res = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/intelligence/projects/${projectId}/scripts/generate`,
      {
        format: 'Instagram Reels',
        topic: 'Automated Agency Approval Loops',
        objective: 'Book product walkthroughs',
        targetAudience: 'Agency Founders',
        platform: 'Instagram Reels',
        language: 'English',
        duration: '45 seconds',
        tone: 'Energetic & Crisp',
        sceneCount: 3,
        allowFallback: true,
      }
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      scriptVersion: {
        versionNumber: number;
        format: string;
        qualityScore: number;
        hook: string;
        cta: string;
      };
      scenes: Array<{ id: string }>;
    };
    expect(body.scriptVersion.versionNumber).toBe(1);
    expect(body.scriptVersion.format).toBe('Instagram Reels');
    expect(body.scriptVersion.qualityScore).toBeGreaterThan(0);
    expect(body.scenes.length).toBe(3);

    const gate = await prisma.approvalGate.findUnique({
      where: { workspaceId_projectId: { workspaceId: wsId, projectId } },
    });
    expect(gate?.status).toBe('PENDING');
  });

  it('repurposes approved content into platform-specific outputs', async () => {
    const res = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/intelligence/repurpose`, {
      sourceType: 'youtube_video',
      sourceTitle: 'Q1 Launch Walkthrough',
      sourceContent:
        'In this walkthrough we show how creative teams turn research into approved multi-channel scripts.',
      targetPlatform: 'LinkedIn',
      targetFormat: 'Executive Carousel Post',
      allowFallback: true,
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      repurposed: { targetPlatform: string; body: string };
    };
    expect(body.repurposed.targetPlatform).toBe('LinkedIn');
    expect(body.repurposed.body.length).toBeGreaterThan(10);
  });

  it('executes the end-to-end Content Intelligence pipeline', async () => {
    const res = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/intelligence/pipeline/run`,
      {
        projectId,
        instructions: 'Launch a 3-part educational series on AI video workflows.',
        objective: 'Build organic authority',
        targetAudience: 'Video Producers',
        platform: 'YouTube',
        language: 'English',
        format: 'Educational Video',
        duration: '5 minutes',
        tone: 'Clear & Practical',
        allowFallback: true,
      }
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      stage: string;
      understanding: { brief: { version: number } };
      research: { findings: unknown[] };
      strategy: { strategyPlan: { id: string } };
      script: { scriptVersion: { versionNumber: number } };
    };
    expect(body.stage).toBe('AWAITING_HUMAN_REVIEW');
    expect(body.understanding.brief.version).toBeGreaterThanOrEqual(1);
    expect(body.research.findings.length).toBeGreaterThanOrEqual(1);
    expect(body.strategy.strategyPlan.id).toBeTruthy();
    expect(body.script.scriptVersion.versionNumber).toBeGreaterThanOrEqual(2);
  });
});
