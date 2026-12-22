import { validateServerEnv } from './env.ts';

export type ReleaseTier =
  | 'DEVELOPMENT_ONLY'
  | 'INTERNAL_TESTING'
  | 'PRIVATE_BETA'
  | 'COMMERCIALLY_CERTIFIED'
  | 'DISABLED';

export interface ReleaseCapabilityEntry {
  capability: string;
  tier: ReleaseTier;
  enabledInCurrentEnv: boolean;
  blockingItems: string[];
}

export type CertificationClassification =
  | 'LIVE_VERIFIED'
  | 'SANDBOX_VERIFIED'
  | 'LOCAL_VERIFIED'
  | 'MOCK_VERIFIED'
  | 'BLOCKED_CREDENTIALS'
  | 'BLOCKED_OWNER_APPROVAL'
  | 'BLOCKED_HUMAN_REVIEW'
  | 'FAILED'
  | 'NOT_TESTED';

export interface ProviderReadinessItem {
  provider: string;
  configured: boolean;
  certification: CertificationClassification;
  notes: string;
}

export function getProviderCertificationStatus(
  env: NodeJS.ProcessEnv = process.env
): ProviderReadinessItem[] {
  const cfg = validateServerEnv(env);
  const hasVertex = Boolean(env.GOOGLE_CLOUD_PROJECT?.trim() && env.VERTEX_AI_LOCATION?.trim());
  const hasGoogleSpeech = Boolean(
    env.GOOGLE_CLOUD_TTS_KEY?.trim() || env.GOOGLE_CLOUD_STT_KEY?.trim()
  );

  return [
    {
      provider: 'google-gemini',
      configured: cfg.providers.gemini,
      certification: cfg.providers.gemini ? 'NOT_TESTED' : 'BLOCKED_CREDENTIALS',
      notes: 'Adapter supports @google/genai (gemini-2.5-flash / gemini-2.5-pro).',
    },
    {
      provider: 'runway',
      configured: cfg.providers.runway,
      certification: cfg.providers.runway ? 'NOT_TESTED' : 'BLOCKED_CREDENTIALS',
      notes: 'Async text/image-to-video adapter; requires funded RUNWAY_API_KEY.',
    },
    {
      provider: 'vertex-ai-veo',
      configured: hasVertex,
      certification: hasVertex ? 'NOT_TESTED' : 'BLOCKED_CREDENTIALS',
      notes: 'Requires GOOGLE_CLOUD_PROJECT, VERTEX_AI_LOCATION, and OAuth token.',
    },
    {
      provider: 'elevenlabs',
      configured: cfg.providers.elevenlabs,
      certification: cfg.providers.elevenlabs ? 'NOT_TESTED' : 'BLOCKED_CREDENTIALS',
      notes: 'TTS and consent-gated voice cloning adapter.',
    },
    {
      provider: 'google-cloud-speech',
      configured: hasGoogleSpeech,
      certification: hasGoogleSpeech ? 'NOT_TESTED' : 'BLOCKED_CREDENTIALS',
      notes: 'Cloud TTS/STT adapter.',
    },
    {
      provider: 'ffmpeg-local-media',
      configured: true,
      certification: 'LOCAL_VERIFIED',
      notes: 'Deterministic FFmpeg/FFprobe processing & 24/30/60fps A/V sync verified locally.',
    },
    {
      provider: 'faster-whisper-local',
      configured: env.WHISPER_ALLOW_DOWNLOAD === 'true',
      certification: 'MOCK_VERIFIED',
      notes: 'Python worker implemented; model weights not bundled and WER/CER unbenchmarked (TD-6C-01).',
    },
  ];
}

export function getReleaseCapabilityMatrix(
  env: NodeJS.ProcessEnv = process.env
): ReleaseCapabilityEntry[] {
  const cfg = validateServerEnv(env);
  const isProd = cfg.nodeEnv === 'production';

  return [
    {
      capability: 'Core SaaS Auth, RBAC, Workspaces & PostgreSQL RLS',
      tier: 'COMMERCIALLY_CERTIFIED',
      enabledInCurrentEnv: true,
      blockingItems: [],
    },
    {
      capability: 'Deterministic FFmpeg Video/Audio Processing & Media QA',
      tier: 'INTERNAL_TESTING',
      enabledInCurrentEnv: true,
      blockingItems: ['TD-4C-01'],
    },
    {
      capability: 'Gemini AI Content & Orchestration Workflows',
      tier: isProd && !cfg.providers.gemini ? 'DISABLED' : 'INTERNAL_TESTING',
      enabledInCurrentEnv: cfg.providers.gemini,
      blockingItems: ['BLK-3A-01'],
    },
    {
      capability: 'Paid AI Video Generation (Runway / Vertex Veo)',
      tier: cfg.featureGates.paidAiGeneration ? 'PRIVATE_BETA' : 'DISABLED',
      enabledInCurrentEnv: cfg.featureGates.paidAiGeneration && cfg.providers.runway,
      blockingItems: ['BLK-5B-01', 'TD-5B-02'],
    },
    {
      capability: 'Cloud Speech & Indian-Language Dubbing',
      tier: 'DISABLED',
      enabledInCurrentEnv: cfg.providers.elevenlabs && !isProd,
      blockingItems: ['BLK-6B-01', 'TD-6C-01', 'TD-6D-01', 'TD-6D-03'],
    },
    {
      capability: 'Live Social Publishing',
      tier: cfg.featureGates.liveSocialPublishing ? 'PRIVATE_BETA' : 'DISABLED',
      enabledInCurrentEnv: cfg.featureGates.liveSocialPublishing,
      blockingItems: ['BLK-8B-01', 'BLK-8C-01'],
    },
    {
      capability: 'Live Customer Analytics Sync',
      tier: cfg.featureGates.liveCustomerAnalytics ? 'PRIVATE_BETA' : 'DISABLED',
      enabledInCurrentEnv: cfg.featureGates.liveCustomerAnalytics,
      blockingItems: ['BLK-8B-01', 'BLK-8C-01'],
    },
    {
      capability: 'Live Customer Billing (Razorpay / Paddle)',
      tier: cfg.featureGates.livePayments ? 'PRIVATE_BETA' : 'DISABLED',
      enabledInCurrentEnv: cfg.featureGates.livePayments,
      blockingItems: ['BLK-10B-01', 'TD-5B-02'],
    },
  ];
}
