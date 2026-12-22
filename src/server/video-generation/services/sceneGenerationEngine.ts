import { z } from 'zod';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { getWorkspaceBrandContext } from '../../ai/intelligence/brandContextService.ts';
import { resolveVideoModel } from '../models/modelCatalog.ts';
import {
  pollAndFinalizeGenerationJob,
  submitVideoGeneration,
} from './videoGenerationService.ts';

export const CONTENT_STYLES = [
  'Cinematic Visuals',
  'Product Demonstration',
  'Marketing Video',
  'Educational Video',
  'Storytelling',
  'Social Media Content',
  'Brand Advertisement',
] as const;

export const breakdownScriptSchema = z.object({
  scriptVersionId: z.string().uuid().optional().nullable(),
  contentStyle: z.enum(CONTENT_STYLES).default('Marketing Video'),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:5']).default('16:9'),
  targetResolution: z.enum(['480p', '720p', '1080p']).default('720p'),
  providerKey: z.enum(['runway', 'vertex_veo', 'mock']).default('runway'),
  modelKey: z.string().trim().min(2).max(80).optional(),
  defaultDurationSec: z.number().int().min(2).max(10).default(5),
  referenceAssetIds: z.array(z.string().uuid()).max(4).default([]),
  consistencyProfile: z
    .object({
      characters: z.string().default('Modern creative director'),
      products: z.string().default('ZunoWave Studio interface & hardware'),
      environment: z.string().default('Minimalist sunlit studio'),
      visualStyle: z.string().default('Clean 35mm anamorphic look'),
      lighting: z.string().default('Soft directional key light with subtle rim'),
      colorPalette: z.string().default('Deep slate, warm alabaster, electric indigo accents'),
    })
    .default({
      characters: 'Modern creative director',
      products: 'ZunoWave Studio interface & hardware',
      environment: 'Minimalist sunlit studio',
      visualStyle: 'Clean 35mm anamorphic look',
      lighting: 'Soft directional key light with subtle rim',
      colorPalette: 'Deep slate, warm alabaster, electric indigo accents',
    }),
});

export const generateSceneClipSchema = z.object({
  providerKey: z.enum(['runway', 'vertex_veo', 'mock']).optional(),
  modelKey: z.string().trim().min(2).max(80).optional(),
  promptOverride: z.string().trim().min(4).max(1500).optional(),
  sourceAssetId: z.string().uuid().optional().nullable(),
  allowMockFallback: z.boolean().default(false),
  pollImmediately: z.boolean().default(false),
});

export const reviewSceneSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
});

export const replaceSceneAssetSchema = z.object({
  mediaAssetId: z.string().uuid(),
});

export const reorderScenesSchema = z.object({
  orderedSceneIds: z.array(z.string().uuid()).min(1).max(50),
});

function buildConsistentPrompt(params: {
  contentStyle: (typeof CONTENT_STYLES)[number];
  visualDescription: string;
  cameraDirection: string;
  mood: string;
  brandVoice: string;
  consistency: z.infer<typeof breakdownScriptSchema>['consistencyProfile'];
}): string {
  return [
    `[${params.contentStyle}]`,
    params.visualDescription,
    `Camera: ${params.cameraDirection}.`,
    `Subject: ${params.consistency.characters}; Product: ${params.consistency.products}.`,
    `Environment: ${params.consistency.environment}.`,
    `Style: ${params.consistency.visualStyle}, ${params.consistency.lighting}, palette (${params.consistency.colorPalette}), mood (${params.mood}).`,
    `Brand tone: ${params.brandVoice}.`,
  ]
    .join(' ')
    .slice(0, 1450);
}

export async function breakdownScriptToScenes(params: {
  workspaceId: string;
  userId: string;
  projectId: string;
  input: z.infer<typeof breakdownScriptSchema>;
}) {
  const input = breakdownScriptSchema.parse(params.input);
  const modelSpec = resolveVideoModel(input.providerKey, input.modelKey);
  if (!modelSpec) {
    throw new HttpError(400, 'UNSUPPORTED_MODEL', 'Requested model is not supported for this provider.');
  }
  if (!modelSpec.supportedAspectRatios.includes(input.aspectRatio)) {
    throw new HttpError(
      400,
      'UNSUPPORTED_ASPECT_RATIO',
      `Model ${modelSpec.modelKey} does not support ${input.aspectRatio}.`
    );
  }
  if (!modelSpec.supportedResolutions.includes(input.targetResolution)) {
    throw new HttpError(
      400,
      'UNSUPPORTED_RESOLUTION',
      `Model ${modelSpec.modelKey} does not support ${input.targetResolution}.`
    );
  }

  const brand = await getWorkspaceBrandContext(params.workspaceId);

  return withTenantDb(params.workspaceId, async (tx) => {
    const project = await tx.project.findFirst({
      where: { id: params.projectId, deletedAt: null },
    });
    if (!project) {
      throw new HttpError(404, 'NOT_FOUND', 'Project not found in workspace.');
    }

    const scriptScenes = await tx.scriptScene.findMany({
      where: { projectId: params.projectId },
      orderBy: { position: 'asc' },
    });

    const sourceScenes =
      scriptScenes.length > 0
        ? scriptScenes.map((s, idx) => ({
            sceneNumber: idx + 1,
            narrativePurpose: s.title,
            visualDescription: s.visualDirection,
            voiceover: s.narration,
            dialogue: s.dialogue ?? null,
            subtitleText: s.narration.slice(0, 200),
          }))
        : [
            {
              sceneNumber: 1,
              narrativePurpose: `${project.title} — Opening Hook`,
              visualDescription: `Dynamic opening reveal showcasing ${input.consistencyProfile.products}`,
              voiceover: `Introducing ${project.title} for ${brand.targetAudience}.`,
              dialogue: null,
              subtitleText: `Introducing ${project.title}.`,
            },
            {
              sceneNumber: 2,
              narrativePurpose: `${project.title} — Core Demonstration`,
              visualDescription: `Focused workflow close-up in ${input.consistencyProfile.environment}`,
              voiceover: 'Built for creative velocity with deterministic quality review.',
              dialogue: null,
              subtitleText: 'Built for creative velocity with human review.',
            },
          ];

    // Replace previous unapproved planned breakdown for this project
    await tx.videoSceneItem.deleteMany({
      where: { projectId: params.projectId, reviewStatus: 'PENDING' },
    });

    const created = [];
    for (let i = 0; i < sourceScenes.length; i++) {
      const src = sourceScenes[i];
      const cameraDirection =
        i === 0 ? 'Slow push-in medium shot' : 'Smooth lateral tracking shot';
      const mood = i === 0 ? 'Energetic & intriguing' : 'Confident & clear';
      const prompt = buildConsistentPrompt({
        contentStyle: input.contentStyle,
        visualDescription: src.visualDescription,
        cameraDirection,
        mood,
        brandVoice: brand.brandVoice,
        consistency: input.consistencyProfile,
      });

      const item = await tx.videoSceneItem.create({
        data: {
          workspaceId: params.workspaceId,
          projectId: params.projectId,
          scriptVersionId: input.scriptVersionId ?? null,
          createdById: params.userId,
          sceneNumber: src.sceneNumber,
          durationSec: Math.min(input.defaultDurationSec, modelSpec.maxDurationSec),
          narrativePurpose: src.narrativePurpose.slice(0, 300),
          visualDescription: src.visualDescription,
          cameraDirection,
          lighting: input.consistencyProfile.lighting,
          environment: input.consistencyProfile.environment,
          subjectDetails: `${input.consistencyProfile.characters} with ${input.consistencyProfile.products}`,
          mood,
          transitionType: i === 0 ? 'fade' : 'none',
          generationPrompt: prompt,
          negativePrompt: 'blurry, distorted text, watermark, low contrast',
          consistencyProfile: input.consistencyProfile as object,
          referenceAssetIds: input.referenceAssetIds as object,
          voiceover: src.voiceover,
          dialogue: src.dialogue,
          subtitleText: src.subtitleText,
          aspectRatio: input.aspectRatio,
          targetResolution: input.targetResolution,
          providerKey: input.providerKey,
          modelKey: modelSpec.modelKey,
          generationStatus: 'PLANNED',
          reviewStatus: 'PENDING',
        },
      });
      created.push(item);
    }

    return created;
  });
}

export async function generateClipForScene(params: {
  workspaceId: string;
  userId: string;
  sceneId: string;
  input: z.infer<typeof generateSceneClipSchema>;
}) {
  const opts = generateSceneClipSchema.parse(params.input);
  const scene = await withTenantDb(params.workspaceId, (tx) =>
    tx.videoSceneItem.findUnique({ where: { id: params.sceneId } })
  );
  if (!scene) throw new HttpError(404, 'NOT_FOUND', 'Video scene not found in workspace.');

  const providerKey = (opts.providerKey ?? scene.providerKey) as 'runway' | 'vertex_veo' | 'mock';
  const modelKey = opts.modelKey ?? (providerKey === scene.providerKey ? scene.modelKey : undefined);
  const refIds = Array.isArray(scene.referenceAssetIds)
    ? scene.referenceAssetIds.map(String)
    : [];
  const sourceAssetId = opts.sourceAssetId ?? refIds[0] ?? null;

  const { job } = await submitVideoGeneration({
    workspaceId: params.workspaceId,
    userId: params.userId,
    input: {
      providerKey,
      modelKey,
      mode: sourceAssetId ? 'IMAGE_TO_VIDEO' : 'TEXT_TO_VIDEO',
      prompt: opts.promptOverride ?? scene.generationPrompt,
      aspectRatio: scene.aspectRatio as '16:9' | '9:16' | '1:1' | '4:5',
      resolution: scene.targetResolution as '480p' | '720p' | '1080p',
      durationSec: scene.durationSec,
      generateAudio: false,
      sourceAssetId,
      projectId: scene.projectId,
      allowMockFallback: opts.allowMockFallback,
    },
  });

  await withTenantDb(params.workspaceId, (tx) =>
    tx.videoSceneItem.update({
      where: { id: scene.id },
      data: {
        activeJobId: job.id,
        generationStatus: 'GENERATING',
        attemptCount: { increment: 1 },
        reviewStatus: 'PENDING',
      },
    })
  );

  if (opts.pollImmediately) {
    const finalized = await pollAndFinalizeGenerationJob(params.workspaceId, job.id);
    const mediaAssetId = finalized.generatedAssets[0]?.mediaAssetId ?? null;
    const updatedScene = await withTenantDb(params.workspaceId, (tx) =>
      tx.videoSceneItem.update({
        where: { id: scene.id },
        data: {
          generationStatus: finalized.status === 'COMPLETED' ? 'GENERATED' : 'FAILED',
          activeMediaAssetId: mediaAssetId,
        },
      })
    );
    return { scene: updatedScene, job: finalized };
  }

  const refreshedScene = await withTenantDb(params.workspaceId, (tx) =>
    tx.videoSceneItem.findUniqueOrThrow({ where: { id: scene.id } })
  );
  return { scene: refreshedScene, job };
}

export async function reviewSceneItem(params: {
  workspaceId: string;
  userId: string;
  sceneId: string;
  decision: 'APPROVE' | 'REJECT';
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const scene = await tx.videoSceneItem.findUnique({ where: { id: params.sceneId } });
    if (!scene) throw new HttpError(404, 'NOT_FOUND', 'Video scene not found.');

    const updated = await tx.videoSceneItem.update({
      where: { id: params.sceneId },
      data: {
        reviewStatus: params.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
      },
    });

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: `VIDEO_SCENE_${params.decision}D`,
        resourceType: 'VideoSceneItem',
        resourceId: params.sceneId,
        metadata: { projectId: scene.projectId, sceneNumber: scene.sceneNumber },
      },
    });

    return updated;
  });
}

export async function replaceSceneAsset(params: {
  workspaceId: string;
  sceneId: string;
  mediaAssetId: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const scene = await tx.videoSceneItem.findUnique({ where: { id: params.sceneId } });
    if (!scene) throw new HttpError(404, 'NOT_FOUND', 'Video scene not found.');
    const asset = await tx.mediaAsset.findFirst({
      where: { id: params.mediaAssetId, deletedAt: null },
    });
    if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Replacement media asset not found.');

    return tx.videoSceneItem.update({
      where: { id: params.sceneId },
      data: {
        activeMediaAssetId: asset.id,
        generationStatus: 'GENERATED',
        reviewStatus: 'PENDING',
      },
    });
  });
}

export async function reorderProjectScenes(params: {
  workspaceId: string;
  projectId: string;
  orderedSceneIds: string[];
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    for (let i = 0; i < params.orderedSceneIds.length; i++) {
      await tx.videoSceneItem.updateMany({
        where: { id: params.orderedSceneIds[i], projectId: params.projectId },
        data: { sceneNumber: i + 1 },
      });
    }
    return tx.videoSceneItem.findMany({
      where: { projectId: params.projectId },
      orderBy: { sceneNumber: 'asc' },
    });
  });
}
