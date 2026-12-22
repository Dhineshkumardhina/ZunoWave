import { describe, expect, it } from 'vitest';
import {
  computeCharacterErrorRate,
  computeWordErrorRate,
  evaluateSubtitleReadability,
} from './metrics/qualityMetrics.ts';
import { buildApprovedTimelineEdits } from './services/transcriptIntelligenceService.ts';
import { detectFillerWords } from './services/vadAndSilenceService.ts';

describe('Speech Intelligence Unit Tests', () => {
  it('computes accurate WER and CER metrics', () => {
    expect(computeWordErrorRate('hello world today', 'hello world today')).toBe(0);
    expect(computeWordErrorRate('hello world today', 'hello there today')).toBe(0.3333);
    expect(computeCharacterErrorRate('abc', 'axc')).toBe(0.3333);
  });

  it('detects filler words across English and mixed Indic-English speech', () => {
    const matches = detectFillerWords(
      'Um actually we are launching ZunoWave matlab today',
      [],
      0,
      4
    );
    const words = matches.map((m) => m.word.toLowerCase());
    expect(words).toContain('um');
    expect(words).toContain('actually');
    expect(words).toContain('matlab');
  });

  it('evaluates subtitle readability (CPS)', () => {
    const res = evaluateSubtitleReadability([
      { index: 1, startSec: 0, endSec: 2, text: 'Short readable line.' },
    ]);
    expect(res.readable).toBe(true);
    expect(res.avgCharsPerSec).toBeLessThan(25);
  });

  it('blocks speech removal timeline edits without explicit user approval', () => {
    expect(() =>
      buildApprovedTimelineEdits({
        totalDurationSec: 10,
        segments: [],
        silences: [],
        approvedRemovalRanges: [{ startSec: 2, endSec: 3, reason: 'silence' }],
        userApprovedPolicy: false,
      })
    ).toThrow(/explicit user approval/);

    const approved = buildApprovedTimelineEdits({
      totalDurationSec: 10,
      segments: [],
      silences: [],
      approvedRemovalRanges: [{ startSec: 2, endSec: 3, reason: 'silence' }],
      userApprovedPolicy: true,
    });
    expect(approved.preserveOriginalMedia).toBe(true);
    expect(approved.keepClips).toEqual([
      { startSec: 0, endSec: 2 },
      { startSec: 3, endSec: 10 },
    ]);
  });
});
