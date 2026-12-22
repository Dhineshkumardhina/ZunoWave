import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import {
  BASE_PROVIDER_CAPABILITIES,
  estimateTtsCostUsd,
} from '../models/voiceCatalog.ts';
import { getVoiceProvider } from '../providers/localSpeechProvider.ts';
import type { AudioOutputFormat, VoiceProviderKey } from '../providers/voiceProvider.ts';
import { assertWorkspaceAudioQuota } from '../usage/audioQuotaService.ts';
import { assembleAndStoreGeneratedAudio } from './audioAssemblyService.ts';
import {
  applyPronunciationRules,
  segmentScriptForTts,
} from './scriptSegmentation.ts';
import { assertVoiceProfileAuthorized } from './voiceProfileService.ts';

const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6389';
const AUDIO_GEN_QUEUE_NAME = 'zunowave-audio-generation';

let audioRedis: Redis | null = null;
let audioQueue: Queue<{ workspaceId: string; jobId: string }> | null = null;
const activeAbortControllers = new Map<string, AbortController>();

function getAudioQueue(): Queue<{ workspaceId: string; jobId: string }> | null {
  if (audioQueue) return audioQueue;
  try {
    audioRedis = new Redis(process.env.REDIS_URL?.trim() || DEFAULT_REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 1500,
      lazyConnect: true,
    });
    audioRedis.on('error', () => {});
    audioQueue = new Queue(AUDIO_GEN_QUEUE_NAME, {
      connection: audioRedis,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
    return audioQueue;
  } catch {
    return null;
  }
}

export async function createAudioGenerationJob(params: {
  workspaceId: string;
  userId: string;
  projectId?: string | null;
  voiceProfileId?: string | null;
  providerKey: VoiceProviderKey;
  modelKey?: string;
  providerVoiceId: string;
  locale: string;
  outputFormat: AudioOutputFormat;
  text: string;
  useSsml?: boolean;
  speed?: number;
  pitch?: number;
  emotion?: string;
  authorizeCost?: boolean;
  idempotencyKey?: string;
}) {
  if (params.idempotencyKey) {
    const existing = await withTenantDb(params.workspaceId, (tx) =>
      tx.audioGenerationJob.findFirst({
        where: { idempotencyKey: params.idempotencyKey },
      })
    );
    if (existing) return existing;
  }

  let resolvedProviderKey = params.providerKey;
  let resolvedVoiceId = params.providerVoiceId;
  let resolvedLocale = params.locale;

  if (params.voiceProfileId) {
    const profile = await assertVoiceProfileAuthorized({
      workspaceId: params.workspaceId,
      voiceProfileId: params.voiceProfileId,
    });
    resolvedProviderKey = profile.providerKey as VoiceProviderKey;
    resolvedVoiceId = profile.providerVoiceId;
    resolvedLocale = profile.locale;
  }

  const provider = getVoiceProvider(resolvedProviderKey);
  const caps = provider.getCapabilities();
  if (!caps.supportedFormats.includes(params.outputFormat)) {
    throw new HttpError(
      400,
      'UNSUPPORTED_FORMAT',
      `Format ${params.outputFormat} is not supported by ${resolvedProviderKey}.`
    );
  }

  const modelKey = params.modelKey || caps.defaultModelKey;
  if (!caps.supportedModels.includes(modelKey)) {
    throw new HttpError(
      400,
      'UNSUPPORTED_MODEL',
      `Model ${modelKey} is not supported by ${resolvedProviderKey}.`
    );
  }

  await assertWorkspaceAudioQuota({ workspaceId: params.workspaceId });

  const estimatedCostUsd = estimateTtsCostUsd(resolvedProviderKey, params.text.length);
  const autoAuthorized = !caps.isPaid || Boolean(params.authorizeCost);
  const segments = segmentScriptForTts(params.text, caps.maxSegmentChars);

  const job = await withTenantDb(params.workspaceId, (tx) =>
    tx.audioGenerationJob.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: params.projectId ?? null,
        voiceProfileId: params.voiceProfileId ?? null,
        createdById: params.userId,
        idempotencyKey: params.idempotencyKey ?? null,
        providerKey: resolvedProviderKey,
        modelKey,
        providerVoiceId: resolvedVoiceId,
        status: autoAuthorized ? 'QUEUED' : 'AWAITING_AUTHORIZATION',
        locale: resolvedLocale,
        outputFormat: params.outputFormat,
        inputText: params.text,
        ssmlUsed: Boolean(params.useSsml && caps.supportsSsml),
        speed: params.speed ?? 1.0,
        pitch: params.pitch ?? 0.0,
        emotion: params.emotion ?? null,
        segmentCount: Math.max(1, segments.length),
        estimatedCostUsd,
        costAuthorized: autoAuthorized,
        costAuthorizedById: autoAuthorized ? params.userId : null,
        costAuthorizedAt: autoAuthorized ? new Date() : null,
      },
    })
  );

  if (autoAuthorized) {
    const queue = getAudioQueue();
    let bullmqJobId = `local-audio-${job.id}`;
    if (queue) {
      try {
        const qJob = await queue.add(
          'SYNTHESIZE_AUDIO',
          { workspaceId: params.workspaceId, jobId: job.id },
          { jobId: job.id }
        );
        bullmqJobId = String(qJob.id ?? job.id);
      } catch {
        // Fallback to local execution
      }
    }
    return withTenantDb(params.workspaceId, (tx) =>
      tx.audioGenerationJob.update({
        where: { id: job.id },
        data: { bullmqJobId },
      })
    );
  }

  return job;
}

export async function authorizeAudioGenerationJob(params: {
  workspaceId: string;
  userId: string;
  jobId: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const job = await tx.audioGenerationJob.findUnique({ where: { id: params.jobId } });
    if (!job) throw new HttpError(404, 'NOT_FOUND', 'Audio generation job not found.');
    if (job.status === 'CANCELLED') {
      throw new HttpError(400, 'JOB_CANCELLED', 'Cannot authorize a cancelled job.');
    }
    return tx.audioGenerationJob.update({
      where: { id: job.id },
      data: {
        costAuthorized: true,
        costAuthorizedById: params.userId,
        costAuthorizedAt: new Date(),
        status: job.status === 'AWAITING_AUTHORIZATION' ? 'QUEUED' : job.status,
      },
    });
  });
}

export async function executeAudioGenerationJob(params: {
  workspaceId: string;
  userId: string;
  jobId: string;
  allowFallback?: boolean;
}) {
  const job = await withTenantDb(params.workspaceId, (tx) =>
    tx.audioGenerationJob.findUnique({ where: { id: params.jobId } })
  );
  if (!job) throw new HttpError(404, 'NOT_FOUND', 'Audio generation job not found.');
  if (job.status === 'CANCELLED') {
    throw new HttpError(409, 'JOB_CANCELLED', 'Audio generation job was cancelled.');
  }
  if (!job.costAuthorized) {
    throw new HttpError(
      402,
      'COST_AUTHORIZATION_REQUIRED',
      'Paid audio synthesis requires explicit cost authorization.'
    );
  }

  if (job.voiceProfileId) {
    await assertVoiceProfileAuthorized({
      workspaceId: params.workspaceId,
      voiceProfileId: job.voiceProfileId,
    });
  }

  let provider = getVoiceProvider(job.providerKey as VoiceProviderKey);
  if (!provider.isConfigured()) {
    if (params.allowFallback) {
      const local = getVoiceProvider('local_tts');
      provider = local.isConfigured() ? local : getVoiceProvider('mock');
    } else {
      await withTenantDb(params.workspaceId, (tx) =>
        tx.audioGenerationJob.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            errorCategory: 'PROVIDER_NOT_CONFIGURED',
            errorMessage: `Provider ${job.providerKey} credentials are not configured.`,
          },
        })
      );
      throw new HttpError(
        503,
        'PROVIDER_NOT_CONFIGURED',
        `Provider ${job.providerKey} credentials are not configured.`
      );
    }
  }

  const caps = BASE_PROVIDER_CAPABILITIES[provider.providerKey];
  const rules = await withTenantDb(params.workspaceId, (tx) =>
    tx.pronunciationRule.findMany({ where: { locale: job.locale } })
  );

  const prepared = applyPronunciationRules({
    text: job.inputText,
    locale: job.locale,
    rules,
    supportsSsml: caps.supportsSsml,
    useSsml: job.ssmlUsed,
  });

  const segments = segmentScriptForTts(prepared.text, caps.maxSegmentChars);
  const controller = new AbortController();
  activeAbortControllers.set(job.id, controller);

  await withTenantDb(params.workspaceId, (tx) =>
    tx.audioGenerationJob.update({
      where: { id: job.id },
      data: {
        status: 'PROCESSING',
        startedAt: new Date(),
        progressPct: 10,
        segmentCount: segments.length,
      },
    })
  );

  try {
    const audioBuffers: Buffer[] = [];
    let totalChars = 0;
    let executionMode: 'live-provider' | 'local-model' | 'deterministic-mock' =
      'deterministic-mock';
    let syntheticTestTone = false;

    for (let i = 0; i < segments.length; i++) {
      // Check DB cancellation status between segments
      const latest = await withTenantDb(params.workspaceId, (tx) =>
        tx.audioGenerationJob.findUnique({
          where: { id: job.id },
          select: { status: true },
        })
      );
      if (latest?.status === 'CANCELLED' || controller.signal.aborted) {
        throw new HttpError(409, 'JOB_CANCELLED', 'Audio generation cancelled by user.');
      }

      const res = await provider.synthesizeSegment({
        providerVoiceId: job.providerVoiceId,
        modelKey: job.modelKey,
        text: segments[i],
        isSsml: prepared.ssmlApplied,
        locale: job.locale,
        outputFormat: job.outputFormat as AudioOutputFormat,
        speed: job.speed,
        pitch: job.pitch,
        emotion: job.emotion ?? undefined,
        signal: controller.signal,
      });

      audioBuffers.push(res.audioBuffer);
      totalChars += res.charactersUsed;
      executionMode = res.executionMode;
      syntheticTestTone = Boolean(res.syntheticTestTone);

      const pct = Math.min(85, Math.round(((i + 1) / segments.length) * 80) + 10);
      await withTenantDb(params.workspaceId, (tx) =>
        tx.audioGenerationJob.update({
          where: { id: job.id },
          data: { progressPct: pct },
        })
      );
    }

    const stored = await assembleAndStoreGeneratedAudio({
      workspaceId: params.workspaceId,
      userId: params.userId,
      projectId: job.projectId,
      segments: audioBuffers,
      format: job.outputFormat as AudioOutputFormat,
      fileNamePrefix: `voice_${provider.providerKey}`,
      metadata: {
        audioGenerationJobId: job.id,
        providerKey: provider.providerKey,
        modelKey: job.modelKey,
        locale: job.locale,
        voiceProfileId: job.voiceProfileId,
        executionMode,
        syntheticTestTone,
      },
      signal: controller.signal,
    });

    const actualCostUsd =
      executionMode === 'live-provider'
        ? estimateTtsCostUsd(provider.providerKey, totalChars)
        : 0;

    const completed = await withTenantDb(params.workspaceId, async (tx) => {
      const updated = await tx.audioGenerationJob.update({
        where: { id: job.id },
        data: {
          status: 'SUCCEEDED',
          executionMode,
          progressPct: 100,
          outputAssetId: stored.asset.id,
          actualCostUsd,
          completedAt: new Date(),
        },
      });

      await tx.audioUsageLog.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          jobId: job.id,
          providerKey: provider.providerKey,
          modelKey: job.modelKey,
          charactersUsed: totalChars,
          secondsGenerated: stored.metadata.durationSec ?? 0,
          estimatedCostUsd: job.estimatedCostUsd,
          actualCostUsd,
        },
      });

      return updated;
    });

    return {
      job: completed,
      asset: stored.asset,
      metadata: stored.metadata,
    };
  } catch (err) {
    if (err instanceof HttpError && err.code === 'JOB_CANCELLED') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Audio generation failed.';
    await withTenantDb(params.workspaceId, (tx) =>
      tx.audioGenerationJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          errorCategory: err instanceof HttpError ? err.code : 'SYNTHESIS_ERROR',
          errorMessage: message.slice(0, 500),
        },
      })
    );
    throw err;
  } finally {
    activeAbortControllers.delete(job.id);
  }
}

export async function cancelAudioGenerationJob(params: {
  workspaceId: string;
  jobId: string;
}) {
  const controller = activeAbortControllers.get(params.jobId);
  if (controller) {
    controller.abort();
  }

  return withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.audioGenerationJob.findUnique({
      where: { id: params.jobId },
    });
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Audio generation job not found.');
    if (existing.status === 'SUCCEEDED') {
      throw new HttpError(400, 'ALREADY_COMPLETED', 'Completed job cannot be cancelled.');
    }
    return tx.audioGenerationJob.update({
      where: { id: existing.id },
      data: { status: 'CANCELLED' },
    });
  });
}
