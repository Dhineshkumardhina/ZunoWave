import { describe, expect, it } from 'vitest';
import {
  PLATFORM_SPECIFICATIONS,
  SUPPORTED_PLATFORMS,
  validateAgainstPlatformSpec,
} from './platformSpecs.ts';

describe('Phase 7D Platform Specifications Unit Tests', () => {
  it('defines versioned specs with official verification dates for all 8 platforms', () => {
    expect(SUPPORTED_PLATFORMS.length).toBe(8);
    for (const p of SUPPORTED_PLATFORMS) {
      const spec = PLATFORM_SPECIFICATIONS[p];
      expect(spec.lastVerifiedAt).toBe('2026-12-21');
      expect(spec.sourceDocUrl.startsWith('https://')).toBe(true);
    }
  });

  it('distinguishes mandatory technical failures from optional creative recommendations', () => {
    const badShorts = validateAgainstPlatformSpec({
      platform: 'YOUTUBE_SHORTS',
      aspectRatio: '16:9',
      durationSec: 45,
    });
    expect(badShorts.mandatoryCompliant).toBe(false);
    expect(badShorts.mandatoryFailures[0]).toContain('16:9');

    const badX = validateAgainstPlatformSpec({
      platform: 'X',
      aspectRatio: '16:9',
      durationSec: 160,
      description: 'Short post',
    });
    expect(badX.mandatoryCompliant).toBe(false);
    expect(badX.mandatoryFailures[0]).toContain('160s');

    const okReels = validateAgainstPlatformSpec({
      platform: 'INSTAGRAM_REELS',
      aspectRatio: '9:16',
      durationSec: 120,
    });
    expect(okReels.mandatoryCompliant).toBe(true);
    expect(okReels.creativeRecommendations.length).toBeGreaterThanOrEqual(1);
  });
});
