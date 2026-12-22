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
const RUN = `agen-6b-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 6B Voice & Audio Generation Integration Tests', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let workspaceA = '';
  let workspaceB = '';
  let sampleAssetId = '';
  let videoAssetId = '';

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
      name: 'Audio Gen WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsResA.json()) as { workspace: { id: string } }).workspace.id;

    const wsResB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Audio Gen WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsResB.json()) as { workspace: { id: string } }).workspace.id;

    // Seed real 1s WAV voice sample + 2s MP4 video using FFmpeg
    const ffmpeg = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-p6b-seed-'));
    try {
      const wavPath = path.join(tmpDir, 'sample.wav');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=220:sample_rate=44100:duration=1',
        '-acodec',
        'pcm_s16le',
        '-ac',
        '1',
        wavPath,
      ]);
      const wavBuf = await fs.readFile(wavPath);
      const upWav = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'voice-sample.wav',
        contentBase64: wavBuf.toString('base64'),
      });
      expect(upWav.status).toBe(201);
      sampleAssetId = ((await upWav.json()) as { asset: { id: string } }).asset.id;

      const vidPath = path.join(tmpDir, 'video.mp4');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=640x360:r=30:d=2',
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
        filename: 'base-scene.mp4',
        contentBase64: vidBuf.toString('base64'),
      });
      expect(upVid.status).toBe(201);
      videoAssetId = ((await upVid.json()) as { asset: { id: string } }).asset.id;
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

  it('lists providers, capabilities, and multilingual voice catalog', async () => {
    const prov = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/audio-generation/providers`
    );
    expect(prov.status).toBe(200);
    const provBody = (await prov.json()) as {
      providers: unknown[];
      supportedLocales: string[];
    };
    expect(provBody.providers.length).toBe(4);
    expect(provBody.supportedLocales).toContain('ta-IN');

    const cat = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/audio-generation/voices/catalog?locale=ta-IN`
    );
    expect(cat.status).toBe(200);
    const catBody = (await cat.json()) as { voices: unknown[] };
    expect(catBody.voices.length).toBeGreaterThanOrEqual(1);
  });

  it('synthesizes real speech audio using local_tts (Windows System.Speech) and integrates voiceover into video', async () => {
    const longText =
      'ZunoWave audio engine is now online. '.repeat(4) +
      'This multi-segment synthesis test verifies real speech waveform output and assembly.';

    const res = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs`,
      {
        providerKey: 'local_tts',
        providerVoiceId: 'local-default-en',
        locale: 'en-US',
        outputFormat: 'WAV',
        text: longText,
        speed: 1.05,
        executeImmediately: true,
        idempotencyKey: `local-speech-${Date.now()}`,
      }
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      job: { status: string; executionMode: string };
      asset: {
        id: string;
        mediaType: string;
        byteSize: number;
        metadataJson: { aiGenerated: boolean; syntheticVoiceDisclosure: boolean };
      };
    };
    expect(body.job.status).toBe('SUCCEEDED');
    expect(body.job.executionMode).toBe('local-model');
    expect(body.asset.mediaType).toBe('WAV');
    expect(body.asset.byteSize).toBeGreaterThan(1000);
    expect(body.asset.metadataJson.aiGenerated).toBe(true);
    expect(body.asset.metadataJson.syntheticVoiceDisclosure).toBe(true);

    // Integrate generated voiceover into video project asset
    const syncRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/integrate-video`,
      {
        videoAssetId,
        voiceoverAssetId: body.asset.id,
      }
    );
    expect(syncRes.status).toBe(201);
  }, 45_000);

  it('enforces paid-provider cost authorization, idempotency, and cancellation', async () => {
    const idemKey = `paid-gate-${Date.now()}`;
    const createRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs`,
      {
        providerKey: 'google_cloud_tts',
        providerVoiceId: 'ta-IN-Chirp3-HD-Charon',
        locale: 'ta-IN',
        outputFormat: 'MP3',
        text: 'வணக்கம் ZunoWave',
        authorizeCost: false,
        executeImmediately: true,
        idempotencyKey: idemKey,
      }
    );

    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      job: {
        id: string;
        status: string;
        costAuthorized: boolean;
        estimatedCostUsd: number;
      };
    };
    expect(created.job.status).toBe('AWAITING_AUTHORIZATION');
    expect(created.job.costAuthorized).toBe(false);
    expect(created.job.estimatedCostUsd).toBeGreaterThan(0);

    // Duplicate idempotencyKey returns same job
    const dupRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs`,
      {
        providerKey: 'google_cloud_tts',
        providerVoiceId: 'ta-IN-Chirp3-HD-Charon',
        locale: 'ta-IN',
        outputFormat: 'MP3',
        text: 'வணக்கம் ZunoWave',
        idempotencyKey: idemKey,
      }
    );
    const dup = (await dupRes.json()) as { job: { id: string } };
    expect(dup.job.id).toBe(created.job.id);

    // Executing before authorization returns 402
    const unauthExec = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs/${created.job.id}/execute`,
      {}
    );
    expect(unauthExec.status).toBe(402);

    // Authorize, then cancel cleanly
    const authRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs/${created.job.id}/authorize`
    );
    expect(authRes.status).toBe(200);
    const authBody = (await authRes.json()) as { job: { status: string } };
    expect(authBody.job.status).toBe('QUEUED');

    const cancelRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs/${created.job.id}/cancel`
    );
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as { job: { status: string } };
    expect(cancelBody.job.status).toBe('CANCELLED');
  });

  it('requires explicit consent for voice cloning, blocks after revocation, and enforces tenant isolation', async () => {
    const cloneRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/voices/clone`,
      {
        providerKey: 'mock',
        displayName: 'Founder Consented Voice',
        locale: 'en-US',
        sampleAssetId,
        subjectName: 'Alex Founder',
        subjectEmail: 'alex@example.com',
        verificationMethod: 'SELF_ATTESTATION',
        consentText:
          'I explicitly authorize ZunoWave to synthesize my voice for workspace A.',
        allowMockClone: true,
      }
    );
    expect(cloneRes.status).toBe(201);
    const cloneBody = (await cloneRes.json()) as { profile: { id: string } };
    const profileId = cloneBody.profile.id;

    // Synthesis succeeds while consent is VERIFIED
    const okGen = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs`,
      {
        voiceProfileId: profileId,
        providerKey: 'mock',
        outputFormat: 'MP3',
        text: 'Testing consented voice profile.',
        executeImmediately: true,
      }
    );
    expect(okGen.status).toBe(201);
    const okBody = (await okGen.json()) as { job: { status: string } };
    expect(okBody.job.status).toBe('SUCCEEDED');

    // Revoke consent
    const revokeRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/voices/${profileId}/revoke-consent`,
      { reason: 'Talent contract ended' }
    );
    expect(revokeRes.status).toBe(200);
    const revokeBody = (await revokeRes.json()) as {
      profile: { consentStatus: string };
    };
    expect(revokeBody.profile.consentStatus).toBe('REVOKED');

    // Subsequent synthesis using revoked profile is blocked
    const blockedGen = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs`,
      {
        voiceProfileId: profileId,
        providerKey: 'mock',
        outputFormat: 'MP3',
        text: 'Should be blocked.',
        executeImmediately: true,
      }
    );
    expect([403, 404]).toContain(blockedGen.status);

    // Cross-tenant isolation check
    const crossTenant = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/audio-generation/voices`
    );
    expect(crossTenant.status).toBe(403);
  });
});
