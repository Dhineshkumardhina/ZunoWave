import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import { withTenantDb } from '../../db/prisma.ts';
import type { AiProvider } from '../providers/aiProvider.ts';
import { defaultAiProvider } from '../providers/geminiProvider.ts';
import { sanitizeAiTextInput } from '../safety/inputGuard.ts';
import { assertWithinWorkspaceAiQuota, recordAiUsage } from '../usage/usageTracker.ts';
import {
  formatBrandContextForPrompt,
  getWorkspaceBrandContext,
} from './brandContextService.ts';

export const contentUnderstandingInputSchema = z.object({
  projectId: z.string().uuid().optional(),
  instructions: z.string().trim().min(3).max(3000),
  objective: z.string().trim().min(2).max(300),
  targetAudience: z.string().trim().min(2).max(200),
  platform: z.string().trim().min(2).max(80),
  language: z.string().trim().min(2).max(64).default('English'),
  format: z.string().trim().min(2).max(80),
  duration: z.string().trim().min(2).max(64).default('60 seconds'),
  tone: z.string().trim().min(2).max(120).default('Authoritative & Clear'),
  brandInfo: z.string().trim().max(1000).optional(),
  allowFallback: z.boolean().default(false),
});

export const structuredBriefSchema = z.object({
  coreThesis: z.string().min(1).max(400),
  keyMessages: z.array(z.string().min(1).max(200)).min(1).max(6),
  audiencePainPoints: z.array(z.string().min(1).max(200)).min(1).max(5),
  recommendedHookAngle: z.string().min(1).max(240),
  deliverableConstraints: z.object({
    platform: z.string(),
    format: z.string(),
    duration: z.string(),
    language: z.string(),
    tone: z.string(),
  }),
  ctaDirection: z.string().min(1).max(200),
});

const GEMINI_BRIEF_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    coreThesis: { type: Type.STRING },
    keyMessages: { type: Type.ARRAY, items: { type: Type.STRING } },
    audiencePainPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    recommendedHookAngle: { type: Type.STRING },
    deliverableConstraints: {
      type: Type.OBJECT,
      properties: {
        platform: { type: Type.STRING },
        format: { type: Type.STRING },
        duration: { type: Type.STRING },
        language: { type: Type.STRING },
        tone: { type: Type.STRING },
      },
      required: ['platform', 'format', 'duration', 'language', 'tone'],
    },
    ctaDirection: { type: Type.STRING },
  },
  required: [
    'coreThesis',
    'keyMessages',
    'audiencePainPoints',
    'recommendedHookAngle',
    'deliverableConstraints',
    'ctaDirection',
  ],
};

export type ContentUnderstandingInput = z.infer<typeof contentUnderstandingInputSchema>;
export type StructuredBriefOutput = z.infer<typeof structuredBriefSchema>;

export async function runContentUnderstanding(params: {
  workspaceId: string;
  userId: string;
  input: ContentUnderstandingInput;
  provider?: AiProvider;
}) {
  const provider = params.provider ?? defaultAiProvider;
  const brand = await getWorkspaceBrandContext(params.workspaceId);
  const { input } = params;

  await assertWithinWorkspaceAiQuota(params.workspaceId);
  const startedAt = Date.now();

  let structuredBrief: StructuredBriefOutput;
  let usedModel = 'deterministic-brief-builder';
  let executionMode: 'live-ai' | 'deterministic-fallback' = 'deterministic-fallback';

  if (provider.generateStructuredJson && (provider.isConfigured() || !input.allowFallback)) {
    const prompt = [
      `User Instructions: ${sanitizeAiTextInput(input.instructions, 2000)}`,
      `Objective: ${input.objective}`,
      `Target Audience: ${input.targetAudience}`,
      `Platform: ${input.platform} | Format: ${input.format} | Duration: ${input.duration}`,
      `Language: ${input.language} | Tone: ${input.tone}`,
      input.brandInfo ? `Additional Brand Info: ${input.brandInfo}` : '',
      `\nWorkspace Brand Context:\n${formatBrandContextForPrompt(brand)}`,
    ]
      .filter(Boolean)
      .join('\n');

    const res = await provider.generateStructuredJson({
      systemInstruction:
        'You are the ZunoWave Content Understanding Engine. Convert user requirements and brand guidelines into a crisp, production-ready structured content brief JSON.',
      userPrompt: prompt,
      responseSchema: GEMINI_BRIEF_SCHEMA,
      zodSchema: structuredBriefSchema,
      modelTier: 'fast',
    });

    structuredBrief = res.data;
    usedModel = res.model;
    executionMode = 'live-ai';

    await recordAiUsage({
      workspaceId: params.workspaceId,
      userId: params.userId,
      operation: 'intelligence.understand',
      model: res.model,
      inputChars: prompt.length,
      outputChars: JSON.stringify(structuredBrief).length,
      usage: res.usage,
      status: 'SUCCESS',
      latencyMs: Date.now() - startedAt,
    });
  } else {
    structuredBrief = {
      coreThesis: `${input.objective} for ${input.targetAudience} via ${input.format} on ${input.platform}.`,
      keyMessages: [
        sanitizeAiTextInput(input.instructions, 160),
        `Aligned with ${brand.brandName} voice (${brand.brandVoice})`,
      ],
      audiencePainPoints: [
        `${input.targetAudience} need clear proof in the first 5 seconds`,
      ],
      recommendedHookAngle: `Direct visual proof tailored for ${input.platform}`,
      deliverableConstraints: {
        platform: input.platform,
        format: input.format,
        duration: input.duration,
        language: input.language,
        tone: input.tone,
      },
      ctaDirection: `Drive ${input.objective.toLowerCase()}`,
    };
  }

  const saved = await withTenantDb(params.workspaceId, async (tx) => {
    const prevCount = await tx.contentBrief.count({
      where: { projectId: input.projectId ?? null },
    });
    return tx.contentBrief.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: input.projectId ?? null,
        createdById: params.userId,
        version: prevCount + 1,
        objective: input.objective,
        targetAudience: input.targetAudience,
        platform: input.platform,
        language: input.language,
        format: input.format,
        duration: input.duration,
        tone: input.tone,
        structuredBrief: structuredBrief as object,
      },
    });
  });

  return {
    brief: saved,
    structuredBrief,
    model: usedModel,
    executionMode,
  };
}
