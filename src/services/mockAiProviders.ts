import { ResearchFinding, ScriptConfig, ScriptScene } from '../types';

/**
 * Clearly labelled MOCK AI providers used only when the user explicitly selects
 * prototype preview mode or when backend GEMINI_API_KEY is not configured.
 * Never presented as live web research or production Gemini output.
 */
export const mockResearchProvider = {
  generate(topic: string, audience: string, platform: string): ResearchFinding[] {
    const cleanTopic = topic.trim() || 'AI Video Production Workflows';
    const stamp = Date.now();
    return [
      {
        id: `mock-rf-${stamp}-1`,
        topic: `${cleanTopic}: 5-Second Hook Breakdown`,
        angle: `[MOCK PREVIEW] "What ${audience} stop scrolling for on ${platform}"`,
        trendScore: '86/100',
        relevance: '91%',
        competition: 'Low',
        platform,
        audience,
        source: 'mock',
      },
      {
        id: `mock-rf-${stamp}-2`,
        topic: `${cleanTopic} Case Study Template`,
        angle: `[MOCK PREVIEW] "Before vs. after timeline metrics tailored for ${audience}"`,
        trendScore: '81/100',
        relevance: '87%',
        competition: 'Medium',
        platform,
        audience,
        source: 'mock',
      },
      {
        id: `mock-rf-${stamp}-3`,
        topic: `Common Mistakes in ${cleanTopic}`,
        angle: `[MOCK PREVIEW] "3 production bottlenecks hurting ${platform} completion rates"`,
        trendScore: '79/100',
        relevance: '84%',
        competition: 'Low',
        platform,
        audience,
        source: 'mock',
      },
    ];
  },

  reply(prompt: string): string {
    return `[MOCK AGENT PREVIEW] For "${prompt.slice(0, 80)}", prioritize a concrete visual proof shot within the first 5 seconds, pair one quantified benchmark with burned-in captions, and close with a single platform-native CTA. (Configure GEMINI_API_KEY on the server for live model responses.)`;
  },
};

export const mockScriptProvider = {
  revise(
    instruction: string,
    scenes: ScriptScene[],
    config: ScriptConfig
  ): { updatedScenes: ScriptScene[]; summary: string } {
    const updatedScenes = scenes.map((sc, idx) =>
      idx === 0
        ? {
            ...sc,
            narration: `[MOCK DRAFT • ${config.tone}] "${sc.narration.replace(/^"|"$/g, '')} (Tailored for ${config.audience} on ${config.platform}: ${instruction.slice(0, 80)}.)"`,
            dialogue: sc.dialogue || `Host: Let's look at the exact workflow built for ${config.audience}.`,
          }
        : sc
    );

    return {
      updatedScenes,
      summary: `[MOCK PREVIEW] Drafted revision for "${config.template}" (${config.language}, ${config.duration}). Configure GEMINI_API_KEY for live Gemini rewrites.`,
    };
  },
};
