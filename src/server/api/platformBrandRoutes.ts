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
import {
  createBrandProfileVersion,
  createOptimizedPlatformVariant,
  evaluateBrandConsistency,
} from '../platform-brand/brandAndPlatformService.ts';
import {
  PLATFORM_SPECIFICATIONS,
  SUPPORTED_PLATFORMS,
  validateAgainstPlatformSpec,
} from '../platform-brand/platformSpecs.ts';

const brandVersionSchema = z.object({
  brandName: z.string().trim().min(1).max(160),
  brandDescription: z.string().trim().max(4000).optional(),
  targetAudience: z.string().trim().max(300).optional(),
  brandVoice: z.string().trim().max(300).optional(),
  toneGuidelines: z.string().trim().max(4000).optional(),
  approvedTerminology: z.array(z.string()).optional(),
  prohibitedTerminology: z.array(z.string()).optional(),
  brandColors: z.array(z.string()).optional(),
  typography: z.record(z.string(), z.string()).optional(),
  logoAssetIds: z.array(z.string().uuid()).optional(),
  visualStyle: z.string().trim().max(300).optional(),
  productInfo: z.record(z.string(), z.unknown()).optional(),
  pronunciationGlossary: z
    .array(z.object({ term: z.string(), phonetic: z.string() }))
    .optional(),
  languagePrefs: z.array(z.string()).optional(),
  approvedCtas: z.array(z.string()).optional(),
  contentRestrictions: z.string().trim().max(4000).optional(),
});

const brandCheckSchema = z.object({
  scriptText: z.string().min(1).max(25000),
  callToAction: z.string().optional(),
  hasLogoOverlay: z.boolean().optional(),
});

const createVariantSchema = z.object({
  projectId: z.string().uuid(),
  sourceAssetId: z.string().uuid().optional().nullable(),
  languageVariantId: z.string().uuid().optional().nullable(),
  platform: z.enum(SUPPORTED_PLATFORMS),
  aspectRatio: z.string().trim().min(2).max(16),
  durationSec: z.number().min(0.5).max(43200),
  baseScript: z.string().trim().min(2).max(25000),
  baseTitle: z.string().trim().max(200).optional(),
});

const validatePlatformSchema = z.object({
  platform: z.enum(SUPPORTED_PLATFORMS),
  aspectRatio: z.string().trim().min(2).max(16),
  durationSec: z.number().min(0.1),
  title: z.string().optional(),
  description: z.string().optional(),
  codec: z.string().optional(),
  fileSizeMb: z.number().optional(),
});

export function createPlatformBrandRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);

  router.get(
    '/platforms',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler(async (_req, res) => {
      res.json({ platforms: Object.values(PLATFORM_SPECIFICATIONS) });
    })
  );

  router.post(
    '/platforms/validate',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    validateBody(validatePlatformSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof validatePlatformSchema>;
      res.json(validateAgainstPlatformSpec(body));
    })
  );

  router.get(
    '/brand-profiles',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const versions = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.brandProfileVersion.findMany({ orderBy: { version: 'desc' } })
      );
      res.json({ versions });
    })
  );

  router.post(
    '/brand-profiles',
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(brandVersionSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof brandVersionSchema>;
      const profile = await createBrandProfileVersion({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });
      res.status(201).json({ profile });
    })
  );

  router.post(
    '/brand-consistency/evaluate',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    validateBody(brandCheckSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof brandCheckSchema>;
      const report = await evaluateBrandConsistency({
        workspaceId: req.workspaceContext!.workspaceId,
        ...body,
      });
      res.json({ report });
    })
  );

  router.post(
    '/variants',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(createVariantSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof createVariantSchema>;
      const variant = await createOptimizedPlatformVariant({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });
      res.status(201).json({ variant });
    })
  );

  router.get(
    '/projects/:projectId/variants',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const variants = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.platformVariant.findMany({
          where: { projectId: String(req.params.projectId) },
          orderBy: { createdAt: 'desc' },
        })
      );
      res.json({ variants });
    })
  );

  router.post(
    '/variants/:variantId/approve',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const variant = await withTenantDb(req.workspaceContext!.workspaceId, async (tx) => {
        const existing = await tx.platformVariant.findUnique({
          where: { id: String(req.params.variantId) },
        });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Platform variant not found.');
        return tx.platformVariant.update({
          where: { id: existing.id },
          data: {
            approvalStatus: 'APPROVED',
            approvedById: req.authUser!.id,
            approvedAt: new Date(),
          },
        });
      });
      res.json({ variant });
    })
  );

  return router;
}
