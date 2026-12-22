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

const execFileAsync = promisify(execFile);
const RUN = `render-4c-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

async function generateSyntheticMp4(
  ffmpegPath: string,
  outPath: string,
  color: string,
  durationSec = 2
): Promise<Buffer> {
  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=1280x720:r=30:d=${durationSec}`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:sample_rate=48000:duration=${durationSec}`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      outPath,
    ],
    { timeout: 20_000 }
  );
  return fs.readFile(outPath);
}

describe('Phase 4C Real FFmpeg Video Processing & Rendering (Integration)', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let wsId: string;
  let clip1Id: string;
  let clip2Id: string;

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
    ownerCookie = owner.cookie;

    const wsRes = await api(ownerCookie, 'POST', '/api/v1/workspaces', {
      name: 'FFmpeg Render Studio WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    // Generate 2 real 1280x720 MP4 clips with audio and upload them
    const ffmpegPath = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-4c-seed-'));
    try {
      const buf1 = await generateSyntheticMp4(ffmpegPath, path.join(tmpDir, 'c1.mp4'), 'blue', 2);
      const buf2 = await generateSyntheticMp4(ffmpegPath, path.join(tmpDir, 'c2.mp4'), 'red', 2);

      const u1 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
        filename: 'clip_blue_720p.mp4',
        declaredMimeType: 'video/mp4',
        contentBase64: buf1.toString('base64'),
      });
      expect(u1.status).toBe(201);
      clip1Id = ((await u1.json()) as { asset: { id: string } }).asset.id;

      const u2 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
        filename: 'clip_red_720p.mp4',
        declaredMimeType: 'video/mp4',
        contentBase64: buf2.toString('base64'),
      });
      expect(u2.status).toBe(201);
      clip2Id = ((await u2.json()) as { asset: { id: string } }).asset.id;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  afterAll(async () => {
    await closeMediaQueue();
    await prisma.workspace.deleteMany({ where: { id: wsId } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('probes video duration, resolution, fps, audio stream, generates thumbnail, and detects scenes', async () => {
    const probeRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/assets/${clip1Id}/probe`
    );
    expect(probeRes.status).toBe(200);
    const probeBody = (await probeRes.json()) as {
      probe: {
        durationSec: number;
        width: number;
        height: number;
        fps: number;
        hasAudio: boolean;
      };
      thumbnailAssetId: string;
    };
    expect(probeBody.probe.width).toBe(1280);
    expect(probeBody.probe.height).toBe(720);
    expect(probeBody.probe.fps).toBe(30);
    expect(probeBody.probe.hasAudio).toBe(true);
    expect(probeBody.probe.durationSec).toBeGreaterThanOrEqual(1.8);
    expect(probeBody.thumbnailAssetId).toBeTruthy();

    const scenesRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/assets/${clip1Id}/scenes`
    );
    expect(scenesRes.status).toBe(200);
    const scenesBody = (await scenesRes.json()) as {
      sceneBoundariesSec: unknown[];
      silentIntervals: unknown[];
    };
    expect(Array.isArray(scenesBody.sceneBoundariesSec)).toBe(true);
    expect(Array.isArray(scenesBody.silentIntervals)).toBe(true);
  }, 30_000);

  it('trims, merges, converts 16:9->9:16 @ 720p, and produces a verified real MP4 output', async () => {
    const idemKey = `render-${RUN}`;
    const renderRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/render-jobs`,
      {
        aspectRatio: '9:16',
        resolution: '720p',
        fps: 30,
        codec: 'H264',
        idempotencyKey: idemKey,
        clips: [
          { assetId: clip1Id, startSec: 0, endSec: 1.0, transition: 'fade' },
          { assetId: clip2Id, startSec: 0.5, endSec: 1.5, transition: 'none' },
        ],
      }
    );
    expect(renderRes.status).toBe(201);
    const renderBody = (await renderRes.json()) as {
      job: {
        id: string;
        status: string;
        progressPct: number;
        outputAssetId: string;
        thumbnailAssetId: string;
        outputMetadata: {
          verified: boolean;
          width: number;
          height: number;
          hasAudio: boolean;
          durationSec: number;
        };
      };
    };
    expect(renderBody.job.status).toBe('COMPLETED');
    expect(renderBody.job.progressPct).toBe(100);
    expect(renderBody.job.outputMetadata.verified).toBe(true);
    expect(renderBody.job.outputMetadata.width).toBe(720);
    expect(renderBody.job.outputMetadata.height).toBe(1280);
    expect(renderBody.job.outputMetadata.hasAudio).toBe(true);

    // Duplicate render prevention via idempotencyKey
    const dupRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/render-jobs`,
      {
        aspectRatio: '9:16',
        resolution: '720p',
        fps: 30,
        codec: 'H264',
        idempotencyKey: idemKey,
        clips: [{ assetId: clip1Id, startSec: 0, endSec: 1.0, transition: 'none' }],
      }
    );
    expect(dupRes.status).toBe(201);
    expect(((await dupRes.json()) as { job: { id: string } }).job.id).toBe(renderBody.job.id);

    // Independently download and probe the real rendered MP4 file
    const dlUrlRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/media/${renderBody.job.outputAssetId}/download-url`
    );
    const { downloadUrl } = (await dlUrlRes.json()) as { downloadUrl: string };
    const dlRes = await fetch(`${baseUrl}${downloadUrl}`);
    expect(dlRes.status).toBe(200);
    const renderedBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(renderedBuf.length).toBeGreaterThan(2000);

    const tmpVerify = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-4c-verify-'));
    try {
      const verifyPath = path.join(tmpVerify, 'verified.mp4');
      await fs.writeFile(verifyPath, renderedBuf);
      const probedOut = await probeVideoFile(verifyPath);
      expect(probedOut.width).toBe(720);
      expect(probedOut.height).toBe(1280);
      expect(probedOut.hasAudio).toBe(true);
      expect(probedOut.durationSec).toBeGreaterThanOrEqual(1.8);
    } finally {
      await fs.rm(tmpVerify, { recursive: true, force: true });
    }

    // Verify original source asset was preserved untouched
    const origClip = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: clip1Id } });
    expect(origClip.deletedAt).toBeNull();
    expect(origClip.width).toBe(1280);
  }, 60_000);

  it('supports render cancellation and rejects corrupted video files', async () => {
    // Queue without executing (sync=false), then cancel
    const qRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/render-jobs?sync=false`,
      {
        aspectRatio: '16:9',
        resolution: '480p',
        clips: [{ assetId: clip1Id, startSec: 0, endSec: 1.0, transition: 'none' }],
      }
    );
    expect(qRes.status).toBe(201);
    const qId = ((await qRes.json()) as { job: { id: string } }).job.id;

    const cancelRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/render-jobs/${qId}/cancel`
    );
    expect(cancelRes.status).toBe(200);
    expect(((await cancelRes.json()) as { job: { status: string } }).job.status).toBe('CANCELLED');

    // Corrupted MP4 probe test (valid ftyp header followed by garbage)
    const corruptBuf = Buffer.from([
      0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0xff, 0xff, 0xff, 0xff,
    ]);
    const badUp = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
      filename: 'corrupt.mp4',
      contentBase64: corruptBuf.toString('base64'),
    });
    expect(badUp.status).toBe(201);
    const badId = ((await badUp.json()) as { asset: { id: string } }).asset.id;

    const badProbe = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/assets/${badId}/probe`
    );
    expect(badProbe.status).toBe(400);
  });

  it('persists Video Studio timeline sessions, generates structured AI edit plans, and approves final video', async () => {
    const projRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/projects`, {
      title: 'Phase 4D Studio Project',
    });
    expect(projRes.status).toBe(201);
    const projectId = ((await projRes.json()) as { project: { id: string } }).project.id;

    // Save timeline session
    const saveRes = await api(
      ownerCookie,
      'PUT',
      `/api/v1/workspaces/${wsId}/video/projects/${projectId}/timeline`,
      {
        aspectRatio: '9:16',
        resolution: '720p',
        fps: 30,
        tracks: {
          videoTrack: [{ uid: 'v-1', assetUuid: clip1Id, startSec: 0, endSec: 1.5, transition: 'fade' }],
          subtitles: ['Approved hook subtitle'],
        },
      }
    );
    expect(saveRes.status).toBe(200);

    // Restore timeline session
    const getRes = await api(
      ownerCookie,
      'GET',
      `/api/v1/workspaces/${wsId}/video/projects/${projectId}/timeline`
    );
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { timeline: { aspectRatio: string } };
    expect(getBody.timeline.aspectRatio).toBe('9:16');

    // Generate structured AI edit plan
    const aiRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/ai-edit-plan`,
      {
        scriptSummary: 'Launch walkthrough for creators',
        clips: [{ id: 'v-1', name: 'clip_blue_720p.mp4', durationSec: 2, tag: 'Video' }],
        allowFallback: true,
      }
    );
    expect(aiRes.status).toBe(200);
    const aiBody = (await aiRes.json()) as {
      plan: { usefulScenes: string[]; subtitleCues: string[] };
    };
    expect(aiBody.plan.usefulScenes.length).toBeGreaterThanOrEqual(1);

    // Render & Approve Final Video
    const rRes = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/video/render-jobs`, {
      projectId,
      aspectRatio: '9:16',
      resolution: '720p',
      clips: [{ assetId: clip1Id, startSec: 0, endSec: 1.2, transition: 'fade' }],
    });
    expect(rRes.status).toBe(201);
    const jobId = ((await rRes.json()) as { job: { id: string } }).job.id;

    const appRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/video/render-jobs/${jobId}/approve`
    );
    expect(appRes.status).toBe(200);
    expect(((await appRes.json()) as { approved: boolean }).approved).toBe(true);
  });
});
