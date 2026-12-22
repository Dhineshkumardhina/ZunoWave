import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { Redis } from 'ioredis';
import { HttpError } from '../../http/errors.ts';

export interface EncryptedTokenPayload {
  ciphertext: string;
  ivHex: string;
  authTagHex: string;
  keyVersion: number;
}

export interface OAuthStateRecord {
  state: string;
  workspaceId: string;
  userId: string;
  platform: string;
  codeVerifier: string;
  redirectUri: string;
  expiresAt: number;
}

const MEMORY_STATE_MAP = new Map<string, OAuthStateRecord>();
const MEMORY_LOCKS = new Set<string>();
let vaultRedis: Redis | null = null;

function getVaultRedis(): Redis | null {
  if (vaultRedis) return vaultRedis;
  const url = process.env.REDIS_URL?.trim();
  if (!url) return null;
  try {
    vaultRedis = new Redis(url, {
      maxRetriesPerRequest: 1,
      connectTimeout: 500,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    vaultRedis.on('error', () => {});
    return vaultRedis;
  } catch {
    return null;
  }
}

function getEncryptionKey(): Buffer {
  const raw =
    process.env.SOCIAL_TOKEN_ENCRYPTION_KEY?.trim() ||
    (process.env.NODE_ENV !== 'production'
      ? process.env.BETTER_AUTH_SECRET?.trim() || 'zunowave-dev-token-vault-key-v1'
      : '');

  if (!raw) {
    throw new HttpError(
      500,
      'ENCRYPTION_KEY_MISSING',
      'SOCIAL_TOKEN_ENCRYPTION_KEY must be configured in production.'
    );
  }
  return createHash('sha256').update(raw).digest();
}

export function encryptToken(plaintext: string, keyVersion = 1): EncryptedTokenPayload {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    ivHex: iv.toString('hex'),
    authTagHex: tag.toString('hex'),
    keyVersion,
  };
}

export function decryptToken(payload: EncryptedTokenPayload): string {
  const key = getEncryptionKey();
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(payload.ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(payload.authTagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function assertSafeRedirectUri(rawUri: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUri);
  } catch {
    throw new HttpError(400, 'INVALID_REDIRECT_URI', 'OAuth redirect URI is invalid.');
  }

  const appOrigin = new URL(
    process.env.APP_URL?.trim() || `http://localhost:${process.env.PORT || 3000}`
  ).origin;
  const isLocal =
    parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';

  if (parsed.origin !== appOrigin && !isLocal) {
    throw new HttpError(
      400,
      'UNSAFE_REDIRECT_URI',
      'Redirect URI must match the configured application origin.'
    );
  }
  return parsed.toString();
}

export async function createOAuthState(params: {
  workspaceId: string;
  userId: string;
  platform: string;
  redirectUri: string;
}): Promise<OAuthStateRecord> {
  const safeRedirect = assertSafeRedirectUri(params.redirectUri);
  const state = randomBytes(24).toString('hex');
  const { codeVerifier } = generatePkcePair();
  const record: OAuthStateRecord = {
    state,
    workspaceId: params.workspaceId,
    userId: params.userId,
    platform: params.platform,
    codeVerifier,
    redirectUri: safeRedirect,
    expiresAt: Date.now() + 10 * 60_000,
  };

  const redis = getVaultRedis();
  if (redis) {
    try {
      await Promise.race([
        redis.set(`oauth:state:${state}`, JSON.stringify(record), 'EX', 600),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 500)),
      ]);
      return record;
    } catch {
      // Fallback to in-memory
    }
  }
  MEMORY_STATE_MAP.set(state, record);
  return record;
}

/**
 * Atomically consumes a single-use OAuth state record, preventing replay and cross-user hijacking.
 */
export async function consumeOAuthState(params: {
  state: string;
  workspaceId: string;
  userId: string;
  platform: string;
}): Promise<OAuthStateRecord> {
  let raw: string | null = null;
  const redis = getVaultRedis();
  if (redis) {
    try {
      raw = await Promise.race([
        redis.getdel(`oauth:state:${params.state}`),
        new Promise<null>((res) => setTimeout(() => res(null), 500)),
      ]);
    } catch {
      raw = null;
    }
  }

  let record: OAuthStateRecord | null = raw ? (JSON.parse(raw) as OAuthStateRecord) : null;
  if (!record) {
    record = MEMORY_STATE_MAP.get(params.state) ?? null;
    if (record) MEMORY_STATE_MAP.delete(params.state);
  }

  if (!record || record.expiresAt < Date.now()) {
    throw new HttpError(400, 'INVALID_OR_EXPIRED_STATE', 'OAuth state is invalid, expired, or already used.');
  }
  if (
    record.workspaceId !== params.workspaceId ||
    record.userId !== params.userId ||
    record.platform !== params.platform
  ) {
    throw new HttpError(
      403,
      'OAUTH_HIJACK_BLOCKED',
      'OAuth state does not match authenticated user, workspace, or platform.'
    );
  }

  return record;
}

export async function withTokenRefreshLock<T>(
  connectionId: string,
  fn: () => Promise<T>
): Promise<T> {
  const lockKey = `lock:oauth-refresh:${connectionId}`;
  const redis = getVaultRedis();

  if (redis) {
    try {
      const acquired = await redis.set(lockKey, '1', 'PX', 15_000, 'NX');
      if (!acquired) {
        throw new HttpError(
          409,
          'TOKEN_REFRESH_IN_PROGRESS',
          'Token refresh is already running for this connection.'
        );
      }
      try {
        return await fn();
      } finally {
        await redis.del(lockKey).catch(() => undefined);
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
    }
  }

  if (MEMORY_LOCKS.has(lockKey)) {
    throw new HttpError(
      409,
      'TOKEN_REFRESH_IN_PROGRESS',
      'Token refresh is already running for this connection.'
    );
  }
  MEMORY_LOCKS.add(lockKey);
  try {
    return await fn();
  } finally {
    MEMORY_LOCKS.delete(lockKey);
  }
}
