import { describe, expect, it } from 'vitest';
import { listAnalyticsCapabilitySpecs } from './adapters/platformAnalyticsAdapters.ts';
import { normalizeContentMetrics } from './normalization/metricNormalizer.ts';

describe('Phase 9B Analytics Normalization & Capability Discovery (Unit)', () => {
  it('distinguishes measured zero from missing and unsupported metrics', () => {
    const norm = normalizeContentMetrics('YOUTUBE', {
      externalAccountId: 'ch-1',
      externalContentId: 'vid-1',
      metricDate: new Date('2026-12-20T00:00:00.000Z'),
      granularity: 'DAY',
      sourceApiVersion: 'v2/reports',
      executionMode: 'SYNTHETIC_FIXTURE',
      videoDurationSec: 120,
      rawMetrics: {
        views: 100,
        likes: 0,
        comments: 5,
        shares: 2,
        estimatedMinutesWatched: 80,
        averageViewDuration: 48,
      },
    });

    expect(norm.views).toBe(100n);
    expect(norm.metricStatuses.views).toBe('MEASURED');
    expect(norm.likes).toBe(0n);
    expect(norm.metricStatuses.likes).toBe('ZERO');
    expect(norm.impressions).toBeNull();
    expect(norm.metricStatuses.impressions).toBe('UNSUPPORTED');
    expect(norm.watchTimeSec).toBe(4800n);
    expect(norm.completionRatePct).toBe(40);
    expect(norm.provenance.isDerivedCompletion).toBe(true);
    expect(norm.provenance.denominatorUsed).toBe('views');
  });

  it('never fabricates unsupported TikTok Display API metrics', () => {
    const norm = normalizeContentMetrics('TIKTOK', {
      externalAccountId: 'tt-1',
      externalContentId: 'tt-vid-1',
      metricDate: new Date('2026-12-20T00:00:00.000Z'),
      granularity: 'LIFETIME',
      sourceApiVersion: 'v2',
      executionMode: 'MOCK_HARNESS',
      rawMetrics: {
        view_count: 500,
        like_count: 25,
        comment_count: 3,
        share_count: 1,
      },
    });

    expect(norm.views).toBe(500n);
    expect(norm.impressions).toBeNull();
    expect(norm.metricStatuses.impressions).toBe('UNSUPPORTED');
    expect(norm.watchTimeSec).toBeNull();
    expect(norm.metricStatuses.watchTimeSec).toBe('UNSUPPORTED');
    expect(norm.saves).toBeNull();
    expect(norm.metricStatuses.saves).toBe('UNSUPPORTED');
  });

  it('discovers all 6 platform analytics capability specs honestly', () => {
    const specs = listAnalyticsCapabilitySpecs();
    expect(specs.map((s) => s.platform)).toEqual([
      'YOUTUBE',
      'INSTAGRAM',
      'FACEBOOK',
      'TIKTOK',
      'LINKEDIN',
      'X',
    ]);
    const tt = specs.find((s) => s.platform === 'TIKTOK')!;
    expect(tt.supportsDemographics).toBe(false);
    expect(tt.supportsTimeSeries).toBe(false);
  });
});
