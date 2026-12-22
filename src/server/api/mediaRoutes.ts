import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { withTenantDb } from '../db/prisma.ts';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { HttpError, asyncHandler } from '../http/errors.ts';
import { uuidParamSchema, validateBody } from '../http/validate.ts';
import {
  detectMediaSignature,
  getMaxMediaUploadBytes,
  sanitizeMediaFilename,
} from '../media/magicBytes.ts';
import { extractMediaMetadata } from '../media/mediaMetadata.ts';
import {
  appendMediaChunk,
  buildTenantStorageKey,
  createSignedDownloadToken,
  deleteMediaObject,
  readMediaObject,
  verifySignedDownloadToken,
  writeMediaObject,
} from '../media/mediaStorage.ts';
import { enqueueMediaJob, executeMediaJob, recoverMediaJob } from '../media/mediaQueue.ts';
import { randomUUID } from 'crypto';

const directUploadSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  declaredMimeType: z.string().trim().max(120).optional(),
  projectId: z.string().uuid().optional().nullable(),
  contentBase64: z.string().min(1),
});

const initChunkUploadSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  declaredMimeType: z.string().trim().max(120).default('application/octet-stream'),
  expectedByteSize: z.number().int().min(1),
  projectId: z.string().uuid().optional().nullable(),
});

const appendChunkSchema = z.object({
  chunkBase64: z.string().min(1),
});

export function createWorkspaceMediaRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);

  // List workspace media assets
  router.get(
    '/',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const assets = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.mediaAsset.findMany({
          where: { deletedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            versions: { orderBy: { versionNumber: 'desc' }, take: 5 },
            jobs: { orderBy: { createdAt: 'desc' }, take: 5 },
          },
        })
      );
      // Never expose internal storageKey paths directly unless needed; return sanitized asset records
      res.json({
        assets: assets.map((a) => ({
          ...a,
          storageKey: undefined,
          versions: a.versions.map((v) => ({ ...v, storageKey: undefined })),
        })),
      });
    })
  );

  // Direct validated upload
  router.post(
    '/upload',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(directUploadSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const userId = req.authUser!.id;
      const body = req.body as z.infer<typeof directUploadSchema>;

      const buffer = Buffer.from(body.contentBase64, 'base64');
      const maxBytes = getMaxMediaUploadBytes();
      if (buffer.length > maxBytes) {
        throw new HttpError(
          413,
          'PAYLOAD_TOO_LARGE',
          `File exceeds maximum upload limit of ${maxBytes} bytes.`
        );
      }

      const safeName = sanitizeMediaFilename(body.filename);
      const sig = detectMediaSignature(buffer, body.declaredMimeType);
      const assetId = randomUUID();
      const storageKey = buildTenantStorageKey(workspaceId, assetId, 1, safeName);
      const stored = await writeMediaObject(storageKey, buffer);
      const meta = await extractMediaMetadata(buffer, sig.mediaType, stored.resolvedPath);

      const asset = await withTenantDb(workspaceId, async (tx) => {
        const created = await tx.mediaAsset.create({
          data: {
            id: assetId,
            workspaceId,
            projectId: body.projectId ?? null,
            uploadedById: userId,
            originalName: safeName,
            mediaType: sig.mediaType,
            mimeType: sig.mimeType,
            byteSize: stored.byteSize,
            uploadedBytes: stored.byteSize,
            uploadStatus: 'COMPLETED',
            lifecycleStatus: 'READY',
            scanStatus: 'CLEAN',
            currentVersion: 1,
            storageKey,
            sha256: stored.sha256,
            durationSec: meta.durationSec,
            width: meta.width,
            height: meta.height,
            sampleRate: meta.sampleRate,
            channels: meta.channels,
            metadataJson: meta.extra as object,
          },
        });

        await tx.mediaAssetVersion.create({
          data: {
            workspaceId,
            mediaAssetId: created.id,
            versionNumber: 1,
            storageKey,
            byteSize: stored.byteSize,
            sha256: stored.sha256,
            mimeType: sig.mimeType,
            createdById: userId,
          },
        });

        await tx.auditLog.create({
          data: {
            workspaceId,
            actorUserId: userId,
            action: 'MEDIA_ASSET_UPLOADED',
            resourceType: 'MediaAsset',
            resourceId: created.id,
            metadata: { mediaType: sig.mediaType, byteSize: stored.byteSize },
          },
        });

        return created;
      });

      // Enqueue & run background inspection job
      const inspectJob = await enqueueMediaJob({
        workspaceId,
        userId,
        mediaAssetId: asset.id,
        jobType:
          sig.category === 'VIDEO'
            ? 'VIDEO_METADATA'
            : sig.category === 'AUDIO'
              ? 'AUDIO_METADATA'
              : 'MEDIA_INSPECT',
        idempotencyKey: `inspect-${asset.id}-v1`,
      });
      await executeMediaJob(workspaceId, inspectJob.id);

      res.status(201).json({
        asset: { ...asset, storageKey: undefined },
        jobId: inspectJob.id,
      });
    })
  );

  // Chunked / Resumable Upload: Initiate
  router.post(
    '/uploads/init',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(initChunkUploadSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const userId = req.authUser!.id;
      const body = req.body as z.infer<typeof initChunkUploadSchema>;

      const maxBytes = getMaxMediaUploadBytes();
      if (body.expectedByteSize > maxBytes) {
        throw new HttpError(
          413,
          'PAYLOAD_TOO_LARGE',
          `Declared size exceeds maximum upload limit of ${maxBytes} bytes.`
        );
      }

      const safeName = sanitizeMediaFilename(body.filename);
      const assetId = randomUUID();
      const storageKey = buildTenantStorageKey(workspaceId, assetId, 1, safeName);

      const asset = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.create({
          data: {
            id: assetId,
            workspaceId,
            projectId: body.projectId ?? null,
            uploadedById: userId,
            originalName: safeName,
            mediaType: 'PENDING',
            mimeType: body.declaredMimeType,
            byteSize: body.expectedByteSize,
            uploadedBytes: 0,
            uploadStatus: 'INITIATED',
            lifecycleStatus: 'QUARANTINED',
            scanStatus: 'PENDING',
            storageKey,
          },
        })
      );

      res.status(201).json({ asset: { ...asset, storageKey: undefined } });
    })
  );

  // Chunked Upload: Append Chunk & Track Progress
  router.put(
    '/uploads/:assetId/chunk',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(appendChunkSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const assetId = uuidParamSchema.parse(req.params.assetId);
      const { chunkBase64 } = req.body as z.infer<typeof appendChunkSchema>;
      const chunk = Buffer.from(chunkBase64, 'base64');

      const asset = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.findUnique({ where: { id: assetId } })
      );
      if (!asset || asset.deletedAt) throw new HttpError(404, 'NOT_FOUND', 'Upload not found.');
      if (asset.uploadStatus === 'ABORTED' || asset.uploadStatus === 'COMPLETED') {
        throw new HttpError(409, 'CONFLICT', `Cannot append to upload in status ${asset.uploadStatus}.`);
      }

      const maxBytes = getMaxMediaUploadBytes();
      if (asset.uploadedBytes + chunk.length > maxBytes) {
        throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Chunk exceeds maximum upload size.');
      }

      const totalWritten = await appendMediaChunk(asset.storageKey, chunk);
      const progressPct =
        asset.byteSize > 0 ? Math.min(100, Math.round((totalWritten / asset.byteSize) * 100)) : 0;

      const updated = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.update({
          where: { id: assetId },
          data: { uploadedBytes: totalWritten, uploadStatus: 'UPLOADING' },
        })
      );

      res.json({ uploadedBytes: updated.uploadedBytes, progressPct, uploadStatus: updated.uploadStatus });
    })
  );

  // Chunked Upload: Complete & Validate Signature
  router.post(
    '/uploads/:assetId/complete',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const userId = req.authUser!.id;
      const assetId = uuidParamSchema.parse(req.params.assetId);

      const asset = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.findUnique({ where: { id: assetId } })
      );
      if (!asset || asset.deletedAt) throw new HttpError(404, 'NOT_FOUND', 'Upload not found.');

      const buffer = await readMediaObject(asset.storageKey);
      let sig;
      try {
        sig = detectMediaSignature(buffer, asset.mimeType);
      } catch (err) {
        await deleteMediaObject(asset.storageKey);
        await withTenantDb(workspaceId, (tx) =>
          tx.mediaAsset.update({
            where: { id: assetId },
            data: { uploadStatus: 'FAILED', lifecycleStatus: 'REJECTED', scanStatus: 'REJECTED' },
          })
        );
        throw err;
      }

      const meta = await extractMediaMetadata(buffer, sig.mediaType);
      const updated = await withTenantDb(workspaceId, async (tx) => {
        await tx.mediaAssetVersion.create({
          data: {
            workspaceId,
            mediaAssetId: asset.id,
            versionNumber: 1,
            storageKey: asset.storageKey,
            byteSize: buffer.length,
            mimeType: sig.mimeType,
            createdById: userId,
          },
        });
        return tx.mediaAsset.update({
          where: { id: assetId },
          data: {
            mediaType: sig.mediaType,
            mimeType: sig.mimeType,
            byteSize: buffer.length,
            uploadedBytes: buffer.length,
            uploadStatus: 'COMPLETED',
            lifecycleStatus: 'READY',
            scanStatus: 'CLEAN',
            durationSec: meta.durationSec,
            width: meta.width,
            height: meta.height,
            sampleRate: meta.sampleRate,
            channels: meta.channels,
            metadataJson: meta.extra as object,
          },
        });
      });

      res.json({ asset: { ...updated, storageKey: undefined } });
    })
  );

  // Abort interrupted upload
  router.post(
    '/uploads/:assetId/abort',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const assetId = uuidParamSchema.parse(req.params.assetId);
      const asset = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.findUnique({ where: { id: assetId } })
      );
      if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Upload not found.');

      await deleteMediaObject(asset.storageKey);
      const updated = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.update({
          where: { id: assetId },
          data: { uploadStatus: 'ABORTED', lifecycleStatus: 'DELETED', deletedAt: new Date() },
        })
      );
      res.json({ aborted: true, assetId: updated.id });
    })
  );

  // Upload a new version of an existing asset
  router.post(
    '/:assetId/versions',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    validateBody(directUploadSchema),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const userId = req.authUser!.id;
      const assetId = uuidParamSchema.parse(req.params.assetId);
      const body = req.body as z.infer<typeof directUploadSchema>;

      const existing = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.findUnique({ where: { id: assetId } })
      );
      if (!existing || existing.deletedAt) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.');

      const buffer = Buffer.from(body.contentBase64, 'base64');
      if (buffer.length > getMaxMediaUploadBytes()) {
        throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'File exceeds maximum upload limit.');
      }

      const safeName = sanitizeMediaFilename(body.filename);
      const sig = detectMediaSignature(buffer, body.declaredMimeType);
      const nextVersion = existing.currentVersion + 1;
      const storageKey = buildTenantStorageKey(workspaceId, assetId, nextVersion, safeName);
      const stored = await writeMediaObject(storageKey, buffer);

      const updated = await withTenantDb(workspaceId, async (tx) => {
        await tx.mediaAssetVersion.create({
          data: {
            workspaceId,
            mediaAssetId: assetId,
            versionNumber: nextVersion,
            storageKey,
            byteSize: stored.byteSize,
            sha256: stored.sha256,
            mimeType: sig.mimeType,
            createdById: userId,
          },
        });
        return tx.mediaAsset.update({
          where: { id: assetId },
          data: {
            currentVersion: nextVersion,
            storageKey,
            byteSize: stored.byteSize,
            sha256: stored.sha256,
            mimeType: sig.mimeType,
            mediaType: sig.mediaType,
          },
        });
      });

      res.status(201).json({ asset: { ...updated, storageKey: undefined } });
    })
  );

  // Signed download URL
  router.get(
    '/:assetId/download-url',
    requirePermission(PERMISSIONS.PROJECTS_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const assetId = uuidParamSchema.parse(req.params.assetId);
      const asset = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.findUnique({ where: { id: assetId } })
      );
      if (!asset || asset.deletedAt) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.');

      const { token, expiresAt } = createSignedDownloadToken(
        workspaceId,
        asset.id,
        asset.currentVersion,
        300
      );
      res.json({
        downloadUrl: `/api/v1/media/download?token=${encodeURIComponent(token)}`,
        expiresAt,
      });
    })
  );

  // Recover failed media background job
  router.post(
    '/jobs/:jobId/recover',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const jobId = uuidParamSchema.parse(req.params.jobId);
      const job = await recoverMediaJob(req.workspaceContext!.workspaceId, jobId);
      res.json({ job });
    })
  );

  // Delete media asset
  router.delete(
    '/:assetId',
    requirePermission(PERMISSIONS.ASSETS_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const workspaceId = req.workspaceContext!.workspaceId;
      const userId = req.authUser!.id;
      const assetId = uuidParamSchema.parse(req.params.assetId);

      const versions = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAssetVersion.findMany({ where: { mediaAssetId: assetId } })
      );
      const asset = await withTenantDb(workspaceId, (tx) =>
        tx.mediaAsset.findUnique({ where: { id: assetId } })
      );
      if (!asset || asset.deletedAt) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.');

      for (const v of versions) {
        await deleteMediaObject(v.storageKey);
      }
      await deleteMediaObject(asset.storageKey);

      await withTenantDb(workspaceId, async (tx) => {
        await tx.mediaAsset.update({
          where: { id: assetId },
          data: { deletedAt: new Date(), lifecycleStatus: 'DELETED' },
        });
        await tx.auditLog.create({
          data: {
            workspaceId,
            actorUserId: userId,
            action: 'MEDIA_ASSET_DELETED',
            resourceType: 'MediaAsset',
            resourceId: assetId,
          },
        });
      });

      res.json({ deleted: true, assetId });
    })
  );

  return router;
}

export function createSignedMediaDownloadHandler() {
  return asyncHandler(async (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const claims = verifySignedDownloadToken(token);

    const asset = await withTenantDb(claims.workspaceId, (tx) =>
      tx.mediaAsset.findUnique({ where: { id: claims.assetId } })
    );
    if (!asset || asset.deletedAt) {
      throw new HttpError(404, 'NOT_FOUND', 'Media asset not found.');
    }

    const buffer = await readMediaObject(asset.storageKey);
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${asset.originalName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  });
}
