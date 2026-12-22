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
import {
  CURATED_VOICE_CATALOG,
  SUPPORTED_AUDIO_LOCALES,
} from '../audio-generation/models/voiceCatalog.ts';
import {
  getVoiceProvider,
  listAllVoiceProviders,
} from '../audio-generation/providers/localSpeechProvider.ts';
import type { VoiceProviderKey } from '../audio-generation/providers/voiceProvider.ts';
import { integrateVoiceoverIntoVideo } from '../audio-generation/services/audioAssemblyService.ts';
import {
  authorizeAudioGenerationJob,
  cancelAudioGenerationJob,
  createAudioGenerationJob,
  executeAudioGenerationJob,
} from '../audio-generation/services/audioGenerationService.ts';
import {
  cloneVoiceWithExplicitConsent,
  createVoiceProfile,
  revokeVoiceConsent,
} from '../audio-generation/services/voiceProfileService.ts';
import { getWorkspaceAudioUsageSummary } from '../audio-generation/usage/audioQuotaService.ts';

const providerKeyEnum = z.enum(['elevenlabs', 'google_cloud_tts', 'local_tts', 'mock']);

const createProfileSchema = z.object({
  providerKey: providerKeyEnum,
  providerVoiceId: z.string().trim().min(2).max(160),
  displayName: z.string().trim().min(2).max(160),
  locale: z.string().trim().min(2).max(24).default('en-US'),
  gender: z.enum(['female', 'male', 'neutral']).default('neutral'),
  styleTag: z.string().trim().max(64).optional(),
  isBrandDefault: z.boolean().default(false),
  preferences: z.record(z.string(), z.unknown()).optional(),
});

const cloneVoiceSchema = z.object({
  providerKey: providerKeyEnum.default('elevenlabs'),
  displayName: z.string().trim().min(2).max(160),
  locale: z.string().trim().min(2).max(24).default('en-US'),
  sampleAssetId: z.string().uuid(),
  subjectName: z.string().trim().min(2).max(160),
  subjectEmail: z.string().email(),
  verificationMethod: z.enum([
    'SELF_ATTESTATION',
    'SIGNED_TALENT_RELEASE',
    'VOICE_CAPTCHA',
  ]),
  consentText: z.string().trim().min(20).max(4000),
  spokenPhrase: z.string().trim().max(300).optional(),
  allowMockClone: z.boolean().default(false),
});

const revokeConsentSchema = z.object({
  reason: z.string().trim().min(4).max(300),
});

const pronunciationRuleSchema = z.object({
  term: z.string().trim().min(1).max(160),
  ipaOrPhonetic: z.string().trim().min(1).max(200),
  aliasText: z.string().trim().max(200).optional(),
  locale: z.string().trim().min(2).max(24).default('en-US'),
});

const createAudioJobSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  voiceProfileId: z.string().uuid().optional().nullable(),
  providerKey: providerKeyEnum.default('local_tts'),
  modelKey: z.string().trim().min(2).max(80).optional(),
  providerVoiceId: z.string().trim().min(2).max(160).default('local-default-en'),
  locale: z.string().trim().min(2).max(24).default('en-US'),
  outputFormat: z.enum(['MP3', 'WAV']).default('WAV'),
  text: z.string().trim().min(1).max(25000),
  useSsml: z.boolean().default(false),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  pitch: z.number().min(-10).max(10).default(0),
  emotion: z.string().trim().max(48).optional(),
  authorizeCost: z.boolean().default(false),
  executeImmediately: z.boolean().default(true),
  allowFallback: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

const integrateVideoSchema = z.object({
  videoAssetId: z.string().uuid(),
  voiceoverAssetId: z.string().uuid(),
});

export function createAudioGenerationRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);
  router.use(requireFeatureEntitlement('allowVoiceGeneration'));

  router.get(
    '/providers',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler(async (_req, res) => {
      res.json({
        providers: listAllVoiceProviders(),
        supportedLocales: SUPPORTED_AUDIO_LOCALES,
      });
    })
  );

  router.get(
    '/voices/catalog',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler(async (req, res) => {
      const providerParam = typeof req.query.provider === 'string' ? req.query.provider : undefined;
      const localeParam = typeof req.query.locale === 'string' ? req.query.locale : undefined;

      if (providerParam && ['elevenlabs', 'google_cloud_tts', 'local_tts', 'mock'].includes(providerParam)) {
        const p = getVoiceProvider(providerParam as VoiceProviderKey);
        const voices = await p.listCatalogVoices(localeParam);
        res.json({ voices });
        return;
      }

      const filtered = CURATED_VOICE_CATALOG.filter(
        (v) => !localeParam || v.locale === localeParam
      );
      res.json({ voices: filtered });
    })
  );

  router.get(
    '/voices',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const profiles = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.voiceProfile.findMany({
          where: { deletedAt: null },
          include: { consentRecords: { where: { revokedAt: null } } },
          orderBy: [{ isBrandDefault: 'desc' }, { createdAt: 'desc' }],
        })
      );
      res.json({ profiles });
    })
  );

  router.post(
    '/voices',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(createProfileSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof createProfileSchema>;
      const profile = await createVoiceProfile({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });
      res.status(201).json({ profile });
    })
  );

  router.post(
    '/voices/clone',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(cloneVoiceSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof cloneVoiceSchema>;
      const result = await cloneVoiceWithExplicitConsent({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });
      res.status(201).json(result);
    })
  );

  router.post(
    '/voices/:voiceId/revoke-consent',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(revokeConsentSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof revokeConsentSchema>;
      const profile = await revokeVoiceConsent({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        voiceProfileId: String(req.params.voiceId),
        reason: body.reason,
      });
      res.json({ profile });
    })
  );

  router.get(
    '/pronunciation-rules',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const rules = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.pronunciationRule.findMany({ orderBy: { term: 'asc' } })
      );
      res.json({ rules });
    })
  );

  router.post(
    '/pronunciation-rules',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(pronunciationRuleSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof pronunciationRuleSchema>;
      const rule = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.pronunciationRule.upsert({
          where: {
            workspaceId_term_locale: {
              workspaceId: req.workspaceContext!.workspaceId,
              term: body.term,
              locale: body.locale,
            },
          },
          update: {
            ipaOrPhonetic: body.ipaOrPhonetic,
            aliasText: body.aliasText ?? null,
          },
          create: {
            workspaceId: req.workspaceContext!.workspaceId,
            term: body.term,
            ipaOrPhonetic: body.ipaOrPhonetic,
            aliasText: body.aliasText ?? null,
            locale: body.locale,
            createdById: req.authUser!.id,
          },
        })
      );
      res.status(201).json({ rule });
    })
  );

  router.post(
    '/jobs',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(createAudioJobSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof createAudioJobSchema>;
      const job = await createAudioGenerationJob({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });

      if (body.executeImmediately && job.costAuthorized && job.status === 'QUEUED') {
        const executed = await executeAudioGenerationJob({
          workspaceId: req.workspaceContext!.workspaceId,
          userId: req.authUser!.id,
          jobId: job.id,
          allowFallback: body.allowFallback,
        });
        res.status(201).json(executed);
        return;
      }

      res.status(201).json({ job });
    })
  );

  router.post(
    '/jobs/:jobId/authorize',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const authorized = await authorizeAudioGenerationJob({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        jobId: String(req.params.jobId),
      });
      res.json({ job: authorized });
    })
  );

  router.post(
    '/jobs/:jobId/execute',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await executeAudioGenerationJob({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        jobId: String(req.params.jobId),
        allowFallback: Boolean((req.body as { allowFallback?: boolean })?.allowFallback),
      });
      res.json(result);
    })
  );

  router.post(
    '/jobs/:jobId/cancel',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const job = await cancelAudioGenerationJob({
        workspaceId: req.workspaceContext!.workspaceId,
        jobId: String(req.params.jobId),
      });
      res.json({ job });
    })
  );

  router.get(
    '/jobs/:jobId',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const job = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.audioGenerationJob.findUnique({ where: { id: String(req.params.jobId) } })
      );
      if (!job) throw new HttpError(404, 'NOT_FOUND', 'Audio generation job not found.');
      res.json({ job });
    })
  );

  router.post(
    '/integrate-video',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(integrateVideoSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof integrateVideoSchema>;
      const result = await integrateVoiceoverIntoVideo({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        videoAssetId: body.videoAssetId,
        voiceoverAssetId: body.voiceoverAssetId,
      });
      res.status(201).json(result);
    })
  );

  router.get(
    '/usage',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const summary = await getWorkspaceAudioUsageSummary(
        req.workspaceContext!.workspaceId
      );
      res.json(summary);
    })
  );

  return router;
}
