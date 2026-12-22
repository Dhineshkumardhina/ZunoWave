import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import type { VideoModelSpec } from '../models/modelCatalog.ts';

export function estimateGenerationCostUsd(
  model: VideoModelSpec,
  durationSec: number,
  resolution: '480p' | '720p' | '1080p'
): number {
  const resMultiplier = resolution === '1080p' ? 1.5 : 1.0;
  return Number((model.costPerSecUsd * durationSec * resMultiplier).toFixed(4));
}

export async function assertWorkspaceVideoGenQuota(params: {
  workspaceId: string;
  maxDailyJobs?: number;
  maxConcurrentJobs?: number;
}): Promise<void> {
  const maxDaily = params.maxDailyJobs ?? 50;
  const maxConcurrent = params.maxConcurrentJobs ?? 3;
  const dayStart = new Date(Date.now() - 86_400_000);

  await withTenantDb(params.workspaceId, async (tx) => {
    const activeCount = await tx.generationJob.count({
      where: { status: { in: ['QUEUED', 'PROCESSING'] } },
    });
    if (activeCount >= maxConcurrent) {
      throw new HttpError(
        429,
        'CONCURRENT_LIMIT_REACHED',
        `Workspace reached maximum concurrent video generation jobs (${maxConcurrent}).`
      );
    }

    const dailyCount = await tx.generationJob.count({
      where: { createdAt: { gte: dayStart } },
    });
    if (dailyCount >= maxDaily) {
      throw new HttpError(
        429,
        'DAILY_QUOTA_EXCEEDED',
        `Workspace exceeded daily video generation quota (${maxDaily}).`
      );
    }
  });
}
