import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { syncAudioWithVideo } from '../../media/audioEngine.ts';
import { resolveFfmpegPath } from '../../media/ffmpegBinary.ts';
import { detectMediaSignature } from '../../media/magicBytes.ts';
import { extractMediaMetadata } from '../../media/mediaMetadata.ts';
import { buildTenantStorageKey, writeMediaObject } from '../../media/mediaStorage.ts';
import type { AudioOutputFormat } from '../providers/voiceProvider.ts';

const execFileAsync = promisify(execFile);

/**
 * Concatenates one or more synthesized audio segment buffers using FFmpeg,
 * validates the resulting binary signature, extracts metadata, and persists it as a MediaAsset.
 */
export async function assembleAndStoreGeneratedAudio(params: {
  workspaceId: string;
  userId: string;
  projectId?: string | null;
  segments: Buffer[];
  format: AudioOutputFormat;
  fileNamePrefix: string;
  metadata: Record<string, unknown>;
  signal?: AbortSignal;
}) {
  if (params.segments.length === 0) {
    throw new HttpError(500, 'EMPTY_AUDIO_SEGMENTS', 'No audio segments were generated.');
  }

  const ffmpegPath = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-ttsasm-'));
  const ext = params.format === 'WAV' ? 'wav' : 'mp3';
  const mimeType = params.format === 'WAV' ? 'audio/wav' : 'audio/mpeg';

  try {
    let finalBuffer: Buffer;
    const outPath = path.join(tmpDir, `assembled.${ext}`);

    if (params.segments.length === 1) {
      await fs.writeFile(outPath, params.segments[0]);
      finalBuffer = params.segments[0];
    } else {
      const listLines: string[] = [];
      for (let i = 0; i < params.segments.length; i++) {
        const segPath = path.join(tmpDir, `seg_${i}.${ext}`);
        await fs.writeFile(segPath, params.segments[i]);
        listLines.push(`file '${segPath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
      }
      const listPath = path.join(tmpDir, 'concat.txt');
      await fs.writeFile(listPath, listLines.join('\n'), 'utf8');

      const args = [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listPath,
        '-ar',
        '44100',
        '-ac',
        '1',
        ...(params.format === 'MP3'
          ? ['-codec:a', 'libmp3lame', '-b:a', '128k']
          : ['-codec:a', 'pcm_s16le']),
        outPath,
      ];
      await execFileAsync(ffmpegPath, args, { timeout: 45_000, signal: params.signal });
      finalBuffer = await fs.readFile(outPath);
    }

    const sig = detectMediaSignature(finalBuffer);
    if (sig.mediaType !== params.format) {
      throw new HttpError(
        502,
        'INVALID_GENERATED_AUDIO',
        `Generated audio signature (${sig.mediaType}) does not match expected format (${params.format}).`
      );
    }

    const meta = await extractMediaMetadata(finalBuffer, params.format, outPath);
    const assetId = randomUUID();
    const safePrefix = params.fileNamePrefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    const originalName = `${safePrefix}_${assetId.slice(0, 8)}.${ext}`;
    const storageKey = buildTenantStorageKey(params.workspaceId, assetId, 1, originalName);
    const stored = await writeMediaObject(storageKey, finalBuffer);

    const created = await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaAsset.create({
        data: {
          id: assetId,
          workspaceId: params.workspaceId,
          projectId: params.projectId ?? null,
          uploadedById: params.userId,
          originalName,
          mediaType: params.format,
          mimeType,
          byteSize: stored.byteSize,
          uploadedBytes: stored.byteSize,
          uploadStatus: 'COMPLETED',
          lifecycleStatus: 'READY',
          scanStatus: 'CLEAN',
          storageKey,
          sha256: stored.sha256,
          durationSec: meta.durationSec,
          sampleRate: meta.sampleRate ?? 44100,
          channels: meta.channels ?? 1,
          metadataJson: {
            aiGenerated: true,
            syntheticVoiceDisclosure: !params.metadata.syntheticTestTone,
            ...params.metadata,
          } as object,
        },
      })
    );

    return {
      asset: { ...created, storageKey: undefined },
      metadata: meta,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Attaches a generated voiceover MediaAsset to an existing video asset in the workspace.
 */
export async function integrateVoiceoverIntoVideo(params: {
  workspaceId: string;
  userId: string;
  videoAssetId: string;
  voiceoverAssetId: string;
}) {
  return syncAudioWithVideo({
    workspaceId: params.workspaceId,
    userId: params.userId,
    videoAssetId: params.videoAssetId,
    audioAssetId: params.voiceoverAssetId,
  });
}
