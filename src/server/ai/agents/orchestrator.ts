import { ApprovalStatus } from '@prisma/client';
import { z } from 'zod';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import type { AiProvider } from '../providers/aiProvider.ts';
import { defaultAiProvider } from '../providers/geminiProvider.ts';
import { assertWithinWorkspaceAiQuota, recordAiUsage } from '../usage/usageTracker.ts';
import { loadWorkspaceAgentMemory } from './memory.ts';
import { SPECIALIST_AGENTS } from './specialistAgents.ts';
import {
  acquireWorkflowLock,
  enqueueWorkflowJob,
  releaseWorkflowLock,
} from './workflowQueue.ts';
import type {
  AgentExecutionContext,
  AgentId,
  SpecialistAgentDefinition,
  WorkflowStepSpec,
} from './types.ts';

export const createWorkflowRunSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  objective: z.string().trim().min(4).max(500),
  targetAudience: z.string().trim().min(2).max(200).default('Marketing Leads'),
  platform: z.string().trim().min(2).max(80).default('YouTube'),
  format: z.string().trim().min(2).max(80).default('YouTube Script'),
  enableSeo: z.boolean().default(true),
  enableOptimization: z.boolean().default(true),
  allowFallback: z.boolean().default(false),
  autoStart: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export type CreateWorkflowRunInput = z.infer<typeof createWorkflowRunSchema>;

export const reviewWorkflowSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(1000).default(''),
});

export function createExecutionPlan(input: {
  enableSeo: boolean;
  enableOptimization: boolean;
}): WorkflowStepSpec[] {
  const steps: WorkflowStepSpec[] = [
    {
      stepId: 'step-1-research',
      agentId: 'research-agent',
      agentName: SPECIALIST_AGENTS['research-agent'].name,
      stepOrder: 1,
      wave: 1,
      dependsOn: [],
      condition: 'always',
      timeoutMs: SPECIALIST_AGENTS['research-agent'].defaultTimeoutMs,
      maxRetries: SPECIALIST_AGENTS['research-agent'].maxRetries,
    },
    {
      stepId: 'step-2-audience',
      agentId: 'audience-intelligence-agent',
      agentName: SPECIALIST_AGENTS['audience-intelligence-agent'].name,
      stepOrder: 2,
      wave: 1,
      dependsOn: [],
      condition: 'always',
      timeoutMs: SPECIALIST_AGENTS['audience-intelligence-agent'].defaultTimeoutMs,
      maxRetries: SPECIALIST_AGENTS['audience-intelligence-agent'].maxRetries,
    },
    {
      stepId: 'step-3-strategy',
      agentId: 'strategy-agent',
      agentName: SPECIALIST_AGENTS['strategy-agent'].name,
      stepOrder: 3,
      wave: 2,
      dependsOn: ['research-agent', 'audience-intelligence-agent'],
      condition: 'always',
      timeoutMs: SPECIALIST_AGENTS['strategy-agent'].defaultTimeoutMs,
      maxRetries: SPECIALIST_AGENTS['strategy-agent'].maxRetries,
    },
    {
      stepId: 'step-4-scriptwriting',
      agentId: 'scriptwriting-agent',
      agentName: SPECIALIST_AGENTS['scriptwriting-agent'].name,
      stepOrder: 4,
      wave: 3,
      dependsOn: ['strategy-agent'],
      condition: 'always',
      timeoutMs: SPECIALIST_AGENTS['scriptwriting-agent'].defaultTimeoutMs,
      maxRetries: SPECIALIST_AGENTS['scriptwriting-agent'].maxRetries,
    },
    {
      stepId: 'step-5-seo',
      agentId: 'seo-agent',
      agentName: SPECIALIST_AGENTS['seo-agent'].name,
      stepOrder: 5,
      wave: 4,
      dependsOn: ['scriptwriting-agent'],
      condition: 'if-seo-enabled',
      timeoutMs: SPECIALIST_AGENTS['seo-agent'].defaultTimeoutMs,
      maxRetries: SPECIALIST_AGENTS['seo-agent'].maxRetries,
    },
    {
      stepId: 'step-6-optimization',
      agentId: 'content-optimization-agent',
      agentName: SPECIALIST_AGENTS['content-optimization-agent'].name,
      stepOrder: 6,
      wave: 4,
      dependsOn: ['scriptwriting-agent'],
      condition: 'if-optimization-enabled',
      timeoutMs: SPECIALIST_AGENTS['content-optimization-agent'].defaultTimeoutMs,
      maxRetries: SPECIALIST_AGENTS['content-optimization-agent'].maxRetries,
    },
    {
      stepId: 'step-7-qa',
      agentId: 'qa-agent',
      agentName: SPECIALIST_AGENTS['qa-agent'].name,
      stepOrder: 7,
      wave: 5,
      dependsOn: [
        'scriptwriting-agent',
        ...(input.enableSeo ? (['seo-agent'] as AgentId[]) : []),
        ...(input.enableOptimization ? (['content-optimization-agent'] as AgentId[]) : []),
      ],
      condition: 'always',
      timeoutMs: SPECIALIST_AGENTS['qa-agent'].defaultTimeoutMs,
      maxRetries: SPECIALIST_AGENTS['qa-agent'].maxRetries,
    },
  ];

  return steps;
}

export async function createWorkflowRun(params: {
  workspaceId: string;
  userId: string;
  input: CreateWorkflowRunInput;
}) {
  const input = createWorkflowRunSchema.parse(params.input);

  // Prevent duplicate workflow creation when an idempotencyKey is supplied
  if (input.idempotencyKey) {
    const existingByKey = await withTenantDb(params.workspaceId, (tx) =>
      tx.agentWorkflowRun.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
        include: { tasks: { orderBy: { stepOrder: 'asc' } } },
      })
    );
    if (existingByKey) {
      return existingByKey;
    }
  }

  const memory = await loadWorkspaceAgentMemory(params.workspaceId, input.projectId);
  const plan = createExecutionPlan({
    enableSeo: input.enableSeo,
    enableOptimization: input.enableOptimization,
  });

  const contextSnapshot = {
    projectId: memory.projectId,
    projectTitle: memory.projectTitle,
    brandName: memory.brand.brandName,
    recentResearchCount: memory.recentResearch.length,
    approvedContentCount: memory.approvedContent.length,
    platform: input.platform,
    format: input.format,
    targetAudience: input.targetAudience,
    enableSeo: input.enableSeo,
    enableOptimization: input.enableOptimization,
    allowFallback: input.allowFallback,
  };

  const created = await withTenantDb(params.workspaceId, async (tx) => {
    const run = await tx.agentWorkflowRun.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: memory.projectId,
        createdById: params.userId,
        objective: input.objective,
        status: 'PLANNED',
        executionMode: 'pending',
        idempotencyKey: input.idempotencyKey ?? null,
        planJson: plan as unknown as object,
        contextSnapshot: contextSnapshot as object,
      },
    });

    for (const step of plan) {
      await tx.agentTaskExecution.create({
        data: {
          workspaceId: params.workspaceId,
          workflowRunId: run.id,
          agentId: step.agentId,
          agentName: step.agentName,
          stepOrder: step.stepOrder,
          dependsOn: step.dependsOn as unknown as object,
          status: 'PENDING',
          maxRetries: step.maxRetries,
          timeoutMs: step.timeoutMs,
          inputMetadata: {
            wave: step.wave,
            condition: step.condition,
            platform: input.platform,
            format: input.format,
          },
        },
      });
    }

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: 'AGENT_WORKFLOW_PLANNED',
        resourceType: 'AgentWorkflowRun',
        resourceId: run.id,
        metadata: {
          stepCount: plan.length,
          platform: input.platform,
          format: input.format,
        },
      },
    });

    return tx.agentWorkflowRun.findUniqueOrThrow({
      where: { id: run.id },
      include: { tasks: { orderBy: { stepOrder: 'asc' } } },
    });
  });

  return created;
}

function buildAgentInput(
  agentId: AgentId,
  runObjective: string,
  snapshot: Record<string, unknown>
): Record<string, unknown> {
  const platform = String(snapshot.platform ?? 'YouTube');
  const format = String(snapshot.format ?? 'YouTube Script');
  const targetAudience = String(snapshot.targetAudience ?? 'Marketing Leads');

  switch (agentId) {
    case 'research-agent':
      return { objective: runObjective, platform };
    case 'audience-intelligence-agent':
      return { objective: runObjective, targetAudience, platform };
    case 'strategy-agent':
      return { objective: runObjective, platform };
    case 'scriptwriting-agent':
      return { objective: runObjective, platform, format };
    case 'seo-agent':
      return { objective: runObjective, platform };
    case 'content-optimization-agent':
      return { platform, format };
    case 'qa-agent':
      return { objective: runObjective };
  }
}

async function runWithTimeout<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Agent execution timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function executeWorkflowRun(params: {
  workspaceId: string;
  userId: string;
  runId: string;
  provider?: AiProvider;
  allowFallback?: boolean;
  agentOverrides?: Partial<Record<AgentId, SpecialistAgentDefinition>>;
}) {
  const provider = params.provider ?? defaultAiProvider;

  const existing = await withTenantDb(params.workspaceId, (tx) =>
    tx.agentWorkflowRun.findUnique({
      where: { id: params.runId },
      include: { tasks: { orderBy: { stepOrder: 'asc' } } },
    })
  );

  if (!existing) {
    throw new HttpError(404, 'NOT_FOUND', 'Workflow run not found in workspace.');
  }
  if (existing.status === 'CANCELLED') {
    throw new HttpError(409, 'CONFLICT', 'Cancelled workflow runs cannot be executed.');
  }
  if (existing.status === 'APPROVED' || existing.status === 'AWAITING_APPROVAL') {
    return existing;
  }

  await assertWithinWorkspaceAiQuota(params.workspaceId);

  // Prevent concurrent duplicate execution of the same workflow run
  const lockToken = await acquireWorkflowLock(existing.id);
  if (!lockToken) {
    throw new HttpError(409, 'CONFLICT', 'Workflow run is already executing.');
  }

  try {
  const memory = await loadWorkspaceAgentMemory(params.workspaceId, existing.projectId);
  const snapshot = (existing.contextSnapshot ?? {}) as Record<string, unknown>;
  const allowFallback = params.allowFallback ?? Boolean(snapshot.allowFallback);
  const plan = (existing.planJson as unknown as WorkflowStepSpec[]) ?? [];

  const startedAt = Date.now();
  await withTenantDb(params.workspaceId, (tx) =>
    tx.agentWorkflowRun.update({
      where: { id: existing.id },
      data: {
        status: 'RUNNING',
        startedAt: existing.startedAt ?? new Date(),
        failureReason: null,
      },
    })
  );

  const upstreamOutputs: Partial<Record<AgentId, unknown>> = {};
  for (const t of existing.tasks) {
    if (t.status === 'COMPLETED' && t.outputData) {
      upstreamOutputs[t.agentId as AgentId] = t.outputData;
    }
  }

  const waves = Array.from(new Set(plan.map((s) => s.wave))).sort((a, b) => a - b);
  let totalTokens = existing.totalTokens;
  let usedLiveAi = false;

  for (const wave of waves) {
    // Check for human pause or cancel before starting each wave
    const latestRun = await withTenantDb(params.workspaceId, (tx) =>
      tx.agentWorkflowRun.findUniqueOrThrow({
        where: { id: existing.id },
        select: { status: true },
      })
    );
    if (latestRun.status === 'PAUSED' || latestRun.status === 'CANCELLED') {
      return withTenantDb(params.workspaceId, (tx) =>
        tx.agentWorkflowRun.findUniqueOrThrow({
          where: { id: existing.id },
          include: { tasks: { orderBy: { stepOrder: 'asc' } } },
        })
      );
    }

    const waveSteps = plan.filter((s) => s.wave === wave);

    await Promise.all(
      waveSteps.map(async (step) => {
        const taskRecord = existing.tasks.find((t) => t.agentId === step.agentId);
        if (!taskRecord || taskRecord.status === 'COMPLETED' || taskRecord.status === 'SKIPPED') {
          return;
        }

        // Conditional execution check
        const seoEnabled = snapshot.enableSeo !== false;
        const optEnabled = snapshot.enableOptimization !== false;
        if (
          (step.condition === 'if-seo-enabled' && !seoEnabled) ||
          (step.condition === 'if-optimization-enabled' && !optEnabled)
        ) {
          await withTenantDb(params.workspaceId, (tx) =>
            tx.agentTaskExecution.update({
              where: { id: taskRecord.id },
              data: {
                status: 'SKIPPED',
                completedAt: new Date(),
                outputMetadata: { reason: `Condition ${step.condition} evaluated false` },
              },
            })
          );
          return;
        }

        const agent = params.agentOverrides?.[step.agentId] ?? SPECIALIST_AGENTS[step.agentId];
        const taskStart = Date.now();
        await withTenantDb(params.workspaceId, (tx) =>
          tx.agentTaskExecution.update({
            where: { id: taskRecord.id },
            data: { status: 'RUNNING', startedAt: new Date(), errorMessage: null },
          })
        );

        const rawInput = buildAgentInput(step.agentId, existing.objective, snapshot);
        let attempts = 0;
        let lastError: string | null = null;

        while (attempts <= step.maxRetries) {
          try {
            const ctx: AgentExecutionContext = {
              executionId: taskRecord.id,
              workflowRunId: existing.id,
              workspaceId: params.workspaceId,
              userId: params.userId,
              objective: existing.objective,
              platform: String(snapshot.platform ?? 'YouTube'),
              format: String(snapshot.format ?? 'YouTube Script'),
              allowFallback,
              provider,
              memory,
              upstreamOutputs: { ...upstreamOutputs },
            };

            const outcome = await runWithTimeout(step.timeoutMs, (signal) => {
              ctx.signal = signal;
              return agent.execute(ctx, rawInput);
            });

            if (outcome.executionMode === 'live-ai') {
              usedLiveAi = true;
            }
            upstreamOutputs[step.agentId] = outcome.output;
            totalTokens += outcome.usage.totalTokens;

            const durationMs = Date.now() - taskStart;
            await withTenantDb(params.workspaceId, (tx) =>
              tx.agentTaskExecution.update({
                where: { id: taskRecord.id },
                data: {
                  status: 'COMPLETED',
                  retryCount: attempts,
                  durationMs,
                  promptTokens: outcome.usage.promptTokens,
                  completionTokens: outcome.usage.completionTokens,
                  totalTokens: outcome.usage.totalTokens,
                  outputMetadata: {
                    model: outcome.model,
                    executionMode: outcome.executionMode,
                    ...outcome.outputMetadata,
                  } as object,
                  outputData: outcome.output as object,
                  completedAt: new Date(),
                },
              })
            );

            if (outcome.usage.totalTokens > 0) {
              await recordAiUsage({
                workspaceId: params.workspaceId,
                userId: params.userId,
                operation: `agent.${step.agentId}`,
                model: outcome.model,
                inputChars: existing.objective.length,
                outputChars: JSON.stringify(outcome.output).length,
                usage: outcome.usage,
                status: 'SUCCESS',
                latencyMs: durationMs,
              });
            }
            return;
          } catch (err) {
            lastError = err instanceof Error ? err.message : 'Unknown agent error';
            attempts += 1;
          }
        }

        // All retries exhausted
        const durationMs = Date.now() - taskStart;
        await withTenantDb(params.workspaceId, (tx) =>
          tx.agentTaskExecution.update({
            where: { id: taskRecord.id },
            data: {
              status: 'FAILED',
              retryCount: Math.max(0, attempts - 1),
              durationMs,
              errorMessage: lastError,
              completedAt: new Date(),
            },
          })
        );
        throw new HttpError(502, 'AI_AGENT_FAILED', `${agent.name} failed: ${lastError}`);
      })
    ).catch(async (err) => {
      const reason = err instanceof Error ? err.message : 'Workflow failed';
      await withTenantDb(params.workspaceId, (tx) =>
        tx.agentWorkflowRun.update({
          where: { id: existing.id },
          data: {
            status: 'FAILED',
            failureReason: reason,
            totalTokens,
            totalDurationMs: Date.now() - startedAt,
            completedAt: new Date(),
          },
        })
      );
      throw err;
    });

    await withTenantDb(params.workspaceId, (tx) =>
      tx.agentWorkflowRun.update({
        where: { id: existing.id },
        data: { checkpointWave: wave },
      })
    );
  }

  const totalDurationMs = Date.now() - startedAt;
  const consolidatedResult = {
    research: upstreamOutputs['research-agent'] ?? null,
    audience: upstreamOutputs['audience-intelligence-agent'] ?? null,
    strategy: upstreamOutputs['strategy-agent'] ?? null,
    script: upstreamOutputs['scriptwriting-agent'] ?? null,
    seo: upstreamOutputs['seo-agent'] ?? null,
    optimization: upstreamOutputs['content-optimization-agent'] ?? null,
    qa: upstreamOutputs['qa-agent'] ?? null,
    canAutonomousPublish: false,
    humanReviewRequired: true,
  };

  return withTenantDb(params.workspaceId, async (tx) => {
    await tx.agentWorkflowRun.update({
      where: { id: existing.id },
      data: {
        status: 'AWAITING_APPROVAL',
        executionMode: usedLiveAi ? 'live-ai' : 'deterministic-fallback',
        consolidatedResult: consolidatedResult as object,
        totalTokens,
        totalDurationMs,
        completedAt: new Date(),
      },
    });

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: 'AGENT_WORKFLOW_AWAITING_APPROVAL',
        resourceType: 'AgentWorkflowRun',
        resourceId: existing.id,
        metadata: {
          totalTokens,
          totalDurationMs,
          executionMode: usedLiveAi ? 'live-ai' : 'deterministic-fallback',
        },
      },
    });

    return tx.agentWorkflowRun.findUniqueOrThrow({
      where: { id: existing.id },
      include: { tasks: { orderBy: { stepOrder: 'asc' } } },
    });
  });
  } finally {
    await releaseWorkflowLock(existing.id, lockToken);
  }
}

export async function pauseWorkflowRun(workspaceId: string, userId: string, runId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const run = await tx.agentWorkflowRun.findUnique({ where: { id: runId } });
    if (!run) throw new HttpError(404, 'NOT_FOUND', 'Workflow run not found.');
    if (run.status === 'CANCELLED' || run.status === 'APPROVED') {
      throw new HttpError(409, 'CONFLICT', `Cannot pause workflow in status ${run.status}.`);
    }
    const updated = await tx.agentWorkflowRun.update({
      where: { id: runId },
      data: { status: 'PAUSED' },
      include: { tasks: { orderBy: { stepOrder: 'asc' } } },
    });
    await tx.auditLog.create({
      data: {
        workspaceId,
        actorUserId: userId,
        action: 'AGENT_WORKFLOW_PAUSED',
        resourceType: 'AgentWorkflowRun',
        resourceId: runId,
      },
    });
    return updated;
  });
}

export async function cancelWorkflowRun(workspaceId: string, userId: string, runId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const run = await tx.agentWorkflowRun.findUnique({ where: { id: runId } });
    if (!run) throw new HttpError(404, 'NOT_FOUND', 'Workflow run not found.');
    await tx.agentTaskExecution.updateMany({
      where: { workflowRunId: runId, status: { in: ['PENDING', 'RUNNING', 'PAUSED'] } },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
    const updated = await tx.agentWorkflowRun.update({
      where: { id: runId },
      data: { status: 'CANCELLED', completedAt: new Date() },
      include: { tasks: { orderBy: { stepOrder: 'asc' } } },
    });
    await tx.auditLog.create({
      data: {
        workspaceId,
        actorUserId: userId,
        action: 'AGENT_WORKFLOW_CANCELLED',
        resourceType: 'AgentWorkflowRun',
        resourceId: runId,
      },
    });
    return updated;
  });
}

export async function reviewWorkflowRun(params: {
  workspaceId: string;
  userId: string;
  runId: string;
  decision: 'APPROVE' | 'REJECT';
  note: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const run = await tx.agentWorkflowRun.findUnique({ where: { id: params.runId } });
    if (!run) throw new HttpError(404, 'NOT_FOUND', 'Workflow run not found.');
    if (run.status !== 'AWAITING_APPROVAL' && run.status !== 'COMPLETED') {
      throw new HttpError(409, 'CONFLICT', 'Workflow run must complete before human review.');
    }

    const nextStatus = params.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const updated = await tx.agentWorkflowRun.update({
      where: { id: params.runId },
      data: {
        status: nextStatus,
        humanDecisionById: params.userId,
        humanDecisionNote: params.note || null,
        humanDecidedAt: new Date(),
      },
      include: { tasks: { orderBy: { stepOrder: 'asc' } } },
    });

    if (run.projectId) {
      await tx.approvalGate.upsert({
        where: { workspaceId_projectId: { workspaceId: params.workspaceId, projectId: run.projectId } },
        update: {
          status:
            params.decision === 'APPROVE'
              ? ApprovalStatus.APPROVED
              : ApprovalStatus.CHANGES_REQUESTED,
          decidedById: params.userId,
          decidedAt: new Date(),
          decisionNote: params.note || null,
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
          decisionNote: params.note || null,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: `AGENT_WORKFLOW_${nextStatus}`,
        resourceType: 'AgentWorkflowRun',
        resourceId: params.runId,
        metadata: { decision: params.decision },
      },
    });

    return updated;
  });
}

export async function resumeWorkflowRun(params: {
  workspaceId: string;
  userId: string;
  runId: string;
  provider?: AiProvider;
  allowFallback?: boolean;
  agentOverrides?: Partial<Record<AgentId, SpecialistAgentDefinition>>;
}) {
  const run = await withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.agentWorkflowRun.findUnique({ where: { id: params.runId } });
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Workflow run not found.');
    if (existing.status === 'CANCELLED') {
      throw new HttpError(409, 'CONFLICT', 'Cancelled workflow runs cannot be resumed.');
    }

    // Reset any FAILED or interrupted RUNNING tasks back to PENDING while keeping COMPLETED/SKIPPED tasks
    await tx.agentTaskExecution.updateMany({
      where: { workflowRunId: params.runId, status: { in: ['FAILED', 'RUNNING', 'PAUSED'] } },
      data: { status: 'PENDING', errorMessage: null },
    });

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: 'AGENT_WORKFLOW_RESUMED',
        resourceType: 'AgentWorkflowRun',
        resourceId: params.runId,
        metadata: { checkpointWave: existing.checkpointWave, previousStatus: existing.status },
      },
    });

    return existing;
  });

  return executeWorkflowRun({
    workspaceId: params.workspaceId,
    userId: params.userId,
    runId: run.id,
    provider: params.provider,
    allowFallback: params.allowFallback,
    agentOverrides: params.agentOverrides,
  });
}

export async function enqueueWorkflowExecution(params: {
  workspaceId: string;
  userId: string;
  runId: string;
  allowFallback: boolean;
}) {
  const run = await withTenantDb(params.workspaceId, (tx) =>
    tx.agentWorkflowRun.findUnique({ where: { id: params.runId } })
  );
  if (!run) throw new HttpError(404, 'NOT_FOUND', 'Workflow run not found.');
  if (run.status === 'CANCELLED') {
    throw new HttpError(409, 'CONFLICT', 'Cancelled workflow runs cannot be enqueued.');
  }

  const enqueued = await enqueueWorkflowJob({
    workspaceId: params.workspaceId,
    userId: params.userId,
    runId: params.runId,
    allowFallback: params.allowFallback,
  });

  await withTenantDb(params.workspaceId, (tx) =>
    tx.agentWorkflowRun.update({
      where: { id: params.runId },
      data: { bullmqJobId: enqueued.jobId },
    })
  );

  return enqueued;
}
