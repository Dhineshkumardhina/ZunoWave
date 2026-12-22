import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  audioIntelligenceApi,
  type AudioTranscriptRecord,
  type LanguageCapability,
  type LanguageVariantRecord,
  type MediaAssetSummary,
  type VoiceCatalogEntry,
  type VoiceProviderInfo,
} from '../services/audioIntelligenceApi';
import { CreditCostPreview } from '../components/billing/CreditCostPreview';
import { Button, StatusBadge, Tabs } from '../components/ui';

const WAVE_BARS = [
  24, 48, 36, 72, 60, 40, 88, 66, 30, 52, 84, 92, 46, 62, 34, 78, 56, 42, 95, 70, 38, 64, 80, 50,
  28, 74, 86, 44, 58, 90, 60, 36, 68, 82, 48, 32, 76, 64, 40, 54,
];

type StudioTab = 'voice' | 'timeline' | 'speech' | 'multilingual';

interface LocalPreviewTrack {
  id: string;
  name: string;
  url: string;
  meta: string;
}

export const AudioStudioPage: React.FC = () => {
  const { activeWorkspaceUuid, projects, setRoute, pushToast } = useApp();
  const workspaceId = activeWorkspaceUuid;
  const [resolvedProjectId, setResolvedProjectId] = useState<string | null>(null);
  const rawProjectId = projects[0]?.id ?? null;
  const activeProjectId =
    (rawProjectId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawProjectId)
      ? rawProjectId
      : null) ?? resolvedProjectId;

  const fileRef = useRef<HTMLInputElement>(null);
  const audioPlayerRef = useRef<HTMLAudioElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const [activeTab, setActiveTab] = useState<StudioTab>('voice');
  const [loading, setLoading] = useState(false);

  // Local browser upload previews (with strict URL.revokeObjectURL cleanup)
  const [localPreviews, setLocalPreviews] = useState<LocalPreviewTrack[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetSummary[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [playbackUrl, setPlaybackUrl] = useState<string>('');

  // Tab 1: Voice Studio & TTS
  const [providers, setProviders] = useState<VoiceProviderInfo[]>([]);
  const [catalogVoices, setCatalogVoices] = useState<VoiceCatalogEntry[]>([]);
  const [voiceSearch, setVoiceSearch] = useState('');
  const [localeFilter, setLocaleFilter] = useState('all');
  const [selectedProviderKey, setSelectedProviderKey] =
    useState<VoiceProviderInfo['providerKey']>('local_tts');
  const [selectedVoiceId, setSelectedVoiceId] = useState('local-default-en');
  const [ttsLocale, setTtsLocale] = useState('en-US');
  const [ttsFormat, setTtsFormat] = useState<'WAV' | 'MP3'>('WAV');
  const [ttsSpeed, setTtsSpeed] = useState(1.0);
  const [ttsPitch, setTtsPitch] = useState(0);
  const [ttsEmotion, setTtsEmotion] = useState('neutral');
  const [useSsml, setUseSsml] = useState(false);
  const [voText, setVoText] = useState(
    'Most teams spend fourteen hours turning one product brief into a single video. ZunoWave keeps you in creative control.'
  );
  const [authorizePaidTts, setAuthorizePaidTts] = useState(false);
  const [generatingTts, setGeneratingTts] = useState(false);

  // Tab 2: Timeline & DSP
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceSolo, setVoiceSolo] = useState(false);
  const [musicMuted, setMusicMuted] = useState(false);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(15);
  const [splitAtSec, setSplitAtSec] = useState(5);
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [loudnessNorm, setLoudnessNorm] = useState(true);
  const [fadeInSec, setFadeInSec] = useState(0.25);
  const [fadeOutSec, setFadeOutSec] = useState(0.25);
  const [voiceVolume, setVoiceVolume] = useState(1.0);
  const [musicVolume, setMusicVolume] = useState(0.22);
  const [musicAssetId, setMusicAssetId] = useState('');
  const [targetVideoAssetId, setTargetVideoAssetId] = useState('');

  // Tab 3: Speech Intelligence
  const [sttProvider, setSttProvider] = useState<
    'local_stt' | 'google_cloud_stt' | 'openai_stt' | 'faster_whisper' | 'deterministic_fallback'
  >('local_stt');
  const [sttLanguage, setSttLanguage] = useState('en-US');
  const [transcript, setTranscript] = useState<AudioTranscriptRecord | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [exportedSubtitleText, setExportedSubtitleText] = useState('');

  // Tab 4: Multilingual Dubbing
  const [languages, setLanguages] = useState<LanguageCapability[]>([]);
  const [variants, setVariants] = useState<LanguageVariantRecord[]>([]);
  const [sourceLang, setSourceLang] = useState('en-US');
  const [targetLang, setTargetLang] = useState('ta-IN');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [dubAuthorizePaid, setDubAuthorizePaid] = useState(false);
  const [nativeReviewed, setNativeReviewed] = useState(false);
  const [dubbingBusy, setDubbingBusy] = useState(false);

  // Revoke object URLs on unmount
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const refreshWorkspaceAudioData = useCallback(async (showSpinner = true) => {
    if (!workspaceId) return;
    if (showSpinner) setLoading(true);
    try {
      const [provRes, catRes, mediaRes, langRes] = await Promise.all([
        audioIntelligenceApi.listVoiceProviders(workspaceId),
        audioIntelligenceApi.listVoiceCatalog(workspaceId),
        audioIntelligenceApi.listMediaAssets(workspaceId),
        audioIntelligenceApi.listLanguages(workspaceId),
      ]);
      setProviders(provRes.providers);
      setCatalogVoices(catRes.voices);
      setMediaAssets(mediaRes.assets);
      setLanguages(langRes.languages);

      const firstAudio = mediaRes.assets.find((a) =>
        ['WAV', 'MP3', 'AAC'].includes(a.mediaType)
      );
      if (firstAudio && !selectedAssetId) setSelectedAssetId(firstAudio.id);
      const firstVideo = mediaRes.assets.find((a) =>
        ['MP4', 'MOV', 'WEBM'].includes(a.mediaType)
      );
      if (firstVideo && !targetVideoAssetId) setTargetVideoAssetId(firstVideo.id);

      let projectIdToUse = activeProjectId;
      if (!projectIdToUse) {
        const projRes = await fetch(`/api/v1/workspaces/${workspaceId}/projects?limit=1`, {
          credentials: 'include',
        });
        if (projRes.ok) {
          const projData = (await projRes.json()) as { projects?: Array<{ id: string }> };
          projectIdToUse = projData.projects?.[0]?.id ?? null;
          if (projectIdToUse) setResolvedProjectId(projectIdToUse);
        }
      }

      if (projectIdToUse) {
        const varRes = await audioIntelligenceApi.listProjectVariants(
          workspaceId,
          projectIdToUse
        );
        setVariants(varRes.variants);
        if (varRes.variants[0] && !selectedVariantId) {
          setSelectedVariantId(varRes.variants[0].id);
        }
      }
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to load Audio Studio data.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [workspaceId, activeProjectId, selectedAssetId, targetVideoAssetId, selectedVariantId, pushToast]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) void refreshWorkspaceAudioData(false);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refreshWorkspaceAudioData]);

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.add(url);
    const item: LocalPreviewTrack = {
      id: `local-${Date.now()}`,
      name: file.name,
      url,
      meta: `${(file.size / (1024 * 1024)).toFixed(2)} MB • Local browser preview`,
    };
    setLocalPreviews((prev) => {
      const existing = prev.find((f) => f.name === file.name && f.url);
      if (existing?.url) {
        URL.revokeObjectURL(existing.url);
        objectUrlsRef.current.delete(existing.url);
        return [item, ...prev.filter((f) => f.id !== existing.id)];
      }
      return [item, ...prev];
    });
    setPlaybackUrl(url);
    pushToast(`Loaded "${file.name}" for local audio preview`, 'success');
    e.target.value = '';
  };

  const activeProvider = useMemo(
    () => providers.find((p) => p.providerKey === selectedProviderKey),
    [providers, selectedProviderKey]
  );

  const estimatedTtsCostUsd = useMemo(() => {
    if (!activeProvider || !activeProvider.isPaid) return 0;
    return Number(((voText.length / 1000) * activeProvider.costPer1kCharsUsd).toFixed(4));
  }, [activeProvider, voText.length]);

  const filteredVoices = useMemo(() => {
    return catalogVoices.filter((v) => {
      if (localeFilter !== 'all' && v.locale !== localeFilter) return false;
      if (
        voiceSearch.trim() &&
        !`${v.displayName} ${v.locale} ${v.styleTag}`
          .toLowerCase()
          .includes(voiceSearch.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [catalogVoices, localeFilter, voiceSearch]);

  const audioAssets = useMemo(
    () => mediaAssets.filter((a) => ['WAV', 'MP3', 'AAC'].includes(a.mediaType)),
    [mediaAssets]
  );
  const videoAssets = useMemo(
    () => mediaAssets.filter((a) => ['MP4', 'MOV', 'WEBM'].includes(a.mediaType)),
    [mediaAssets]
  );

  const loadPlaybackForAsset = async (assetId: string) => {
    if (!workspaceId || !assetId) return;
    try {
      const { downloadUrl } = await audioIntelligenceApi.getSignedDownloadUrl(workspaceId, assetId);
      setPlaybackUrl(downloadUrl);
      setSelectedAssetId(assetId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to load audio URL.', 'error');
    }
  };

  const handleGenerateVoiceover = async () => {
    if (!workspaceId) return;
    if (activeProvider?.isPaid && !authorizePaidTts) {
      pushToast('Please confirm paid generation cost authorization first.', 'error');
      return;
    }
    setGeneratingTts(true);
    try {
      const res = await audioIntelligenceApi.createAndExecuteVoiceover(workspaceId, {
        projectId: activeProjectId,
        providerKey: selectedProviderKey,
        providerVoiceId: selectedVoiceId,
        locale: ttsLocale,
        outputFormat: ttsFormat,
        text: voText,
        speed: ttsSpeed,
        pitch: ttsPitch,
        emotion: ttsEmotion,
        useSsml,
        authorizeCost: authorizePaidTts,
        executeImmediately: true,
      });
      pushToast(`Generated voiceover (${res.job.executionMode})`, 'success');
      if (res.asset) {
        await refreshWorkspaceAudioData();
        await loadPlaybackForAsset(res.asset.id);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Voice generation failed.', 'error');
    } finally {
      setGeneratingTts(false);
    }
  };

  const handleEnhanceAndMix = async () => {
    if (!workspaceId || !selectedAssetId) return;
    try {
      const res = await audioIntelligenceApi.enhanceAudio(workspaceId, {
        assetId: selectedAssetId,
        musicAssetId: musicAssetId || null,
        noiseReduction,
        loudnessNormalization: loudnessNorm,
        fadeInSec,
        fadeOutSec,
        voiceVolume: voiceMuted ? 0 : voiceVolume,
        musicVolume: musicMuted || voiceSolo ? 0 : musicVolume,
      });
      pushToast(`Enhanced & mixed audio saved as "${res.asset.originalName}"`, 'success');
      await refreshWorkspaceAudioData();
      await loadPlaybackForAsset(res.asset.id);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Audio enhancement failed.', 'error');
    }
  };

  const handleSyncToVideo = async () => {
    if (!workspaceId || !targetVideoAssetId || !selectedAssetId) {
      pushToast('Select both a workspace video asset and audio track.', 'error');
      return;
    }
    try {
      const res = await audioIntelligenceApi.syncVoiceoverToVideo(workspaceId, {
        videoAssetId: targetVideoAssetId,
        voiceoverAssetId: selectedAssetId,
      });
      pushToast(`Voiceover synced to video "${res.asset.originalName}"`, 'success');
      await refreshWorkspaceAudioData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Video sync failed.', 'error');
    }
  };

  const handleTranscribe = async () => {
    if (!workspaceId || !selectedAssetId) return;
    setTranscribing(true);
    try {
      const res = await audioIntelligenceApi.transcribeAsset(workspaceId, {
        mediaAssetId: selectedAssetId,
        providerKey: sttProvider,
        language: sttLanguage,
        enableDiarization: true,
        allowFallback: true,
      });
      setTranscript(res.transcript);
      pushToast(`Transcribed via ${res.transcript.sttProvider} (${res.transcript.executionMode})`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Transcription failed.', 'error');
    } finally {
      setTranscribing(false);
    }
  };

  const handleExportTranscript = async (fmt: 'SRT' | 'VTT' | 'JSON' | 'TXT') => {
    if (!workspaceId || !transcript) return;
    try {
      const res = await audioIntelligenceApi.exportTranscript(workspaceId, transcript.id, fmt);
      setExportedSubtitleText(res.content);
      pushToast(`Exported ${fmt} transcript`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  };

  const handleTranslateVariant = async () => {
    if (!workspaceId || !activeProjectId) {
      pushToast('Open or create a workspace project first.', 'error');
      return;
    }
    try {
      const res = await audioIntelligenceApi.translateVariant(workspaceId, {
        projectId: activeProjectId,
        sourceVideoAssetId: targetVideoAssetId || null,
        sourceTranscriptId: transcript?.id || null,
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
        sourceScript: voText,
      });
      pushToast(`Created ${targetLang} variant (${res.variant.translationExecMode})`, 'success');
      setSelectedVariantId(res.variant.id);
      await refreshWorkspaceAudioData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Translation failed.', 'error');
    }
  };

  const activeVariant = useMemo(
    () => variants.find((v) => v.id === selectedVariantId) ?? variants[0] ?? null,
    [variants, selectedVariantId]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">Audio & Voice Studio</h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            AI voice generation, FFmpeg audio mixing, speech transcription, and multilingual dubbing.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="audio/*"
            onChange={handleUpload}
            className="hidden"
          />
          <Button variant="outline" icon="upload_file" onClick={() => fileRef.current?.click()}>
            Upload Local Preview
          </Button>
          <Button icon="movie" onClick={() => setRoute('video')}>
            Open Video Studio
          </Button>
        </div>
      </div>

      {/* Real Audio Player & Waveform Bar */}
      <div className="rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <span className="text-[12px] font-semibold uppercase tracking-wider text-light-on-surface-variant">
              Active Audio Monitor
            </span>
            <p className="text-[13px] text-light-on-surface">
              {localPreviews[0]?.name ||
                mediaAssets.find((a) => a.id === selectedAssetId)?.originalName ||
                'No track selected yet — generate TTS or select a workspace asset'}
            </p>
          </div>
          {playbackUrl ? (
            <audio
              ref={audioPlayerRef}
              controls
              src={playbackUrl}
              className="h-9 max-w-full"
              aria-label="Audio Preview Player"
            />
          ) : (
            <StatusBadge label="Idle" tone="neutral" />
          )}
        </div>
        <div className="flex items-end gap-1 h-12 px-2 rounded-lg bg-light-surface-container-low overflow-hidden">
          {WAVE_BARS.map((h, idx) => (
            <div
              key={idx}
              className="flex-1 rounded-t bg-brand-primary/70 transition-all"
              style={{ height: `${h}%` }}
            />
          ))}
        </div>
      </div>

      <Tabs<StudioTab>
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { id: 'voice', label: 'Voice Studio & TTS' },
          { id: 'timeline', label: 'Timeline & Audio Mix' },
          { id: 'speech', label: 'Speech & Subtitles' },
          { id: 'multilingual', label: 'Multilingual Dubbing' },
        ]}
      />

      {loading && (
        <p className="text-[12.5px] text-light-on-surface-variant">
          Syncing workspace audio capabilities and assets...
        </p>
      )}

      {/* TAB 1: VOICE STUDIO & TTS */}
      {activeTab === 'voice' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-4 space-y-3">
              <h2 className="font-headline text-[16px] text-light-on-surface">
                Provider Availability & Voice Library
              </h2>
              <div className="space-y-2">
                {providers.map((p) => (
                  <button
                    key={p.providerKey}
                    type="button"
                    onClick={() => setSelectedProviderKey(p.providerKey)}
                    className={`w-full text-left px-3 py-2 rounded-lg border text-[12.5px] flex items-center justify-between ${
                      selectedProviderKey === p.providerKey
                        ? 'border-brand-primary bg-brand-primary/5'
                        : 'border-light-outline-variant'
                    }`}
                  >
                    <div>
                      <div className="font-medium text-light-on-surface">{p.displayName}</div>
                      <div className="text-[11px] text-light-on-surface-variant">
                        {p.providerKey === 'mock'
                          ? 'Development Mock (Non-Speech Test Tone)'
                          : p.isPaid
                            ? `$${p.costPer1kCharsUsd.toFixed(2)} / 1K chars`
                            : 'Free local synthesis'}
                      </div>
                    </div>
                    <StatusBadge
                      label={p.configured ? 'Ready' : 'Unconfigured'}
                      tone={p.configured ? 'success' : 'warning'}
                    />
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2">
                <input
                  type="text"
                  value={voiceSearch}
                  onChange={(e) => setVoiceSearch(e.target.value)}
                  placeholder="Search voices..."
                  aria-label="Search voices"
                  className="px-3 py-1.5 rounded-lg border border-light-outline-variant text-[12.5px] bg-light-surface"
                />
                <select
                  value={localeFilter}
                  onChange={(e) => setLocaleFilter(e.target.value)}
                  aria-label="Filter voice locale"
                  className="px-3 py-1.5 rounded-lg border border-light-outline-variant text-[12.5px] bg-light-surface"
                >
                  <option value="all">All Languages</option>
                  <option value="en-US">English (US)</option>
                  <option value="en-IN">English (India)</option>
                  <option value="ta-IN">Tamil (ta-IN)</option>
                  <option value="hi-IN">Hindi (hi-IN)</option>
                  <option value="te-IN">Telugu (te-IN)</option>
                  <option value="ml-IN">Malayalam (ml-IN)</option>
                  <option value="kn-IN">Kannada (kn-IN)</option>
                </select>
              </div>

              <div className="max-h-56 overflow-y-auto space-y-1.5">
                {filteredVoices.map((v) => {
                  const provReady =
                    providers.find((p) => p.providerKey === v.providerKey)?.configured ?? false;
                  return (
                    <button
                      key={`${v.providerKey}-${v.providerVoiceId}`}
                      type="button"
                      disabled={!provReady}
                      onClick={() => {
                        setSelectedProviderKey(v.providerKey);
                        setSelectedVoiceId(v.providerVoiceId);
                        setTtsLocale(v.locale);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg border text-[12px] flex items-center justify-between ${
                        !provReady
                          ? 'opacity-50 cursor-not-allowed border-light-outline-variant'
                          : selectedVoiceId === v.providerVoiceId
                            ? 'border-brand-primary bg-brand-primary/5'
                            : 'border-light-outline-variant hover:bg-light-surface-container-low'
                      }`}
                    >
                      <div>
                        <div className="font-medium text-light-on-surface">{v.displayName}</div>
                        <div className="text-[11px] text-light-on-surface-variant">
                          {v.locale} • {v.styleTag}
                        </div>
                      </div>
                      <StatusBadge
                        label={provReady ? 'Operational' : 'Key Required'}
                        tone={provReady ? 'info' : 'neutral'}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-[16px] text-light-on-surface">
                Text-to-Speech & Voiceover Editor
              </h2>
              <span className="text-[12px] text-light-on-surface-variant">
                Est. Cost: <strong>${estimatedTtsCostUsd.toFixed(4)}</strong> ({voText.length} chars)
              </span>
            </div>

            <textarea
              rows={5}
              value={voText}
              onChange={(e) => setVoText(e.target.value)}
              aria-label="Text-to-speech script"
              className="w-full rounded-lg border border-light-outline-variant p-3 text-[13px] bg-light-surface"
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
              <label className="space-y-1">
                <span>Format</span>
                <select
                  value={ttsFormat}
                  onChange={(e) => setTtsFormat(e.target.value as 'WAV' | 'MP3')}
                  className="w-full px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface"
                >
                  <option value="WAV">WAV (44.1kHz)</option>
                  <option value="MP3">MP3 (128kbps)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span>Speed ({ttsSpeed.toFixed(2)}x)</span>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.05}
                  value={ttsSpeed}
                  onChange={(e) => setTtsSpeed(Number(e.target.value))}
                  className="w-full"
                />
              </label>
              <label className="space-y-1">
                <span>Pitch ({ttsPitch})</span>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={1}
                  value={ttsPitch}
                  onChange={(e) => setTtsPitch(Number(e.target.value))}
                  className="w-full"
                />
              </label>
              <label className="space-y-1">
                <span>Emotion</span>
                <select
                  value={ttsEmotion}
                  onChange={(e) => setTtsEmotion(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface"
                >
                  <option value="neutral">Neutral</option>
                  <option value="expressive">Expressive</option>
                  <option value="calm">Calm</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-light-outline-variant">
              <div className="flex items-center gap-4 text-[12px]">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={useSsml}
                    onChange={(e) => setUseSsml(e.target.checked)}
                  />
                  Enable SSML
                </label>
                {activeProvider?.isPaid && (
                  <label className="flex items-center gap-1.5 text-amber-700 font-medium">
                    <input
                      type="checkbox"
                      checked={authorizePaidTts}
                      onChange={(e) => setAuthorizePaidTts(e.target.checked)}
                    />
                    Authorize Paid Cost (${estimatedTtsCostUsd.toFixed(4)})
                  </label>
                )}
              </div>
              <Button
                icon="graphic_eq"
                disabled={generatingTts || !activeProvider?.configured}
                onClick={handleGenerateVoiceover}
              >
                {generatingTts ? 'Synthesizing...' : 'Generate Voiceover'}
              </Button>
            </div>
            <CreditCostPreview
              workspaceId={activeWorkspaceUuid}
              operationLabel="Voiceover Synthesis"
              estimatedCredits={Math.max(10, Math.ceil(voText.length / 100) * 10)}
              providerName={selectedProviderKey}
            />
          </div>
        </div>
      )}

      {/* TAB 2: TIMELINE & AUDIO MIX */}
      {activeTab === 'timeline' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-4 space-y-3">
            <h2 className="font-headline text-[16px] text-light-on-surface">Workspace Audio Assets</h2>
            {audioAssets.length === 0 ? (
              <p className="text-[12.5px] text-light-on-surface-variant">
                No workspace audio assets yet. Generate a voiceover in Voice Studio or upload audio in Asset Library.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {audioAssets.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => void loadPlaybackForAsset(a.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg border text-[12px] flex items-center justify-between ${
                      selectedAssetId === a.id
                        ? 'border-brand-primary bg-brand-primary/5'
                        : 'border-light-outline-variant'
                    }`}
                  >
                    <div>
                      <div className="font-medium text-light-on-surface">{a.originalName}</div>
                      <div className="text-[11px] text-light-on-surface-variant">
                        {a.mediaType} • {a.durationSec ? `${a.durationSec}s` : 'ready'}
                      </div>
                    </div>
                    <StatusBadge label="Play" tone="info" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-[16px] text-light-on-surface">
                Audio Timeline, Ducking & FFmpeg DSP
              </h2>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={voiceMuted ? 'primary' : 'outline'}
                  onClick={() => setVoiceMuted((v) => !v)}
                >
                  {voiceMuted ? 'Unmute Voice' : 'Mute Voice'}
                </Button>
                <Button
                  size="sm"
                  variant={voiceSolo ? 'primary' : 'outline'}
                  onClick={() => setVoiceSolo((v) => !v)}
                >
                  {voiceSolo ? 'Solo On' : 'Solo Voice'}
                </Button>
                <Button
                  size="sm"
                  variant={musicMuted ? 'primary' : 'outline'}
                  onClick={() => setMusicMuted((v) => !v)}
                >
                  {musicMuted ? 'Unmute Music' : 'Mute Music'}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 text-[12px]">
              <label className="space-y-1">
                <span>Trim Start (s)</span>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={trimStartSec}
                  onChange={(e) => setTrimStartSec(Number(e.target.value))}
                  className="w-full px-2 py-1 rounded border border-light-outline-variant bg-light-surface"
                />
              </label>
              <label className="space-y-1">
                <span>Split Marker (s)</span>
                <input
                  type="number"
                  min={0.5}
                  step={0.1}
                  value={splitAtSec}
                  onChange={(e) => setSplitAtSec(Number(e.target.value))}
                  className="w-full px-2 py-1 rounded border border-light-outline-variant bg-light-surface"
                />
              </label>
              <label className="space-y-1">
                <span>Trim End (s)</span>
                <input
                  type="number"
                  min={0.5}
                  step={0.1}
                  value={trimEndSec}
                  onChange={(e) => setTrimEndSec(Number(e.target.value))}
                  className="w-full px-2 py-1 rounded border border-light-outline-variant bg-light-surface"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
              <label className="space-y-1">
                <span>Voice Vol ({voiceVolume.toFixed(2)})</span>
                <input
                  type="range"
                  min={0.1}
                  max={2}
                  step={0.05}
                  value={voiceVolume}
                  onChange={(e) => setVoiceVolume(Number(e.target.value))}
                  className="w-full"
                />
              </label>
              <label className="space-y-1">
                <span>Music Duck ({musicVolume.toFixed(2)})</span>
                <input
                  type="range"
                  min={0.05}
                  max={0.8}
                  step={0.05}
                  value={musicVolume}
                  onChange={(e) => setMusicVolume(Number(e.target.value))}
                  className="w-full"
                />
              </label>
              <label className="space-y-1">
                <span>Fade In (s)</span>
                <input
                  type="number"
                  min={0}
                  max={5}
                  step={0.05}
                  value={fadeInSec}
                  onChange={(e) => setFadeInSec(Number(e.target.value))}
                  className="w-full px-2 py-1 rounded border border-light-outline-variant bg-light-surface"
                />
              </label>
              <label className="space-y-1">
                <span>Fade Out (s)</span>
                <input
                  type="number"
                  min={0}
                  max={5}
                  step={0.05}
                  value={fadeOutSec}
                  onChange={(e) => setFadeOutSec(Number(e.target.value))}
                  className="w-full px-2 py-1 rounded border border-light-outline-variant bg-light-surface"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[12px]">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={noiseReduction}
                  onChange={(e) => setNoiseReduction(e.target.checked)}
                />
                FFmpeg Noise Reduction (afftdn)
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={loudnessNorm}
                  onChange={(e) => setLoudnessNorm(e.target.checked)}
                />
                Loudness Normalization (-14 LUFS)
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
              <label className="space-y-1">
                <span>Background Music Bed</span>
                <select
                  value={musicAssetId}
                  onChange={(e) => setMusicAssetId(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface"
                >
                  <option value="">None (Voice Only)</option>
                  {audioAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.originalName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span>Target Video for Voiceover Replacement</span>
                <select
                  value={targetVideoAssetId}
                  onChange={(e) => setTargetVideoAssetId(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface"
                >
                  <option value="">Select Video Asset...</option>
                  {videoAssets.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.originalName}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-light-outline-variant">
              <Button variant="outline" icon="tune" onClick={handleEnhanceAndMix}>
                Render Enhanced Audio
              </Button>
              <Button icon="sync" onClick={handleSyncToVideo}>
                Replace Video Voiceover
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SPEECH INTELLIGENCE & SUBTITLES */}
      {activeTab === 'speech' && (
        <div className="rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-headline text-[16px] text-light-on-surface">
                Speech Transcription, Silence/Filler Detection & Subtitles
              </h2>
              <p className="text-[12px] text-light-on-surface-variant">
                Click any timestamp to seek the audio monitor, edit text, or export SRT/VTT/JSON/TXT.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={sttProvider}
                onChange={(e) => setSttProvider(e.target.value as typeof sttProvider)}
                className="px-2.5 py-1.5 rounded border border-light-outline-variant text-[12px] bg-light-surface"
              >
                <option value="local_stt">Local OS Speech (en-US)</option>
                <option value="google_cloud_stt">Google Cloud STT (Chirp)</option>
                <option value="openai_stt">OpenAI Whisper</option>
                <option value="faster_whisper">faster-whisper (Local)</option>
                <option value="deterministic_fallback">Deterministic Fallback</option>
              </select>
              <select
                value={sttLanguage}
                onChange={(e) => setSttLanguage(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-light-outline-variant text-[12px] bg-light-surface"
              >
                <option value="en-US">en-US</option>
                <option value="en-IN">en-IN</option>
                <option value="ta-IN">ta-IN</option>
                <option value="hi-IN">hi-IN</option>
              </select>
              <Button icon="subtitles" disabled={transcribing || !selectedAssetId} onClick={handleTranscribe}>
                {transcribing ? 'Transcribing...' : 'Transcribe Selected Asset'}
              </Button>
            </div>
          </div>

          {transcript ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-[12px]">
                <StatusBadge label={`${transcript.sttProvider} (${transcript.executionMode})`} tone="info" />
                <span>Detected: {transcript.detectedLanguage || transcript.language}</span>
                <span>Silences Detected: {transcript.silencesJson.length}</span>
                <div className="ml-auto flex gap-1.5">
                  {(['SRT', 'VTT', 'JSON', 'TXT'] as const).map((fmt) => (
                    <Button
                      key={fmt}
                      size="sm"
                      variant="outline"
                      onClick={() => void handleExportTranscript(fmt)}
                    >
                      Export {fmt}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto">
                {transcript.segmentsJson.map((seg) => (
                  <div
                    key={seg.id}
                    className="p-2.5 rounded-lg border border-light-outline-variant flex flex-col sm:flex-row sm:items-center gap-2 text-[12.5px]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (audioPlayerRef.current) {
                          audioPlayerRef.current.currentTime = seg.startSec;
                        }
                      }}
                      className="px-2 py-1 rounded bg-light-surface-container text-[11px] font-mono shrink-0"
                    >
                      {seg.startSec.toFixed(2)}s - {seg.endSec.toFixed(2)}s
                    </button>
                    <span className="font-semibold text-brand-primary shrink-0">
                      {seg.speakerLabel}
                    </span>
                    <input
                      type="text"
                      defaultValue={seg.text}
                      onBlur={(e) => {
                        if (workspaceId && e.target.value !== seg.text) {
                          void audioIntelligenceApi.updateTranscript(workspaceId, transcript.id, [
                            { id: seg.id, text: e.target.value },
                          ]);
                        }
                      }}
                      className="flex-1 px-2 py-1 rounded border border-light-outline-variant bg-light-surface"
                    />
                    {seg.fillerWords.length > 0 && (
                      <StatusBadge
                        label={`${seg.fillerWords.length} filler(s)`}
                        tone="warning"
                      />
                    )}
                  </div>
                ))}
              </div>

              {exportedSubtitleText && (
                <pre className="p-3 rounded-lg bg-light-surface-container-low text-[11.5px] overflow-x-auto max-h-40">
                  {exportedSubtitleText}
                </pre>
              )}
            </div>
          ) : (
            <p className="text-[12.5px] text-light-on-surface-variant">
              Select an audio asset in Timeline & Mix or Voice Studio, then click Transcribe Selected Asset.
            </p>
          )}
        </div>
      )}

      {/* TAB 4: MULTILINGUAL DUBBING */}
      {activeTab === 'multilingual' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-4 space-y-3">
            <h2 className="font-headline text-[16px] text-light-on-surface">
              Create Language Variant
            </h2>
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              <label className="space-y-1">
                <span>Source Language</span>
                <select
                  value={sourceLang}
                  onChange={(e) => setSourceLang(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface"
                >
                  <option value="en-US">English (US)</option>
                  <option value="en-IN">English (India)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span>Target Language</span>
                <select
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-light-outline-variant bg-light-surface"
                >
                  {languages
                    .filter((l) => l.enabledByCatalog)
                    .map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <Button className="w-full" icon="translate" onClick={handleTranslateVariant}>
              Translate & Create Variant
            </Button>

            <div className="pt-2 border-t border-light-outline-variant space-y-2">
              <h3 className="text-[12.5px] font-semibold text-light-on-surface">
                Project Language Variants ({variants.length})
              </h3>
              {variants.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVariantId(v.id)}
                  className={`w-full text-left px-3 py-2 rounded-lg border text-[12px] flex items-center justify-between ${
                    activeVariant?.id === v.id
                      ? 'border-brand-primary bg-brand-primary/5'
                      : 'border-light-outline-variant'
                  }`}
                >
                  <div>
                    <div className="font-medium text-light-on-surface">{v.languageCode}</div>
                    <div className="text-[11px] text-light-on-surface-variant">
                      Translation: {v.translationStatus} • Approval: {v.approvalStatus}
                    </div>
                  </div>
                  <StatusBadge
                    label={v.approvalStatus}
                    tone={v.approvalStatus === 'APPROVED' ? 'success' : 'neutral'}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant p-5 space-y-4">
            {activeVariant ? (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="font-headline text-[16px] text-light-on-surface">
                    Variant: {activeVariant.languageCode}
                  </h2>
                  <StatusBadge
                    label={activeVariant.translationExecMode}
                    tone={activeVariant.translationExecMode === 'live-provider' ? 'success' : 'info'}
                  />
                </div>
                <textarea
                  rows={4}
                  value={activeVariant.localizedScript}
                  onChange={(e) => {
                    const next = e.target.value;
                    setVariants((prev) =>
                      prev.map((v) =>
                        v.id === activeVariant.id ? { ...v, localizedScript: next } : v
                      )
                    );
                  }}
                  className="w-full rounded-lg border border-light-outline-variant p-3 text-[12.5px] bg-light-surface"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      if (!workspaceId) return;
                      await audioIntelligenceApi.editVariantTranslation(
                        workspaceId,
                        activeVariant.id,
                        activeVariant.localizedScript
                      );
                      pushToast('Saved translation edits', 'success');
                      await refreshWorkspaceAudioData();
                    }}
                  >
                    Save Translation
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      if (!workspaceId) return;
                      await audioIntelligenceApi.approveVariantTranslation(
                        workspaceId,
                        activeVariant.id
                      );
                      pushToast('Translation approved for dubbing', 'success');
                      await refreshWorkspaceAudioData();
                    }}
                  >
                    Approve Translation
                  </Button>
                </div>

                <div className="pt-3 border-t border-light-outline-variant space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={dubAuthorizePaid}
                        onChange={(e) => setDubAuthorizePaid(e.target.checked)}
                      />
                      Authorize Paid Dubbing Cost (if cloud provider selected)
                    </label>
                    <Button
                      icon="record_voice_over"
                      disabled={dubbingBusy || activeVariant.translationStatus !== 'APPROVED'}
                      onClick={async () => {
                        if (!workspaceId) return;
                        setDubbingBusy(true);
                        try {
                          const res = await audioIntelligenceApi.dubVariant(
                            workspaceId,
                            activeVariant.id,
                            {
                              providerKey: selectedProviderKey,
                              defaultVoiceId: selectedVoiceId,
                              backgroundMusicAssetId: musicAssetId || null,
                              authorizeCost: dubAuthorizePaid,
                              allowFallback: true,
                              renderVideo: Boolean(targetVideoAssetId),
                            }
                          );
                          pushToast('Dubbing & quality assessment completed', 'success');
                          if (res.variant.generatedAudioAssetId) {
                            await loadPlaybackForAsset(res.variant.generatedAudioAssetId);
                          }
                          await refreshWorkspaceAudioData();
                        } catch (err) {
                          pushToast(
                            err instanceof Error ? err.message : 'Dubbing failed.',
                            'error'
                          );
                        } finally {
                          setDubbingBusy(false);
                        }
                      }}
                    >
                      {dubbingBusy ? 'Dubbing...' : 'Generate Dubbed Audio & Video'}
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-light-outline-variant text-[12px]">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={nativeReviewed}
                        onChange={(e) => setNativeReviewed(e.target.checked)}
                      />
                      Native-speaker review completed
                    </label>
                    <Button
                      size="sm"
                      onClick={async () => {
                        if (!workspaceId) return;
                        try {
                          await audioIntelligenceApi.approveFinalVariant(
                            workspaceId,
                            activeVariant.id,
                            'APPROVED',
                            nativeReviewed
                          );
                          pushToast(`Approved ${activeVariant.languageCode} variant`, 'success');
                          await refreshWorkspaceAudioData();
                        } catch (err) {
                          pushToast(
                            err instanceof Error ? err.message : 'Approval failed.',
                            'error'
                          );
                        }
                      }}
                    >
                      Approve Language Variant
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-[12.5px] text-light-on-surface-variant">
                Translate or select a language variant to edit, dub, preview, and approve.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
