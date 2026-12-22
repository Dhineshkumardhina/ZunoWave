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
import { probeVideoFile, resolveFfmpegPath } from '../media/ffmpegBinary';
import { closeMediaQueue } from '../media/mediaQueue';
import { resolveSafeStoragePath, verifySignedDownloadToken } from '../media/mediaStorage';
import { createVideoRenderJob, recoverVideoRenderJob } from '../media/videoRenderWorker';

const execFileAsync = promisify(execFile);
const RUN = `audit-4f-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

async function assertPlayableMp4(ffmpegPath: string, filePath: string) {
  // Full stream decode check with ffmpeg -v error -f null - ensures the MP4 is genuinely playable
  const { stderr } = await execFileAsync(
    ffmpegPath,
    ['-v', 'error', '-i', filePath, '-f', 'null', '-'],
    { timeout: 20_000 }
  );
  expect(stderr.trim()).toBe('');
}

describe('Phase 4F Independent Media Security, Quality & Output Audit', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let otherOwnerCookie: string;
  let ownerId: string;
  let wsId: string;
  let otherWsId: string;
  let clipId: string;
  let ffmpegPath: string;

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ name: `User ${tag}`, email, password: 'StrongPassword!2026' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { id: string } };
    return { userId: body.user.id, cookie: getCookie(res) };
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
    ffmpegPath = await resolveFfmpegPath();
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
      name: 'Audit 4F WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    const otherWsRes = await api(otherOwnerCookie, 'POST', '/api/v1/workspaces', {
      name: 'Other 4F WS',
      slug: `${RUN}-other-ws`,
      type: 'BUSINESS',
    });
    otherWsId = ((await otherWsRes.json()) as { workspace: { id: string } }).workspace.id;

    // Generate real 1280x720 MP4 with audio
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-4f-seed-'));
    try {
      const vidPath = path.join(tmpDir, 'audit_clip.mp4');
      await execFileAsync(ffmpegPath, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=1280x720:r=30:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=520:sample_rate=48000:duration=2',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        vidPath,
      ]);
      const buf = await fs.readFile(vidPath);
      const up = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
        filename: 'audit_clip.mp4',
        contentBase64: buf.toString('base64'),
      });
      expect(up.status).toBe(201);
      clipId = ((await up.json()) as { asset: { id: string } }).asset.id;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  afterAll(async () => {
    await closeMediaQueue();
    await prisma.workspace.deleteMany({
      where: { id: { in: [wsId, otherWsId].filter(Boolean) } },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('blocks malicious uploads, path traversal, command injection, cross-tenant access, and malformed instructions', async () => {
    // 1. Malicious PE executable disguised as MP4
    const exeRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
      filename: 'trojan.mp4',
      contentBase64: Buffer.from('MZ\x90\x00fake-pe', 'latin1').toString('base64'),
    });
    expect(exeRes.status).toBe(400);

    // 2. Path traversal blocked
    expect(() => resolveSafeStoragePath('tenants/../../etc/passwd')).toThrow();

    // 3. Command injection in render instructions rejected by Zod (400)
    const cmdInj = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/video/render-jobs`, {
      aspectRatio: '16:9; rm -rf /',
      resolution: '720p',
      clips: [{ assetId: clipId, startSec: 0, endSec: 1.0, transition: 'none' }],
    });
    expect(cmdInj.status).toBe(400);

    // 4. Malformed clip range (endSec < startSec) -> 400
    const badRange = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/video/render-jobs`, {
      aspectRatio: '16:9',
      resolution: '720p',
      clips: [{ assetId: clipId, startSec: 2, endSec: 1, transition: 'none' }],
    });
    expect(badRange.status).toBe(400);

    // 5. Cross-tenant access & tampered download token -> 403
    const crossAsset = await api(
      otherOwnerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/media/${clipId}/download-url`
    );
    expect(crossAsset.status).toBe(403);

    expect(() => verifySignedDownloadToken('tampered.token')).toThrow();
    const dlBad = await fetch(`${baseUrl}/api/v1/media/download?token=tampered.token`);
    expect(dlBad.status).toBe(403);
  });

  it('renders and verifies real playable MP4 outputs across multiple aspect ratios & resolutions', async () => {
    const matrix: Array<{
      aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
      resolution: '480p' | '720p';
      expectedW: number;
      expectedH: number;
    }> = [
      { aspectRatio: '16:9', resolution: '480p', expectedW: 854, expectedH: 480 },
      { aspectRatio: '1:1', resolution: '720p', expectedW: 720, expectedH: 720 },
      { aspectRatio: '4:5', resolution: '720p', expectedW: 720, expectedH: 900 },
    ];

    const tmpVerify = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-4f-verify-'));
    try {
      for (const spec of matrix) {
        const rRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/video/render-jobs`, {
          aspectRatio: spec.aspectRatio,
          resolution: spec.resolution,
          fps: 30,
          codec: 'H264',
          clips: [{ assetId: clipId, startSec: 0, endSec: 1.0, transition: 'fade' }],
        });
        expect(rRes.status).toBe(201);
        const rBody = (await rRes.json()) as {
          job: { outputAssetId: string; status: string };
        };
        expect(rBody.job.status).toBe('COMPLETED');

        const dlUrlRes = await api(
          ownerCookie,
          'GET',
          `/api/v1/workspaces/${wsId}/media/${rBody.job.outputAssetId}/download-url`
        );
        const { downloadUrl } = (await dlUrlRes.json()) as { downloadUrl: string };
        const dlRes = await fetch(`${baseUrl}${downloadUrl}`);
        expect(dlRes.status).toBe(200);

        const outPath = path.join(tmpVerify, `${spec.aspectRatio.replace(':', 'x')}.mp4`);
        await fs.writeFile(outPath, Buffer.from(await dlRes.arrayBuffer()));

        // Verify playability (0 decode errors) and exact FFmpeg probe dimensions + audio
        await assertPlayableMp4(ffmpegPath, outPath);
        const probed = await probeVideoFile(outPath);
        expect(probed.width).toBe(spec.expectedW);
        expect(probed.height).toBe(spec.expectedH);
        expect(probed.hasAudio).toBe(true);
        expect(probed.durationSec).toBeGreaterThanOrEqual(0.8);
      }
    } finally {
      await fs.rm(tmpVerify, { recursive: true, force: true });
    }
  }, 60_000);

  it('recovers a failed VideoRenderJob cleanly when source/worker state is restored', async () => {
    const job = await createVideoRenderJob({
      workspaceId: wsId,
      userId: ownerId,
      input: {
        aspectRatio: '16:9',
        resolution: '480p',
        fps: 30,
        codec: 'H264',
        autoCutSilences: false,
        clips: [{ assetId: clipId, startSec: 0, endSec: 1.0, transition: 'none' }],
      },
    });

    // Mark FAILED with 1 attempt to simulate transient worker failure
    await prisma.videoRenderJob.update({
      where: { id: job.id },
      data: { status: 'FAILED', attempts: 1, errorMessage: 'Simulated worker interruption' },
    });

    const recovered = await recoverVideoRenderJob(wsId, ownerId, job.id);
    expect(recovered.status).toBe('COMPLETED');
    expect(recovered.progressPct).toBe(100);
    expect(recovered.attempts).toBe(2);
    expect(recovered.outputAssetId).toBeTruthy();
  }, 30_000);
});
