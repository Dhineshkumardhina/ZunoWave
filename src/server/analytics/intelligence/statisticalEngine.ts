export type CalculationStatus =
  | 'CALCULATED'
  | 'ZERO_DENOMINATOR'
  | 'MISSING_INPUT'
  | 'UNSUPPORTED'
  | 'INSUFFICIENT_SAMPLE';

export interface CalculatedMetricResult {
  value: number | null;
  status: CalculationStatus;
  formula: string;
  numerator: number | null;
  denominator: number | null;
  reportingPeriod: string;
  sourceMetrics: string[];
  dataCompleteness: number; // 0..1
  platformDefinition: string;
}

export function safeDivideMetric(params: {
  numerator: number | null;
  denominator: number | null;
  multiplier?: number;
  formula: string;
  reportingPeriod: string;
  sourceMetrics: string[];
  platformDefinition: string;
  decimals?: number;
}): CalculatedMetricResult {
  const {
    numerator,
    denominator,
    multiplier = 1,
    formula,
    reportingPeriod,
    sourceMetrics,
    platformDefinition,
    decimals = 4,
  } = params;

  if (numerator === null || denominator === null || Number.isNaN(numerator) || Number.isNaN(denominator)) {
    return {
      value: null,
      status: 'MISSING_INPUT',
      formula,
      numerator,
      denominator,
      reportingPeriod,
      sourceMetrics,
      dataCompleteness: 0,
      platformDefinition,
    };
  }

  if (denominator === 0) {
    return {
      value: null,
      status: 'ZERO_DENOMINATOR',
      formula,
      numerator,
      denominator,
      reportingPeriod,
      sourceMetrics,
      dataCompleteness: 1,
      platformDefinition,
    };
  }

  const raw = (numerator / denominator) * multiplier;
  return {
    value: Number(raw.toFixed(decimals)),
    status: 'CALCULATED',
    formula,
    numerator,
    denominator,
    reportingPeriod,
    sourceMetrics,
    dataCompleteness: 1,
    platformDefinition,
  };
}

export function calculateEngagementRate(params: {
  likes: number | null;
  comments: number | null;
  shares: number | null;
  denominatorValue: number | null;
  denominatorName: string;
  reportingPeriod: string;
  platform: string;
}): CalculatedMetricResult {
  const hasAny = params.likes !== null || params.comments !== null || params.shares !== null;
  const num = hasAny
    ? (params.likes ?? 0) + (params.comments ?? 0) + (params.shares ?? 0)
    : null;

  return safeDivideMetric({
    numerator: num,
    denominator: params.denominatorValue,
    multiplier: 100,
    formula: `(likes + comments + shares) / ${params.denominatorName} * 100`,
    reportingPeriod: params.reportingPeriod,
    sourceMetrics: ['likes', 'comments', 'shares', params.denominatorName],
    platformDefinition: `${params.platform} engagement over ${params.denominatorName}`,
  });
}

export function calculateGrowthRate(params: {
  startTotal: number | null;
  endTotal: number | null;
  reportingPeriod: string;
  platform: string;
}): CalculatedMetricResult {
  const delta =
    params.startTotal !== null && params.endTotal !== null
      ? params.endTotal - params.startTotal
      : null;
  return safeDivideMetric({
    numerator: delta,
    denominator: params.startTotal,
    multiplier: 100,
    formula: '(endTotal - startTotal) / startTotal * 100',
    reportingPeriod: params.reportingPeriod,
    sourceMetrics: ['startTotal', 'endTotal'],
    platformDefinition: `${params.platform} follower/subscriber growth rate`,
  });
}

export function calculateClickThroughRate(params: {
  clicks: number | null;
  impressions: number | null;
  reportingPeriod: string;
  platform: string;
}): CalculatedMetricResult {
  return safeDivideMetric({
    numerator: params.clicks,
    denominator: params.impressions,
    multiplier: 100,
    formula: 'clicks / impressions * 100',
    reportingPeriod: params.reportingPeriod,
    sourceMetrics: ['clicks', 'impressions'],
    platformDefinition: `${params.platform} CTR`,
  });
}

export function calculatePerformanceChange(params: {
  current: number | null;
  previous: number | null;
  metricName: string;
  reportingPeriod: string;
  platform: string;
}): CalculatedMetricResult {
  const delta =
    params.current !== null && params.previous !== null
      ? params.current - params.previous
      : null;
  return safeDivideMetric({
    numerator: delta,
    denominator: params.previous,
    multiplier: 100,
    formula: `(${params.metricName}_current - ${params.metricName}_previous) / ${params.metricName}_previous * 100`,
    reportingPeriod: params.reportingPeriod,
    sourceMetrics: [`${params.metricName}_current`, `${params.metricName}_previous`],
    platformDefinition: `${params.platform} period-over-period change`,
  });
}

export function computeMovingAverage(values: number[], windowSize = 3): Array<number | null> {
  if (windowSize < 1) return values.map(() => null);
  return values.map((_, idx) => {
    if (idx + 1 < windowSize) return null;
    const slice = values.slice(idx + 1 - windowSize, idx + 1);
    const sum = slice.reduce((a, b) => a + b, 0);
    return Number((sum / slice.length).toFixed(4));
  });
}

export interface TrendAnalysisResult {
  status: 'DETECTED' | 'INSUFFICIENT_SAMPLE';
  direction: 'UPWARD' | 'DOWNWARD' | 'FLAT' | 'UNKNOWN';
  slopePerPoint: number | null;
  sampleSize: number;
  minSampleSize: number;
  correlationOnly: true;
  disclaimer: string;
}

export function detectTrend(values: number[], minSampleSize = 5): TrendAnalysisResult {
  const disclaimer =
    'Statistical trend observed in historical workspace metrics; correlation does not establish causation.';
  if (values.length < minSampleSize) {
    return {
      status: 'INSUFFICIENT_SAMPLE',
      direction: 'UNKNOWN',
      slopePerPoint: null,
      sampleSize: values.length,
      minSampleSize,
      correlationOnly: true,
      disclaimer,
    };
  }

  const n = values.length;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (values[i] - meanY);
    den += (i - meanX) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const relativeThreshold = Math.abs(meanY) * 0.01;
  const direction =
    Math.abs(slope) <= relativeThreshold ? 'FLAT' : slope > 0 ? 'UPWARD' : 'DOWNWARD';

  return {
    status: 'DETECTED',
    direction,
    slopePerPoint: Number(slope.toFixed(4)),
    sampleSize: n,
    minSampleSize,
    correlationOnly: true,
    disclaimer,
  };
}

export interface AnomalyDetectionResult {
  status: 'ANALYZED' | 'INSUFFICIENT_SAMPLE';
  mean: number | null;
  stdDev: number | null;
  outliers: Array<{ index: number; value: number; zScore: number; type: 'HIGH_OUTLIER' | 'LOW_OUTLIER' }>;
  sampleSize: number;
  minSampleSize: number;
}

export function detectOutliers(
  values: number[],
  zThreshold = 2.0,
  minSampleSize = 5
): AnomalyDetectionResult {
  if (values.length < minSampleSize) {
    return {
      status: 'INSUFFICIENT_SAMPLE',
      mean: null,
      stdDev: null,
      outliers: [],
      sampleSize: values.length,
      minSampleSize,
    };
  }

  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const stdDev = Math.sqrt(variance);

  const outliers: AnomalyDetectionResult['outliers'] = [];
  if (stdDev > 0) {
    values.forEach((v, index) => {
      const z = (v - mean) / stdDev;
      if (Math.abs(z) >= zThreshold) {
        outliers.push({
          index,
          value: v,
          zScore: Number(z.toFixed(3)),
          type: z > 0 ? 'HIGH_OUTLIER' : 'LOW_OUTLIER',
        });
      }
    });
  }

  return {
    status: 'ANALYZED',
    mean: Number(mean.toFixed(4)),
    stdDev: Number(stdDev.toFixed(4)),
    outliers,
    sampleSize: n,
    minSampleSize,
  };
}
