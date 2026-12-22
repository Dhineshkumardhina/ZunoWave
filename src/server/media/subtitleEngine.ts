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
import {
  buildTenantStorageKey,
  resolveSafeStoragePath,
  writeMediaObject,
} from './mediaStorage.ts';

const execFileAsync = promisify(execFile);

export const subtitleCueSchema = z
  .object({
    index: z.number().int().min(1),
    startSec: z.number().min(0),
    endSec: z.number().min(0.05),
    text: z.string().trim().min(1).max(300),
  })
  .refine((c) => c.endSec > c.startSec, {
    message: 'Subtitle cue endSec must be greater than startSec.',
  });

export type SubtitleCue = z.infer<typeof subtitleCueSchema>;

export const subtitleStyleSchema = z.object({
  fontSize: z.number().int().min(12).max(64).default(22),
  primaryColor: z.string().regex(/^&H[0-9A-Fa-f]{6,8}$/).default('&H00FFFFFF'),
  outlineColor: z.string().regex(/^&H[0-9A-Fa-f]{6,8}$/).default('&H00000000'),
  alignment: z.union([z.literal(2), z.literal(5), z.literal(8)]).default(2),
});

export type SubtitleStyle = z.infer<typeof subtitleStyleSchema>;

function formatTimestamp(sec: number, separator: ',' | '.'): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${separator}${String(ms).padStart(3, '0')}`;
}

export function formatSrt(cues: SubtitleCue[]): string {
  return cues
    .map(
      (c, idx) =>
        `${idx + 1}\n${formatTimestamp(c.startSec, ',')} --> ${formatTimestamp(c.endSec, ',')}\n${c.text}\n`
    )
    .join('\n');
}

export function formatVtt(cues: SubtitleCue[], language = 'en'): string {
  const body = cues
    .map(
      (c) =>
        `${formatTimestamp(c.startSec, '.')} --> ${formatTimestamp(c.endSec, '.')}\n${c.text}\n`
    )
    .join('\n');
  return `WEBVTT\nLanguage: ${language}\n\n${body}`;
}

export function verifySubtitleTiming(
  cues: SubtitleCue[],
  maxDurationSec?: number
): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (c.endSec <= c.startSec) {
      issues.push(`Cue ${c.index} has non-positive duration.`);
    }
    if (i > 0 && c.startSec < cues[i - 1].endSec) {
      issues.push(`Cue ${c.index} overlaps with previous cue ${cues[i - 1].index}.`);
    }
    if (maxDurationSec && c.endSec > maxDurationSec + 0.5) {
      issues.push(`Cue ${c.index} extends past media duration (${maxDurationSec}s).`);
    }
  }
  return { valid: issues.length === 0, issues };
}

export async function generateSubtitlesForAsset(params: {
  workspaceId: string;
  assetId: string;
  language: string;
  transcriptHint?: string;
}) {
  const asset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: params.assetId } })
  );
  if (!asset || asset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Media asset not found in workspace.');
  }

  const duration = Math.max(1.5, asset.durationSec ?? 4.0);
  const rawSentences = (
    params.transcriptHint?.trim() ||
    'ZunoWave keeps you in creative control. Every edit passes deterministic QA.'
  )
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);

  const sliceDur = Number((duration / Math.max(1, rawSentences.length)).toFixed(2));
  const cues: SubtitleCue[] = rawSentences.map((sentence, idx) => {
    const startSec = Number((idx * sliceDur).toFixed(2));
    const endSec = Number(Math.min(duration, (idx + 1) * sliceDur - 0.05).toFixed(2));
    return subtitleCueSchema.parse({
      index: idx + 1,
      startSec,
      endSec: Math.max(startSec + 0.2, endSec),
      text: sentence.slice(0, 280),
    });
  });

  const timing = verifySubtitleTiming(cues, duration);
  return {
    sttEngine: 'script-aligned-fallback' as const,
    language: params.language,
    cues,
    srt: formatSrt(cues),
    vtt: formatVtt(cues, params.language),
    timing,
  };
}

export async function burnInSubtitlesOnVideo(params: {
  workspaceId: string;
  userId: string;
  assetId: string;
  cues: SubtitleCue[];
  style?: Partial<SubtitleStyle>;
}) {
  const style = subtitleStyleSchema.parse(params.style ?? {});
  const timing = verifySubtitleTiming(params.cues);
  if (!timing.valid) {
    throw new HttpError(400, 'INVALID_SUBTITLE_TIMING', timing.issues.join(' '));
  }

  const asset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: params.assetId } })
  );
  if (!asset || asset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Source video asset not found.');
  }

  const inputPath = resolveSafeStoragePath(asset.storageKey);
  const ffmpegPath = await resolveFfmpegPath();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-sub-'));

  try {
    const srtPath = path.join(tmpDir, 'captions.srt');
    const outPath = path.join(tmpDir, 'subtitled.mp4');
    await fs.writeFile(srtPath, formatSrt(params.cues), 'utf8');

    // Escape Windows drive colon and backslashes for FFmpeg subtitles filter
    const escapedSrt = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    const forceStyle = `FontSize=${style.fontSize},PrimaryColour=${style.primaryColor},OutlineColour=${style.outlineColor},Alignment=${style.alignment}`;

    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        inputPath,
        '-vf',
        `subtitles='${escapedSrt}':force_style='${forceStyle}'`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'copy',
        '-threads',
        '2',
        outPath,
      ],
      { timeout: 60_000 }
    );

    const outBuf = await fs.readFile(outPath);
    const verified = await probeVideoFile(outPath);
    const outId = randomUUID();
    const outName = `subtitled_${asset.originalName}`;
    const outKey = buildTenantStorageKey(params.workspaceId, outId, 1, outName);
    const stored = await writeMediaObject(outKey, outBuf);

    const created = await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaAsset.create({
        data: {
          id: outId,
          workspaceId: params.workspaceId,
          projectId: asset.projectId,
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
          metadataJson: { burnedInSubtitles: true, cueCount: params.cues.length } as object,
        },
      })
    );

    return { asset: { ...created, storageKey: undefined }, verified };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
