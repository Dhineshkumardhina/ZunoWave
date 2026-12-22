import { describe, expect, it } from 'vitest';
import {
  calculateClickThroughRate,
  calculateEngagementRate,
  calculateGrowthRate,
  calculatePerformanceChange,
  computeMovingAverage,
  detectOutliers,
  detectTrend,
} from './statisticalEngine.ts';

describe('Phase 9C Statistical Engine & Metric Calculations (Unit)', () => {
  it('computes documented engagement rate and handles zero denominators & missing inputs safely', () => {
    const ok = calculateEngagementRate({
      likes: 40,
      comments: 5,
      shares: 5,
      denominatorValue: 1000,
      denominatorName: 'views',
      reportingPeriod: '30d',
      platform: 'YOUTUBE',
    });
    expect(ok.status).toBe('CALCULATED');
    expect(ok.value).toBe(5);
    expect(ok.formula).toBe('(likes + comments + shares) / views * 100');

    const zeroDen = calculateEngagementRate({
      likes: 0,
      comments: 0,
      shares: 0,
      denominatorValue: 0,
      denominatorName: 'views',
      reportingPeriod: '30d',
      platform: 'YOUTUBE',
    });
    expect(zeroDen.status).toBe('ZERO_DENOMINATOR');
    expect(zeroDen.value).toBeNull();

    const missing = calculateClickThroughRate({
      clicks: null,
      impressions: 500,
      reportingPeriod: '30d',
      platform: 'LINKEDIN',
    });
    expect(missing.status).toBe('MISSING_INPUT');
    expect(missing.value).toBeNull();
  });

  it('computes growth rate, period-over-period change, and moving averages', () => {
    const growth = calculateGrowthRate({
      startTotal: 1000,
      endTotal: 1250,
      reportingPeriod: '30d',
      platform: 'INSTAGRAM',
    });
    expect(growth.value).toBe(25);

    const change = calculatePerformanceChange({
      current: 150,
      previous: 100,
      metricName: 'views',
      reportingPeriod: '7d',
      platform: 'YOUTUBE',
    });
    expect(change.value).toBe(50);

    expect(computeMovingAverage([10, 20, 30, 40], 3)).toEqual([null, null, 20, 30]);
  });

  it('enforces minimum sample sizes and detects upward trends and statistical outliers', () => {
    const smallTrend = detectTrend([10, 20, 30], 5);
    expect(smallTrend.status).toBe('INSUFFICIENT_SAMPLE');
    expect(smallTrend.correlationOnly).toBe(true);

    const upTrend = detectTrend([10, 20, 30, 40, 50], 5);
    expect(upTrend.status).toBe('DETECTED');
    expect(upTrend.direction).toBe('UPWARD');
    expect(upTrend.slopePerPoint).toBe(10);

    const smallOutlier = detectOutliers([10, 12, 11], 2.0, 5);
    expect(smallOutlier.status).toBe('INSUFFICIENT_SAMPLE');

    const anomalies = detectOutliers([100, 102, 98, 101, 99, 100, 500], 2.0, 5);
    expect(anomalies.status).toBe('ANALYZED');
    expect(anomalies.outliers).toHaveLength(1);
    expect(anomalies.outliers[0].value).toBe(500);
    expect(anomalies.outliers[0].type).toBe('HIGH_OUTLIER');
  });
});
