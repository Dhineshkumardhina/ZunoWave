import { execFile, spawn } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { probeVideoFile, resolveFfmpegPath } from '../../media/ffmpegBinary.ts';
import type {
  DetectedQualityIssue,
  QualityThresholds,
} from '../models/policyThresholds.ts';

const execFileAsync = promisify(execFile);

const SUPPORTED_CODECS = new Set(['h264', 'hevc', 'h265', 'vp9', 'av1', 'mpeg4']);

export interface VideoQualityMeasurements {
  integrityOk: boolean;
  fullDecodeOk: boolean;
  decodeErrorCount: number;
  width: number;
  height: number;
  aspectRatio: string;
  fps: number;
  durationSec: number;
  codec: string | null;
  bitsPerPixel: number | null;
  blackDurationSec: number;
  blackFrameRatio: number;
  frozenDurationSec: number;
  sceneDiscontinuityCount: number;
  avgBlurScore: number | null;
  avgLuma: number | null;
}

function runFfmpegStderr(ffmpegPath: string, args: string[], timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { shell: false, windowsHide: true });
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('FFmpeg video quality analysis timed out.'));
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

export async function evaluateVideoQuality(params: {
  filePath: string;
  byteSize: number;
  thresholds: QualityThresholds;
  signal?: AbortSignal;
}): Promise<{
  score: number;
  measurements: VideoQualityMeasurements;
  issues: DetectedQualityIssue[];
}> {
  const issues: DetectedQualityIssue[] = [];
  const ffmpegPath = await resolveFfmpegPath();

  let probe;
  try {
    probe = await probeVideoFile(params.filePath);
  } catch (err) {
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_FILE_INTEGRITY',
      severity: 'CRITICAL',
      measuredValue: 'CORRUPTED_OR_UNREADABLE',
      expectedThreshold: 'Valid video stream',
      evidence: err instanceof Error ? err.message : 'Probe failed',
      suggestedCorrection: 'Re-encode or re-upload a valid MP4/MOV/WEBM file.',
    });
    return {
      score: 0,
      measurements: {
        integrityOk: false,
        fullDecodeOk: false,
        decodeErrorCount: 1,
        width: 0,
        height: 0,
        aspectRatio: '0:0',
        fps: 0,
        durationSec: 0,
        codec: null,
        bitsPerPixel: null,
        blackDurationSec: 0,
        blackFrameRatio: 0,
        frozenDurationSec: 0,
        sceneDiscontinuityCount: 0,
        avgBlurScore: null,
        avgLuma: null,
      },
      issues,
    };
  }

  // Full decode + blackdetect + freezedetect + scdet in one pass
  const stderr = await runFfmpegStderr(ffmpegPath, [
    '-hide_banner',
    '-i',
    params.filePath,
    '-vf',
    'blackdetect=d=0.3:pix_th=0.10,freezedetect=n=0.003:d=0.8,scdet=t=12',
    '-f',
    'null',
    '-',
  ]);

  const decodeErrorMatches = stderr.match(/(?:Invalid data found|Error while decoding|corrupt)/gi) ?? [];
  const decodeErrorCount = decodeErrorMatches.length;
  const fullDecodeOk = decodeErrorCount === 0;

  let blackDurationSec = 0;
  for (const m of stderr.matchAll(/black_duration:\s*([0-9.]+)/g)) {
    blackDurationSec += Number(m[1]) || 0;
  }
  const dur = Math.max(0.1, probe.durationSec);
  const blackFrameRatio = Number((blackDurationSec / dur).toFixed(3));

  const freezeStarts = [...stderr.matchAll(/freeze_start:\s*([0-9.]+)/g)].map((m) => Number(m[1]) || 0);
  const freezeDurs = [...stderr.matchAll(/freeze_duration:\s*([0-9.]+)/g)].map((m) => Number(m[1]) || 0);
  let frozenDurationSec = freezeDurs.reduce((a, b) => a + b, 0);
  if (freezeStarts.length > freezeDurs.length) {
    const lastOpenStart = freezeStarts[freezeStarts.length - 1];
    frozenDurationSec += Math.max(0, dur - lastOpenStart);
  }

  const sceneDiscontinuityCount = (stderr.match(/lavfi\.scd\.score/g) ?? []).length;

  // Compression bits-per-pixel indicator
  const totalPixels = Math.max(1, probe.width * probe.height * probe.fps * dur);
  const bitsPerPixel = Number(((params.byteSize * 8) / totalPixels).toFixed(4));

  // Sample PGM frames for Python numpy Laplacian blur & exposure analysis
  let avgBlurScore: number | null = null;
  let avgLuma: number | null = null;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zw-vqa-'));
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        params.filePath,
        '-vf',
        'fps=2,scale=320:-1,format=gray',
        '-frames:v',
        '16',
        path.join(tmpDir, 'frame_%03d.pgm'),
      ],
      { timeout: 15_000, signal: params.signal }
    );
    const workerPath = path.resolve(process.cwd(), 'src/server/media/python/frame_quality_worker.py');
    const { stdout } = await execFileAsync('python', [workerPath, '--frames-dir', tmpDir], {
      timeout: 15_000,
    });
    const parsed = JSON.parse(stdout) as { avgBlurScore?: number | null; avgLuma?: number | null };
    avgBlurScore = parsed.avgBlurScore ?? null;
    avgLuma = parsed.avgLuma ?? null;
  } catch {
    // Frame sampling optional if worker unavailable
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(probe.width, probe.height);
  const aspectRatio = `${probe.width / d}:${probe.height / d}`;

  // Threshold evaluations
  let score = 100;
  if (!fullDecodeOk) {
    score -= 40;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_DECODE_ERRORS',
      severity: 'CRITICAL',
      measuredValue: `${decodeErrorCount} decode errors`,
      expectedThreshold: '0 decode errors',
      evidence: 'FFmpeg full-stream decode reported corrupted frames.',
      suggestedCorrection: 'Re-render or transcode the source video cleanly.',
    });
  }
  if (probe.width < params.thresholds.minWidth || probe.height < params.thresholds.minHeight) {
    score -= 20;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_LOW_RESOLUTION',
      severity: 'HIGH',
      measuredValue: `${probe.width}x${probe.height}`,
      expectedThreshold: `>= ${params.thresholds.minWidth}x${params.thresholds.minHeight}`,
      evidence: 'Video resolution below workspace policy minimum.',
      suggestedCorrection: 'Export at 720p or 1080p from Video Studio.',
    });
  }
  if (probe.fps < params.thresholds.minFps) {
    score -= 10;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_LOW_FPS',
      severity: 'MEDIUM',
      measuredValue: `${probe.fps} fps`,
      expectedThreshold: `>= ${params.thresholds.minFps} fps`,
      evidence: 'Frame rate is lower than smooth playback threshold.',
      suggestedCorrection: 'Re-render at 24fps or 30fps.',
    });
  }
  if (probe.durationSec < params.thresholds.minDurationSec) {
    score -= 20;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_TOO_SHORT',
      severity: 'HIGH',
      measuredValue: `${probe.durationSec}s`,
      expectedThreshold: `>= ${params.thresholds.minDurationSec}s`,
      evidence: 'Video duration indicates missing/truncated segments.',
      suggestedCorrection: 'Verify timeline clips and re-render.',
    });
  }
  if (probe.videoCodec && !SUPPORTED_CODECS.has(probe.videoCodec.toLowerCase())) {
    score -= 15;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_CODEC_COMPATIBILITY',
      severity: 'HIGH',
      measuredValue: probe.videoCodec,
      expectedThreshold: 'h264 / hevc / vp9 / av1',
      evidence: 'Codec may fail cross-platform web/mobile playback.',
      suggestedCorrection: 'Transcode to H.264 MP4.',
    });
  }
  if (blackFrameRatio > params.thresholds.maxBlackFrameRatio) {
    score -= 20;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_BLACK_FRAMES',
      severity: 'HIGH',
      measuredValue: `${(blackFrameRatio * 100).toFixed(1)}% (${blackDurationSec.toFixed(2)}s)`,
      expectedThreshold: `<= ${(params.thresholds.maxBlackFrameRatio * 100).toFixed(0)}%`,
      evidence: 'FFmpeg blackdetect flagged excessive black frames.',
      suggestedCorrection: 'Trim black leader/gap segments from the timeline.',
    });
  }
  if (frozenDurationSec > params.thresholds.maxFrozenSec) {
    score -= 15;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_FROZEN_OR_DUPLICATE_FRAMES',
      severity: 'MEDIUM',
      measuredValue: `${frozenDurationSec.toFixed(2)}s frozen`,
      expectedThreshold: `<= ${params.thresholds.maxFrozenSec}s`,
      evidence: 'FFmpeg freezedetect flagged static/duplicate frame runs.',
      suggestedCorrection: 'Cut frozen sections or add B-roll motion.',
    });
  }
  if (avgBlurScore !== null && avgBlurScore < params.thresholds.minLaplacianBlurScore) {
    score -= 10;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_EXCESSIVE_BLUR',
      severity: 'MEDIUM',
      measuredValue: `Laplacian var ${avgBlurScore}`,
      expectedThreshold: `>= ${params.thresholds.minLaplacianBlurScore}`,
      evidence: 'Sampled frames show low spatial edge variance (blur/soft focus).',
      suggestedCorrection: 'Use higher-resolution source footage.',
    });
  }
  if (
    avgLuma !== null &&
    (avgLuma < params.thresholds.minLumaAvg || avgLuma > params.thresholds.maxLumaAvg)
  ) {
    score -= 10;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_EXPOSURE_OUT_OF_RANGE',
      severity: 'MEDIUM',
      measuredValue: `Luma ${avgLuma}`,
      expectedThreshold: `${params.thresholds.minLumaAvg}–${params.thresholds.maxLumaAvg}`,
      evidence: avgLuma < params.thresholds.minLumaAvg ? 'Underexposed frame brightness.' : 'Overexposed/clipped highlights.',
      suggestedCorrection: 'Adjust exposure/brightness before final export.',
    });
  }
  if (bitsPerPixel < params.thresholds.minBitsPerPixel) {
    score -= 10;
    issues.push({
      dimension: 'VIDEO',
      checkCode: 'VIDEO_EXCESSIVE_COMPRESSION',
      severity: 'LOW',
      measuredValue: `${bitsPerPixel} bpp`,
      expectedThreshold: `>= ${params.thresholds.minBitsPerPixel} bpp`,
      evidence: 'Low bits-per-pixel ratio suggests heavy compression.',
      suggestedCorrection: 'Increase export bitrate / lower CRF.',
    });
  }

  return {
    score: Math.max(0, score),
    measurements: {
      integrityOk: true,
      fullDecodeOk,
      decodeErrorCount,
      width: probe.width,
      height: probe.height,
      aspectRatio,
      fps: probe.fps,
      durationSec: probe.durationSec,
      codec: probe.videoCodec,
      bitsPerPixel,
      blackDurationSec: Number(blackDurationSec.toFixed(3)),
      blackFrameRatio,
      frozenDurationSec: Number(frozenDurationSec.toFixed(3)),
      sceneDiscontinuityCount,
      avgBlurScore,
      avgLuma,
    },
    issues,
  };
}
