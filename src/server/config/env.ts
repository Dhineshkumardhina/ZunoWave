import { z } from 'zod';
import { Redis } from 'ioredis';
import fs from 'fs/promises';
import path from 'path';
import { checkDatabaseHealth } from '../db/prisma.ts';

const PLACEHOLDER_SECRETS = new Set([
  'replace-with-a-32-byte-cryptographically-random-secret',
  'zunowave-dev-media-signing-secret-change-me',
  'my_gemini_api_key',
  'changeme',
]);

function isPlaceholderSecret(val: string): boolean {
  const normalized = val.trim().toLowerCase();
  return PLACEHOLDER_SECRETS.has(normalized) || normalized.startsWith('replace-with-');
}

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().trim().optional().default(''),
  DATABASE_MIGRATION_URL: z.string().trim().optional(),
  REDIS_URL: z.string().trim().optional(),
  APP_URL: z.string().trim().optional(),
  BETTER_AUTH_SECRET: z.string().trim().optional().default(''),
  BETTER_AUTH_URL: z.string().trim().optional(),
  MEDIA_SIGNING_SECRET: z.string().trim().optional().default(''),
  SOCIAL_TOKEN_ENCRYPTION_KEY: z.string().trim().optional().default(''),
  STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
  MEDIA_STORAGE_ROOT: z.string().trim().optional(),
  S3_ENDPOINT: z.string().trim().optional(),
  S3_BUCKET: z.string().trim().optional(),
  S3_REGION: z.string().trim().default('auto'),
  S3_ACCESS_KEY_ID: z.string().trim().optional(),
  S3_SECRET_ACCESS_KEY: z.string().trim().optional(),
  GEMINI_API_KEY: z.string().trim().optional(),
  RUNWAY_API_KEY: z.string().trim().optional(),
  ELEVENLABS_API_KEY: z.string().trim().optional(),
  OPENAI_API_KEY: z.string().trim().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().optional(),
  PADDLE_WEBHOOK_SECRET: z.string().trim().optional(),
  FFMPEG_PATH: z.string().trim().optional(),
  WHISPER_ALLOW_DOWNLOAD: z.enum(['true', 'false']).default('false'),
  CORS_ALLOWED_ORIGINS: z.string().trim().optional(),
  ENFORCE_HTTPS: z.enum(['true', 'false']).default('false'),
  FEATURE_LIVE_PAYMENTS: z.enum(['true', 'false']).default('false'),
  FEATURE_PAID_AI_GENERATION: z.enum(['true', 'false']).default('false'),
  FEATURE_LIVE_SOCIAL_PUBLISHING: z.enum(['true', 'false']).default('false'),
  FEATURE_LIVE_CUSTOMER_ANALYTICS: z.enum(['true', 'false']).default('false'),
});

export interface FeatureGateStatus {
  livePayments: boolean;
  paidAiGeneration: boolean;
  liveSocialPublishing: boolean;
  liveCustomerAnalytics: boolean;
}

export interface ProviderEnablementStatus {
  gemini: boolean;
  runway: boolean;
  elevenlabs: boolean;
  openai: boolean;
  razorpayWebhooks: boolean;
  paddleWebhooks: boolean;
}

export interface ValidatedServerEnv {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  databaseMigrationUrl?: string;
  redisUrl?: string;
  appUrl: string;
  storageProvider: 'local' | 's3';
  mediaStorageRoot: string;
  corsAllowedOrigins: string[];
  enforceHttps: boolean;
  featureGates: FeatureGateStatus;
  providers: ProviderEnablementStatus;
}

function isConfiguredSecret(value: string | undefined): boolean {
  return Boolean(value && value.trim().length > 0 && !isPlaceholderSecret(value));
}

/**
 * Validates critical server environment variables at startup.
 * Fails closed in production if required secrets, encryption keys, or connection strings are missing.
 * Optional external providers remain disabled when credentials are absent.
 */
export function validateServerEnv(env: NodeJS.ProcessEnv = process.env): ValidatedServerEnv {
  const parsed = serverEnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid server environment configuration: ${details}`);
  }

  const data = parsed.data;
  const isProd = data.NODE_ENV === 'production';

  if (data.DATABASE_URL && !/^postgres(ql)?:\/\//i.test(data.DATABASE_URL)) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
  }
  if (isProd && !/^postgres(ql)?:\/\//i.test(data.DATABASE_URL)) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL in production.');
  }

  if (data.REDIS_URL && !/^rediss?:\/\//i.test(data.REDIS_URL)) {
    throw new Error('REDIS_URL must start with redis:// or rediss:// when configured.');
  }
  if (isProd && !data.REDIS_URL) {
    throw new Error('REDIS_URL is required in production.');
  }

  if (isProd) {
    if (data.BETTER_AUTH_SECRET.length < 32 || isPlaceholderSecret(data.BETTER_AUTH_SECRET)) {
      throw new Error('BETTER_AUTH_SECRET must be a non-placeholder secret of at least 32 characters in production.');
    }
    if (data.MEDIA_SIGNING_SECRET.length < 32 || isPlaceholderSecret(data.MEDIA_SIGNING_SECRET)) {
      throw new Error('MEDIA_SIGNING_SECRET must be a non-placeholder secret of at least 32 characters in production.');
    }
    if (
      data.SOCIAL_TOKEN_ENCRYPTION_KEY.length < 32 ||
      isPlaceholderSecret(data.SOCIAL_TOKEN_ENCRYPTION_KEY)
    ) {
      throw new Error(
        'SOCIAL_TOKEN_ENCRYPTION_KEY must be a non-placeholder key of at least 32 characters in production.'
      );
    }
  }

  if (data.STORAGE_PROVIDER === 's3') {
    if (!data.S3_BUCKET || !data.S3_ACCESS_KEY_ID || !data.S3_SECRET_ACCESS_KEY) {
      throw new Error(
        'S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY are required when STORAGE_PROVIDER=s3.'
      );
    }
  }

  const appUrl = data.APP_URL || `http://localhost:${data.PORT}`;
  const mediaStorageRoot = path.resolve(
    data.MEDIA_STORAGE_ROOT || path.join(process.cwd(), '.storage', 'media')
  );
  const corsAllowedOrigins = data.CORS_ALLOWED_ORIGINS
    ? data.CORS_ALLOWED_ORIGINS.split(',')
        .map((o) => o.trim())
        .filter(Boolean)
    : [appUrl];

  return {
    nodeEnv: data.NODE_ENV,
    port: data.PORT,
    databaseUrl: data.DATABASE_URL,
    databaseMigrationUrl: data.DATABASE_MIGRATION_URL,
    redisUrl: data.REDIS_URL || undefined,
    appUrl,
    storageProvider: data.STORAGE_PROVIDER,
    mediaStorageRoot,
    corsAllowedOrigins,
    enforceHttps: data.ENFORCE_HTTPS === 'true',
    featureGates: {
      livePayments: data.FEATURE_LIVE_PAYMENTS === 'true',
      paidAiGeneration: data.FEATURE_PAID_AI_GENERATION === 'true',
      liveSocialPublishing: data.FEATURE_LIVE_SOCIAL_PUBLISHING === 'true',
      liveCustomerAnalytics: data.FEATURE_LIVE_CUSTOMER_ANALYTICS === 'true',
    },
    providers: {
      gemini: isConfiguredSecret(data.GEMINI_API_KEY),
      runway: isConfiguredSecret(data.RUNWAY_API_KEY),
      elevenlabs: isConfiguredSecret(data.ELEVENLABS_API_KEY),
      openai: isConfiguredSecret(data.OPENAI_API_KEY),
      razorpayWebhooks: isConfiguredSecret(data.RAZORPAY_WEBHOOK_SECRET),
      paddleWebhooks: isConfiguredSecret(data.PADDLE_WEBHOOK_SECRET),
    },
  };
}

import { HttpError } from '../http/errors.ts';

export function isRecoveryModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ZUNOWAVE_RECOVERY_MODE === 'true';
}

/**
 * Fail-closed guard for restored environments. Prevents external side effects
 * (payments, webhooks, renewals, paid AI generation, publishing, live sync)
 * until an administrator completes reconciliation and disables recovery mode.
 */
export function assertNotInRecoveryMode(operation: string): void {
  if (isRecoveryModeEnabled()) {
    throw new HttpError(
      503,
      'RECOVERY_MODE_ACTIVE',
      `Operation "${operation}" is blocked while fail-closed disaster recovery mode is active.`
    );
  }
}

export interface RuntimeConnectivityReport {
  ok: boolean;
  database: { status: 'up' | 'down' | 'unconfigured'; latencyMs?: number };
  redis: { status: 'up' | 'down' | 'unconfigured'; latencyMs?: number };
  storage: { status: 'up' | 'down'; provider: 'local' | 's3' };
}

/**
 * Verifies PostgreSQL, Redis, and object storage readiness without exposing secrets.
 */
export async function checkRuntimeConnectivity(
  envConfig?: ValidatedServerEnv
): Promise<RuntimeConnectivityReport> {
  const database = await checkDatabaseHealth();
  const redisUrl = envConfig?.redisUrl ?? (process.env.REDIS_URL?.trim() || undefined);
  const storageProvider: 'local' | 's3' =
    envConfig?.storageProvider ?? (process.env.STORAGE_PROVIDER === 's3' ? 's3' : 'local');
  const mediaStorageRoot =
    envConfig?.mediaStorageRoot ??
    path.resolve(process.env.MEDIA_STORAGE_ROOT?.trim() || path.join(process.cwd(), '.storage', 'media'));

  let redis: RuntimeConnectivityReport['redis'] = { status: 'unconfigured' };
  if (redisUrl) {
    const start = Date.now();
    const client = new Redis(redisUrl, {
      connectTimeout: 1500,
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
    try {
      await client.connect();
      const pong = await client.ping();
      redis = {
        status: pong === 'PONG' ? 'up' : 'down',
        latencyMs: Date.now() - start,
      };
    } catch {
      redis = { status: 'down' };
    } finally {
      client.disconnect();
    }
  }

  let storageStatus: 'up' | 'down' = 'up';
  if (storageProvider === 'local') {
    try {
      await fs.mkdir(mediaStorageRoot, { recursive: true });
      await fs.access(mediaStorageRoot);
    } catch {
      storageStatus = 'down';
    }
  } else {
    // For S3/MinIO/R2, verify endpoint TCP/HTTP reachability if configured
    const endpoint = process.env.S3_ENDPOINT?.trim();
    if (endpoint) {
      try {
        const res = await fetch(endpoint, { method: 'HEAD', signal: AbortSignal.timeout(2000) });
        storageStatus = res.status < 500 ? 'up' : 'down';
      } catch {
        storageStatus = 'down';
      }
    }
  }

  const ok =
    database.status === 'up' &&
    (redis.status === 'up' || redis.status === 'unconfigured') &&
    storageStatus === 'up';

  return {
    ok,
    database,
    redis,
    storage: {
      status: storageStatus,
      provider: storageProvider,
    },
  };
}
