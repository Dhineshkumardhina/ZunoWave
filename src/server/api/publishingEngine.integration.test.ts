import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { prisma } from '../db/prisma.ts';
import type { PublishingExecutor } from '../publishing/adapters/publishingExecutors.ts';
import type { SocialAccountAdapter } from '../publishing/adapters/socialProvider.ts';
import {
  executePublishingJob,
  reconcilePublishingJob,
} from '../publishing/services/publishingEngineService.ts';
import {
  completeSocialOAuthCallback,
  initiateSocialOAuth,
} from '../publishing/services/socialAccountService.ts';

const RUN = `pub-8c-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

function makeAdapter(platform: 'YOUTUBE' | 'X'): SocialAccountAdapter {
  return {
    platform,
    isConfigured: () => true,
    getCapabilitySpec: () => ({
      platform,
      displayName: `${platform} Test`,
      configured: true,
      missingEnvKeys: [],
      requiredScopes:
        platform === 'YOUTUBE'
          ? ['https://www.googleapis.com/auth/youtube.upload']
          : ['tweet.write', 'tweet.read', 'media.write', 'users.read', 'offline.access'],
      supportsPkce: true,
      supportsVideo: true,
      supportsImage: platform === 'X',
      supportsText: platform === 'X',
      supportsNativeSchedule: platform === 'YOUTUBE',
      supportsDelete: platform === 'X',
      maxDurationSec: platform === 'YOUTUBE' ? 43200 : 140,
      maxFileSizeMb: 512,
      appReviewNote: 'Test harness',
    }),
    buildAuthorizationUrl: ({ state }) => `https://example.com/oauth?state=${state}`,
    exchangeCode: async () => ({
      accessToken: `tok-${platform}`,
      refreshToken: `ref-${platform}`,
      expiresInSec: 3600,
      grantedScopes:
        platform === 'YOUTUBE'
          ? ['https://www.googleapis.com/auth/youtube.upload']
          : ['tweet.write', 'tweet.read', 'media.write', 'users.read', 'offline.access'],
    }),
    discoverAccounts: async () => [
      {
        externalAccountId: `ext-${platform}-1`,
        accountHandle: `@test-${platform.toLowerCase()}`,
        displayName: `Test ${platform}`,
        accountType: platform === 'YOUTUBE' ? 'CHANNEL' : 'MEMBER',
      },
    ],
    refreshToken: async () => ({
      accessToken: `tok2-${platform}`,
      grantedScopes: [],
    }),
    revokeToken: async () => undefined,
  };
}

describe('Phase 8C Multi-Platform Publishing Engine (Integration)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let userAId = '';
  let workspaceA = '';
  let workspaceB = '';
  let projectA = '';
  let connYtId = '';
  let connXId = '';
  let varYtId = '';
  let varXId = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `Pub ${tag}`,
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

    const a = await register('owner-a');
    cookieA = a.cookie;
    userAId = a.userId;
    const b = await register('owner-b');
    cookieB = b.cookie;

    const wsA = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: 'Publishing WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsA.json()) as { workspace: { id: string } }).workspace.id;

    const wsB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Publishing WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsB.json()) as { workspace: { id: string } }).workspace.id;

    const projRes = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: 'Campaign 8C',
    });
    projectA = ((await projRes.json()) as { project: { id: string } }).project.id;

    // Connect YouTube & X test accounts
    for (const p of ['YOUTUBE', 'X'] as const) {
      const ad = makeAdapter(p);
      const init = await initiateSocialOAuth({
        workspaceId: workspaceA,
        userId: userAId,
        platform: p,
        redirectUri: 'http://localhost:3000/publishing',
        adapterOverride: ad,
      });
      const cb = await completeSocialOAuthCallback({
        workspaceId: workspaceA,
        userId: userAId,
        platform: p,
        state: init.state,
        code: 'code-1',
        adapterOverride: ad,
      });
      if (p === 'YOUTUBE') connYtId = cb.connection.id;
      else connXId = cb.connection.id;
    }

    // Create & approve PlatformVariants
    const ytVarRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/variants`,
      {
        projectId: projectA,
        platform: 'YOUTUBE',
        aspectRatio: '16:9',
        durationSec: 60,
        baseScript: 'ZunoWave publishing test video.',
      }
    );
    varYtId = ((await ytVarRes.json()) as { variant: { id: string } }).variant.id;
    await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/variants/${varYtId}/approve`
    );

    const xVarRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/variants`,
      {
        projectId: projectA,
        platform: 'X',
        aspectRatio: '16:9',
        durationSec: 30,
        baseScript: 'ZunoWave publishing test post.',
      }
    );
    varXId = ((await xVarRes.json()) as { variant: { id: string } }).variant.id;
    await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/variants/${varXId}/approve`
    );
  }, 60_000);

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceA, workspaceB] } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await prisma.$disconnect();
  });

  it('enforces authorization, rejects stale approvals, handles lost-response reconciliation, and isolates tenants', async () => {
    const campRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/campaigns`,
      {
        projectId: projectA,
        title: 'Launch Campaign',
        destinations: [
          { platformVariantId: varYtId, connectionId: connYtId, privacyStatus: 'private' },
          { platformVariantId: varXId, connectionId: connXId, privacyStatus: 'private' },
        ],
      }
    );
    expect(campRes.status).toBe(201);
    const campBody = (await campRes.json()) as {
      jobs: Array<{ id: string; platform: string }>;
    };
    const ytJob = campBody.jobs.find((j) => j.platform === 'YOUTUBE')!;
    const xJob = campBody.jobs.find((j) => j.platform === 'X')!;

    // 1. Executing before authorization returns 403
    const unauthExec = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/execute`,
      {}
    );
    expect(unauthExec.status).toBe(403);

    // 2. Authorize both jobs
    await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/authorize`,
      { privacyStatus: 'private' }
    );
    await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${xJob.id}/authorize`,
      { privacyStatus: 'private' }
    );

    // 3. Tamper with YouTube variant title -> stale approval rejected (409 STALE_APPROVAL_REJECTED)
    await prisma.platformVariant.update({
      where: { id: varYtId },
      data: { title: 'Modified Title After Approval' },
    });
    const staleRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/execute`,
      {}
    );
    expect(staleRes.status).toBe(409);

    // Re-authorize YouTube job with new hash and execute via test-harness executor
    await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/authorize`,
      { privacyStatus: 'private' }
    );

    let publishCalls = 0;
    const harnessExec: PublishingExecutor = {
      publish: async (input) => {
        publishCalls++;
        if (input.platform === 'YOUTUBE') {
          return {
            outcome: 'PUBLISHED',
            executionMode: 'test-harness',
            externalPostId: 'yt-vid-test-123',
            externalPostUrl: 'https://www.youtube.com/watch?v=yt-vid-test-123',
          };
        }
        return {
          outcome: 'UNKNOWN_EXTERNAL_STATUS',
          executionMode: 'test-harness',
          externalContainerId: 'x-pending-99',
          errorCode: 'NETWORK_TIMEOUT',
        };
      },
      reconcile: async () => ({
        outcome: 'PUBLISHED',
        executionMode: 'test-harness',
        externalPostId: 'x-post-reconciled-99',
        externalPostUrl: 'https://x.com/i/web/status/x-post-reconciled-99',
      }),
    };

    const ytDone = await executePublishingJob({
      workspaceId: workspaceA,
      userId: userAId,
      jobId: ytJob.id,
      executor: harnessExec,
    });
    expect(ytDone.status).toBe('PUBLISHED');
    expect(ytDone.externalPostId).toBe('yt-vid-test-123');

    // Re-executing PUBLISHED job is idempotent (no duplicate external publish)
    const callsBefore = publishCalls;
    await executePublishingJob({
      workspaceId: workspaceA,
      userId: userAId,
      jobId: ytJob.id,
      executor: harnessExec,
    });
    expect(publishCalls).toBe(callsBefore);

    // X job hits UNKNOWN_EXTERNAL_STATUS -> blocks re-upload -> reconciles to PUBLISHED
    const xUnknown = await executePublishingJob({
      workspaceId: workspaceA,
      userId: userAId,
      jobId: xJob.id,
      executor: harnessExec,
    });
    expect(xUnknown.status).toBe('UNKNOWN_EXTERNAL_STATUS');

    await expect(
      executePublishingJob({
        workspaceId: workspaceA,
        userId: userAId,
        jobId: xJob.id,
        executor: harnessExec,
      })
    ).rejects.toThrow(/reconcile before re-uploading/);

    const xReconciled = await reconcilePublishingJob({
      workspaceId: workspaceA,
      jobId: xJob.id,
      executor: harnessExec,
    });
    expect(xReconciled.status).toBe('PUBLISHED');
    expect(xReconciled.externalPostId).toBe('x-post-reconciled-99');

    // Cross-tenant isolation check
    const cross = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/publishing/history`
    );
    expect(cross.status).toBe(403);
    expect(workspaceB).not.toBe(workspaceA);
  });
});
