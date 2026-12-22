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
import { subtitleCueSchema } from '../media/subtitleEngine.ts';
import {
  cancelMediaQualityAssessment,
  createMediaQualityAssessment,
  createOrUpdateQualityPolicy,
  executeMediaQualityAssessment,
  remediateMediaQualityIssue,
} from '../quality-intelligence/services/qualityAssessmentService.ts';

const createPolicySchema = z.object({
  name: z.string().trim().min(2).max(120),
  projectType: z.string().trim().min(2).max(40).default('DEFAULT'),
  targetPlatform: z.string().trim().min(2).max(40).default('GENERAL'),
  thresholds: z.record(z.string(), z.number()).default({}),
  isDefault: z.boolean().default(false),
});

const runAssessmentSchema = z.object({
  mediaAssetId: z.string().uuid(),
  languageVariantId: z.string().uuid().optional().nullable(),
  policyId: z.string().uuid().optional().nullable(),
  cues: z.array(subtitleCueSchema).optional(),
  knownSyncMarkerOffsetMs: z.number().optional().nullable(),
  hasSeparateMusicBed: z.boolean().optional(),
  executeImmediately: z.boolean().default(true),
});

const resolveIssueSchema = z.object({
  status: z.enum(['ACKNOWLEDGED', 'FIXED', 'WAIVED']),
});

const remediateSchema = z.object({
  action: z.enum(['NORMALIZE_AUDIO', 'DYNAMIC_DUCKING']),
  assetId: z.string().uuid(),
  musicAssetId: z.string().uuid().optional().nullable(),
});

export function createQualityRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);

  router.get(
    '/policies',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const policies = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.qualityPolicy.findMany({ orderBy: { createdAt: 'desc' } })
      );
      res.json({ policies });
    })
  );

  router.post(
    '/policies',
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(createPolicySchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof createPolicySchema>;
      const policy = await createOrUpdateQualityPolicy({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });
      res.status(201).json({ policy });
    })
  );

  router.post(
    '/assessments',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(runAssessmentSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof runAssessmentSchema>;
      const assessment = await createMediaQualityAssessment({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        mediaAssetId: body.mediaAssetId,
        languageVariantId: body.languageVariantId,
        policyId: body.policyId,
      });

      if (body.executeImmediately) {
        const completed = await executeMediaQualityAssessment({
          workspaceId: req.workspaceContext!.workspaceId,
          assessmentId: assessment.id,
          cues: body.cues,
          knownSyncMarkerOffsetMs: body.knownSyncMarkerOffsetMs,
          hasSeparateMusicBed: body.hasSeparateMusicBed,
        });
        res.status(201).json({ assessment: completed });
        return;
      }

      res.status(201).json({ assessment });
    })
  );

  router.post(
    '/assessments/:assessmentId/execute',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const completed = await executeMediaQualityAssessment({
        workspaceId: req.workspaceContext!.workspaceId,
        assessmentId: String(req.params.assessmentId),
      });
      res.json({ assessment: completed });
    })
  );

  router.post(
    '/assessments/:assessmentId/cancel',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const cancelled = await cancelMediaQualityAssessment(
        req.workspaceContext!.workspaceId,
        String(req.params.assessmentId)
      );
      res.json({ assessment: cancelled });
    })
  );

  router.get(
    '/assets/:assetId/history',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const history = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.mediaQualityAssessment.findMany({
          where: { mediaAssetId: String(req.params.assetId) },
          include: { issues: true },
          orderBy: { createdAt: 'desc' },
        })
      );
      res.json({ history });
    })
  );

  router.patch(
    '/issues/:issueId',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    validateBody(resolveIssueSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof resolveIssueSchema>;
      const updated = await withTenantDb(req.workspaceContext!.workspaceId, async (tx) => {
        const existing = await tx.qualityIssue.findUnique({
          where: { id: String(req.params.issueId) },
        });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Quality issue not found.');
        return tx.qualityIssue.update({
          where: { id: existing.id },
          data: {
            status: body.status,
            resolvedById: req.authUser!.id,
            resolvedAt: new Date(),
          },
        });
      });
      res.json({ issue: updated });
    })
  );

  router.post(
    '/remediate',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(remediateSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof remediateSchema>;
      const result = await remediateMediaQualityIssue({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });
      res.status(201).json(result);
    })
  );

  return router;
}
