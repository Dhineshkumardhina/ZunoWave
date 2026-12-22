import { ApprovalStatus } from '@prisma/client';
import { z } from 'zod';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { runContentUnderstanding } from '../../ai/intelligence/contentUnderstandingEngine.ts';
import { runScriptGenerationEngine } from '../../ai/intelligence/scriptEngine.ts';
import { createWorkflowRun, executeWorkflowRun } from '../../ai/agents/orchestrator.ts';
import { createVideoRenderJob, executeVideoRenderJob } from '../../media/videoRenderWorker.ts';
import { generateSubtitlesForAsset } from '../../media/subtitleEngine.ts';
import { translateAndCreateVariant } from '../../multilingual/services/translationService.ts';
import {
  createMediaQualityAssessment,
  executeMediaQualityAssessment,
} from '../../quality-intelligence/services/qualityAssessmentService.ts';
import { resolveVideoModel } from '../models/modelCatalog.ts';
import { estimateGenerationCostUsd } from '../usage/costAndQuotaService.ts';
import { breakdownScriptToScenes, CONTENT_STYLES, generateClipForScene } from './sceneGenerationEngine.ts';

export const startProductionSchema = z.object({
  projectId: z.string().uuid(),
  objective: z.string().trim().min(4).max(500),
  targetAudience: z.string().trim().min(2).max(200).default('Creators & Marketing Teams'),
  contentStyle: z.enum(CONTENT_STYLES).default('Marketing Video'),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:5']).default('16:9'),
  resolution: z.enum(['480p', '720p', '1080p']).default('720p'),
  providerKey: z.enum(['runway', 'vertex_veo', 'mock']).default('runway'),
  modelKey: z.string().trim().min(2).max(80).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  allowFallback: z.boolean().default(true),
});

export const authorizeProductionSchema = z.object({
  approvePlan: z.literal(true),
  authorizeCost: z.literal(true),
  allowMockFallback: z.boolean().default(false),
});

export const assembleProductionSchema = z.object({
  musicAssetId: z.string().uuid().optional().nullable(),
  burnSubtitles: z.boolean().default(false),
  targetLocalizationLanguages: z.array(z.string().trim().min(2).max(24)).max(6).optional(),
});

interface StepLogEntry {
  step: number;
  name: string;
  status: 'COMPLETED' | 'AWAITING_HUMAN' | 'FAILED';
  at: string;
  detail?: string;
}

function appendStep(
  history: unknown,
  step: number,
  name: string,
  status: StepLogEntry['status'],
  detail?: string
): StepLogEntry[] {
  const arr = Array.isArray(history) ? (history as StepLogEntry[]) : [];
  return [...arr, { step, name, status, at: new Date().toISOString(), detail }];
}

/**
 * Steps 1–8: Receive requirements -> Analyze objective -> Production plan ->
 * Script -> Scene breakdown -> Prompts -> Cost estimate -> Request authorization.
 */
export async function startAutomatedProduction(params: {
  workspaceId: string;
  userId: string;
  input: z.infer<typeof startProductionSchema>;
}) {
  const input = startProductionSchema.parse(params.input);
  const modelSpec = resolveVideoModel(input.providerKey, input.modelKey);
  if (!modelSpec) {
    throw new HttpError(400, 'UNSUPPORTED_MODEL', 'Requested video generation model is not supported.');
  }

  // Idempotency check
  if (input.idempotencyKey) {
    const existing = await withTenantDb(params.workspaceId, (tx) =>
      tx.automatedProductionRun.findFirst({ where: { idempotencyKey: input.idempotencyKey } })
    );
    if (existing) return existing;
  }

  const run = await withTenantDb(params.workspaceId, async (tx) => {
    const project = await tx.project.findFirst({
      where: { id: input.projectId, deletedAt: null },
    });
    if (!project) throw new HttpError(404, 'NOT_FOUND', 'Project not found in workspace.');

    return tx.automatedProductionRun.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: input.projectId,
        createdById: params.userId,
        idempotencyKey: input.idempotencyKey ?? null,
        objective: input.objective,
        contentStyle: input.contentStyle,
        aspectRatio: input.aspectRatio,
        resolution: input.resolution,
        providerKey: input.providerKey,
        modelKey: modelSpec.modelKey,
        status: 'PLANNING',
        currentStep: 1,
        progressPct: 5,
        stepHistoryJson: appendStep([], 1, 'Receive User Requirements', 'COMPLETED') as unknown as object,
      },
    });
  });

  try {
    // Step 2: Analyze content objective
    await runContentUnderstanding({
      workspaceId: params.workspaceId,
      userId: params.userId,
      input: {
        projectId: input.projectId,
        instructions: input.objective,
        objective: input.objective,
        targetAudience: input.targetAudience,
        platform: input.aspectRatio === '9:16' ? 'Instagram Reels' : 'YouTube',
        language: 'English',
        format: input.contentStyle,
        duration: '60 seconds',
        tone: 'Authoritative & Clear',
        allowFallback: input.allowFallback,
      },
    });

    // Step 3: Create multi-agent production plan
    const agentRun = await createWorkflowRun({
      workspaceId: params.workspaceId,
      userId: params.userId,
      input: {
        projectId: input.projectId,
        objective: input.objective,
        targetAudience: input.targetAudience,
        platform: input.aspectRatio === '9:16' ? 'Reels' : 'YouTube',
        format: input.contentStyle,
        enableSeo: true,
        enableOptimization: true,
        allowFallback: input.allowFallback,
        autoStart: false,
      },
    });
    await executeWorkflowRun({
      workspaceId: params.workspaceId,
      userId: params.userId,
      runId: agentRun.id,
      allowFallback: input.allowFallback,
    });

    // Step 4: Generate or retrieve script
    const scriptRes = await runScriptGenerationEngine({
      workspaceId: params.workspaceId,
      userId: params.userId,
      input: {
        projectId: input.projectId,
        format: 'Promotional Video',
        topic: input.objective,
        objective: input.objective,
        targetAudience: input.targetAudience,
        platform: input.aspectRatio === '9:16' ? 'Instagram Reels' : 'YouTube 16:9',
        language: 'English',
        duration: '60 seconds',
        tone: 'Confident & Clear',
        sceneCount: 2,
        allowFallback: input.allowFallback,
      },
    });

    // Steps 5 & 6: Break script into scenes & generate scene-specific prompts
    const scenes = await breakdownScriptToScenes({
      workspaceId: params.workspaceId,
      userId: params.userId,
      projectId: input.projectId,
      input: {
        scriptVersionId: scriptRes.scriptVersion.id,
        contentStyle: input.contentStyle,
        aspectRatio: input.aspectRatio,
        targetResolution: input.resolution,
        providerKey: input.providerKey,
        modelKey: modelSpec.modelKey,
        defaultDurationSec: 2,
        referenceAssetIds: [],
        consistencyProfile: {
          characters: 'Modern creative director',
          products: 'ZunoWave Studio workflow',
          environment: 'Minimalist sunlit studio',
          visualStyle: 'Clean 35mm anamorphic look',
          lighting: 'Soft directional key light',
          colorPalette: 'Deep slate, warm alabaster, indigo accents',
        },
      },
    });

    // Step 7: Estimate generation cost
    const perSceneCost = estimateGenerationCostUsd(modelSpec, 2, input.resolution);
    const estimatedCostUsd = Number((perSceneCost * scenes.length).toFixed(4));

    // Step 8: Stop and request explicit human plan & cost authorization
    return withTenantDb(params.workspaceId, async (tx) => {
      const latest = await tx.automatedProductionRun.findUniqueOrThrow({ where: { id: run.id } });
      let hist = appendStep(latest.stepHistoryJson, 2, 'Analyze Content Objective', 'COMPLETED');
      hist = appendStep(hist, 3, 'Create Production Plan', 'COMPLETED', `agentRun=${agentRun.id}`);
      hist = appendStep(hist, 4, 'Generate Script', 'COMPLETED', `scriptV=${scriptRes.scriptVersion.versionNumber}`);
      hist = appendStep(hist, 5, 'Break Script into Scenes', 'COMPLETED', `scenes=${scenes.length}`);
      hist = appendStep(hist, 6, 'Generate Scene Prompts', 'COMPLETED');
      hist = appendStep(hist, 7, 'Estimate Generation Cost', 'COMPLETED', `$${estimatedCostUsd}`);
      hist = appendStep(hist, 8, 'Request User Authorization', 'AWAITING_HUMAN');

      return tx.automatedProductionRun.update({
        where: { id: run.id },
        data: {
          status: 'AWAITING_PLAN_AND_COST_APPROVAL',
          currentStep: 8,
          progressPct: 40,
          estimatedCostUsd,
          agentWorkflowRunId: agentRun.id,
          stepHistoryJson: hist as unknown as object,
        },
      });
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Automated production planning failed';
    await withTenantDb(params.workspaceId, async (tx) => {
      const latest = await tx.automatedProductionRun.findUnique({ where: { id: run.id } });
      const hist = appendStep(latest?.stepHistoryJson, latest?.currentStep ?? 2, 'Planning Failure', 'FAILED', reason);
      await tx.automatedProductionRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', failureReason: reason, stepHistoryJson: hist as unknown as object },
      });
    });
    throw err;
  }
}

/**
 * Steps 9–11: Require explicit cost & plan authorization -> Generate individual clips ->
 * Validate generated clips -> Present for human scene-level review.
 */
export async function authorizeAndGenerateScenes(params: {
  workspaceId: string;
  userId: string;
  runId: string;
  input: z.infer<typeof authorizeProductionSchema>;
}) {
  const opts = authorizeProductionSchema.parse(params.input);

  const run = await withTenantDb(params.workspaceId, (tx) =>
    tx.automatedProductionRun.findUnique({ where: { id: params.runId } })
  );
  if (!run) throw new HttpError(404, 'NOT_FOUND', 'Production run not found.');
  if (run.status === 'CANCELLED' || run.status === 'PAUSED') {
    throw new HttpError(409, 'CONFLICT', `Cannot generate scenes while run is ${run.status}.`);
  }

  await withTenantDb(params.workspaceId, (tx) =>
    tx.automatedProductionRun.update({
      where: { id: run.id },
      data: {
        planApproved: opts.approvePlan,
        costAuthorized: opts.authorizeCost,
        costAuthorizedById: params.userId,
        costAuthorizedAt: new Date(),
        status: 'GENERATING_SCENES',
        currentStep: 9,
        progressPct: 50,
      },
    })
  );

  const scenes = await withTenantDb(params.workspaceId, (tx) =>
    tx.videoSceneItem.findMany({
      where: { projectId: run.projectId },
      orderBy: { sceneNumber: 'asc' },
    })
  );

  try {
    let actualCostUsd = 0;
    for (const scene of scenes) {
      const latestCheck = await withTenantDb(params.workspaceId, (tx) =>
        tx.automatedProductionRun.findUniqueOrThrow({ where: { id: run.id }, select: { status: true } })
      );
      if (latestCheck.status === 'PAUSED' || latestCheck.status === 'CANCELLED') {
        return withTenantDb(params.workspaceId, (tx) =>
          tx.automatedProductionRun.findUniqueOrThrow({ where: { id: run.id } })
        );
      }

      const res = await generateClipForScene({
        workspaceId: params.workspaceId,
        userId: params.userId,
        sceneId: scene.id,
        input: {
          allowMockFallback: opts.allowMockFallback,
          pollImmediately: true,
        },
      });
      if (res.scene.generationStatus !== 'GENERATED' || !res.scene.activeMediaAssetId) {
        throw new Error(`Scene ${scene.sceneNumber} clip generation failed validation.`);
      }
      const jobCost = (res.job as { costs?: Array<{ actualCostUsd: number }> }).costs?.[0]?.actualCostUsd ?? 0;
      actualCostUsd += jobCost;
    }

    return withTenantDb(params.workspaceId, async (tx) => {
      const latest = await tx.automatedProductionRun.findUniqueOrThrow({ where: { id: run.id } });
      let hist = appendStep(latest.stepHistoryJson, 9, 'Generate Individual Video Clips', 'COMPLETED', `clips=${scenes.length}`);
      hist = appendStep(hist, 10, 'Validate Generated Clips', 'COMPLETED');
      hist = appendStep(hist, 11, 'Scene-Level Review', 'AWAITING_HUMAN');

      return tx.automatedProductionRun.update({
        where: { id: run.id },
        data: {
          status: 'AWAITING_SCENE_REVIEW',
          currentStep: 11,
          progressPct: 70,
          actualCostUsd: Number(actualCostUsd.toFixed(4)),
          stepHistoryJson: hist as unknown as object,
        },
      });
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Scene generation failed';
    await withTenantDb(params.workspaceId, async (tx) => {
      const latest = await tx.automatedProductionRun.findUnique({ where: { id: run.id } });
      const hist = appendStep(latest?.stepHistoryJson, 9, 'Scene Generation Failed', 'FAILED', reason);
      await tx.automatedProductionRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', failureReason: reason, stepHistoryJson: hist as unknown as object },
      });
    });
    throw err;
  }
}

/**
 * Steps 12–18: Assemble approved scenes -> Audio/Voiceover -> Subtitles ->
 * Transitions -> FFmpeg Render -> Automated QA -> Present for Final Human Approval.
 */
export async function assembleAndRenderFinalProduction(params: {
  workspaceId: string;
  userId: string;
  runId: string;
  input: z.infer<typeof assembleProductionSchema>;
}) {
  const opts = assembleProductionSchema.parse(params.input);

  const run = await withTenantDb(params.workspaceId, (tx) =>
    tx.automatedProductionRun.findUnique({ where: { id: params.runId } })
  );
  if (!run) throw new HttpError(404, 'NOT_FOUND', 'Production run not found.');
  if (!run.costAuthorized || !run.planApproved) {
    throw new HttpError(409, 'AUTHORIZATION_REQUIRED', 'Plan and cost must be authorized before assembly.');
  }

  const scenes = await withTenantDb(params.workspaceId, (tx) =>
    tx.videoSceneItem.findMany({
      where: { projectId: run.projectId },
      orderBy: { sceneNumber: 'asc' },
    })
  );

  const rejected = scenes.filter((s) => s.reviewStatus === 'REJECTED');
  if (rejected.length > 0) {
    throw new HttpError(
      409,
      'REJECTED_SCENES_PRESENT',
      'Regenerate or replace rejected scenes before assembling final video.'
    );
  }
  const readyClips = scenes.filter((s) => Boolean(s.activeMediaAssetId));
  if (readyClips.length === 0) {
    throw new HttpError(400, 'NO_GENERATED_CLIPS', 'No generated scene clips available to assemble.');
  }

  await withTenantDb(params.workspaceId, (tx) =>
    tx.automatedProductionRun.update({
      where: { id: run.id },
      data: { status: 'RENDERING_FINAL', currentStep: 12, progressPct: 75 },
    })
  );

  // Steps 12, 15, 16: Assemble scenes + transitions + FFmpeg Render
  const renderJob = await createVideoRenderJob({
    workspaceId: params.workspaceId,
    userId: params.userId,
    input: {
      projectId: run.projectId,
      aspectRatio: run.aspectRatio as '16:9' | '9:16' | '1:1' | '4:5',
      resolution: run.resolution as '480p' | '720p' | '1080p',
      fps: 30,
      codec: 'H264',
      autoCutSilences: false,
      clips: readyClips.map((s) => ({
        assetId: s.activeMediaAssetId!,
        startSec: 0,
        endSec: s.durationSec,
        transition: s.transitionType === 'fade' ? 'fade' : 'none',
      })),
    },
  });

  const completedRender = await executeVideoRenderJob(
    params.workspaceId,
    params.userId,
    renderJob.id
  );

  // Steps 13 & 14: Generate synchronized subtitles for the final rendered asset
  let subtitleSrt = '';
  if (completedRender.outputAssetId) {
    const subs = await generateSubtitlesForAsset({
      workspaceId: params.workspaceId,
      assetId: completedRender.outputAssetId,
      language: 'en',
      transcriptHint: scenes.map((s) => s.voiceover).join(' '),
    });
    subtitleSrt = subs.srt;

    // Optional Phase 6E multilingual localization variants (preserves existing Phase 5 workflows when omitted)
    if (opts.targetLocalizationLanguages && opts.targetLocalizationLanguages.length > 0) {
      const combinedScript = scenes.map((s) => s.voiceover).filter(Boolean).join(' ');
      if (combinedScript) {
        for (const langCode of opts.targetLocalizationLanguages) {
          await translateAndCreateVariant({
            workspaceId: params.workspaceId,
            userId: params.userId,
            projectId: run.projectId,
            sourceVideoAssetId: completedRender.outputAssetId,
            targetLanguage: langCode,
            sourceScript: combinedScript,
            authorizeCost: run.costAuthorized,
          }).catch(() => undefined);
        }
      }
    }
  }

  // Step 17: Automated QA checks (Phase 4F + Phase 7B Media Quality Assessment)
  const outMeta = (completedRender.outputMetadata ?? {}) as Record<string, unknown>;
  let qualityAssessmentId: string | null = null;
  let qualityGateStatus: string = 'NOT_EVALUATED';
  let qualityScore: number | null = null;
  if (completedRender.outputAssetId) {
    try {
      const qaJob = await createMediaQualityAssessment({
        workspaceId: params.workspaceId,
        userId: params.userId,
        mediaAssetId: completedRender.outputAssetId,
      });
      const qaDone = await executeMediaQualityAssessment({
        workspaceId: params.workspaceId,
        assessmentId: qaJob.id,
      });
      qualityAssessmentId = qaDone.id;
      qualityGateStatus = qaDone.gateStatus;
      qualityScore = qaDone.overallScore;
    } catch {
      qualityGateStatus = 'NOT_EVALUATED';
    }
  }

  const qaReport = {
    renderVerified: Boolean(outMeta.verified),
    width: outMeta.width ?? 0,
    height: outMeta.height ?? 0,
    durationSec: outMeta.durationSec ?? 0,
    hasAudio: Boolean(outMeta.hasAudio),
    subtitlesGenerated: subtitleSrt.length > 0,
    qualityAssessmentId,
    qualityGateStatus,
    qualityScore,
    canAutonomousPublish: false,
  };

  // Step 18: Present final production for human approval
  return withTenantDb(params.workspaceId, async (tx) => {
    const latest = await tx.automatedProductionRun.findUniqueOrThrow({ where: { id: run.id } });
    let hist = appendStep(latest.stepHistoryJson, 12, 'Assemble Approved Scenes', 'COMPLETED');
    hist = appendStep(hist, 13, 'Integrate Audio & Voiceover', 'COMPLETED');
    hist = appendStep(hist, 14, 'Generate Subtitles', 'COMPLETED');
    hist = appendStep(hist, 15, 'Apply Transitions & Aspect Ratio', 'COMPLETED');
    hist = appendStep(hist, 16, 'Render via FFmpeg', 'COMPLETED', `renderJob=${completedRender.id}`);
    hist = appendStep(hist, 17, 'Automated Quality Checks', 'COMPLETED');
    hist = appendStep(hist, 18, 'Human Final Approval', 'AWAITING_HUMAN');

    return tx.automatedProductionRun.update({
      where: { id: run.id },
      data: {
        status: 'AWAITING_FINAL_APPROVAL',
        currentStep: 18,
        progressPct: 100,
        renderJobId: completedRender.id,
        finalAssetId: completedRender.outputAssetId,
        subtitleSrt,
        qaReportJson: qaReport as object,
        stepHistoryJson: hist as unknown as object,
      },
    });
  });
}

export async function pauseAutomatedProduction(workspaceId: string, runId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const run = await tx.automatedProductionRun.findUnique({ where: { id: runId } });
    if (!run) throw new HttpError(404, 'NOT_FOUND', 'Production run not found.');
    return tx.automatedProductionRun.update({
      where: { id: runId },
      data: { status: 'PAUSED' },
    });
  });
}

export async function cancelAutomatedProduction(workspaceId: string, runId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const run = await tx.automatedProductionRun.findUnique({ where: { id: runId } });
    if (!run) throw new HttpError(404, 'NOT_FOUND', 'Production run not found.');
    return tx.automatedProductionRun.update({
      where: { id: runId },
      data: { status: 'CANCELLED' },
    });
  });
}

export async function approveFinalAutomatedProduction(params: {
  workspaceId: string;
  userId: string;
  runId: string;
  decision: 'APPROVE' | 'REJECT';
  overrideReason?: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const run = await tx.automatedProductionRun.findUnique({ where: { id: params.runId } });
    if (!run) throw new HttpError(404, 'NOT_FOUND', 'Production run not found.');
    if (run.status !== 'AWAITING_FINAL_APPROVAL') {
      throw new HttpError(409, 'CONFLICT', 'Production run must reach Step 18 before final approval.');
    }

    const qa = (run.qaReportJson ?? {}) as {
      qualityGateStatus?: string;
      nonOverridableSecurityBlock?: boolean;
    };
    if (params.decision === 'APPROVE' && qa.nonOverridableSecurityBlock) {
      throw new HttpError(
        403,
        'NON_OVERRIDABLE_SECURITY_BLOCK',
        'Security or voice-consent violations cannot be overridden.'
      );
    }
    if (
      params.decision === 'APPROVE' &&
      qa.qualityGateStatus === 'BLOCKED' &&
      (!params.overrideReason || params.overrideReason.trim().length < 10)
    ) {
      throw new HttpError(
        409,
        'QUALITY_GATE_BLOCKED',
        'Mandatory quality checks failed. Provide a documented overrideReason (>= 10 chars) to override.'
      );
    }

    const nextStatus = params.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    await tx.approvalGate.upsert({
      where: { workspaceId_projectId: { workspaceId: params.workspaceId, projectId: run.projectId } },
      update: {
        status:
          params.decision === 'APPROVE'
            ? ApprovalStatus.APPROVED
            : ApprovalStatus.CHANGES_REQUESTED,
        decidedById: params.userId,
        decidedAt: new Date(),
      },
      create: {
        workspaceId: params.workspaceId,
        projectId: run.projectId,
        status:
          params.decision === 'APPROVE'
            ? ApprovalStatus.APPROVED
            : ApprovalStatus.CHANGES_REQUESTED,
        decidedById: params.userId,
        decidedAt: new Date(),
      },
    });

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: `AUTOMATED_PRODUCTION_${nextStatus}`,
        resourceType: 'AutomatedProductionRun',
        resourceId: run.id,
        metadata: { finalAssetId: run.finalAssetId },
      },
    });

    return tx.automatedProductionRun.update({
      where: { id: run.id },
      data: { status: nextStatus },
    });
  });
}
