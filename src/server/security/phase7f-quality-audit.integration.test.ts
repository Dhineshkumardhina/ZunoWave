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
import { approveFinalAutomatedProduction } from '../video-generation/services/productionOrchestrator.ts';

const execFileAsync = promisify(execFile);
const RUN = `audit-7f-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 7F Independent Quality & Security Audit', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let workspaceA = '';
  let workspaceB = '';
  let projectA = '';
  let userAId = '';
  let frozenSilentVideoId = '';
  let cleanVideoId = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `Audit7F ${tag}`,
        email,
        password: 'StrongPassword!2026',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user?: { id: string } };
    return { cookie: getCookie(res), userId: body.user?.id ?? '' };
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

    const a = await register('tenant-a');
    cookieA = a.cookie;
    userAId = a.userId;
    const b = await register('tenant-b');
    cookieB = b.cookie;

    const wsA = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: 'Audit7F WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsA.json()) as { workspace: { id: string } }).workspace.id;

    const wsB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Audit7F WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsB.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Audit7F Project',
    });
    projectA = ((await projRes.json()) as { project: { id: string } }).project.id;

    const ffmpeg = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zw-7f-seed-'));
    try {
      // 1. Frozen-frame + excessive-silence MP4 (3s static navy + silent anullsrc)
      const frozenPath = path.join(tmpDir, 'frozen_silent.mp4');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=640x360:r=24:duration=4',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=stereo:d=4',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        frozenPath,
      ]);
      const upFrozen = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/media/upload`, {
        filename: 'frozen_silent.mp4',
        contentBase64: (await fs.readFile(frozenPath)).toString('base64'),
      });
      expect(upFrozen.status).toBe(201);
      frozenSilentVideoId = ((await upFrozen.json()) as { asset: { id: string } }).asset.id;

      // 2. Clean 720p moving grid MP4 with -14 LUFS tone
      const cleanPath = path.join(tmpDir, 'clean_720p.mp4');
      await execFileAsync(ffmpeg, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=24:duration=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=1',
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
        filename: 'clean_720p.mp4',
        contentBase64: (await fs.readFile(cleanPath)).toString('base64'),
      });
      expect(upClean.status).toBe(201);
      cleanVideoId = ((await upClean.json()) as { asset: { id: string } }).asset.id;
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

  it('detects frozen frames, excessive silence, overlapping subtitles, A/V sync drift, and invalid platform dimensions', async () => {
    const qaRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/assessments`,
      {
        mediaAssetId: frozenSilentVideoId,
        cues: [
          { index: 1, startSec: 0, endSec: 2.0, text: 'First overlapping subtitle cue' },
          { index: 2, startSec: 1.0, endSec: 2.5, text: 'Second overlapping subtitle cue' },
        ],
        knownSyncMarkerOffsetMs: 250,
        executeImmediately: true,
      }
    );
    expect(qaRes.status).toBe(201);
    const body = (await qaRes.json()) as {
      assessment: { issues: Array<{ checkCode: string }> };
    };
    const codes = body.assessment.issues.map((i) => i.checkCode);
    expect(codes).toContain('VIDEO_FROZEN_OR_DUPLICATE_FRAMES');
    expect(codes).toContain('AUDIO_EXCESSIVE_SILENCE');
    expect(codes).toContain('SUBTITLE_TIMING_INVALID');
    expect(codes).toContain('AUDIO_VIDEO_SYNC_DRIFT');

    // Clean 720p media passes without false positives
    const cleanRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/assessments`,
      {
        mediaAssetId: cleanVideoId,
        cues: [{ index: 1, startSec: 0, endSec: 0.9, text: 'Clean caption.' }],
        knownSyncMarkerOffsetMs: 10,
        executeImmediately: true,
      }
    );
    expect(cleanRes.status).toBe(201);
    expect(
      ((await cleanRes.json()) as { assessment: { gateStatus: string } }).assessment.gateStatus
    ).toBe('PASSED');

    // Platform validation rejects 16:9 on YOUTUBE_SHORTS
    const platVal = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/platforms/validate`,
      { platform: 'YOUTUBE_SHORTS', aspectRatio: '16:9', durationSec: 30 }
    );
    expect(platVal.status).toBe(200);
    expect(
      ((await platVal.json()) as { mandatoryCompliant: boolean }).mandatoryCompliant
    ).toBe(false);
  }, 45_000);

  it('enforces orchestrator quality gate overrides, blocks non-overridable security blocks, and isolates tenants', async () => {
    // 1. Blocked quality gate without overrideReason fails (409)
    const blockedRun = await prisma.automatedProductionRun.create({
      data: {
        workspaceId: workspaceA,
        projectId: projectA,
        createdById: userAId,
        objective: 'Audit Gate Test',
        status: 'AWAITING_FINAL_APPROVAL',
        currentStep: 18,
        progressPct: 100,
        costAuthorized: true,
        planApproved: true,
        qaReportJson: { qualityGateStatus: 'BLOCKED' },
      },
    });

    await expect(
      approveFinalAutomatedProduction({
        workspaceId: workspaceA,
        userId: userAId,
        runId: blockedRun.id,
        decision: 'APPROVE',
      })
    ).rejects.toThrow(/Mandatory quality checks failed/);

    // 2. Non-overridable security/consent block rejects even with overrideReason (403)
    const secRun = await prisma.automatedProductionRun.create({
      data: {
        workspaceId: workspaceA,
        projectId: projectA,
        createdById: userAId,
        objective: 'Audit Security Gate Test',
        status: 'AWAITING_FINAL_APPROVAL',
        currentStep: 18,
        progressPct: 100,
        costAuthorized: true,
        planApproved: true,
        qaReportJson: {
          qualityGateStatus: 'BLOCKED',
          nonOverridableSecurityBlock: true,
        },
      },
    });

    await expect(
      approveFinalAutomatedProduction({
        workspaceId: workspaceA,
        userId: userAId,
        runId: secRun.id,
        decision: 'APPROVE',
        overrideReason: 'Attempting unauthorized override',
      })
    ).rejects.toThrow(/cannot be overridden/);

    // 3. Cross-tenant policy & quality access blocked (403)
    const crossPol = await api(
      cookieB,
      'POST',
      `/api/v1/workspaces/${workspaceA}/quality/policies`,
      { name: 'Hijack', thresholds: {} }
    );
    expect(crossPol.status).toBe(403);
    expect(workspaceB).not.toBe(workspaceA);
  });
});
