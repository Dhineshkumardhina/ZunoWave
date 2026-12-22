import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import { PERMISSIONS } from '../../authz/permissions.ts';
import { evaluateBrandCompliance } from '../intelligence/brandContextService.ts';
import type { AiTokenUsage } from '../providers/aiProvider.ts';
import type { AgentId, SpecialistAgentDefinition } from './types.ts';

const EMPTY_USAGE: AiTokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

function shouldFallback(
  provider: { isConfigured(): boolean; generateStructuredJson?: unknown },
  allowFallback: boolean
): boolean {
  if (provider.isConfigured() && typeof provider.generateStructuredJson === 'function') return false;
  if (allowFallback) return true;
  throw new Error('GEMINI_API_KEY is not configured and allowFallback is false.');
}

// 1. Research Agent
const researchAgentInput = z.object({
  objective: z.string().min(2).max(500),
  platform: z.string().min(2).max(80),
});
const researchAgentOutput = z.object({
  topics: z.array(z.string()).min(1).max(6),
  competitiveAngles: z.array(z.string()).min(1).max(5),
  sourceType: z.literal('MODEL_SYNTHESIS_NO_LIVE_WEB'),
  confidenceScore: z.number().min(0).max(100),
  citations: z.array(z.string()).max(0),
});
const RESEARCH_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    topics: { type: Type.ARRAY, items: { type: Type.STRING } },
    competitiveAngles: { type: Type.ARRAY, items: { type: Type.STRING } },
    confidenceScore: { type: Type.INTEGER },
  },
  required: ['topics', 'competitiveAngles', 'confidenceScore'],
};

// 2. Audience Intelligence Agent
const audienceInput = z.object({
  objective: z.string().min(2).max(500),
  targetAudience: z.string().min(2).max(300),
  platform: z.string().min(2).max(80),
});
const audienceOutput = z.object({
  primaryPersona: z.string().min(1),
  painPoints: z.array(z.string()).min(1).max(5),
  hookTriggers: z.array(z.string()).min(1).max(5),
  recommendedTone: z.string().min(1),
});
const AUDIENCE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    primaryPersona: { type: Type.STRING },
    painPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    hookTriggers: { type: Type.ARRAY, items: { type: Type.STRING } },
    recommendedTone: { type: Type.STRING },
  },
  required: ['primaryPersona', 'painPoints', 'hookTriggers', 'recommendedTone'],
};

// 3. Strategy Agent
const strategyInput = z.object({
  objective: z.string().min(2).max(500),
  platform: z.string().min(2).max(80),
});
const strategyOutput = z.object({
  positioning: z.string().min(1),
  pillars: z.array(z.string()).min(1).max(5),
  recommendedCadence: z.string().min(1),
  campaignHook: z.string().min(1),
});
const STRATEGY_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    positioning: { type: Type.STRING },
    pillars: { type: Type.ARRAY, items: { type: Type.STRING } },
    recommendedCadence: { type: Type.STRING },
    campaignHook: { type: Type.STRING },
  },
  required: ['positioning', 'pillars', 'recommendedCadence', 'campaignHook'],
};

// 4. Scriptwriting Agent
const scriptInput = z.object({
  objective: z.string().min(2).max(500),
  platform: z.string().min(2).max(80),
  format: z.string().min(2).max(80),
});
const scriptOutput = z.object({
  hook: z.string().min(1),
  scenes: z
    .array(
      z.object({
        indexLabel: z.string(),
        title: z.string(),
        narration: z.string(),
        visualDirection: z.string(),
      })
    )
    .min(1)
    .max(6),
  cta: z.string().min(1),
});
const SCRIPT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    hook: { type: Type.STRING },
    cta: { type: Type.STRING },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          indexLabel: { type: Type.STRING },
          title: { type: Type.STRING },
          narration: { type: Type.STRING },
          visualDirection: { type: Type.STRING },
        },
        required: ['indexLabel', 'title', 'narration', 'visualDirection'],
      },
    },
  },
  required: ['hook', 'cta', 'scenes'],
};

// 5. SEO Agent
const seoInput = z.object({
  objective: z.string().min(2).max(500),
  platform: z.string().min(2).max(80),
});
const seoOutput = z.object({
  primaryKeyword: z.string().min(1),
  secondaryKeywords: z.array(z.string()).min(1).max(8),
  titleVariants: z.array(z.string()).min(1).max(4),
  metaDescription: z.string().min(1).max(200),
});
const SEO_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    primaryKeyword: { type: Type.STRING },
    secondaryKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
    titleVariants: { type: Type.ARRAY, items: { type: Type.STRING } },
    metaDescription: { type: Type.STRING },
  },
  required: ['primaryKeyword', 'secondaryKeywords', 'titleVariants', 'metaDescription'],
};

// 6. Content Optimization Agent
const optimizationInput = z.object({
  platform: z.string().min(2).max(80),
  format: z.string().min(2).max(80),
});
const optimizationOutput = z.object({
  retentionScoreEstimate: z.number().min(0).max(100),
  pacingRecommendations: z.array(z.string()).min(1).max(5),
  optimizedOpeningHook: z.string().min(1),
});
const OPTIMIZATION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    retentionScoreEstimate: { type: Type.INTEGER },
    pacingRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
    optimizedOpeningHook: { type: Type.STRING },
  },
  required: ['retentionScoreEstimate', 'pacingRecommendations', 'optimizedOpeningHook'],
};

// 7. Quality Assurance Agent
const qaInput = z.object({
  objective: z.string().min(2).max(500),
});
const qaOutput = z.object({
  overallScore: z.number().min(0).max(100),
  brandComplianceNotes: z.array(z.string()).min(1),
  citationIntegrityPassed: z.boolean(),
  readyForHumanReview: z.boolean(),
  canAutonomousPublish: z.literal(false),
});

export const SPECIALIST_AGENTS: Record<AgentId, SpecialistAgentDefinition> = {
  'research-agent': {
    id: 'research-agent',
    name: 'Research Agent',
    responsibility: 'Synthesize topic opportunities and competitive angles without fabricating citations.',
    requiredPermission: PERMISSIONS.AI_RUN,
    canAutonomousPublish: false,
    defaultTimeoutMs: 25_000,
    maxRetries: 2,
    inputSchema: researchAgentInput,
    outputSchema: researchAgentOutput,
    async execute(ctx, rawInput) {
      const input = researchAgentInput.parse(rawInput);
      if (shouldFallback(ctx.provider, ctx.allowFallback)) {
        const existingTopics = ctx.memory.recentResearch.slice(0, 2).map((r) => r.topic);
        const output = researchAgentOutput.parse({
          topics: [
            ...existingTopics,
            `${input.platform} workflow breakdown for ${input.objective.slice(0, 60)}`,
            `Benchmarking creative velocity for ${ctx.memory.brand.brandName}`,
          ].slice(0, 4),
          competitiveAngles: [
            'Lead with quantified before/after turnaround metrics',
            'Show human-in-the-loop approval guardrails as a differentiator',
          ],
          sourceType: 'MODEL_SYNTHESIS_NO_LIVE_WEB',
          confidenceScore: 68,
          citations: [],
        });
        return {
          output,
          model: 'deterministic-fallback',
          executionMode: 'deterministic-fallback',
          usage: EMPTY_USAGE,
          outputMetadata: { topicCount: output.topics.length, sourceType: output.sourceType },
        };
      }

      const res = await ctx.provider.generateStructuredJson!({
        modelTier: 'fast',
        systemInstruction:
          'You are the ZunoWave Research Agent. Never fabricate URLs or external citations.',
        userPrompt: `Objective: ${input.objective}\nPlatform: ${input.platform}\nBrand: ${ctx.memory.brand.brandName}`,
        zodSchema: z.object({
          topics: z.array(z.string()).min(1).max(6),
          competitiveAngles: z.array(z.string()).min(1).max(5),
          confidenceScore: z.number().min(0).max(100),
        }),
        responseSchema: RESEARCH_SCHEMA,
      });
      const output = researchAgentOutput.parse({
        ...res.data,
        sourceType: 'MODEL_SYNTHESIS_NO_LIVE_WEB',
        citations: [],
      });
      return {
        output,
        model: res.model,
        executionMode: 'live-ai',
        usage: res.usage,
        outputMetadata: { topicCount: output.topics.length, sourceType: output.sourceType },
      };
    },
  },

  'audience-intelligence-agent': {
    id: 'audience-intelligence-agent',
    name: 'Audience Intelligence Agent',
    responsibility: 'Analyze target personas, pain points, and psychological hook triggers.',
    requiredPermission: PERMISSIONS.AI_RUN,
    canAutonomousPublish: false,
    defaultTimeoutMs: 25_000,
    maxRetries: 2,
    inputSchema: audienceInput,
    outputSchema: audienceOutput,
    async execute(ctx, rawInput) {
      const input = audienceInput.parse(rawInput);
      if (shouldFallback(ctx.provider, ctx.allowFallback)) {
        const output = audienceOutput.parse({
          primaryPersona: `${input.targetAudience} on ${input.platform}`,
          painPoints: [
            'Fragmented briefs causing multi-day script revisions',
            'Inconsistent brand voice across channels and client workspaces',
          ],
          hookTriggers: [
            'Show exact time-saved in the first 5 seconds',
            'Contrast manual chaos vs. structured approval flow',
          ],
          recommendedTone: ctx.memory.brand.brandVoice,
        });
        return {
          output,
          model: 'deterministic-fallback',
          executionMode: 'deterministic-fallback',
          usage: EMPTY_USAGE,
          outputMetadata: { painPointsCount: output.painPoints.length },
        };
      }

      const res = await ctx.provider.generateStructuredJson!({
        modelTier: 'fast',
        systemInstruction: 'You are the ZunoWave Audience Intelligence Agent.',
        userPrompt: `Objective: ${input.objective}\nTarget Audience: ${input.targetAudience}\nPlatform: ${input.platform}`,
        zodSchema: audienceOutput,
        responseSchema: AUDIENCE_SCHEMA,
      });
      return {
        output: res.data,
        model: res.model,
        executionMode: 'live-ai',
        usage: res.usage,
        outputMetadata: { painPointsCount: res.data.painPoints.length },
      };
    },
  },

  'strategy-agent': {
    id: 'strategy-agent',
    name: 'Strategy Agent',
    responsibility: 'Synthesize research and audience insights into positioning and campaign pillars.',
    requiredPermission: PERMISSIONS.AI_RUN,
    canAutonomousPublish: false,
    defaultTimeoutMs: 25_000,
    maxRetries: 2,
    inputSchema: strategyInput,
    outputSchema: strategyOutput,
    async execute(ctx, rawInput) {
      const input = strategyInput.parse(rawInput);
      const research = ctx.upstreamOutputs['research-agent'] as
        | z.infer<typeof researchAgentOutput>
        | undefined;
      const audience = ctx.upstreamOutputs['audience-intelligence-agent'] as
        | z.infer<typeof audienceOutput>
        | undefined;

      if (shouldFallback(ctx.provider, ctx.allowFallback)) {
        const output = strategyOutput.parse({
          positioning: `${ctx.memory.brand.brandName} empowers ${audience?.primaryPersona ?? ctx.memory.brand.targetAudience} to deliver ${input.objective}.`,
          pillars: [
            research?.topics[0] ?? 'Workflow Education',
            'Product Craft & Live Proof',
            'Governance & Human Approval',
          ],
          recommendedCadence: `2x weekly on ${input.platform}`,
          campaignHook:
            audience?.hookTriggers[0] ?? 'Cut production cycles from days to hours.',
        });
        return {
          output,
          model: 'deterministic-fallback',
          executionMode: 'deterministic-fallback',
          usage: EMPTY_USAGE,
          outputMetadata: { pillarCount: output.pillars.length },
        };
      }

      const res = await ctx.provider.generateStructuredJson!({
        modelTier: 'reasoning',
        systemInstruction: 'You are the ZunoWave Strategy Agent.',
        userPrompt: `Objective: ${input.objective}\nPlatform: ${input.platform}\nResearch Topics: ${(research?.topics ?? []).join('; ')}\nPersona: ${audience?.primaryPersona ?? ''}`,
        zodSchema: strategyOutput,
        responseSchema: STRATEGY_SCHEMA,
      });
      return {
        output: res.data,
        model: res.model,
        executionMode: 'live-ai',
        usage: res.usage,
        outputMetadata: { pillarCount: res.data.pillars.length },
      };
    },
  },

  'scriptwriting-agent': {
    id: 'scriptwriting-agent',
    name: 'Scriptwriting Agent',
    responsibility: 'Author structured multi-scene production scripts aligned with brand guidelines.',
    requiredPermission: PERMISSIONS.AI_RUN,
    canAutonomousPublish: false,
    defaultTimeoutMs: 30_000,
    maxRetries: 2,
    inputSchema: scriptInput,
    outputSchema: scriptOutput,
    async execute(ctx, rawInput) {
      const input = scriptInput.parse(rawInput);
      const strategy = ctx.upstreamOutputs['strategy-agent'] as
        | z.infer<typeof strategyOutput>
        | undefined;
      const preferredHint =
        ctx.memory.brand.preferredVocab.length > 0
          ? ` (${ctx.memory.brand.preferredVocab[0]})`
          : '';

      if (shouldFallback(ctx.provider, ctx.allowFallback)) {
        const output = scriptOutput.parse({
          hook: strategy?.campaignHook ?? `How ${ctx.memory.brand.brandName} transforms ${input.platform} production`,
          scenes: [
            {
              indexLabel: 'SCENE 01',
              title: 'Pattern-Interrupt Hook',
              narration: `${strategy?.campaignHook ?? input.objective}${preferredHint}.`,
              visualDirection: `Tight studio opener tailored for ${input.format}.`,
            },
            {
              indexLabel: 'SCENE 02',
              title: 'Structured Proof & Workflow',
              narration: `Positioning: ${strategy?.positioning ?? input.objective}`,
              visualDirection: 'Screen capture walkthrough of research-to-script handoff.',
            },
            {
              indexLabel: 'SCENE 03',
              title: 'Human Review & CTA',
              narration: 'Every deliverable passes brand QA and human approval before release.',
              visualDirection: 'End card with clear next-step CTA.',
            },
          ],
          cta: `Start your ${ctx.memory.brand.brandName} workflow today.`,
        });
        return {
          output,
          model: 'deterministic-fallback',
          executionMode: 'deterministic-fallback',
          usage: EMPTY_USAGE,
          outputMetadata: { sceneCount: output.scenes.length, format: input.format },
        };
      }

      const res = await ctx.provider.generateStructuredJson!({
        modelTier: 'long_form',
        systemInstruction: `You are the ZunoWave Scriptwriting Agent. Brand Voice: ${ctx.memory.brand.brandVoice}. Restricted terms: ${ctx.memory.brand.restrictedVocab.join(', ') || 'none'}.`,
        userPrompt: `Objective: ${input.objective}\nPlatform: ${input.platform}\nFormat: ${input.format}\nStrategy Positioning: ${strategy?.positioning ?? ''}`,
        zodSchema: scriptOutput,
        responseSchema: SCRIPT_SCHEMA,
      });
      return {
        output: res.data,
        model: res.model,
        executionMode: 'live-ai',
        usage: res.usage,
        outputMetadata: { sceneCount: res.data.scenes.length, format: input.format },
      };
    },
  },

  'seo-agent': {
    id: 'seo-agent',
    name: 'SEO Agent',
    responsibility: 'Generate search keywords, title variants, and metadata for discoverability.',
    requiredPermission: PERMISSIONS.AI_RUN,
    canAutonomousPublish: false,
    defaultTimeoutMs: 20_000,
    maxRetries: 2,
    inputSchema: seoInput,
    outputSchema: seoOutput,
    async execute(ctx, rawInput) {
      const input = seoInput.parse(rawInput);
      const script = ctx.upstreamOutputs['scriptwriting-agent'] as
        | z.infer<typeof scriptOutput>
        | undefined;

      if (shouldFallback(ctx.provider, ctx.allowFallback)) {
        const output = seoOutput.parse({
          primaryKeyword: `${input.platform} content workflow`,
          secondaryKeywords: ['AI script studio', 'multi-tenant SaaS', 'brand QA'],
          titleVariants: [
            `${script?.hook.slice(0, 60) ?? input.objective.slice(0, 60)}`,
            `How Teams Scale ${input.platform} Production with ${ctx.memory.brand.brandName}`,
          ],
          metaDescription: `Discover how ${ctx.memory.brand.brandName} streamlines ${input.platform} production from research to human-approved scripts.`,
        });
        return {
          output,
          model: 'deterministic-fallback',
          executionMode: 'deterministic-fallback',
          usage: EMPTY_USAGE,
          outputMetadata: { keywordCount: output.secondaryKeywords.length + 1 },
        };
      }

      const res = await ctx.provider.generateStructuredJson!({
        modelTier: 'fast',
        systemInstruction: 'You are the ZunoWave SEO Agent.',
        userPrompt: `Objective: ${input.objective}\nPlatform: ${input.platform}\nHook: ${script?.hook ?? ''}`,
        zodSchema: seoOutput,
        responseSchema: SEO_SCHEMA,
      });
      return {
        output: res.data,
        model: res.model,
        executionMode: 'live-ai',
        usage: res.usage,
        outputMetadata: { keywordCount: res.data.secondaryKeywords.length + 1 },
      };
    },
  },

  'content-optimization-agent': {
    id: 'content-optimization-agent',
    name: 'Content Optimization Agent',
    responsibility: 'Optimize hook retention, pacing, and platform-native delivery cues.',
    requiredPermission: PERMISSIONS.AI_RUN,
    canAutonomousPublish: false,
    defaultTimeoutMs: 20_000,
    maxRetries: 2,
    inputSchema: optimizationInput,
    outputSchema: optimizationOutput,
    async execute(ctx, rawInput) {
      const input = optimizationInput.parse(rawInput);
      const script = ctx.upstreamOutputs['scriptwriting-agent'] as
        | z.infer<typeof scriptOutput>
        | undefined;

      if (shouldFallback(ctx.provider, ctx.allowFallback)) {
        const output = optimizationOutput.parse({
          retentionScoreEstimate: 88,
          pacingRecommendations: [
            `Keep opening hook under 5 seconds for ${input.platform}`,
            'Insert pattern-interrupt B-roll at scene transitions',
          ],
          optimizedOpeningHook: script?.hook ?? `Stop wasting days on ${input.format} revisions.`,
        });
        return {
          output,
          model: 'deterministic-fallback',
          executionMode: 'deterministic-fallback',
          usage: EMPTY_USAGE,
          outputMetadata: { retentionScoreEstimate: output.retentionScoreEstimate },
        };
      }

      const res = await ctx.provider.generateStructuredJson!({
        modelTier: 'fast',
        systemInstruction: 'You are the ZunoWave Content Optimization Agent.',
        userPrompt: `Platform: ${input.platform}\nFormat: ${input.format}\nCurrent Hook: ${script?.hook ?? ''}`,
        zodSchema: optimizationOutput,
        responseSchema: OPTIMIZATION_SCHEMA,
      });
      return {
        output: res.data,
        model: res.model,
        executionMode: 'live-ai',
        usage: res.usage,
        outputMetadata: { retentionScoreEstimate: res.data.retentionScoreEstimate },
      };
    },
  },

  'qa-agent': {
    id: 'qa-agent',
    name: 'Quality Assurance Agent',
    responsibility: 'Audit brand compliance, citation integrity, and enforce human-approval gating.',
    requiredPermission: PERMISSIONS.AI_RUN,
    canAutonomousPublish: false,
    defaultTimeoutMs: 15_000,
    maxRetries: 1,
    inputSchema: qaInput,
    outputSchema: qaOutput,
    async execute(ctx) {
      const research = ctx.upstreamOutputs['research-agent'] as
        | z.infer<typeof researchAgentOutput>
        | undefined;
      const script = ctx.upstreamOutputs['scriptwriting-agent'] as
        | z.infer<typeof scriptOutput>
        | undefined;
      const seo = ctx.upstreamOutputs['seo-agent'] as z.infer<typeof seoOutput> | undefined;

      const combinedText = [
        script?.hook ?? '',
        script?.cta ?? '',
        ...(script?.scenes.map((s) => `${s.title} ${s.narration}`) ?? []),
        ...(seo?.titleVariants ?? []),
      ].join(' ');

      const brandAudit = evaluateBrandCompliance(combinedText, {
        brandName: ctx.memory.brand.brandName,
        brandVoice: ctx.memory.brand.brandVoice,
        guidelines: ctx.memory.brand.guidelines,
        targetAudience: ctx.memory.brand.targetAudience,
        preferredVocab: ctx.memory.brand.preferredVocab,
        restrictedVocab: ctx.memory.brand.restrictedVocab,
        contentPrefs: {},
      });

      const citationIntegrityPassed =
        !research || (research.citations.length === 0 && research.sourceType === 'MODEL_SYNTHESIS_NO_LIVE_WEB');

      const output = qaOutput.parse({
        overallScore: brandAudit.score,
        brandComplianceNotes: brandAudit.notes,
        citationIntegrityPassed,
        readyForHumanReview: brandAudit.score >= 60 && citationIntegrityPassed,
        canAutonomousPublish: false,
      });

      return {
        output,
        model: 'deterministic-qa-policy',
        executionMode: ctx.allowFallback ? 'deterministic-fallback' : 'live-ai',
        usage: EMPTY_USAGE,
        outputMetadata: {
          overallScore: output.overallScore,
          readyForHumanReview: output.readyForHumanReview,
        },
      };
    },
  },
};

export function listSpecialistAgentsMetadata() {
  return Object.values(SPECIALIST_AGENTS).map((agent) => ({
    id: agent.id,
    name: agent.name,
    responsibility: agent.responsibility,
    requiredPermission: agent.requiredPermission,
    canAutonomousPublish: agent.canAutonomousPublish,
    defaultTimeoutMs: agent.defaultTimeoutMs,
    maxRetries: agent.maxRetries,
  }));
}
