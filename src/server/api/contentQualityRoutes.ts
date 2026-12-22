import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { withTenantDb } from '../db/prisma.ts';
import { asyncHandler, HttpError } from '../http/errors.ts';
import { validateBody } from '../http/validate.ts';
import { verifyClaimAgainstHttpsSource } from '../quality-intelligence/content/factVerificationService.ts';
import {
  applyApprovedRecommendation,
  invalidateOutdatedApprovalsOnContentEdit,
  runAndPersistContentEvaluation,
} from '../quality-intelligence/content/optimizationService.ts';

const evaluateContentSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  scriptVersionId: z.string().uuid().optional().nullable(),
  transcriptId: z.string().uuid().optional().nullable(),
  scriptText: z.string().trim().min(5).max(25000),
  targetAudience: z.string().trim().max(200).optional(),
  platform: z.string().trim().max(80).optional(),
  expectedDurationSec: z.number().min(1).max(3600).optional(),
  hasCaptions: z.boolean().optional(),
  visualDirections: z.array(z.string()).optional(),
  hasVoiceConsentVerified: z.boolean().optional(),
  restrictedVocabulary: z.array(z.string()).optional(),
});

const verifyClaimSchema = z.object({
  sourceUrl: z.string().url(),
});

const applyRecSchema = z.object({
  humanApproved: z.boolean(),
});

const invalidateSchema = z.object({
  projectId: z.string().uuid(),
  newContentText: z.string().min(1),
});

export function createContentQualityRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);

  router.post(
    '/evaluate',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(evaluateContentSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof evaluateContentSchema>;
      const evaluation = await runAndPersistContentEvaluation({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        projectId: body.projectId,
        scriptVersionId: body.scriptVersionId,
        transcriptId: body.transcriptId,
        input: {
          scriptText: body.scriptText,
          targetAudience: body.targetAudience,
          platform: body.platform,
          expectedDurationSec: body.expectedDurationSec,
          hasCaptions: body.hasCaptions,
          visualDirections: body.visualDirections,
          hasVoiceConsentVerified: body.hasVoiceConsentVerified,
          restrictedVocabulary: body.restrictedVocabulary,
        },
      });
      res.status(201).json({ evaluation });
    })
  );

  router.get(
    '/evaluations/:evaluationId',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const evaluation = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.contentEvaluation.findUnique({
          where: { id: String(req.params.evaluationId) },
          include: { claims: true, recommendations: true },
        })
      );
      if (!evaluation) throw new HttpError(404, 'NOT_FOUND', 'Content evaluation not found.');
      res.json({ evaluation });
    })
  );

  router.post(
    '/evaluations/:evaluationId/approve',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const updated = await withTenantDb(req.workspaceContext!.workspaceId, async (tx) => {
        const existing = await tx.contentEvaluation.findUnique({
          where: { id: String(req.params.evaluationId) },
        });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Content evaluation not found.');
        return tx.contentEvaluation.update({
          where: { id: existing.id },
          data: {
            approvalStatus: 'APPROVED',
            approvedById: req.authUser!.id,
            approvedAt: new Date(),
          },
        });
      });
      res.json({ evaluation: updated });
    })
  );

  router.post(
    '/claims/:claimId/verify-source',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(verifyClaimSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof verifyClaimSchema>;
      const claim = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.factualClaim.findUnique({ where: { id: String(req.params.claimId) } })
      );
      if (!claim) throw new HttpError(404, 'NOT_FOUND', 'Factual claim not found.');

      const result = await verifyClaimAgainstHttpsSource({
        claimText: claim.originalClaim,
        sourceUrl: body.sourceUrl,
      });

      const updated = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.factualClaim.update({
          where: { id: claim.id },
          data: {
            status: result.status,
            evidence: result.evidence,
            sourceUrl: result.sourceUrl,
            sourcePublishedAt: result.sourcePublishedAt,
            retrievedAt: result.retrievedAt,
            confidence: result.confidence,
          },
        })
      );
      res.json({ claim: updated });
    })
  );

  router.post(
    '/recommendations/:recommendationId/apply',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    validateBody(applyRecSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof applyRecSchema>;
      const recommendation = await applyApprovedRecommendation({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        recommendationId: String(req.params.recommendationId),
        humanApproved: body.humanApproved,
      });
      res.json({ recommendation });
    })
  );

  router.post(
    '/invalidate-approvals',
    requirePermission(PERMISSIONS.PROJECTS_UPDATE),
    validateBody(invalidateSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof invalidateSchema>;
      const resCount = await invalidateOutdatedApprovalsOnContentEdit({
        workspaceId: req.workspaceContext!.workspaceId,
        projectId: body.projectId,
        newContentText: body.newContentText,
      });
      res.json({ invalidatedCount: resCount.count });
    })
  );

  return router;
}
