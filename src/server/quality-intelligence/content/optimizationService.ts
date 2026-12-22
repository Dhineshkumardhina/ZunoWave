import { createHash } from 'crypto';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { evaluateContentQuality, type ContentEvaluationInput } from './contentEvaluator.ts';
import { extractFactualClaims } from './factVerificationService.ts';

export interface ProposedRecommendation {
  category:
    | 'HOOK'
    | 'STRUCTURE'
    | 'CONCISE_WORDING'
    | 'CTA'
    | 'ACCESSIBILITY'
    | 'FACTUAL_CORRECTION'
    | 'SCENE_IMPROVEMENT';
  targetRef: string;
  originalText: string;
  suggestedText: string;
  rationale: string;
}

export function buildOptimizationRecommendations(
  scriptText: string,
  dimensions: Array<{ dimension: string; score: number; finding: string }>,
  claimCount: number
): ProposedRecommendation[] {
  const recs: ProposedRecommendation[] = [];
  const firstLine = scriptText.split(/[.!?।]/)[0]?.trim() || scriptText.slice(0, 80);

  const hookDim = dimensions.find((d) => d.dimension === 'opening_hook');
  if (hookDim && hookDim.score < 85) {
    recs.push({
      category: 'HOOK',
      targetRef: 'sentence_1',
      originalText: firstLine,
      suggestedText: `Stop wasting hours on manual edits — ${firstLine}`,
      rationale: 'Sharper problem-first opening hook increases initial retention (advisory heuristic).',
    });
  }

  const ctaDim = dimensions.find((d) => d.dimension === 'cta_effectiveness');
  if (ctaDim && ctaDim.score < 70) {
    recs.push({
      category: 'CTA',
      targetRef: 'closing',
      originalText: '(missing CTA)',
      suggestedText: 'Start your free ZunoWave workspace today and publish in minutes.',
      rationale: 'Explicit call to action improves conversion clarity.',
    });
  }

  const accDim = dimensions.find((d) => d.dimension === 'accessibility');
  if (accDim && accDim.score < 80) {
    recs.push({
      category: 'ACCESSIBILITY',
      targetRef: 'captions',
      originalText: '(no captions)',
      suggestedText: 'Generate synchronized SRT/VTT captions and verify contrast before export.',
      rationale: 'Captions improve accessibility and silent-autoplay engagement.',
    });
  }

  if (claimCount > 0) {
    recs.push({
      category: 'FACTUAL_CORRECTION',
      targetRef: 'claims',
      originalText: `${claimCount} unverified claim(s)`,
      suggestedText: 'Attach primary HTTPS source citations or soften absolute statistics.',
      rationale: 'Unverified claims cannot be certified without external evidence.',
    });
  }

  return recs;
}

export async function runAndPersistContentEvaluation(params: {
  workspaceId: string;
  userId: string;
  projectId?: string | null;
  scriptVersionId?: string | null;
  transcriptId?: string | null;
  input: ContentEvaluationInput;
}) {
  const result = await evaluateContentQuality(params.input);
  const claims = extractFactualClaims(params.input.scriptText);
  const recs = buildOptimizationRecommendations(
    params.input.scriptText,
    result.dimensions,
    claims.length
  );
  const contentHash = createHash('sha256').update(params.input.scriptText).digest('hex');

  return withTenantDb(params.workspaceId, async (tx) => {
    const evalRecord = await tx.contentEvaluation.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: params.projectId ?? null,
        scriptVersionId: params.scriptVersionId ?? null,
        transcriptId: params.transcriptId ?? null,
        createdById: params.userId,
        contentSnapshotHash: contentHash,
        evaluationMode: result.evaluationMode,
        externalVerifyStatus: claims.length > 0 ? 'BLOCKED' : 'NO_CLAIMS_DETECTED',
        editorialDimensionsJson: result.dimensions as unknown as object,
        safetyFlagsJson: result.safetyFlags as unknown as object,
        heuristicEngagementScore: result.heuristicEngagementScore,
        legalCertProvided: false,
      },
    });

    if (claims.length > 0) {
      await tx.factualClaim.createMany({
        data: claims.map((c) => ({
          workspaceId: params.workspaceId,
          evaluationId: evalRecord.id,
          originalClaim: c.originalClaim,
          locationRef: c.locationRef,
          status: c.status,
          evidence: c.evidence,
          sourceUrl: c.sourceUrl,
          sourcePublishedAt: c.sourcePublishedAt,
          retrievedAt: c.retrievedAt,
          confidence: c.confidence,
        })),
      });
    }

    if (recs.length > 0) {
      await tx.optimizationRecommendation.createMany({
        data: recs.map((r) => ({
          workspaceId: params.workspaceId,
          evaluationId: evalRecord.id,
          category: r.category,
          targetRef: r.targetRef,
          originalText: r.originalText,
          suggestedText: r.suggestedText,
          rationale: r.rationale,
        })),
      });
    }

    return tx.contentEvaluation.findUniqueOrThrow({
      where: { id: evalRecord.id },
      include: { claims: true, recommendations: true },
    });
  });
}

/**
 * Invalidates prior APPROVED ContentEvaluations when content changes (hash mismatch).
 */
export async function invalidateOutdatedApprovalsOnContentEdit(params: {
  workspaceId: string;
  projectId: string;
  newContentText: string;
}) {
  const newHash = createHash('sha256').update(params.newContentText).digest('hex');
  return withTenantDb(params.workspaceId, (tx) =>
    tx.contentEvaluation.updateMany({
      where: {
        projectId: params.projectId,
        approvalStatus: 'APPROVED',
        contentSnapshotHash: { not: newHash },
      },
      data: { approvalStatus: 'INVALIDATED_BY_EDIT' },
    })
  );
}

export async function applyApprovedRecommendation(params: {
  workspaceId: string;
  userId: string;
  recommendationId: string;
  humanApproved: boolean;
}) {
  if (!params.humanApproved) {
    throw new HttpError(
      403,
      'APPROVAL_REQUIRED',
      'Explicit human approval is required before applying optimization recommendations.'
    );
  }

  return withTenantDb(params.workspaceId, async (tx) => {
    const rec = await tx.optimizationRecommendation.findUnique({
      where: { id: params.recommendationId },
    });
    if (!rec) throw new HttpError(404, 'NOT_FOUND', 'Recommendation not found.');

    const updated = await tx.optimizationRecommendation.update({
      where: { id: rec.id },
      data: {
        status: 'APPLIED',
        appliedById: params.userId,
        appliedAt: new Date(),
      },
    });

    // Applying a recommendation changes content -> invalidate prior evaluation approval
    await tx.contentEvaluation.update({
      where: { id: rec.evaluationId },
      data: { approvalStatus: 'INVALIDATED_BY_EDIT' },
    });

    return updated;
  });
}
