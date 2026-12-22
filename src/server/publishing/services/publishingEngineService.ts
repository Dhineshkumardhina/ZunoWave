import { randomUUID } from 'crypto';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { readMediaObject } from '../../media/mediaStorage.ts';
import {
  defaultPublishingExecutor,
  type PublishingExecutor,
} from '../adapters/publishingExecutors.ts';
import type { SocialPlatformKey } from '../adapters/socialProvider.ts';
import { decryptToken } from '../security/tokenVault.ts';
import {
  computeVariantSnapshotHash,
  runPrePublishValidation,
} from './prePublishValidator.ts';

export async function createMultiPlatformCampaign(params: {
  workspaceId: string;
  userId: string;
  projectId: string;
  title: string;
  destinations: Array<{
    platformVariantId: string;
    connectionId: string;
    privacyStatus?: 'private' | 'unlisted' | 'public';
    idempotencyKey?: string;
  }>;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const campaign = await tx.publishingCampaign.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: params.projectId,
        createdById: params.userId,
        title: params.title,
        status: 'DRAFT',
      },
    });

    const jobs = [];
    for (const dest of params.destinations) {
      const variant = await tx.platformVariant.findUnique({
        where: { id: dest.platformVariantId },
      });
      if (!variant) {
        throw new HttpError(404, 'VARIANT_NOT_FOUND', `Variant ${dest.platformVariantId} not found.`);
      }
      const idemKey = dest.idempotencyKey || `${campaign.id}:${variant.id}:${dest.connectionId}`;
      const existing = await tx.publishingJob.findFirst({
        where: { idempotencyKey: idemKey },
      });
      if (existing) {
        jobs.push(existing);
        continue;
      }

      const job = await tx.publishingJob.create({
        data: {
          workspaceId: params.workspaceId,
          campaignId: campaign.id,
          platformVariantId: variant.id,
          connectionId: dest.connectionId,
          createdById: params.userId,
          platform: variant.platform,
          idempotencyKey: idemKey,
          contentSnapshotHash: computeVariantSnapshotHash(variant),
          privacyStatus: dest.privacyStatus ?? 'private',
          status: 'AWAITING_APPROVAL',
        },
      });
      jobs.push(job);
    }

    return { campaign, jobs };
  });
}

export async function authorizePublishingJob(params: {
  workspaceId: string;
  userId: string;
  jobId: string;
  privacyStatus?: 'private' | 'unlisted' | 'public';
  scheduledAtUtc?: Date | null;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const job = await tx.publishingJob.findUnique({ where: { id: params.jobId } });
    if (!job) throw new HttpError(404, 'NOT_FOUND', 'Publishing job not found.');
    if (job.status === 'PUBLISHED' || job.status === 'CANCELLED') {
      throw new HttpError(409, 'INVALID_STATE', `Cannot authorize job in state ${job.status}.`);
    }

    const variant = await tx.platformVariant.findUnique({
      where: { id: job.platformVariantId },
    });
    if (!variant) throw new HttpError(404, 'VARIANT_NOT_FOUND', 'Platform variant not found.');

    const snapshotHash = computeVariantSnapshotHash(variant);
    const auth = await tx.publishingAuthorization.create({
      data: {
        workspaceId: params.workspaceId,
        authorizedById: params.userId,
        platformVariantId: variant.id,
        connectionId: job.connectionId,
        contentSnapshotHash: snapshotHash,
        metadataSnapshotJson: {
          title: variant.title,
          description: variant.description,
          platform: variant.platform,
        },
        privacyStatus: params.privacyStatus ?? job.privacyStatus,
        scheduledAtUtc: params.scheduledAtUtc ?? null,
      },
    });

    await tx.publishingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        publishingJobId: job.id,
        connectionId: job.connectionId,
        eventType: 'PUBLISHING_AUTHORIZED',
        metadataJson: { authorizationId: auth.id, snapshotHash },
      },
    });

    return tx.publishingJob.update({
      where: { id: job.id },
      data: {
        authorizationId: auth.id,
        contentSnapshotHash: snapshotHash,
        privacyStatus: params.privacyStatus ?? job.privacyStatus,
        status: params.scheduledAtUtc ? 'SCHEDULED' : 'AUTHORIZED',
      },
    });
  });
}

export async function executePublishingJob(params: {
  workspaceId: string;
  userId: string;
  jobId: string;
  executor?: PublishingExecutor;
  publicHttpsMediaUrl?: string;
}) {
  const job = await withTenantDb(params.workspaceId, (tx) =>
    tx.publishingJob.findUnique({ where: { id: params.jobId } })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Publishing job not found.');
  if (job.status === 'PUBLISHED') {
    return job; // Idempotent guard against duplicate external posts
  }
  if (job.status === 'CANCELLED') {
    throw new HttpError(409, 'JOB_CANCELLED', 'Publishing job was cancelled.');
  }
  if (job.status === 'UNKNOWN_EXTERNAL_STATUS') {
    throw new HttpError(
      409,
      'RECONCILIATION_REQUIRED',
      'Previous attempt ended in UNKNOWN_EXTERNAL_STATUS; reconcile before re-uploading.'
    );
  }

  const { variant, conn } = await runPrePublishValidation({
    workspaceId: params.workspaceId,
    platformVariantId: job.platformVariantId,
    connectionId: job.connectionId,
    authorizationId: job.authorizationId,
  });

  const accessToken = decryptToken({
    ciphertext: conn.credential!.encryptedAccessToken,
    ivHex: conn.credential!.ivHex,
    authTagHex: conn.credential!.authTagHex,
    keyVersion: conn.credential!.keyVersion,
  });

  let mediaBuffer: Buffer | undefined;
  let mediaMimeType: string | undefined;
  if (variant.sourceAssetId) {
    const asset = await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaAsset.findUnique({ where: { id: variant.sourceAssetId! } })
    );
    if (asset) {
      mediaBuffer = await readMediaObject(asset.storageKey);
      mediaMimeType = asset.mimeType;
    }
  }

  const attemptNum = job.attemptCount + 1;
  const attemptId = randomUUID();
  await withTenantDb(params.workspaceId, async (tx) => {
    await tx.publishingJob.update({
      where: { id: job.id },
      data: { status: 'UPLOADING', uploadProgressPct: 25, attemptCount: attemptNum },
    });
    await tx.publishingAttempt.create({
      data: {
        id: attemptId,
        workspaceId: params.workspaceId,
        publishingJobId: job.id,
        attemptNumber: attemptNum,
        status: 'STARTED',
      },
    });
  });

  const exec = params.executor ?? defaultPublishingExecutor;
  const res = await exec.publish({
    platform: conn.socialAccount.platform as SocialPlatformKey,
    accessToken,
    externalAccountId: conn.socialAccount.externalAccountId,
    title: variant.title,
    description: variant.description,
    privacyStatus: job.privacyStatus as 'private' | 'unlisted' | 'public',
    mediaBuffer,
    mediaMimeType,
    publicHttpsMediaUrl: params.publicHttpsMediaUrl,
  });

  return withTenantDb(params.workspaceId, async (tx) => {
    await tx.publishingAttempt.update({
      where: { id: attemptId },
      data: {
        status: res.outcome,
        httpStatus: res.httpStatus ?? null,
        normalizedErrorCode: res.errorCode ?? null,
        errorDetail: res.errorMessage ?? null,
        finishedAt: new Date(),
      },
    });

    if (res.outcome === 'PUBLISHED' && res.externalPostId) {
      await tx.publishedContent.upsert({
        where: { publishingJobId: job.id },
        update: {
          externalPostId: res.externalPostId,
          externalUrl: res.externalPostUrl ?? null,
        },
        create: {
          workspaceId: params.workspaceId,
          publishingJobId: job.id,
          platform: job.platform,
          externalPostId: res.externalPostId,
          externalUrl: res.externalPostUrl ?? null,
        },
      });
    }

    const nextStatus =
      res.outcome === 'PUBLISHED'
        ? 'PUBLISHED'
        : res.outcome === 'PLATFORM_PROCESSING'
          ? 'PLATFORM_PROCESSING'
          : res.outcome === 'RETRY_LATER'
            ? 'QUEUED'
            : res.outcome === 'REQUIRES_REAUTHORIZATION'
              ? 'REQUIRES_REAUTHORIZATION'
              : res.outcome === 'UNKNOWN_EXTERNAL_STATUS'
                ? 'UNKNOWN_EXTERNAL_STATUS'
                : 'FAILED';

    if (res.outcome === 'REQUIRES_REAUTHORIZATION') {
      await tx.socialAccountConnection.update({
        where: { id: conn.id },
        data: { status: 'EXPIRED', lastError: res.errorMessage ?? 'Token rejected' },
      });
    }

    await tx.publishingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        publishingJobId: job.id,
        connectionId: conn.id,
        eventType: `PUBLISHING_${nextStatus}`,
        metadataJson: {
          executionMode: res.executionMode,
          externalPostId: res.externalPostId ?? null,
          errorCode: res.errorCode ?? null,
        },
      },
    });

    return tx.publishingJob.update({
      where: { id: job.id },
      data: {
        status: nextStatus,
        executionMode: res.executionMode,
        uploadProgressPct: res.outcome === 'PUBLISHED' ? 100 : 80,
        externalContainerId: res.externalContainerId ?? job.externalContainerId,
        externalPostId: res.externalPostId ?? job.externalPostId,
        externalPostUrl: res.externalPostUrl ?? job.externalPostUrl,
        retryAfterSec: res.retryAfterSec ?? null,
        lastErrorCode: res.errorCode ?? null,
        lastErrorMessage: res.errorMessage ?? null,
        publishedAt: res.outcome === 'PUBLISHED' ? new Date() : null,
      },
    });
  });
}

export async function reconcilePublishingJob(params: {
  workspaceId: string;
  jobId: string;
  executor?: PublishingExecutor;
}) {
  const job = await withTenantDb(params.workspaceId, (tx) =>
    tx.publishingJob.findUnique({ where: { id: params.jobId } })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Publishing job not found.');

  const conn = await withTenantDb(params.workspaceId, (tx) =>
    tx.socialAccountConnection.findUnique({
      where: { id: job.connectionId },
      include: { socialAccount: true, credential: true },
    })
  );
  if (!conn || !conn.credential) {
    throw new HttpError(404, 'CONNECTION_NOT_FOUND', 'Connection credentials unavailable.');
  }

  const accessToken = decryptToken({
    ciphertext: conn.credential.encryptedAccessToken,
    ivHex: conn.credential.ivHex,
    authTagHex: conn.credential.authTagHex,
    keyVersion: conn.credential.keyVersion,
  });

  const exec = params.executor ?? defaultPublishingExecutor;
  const res = await exec.reconcile({
    platform: conn.socialAccount.platform as SocialPlatformKey,
    accessToken,
    externalContainerId: job.externalContainerId,
    externalPostId: job.externalPostId,
  });

  return withTenantDb(params.workspaceId, async (tx) => {
    if (res.outcome === 'PUBLISHED' && res.externalPostId) {
      await tx.publishedContent.upsert({
        where: { publishingJobId: job.id },
        update: { externalPostId: res.externalPostId },
        create: {
          workspaceId: params.workspaceId,
          publishingJobId: job.id,
          platform: job.platform,
          externalPostId: res.externalPostId,
          externalUrl: res.externalPostUrl ?? null,
        },
      });
    }
    return tx.publishingJob.update({
      where: { id: job.id },
      data: {
        status: res.outcome === 'PUBLISHED' ? 'PUBLISHED' : res.outcome,
        externalPostId: res.externalPostId ?? job.externalPostId,
        publishedAt: res.outcome === 'PUBLISHED' ? new Date() : job.publishedAt,
      },
    });
  });
}

export async function cancelPublishingJob(workspaceId: string, jobId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const job = await tx.publishingJob.findUnique({ where: { id: jobId } });
    if (!job) throw new HttpError(404, 'NOT_FOUND', 'Publishing job not found.');
    if (job.status === 'PUBLISHED') {
      throw new HttpError(409, 'ALREADY_PUBLISHED', 'Published job cannot be cancelled.');
    }
    return tx.publishingJob.update({
      where: { id: job.id },
      data: { status: 'CANCELLED' },
    });
  });
}
