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
const RUN = `qual-7b-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 7B Deterministic Media Quality Engine (Integration)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let workspaceA = '';
  let workspaceB = '';
  let clean1080pId = '';
  let defectiveVideoId = '';
  let voiceWavId = '';
  let musicWavId = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `QA ${tag}`,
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
      name: 'Quality Engine WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsResA.json()) as { workspace: { id: string } }).workspace.id;

    const wsResB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Quality Engine WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsResB.json()) as { workspace: { id: string } }).workspace.id;

    const ffmpeg = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zw-7b-seed-'));
    try {
      // 1. Clean 1080p MP4 with -14 LUFS tone & testsrc2 pattern (textured, non-black, non-frozen)
      const cleanPath = path.join(tmpDir, 'clean_1080p.mp4');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=1920x1080:rate=24:duration=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=1',
        '-vf',
        'drawgrid=w=64:h=64:t=2:c=white@0.8',
        '-af',
        'loudnorm=I=-14:TP=-1.5:LRA=7',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '32',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        cleanPath,
      ]);
      const upClean = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'clean_1080p.mp4',
        contentBase64: (await fs.readFile(cleanPath)).toString('base64'),
      });
      expect(upClean.status).toBe(201);
      clean1080pId = ((await upClean.json()) as { asset: { id: string } }).asset.id;

      // 2. Deliberately defective MP4: low-res 320x240, pure black frames, clipped 0dBFS audio
      const defPath = path.join(tmpDir, 'defective.mp4');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=320x240:r=24:duration=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=44100:duration=2',
        '-af',
        'volume=25dB',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        defPath,
      ]);
      const upDef = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'defective.mp4',
        contentBase64: (await fs.readFile(defPath)).toString('base64'),
      });
      expect(upDef.status).toBe(201);
      defectiveVideoId = ((await upDef.json()) as { asset: { id: string } }).asset.id;

      // 3. Voice + Music WAVs for dynamic sidechaincompress ducking test
      const voicePath = path.join(tmpDir, 'voice.wav');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=300:sample_rate=48000:duration=2',
        '-acodec',
        'pcm_s16le',
        '-ac',
        '2',
        voicePath,
      ]);
      const upVoice = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'voice.wav',
        contentBase64: (await fs.readFile(voicePath)).toString('base64'),
      });
      voiceWavId = ((await upVoice.json()) as { asset: { id: string } }).asset.id;

      const musicPath = path.join(tmpDir, 'music.wav');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=180:sample_rate=48000:duration=2',
        '-acodec',
        'pcm_s16le',
        '-ac',
        '2',
        musicPath,
      ]);
      const upMusic = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'music.wav',
        contentBase64: (await fs.readFile(musicPath)).toString('base64'),
      });
      musicWavId = ((await upMusic.json()) as { asset: { id: string } }).asset.id;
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

  it('evaluates clean 1080p asset as PASSED without false-positive defects', async () => {
    const res = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/assessments`,
      {
        mediaAssetId: clean1080pId,
        cues: [{ index: 1, startSec: 0, endSec: 0.9, text: 'Clean 1080p test caption.' }],
        knownSyncMarkerOffsetMs: 12,
        executeImmediately: true,
      }
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      assessment: {
        status: string;
        gateStatus: string;
        overallScore: number;
        measurementsJson: {
          video: { width: number; height: number; fullDecodeOk: boolean };
          audio: { clippingDetected: boolean; avSyncOffsetMs: number };
        };
      };
    };
    expect(body.assessment.status).toBe('SUCCEEDED');
    expect(body.assessment.gateStatus).toBe('PASSED');
    expect(body.assessment.overallScore).toBeGreaterThanOrEqual(80);
    expect(body.assessment.measurementsJson.video.width).toBe(1920);
    expect(body.assessment.measurementsJson.video.height).toBe(1080);
    expect(body.assessment.measurementsJson.video.fullDecodeOk).toBe(true);
    expect(body.assessment.measurementsJson.audio.clippingDetected).toBe(false);
    expect(body.assessment.measurementsJson.audio.avSyncOffsetMs).toBe(12);
  }, 45_000);

  it('detects black frames, low resolution, and audio clipping on defective fixture and blocks gate', async () => {
    const res = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/assessments`,
      {
        mediaAssetId: defectiveVideoId,
        executeImmediately: true,
      }
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      assessment: {
        gateStatus: string;
        issues: Array<{ id: string; checkCode: string; severity: string }>;
      };
    };
    expect(body.assessment.gateStatus).toBe('BLOCKED');
    const codes = body.assessment.issues.map((i) => i.checkCode);
    expect(codes).toContain('VIDEO_BLACK_FRAMES');
    expect(codes).toContain('VIDEO_LOW_RESOLUTION');
    expect(codes).toContain('AUDIO_CLIPPING_DETECTED');

    // Resolve one issue as FIXED
    const firstIssue = body.assessment.issues[0];
    const patchRes = await api(
      cookieA,
      'PATCH',
      `/api/v1/workspaces/${workspaceA}/quality/issues/${firstIssue.id}`,
      { status: 'FIXED' }
    );
    expect(patchRes.status).toBe(200);

    // Cross-tenant history access blocked
    const cross = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/quality/assets/${defectiveVideoId}/history`
    );
    expect(cross.status).toBe(403);
    expect(workspaceB).not.toBe(workspaceA);
  }, 45_000);

  it('applies real FFmpeg sidechaincompress dynamic audio ducking remediation and supports policy + cancellation', async () => {
    const polRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/policies`,
      {
        name: 'YouTube 1080p Policy',
        projectType: 'LONG_FORM',
        targetPlatform: 'YOUTUBE',
        thresholds: { minWidth: 1920, minHeight: 1080 },
        isDefault: true,
      }
    );
    expect(polRes.status).toBe(201);

    // Queue then cancel an assessment
    const qRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/assessments`,
      { mediaAssetId: clean1080pId, executeImmediately: false }
    );
    expect(qRes.status).toBe(201);
    const queuedId = ((await qRes.json()) as { assessment: { id: string } }).assessment.id;

    const cancelRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/assessments/${queuedId}/cancel`
    );
    expect(cancelRes.status).toBe(200);
    expect(((await cancelRes.json()) as { assessment: { status: string } }).assessment.status).toBe(
      'CANCELLED'
    );

    // Dynamic ducking remediation
    const duckRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/remediate`,
      {
        action: 'DYNAMIC_DUCKING',
        assetId: voiceWavId,
        musicAssetId: musicWavId,
      }
    );
    expect(duckRes.status).toBe(201);
    const duckBody = (await duckRes.json()) as {
      asset: { metadataJson: { dynamicDuckingApplied: boolean; sidechaincompress: boolean } };
    };
    expect(duckBody.asset.metadataJson.dynamicDuckingApplied).toBe(true);
    expect(duckBody.asset.metadataJson.sidechaincompress).toBe(true);
  }, 45_000);
});
