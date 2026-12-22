import { describe, expect, it } from 'vitest';
import { assertNotInRecoveryMode, validateServerEnv } from './env.ts';

describe('validateServerEnv (Phase 11B)', () => {
  it('accepts minimal development defaults and disables optional providers when keys are absent', () => {
    const cfg = validateServerEnv({ NODE_ENV: 'development' });
    expect(cfg.nodeEnv).toBe('development');
    expect(cfg.port).toBe(3000);
    expect(cfg.storageProvider).toBe('local');
    expect(cfg.providers.gemini).toBe(false);
    expect(cfg.providers.runway).toBe(false);
    expect(cfg.providers.elevenlabs).toBe(false);
  });

  it('rejects invalid PORT values', () => {
    expect(() => validateServerEnv({ NODE_ENV: 'development', PORT: '99999' })).toThrow(/PORT/);
  });

  it('fails closed in production when mandatory security secrets or URLs are missing or placeholders', () => {
    expect(() =>
      validateServerEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@pg:5432/zw',
        REDIS_URL: 'redis://redis:6379',
        BETTER_AUTH_SECRET: 'replace-with-a-32-byte-cryptographically-random-secret',
        MEDIA_SIGNING_SECRET: 'a'.repeat(32),
        SOCIAL_TOKEN_ENCRYPTION_KEY: 'b'.repeat(32),
      })
    ).toThrow(/BETTER_AUTH_SECRET/);

    expect(() =>
      validateServerEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@pg:5432/zw',
        REDIS_URL: 'redis://redis:6379',
        BETTER_AUTH_SECRET: 'a'.repeat(32),
      })
    ).toThrow(/MEDIA_SIGNING_SECRET/);
  });

  it('requires S3 credentials when STORAGE_PROVIDER=s3', () => {
    expect(() =>
      validateServerEnv({
        NODE_ENV: 'development',
        STORAGE_PROVIDER: 's3',
      })
    ).toThrow(/S3_BUCKET/);
  });

  it('passes in production with valid non-placeholder secrets and enables configured providers', () => {
    const cfg = validateServerEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      DATABASE_URL: 'postgresql://zunowave:secret@postgres:5432/zunowave',
      REDIS_URL: 'redis://redis:6379',
      BETTER_AUTH_SECRET: 'prod_auth_secret_with_at_least_32_characters_here',
      MEDIA_SIGNING_SECRET: 'prod_media_secret_with_at_least_32_characters_here',
      SOCIAL_TOKEN_ENCRYPTION_KEY: 'prod_social_key_with_at_least_32_characters_here',
      GEMINI_API_KEY: 'AIzaSyRealKeyPlaceholder12345',
    });

    expect(cfg.port).toBe(4000);
    expect(cfg.providers.gemini).toBe(true);
    expect(cfg.providers.runway).toBe(false);
    expect(cfg.featureGates.livePayments).toBe(false);
    expect(cfg.featureGates.paidAiGeneration).toBe(false);
    expect(cfg.featureGates.liveSocialPublishing).toBe(false);
    expect(cfg.featureGates.liveCustomerAnalytics).toBe(false);
  });

  it('blocks external operations when ZUNOWAVE_RECOVERY_MODE=true', () => {
    const prev = process.env.ZUNOWAVE_RECOVERY_MODE;
    process.env.ZUNOWAVE_RECOVERY_MODE = 'true';
    try {
      expect(() => assertNotInRecoveryMode('payment_webhook_processing')).toThrow(
        /recovery mode is active/i
      );
    } finally {
      process.env.ZUNOWAVE_RECOVERY_MODE = prev;
    }
  });
});
