import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { asyncHandler } from '../http/errors.ts';
import { validateBody } from '../http/validate.ts';
import {
  audioEnhanceSchema,
  enhanceAndMixAudio,
  extractAudioFromVideo,
  syncAudioWithVideo,
} from '../media/audioEngine.ts';
import { brollRecommendSchema, recommendBrollForScenes } from '../media/brollIntelligence.ts';
import {
  burnInSubtitlesOnVideo,
  generateSubtitlesForAsset,
  subtitleCueSchema,
  subtitleStyleSchema,
} from '../media/subtitleEngine.ts';

const generateSubtitlesSchema = z.object({
  assetId: z.string().uuid(),
  language: z.string().trim().min(2).max(16).default('en'),
  transcriptHint: z.string().trim().max(4000).optional(),
});

const burnInSubtitlesSchema = z.object({
  assetId: z.string().uuid(),
  cues: z.array(subtitleCueSchema).min(1).max(200),
  style: subtitleStyleSchema.partial().optional(),
});

const extractAudioSchema = z.object({
  videoAssetId: z.string().uuid(),
});

const syncAudioSchema = z.object({
  videoAssetId: z.string().uuid(),
  audioAssetId: z.string().uuid(),
});

export function createAudioSubtitleRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);

  router.post(
    '/subtitles/generate',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(generateSubtitlesSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof generateSubtitlesSchema>;
      const result = await generateSubtitlesForAsset({
        workspaceId: req.workspaceContext!.workspaceId,
        assetId: body.assetId,
        language: body.language,
        transcriptHint: body.transcriptHint,
      });
      res.json(result);
    })
  );

  router.post(
    '/subtitles/burn-in',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(burnInSubtitlesSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof burnInSubtitlesSchema>;
      const result = await burnInSubtitlesOnVideo({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        assetId: body.assetId,
        cues: body.cues,
        style: body.style,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/audio/extract',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(extractAudioSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const { videoAssetId } = req.body as z.infer<typeof extractAudioSchema>;
      const result = await extractAudioFromVideo({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        videoAssetId,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/audio/enhance',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(audioEnhanceSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await enhanceAndMixAudio({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        input: req.body,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/audio/sync-video',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(syncAudioSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const { videoAssetId, audioAssetId } = req.body as z.infer<typeof syncAudioSchema>;
      const result = await syncAudioWithVideo({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        videoAssetId,
        audioAssetId,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/broll/recommend',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(brollRecommendSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const { scenes } = req.body as z.infer<typeof brollRecommendSchema>;
      const result = await recommendBrollForScenes({
        workspaceId: req.workspaceContext!.workspaceId,
        scenes,
      });
      res.json(result);
    })
  );

  return router;
}
