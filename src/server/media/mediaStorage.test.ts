import { describe, expect, it } from 'vitest';
import { buildTenantStorageKey, createS3PresignedUrl } from './mediaStorage.ts';

describe('createS3PresignedUrl (Phase 11C Object Storage)', () => {
  const s3Config = {
    endpoint: 'https://account123.r2.cloudflarestorage.com',
    bucket: 'zunowave-media-staging',
    region: 'auto',
    accessKeyId: 'AKIA_TEST_KEY',
    secretAccessKey: 'SECRET_TEST_KEY_VALUE',
  };

  it('mints a valid SigV4 presigned URL for a tenant-prefixed key', () => {
    const key = buildTenantStorageKey('ws_alpha', 'asset_1', 1, 'demo.mp4');
    const signed = createS3PresignedUrl({
      method: 'PUT',
      workspaceId: 'ws_alpha',
      storageKey: key,
      expiresInSeconds: 300,
      ...s3Config,
    });

    expect(signed.url).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(signed.url).toContain('X-Amz-Expires=300');
    expect(signed.url).toContain('X-Amz-Signature=');
    expect(signed.url).toContain('/zunowave-media-staging/tenants/ws_alpha/assets/asset_1/v1/demo.mp4');
  });

  it('rejects cross-tenant storage keys', () => {
    const key = buildTenantStorageKey('ws_other', 'asset_1', 1, 'demo.mp4');
    expect(() =>
      createS3PresignedUrl({
        method: 'GET',
        workspaceId: 'ws_alpha',
        storageKey: key,
        ...s3Config,
      })
    ).toThrow(/does not belong to workspace/);
  });
});
