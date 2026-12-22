import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';

export async function assertWorkspaceAudioQuota(params: {
  workspaceId: string;
  maxDailyJobs?: number;
  maxConcurrentJobs?: number;
}): Promise<void> {
  const maxDaily = params.maxDailyJobs ?? 100;
  const maxConcurrent = params.maxConcurrentJobs ?? 5;
  const dayStart = new Date(Date.now() - 86_400_000);

  await withTenantDb(params.workspaceId, async (tx) => {
    const activeCount = await tx.audioGenerationJob.count({
      where: { status: { in: ['QUEUED', 'PROCESSING'] } },
    });
    if (activeCount >= maxConcurrent) {
      throw new HttpError(
        429,
        'AUDIO_CONCURRENT_LIMIT_REACHED',
        `Workspace reached maximum concurrent audio generation jobs (${maxConcurrent}).`
      );
    }

    const dailyCount = await tx.audioGenerationJob.count({
      where: { createdAt: { gte: dayStart } },
    });
    if (dailyCount >= maxDaily) {
      throw new HttpError(
        429,
        'AUDIO_DAILY_QUOTA_EXCEEDED',
        `Workspace exceeded daily audio generation quota (${maxDaily}).`
      );
    }
  });
}

export async function getWorkspaceAudioUsageSummary(workspaceId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const logs = await tx.audioUsageLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const totalChars = logs.reduce((sum, l) => sum + l.charactersUsed, 0);
    const totalSeconds = Number(
      logs.reduce((sum, l) => sum + l.secondsGenerated, 0).toFixed(2)
    );
    const totalEstimatedUsd = Number(
      logs.reduce((sum, l) => sum + l.estimatedCostUsd, 0).toFixed(4)
    );
    const totalActualUsd = Number(
      logs.reduce((sum, l) => sum + l.actualCostUsd, 0).toFixed(4)
    );
    return {
      totalChars,
      totalSeconds,
      totalEstimatedUsd,
      totalActualUsd,
      recentLogs: logs,
    };
  });
}
