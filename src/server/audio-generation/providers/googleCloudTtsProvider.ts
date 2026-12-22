import { HttpError } from '../../http/errors.ts';
import {
  BASE_PROVIDER_CAPABILITIES,
  CURATED_VOICE_CATALOG,
} from '../models/voiceCatalog.ts';
import type {
  SpeechSynthesisProvider,
  SynthesizeSegmentRequest,
  SynthesizeSegmentResult,
  VoiceCatalogItem,
  VoiceProviderCapabilities,
} from './voiceProvider.ts';

const GOOGLE_TTS_BASE_URL = 'https://texttospeech.googleapis.com/v1';

export class GoogleCloudTtsProvider implements SpeechSynthesisProvider {
  readonly providerKey = 'google_cloud_tts' as const;

  private getApiKey(): string {
    return process.env.GOOGLE_CLOUD_TTS_KEY?.trim() || '';
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 10;
  }

  getCapabilities(): VoiceProviderCapabilities {
    return {
      ...BASE_PROVIDER_CAPABILITIES.google_cloud_tts,
      configured: this.isConfigured(),
    };
  }

  async listCatalogVoices(locale?: string): Promise<VoiceCatalogItem[]> {
    const curated = CURATED_VOICE_CATALOG.filter(
      (v) => v.providerKey === 'google_cloud_tts' && (!locale || v.locale === locale)
    );
    if (!this.isConfigured()) {
      return curated;
    }

    try {
      const url = new URL(`${GOOGLE_TTS_BASE_URL}/voices`);
      if (locale) url.searchParams.set('languageCode', locale);
      url.searchParams.set('key', this.getApiKey());

      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return curated;

      const body = (await res.json()) as {
        voices?: Array<{
          name?: string;
          languageCodes?: string[];
          ssmlGender?: string;
        }>;
      };
      if (!Array.isArray(body.voices) || body.voices.length === 0) return curated;

      return body.voices
        .filter((v) => v.name && v.languageCodes?.[0])
        .slice(0, 60)
        .map((v) => ({
          providerKey: 'google_cloud_tts',
          providerVoiceId: v.name!,
          displayName: v.name!,
          locale: v.languageCodes![0],
          gender:
            v.ssmlGender === 'FEMALE'
              ? 'female'
              : v.ssmlGender === 'MALE'
                ? 'male'
                : 'neutral',
          styleTag: v.name!.includes('Chirp3-HD') ? 'chirp-3-hd' : 'standard',
          isCloned: false,
          supportedModels: ['chirp-3-hd', 'neural2', 'wavenet'],
        }));
    } catch {
      return curated;
    }
  }

  async synthesizeSegment(req: SynthesizeSegmentRequest): Promise<SynthesizeSegmentResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new HttpError(
        503,
        'PROVIDER_NOT_CONFIGURED',
        'GOOGLE_CLOUD_TTS_KEY is not configured on the backend.'
      );
    }

    const signal = req.signal
      ? AbortSignal.any([req.signal, AbortSignal.timeout(30_000)])
      : AbortSignal.timeout(30_000);

    const payload = {
      input: req.isSsml ? { ssml: req.text } : { text: req.text },
      voice: {
        languageCode: req.locale,
        name: req.providerVoiceId,
      },
      audioConfig: {
        audioEncoding: req.outputFormat === 'WAV' ? 'LINEAR16' : 'MP3',
        speakingRate: Math.min(2.0, Math.max(0.5, req.speed)),
        pitch: Math.min(10.0, Math.max(-10.0, req.pitch)),
      },
    };

    const res = await fetch(
      `${GOOGLE_TTS_BASE_URL}/text:synthesize?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      }
    );

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new HttpError(
        502,
        'PROVIDER_SYNTHESIS_FAILED',
        `Google Cloud TTS failed (${res.status}): ${detail.slice(0, 180)}`
      );
    }

    const body = (await res.json()) as { audioContent?: string };
    if (!body.audioContent || typeof body.audioContent !== 'string') {
      throw new HttpError(
        502,
        'INVALID_PROVIDER_AUDIO',
        'Google Cloud TTS response missing audioContent.'
      );
    }

    const buf = Buffer.from(body.audioContent, 'base64');
    if (buf.byteLength < 128) {
      throw new HttpError(502, 'INVALID_PROVIDER_AUDIO', 'Synthesized audio payload too small.');
    }

    return {
      audioBuffer: buf,
      format: req.outputFormat,
      executionMode: 'live-provider',
      charactersUsed: req.text.length,
    };
  }
}
