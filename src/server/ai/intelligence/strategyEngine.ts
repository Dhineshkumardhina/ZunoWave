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

export const strategyEngineInputSchema = z.object({
  objective: z.string().trim().min(2).max(300),
  targetAudience: z.string().trim().max(200).default('Marketing Leads'),
  platforms: z.array(z.enum(['YouTube', 'Reels', 'LinkedIn', 'TikTok'])).min(1).max(4).default(['YouTube', 'Reels']),
  researchContext: z.string().trim().max(2000).optional(),
  persistCalendarSlots: z.boolean().default(true),
  allowFallback: z.boolean().default(false),
});

const strategyPlanSchema = z.object({
  audiencePositioning: z.string().min(1).max(500),
  pillars: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        mixPercent: z.number().int().min(5).max(100),
        goal: z.string().min(1).max(200),
      })
    )
    .min(1)
    .max(5),
  themes: z.array(z.string().min(1).max(160)).min(1).max(6),
  platformStrategies: z
    .array(
      z.object({
        platform: z.string().min(1).max(64),
        formatFocus: z.string().min(1).max(160),
        cadence: z.string().min(1).max(80),
      })
    )
    .min(1)
    .max(4),
  campaigns: z
    .array(
      z.object({
        name: z.string().min(1).max(160),
        concept: z.string().min(1).max(300),
      })
    )
    .min(1)
    .max(4),
  calendarSuggestions: z
    .array(
      z.object({
        scheduledDate: z.string().min(1).max(32),
        platform: z.enum(['YouTube', 'Reels', 'LinkedIn', 'TikTok']),
        title: z.string().min(1).max(160),
        pillar: z.string().min(1).max(120),
      })
    )
    .min(1)
    .max(6),
});

const GEMINI_STRATEGY_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    audiencePositioning: { type: Type.STRING },
    pillars: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          mixPercent: { type: Type.INTEGER },
          goal: { type: Type.STRING },
        },
        required: ['name', 'mixPercent', 'goal'],
      },
    },
    themes: { type: Type.ARRAY, items: { type: Type.STRING } },
    platformStrategies: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          platform: { type: Type.STRING },
          formatFocus: { type: Type.STRING },
          cadence: { type: Type.STRING },
        },
        required: ['platform', 'formatFocus', 'cadence'],
      },
    },
    campaigns: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          concept: { type: Type.STRING },
        },
        required: ['name', 'concept'],
      },
    },
    calendarSuggestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          scheduledDate: { type: Type.STRING },
          platform: { type: Type.STRING, enum: ['YouTube', 'Reels', 'LinkedIn', 'TikTok'] },
          title: { type: Type.STRING },
          pillar: { type: Type.STRING },
        },
        required: ['scheduledDate', 'platform', 'title', 'pillar'],
      },
    },
  },
  required: [
    'audiencePositioning',
    'pillars',
    'themes',
    'platformStrategies',
    'campaigns',
    'calendarSuggestions',
  ],
};

export async function runStrategyEngine(params: {
  workspaceId: string;
  userId: string;
  input: z.infer<typeof strategyEngineInputSchema>;
  provider?: AiProvider;
}) {
  const provider = params.provider ?? defaultAiProvider;
  const brand = await getWorkspaceBrandContext(params.workspaceId);
  const { input } = params;

  await assertWithinWorkspaceAiQuota(params.workspaceId);
  const startedAt = Date.now();

  let plan: z.infer<typeof strategyPlanSchema>;
  let usedModel = 'deterministic-strategy-engine';
  let executionMode: 'live-ai' | 'deterministic-fallback' = 'deterministic-fallback';

  if (provider.generateStructuredJson && (provider.isConfigured() || !input.allowFallback)) {
    const prompt = [
      `Objective: ${sanitizeAiTextInput(input.objective, 300)}`,
      `Target Audience: ${input.targetAudience}`,
      `Target Platforms: ${input.platforms.join(', ')}`,
      input.researchContext ? `Research Context:\n${sanitizeAiTextInput(input.researchContext, 1500)}` : '',
      `\nWorkspace Brand Context:\n${formatBrandContextForPrompt(brand)}`,
    ]
      .filter(Boolean)
      .join('\n');

    const res = await provider.generateStructuredJson({
      systemInstruction:
        'You are the ZunoWave Content Strategy Engine. Generate content pillars, themes, platform-specific strategies, campaign concepts, audience positioning, and calendar suggestions.',
      userPrompt: prompt,
      responseSchema: GEMINI_STRATEGY_SCHEMA,
      zodSchema: strategyPlanSchema,
      modelTier: 'reasoning',
    });

    plan = res.data;
    usedModel = res.model;
    executionMode = 'live-ai';

    await recordAiUsage({
      workspaceId: params.workspaceId,
      userId: params.userId,
      operation: 'intelligence.strategy.generate',
      model: res.model,
      inputChars: prompt.length,
      outputChars: JSON.stringify(plan).length,
      usage: res.usage,
      status: 'SUCCESS',
      latencyMs: Date.now() - startedAt,
    });
  } else {
    plan = {
      audiencePositioning: `Position ${brand.brandName} as the trusted authority helping ${input.targetAudience} achieve ${input.objective}.`,
      pillars: [
        { name: 'Education & Workflows', mixPercent: 50, goal: input.objective },
        { name: 'Product Proof & Demos', mixPercent: 30, goal: 'Build buyer confidence' },
        { name: 'Customer Stories', mixPercent: 20, goal: 'Social proof' },
      ],
      themes: ['Before-vs-After Production Velocity', 'Behind the Studio Workflow'],
      platformStrategies: input.platforms.map((p) => ({
        platform: p,
        formatFocus: p === 'YouTube' ? '4-6 min deep-dive' : '45s vertical hook clip',
        cadence: '2x weekly',
      })),
      campaigns: [
        {
          name: `${input.objective.slice(0, 40)} Wave`,
          concept: `Multi-channel sprint tailored for ${input.targetAudience}`,
        },
      ],
      calendarSuggestions: input.platforms.map((p, idx) => ({
        scheduledDate: `Week ${idx + 1}`,
        platform: p,
        title: `${p} Launch Spotlight: ${input.objective.slice(0, 48)}`,
        pillar: 'Education & Workflows',
      })),
    };
  }

  const savedPlan = await withTenantDb(params.workspaceId, async (tx) => {
    const count = await tx.contentStrategyPlan.count();
    const createdPlan = await tx.contentStrategyPlan.create({
      data: {
        workspaceId: params.workspaceId,
        createdById: params.userId,
        version: count + 1,
        objective: input.objective,
        audiencePositioning: plan.audiencePositioning,
        pillars: plan.pillars as object,
        themes: plan.themes as object,
        platformStrategies: plan.platformStrategies as object,
        campaigns: plan.campaigns as object,
        calendarSuggestions: plan.calendarSuggestions as object,
      },
    });

    if (input.persistCalendarSlots) {
      for (const slot of plan.calendarSuggestions) {
        await tx.strategySlot.create({
          data: {
            workspaceId: params.workspaceId,
            createdById: params.userId,
            scheduledDate: slot.scheduledDate,
            platform: slot.platform,
            title: slot.title,
            audience: input.targetAudience,
            pillar: slot.pillar,
            campaign: plan.campaigns[0]?.name ?? null,
          },
        });
      }
    }

    return createdPlan;
  });

  return {
    strategyPlan: savedPlan,
    model: usedModel,
    executionMode,
  };
}
