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

export const repurposeInputSchema = z.object({
  sourceType: z.enum(['youtube_video', 'blog', 'podcast_transcript', 'long_form']),
  sourceTitle: z.string().trim().min(2).max(200),
  sourceContent: z.string().trim().min(20).max(12_000),
  targetPlatform: z.enum(['Instagram Reel', 'LinkedIn', 'YouTube Shorts', 'TikTok']),
  targetFormat: z.string().trim().min(2).max(80).default('Short-Form Video Script'),
  allowFallback: z.boolean().default(false),
});

const repurposedSchema = z.object({
  title: z.string().min(1).max(200),
  hook: z.string().min(1).max(400),
  body: z.string().min(1).max(3000),
  cta: z.string().min(1).max(300),
  scenes: z
    .array(
      z.object({
        indexLabel: z.string().min(1).max(32),
        visualDirection: z.string().min(1).max(600),
        narration: z.string().min(1).max(800),
      })
    )
    .min(1)
    .max(5),
});

const GEMINI_REPURPOSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    hook: { type: Type.STRING },
    body: { type: Type.STRING },
    cta: { type: Type.STRING },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          indexLabel: { type: Type.STRING },
          visualDirection: { type: Type.STRING },
          narration: { type: Type.STRING },
        },
        required: ['indexLabel', 'visualDirection', 'narration'],
      },
    },
  },
  required: ['title', 'hook', 'body', 'cta', 'scenes'],
};

export async function runRepurposingEngine(params: {
  workspaceId: string;
  userId: string;
  input: z.infer<typeof repurposeInputSchema>;
  provider?: AiProvider;
}) {
  const provider = params.provider ?? defaultAiProvider;
  const brand = await getWorkspaceBrandContext(params.workspaceId);
  const { input } = params;

  await assertWithinWorkspaceAiQuota(params.workspaceId);
  const startedAt = Date.now();

  let output: z.infer<typeof repurposedSchema>;
  let usedModel = 'deterministic-repurposing-engine';
  let executionMode: 'live-ai' | 'deterministic-fallback' = 'deterministic-fallback';

  if (provider.generateStructuredJson && (provider.isConfigured() || !input.allowFallback)) {
    const prompt = [
      `Source Type: ${input.sourceType}`,
      `Source Title: ${sanitizeAiTextInput(input.sourceTitle, 200)}`,
      `Target Platform: ${input.targetPlatform} (${input.targetFormat})`,
      `Source Content:\n${sanitizeAiTextInput(input.sourceContent, 8000)}`,
      `\nWorkspace Brand Context:\n${formatBrandContextForPrompt(brand)}`,
    ].join('\n');

    const res = await provider.generateStructuredJson({
      systemInstruction:
        'You are the ZunoWave Content Repurposing Engine. Transform the source material into a native, high-retention deliverable for the target platform while preserving brand voice.',
      userPrompt: prompt,
      responseSchema: GEMINI_REPURPOSE_SCHEMA,
      zodSchema: repurposedSchema,
      modelTier: 'long_form',
    });

    output = res.data;
    usedModel = res.model;
    executionMode = 'live-ai';

    await recordAiUsage({
      workspaceId: params.workspaceId,
      userId: params.userId,
      operation: 'intelligence.repurpose',
      model: res.model,
      inputChars: prompt.length,
      outputChars: JSON.stringify(output).length,
      usage: res.usage,
      status: 'SUCCESS',
      latencyMs: Date.now() - startedAt,
    });
  } else {
    const excerpt = sanitizeAiTextInput(input.sourceContent, 240);
    output = {
      title: `${input.sourceTitle} — ${input.targetPlatform} Edition`,
      hook: `From our ${input.sourceType.replace('_', ' ')}: the 1 insight ${brand.targetAudience} need right now.`,
      body: `${excerpt}... Adapted natively for ${input.targetPlatform} (${input.targetFormat}).`,
      cta: `Save this ${input.targetPlatform} post and watch the full breakdown.`,
      scenes: [
        {
          indexLabel: 'CLIP 01',
          visualDirection: `Vertical 9:16 crop with dynamic captions for ${input.targetPlatform}`,
          narration: excerpt.slice(0, 180),
        },
      ],
    };
  }

  const saved = await withTenantDb(params.workspaceId, async (tx) => {
    const count = await tx.repurposedOutput.count({
      where: { targetPlatform: input.targetPlatform },
    });
    return tx.repurposedOutput.create({
      data: {
        workspaceId: params.workspaceId,
        createdById: params.userId,
        version: count + 1,
        sourceType: input.sourceType,
        targetPlatform: input.targetPlatform,
        targetFormat: input.targetFormat,
        title: output.title,
        hook: output.hook,
        body: output.body,
        scenesJson: output.scenes as object,
        cta: output.cta,
      },
    });
  });

  return {
    repurposed: saved,
    model: usedModel,
    executionMode,
  };
}
