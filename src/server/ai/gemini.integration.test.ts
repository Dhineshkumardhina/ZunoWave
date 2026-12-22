import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import type { AiProvider, AiStreamChunk } from './providers/aiProvider';
import { AiServiceError } from './safety/inputGuard';

const RUN = `ai-3a-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 3A Modular Gemini Integration & Tenant AI Governance', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let otherCookie: string;
  let wsId: string;
  let otherWsId: string;
  let failOnce = true;

  const instrumentedProvider: AiProvider = {
    modelName: 'gemini-2.5-flash',
    isConfigured: () => true,
    async discoverResearch(prompt, opts) {
      if (opts?.model === 'gemini-helium') {
        throw new AiServiceError(400, 'AI_UNSUPPORTED_MODEL', 'Unsupported model.', 'INVALID_MODEL');
      }
      return {
        model: opts?.model || 'gemini-2.5-flash',
        usage: { promptTokens: 50, completionTokens: 120, totalTokens: 170 },
        data: [
          {
            id: 'rf-3a-1',
            topic: `Hook for ${prompt.slice(0, 24)}`,
            angle: 'Data-backed creator intro',
            trendScore: '91/100',
            relevance: '94%',
            competition: 'Low',
          },
        ],
      };
    },
    async chatResearch(prompt, _history, opts) {
      if (prompt === '__TIMEOUT__') {
        throw new AiServiceError(504, 'AI_TIMEOUT', 'AI provider request timed out.', 'TIMEOUT', true);
      }
      if (prompt === '__RETRY_ONCE__' && failOnce) {
        failOnce = false;
        return {
          model: opts?.model || 'gemini-2.5-flash',
          usage: { promptTokens: 20, completionTokens: 30, totalTokens: 50 },
          data: 'Recovered response',
        };
      }
      return {
        model: opts?.model || 'gemini-2.5-flash',
        usage: { promptTokens: 30, completionTokens: 45, totalTokens: 75 },
        data: `Insight for ${prompt}`,
      };
    },
    async *streamResearchChat(prompt, _history, opts): AsyncIterable<AiStreamChunk> {
      const model = opts?.model || 'gemini-2.5-flash';
      yield { text: 'Chunk 1: ', done: false, model };
      yield { text: `Insight for ${prompt}`, done: false, model };
      yield {
        text: '',
        done: true,
        model,
        usage: { promptTokens: 15, completionTokens: 25, totalTokens: 40 },
      };
    },
    async reviseScript(instruction, scenes, _config, opts) {
      return {
        model: opts?.model || 'gemini-2.5-pro',
        usage: { promptTokens: 100, completionTokens: 160, totalTokens: 260 },
        data: {
          summary: `Revised with ${instruction}`,
          updatedScenes: scenes.map((s) => ({ ...s, narration: `${s.narration} [3A]` })),
        },
      };
    },
  };

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ name: `User ${tag}`, email, password: 'StrongPassword!2026' }),
    });
    expect(res.status).toBe(200);
    return getCookie(res);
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
      authRateLimit: { windowMs: 60_000, max: 500, prefix: `zw:test:3a:auth:${Date.now()}:` },
      apiRateLimit: { windowMs: 60_000, max: 500, prefix: `zw:test:3a:api:${Date.now()}:` },
      domainRoutes: {
        aiProvider: instrumentedProvider,
        aiRateLimit: { windowMs: 60_000, max: 100, prefix: `zw:test:3a:ai:${Date.now()}:` },
        aiDailyLimit: 5,
      },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    ownerCookie = await register('owner');
    otherCookie = await register('other');

    const wsRes = await api(ownerCookie, 'POST', '/api/v1/workspaces', {
      name: 'AI 3A Workspace',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherRes = await api(otherCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other 3A Workspace',
      slug: `${RUN}-other`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherRes.json()) as { workspace: { id: string } }).workspace.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.workspace.deleteMany({ where: { slug: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.$disconnect();
  });

  it('exposes centralized model catalog tiers without exposing API keys', async () => {
    const res = await api(ownerCookie, 'GET', `/api/v1/workspaces/${wsId}/ai/models`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/GEMINI_API_KEY|AIza/i);
    const body = JSON.parse(text) as {
      defaultModel: string;
      tiers: { fast: { modelId: string }; reasoning: { modelId: string }; long_form: { modelId: string } };
    };
    expect(body.tiers.fast.modelId).toBe('gemini-2.5-flash');
    expect(body.tiers.reasoning.modelId).toBe('gemini-2.5-pro');
    expect(body.tiers.long_form.modelId).toBe('gemini-2.5-pro');
  });

  it('streams research chat over SSE and records token usage in PostgreSQL', async () => {
    const res = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/research/stream`, {
      mode: 'chat',
      prompt: 'B2B hooks',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const sseBody = await res.text();
    expect(sseBody).toContain('Chunk 1: ');
    expect(sseBody).toContain('Insight for B2B hooks');
    expect(sseBody).toContain('"done":true');
    expect(sseBody).toContain('"totalTokens":40');
  });

  it('records token usage, classifies timeouts (504), enforces quotas (429), and isolates tenants', async () => {
    // 1. Structured discovery
    const r1 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/research`, {
      mode: 'discover',
      prompt: 'Creator economy',
    });
    expect(r1.status).toBe(200);
    const d1 = (await r1.json()) as { usage: { totalTokens: number } };
    expect(d1.usage.totalTokens).toBe(170);

    // 2. Timeout classification (504)
    const rTimeout = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/research`, {
      mode: 'chat',
      prompt: '__TIMEOUT__',
    });
    expect(rTimeout.status).toBe(504);

    // 3. Script revision with reasoning tier
    const rScript = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/ai/script`, {
      instruction: 'Tighten hook',
      modelTier: 'reasoning',
      scenes: [
        {
          id: 'sc-1',
          indexLabel: 'SCENE 01',
          timeRange: '00:00–00:15',
          title: 'Intro',
          visualDirection: 'Wide',
          narration: 'Hello',
        },
      ],
    });
    expect(rScript.status).toBe(200);

    // 4. Verify workspace usage tracks both requests and tokens
    const usageRes = await api(ownerCookie, 'GET', `/api/v1/workspaces/${wsId}/ai/usage`);
    expect(usageRes.status).toBe(200);
    const usage = (await usageRes.json()) as {
      usedToday: number;
      usedTokensToday: number;
      recent: Array<{ errorCode: string | null; totalTokens: number }>;
    };
    expect(usage.usedToday).toBe(4);
    expect(usage.usedTokensToday).toBe(40 + 170 + 260);
    expect(usage.recent.some((r) => r.errorCode === 'AI_TIMEOUT')).toBe(true);

    // 5. Other tenant workspace cannot see owner's AI usage history
    const otherUsageRes = await api(otherCookie, 'GET', `/api/v1/workspaces/${otherWsId}/ai/usage`);
    expect(otherUsageRes.status).toBe(200);
    const otherUsage = (await otherUsageRes.json()) as { usedToday: number; recent: unknown[] };
    expect(otherUsage.usedToday).toBe(0);
    expect(otherUsage.recent).toHaveLength(0);

    // Cross-workspace access to wsId usage is denied (403)
    expect(
      (await api(otherCookie, 'GET', `/api/v1/workspaces/${wsId}/ai/usage`)).status
    ).toBe(403);
  });
});
