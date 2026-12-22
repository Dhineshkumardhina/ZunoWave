import { describe, expect, it } from 'vitest';
import {
  CURATED_VOICE_CATALOG,
  SUPPORTED_AUDIO_LOCALES,
  estimateTtsCostUsd,
} from './models/voiceCatalog.ts';
import { listAllVoiceProviders } from './providers/localSpeechProvider.ts';
import {
  applyPronunciationRules,
  sanitizeSsmlInput,
  segmentScriptForTts,
} from './services/scriptSegmentation.ts';

describe('Audio Generation Unit Tests', () => {
  it('discovers provider capabilities and Indic language coverage', () => {
    const providers = listAllVoiceProviders();
    expect(providers.map((p) => p.providerKey)).toEqual([
      'elevenlabs',
      'google_cloud_tts',
      'local_tts',
      'mock',
    ]);
    expect(SUPPORTED_AUDIO_LOCALES).toContain('ta-IN');
    expect(SUPPORTED_AUDIO_LOCALES).toContain('hi-IN');
    expect(SUPPORTED_AUDIO_LOCALES).toContain('te-IN');
    expect(SUPPORTED_AUDIO_LOCALES).toContain('ml-IN');
    expect(SUPPORTED_AUDIO_LOCALES).toContain('kn-IN');
    expect(CURATED_VOICE_CATALOG.some((v) => v.locale === 'ta-IN')).toBe(true);
  });

  it('estimates TTS cost accurately for paid vs free providers', () => {
    expect(estimateTtsCostUsd('google_cloud_tts', 1000)).toBe(0.03);
    expect(estimateTtsCostUsd('elevenlabs', 1000)).toBe(0.06);
    expect(estimateTtsCostUsd('local_tts', 5000)).toBe(0);
    expect(estimateTtsCostUsd('mock', 5000)).toBe(0);
  });

  it('segments long scripts on sentence boundaries within provider limits', () => {
    const script =
      'First sentence introduces ZunoWave. Second sentence explains AI voiceovers. Third sentence wraps up the demo!';
    const segments = segmentScriptForTts(script, 55);
    expect(segments.length).toBeGreaterThanOrEqual(2);
    for (const seg of segments) {
      expect(seg.length).toBeLessThanOrEqual(55);
    }
  });

  it('applies pronunciation rules with SSML or alias fallback and blocks unsafe XML', () => {
    const ssmlRes = applyPronunciationRules({
      text: 'Welcome to ZunoWave studio.',
      locale: 'en-US',
      rules: [
        {
          term: 'ZunoWave',
          ipaOrPhonetic: 'zuːnoʊweɪv',
          aliasText: 'Zoo-no Wave',
          locale: 'en-US',
        },
      ],
      supportsSsml: true,
      useSsml: true,
    });
    expect(ssmlRes.ssmlApplied).toBe(true);
    expect(ssmlRes.text).toContain('<sub alias="Zoo-no Wave">ZunoWave</sub>');

    const plainRes = applyPronunciationRules({
      text: 'Welcome to ZunoWave studio.',
      locale: 'en-US',
      rules: [
        {
          term: 'ZunoWave',
          ipaOrPhonetic: 'zuːnoʊweɪv',
          aliasText: 'Zoo-no Wave',
          locale: 'en-US',
        },
      ],
      supportsSsml: false,
      useSsml: false,
    });
    expect(plainRes.ssmlApplied).toBe(false);
    expect(plainRes.text).toBe('Welcome to Zoo-no Wave studio.');

    expect(() =>
      sanitizeSsmlInput('<!DOCTYPE foo><speak>Hello</speak>')
    ).toThrow(/Unsafe XML/);
  });
});
