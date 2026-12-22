import { type SubtitleCue, verifySubtitleTiming } from '../../media/subtitleEngine.ts';
import { evaluateSubtitleReadability } from '../../speech-intelligence/metrics/qualityMetrics.ts';
import type {
  DetectedQualityIssue,
  QualityThresholds,
} from '../models/policyThresholds.ts';

export function evaluateSubtitleQuality(params: {
  cues: SubtitleCue[];
  durationSec: number;
  thresholds: QualityThresholds;
}) {
  const issues: DetectedQualityIssue[] = [];
  if (params.cues.length === 0) {
    issues.push({
      dimension: 'SUBTITLE',
      checkCode: 'SUBTITLES_MISSING',
      severity: 'HIGH',
      measuredValue: '0 cues',
      expectedThreshold: '>= 1 cue',
      evidence: 'No subtitle cues found for asset.',
      suggestedCorrection: 'Generate or import SRT/VTT subtitles.',
    });
    return { score: 0, issues, readability: { avgCharsPerSec: 0, maxCharsPerSec: 0, readable: false } };
  }

  let score = 100;
  const timing = verifySubtitleTiming(params.cues, params.durationSec);
  if (!timing.valid) {
    score -= 30;
    issues.push({
      dimension: 'SUBTITLE',
      checkCode: 'SUBTITLE_TIMING_INVALID',
      severity: 'HIGH',
      measuredValue: `${timing.issues.length} timing errors`,
      expectedThreshold: '0 overlaps or invalid timestamps',
      evidence: timing.issues.slice(0, 3).join(' '),
      suggestedCorrection: 'Run subtitle timing overlap correction.',
    });
  }

  const readability = evaluateSubtitleReadability(params.cues);
  if (readability.maxCharsPerSec > params.thresholds.maxCps) {
    score -= 15;
    issues.push({
      dimension: 'SUBTITLE',
      checkCode: 'SUBTITLE_READING_SPEED_HIGH',
      severity: 'MEDIUM',
      measuredValue: `${readability.maxCharsPerSec} CPS`,
      expectedThreshold: `<= ${params.thresholds.maxCps} CPS`,
      evidence: 'Subtitle reading speed exceeds comfortable threshold.',
      suggestedCorrection: 'Split long subtitle cues across longer intervals.',
    });
  }

  const longLines = params.cues.filter((c) => c.text.length > params.thresholds.maxLineLength);
  if (longLines.length > 0) {
    score -= 10;
    issues.push({
      dimension: 'SUBTITLE',
      checkCode: 'SUBTITLE_LINE_TOO_LONG',
      severity: 'LOW',
      measuredValue: `${longLines.length} cues > ${params.thresholds.maxLineLength} chars`,
      expectedThreshold: `<= ${params.thresholds.maxLineLength} chars`,
      evidence: `Cue #${longLines[0].index} has ${longLines[0].text.length} chars.`,
      suggestedCorrection: 'Wrap or shorten subtitle lines.',
    });
  }

  return { score: Math.max(0, score), issues, readability };
}

export function evaluateMultilingualVariantQuality(params: {
  languageCode: string;
  translatedSegments: Array<{ sourceText: string; translatedText: string }>;
  glossaryDoNotTranslateTerms: string[];
  nativeSpeakerReviewed: boolean;
  subtitleSrt: string | null;
}) {
  const issues: DetectedQualityIssue[] = [];
  let score = 100;

  const missing = params.translatedSegments.filter((s) => !s.translatedText.trim());
  if (missing.length > 0) {
    score -= 35;
    issues.push({
      dimension: 'MULTILINGUAL',
      checkCode: 'MULTILINGUAL_MISSING_SEGMENTS',
      severity: 'CRITICAL',
      measuredValue: `${missing.length} empty segments`,
      expectedThreshold: '0 empty translated segments',
      evidence: 'One or more segments lack localized text.',
      suggestedCorrection: 'Complete all segment translations before dubbing.',
    });
  }

  for (const term of params.glossaryDoNotTranslateTerms) {
    const anyMissing = params.translatedSegments.some(
      (s) =>
        s.sourceText.toLowerCase().includes(term.toLowerCase()) &&
        !s.translatedText.toLowerCase().includes(term.toLowerCase())
    );
    if (anyMissing) {
      score -= 20;
      issues.push({
        dimension: 'MULTILINGUAL',
        checkCode: 'GLOSSARY_TERM_VIOLATION',
        severity: 'HIGH',
        measuredValue: `Missing "${term}"`,
        expectedThreshold: `Preserve "${term}" verbatim`,
        evidence: 'Brand doNotTranslate term missing in localized segment.',
        suggestedCorrection: `Restore "${term}" in localized segment.`,
      });
    }
  }

  if (!params.subtitleSrt) {
    score -= 15;
    issues.push({
      dimension: 'MULTILINGUAL',
      checkCode: 'MULTILINGUAL_SUBTITLES_MISSING',
      severity: 'MEDIUM',
      measuredValue: 'No SRT',
      expectedThreshold: 'Synchronized SRT present',
      evidence: 'Language variant lacks synchronized subtitle track.',
      suggestedCorrection: 'Run dubbing/subtitle generation for variant.',
    });
  }

  if (!params.nativeSpeakerReviewed) {
    score -= 10;
    issues.push({
      dimension: 'MULTILINGUAL',
      checkCode: 'NATIVE_SPEAKER_REVIEW_PENDING',
      severity: 'MEDIUM',
      measuredValue: 'Unreviewed',
      expectedThreshold: 'nativeSpeakerReviewed = true',
      evidence: `Variant ${params.languageCode} awaits native-speaker QA sign-off.`,
      suggestedCorrection: 'Complete native-speaker review before production approval.',
    });
  }

  return { score: Math.max(0, score), issues };
}
