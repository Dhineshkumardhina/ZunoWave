import { getJson, patchJson, postJson } from './apiClient';

export interface VoiceProviderInfo {
  providerKey: 'elevenlabs' | 'google_cloud_tts' | 'local_tts' | 'mock';
  displayName: string;
  configured: boolean;
  isPaid: boolean;
  supportsSsml: boolean;
  supportsSpeed: boolean;
  supportsPitch: boolean;
  supportsEmotion: boolean;
  supportsCloning: boolean;
  supportedFormats: ('MP3' | 'WAV')[];
  supportedLocales: string[];
  costPer1kCharsUsd: number;
}

export interface VoiceCatalogEntry {
  providerKey: VoiceProviderInfo['providerKey'];
  providerVoiceId: string;
  displayName: string;
  locale: string;
  gender: string;
  styleTag: string;
  isCloned: boolean;
  supportedModels: string[];
}

export interface MediaAssetSummary {
  id: string;
  originalName: string;
  mediaType: string;
  mimeType: string;
  byteSize: number;
  durationSec: number | null;
  sampleRate: number | null;
  channels: number | null;
  lifecycleStatus: string;
  metadataJson?: Record<string, unknown>;
}

export interface AudioGenJobResult {
  job: {
    id: string;
    status: string;
    executionMode: string;
    estimatedCostUsd: number;
    actualCostUsd: number;
    outputAssetId?: string | null;
    progressPct: number;
  };
  asset?: MediaAssetSummary;
}

export interface TranscriptSegmentItem {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  speakerLabel: string;
  text: string;
  confidence: number | null;
  fillerWords: Array<{ word: string; startSec: number; endSec: number; reason: string }>;
}

export interface AudioTranscriptRecord {
  id: string;
  mediaAssetId: string;
  language: string;
  detectedLanguage: string | null;
  sttProvider: string;
  executionMode: string;
  fullText: string;
  segmentsJson: TranscriptSegmentItem[];
  silencesJson: Array<{ startSec: number; endSec: number; durationSec: number }>;
  vadRegionsJson: Array<{ startSec: number; endSec: number; durationSec: number }>;
  wordCount: number;
  avgConfidence: number | null;
  processingMs: number;
}

export interface LanguageCapability {
  code: string;
  label: string;
  regionDefault: string;
  enabledByCatalog: boolean;
  hasConfiguredTtsProvider: boolean;
  availableTtsProviders: string[];
}

export interface LanguageVariantRecord {
  id: string;
  projectId: string;
  languageCode: string;
  regionPreference: string | null;
  localizedScript: string;
  translatedSegments: Array<{
    id: string;
    index: number;
    startSec: number;
    endSec: number;
    speakerLabel: string;
    sourceText: string;
    translatedText: string;
    culturalNotes?: string;
  }>;
  translationStatus: string;
  translationExecMode: string;
  generatedAudioAssetId: string | null;
  renderedVideoAssetId: string | null;
  subtitleSrt: string | null;
  subtitleVtt: string | null;
  estimatedCostUsd: number;
  actualCostUsd: number;
  costAuthorized: boolean;
  approvalStatus: string;
  nativeSpeakerReviewed: boolean;
  qualityReportJson: Record<string, unknown>;
}

export const audioIntelligenceApi = {
  listMediaAssets(workspaceId: string) {
    return getJson<{ assets: MediaAssetSummary[] }>(
      `/api/v1/workspaces/${workspaceId}/media`
    );
  },

  uploadMedia(workspaceId: string, filename: string, contentBase64: string) {
    return postJson<{ filename: string; contentBase64: string }, { asset: MediaAssetSummary }>(
      `/api/v1/workspaces/${workspaceId}/media/upload`,
      { filename, contentBase64 }
    );
  },

  getSignedDownloadUrl(workspaceId: string, assetId: string) {
    return getJson<{ downloadUrl: string; expiresAt: string }>(
      `/api/v1/workspaces/${workspaceId}/media/${assetId}/download-url`
    );
  },

  listVoiceProviders(workspaceId: string) {
    return getJson<{ providers: VoiceProviderInfo[]; supportedLocales: string[] }>(
      `/api/v1/workspaces/${workspaceId}/audio-generation/providers`
    );
  },

  listVoiceCatalog(workspaceId: string, locale?: string) {
    const qs = locale ? `?locale=${encodeURIComponent(locale)}` : '';
    return getJson<{ voices: VoiceCatalogEntry[] }>(
      `/api/v1/workspaces/${workspaceId}/audio-generation/voices/catalog${qs}`
    );
  },

  createAndExecuteVoiceover(
    workspaceId: string,
    payload: {
      projectId?: string | null;
      providerKey: VoiceProviderInfo['providerKey'];
      providerVoiceId: string;
      locale: string;
      outputFormat: 'WAV' | 'MP3';
      text: string;
      speed: number;
      pitch: number;
      emotion?: string;
      useSsml?: boolean;
      authorizeCost: boolean;
      executeImmediately: boolean;
    }
  ) {
    return postJson<typeof payload, AudioGenJobResult>(
      `/api/v1/workspaces/${workspaceId}/audio-generation/jobs`,
      payload
    );
  },

  enhanceAudio(
    workspaceId: string,
    payload: {
      assetId: string;
      musicAssetId?: string | null;
      noiseReduction: boolean;
      loudnessNormalization: boolean;
      fadeInSec: number;
      fadeOutSec: number;
      voiceVolume: number;
      musicVolume: number;
    }
  ) {
    return postJson<typeof payload, { asset: MediaAssetSummary }>(
      `/api/v1/workspaces/${workspaceId}/audio-subtitle/audio/enhance`,
      payload
    );
  },

  syncVoiceoverToVideo(
    workspaceId: string,
    payload: { videoAssetId: string; voiceoverAssetId: string }
  ) {
    return postJson<typeof payload, { asset: MediaAssetSummary }>(
      `/api/v1/workspaces/${workspaceId}/audio-generation/integrate-video`,
      payload
    );
  },

  transcribeAsset(
    workspaceId: string,
    payload: {
      mediaAssetId: string;
      providerKey: 'local_stt' | 'google_cloud_stt' | 'openai_stt' | 'faster_whisper' | 'deterministic_fallback';
      language: string;
      enableDiarization: boolean;
      allowFallback: boolean;
    }
  ) {
    return postJson<typeof payload, { transcript: AudioTranscriptRecord }>(
      `/api/v1/workspaces/${workspaceId}/speech-intelligence/transcribe`,
      payload
    );
  },

  updateTranscript(
    workspaceId: string,
    transcriptId: string,
    segments: Array<{ id: string; text: string; speakerLabel?: string }>
  ) {
    return patchJson<{ segments: typeof segments }, { transcript: AudioTranscriptRecord }>(
      `/api/v1/workspaces/${workspaceId}/speech-intelligence/transcripts/${transcriptId}`,
      { segments }
    );
  },

  exportTranscript(workspaceId: string, transcriptId: string, format: 'SRT' | 'VTT' | 'JSON' | 'TXT') {
    return getJson<{ format: string; content: string }>(
      `/api/v1/workspaces/${workspaceId}/speech-intelligence/transcripts/${transcriptId}/export?format=${format}`
    );
  },

  listLanguages(workspaceId: string) {
    return getJson<{ languages: LanguageCapability[] }>(
      `/api/v1/workspaces/${workspaceId}/multilingual/languages`
    );
  },

  listProjectVariants(workspaceId: string, projectId: string) {
    return getJson<{ variants: LanguageVariantRecord[] }>(
      `/api/v1/workspaces/${workspaceId}/multilingual/projects/${projectId}/variants`
    );
  },

  translateVariant(
    workspaceId: string,
    payload: {
      projectId: string;
      sourceVideoAssetId?: string | null;
      sourceTranscriptId?: string | null;
      sourceLanguage: string;
      targetLanguage: string;
      sourceScript?: string;
    }
  ) {
    return postJson<typeof payload, { variant: LanguageVariantRecord }>(
      `/api/v1/workspaces/${workspaceId}/multilingual/variants/translate`,
      payload
    );
  },

  editVariantTranslation(
    workspaceId: string,
    variantId: string,
    localizedScript: string
  ) {
    return patchJson<{ localizedScript: string }, { variant: LanguageVariantRecord }>(
      `/api/v1/workspaces/${workspaceId}/multilingual/variants/${variantId}/translation`,
      { localizedScript }
    );
  },

  approveVariantTranslation(workspaceId: string, variantId: string) {
    return postJson<Record<string, never>, { variant: LanguageVariantRecord }>(
      `/api/v1/workspaces/${workspaceId}/multilingual/variants/${variantId}/approve-translation`,
      {}
    );
  },

  dubVariant(
    workspaceId: string,
    variantId: string,
    payload: {
      providerKey: VoiceProviderInfo['providerKey'];
      defaultVoiceId: string;
      backgroundMusicAssetId?: string | null;
      authorizeCost: boolean;
      allowFallback: boolean;
      renderVideo: boolean;
    }
  ) {
    return postJson<typeof payload, { variant: LanguageVariantRecord; qualityReport: Record<string, unknown> }>(
      `/api/v1/workspaces/${workspaceId}/multilingual/variants/${variantId}/dub`,
      payload
    );
  },

  approveFinalVariant(
    workspaceId: string,
    variantId: string,
    decision: 'APPROVED' | 'REJECTED',
    nativeSpeakerReviewed: boolean
  ) {
    return postJson<
      { decision: 'APPROVED' | 'REJECTED'; nativeSpeakerReviewed: boolean },
      { variant: LanguageVariantRecord }
    >(
      `/api/v1/workspaces/${workspaceId}/multilingual/variants/${variantId}/approve-final`,
      { decision, nativeSpeakerReviewed }
    );
  },
};
