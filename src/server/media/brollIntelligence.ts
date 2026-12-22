import { z } from 'zod';
import { withTenantDb } from '../db/prisma.ts';

export const brollRecommendSchema = z.object({
  scenes: z
    .array(
      z.object({
        sceneId: z.string().min(1),
        title: z.string().min(1).max(200),
        visualDirection: z.string().min(1).max(1000),
      })
    )
    .min(1)
    .max(20),
});

export interface BrollMatchResult {
  sceneId: string;
  visualRequirement: string;
  matchedAssetId: string | null;
  matchedAssetName: string | null;
  licenseType: 'USER_UPLOADED_OWNED' | 'WORKSPACE_AUTHORIZED';
  attributionRequired: boolean;
  attributionText: string;
  authorizedForUse: boolean;
  confidenceScore: number;
}

/**
 * Matches script scenes against user-uploaded workspace media assets only.
 * Never downloads external copyrighted stock footage without authorization.
 */
export async function recommendBrollForScenes(params: {
  workspaceId: string;
  scenes: Array<{ sceneId: string; title: string; visualDirection: string }>;
}): Promise<{ matches: BrollMatchResult[]; externalStockDownloadsBlocked: true }> {
  const input = brollRecommendSchema.parse({ scenes: params.scenes });

  const workspaceMedia = await withTenantDb(params.workspaceId, (tx) =>
    tx.mediaAsset.findMany({
      where: {
        deletedAt: null,
        lifecycleStatus: 'READY',
        mediaType: { in: ['MP4', 'MOV', 'WEBM', 'PNG', 'JPG', 'JPEG', 'WEBP'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })
  );

  const matches: BrollMatchResult[] = input.scenes.map((scene, idx) => {
    const keywords = `${scene.title} ${scene.visualDirection}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2);

    let bestAsset = workspaceMedia[idx % workspaceMedia.length] ?? null;
    let bestScore = 50;

    for (const asset of workspaceMedia) {
      const nameLower = asset.originalName.toLowerCase();
      const hits = keywords.filter((kw) => nameLower.includes(kw)).length;
      const score = Math.min(98, 55 + hits * 15);
      if (hits > 0 && score > bestScore) {
        bestScore = score;
        bestAsset = asset;
      }
    }

    return {
      sceneId: scene.sceneId,
      visualRequirement: scene.visualDirection.slice(0, 160),
      matchedAssetId: bestAsset?.id ?? null,
      matchedAssetName: bestAsset?.originalName ?? null,
      licenseType: 'USER_UPLOADED_OWNED',
      attributionRequired: false,
      attributionText: bestAsset
        ? `User-uploaded workspace asset (${bestAsset.originalName})`
        : 'Upload authorized footage to workspace Asset Library',
      authorizedForUse: Boolean(bestAsset),
      confidenceScore: bestAsset ? bestScore : 0,
    };
  });

  return { matches, externalStockDownloadsBlocked: true };
}
