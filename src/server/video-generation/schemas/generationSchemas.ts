import { z } from 'zod';

export const VIDEO_GEN_MODES = ['TEXT_TO_VIDEO', 'IMAGE_TO_VIDEO'] as const;
export const VIDEO_GEN_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:5'] as const;
export const VIDEO_GEN_RESOLUTIONS = ['480p', '720p', '1080p'] as const;

export const createVideoGenerationSchema = z
  .object({
    providerKey: z.enum(['runway', 'vertex_veo', 'mock']).default('runway'),
    modelKey: z.string().trim().min(2).max(80).optional(),
    mode: z.enum(VIDEO_GEN_MODES).default('TEXT_TO_VIDEO'),
    prompt: z.string().trim().min(4).max(1500),
    aspectRatio: z.enum(VIDEO_GEN_ASPECT_RATIOS).default('16:9'),
    resolution: z.enum(VIDEO_GEN_RESOLUTIONS).default('720p'),
    durationSec: z.number().int().min(2).max(10).default(5),
    generateAudio: z.boolean().default(false),
    sourceAssetId: z.string().uuid().optional().nullable(),
    projectId: z.string().uuid().optional().nullable(),
    idempotencyKey: z.string().trim().min(4).max(128).optional(),
    allowMockFallback: z.boolean().default(false),
  })
  .refine((d) => d.mode !== 'IMAGE_TO_VIDEO' || Boolean(d.sourceAssetId), {
    message: 'sourceAssetId is required for IMAGE_TO_VIDEO generation.',
  });

export type CreateVideoGenerationInput = z.infer<typeof createVideoGenerationSchema>;

export const providerWebhookPayloadSchema = z.object({
  providerJobId: z.string().min(1).max(160),
  status: z.enum(['SUCCEEDED', 'FAILED', 'CANCELLED']),
  outputUrl: z.string().url().optional(),
  errorMessage: z.string().max(1000).optional(),
});
