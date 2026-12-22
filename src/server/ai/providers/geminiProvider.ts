import { GoogleGenAI, type GenerateContentResponseUsageMetadata } from '@google/genai';
import { getModelCatalog, resolveModelProfile, type ModelTier } from '../models/modelRegistry.ts';
import {
  RESEARCH_CHAT_SYSTEM_PROMPT,
  RESEARCH_DISCOVER_SYSTEM_PROMPT,
  SCRIPT_REVISION_SYSTEM_PROMPT,
  buildResearchChatPrompt,
} from '../prompts/aiPrompts.ts';
import {
  AiServiceError,
  classifyGeminiError,
  sanitizeAiTextInput,
} from '../safety/inputGuard.ts';
import {
  GEMINI_RESEARCH_SCHEMA,
  GEMINI_SCRIPT_SCHEMA,
  researchFindingsResponseSchema,
  scriptRevisionResponseSchema,
} from '../schemas/aiSchemas.ts';
import type {
  AiCallResult,
  AiProvider,
  AiProviderOptions,
  AiStreamChunk,
  AiTokenUsage,
  ResearchDiscoverItem,
  ScriptRevisionResult,
  ScriptSceneInput,
  StructuredJsonRequest,
} from './aiProvider.ts';

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_MS = 250;

function extractUsage(meta?: GenerateContentResponseUsageMetadata): AiTokenUsage {
  return {
    promptTokens: Number(meta?.promptTokenCount ?? 0),
    completionTokens: Number(meta?.candidatesTokenCount ?? 0),
    totalTokens: Number(meta?.totalTokenCount ?? 0),
  };
}

function parseJsonStrict(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new AiServiceError(
      502,
      'AI_INVALID_JSON',
      'AI provider returned malformed structured output.',
      'MALFORMED_OUTPUT',
      false
    );
  }
}

export class GeminiAiProvider implements AiProvider {
  public readonly modelName: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseMs: number;

  constructor(options?: {
    modelName?: string;
    timeoutMs?: number;
    maxRetries?: number;
    retryBaseMs?: number;
  }) {
    const catalog = getModelCatalog();
    this.modelName = options?.modelName || catalog.fast.modelId;
    this.timeoutMs = options?.timeoutMs ?? Number(process.env.AI_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
    this.maxRetries = Math.min(3, Math.max(0, options?.maxRetries ?? DEFAULT_MAX_RETRIES));
    this.retryBaseMs = options?.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;
  }

  private createClient(): GoogleGenAI {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new AiServiceError(
        503,
        'AI_UNCONFIGURED',
        'GEMINI_API_KEY is not configured in the server environment.',
        'UNCONFIGURED',
        false
      );
    }
    return new GoogleGenAI({ apiKey });
  }

  public isConfigured(): boolean {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  }

  private resolveModel(defaultTier: ModelTier, options?: AiProviderOptions) {
    try {
      return resolveModelProfile(options?.modelTier ?? defaultTier, options?.model);
    } catch (err) {
      throw new AiServiceError(
        400,
        'AI_UNSUPPORTED_MODEL',
        err instanceof Error ? err.message : 'Unsupported model requested.',
        'INVALID_MODEL',
        false
      );
    }
  }

  private async executeWithRetryAndTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    let lastError: AiServiceError | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const result = await Promise.race([
          operation(controller.signal),
          new Promise<never>((_resolve, reject) => {
            controller.signal.addEventListener(
              'abort',
              () =>
                reject(
                  new AiServiceError(
                    504,
                    'AI_TIMEOUT',
                    'AI provider request timed out. Please retry.',
                    'TIMEOUT',
                    true
                  )
                ),
              { once: true }
            );
          }),
        ]);
        clearTimeout(timer);
        return result;
      } catch (err) {
        clearTimeout(timer);
        const classified = classifyGeminiError(err);
        lastError = classified;

        if (!classified.retryable || attempt >= this.maxRetries) {
          throw classified;
        }

        const backoffMs = this.retryBaseMs * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }

    throw lastError ?? classifyGeminiError(new Error('AI request failed.'));
  }

  public async discoverResearch(
    prompt: string,
    options?: AiProviderOptions
  ): Promise<AiCallResult<ResearchDiscoverItem[]>> {
    const client = this.createClient();
    const profile = this.resolveModel('fast', options);
    const cleanPrompt = sanitizeAiTextInput(prompt, 2000);

    const response = await this.executeWithRetryAndTimeout((signal) =>
      client.models.generateContent({
        model: profile.modelId,
        contents: cleanPrompt,
        config: {
          systemInstruction: RESEARCH_DISCOVER_SYSTEM_PROMPT,
          temperature: profile.defaultTemperature,
          maxOutputTokens: Math.min(2048, profile.capabilities.maxOutputTokens),
          responseMimeType: 'application/json',
          responseSchema: GEMINI_RESEARCH_SCHEMA,
          abortSignal: signal,
        },
      })
    );

    const text = response.text?.trim() ?? '';
    if (!text) {
      throw new AiServiceError(
        502,
        'AI_EMPTY_RESPONSE',
        'Empty response received from AI provider.',
        'MALFORMED_OUTPUT',
        false
      );
    }

    const parsed = researchFindingsResponseSchema.safeParse(parseJsonStrict(text));
    if (!parsed.success) {
      throw new AiServiceError(
        502,
        'AI_SCHEMA_MISMATCH',
        'AI provider returned findings that did not match the expected schema.',
        'MALFORMED_OUTPUT',
        false
      );
    }

    const findings: ResearchDiscoverItem[] = parsed.data.findings.map((item, idx) => ({
      id: `rf-ai-${Date.now()}-${idx}`,
      topic: item.topic.slice(0, 120),
      angle: item.angle.slice(0, 200),
      trendScore: item.trendScore.slice(0, 16),
      relevance: item.relevance.slice(0, 16),
      competition: item.competition,
    }));

    return {
      data: findings,
      model: profile.modelId,
      usage: extractUsage(response.usageMetadata),
    };
  }

  public async chatResearch(
    prompt: string,
    history: Array<{ role: string; text: string }>,
    options?: AiProviderOptions
  ): Promise<AiCallResult<string>> {
    const client = this.createClient();
    const profile = this.resolveModel('fast', options);
    const cleanPrompt = sanitizeAiTextInput(prompt, 2000);
    const contents = buildResearchChatPrompt(cleanPrompt, history);

    const response = await this.executeWithRetryAndTimeout((signal) =>
      client.models.generateContent({
        model: profile.modelId,
        contents,
        config: {
          systemInstruction: RESEARCH_CHAT_SYSTEM_PROMPT,
          temperature: profile.defaultTemperature,
          maxOutputTokens: Math.min(1024, profile.capabilities.maxOutputTokens),
          abortSignal: signal,
        },
      })
    );

    const reply = response.text?.trim() ?? '';
    if (!reply) {
      throw new AiServiceError(
        502,
        'AI_EMPTY_RESPONSE',
        'Empty reply received from AI provider.',
        'MALFORMED_OUTPUT',
        false
      );
    }

    return {
      data: reply,
      model: profile.modelId,
      usage: extractUsage(response.usageMetadata),
    };
  }

  public async *streamResearchChat(
    prompt: string,
    history: Array<{ role: string; text: string }>,
    options?: AiProviderOptions
  ): AsyncIterable<AiStreamChunk> {
    const client = this.createClient();
    const profile = this.resolveModel('fast', options);
    if (!profile.capabilities.streaming) {
      throw new AiServiceError(
        400,
        'AI_STREAMING_UNSUPPORTED',
        `Model "${profile.modelId}" does not support streaming.`,
        'INVALID_MODEL',
        false
      );
    }

    const cleanPrompt = sanitizeAiTextInput(prompt, 2000);
    const contents = buildResearchChatPrompt(cleanPrompt, history);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const stream = await client.models.generateContentStream({
        model: profile.modelId,
        contents,
        config: {
          systemInstruction: RESEARCH_CHAT_SYSTEM_PROMPT,
          temperature: profile.defaultTemperature,
          maxOutputTokens: Math.min(1024, profile.capabilities.maxOutputTokens),
          abortSignal: controller.signal,
        },
      });

      let lastUsage: AiTokenUsage | undefined;
      for await (const chunk of stream) {
        if (chunk.usageMetadata) {
          lastUsage = extractUsage(chunk.usageMetadata);
        }
        const delta = chunk.text ?? '';
        if (delta) {
          yield {
            text: delta,
            done: false,
            model: profile.modelId,
          };
        }
      }

      yield {
        text: '',
        done: true,
        model: profile.modelId,
        usage: lastUsage ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      };
    } catch (err) {
      throw classifyGeminiError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  public async reviseScript(
    instruction: string,
    scenes: ScriptSceneInput[],
    config: Record<string, unknown>,
    options?: AiProviderOptions
  ): Promise<AiCallResult<ScriptRevisionResult>> {
    const client = this.createClient();
    const profile = this.resolveModel('reasoning', options);
    const cleanInstruction = sanitizeAiTextInput(instruction, 1000);

    const sanitizedScenes = scenes.slice(0, 12).map((s, idx) => ({
      id: String(s.id || `sc-${idx + 1}`),
      indexLabel: String(s.indexLabel || `SCENE 0${idx + 1}`),
      timeRange: String(s.timeRange || '00:00–00:30'),
      title: sanitizeAiTextInput(s.title || '', 160),
      visualDirection: sanitizeAiTextInput(s.visualDirection || '', 800),
      narration: sanitizeAiTextInput(s.narration || '', 1200),
    }));

    const response = await this.executeWithRetryAndTimeout((signal) =>
      client.models.generateContent({
        model: profile.modelId,
        contents: JSON.stringify({
          instruction: cleanInstruction,
          config,
          scenes: sanitizedScenes,
        }),
        config: {
          systemInstruction: SCRIPT_REVISION_SYSTEM_PROMPT,
          temperature: profile.defaultTemperature,
          maxOutputTokens: Math.min(8192, profile.capabilities.maxOutputTokens),
          responseMimeType: 'application/json',
          responseSchema: GEMINI_SCRIPT_SCHEMA,
          abortSignal: signal,
        },
      })
    );

    const text = response.text?.trim() ?? '';
    if (!text) {
      throw new AiServiceError(
        502,
        'AI_EMPTY_RESPONSE',
        'Empty response received from AI provider.',
        'MALFORMED_OUTPUT',
        false
      );
    }

    const parsed = scriptRevisionResponseSchema.safeParse(parseJsonStrict(text));
    if (!parsed.success) {
      throw new AiServiceError(
        502,
        'AI_SCHEMA_MISMATCH',
        'AI provider returned script scenes that did not match the expected schema.',
        'MALFORMED_OUTPUT',
        false
      );
    }

    const updatedScenes = parsed.data.updatedScenes.map((s, idx) => {
      const fallback = sanitizedScenes[idx] ?? sanitizedScenes[0];
      return {
        id: s.id || fallback.id,
        indexLabel: s.indexLabel || fallback.indexLabel,
        timeRange: s.timeRange || fallback.timeRange,
        title: s.title.slice(0, 160),
        visualDirection: s.visualDirection.slice(0, 1000),
        narration: s.narration.slice(0, 1500),
      };
    });

    return {
      data: {
        summary: parsed.data.summary,
        updatedScenes,
      },
      model: profile.modelId,
      usage: extractUsage(response.usageMetadata),
    };
  }

  public async generateStructuredJson<T>(
    request: StructuredJsonRequest<T>
  ): Promise<AiCallResult<T>> {
    const client = this.createClient();
    const profile = this.resolveModel(
      request.modelTier ?? 'reasoning',
      request.model ? { model: request.model } : undefined
    );
    const cleanPrompt = sanitizeAiTextInput(request.userPrompt, 12_000);

    const response = await this.executeWithRetryAndTimeout((signal) =>
      client.models.generateContent({
        model: profile.modelId,
        contents: cleanPrompt,
        config: {
          systemInstruction: request.systemInstruction,
          temperature: profile.defaultTemperature,
          maxOutputTokens: Math.min(
            request.maxOutputTokens ?? 4096,
            profile.capabilities.maxOutputTokens
          ),
          responseMimeType: 'application/json',
          responseSchema: request.responseSchema,
          abortSignal: signal,
        },
      })
    );

    const text = response.text?.trim() ?? '';
    if (!text) {
      throw new AiServiceError(
        502,
        'AI_EMPTY_RESPONSE',
        'Empty response received from AI provider.',
        'MALFORMED_OUTPUT',
        false
      );
    }

    const parsed = request.zodSchema.safeParse(parseJsonStrict(text));
    if (!parsed.success) {
      throw new AiServiceError(
        502,
        'AI_SCHEMA_MISMATCH',
        'AI provider returned output that did not match the expected schema.',
        'MALFORMED_OUTPUT',
        false
      );
    }

    return {
      data: parsed.data,
      model: profile.modelId,
      usage: extractUsage(response.usageMetadata),
    };
  }
}

export const defaultAiProvider = new GeminiAiProvider();
