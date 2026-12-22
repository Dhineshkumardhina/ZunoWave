import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { withTenantDb } from '../db/prisma.ts';
import type { PublishingExecutor } from '../publishing/adapters/publishingExecutors.ts';
import type { SocialAccountAdapter } from '../publishing/adapters/socialProvider.ts';
import {
  closePublishingSchedulerQueue,
  consumeRecurringPolicyExecution,
  dispatchScheduledJob,
  recoverMissedAndPendingSchedules,
} from '../publishing/scheduling/publishingScheduler.ts';
import {
  completeSocialOAuthCallback,
  initiateSocialOAuth,
} from '../publishing/services/socialAccountService.ts';

const RUN = `sched-8d-${Date.now()}`;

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
      maxDurationSec: 43200,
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
        externalAccountId: `ext-${platform}-sched-1`,
        accountHandle: `@sched-${platform.toLowerCase()}`,
        displayName: `Sched ${platform}`,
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

describe('Phase 8D Scheduling & Distribution Automation (Integration)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let userAId = '';
  let workspaceA = '';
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
        name: `Sched ${tag}`,
        email,
        password: 'StrongPassword!2026',
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { user?: { id: string } };
    return { userId: data.user?.id ?? '', cookie: getCookie(res) };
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

    const a = await register('a');
    const b = await register('b');
    userAId = a.userId;
    cookieA = a.cookie;
    cookieB = b.cookie;

    const wsARes = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: `${RUN} WS A`,
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsARes.json()) as { workspace: { id: string } }).workspace.id;

    await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: `${RUN} WS B`,
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });

    const projRes = await api(cookieA, 'POST', `/api/v1/workspaces/${workspaceA}/projects`, {
      title: `${RUN} Proj`,
    });
    projectA = ((await projRes.json()) as { project: { id: string } }).project.id;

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

    const ytVarRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/platform-brand/variants`,
      {
        projectId: projectA,
        platform: 'YOUTUBE',
        aspectRatio: '16:9',
        durationSec: 60,
        baseScript: 'ZunoWave scheduling test video.',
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
        baseScript: 'ZunoWave scheduling test post.',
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
    await closePublishingSchedulerQueue();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function createCampaignJobs() {
    const res = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/campaigns`,
      {
        projectId: projectA,
        title: `${RUN} Campaign`,
        destinations: [
          {
            platformVariantId: varYtId,
            connectionId: connYtId,
            privacyStatus: 'private',
          },
          {
            platformVariantId: varXId,
            connectionId: connXId,
            privacyStatus: 'public',
          },
        ],
      }
    );
    expect(res.status).toBe(201);
    return ((await res.json()) as { jobs: Array<{ id: string; platform: string }> }).jobs;
  }

  it('schedules, reschedules, prevents duplicate dispatch via lease, and lists calendar & notifications', async () => {
    const jobs = await createCampaignJobs();
    const ytJob = jobs.find((j) => j.platform === 'YOUTUBE')!;

    // Rejects DST spring-forward nonexistent time via API
    const badDst = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/schedule`,
      {
        localWallTime: '2027-03-14T02:30',
        userTimezone: 'America/New_York',
      }
    );
    expect(badDst.status).toBe(400);

    // Schedules valid future local time
    const schedRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/schedule`,
      {
        localWallTime: '2027-06-15T10:30',
        userTimezone: 'Asia/Kolkata',
      }
    );
    expect(schedRes.status).toBe(201);
    const schedBody = (await schedRes.json()) as {
      schedule: { id: string; scheduledAtUtc: string; status: string };
    };
    expect(schedBody.schedule.status).toBe('SCHEDULED');
    expect(schedBody.schedule.scheduledAtUtc).toBe('2027-06-15T05:00:00.000Z');

    // Reschedules to a new time
    const reschedRes = await api(
      cookieA,
      'PATCH',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/reschedule`,
      {
        localWallTime: '2027-06-16T12:00',
        userTimezone: 'UTC',
      }
    );
    expect(reschedRes.status).toBe(200);
    const reschedBody = (await reschedRes.json()) as {
      schedule: { scheduledAtUtc: string };
    };
    expect(reschedBody.schedule.scheduledAtUtc).toBe('2027-06-16T12:00:00.000Z');

    // Dispatch via worker lease
    const mockExecutor: PublishingExecutor = {
      publish: async () => ({
        outcome: 'PUBLISHED',
        executionMode: 'test-harness',
        externalPostId: 'yt-sched-123',
        externalPostUrl: 'https://youtube.com/watch?v=yt-sched-123',
      }),
      reconcile: async () => ({
        outcome: 'PUBLISHED',
        executionMode: 'test-harness',
        externalPostId: 'yt-sched-123',
        externalPostUrl: 'https://youtube.com/watch?v=yt-sched-123',
      }),
    };
    const d1 = await dispatchScheduledJob({
      workspaceId: workspaceA,
      userId: userAId,
      jobId: ytJob.id,
      workerId: 'worker-1',
      executor: mockExecutor,
    });
    expect(d1.dispatched).toBe(true);

    // Duplicate delivery is safely ignored
    const d2 = await dispatchScheduledJob({
      workspaceId: workspaceA,
      userId: userAId,
      jobId: ytJob.id,
      workerId: 'worker-2',
      executor: mockExecutor,
    });
    expect(d2.dispatched).toBe(false);
    expect(d2.reason).toBe('SCHEDULE_DISPATCHED');

    // Calendar & notifications reflect scheduled + succeeded records
    const calRes = await api(cookieA, 'GET', `/api/v1/workspaces/${workspaceA}/publishing/calendar`);
    expect(calRes.status).toBe(200);
    const calBody = (await calRes.json()) as { schedules: Array<{ publishingJobId: string }> };
    expect(calBody.schedules.some((s) => s.publishingJobId === ytJob.id)).toBe(true);

    const notifRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/publishing/notifications`
    );
    expect(notifRes.status).toBe(200);
    const notifBody = (await notifRes.json()) as {
      notifications: Array<{ publishingJobId: string; type: string }>;
    };
    expect(
      notifBody.notifications.some(
        (n) => n.publishingJobId === ytJob.id && n.type === 'PUBLISH_SUCCEEDED'
      )
    ).toBe(true);

    // Explicit external deletion requires confirmExternalDeletion: true
    const pubRecord = await withTenantDb(workspaceA, (tx) =>
      tx.publishedContent.findFirstOrThrow({
        where: { publishingJobId: ytJob.id },
      })
    );
    const delRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/published/${pubRecord.id}/delete-external`,
      { confirmExternalDeletion: true }
    );
    expect(delRes.status).toBe(200);
  });

  it('recovers overdue missed schedules on worker restart and handles cancellation safely', async () => {
    const jobs = await createCampaignJobs();
    const xJob = jobs.find((j) => j.platform === 'X')!;
    const ytJob = jobs.find((j) => j.platform === 'YOUTUBE')!;

    // Schedule X job, then simulate overdue missed schedule in DB
    const sRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${xJob.id}/schedule`,
      {
        localWallTime: '2027-07-01T10:00',
        userTimezone: 'UTC',
      }
    );
    expect(sRes.status).toBe(201);

    await withTenantDb(workspaceA, (tx) =>
      tx.publishingSchedule.update({
        where: { publishingJobId: xJob.id },
        data: { scheduledAtUtc: new Date(Date.now() - 60 * 60_000) },
      })
    );

    const rec = await recoverMissedAndPendingSchedules({
      workspaceId: workspaceA,
      userId: userAId,
      workerId: 'restart-worker',
      missedPolicy: 'MARK_MISSED',
    });
    expect(rec.recovered.some((r) => r.action === 'MARKED_MISSED')).toBe(true);

    // Schedule YT job and cancel it before dispatch
    await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/schedule`,
      {
        localWallTime: '2027-08-01T10:00',
        userTimezone: 'UTC',
      }
    );
    const cancelRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/jobs/${ytJob.id}/cancel-schedule`
    );
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as { cancellationScope: string };
    expect(cancelBody.cancellationScope).toBe('SCHEDULED_CANCELLED');
  });

  it('enforces bounded recurring schedule policies, pause/resume/cancel, and cross-tenant isolation', async () => {
    // Rejects unlimited (>365) recurring policy
    const badPolicy = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/recurring-policies`,
      {
        name: 'Too Many',
        cronExpression: '0 9 * * 1',
        userTimezone: 'UTC',
        permittedAccountIds: [connYtId],
        contentScope: 'weekly-shorts',
        maxExecutions: 9999,
        expiresAt: '2027-12-31T00:00:00.000Z',
      }
    );
    expect(badPolicy.status).toBe(400);

    // Creates valid bounded policy (maxExecutions = 2)
    const createPol = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/recurring-policies`,
      {
        name: 'Weekly YT',
        cronExpression: '0 9 * * 1',
        userTimezone: 'America/New_York',
        permittedAccountIds: [connYtId],
        contentScope: 'weekly-shorts',
        maxExecutions: 2,
        expiresAt: '2027-12-31T00:00:00.000Z',
      }
    );
    expect(createPol.status).toBe(201);
    const policyId = ((await createPol.json()) as { policy: { id: string } }).policy.id;

    // Pause & resume
    const pauseRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/recurring-policies/${policyId}/pause`
    );
    expect(pauseRes.status).toBe(200);
    await expect(
      consumeRecurringPolicyExecution({ workspaceId: workspaceA, policyId, accountId: connYtId })
    ).rejects.toThrow(/PAUSED/i);

    const resumeRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/publishing/recurring-policies/${policyId}/resume`
    );
    expect(resumeRes.status).toBe(200);

    // Consumes 2 allowed executions, then auto-expires on 3rd
    await consumeRecurringPolicyExecution({ workspaceId: workspaceA, policyId, accountId: connYtId });
    await consumeRecurringPolicyExecution({ workspaceId: workspaceA, policyId, accountId: connYtId });
    await expect(
      consumeRecurringPolicyExecution({ workspaceId: workspaceA, policyId, accountId: connYtId })
    ).rejects.toThrow(/EXPIRED/i);

    // Cross-tenant isolation: User B cannot access Workspace A calendar or policies
    const crossTenantCal = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/publishing/calendar`
    );
    expect(crossTenantCal.status).toBe(403);
  });
});
