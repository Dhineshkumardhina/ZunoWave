import { ResearchChatMessage, ResearchFinding, ScriptConfig, ScriptScene } from '../types';
import { getJson, postJson } from './apiClient';

interface DiscoverResponse {
  findings: ResearchFinding[];
}

interface ChatResponse {
  reply: string;
}

interface ScriptRevisionResponse {
  updatedScenes: ScriptScene[];
  summary?: string;
}

export interface WorkspaceAiUsageResponse {
  model: string;
  providerConfigured: boolean;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveAiPath(endpoint: 'research' | 'script', workspaceId?: string): string {
  if (workspaceId && UUID_REGEX.test(workspaceId)) {
    return `/api/v1/workspaces/${workspaceId}/ai/${endpoint}`;
  }
  return `/api/ai/${endpoint}`;
}

export const aiService = {
  async discoverOpportunities(
    prompt: string,
    workspaceId?: string
  ): Promise<ResearchFinding[]> {
    const data = await postJson<{ mode: 'discover'; prompt: string }, DiscoverResponse>(
      resolveAiPath('research', workspaceId),
      { mode: 'discover', prompt }
    );
    if (!Array.isArray(data.findings)) {
      throw new Error('Research endpoint returned an invalid payload.');
    }
    return data.findings;
  },

  async sendResearchChat(
    prompt: string,
    history: ResearchChatMessage[],
    workspaceId?: string
  ): Promise<string> {
    const data = await postJson<
      { mode: 'chat'; prompt: string; history: ResearchChatMessage[] },
      ChatResponse
    >(resolveAiPath('research', workspaceId), {
      mode: 'chat',
      prompt,
      history,
    });
    if (!data.reply) {
      throw new Error('Research Agent did not return a reply.');
    }
    return data.reply;
  },

  async reviseScript(
    instruction: string,
    scenes: ScriptScene[],
    config: ScriptConfig,
    workspaceId?: string
  ): Promise<{ updatedScenes: ScriptScene[]; summary: string }> {
    const data = await postJson<
      { instruction: string; scenes: ScriptScene[]; config: ScriptConfig },
      ScriptRevisionResponse
    >(resolveAiPath('script', workspaceId), { instruction, scenes, config });
    if (!Array.isArray(data.updatedScenes)) {
      throw new Error('Script revision endpoint returned an invalid payload.');
    }
    return {
      updatedScenes: data.updatedScenes,
      summary: data.summary || 'Revision applied across scenes.',
    };
  },

  async getWorkspaceUsage(workspaceId: string): Promise<WorkspaceAiUsageResponse> {
    return getJson<WorkspaceAiUsageResponse>(`/api/v1/workspaces/${workspaceId}/ai/usage`);
  },
};
