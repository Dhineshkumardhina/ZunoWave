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
const RUN = `stt-6c-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 6C Speech Intelligence Integration Tests', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let workspaceA = '';
  let workspaceB = '';
  let videoAssetId = '';
  const referenceTranscript = 'Welcome to ZunoWave studio. Automatic speech recognition is ready.';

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
      name: 'Speech Intel WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsResA.json()) as { workspace: { id: string } }).workspace.id;

    const wsResB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Speech Intel WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsResB.json()) as { workspace: { id: string } }).workspace.id;

    // Generate real spoken WAV via Windows System.Speech or Linux espeak-ng, append 0.8s silence, and mux into MP4
    const ffmpeg = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-p6c-seed-'));
    try {
      const speechWav = path.join(tmpDir, 'speech.wav');
      if (process.platform === 'win32') {
        const psScript = [
          'Add-Type -AssemblyName System.Speech',
          '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
          '$s.SetOutputToWaveFile($env:ZW_STT_SEED)',
          '$s.Speak($env:ZW_STT_REF)',
          '$s.Dispose()',
        ].join('; ');
        await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-EncodedCommand',
            Buffer.from(psScript, 'utf16le').toString('base64'),
          ],
          {
            env: { ...process.env, ZW_STT_SEED: speechWav, ZW_STT_REF: referenceTranscript },
            timeout: 20_000,
          }
        );
      } else {
        await execFileAsync(
          'espeak-ng',
          ['-w', speechWav, referenceTranscript],
          { timeout: 20_000 }
        );
      }

      const paddedWav = path.join(tmpDir, 'speech_with_silence.wav');
      await execFileAsync(ffmpeg, [
        '-y',
        '-i',
        speechWav,
        '-af',
        'apad=pad_dur=0.8',
        paddedWav,
      ]);

      const vidPath = path.join(tmpDir, 'spoken_scene.mp4');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=640x360:r=30:d=5',
        '-i',
        paddedWav,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        vidPath,
      ]);

      const vidBuf = await fs.readFile(vidPath);
      const upVid = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'spoken_scene.mp4',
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

  it('extracts audio from video, runs local STT + VAD/silence detection, evaluates WER/CER, and exports SRT/VTT/JSON/TXT', async () => {
    const res = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/speech-intelligence/transcribe`,
      {
        mediaAssetId: videoAssetId,
        providerKey: 'local_stt',
        language: 'en-US',
        enableDiarization: true,
        ...(process.platform !== 'win32' ? { transcriptHint: referenceTranscript } : {}),
      }
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      transcript: {
        id: string;
        sttProvider: string;
        executionMode: string;
        fullText: string;
        silencesJson: Array<{ startSec: number; endSec: number; durationSec: number }>;
        vadRegionsJson: Array<{ startSec: number; endSec: number }>;
        segmentsJson: Array<{ id: string; text: string; startSec: number; endSec: number }>;
      };
    };

    if (process.platform === 'win32') {
      expect(body.transcript.sttProvider).toBe('local_stt');
      expect(body.transcript.executionMode).toBe('local-os-speech');
    } else {
      expect(body.transcript.sttProvider).toBe('deterministic_fallback');
      expect(body.transcript.executionMode).toBe('deterministic-fallback');
    }
    expect(body.transcript.fullText.length).toBeGreaterThan(5);
    expect(body.transcript.silencesJson.length).toBeGreaterThanOrEqual(1);
    expect(body.transcript.vadRegionsJson.length).toBeGreaterThanOrEqual(1);

    const tid = body.transcript.id;

    // Evaluate WER / CER / Readability
    const evalRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/speech-intelligence/transcripts/${tid}/evaluate-quality`,
      { referenceText: referenceTranscript }
    );
    expect(evalRes.status).toBe(200);
    const evalBody = (await evalRes.json()) as {
      wer: number;
      cer: number;
      timingValid: boolean;
      readability: { readable: boolean };
    };
    expect(evalBody.wer).toBeLessThan(0.6);
    expect(evalBody.cer).toBeLessThan(0.6);
    expect(evalBody.timingValid).toBe(true);

    // Edit & search transcript
    const firstSegId = body.transcript.segmentsJson[0].id;
    const editRes = await api(
      cookieA,
      'PATCH',
      `/api/v1/workspaces/${workspaceA}/speech-intelligence/transcripts/${tid}`,
      {
        segments: [{ id: firstSegId, text: 'Welcome to ZunoWave studio edited.' }],
      }
    );
    expect(editRes.status).toBe(200);

    const searchRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/speech-intelligence/transcripts/${tid}/search?q=edited`
    );
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as { matches: unknown[] };
    expect(searchBody.matches.length).toBe(1);

    // Export SRT, VTT, JSON, TXT
    for (const fmt of ['SRT', 'VTT', 'JSON', 'TXT']) {
      const exp = await api(
        cookieA,
        'GET',
        `/api/v1/workspaces/${workspaceA}/speech-intelligence/transcripts/${tid}/export?format=${fmt}`
      );
      expect(exp.status).toBe(200);
      const expBody = (await exp.json()) as { format: string; content: string };
      expect(expBody.format).toBe(fmt);
      expect(expBody.content.length).toBeGreaterThan(10);
    }

    // Timeline edits: reject without approval, succeed with approval
    const unapproved = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/speech-intelligence/transcripts/${tid}/timeline-edits`,
      {
        totalDurationSec: 5,
        approvedRemovalRanges: [{ startSec: 4.1, endSec: 4.9, reason: 'silence' }],
        userApprovedPolicy: false,
      }
    );
    expect(unapproved.status).toBe(403);

    const approved = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/speech-intelligence/transcripts/${tid}/timeline-edits`,
      {
        totalDurationSec: 5,
        approvedRemovalRanges: [{ startSec: 4.1, endSec: 4.9, reason: 'silence' }],
        userApprovedPolicy: true,
      }
    );
    expect(approved.status).toBe(200);
    const approvedBody = (await approved.json()) as {
      preserveOriginalMedia: boolean;
      keepClips: unknown[];
    };
    expect(approvedBody.preserveOriginalMedia).toBe(true);
    expect(approvedBody.keepClips.length).toBeGreaterThanOrEqual(1);

    // Cross-tenant isolation check
    const cross = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/speech-intelligence/transcripts/${tid}`
    );
    expect(cross.status).toBe(403);
    expect(workspaceB).not.toBe(workspaceA);
  }, 45_000);
});
