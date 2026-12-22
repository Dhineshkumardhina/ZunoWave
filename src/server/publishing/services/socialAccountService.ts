import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { getSocialAdapter } from '../adapters/platformAdapters.ts';
import type {
  DiscoveredSocialAccount,
  SocialAccountAdapter,
  SocialPlatformKey,
} from '../adapters/socialProvider.ts';
import {
  consumeOAuthState,
  createOAuthState,
  decryptToken,
  encryptToken,
  generatePkcePair,
  withTokenRefreshLock,
} from '../security/tokenVault.ts';

export async function initiateSocialOAuth(params: {
  workspaceId: string;
  userId: string;
  platform: SocialPlatformKey;
  redirectUri: string;
  adapterOverride?: SocialAccountAdapter;
}) {
  const adapter = params.adapterOverride ?? getSocialAdapter(params.platform);
  const stateRecord = await createOAuthState({
    workspaceId: params.workspaceId,
    userId: params.userId,
    platform: params.platform,
    redirectUri: params.redirectUri,
  });

  const { codeChallenge } = generatePkcePair();
  // Re-compute challenge from stateRecord.codeVerifier so verifier & challenge match
  const { createHash } = await import('crypto');
  const challenge = createHash('sha256')
    .update(stateRecord.codeVerifier)
    .digest('base64url');
  void codeChallenge;

  const authorizationUrl = adapter.buildAuthorizationUrl({
    state: stateRecord.state,
    codeChallenge: challenge,
    redirectUri: stateRecord.redirectUri,
  });

  await withTenantDb(params.workspaceId, (tx) =>
    tx.publishingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: 'OAUTH_INITIATED',
        metadataJson: { platform: params.platform },
      },
    })
  );

  return {
    authorizationUrl,
    state: stateRecord.state,
    expiresAt: new Date(stateRecord.expiresAt).toISOString(),
  };
}

export async function completeSocialOAuthCallback(params: {
  workspaceId: string;
  userId: string;
  platform: SocialPlatformKey;
  state: string;
  code: string;
  selectedAccount?: DiscoveredSocialAccount;
  adapterOverride?: SocialAccountAdapter;
}) {
  const stateRecord = await consumeOAuthState({
    state: params.state,
    workspaceId: params.workspaceId,
    userId: params.userId,
    platform: params.platform,
  });

  const adapter = params.adapterOverride ?? getSocialAdapter(params.platform);
  const tokens = await adapter.exchangeCode({
    code: params.code,
    codeVerifier: stateRecord.codeVerifier,
    redirectUri: stateRecord.redirectUri,
  });

  const discovered = await adapter.discoverAccounts(tokens.accessToken);
  const account = params.selectedAccount ?? discovered[0];
  if (!account) {
    throw new HttpError(
      400,
      'NO_ELIGIBLE_ACCOUNT',
      `No eligible ${params.platform} account/page/channel was discovered for this OAuth grant.`
    );
  }

  const encAccess = encryptToken(tokens.accessToken);
  const encRefresh = tokens.refreshToken ? encryptToken(tokens.refreshToken) : null;
  const accessExpiresAt = tokens.expiresInSec
    ? new Date(Date.now() + tokens.expiresInSec * 1000)
    : null;
  const capSpec = adapter.getCapabilitySpec();

  const connection = await withTenantDb(params.workspaceId, async (tx) => {
    const socialAccount = await tx.socialAccount.upsert({
      where: {
        workspaceId_platform_externalAccountId: {
          workspaceId: params.workspaceId,
          platform: params.platform,
          externalAccountId: account.externalAccountId,
        },
      },
      update: {
        accountHandle: account.accountHandle,
        displayName: account.displayName,
        accountType: account.accountType,
        avatarUrl: account.avatarUrl ?? null,
      },
      create: {
        workspaceId: params.workspaceId,
        platform: params.platform,
        externalAccountId: account.externalAccountId,
        accountHandle: account.accountHandle,
        displayName: account.displayName,
        accountType: account.accountType,
        avatarUrl: account.avatarUrl ?? null,
      },
    });

    const existingConn = await tx.socialAccountConnection.findFirst({
      where: { socialAccountId: socialAccount.id },
    });

    const conn = existingConn
      ? await tx.socialAccountConnection.update({
          where: { id: existingConn.id },
          data: {
            connectedById: params.userId,
            status: 'ACTIVE',
            grantedScopes: tokens.grantedScopes as object,
            lastVerifiedAt: new Date(),
            revokedAt: null,
            lastError: null,
          },
        })
      : await tx.socialAccountConnection.create({
          data: {
            workspaceId: params.workspaceId,
            socialAccountId: socialAccount.id,
            connectedById: params.userId,
            status: 'ACTIVE',
            grantedScopes: tokens.grantedScopes as object,
            lastVerifiedAt: new Date(),
          },
        });

    await tx.socialAccountCredential.upsert({
      where: { connectionId: conn.id },
      update: {
        encryptedAccessToken: encAccess.ciphertext,
        ivHex: encAccess.ivHex,
        authTagHex: encAccess.authTagHex,
        encryptedRefreshToken: encRefresh?.ciphertext ?? null,
        refreshIvHex: encRefresh?.ivHex ?? null,
        refreshAuthTagHex: encRefresh?.authTagHex ?? null,
        keyVersion: encAccess.keyVersion,
        accessExpiresAt,
      },
      create: {
        workspaceId: params.workspaceId,
        connectionId: conn.id,
        encryptedAccessToken: encAccess.ciphertext,
        ivHex: encAccess.ivHex,
        authTagHex: encAccess.authTagHex,
        encryptedRefreshToken: encRefresh?.ciphertext ?? null,
        refreshIvHex: encRefresh?.ivHex ?? null,
        refreshAuthTagHex: encRefresh?.authTagHex ?? null,
        keyVersion: encAccess.keyVersion,
        accessExpiresAt,
      },
    });

    await tx.platformCapability.upsert({
      where: { connectionId: conn.id },
      update: {
        supportsVideo: capSpec.supportsVideo,
        supportsImage: capSpec.supportsImage,
        supportsText: capSpec.supportsText,
        supportsNativeSchedule: capSpec.supportsNativeSchedule,
        supportsDelete: capSpec.supportsDelete,
        maxDurationSec: capSpec.maxDurationSec,
        maxFileSizeMb: capSpec.maxFileSizeMb,
        refreshedAt: new Date(),
      },
      create: {
        workspaceId: params.workspaceId,
        connectionId: conn.id,
        supportsVideo: capSpec.supportsVideo,
        supportsImage: capSpec.supportsImage,
        supportsText: capSpec.supportsText,
        supportsNativeSchedule: capSpec.supportsNativeSchedule,
        supportsDelete: capSpec.supportsDelete,
        maxDurationSec: capSpec.maxDurationSec,
        maxFileSizeMb: capSpec.maxFileSizeMb,
      },
    });

    await tx.publishingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        connectionId: conn.id,
        eventType: 'SOCIAL_ACCOUNT_CONNECTED',
        metadataJson: {
          platform: params.platform,
          externalAccountId: account.externalAccountId,
          grantedScopes: tokens.grantedScopes,
        },
      },
    });

    return tx.socialAccountConnection.findUniqueOrThrow({
      where: { id: conn.id },
      include: { socialAccount: true, capability: true },
    });
  });

  return { connection, discoveredCount: discovered.length };
}

export async function refreshSocialConnection(params: {
  workspaceId: string;
  userId: string;
  connectionId: string;
  adapterOverride?: SocialAccountAdapter;
}) {
  return withTokenRefreshLock(params.connectionId, async () => {
    const conn = await withTenantDb(params.workspaceId, (tx) =>
      tx.socialAccountConnection.findUnique({
        where: { id: params.connectionId },
        include: { socialAccount: true, credential: true },
      })
    );
    if (!conn || !conn.credential) {
      throw new HttpError(404, 'NOT_FOUND', 'Social connection or credentials not found.');
    }
    if (conn.status === 'REVOKED') {
      throw new HttpError(403, 'CONNECTION_REVOKED', 'Revoked connections must be reconnected via OAuth.');
    }
    if (!conn.credential.encryptedRefreshToken || !conn.credential.refreshIvHex || !conn.credential.refreshAuthTagHex) {
      throw new HttpError(400, 'NO_REFRESH_TOKEN', 'Connection has no refresh token.');
    }

    const plainRefresh = decryptToken({
      ciphertext: conn.credential.encryptedRefreshToken,
      ivHex: conn.credential.refreshIvHex,
      authTagHex: conn.credential.refreshAuthTagHex,
      keyVersion: conn.credential.keyVersion,
    });

    const adapter =
      params.adapterOverride ?? getSocialAdapter(conn.socialAccount.platform as SocialPlatformKey);

    try {
      const next = await adapter.refreshToken(plainRefresh);
      const encAccess = encryptToken(next.accessToken);
      const encRefresh = next.refreshToken ? encryptToken(next.refreshToken) : null;
      const accessExpiresAt = next.expiresInSec
        ? new Date(Date.now() + next.expiresInSec * 1000)
        : null;

      return withTenantDb(params.workspaceId, async (tx) => {
        await tx.socialAccountCredential.update({
          where: { connectionId: conn.id },
          data: {
            encryptedAccessToken: encAccess.ciphertext,
            ivHex: encAccess.ivHex,
            authTagHex: encAccess.authTagHex,
            ...(encRefresh
              ? {
                  encryptedRefreshToken: encRefresh.ciphertext,
                  refreshIvHex: encRefresh.ivHex,
                  refreshAuthTagHex: encRefresh.authTagHex,
                }
              : {}),
            accessExpiresAt,
          },
        });
        const updated = await tx.socialAccountConnection.update({
          where: { id: conn.id },
          data: { status: 'ACTIVE', lastVerifiedAt: new Date(), lastError: null },
          include: { socialAccount: true, capability: true },
        });
        await tx.publishingAuditEvent.create({
          data: {
            workspaceId: params.workspaceId,
            actorUserId: params.userId,
            connectionId: conn.id,
            eventType: 'SOCIAL_TOKEN_REFRESHED',
            metadataJson: { platform: conn.socialAccount.platform },
          },
        });
        return updated;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Refresh failed';
      await withTenantDb(params.workspaceId, async (tx) => {
        await tx.socialAccountConnection.update({
          where: { id: conn.id },
          data: { status: 'EXPIRED', lastError: msg.slice(0, 280) },
        });
        await tx.publishingAuditEvent.create({
          data: {
            workspaceId: params.workspaceId,
            actorUserId: params.userId,
            connectionId: conn.id,
            eventType: 'SOCIAL_TOKEN_REFRESH_FAILED',
            metadataJson: { reason: msg.slice(0, 200) },
          },
        });
      });
      throw err;
    }
  });
}

export async function disconnectSocialConnection(params: {
  workspaceId: string;
  userId: string;
  connectionId: string;
  adapterOverride?: SocialAccountAdapter;
}) {
  const conn = await withTenantDb(params.workspaceId, (tx) =>
    tx.socialAccountConnection.findUnique({
      where: { id: params.connectionId },
      include: { socialAccount: true, credential: true },
    })
  );
  if (!conn) throw new HttpError(404, 'NOT_FOUND', 'Social connection not found.');

  if (conn.credential) {
    try {
      const accessToken = decryptToken({
        ciphertext: conn.credential.encryptedAccessToken,
        ivHex: conn.credential.ivHex,
        authTagHex: conn.credential.authTagHex,
        keyVersion: conn.credential.keyVersion,
      });
      const adapter =
        params.adapterOverride ?? getSocialAdapter(conn.socialAccount.platform as SocialPlatformKey);
      await adapter.revokeToken(accessToken);
    } catch {
      // Best-effort remote revocation; always delete local credentials
    }
  }

  return withTenantDb(params.workspaceId, async (tx) => {
    await tx.socialAccountCredential.deleteMany({ where: { connectionId: conn.id } });
    const updated = await tx.socialAccountConnection.update({
      where: { id: conn.id },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
      },
      include: { socialAccount: true },
    });
    await tx.publishingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        connectionId: conn.id,
        eventType: 'SOCIAL_ACCOUNT_DISCONNECTED',
        metadataJson: { platform: conn.socialAccount.platform },
      },
    });
    return updated;
  });
}

export async function checkSocialConnectionHealth(params: {
  workspaceId: string;
  connectionId: string;
}) {
  const conn = await withTenantDb(params.workspaceId, (tx) =>
    tx.socialAccountConnection.findUnique({
      where: { id: params.connectionId },
      include: { socialAccount: true, credential: true, capability: true },
    })
  );
  if (!conn) throw new HttpError(404, 'NOT_FOUND', 'Social connection not found.');

  const adapter = getSocialAdapter(conn.socialAccount.platform as SocialPlatformKey);
  const spec = adapter.getCapabilitySpec();
  const granted = (conn.grantedScopes as string[]) || [];
  const missingScopes = spec.requiredScopes.filter((s) => !granted.includes(s));
  const isExpired = Boolean(
    conn.credential?.accessExpiresAt && conn.credential.accessExpiresAt.getTime() < Date.now()
  );

  return {
    connectionId: conn.id,
    platform: conn.socialAccount.platform,
    status: conn.status,
    healthy: conn.status === 'ACTIVE' && !isExpired && missingScopes.length === 0,
    isExpired,
    missingScopes,
    accessExpiresAt: conn.credential?.accessExpiresAt ?? null,
    capability: conn.capability,
  };
}
