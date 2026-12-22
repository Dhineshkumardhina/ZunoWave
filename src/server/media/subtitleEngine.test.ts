import { describe, expect, it } from 'vitest';
import { formatSrt, formatVtt, verifySubtitleTiming } from './subtitleEngine';

describe('Phase 4E Subtitle Engine Unit Tests', () => {
  it('formats valid SRT and VTT outputs with multi-language support', () => {
    const cues = [
      { index: 1, startSec: 0, endSec: 1.5, text: 'Hola ZunoWave.' },
      { index: 2, startSec: 1.6, endSec: 3.2, text: 'Edición de video inteligente.' },
    ];

    const srt = formatSrt(cues);
    expect(srt).toContain('00:00:00,000 --> 00:00:01,500');
    expect(srt).toContain('Hola ZunoWave.');

    const vtt = formatVtt(cues, 'es');
    expect(vtt).toContain('WEBVTT\nLanguage: es');
    expect(vtt).toContain('00:00:01.600 --> 00:00:03.200');
  });

  it('detects overlapping or invalid subtitle timing', () => {
    const bad = verifySubtitleTiming([
      { index: 1, startSec: 0, endSec: 2.0, text: 'First' },
      { index: 2, startSec: 1.5, endSec: 3.0, text: 'Overlaps first' },
    ]);
    expect(bad.valid).toBe(false);
    expect(bad.issues[0]).toContain('overlaps');
  });
});
