import type { Schema } from '@google/genai';
import type { ZodType } from 'zod';
import type { ModelTier } from '../models/modelRegistry.ts';

export interface AiTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ResearchDiscoverItem {
  id: string;
  topic: string;
  angle: string;
  trendScore: string;
  relevance: string;
  competition: 'Low' | 'Medium' | 'High';
}

export interface ScriptSceneInput {
  id: string;
  indexLabel: string;
  timeRange: string;
  title: string;
  visualDirection: string;
  narration: string;
}

export interface ScriptRevisionResult {
  summary: string;
  updatedScenes: ScriptSceneInput[];
}

export interface AiCallResult<T> {
  data: T;
  model: string;
  usage: AiTokenUsage;
}

export interface AiProviderOptions {
  modelTier?: ModelTier;
  model?: string;
}

export interface AiStreamChunk {
  text: string;
  done: boolean;
  model: string;
  usage?: AiTokenUsage;
}

export interface StructuredJsonRequest<T> {
  systemInstruction: string;
  userPrompt: string;
  responseSchema: Schema;
  zodSchema: ZodType<T>;
  modelTier?: ModelTier;
  model?: string;
  maxOutputTokens?: number;
}

export interface AiProvider {
  readonly modelName: string;
  isConfigured(): boolean;
  generateStructuredJson?<T>(request: StructuredJsonRequest<T>): Promise<AiCallResult<T>>;
  discoverResearch(
    prompt: string,
    options?: AiProviderOptions
  ): Promise<AiCallResult<ResearchDiscoverItem[]>>;
  chatResearch(
    prompt: string,
    history: Array<{ role: string; text: string }>,
    options?: AiProviderOptions
  ): Promise<AiCallResult<string>>;
  streamResearchChat?(
    prompt: string,
    history: Array<{ role: string; text: string }>,
    options?: AiProviderOptions
  ): AsyncIterable<AiStreamChunk>;
  reviseScript(
    instruction: string,
    scenes: ScriptSceneInput[],
    config: Record<string, unknown>,
    options?: AiProviderOptions
  ): Promise<AiCallResult<ScriptRevisionResult>>;
}
