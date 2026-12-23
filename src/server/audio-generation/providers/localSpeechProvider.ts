import { execFile } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { HttpError } from '../../http/errors.ts';
import { resolveFfmpegPath } from '../../media/ffmpegBinary.ts';
import {
  BASE_PROVIDER_CAPABILITIES,
  CURATED_VOICE_CATALOG,
} from '../models/voiceCatalog.ts';
import { ElevenLabsVoiceProvider } from './elevenLabsProvider.ts';
import { GoogleCloudTtsProvider } from './googleCloudTtsProvider.ts';
import type {
  SpeechSynthesisProvider,
  SynthesizeSegmentRequest,
  SynthesizeSegmentResult,
  VoiceCatalogItem,
  VoiceProviderCapabilities,
  VoiceProviderKey,
} from './voiceProvider.ts';

const execFileAsync = promisify(execFile);

export class LocalTtsProvider implements SpeechSynthesisProvider {
  readonly providerKey = 'local_tts' as const;

  isConfigured(): boolean {
    return process.platform === 'win32' || process.platform === 'linux';
  }

  getCapabilities(): VoiceProviderCapabilities {
    return {
      ...BASE_PROVIDER_CAPABILITIES.local_tts,
      configured: this.isConfigured(),
    };
  }

  async listCatalogVoices(locale?: string): Promise<VoiceCatalogItem[]> {
    return CURATED_VOICE_CATALOG.filter(
      (v) => v.providerKey === 'local_tts' && (!locale || v.locale === locale)
    );
  }

  async synthesizeSegment(req: SynthesizeSegmentRequest): Promise<SynthesizeSegmentResult> {
    if (process.platform !== 'win32' && process.platform !== 'linux') {
      throw new HttpError(
        503,
        'LOCAL_TTS_UNAVAILABLE',
        'Local TTS synthesis is only available on Windows or Linux (espeak-ng) hosts.'
      );
    }

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-localtts-'));
    const wavPath = path.join(tmpDir, 'speech.wav');
    const outPath = path.join(tmpDir, req.outputFormat === 'MP3' ? 'speech.mp3' : 'speech.wav');
    const plainText = req.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const rate = Math.round((Math.min(2, Math.max(0.5, req.speed)) - 1) * 5);

    try {
      if (process.platform === 'win32') {
        // Pass text & path via environment variables to prevent PowerShell injection
        const psScript = [
          'Add-Type -AssemblyName System.Speech',
          '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
          '$s.Rate = [int]$env:ZW_TTS_RATE',
          '$s.SetOutputToWaveFile($env:ZW_TTS_OUT)',
          '$s.Speak($env:ZW_TTS_TEXT)',
          '$s.Dispose()',
        ].join('; ');
        const encoded = Buffer.from(psScript, 'utf16le').toString('base64');

        await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
          {
            timeout: 25_000,
            signal: req.signal,
            env: {
              ...process.env,
              ZW_TTS_TEXT: plainText,
              ZW_TTS_OUT: wavPath,
              ZW_TTS_RATE: String(rate),
            },
          }
        );
      } else {
        const wpm = Math.round(160 * Math.min(2, Math.max(0.5, req.speed)));
        try {
          await execFileAsync('espeak-ng', ['-s', String(wpm), '-w', wavPath, plainText], {
            timeout: 25_000,
            signal: req.signal,
          });
        } catch {
          try {
            await execFileAsync('espeak', ['-s', String(wpm), '-w', wavPath, plainText], {
              timeout: 25_000,
              signal: req.signal,
            });
          } catch {
            throw new HttpError(
              503,
              'LOCAL_TTS_UNAVAILABLE',
              'espeak-ng or espeak binary is not installed on this Linux host.'
            );
          }
        }
      }

      if (req.outputFormat === 'MP3') {
        const ffmpegPath = await resolveFfmpegPath();
        await execFileAsync(
          ffmpegPath,
          ['-y', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', '128k', outPath],
          { timeout: 15_000, signal: req.signal }
        );
      }

      const audioBuffer = await fs.readFile(outPath);
      if (audioBuffer.byteLength < 128) {
        throw new HttpError(500, 'LOCAL_TTS_EMPTY', 'Local TTS produced an empty file.');
      }

      return {
        audioBuffer,
        format: req.outputFormat,
        executionMode: 'local-model',
        charactersUsed: plainText.length,
      };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }
}

export class MockAudioProvider implements SpeechSynthesisProvider {
  readonly providerKey = 'mock' as const;

  isConfigured(): boolean {
    return true;
  }

  getCapabilities(): VoiceProviderCapabilities {
    return {
      ...BASE_PROVIDER_CAPABILITIES.mock,
      configured: true,
    };
  }

  async listCatalogVoices(locale?: string): Promise<VoiceCatalogItem[]> {
    return CURATED_VOICE_CATALOG.filter(
      (v) => v.providerKey === 'mock' && (!locale || v.locale === locale)
    );
  }

  async synthesizeSegment(req: SynthesizeSegmentRequest): Promise<SynthesizeSegmentResult> {
    const ffmpegPath = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-mocktts-'));
    const ext = req.outputFormat === 'WAV' ? 'wav' : 'mp3';
    const outPath = path.join(tmpDir, `tone.${ext}`);
    const durationSec = Math.min(8, Math.max(0.8, req.text.length / 22));

    try {
      const args = [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=440:duration=${durationSec.toFixed(2)}`,
        '-ar',
        '44100',
        '-ac',
        '1',
      ];
      if (req.outputFormat === 'MP3') {
        args.push('-codec:a', 'libmp3lame', '-b:a', '128k');
      } else {
        args.push('-codec:a', 'pcm_s16le');
      }
      args.push(outPath);

      await execFileAsync(ffmpegPath, args, { timeout: 15_000, signal: req.signal });
      const audioBuffer = await fs.readFile(outPath);

      return {
        audioBuffer,
        format: req.outputFormat,
        executionMode: 'deterministic-mock',
        charactersUsed: req.text.length,
        syntheticTestTone: true,
      };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }
}

const providers: Record<VoiceProviderKey, SpeechSynthesisProvider> = {
  elevenlabs: new ElevenLabsVoiceProvider(),
  google_cloud_tts: new GoogleCloudTtsProvider(),
  local_tts: new LocalTtsProvider(),
  mock: new MockAudioProvider(),
};

export function getVoiceProvider(key: VoiceProviderKey): SpeechSynthesisProvider {
  return providers[key];
}

export function listAllVoiceProviders(): VoiceProviderCapabilities[] {
  return Object.values(providers).map((p) => p.getCapabilities());
}
