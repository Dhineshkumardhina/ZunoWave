import { execFile, spawn } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import {
  BASE_PROVIDER_CAPABILITIES,
  estimateTtsCostUsd,
} from '../../audio-generation/models/voiceCatalog.ts';
import { getVoiceProvider } from '../../audio-generation/providers/localSpeechProvider.ts';
import type { VoiceProviderKey } from '../../audio-generation/providers/voiceProvider.ts';
import { assembleAndStoreGeneratedAudio } from '../../audio-generation/services/audioAssemblyService.ts';
import { applyPronunciationRules } from '../../audio-generation/services/scriptSegmentation.ts';
import { assertVoiceProfileAuthorized } from '../../audio-generation/services/voiceProfileService.ts';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { syncAudioWithVideo } from '../../media/audioEngine.ts';
import { resolveFfmpegPath } from '../../media/ffmpegBinary.ts';
import { extractMediaMetadata } from '../../media/mediaMetadata.ts';
import { resolveSafeStoragePath } from '../../media/mediaStorage.ts';
import {
  formatSrt,
  formatVtt,
  type SubtitleCue,
  verifySubtitleTiming,
} from '../../media/subtitleEngine.ts';
import type { LocalizedSegment } from './translationService.ts';

const execFileAsync = promisify(execFile);

/**
 * Builds a bounded FFmpeg atempo filter chain (clamped between 0.75x and 1.45x
 * to preserve speech intelligibility without unnatural pitch/formant artifacts).
 */
export function buildControlledAtempoFilter(
  actualDurSec: number,
  targetDurSec: number
): { filter: string | null; appliedTempo: number } {
  if (actualDurSec <= 0.1 || targetDurSec <= 0.1) {
    return { filter: null, appliedTempo: 1.0 };
  }
  const rawRatio = actualDurSec / targetDurSec;
  if (Math.abs(rawRatio - 1.0) < 0.08) {
    return { filter: null, appliedTempo: 1.0 };
  }
  const clamped = Number(Math.min(1.45, Math.max(0.75, rawRatio)).toFixed(3));
  return { filter: `atempo=${clamped}`, appliedTempo: clamped };
}

/**
 * Runs FFmpeg volumedetect to check for audio clipping (max_volume >= 0.0 dB).
 */
export async function detectAudioClipping(audioPath: string): Promise<{
  maxVolumeDb: number | null;
  meanVolumeDb: number | null;
  clippingDetected: boolean;
}> {
  const ffmpegPath = await resolveFfmpegPath();
  const stderr = await new Promise<string>((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      ['-hide_banner', '-i', audioPath, '-af', 'volumedetect', '-f', 'null', '-'],
      { shell: false, windowsHide: true }
    );
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('FFmpeg volumedetect timed out.'));
    }, 15_000);
    child.stderr.on('data', (d) => {
      out += d.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
  });

  const maxMatch = stderr.match(/max_volume:\s*(-?[0-9.]+)\s*dB/);
  const meanMatch = stderr.match(/mean_volume:\s*(-?[0-9.]+)\s*dB/);
  const maxVolumeDb = maxMatch ? Number(maxMatch[1]) : null;
  const meanVolumeDb = meanMatch ? Number(meanMatch[1]) : null;

  return {
    maxVolumeDb,
    meanVolumeDb,
    clippingDetected: maxVolumeDb !== null && maxVolumeDb >= -0.05,
  };
}

export async function executeLanguageVariantDubbing(params: {
  workspaceId: string;
  userId: string;
  variantId: string;
  providerKey: VoiceProviderKey;
  defaultVoiceId: string;
  speakerVoiceMap?: Record<string, { voiceProfileId?: string; providerVoiceId?: string }>;
  backgroundMusicAssetId?: string | null;
  authorizeCost?: boolean;
  allowFallback?: boolean;
  renderVideo?: boolean;
}) {
  const variant = await withTenantDb(params.workspaceId, (tx) =>
    tx.languageVariant.findUnique({ where: { id: params.variantId } })
  );
  if (!variant) {
    throw new HttpError(404, 'VARIANT_NOT_FOUND', 'Language variant not found.');
  }
  if (variant.translationStatus !== 'APPROVED') {
    throw new HttpError(
      400,
      'TRANSLATION_APPROVAL_REQUIRED',
      'Translation must be reviewed and approved before dubbing execution.'
    );
  }

  const segments = (variant.translatedSegments as unknown as LocalizedSegment[]) || [];
  if (segments.length === 0) {
    throw new HttpError(400, 'EMPTY_SEGMENTS', 'Language variant has no segments to dub.');
  }

  const totalChars = segments.reduce((s, seg) => s + seg.translatedText.length, 0);
  const estimatedCostUsd = estimateTtsCostUsd(params.providerKey, totalChars);
  const providerCaps = BASE_PROVIDER_CAPABILITIES[params.providerKey];
  const isAuthorized = !providerCaps.isPaid || Boolean(params.authorizeCost || variant.costAuthorized);

  const job = await withTenantDb(params.workspaceId, (tx) =>
    tx.dubbingJob.create({
      data: {
        workspaceId: params.workspaceId,
        languageVariantId: variant.id,
        createdById: params.userId,
        status: isAuthorized ? 'PROCESSING' : 'AWAITING_AUTHORIZATION',
        currentStage: isAuthorized ? 'VOICE_SYNTHESIS' : 'COST_AUTHORIZATION',
        progressPct: isAuthorized ? 15 : 0,
        estimatedCostUsd,
        costAuthorized: isAuthorized,
        startedAt: isAuthorized ? new Date() : null,
      },
    })
  );

  if (!isAuthorized) {
    throw new HttpError(
      402,
      'COST_AUTHORIZATION_REQUIRED',
      `Dubbing estimated at $${estimatedCostUsd.toFixed(4)} USD requires explicit cost authorization.`
    );
  }

  let provider = getVoiceProvider(params.providerKey);
  if (!provider.isConfigured()) {
    if (params.allowFallback) {
      const local = getVoiceProvider('local_tts');
      provider = local.isConfigured() ? local : getVoiceProvider('mock');
    } else {
      await withTenantDb(params.workspaceId, (tx) =>
        tx.dubbingJob.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            errorMessage: `Provider ${params.providerKey} is not configured.`,
          },
        })
      );
      throw new HttpError(
        503,
        'PROVIDER_NOT_CONFIGURED',
        `Voice provider ${params.providerKey} is not configured.`
      );
    }
  }

  const rules = await withTenantDb(params.workspaceId, (tx) =>
    tx.pronunciationRule.findMany({ where: { locale: variant.languageCode } })
  );

  const ffmpegPath = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-dub-'));

  try {
    const alignedBuffers: Buffer[] = [];
    const subtitleCues: SubtitleCue[] = [];
    let cursorSec = 0;
    let totalDriftSec = 0;
    let missingSpeechCount = 0;
    let executionMode: 'live-provider' | 'local-model' | 'deterministic-mock' =
      'deterministic-mock';

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!seg.translatedText.trim()) {
        missingSpeechCount++;
        continue;
      }

      // Resolve speaker-to-voice mapping + consent check if using a VoiceProfile
      let voiceId = params.defaultVoiceId;
      const mapped = params.speakerVoiceMap?.[seg.speakerLabel];
      if (mapped?.voiceProfileId) {
        const profile = await assertVoiceProfileAuthorized({
          workspaceId: params.workspaceId,
          voiceProfileId: mapped.voiceProfileId,
        });
        voiceId = profile.providerVoiceId;
      } else if (mapped?.providerVoiceId) {
        voiceId = mapped.providerVoiceId;
      } else if (variant.voiceProfileId) {
        const profile = await assertVoiceProfileAuthorized({
          workspaceId: params.workspaceId,
          voiceProfileId: variant.voiceProfileId,
        });
        voiceId = profile.providerVoiceId;
      }

      const prepared = applyPronunciationRules({
        text: seg.translatedText,
        locale: variant.languageCode,
        rules,
        supportsSsml: BASE_PROVIDER_CAPABILITIES[provider.providerKey].supportsSsml,
        useSsml: false,
      });

      const synth = await provider.synthesizeSegment({
        providerVoiceId: voiceId,
        modelKey: BASE_PROVIDER_CAPABILITIES[provider.providerKey].defaultModelKey,
        text: prepared.text,
        isSsml: prepared.ssmlApplied,
        locale: variant.languageCode,
        outputFormat: 'WAV',
        speed: 1.0,
        pitch: 0,
      });
      executionMode = synth.executionMode;

      const rawSegPath = path.join(tmpDir, `seg_raw_${i}.wav`);
      await fs.writeFile(rawSegPath, synth.audioBuffer);
      const segMeta = await extractMediaMetadata(synth.audioBuffer, 'WAV', rawSegPath);
      const actualDur = segMeta.durationSec ?? 1.5;
      const targetDur = Math.max(0.4, seg.endSec - seg.startSec);

      const { filter } = buildControlledAtempoFilter(actualDur, targetDur);
      let finalSegPath = rawSegPath;
      if (filter) {
        const stretchedPath = path.join(tmpDir, `seg_stretched_${i}.wav`);
        await execFileAsync(
          ffmpegPath,
          ['-y', '-i', rawSegPath, '-af', filter, '-ar', '44100', '-ac', '1', stretchedPath],
          { timeout: 15_000 }
        );
        finalSegPath = stretchedPath;
      }

      const finalBuf = await fs.readFile(finalSegPath);
      const finalMeta = await extractMediaMetadata(finalBuf, 'WAV', finalSegPath);
      const alignedDur = finalMeta.durationSec ?? actualDur;
      totalDriftSec += Math.abs(alignedDur - targetDur);

      alignedBuffers.push(finalBuf);

      const cueStart = Number(cursorSec.toFixed(3));
      const cueEnd = Number((cueStart + Math.max(0.25, alignedDur)).toFixed(3));
      subtitleCues.push({
        index: subtitleCues.length + 1,
        startSec: cueStart,
        endSec: cueEnd,
        text: seg.translatedText.slice(0, 280),
      });
      cursorSec = cueEnd + 0.02;
    }

    // Optional background audio preservation / mixing
    const assembled = await assembleAndStoreGeneratedAudio({
      workspaceId: params.workspaceId,
      userId: params.userId,
      projectId: variant.projectId,
      segments: alignedBuffers,
      format: 'WAV',
      fileNamePrefix: `dub_${variant.languageCode}`,
      metadata: {
        dubbedVariantId: variant.id,
        languageCode: variant.languageCode,
        executionMode,
        lipSyncSupported: false,
      },
    });

    const assembledPath = path.join(tmpDir, 'assembled_check.wav');
    const assembledRecord = await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaAsset.findUnique({ where: { id: assembled.asset.id } })
    );
    if (assembledRecord) {
      const safePath = resolveSafeStoragePath(assembledRecord.storageKey);
      await fs.copyFile(safePath, assembledPath);
    }

    // If background music stem provided, mix it at -14dB under the dubbed dialogue
    let finalAudioAssetId = assembled.asset.id;
    if (params.backgroundMusicAssetId) {
      const bgAsset = await withTenantDb(params.workspaceId, (tx) =>
        tx.mediaAsset.findUnique({ where: { id: params.backgroundMusicAssetId! } })
      );
      if (bgAsset && !bgAsset.deletedAt) {
        const bgPath = resolveSafeStoragePath(bgAsset.storageKey);
        const mixedPath = path.join(tmpDir, 'dub_mixed.wav');
        await execFileAsync(
          ffmpegPath,
          [
            '-y',
            '-i',
            assembledPath,
            '-i',
            bgPath,
            '-filter_complex',
            '[0:a]volume=1.0[vo];[1:a]volume=0.22[bg];[vo][bg]amix=inputs=2:duration=first[outa]',
            '-map',
            '[outa]',
            '-acodec',
            'pcm_s16le',
            '-ar',
            '44100',
            '-ac',
            '1',
            mixedPath,
          ],
          { timeout: 30_000 }
        );
        const mixedBuf = await fs.readFile(mixedPath);
        const mixedStored = await assembleAndStoreGeneratedAudio({
          workspaceId: params.workspaceId,
          userId: params.userId,
          projectId: variant.projectId,
          segments: [mixedBuf],
          format: 'WAV',
          fileNamePrefix: `dub_mix_${variant.languageCode}`,
          metadata: {
            dubbedVariantId: variant.id,
            backgroundMusicPreserved: true,
            executionMode,
          },
        });
        finalAudioAssetId = mixedStored.asset.id;
        await fs.copyFile(mixedPath, assembledPath);
      }
    }

    const clipping = await detectAudioClipping(assembledPath);
    const subtitleTiming = verifySubtitleTiming(subtitleCues);
    const subtitleSrt = formatSrt(subtitleCues);
    const subtitleVtt = formatVtt(subtitleCues, variant.languageCode);

    // Optional video rendering reusing original video asset without duplicating source video
    let renderedVideoAssetId: string | null = null;
    let videoSyncVerified = false;
    if (params.renderVideo && variant.sourceVideoAssetId) {
      const synced = await syncAudioWithVideo({
        workspaceId: params.workspaceId,
        userId: params.userId,
        videoAssetId: variant.sourceVideoAssetId,
        audioAssetId: finalAudioAssetId,
      });
      renderedVideoAssetId = synced.asset.id;
      videoSyncVerified = synced.verified.hasAudio;
    }

    const qualityReport = {
      executionMode,
      avgSegmentTimingDriftSec: Number(
        (totalDriftSec / Math.max(1, subtitleCues.length)).toFixed(3)
      ),
      missingSpeechSegments: missingSpeechCount,
      clippingDetected: clipping.clippingDetected,
      maxVolumeDb: clipping.maxVolumeDb,
      meanVolumeDb: clipping.meanVolumeDb,
      subtitleTimingValid: subtitleTiming.valid,
      videoSyncVerified,
      lipSyncIncluded: false,
      nativeSpeakerReviewRequired: true,
    };

    const actualCostUsd = executionMode === 'live-provider' ? estimatedCostUsd : 0;

    const updatedVariant = await withTenantDb(params.workspaceId, async (tx) => {
      await tx.dubbingJob.update({
        where: { id: job.id },
        data: {
          status: 'SUCCEEDED',
          currentStage: 'QUALITY_ASSESSMENT',
          progressPct: 100,
          actualCostUsd,
          completedAt: new Date(),
        },
      });

      return tx.languageVariant.update({
        where: { id: variant.id },
        data: {
          generatedAudioAssetId: finalAudioAssetId,
          subtitleSrt,
          subtitleVtt,
          renderedVideoAssetId,
          actualCostUsd,
          costAuthorized: true,
          qualityReportJson: qualityReport as object,
        },
      });
    });

    return {
      variant: updatedVariant,
      qualityReport,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Dubbing execution failed.';
    await withTenantDb(params.workspaceId, (tx) =>
      tx.dubbingJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', errorMessage: msg.slice(0, 500) },
      })
    );
    throw err;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
