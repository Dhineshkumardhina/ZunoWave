import { describe, expect, it } from 'vitest';
import { buildControlledAtempoFilter } from './services/dubbingEngine.ts';
import {
  applyGlossaryTerms,
  getCapabilityDrivenLanguages,
} from './services/translationService.ts';

describe('Multilingual Localization & Dubbing Unit Tests', () => {
  it('exposes capability-driven priority languages', () => {
    const langs = getCapabilityDrivenLanguages();
    const codes = langs.map((l) => l.code);
    expect(codes).toEqual([
      'en-US',
      'en-IN',
      'ta-IN',
      'hi-IN',
      'te-IN',
      'ml-IN',
      'kn-IN',
    ]);
    const enUs = langs.find((l) => l.code === 'en-US');
    expect(enUs?.enabledByCatalog).toBe(true);
  });

  it('preserves brand terminology via doNotTranslate and substitutes glossary terms', () => {
    const out = applyGlossaryTerms('ZunoWave powers your Studio workflow.', [
      { sourceTerm: 'ZunoWave', targetTerm: 'IGNORED', doNotTranslate: true },
      { sourceTerm: 'Studio', targetTerm: 'ஸ்டுடியோ', doNotTranslate: false },
    ]);
    expect(out).toBe('ZunoWave powers your ஸ்டுடியோ workflow.');
  });

  it('clamps controlled FFmpeg atempo time-stretching between 0.75 and 1.45', () => {
    expect(buildControlledAtempoFilter(2.0, 2.05)).toEqual({
      filter: null,
      appliedTempo: 1.0,
    });
    expect(buildControlledAtempoFilter(4.0, 2.0)).toEqual({
      filter: 'atempo=1.45',
      appliedTempo: 1.45,
    });
    expect(buildControlledAtempoFilter(1.0, 3.0)).toEqual({
      filter: 'atempo=0.75',
      appliedTempo: 0.75,
    });
  });
});
