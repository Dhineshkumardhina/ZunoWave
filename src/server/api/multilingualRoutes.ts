import { Router } from 'express';
import { requireFeatureEntitlement } from '../billing/entitlementService.ts';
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
import { executeLanguageVariantDubbing } from '../multilingual/services/dubbingEngine.ts';
import {
  getCapabilityDrivenLanguages,
  type LocalizedSegment,
  translateAndCreateVariant,
} from '../multilingual/services/translationService.ts';

const glossarySchema = z.object({
  sourceTerm: z.string().trim().min(1).max(160),
  targetTerm: z.string().trim().min(1).max(160),
  targetLocale: z.string().trim().min(2).max(24),
  doNotTranslate: z.boolean().default(false),
  notes: z.string().trim().max(300).optional(),
});

const translateVariantSchema = z.object({
  projectId: z.string().uuid(),
  sourceVideoAssetId: z.string().uuid().optional().nullable(),
  sourceTranscriptId: z.string().uuid().optional().nullable(),
  sourceLanguage: z.string().trim().min(2).max(24).default('en-US'),
  targetLanguage: z.string().trim().min(2).max(24),
  regionPreference: z.string().trim().max(64).optional(),
  sourceScript: z.string().trim().max(25000).optional(),
  sourceSegments: z
    .array(
      z.object({
        id: z.string(),
        index: z.number().int().min(1),
        startSec: z.number().min(0),
        endSec: z.number().min(0.05),
        speakerLabel: z.string().default('Speaker 1'),
        text: z.string().min(1),
      })
    )
    .optional(),
  authorizeCost: z.boolean().default(false),
});

const editTranslationSchema = z.object({
  localizedScript: z.string().trim().min(1).max(25000).optional(),
  segments: z
    .array(
      z.object({
        id: z.string(),
        translatedText: z.string().min(1).max(2000),
        culturalNotes: z.string().max(400).optional(),
      })
    )
    .optional(),
});

const dubVariantSchema = z.object({
  providerKey: z
    .enum(['elevenlabs', 'google_cloud_tts', 'local_tts', 'mock'])
    .default('local_tts'),
  defaultVoiceId: z.string().trim().min(2).max(160).default('local-default-en'),
  speakerVoiceMap: z
    .record(
      z.string(),
      z.object({
        voiceProfileId: z.string().uuid().optional(),
        providerVoiceId: z.string().optional(),
      })
    )
    .optional(),
  backgroundMusicAssetId: z.string().uuid().optional().nullable(),
  authorizeCost: z.boolean().default(false),
  allowFallback: z.boolean().default(false),
  renderVideo: z.boolean().default(true),
});

const finalApprovalSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  nativeSpeakerReviewed: z.boolean(),
});

export function createMultilingualRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);
  router.use(requireFeatureEntitlement('allowMultilingualDubbing'));

  router.get(
    '/languages',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler(async (_req, res) => {
      res.json({ languages: getCapabilityDrivenLanguages() });
    })
  );

  router.get(
    '/glossary',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const terms = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.translationGlossaryTerm.findMany({ orderBy: { sourceTerm: 'asc' } })
      );
      res.json({ terms });
    })
  );

  router.post(
    '/glossary',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(glossarySchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof glossarySchema>;
      const term = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.translationGlossaryTerm.upsert({
          where: {
            workspaceId_sourceTerm_targetLocale: {
              workspaceId: req.workspaceContext!.workspaceId,
              sourceTerm: body.sourceTerm,
              targetLocale: body.targetLocale,
            },
          },
          update: {
            targetTerm: body.targetTerm,
            doNotTranslate: body.doNotTranslate,
            notes: body.notes ?? null,
          },
          create: {
            workspaceId: req.workspaceContext!.workspaceId,
            sourceTerm: body.sourceTerm,
            targetTerm: body.targetTerm,
            targetLocale: body.targetLocale,
            doNotTranslate: body.doNotTranslate,
            notes: body.notes ?? null,
            createdById: req.authUser!.id,
          },
        })
      );
      res.status(201).json({ term });
    })
  );

  router.post(
    '/variants/translate',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(translateVariantSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof translateVariantSchema>;
      const variant = await translateAndCreateVariant({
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
        tx.languageVariant.findMany({
          where: { projectId: String(req.params.projectId) },
          orderBy: { languageCode: 'asc' },
        })
      );
      res.json({ variants });
    })
  );

  router.get(
    '/variants/:variantId',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const variant = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.languageVariant.findUnique({ where: { id: String(req.params.variantId) } })
      );
      if (!variant) throw new HttpError(404, 'NOT_FOUND', 'Language variant not found.');
      res.json({ variant });
    })
  );

  router.patch(
    '/variants/:variantId/translation',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(editTranslationSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof editTranslationSchema>;
      const updated = await withTenantDb(req.workspaceContext!.workspaceId, async (tx) => {
        const existing = await tx.languageVariant.findUnique({
          where: { id: String(req.params.variantId) },
        });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Language variant not found.');
        const currentSegs =
          (existing.translatedSegments as unknown as LocalizedSegment[]) || [];
        const patchMap = new Map((body.segments ?? []).map((s) => [s.id, s]));
        const nextSegs = currentSegs.map((s) => {
          const p = patchMap.get(s.id);
          return p
            ? {
                ...s,
                translatedText: p.translatedText,
                culturalNotes: p.culturalNotes ?? s.culturalNotes,
              }
            : s;
        });
        const nextScript =
          body.localizedScript ?? nextSegs.map((s) => s.translatedText).join(' ');
        return tx.languageVariant.update({
          where: { id: existing.id },
          data: {
            translatedSegments: nextSegs as unknown as object,
            localizedScript: nextScript,
            translationStatus: 'EDITED',
          },
        });
      });
      res.json({ variant: updated });
    })
  );

  router.post(
    '/variants/:variantId/approve-translation',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const variant = await withTenantDb(req.workspaceContext!.workspaceId, async (tx) => {
        const existing = await tx.languageVariant.findUnique({
          where: { id: String(req.params.variantId) },
        });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Language variant not found.');
        return tx.languageVariant.update({
          where: { id: existing.id },
          data: { translationStatus: 'APPROVED' },
        });
      });
      res.json({ variant });
    })
  );

  router.post(
    '/variants/:variantId/dub',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(dubVariantSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof dubVariantSchema>;
      const result = await executeLanguageVariantDubbing({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        variantId: String(req.params.variantId),
        ...body,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/variants/:variantId/approve-final',
    requirePermission(PERMISSIONS.APPROVALS_SIGNOFF),
    validateBody(finalApprovalSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof finalApprovalSchema>;
      if (body.decision === 'APPROVED' && !body.nativeSpeakerReviewed) {
        throw new HttpError(
          400,
          'NATIVE_REVIEW_REQUIRED',
          'Production language certification requires nativeSpeakerReviewed=true.'
        );
      }

      const variant = await withTenantDb(req.workspaceContext!.workspaceId, async (tx) => {
        const existing = await tx.languageVariant.findUnique({
          where: { id: String(req.params.variantId) },
        });
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Language variant not found.');
        return tx.languageVariant.update({
          where: { id: existing.id },
          data: {
            approvalStatus: body.decision,
            nativeSpeakerReviewed: body.nativeSpeakerReviewed,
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
