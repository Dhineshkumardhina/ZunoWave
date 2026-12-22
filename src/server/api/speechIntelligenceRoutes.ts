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
  computeCharacterErrorRate,
  computeWordErrorRate,
  evaluateSubtitleReadability,
} from '../speech-intelligence/metrics/qualityMetrics.ts';
import { listAllSttProviders } from '../speech-intelligence/providers/localSttProviders.ts';
import type {
  SilenceRegion,
  TranscriptSegment,
} from '../speech-intelligence/providers/sttProvider.ts';
import {
  buildApprovedTimelineEdits,
  exportTranscriptSubtitles,
  searchTranscriptSegments,
  transcribeWorkspaceMedia,
  updateTranscriptSegments,
} from '../speech-intelligence/services/transcriptIntelligenceService.ts';

const transcribeSchema = z.object({
  mediaAssetId: z.string().uuid(),
  providerKey: z
    .enum([
      'google_cloud_stt',
      'openai_stt',
      'faster_whisper',
      'local_stt',
      'deterministic_fallback',
    ])
    .default('local_stt'),
  language: z.string().trim().min(2).max(24).default('auto'),
  enableDiarization: z.boolean().default(true),
  maxSpeakers: z.number().int().min(1).max(8).optional(),
  transcriptHint: z.string().trim().max(8000).optional(),
  allowFallback: z.boolean().default(true),
});

const editSegmentsSchema = z.object({
  segments: z
    .array(
      z.object({
        id: z.string().uuid(),
        text: z.string().trim().max(2000).optional(),
        speakerLabel: z.string().trim().min(1).max(64).optional(),
        startSec: z.number().min(0).optional(),
        endSec: z.number().min(0.1).optional(),
      })
    )
    .min(1)
    .max(500),
});

const timelineEditsSchema = z.object({
  totalDurationSec: z.number().min(0.2),
  approvedRemovalRanges: z
    .array(
      z.object({
        startSec: z.number().min(0),
        endSec: z.number().min(0.05),
        reason: z.string().trim().min(1).max(120),
      })
    )
    .max(200),
  userApprovedPolicy: z.boolean(),
});

const evaluateQualitySchema = z.object({
  referenceText: z.string().trim().min(1).max(20000),
});

export function createSpeechIntelligenceRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);
  router.use(requireFeatureEntitlement('allowTranscription'));

  router.get(
    '/providers',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler(async (_req, res) => {
      res.json({ providers: listAllSttProviders() });
    })
  );

  router.post(
    '/transcribe',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(transcribeSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof transcribeSchema>;
      const transcript = await transcribeWorkspaceMedia({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        ...body,
      });
      res.status(201).json({ transcript });
    })
  );

  router.get(
    '/transcripts/:transcriptId',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const transcript = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.audioTranscript.findUnique({ where: { id: String(req.params.transcriptId) } })
      );
      if (!transcript) throw new HttpError(404, 'NOT_FOUND', 'Transcript not found.');
      res.json({ transcript });
    })
  );

  router.patch(
    '/transcripts/:transcriptId',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(editSegmentsSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof editSegmentsSchema>;
      const transcript = await updateTranscriptSegments({
        workspaceId: req.workspaceContext!.workspaceId,
        transcriptId: String(req.params.transcriptId),
        segments: body.segments,
      });
      res.json({ transcript });
    })
  );

  router.get(
    '/transcripts/:transcriptId/search',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const transcript = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.audioTranscript.findUnique({ where: { id: String(req.params.transcriptId) } })
      );
      if (!transcript) throw new HttpError(404, 'NOT_FOUND', 'Transcript not found.');
      const matches = searchTranscriptSegments(
        (transcript.segmentsJson as unknown as TranscriptSegment[]) || [],
        q
      );
      res.json({ query: q, matches });
    })
  );

  router.get(
    '/transcripts/:transcriptId/export',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const rawFmt = typeof req.query.format === 'string' ? req.query.format.toUpperCase() : 'SRT';
      if (!['SRT', 'VTT', 'JSON', 'TXT'].includes(rawFmt)) {
        throw new HttpError(400, 'INVALID_FORMAT', 'Export format must be SRT, VTT, JSON, or TXT.');
      }
      const transcript = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.audioTranscript.findUnique({ where: { id: String(req.params.transcriptId) } })
      );
      if (!transcript) throw new HttpError(404, 'NOT_FOUND', 'Transcript not found.');

      const exported = exportTranscriptSubtitles({
        transcript,
        format: rawFmt as 'SRT' | 'VTT' | 'JSON' | 'TXT',
        autoCorrectTiming: req.query.autoCorrect !== 'false',
      });
      res.json(exported);
    })
  );

  router.post(
    '/transcripts/:transcriptId/timeline-edits',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(timelineEditsSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof timelineEditsSchema>;
      const transcript = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.audioTranscript.findUnique({ where: { id: String(req.params.transcriptId) } })
      );
      if (!transcript) throw new HttpError(404, 'NOT_FOUND', 'Transcript not found.');

      const plan = buildApprovedTimelineEdits({
        totalDurationSec: body.totalDurationSec,
        segments: (transcript.segmentsJson as unknown as TranscriptSegment[]) || [],
        silences: (transcript.silencesJson as unknown as SilenceRegion[]) || [],
        approvedRemovalRanges: body.approvedRemovalRanges,
        userApprovedPolicy: body.userApprovedPolicy,
      });
      res.json(plan);
    })
  );

  router.post(
    '/transcripts/:transcriptId/evaluate-quality',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    validateBody(evaluateQualitySchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const body = req.body as z.infer<typeof evaluateQualitySchema>;
      const transcript = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.audioTranscript.findUnique({ where: { id: String(req.params.transcriptId) } })
      );
      if (!transcript) throw new HttpError(404, 'NOT_FOUND', 'Transcript not found.');

      const exported = exportTranscriptSubtitles({
        transcript,
        format: 'SRT',
        autoCorrectTiming: true,
      });
      const wer = computeWordErrorRate(body.referenceText, transcript.fullText);
      const cer = computeCharacterErrorRate(body.referenceText, transcript.fullText);
      const readability = evaluateSubtitleReadability(exported.cues);

      res.json({
        wer,
        cer,
        processingMs: transcript.processingMs,
        avgConfidence: transcript.avgConfidence,
        timingValid: exported.timing.valid,
        readability,
      });
    })
  );

  return router;
}
