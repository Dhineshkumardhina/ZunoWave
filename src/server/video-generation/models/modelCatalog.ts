export type VideoProviderKey = 'runway' | 'vertex_veo' | 'mock';

export interface VideoModelSpec {
  providerKey: VideoProviderKey;
  modelKey: string;
  displayName: string;
  costPerSecUsd: number;
  supportsTextToVideo: boolean;
  supportsImageToVideo: boolean;
  supportsNativeAudio: boolean;
  supportedAspectRatios: Array<'16:9' | '9:16' | '1:1' | '4:5'>;
  supportedResolutions: Array<'480p' | '720p' | '1080p'>;
  maxDurationSec: number;
}

/**
 * Verified model identifiers & published pricing from Phase 5A official docs:
 * - Runway Dev: gen4_turbo ($0.05/s), gen4.5 ($0.12/s)
 * - Google Vertex AI: veo-3.1-generate-001
 * - Mock: deterministic local test adapter (no real AI video generation)
 */
export const VIDEO_MODEL_CATALOG: Readonly<Record<string, VideoModelSpec>> = {
  gen4_turbo: {
    providerKey: 'runway',
    modelKey: 'gen4_turbo',
    displayName: 'Runway Gen-4 Turbo',
    costPerSecUsd: 0.05,
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsNativeAudio: false,
    supportedAspectRatios: ['16:9', '9:16', '1:1', '4:5'],
    supportedResolutions: ['720p', '1080p'],
    maxDurationSec: 10,
  },
  'gen4.5': {
    providerKey: 'runway',
    modelKey: 'gen4.5',
    displayName: 'Runway Gen-4.5',
    costPerSecUsd: 0.12,
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsNativeAudio: false,
    supportedAspectRatios: ['16:9', '9:16', '1:1', '4:5'],
    supportedResolutions: ['720p', '1080p'],
    maxDurationSec: 10,
  },
  'veo-3.1-generate-001': {
    providerKey: 'vertex_veo',
    modelKey: 'veo-3.1-generate-001',
    displayName: 'Google Vertex AI Veo 3.1',
    costPerSecUsd: 0.2,
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsNativeAudio: true,
    supportedAspectRatios: ['16:9', '9:16'],
    supportedResolutions: ['720p', '1080p'],
    maxDurationSec: 8,
  },
  'mock-video-v1': {
    providerKey: 'mock',
    modelKey: 'mock-video-v1',
    displayName: 'Deterministic Mock Video Adapter',
    costPerSecUsd: 0,
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsNativeAudio: true,
    supportedAspectRatios: ['16:9', '9:16', '1:1', '4:5'],
    supportedResolutions: ['480p', '720p', '1080p'],
    maxDurationSec: 10,
  },
};

export function resolveVideoModel(
  providerKey: VideoProviderKey,
  requestedModelKey?: string
): VideoModelSpec | null {
  if (requestedModelKey) {
    const found = VIDEO_MODEL_CATALOG[requestedModelKey];
    if (!found || found.providerKey !== providerKey) return null;
    return found;
  }
  const defaults: Record<VideoProviderKey, string> = {
    runway: 'gen4_turbo',
    vertex_veo: 'veo-3.1-generate-001',
    mock: 'mock-video-v1',
  };
  return VIDEO_MODEL_CATALOG[defaults[providerKey]] ?? null;
}
