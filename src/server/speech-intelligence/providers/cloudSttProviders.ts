import { HttpError } from '../../http/errors.ts';
import type {
  SpeechRecognitionProvider,
  SttProviderCapabilities,
  SttTranscribeRequest,
  SttTranscribeResult,
  WordTimestamp,
} from './sttProvider.ts';

const SUPPORTED_INDIC_AND_EN = [
  'en-US',
  'en-IN',
  'ta-IN',
  'hi-IN',
  'te-IN',
  'ml-IN',
  'kn-IN',
];

export class GoogleCloudSttProvider implements SpeechRecognitionProvider {
  readonly providerKey = 'google_cloud_stt' as const;

  private getApiKey(): string {
    return process.env.GOOGLE_CLOUD_STT_KEY?.trim() || '';
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 10;
  }

  getCapabilities(): SttProviderCapabilities {
    return {
      providerKey: this.providerKey,
      displayName: 'Google Cloud Speech-to-Text (Chirp / Standard)',
      configured: this.isConfigured(),
      supportsWordTimestamps: true,
      supportsDiarization: true,
      supportsAutoLanguageDetection: true,
      supportedLanguages: SUPPORTED_INDIC_AND_EN,
      executionType: 'cloud',
    };
  }

  async transcribe(req: SttTranscribeRequest): Promise<SttTranscribeResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new HttpError(
        503,
        'PROVIDER_NOT_CONFIGURED',
        'GOOGLE_CLOUD_STT_KEY is not configured.'
      );
    }

    const languageCode = req.language && req.language !== 'auto' ? req.language : 'en-US';
    const res = await fetch(
      `https://speech.googleapis.com/v1/speech:recognize?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: {
            languageCode,
            alternativeLanguageCodes:
              req.language === 'auto' ? ['en-IN', 'hi-IN', 'ta-IN'] : undefined,
            enableWordTimeOffsets: true,
            enableWordConfidence: true,
            enableAutomaticPunctuation: true,
            diarizationConfig: req.enableDiarization
              ? {
                  enableSpeakerDiarization: true,
                  minSpeakerCount: 1,
                  maxSpeakerCount: req.maxSpeakers ?? 4,
                }
              : undefined,
          },
          audio: { content: req.audioBuffer.toString('base64') },
        }),
        signal: AbortSignal.timeout(45_000),
      }
    );

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new HttpError(
        502,
        'STT_PROVIDER_FAILED',
        `Google Cloud STT failed (${res.status}): ${detail.slice(0, 180)}`
      );
    }

    const body = (await res.json()) as {
      results?: Array<{
        languageCode?: string;
        alternatives?: Array<{
          transcript?: string;
          confidence?: number;
          words?: Array<{
            word?: string;
            startTime?: string;
            endTime?: string;
            confidence?: number;
            speakerTag?: number;
          }>;
        }>;
      }>;
    };

    const parseSec = (s?: string) => (s ? Number(s.replace(/s$/, '')) || 0 : 0);
    const segments: SttTranscribeResult['segments'] = [];
    const texts: string[] = [];
    let confSum = 0;
    let confCount = 0;

    (body.results ?? []).forEach((r, idx) => {
      const alt = r.alternatives?.[0];
      if (!alt?.transcript) return;
      texts.push(alt.transcript.trim());
      if (typeof alt.confidence === 'number') {
        confSum += alt.confidence;
        confCount++;
      }
      const words: WordTimestamp[] = (alt.words ?? []).map((w) => ({
        word: w.word ?? '',
        startSec: parseSec(w.startTime),
        endSec: parseSec(w.endTime),
        confidence: w.confidence,
        speakerLabel: w.speakerTag ? `Speaker ${w.speakerTag}` : 'Speaker 1',
      }));
      segments.push({
        index: idx + 1,
        startSec: words[0]?.startSec ?? 0,
        endSec: words[words.length - 1]?.endSec ?? req.durationSec,
        speakerLabel: words[0]?.speakerLabel ?? 'Speaker 1',
        text: alt.transcript.trim(),
        confidence: alt.confidence ?? null,
        words,
      });
    });

    return {
      sttProvider: this.providerKey,
      executionMode: 'live-provider',
      detectedLanguage: body.results?.[0]?.languageCode || languageCode,
      fullText: texts.join(' ').trim(),
      segments,
      avgConfidence: confCount > 0 ? Number((confSum / confCount).toFixed(4)) : null,
    };
  }
}

export class OpenAiSttProvider implements SpeechRecognitionProvider {
  readonly providerKey = 'openai_stt' as const;

  private getApiKey(): string {
    return process.env.OPENAI_API_KEY?.trim() || '';
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 10;
  }

  getCapabilities(): SttProviderCapabilities {
    return {
      providerKey: this.providerKey,
      displayName: 'OpenAI Whisper / gpt-4o-transcribe',
      configured: this.isConfigured(),
      supportsWordTimestamps: true,
      supportsDiarization: false,
      supportsAutoLanguageDetection: true,
      supportedLanguages: SUPPORTED_INDIC_AND_EN,
      executionType: 'cloud',
    };
  }

  async transcribe(req: SttTranscribeRequest): Promise<SttTranscribeResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new HttpError(503, 'PROVIDER_NOT_CONFIGURED', 'OPENAI_API_KEY is not configured.');
    }

    const form = new FormData();
    form.append('model', 'whisper-1');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('timestamp_granularities[]', 'segment');
    if (req.language && req.language !== 'auto') {
      form.append('language', req.language.split('-')[0]);
    }
    form.append(
      'file',
      new Blob([new Uint8Array(req.audioBuffer)], { type: req.mimeType }),
      req.fileName
    );

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new HttpError(
        502,
        'STT_PROVIDER_FAILED',
        `OpenAI STT failed (${res.status}): ${detail.slice(0, 180)}`
      );
    }

    const data = (await res.json()) as {
      language?: string;
      text?: string;
      words?: Array<{ word?: string; start?: number; end?: number }>;
      segments?: Array<{
        start?: number;
        end?: number;
        text?: string;
        avg_logprob?: number;
      }>;
    };

    const allWords: WordTimestamp[] = (data.words ?? []).map((w) => ({
      word: w.word ?? '',
      startSec: Number((w.start ?? 0).toFixed(3)),
      endSec: Number((w.end ?? 0).toFixed(3)),
      speakerLabel: 'Speaker 1',
    }));

    const segments: SttTranscribeResult['segments'] = (data.segments ?? []).map((s, idx) => {
      const startSec = Number((s.start ?? 0).toFixed(3));
      const endSec = Number((s.end ?? req.durationSec).toFixed(3));
      const segWords = allWords.filter(
        (w) => w.startSec >= startSec - 0.05 && w.endSec <= endSec + 0.05
      );
      const confidence =
        typeof s.avg_logprob === 'number'
          ? Number(Math.min(1, Math.max(0, Math.exp(s.avg_logprob))).toFixed(4))
          : null;
      return {
        index: idx + 1,
        startSec,
        endSec,
        speakerLabel: 'Speaker 1',
        text: (s.text ?? '').trim(),
        confidence,
        words: segWords,
      };
    });

    return {
      sttProvider: this.providerKey,
      executionMode: 'live-provider',
      detectedLanguage: data.language || req.language || 'en',
      fullText: (data.text ?? '').trim(),
      segments,
      avgConfidence: null,
    };
  }
}
