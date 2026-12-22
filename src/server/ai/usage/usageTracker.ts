import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import type { AiTokenUsage } from '../providers/aiProvider.ts';

export interface WorkspaceQuotaSummary {
  dailyRequestLimit: number;
  usedRequestsToday: number;
  remainingRequestsToday: number;
  dailyTokenLimit: number;
  usedTokensToday: number;
  remainingTokensToday: number;
}

export function getWorkspaceAiLimits(): { dailyRequests: number; dailyTokens: number } {
  return {
    dailyRequests: Number(process.env.AI_WORKSPACE_DAILY_LIMIT || 100),
    dailyTokens: Number(process.env.AI_WORKSPACE_DAILY_TOKEN_LIMIT || 250_000),
  };
}

export async function getWorkspaceUsageSummary(
  workspaceId: string,
  overrideDailyRequests?: number
): Promise<WorkspaceQuotaSummary> {
  const limits = getWorkspaceAiLimits();
  const dailyRequestLimit = overrideDailyRequests ?? limits.dailyRequests;
  const dailyTokenLimit = limits.dailyTokens;

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const [usedRequestsToday, tokenAgg] = await withTenantDb(workspaceId, (tx) =>
    Promise.all([
      tx.aiUsageLog.count({ where: { createdAt: { gte: startOfDay } } }),
      tx.aiUsageLog.aggregate({
        where: { createdAt: { gte: startOfDay } },
        _sum: { totalTokens: true },
      }),
    ])
  );

  const usedTokensToday = Number(tokenAgg._sum.totalTokens ?? 0);

  return {
    dailyRequestLimit,
    usedRequestsToday,
    remainingRequestsToday: Math.max(0, dailyRequestLimit - usedRequestsToday),
    dailyTokenLimit,
    usedTokensToday,
    remainingTokensToday: Math.max(0, dailyTokenLimit - usedTokensToday),
  };
}

export async function assertWithinWorkspaceAiQuota(
  workspaceId: string,
  overrideDailyRequests?: number
): Promise<void> {
  const summary = await getWorkspaceUsageSummary(workspaceId, overrideDailyRequests);

  if (summary.usedRequestsToday >= summary.dailyRequestLimit) {
    throw new HttpError(
      429,
      'AI_QUOTA_EXCEEDED',
      `Daily workspace AI request limit (${summary.dailyRequestLimit} requests) reached.`
    );
  }

  if (summary.usedTokensToday >= summary.dailyTokenLimit) {
    throw new HttpError(
      429,
      'AI_TOKEN_QUOTA_EXCEEDED',
      `Daily workspace AI token limit (${summary.dailyTokenLimit} tokens) reached.`
    );
  }
}

export async function recordAiUsage(params: {
  workspaceId: string;
  userId: string;
  operation: string;
  model: string;
  inputChars: number;
  outputChars: number;
  usage?: AiTokenUsage;
  status: 'SUCCESS' | 'FAILED';
  errorCode?: string;
  latencyMs: number;
}): Promise<void> {
  await withTenantDb(params.workspaceId, (tx) =>
    tx.aiUsageLog.create({
      data: {
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: params.operation,
        model: params.model,
        inputChars: params.inputChars,
        outputChars: params.outputChars,
        promptTokens: params.usage?.promptTokens ?? 0,
        completionTokens: params.usage?.completionTokens ?? 0,
        totalTokens: params.usage?.totalTokens ?? 0,
        status: params.status,
        errorCode: params.errorCode ?? null,
        latencyMs: params.latencyMs,
      },
    })
  );
}
