import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { AccountStatus } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma } from '../db/prisma';
import { clearCapturedAuthEmails, getCapturedAuthEmails } from './emailSink';

const RUN_PREFIX = `auth-test-${Date.now()}`;

function extractCookieHeader(response: Response): string {
  const setCookies = response.headers.getSetCookie?.() ?? [];
  return setCookies.map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 2C Authentication Security Suite (Better Auth + Express + PostgreSQL)', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    clearCapturedAuthEmails();
    const app = await createApp({
      enableFrontend: false,
      authRateLimit: { windowMs: 60_000, max: 200 },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.user.deleteMany({
      where: { email: { startsWith: RUN_PREFIX } },
    });
    await prisma.$disconnect();
  });

  it('rejects unauthorized access to protected auth and AI routes with 401', async () => {
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`);
    expect(meRes.status).toBe(401);

    const sessionsRes = await fetch(`${baseUrl}/api/v1/auth/sessions`);
    expect(sessionsRes.status).toBe(401);

    const researchRes = await fetch(`${baseUrl}/api/ai/research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'chat', prompt: 'hello' }),
    });
    expect(researchRes.status).toBe(401);

    const scriptRes = await fetch(`${baseUrl}/api/ai/script`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instruction: 'polish', scenes: [] }),
    });
    expect(scriptRes.status).toBe(401);
  });

  it('registers a user with hashed password, secure HttpOnly cookie, and email verification flow', async () => {
    const email = `${RUN_PREFIX}-reg@zunowave.local`;
    const password = 'StrongPassword!2026';

    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        name: 'Auth Test Creator',
        email,
        password,
      }),
    });

    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie?.() ?? [];
    expect(setCookies.length).toBeGreaterThan(0);
    expect(setCookies.some((c) => /HttpOnly/i.test(c) && /SameSite=Lax/i.test(c))).toBe(true);

    // Password must NEVER be stored in plaintext
    const dbUser = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { accounts: true },
    });
    expect(dbUser.emailVerified).toBe(false);
    expect(dbUser.accounts[0]?.password).toBeTruthy();
    expect(dbUser.accounts[0]?.password).not.toBe(password);
    expect(dbUser.accounts[0]?.password).not.toContain(password);

    // Email verification email was captured; verify token sets emailVerified = true
    const verificationEmails = getCapturedAuthEmails(email, 'email-verification');
    expect(verificationEmails.length).toBeGreaterThanOrEqual(1);
    const verifyToken = verificationEmails[0].token;

    const verifyRes = await fetch(
      `${baseUrl}/api/auth/verify-email?token=${encodeURIComponent(verifyToken)}`,
      { redirect: 'manual' }
    );
    expect(verifyRes.status).toBeLessThan(400);

    const verifiedUser = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(verifiedUser.emailVerified).toBe(true);
  });

  it('supports login, protected /me inspection, invalid credentials, and secure logout', async () => {
    const email = `${RUN_PREFIX}-login@zunowave.local`;
    const password = 'ValidPassword!2026';

    await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ name: 'Login User', email, password }),
    });

    // Invalid credentials must fail with 401
    const badPw = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email, password: 'WrongPassword!999' }),
    });
    expect(badPw.status).toBe(401);

    const unknownUser = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        email: `${RUN_PREFIX}-nonexistent@zunowave.local`,
        password: 'WrongPassword!999',
      }),
    });
    expect(unknownUser.status).toBe(401);

    // Valid login succeeds and sets HttpOnly cookie
    const loginRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email, password }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = extractCookieHeader(loginRes);
    expect(cookie).toContain('better-auth.session_token=');

    // Protected /api/v1/auth/me succeeds and does not expose password/token
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);
    const meData = (await meRes.json()) as {
      user: { email: string; status: string; password?: string };
      session: { id: string; token?: string };
    };
    expect(meData.user.email).toBe(email);
    expect(meData.user.status).toBe('ACTIVE');
    expect(meData.user.password).toBeUndefined();
    expect(meData.session.token).toBeUndefined();

    // Logout revokes session in PostgreSQL
    const logoutRes = await fetch(`${baseUrl}/api/auth/sign-out`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
        Cookie: cookie,
      },
      body: JSON.stringify({}),
    });
    expect(logoutRes.status).toBe(200);

    // Old cookie is immediately rejected
    const afterLogout = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(afterLogout.status).toBe(401);
  });

  it('rejects expired sessions and revoked sessions immediately', async () => {
    const email = `${RUN_PREFIX}-sessions@zunowave.local`;
    const password = 'SessionPassword!2026';

    const signupRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ name: 'Session User', email, password }),
    });
    const cookie1 = extractCookieHeader(signupRes);

    // Second session for revocation testing
    const loginRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email, password }),
    });
    const cookie2 = extractCookieHeader(loginRes);

    // List sessions from session 2 and revoke session 1
    const listRes = await fetch(`${baseUrl}/api/v1/auth/sessions`, {
      headers: { Cookie: cookie2 },
    });
    expect(listRes.status).toBe(200);
    const { sessions } = (await listRes.json()) as {
      sessions: Array<{ id: string; isCurrent: boolean }>;
    };
    const otherSession = sessions.find((s) => !s.isCurrent);
    expect(otherSession).toBeDefined();

    const revokeRes = await fetch(
      `${baseUrl}/api/v1/auth/sessions/${otherSession!.id}/revoke`,
      {
        method: 'POST',
        headers: { Cookie: cookie2, Origin: 'http://localhost:3000' },
      }
    );
    expect(revokeRes.status).toBe(200);

    // Revoked session 1 is immediately rejected
    const revokedCheck = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookie1 },
    });
    expect(revokedCheck.status).toBe(401);

    // Force session 2 to expire in DB and verify immediate rejection
    const currentSession = sessions.find((s) => s.isCurrent)!;
    await prisma.session.update({
      where: { id: currentSession.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const expiredCheck = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookie2 },
    });
    expect(expiredCheck.status).toBe(401);
  });

  it('enforces account status management (SUSPENDED accounts blocked on requests and login)', async () => {
    const email = `${RUN_PREFIX}-suspended@zunowave.local`;
    const password = 'StatusPassword!2026';

    const signupRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ name: 'Suspended User', email, password }),
    });
    const cookie = extractCookieHeader(signupRes);

    await prisma.user.update({
      where: { email },
      data: { status: AccountStatus.SUSPENDED },
    });

    // Existing session is blocked with 403
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(403);

    // New login attempt is blocked by databaseHooks.session.create.before
    const loginRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email, password }),
    });
    expect(loginRes.status).toBe(403);
  });

  it('completes password reset securely without account enumeration', async () => {
    const email = `${RUN_PREFIX}-reset@zunowave.local`;
    const oldPassword = 'OldPassword!2026';
    const newPassword = 'NewPassword!2026';

    await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ name: 'Reset User', email, password: oldPassword }),
    });

    // Unknown email still returns 200 (no account enumeration)
    const unknownReset = await fetch(`${baseUrl}/api/auth/request-password-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        email: `${RUN_PREFIX}-nobody@zunowave.local`,
        redirectTo: 'http://localhost:3000/auth',
      }),
    });
    expect(unknownReset.status).toBe(200);

    // Known email triggers reset email delivery
    const knownReset = await fetch(`${baseUrl}/api/auth/request-password-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        email,
        redirectTo: 'http://localhost:3000/auth',
      }),
    });
    expect(knownReset.status).toBe(200);

    const resetEmails = getCapturedAuthEmails(email, 'password-reset');
    expect(resetEmails.length).toBeGreaterThanOrEqual(1);
    const resetToken = resetEmails[0].token;

    const applyReset = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ token: resetToken, newPassword }),
    });
    expect(applyReset.status).toBe(200);

    // Old password fails
    const oldLogin = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email, password: oldPassword }),
    });
    expect(oldLogin.status).toBe(401);

    // New password succeeds
    const newLogin = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ email, password: newPassword }),
    });
    expect(newLogin.status).toBe(200);
  });

  it('enforces authentication rate limiting (429 Too Many Requests)', async () => {
    const throttledApp = await createApp({
      enableFrontend: false,
      authRateLimit: {
        windowMs: 60_000,
        max: 3,
        prefix: `zw:test:auth-rl:${Date.now()}:`,
      },
    });
    const throttledServer = await new Promise<Server>((resolve) => {
      const s = throttledApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = throttledServer.address() as AddressInfo;
    const url = `http://127.0.0.1:${addr.port}/api/auth/sign-in/email`;

    try {
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
          body: JSON.stringify({
            email: `${RUN_PREFIX}-brute@zunowave.local`,
            password: 'WrongPassword!123',
          }),
        });
        statuses.push(resp.status);
      }
      expect(statuses.slice(0, 3).every((s) => s !== 429)).toBe(true);
      expect(statuses[3]).toBe(429);
    } finally {
      await new Promise<void>((resolve) => throttledServer.close(() => resolve()));
    }
  });
});
