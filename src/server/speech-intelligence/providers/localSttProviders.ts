import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { HttpError } from '../../http/errors.ts';
import { GoogleCloudSttProvider, OpenAiSttProvider } from './cloudSttProviders.ts';
import type {
  SpeechRecognitionProvider,
  SttProviderCapabilities,
  SttProviderKey,
  SttTranscribeRequest,
  SttTranscribeResult,
  WordTimestamp,
} from './sttProvider.ts';

const execFileAsync = promisify(execFile);

export class FasterWhisperProvider implements SpeechRecognitionProvider {
  readonly providerKey = 'faster_whisper' as const;

  private getWorkerPath(): string {
    return path.resolve(process.cwd(), 'src/server/media/python/stt_whisper_worker.py');
  }

  isConfigured(): boolean {
    const hasLocalModel = Boolean(
      process.env.WHISPER_MODEL_PATH?.trim() &&
        fs.existsSync(process.env.WHISPER_MODEL_PATH.trim())
    );
    const allowDownload = process.env.WHISPER_ALLOW_DOWNLOAD === 'true';
    return fs.existsSync(this.getWorkerPath()) && (hasLocalModel || allowDownload);
  }

  getCapabilities(): SttProviderCapabilities {
    return {
      providerKey: this.providerKey,
      displayName: 'faster-whisper (Local CPU / Optional CUDA)',
      configured: this.isConfigured(),
      supportsWordTimestamps: true,
      supportsDiarization: false,
      supportsAutoLanguageDetection: true,
      supportedLanguages: ['en-US', 'en-IN', 'ta-IN', 'hi-IN', 'te-IN', 'ml-IN', 'kn-IN'],
      executionType: 'local-gpu-or-cpu',
    };
  }

  async transcribe(req: SttTranscribeRequest): Promise<SttTranscribeResult> {
    if (!this.isConfigured()) {
      throw new HttpError(
        503,
        'WHISPER_NOT_CONFIGURED',
        'faster-whisper requires WHISPER_MODEL_PATH or explicit WHISPER_ALLOW_DOWNLOAD=true (no automatic large weight downloads).'
      );
    }

    const args = [
      this.getWorkerPath(),
      '--audio',
      req.audioFilePath,
      '--language',
      req.language || 'auto',
      '--device',
      process.env.WHISPER_DEVICE?.trim() || 'auto',
    ];
    if (process.env.WHISPER_MODEL_PATH?.trim()) {
      args.push('--model', process.env.WHISPER_MODEL_PATH.trim());
    }

    const { stdout } = await execFileAsync('python', args, { timeout: 90_000 });
    const parsed = JSON.parse(stdout) as {
      error?: string;
      detected_language?: string;
      text?: string;
      segments?: Array<{
        start: number;
        end: number;
        text: string;
        confidence?: number;
        words?: Array<{ word: string; start: number; end: number; probability?: number }>;
      }>;
    };

    if (parsed.error) {
      throw new HttpError(503, 'WHISPER_WORKER_ERROR', parsed.error);
    }

    const segments = (parsed.segments ?? []).map((s, idx) => ({
      index: idx + 1,
      startSec: s.start,
      endSec: s.end,
      speakerLabel: 'Speaker 1',
      text: s.text.trim(),
      confidence: s.confidence ?? null,
      words: (s.words ?? []).map((w) => ({
        word: w.word.trim(),
        startSec: w.start,
        endSec: w.end,
        confidence: w.probability,
        speakerLabel: 'Speaker 1',
      })),
    }));

    return {
      sttProvider: this.providerKey,
      executionMode: 'local-model',
      detectedLanguage: parsed.detected_language || req.language || 'en',
      fullText: (parsed.text ?? '').trim(),
      segments,
      avgConfidence: null,
    };
  }
}

export class WindowsLocalSttProvider implements SpeechRecognitionProvider {
  readonly providerKey = 'local_stt' as const;

  isConfigured(): boolean {
    return process.platform === 'win32';
  }

  getCapabilities(): SttProviderCapabilities {
    return {
      providerKey: this.providerKey,
      displayName: 'Local OS Speech Recognition (Windows System.Speech)',
      configured: this.isConfigured(),
      supportsWordTimestamps: true,
      supportsDiarization: false,
      supportsAutoLanguageDetection: false,
      supportedLanguages: ['en-US', 'en-IN'],
      executionType: 'local-cpu',
    };
  }

  async transcribe(req: SttTranscribeRequest): Promise<SttTranscribeResult> {
    if (process.platform !== 'win32') {
      throw new HttpError(
        503,
        'LOCAL_STT_UNAVAILABLE',
        'Windows System.Speech.Recognition is only available on Windows.'
      );
    }

    const psScript = [
      'Add-Type -AssemblyName System.Speech',
      '$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine',
      '$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))',
      '$rec.SetInputToWaveFile($env:ZW_STT_WAV)',
      '$items = [System.Collections.ArrayList]::new()',
      '$done = [System.Threading.ManualResetEventSlim]::new($false)',
      '$null = Register-ObjectEvent -InputObject $rec -EventName SpeechRecognized -Action {',
      '  $r = $EventArgs.Result',
      '  if ($null -ne $r) {',
      '    $start = if ($r.Audio) { [math]::Round($r.Audio.AudioPosition.TotalSeconds, 3) } else { 0 }',
      '    $dur = if ($r.Audio) { [math]::Round($r.Audio.Duration.TotalSeconds, 3) } else { 1 }',
      '    $words = @()',
      '    foreach ($w in $r.Words) { $words += @{ word = $w.Text; confidence = [math]::Round($w.Confidence, 3) } }',
      '    $null = $Event.MessageData.Add(@{ text = $r.Text; confidence = [math]::Round($r.Confidence, 3); start = $start; duration = $dur; words = $words })',
      '  }',
      '} -MessageData $items',
      '$null = Register-ObjectEvent -InputObject $rec -EventName RecognizeCompleted -Action { $Event.MessageData.Set() } -MessageData $done',
      '$rec.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)',
      '$null = $done.Wait(30000)',
      '$rec.Dispose()',
      '$items | ConvertTo-Json -Depth 5 -Compress',
    ].join('; ');
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');

    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        timeout: 45_000,
        env: { ...process.env, ZW_STT_WAV: req.audioFilePath },
      }
    );

    const raw = stdout.trim();
    const parsedList = raw
      ? (JSON.parse(raw) as
          | Array<{
              text?: string;
              confidence?: number;
              start?: number;
              duration?: number;
              words?: Array<{ word?: string; confidence?: number }>;
            }>
          | {
              text?: string;
              confidence?: number;
              start?: number;
              duration?: number;
              words?: Array<{ word?: string; confidence?: number }>;
            })
      : [];
    const items = Array.isArray(parsedList) ? parsedList : [parsedList];

    const segments: SttTranscribeResult['segments'] = items
      .filter((it) => it && it.text)
      .map((it, idx) => {
        const startSec = Number((it.start ?? 0).toFixed(3));
        const dur = Math.max(0.25, it.duration ?? Math.max(0.5, req.durationSec / Math.max(1, items.length)));
        const endSec = Number(Math.min(req.durationSec, startSec + dur).toFixed(3));
        const wordList = it.words ?? [];
        const wordSlice = wordList.length > 0 ? dur / wordList.length : dur;
        const words: WordTimestamp[] = wordList.map((w, wi) => ({
          word: w.word ?? '',
          startSec: Number((startSec + wi * wordSlice).toFixed(3)),
          endSec: Number((startSec + (wi + 1) * wordSlice).toFixed(3)),
          confidence: w.confidence,
          speakerLabel: 'Speaker 1',
        }));
        return {
          index: idx + 1,
          startSec,
          endSec: Math.max(startSec + 0.2, endSec),
          speakerLabel: 'Speaker 1',
          text: (it.text ?? '').trim(),
          confidence: typeof it.confidence === 'number' ? it.confidence : null,
          words,
        };
      });

    const fullText = segments.map((s) => s.text).join(' ').trim();
    const confs = segments.map((s) => s.confidence).filter((c): c is number => c !== null);
    const avgConfidence =
      confs.length > 0
        ? Number((confs.reduce((a, b) => a + b, 0) / confs.length).toFixed(4))
        : null;

    return {
      sttProvider: this.providerKey,
      executionMode: 'local-os-speech',
      detectedLanguage: req.language && req.language !== 'auto' ? req.language : 'en-US',
      fullText,
      segments,
      avgConfidence,
    };
  }
}

export class DeterministicFallbackSttProvider implements SpeechRecognitionProvider {
  readonly providerKey = 'deterministic_fallback' as const;

  isConfigured(): boolean {
    return true;
  }

  getCapabilities(): SttProviderCapabilities {
    return {
      providerKey: this.providerKey,
      displayName: 'Deterministic Hint Alignment (Fallback)',
      configured: true,
      supportsWordTimestamps: true,
      supportsDiarization: true,
      supportsAutoLanguageDetection: false,
      supportedLanguages: ['en-US', 'en-IN', 'ta-IN', 'hi-IN', 'te-IN', 'ml-IN', 'kn-IN'],
      executionType: 'fallback',
    };
  }

  async transcribe(req: SttTranscribeRequest): Promise<SttTranscribeResult> {
    const baseText =
      req.transcriptHint?.trim() ||
      'Audio track processed. Configure cloud or Whisper weights for automatic speech recognition.';
    const sentences = baseText.split(/(?<=[.!?।])\s+/).filter(Boolean);
    const dur = Math.max(1.0, req.durationSec);
    const segDur = dur / Math.max(1, sentences.length);

    const segments: SttTranscribeResult['segments'] = sentences.map((sentence, idx) => {
      const startSec = Number((idx * segDur).toFixed(3));
      const endSec = Number(Math.max(startSec + 0.25, (idx + 1) * segDur - 0.05).toFixed(3));
      const tokens = sentence.split(/\s+/).filter(Boolean);
      const wDur = (endSec - startSec) / Math.max(1, tokens.length);
      const speakerLabel =
        req.enableDiarization && idx % 2 === 1 ? 'Speaker 2' : 'Speaker 1';
      return {
        index: idx + 1,
        startSec,
        endSec,
        speakerLabel,
        text: sentence.trim(),
        confidence: null,
        words: tokens.map((word, wi) => ({
          word,
          startSec: Number((startSec + wi * wDur).toFixed(3)),
          endSec: Number((startSec + (wi + 1) * wDur).toFixed(3)),
          speakerLabel,
        })),
      };
    });

    return {
      sttProvider: this.providerKey,
      executionMode: 'deterministic-fallback',
      detectedLanguage: req.language && req.language !== 'auto' ? req.language : 'en-US',
      fullText: baseText,
      segments,
      avgConfidence: null,
    };
  }
}

const sttProviders: Record<SttProviderKey, SpeechRecognitionProvider> = {
  google_cloud_stt: new GoogleCloudSttProvider(),
  openai_stt: new OpenAiSttProvider(),
  faster_whisper: new FasterWhisperProvider(),
  local_stt: new WindowsLocalSttProvider(),
  deterministic_fallback: new DeterministicFallbackSttProvider(),
};

export function getSttProvider(key: SttProviderKey): SpeechRecognitionProvider {
  return sttProviders[key];
}

export function listAllSttProviders(): SttProviderCapabilities[] {
  return Object.values(sttProviders).map((p) => p.getCapabilities());
}
