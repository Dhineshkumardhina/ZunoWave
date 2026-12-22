import { Prisma } from '@prisma/client';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { deleteMemoryEntry, upsertMemoryEntry } from '../../ai/memory/memoryService.ts';

export async function reviewAnalyticsRecommendation(params: {
  workspaceId: string;
  userId: string;
  recommendationId: string;
  action: 'ACCEPT' | 'REJECT' | 'REVERT';
  editedRationale?: string;
}) {
  const rec = await withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.analyticsRecommendation.findUnique({
      where: { id: params.recommendationId },
    });
    if (!existing) {
      throw new HttpError(404, 'RECOMMENDATION_NOT_FOUND', 'Analytics recommendation not found.');
    }

    const nextStatus =
      params.action === 'ACCEPT'
        ? 'ACCEPTED'
        : params.action === 'REJECT'
          ? 'DISMISSED'
          : 'OPEN';

    return tx.analyticsRecommendation.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        rationale: params.editedRationale?.trim() || existing.rationale,
        reviewedById: params.userId,
        reviewedAt: new Date(),
      },
    });
  });

  const memoryKey = `perf_insight_${rec.id}`;
  if (params.action === 'ACCEPT') {
    await upsertMemoryEntry({
      workspaceId: params.workspaceId,
      userId: params.userId,
      input: {
        scope: 'APPROVED_CONTENT',
        projectId: rec.projectId ?? undefined,
        memoryKey,
        summary: `${rec.title}: ${rec.rationale}`.slice(0, 500),
        valueJson: {
          recommendationId: rec.id,
          category: rec.category,
          sourceType: rec.sourceType,
          confidenceScore: rec.confidenceScore,
          supportingEvidence: rec.supportingEvidenceJson,
          humanApprovedBy: params.userId,
          approvedAt: new Date().toISOString(),
        },
        sensitivity: 'PUBLIC_INTERNAL',
        trustLevel: 'SYSTEM_VERIFIED',
        retentionDays: 90,
      },
    });
  } else if (params.action === 'REVERT') {
    const existingMem = await withTenantDb(params.workspaceId, (tx) =>
      tx.memoryEntry.findFirst({
        where: { memoryKey, deletedAt: null },
        select: { id: true },
      })
    );
    if (existingMem) {
      await deleteMemoryEntry({
        workspaceId: params.workspaceId,
        userId: params.userId,
        memoryId: existingMem.id,
      });
    }
  }

  return rec;
}

export interface ExperimentVariantInput {
  key: string;
  label: string;
  experimentType: 'RANDOMIZED' | 'OBSERVATIONAL';
}

export async function createContentExperiment(params: {
  workspaceId: string;
  projectId?: string;
  name: string;
  hypothesis: string;
  variableType: string;
  variants: ExperimentVariantInput[];
  primaryMetric: string;
  minSampleSize: number;
}) {
  if (params.variants.length < 2) {
    throw new HttpError(400, 'INVALID_VARIANTS', 'An experiment requires at least 2 variants.');
  }
  return withTenantDb(params.workspaceId, (tx) =>
    tx.experiment.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: params.projectId ?? null,
        name: params.name.trim(),
        hypothesis: params.hypothesis.trim(),
        variableType: params.variableType,
        variantsJson: params.variants as unknown as Prisma.InputJsonValue,
        primaryMetric: params.primaryMetric,
        minSampleSize: Math.max(20, params.minSampleSize),
        status: 'RUNNING',
        startedAt: new Date(),
      },
    })
  );
}

/**
 * Two-proportion Z-test for comparing variant conversion/engagement rates.
 * Enforces minimum sample size and distinguishes RANDOMIZED vs OBSERVATIONAL designs.
 */
export async function evaluateContentExperiment(params: {
  workspaceId: string;
  experimentId: string;
  observations: Array<{
    variantKey: string;
    trials: number;
    successes: number;
    isRandomized?: boolean;
  }>;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const exp = await tx.experiment.findUnique({ where: { id: params.experimentId } });
    if (!exp) throw new HttpError(404, 'EXPERIMENT_NOT_FOUND', 'Experiment not found.');
    if (params.observations.length < 2) {
      throw new HttpError(400, 'INSUFFICIENT_VARIANTS', 'Provide observations for 2 variants.');
    }

    const [a, b] = params.observations;
    const totalTrials = a.trials + b.trials;
    const allRandomized = Boolean(a.isRandomized && b.isRandomized);

    if (totalTrials < exp.minSampleSize || a.trials < 10 || b.trials < 10) {
      return tx.experimentResult.create({
        data: {
          workspaceId: params.workspaceId,
          experimentId: exp.id,
          winningVariantKey: null,
          pValue: null,
          confidencePct: null,
          isStatisticallySignificant: false,
          variantMetricsJson: { observations: params.observations, allRandomized } as Prisma.InputJsonValue,
          conclusionNote: `INSUFFICIENT_SAMPLE: Observed ${totalTrials} trials; minimum required is ${exp.minSampleSize}.`,
        },
      });
    }

    const pA = a.successes / a.trials;
    const pB = b.successes / b.trials;
    const pPool = (a.successes + b.successes) / totalTrials;
    const se = Math.sqrt(pPool * (1 - pPool) * (1 / a.trials + 1 / b.trials));
    const z = se === 0 ? 0 : (pB - pA) / se;

    // Standard normal two-tailed p-value approximation
    const absZ = Math.abs(z);
    const t = 1 / (1 + 0.2316419 * absZ);
    const d = 0.3989423 * Math.exp((-absZ * absZ) / 2);
    const pOneTail =
      d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    const pValue = Number(Math.min(1, Math.max(0, 2 * pOneTail)).toFixed(4));
    const confidencePct = Number(((1 - pValue) * 100).toFixed(2));
    const significant = pValue < 0.05;
    const winner = significant ? (pB > pA ? b.variantKey : a.variantKey) : null;

    const note = !allRandomized
      ? `OBSERVATIONAL_COMPARISON (not a randomized A/B test): p=${pValue}, confidence=${confidencePct}%. Causal claims prohibited.`
      : significant
        ? `RANDOMIZED_SIGNIFICANT: Variant ${winner} outperformed (p=${pValue}, confidence=${confidencePct}%).`
        : `RANDOMIZED_INCONCLUSIVE: No statistically significant difference at alpha=0.05 (p=${pValue}).`;

    return tx.experimentResult.create({
      data: {
        workspaceId: params.workspaceId,
        experimentId: exp.id,
        winningVariantKey: winner,
        pValue,
        confidencePct,
        isStatisticallySignificant: significant && allRandomized,
        variantMetricsJson: {
          observations: params.observations,
          rates: { [a.variantKey]: Number(pA.toFixed(4)), [b.variantKey]: Number(pB.toFixed(4)) },
          allRandomized,
        } as Prisma.InputJsonValue,
        conclusionNote: note,
      },
    });
  });
}

export async function stopContentExperiment(workspaceId: string, experimentId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const exp = await tx.experiment.findUnique({ where: { id: experimentId } });
    if (!exp) throw new HttpError(404, 'EXPERIMENT_NOT_FOUND', 'Experiment not found.');
    return tx.experiment.update({
      where: { id: exp.id },
      data: { status: 'COMPLETED', endedAt: new Date() },
    });
  });
}
