export type VoiceProviderKey =
  | 'elevenlabs'
  | 'google_cloud_tts'
  | 'local_tts'
  | 'mock';

export type AudioOutputFormat = 'MP3' | 'WAV';

export interface VoiceProviderCapabilities {
  providerKey: VoiceProviderKey;
  displayName: string;
  configured: boolean;
  isPaid: boolean;
  supportsSsml: boolean;
  supportsSpeed: boolean;
  supportsPitch: boolean;
  supportsEmotion: boolean;
  supportsCloning: boolean;
  supportedFormats: AudioOutputFormat[];
  supportedLocales: string[];
  maxSegmentChars: number;
  costPer1kCharsUsd: number;
  defaultModelKey: string;
  supportedModels: string[];
}

export interface VoiceCatalogItem {
  providerKey: VoiceProviderKey;
  providerVoiceId: string;
  displayName: string;
  locale: string;
  gender: 'female' | 'male' | 'neutral';
  styleTag: string;
  isCloned: boolean;
  supportedModels: string[];
}

export interface SynthesizeSegmentRequest {
  providerVoiceId: string;
  modelKey: string;
  text: string;
  isSsml: boolean;
  locale: string;
  outputFormat: AudioOutputFormat;
  speed: number;
  pitch: number;
  emotion?: string;
  signal?: AbortSignal;
}

export interface SynthesizeSegmentResult {
  audioBuffer: Buffer;
  format: AudioOutputFormat;
  executionMode: 'live-provider' | 'local-model' | 'deterministic-mock';
  charactersUsed: number;
  syntheticTestTone?: boolean;
}

export interface CloneVoiceRequest {
  displayName: string;
  description: string;
  sampleAudioBuffer: Buffer;
  sampleFileName: string;
  sampleMimeType: string;
}

export interface CloneVoiceResult {
  providerVoiceId: string;
  executionMode: 'live-provider' | 'deterministic-mock';
}

export interface SpeechSynthesisProvider {
  readonly providerKey: VoiceProviderKey;
  isConfigured(): boolean;
  getCapabilities(): VoiceProviderCapabilities;
  listCatalogVoices(locale?: string): Promise<VoiceCatalogItem[]>;
  synthesizeSegment(req: SynthesizeSegmentRequest): Promise<SynthesizeSegmentResult>;
  cloneVoice?(req: CloneVoiceRequest): Promise<CloneVoiceResult>;
  deleteClonedVoice?(providerVoiceId: string): Promise<void>;
}
