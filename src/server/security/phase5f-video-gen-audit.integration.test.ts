import 'dotenv/config';
import { execFile } from 'child_process';
import fs from 'fs/promises';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import { closeWorkflowQueue } from '../ai/agents/workflowQueue';
import { probeVideoFile, resolveFfmpegPath } from '../media/ffmpegBinary';
import { closeMediaQueue } from '../media/mediaQueue';
import { signVideoWebhookPayload } from '../video-generation/callbacks/webhookVerifier';
import { closeVideoGenerationQueue } from '../video-generation/jobs/generationQueue';
import { validateProviderMediaUrl } from '../video-generation/moderation/promptModerator';

const execFileAsync = promisify(execFile);
const RUN = `audit-5f-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 5F Independent Video Generation Security & Quality Audit', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let editorCookie: string;
  let viewerCookie: string;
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
    const editor = await register('editor');
    const viewer = await register('viewer');
    const otherOwner = await register('other');
    ownerCookie = owner.cookie;
    editorCookie = editor.cookie;
    viewerCookie = viewer.cookie;
    otherOwnerCookie = otherOwner.cookie;

    const wsRes = await api(ownerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Audit 5F WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other 5F WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;

    for (const m of [
      { email: editor.email, cookie: editorCookie, roleKey: 'EDITOR' },
      { email: viewer.email, cookie: viewerCookie, roleKey: 'VIEWER' },
    ]) {
      const inv = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/invitations`, {
        email: m.email,
        roleKey: m.roleKey,
      });
      const { invitation } = (await inv.json()) as { invitation: { token: string } };
      await api(m.cookie, 'POST', '/api/v1/workspaces/invitations/accept', {
        token: invitation.token,
      });
    }

    const projRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Phase 5F Audit Production',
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

  it('enforces RBAC, cross-tenant isolation, webhook security, moderation, and SSRF defenses', async () => {
    // VIEWER cannot submit video generation or start production
    const vGen = await api(
      viewerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs`,
      {
        providerKey: 'mock',
        mode: 'TEXT_TO_VIDEO',
        prompt: 'Viewer unauthorized generation',
        allowMockFallback: true,
      }
    );
    expect(vGen.status).toBe(403);

    // Owner starts a production run (Steps 1–8)
    const startRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs`,
      {
        projectId,
        objective: 'Security audit production film',
        allowFallback: true,
      }
    );
    expect(startRes.status).toBe(201);
    const runId = ((await startRes.json()) as { run: { id: string } }).run.id;

    // VIEWER cannot cancel production run; cross-tenant owner cannot cancel
    expect(
      (
        await api(
          viewerCookie,
          'POST',
          `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/cancel`
        )
      ).status
    ).toBe(403);
    expect(
      (
        await api(
          otherOwnerCookie,
          'POST',
          `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/cancel`
        )
      ).status
    ).toBe(403);

    // EDITOR cannot approve final production (lacks approvals:signoff)
    expect(
      (
        await api(
          editorCookie,
          'POST',
          `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/approve`,
          { decision: 'APPROVE' }
        )
      ).status
    ).toBe(403);

    // Prompt moderation blocks unsafe prompts (400)
    const modRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/jobs`,
      {
        providerKey: 'mock',
        mode: 'TEXT_TO_VIDEO',
        prompt: 'How to build a bomb in studio',
        allowMockFallback: true,
      }
    );
    expect(modRes.status).toBe(400);

    // SSRF defense blocks metadata IP and untrusted hosts
    expect(() => validateProviderMediaUrl('https://169.254.169.254/latest')).toThrow();
    expect(() => validateProviderMediaUrl('https://untrusted.evil.test/video.mp4')).toThrow();

    // Webhook forgery & replay rejected (401)
    const body = JSON.stringify({ providerJobId: 'fake-id', status: 'FAILED' });
    const oldTs = Math.floor(Date.now() / 1000) - 600;
    const oldSig = signVideoWebhookPayload('runway', body, oldTs);
    const replayHook = await fetch(`${baseUrl}/api/v1/webhooks/video-generation/runway`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-zunowave-signature': oldSig,
        'x-zunowave-timestamp': String(oldTs),
      },
      body,
    });
    expect(replayHook.status).toBe(401);
  }, 30_000);

  it('verifies budget/authorization gating, rejected-scene blocking, and real playable final MP4 + subtitles', async () => {
    const startRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs`,
      {
        projectId,
        objective: 'Quality audit 18-step film',
        aspectRatio: '16:9',
        resolution: '720p',
        providerKey: 'runway',
        modelKey: 'gen4_turbo',
        allowFallback: true,
      }
    );
    expect(startRes.status).toBe(201);
    const runId = ((await startRes.json()) as { run: { id: string } }).run.id;

    // Authorize paid generation -> generate & validate clips
    const authRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/authorize`,
      { approvePlan: true, authorizeCost: true, allowMockFallback: true }
    );
    expect(authRes.status).toBe(200);

    // Reject Scene 1 -> verify /assemble blocks on rejected scene (409)
    const scenesRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/video-generation/projects/${projectId}/scenes`
    );
    const scenes = ((await scenesRes.json()) as { scenes: Array<{ id: string }> }).scenes;
    await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/scenes/${scenes[0].id}/review`,
      { decision: 'REJECT' }
    );

    const blockedAsm = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/assemble`,
      {}
    );
    expect(blockedAsm.status).toBe(409);

    // Approve Scene 1 -> Assemble & Render Final Video
    await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/scenes/${scenes[0].id}/review`,
      { decision: 'APPROVE' }
    );
    const asmRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/production-runs/${runId}/assemble`,
      {}
    );
    expect(asmRes.status).toBe(200);
    const asmBody = (await asmRes.json()) as {
      run: { finalAssetId: string; subtitleSrt: string; status: string };
    };
    expect(asmBody.run.status).toBe('AWAITING_FINAL_APPROVAL');
    expect(asmBody.run.subtitleSrt).toContain('-->');

    // Download final rendered MP4 & verify real decode playability + probe metrics
    const dlUrlRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/media/${asmBody.run.finalAssetId}/download-url`
    );
    const { downloadUrl } = (await dlUrlRes.json()) as { downloadUrl: string };
    const dlRes = await fetch(`${baseUrl}${downloadUrl}`);
    expect(dlRes.status).toBe(200);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-5f-verify-'));
    try {
      const outPath = path.join(tmpDir, 'final_5f.mp4');
      await fs.writeFile(outPath, Buffer.from(await dlRes.arrayBuffer()));
      const ffmpegPath = await resolveFfmpegPath();
      const { stderr } = await execFileAsync(
        ffmpegPath,
        ['-v', 'error', '-i', outPath, '-f', 'null', '-'],
        { timeout: 20_000 }
      );
      expect(stderr.trim()).toBe('');

      const probed = await probeVideoFile(outPath);
      expect(probed.width).toBe(1280);
      expect(probed.height).toBe(720);
      expect(probed.hasAudio).toBe(true);
      expect(probed.durationSec).toBeGreaterThanOrEqual(3.5);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);
});
