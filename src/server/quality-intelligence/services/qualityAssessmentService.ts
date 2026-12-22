import { createHash } from 'crypto';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { enhanceAndMixAudio } from '../../media/audioEngine.ts';
import { resolveSafeStoragePath } from '../../media/mediaStorage.ts';
import type { SubtitleCue } from '../../media/subtitleEngine.ts';
import {
  applyDynamicAudioDucking,
  evaluateAudioQuality,
} from '../evaluators/audioQualityEvaluator.ts';
import {
  evaluateMultilingualVariantQuality,
  evaluateSubtitleQuality,
} from '../evaluators/subtitleAndMultilingualEvaluator.ts';
import { evaluateVideoQuality } from '../evaluators/videoQualityEvaluator.ts';
import {
  type DetectedQualityIssue,
  mergePolicyThresholds,
  type QualityThresholds,
} from '../models/policyThresholds.ts';

const activeAssessmentControllers = new Map<string, AbortController>();

export async function createOrUpdateQualityPolicy(params: {
  workspaceId: string;
  userId: string;
  name: string;
  projectType: string;
  targetPlatform: string;
  thresholds: Partial<QualityThresholds>;
  isDefault?: boolean;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    if (params.isDefault) {
      await tx.qualityPolicy.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });
    }
    return tx.qualityPolicy.create({
      data: {
        workspaceId: params.workspaceId,
        name: params.name,
        projectType: params.projectType,
        targetPlatform: params.targetPlatform,
        thresholdsJson: mergePolicyThresholds(params.thresholds) as unknown as object,
        isDefault: Boolean(params.isDefault),
        createdById: params.userId,
      },
    });
  });
}

export async function createMediaQualityAssessment(params: {
  workspaceId: string;
  userId: string;
  mediaAssetId: string;
  languageVariantId?: string | null;
  policyId?: string | null;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const asset = await tx.mediaAsset.findUnique({ where: { id: params.mediaAssetId } });
    if (!asset || asset.deletedAt) {
      throw new HttpError(404, 'NOT_FOUND', 'Media asset not found.');
    }

    const hash = createHash('sha256')
      .update(`${asset.id}:${asset.sha256 || asset.byteSize}:${params.languageVariantId || ''}`)
      .digest('hex');

    return tx.mediaQualityAssessment.create({
      data: {
        workspaceId: params.workspaceId,
        mediaAssetId: asset.id,
        languageVariantId: params.languageVariantId ?? null,
        policyId: params.policyId ?? null,
        createdById: params.userId,
        status: 'QUEUED',
        progressPct: 0,
        contentSnapshotHash: hash,
      },
    });
  });
}

export async function executeMediaQualityAssessment(params: {
  workspaceId: string;
  assessmentId: string;
  cues?: SubtitleCue[];
  knownSyncMarkerOffsetMs?: number | null;
  hasSeparateMusicBed?: boolean;
}) {
  const assessment = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaQualityAssessment.findUnique({ where: { id: params.assessmentId } })
  );
  if (!assessment) throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');
  if (assessment.status === 'CANCELLED') {
    throw new HttpError(409, 'ASSESSMENT_CANCELLED', 'Assessment was cancelled.');
  }

  const asset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: assessment.mediaAssetId } })
  );
  if (!asset || asset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Media asset not found.');
  }

  let thresholds = mergePolicyThresholds();
  if (assessment.policyId) {
    const policy = await withTenantDb(params.workspaceId, (tx) =>
      tx.qualityPolicy.findUnique({ where: { id: assessment.policyId! } })
    );
    if (policy) {
      thresholds = mergePolicyThresholds(policy.thresholdsJson as Partial<QualityThresholds>);
    }
  }

  const controller = new AbortController();
  activeAssessmentControllers.set(assessment.id, controller);

  await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaQualityAssessment.update({
      where: { id: assessment.id },
      data: {
        status: 'PROCESSING',
        progressPct: 15,
        attempts: { increment: 1 },
        startedAt: new Date(),
      },
    })
  );

  try {
    const filePath = resolveSafeStoragePath(asset.storageKey);
    const allIssues: DetectedQualityIssue[] = [];
    const measurements: Record<string, unknown> = {};
    const dimensionScores: number[] = [];

    const isVideo = ['MP4', 'MOV', 'WEBM'].includes(asset.mediaType);
    const isAudio = ['WAV', 'MP3', 'AAC'].includes(asset.mediaType);

    let durationSec = asset.durationSec ?? 2.0;

    if (isVideo) {
      const videoRes = await evaluateVideoQuality({
        filePath,
        byteSize: asset.byteSize,
        thresholds,
        signal: controller.signal,
      });
      measurements.video = videoRes.measurements;
      dimensionScores.push(videoRes.score);
      allIssues.push(...videoRes.issues);
      if (videoRes.measurements.durationSec > 0) {
        durationSec = videoRes.measurements.durationSec;
      }
    }

    await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaQualityAssessment.update({
        where: { id: assessment.id },
        data: { progressPct: 55 },
      })
    );

    if (isVideo || isAudio) {
      const audioRes = await evaluateAudioQuality({
        filePath,
        mediaType: asset.mediaType,
        durationSec,
        thresholds,
        knownSyncMarkerOffsetMs: params.knownSyncMarkerOffsetMs,
        hasSeparateMusicBed: params.hasSeparateMusicBed,
      });
      measurements.audio = audioRes.measurements;
      dimensionScores.push(audioRes.score);
      allIssues.push(...audioRes.issues);
    }

    if (params.cues) {
      const subRes = evaluateSubtitleQuality({
        cues: params.cues,
        durationSec,
        thresholds,
      });
      measurements.subtitles = subRes.readability;
      dimensionScores.push(subRes.score);
      allIssues.push(...subRes.issues);
    }

    if (assessment.languageVariantId) {
      const variant = await withTenantDb(params.workspaceId, (tx) =>
        tx.languageVariant.findUnique({ where: { id: assessment.languageVariantId! } })
      );
      if (variant) {
        const glossary = await withTenantDb(params.workspaceId, (tx) =>
          tx.translationGlossaryTerm.findMany({
            where: { targetLocale: variant.languageCode, doNotTranslate: true },
          })
        );
        const mlRes = evaluateMultilingualVariantQuality({
          languageCode: variant.languageCode,
          translatedSegments:
            (variant.translatedSegments as Array<{
              sourceText: string;
              translatedText: string;
            }>) || [],
          glossaryDoNotTranslateTerms: glossary.map((g) => g.sourceTerm),
          nativeSpeakerReviewed: variant.nativeSpeakerReviewed,
          subtitleSrt: variant.subtitleSrt,
        });
        measurements.multilingual = { languageCode: variant.languageCode, score: mlRes.score };
        dimensionScores.push(mlRes.score);
        allIssues.push(...mlRes.issues);
      }
    }

    const overallScore =
      dimensionScores.length > 0
        ? Number(
            (dimensionScores.reduce((a, b) => a + b, 0) / dimensionScores.length).toFixed(2)
          )
        : 0;
    const hasCritical = allIssues.some((i) => i.severity === 'CRITICAL');
    const gateStatus = hasCritical ? 'BLOCKED' : overallScore >= 80 ? 'PASSED' : 'WARNING';

    return withTenantDb(params.workspaceId, async (tx) => {
      if (allIssues.length > 0) {
        await tx.qualityIssue.createMany({
          data: allIssues.map((iss) => ({
            workspaceId: params.workspaceId,
            assessmentId: assessment.id,
            assetId: asset.id,
            dimension: iss.dimension,
            checkCode: iss.checkCode,
            severity: iss.severity,
            measuredValue: iss.measuredValue,
            expectedThreshold: iss.expectedThreshold,
            timestampRange: iss.timestampRange ?? null,
            evidence: iss.evidence,
            suggestedCorrection: iss.suggestedCorrection,
          })),
        });
      }

      const updated = await tx.mediaQualityAssessment.update({
        where: { id: assessment.id },
        data: {
          status: 'SUCCEEDED',
          progressPct: 100,
          overallScore,
          gateStatus,
          measurementsJson: measurements as object,
          completedAt: new Date(),
        },
        include: { issues: true },
      });

      return updated;
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Quality assessment failed.';
    await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaQualityAssessment.update({
        where: { id: assessment.id },
        data: { status: 'FAILED', errorMessage: msg.slice(0, 500) },
      })
    );
    throw err;
  } finally {
    activeAssessmentControllers.delete(assessment.id);
  }
}

export async function cancelMediaQualityAssessment(workspaceId: string, assessmentId: string) {
  const controller = activeAssessmentControllers.get(assessmentId);
  if (controller) controller.abort();

  return withTenantDb(workspaceId, async (tx) => {
    const existing = await tx.mediaQualityAssessment.findUnique({ where: { id: assessmentId } });
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Assessment not found.');
    return tx.mediaQualityAssessment.update({
      where: { id: existing.id },
      data: { status: 'CANCELLED' },
    });
  });
}

export async function remediateMediaQualityIssue(params: {
  workspaceId: string;
  userId: string;
  action: 'NORMALIZE_AUDIO' | 'DYNAMIC_DUCKING';
  assetId: string;
  musicAssetId?: string | null;
}) {
  if (params.action === 'DYNAMIC_DUCKING') {
    if (!params.musicAssetId) {
      throw new HttpError(400, 'MUSIC_ASSET_REQUIRED', 'musicAssetId is required for dynamic ducking.');
    }
    return applyDynamicAudioDucking({
      workspaceId: params.workspaceId,
      userId: params.userId,
      voiceAssetId: params.assetId,
      musicAssetId: params.musicAssetId,
    });
  }

  return enhanceAndMixAudio({
    workspaceId: params.workspaceId,
    userId: params.userId,
    input: {
      assetId: params.assetId,
      musicAssetId: params.musicAssetId ?? null,
      noiseReduction: true,
      loudnessNormalization: true,
      fadeInSec: 0.15,
      fadeOutSec: 0.15,
      voiceVolume: 1.0,
      musicVolume: 0.2,
    },
  });
}
