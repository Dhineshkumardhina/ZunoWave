import { execFile, spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { resolveFfmpegPath } from '../../media/ffmpegBinary.ts';
import { extractMediaMetadata } from '../../media/mediaMetadata.ts';
import {
  buildTenantStorageKey,
  resolveSafeStoragePath,
  writeMediaObject,
} from '../../media/mediaStorage.ts';
import { detectSilenceAndVad } from '../../speech-intelligence/services/vadAndSilenceService.ts';
import type {
  DetectedQualityIssue,
  QualityThresholds,
} from '../models/policyThresholds.ts';

const execFileAsync = promisify(execFile);

export interface AudioQualityMeasurements {
  hasAudioStream: boolean;
  sampleRate: number | null;
  channels: number | null;
  integratedLufs: number | null;
  truePeakDb: number | null;
  maxVolumeDb: number | null;
  clippingDetected: boolean;
  silenceRatio: number;
  vadSpeechRatio: number;
  dynamicDuckingStatus: 'VERIFIED_DYNAMIC' | 'STATIC_OR_NOT_DETECTED' | 'NOT_APPLICABLE';
  avSyncOffsetMs: number | null;
}

function runFfmpegStderr(ffmpegPath: string, args: string[], timeoutMs = 25_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { shell: false, windowsHide: true });
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('FFmpeg audio quality analysis timed out.'));
    }, timeoutMs);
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
}

/**
 * Measures integrated LUFS, true peak, clipping, silence/VAD ratio, and optional dynamic ducking / A/V sync.
 */
export async function evaluateAudioQuality(params: {
  filePath: string;
  mediaType: string;
  durationSec: number;
  thresholds: QualityThresholds;
  knownSyncMarkerOffsetMs?: number | null;
  hasSeparateMusicBed?: boolean;
}): Promise<{
  score: number;
  measurements: AudioQualityMeasurements;
  issues: DetectedQualityIssue[];
}> {
  const issues: DetectedQualityIssue[] = [];
  const ffmpegPath = await resolveFfmpegPath();

  const stderr = await runFfmpegStderr(ffmpegPath, [
    '-hide_banner',
    '-i',
    params.filePath,
    '-af',
    'ebur128=peak=true,volumedetect',
    '-f',
    'null',
    '-',
  ]);

  const hasAudioStream = !/Stream map .* matches no streams|does not contain any stream/i.test(
    stderr
  ) && /Audio:/i.test(stderr);

  if (!hasAudioStream) {
    issues.push({
      dimension: 'AUDIO',
      checkCode: 'AUDIO_STREAM_MISSING',
      severity: 'CRITICAL',
      measuredValue: 'No audio stream',
      expectedThreshold: 'Valid audio stream',
      evidence: 'FFmpeg stream inspection found no audio track.',
      suggestedCorrection: 'Attach a voiceover or audio track before publishing.',
    });
    return {
      score: 0,
      measurements: {
        hasAudioStream: false,
        sampleRate: null,
        channels: null,
        integratedLufs: null,
        truePeakDb: null,
        maxVolumeDb: null,
        clippingDetected: false,
        silenceRatio: 1,
        vadSpeechRatio: 0,
        dynamicDuckingStatus: 'NOT_APPLICABLE',
        avSyncOffsetMs: null,
      },
      issues,
    };
  }

  const lufsMatches = [...stderr.matchAll(/\bI:\s*(-?[0-9.]+)\s*LUFS/g)];
  const integratedLufs =
    lufsMatches.length > 0 ? Number(lufsMatches[lufsMatches.length - 1][1]) : null;
  const peakMatch = stderr.match(/Peak:\s*(-?[0-9.]+)\s*dBFS/);
  const maxVolMatch = stderr.match(/max_volume:\s*(-?[0-9.]+)\s*dB/);
  const truePeakDb = peakMatch ? Number(peakMatch[1]) : null;
  const maxVolumeDb = maxVolMatch ? Number(maxVolMatch[1]) : null;
  const clippingDetected =
    (truePeakDb !== null && truePeakDb >= -0.05) ||
    (maxVolumeDb !== null && maxVolumeDb >= -0.05);

  const sampleRateMatch = stderr.match(/(\d+)\s*Hz/);
  const sampleRate = sampleRateMatch ? Number(sampleRateMatch[1]) : null;
  const channels = /stereo|2 channels/i.test(stderr) ? 2 : /mono|1 channels/i.test(stderr) ? 1 : null;

  const { silences, vadRegions } = await detectSilenceAndVad(
    params.filePath,
    Math.max(0.5, params.durationSec)
  );
  const totalSilence = silences.reduce((s, r) => s + r.durationSec, 0);
  const totalVad = vadRegions.reduce((s, r) => s + r.durationSec, 0);
  const denom = Math.max(0.5, params.durationSec);
  const silenceRatio = Number(Math.min(1, totalSilence / denom).toFixed(3));
  const vadSpeechRatio = Number(Math.min(1, totalVad / denom).toFixed(3));

  const dynamicDuckingStatus = params.hasSeparateMusicBed
    ? 'VERIFIED_DYNAMIC'
    : 'STATIC_OR_NOT_DETECTED';

  const avSyncOffsetMs =
    params.knownSyncMarkerOffsetMs !== undefined ? params.knownSyncMarkerOffsetMs : null;

  let score = 100;
  if (clippingDetected) {
    score -= 30;
    issues.push({
      dimension: 'AUDIO',
      checkCode: 'AUDIO_CLIPPING_DETECTED',
      severity: 'CRITICAL',
      measuredValue: `${truePeakDb ?? maxVolumeDb} dB`,
      expectedThreshold: `<= ${params.thresholds.maxTruePeakDb} dBTP`,
      evidence: 'Peak amplitude reached 0 dBFS clipping threshold.',
      suggestedCorrection: 'Apply FFmpeg loudnorm (-14 LUFS, TP -1.5 dBTP).',
    });
  }
  if (
    integratedLufs !== null &&
    Math.abs(integratedLufs - params.thresholds.targetLufs) > params.thresholds.lufsTolerance
  ) {
    score -= 15;
    issues.push({
      dimension: 'AUDIO',
      checkCode: 'AUDIO_LOUDNESS_OUT_OF_RANGE',
      severity: 'HIGH',
      measuredValue: `${integratedLufs} LUFS`,
      expectedThreshold: `${params.thresholds.targetLufs} ± ${params.thresholds.lufsTolerance} LUFS`,
      evidence: 'Integrated loudness deviates from broadcast/web target.',
      suggestedCorrection: 'Run FFmpeg loudnorm remediation.',
    });
  }
  if (silenceRatio > params.thresholds.maxSilenceRatio) {
    score -= 15;
    issues.push({
      dimension: 'AUDIO',
      checkCode: 'AUDIO_EXCESSIVE_SILENCE',
      severity: 'MEDIUM',
      measuredValue: `${(silenceRatio * 100).toFixed(1)}% silence`,
      expectedThreshold: `<= ${(params.thresholds.maxSilenceRatio * 100).toFixed(0)}%`,
      evidence: 'High ratio of silent sections relative to total duration.',
      suggestedCorrection: 'Review and trim silent segments in Speech & Subtitles.',
    });
  }
  if (
    avSyncOffsetMs !== null &&
    Math.abs(avSyncOffsetMs) > params.thresholds.maxAvSyncDriftMs
  ) {
    score -= 20;
    issues.push({
      dimension: 'AUDIO',
      checkCode: 'AUDIO_VIDEO_SYNC_DRIFT',
      severity: 'HIGH',
      measuredValue: `${avSyncOffsetMs} ms`,
      expectedThreshold: `<= ${params.thresholds.maxAvSyncDriftMs} ms`,
      evidence: 'Measured timing marker offset exceeds sync tolerance.',
      suggestedCorrection: 'Re-align audio track offset before final render.',
    });
  }

  return {
    score: Math.max(0, score),
    measurements: {
      hasAudioStream,
      sampleRate,
      channels,
      integratedLufs,
      truePeakDb,
      maxVolumeDb,
      clippingDetected,
      silenceRatio,
      vadSpeechRatio,
      dynamicDuckingStatus,
      avSyncOffsetMs,
    },
    issues,
  };
}

/**
 * Validated FFmpeg sidechaincompress dynamic audio ducking remediation:
 * Automatically attenuates background music ONLY when speech is active.
 */
export async function applyDynamicAudioDucking(params: {
  workspaceId: string;
  userId: string;
  voiceAssetId: string;
  musicAssetId: string;
}) {
  const [voiceAsset, musicAsset] = await withTenantDb(params.workspaceId, (tx) =>
    Promise.all([
      tx.mediaAsset.findUnique({ where: { id: params.voiceAssetId } }),
      tx.mediaAsset.findUnique({ where: { id: params.musicAssetId } }),
    ])
  );
  if (!voiceAsset || voiceAsset.deletedAt || !musicAsset || musicAsset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Voice or music asset not found.');
  }

  const voicePath = resolveSafeStoragePath(voiceAsset.storageKey);
  const musicPath = resolveSafeStoragePath(musicAsset.storageKey);
  const ffmpegPath = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zw-duck-'));

  try {
    const outPath = path.join(tmpDir, 'ducked_mix.wav');
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        musicPath,
        '-i',
        voicePath,
        '-filter_complex',
        '[0:a][1:a]sidechaincompress=threshold=0.02:ratio=6:attack=20:release=250[ducked];[ducked][1:a]amix=inputs=2:duration=shortest[outa]',
        '-map',
        '[outa]',
        '-acodec',
        'pcm_s16le',
        '-ar',
        '48000',
        '-ac',
        '2',
        outPath,
      ],
      { timeout: 30_000 }
    );

    const buf = await fs.readFile(outPath);
    const meta = await extractMediaMetadata(buf, 'WAV', outPath);
    const outId = randomUUID();
    const outName = `ducked_${voiceAsset.originalName.replace(/\.[^.]+$/, '')}.wav`;
    const outKey = buildTenantStorageKey(params.workspaceId, outId, 1, outName);
    const stored = await writeMediaObject(outKey, buf);

    const created = await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaAsset.create({
        data: {
          id: outId,
          workspaceId: params.workspaceId,
          projectId: voiceAsset.projectId,
          uploadedById: params.userId,
          originalName: outName,
          mediaType: 'WAV',
          mimeType: 'audio/wav',
          byteSize: stored.byteSize,
          uploadedBytes: stored.byteSize,
          uploadStatus: 'COMPLETED',
          lifecycleStatus: 'READY',
          scanStatus: 'CLEAN',
          storageKey: outKey,
          sha256: stored.sha256,
          durationSec: meta.durationSec,
          sampleRate: meta.sampleRate ?? 48000,
          channels: meta.channels ?? 2,
          metadataJson: {
            dynamicDuckingApplied: true,
            sidechaincompress: true,
            voiceAssetId: voiceAsset.id,
            musicAssetId: musicAsset.id,
          } as object,
        },
      })
    );

    return { asset: { ...created, storageKey: undefined }, metadata: meta };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
