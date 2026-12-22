import { Type, type Schema } from '@google/genai';
import { ApprovalStatus } from '@prisma/client';
import { z } from 'zod';
import { withTenantDb } from '../../db/prisma.ts';
import type { AiProvider } from '../providers/aiProvider.ts';
import { defaultAiProvider } from '../providers/geminiProvider.ts';
import { sanitizeAiTextInput } from '../safety/inputGuard.ts';
import { assertWithinWorkspaceAiQuota, recordAiUsage } from '../usage/usageTracker.ts';
import {
  evaluateBrandCompliance,
  formatBrandContextForPrompt,
  getWorkspaceBrandContext,
} from './brandContextService.ts';

export const SCRIPT_FORMATS = [
  'YouTube Script',
  'Short-Form Video',
  'Instagram Reels',
  'Promotional Video',
  'Educational Video',
  'Brand Storytelling',
  'Product Demonstration',
] as const;

export const scriptGenerationInputSchema = z.object({
  projectId: z.string().uuid(),
  format: z.enum(SCRIPT_FORMATS).default('YouTube Script'),
  topic: z.string().trim().min(2).max(500),
  objective: z.string().trim().max(300).default('Drive engagement and signups'),
  targetAudience: z.string().trim().max(200).default('Marketing Leads'),
  platform: z.string().trim().max(80).default('YouTube 16:9'),
  language: z.string().trim().max(64).default('English'),
  duration: z.string().trim().max(64).default('90 seconds'),
  tone: z.string().trim().max(120).default('Authoritative & Clear'),
  sceneCount: z.number().int().min(2).max(8).default(3),
  allowFallback: z.boolean().default(false),
});

const generatedScriptSchema = z.object({
  hook: z.string().min(1).max(400),
  cta: z.string().min(1).max(300),
  captions: z.array(z.string().min(1).max(200)).min(1).max(6),
  brollSuggestions: z.array(z.string().min(1).max(200)).min(1).max(6),
  scenes: z
    .array(
      z.object({
        indexLabel: z.string().min(1).max(32),
        timeRange: z.string().min(1).max(32),
        title: z.string().min(1).max(160),
        visualDirection: z.string().min(1).max(1000),
        narration: z.string().min(1).max(1500),
        dialogue: z.string().max(1000).default(''),
      })
    )
    .min(1)
    .max(8),
});

const GEMINI_GENERATED_SCRIPT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    hook: { type: Type.STRING },
    cta: { type: Type.STRING },
    captions: { type: Type.ARRAY, items: { type: Type.STRING } },
    brollSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          indexLabel: { type: Type.STRING },
          timeRange: { type: Type.STRING },
          title: { type: Type.STRING },
          visualDirection: { type: Type.STRING },
          narration: { type: Type.STRING },
          dialogue: { type: Type.STRING },
        },
        required: ['indexLabel', 'timeRange', 'title', 'visualDirection', 'narration'],
      },
    },
  },
  required: ['hook', 'cta', 'captions', 'brollSuggestions', 'scenes'],
};

export async function runScriptGenerationEngine(params: {
  workspaceId: string;
  userId: string;
  input: z.infer<typeof scriptGenerationInputSchema>;
  provider?: AiProvider;
}) {
  const provider = params.provider ?? defaultAiProvider;
  const brand = await getWorkspaceBrandContext(params.workspaceId);
  const { input } = params;

  await assertWithinWorkspaceAiQuota(params.workspaceId);
  const startedAt = Date.now();

  let generated: z.infer<typeof generatedScriptSchema>;
  let usedModel = 'deterministic-script-generator';
  let executionMode: 'live-ai' | 'deterministic-fallback' = 'deterministic-fallback';

  if (provider.generateStructuredJson && (provider.isConfigured() || !input.allowFallback)) {
    const prompt = [
      `Script Format: ${input.format}`,
      `Topic: ${sanitizeAiTextInput(input.topic, 500)}`,
      `Objective: ${input.objective}`,
      `Target Audience: ${input.targetAudience}`,
      `Platform: ${input.platform} | Language: ${input.language} | Duration: ${input.duration}`,
      `Tone: ${input.tone} | Target Scene Count: ${input.sceneCount}`,
      `\nWorkspace Brand Context:\n${formatBrandContextForPrompt(brand)}`,
    ].join('\n');

    const res = await provider.generateStructuredJson({
      systemInstruction:
        'You are the ZunoWave Script Generation Engine. Produce a complete production script with hook, scene breakdowns (visualDirection, narration, dialogue), B-roll suggestions, captions, and CTA.',
      userPrompt: prompt,
      responseSchema: GEMINI_GENERATED_SCRIPT_SCHEMA,
      zodSchema: generatedScriptSchema,
      modelTier: input.sceneCount >= 5 ? 'long_form' : 'reasoning',
      maxOutputTokens: 6144,
    });

    generated = res.data;
    usedModel = res.model;
    executionMode = 'live-ai';

    await recordAiUsage({
      workspaceId: params.workspaceId,
      userId: params.userId,
      operation: 'intelligence.script.generate',
      model: res.model,
      inputChars: prompt.length,
      outputChars: JSON.stringify(generated).length,
      usage: res.usage,
      status: 'SUCCESS',
      latencyMs: Date.now() - startedAt,
    });
  } else {
    const cleanTopic = sanitizeAiTextInput(input.topic, 120);
    generated = {
      hook: `Stop scrolling: here is how ${input.targetAudience} solve ${cleanTopic} in ${input.duration}.`,
      cta: `Try the workflow today and subscribe for more ${input.platform} breakdowns.`,
      captions: [
        `${cleanTopic} — 3 key steps`,
        `Built for ${input.targetAudience}`,
      ],
      brollSuggestions: [
        'Over-the-shoulder studio timeline cut',
        'Clean close-up UI proof shot',
      ],
      scenes: Array.from({ length: input.sceneCount }).map((_, idx) => ({
        indexLabel: `SCENE ${String(idx + 1).padStart(2, '0')}`,
        timeRange: `00:${String(idx * 20).padStart(2, '0')}–00:${String((idx + 1) * 20).padStart(2, '0')}`,
        title: idx === 0 ? 'Opening Hook' : idx === input.sceneCount - 1 ? 'Call to Action' : `Core Proof ${idx}`,
        visualDirection: `Camera punch-in on ${input.format} visual proof with burned-in captions.`,
        narration:
          idx === 0
            ? `Most ${input.targetAudience} struggle with ${cleanTopic}. Here is a faster system.`
            : idx === input.sceneCount - 1
              ? `Ready to ship faster on ${input.platform}? Follow the link below.`
              : `Step ${idx}: align your brief, brand voice, and production timeline in one pass.`,
        dialogue: idx === 0 ? `Host: Let's break down ${cleanTopic} step by step.` : '',
      })),
    };
  }

  // Quality evaluation (brand vocabulary & structural completeness)
  const combinedText = [
    generated.hook,
    generated.cta,
    ...generated.scenes.map((s) => `${s.title} ${s.narration} ${s.dialogue}`),
  ].join(' ');
  const quality = evaluateBrandCompliance(combinedText, brand);

  // Persist versioned ScriptVersion + ScriptScenes + reset ApprovalGate to PENDING (human review gate)
  const persisted = await withTenantDb(params.workspaceId, async (tx) => {
    const project = await tx.project.findFirst({
      where: { id: input.projectId, deletedAt: null },
    });
    if (!project) {
      throw new Error('Project not found in workspace.');
    }

    const latestVersion = await tx.scriptVersion.findFirst({
      where: { projectId: input.projectId },
      orderBy: { versionNumber: 'desc' },
    });
    const nextVersionNumber = (latestVersion?.versionNumber ?? 0) + 1;

    const version = await tx.scriptVersion.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: input.projectId,
        createdById: params.userId,
        versionNumber: nextVersionNumber,
        label: `v${nextVersionNumber}.0 (${executionMode === 'live-ai' ? 'Gemini' : 'Draft'})`,
        format: input.format,
        hook: generated.hook,
        cta: generated.cta,
        captions: generated.captions as object,
        brollSuggestions: generated.brollSuggestions as object,
        scenesJson: generated.scenes as object,
        qualityScore: quality.score,
        qualityNotes: quality.notes as object,
        approvalRequired: true,
      },
    });

    await tx.scriptScene.deleteMany({ where: { projectId: input.projectId } });
    const createdScenes = [];
    for (let i = 0; i < generated.scenes.length; i++) {
      const s = generated.scenes[i];
      createdScenes.push(
        await tx.scriptScene.create({
          data: {
            workspaceId: params.workspaceId,
            projectId: input.projectId,
            position: i + 1,
            indexLabel: s.indexLabel,
            timeRange: s.timeRange,
            title: s.title,
            visualDirection: s.visualDirection,
            narration: s.narration,
            dialogue: s.dialogue || null,
          },
        })
      );
    }

    // Require fresh human review before publishing
    await tx.approvalGate.upsert({
      where: { workspaceId_projectId: { workspaceId: params.workspaceId, projectId: input.projectId } },
      update: { status: ApprovalStatus.PENDING },
      create: {
        workspaceId: params.workspaceId,
        projectId: input.projectId,
        status: ApprovalStatus.PENDING,
      },
    });

    return { version, scenes: createdScenes };
  });

  return {
    scriptVersion: persisted.version,
    scenes: persisted.scenes,
    qualityEvaluation: quality,
    model: usedModel,
    executionMode,
  };
}
