import {
  type ClientRateLimitInfo,
  type Options,
  type Store,
  ipKeyGenerator,
  rateLimit,
} from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { Redis } from 'ioredis';
import type { Request } from 'express';

export interface ApiRateLimitOptions {
  windowMs?: number;
  max?: number;
  redisUrl?: string | null;
  prefix?: string;
}

interface MemoryBucket {
  hits: number;
  resetTime: number;
}

/**
 * Redis-backed rate limit store with a strict fail-safe in-memory fallback.
 * If Redis disconnects, times out, or is misconfigured, requests continue to
 * be throttled locally (never falling open to unlimited access).
 */
export class FailSafeRedisRateLimitStore implements Store {
  public localKeys = false;
  public prefix: string;
  private windowMs = 60_000;
  private redisClient: Redis | null = null;
  private redisStore: RedisStore | null = null;
  private redisStoreInitialized = false;
  private initOptions: Options | null = null;
  private fallbackBuckets = new Map<string, MemoryBucket>();

  constructor(options: { prefix: string; redisUrl?: string | null }) {
    this.prefix = options.prefix;
    const url = options.redisUrl === undefined ? process.env.REDIS_URL?.trim() : options.redisUrl;

    if (url) {
      this.redisClient = new Redis(url, {
        connectTimeout: 1500,
        commandTimeout: 1000,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        lazyConnect: false,
        retryStrategy(times: number) {
          if (times > 5) return null;
          return Math.min(times * 250, 1500);
        },
      });
      this.redisClient.on('error', () => {
        this.redisStoreInitialized = false;
      });
      this.redisClient.on('close', () => {
        this.redisStoreInitialized = false;
      });
      this.redisClient.on('ready', () => {
        this.initializeRedisStore();
      });
      this.redisStore = new RedisStore({
        prefix: this.prefix,
        sendCommand: (async (arg: unknown) => {
          if (!this.redisClient || this.redisClient.status !== 'ready') {
            throw new Error('Redis unavailable');
          }
          const command = Array.isArray(arg)
            ? (arg as string[])
            : (arg as { command: string[] }).command;
          const [cmd, ...rest] = command;
          return this.redisClient.call(cmd, ...rest);
        }) as never,
      });
    }
  }

  private initializeRedisStore(): Promise<boolean> {
    if (this.redisStoreInitialized && this.redisClient?.status === 'ready') {
      return Promise.resolve(true);
    }
    if (!this.redisStore || !this.initOptions || this.redisClient?.status !== 'ready') {
      return Promise.resolve(false);
    }
    return Promise.resolve(this.redisStore.init(this.initOptions))
      .then(() => {
        this.redisStoreInitialized = true;
        return true;
      })
      .catch(() => {
        this.redisStoreInitialized = false;
        return false;
      });
  }

  private async ensureRedisReady(): Promise<boolean> {
    if (!this.redisClient || !this.redisStore) return false;
    if (this.redisClient.status === 'ready') {
      return this.initializeRedisStore();
    }
    if (this.redisClient.status === 'connecting' || this.redisClient.status === 'wait') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          cleanup();
          resolve();
        }, 250);
        const onDone = () => {
          cleanup();
          resolve();
        };
        const cleanup = () => {
          clearTimeout(timer);
          this.redisClient?.off('ready', onDone);
          this.redisClient?.off('error', onDone);
          this.redisClient?.off('close', onDone);
        };
        this.redisClient?.once('ready', onDone);
        this.redisClient?.once('error', onDone);
        this.redisClient?.once('close', onDone);
      });
      const currentStatus: string = this.redisClient?.status ?? 'end';
      if (currentStatus === 'ready') {
        return this.initializeRedisStore();
      }
    }
    return false;
  }

  public init(options: Options): void {
    this.windowMs = options.windowMs;
    this.initOptions = options;
    void this.initializeRedisStore();
  }

  private fallbackIncrement(key: string): ClientRateLimitInfo {
    const now = Date.now();
    const existing = this.fallbackBuckets.get(key);
    if (!existing || existing.resetTime <= now) {
      const bucket: MemoryBucket = { hits: 1, resetTime: now + this.windowMs };
      this.fallbackBuckets.set(key, bucket);
      return { totalHits: 1, resetTime: new Date(bucket.resetTime) };
    }
    existing.hits += 1;
    return { totalHits: existing.hits, resetTime: new Date(existing.resetTime) };
  }

  public async increment(key: string): Promise<ClientRateLimitInfo> {
    if (await this.ensureRedisReady()) {
      try {
        return await this.redisStore!.increment(key);
      } catch {
        // Fall through to fail-safe local counter (never unlimited)
      }
    }
    return this.fallbackIncrement(key);
  }

  public async decrement(key: string): Promise<void> {
    if (this.redisStore && this.redisStoreInitialized && this.redisClient?.status === 'ready') {
      try {
        await this.redisStore.decrement(key);
        return;
      } catch {
        // Fall through
      }
    }
    const existing = this.fallbackBuckets.get(key);
    if (existing && existing.hits > 0) {
      existing.hits -= 1;
    }
  }

  public async resetKey(key: string): Promise<void> {
    this.fallbackBuckets.delete(key);
    if (this.redisStore && this.redisStoreInitialized && this.redisClient?.status === 'ready') {
      try {
        await this.redisStore.resetKey(key);
      } catch {
        // Ignore
      }
    }
  }

  public async close(): Promise<void> {
    this.fallbackBuckets.clear();
    if (this.redisClient) {
      try {
        this.redisClient.disconnect();
      } catch {
        // Ignore
      }
      this.redisClient = null;
    }
  }
}

const activeStores = new Set<FailSafeRedisRateLimitStore>();

export async function closeAllRateLimitStores(): Promise<void> {
  for (const store of activeStores) {
    await store.close();
  }
  activeStores.clear();
}

function createTrackedStore(prefix: string, redisUrl?: string | null): FailSafeRedisRateLimitStore {
  const store = new FailSafeRedisRateLimitStore({ prefix, redisUrl });
  activeStores.add(store);
  return store;
}

export function createAuthRateLimiter(options: ApiRateLimitOptions = {}) {
  const store = createTrackedStore(options.prefix ?? 'zw:rl:auth:', options.redisUrl);
  return rateLimit({
    windowMs: options.windowMs ?? 15 * 60 * 1000,
    limit: options.max ?? 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store,
    skip: (req) => req.method === 'GET' && req.path.endsWith('/get-session'),
    message: {
      error: 'Too many authentication attempts. Please try again later.',
      code: 'AUTH_RATE_LIMITED',
    },
  });
}

export function createGeneralApiRateLimiter(options: ApiRateLimitOptions = {}) {
  const store = createTrackedStore(options.prefix ?? 'zw:rl:api:', options.redisUrl);
  return rateLimit({
    windowMs: options.windowMs ?? 60 * 1000,
    limit: options.max ?? 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store,
    keyGenerator: (req: Request) => {
      const authUser = (req as Request & { authUser?: { id?: string } }).authUser;
      if (authUser?.id) return `user:${authUser.id}`;
      return ipKeyGenerator(req.ip || '127.0.0.1');
    },
    message: {
      error: 'API rate limit exceeded. Please slow down.',
      code: 'RATE_LIMITED',
    },
  });
}

export function createAiRateLimiter(options: ApiRateLimitOptions = {}) {
  const store = createTrackedStore(options.prefix ?? 'zw:rl:ai:', options.redisUrl);
  return rateLimit({
    windowMs: options.windowMs ?? 60 * 1000,
    limit: options.max ?? 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store,
    keyGenerator: (req: Request) => {
      const wsId = req.params?.workspaceId;
      if (typeof wsId === 'string' && wsId.length > 0) {
        return `ws:${wsId}`;
      }
      return ipKeyGenerator(req.ip || '127.0.0.1');
    },
    message: {
      error: 'AI request rate limit exceeded. Please wait before retrying.',
      code: 'AI_RATE_LIMITED',
    },
  });
}
