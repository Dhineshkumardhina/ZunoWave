export type SttProviderKey =
  | 'google_cloud_stt'
  | 'openai_stt'
  | 'faster_whisper'
  | 'local_stt'
  | 'deterministic_fallback';

export interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
  confidence?: number;
  speakerLabel?: string;
}

export interface FillerWordMatch {
  word: string;
  startSec: number;
  endSec: number;
  reason: 'filler' | 'hesitation';
}

export interface TranscriptSegment {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  speakerLabel: string;
  text: string;
  confidence: number | null;
  words: WordTimestamp[];
  fillerWords: FillerWordMatch[];
}

export interface SilenceRegion {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface VadRegion {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface SttProviderCapabilities {
  providerKey: SttProviderKey;
  displayName: string;
  configured: boolean;
  supportsWordTimestamps: boolean;
  supportsDiarization: boolean;
  supportsAutoLanguageDetection: boolean;
  supportedLanguages: string[];
  executionType: 'cloud' | 'local-gpu-or-cpu' | 'local-cpu' | 'fallback';
}

export interface SttTranscribeRequest {
  audioFilePath: string;
  audioBuffer: Buffer;
  fileName: string;
  mimeType: string;
  language?: string; // 'auto' or BCP-47 e.g. 'en-US', 'ta-IN', 'hi-IN'
  enableDiarization: boolean;
  maxSpeakers?: number;
  transcriptHint?: string;
  durationSec: number;
}

export interface SttTranscribeResult {
  sttProvider: SttProviderKey;
  executionMode: 'live-provider' | 'local-model' | 'local-os-speech' | 'deterministic-fallback';
  detectedLanguage: string;
  fullText: string;
  segments: Array<Omit<TranscriptSegment, 'id' | 'fillerWords'>>;
  avgConfidence: number | null;
}

export interface SpeechRecognitionProvider {
  readonly providerKey: SttProviderKey;
  isConfigured(): boolean;
  getCapabilities(): SttProviderCapabilities;
  transcribe(req: SttTranscribeRequest): Promise<SttTranscribeResult>;
}
