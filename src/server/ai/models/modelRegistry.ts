export type ModelTier = 'fast' | 'reasoning' | 'long_form';

export interface ModelCapabilities {
  structuredOutput: boolean;
  streaming: boolean;
  thinking: boolean;
  maxOutputTokens: number;
  contextWindowTokens: number;
}

export interface ModelProfile {
  tier: ModelTier;
  modelId: string;
  label: string;
  description: string;
  defaultTemperature: number;
  capabilities: ModelCapabilities;
}

/**
 * Verified public Gemini 2.5 model identifiers from Google AI documentation
 * (ai.google.dev/gemini-api/docs/models). Legacy internal aliases (e.g.
 * 'gemini-helium') are never used.
 */
export const SUPPORTED_GEMINI_MODELS: Readonly<Record<string, Omit<ModelProfile, 'tier' | 'label' | 'description'>>> = {
  'gemini-2.5-flash': {
    modelId: 'gemini-2.5-flash',
    defaultTemperature: 0.4,
    capabilities: {
      structuredOutput: true,
      streaming: true,
      thinking: true,
      maxOutputTokens: 8192,
      contextWindowTokens: 1_048_576,
    },
  },
  'gemini-2.5-pro': {
    modelId: 'gemini-2.5-pro',
    defaultTemperature: 0.3,
    capabilities: {
      structuredOutput: true,
      streaming: true,
      thinking: true,
      maxOutputTokens: 65536,
      contextWindowTokens: 1_048_576,
    },
  },
  'gemini-2.5-flash-lite': {
    modelId: 'gemini-2.5-flash-lite',
    defaultTemperature: 0.4,
    capabilities: {
      structuredOutput: true,
      streaming: true,
      thinking: false,
      maxOutputTokens: 8192,
      contextWindowTokens: 1_048_576,
    },
  },
};

function resolveConfiguredModel(envValue: string | undefined, fallback: string): string {
  const candidate = envValue?.trim();
  if (!candidate) return fallback;
  if (candidate in SUPPORTED_GEMINI_MODELS) {
    return candidate;
  }
  // Reject unsupported or legacy internal aliases like 'gemini-helium'
  return fallback;
}

export function getModelCatalog(env: NodeJS.ProcessEnv = process.env): Record<ModelTier, ModelProfile> {
  const fastId = resolveConfiguredModel(env.GEMINI_MODEL_FAST || env.GEMINI_MODEL, 'gemini-2.5-flash');
  const reasoningId = resolveConfiguredModel(env.GEMINI_MODEL_REASONING, 'gemini-2.5-pro');
  const longFormId = resolveConfiguredModel(env.GEMINI_MODEL_LONG_FORM, 'gemini-2.5-pro');

  const fastSpec = SUPPORTED_GEMINI_MODELS[fastId];
  const reasoningSpec = SUPPORTED_GEMINI_MODELS[reasoningId];
  const longFormSpec = SUPPORTED_GEMINI_MODELS[longFormId];

  return {
    fast: {
      tier: 'fast',
      label: 'Fast Content Generation',
      description: 'Low-latency research chat, hook discovery, and quick iterations.',
      ...fastSpec,
    },
    reasoning: {
      tier: 'reasoning',
      label: 'Advanced Reasoning',
      description: 'Complex strategy synthesis, multi-constraint script revision, and QA analysis.',
      ...reasoningSpec,
    },
    long_form: {
      tier: 'long_form',
      label: 'Long-Form Content Generation',
      description: 'Multi-scene documentary scripts, long-context briefs, and detailed outlines.',
      ...longFormSpec,
    },
  };
}

export function resolveModelProfile(
  tier: ModelTier = 'fast',
  requestedModelId?: string,
  env: NodeJS.ProcessEnv = process.env
): ModelProfile {
  const catalog = getModelCatalog(env);
  if (requestedModelId) {
    const clean = requestedModelId.trim();
    const spec = SUPPORTED_GEMINI_MODELS[clean];
    if (!spec) {
      throw new Error(`Unsupported model identifier: "${clean}".`);
    }
    return {
      ...catalog[tier],
      ...spec,
    };
  }
  return catalog[tier];
}
