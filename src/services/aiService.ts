import { ResearchChatMessage, ResearchFinding, ScriptConfig, ScriptScene } from '../types';
import { postJson } from './apiClient';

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

export const aiService = {
  async discoverOpportunities(prompt: string): Promise<ResearchFinding[]> {
    const data = await postJson<{ mode: 'discover'; prompt: string }, DiscoverResponse>(
      '/api/ai/research',
      { mode: 'discover', prompt }
    );
    if (!Array.isArray(data.findings)) {
      throw new Error('Research endpoint returned an invalid payload.');
    }
    return data.findings;
  },

  async sendResearchChat(
    prompt: string,
    history: ResearchChatMessage[]
  ): Promise<string> {
    const data = await postJson<
      { mode: 'chat'; prompt: string; history: ResearchChatMessage[] },
      ChatResponse
    >('/api/ai/research', {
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
    config: ScriptConfig
  ): Promise<{ updatedScenes: ScriptScene[]; summary: string }> {
    const data = await postJson<
      { instruction: string; scenes: ScriptScene[]; config: ScriptConfig },
      ScriptRevisionResponse
    >('/api/ai/script', { instruction, scenes, config });
    if (!Array.isArray(data.updatedScenes)) {
      throw new Error('Script revision endpoint returned an invalid payload.');
    }
    return {
      updatedScenes: data.updatedScenes,
      summary: data.summary || 'Revision applied across scenes.',
    };
  },
};
