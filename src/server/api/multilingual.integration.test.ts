import 'dotenv/config';
import { execFile } from 'child_process';
import fs from 'fs/promises';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { prisma } from '../db/prisma.ts';
import { resolveFfmpegPath } from '../media/ffmpegBinary.ts';

const execFileAsync = promisify(execFile);
const RUN = `mloc-6d-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 6D Multilingual Localization & Dubbing Integration Tests', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let workspaceA = '';
  let workspaceB = '';
  let projectId = '';
  let sourceVideoAssetId = '';
  let bgMusicAssetId = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `User ${tag}`,
        email,
        password: 'StrongPassword!2026',
      }),
    });
    expect(res.status).toBe(200);
    return getCookie(res);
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

    cookieA = await register('owner-a');
    cookieB = await register('owner-b');

    const wsResA = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: 'Multilingual WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsResA.json()) as { workspace: { id: string } }).workspace.id;

    const wsResB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Multilingual WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsResB.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Global Launch Video',
      clientLabel: 'ZunoWave',
    });
    expect(projRes.status).toBe(201);
    projectId = ((await projRes.json()) as { project: { id: string } }).project.id;

    const ffmpeg = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-p6d-seed-'));
    try {
      const vidPath = path.join(tmpDir, 'master.mp4');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=640x360:r=30:d=3',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        vidPath,
      ]);
      const vidBuf = await fs.readFile(vidPath);
      const upVid = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'master.mp4',
        contentBase64: vidBuf.toString('base64'),
      });
      expect(upVid.status).toBe(201);
      sourceVideoAssetId = ((await upVid.json()) as { asset: { id: string } }).asset.id;

      const bgPath = path.join(tmpDir, 'bg_music.wav');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=220:sample_rate=44100:duration=3',
        '-acodec',
        'pcm_s16le',
        '-ac',
        '1',
        bgPath,
      ]);
      const bgBuf = await fs.readFile(bgPath);
      const upBg = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'bg_music.wav',
        contentBase64: bgBuf.toString('base64'),
      });
      expect(upBg.status).toBe(201);
      bgMusicAssetId = ((await upBg.json()) as { asset: { id: string } }).asset.id;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceA, workspaceB] } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await prisma.$disconnect();
  });

  it('executes full localization & dubbing workflow with glossary, human approvals, cost gates, video render, and multi-variant storage', async () => {
    // 1. Add glossary term preserving brand name
    const glossRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/glossary`,
      {
        sourceTerm: 'ZunoWave',
        targetTerm: 'ZunoWave',
        targetLocale: 'ta-IN',
        doNotTranslate: true,
      }
    );
    expect(glossRes.status).toBe(201);

    // 2. Translate & create en-IN variant and ta-IN variant for the same project
    const enVarRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/variants/translate`,
      {
        projectId,
        sourceVideoAssetId,
        targetLanguage: 'en-IN',
        sourceScript: 'Welcome to ZunoWave studio. Create multilingual videos fast.',
      }
    );
    expect(enVarRes.status).toBe(201);
    const enVariant = ((await enVarRes.json()) as { variant: { id: string } }).variant;

    const taVarRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/variants/translate`,
      {
        projectId,
        sourceVideoAssetId,
        targetLanguage: 'ta-IN',
        sourceScript: 'Welcome to ZunoWave studio.',
      }
    );
    expect(taVarRes.status).toBe(201);
    const taVariant = ((await taVarRes.json()) as {
      variant: { id: string; localizedScript: string };
    }).variant;
    expect(taVariant.localizedScript).toContain('ZunoWave');

    // 3. Attempting to dub before translation approval fails (400)
    const preApproveDub = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/variants/${enVariant.id}/dub`,
      { providerKey: 'local_tts', renderVideo: true }
    );
    expect(preApproveDub.status).toBe(400);

    // 4. Approve translation
    const appTrans = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/variants/${enVariant.id}/approve-translation`
    );
    expect(appTrans.status).toBe(200);

    // 5. Paid provider without cost authorization returns 402
    const paidUnauth = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/variants/${enVariant.id}/dub`,
      {
        providerKey: 'google_cloud_tts',
        defaultVoiceId: 'en-IN-Chirp3-HD-Kore',
        authorizeCost: false,
      }
    );
    expect(paidUnauth.status).toBe(402);

    // 6. Execute dubbing with local_tts + background music preservation + video rendering
    const dubRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/variants/${enVariant.id}/dub`,
      {
        providerKey: 'local_tts',
        defaultVoiceId: 'local-default-en',
        backgroundMusicAssetId: bgMusicAssetId,
        renderVideo: true,
      }
    );
    expect(dubRes.status).toBe(201);
    const dubBody = (await dubRes.json()) as {
      variant: {
        generatedAudioAssetId: string;
        renderedVideoAssetId: string;
        subtitleSrt: string;
        subtitleVtt: string;
      };
      qualityReport: {
        clippingDetected: boolean;
        subtitleTimingValid: boolean;
        videoSyncVerified: boolean;
        lipSyncIncluded: boolean;
        nativeSpeakerReviewRequired: boolean;
      };
    };
    expect(dubBody.variant.generatedAudioAssetId).toBeTruthy();
    expect(dubBody.variant.renderedVideoAssetId).toBeTruthy();
    expect(dubBody.variant.subtitleSrt).toContain('-->');
    expect(dubBody.variant.subtitleVtt).toContain('WEBVTT');
    expect(dubBody.qualityReport.subtitleTimingValid).toBe(true);
    expect(dubBody.qualityReport.videoSyncVerified).toBe(true);
    expect(dubBody.qualityReport.lipSyncIncluded).toBe(false);
    expect(dubBody.qualityReport.nativeSpeakerReviewRequired).toBe(true);

    // 7. Final approval requires nativeSpeakerReviewed=true
    const noNative = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/variants/${enVariant.id}/approve-final`,
      { decision: 'APPROVED', nativeSpeakerReviewed: false }
    );
    expect(noNative.status).toBe(400);

    const finalOk = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/multilingual/variants/${enVariant.id}/approve-final`,
      { decision: 'APPROVED', nativeSpeakerReviewed: true }
    );
    expect(finalOk.status).toBe(200);

    // 8. List all project variants (2 variants, 1 shared sourceVideoAssetId)
    const listRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/multilingual/projects/${projectId}/variants`
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      variants: Array<{ sourceVideoAssetId: string }>;
    };
    expect(listBody.variants.length).toBe(2);
    expect(listBody.variants[0].sourceVideoAssetId).toBe(sourceVideoAssetId);
    expect(listBody.variants[1].sourceVideoAssetId).toBe(sourceVideoAssetId);

    // 9. Cross-tenant isolation check
    const cross = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/multilingual/projects/${projectId}/variants`
    );
    expect(cross.status).toBe(403);
    expect(workspaceB).not.toBe(workspaceA);
  }, 45_000);
});
