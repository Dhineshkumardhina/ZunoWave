import { z } from 'zod';
import type { PermissionKey } from '../../authz/permissions.ts';
import type { AiProvider, AiTokenUsage } from '../providers/aiProvider.ts';

export const AGENT_IDS = [
  'research-agent',
  'audience-intelligence-agent',
  'strategy-agent',
  'scriptwriting-agent',
  'seo-agent',
  'content-optimization-agent',
  'qa-agent',
] as const;

export type AgentId = (typeof AGENT_IDS)[number];

export type WorkflowRunStatus =
  | 'PLANNED'
  | 'RUNNING'
  | 'PAUSED'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'FAILED'
  | 'COMPLETED';

export type TaskExecutionStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'SKIPPED'
  | 'CANCELLED'
  | 'PAUSED';

export interface AgentMemoryContext {
  workspaceId: string;
  projectId: string | null;
  projectTitle: string | null;
  projectPlatform: string | null;
  brand: {
    brandName: string;
    brandVoice: string;
    guidelines: string;
    targetAudience: string;
    preferredVocab: string[];
    restrictedVocab: string[];
  };
  recentResearch: Array<{
    id: string;
    topic: string;
    angle: string;
    trendScore: string;
    sourceType: string;
  }>;
  approvedContent: Array<{
    id: string;
    label: string;
    format: string;
    hook: string;
  }>;
  approvalStatus: string | null;
}

export interface AgentExecutionContext {
  executionId: string;
  workflowRunId: string;
  workspaceId: string;
  userId: string;
  objective: string;
  platform: string;
  format: string;
  allowFallback: boolean;
  provider: AiProvider;
  memory: AgentMemoryContext;
  upstreamOutputs: Partial<Record<AgentId, unknown>>;
  signal?: AbortSignal;
}

export interface AgentExecutionOutcome<TOutput = unknown> {
  output: TOutput;
  model: string;
  executionMode: 'live-ai' | 'deterministic-fallback';
  usage: AiTokenUsage;
  outputMetadata: Record<string, unknown>;
}

export interface SpecialistAgentDefinition<
  TInput extends z.ZodTypeAny = z.ZodTypeAny,
  TOutput extends z.ZodTypeAny = z.ZodTypeAny,
> {
  id: AgentId;
  name: string;
  responsibility: string;
  requiredPermission: PermissionKey;
  canAutonomousPublish: false;
  defaultTimeoutMs: number;
  maxRetries: number;
  inputSchema: TInput;
  outputSchema: TOutput;
  execute: (
    ctx: AgentExecutionContext,
    input: z.infer<TInput>
  ) => Promise<AgentExecutionOutcome<z.infer<TOutput>>>;
}

export interface WorkflowStepSpec {
  stepId: string;
  agentId: AgentId;
  agentName: string;
  stepOrder: number;
  wave: number;
  dependsOn: AgentId[];
  condition: 'always' | 'if-seo-enabled' | 'if-optimization-enabled';
  timeoutMs: number;
  maxRetries: number;
}
