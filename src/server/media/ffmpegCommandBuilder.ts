import { z } from 'zod';

export const EXPORT_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:5'] as const;
export const EXPORT_RESOLUTIONS = ['480p', '720p', '1080p', '4K'] as const;
export const EXPORT_CODECS = ['H264', 'HEVC'] as const;
export const VIDEO_TRANSITIONS = ['none', 'fade'] as const;

export type ExportAspectRatio = (typeof EXPORT_ASPECT_RATIOS)[number];
export type ExportResolution = (typeof EXPORT_RESOLUTIONS)[number];
export type ExportCodec = (typeof EXPORT_CODECS)[number];

export const renderClipSpecSchema = z
  .object({
    assetId: z.string().uuid(),
    startSec: z.number().min(0).max(3600).default(0),
    endSec: z.number().min(0.1).max(3600),
    transition: z.enum(VIDEO_TRANSITIONS).default('none'),
  })
  .refine((c) => c.endSec > c.startSec, {
    message: 'Clip endSec must be greater than startSec.',
  });

export const videoRenderRequestSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  aspectRatio: z.enum(EXPORT_ASPECT_RATIOS).default('16:9'),
  resolution: z.enum(EXPORT_RESOLUTIONS).default('720p'),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
  codec: z.enum(EXPORT_CODECS).default('H264'),
  autoCutSilences: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  clips: z.array(renderClipSpecSchema).min(1).max(20),
});

export type VideoRenderRequest = z.infer<typeof videoRenderRequestSchema>;

const SHORT_EDGE_BY_RES: Record<ExportResolution, number> = {
  '480p': 480,
  '720p': 720,
  '1080p': 1080,
  '4K': 2160,
};

function makeEven(n: number): number {
  const r = Math.round(n);
  return r % 2 === 0 ? r : r + 1;
}

export function resolveTargetDimensions(
  aspectRatio: ExportAspectRatio,
  resolution: ExportResolution
): { width: number; height: number } {
  const shortEdge = SHORT_EDGE_BY_RES[resolution];
  switch (aspectRatio) {
    case '16:9':
      return { width: makeEven((shortEdge * 16) / 9), height: shortEdge };
    case '9:16':
      return { width: shortEdge, height: makeEven((shortEdge * 16) / 9) };
    case '1:1':
      return { width: shortEdge, height: shortEdge };
    case '4:5':
      return { width: shortEdge, height: makeEven((shortEdge * 5) / 4) };
  }
}

export function buildThumbnailArgs(
  inputPath: string,
  outputPath: string,
  timestampSec = 0.5
): string[] {
  const safeTs = Math.max(0, Math.min(3600, timestampSec));
  return [
    '-y',
    '-ss',
    String(safeTs),
    '-i',
    inputPath,
    '-frames:v',
    '1',
    '-vf',
    'scale=640:-2',
    '-q:v',
    '3',
    outputPath,
  ];
}

export function buildRenderArgs(params: {
  inputs: Array<{
    filePath: string;
    startSec: number;
    endSec: number;
    hasAudio: boolean;
    transition: 'none' | 'fade';
  }>;
  outputPath: string;
  aspectRatio: ExportAspectRatio;
  resolution: ExportResolution;
  fps: number;
  codec: ExportCodec;
}): { args: string[]; targetWidth: number; targetHeight: number } {
  const { width, height } = resolveTargetDimensions(params.aspectRatio, params.resolution);
  const args: string[] = ['-y', '-progress', 'pipe:1'];

  for (const inp of params.inputs) {
    args.push('-i', inp.filePath);
  }

  const filterParts: string[] = [];
  const allHaveAudio = params.inputs.every((i) => i.hasAudio);

  for (let i = 0; i < params.inputs.length; i++) {
    const inp = params.inputs[i];
    const dur = Math.max(0.1, inp.endSec - inp.startSec);
    const fadeFilter =
      inp.transition === 'fade' && dur > 0.6
        ? `,fade=t=in:st=0:d=0.3,fade=t=out:st=${(dur - 0.3).toFixed(2)}:d=0.3`
        : '';

    filterParts.push(
      `[${i}:v]trim=start=${inp.startSec}:end=${inp.endSec},setpts=PTS-STARTPTS,` +
        `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${params.fps}${fadeFilter}[v${i}]`
    );

    if (allHaveAudio) {
      filterParts.push(
        `[${i}:a]atrim=start=${inp.startSec}:end=${inp.endSec},asetpts=PTS-STARTPTS[a${i}]`
      );
    }
  }

  const n = params.inputs.length;
  if (allHaveAudio) {
    const concatInputs = params.inputs.map((_v, i) => `[v${i}][a${i}]`).join('');
    filterParts.push(`${concatInputs}concat=n=${n}:v=1:a=1[outv][outa]`);
  } else {
    const concatInputs = params.inputs.map((_v, i) => `[v${i}]`).join('');
    filterParts.push(`${concatInputs}concat=n=${n}:v=1:a=0[outv]`);
  }

  args.push('-filter_complex', filterParts.join(';'));
  args.push('-map', '[outv]');
  if (allHaveAudio) {
    args.push('-map', '[outa]', '-c:a', 'aac', '-b:a', '128k');
  } else {
    args.push('-an');
  }

  const vCodec = params.codec === 'HEVC' ? 'libx265' : 'libx264';
  args.push(
    '-c:v',
    vCodec,
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '2',
    '-movflags',
    '+faststart',
    params.outputPath
  );

  return { args, targetWidth: width, targetHeight: height };
}
