export interface QualityThresholds {
  minWidth: number;
  minHeight: number;
  minFps: number;
  minDurationSec: number;
  maxBlackFrameRatio: number;
  maxFrozenSec: number;
  minLaplacianBlurScore: number;
  minLumaAvg: number;
  maxLumaAvg: number;
  minBitsPerPixel: number;
  targetLufs: number;
  lufsTolerance: number;
  maxTruePeakDb: number;
  maxSilenceRatio: number;
  maxCps: number;
  maxLineLength: number;
  maxAvSyncDriftMs: number;
}

export const DEFAULT_QUALITY_THRESHOLDS: QualityThresholds = {
  minWidth: 640,
  minHeight: 360,
  minFps: 24,
  minDurationSec: 0.5,
  maxBlackFrameRatio: 0.25,
  maxFrozenSec: 1.5,
  minLaplacianBlurScore: 15,
  minLumaAvg: 20,
  maxLumaAvg: 235,
  minBitsPerPixel: 0.02,
  targetLufs: -14,
  lufsTolerance: 4.0,
  maxTruePeakDb: -0.5,
  maxSilenceRatio: 0.65,
  maxCps: 25,
  maxLineLength: 48,
  maxAvSyncDriftMs: 80,
};

export interface DetectedQualityIssue {
  dimension: 'VIDEO' | 'AUDIO' | 'SUBTITLE' | 'MULTILINGUAL';
  checkCode: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  measuredValue: string;
  expectedThreshold: string;
  timestampRange?: string;
  evidence: string;
  suggestedCorrection: string;
}

export function mergePolicyThresholds(
  partial?: Partial<QualityThresholds> | null
): QualityThresholds {
  return { ...DEFAULT_QUALITY_THRESHOLDS, ...(partial ?? {}) };
}
