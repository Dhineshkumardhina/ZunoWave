import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import { createWorkflowRun, executeWorkflowRun } from '../ai/agents/orchestrator';
import { SPECIALIST_AGENTS } from '../ai/agents/specialistAgents';

const RUN = `orch-3c-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 3C Multi-Agent Orchestration Engine (Integration)', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let otherOwnerCookie: string;
  let ownerId: string;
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
    const body = (await res.json()) as { user: { id: string } };
    return { userId: body.user.id, email, cookie: getCookie(res) };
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
    ownerId = owner.userId;
    ownerCookie = owner.cookie;
    otherOwnerCookie = otherOwner.cookie;

    const wsRes = await api(ownerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Orchestration Studio WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other Tenant WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Multi-Agent Launch Video',
    });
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

  it('lists all 7 specialist agents with permission boundaries', async () => {
    const res = await api(ownerCookie, 'GET', `/api/v1/workspaces/${wsId}/orchestration/agents`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      agents: Array<{ id: string; canAutonomousPublish: boolean; requiredPermission: string }>;
    };
    expect(body.agents.length).toBe(7);
    expect(body.agents.every((a) => a.canAutonomousPublish === false)).toBe(true);
    expect(body.agents.every((a) => a.requiredPermission === 'ai:run')).toBe(true);
  });

  it('plans, executes, pauses/reviews, and enforces human approval before publishing', async () => {
    // 1. Create PLANNED workflow run for human plan review
    const planRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/orchestration/runs`, {
      projectId,
      objective: 'Create a 90s YouTube product launch script with SEO metadata',
      targetAudience: 'Agency Founders',
      platform: 'YouTube',
      format: 'YouTube Script',
      allowFallback: true,
      autoStart: false,
    });
    expect(planRes.status).toBe(201);
    const planned = (await planRes.json()) as {
      run: { id: string; status: string; tasks: Array<{ status: string }> };
    };
    expect(planned.run.status).toBe('PLANNED');
    expect(planned.run.tasks.length).toBe(7);
    expect(planned.run.tasks.every((t) => t.status === 'PENDING')).toBe(true);

    // 2. Execute the planned workflow
    const execRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/orchestration/runs/${planned.run.id}/execute`,
      { allowFallback: true }
    );
    expect(execRes.status).toBe(200);
    const executed = (await execRes.json()) as {
      run: {
        id: string;
        status: string;
        consolidatedResult: { canAutonomousPublish: boolean; humanReviewRequired: boolean };
        tasks: Array<{ agentId: string; status: string }>;
      };
    };
    expect(executed.run.status).toBe('AWAITING_APPROVAL');
    expect(executed.run.consolidatedResult.canAutonomousPublish).toBe(false);
    expect(executed.run.consolidatedResult.humanReviewRequired).toBe(true);
    expect(executed.run.tasks.every((t) => t.status === 'COMPLETED')).toBe(true);

    // 3. Human approves the workflow run & verifies ApprovalGate sync
    const reviewRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/orchestration/runs/${planned.run.id}/review`,
      { decision: 'APPROVE', note: 'Approved by Creative Director' }
    );
    expect(reviewRes.status).toBe(200);
    const reviewed = (await reviewRes.json()) as { run: { status: string } };
    expect(reviewed.run.status).toBe('APPROVED');

    const gate = await prisma.approvalGate.findUnique({
      where: { workspaceId_projectId: { workspaceId: wsId, projectId } },
    });
    expect(gate?.status).toBe('APPROVED');

    // 4. Cross-tenant isolation check
    const crossTenant = await api(
      otherOwnerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/orchestration/runs/${planned.run.id}`
    );
    expect(crossTenant.status).toBe(403);
  });

  it('supports conditional step skipping, pause, and cancellation', async () => {
    const condRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/orchestration/runs`, {
      objective: 'Run script workflow without SEO or Optimization',
      enableSeo: false,
      enableOptimization: false,
      allowFallback: true,
      autoStart: true,
    });
    expect(condRes.status).toBe(201);
    const condBody = (await condRes.json()) as {
      run: { tasks: Array<{ agentId: string; status: string }> };
    };
    const seoTask = condBody.run.tasks.find((t) => t.agentId === 'seo-agent');
    const optTask = condBody.run.tasks.find((t) => t.agentId === 'content-optimization-agent');
    expect(seoTask?.status).toBe('SKIPPED');
    expect(optTask?.status).toBe('SKIPPED');

    // Pause then Cancel a planned run
    const pRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/orchestration/runs`, {
      objective: 'Workflow to pause and cancel',
      autoStart: false,
    });
    const pRunId = ((await pRes.json()) as { run: { id: string } }).run.id;

    const pauseRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/orchestration/runs/${pRunId}/pause`
    );
    expect(pauseRes.status).toBe(200);
    expect(((await pauseRes.json()) as { run: { status: string } }).run.status).toBe('PAUSED');

    const cancelRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/orchestration/runs/${pRunId}/cancel`
    );
    expect(cancelRes.status).toBe(200);
    expect(((await cancelRes.json()) as { run: { status: string } }).run.status).toBe('CANCELLED');
  });

  it('tracks retries on transient agent failure', async () => {
    const run = await createWorkflowRun({
      workspaceId: wsId,
      userId: ownerId,
      input: {
        objective: 'Test transient failure retry tracking',
        targetAudience: 'Creators',
        platform: 'YouTube',
        format: 'YouTube Script',
        enableSeo: false,
        enableOptimization: false,
        allowFallback: true,
        autoStart: false,
      },
    });

    let callCount = 0;
    const baseResearch = SPECIALIST_AGENTS['research-agent'];
    const executed = await executeWorkflowRun({
      workspaceId: wsId,
      userId: ownerId,
      runId: run.id,
      allowFallback: true,
      agentOverrides: {
        'research-agent': {
          ...baseResearch,
          outputSchema: z.any(),
          async execute(ctx, input) {
            callCount += 1;
            if (callCount === 1) {
              throw new Error('Simulated transient upstream error');
            }
            return baseResearch.execute(ctx, input);
          },
        },
      },
    });

    const researchTask = executed.tasks.find((t) => t.agentId === 'research-agent');
    expect(executed.status).toBe('AWAITING_APPROVAL');
    expect(researchTask?.status).toBe('COMPLETED');
    expect(researchTask?.retryCount).toBe(1);
  });
});
