import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import { closeMediaQueue, enqueueMediaJob, executeMediaJob } from '../media/mediaQueue';
import { deleteMediaObject, writeMediaObject } from '../media/mediaStorage';

const RUN = `media-4b-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

function makePngBuffer(width = 1280, height = 720): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

describe('Phase 4B Media Asset Infrastructure (Integration)', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let otherOwnerCookie: string;
  let ownerId: string;
  let wsId: string;
  let otherWsId: string;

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
      name: 'Media Vault WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other Media WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;
  });

  afterAll(async () => {
    await closeMediaQueue();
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

  it('uploads, extracts metadata, versions, signs download URLs, isolates tenants, and deletes assets', async () => {
    const pngBuf = makePngBuffer(1920, 1080);
    const upRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
      filename: '../../evil-path/hero_frame.png',
      declaredMimeType: 'image/png',
      contentBase64: pngBuf.toString('base64'),
    });
    expect(upRes.status).toBe(201);
    const upBody = (await upRes.json()) as {
      asset: {
        id: string;
        originalName: string;
        mediaType: string;
        width: number;
        height: number;
        storageKey?: string;
      };
    };
    expect(upBody.asset.originalName).toBe('hero_frame.png');
    expect(upBody.asset.mediaType).toBe('PNG');
    expect(upBody.asset.width).toBe(1920);
    expect(upBody.asset.height).toBe(1080);
    expect(upBody.asset.storageKey).toBeUndefined(); // Internal path never exposed

    // Cross-tenant access blocked
    const crossList = await api(otherOwnerCookie, 'GET', `/api/v1/workspaces/${wsId}/media`);
    expect(crossList.status).toBe(403);

    // Upload version 2
    const v2Buf = makePngBuffer(3840, 2160);
    const v2Res = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/media/${upBody.asset.id}/versions`,
      {
        filename: 'hero_frame_4k.png',
        contentBase64: v2Buf.toString('base64'),
      }
    );
    expect(v2Res.status).toBe(201);
    expect(((await v2Res.json()) as { asset: { currentVersion: number } }).asset.currentVersion).toBe(2);

    // Signed download URL & download verification
    const dlUrlRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/media/${upBody.asset.id}/download-url`
    );
    expect(dlUrlRes.status).toBe(200);
    const { downloadUrl } = (await dlUrlRes.json()) as { downloadUrl: string };
    const dlRes = await fetch(`${baseUrl}${downloadUrl}`);
    expect(dlRes.status).toBe(200);
    const downloadedBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(downloadedBuf.equals(v2Buf)).toBe(true);

    // Delete asset
    const delRes = await api(
      ownerCookie,
      'DELETE',
      `/api/v1/workspaces/${wsId}/media/${upBody.asset.id}`
    );
    expect(delRes.status).toBe(200);
  });

  it('rejects spoofed/invalid files and oversized uploads', async () => {
    // Spoofed executable disguised as .mp4
    const badRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
      filename: 'malware.mp4',
      declaredMimeType: 'video/mp4',
      contentBase64: Buffer.from('MZ\x90\x00spoofed-mp4', 'latin1').toString('base64'),
    });
    expect(badRes.status).toBe(400);

    // Oversized file test
    const prevLimit = process.env.MEDIA_MAX_UPLOAD_BYTES;
    process.env.MEDIA_MAX_UPLOAD_BYTES = '16';
    try {
      const bigRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
        filename: 'too_big.png',
        contentBase64: makePngBuffer().toString('base64'),
      });
      expect(bigRes.status).toBe(413);
    } finally {
      if (prevLimit === undefined) delete process.env.MEDIA_MAX_UPLOAD_BYTES;
      else process.env.MEDIA_MAX_UPLOAD_BYTES = prevLimit;
    }
  });

  it('supports chunked upload progress tracking and interrupted upload abort', async () => {
    const pngBuf = makePngBuffer(800, 600);
    const initRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/uploads/init`, {
      filename: 'chunked.png',
      declaredMimeType: 'image/png',
      expectedByteSize: pngBuf.length,
    });
    expect(initRes.status).toBe(201);
    const assetId = ((await initRes.json()) as { asset: { id: string } }).asset.id;

    const c1 = await api(
      ownerCookie,
      'PUT',
      `/api/v1/workspaces/${wsId}/media/uploads/${assetId}/chunk`,
      { chunkBase64: pngBuf.subarray(0, 12).toString('base64') }
    );
    expect(c1.status).toBe(200);
    expect(((await c1.json()) as { progressPct: number }).progressPct).toBe(50);

    const c2 = await api(
      ownerCookie,
      'PUT',
      `/api/v1/workspaces/${wsId}/media/uploads/${assetId}/chunk`,
      { chunkBase64: pngBuf.subarray(12).toString('base64') }
    );
    expect(c2.status).toBe(200);
    expect(((await c2.json()) as { progressPct: number }).progressPct).toBe(100);

    const comp = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/media/uploads/${assetId}/complete`
    );
    expect(comp.status).toBe(200);
    expect(((await comp.json()) as { asset: { lifecycleStatus: string } }).asset.lifecycleStatus).toBe('READY');

    // Interrupted upload abort
    const abortInit = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/uploads/init`, {
      filename: 'interrupted.png',
      expectedByteSize: 100,
    });
    const abortId = ((await abortInit.json()) as { asset: { id: string } }).asset.id;
    const abortRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/media/uploads/${abortId}/abort`
    );
    expect(abortRes.status).toBe(200);
    expect(((await abortRes.json()) as { aborted: boolean }).aborted).toBe(true);
  });

  it('recovers failed background media processing jobs', async () => {
    const pngBuf = makePngBuffer(640, 480);
    const upRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
      filename: 'recoverable.png',
      contentBase64: pngBuf.toString('base64'),
    });
    const assetId = ((await upRes.json()) as { asset: { id: string } }).asset.id;

    // Fetch storageKey internally to simulate missing file then restore & recover
    const assetRow = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: assetId } });
    await deleteMediaObject(assetRow.storageKey);

    const job = await enqueueMediaJob({
      workspaceId: wsId,
      userId: ownerId,
      mediaAssetId: assetId,
      jobType: 'THUMBNAIL_GENERATION',
    });

    await expect(executeMediaJob(wsId, job.id)).rejects.toThrow(/not found/i);

    // Restore object and recover job via API
    await writeMediaObject(assetRow.storageKey, pngBuf);
    const recRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/media/jobs/${job.id}/recover`
    );
    expect(recRes.status).toBe(200);
    const recBody = (await recRes.json()) as { job: { status: string; progressPct: number } };
    expect(recBody.job.status).toBe('COMPLETED');
    expect(recBody.job.progressPct).toBe(100);
  });
});
