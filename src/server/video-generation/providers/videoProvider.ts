import type { VideoProviderKey } from '../models/modelCatalog.ts';

export type NormalizedProviderStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED';

export interface ProviderSubmitRequest {
  modelKey: string;
  mode: 'TEXT_TO_VIDEO' | 'IMAGE_TO_VIDEO';
  prompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
  resolution: '480p' | '720p' | '1080p';
  durationSec: number;
  generateAudio: boolean;
  sourceImageUrl?: string;
}

export interface ProviderSubmitResult {
  providerJobId: string;
  status: NormalizedProviderStatus;
  executionMode: 'live-provider' | 'deterministic-mock';
}

export interface ProviderPollResult {
  providerJobId: string;
  status: NormalizedProviderStatus;
  outputUrl?: string;
  localMockBuffer?: Buffer;
  errorMessage?: string;
}

export interface VideoGenerationProvider {
  readonly providerKey: VideoProviderKey;
  isConfigured(): boolean;
  submitGeneration(req: ProviderSubmitRequest): Promise<ProviderSubmitResult>;
  pollGeneration(providerJobId: string): Promise<ProviderPollResult>;
  cancelGeneration(providerJobId: string): Promise<boolean>;
}
