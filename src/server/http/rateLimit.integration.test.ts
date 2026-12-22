import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FailSafeRedisRateLimitStore,
  closeAllRateLimitStores,
  createAiRateLimiter,
  createAuthRateLimiter,
} from './rateLimit';
import { validateServerEnv } from '../config/env';

describe('Redis-backed Rate Limiting & Production Env Validation', () => {
  afterAll(async () => {
    await closeAllRateLimitStores();
  });

  it('enforces rate limiting via live Redis and fails safely (still throttles) when Redis is unavailable', async () => {
    // 1. Live Redis store
    const livePrefix = `zw:test:live:${Date.now()}:`;
    const liveApp = express();
    liveApp.post(
      '/api/auth/sign-in/email',
      createAuthRateLimiter({
        windowMs: 30_000,
        max: 2,
        prefix: livePrefix,
        redisUrl: process.env.REDIS_URL || 'redis://localhost:6389',
      }),
      (_req, res) => res.json({ ok: true })
    );

    const liveServer = await new Promise<Server>((resolve) => {
      const s = liveApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const livePort = (liveServer.address() as AddressInfo).port;

    try {
      const r1 = await fetch(`http://127.0.0.1:${livePort}/api/auth/sign-in/email`, { method: 'POST' });
      const r2 = await fetch(`http://127.0.0.1:${livePort}/api/auth/sign-in/email`, { method: 'POST' });
      const r3 = await fetch(`http://127.0.0.1:${livePort}/api/auth/sign-in/email`, { method: 'POST' });
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => liveServer.close(() => resolve()));
    }

    // 2. Unavailable Redis URL must NEVER allow unlimited access — fails safe to local limiter
    const downApp = express();
    downApp.post(
      '/api/v1/workspaces/:workspaceId/ai/research',
      createAiRateLimiter({
        windowMs: 30_000,
        max: 2,
        prefix: `zw:test:down:${Date.now()}:`,
        redisUrl: 'redis://127.0.0.1:19999',
      }),
      (_req, res) => res.json({ ok: true })
    );

    const downServer = await new Promise<Server>((resolve) => {
      const s = downApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const downPort = (downServer.address() as AddressInfo).port;

    try {
      const url = `http://127.0.0.1:${downPort}/api/v1/workspaces/00000000-0000-4000-8000-000000000001/ai/research`;
      expect((await fetch(url, { method: 'POST' })).status).toBe(200);
      expect((await fetch(url, { method: 'POST' })).status).toBe(200);
      expect((await fetch(url, { method: 'POST' })).status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => downServer.close(() => resolve()));
    }
  });

  it('validates production environment variables strictly', () => {
    expect(() =>
      validateServerEnv({ NODE_ENV: 'production', PORT: '3000', DATABASE_URL: '', BETTER_AUTH_SECRET: 'short' })
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      validateServerEnv({
        NODE_ENV: 'production',
        PORT: '3000',
        DATABASE_URL: 'postgresql://u:p@localhost:5439/db',
        REDIS_URL: 'redis://localhost:6389',
        BETTER_AUTH_SECRET: 'too-short',
      })
    ).toThrow(/BETTER_AUTH_SECRET/);

    const valid = validateServerEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      DATABASE_URL: 'postgresql://u:p@localhost:5439/db',
      BETTER_AUTH_SECRET: 'a-very-strong-32-character-production-secret-key',
      MEDIA_SIGNING_SECRET: 'a-very-strong-32-character-media-signing-secret',
      SOCIAL_TOKEN_ENCRYPTION_KEY: 'a-very-strong-32-character-social-encryption-key',
      REDIS_URL: 'redis://localhost:6389',
    });
    expect(valid.port).toBe(4000);
    expect(valid.redisUrl).toBe('redis://localhost:6389');

    // Direct store sanity check
    const store = new FailSafeRedisRateLimitStore({ prefix: 'zw:test:mem:', redisUrl: null });
    store.init({ windowMs: 10_000 } as never);
    expect(store).toBeDefined();
  });
});
