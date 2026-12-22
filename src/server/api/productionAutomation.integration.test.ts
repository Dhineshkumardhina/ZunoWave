import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import { closeWorkflowQueue } from '../ai/agents/workflowQueue';
import { closeMediaQueue } from '../media/mediaQueue';
import { closeVideoGenerationQueue } from '../video-generation/jobs/generationQueue';

const RUN = `prod-5d-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 5D 18-Step End-to-End Automated Production Orchestrator (Integration)', () => {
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
      name: 'Auto Prod 5D WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other 5D WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Automated 18-Step Launch Film',
    });
    projectId = ((await projRes.json()) as { project: { id: string } }).project.id;
  });

  afterAll(async () => {
    await Promise.all([
      closeWorkflowQueue(),
      closeMediaQueue(),
      closeVideoGenerationQueue(),
    ]);
    await prisma.workspace.deleteMany({
      where: { id: { in: [wsId, otherWsId].filter(Boolean) } },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('executes all 18 steps with cost authorization, scene review, FFmpeg render, QA, and human final approval', async () => {
    // Steps 1–8: Plan & Cost Estimate (must stop for authorization!)
    const startRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs`,
      {
        projectId,
        objective: 'Create a 2-scene launch film showcasing ZunoWave Studio',
        contentStyle: 'Marketing Video',
        aspectRatio: '16:9',
        resolution: '720p',
        providerKey: 'runway',
        modelKey: 'gen4_turbo',
        idempotencyKey: `auto-${RUN}`,
        allowFallback: true,
      }
    );
    expect(startRes.status).toBe(201);
    const startBody = (await startRes.json()) as {
      run: {
        id: string;
        status: string;
        currentStep: number;
        estimatedCostUsd: number;
        costAuthorized: boolean;
      };
    };
    expect(startBody.run.status).toBe('AWAITING_PLAN_AND_COST_APPROVAL');
    expect(startBody.run.currentStep).toBe(8);
    expect(startBody.run.costAuthorized).toBe(false);
    expect(startBody.run.estimatedCostUsd).toBeGreaterThan(0);

    const runId = startBody.run.id;

    // Cannot assemble before cost authorization
    const prematureAssemble = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/assemble`,
      {}
    );
    expect(prematureAssemble.status).toBe(409);

    // Steps 9–11: Explicit authorization -> generate & validate clips -> scene review
    const authRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/authorize`,
      { approvePlan: true, authorizeCost: true, allowMockFallback: true }
    );
    expect(authRes.status).toBe(200);
    const authBody = (await authRes.json()) as {
      run: { status: string; currentStep: number; costAuthorized: boolean; planApproved: boolean };
    };
    expect(authBody.run.status).toBe('AWAITING_SCENE_REVIEW');
    expect(authBody.run.currentStep).toBe(11);
    expect(authBody.run.costAuthorized).toBe(true);
    expect(authBody.run.planApproved).toBe(true);

    // Steps 12–18: Assemble -> Audio/Subtitles -> FFmpeg Render -> QA -> Awaiting Final Approval
    const asmRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/assemble`,
      {}
    );
    expect(asmRes.status).toBe(200);
    const asmBody = (await asmRes.json()) as {
      run: {
        status: string;
        currentStep: number;
        progressPct: number;
        finalAssetId: string;
        subtitleSrt: string;
        qaReportJson: { renderVerified: boolean; canAutonomousPublish: boolean; width: number };
      };
    };
    expect(asmBody.run.status).toBe('AWAITING_FINAL_APPROVAL');
    expect(asmBody.run.currentStep).toBe(18);
    expect(asmBody.run.progressPct).toBe(100);
    expect(asmBody.run.finalAssetId).toBeTruthy();
    expect(asmBody.run.subtitleSrt).toContain('-->');
    expect(asmBody.run.qaReportJson.renderVerified).toBe(true);
    expect(asmBody.run.qaReportJson.width).toBe(1280);
    expect(asmBody.run.qaReportJson.canAutonomousPublish).toBe(false);

    // Final Human Approval
    const appRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/approve`,
      { decision: 'APPROVE' }
    );
    expect(appRes.status).toBe(200);
    expect(((await appRes.json()) as { run: { status: string } }).run.status).toBe('APPROVED');

    // Cross-tenant isolation check
    const crossRes = await api(
      otherOwnerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/cancel`
    );
    expect(crossRes.status).toBe(403);
  }, 45_000);

  it('supports pausing and cancelling an active production run', async () => {
    const startRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs`,
      {
        projectId,
        objective: 'Run to pause and cancel',
        allowFallback: true,
      }
    );
    const runId = ((await startRes.json()) as { run: { id: string } }).run.id;

    const pauseRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/pause`
    );
    expect(pauseRes.status).toBe(200);
    expect(((await pauseRes.json()) as { run: { status: string } }).run.status).toBe('PAUSED');

    const cancelRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/cancel`
    );
    expect(cancelRes.status).toBe(200);
    expect(((await cancelRes.json()) as { run: { status: string } }).run.status).toBe('CANCELLED');
  }, 30_000);
});
