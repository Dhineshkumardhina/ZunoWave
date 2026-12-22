import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { prisma, withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { detectMediaSignature } from '../../media/magicBytes.ts';
import { probeVideoFile } from '../../media/ffmpegBinary.ts';
import {
  buildTenantStorageKey,
  createSignedDownloadToken,
  writeMediaObject,
} from '../../media/mediaStorage.ts';
import { enqueueVideoGenerationJob } from '../jobs/generationQueue.ts';
import {
  resolveVideoModel,
  VIDEO_MODEL_CATALOG,
  type VideoProviderKey,
} from '../models/modelCatalog.ts';
import {
  moderateAndSanitizeVideoPrompt,
  validateProviderMediaUrl,
} from '../moderation/promptModerator.ts';
import { MockVideoProvider } from '../providers/mockVideoProvider.ts';
import { RunwayVideoProvider } from '../providers/runwayProvider.ts';
import { VertexVeoProvider } from '../providers/vertexVeoProvider.ts';
import type { VideoGenerationProvider } from '../providers/videoProvider.ts';
import {
  createVideoGenerationSchema,
  type CreateVideoGenerationInput,
} from '../schemas/generationSchemas.ts';
import {
  assertWorkspaceVideoGenQuota,
  estimateGenerationCostUsd,
} from '../usage/costAndQuotaService.ts';

const providerRegistry: Record<VideoProviderKey, VideoGenerationProvider> = {
  runway: new RunwayVideoProvider(),
  vertex_veo: new VertexVeoProvider(),
  mock: new MockVideoProvider(),
};

export async function ensureCatalogSeeded() {
  const providers: Array<{ key: VideoProviderKey; displayName: string }> = [
    { key: 'runway', displayName: 'Runway Dev API' },
    { key: 'vertex_veo', displayName: 'Google Vertex AI Veo' },
    { key: 'mock', displayName: 'Deterministic Mock Video Adapter' },
  ];

  const providerIdByKey = new Map<string, string>();
  for (const p of providers) {
    const row = await prisma.generationProvider.upsert({
      where: { key: p.key },
      update: { displayName: p.displayName },
      create: { key: p.key, displayName: p.displayName, enabled: true },
    });
    providerIdByKey.set(p.key, row.id);
  }

  const modelIdByKey = new Map<string, string>();
  for (const spec of Object.values(VIDEO_MODEL_CATALOG)) {
    const providerId = providerIdByKey.get(spec.providerKey)!;
    const row = await prisma.generationModel.upsert({
      where: { modelKey: spec.modelKey },
      update: {
        displayName: spec.displayName,
        costPerSecUsd: spec.costPerSecUsd,
        capabilities: spec as unknown as object,
      },
      create: {
        providerId,
        modelKey: spec.modelKey,
        displayName: spec.displayName,
        costPerSecUsd: spec.costPerSecUsd,
        capabilities: spec as unknown as object,
      },
    });
    modelIdByKey.set(spec.modelKey, row.id);
  }

  return { providerIdByKey, modelIdByKey };
}

export async function submitVideoGeneration(params: {
  workspaceId: string;
  userId: string;
  input: CreateVideoGenerationInput;
  maxDailyJobs?: number;
  maxConcurrentJobs?: number;
}) {
  const input = createVideoGenerationSchema.parse(params.input);
  const modelSpec = resolveVideoModel(input.providerKey, input.modelKey);
  if (!modelSpec) {
    throw new HttpError(400, 'UNSUPPORTED_MODEL', 'Requested model is not supported for this provider.');
  }

  if (input.mode === 'IMAGE_TO_VIDEO' && !modelSpec.supportsImageToVideo) {
    throw new HttpError(400, 'UNSUPPORTED_MODE', 'Model does not support IMAGE_TO_VIDEO.');
  }
  if (!modelSpec.supportedAspectRatios.includes(input.aspectRatio)) {
    throw new HttpError(400, 'UNSUPPORTED_ASPECT_RATIO', `Model does not support ${input.aspectRatio}.`);
  }
  if (!modelSpec.supportedResolutions.includes(input.resolution)) {
    throw new HttpError(400, 'UNSUPPORTED_RESOLUTION', `Model does not support ${input.resolution}.`);
  }
  if (input.durationSec > modelSpec.maxDurationSec) {
    throw new HttpError(400, 'UNSUPPORTED_DURATION', `Max duration is ${modelSpec.maxDurationSec}s.`);
  }

  const sanitizedPrompt = moderateAndSanitizeVideoPrompt(input.prompt);
  const selectedProvider = providerRegistry[input.providerKey];
  const useMock = input.providerKey === 'mock' || (!selectedProvider.isConfigured() && input.allowMockFallback);

  if (!selectedProvider.isConfigured() && !useMock) {
    throw new HttpError(
      503,
      'LIVE_PROVIDER_UNCONFIGURED',
      `Live provider "${input.providerKey}" credentials are not configured on the server.`
    );
  }

  await assertWorkspaceVideoGenQuota({
    workspaceId: params.workspaceId,
    maxDailyJobs: params.maxDailyJobs,
    maxConcurrentJobs: params.maxConcurrentJobs,
  });

  // Check idempotencyKey before reserving cost or submitting
  if (input.idempotencyKey) {
    const existing = await withTenantDb(params.workspaceId, (tx) =>
      tx.generationJob.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
        include: { generatedAssets: true, costs: true },
      })
    );
    if (existing) {
      return { job: existing, deduplicated: true };
    }
  }

  let sourceImageUrl: string | undefined;
  if (input.mode === 'IMAGE_TO_VIDEO' && input.sourceAssetId) {
    const srcAsset = await withTenantDb(params.workspaceId, (tx) =>
      tx.mediaAsset.findFirst({
        where: { id: input.sourceAssetId!, deletedAt: null, scanStatus: 'CLEAN' },
      })
    );
    if (!srcAsset) {
      throw new HttpError(404, 'NOT_FOUND', 'Verified source image asset not found in workspace.');
    }
    const { token } = createSignedDownloadToken(
      params.workspaceId,
      srcAsset.id,
      srcAsset.currentVersion,
      300
    );
    sourceImageUrl = `${process.env.APP_URL || 'http://localhost:3000'}/api/v1/media/download?token=${encodeURIComponent(token)}`;
  }

  const { providerIdByKey, modelIdByKey } = await ensureCatalogSeeded();
  const effectiveProviderKey: VideoProviderKey = useMock ? 'mock' : input.providerKey;
  const effectiveModelKey = useMock ? 'mock-video-v1' : modelSpec.modelKey;
  const providerId = providerIdByKey.get(effectiveProviderKey)!;
  const modelId = modelIdByKey.get(effectiveModelKey)!;
  const estimatedCostUsd = useMock
    ? 0
    : estimateGenerationCostUsd(modelSpec, input.durationSec, input.resolution);

  const createdJob = await withTenantDb(params.workspaceId, async (tx) => {
    const reqRecord = await tx.generationRequest.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: input.projectId ?? null,
        createdById: params.userId,
        providerId,
        modelId,
        mode: input.mode,
        promptSanitized: sanitizedPrompt,
        aspectRatio: input.aspectRatio,
        resolution: input.resolution,
        durationSec: input.durationSec,
        generateAudio: input.generateAudio && modelSpec.supportsNativeAudio,
        sourceAssetId: input.sourceAssetId ?? null,
        moderationStatus: 'PASSED',
      },
    });

    const job = await tx.generationJob.create({
      data: {
        workspaceId: params.workspaceId,
        requestId: reqRecord.id,
        providerId,
        modelId,
        createdById: params.userId,
        idempotencyKey: input.idempotencyKey ?? null,
        status: 'QUEUED',
        executionMode: useMock ? 'deterministic-mock' : 'live-provider',
      },
    });

    await tx.generationCost.create({
      data: {
        workspaceId: params.workspaceId,
        jobId: job.id,
        estimatedCostUsd,
        actualCostUsd: 0,
        status: 'RESERVED',
      },
    });

    return job;
  });

  const queued = await enqueueVideoGenerationJob({
    workspaceId: params.workspaceId,
    jobId: createdJob.id,
  });

  const activeProvider = providerRegistry[effectiveProviderKey];
  const submitRes = await activeProvider.submitGeneration({
    modelKey: effectiveModelKey,
    mode: input.mode,
    prompt: sanitizedPrompt,
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    durationSec: input.durationSec,
    generateAudio: input.generateAudio && modelSpec.supportsNativeAudio,
    sourceImageUrl,
  });

  const updated = await withTenantDb(params.workspaceId, (tx) =>
    tx.generationJob.update({
      where: { id: createdJob.id },
      data: {
        providerJobId: submitRes.providerJobId,
        bullmqJobId: queued.bullmqJobId,
        status: 'PROCESSING',
        startedAt: new Date(),
      },
      include: { generatedAssets: true, costs: true },
    })
  );

  return { job: updated, deduplicated: false };
}

async function persistGeneratedBuffer(params: {
  workspaceId: string;
  userId: string;
  jobId: string;
  providerKey: string;
  modelKey: string;
  buffer: Buffer;
}) {
  const sig = detectMediaSignature(params.buffer, 'video/mp4');
  if (sig.category !== 'VIDEO') {
    throw new HttpError(400, 'INVALID_GENERATED_MEDIA', 'Provider output is not a valid video.');
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-vgen-verify-'));
  try {
    const tmpPath = path.join(tmpDir, 'generated.mp4');
    await fs.writeFile(tmpPath, params.buffer);
    const probe = await probeVideoFile(tmpPath);

    const mediaAssetId = randomUUID();
    const outName = `ai_${params.providerKey}_${params.modelKey}.mp4`;
    const storageKey = buildTenantStorageKey(params.workspaceId, mediaAssetId, 1, outName);
    const stored = await writeMediaObject(storageKey, params.buffer);

    return withTenantDb(params.workspaceId, async (tx) => {
      await tx.mediaAsset.create({
        data: {
          id: mediaAssetId,
          workspaceId: params.workspaceId,
          uploadedById: params.userId,
          originalName: outName,
          mediaType: sig.mediaType,
          mimeType: sig.mimeType,
          byteSize: stored.byteSize,
          uploadedBytes: stored.byteSize,
          uploadStatus: 'COMPLETED',
          lifecycleStatus: 'READY',
          scanStatus: 'CLEAN',
          storageKey,
          sha256: stored.sha256,
          durationSec: probe.durationSec,
          width: probe.width,
          height: probe.height,
          sampleRate: probe.audioSampleRate,
          channels: probe.audioChannels,
          metadataJson: {
            aiGenerated: true,
            providerKey: params.providerKey,
            modelKey: params.modelKey,
          } as object,
        },
      });

      const genAsset = await tx.generatedVideoAsset.create({
        data: {
          workspaceId: params.workspaceId,
          jobId: params.jobId,
          mediaAssetId,
          providerKey: params.providerKey,
          modelKey: params.modelKey,
          durationSec: probe.durationSec,
          width: probe.width,
          height: probe.height,
          hasAudio: probe.hasAudio,
          provenanceJson: {
            aiGenerated: true,
            providerKey: params.providerKey,
            modelKey: params.modelKey,
          },
        },
      });

      await tx.generationUsage.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          jobId: params.jobId,
          providerKey: params.providerKey,
          modelKey: params.modelKey,
          secondsUsed: probe.durationSec,
          creditsUsed: probe.durationSec * 5,
        },
      });

      const costRow = await tx.generationCost.findFirst({ where: { jobId: params.jobId } });
      if (costRow) {
        await tx.generationCost.update({
          where: { id: costRow.id },
          data: { actualCostUsd: costRow.estimatedCostUsd, status: 'SETTLED' },
        });
      }

      await tx.generationJob.update({
        where: { id: params.jobId },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });

      return genAsset;
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

export async function pollAndFinalizeGenerationJob(workspaceId: string, jobId: string) {
  const job = await withTenantDb(workspaceId, (tx) =>
    tx.generationJob.findUnique({
      where: { id: jobId },
      include: { provider: true, model: true, generatedAssets: true, costs: true },
    })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Generation job not found.');
  if (job.status === 'COMPLETED' || job.status === 'CANCELLED') {
    return job;
  }

  const provider = providerRegistry[job.provider.key as VideoProviderKey];
  const poll = await provider.pollGeneration(job.providerJobId ?? '');

  if (poll.status === 'FAILED') {
    await withTenantDb(workspaceId, async (tx) => {
      await tx.generationJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          errorCategory: 'PROVIDER_ERROR',
          errorMessage: poll.errorMessage ?? 'Provider generation failed.',
          completedAt: new Date(),
        },
      });
      await tx.generationCost.updateMany({
        where: { jobId: job.id },
        data: { status: 'REFUNDED' },
      });
    });
  } else if (poll.status === 'SUCCEEDED') {
    let buffer: Buffer;
    if (poll.localMockBuffer) {
      buffer = poll.localMockBuffer;
    } else if (poll.outputUrl) {
      const safeUrl = validateProviderMediaUrl(poll.outputUrl);
      const dlRes = await fetch(safeUrl.toString());
      if (!dlRes.ok) {
        throw new HttpError(502, 'PROVIDER_DOWNLOAD_FAILED', 'Failed to download generated video.');
      }
      buffer = Buffer.from(await dlRes.arrayBuffer());
    } else {
      throw new HttpError(502, 'EMPTY_PROVIDER_OUTPUT', 'Provider succeeded without output URL.');
    }

    await persistGeneratedBuffer({
      workspaceId,
      userId: job.createdById,
      jobId: job.id,
      providerKey: job.provider.key,
      modelKey: job.model.modelKey,
      buffer,
    });
  }

  return withTenantDb(workspaceId, (tx) =>
    tx.generationJob.findUniqueOrThrow({
      where: { id: job.id },
      include: { generatedAssets: true, costs: true, usages: true },
    })
  );
}

export async function cancelGenerationJob(workspaceId: string, jobId: string) {
  const job = await withTenantDb(workspaceId, (tx) =>
    tx.generationJob.findUnique({ where: { id: jobId }, include: { provider: true } })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Generation job not found.');

  if (job.providerJobId) {
    const provider = providerRegistry[job.provider.key as VideoProviderKey];
    await provider.cancelGeneration(job.providerJobId).catch(() => false);
  }

  return withTenantDb(workspaceId, async (tx) => {
    await tx.generationCost.updateMany({
      where: { jobId: job.id, status: 'RESERVED' },
      data: { status: 'REFUNDED' },
    });
    return tx.generationJob.update({
      where: { id: job.id },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
  });
}
