import { describe, expect, it } from 'vitest';
import {
  cn,
  countWords,
  estimateReadSeconds,
  formatTimecode,
  getInitials,
} from './formatters';

describe('formatters utilities', () => {
  it('joins truthy class names and filters falsy values', () => {
    expect(cn('px-4', false, null, undefined, 'py-2', '')).toBe('px-4 py-2');
  });

  it('derives initials from single, multi-word, and empty names', () => {
    expect(getInitials('Maya Lin')).toBe('ML');
    expect(getInitials('ZunoWave')).toBe('ZU');
    expect(getInitials('   ')).toBe('ZW');
  });

  it('counts words accurately across irregular whitespace', () => {
    expect(countWords('  Hello   world\nfrom ZunoWave  ')).toBe(4);
    expect(countWords('   ')).toBe(0);
  });

  it('estimates read time with minimum floor for short non-empty scripts', () => {
    expect(estimateReadSeconds(0)).toBe(0);
    expect(estimateReadSeconds(5)).toBe(5);
    expect(estimateReadSeconds(145)).toBe(60);
  });

  it('formats timecodes safely including negative and fractional values', () => {
    expect(formatTimecode(-10)).toBe('00:00');
    expect(formatTimecode(65.9)).toBe('01:05');
    expect(formatTimecode(125)).toBe('02:05');
  });
});
