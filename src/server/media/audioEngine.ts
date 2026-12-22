import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { z } from 'zod';
import { withTenantDb } from '../db/prisma.ts';
import { HttpError } from '../http/errors.ts';
import { probeVideoFile, resolveFfmpegPath } from './ffmpegBinary.ts';
import { extractMediaMetadata } from './mediaMetadata.ts';
import {
  buildTenantStorageKey,
  resolveSafeStoragePath,
  writeMediaObject,
} from './mediaStorage.ts';

const execFileAsync = promisify(execFile);

export const audioEnhanceSchema = z.object({
  assetId: z.string().uuid(),
  musicAssetId: z.string().uuid().optional().nullable(),
  noiseReduction: z.boolean().default(true),
  loudnessNormalization: z.boolean().default(true),
  fadeInSec: z.number().min(0).max(10).default(0.25),
  fadeOutSec: z.number().min(0).max(10).default(0.25),
  voiceVolume: z.number().min(0.1).max(2.0).default(1.0),
  musicVolume: z.number().min(0.05).max(1.0).default(0.25),
});

export type AudioEnhanceInput = z.infer<typeof audioEnhanceSchema>;

export async function extractAudioFromVideo(params: {
  workspaceId: string;
  userId: string;
  videoAssetId: string;
}) {
  const asset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: params.videoAssetId } })
  );
  if (!asset || asset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Source video asset not found.');
  }

  const inputPath = resolveSafeStoragePath(asset.storageKey);
  const probe = await probeVideoFile(inputPath);
  if (!probe.hasAudio) {
    throw new HttpError(400, 'NO_AUDIO_STREAM', 'Source video has no audio stream to extract.');
  }

  const ffmpegPath = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-aext-'));

  try {
    const outPath = path.join(tmpDir, 'extracted.wav');
    await execFileAsync(
      ffmpegPath,
      ['-y', '-i', inputPath, '-vn', '-acodec', 'pcm_s16le', '-ar', '48000', '-ac', '2', outPath],
      { timeout: 30_000 }
    );

    const buf = await fs.readFile(outPath);
    const meta = await extractMediaMetadata(buf, 'WAV', outPath);
    const outId = randomUUID();
    const outName = `audio_${asset.originalName.replace(/\.[^.]+$/, '')}.wav`;
    const outKey = buildTenantStorageKey(params.workspaceId, outId, 1, outName);
    const stored = await writeMediaObject(outKey, buf);

    const created = await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaAsset.create({
        data: {
          id: outId,
          workspaceId: params.workspaceId,
          projectId: asset.projectId,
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
          metadataJson: { extractedFromAssetId: asset.id } as object,
        },
      })
    );

    return { asset: { ...created, storageKey: undefined }, metadata: meta };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export async function enhanceAndMixAudio(params: {
  workspaceId: string;
  userId: string;
  input: AudioEnhanceInput;
}) {
  const opts = audioEnhanceSchema.parse(params.input);
  const voiceAsset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: opts.assetId } })
  );
  if (!voiceAsset || voiceAsset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Audio asset not found.');
  }

  const voicePath = resolveSafeStoragePath(voiceAsset.storageKey);
  const ffmpegPath = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-adsp-'));

  try {
    const outPath = path.join(tmpDir, 'enhanced.wav');
    const voiceMeta = await extractMediaMetadata(await fs.readFile(voicePath), 'WAV', voicePath);
    const dur = Math.max(0.5, voiceMeta.durationSec ?? 2.0);

    const chain: string[] = [`volume=${opts.voiceVolume}`];
    if (opts.noiseReduction) chain.push('afftdn=nf=-25');
    if (opts.loudnessNormalization) chain.push('loudnorm=I=-14:TP=-1.5:LRA=11');
    if (opts.fadeInSec > 0) chain.push(`afade=t=in:st=0:d=${opts.fadeInSec}`);
    if (opts.fadeOutSec > 0 && dur > opts.fadeOutSec) {
      chain.push(`afade=t=out:st=${(dur - opts.fadeOutSec).toFixed(2)}:d=${opts.fadeOutSec}`);
    }

    const args: string[] = ['-y', '-i', voicePath];
    if (opts.musicAssetId) {
      const musicAsset = await withTenantDb(params.workspaceId, (tx) =>
        tx.mediaAsset.findUnique({ where: { id: opts.musicAssetId! } })
      );
      if (!musicAsset || musicAsset.deletedAt) {
        throw new HttpError(404, 'NOT_FOUND', 'Background music asset not found.');
      }
      const musicPath = resolveSafeStoragePath(musicAsset.storageKey);
      args.push('-i', musicPath);
      const filter = `[0:a]${chain.join(',')}[vo];[1:a]volume=${opts.musicVolume}[bed];[vo][bed]amix=inputs=2:duration=first:dropout_transition=2[outa]`;
      args.push('-filter_complex', filter, '-map', '[outa]');
    } else {
      args.push('-af', chain.join(','));
    }

    args.push('-acodec', 'pcm_s16le', '-ar', '48000', '-ac', '2', outPath);
    await execFileAsync(ffmpegPath, args, { timeout: 45_000 });

    const buf = await fs.readFile(outPath);
    const meta = await extractMediaMetadata(buf, 'WAV', outPath);
    const outId = randomUUID();
    const outName = `enhanced_${voiceAsset.originalName.replace(/\.[^.]+$/, '')}.wav`;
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
            enhancedFromAssetId: voiceAsset.id,
            noiseReduction: opts.noiseReduction,
            loudnessNormalization: opts.loudnessNormalization,
          } as object,
        },
      })
    );

    return { asset: { ...created, storageKey: undefined }, metadata: meta };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export async function syncAudioWithVideo(params: {
  workspaceId: string;
  userId: string;
  videoAssetId: string;
  audioAssetId: string;
}) {
  const [videoAsset, audioAsset] = await withTenantDb(params.workspaceId, (tx) =>
    Promise.all([
      tx.mediaAsset.findUnique({ where: { id: params.videoAssetId } }),
      tx.mediaAsset.findUnique({ where: { id: params.audioAssetId } }),
    ])
  );
  if (!videoAsset || videoAsset.deletedAt || !audioAsset || audioAsset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Video or audio asset not found in workspace.');
  }

  const videoPath = resolveSafeStoragePath(videoAsset.storageKey);
  const audioPath = resolveSafeStoragePath(audioAsset.storageKey);
  const ffmpegPath = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-avsync-'));

  try {
    const outPath = path.join(tmpDir, 'synced.mp4');
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        videoPath,
        '-i',
        audioPath,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        outPath,
      ],
      { timeout: 45_000 }
    );

    const outBuf = await fs.readFile(outPath);
    const verified = await probeVideoFile(outPath);
    if (!verified.hasAudio) {
      throw new Error('Audio synchronization verification failed: output lacks audio stream.');
    }

    const outId = randomUUID();
    const outName = `synced_${videoAsset.originalName}`;
    const outKey = buildTenantStorageKey(params.workspaceId, outId, 1, outName);
    const stored = await writeMediaObject(outKey, outBuf);

    const created = await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaAsset.create({
        data: {
          id: outId,
          workspaceId: params.workspaceId,
          projectId: videoAsset.projectId,
          uploadedById: params.userId,
          originalName: outName,
          mediaType: 'MP4',
          mimeType: 'video/mp4',
          byteSize: stored.byteSize,
          uploadedBytes: stored.byteSize,
          uploadStatus: 'COMPLETED',
          lifecycleStatus: 'READY',
          scanStatus: 'CLEAN',
          storageKey: outKey,
          sha256: stored.sha256,
          durationSec: verified.durationSec,
          width: verified.width,
          height: verified.height,
          sampleRate: verified.audioSampleRate,
          channels: verified.audioChannels,
          metadataJson: { syncedAudioAssetId: audioAsset.id } as object,
        },
      })
    );

    return { asset: { ...created, storageKey: undefined }, verified };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
