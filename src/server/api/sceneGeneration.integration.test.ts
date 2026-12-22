import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import { closeVideoGenerationQueue } from '../video-generation/jobs/generationQueue';

const RUN = `scene-5c-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 5C Scene Generation Engine (Integration)', () => {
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
      name: 'Scene Gen 5C WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other 5C WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Product Launch Film',
    });
    projectId = ((await projRes.json()) as { project: { id: string } }).project.id;

    // Seed 2 script scenes on the project
    await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects/${projectId}/scripts/scenes`, {
      indexLabel: 'SCENE 01',
      timeRange: '00:00-00:05',
      title: 'Hook Reveal',
      visualDirection: 'Close-up of sleek studio hardware on walnut desk',
      narration: 'Meet the fastest way to ship studio video.',
    });
    await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects/${projectId}/scripts/scenes`, {
      indexLabel: 'SCENE 02',
      timeRange: '00:05-00:10',
      title: 'Workflow Proof',
      visualDirection: 'Wide shot of creator approving final timeline',
      narration: 'Every frame stays under your creative control.',
    });
  });

  afterAll(async () => {
    await closeVideoGenerationQueue();
    await prisma.workspace.deleteMany({
      where: { id: { in: [wsId, otherWsId].filter(Boolean) } },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('breaks down script into consistent scenes, generates/regenerates clips, reviews, reorders, and enforces tenant isolation', async () => {
    // 1. Script analysis & scene breakdown
    const bdRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/projects/${projectId}/scenes/breakdown`,
      {
        contentStyle: 'Product Demonstration',
        aspectRatio: '16:9',
        targetResolution: '720p',
        providerKey: 'runway',
        modelKey: 'gen4_turbo',
        defaultDurationSec: 2,
      }
    );
    expect(bdRes.status).toBe(201);
    const bdBody = (await bdRes.json()) as {
      scenes: Array<{
        id: string;
        sceneNumber: number;
        generationPrompt: string;
        reviewStatus: string;
      }>;
    };
    expect(bdBody.scenes.length).toBe(2);
    expect(bdBody.scenes[0].generationPrompt).toContain('[Product Demonstration]');
    expect(bdBody.scenes[0].reviewStatus).toBe('PENDING');

    const scene1Id = bdBody.scenes[0].id;
    const scene2Id = bdBody.scenes[1].id;

    // 2. Generate clip for scene 1
    const gen1 = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/scenes/${scene1Id}/generate`,
      { allowMockFallback: true, pollImmediately: true }
    );
    expect(gen1.status).toBe(201);
    const gen1Body = (await gen1.json()) as {
      scene: { generationStatus: string; attemptCount: number; activeMediaAssetId: string };
    };
    expect(gen1Body.scene.generationStatus).toBe('GENERATED');
    expect(gen1Body.scene.attemptCount).toBe(1);
    expect(gen1Body.scene.activeMediaAssetId).toBeTruthy();

    // 3. Reject then regenerate scene 1 -> attemptCount increments to 2
    const rejRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/scenes/${scene1Id}/review`,
      { decision: 'REJECT' }
    );
    expect(rejRes.status).toBe(200);
    expect(((await rejRes.json()) as { scene: { reviewStatus: string } }).scene.reviewStatus).toBe(
      'REJECTED'
    );

    const regenRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/scenes/${scene1Id}/generate`,
      { allowMockFallback: true, pollImmediately: true }
    );
    expect(regenRes.status).toBe(201);
    expect(((await regenRes.json()) as { scene: { attemptCount: number } }).scene.attemptCount).toBe(
      2
    );

    // 4. Approve scene 1 & reorder scenes [scene2, scene1]
    const appRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video-generation/scenes/${scene1Id}/review`,
      { decision: 'APPROVE' }
    );
    expect(appRes.status).toBe(200);
    expect(((await appRes.json()) as { scene: { reviewStatus: string } }).scene.reviewStatus).toBe(
      'APPROVED'
    );

    const reordRes = await api(
      ownerCookie,
      'PUT',
      `/api/v1/workspaces/${wsId}/video-generation/projects/${projectId}/scenes/reorder`,
      { orderedSceneIds: [scene2Id, scene1Id] }
    );
    expect(reordRes.status).toBe(200);
    const reordBody = (await reordRes.json()) as { scenes: Array<{ id: string; sceneNumber: number }> };
    expect(reordBody.scenes[0].id).toBe(scene2Id);
    expect(reordBody.scenes[0].sceneNumber).toBe(1);

    // 5. Cross-tenant isolation check
    const crossRes = await api(
      otherOwnerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/video-generation/projects/${projectId}/scenes`
    );
    expect(crossRes.status).toBe(403);
  }, 30_000);
});
