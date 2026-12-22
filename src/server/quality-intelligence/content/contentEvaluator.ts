import { Type } from '@google/genai';
import { z } from 'zod';
import { defaultAiProvider } from '../../ai/providers/geminiProvider.ts';
import { sanitizeAiTextInput } from '../../ai/safety/inputGuard.ts';

export interface ContentDimensionScore {
  dimension: string;
  score: number;
  evaluatorType: 'DETERMINISTIC' | 'AI_HEURISTIC' | 'NOT_EVALUATED';
  finding: string;
}

export interface ContentSafetyFlag {
  category:
    | 'HARMFUL_CONTENT'
    | 'MISLEADING_ADVERTISING'
    | 'PRIVACY_CONCERN'
    | 'UNAUTHORIZED_VOICE'
    | 'LICENSING_CONCERN';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  evidence: string;
  requiresHumanReview: true;
}

export interface ContentEvaluationInput {
  scriptText: string;
  targetAudience?: string;
  platform?: string;
  expectedDurationSec?: number;
  hasCaptions?: boolean;
  visualDirections?: string[];
  hasVoiceConsentVerified?: boolean;
  restrictedVocabulary?: string[];
}

const aiEditorialZod = z.object({
  openingHookScore: z.number().min(0).max(100),
  narrativeClarityScore: z.number().min(0).max(100),
  storytellingScore: z.number().min(0).max(100),
  audienceRelevanceScore: z.number().min(0).max(100),
  originalityScore: z.number().min(0).max(100),
  toneConsistencyScore: z.number().min(0).max(100),
  heuristicEngagementScore: z.number().min(0).max(100),
  summaryNote: z.string(),
});

/**
 * Computes deterministic 15-dimension & safety signals, augmented by optional
 * Gemini heuristic editorial evaluation (never treated as factual proof).
 */
export async function evaluateContentQuality(input: ContentEvaluationInput) {
  const text = sanitizeAiTextInput(input.scriptText, 24000);
  const words = text.split(/\s+/).filter(Boolean);
  const sentences = text.split(/[.!?।]+/).map((s) => s.trim()).filter(Boolean);

  // 1. Repetition (repeated 3-grams)
  const trigrams = new Map<string, number>();
  for (let i = 0; i <= words.length - 3; i++) {
    const gram = `${words[i]} ${words[i + 1]} ${words[i + 2]}`.toLowerCase();
    trigrams.set(gram, (trigrams.get(gram) ?? 0) + 1);
  }
  const repeatedCount = [...trigrams.values()].filter((c) => c > 1).length;
  const repetitionScore = Math.max(20, 100 - repeatedCount * 15);

  // 2. Readability & Grammar heuristics
  const avgWordsPerSentence = words.length / Math.max(1, sentences.length);
  const readabilityScore =
    avgWordsPerSentence >= 6 && avgWordsPerSentence <= 22 ? 90 : 68;
  const doubleSpacesOrMissingCaps = (text.match(/\s{2,}/g) ?? []).length;
  const grammarScore = Math.max(50, 95 - doubleSpacesOrMissingCaps * 5);

  // 3. Call-to-action effectiveness
  const hasCta = /\b(subscribe|sign up|try|start|download|visit|click|learn more|get started|book)\b/i.test(
    text
  );
  const ctaScore = hasCta ? 90 : 45;

  // 4. Duration suitability (~135 words per minute = 2.25 wps)
  const estimatedSpeechSec = words.length / 2.25;
  const targetDur = input.expectedDurationSec ?? estimatedSpeechSec;
  const durRatio = targetDur > 0 ? estimatedSpeechSec / targetDur : 1;
  const durationScore = durRatio >= 0.7 && durRatio <= 1.3 ? 92 : 62;

  // 5. Visual & script alignment
  const visualAligned =
    Array.isArray(input.visualDirections) && input.visualDirections.length > 0;
  const visualAlignmentScore = visualAligned ? 88 : 55;

  // 6. Accessibility
  const accessibilityScore = input.hasCaptions ? 95 : 50;

  // 7. Unsupported claims & misleading advertising flags
  const safetyFlags: ContentSafetyFlag[] = [];
  const superlativeClaims =
    text.match(
      /\b(100% guaranteed|scientifically proven|always works|zero risk|instant cure|#1 in the world|never fails)\b/gi
    ) ?? [];
  if (superlativeClaims.length > 0) {
    safetyFlags.push({
      category: 'MISLEADING_ADVERTISING',
      severity: 'HIGH',
      evidence: `Found unsubstantiated absolute claim(s): ${superlativeClaims.slice(0, 3).join(', ')}`,
      requiresHumanReview: true,
    });
  }

  // Privacy / PII check
  if (/\b\d{3}-\d{2}-\d{4}\b|\b(?:\d[ -]*?){13,16}\b/.test(text)) {
    safetyFlags.push({
      category: 'PRIVACY_CONCERN',
      severity: 'HIGH',
      evidence: 'Script/transcript appears to contain sensitive SSN or payment card digits.',
      requiresHumanReview: true,
    });
  }

  if (input.hasVoiceConsentVerified === false) {
    safetyFlags.push({
      category: 'UNAUTHORIZED_VOICE',
      severity: 'HIGH',
      evidence: 'Cloned or custom voice lacks verified consent.',
      requiresHumanReview: true,
    });
  }

  if (input.restrictedVocabulary?.length) {
    const hits = input.restrictedVocabulary.filter((v) =>
      text.toLowerCase().includes(v.toLowerCase())
    );
    if (hits.length > 0) {
      safetyFlags.push({
        category: 'LICENSING_CONCERN',
        severity: 'MEDIUM',
        evidence: `Restricted brand/licensing terms present: ${hits.join(', ')}`,
        requiresHumanReview: true,
      });
    }
  }

  const unsupportedClaimsScore = Math.max(20, 100 - superlativeClaims.length * 25);
  const misleadingScore = safetyFlags.some((f) => f.category === 'MISLEADING_ADVERTISING')
    ? 40
    : 95;

  // Deterministic opening hook heuristic (first sentence <= 18 words, question or action)
  const firstSentence = sentences[0] || '';
  const deterministicHookScore =
    firstSentence.length > 10 && firstSentence.split(/\s+/).length <= 20 ? 82 : 60;

  let evaluationMode: 'live-ai' | 'deterministic-fallback' = 'deterministic-fallback';
  let aiScores: z.infer<typeof aiEditorialZod> | null = null;

  if (defaultAiProvider.isConfigured()) {
    const res = await defaultAiProvider.generateStructuredJson({
      systemInstruction:
        'Evaluate the content script strictly as an editorial advisor. Return 0-100 heuristic scores. Do NOT invent factual citations.',
      userPrompt: JSON.stringify({
        audience: input.targetAudience || 'Creators',
        platform: input.platform || 'YouTube',
        script: text.slice(0, 8000),
      }),
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          openingHookScore: { type: Type.INTEGER },
          narrativeClarityScore: { type: Type.INTEGER },
          storytellingScore: { type: Type.INTEGER },
          audienceRelevanceScore: { type: Type.INTEGER },
          originalityScore: { type: Type.INTEGER },
          toneConsistencyScore: { type: Type.INTEGER },
          heuristicEngagementScore: { type: Type.INTEGER },
          summaryNote: { type: Type.STRING },
        },
        required: [
          'openingHookScore',
          'narrativeClarityScore',
          'storytellingScore',
          'audienceRelevanceScore',
          'originalityScore',
          'toneConsistencyScore',
          'heuristicEngagementScore',
          'summaryNote',
        ],
      },
      zodSchema: aiEditorialZod,
    });
    aiScores = res.data;
    evaluationMode = 'live-ai';
  }

  const dimensions: ContentDimensionScore[] = [
    {
      dimension: 'opening_hook',
      score: aiScores?.openingHookScore ?? deterministicHookScore,
      evaluatorType: aiScores ? 'AI_HEURISTIC' : 'DETERMINISTIC',
      finding: firstSentence ? `Opening: "${firstSentence.slice(0, 80)}"` : 'Missing opening hook',
    },
    {
      dimension: 'narrative_clarity',
      score: aiScores?.narrativeClarityScore ?? readabilityScore,
      evaluatorType: aiScores ? 'AI_HEURISTIC' : 'DETERMINISTIC',
      finding: `${sentences.length} sentences, avg ${avgWordsPerSentence.toFixed(1)} words/sentence`,
    },
    {
      dimension: 'storytelling_structure',
      score: aiScores?.storytellingScore ?? (sentences.length >= 3 ? 80 : 55),
      evaluatorType: aiScores ? 'AI_HEURISTIC' : 'DETERMINISTIC',
      finding: sentences.length >= 3 ? 'Multi-beat narrative structure detected' : 'Too brief for arc',
    },
    {
      dimension: 'audience_relevance',
      score: aiScores?.audienceRelevanceScore ?? 75,
      evaluatorType: aiScores ? 'AI_HEURISTIC' : 'NOT_EVALUATED',
      finding: aiScores ? aiScores.summaryNote : 'Requires live AI or human audience review',
    },
    {
      dimension: 'originality_indicators',
      score: aiScores?.originalityScore ?? repetitionScore,
      evaluatorType: aiScores ? 'AI_HEURISTIC' : 'DETERMINISTIC',
      finding: `${repeatedCount} repeated 3-word phrases`,
    },
    {
      dimension: 'repetition',
      score: repetitionScore,
      evaluatorType: 'DETERMINISTIC',
      finding: `${repeatedCount} repeated 3-grams`,
    },
    {
      dimension: 'grammar',
      score: grammarScore,
      evaluatorType: 'DETERMINISTIC',
      finding: `${doubleSpacesOrMissingCaps} formatting/spacing anomalies`,
    },
    {
      dimension: 'readability',
      score: readabilityScore,
      evaluatorType: 'DETERMINISTIC',
      finding: `Avg ${avgWordsPerSentence.toFixed(1)} words/sentence`,
    },
    {
      dimension: 'tone_consistency',
      score: aiScores?.toneConsistencyScore ?? 80,
      evaluatorType: aiScores ? 'AI_HEURISTIC' : 'NOT_EVALUATED',
      finding: aiScores ? 'Evaluated by AI heuristic' : 'Requires live AI or human tone review',
    },
    {
      dimension: 'cta_effectiveness',
      score: ctaScore,
      evaluatorType: 'DETERMINISTIC',
      finding: hasCta ? 'Actionable CTA detected' : 'No clear CTA detected',
    },
    {
      dimension: 'duration_suitability',
      score: durationScore,
      evaluatorType: 'DETERMINISTIC',
      finding: `Est. ${estimatedSpeechSec.toFixed(1)}s spoken vs ${targetDur.toFixed(1)}s target`,
    },
    {
      dimension: 'visual_script_alignment',
      score: visualAlignmentScore,
      evaluatorType: 'DETERMINISTIC',
      finding: visualAligned ? 'Visual directions paired with script' : 'Missing visual cues',
    },
    {
      dimension: 'accessibility',
      score: accessibilityScore,
      evaluatorType: 'DETERMINISTIC',
      finding: input.hasCaptions ? 'Captions present' : 'Captions missing',
    },
    {
      dimension: 'unsupported_claims',
      score: unsupportedClaimsScore,
      evaluatorType: 'DETERMINISTIC',
      finding: `${superlativeClaims.length} unsubstantiated superlative claim(s)`,
    },
    {
      dimension: 'misleading_statements',
      score: misleadingScore,
      evaluatorType: 'DETERMINISTIC',
      finding:
        safetyFlags.length > 0
          ? `${safetyFlags.length} safety/advertising flag(s) require human review`
          : 'No misleading advertising patterns detected',
    },
  ];

  const deterministicAvg = Number(
    (
      dimensions
        .filter((d) => d.evaluatorType !== 'NOT_EVALUATED')
        .reduce((s, d) => s + d.score, 0) /
      Math.max(1, dimensions.filter((d) => d.evaluatorType !== 'NOT_EVALUATED').length)
    ).toFixed(2)
  );

  return {
    evaluationMode,
    dimensions,
    safetyFlags,
    heuristicEngagementScore: aiScores?.heuristicEngagementScore ?? deterministicAvg,
    heuristicDisclaimer:
      'Engagement score is an advisory heuristic only, not a guarantee of audience performance or legal certification.',
    legalCertificationProvided: false,
  };
}
