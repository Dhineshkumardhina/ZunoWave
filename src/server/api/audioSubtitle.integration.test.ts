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
import { resolveFfmpegPath } from '../media/ffmpegBinary';
import { closeMediaQueue } from '../media/mediaQueue';

const execFileAsync = promisify(execFile);
const RUN = `asub-4e-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 4E Audio, Subtitle & B-Roll Intelligence (Integration)', () => {
  let server: Server;
  let baseUrl: string;
  let ownerCookie: string;
  let wsId: string;
  let videoAssetId: string;
  let musicAssetId: string;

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
      name: 'Audio Subtitle WS',
      slug: `${RUN}-ws`,
      type: 'BUSINESS',
    });
    wsId = ((await wsRes.json()) as { workspace: { id: string } }).workspace.id;

    // Seed real MP4 + WAV background music using FFmpeg
    const ffmpegPath = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-4e-seed-'));
    try {
      const vidPath = path.join(tmpDir, 'source.mp4');
      await execFileAsync(ffmpegPath, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=640x360:r=30:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=2',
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

      const wavPath = path.join(tmpDir, 'music_bed.wav');
      await execFileAsync(ffmpegPath, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=220:sample_rate=48000:duration=2',
        '-acodec',
        'pcm_s16le',
        '-ac',
        '2',
        wavPath,
      ]);

      const vidBuf = await fs.readFile(vidPath);
      const wavBuf = await fs.readFile(wavPath);

      const u1 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
        filename: 'studio_demo_scene.mp4',
        contentBase64: vidBuf.toString('base64'),
      });
      videoAssetId = ((await u1.json()) as { asset: { id: string } }).asset.id;

      const u2 = await api(ownerCookie, 'POST', `/api/v1/workspaces/${wsId}/media/upload`, {
        filename: 'ambient_music_bed.wav',
        contentBase64: wavBuf.toString('base64'),
      });
      musicAssetId = ((await u2.json()) as { asset: { id: string } }).asset.id;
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

  it('extracts audio, enhances with noise reduction/loudnorm/fade/music mix, and syncs to video', async () => {
    // 1. Extract audio from video
    const extRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/audio-subtitle/audio/extract`,
      { videoAssetId }
    );
    expect(extRes.status).toBe(201);
    const extBody = (await extRes.json()) as {
      asset: { id: string; mediaType: string; sampleRate: number };
    };
    expect(extBody.asset.mediaType).toBe('WAV');
    expect(extBody.asset.sampleRate).toBe(48000);

    // 2. Enhance + mix with background music bed + fade in/out
    const enhRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/audio-subtitle/audio/enhance`,
      {
        assetId: extBody.asset.id,
        musicAssetId,
        noiseReduction: true,
        loudnessNormalization: true,
        fadeInSec: 0.2,
        fadeOutSec: 0.2,
        voiceVolume: 1.0,
        musicVolume: 0.2,
      }
    );
    expect(enhRes.status).toBe(201);
    const enhBody = (await enhRes.json()) as {
      asset: { id: string; durationSec: number; sampleRate: number };
    };
    expect(enhBody.asset.sampleRate).toBe(48000);
    expect(enhBody.asset.durationSec).toBeGreaterThanOrEqual(1.8);

    // 3. Synchronize enhanced audio back onto video
    const syncRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/audio-subtitle/audio/sync-video`,
      { videoAssetId, audioAssetId: enhBody.asset.id }
    );
    expect(syncRes.status).toBe(201);
    const syncBody = (await syncRes.json()) as {
      verified: { hasAudio: boolean; width: number; height: number; durationSec: number };
    };
    expect(syncBody.verified.hasAudio).toBe(true);
    expect(syncBody.verified.width).toBe(640);
    expect(syncBody.verified.durationSec).toBeGreaterThanOrEqual(1.8);
  }, 45_000);

  it('generates SRT/VTT subtitles, burns subtitles into video, and recommends licensed workspace B-roll', async () => {
    const subRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/audio-subtitle/subtitles/generate`,
      {
        assetId: videoAssetId,
        language: 'en',
        transcriptHint: 'ZunoWave automates production. Every render is verified.',
      }
    );
    expect(subRes.status).toBe(200);
    const subBody = (await subRes.json()) as {
      srt: string;
      vtt: string;
      cues: Array<{ index: number; startSec: number; endSec: number; text: string }>;
      timing: { valid: boolean };
    };
    expect(subBody.timing.valid).toBe(true);
    expect(subBody.srt).toContain('-->');
    expect(subBody.vtt).toContain('WEBVTT');

    const burnRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/audio-subtitle/subtitles/burn-in`,
      {
        assetId: videoAssetId,
        cues: subBody.cues,
        style: { fontSize: 24, alignment: 2 },
      }
    );
    expect(burnRes.status).toBe(201);
    const burnBody = (await burnRes.json()) as {
      verified: { width: number; height: number; durationSec: number };
    };
    expect(burnBody.verified.width).toBe(640);
    expect(burnBody.verified.durationSec).toBeGreaterThanOrEqual(1.8);

    // B-Roll intelligence
    const brollRes = await api(
      ownerCookie,
      'POST',
      `/api/v1/workspaces/${wsId}/audio-subtitle/broll/recommend`,
      {
        scenes: [
          {
            sceneId: 'scene-1',
            title: 'Studio Demo',
            visualDirection: 'Close-up studio demo scene walkthrough',
          },
        ],
      }
    );
    expect(brollRes.status).toBe(200);
    const brollBody = (await brollRes.json()) as {
      externalStockDownloadsBlocked: boolean;
      matches: Array<{
        matchedAssetId: string;
        matchedAssetName: string;
        licenseType: string;
        authorizedForUse: boolean;
      }>;
    };
    expect(brollBody.externalStockDownloadsBlocked).toBe(true);
    expect(brollBody.matches[0].matchedAssetId).toBeTruthy();
    expect(brollBody.matches[0].matchedAssetName).toContain('studio_demo_scene.mp4');
    expect(brollBody.matches[0].licenseType).toBe('USER_UPLOADED_OWNED');
    expect(brollBody.matches[0].authorizedForUse).toBe(true);
  }, 45_000);
});
