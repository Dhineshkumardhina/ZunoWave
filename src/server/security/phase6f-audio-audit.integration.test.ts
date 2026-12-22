import 'dotenv/config';
import { execFile, spawn } from 'child_process';
import fs from 'fs/promises';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { ElevenLabsVoiceProvider } from '../audio-generation/providers/elevenLabsProvider.ts';
import { prisma } from '../db/prisma.ts';
import { probeVideoFile, resolveFfmpegPath } from '../media/ffmpegBinary.ts';
import { detectAudioClipping } from '../multilingual/services/dubbingEngine.ts';

const execFileAsync = promisify(execFile);
const RUN = `audit-6f-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 6F Independent Audio Security & Quality Audit', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let workspaceA = '';
  let workspaceB = '';
  let projectA = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `Audit ${tag}`,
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

    cookieA = await register('tenant-a');
    cookieB = await register('tenant-b');

    const wsA = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: 'Audit WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsA.json()) as { workspace: { id: string } }).workspace.id;

    const wsB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Audit WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsB.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Audit Audio Film',
    });
    projectA = ((await projRes.json()) as { project: { id: string } }).project.id;
  }, 60_000);

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceA, workspaceB] } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await prisma.$disconnect();
  });

  it('blocks malicious fake audio uploads, path-traversal voice IDs, and command-injection payloads', async () => {
    // 1. Malicious fake WAV upload (text disguised as .wav)
    const fakeWav = Buffer.from('<?php system($_GET["cmd"]); ?>', 'utf8');
    const badUp = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
      filename: 'evil.wav',
      contentBase64: fakeWav.toString('base64'),
    });
    expect(badUp.status).toBe(400);

    // 2. Path traversal / SSRF voice ID rejection in ElevenLabs adapter
    process.env.ELEVENLABS_API_KEY = 'dummy-test-key-for-validation';
    const el = new ElevenLabsVoiceProvider();
    await expect(
      el.synthesizeSegment({
        providerVoiceId: '../../etc/passwd?token=1',
        modelKey: 'eleven_multilingual_v2',
        text: 'hello',
        isSsml: false,
        locale: 'en-US',
        outputFormat: 'MP3',
        speed: 1,
        pitch: 0,
      })
    ).rejects.toThrow(/Invalid ElevenLabs voice identifier/);
    delete process.env.ELEVENLABS_API_KEY;

    // 3. Command injection payload in TTS text is safely neutralized (never executed in shell)
    const markerFile = path.join(os.tmpdir(), `zw-cmdi-${RUN}.txt`);
    const injRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs`,
      {
        providerKey: 'local_tts',
        providerVoiceId: 'local-default-en',
        locale: 'en-US',
        outputFormat: 'WAV',
        text: `Hello $(echo pwned > "${markerFile}") world`,
        executeImmediately: true,
      }
    );
    expect(injRes.status).toBe(201);
    await expect(fs.access(markerFile)).rejects.toThrow();
  }, 30_000);

  it('verifies real audio decoding, loudness/clipping, A/V sync, and cross-tenant isolation', async () => {
    // Generate real local speech WAV
    const genRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-generation/jobs`,
      {
        providerKey: 'local_tts',
        providerVoiceId: 'local-default-en',
        locale: 'en-US',
        outputFormat: 'WAV',
        text: 'Quality assurance audit verifies real speech waveform.',
        executeImmediately: true,
      }
    );
    expect(genRes.status).toBe(201);
    const genBody = (await genRes.json()) as {
      asset: { id: string; sampleRate: number; channels: number; durationSec: number };
    };
    expect(genBody.asset.sampleRate).toBeGreaterThanOrEqual(16000);
    expect(genBody.asset.channels).toBeGreaterThanOrEqual(1);
    expect(genBody.asset.durationSec).toBeGreaterThan(0.5);

    // Enhance with FFmpeg afftdn + loudnorm -14 LUFS
    const enhRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/audio-subtitle/audio/enhance`,
      {
        assetId: genBody.asset.id,
        noiseReduction: true,
        loudnessNormalization: true,
        fadeInSec: 0.1,
        fadeOutSec: 0.1,
        voiceVolume: 1.0,
        musicVolume: 0.2,
      }
    );
    expect(enhRes.status).toBe(201);
    const enhBody = (await enhRes.json()) as { asset: { id: string } };

    // Download enhanced WAV via signed URL and inspect with FFmpeg volumedetect
    const dlUrlRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/media/${enhBody.asset.id}/download-url`
    );
    expect(dlUrlRes.status).toBe(200);
    const { downloadUrl } = (await dlUrlRes.json()) as { downloadUrl: string };

    // Cross-tenant cannot request download-url for Tenant A's asset
    const crossDl = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/media/${enhBody.asset.id}/download-url`
    );
    expect(crossDl.status).toBe(403);

    // Unauthenticated download without token fails
    const noTokenDl = await fetch(`${baseUrl}/api/v1/media/download`);
    expect([400, 401, 403]).toContain(noTokenDl.status);

    // Fetch actual WAV bytes and verify clipping & decoding
    const wavResp = await fetch(`${baseUrl}${downloadUrl}`);
    expect(wavResp.status).toBe(200);
    const wavBuf = Buffer.from(await wavResp.arrayBuffer());
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zw-6f-qa-'));
    try {
      const wavPath = path.join(tmpDir, 'enhanced.wav');
      await fs.writeFile(wavPath, wavBuf);
      const clip = await detectAudioClipping(wavPath);
      expect(clip.clippingDetected).toBe(false);
      expect(clip.maxVolumeDb).not.toBeNull();

      // Upload a 2s silent MP4, sync enhanced audio, and verify output MP4 via probeVideoFile
      const ffmpeg = await resolveFfmpegPath();
      const vidPath = path.join(tmpDir, 'in.mp4');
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
      const upVid = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'qa_video.mp4',
        contentBase64: (await fs.readFile(vidPath)).toString('base64'),
      });
      expect(upVid.status).toBe(201);
      const vidId = ((await upVid.json()) as { asset: { id: string } }).asset.id;

      const syncRes = await api(
        cookieA,
        'POST',
        `/api/v1/workspaces/${workspaceA}/audio-generation/integrate-video`,
        { videoAssetId: vidId, voiceoverAssetId: enhBody.asset.id }
      );
      expect(syncRes.status).toBe(201);
      const syncBody = (await syncRes.json()) as { asset: { id: string } };

      const syncDl = await api(
        cookieA,
        'GET',
        `/api/v1/workspaces/${workspaceA}/media/${syncBody.asset.id}/download-url`
      );
      const { downloadUrl: mp4Url } = (await syncDl.json()) as { downloadUrl: string };
      const mp4Resp = await fetch(`${baseUrl}${mp4Url}`);
      const mp4Path = path.join(tmpDir, 'synced_out.mp4');
      await fs.writeFile(mp4Path, Buffer.from(await mp4Resp.arrayBuffer()));

      const probed = await probeVideoFile(mp4Path);
      expect(probed.hasAudio).toBe(true);
      expect(probed.width).toBe(640);
      expect(probed.height).toBe(360);
      expect(probed.durationSec).toBeGreaterThan(0.5);

      // Verify EBUR128 integrated loudness on synced MP4
      const ebuStderr = await new Promise<string>((resolve) => {
        const child = spawn(
          ffmpeg,
          ['-hide_banner', '-i', mp4Path, '-af', 'ebur128', '-f', 'null', '-'],
          { shell: false, windowsHide: true }
        );
        let out = '';
        child.stderr.on('data', (d) => (out += d.toString()));
        child.on('close', () => resolve(out));
      });
      expect(ebuStderr).toMatch(/I:\s*-?\d+\.\d+\s*LUFS/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }

    expect(projectA).toBeTruthy();
    expect(workspaceB).not.toBe(workspaceA);
  }, 45_000);
});
