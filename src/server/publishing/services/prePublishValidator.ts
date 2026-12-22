import { createHash } from 'crypto';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import {
  type PlatformKey,
  validateAgainstPlatformSpec,
} from '../../platform-brand/platformSpecs.ts';
import { getSocialAdapter } from '../adapters/platformAdapters.ts';
import type { SocialPlatformKey } from '../adapters/socialProvider.ts';

export function computeVariantSnapshotHash(variant: {
  id: string;
  platform: string;
  title: string;
  description: string;
  localizedScript: string;
  sourceAssetId: string | null;
  aspectRatio: string;
  durationSec: number;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: variant.id,
        platform: variant.platform,
        title: variant.title,
        description: variant.description,
        localizedScript: variant.localizedScript,
        sourceAssetId: variant.sourceAssetId,
        aspectRatio: variant.aspectRatio,
        durationSec: variant.durationSec,
      })
    )
    .digest('hex');
}

export async function runPrePublishValidation(params: {
  workspaceId: string;
  platformVariantId: string;
  connectionId: string;
  authorizationId?: string | null;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const variant = await tx.platformVariant.findUnique({
      where: { id: params.platformVariantId },
    });
    if (!variant) {
      throw new HttpError(404, 'VARIANT_NOT_FOUND', 'Platform variant not found.');
    }
    if (variant.approvalStatus !== 'APPROVED') {
      throw new HttpError(
        409,
        'VARIANT_NOT_APPROVED',
        'Platform variant must be human-approved before publishing.'
      );
    }

    const specCheck = validateAgainstPlatformSpec({
      platform: variant.platform as PlatformKey,
      aspectRatio: variant.aspectRatio,
      durationSec: variant.durationSec,
      title: variant.title,
      description: variant.description,
    });
    if (!specCheck.mandatoryCompliant) {
      throw new HttpError(
        400,
        'PLATFORM_COMPATIBILITY_FAILED',
        specCheck.mandatoryFailures.join(' ')
      );
    }

    const conn = await tx.socialAccountConnection.findUnique({
      where: { id: params.connectionId },
      include: { socialAccount: true, credential: true },
    });
    if (!conn || !conn.credential) {
      throw new HttpError(404, 'CONNECTION_NOT_FOUND', 'Connected social account not found.');
    }
    if (conn.status !== 'ACTIVE') {
      throw new HttpError(
        401,
        'REQUIRES_REAUTHORIZATION',
        `Social connection status is ${conn.status}; reauthorization required.`
      );
    }

    const adapter = getSocialAdapter(conn.socialAccount.platform as SocialPlatformKey);
    const granted = (conn.grantedScopes as string[]) || [];
    const missingScopes = adapter
      .getCapabilitySpec()
      .requiredScopes.filter((s) => !granted.includes(s));
    if (missingScopes.length > 0) {
      throw new HttpError(
        403,
        'MISSING_OAUTH_SCOPES',
        `Missing required OAuth scopes: ${missingScopes.join(', ')}`
      );
    }

    // MediaAsset integrity + latest Quality Assessment check
    if (variant.sourceAssetId) {
      const asset = await tx.mediaAsset.findUnique({
        where: { id: variant.sourceAssetId },
      });
      if (!asset || asset.deletedAt || asset.lifecycleStatus !== 'READY' || asset.scanStatus !== 'CLEAN') {
        throw new HttpError(
          400,
          'MEDIA_ASSET_NOT_READY',
          'Attached media asset failed integrity or security scan checks.'
        );
      }
      const latestQa = await tx.mediaQualityAssessment.findFirst({
        where: { mediaAssetId: asset.id },
        orderBy: { createdAt: 'desc' },
      });
      if (latestQa && latestQa.gateStatus === 'BLOCKED') {
        throw new HttpError(
          409,
          'QUALITY_GATE_BLOCKED',
          'Media quality assessment is BLOCKED; resolve critical issues before publishing.'
        );
      }
    }

    // Language variant native-speaker review + voice consent check
    if (variant.languageVariantId) {
      const langVar = await tx.languageVariant.findUnique({
        where: { id: variant.languageVariantId },
      });
      if (langVar && !langVar.nativeSpeakerReviewed) {
        throw new HttpError(
          409,
          'NATIVE_REVIEW_REQUIRED',
          `Localized variant (${langVar.languageCode}) requires native-speaker review before publishing.`
        );
      }
      if (langVar?.voiceProfileId) {
        const vp = await tx.voiceProfile.findUnique({ where: { id: langVar.voiceProfileId } });
        if (vp && vp.isCloned && vp.consentStatus !== 'VERIFIED') {
          throw new HttpError(
            403,
            'VOICE_CONSENT_REVOKED',
            'Voice-owner consent has been revoked for this audio.'
          );
        }
      }
    }

    // Stale-approval & explicit authorization verification
    const currentHash = computeVariantSnapshotHash(variant);
    if (!params.authorizationId) {
      throw new HttpError(
        403,
        'PUBLISHING_AUTHORIZATION_REQUIRED',
        'Explicit human publishing authorization is required.'
      );
    }
    const auth = await tx.publishingAuthorization.findUnique({
      where: { id: params.authorizationId },
    });
    if (!auth || auth.revokedAt) {
      throw new HttpError(
        403,
        'PUBLISHING_AUTHORIZATION_REVOKED',
        'Publishing authorization is missing or revoked.'
      );
    }
    if (auth.contentSnapshotHash !== currentHash) {
      throw new HttpError(
        409,
        'STALE_APPROVAL_REJECTED',
        'Content or metadata changed after authorization; re-approval is required.'
      );
    }

    return { variant, conn, currentHash, auth };
  });
}
