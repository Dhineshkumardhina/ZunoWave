import { Prisma } from '@prisma/client';
import { withTenantDb } from '../../db/prisma.ts';
import {
  getContentCohortsAndBreakdowns,
  getWorkspacePerformanceOverview,
  type PeriodKey,
} from '../intelligence/audienceIntelligenceService.ts';

export interface ForecastResult {
  status: 'FORECASTED' | 'INSUFFICIENT_DATA';
  method: 'LINEAR_TREND_WITH_BACKTEST';
  horizonDays: number;
  sampleSize: number;
  minSampleSize: number;
  backtest: {
    mae: number | null;
    mapePct: number | null;
  };
  predictions: Array<{
    step: number;
    pointEstimate: number;
    lowerBound: number;
    upperBound: number;
  }>;
  uncertaintyNote: string;
}

/**
 * Evaluates a simple linear forecast with residual uncertainty bounds and one-step-ahead
 * historical backtesting. Refuses to produce predictions when sampleSize < minSampleSize.
 */
export function forecastMetricSeries(
  values: number[],
  horizonDays = 7,
  minSampleSize = 6
): ForecastResult {
  if (values.length < minSampleSize) {
    return {
      status: 'INSUFFICIENT_DATA',
      method: 'LINEAR_TREND_WITH_BACKTEST',
      horizonDays,
      sampleSize: values.length,
      minSampleSize,
      backtest: { mae: null, mapePct: null },
      predictions: [],
      uncertaintyNote: `At least ${minSampleSize} historical observations are required before forecasting (observed: ${values.length}).`,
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
  const intercept = meanY - slope * meanX;

  // Historical backtesting residuals
  let absErrSum = 0;
  let pctErrSum = 0;
  let pctCount = 0;
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    const fitted = intercept + slope * i;
    const err = values[i] - fitted;
    residuals.push(err);
    absErrSum += Math.abs(err);
    if (values[i] !== 0) {
      pctErrSum += Math.abs(err / values[i]) * 100;
      pctCount++;
    }
  }
  const residualStd = Math.sqrt(
    residuals.reduce((a, b) => a + b * b, 0) / Math.max(1, n - 2)
  );
  const mae = Number((absErrSum / n).toFixed(2));
  const mapePct = pctCount > 0 ? Number((pctErrSum / pctCount).toFixed(2)) : null;

  const predictions = Array.from({ length: horizonDays }, (_, idx) => {
    const step = idx + 1;
    const x = n - 1 + step;
    const point = Math.max(0, intercept + slope * x);
    const margin = 1.96 * residualStd * Math.sqrt(1 + step / n);
    return {
      step,
      pointEstimate: Number(point.toFixed(2)),
      lowerBound: Number(Math.max(0, point - margin).toFixed(2)),
      upperBound: Number((point + margin).toFixed(2)),
    };
  });

  return {
    status: 'FORECASTED',
    method: 'LINEAR_TREND_WITH_BACKTEST',
    horizonDays,
    sampleSize: n,
    minSampleSize,
    backtest: { mae, mapePct },
    predictions,
    uncertaintyNote:
      'Forecast assumes historical trend continuity and provides 95% residual intervals; not a guarantee of future reach or engagement.',
  };
}

export async function generateOptimizationRecommendations(params: {
  workspaceId: string;
  projectId?: string;
  period?: PeriodKey;
  timeZone?: string;
}) {
  const period = params.period ?? '30d';
  const overview = await getWorkspacePerformanceOverview({
    workspaceId: params.workspaceId,
    period,
    timeZone: params.timeZone,
  });
  const cohorts = await getContentCohortsAndBreakdowns({
    workspaceId: params.workspaceId,
    period,
    timeZone: params.timeZone,
  });

  const aiKeyConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const candidates: Array<{
    category: string;
    sourceType: string;
    title: string;
    rationale: string;
    confidenceScore: number;
    evidence: Record<string, unknown>;
  }> = [];

  if (overview.snapshotCount === 0) {
    candidates.push({
      category: 'CADENCE',
      sourceType: 'INSUFFICIENT_DATA',
      title: 'Collect Baseline Analytics Before Optimization',
      rationale:
        'No observed platform metric snapshots exist in this reporting window. Connect an analytics account or run a sync first.',
      confidenceScore: 0.2,
      evidence: {
        supportingMetrics: [],
        sourceContentIds: [],
        observationPeriod: period,
        sampleSize: 0,
        evidenceStrength: 'INSUFFICIENT_DATA',
        limitations: 'Zero observed metric snapshots available.',
        suggestedNextAction: 'Run analytics backfill in Phase 9B before generating strategy changes.',
        executionMode: 'DETERMINISTIC_STATISTICAL',
      },
    });
  } else {
    for (const plat of overview.platformSummaries) {
      const sampleSize = plat.timeSeries.length;
      if (plat.trend.status === 'DETECTED' && plat.trend.direction === 'DOWNWARD') {
        candidates.push({
          category: 'HOOK',
          sourceType: 'DETERMINISTIC_STATISTICAL',
          title: `Test Stronger Opening Hooks on ${plat.platform}`,
          rationale: `${plat.platform} views show a downward historical slope (${plat.trend.slopePerPoint}/day across ${sampleSize} observations). Consider testing alternative opening hooks and titles in a controlled experiment.`,
          confidenceScore: 0.72,
          evidence: {
            supportingMetrics: plat.observedTotals,
            sourceContentIds: cohorts.underperforming
              .filter((c) => c.platform === plat.platform)
              .map((c) => c.externalContentId),
            observationPeriod: period,
            sampleSize,
            evidenceStrength: sampleSize >= 10 ? 'MODERATE' : 'PRELIMINARY',
            limitations: 'Observational correlation only; external seasonality not controlled.',
            suggestedNextAction: 'Create a controlled Hook A/B experiment in the Experimentation tab.',
            executionMode: aiKeyConfigured ? 'STATISTICAL_PLUS_AI_READY' : 'DETERMINISTIC_STATISTICAL',
          },
        });
      } else {
        candidates.push({
          category: 'REPURPOSING',
          sourceType: 'RULE_BASED',
          title: `Repurpose Top ${plat.platform} Content Across Formats`,
          rationale: `${plat.platform} recorded ${plat.observedTotals.views ?? plat.observedTotals.impressions ?? 0} total views/impressions in ${period}. Repurposing top-performing scripts into additional aspect ratios can expand distribution.`,
          confidenceScore: sampleSize >= 5 ? 0.75 : 0.45,
          evidence: {
            supportingMetrics: plat.observedTotals,
            sourceContentIds: cohorts.topPerforming
              .filter((c) => c.platform === plat.platform)
              .map((c) => c.externalContentId),
            observationPeriod: period,
            sampleSize,
            evidenceStrength: sampleSize >= 5 ? 'MODERATE' : 'LOW_SAMPLE',
            limitations:
              'Does not guarantee equivalent engagement on secondary platforms; platform definitions differ.',
            suggestedNextAction: 'Create a new PlatformVariant in Platform Optimization.',
            executionMode: 'RULE_BASED',
          },
        });
      }
    }

    if (cohorts.hourlyDistribution.length > 0) {
      const bestHour = [...cohorts.hourlyDistribution].sort(
        (a, b) => b.avgEngagements - a.avgEngagements
      )[0];
      candidates.push({
        category: 'POSTING_TIME',
        sourceType: 'DETERMINISTIC_STATISTICAL',
        title: `Evaluate ${String(bestHour.hour).padStart(2, '0')}:00 (${bestHour.timeZone}) Publishing Slot`,
        rationale: `Historical posts near ${String(bestHour.hour).padStart(2, '0')}:00 averaged ${bestHour.avgEngagements} engagements across ${bestHour.sampleSize} observed post(s).`,
        confidenceScore: bestHour.sampleSize >= 5 ? 0.7 : 0.35,
        evidence: {
          supportingMetrics: bestHour,
          sourceContentIds: cohorts.topPerforming.map((c) => c.externalContentId),
          observationPeriod: period,
          sampleSize: bestHour.sampleSize,
          evidenceStrength: bestHour.sampleSize >= 5 ? 'MODERATE' : 'INSUFFICIENT_SAMPLE',
          limitations: 'Observational timing correlation only; requires randomized schedule test for causation.',
          suggestedNextAction: 'Schedule next approved post via Phase 8D Content Calendar (human confirmation required).',
          executionMode: 'DETERMINISTIC_STATISTICAL',
        },
      });
    }
  }

  return withTenantDb(params.workspaceId, async (tx) => {
    const created = [];
    for (const c of candidates) {
      const row = await tx.analyticsRecommendation.create({
        data: {
          workspaceId: params.workspaceId,
          projectId: params.projectId ?? null,
          category: c.category,
          sourceType: c.sourceType,
          title: c.title,
          rationale: c.rationale,
          supportingEvidenceJson: c.evidence as Prisma.InputJsonValue,
          confidenceScore: c.confidenceScore,
          status: 'OPEN',
        },
      });
      created.push(row);
    }
    return created;
  });
}
