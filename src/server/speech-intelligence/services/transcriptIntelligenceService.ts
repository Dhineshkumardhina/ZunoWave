import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { extractAudioFromVideo } from '../../media/audioEngine.ts';
import { resolveFfmpegPath } from '../../media/ffmpegBinary.ts';
import { extractMediaMetadata } from '../../media/mediaMetadata.ts';
import { resolveSafeStoragePath } from '../../media/mediaStorage.ts';
import {
  formatSrt,
  formatVtt,
  type SubtitleCue,
  verifySubtitleTiming,
} from '../../media/subtitleEngine.ts';
import { getSttProvider } from '../providers/localSttProviders.ts';
import type {
  SilenceRegion,
  SttProviderKey,
  TranscriptSegment,
} from '../providers/sttProvider.ts';
import { detectFillerWords, detectSilenceAndVad } from './vadAndSilenceService.ts';

const execFileAsync = promisify(execFile);

export async function transcribeWorkspaceMedia(params: {
  workspaceId: string;
  userId: string;
  mediaAssetId: string;
  providerKey: SttProviderKey;
  language?: string;
  enableDiarization?: boolean;
  maxSpeakers?: number;
  transcriptHint?: string;
  allowFallback?: boolean;
}) {
  const startedAt = Date.now();
  const asset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: params.mediaAssetId } })
  );
  if (!asset || asset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Media asset not found in workspace.');
  }

  let audioAssetId = asset.id;
  if (['MP4', 'MOV', 'WEBM'].includes(asset.mediaType)) {
    const extracted = await extractAudioFromVideo({
      workspaceId: params.workspaceId,
      userId: params.userId,
      videoAssetId: asset.id,
    });
    audioAssetId = extracted.asset.id;
  }

  const audioAsset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: audioAssetId } })
  );
  if (!audioAsset) {
    throw new HttpError(404, 'AUDIO_NOT_FOUND', 'Audio asset unavailable for transcription.');
  }

  const storedPath = resolveSafeStoragePath(audioAsset.storageKey);
  const rawBuffer = await fs.readFile(storedPath);
  const meta = await extractMediaMetadata(
    rawBuffer,
    audioAsset.mediaType as 'WAV' | 'MP3' | 'AAC',
    storedPath
  );
  const durationSec = Math.max(0.5, meta.durationSec ?? audioAsset.durationSec ?? 2.0);

  // Convert to 16kHz mono PCM WAV in temp dir when needed for local/whisper/VAD
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-stt-'));
  try {
    const normalizedWav = path.join(tmpDir, 'normalized_16k.wav');
    const ffmpegPath = await resolveFfmpegPath();
    await execFileAsync(
      ffmpegPath,
      ['-y', '-i', storedPath, '-vn', '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', normalizedWav],
      { timeout: 30_000 }
    );
    const wavBuffer = await fs.readFile(normalizedWav);

    const { silences, vadRegions } = await detectSilenceAndVad(normalizedWav, durationSec);

    let provider = getSttProvider(params.providerKey);
    if (!provider.isConfigured()) {
      if (params.allowFallback) {
        const local = getSttProvider('local_stt');
        provider = local.isConfigured()
          ? local
          : getSttProvider('deterministic_fallback');
      } else {
        throw new HttpError(
          503,
          'STT_PROVIDER_NOT_CONFIGURED',
          `Speech recognition provider ${params.providerKey} is not configured.`
        );
      }
    }

    const result = await provider.transcribe({
      audioFilePath: normalizedWav,
      audioBuffer: wavBuffer,
      fileName: 'audio.wav',
      mimeType: 'audio/wav',
      language: params.language ?? 'auto',
      enableDiarization: Boolean(params.enableDiarization),
      maxSpeakers: params.maxSpeakers,
      transcriptHint: params.transcriptHint,
      durationSec,
    });

    const segments: TranscriptSegment[] = result.segments.map((seg) => ({
      id: randomUUID(),
      ...seg,
      fillerWords: detectFillerWords(seg.text, seg.words, seg.startSec, seg.endSec),
    }));

    const wordCount = result.fullText
      ? result.fullText.split(/\s+/).filter(Boolean).length
      : 0;
    const processingMs = Date.now() - startedAt;

    const record = await withTenantDb(params.workspaceId, (tx) =>
      tx.audioTranscript.create({
        data: {
          workspaceId: params.workspaceId,
          mediaAssetId: asset.id,
          projectId: asset.projectId,
          createdById: params.userId,
          language: params.language || result.detectedLanguage,
          detectedLanguage: result.detectedLanguage,
          sttProvider: result.sttProvider,
          executionMode: result.executionMode,
          fullText: result.fullText,
          segmentsJson: segments as unknown as object,
          silencesJson: silences as unknown as object,
          vadRegionsJson: vadRegions as unknown as object,
          wordCount,
          avgConfidence: result.avgConfidence,
          processingMs,
        },
      })
    );

    return record;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export async function updateTranscriptSegments(params: {
  workspaceId: string;
  transcriptId: string;
  segments: Array<{
    id: string;
    text?: string;
    speakerLabel?: string;
    startSec?: number;
    endSec?: number;
  }>;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.audioTranscript.findUnique({
      where: { id: params.transcriptId },
    });
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Transcript not found.');

    const current = (existing.segmentsJson as unknown as TranscriptSegment[]) || [];
    const patchMap = new Map(params.segments.map((s) => [s.id, s]));

    const updatedSegments = current.map((seg) => {
      const patch = patchMap.get(seg.id);
      if (!patch) return seg;
      const nextText = patch.text !== undefined ? patch.text.trim() : seg.text;
      const nextStart = patch.startSec !== undefined ? patch.startSec : seg.startSec;
      const nextEnd =
        patch.endSec !== undefined ? Math.max(nextStart + 0.1, patch.endSec) : seg.endSec;
      return {
        ...seg,
        text: nextText,
        speakerLabel: patch.speakerLabel ?? seg.speakerLabel,
        startSec: nextStart,
        endSec: nextEnd,
        fillerWords: detectFillerWords(nextText, seg.words, nextStart, nextEnd),
      };
    });

    const fullText = updatedSegments.map((s) => s.text).join(' ').trim();
    const wordCount = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;

    return tx.audioTranscript.update({
      where: { id: existing.id },
      data: {
        segmentsJson: updatedSegments as unknown as object,
        fullText,
        wordCount,
      },
    });
  });
}

export function searchTranscriptSegments(
  segments: TranscriptSegment[],
  query: string
) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return segments.filter(
    (s) =>
      s.text.toLowerCase().includes(needle) ||
      s.speakerLabel.toLowerCase().includes(needle)
  );
}

/**
 * Normalizes and corrects subtitle cue timing overlaps and exports SRT/VTT/JSON/TXT.
 */
export function exportTranscriptSubtitles(params: {
  transcript: {
    id: string;
    language: string;
    detectedLanguage: string | null;
    fullText: string;
    segmentsJson: unknown;
  };
  format: 'SRT' | 'VTT' | 'JSON' | 'TXT';
  autoCorrectTiming?: boolean;
}) {
  const segments = (params.transcript.segmentsJson as TranscriptSegment[]) || [];
  const rawCues: SubtitleCue[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg.text.trim()) continue;
    let startSec = Math.max(0, seg.startSec);
    if (params.autoCorrectTiming && rawCues.length > 0) {
      const prevEnd = rawCues[rawCues.length - 1].endSec;
      if (startSec < prevEnd) {
        startSec = Number((prevEnd + 0.02).toFixed(3));
      }
    }
    const endSec = Math.max(startSec + 0.2, seg.endSec);
    rawCues.push({
      index: rawCues.length + 1,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      text: seg.text.slice(0, 280),
    });
  }

  const timing = verifySubtitleTiming(rawCues);
  const lang = params.transcript.detectedLanguage || params.transcript.language || 'en';

  if (params.format === 'SRT') {
    return { format: 'SRT', content: formatSrt(rawCues), cues: rawCues, timing };
  }
  if (params.format === 'VTT') {
    return { format: 'VTT', content: formatVtt(rawCues, lang), cues: rawCues, timing };
  }
  if (params.format === 'TXT') {
    const lines = segments.map(
      (s) => `[${s.startSec.toFixed(2)}s - ${s.endSec.toFixed(2)}s] ${s.speakerLabel}: ${s.text}`
    );
    return { format: 'TXT', content: lines.join('\n'), cues: rawCues, timing };
  }
  return {
    format: 'JSON',
    content: JSON.stringify(
      {
        transcriptId: params.transcript.id,
        language: lang,
        fullText: params.transcript.fullText,
        segments,
      },
      null,
      2
    ),
    cues: rawCues,
    timing,
  };
}

/**
 * Converts explicitly user-approved removal ranges (fillers, silences, or selected segments)
 * into non-destructive keep-range timeline clips for Video Studio / FFmpeg.
 */
export function buildApprovedTimelineEdits(params: {
  totalDurationSec: number;
  segments: TranscriptSegment[];
  silences: SilenceRegion[];
  approvedRemovalRanges: Array<{ startSec: number; endSec: number; reason: string }>;
  userApprovedPolicy: boolean;
}) {
  if (!params.userApprovedPolicy) {
    throw new HttpError(
      403,
      'APPROVAL_REQUIRED',
      'Speech or silence removal requires explicit user approval.'
    );
  }

  const sortedRemovals = [...params.approvedRemovalRanges]
    .filter((r) => r.endSec > r.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  const keepClips: Array<{ startSec: number; endSec: number }> = [];
  let cursor = 0;

  for (const rem of sortedRemovals) {
    const s = Math.max(0, rem.startSec);
    const e = Math.min(params.totalDurationSec, rem.endSec);
    if (s > cursor + 0.08) {
      keepClips.push({
        startSec: Number(cursor.toFixed(3)),
        endSec: Number(s.toFixed(3)),
      });
    }
    cursor = Math.max(cursor, e);
  }

  if (params.totalDurationSec > cursor + 0.08) {
    keepClips.push({
      startSec: Number(cursor.toFixed(3)),
      endSec: Number(params.totalDurationSec.toFixed(3)),
    });
  }

  return {
    preserveOriginalMedia: true,
    removedCount: sortedRemovals.length,
    keepClips,
    suggestedFillers: params.segments.flatMap((s) => s.fillerWords),
    detectedSilences: params.silences,
  };
}
