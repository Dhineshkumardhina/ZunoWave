import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { withTenantDb } from '../db/prisma.ts';
import {
  AnalyticsRateLimitError,
  type AnalyticsProviderAdapter,
} from '../analytics/adapters/analyticsProvider.ts';
import {
  closeAnalyticsSyncQueue,
  createAnalyticsSyncJob,
  runAnalyticsSyncJob,
} from '../analytics/services/analyticsCollectionService.ts';
import type { SocialAccountAdapter } from '../publishing/adapters/socialProvider.ts';
import {
  completeSocialOAuthCallback,
  initiateSocialOAuth,
} from '../publishing/services/socialAccountService.ts';

const RUN = `an-9b-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

function makeSocialAdapter(scopes: string[], suffix: string): SocialAccountAdapter {
  return {
    platform: 'YOUTUBE',
    isConfigured: () => true,
    getCapabilitySpec: () => ({
      platform: 'YOUTUBE',
      displayName: 'YouTube Test',
      configured: true,
      missingEnvKeys: [],
      requiredScopes: scopes,
      supportsPkce: true,
      supportsVideo: true,
      supportsImage: false,
      supportsText: false,
      supportsNativeSchedule: true,
      supportsDelete: false,
      maxDurationSec: 43200,
      maxFileSizeMb: 512,
      appReviewNote: 'Test harness',
    }),
    buildAuthorizationUrl: ({ state }) => `https://example.com/oauth?state=${state}`,
    exchangeCode: async () => ({
      accessToken: 'tok-yt-an',
      refreshToken: 'ref-yt-an',
      expiresInSec: 3600,
      grantedScopes: scopes,
    }),
    discoverAccounts: async () => [
      {
        externalAccountId: `ext-yt-ch-${suffix}-${RUN}`,
        accountHandle: '@zunowave-test',
        displayName: 'ZunoWave Analytics Test Channel',
        accountType: 'CHANNEL',
      },
    ],
    refreshToken: async () => ({
      accessToken: 'tok-yt-an-refreshed',
      grantedScopes: scopes,
    }),
    revokeToken: async () => undefined,
  };
}

describe('Phase 9B Analytics Collection Engine (Integration)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let userAId = '';
  let workspaceA = '';
  let connFullId = '';
  let connLimitedId = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `Analytics ${tag}`,
        email,
        password: 'StrongPassword!2026',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user?: { id: string } };
    return { userId: body.user?.id ?? '', cookie: getCookie(res) };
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

    const wsA = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: `${RUN} WS A`,
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsA.json()) as { workspace: { id: string } }).workspace.id;

    await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: `${RUN} WS B`,
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });

    // Connection with full analytics scopes
    const fullAdapter = makeSocialAdapter([
      'https://www.googleapis.com/auth/yt-analytics.readonly',
      'https://www.googleapis.com/auth/youtube.readonly',
    ], 'full');
    const init1 = await initiateSocialOAuth({
      workspaceId: workspaceA,
      userId: userAId,
      platform: 'YOUTUBE',
      redirectUri: 'http://localhost:3000/analytics',
      adapterOverride: fullAdapter,
    });
    const cb1 = await completeSocialOAuthCallback({
      workspaceId: workspaceA,
      userId: userAId,
      platform: 'YOUTUBE',
      state: init1.state,
      code: 'c1',
      adapterOverride: fullAdapter,
    });
    connFullId = cb1.connection.id;

    // Connection missing yt-analytics.readonly scope
    const limitedAdapter = makeSocialAdapter(['https://www.googleapis.com/auth/youtube.upload'], 'lim');
    const init2 = await initiateSocialOAuth({
      workspaceId: workspaceA,
      userId: userAId,
      platform: 'YOUTUBE',
      redirectUri: 'http://localhost:3000/analytics',
      adapterOverride: limitedAdapter,
    });
    const cb2 = await completeSocialOAuthCallback({
      workspaceId: workspaceA,
      userId: userAId,
      platform: 'YOUTUBE',
      state: init2.state,
      code: 'c2',
      adapterOverride: limitedAdapter,
    });
    connLimitedId = cb2.connection.id;
  }, 60_000);

  afterAll(async () => {
    await closeAnalyticsSyncQueue();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('validates analytics scopes, runs paginated backfill with rate-limit retry, and handles late corrections', async () => {
    // 1. Discover providers
    const provRes = await api(cookieA, 'GET', `/api/v1/workspaces/${workspaceA}/analytics/providers`);
    expect(provRes.status).toBe(200);
    const provBody = (await provRes.json()) as { providers: Array<{ platform: string }> };
    expect(provBody.providers).toHaveLength(6);

    // 2. Limited scope connection is marked INSUFFICIENT_SCOPES
    const limRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/connections`,
      { socialAccountConnectionId: connLimitedId }
    );
    expect(limRes.status).toBe(201);
    const limBody = (await limRes.json()) as {
      connection: { status: string };
      missingScopes: string[];
    };
    expect(limBody.connection.status).toBe('INSUFFICIENT_SCOPES');
    expect(limBody.missingScopes.length).toBeGreaterThan(0);

    // 3. Full scope connection becomes ACTIVE
    const fullRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/connections`,
      { socialAccountConnectionId: connFullId }
    );
    expect(fullRes.status).toBe(201);
    const fullBody = (await fullRes.json()) as { connection: { id: string; status: string } };
    expect(fullBody.connection.status).toBe('ACTIVE');
    const analyticsConnId = fullBody.connection.id;

    // 4. Create BACKFILL sync job & run with 2-page pagination + simulated 429 rate-limit retry
    const syncJob = await createAnalyticsSyncJob({
      workspaceId: workspaceA,
      analyticsConnectionId: analyticsConnId,
      syncType: 'BACKFILL',
    });

    let rateLimitHitOnce = false;
    const paginatedAdapter: AnalyticsProviderAdapter = {
      platform: 'YOUTUBE',
      isConfigured: () => true,
      getCapabilitySpec: () => ({
        platform: 'YOUTUBE',
        displayName: 'YouTube Test',
        configured: true,
        missingEnvKeys: [],
        requiredScopes: [],
        sourceApiVersion: 'v2/reports',
        supportsDemographics: true,
        supportsRetentionCurve: true,
        supportsTimeSeries: true,
        maxBackfillDays: 365,
        typicalLatencyHours: 48,
        supportedContentMetrics: ['views'],
        notes: 'Mock harness',
      }),
      fetchPage: async ({ cursor }) => {
        if (!rateLimitHitOnce) {
          rateLimitHitOnce = true;
          throw new AnalyticsRateLimitError('Simulated 429', 1);
        }
        if (!cursor) {
          return {
            contentRecords: [
              {
                externalAccountId: `ext-yt-ch-full-${RUN}`,
                externalContentId: 'yt-vid-1',
                metricDate: new Date('2026-12-10T00:00:00.000Z'),
                granularity: 'DAY',
                sourceApiVersion: 'v2/reports',
                executionMode: 'MOCK_HARNESS',
                videoDurationSec: 100,
                rawMetrics: {
                  views: 100,
                  likes: 10,
                  comments: 2,
                  shares: 1,
                  estimatedMinutesWatched: 50,
                  averageViewDuration: 30,
                },
                retentionBuckets: [{ elapsedRatio: 0.5, watchRatio: 0.72 }],
              },
            ],
            accountRecords: [
              {
                metricDate: new Date('2026-12-10T00:00:00.000Z'),
                followersTotal: 1200,
                followerDelta: 15,
                subscribersTotal: 1200,
                subscriberDelta: 15,
                profileViews: 300,
                rawMetrics: { subscribersGained: 15 },
                executionMode: 'MOCK_HARNESS',
              },
            ],
            demographicRecords: [
              {
                metricDate: new Date('2026-12-10T00:00:00.000Z'),
                dimensionType: 'COUNTRY',
                buckets: [{ key: 'US', percentage: 45 }, { key: 'IN', percentage: 35 }],
                minFollowerThresholdMet: true,
                executionMode: 'MOCK_HARNESS',
              },
            ],
            nextCursor: 'page-2',
          };
        }
        return {
          contentRecords: [
            {
              externalAccountId: `ext-yt-ch-full-${RUN}`,
              externalContentId: 'yt-vid-2',
              metricDate: new Date('2026-12-11T00:00:00.000Z'),
              granularity: 'DAY',
              sourceApiVersion: 'v2/reports',
              executionMode: 'MOCK_HARNESS',
              rawMetrics: { views: 250, likes: 0, comments: 4, shares: 2 },
            },
          ],
          accountRecords: [],
          demographicRecords: [],
          nextCursor: null,
        };
      },
    };

    const run1 = await runAnalyticsSyncJob({
      workspaceId: workspaceA,
      syncJobId: syncJob.id,
      workerId: 'worker-a',
      adapterOverride: paginatedAdapter,
    });
    expect(run1.executed).toBe(true);
    expect(run1.pages).toBe(2);

    // Duplicate execution on completed job is safely ignored
    const runDup = await runAnalyticsSyncJob({
      workspaceId: workspaceA,
      syncJobId: syncJob.id,
      workerId: 'worker-b',
      adapterOverride: paginatedAdapter,
    });
    expect(runDup.executed).toBe(false);
    expect(runDup.reason).toBe('ALREADY_COMPLETED');

    // Late-arriving metric correction upserts without duplicating
    const incJob = await createAnalyticsSyncJob({
      workspaceId: workspaceA,
      analyticsConnectionId: analyticsConnId,
      syncType: 'INCREMENTAL',
    });
    await runAnalyticsSyncJob({
      workspaceId: workspaceA,
      syncJobId: incJob.id,
      workerId: 'worker-a',
      adapterOverride: {
        ...paginatedAdapter,
        fetchPage: async () => ({
          contentRecords: [
            {
              externalAccountId: `ext-yt-ch-full-${RUN}`,
              externalContentId: 'yt-vid-1',
              metricDate: new Date('2026-12-10T00:00:00.000Z'),
              granularity: 'DAY',
              sourceApiVersion: 'v2/reports',
              executionMode: 'MOCK_HARNESS',
              rawMetrics: { views: 145, likes: 12, comments: 2, shares: 1 },
            },
          ],
          accountRecords: [],
          demographicRecords: [],
          nextCursor: null,
        }),
      },
    });

    const snapRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/analytics/snapshots/content`
    );
    expect(snapRes.status).toBe(200);
    const snapBody = (await snapRes.json()) as {
      snapshots: Array<{ externalContentId: string; views: number | null }>;
    };
    const vid1Snaps = snapBody.snapshots.filter((s) => s.externalContentId === 'yt-vid-1');
    expect(vid1Snaps).toHaveLength(1);
    expect(vid1Snaps[0].views).toBe(145);

    // Disconnecting stops future syncs
    const discRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/connections/${analyticsConnId}/disconnect`
    );
    expect(discRes.status).toBe(200);
    const blockedSync = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/analytics/sync`,
      { analyticsConnectionId: analyticsConnId, syncType: 'MANUAL' }
    );
    expect(blockedSync.status).toBe(409);

    // Cross-tenant isolation: User B gets 403
    const crossRes = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/analytics/snapshots/content`
    );
    expect(crossRes.status).toBe(403);
    void withTenantDb;
  });
});
