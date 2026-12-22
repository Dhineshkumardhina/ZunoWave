import { execFile, spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { withTenantDb } from '../db/prisma.ts';
import { HttpError } from '../http/errors.ts';
import { probeVideoFile, resolveFfmpegPath } from './ffmpegBinary.ts';
import {
  buildRenderArgs,
  buildThumbnailArgs,
  type VideoRenderRequest,
  videoRenderRequestSchema,
} from './ffmpegCommandBuilder.ts';
import {
  buildTenantStorageKey,
  resolveSafeStoragePath,
  writeMediaObject,
} from './mediaStorage.ts';

const execFileAsync = promisify(execFile);

export async function probeAndThumbnailAsset(params: {
  workspaceId: string;
  userId: string;
  assetId: string;
}) {
  const asset = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: params.assetId } })
  );
  if (!asset || asset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Media asset not found in workspace.');
  }

  const inputPath = resolveSafeStoragePath(asset.storageKey);
  const probe = await probeVideoFile(inputPath);
  const ffmpegPath = await resolveFfmpegPath();

  // Generate real PNG thumbnail via FFmpeg
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-thumb-'));
  let thumbnailAssetId: string | null = null;
  try {
    const thumbFile = path.join(tmpDir, 'thumb.png');
    const thumbTs = probe.durationSec > 1 ? 0.5 : 0;
    await execFileAsync(ffmpegPath, buildThumbnailArgs(inputPath, thumbFile, thumbTs), {
      timeout: 15_000,
    });
    const thumbBuf = await fs.readFile(thumbFile);
    if (thumbBuf.length > 0) {
      const thumbId = randomUUID();
      const thumbKey = buildTenantStorageKey(
        params.workspaceId,
        thumbId,
        1,
        `thumb_${asset.originalName}.png`
      );
      const stored = await writeMediaObject(thumbKey, thumbBuf);
      await withTenantDb(params.workspaceId, (tx) =>
        tx.mediaAsset.create({
          data: {
            id: thumbId,
            workspaceId: params.workspaceId,
            projectId: asset.projectId,
            uploadedById: params.userId,
            originalName: `thumb_${asset.originalName}.png`,
            mediaType: 'PNG',
            mimeType: 'image/png',
            byteSize: stored.byteSize,
            uploadedBytes: stored.byteSize,
            uploadStatus: 'COMPLETED',
            lifecycleStatus: 'READY',
            scanStatus: 'CLEAN',
            storageKey: thumbKey,
            sha256: stored.sha256,
            width: 640,
          },
        })
      );
      thumbnailAssetId = thumbId;
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.update({
      where: { id: asset.id },
      data: {
        durationSec: probe.durationSec,
        width: probe.width,
        height: probe.height,
        sampleRate: probe.audioSampleRate,
        channels: probe.audioChannels,
        metadataJson: {
          fps: probe.fps,
          hasAudio: probe.hasAudio,
          videoCodec: probe.videoCodec,
          thumbnailAssetId,
        } as object,
      },
    })
  );

  return { probe, thumbnailAssetId };
}

export async function detectAssetScenesAndSilences(workspaceId: string, assetId: string) {
  const asset = await withTenantDb(workspaceId, (tx) =>
    tx.mediaAsset.findUnique({ where: { id: assetId } })
  );
  if (!asset || asset.deletedAt) {
    throw new HttpError(404, 'NOT_FOUND', 'Media asset not found in workspace.');
  }
  const inputPath = resolveSafeStoragePath(asset.storageKey);
  const ffmpegPath = await resolveFfmpegPath();
  const scriptPath = path.resolve(
    process.cwd(),
    'src',
    'server',
    'media',
    'python',
    'scene_detector.py'
  );

  const { stdout } = await execFileAsync('python', [scriptPath, ffmpegPath, inputPath], {
    timeout: 30_000,
  });
  return JSON.parse(stdout) as {
    sceneBoundariesSec: number[];
    silentIntervals: Array<{ startSec: number; endSec: number | null }>;
  };
}

export async function createVideoRenderJob(params: {
  workspaceId: string;
  userId: string;
  input: VideoRenderRequest;
}) {
  const spec = videoRenderRequestSchema.parse(params.input);

  return withTenantDb(params.workspaceId, async (tx) => {
    if (spec.idempotencyKey) {
      const existing = await tx.videoRenderJob.findFirst({
        where: { idempotencyKey: spec.idempotencyKey },
      });
      if (existing) return existing;
    }

    // Verify all referenced clips belong to this workspace
    for (const clip of spec.clips) {
      const asset = await tx.mediaAsset.findFirst({
        where: { id: clip.assetId, deletedAt: null },
        select: { id: true },
      });
      if (!asset) {
        throw new HttpError(404, 'NOT_FOUND', `Source clip ${clip.assetId} not found in workspace.`);
      }
    }

    return tx.videoRenderJob.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: spec.projectId ?? null,
        createdById: params.userId,
        idempotencyKey: spec.idempotencyKey ?? null,
        status: 'QUEUED',
        aspectRatio: spec.aspectRatio,
        resolution: spec.resolution,
        fps: spec.fps,
        codec: spec.codec,
        specJson: spec as object,
        progressPct: 0,
      },
    });
  });
}

export async function executeVideoRenderJob(workspaceId: string, userId: string, jobId: string) {
  const job = await withTenantDb(workspaceId, (tx) =>
    tx.videoRenderJob.findUnique({ where: { id: jobId } })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Render job not found.');
  if (job.status === 'CANCELLED') {
    throw new HttpError(409, 'CONFLICT', 'Cancelled render job cannot be executed.');
  }

  const spec = videoRenderRequestSchema.parse(job.specJson);
  const ffmpegPath = await resolveFfmpegPath();

  await withTenantDb(workspaceId, (tx) =>
    tx.videoRenderJob.update({
      where: { id: jobId },
      data: {
        status: 'PROCESSING',
        progressPct: 5,
        attempts: { increment: 1 },
        startedAt: job.startedAt ?? new Date(),
        errorMessage: null,
      },
    })
  );

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-render-'));
  try {
    const resolvedInputs: Array<{
      filePath: string;
      startSec: number;
      endSec: number;
      hasAudio: boolean;
      transition: 'none' | 'fade';
    }> = [];

    let expectedTotalSec = 0;
    for (const clip of spec.clips) {
      const asset = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.findFirst({ where: { id: clip.assetId, deletedAt: null } })
      );
      if (!asset) {
        throw new HttpError(404, 'NOT_FOUND', `Source clip ${clip.assetId} missing.`);
      }
      const filePath = resolveSafeStoragePath(asset.storageKey);
      const probed = await probeVideoFile(filePath);
      const clampedEnd = Math.min(clip.endSec, probed.durationSec || clip.endSec);
      const dur = Math.max(0.1, clampedEnd - clip.startSec);
      expectedTotalSec += dur;

      resolvedInputs.push({
        filePath,
        startSec: clip.startSec,
        endSec: clampedEnd,
        hasAudio: probed.hasAudio,
        transition: clip.transition,
      });
    }

    const outPath = path.join(tmpDir, 'render_output.mp4');
    const { args, targetWidth, targetHeight } = buildRenderArgs({
      inputs: resolvedInputs,
      outputPath: outPath,
      aspectRatio: spec.aspectRatio,
      resolution: spec.resolution,
      fps: spec.fps,
      codec: spec.codec,
    });

    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegPath, args, { shell: false, windowsHide: true });
      let stderrBuf = '';
      let lastPct = 5;

      const cancelPoller = setInterval(async () => {
        try {
          const latest = await withTenantDb(workspaceId, (tx) =>
            tx.videoRenderJob.findUnique({ where: { id: jobId }, select: { status: true } })
          );
          if (latest?.status === 'CANCELLED') {
            child.kill('SIGTERM');
          }
        } catch {
          // ignore poll errors
        }
      }, 400);

      const timeoutTimer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('FFmpeg render timed out.'));
      }, 120_000);

      child.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        const m = text.match(/out_time_ms=(\d+)/);
        if (m && expectedTotalSec > 0) {
          const outSec = Number(m[1]) / 1_000_000;
          const pct = Math.min(95, Math.max(10, Math.round((outSec / expectedTotalSec) * 100)));
          if (pct - lastPct >= 10) {
            lastPct = pct;
            void withTenantDb(workspaceId, (tx) =>
              tx.videoRenderJob.update({ where: { id: jobId }, data: { progressPct: pct } })
            );
          }
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-4000);
      });

      child.on('error', (err) => {
        clearInterval(cancelPoller);
        clearTimeout(timeoutTimer);
        reject(err);
      });

      child.on('close', (code) => {
        clearInterval(cancelPoller);
        clearTimeout(timeoutTimer);
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`FFmpeg exited with code ${code}: ${stderrBuf.slice(-400)}`));
        }
      });
    });

    // Verify rendered output file with real probe before marking COMPLETED!
    const outBuffer = await fs.readFile(outPath);
    if (outBuffer.length === 0) {
      throw new Error('Rendered video output file is empty.');
    }
    const verifiedProbe = await probeVideoFile(outPath);
    if (verifiedProbe.width !== targetWidth || verifiedProbe.height !== targetHeight) {
      throw new Error(
        `Rendered dimensions ${verifiedProbe.width}x${verifiedProbe.height} do not match target ${targetWidth}x${targetHeight}.`
      );
    }

    // Store rendered output as a new MediaAsset (preserving original uploaded assets)
    const outputAssetId = randomUUID();
    const outName = `render_${spec.aspectRatio.replace(':', 'x')}_${spec.resolution}.mp4`;
    const outKey = buildTenantStorageKey(workspaceId, outputAssetId, 1, outName);
    const storedOut = await writeMediaObject(outKey, outBuffer);

    // Generate thumbnail of the rendered output
    const thumbFile = path.join(tmpDir, 'render_thumb.png');
    await execFileAsync(ffmpegPath, buildThumbnailArgs(outPath, thumbFile, 0.2), {
      timeout: 10_000,
    });
    const thumbBuf = await fs.readFile(thumbFile);
    const thumbnailAssetId = randomUUID();
    const thumbKey = buildTenantStorageKey(workspaceId, thumbnailAssetId, 1, `${outName}.png`);
    const storedThumb = await writeMediaObject(thumbKey, thumbBuf);

    const outputMetadata = {
      verified: true,
      durationSec: verifiedProbe.durationSec,
      width: verifiedProbe.width,
      height: verifiedProbe.height,
      fps: verifiedProbe.fps,
      hasAudio: verifiedProbe.hasAudio,
      videoCodec: verifiedProbe.videoCodec,
      byteSize: storedOut.byteSize,
    };

    return withTenantDb(workspaceId, async (tx) => {
      await tx.mediaAsset.create({
        data: {
          id: outputAssetId,
          workspaceId,
          projectId: job.projectId,
          uploadedById: userId,
          originalName: outName,
          mediaType: 'MP4',
          mimeType: 'video/mp4',
          byteSize: storedOut.byteSize,
          uploadedBytes: storedOut.byteSize,
          uploadStatus: 'COMPLETED',
          lifecycleStatus: 'READY',
          scanStatus: 'CLEAN',
          storageKey: outKey,
          sha256: storedOut.sha256,
          durationSec: verifiedProbe.durationSec,
          width: verifiedProbe.width,
          height: verifiedProbe.height,
          metadataJson: outputMetadata as object,
        },
      });

      await tx.mediaAsset.create({
        data: {
          id: thumbnailAssetId,
          workspaceId,
          projectId: job.projectId,
          uploadedById: userId,
          originalName: `${outName}.png`,
          mediaType: 'PNG',
          mimeType: 'image/png',
          byteSize: storedThumb.byteSize,
          uploadedBytes: storedThumb.byteSize,
          uploadStatus: 'COMPLETED',
          lifecycleStatus: 'READY',
          scanStatus: 'CLEAN',
          storageKey: thumbKey,
          sha256: storedThumb.sha256,
          width: 640,
        },
      });

      return tx.videoRenderJob.update({
        where: { id: jobId },
        data: {
          status: 'COMPLETED',
          progressPct: 100,
          outputAssetId,
          thumbnailAssetId,
          outputMetadata: outputMetadata as object,
          completedAt: new Date(),
        },
      });
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Video render failed';
    await withTenantDb(workspaceId, (tx) =>
      tx.videoRenderJob.update({
        where: { id: jobId },
        data: {
          status: 'FAILED',
          errorMessage: msg,
          completedAt: new Date(),
        },
      })
    );
    throw err;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export async function cancelVideoRenderJob(workspaceId: string, jobId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const job = await tx.videoRenderJob.findUnique({ where: { id: jobId } });
    if (!job) throw new HttpError(404, 'NOT_FOUND', 'Render job not found.');
    return tx.videoRenderJob.update({
      where: { id: jobId },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
  });
}

export async function recoverVideoRenderJob(workspaceId: string, userId: string, jobId: string) {
  const job = await withTenantDb(workspaceId, (tx) =>
    tx.videoRenderJob.findUnique({ where: { id: jobId } })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Render job not found.');
  if (job.attempts >= job.maxAttempts) {
    throw new HttpError(409, 'MAX_ATTEMPTS_EXCEEDED', 'Render job exceeded maximum retry attempts.');
  }
  return executeVideoRenderJob(workspaceId, userId, jobId);
}
