import { execFile } from 'child_process';
import { promisify } from 'util';
import type { SupportedMediaType } from './magicBytes.ts';

const execFileAsync = promisify(execFile);

export interface ExtractedMediaMetadata {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  sampleRate: number | null;
  channels: number | null;
  probeEngine: 'ffprobe' | 'header-parser';
  extra: Record<string, unknown>;
}

async function tryFfprobe(filePath: string): Promise<ExtractedMediaMetadata | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 5000 }
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
        sample_rate?: string;
        channels?: number;
      }>;
    };
    const video = parsed.streams?.find((s) => s.codec_type === 'video');
    const audio = parsed.streams?.find((s) => s.codec_type === 'audio');
    return {
      durationSec: parsed.format?.duration ? Number(parsed.format.duration) : null,
      width: video?.width ?? null,
      height: video?.height ?? null,
      sampleRate: audio?.sample_rate ? Number(audio.sample_rate) : null,
      channels: audio?.channels ?? null,
      probeEngine: 'ffprobe',
      extra: { streamCount: parsed.streams?.length ?? 0 },
    };
  } catch {
    return null;
  }
}

export async function extractMediaMetadata(
  buffer: Buffer,
  mediaType: SupportedMediaType,
  filePath?: string
): Promise<ExtractedMediaMetadata> {
  if (filePath) {
    const probed = await tryFfprobe(filePath);
    if (probed && (probed.width || probed.durationSec)) {
      return probed;
    }
  }

  // Deterministic binary header parsing fallback
  if (mediaType === 'PNG' && buffer.length >= 24) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return {
      durationSec: null,
      width,
      height,
      sampleRate: null,
      channels: null,
      probeEngine: 'header-parser',
      extra: { format: 'PNG' },
    };
  }

  if ((mediaType === 'JPEG' || mediaType === 'JPG') && buffer.length >= 4) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      const len = buffer.readUInt16BE(offset + 2);
      if (marker === 0xc0 || marker === 0xc2) {
        const height = buffer.readUInt16BE(offset + 5);
        const width = buffer.readUInt16BE(offset + 7);
        return {
          durationSec: null,
          width,
          height,
          sampleRate: null,
          channels: null,
          probeEngine: 'header-parser',
          extra: { format: mediaType },
        };
      }
      offset += 2 + len;
    }
  }

  if (mediaType === 'WAV' && buffer.length >= 44) {
    const channels = buffer.readUInt16LE(22);
    const sampleRate = buffer.readUInt32LE(24);
    const byteRate = buffer.readUInt32LE(28);
    const dataSize = Math.max(0, buffer.length - 44);
    const durationSec = byteRate > 0 ? Number((dataSize / byteRate).toFixed(3)) : null;
    return {
      durationSec,
      width: null,
      height: null,
      sampleRate,
      channels,
      probeEngine: 'header-parser',
      extra: { format: 'WAV' },
    };
  }

  if (mediaType === 'SRT' || mediaType === 'VTT') {
    const text = buffer.toString('utf8');
    const cueCount = (text.match(/-->/g) ?? []).length;
    return {
      durationSec: null,
      width: null,
      height: null,
      sampleRate: null,
      channels: null,
      probeEngine: 'header-parser',
      extra: { format: mediaType, cueCount },
    };
  }

  return {
    durationSec: null,
    width: null,
    height: null,
    sampleRate: null,
    channels: null,
    probeEngine: 'header-parser',
    extra: { format: mediaType, byteSize: buffer.length },
  };
}
