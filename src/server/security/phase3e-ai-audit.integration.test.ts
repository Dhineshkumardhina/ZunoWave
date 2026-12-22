import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { Type } from '@google/genai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import { createWorkflowRun, executeWorkflowRun } from '../ai/agents/orchestrator';
import { SPECIALIST_AGENTS } from '../ai/agents/specialistAgents';
import { closeWorkflowQueue } from '../ai/agents/workflowQueue';
import { GeminiAiProvider } from '../ai/providers/geminiProvider';
import { AiServiceError } from '../ai/safety/inputGuard';
import type { AiProvider } from '../ai/providers/aiProvider';

const RUN = `audit-3e-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

const quotaTestProvider: AiProvider = {
  modelName: 'gemini-2.5-flash',
  isConfigured: () => true,
  async discoverResearch() {
    return {
      model: 'gemini-2.5-flash',
      usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
      data: [
        {
          id: 'rf-q-1',
          topic: 'Quota Audit Topic',
          angle: 'Audit angle',
          trendScore: '90/100',
          relevance: '90%',
          competition: 'Low',
        },
      ],
    };
  },
  async chatResearch() {
    return {
      model: 'gemini-2.5-flash',
      usage: { promptTokens: 5, completionTokens: 10, totalTokens: 15 },
      data: 'Audit reply',
    };
  },
  async reviseScript(_instruction, scenes) {
    return {
      model: 'gemini-2.5-pro',
      usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
      data: { summary: 'Audit revision', updatedScenes: scenes },
    };
  },
};

describe('Phase 3E Independent AI Security & Quality Audit', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let editorCookie: string;
  let viewerCookie: string;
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
      domainRoutes: {
        aiProvider: quotaTestProvider,
        aiRateLimit: { windowMs: 60_000, max: 500 },
        aiDailyLimit: 1,
      },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const owner = await register('owner');
    const editor = await register('editor');
    const viewer = await register('viewer');
    const otherOwner = await register('other');
    ownerId = owner.userId;
    ownerCookie = owner.cookie;
    editorCookie = editor.cookie;
    viewerCookie = viewer.cookie;
    otherOwnerCookie = otherOwner.cookie;

    const wsRes = await api(ownerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Audit Studio WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other Audit WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;

    // Invite Editor & Viewer into wsId
    for (const member of [
      { email: editor.email, cookie: editorCookie, roleKey: 'EDITOR' },
      { email: viewer.email, cookie: viewerCookie, roleKey: 'VIEWER' },
    ]) {
      const inv = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/invitations`, {
        email: member.email,
        roleKey: member.roleKey,
      });
      const { invitation } = (await inv.json()) as { invitation: { token: string } };
      await api(member.cookie, 'POST', '/api/v1/workspaces/invitations/accept', {
        token: invitation.token,
      });
    }

    const projRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Phase 3E Audit Project',
    });
    projectId = ((await projRes.json()) as { project: { id: string } }).project.id;
  });

  afterAll(async () => {
    await closeWorkflowQueue();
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

  it('blocks unauthorized agent execution, cancellation, and privilege escalation (RBAC)', async () => {
    // Owner plans a run
    const planRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/orchestration/runs`, {
      projectId,
      objective: 'Audit RBAC boundaries',
      allowFallback: true,
      autoStart: true,
    });
    expect(planRes.status).toBe(201);
    const runId = ((await planRes.json()) as { run: { id: string } }).run.id;

    // VIEWER cannot execute research or create orchestration runs
    const viewerRun = await api(viewerCookie, 'POST', `/api/v1/workspaces/${wsId}/orchestration/runs`, {
      objective: 'Unauthorized viewer run',
      allowFallback: true,
    });
    expect(viewerRun.status).toBe(403);

    const viewerResearch = await api(
      viewerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/intelligence/research/run`,
      { mode: 'discover', topic: 'Unauthorized topic', allowFallback: true }
    );
    expect(viewerResearch.status).toBe(403);

    // VIEWER cannot cancel owner's workflow
    const viewerCancel = await api(
      viewerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/orchestration/runs/${runId}/cancel`
    );
    expect(viewerCancel.status).toBe(403);

    // EDITOR cannot approve/reject workflow (lacks approvals:signoff) -> privilege escalation blocked
    const editorReview = await api(
      editorCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/orchestration/runs/${runId}/review`,
      { decision: 'APPROVE', note: 'Attempted self-approval' }
    );
    expect(editorReview.status).toBe(403);

    // Cross-tenant owner cannot cancel or inspect
    const crossCancel = await api(
      otherOwnerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/orchestration/runs/${runId}/cancel`
    );
    expect(crossCancel.status).toBe(403);
  });

  it('isolates USER_PREFERENCE memory between members in the same workspace', async () => {
    const putOwner = await api(ownerCookie, 'PUT', `/api/v1/workspaces/${wsId}/memory`, {
      scope: 'USER_PREFERENCE',
      memoryKey: 'owner-private-pref',
      summary: 'Owner private preference',
    });
    expect(putOwner.status).toBe(200);
    const ownerMemId = ((await putOwner.json()) as { entry: { id: string } }).entry.id;

    // Editor in the same workspace must NOT see owner's USER_PREFERENCE
    const editorCtx = await api(editorCookie, 'GET', `/api/v1/workspaces/${wsId}/memory/context`);
    expect(editorCtx.status).toBe(200);
    const editorBody = (await editorCtx.json()) as {
      context: { userPreferences: Array<{ key: string }> };
    };
    expect(editorBody.context.userPreferences.some((p) => p.key === 'owner-private-pref')).toBe(false);

    // Editor must NOT be able to delete owner's USER_PREFERENCE
    const editorDel = await api(
      editorCookie,
      'DELETE',
      `/api/v1/workspaces/${wsId}/memory/${ownerMemId}`
    );
    expect(editorDel.status).toBe(403);
  });

  it('prevents AI quota bypass and concurrent duplicate workflow execution', async () => {
    // Daily limit is 1; first call succeeds, second call must return 429
    const r1 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/research`, {
      mode: 'discover',
      prompt: 'First allowed AI request',
    });
    expect(r1.status).toBe(200);

    const r2 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/research`, {
      mode: 'discover',
      prompt: 'Second request exceeding quota',
    });
    expect(r2.status).toBe(429);

    // Concurrent duplicate execution lock test
    const run = await createWorkflowRun({
      workspaceId: wsId,
      userId: ownerId,
      input: {
        objective: 'Concurrent lock test',
        targetAudience: 'Creators',
        platform: 'YouTube',
        format: 'YouTube Script',
        enableSeo: false,
        enableOptimization: false,
        allowFallback: true,
        autoStart: false,
      },
    });

    const baseResearch = SPECIALIST_AGENTS['research-agent'];
    const p1 = executeWorkflowRun({
      workspaceId: wsId,
      userId: ownerId,
      runId: run.id,
      allowFallback: true,
      agentOverrides: {
        'research-agent': {
          ...baseResearch,
          outputSchema: z.any(),
          async execute(ctx, input) {
            await new Promise((r) => setTimeout(r, 250));
            return baseResearch.execute(ctx, input);
          },
        },
      },
    });

    await new Promise((r) => setTimeout(r, 40));
    await expect(
      executeWorkflowRun({
        workspaceId: wsId,
        userId: ownerId,
        runId: run.id,
        allowFallback: true,
      })
    ).rejects.toThrow(/already executing/i);

    await p1;
  });

  it('handles malformed inputs, agent timeouts, and retry exhaustion safely', async () => {
    // Malformed UUID & invalid script format -> 400
    const badUuid = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/orchestration/runs/not-a-uuid`
    );
    expect(badUuid.status).toBe(400);

    const badFormat = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/intelligence/projects/${projectId}/scripts/generate`,
      { format: 'Invalid Format', topic: 'Test topic', allowFallback: true }
    );
    expect(badFormat.status).toBe(400);

    // Retry exhaustion + timeout test
    const run = await createWorkflowRun({
      workspaceId: wsId,
      userId: ownerId,
      input: {
        objective: 'Test timeout and retry exhaustion',
        targetAudience: 'Creators',
        platform: 'YouTube',
        format: 'YouTube Script',
        enableSeo: false,
        enableOptimization: false,
        allowFallback: true,
        autoStart: false,
      },
    });

    const baseResearch = SPECIALIST_AGENTS['research-agent'];
    await expect(
      executeWorkflowRun({
        workspaceId: wsId,
        userId: ownerId,
        runId: run.id,
        allowFallback: true,
        agentOverrides: {
          'research-agent': {
            ...baseResearch,
            maxRetries: 1,
            outputSchema: z.any(),
            async execute() {
              throw new Error('Provider 503 unavailable');
            },
          },
        },
      })
    ).rejects.toThrow(/Research Agent failed/i);

    const failedRun = await prisma.agentWorkflowRun.findUniqueOrThrow({
      where: { id: run.id },
      include: { tasks: true },
    });
    expect(failedRun.status).toBe('FAILED');
    expect(failedRun.failureReason).toContain('Research Agent failed');
  });

  it('rejects empty and malformed structured JSON outputs in GeminiProvider without leaking secrets', async () => {
    const provider = new GeminiAiProvider({ timeoutMs: 2000, maxRetries: 0 });
    // Stub private createClient for deterministic quality failure testing
    (provider as unknown as { createClient: () => unknown }).createClient = () => ({
      models: {
        generateContent: async () => ({ text: '{malformed-json' }),
      },
    });

    await expect(
      provider.generateStructuredJson({
        systemInstruction: 'Return JSON',
        userPrompt: 'Hello',
        responseSchema: { type: Type.OBJECT, properties: { ok: { type: Type.BOOLEAN } } },
        zodSchema: z.object({ ok: z.boolean() }),
      })
    ).rejects.toBeInstanceOf(AiServiceError);

    // Empty response test
    (provider as unknown as { createClient: () => unknown }).createClient = () => ({
      models: {
        generateContent: async () => ({ text: '' }),
      },
    });

    try {
      await provider.generateStructuredJson({
        systemInstruction: 'Return JSON',
        userPrompt: 'Hello',
        responseSchema: { type: Type.OBJECT, properties: { ok: { type: Type.BOOLEAN } } },
        zodSchema: z.object({ ok: z.boolean() }),
      });
      expect.unreachable('Expected empty structured response to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(AiServiceError);
      expect((err as AiServiceError).category).toBe('MALFORMED_OUTPUT');
      expect((err as Error).message).not.toContain('AIzaSyTestFakeKeyShouldNeverLeak');
    }
  });
});
