import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { HttpError } from '../http/errors.ts';

const SAFE_KEY_SEGMENT = /^[a-zA-Z0-9._-]+$/;

function getStorageRoot(): string {
  return path.resolve(
    process.env.MEDIA_STORAGE_ROOT?.trim() || path.join(process.cwd(), '.storage', 'media')
  );
}

function getSigningSecret(): string {
  return (
    process.env.MEDIA_SIGNING_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    'zunowave-dev-media-signing-secret-change-me'
  );
}

export function buildTenantStorageKey(
  workspaceId: string,
  assetId: string,
  versionNumber: number,
  safeFilename: string
): string {
  if (!SAFE_KEY_SEGMENT.test(workspaceId) || !SAFE_KEY_SEGMENT.test(assetId)) {
    throw new HttpError(400, 'INVALID_STORAGE_KEY', 'Invalid workspace or asset identifier.');
  }
  return `tenants/${workspaceId}/assets/${assetId}/v${versionNumber}/${safeFilename}`;
}

export function resolveSafeStoragePath(storageKey: string): string {
  if (storageKey.includes('..') || storageKey.includes('\\') || path.isAbsolute(storageKey)) {
    throw new HttpError(400, 'PATH_TRAVERSAL_BLOCKED', 'Invalid storage key path.');
  }
  const root = getStorageRoot();
  const resolved = path.resolve(root, storageKey);
  if (!resolved.startsWith(root + path.sep)) {
    throw new HttpError(400, 'PATH_TRAVERSAL_BLOCKED', 'Storage key escapes tenant root.');
  }
  return resolved;
}

export async function writeMediaObject(storageKey: string, data: Buffer): Promise<{
  sha256: string;
  byteSize: number;
  resolvedPath: string;
}> {
  const resolvedPath = resolveSafeStoragePath(storageKey);
  await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
  await fs.writeFile(resolvedPath, data);
  const sha256 = crypto.createHash('sha256').update(data).digest('hex');
  return { sha256, byteSize: data.length, resolvedPath };
}

export async function appendMediaChunk(storageKey: string, chunk: Buffer): Promise<number> {
  const resolvedPath = resolveSafeStoragePath(storageKey);
  await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
  await fs.appendFile(resolvedPath, chunk);
  const stat = await fs.stat(resolvedPath);
  return stat.size;
}

export async function readMediaObject(storageKey: string): Promise<Buffer> {
  const resolvedPath = resolveSafeStoragePath(storageKey);
  try {
    return await fs.readFile(resolvedPath);
  } catch {
    throw new HttpError(404, 'MEDIA_NOT_FOUND', 'Media object not found in storage.');
  }
}

export async function deleteMediaObject(storageKey: string): Promise<void> {
  const resolvedPath = resolveSafeStoragePath(storageKey);
  await fs.rm(resolvedPath, { force: true });
}

export interface SignedDownloadClaims {
  workspaceId: string;
  assetId: string;
  version: number;
  exp: number;
}

export function createSignedDownloadToken(
  workspaceId: string,
  assetId: string,
  version: number,
  ttlSeconds = 300
): { token: string; expiresAt: string } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(
    JSON.stringify({ workspaceId, assetId, version, exp }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('base64url');
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifySignedDownloadToken(token: string): SignedDownloadClaims {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new HttpError(403, 'INVALID_DOWNLOAD_TOKEN', 'Malformed download token.');
  }
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new HttpError(403, 'INVALID_DOWNLOAD_TOKEN', 'Download signature verification failed.');
  }

  const claims = JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8')
  ) as SignedDownloadClaims;
  if (!claims.exp || claims.exp < Math.floor(Date.now() / 1000)) {
    throw new HttpError(403, 'DOWNLOAD_TOKEN_EXPIRED', 'Signed download URL has expired.');
  }
  return claims;
}

export interface S3PresignOptions {
  method: 'GET' | 'PUT';
  workspaceId: string;
  storageKey: string;
  expiresInSeconds?: number;
  endpoint?: string;
  bucket?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

/**
 * Generates an AWS Signature V4 presigned URL for private Cloudflare R2 / MinIO / S3 buckets.
 * Strictly enforces tenant-prefixed keys (`tenants/<workspaceId>/...`) to prevent cross-tenant access.
 */
export function createS3PresignedUrl(opts: S3PresignOptions): { url: string; expiresAt: string } {
  const expectedPrefix = `tenants/${opts.workspaceId}/`;
  if (!opts.storageKey.startsWith(expectedPrefix) || opts.storageKey.includes('..')) {
    throw new HttpError(403, 'CROSS_TENANT_STORAGE_DENIED', 'Storage key does not belong to workspace.');
  }

  const endpoint = (opts.endpoint ?? process.env.S3_ENDPOINT ?? '').replace(/\/+$/, '');
  const bucket = opts.bucket ?? process.env.S3_BUCKET ?? '';
  const region = opts.region ?? process.env.S3_REGION ?? 'auto';
  const accessKeyId = opts.accessKeyId ?? process.env.S3_ACCESS_KEY_ID ?? '';
  const secretAccessKey = opts.secretAccessKey ?? process.env.S3_SECRET_ACCESS_KEY ?? '';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new HttpError(503, 'S3_UNCONFIGURED', 'Object storage S3/R2 credentials are not configured.');
  }

  const ttl = Math.min(Math.max(60, opts.expiresInSeconds ?? 300), 3600);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const parsedEndpoint = new URL(endpoint);
  const canonicalUri = `/${bucket}/${opts.storageKey.split('/').map(encodeURIComponent).join('/')}`;
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

  const queryParams = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(ttl),
    'X-Amz-SignedHeaders': 'host',
  });
  queryParams.sort();
  const canonicalQuery = queryParams.toString();

  const canonicalRequest = [
    opts.method,
    canonicalUri,
    canonicalQuery,
    `host:${parsedEndpoint.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    crypto.createHash('sha256').update(canonicalRequest, 'utf8').digest('hex'),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    url: `${endpoint}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`,
    expiresAt: new Date(now.getTime() + ttl * 1000).toISOString(),
  };
}
