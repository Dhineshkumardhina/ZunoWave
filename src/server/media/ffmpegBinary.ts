import { execFile, spawn } from 'child_process';
import fs from 'fs';
import { promisify } from 'util';
import { HttpError } from '../http/errors.ts';

const execFileAsync = promisify(execFile);

let cachedFfmpegPath: string | null = null;

export interface VideoProbeResult {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  audioSampleRate: number | null;
  audioChannels: number | null;
  videoCodec: string | null;
}

export async function resolveFfmpegPath(): Promise<string> {
  if (cachedFfmpegPath && fs.existsSync(cachedFfmpegPath)) {
    return cachedFfmpegPath;
  }

  const envPath = process.env.FFMPEG_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    cachedFfmpegPath = envPath;
    return envPath;
  }

  // Try system PATH
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    cachedFfmpegPath = 'ffmpeg';
    return 'ffmpeg';
  } catch {
    // Fallback to Python imageio_ffmpeg wheel binary
  }

  try {
    const { stdout } = await execFileAsync(
      'python',
      ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'],
      { timeout: 5000 }
    );
    const resolved = stdout.trim();
    if (resolved && fs.existsSync(resolved)) {
      cachedFfmpegPath = resolved;
      return resolved;
    }
  } catch {
    // Handled below
  }

  throw new HttpError(
    503,
    'FFMPEG_UNAVAILABLE',
    'FFmpeg binary is not available on PATH or via imageio-ffmpeg.'
  );
}

function parseDurationToSec(hhmmss: string): number {
  const parts = hhmmss.split(':').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 0;
  return Number((parts[0] * 3600 + parts[1] * 60 + parts[2]).toFixed(3));
}

export async function probeVideoFile(filePath: string): Promise<VideoProbeResult> {
  const ffmpegPath = await resolveFfmpegPath();

  // Try ffprobe first if installed alongside or on PATH
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 8000 }
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
        sample_rate?: string;
        channels?: number;
      }>;
    };
    const v = parsed.streams?.find((s) => s.codec_type === 'video');
    const a = parsed.streams?.find((s) => s.codec_type === 'audio');
    if (!v || !v.width || !v.height) {
      throw new HttpError(400, 'CORRUPTED_MEDIA', 'No valid video stream found in media file.');
    }
    const [num, den] = (v.r_frame_rate ?? '30/1').split('/').map(Number);
    const fps = den && den > 0 ? Number((num / den).toFixed(2)) : 30;
    return {
      durationSec: parsed.format?.duration ? Number(Number(parsed.format.duration).toFixed(3)) : 0,
      width: v.width,
      height: v.height,
      fps,
      hasAudio: Boolean(a),
      audioSampleRate: a?.sample_rate ? Number(a.sample_rate) : null,
      audioChannels: a?.channels ?? null,
      videoCodec: v.codec_name ?? null,
    };
  } catch (err) {
    if (err instanceof HttpError) throw err;
  }

  // Fallback: run `ffmpeg -hide_banner -i <filePath>` (exits non-zero because no output is given, stderr holds stream info)
  const stderr = await new Promise<string>((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-i', filePath], {
      shell: false,
      windowsHide: true,
    });
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new HttpError(504, 'PROBE_TIMEOUT', 'Media probe timed out.'));
    }, 8000);
    child.stderr.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
  });

  const durMatch = stderr.match(/Duration:\s*(\d{2}:\d{2}:\d{2}\.\d+)/);
  const videoMatch = stderr.match(
    /Stream\s+#\d+:\d+.*Video:\s*([a-zA-Z0-9_]+)[^,]*,[^,]*,\s*(\d+)x(\d+)/
  );
  const fpsMatch = stderr.match(/(\d+(?:\.\d+)?)\s*fps/);
  const audioMatch = stderr.match(/Stream\s+#\d+:\d+.*Audio:\s*[^,]+,\s*(\d+)\s*Hz,\s*(\w+)/);

  if (!videoMatch) {
    throw new HttpError(400, 'CORRUPTED_MEDIA', 'Corrupted or unsupported video file (no video stream).');
  }

  return {
    durationSec: durMatch ? parseDurationToSec(durMatch[1]) : 0,
    width: Number(videoMatch[2]),
    height: Number(videoMatch[3]),
    fps: fpsMatch ? Number(fpsMatch[1]) : 30,
    hasAudio: Boolean(audioMatch),
    audioSampleRate: audioMatch ? Number(audioMatch[1]) : null,
    audioChannels: audioMatch ? (audioMatch[2] === 'mono' ? 1 : 2) : null,
    videoCodec: videoMatch[1] ?? null,
  };
}
