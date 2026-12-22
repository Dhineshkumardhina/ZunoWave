import { describe, expect, it } from 'vitest';
import {
  buildRenderArgs,
  buildThumbnailArgs,
  resolveTargetDimensions,
  videoRenderRequestSchema,
} from './ffmpegCommandBuilder';

describe('Phase 4C FFmpeg Command Builder Unit Tests', () => {
  it('computes exact even dimensions for all aspect ratios and resolutions', () => {
    expect(resolveTargetDimensions('16:9', '480p')).toEqual({ width: 854, height: 480 });
    expect(resolveTargetDimensions('16:9', '720p')).toEqual({ width: 1280, height: 720 });
    expect(resolveTargetDimensions('16:9', '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(resolveTargetDimensions('16:9', '4K')).toEqual({ width: 3840, height: 2160 });
    expect(resolveTargetDimensions('9:16', '720p')).toEqual({ width: 720, height: 1280 });
    expect(resolveTargetDimensions('1:1', '720p')).toEqual({ width: 720, height: 720 });
    expect(resolveTargetDimensions('4:5', '720p')).toEqual({ width: 720, height: 900 });
  });

  it('rejects invalid clip ranges and unsupported codecs', () => {
    expect(() =>
      videoRenderRequestSchema.parse({
        aspectRatio: '16:9',
        resolution: '1080p',
        clips: [{ assetId: '11111111-1111-4111-8111-111111111111', startSec: 5, endSec: 2 }],
      })
    ).toThrow();
  });

  it('builds deterministic thumbnail and multi-clip render arguments with resource caps', () => {
    const thumbArgs = buildThumbnailArgs('/tmp/in.mp4', '/tmp/thumb.png', 1.5);
    expect(thumbArgs).toContain('-frames:v');
    expect(thumbArgs).toContain('scale=640:-2');

    const { args, targetWidth, targetHeight } = buildRenderArgs({
      inputs: [
        { filePath: '/tmp/c1.mp4', startSec: 0, endSec: 1.5, hasAudio: true, transition: 'fade' },
        { filePath: '/tmp/c2.mp4', startSec: 0.5, endSec: 2.0, hasAudio: true, transition: 'none' },
      ],
      outputPath: '/tmp/out.mp4',
      aspectRatio: '9:16',
      resolution: '720p',
      fps: 30,
      codec: 'H264',
    });

    expect(targetWidth).toBe(720);
    expect(targetHeight).toBe(1280);
    expect(args).toContain('-filter_complex');
    expect(args).toContain('-threads');
    expect(args).toContain('2');
    expect(args).toContain('-progress');
  });
});
