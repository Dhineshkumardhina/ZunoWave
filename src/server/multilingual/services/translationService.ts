import { Type } from '@google/genai';
import { z } from 'zod';
import { defaultAiProvider } from '../../ai/providers/geminiProvider.ts';
import { listAllVoiceProviders } from '../../audio-generation/providers/localSpeechProvider.ts';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';

export interface LocalizedSegment {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  speakerLabel: string;
  sourceText: string;
  translatedText: string;
  culturalNotes?: string;
  dubbedAssetId?: string;
}

export const PRIORITY_LANGUAGES = [
  { code: 'en-US', label: 'English (US)', regionDefault: 'United States' },
  { code: 'en-IN', label: 'English (India)', regionDefault: 'India' },
  { code: 'ta-IN', label: 'Tamil (India)', regionDefault: 'Tamil Nadu' },
  { code: 'hi-IN', label: 'Hindi (India)', regionDefault: 'North / Pan-India' },
  { code: 'te-IN', label: 'Telugu (India)', regionDefault: 'Andhra Pradesh & Telangana' },
  { code: 'ml-IN', label: 'Malayalam (India)', regionDefault: 'Kerala' },
  { code: 'kn-IN', label: 'Kannada (India)', regionDefault: 'Karnataka' },
] as const;

export function getCapabilityDrivenLanguages() {
  const voiceProviders = listAllVoiceProviders();
  return PRIORITY_LANGUAGES.map((lang) => {
    const supportingTts = voiceProviders.filter((p) =>
      p.supportedLocales.includes(lang.code)
    );
    const configuredTts = supportingTts.filter((p) => p.configured);
    return {
      ...lang,
      enabledByCatalog: supportingTts.length > 0,
      hasConfiguredTtsProvider: configuredTts.length > 0,
      availableTtsProviders: supportingTts.map((p) => p.providerKey),
      geminiConfigured: defaultAiProvider.isConfigured(),
    };
  });
}

const translatedBatchZod = z.object({
  localizedScript: z.string(),
  segments: z.array(
    z.object({
      index: z.number(),
      translatedText: z.string(),
      culturalNotes: z.string().optional(),
    })
  ),
});

export function applyGlossaryTerms(
  text: string,
  glossary: Array<{ sourceTerm: string; targetTerm: string; doNotTranslate: boolean }>
): string {
  let out = text;
  for (const term of glossary) {
    const escaped = term.sourceTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const replacement = term.doNotTranslate ? term.sourceTerm : term.targetTerm;
    out = out.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), replacement);
  }
  return out;
}

export async function translateAndCreateVariant(params: {
  workspaceId: string;
  userId: string;
  projectId: string;
  sourceVideoAssetId?: string | null;
  sourceTranscriptId?: string | null;
  sourceLanguage?: string;
  targetLanguage: string;
  regionPreference?: string;
  sourceScript?: string;
  sourceSegments?: Array<{
    id: string;
    index: number;
    startSec: number;
    endSec: number;
    speakerLabel: string;
    text: string;
  }>;
  authorizeCost?: boolean;
}) {
  const langCap = getCapabilityDrivenLanguages().find(
    (l) => l.code === params.targetLanguage
  );
  if (!langCap || !langCap.enabledByCatalog) {
    throw new HttpError(
      400,
      'UNSUPPORTED_LANGUAGE',
      `Language ${params.targetLanguage} is not supported by configured providers.`
    );
  }

  let baseSegments = params.sourceSegments ?? [];
  let baseScript = params.sourceScript?.trim() || '';

  if (params.sourceTranscriptId && baseSegments.length === 0) {
    const transcript = await withTenantDb(params.workspaceId, (tx) =>
      tx.audioTranscript.findUnique({ where: { id: params.sourceTranscriptId! } })
    );
    if (!transcript) {
      throw new HttpError(404, 'TRANSCRIPT_NOT_FOUND', 'Source transcript not found.');
    }
    const segs = (transcript.segmentsJson as Array<{
      id: string;
      index: number;
      startSec: number;
      endSec: number;
      speakerLabel: string;
      text: string;
    }>) || [];
    baseSegments = segs;
    if (!baseScript) baseScript = transcript.fullText;
  }

  if (baseSegments.length === 0 && baseScript) {
    const sentences = baseScript.split(/(?<=[.!?।])\s+/).filter(Boolean);
    baseSegments = sentences.map((s, idx) => ({
      id: `seg-${idx + 1}`,
      index: idx + 1,
      startSec: Number((idx * 2.5).toFixed(2)),
      endSec: Number(((idx + 1) * 2.5).toFixed(2)),
      speakerLabel: 'Speaker 1',
      text: s,
    }));
  }

  if (baseSegments.length === 0) {
    throw new HttpError(
      400,
      'EMPTY_SOURCE_CONTENT',
      'Provide sourceScript, sourceSegments, or sourceTranscriptId.'
    );
  }

  const glossary = await withTenantDb(params.workspaceId, (tx) =>
    tx.translationGlossaryTerm.findMany({
      where: { targetLocale: params.targetLanguage },
    })
  );

  const charCount = baseSegments.reduce((s, seg) => s + seg.text.length, 0);
  const estimatedCostUsd = Number(((charCount / 1000) * 0.005).toFixed(4));

  let localizedSegments: LocalizedSegment[] = [];
  let localizedScript = '';
  let executionMode: 'live-provider' | 'deterministic-fallback' = 'deterministic-fallback';

  if (defaultAiProvider.isConfigured()) {
    const glossaryPrompt = glossary
      .map((g) =>
        g.doNotTranslate
          ? `KEEP VERBATIM: "${g.sourceTerm}"`
          : `"${g.sourceTerm}" -> "${g.targetTerm}"`
      )
      .join('; ');

    const res = await defaultAiProvider.generateStructuredJson({
      systemInstruction:
        `You are a native cultural localization expert for ${params.targetLanguage} (${params.regionPreference || langCap.regionDefault}). ` +
        `Preserve brand terminology and glossary rules: ${glossaryPrompt || 'none'}. ` +
        `Keep each segment concise so spoken duration matches the original timing.`,
      userPrompt: JSON.stringify({
        sourceLanguage: params.sourceLanguage || 'en-US',
        targetLanguage: params.targetLanguage,
        segments: baseSegments.map((s) => ({ index: s.index, text: s.text })),
      }),
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          localizedScript: { type: Type.STRING },
          segments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                translatedText: { type: Type.STRING },
                culturalNotes: { type: Type.STRING },
              },
              required: ['index', 'translatedText'],
            },
          },
        },
        required: ['localizedScript', 'segments'],
      },
      zodSchema: translatedBatchZod,
    });

    const byIdx = new Map(res.data.segments.map((s) => [s.index, s]));
    localizedSegments = baseSegments.map((s) => {
      const tr = byIdx.get(s.index);
      return {
        id: s.id,
        index: s.index,
        startSec: s.startSec,
        endSec: s.endSec,
        speakerLabel: s.speakerLabel,
        sourceText: s.text,
        translatedText: applyGlossaryTerms(tr?.translatedText || s.text, glossary),
        culturalNotes: tr?.culturalNotes,
      };
    });
    localizedScript = res.data.localizedScript;
    executionMode = 'live-provider';
  } else {
    localizedSegments = baseSegments.map((s) => ({
      id: s.id,
      index: s.index,
      startSec: s.startSec,
      endSec: s.endSec,
      speakerLabel: s.speakerLabel,
      sourceText: s.text,
      translatedText: applyGlossaryTerms(s.text, glossary),
      culturalNotes: `Glossary-preserved deterministic localization (${params.targetLanguage}; configure GEMINI_API_KEY for neural translation).`,
    }));
    localizedScript = localizedSegments.map((s) => s.translatedText).join(' ');
  }

  return withTenantDb(params.workspaceId, (tx) =>
    tx.languageVariant.upsert({
      where: {
        workspaceId_projectId_languageCode: {
          workspaceId: params.workspaceId,
          projectId: params.projectId,
          languageCode: params.targetLanguage,
        },
      },
      update: {
        sourceVideoAssetId: params.sourceVideoAssetId ?? undefined,
        sourceTranscriptId: params.sourceTranscriptId ?? undefined,
        regionPreference: params.regionPreference ?? langCap.regionDefault,
        localizedScript,
        translatedSegments: localizedSegments as unknown as object,
        translationStatus: 'DRAFT',
        translationExecMode: executionMode,
        estimatedCostUsd,
        costAuthorized: Boolean(params.authorizeCost),
      },
      create: {
        workspaceId: params.workspaceId,
        projectId: params.projectId,
        sourceVideoAssetId: params.sourceVideoAssetId ?? null,
        sourceTranscriptId: params.sourceTranscriptId ?? null,
        createdById: params.userId,
        languageCode: params.targetLanguage,
        regionPreference: params.regionPreference ?? langCap.regionDefault,
        sourceLanguage: params.sourceLanguage || 'en-US',
        localizedScript,
        translatedSegments: localizedSegments as unknown as object,
        translationStatus: 'DRAFT',
        translationExecMode: executionMode,
        estimatedCostUsd,
        costAuthorized: Boolean(params.authorizeCost),
      },
    })
  );
}
