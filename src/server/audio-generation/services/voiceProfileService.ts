import { createHash } from 'crypto';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { readMediaObject } from '../../media/mediaStorage.ts';
import { getVoiceProvider } from '../providers/localSpeechProvider.ts';
import type { VoiceProviderKey } from '../providers/voiceProvider.ts';

export async function createVoiceProfile(params: {
  workspaceId: string;
  userId: string;
  providerKey: VoiceProviderKey;
  providerVoiceId: string;
  displayName: string;
  locale: string;
  gender?: string;
  styleTag?: string;
  isBrandDefault?: boolean;
  preferences?: Record<string, unknown>;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    if (params.isBrandDefault) {
      await tx.voiceProfile.updateMany({
        where: { isBrandDefault: true, deletedAt: null },
        data: { isBrandDefault: false },
      });
    }

    return tx.voiceProfile.create({
      data: {
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        providerKey: params.providerKey,
        providerVoiceId: params.providerVoiceId,
        displayName: params.displayName,
        locale: params.locale,
        gender: params.gender ?? 'neutral',
        styleTag: params.styleTag ?? null,
        isCloned: false,
        isBrandDefault: Boolean(params.isBrandDefault),
        consentStatus: 'NOT_REQUIRED',
        preferencesJson: (params.preferences ?? {}) as object,
      },
    });
  });
}

export async function cloneVoiceWithExplicitConsent(params: {
  workspaceId: string;
  userId: string;
  providerKey: VoiceProviderKey;
  displayName: string;
  locale: string;
  sampleAssetId: string;
  subjectName: string;
  subjectEmail: string;
  verificationMethod: 'SELF_ATTESTATION' | 'SIGNED_TALENT_RELEASE' | 'VOICE_CAPTCHA';
  consentText: string;
  spokenPhrase?: string;
  allowMockClone?: boolean;
}) {
  const provider = getVoiceProvider(params.providerKey);
  const caps = provider.getCapabilities();
  if (!caps.supportsCloning) {
    throw new HttpError(
      400,
      'CLONING_UNSUPPORTED',
      `Provider ${params.providerKey} does not support voice cloning.`
    );
  }

  const sampleAsset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: params.sampleAssetId } })
  );
  if (!sampleAsset || sampleAsset.deletedAt) {
    throw new HttpError(404, 'SAMPLE_NOT_FOUND', 'Voice sample MediaAsset not found.');
  }
  if (!['WAV', 'MP3', 'AAC'].includes(sampleAsset.mediaType)) {
    throw new HttpError(400, 'INVALID_SAMPLE_TYPE', 'Voice sample must be WAV, MP3, or AAC.');
  }

  const sampleBuffer = await readMediaObject(sampleAsset.storageKey);
  let providerVoiceId: string;

  if (params.providerKey === 'mock' || (!provider.isConfigured() && params.allowMockClone)) {
    providerVoiceId = `mock-clone-${sampleAsset.id.slice(0, 8)}`;
  } else {
    if (!provider.cloneVoice) {
      throw new HttpError(400, 'CLONING_UNSUPPORTED', 'Provider cloneVoice is unavailable.');
    }
    const cloned = await provider.cloneVoice({
      displayName: params.displayName,
      description: `ZunoWave consented voice profile for ${params.subjectName}`,
      sampleAudioBuffer: sampleBuffer,
      sampleFileName: sampleAsset.originalName,
      sampleMimeType: sampleAsset.mimeType,
    });
    providerVoiceId = cloned.providerVoiceId;
  }

  const consentTextHash = createHash('sha256').update(params.consentText).digest('hex');

  return withTenantDb(params.workspaceId, async (tx) => {
    const profile = await tx.voiceProfile.create({
      data: {
        workspaceId: params.workspaceId,
        ownerUserId: params.userId,
        providerKey: params.providerKey,
        providerVoiceId,
        displayName: params.displayName,
        locale: params.locale,
        isCloned: true,
        consentStatus: 'VERIFIED',
        sampleAssetId: sampleAsset.id,
      },
    });

    const consent = await tx.voiceConsentRecord.create({
      data: {
        workspaceId: params.workspaceId,
        voiceProfileId: profile.id,
        subjectName: params.subjectName,
        subjectEmail: params.subjectEmail,
        verificationMethod: params.verificationMethod,
        consentTextHash,
        spokenPhrase: params.spokenPhrase ?? null,
        approvedById: params.userId,
      },
    });

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: 'VOICE_CLONE_CONSENT_GRANTED',
        resourceType: 'VoiceProfile',
        resourceId: profile.id,
        metadata: {
          providerKey: params.providerKey,
          verificationMethod: params.verificationMethod,
          consentId: consent.id,
        },
      },
    });

    return { profile, consent };
  });
}

export async function revokeVoiceConsent(params: {
  workspaceId: string;
  userId: string;
  voiceProfileId: string;
  reason: string;
}) {
  const existing = await withTenantDb(params.workspaceId, (tx) =>
    tx.voiceProfile.findUnique({ where: { id: params.voiceProfileId } })
  );
  if (!existing || existing.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Voice profile not found.');
  }

  // Best-effort remote deletion of cloned voice ID
  const provider = getVoiceProvider(existing.providerKey as VoiceProviderKey);
  if (existing.isCloned && provider?.deleteClonedVoice) {
    await provider.deleteClonedVoice(existing.providerVoiceId).catch(() => undefined);
  }

  return withTenantDb(params.workspaceId, async (tx) => {
    const updated = await tx.voiceProfile.update({
      where: { id: existing.id },
      data: {
        consentStatus: 'REVOKED',
        deletedAt: new Date(),
      },
    });

    await tx.voiceConsentRecord.updateMany({
      where: { voiceProfileId: existing.id, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokedById: params.userId,
        revokeReason: params.reason,
      },
    });

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: 'VOICE_CONSENT_REVOKED',
        resourceType: 'VoiceProfile',
        resourceId: existing.id,
        metadata: { reason: params.reason },
      },
    });

    return updated;
  });
}

export async function assertVoiceProfileAuthorized(params: {
  workspaceId: string;
  voiceProfileId: string;
}) {
  const profile = await withTenantDb(params.workspaceId, async (tx) => {
    const vp = await tx.voiceProfile.findUnique({
      where: { id: params.voiceProfileId },
    });
    if (!vp || vp.deletedAt) {
      throw new HttpError(404, 'VOICE_PROFILE_NOT_FOUND', 'Voice profile not found.');
    }
    if (vp.isCloned) {
      if (vp.consentStatus !== 'VERIFIED') {
        throw new HttpError(
          403,
          'CONSENT_REVOKED',
          'Cloned voice synthesis blocked: explicit voice-owner consent is missing or revoked.'
        );
      }
      const activeConsent = await tx.voiceConsentRecord.findFirst({
        where: { voiceProfileId: vp.id, revokedAt: null },
      });
      if (!activeConsent) {
        throw new HttpError(
          403,
          'CONSENT_REVOKED',
          'Cloned voice synthesis blocked: no active unrevoked consent record.'
        );
      }
    }
    return vp;
  });
  return profile;
}
