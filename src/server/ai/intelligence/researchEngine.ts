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

export const researchEngineInputSchema = z.object({
  mode: z.enum(['discover', 'expand', 'summarize']).default('discover'),
  topic: z.string().trim().min(2).max(2000),
  audience: z.string().trim().max(160).default('Marketing Leads'),
  platform: z.string().trim().max(80).default('YouTube 16:9'),
  allowFallback: z.boolean().default(false),
});

const researchSynthesisSchema = z.object({
  summary: z.string().min(1).max(600),
  audienceInterests: z.array(z.string().min(1).max(200)).min(1).max(5),
  findings: z
    .array(
      z.object({
        topic: z.string().min(1).max(160),
        angle: z.string().min(1).max(300),
        trendScore: z.string().min(1).max(32),
        relevance: z.string().min(1).max(32),
        competition: z.enum(['Low', 'Medium', 'High']),
        confidenceScore: z.number().int().min(1).max(100),
      })
    )
    .min(1)
    .max(5),
});

const GEMINI_RESEARCH_ENGINE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    audienceInterests: { type: Type.ARRAY, items: { type: Type.STRING } },
    findings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          angle: { type: Type.STRING },
          trendScore: { type: Type.STRING },
          relevance: { type: Type.STRING },
          competition: { type: Type.STRING, enum: ['Low', 'Medium', 'High'] },
          confidenceScore: { type: Type.INTEGER },
        },
        required: [
          'topic',
          'angle',
          'trendScore',
          'relevance',
          'competition',
          'confidenceScore',
        ],
      },
    },
  },
  required: ['summary', 'audienceInterests', 'findings'],
};

export async function runResearchEngine(params: {
  workspaceId: string;
  userId: string;
  input: z.infer<typeof researchEngineInputSchema>;
  provider?: AiProvider;
}) {
  const provider = params.provider ?? defaultAiProvider;
  const brand = await getWorkspaceBrandContext(params.workspaceId);
  const { input } = params;

  await assertWithinWorkspaceAiQuota(params.workspaceId);
  const startedAt = Date.now();

  let synthesis: z.infer<typeof researchSynthesisSchema>;
  let usedModel = 'deterministic-research-synthesis';
  let executionMode: 'live-ai' | 'deterministic-fallback' = 'deterministic-fallback';

  // Honest source tracking: no live web search connector is wired yet, so citations remain []
  // and sourceType explicitly flags MODEL_SYNTHESIS_NO_LIVE_WEB (never fabricates URLs).
  const sourceType = 'MODEL_SYNTHESIS_NO_LIVE_WEB';

  if (provider.generateStructuredJson && (provider.isConfigured() || !input.allowFallback)) {
    const prompt = [
      `Research Mode: ${input.mode}`,
      `Topic / Query: ${sanitizeAiTextInput(input.topic, 1800)}`,
      `Target Audience: ${input.audience}`,
      `Platform: ${input.platform}`,
      `\nWorkspace Brand Context:\n${formatBrandContextForPrompt(brand)}`,
      '\nIMPORTANT: Do NOT invent or fabricate external URLs or citations. Base analysis on domain knowledge and clearly assign realistic confidenceScore (0-100).',
    ].join('\n');

    const res = await provider.generateStructuredJson({
      systemInstruction:
        'You are the ZunoWave Research Engine. Expand topics, analyze audience interests, summarize opportunities, and output structured JSON without fabricating citations.',
      userPrompt: prompt,
      responseSchema: GEMINI_RESEARCH_ENGINE_SCHEMA,
      zodSchema: researchSynthesisSchema,
      modelTier: 'fast',
    });

    synthesis = res.data;
    usedModel = res.model;
    executionMode = 'live-ai';

    await recordAiUsage({
      workspaceId: params.workspaceId,
      userId: params.userId,
      operation: `intelligence.research.${input.mode}`,
      model: res.model,
      inputChars: prompt.length,
      outputChars: JSON.stringify(synthesis).length,
      usage: res.usage,
      status: 'SUCCESS',
      latencyMs: Date.now() - startedAt,
    });
  } else {
    const cleanTopic = sanitizeAiTextInput(input.topic, 120);
    synthesis = {
      summary: `[Deterministic Preview — No Live Web Search] Synthesized ${input.mode} angles for "${cleanTopic}" targeting ${input.audience} on ${input.platform}.`,
      audienceInterests: [
        `${input.audience} looking for concrete ${cleanTopic} benchmarks`,
        `Step-by-step workflows for ${input.platform}`,
      ],
      findings: [
        {
          topic: `${cleanTopic}: Core Breakdown`,
          angle: `Actionable ${input.platform} hook for ${input.audience}`,
          trendScore: '84/100',
          relevance: '90%',
          competition: 'Low',
          confidenceScore: 60,
        },
        {
          topic: `${cleanTopic}: Common Pitfalls`,
          angle: `3 mistakes ${input.audience} avoid`,
          trendScore: '79/100',
          relevance: '86%',
          competition: 'Medium',
          confidenceScore: 58,
        },
      ],
    };
  }

  const persistedFindings = await withTenantDb(params.workspaceId, async (tx) => {
    const created = [];
    for (const f of synthesis.findings) {
      created.push(
        await tx.researchFinding.create({
          data: {
            workspaceId: params.workspaceId,
            createdById: params.userId,
            topic: f.topic,
            angle: f.angle,
            trendScore: f.trendScore,
            relevance: f.relevance,
            competition: f.competition,
            platform: input.platform,
            audience: input.audience,
            source: executionMode === 'live-ai' ? 'gemini' : 'manual',
            sourceType,
            confidenceScore: f.confidenceScore,
            citations: [],
            summary: synthesis.summary,
          },
        })
      );
    }
    return created;
  });

  return {
    summary: synthesis.summary,
    audienceInterests: synthesis.audienceInterests,
    sourceType,
    citations: [] as string[],
    findings: persistedFindings,
    model: usedModel,
    executionMode,
  };
}
