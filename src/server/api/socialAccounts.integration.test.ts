import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { prisma } from '../db/prisma.ts';
import type { SocialAccountAdapter } from '../publishing/adapters/socialProvider.ts';
import {
  completeSocialOAuthCallback,
  initiateSocialOAuth,
  refreshSocialConnection,
} from '../publishing/services/socialAccountService.ts';

const RUN = `soc-8b-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

const testHarnessAdapter: SocialAccountAdapter = {
  platform: 'YOUTUBE',
  isConfigured: () => true,
  getCapabilitySpec: () => ({
    platform: 'YOUTUBE',
    displayName: 'YouTube Test Adapter',
    configured: true,
    missingEnvKeys: [],
    requiredScopes: ['https://www.googleapis.com/auth/youtube.upload'],
    supportsPkce: true,
    supportsVideo: true,
    supportsImage: false,
    supportsText: false,
    supportsNativeSchedule: true,
    supportsDelete: false,
    maxDurationSec: 43200,
    maxFileSizeMb: 256000,
    appReviewNote: 'Test harness adapter',
  }),
  buildAuthorizationUrl: ({ state, codeChallenge, redirectUri }) =>
    `https://accounts.google.com/o/oauth2/v2/auth?state=${state}&code_challenge=${codeChallenge}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  exchangeCode: async () => ({
    accessToken: 'raw-secret-access-token-123',
    refreshToken: 'raw-secret-refresh-token-456',
    expiresInSec: 3600,
    grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
  }),
  discoverAccounts: async () => [
    {
      externalAccountId: 'UC-TEST-CHANNEL-1',
      accountHandle: '@zunowave-test',
      displayName: 'ZunoWave Channel',
      accountType: 'CHANNEL',
    },
  ],
  refreshToken: async () => ({
    accessToken: 'raw-rotated-access-token-789',
    refreshToken: 'raw-rotated-refresh-token-012',
    expiresInSec: 3600,
    grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
  }),
  revokeToken: async () => undefined,
};

describe('Phase 8B Social Account Management & OAuth Vault (Integration)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let userAId = '';
  let workspaceA = '';
  let workspaceB = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `Soc ${tag}`,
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
      name: 'Social Vault WS A',
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsA.json()) as { workspace: { id: string } }).workspace.id;

    const wsB = await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: 'Social Vault WS B',
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
    workspaceB = ((await wsB.json()) as { workspace: { id: string } }).workspace.id;
  }, 60_000);

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceA, workspaceB] } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await prisma.$disconnect();
  });

  it('encrypts credentials, never exposes raw tokens, refreshes, checks health, disconnects, and isolates tenants', async () => {
    // 1. Initiate & complete OAuth with test harness adapter
    const init = await initiateSocialOAuth({
      workspaceId: workspaceA,
      userId: userAId,
      platform: 'YOUTUBE',
      redirectUri: 'http://localhost:3000/publishing',
      adapterOverride: testHarnessAdapter,
    });
    expect(init.authorizationUrl).toContain('code_challenge=');

    const completed = await completeSocialOAuthCallback({
      workspaceId: workspaceA,
      userId: userAId,
      platform: 'YOUTUBE',
      state: init.state,
      code: 'auth-code-123',
      adapterOverride: testHarnessAdapter,
    });
    const connId = completed.connection.id;

    // 2. Verify DB stores encrypted ciphertext, NOT raw token
    const credRow = await prisma.socialAccountCredential.findUniqueOrThrow({
      where: { connectionId: connId },
    });
    expect(credRow.encryptedAccessToken).not.toContain('raw-secret-access-token-123');
    expect(credRow.encryptedRefreshToken).not.toContain('raw-secret-refresh-token-456');

    // 3. Verify GET /connections never exposes raw or encrypted tokens
    const listRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/social-accounts/connections`
    );
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain('raw-secret-access-token-123');
    expect(listText).not.toContain('encryptedAccessToken');

    // 4. Refresh tokens
    const refreshed = await refreshSocialConnection({
      workspaceId: workspaceA,
      userId: userAId,
      connectionId: connId,
      adapterOverride: testHarnessAdapter,
    });
    expect(refreshed.status).toBe('ACTIVE');

    // 5. Health check
    const healthRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/social-accounts/connections/${connId}/health`
    );
    expect(healthRes.status).toBe(200);
    expect(((await healthRes.json()) as { healthy: boolean }).healthy).toBe(true);

    // 6. Cross-tenant isolation check
    const crossList = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/social-accounts/connections`
    );
    expect(crossList.status).toBe(403);
    expect(workspaceB).not.toBe(workspaceA);

    // 7. Disconnect deletes credentials and marks REVOKED
    const discRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/social-accounts/connections/${connId}/disconnect`
    );
    expect(discRes.status).toBe(200);
    expect(
      ((await discRes.json()) as { connection: { status: string } }).connection.status
    ).toBe('REVOKED');
    const deletedCred = await prisma.socialAccountCredential.findUnique({
      where: { connectionId: connId },
    });
    expect(deletedCred).toBeNull();
  });
});
