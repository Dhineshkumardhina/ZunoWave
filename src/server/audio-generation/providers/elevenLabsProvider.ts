import { HttpError } from '../../http/errors.ts';
import {
  BASE_PROVIDER_CAPABILITIES,
  CURATED_VOICE_CATALOG,
} from '../models/voiceCatalog.ts';
import type {
  CloneVoiceRequest,
  CloneVoiceResult,
  SpeechSynthesisProvider,
  SynthesizeSegmentRequest,
  SynthesizeSegmentResult,
  VoiceCatalogItem,
  VoiceProviderCapabilities,
} from './voiceProvider.ts';

const ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io/v1';

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status === 429 || res.status >= 500) {
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && !(err instanceof DOMException && err.name === 'AbortError')) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export class ElevenLabsVoiceProvider implements SpeechSynthesisProvider {
  readonly providerKey = 'elevenlabs' as const;

  private getApiKey(): string {
    return process.env.ELEVENLABS_API_KEY?.trim() || '';
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 10;
  }

  getCapabilities(): VoiceProviderCapabilities {
    return {
      ...BASE_PROVIDER_CAPABILITIES.elevenlabs,
      configured: this.isConfigured(),
    };
  }

  async listCatalogVoices(locale?: string): Promise<VoiceCatalogItem[]> {
    const curated = CURATED_VOICE_CATALOG.filter(
      (v) => v.providerKey === 'elevenlabs' && (!locale || v.locale === locale)
    );
    if (!this.isConfigured()) {
      return curated;
    }

    try {
      const res = await fetchWithRetry(
        `${ELEVENLABS_BASE_URL}/voices`,
        {
          headers: { 'xi-api-key': this.getApiKey() },
          signal: AbortSignal.timeout(10_000),
        },
        1
      );
      if (!res.ok) return curated;
      const body = (await res.json()) as {
        voices?: Array<{
          voice_id?: string;
          name?: string;
          category?: string;
          labels?: Record<string, string>;
        }>;
      };
      if (!Array.isArray(body.voices) || body.voices.length === 0) return curated;
      const remote: VoiceCatalogItem[] = body.voices
        .filter((v) => v.voice_id && v.name)
        .map((v) => ({
          providerKey: 'elevenlabs',
          providerVoiceId: v.voice_id!,
          displayName: v.name!,
          locale: v.labels?.language || 'en-US',
          gender:
            v.labels?.gender === 'female' || v.labels?.gender === 'male'
              ? v.labels.gender
              : 'neutral',
          styleTag: v.labels?.use_case || v.category || 'studio',
          isCloned: v.category === 'cloned',
          supportedModels: ['eleven_multilingual_v2', 'eleven_turbo_v2_5'],
        }));
      return locale ? remote.filter((v) => v.locale === locale) : remote;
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
        'ELEVENLABS_API_KEY is not configured on the backend.'
      );
    }
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(req.providerVoiceId)) {
      throw new HttpError(400, 'INVALID_VOICE_ID', 'Invalid ElevenLabs voice identifier.');
    }

    const outputFormatParam = req.outputFormat === 'WAV' ? 'pcm_44100' : 'mp3_44100_128';
    const stability = req.emotion === 'expressive' ? 0.35 : req.emotion === 'calm' ? 0.75 : 0.5;
    const speed = Math.min(1.2, Math.max(0.7, req.speed));

    const signal = req.signal
      ? AbortSignal.any([req.signal, AbortSignal.timeout(30_000)])
      : AbortSignal.timeout(30_000);

    const res = await fetchWithRetry(
      `${ELEVENLABS_BASE_URL}/text-to-speech/${encodeURIComponent(req.providerVoiceId)}?output_format=${outputFormatParam}`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: req.outputFormat === 'WAV' ? 'audio/wav' : 'audio/mpeg',
        },
        body: JSON.stringify({
          text: req.text,
          model_id: req.modelKey || 'eleven_multilingual_v2',
          voice_settings: {
            stability,
            similarity_boost: 0.75,
            speed,
          },
        }),
        signal,
      }
    );

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new HttpError(
        502,
        'PROVIDER_SYNTHESIS_FAILED',
        `ElevenLabs synthesis failed (${res.status}): ${detail.slice(0, 180)}`
      );
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 128) {
      throw new HttpError(502, 'INVALID_PROVIDER_AUDIO', 'Provider returned an empty audio payload.');
    }

    return {
      audioBuffer: buf,
      format: req.outputFormat,
      executionMode: 'live-provider',
      charactersUsed: req.text.length,
    };
  }

  async cloneVoice(req: CloneVoiceRequest): Promise<CloneVoiceResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new HttpError(
        503,
        'PROVIDER_NOT_CONFIGURED',
        'ELEVENLABS_API_KEY is not configured for voice cloning.'
      );
    }

    const form = new FormData();
    form.append('name', req.displayName);
    form.append('description', req.description);
    form.append(
      'files',
      new Blob([new Uint8Array(req.sampleAudioBuffer)], { type: req.sampleMimeType }),
      req.sampleFileName
    );

    const res = await fetchWithRetry(`${ELEVENLABS_BASE_URL}/voices/add`, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: form,
      signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new HttpError(
        502,
        'VOICE_CLONE_FAILED',
        `ElevenLabs voice cloning failed (${res.status}): ${detail.slice(0, 180)}`
      );
    }

    const data = (await res.json()) as { voice_id?: string };
    if (!data.voice_id) {
      throw new HttpError(502, 'INVALID_PROVIDER_RESPONSE', 'Missing voice_id from ElevenLabs.');
    }

    return {
      providerVoiceId: data.voice_id,
      executionMode: 'live-provider',
    };
  }

  async deleteClonedVoice(providerVoiceId: string): Promise<void> {
    const apiKey = this.getApiKey();
    if (!apiKey || !/^[a-zA-Z0-9_-]{4,80}$/.test(providerVoiceId)) return;
    await fetchWithRetry(
      `${ELEVENLABS_BASE_URL}/voices/${encodeURIComponent(providerVoiceId)}`,
      {
        method: 'DELETE',
        headers: { 'xi-api-key': apiKey },
        signal: AbortSignal.timeout(10_000),
      },
      1
    ).catch(() => undefined);
  }
}
