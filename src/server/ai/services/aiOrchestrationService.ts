import { withTenantDb } from '../../db/prisma.ts';
import { getModelCatalog, type ModelTier } from '../models/modelRegistry.ts';
import type {
  AiProvider,
  AiStreamChunk,
  ResearchDiscoverItem,
  ScriptRevisionResult,
  ScriptSceneInput,
} from '../providers/aiProvider.ts';
import { defaultAiProvider } from '../providers/geminiProvider.ts';
import { AiServiceError, classifyGeminiError } from '../safety/inputGuard.ts';
import {
  assertWithinWorkspaceAiQuota,
  getWorkspaceUsageSummary,
  recordAiUsage,
} from '../usage/usageTracker.ts';

export class AiOrchestrationService {
  private readonly provider: AiProvider;
  private readonly dailyLimitOverride?: number;

  constructor(options?: { provider?: AiProvider; dailyLimitOverride?: number }) {
    this.provider = options?.provider ?? defaultAiProvider;
    this.dailyLimitOverride = options?.dailyLimitOverride;
  }

  public isConfigured(): boolean {
    return this.provider.isConfigured();
  }

  public getModelCatalogSummary() {
    return {
      defaultModel: this.provider.modelName,
      providerConfigured: this.provider.isConfigured(),
      tiers: getModelCatalog(),
    };
  }

  public async getWorkspaceUsage(workspaceId: string) {
    const [summary, recent] = await Promise.all([
      getWorkspaceUsageSummary(workspaceId, this.dailyLimitOverride),
      withTenantDb(workspaceId, (tx) =>
        tx.aiUsageLog.findMany({ orderBy: { createdAt: 'desc' }, take: 20 })
      ),
    ]);

    return {
      model: this.provider.modelName,
      providerConfigured: this.provider.isConfigured(),
      dailyLimit: summary.dailyRequestLimit,
      usedToday: summary.usedRequestsToday,
      remainingToday: summary.remainingRequestsToday,
      dailyTokenLimit: summary.dailyTokenLimit,
      usedTokensToday: summary.usedTokensToday,
      remainingTokensToday: summary.remainingTokensToday,
      models: getModelCatalog(),
      recent,
    };
  }

  public async discoverResearch(params: {
    workspaceId: string;
    userId: string;
    prompt: string;
    modelTier?: ModelTier;
    model?: string;
  }): Promise<{ findings: ResearchDiscoverItem[]; model: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number } }> {
    await assertWithinWorkspaceAiQuota(params.workspaceId, this.dailyLimitOverride);
    const startedAt = Date.now();

    try {
      const result = await this.provider.discoverResearch(params.prompt, {
        modelTier: params.modelTier ?? 'fast',
        model: params.model,
      });

      await recordAiUsage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: 'research.discover',
        model: result.model,
        inputChars: params.prompt.length,
        outputChars: JSON.stringify(result.data).length,
        usage: result.usage,
        status: 'SUCCESS',
        latencyMs: Date.now() - startedAt,
      });

      return { findings: result.data, model: result.model, usage: result.usage };
    } catch (err) {
      const classified = classifyGeminiError(err);
      await recordAiUsage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: 'research.discover',
        model: params.model || this.provider.modelName,
        inputChars: params.prompt.length,
        outputChars: 0,
        status: 'FAILED',
        errorCode: classified.code,
        latencyMs: Date.now() - startedAt,
      });
      throw classified;
    }
  }

  public async chatResearch(params: {
    workspaceId: string;
    userId: string;
    prompt: string;
    history: Array<{ role: string; text: string }>;
    modelTier?: ModelTier;
    model?: string;
  }): Promise<{ reply: string; model: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number } }> {
    await assertWithinWorkspaceAiQuota(params.workspaceId, this.dailyLimitOverride);
    const startedAt = Date.now();

    try {
      const result = await this.provider.chatResearch(params.prompt, params.history, {
        modelTier: params.modelTier ?? 'fast',
        model: params.model,
      });

      await recordAiUsage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: 'research.chat',
        model: result.model,
        inputChars: params.prompt.length,
        outputChars: result.data.length,
        usage: result.usage,
        status: 'SUCCESS',
        latencyMs: Date.now() - startedAt,
      });

      return { reply: result.data, model: result.model, usage: result.usage };
    } catch (err) {
      const classified = classifyGeminiError(err);
      await recordAiUsage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: 'research.chat',
        model: params.model || this.provider.modelName,
        inputChars: params.prompt.length,
        outputChars: 0,
        status: 'FAILED',
        errorCode: classified.code,
        latencyMs: Date.now() - startedAt,
      });
      throw classified;
    }
  }

  public async *streamResearchChat(params: {
    workspaceId: string;
    userId: string;
    prompt: string;
    history: Array<{ role: string; text: string }>;
    modelTier?: ModelTier;
    model?: string;
  }): AsyncIterable<AiStreamChunk> {
    await assertWithinWorkspaceAiQuota(params.workspaceId, this.dailyLimitOverride);
    const startedAt = Date.now();
    let totalChars = 0;
    let usedModel = params.model || this.provider.modelName;

    try {
      if (this.provider.streamResearchChat) {
        for await (const chunk of this.provider.streamResearchChat(params.prompt, params.history, {
          modelTier: params.modelTier ?? 'fast',
          model: params.model,
        })) {
          usedModel = chunk.model;
          totalChars += chunk.text.length;
          if (chunk.done) {
            await recordAiUsage({
              workspaceId: params.workspaceId,
              userId: params.userId,
              operation: 'research.chat.stream',
              model: usedModel,
              inputChars: params.prompt.length,
              outputChars: totalChars,
              usage: chunk.usage,
              status: 'SUCCESS',
              latencyMs: Date.now() - startedAt,
            });
          }
          yield chunk;
        }
        return;
      }

      // Graceful fallback for providers without native streaming
      const res = await this.provider.chatResearch(params.prompt, params.history, {
        modelTier: params.modelTier ?? 'fast',
        model: params.model,
      });
      await recordAiUsage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: 'research.chat.stream',
        model: res.model,
        inputChars: params.prompt.length,
        outputChars: res.data.length,
        usage: res.usage,
        status: 'SUCCESS',
        latencyMs: Date.now() - startedAt,
      });
      yield { text: res.data, done: false, model: res.model };
      yield { text: '', done: true, model: res.model, usage: res.usage };
    } catch (err) {
      const classified =
        err instanceof AiServiceError ? err : classifyGeminiError(err);
      await recordAiUsage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: 'research.chat.stream',
        model: usedModel,
        inputChars: params.prompt.length,
        outputChars: totalChars,
        status: 'FAILED',
        errorCode: classified.code,
        latencyMs: Date.now() - startedAt,
      });
      throw classified;
    }
  }

  public async reviseScript(params: {
    workspaceId: string;
    userId: string;
    instruction: string;
    scenes: ScriptSceneInput[];
    config: Record<string, unknown>;
    modelTier?: ModelTier;
    model?: string;
  }): Promise<ScriptRevisionResult & { model: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number } }> {
    await assertWithinWorkspaceAiQuota(params.workspaceId, this.dailyLimitOverride);
    const startedAt = Date.now();

    try {
      const result = await this.provider.reviseScript(
        params.instruction,
        params.scenes,
        params.config,
        {
          modelTier: params.modelTier ?? 'reasoning',
          model: params.model,
        }
      );

      await recordAiUsage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: 'script.revise',
        model: result.model,
        inputChars: params.instruction.length,
        outputChars: JSON.stringify(result.data).length,
        usage: result.usage,
        status: 'SUCCESS',
        latencyMs: Date.now() - startedAt,
      });

      return { ...result.data, model: result.model, usage: result.usage };
    } catch (err) {
      const classified = classifyGeminiError(err);
      await recordAiUsage({
        workspaceId: params.workspaceId,
        userId: params.userId,
        operation: 'script.revise',
        model: params.model || this.provider.modelName,
        inputChars: params.instruction.length,
        outputChars: 0,
        status: 'FAILED',
        errorCode: classified.code,
        latencyMs: Date.now() - startedAt,
      });
      throw classified;
    }
  }
}
