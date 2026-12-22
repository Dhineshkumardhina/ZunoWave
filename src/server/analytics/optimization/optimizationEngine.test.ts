import { describe, expect, it } from 'vitest';
import { forecastMetricSeries } from './optimizationEngine.ts';

describe('Phase 9D Performance Forecasting (Unit)', () => {
  it('refuses forecasting when sample size is insufficient', () => {
    const res = forecastMetricSeries([100, 120, 140], 7, 6);
    expect(res.status).toBe('INSUFFICIENT_DATA');
    expect(res.predictions).toEqual([]);
    expect(res.backtest.mae).toBeNull();
  });

  it('produces linear trend forecast with 95% uncertainty bounds and backtest metrics', () => {
    const res = forecastMetricSeries([100, 120, 140, 160, 180, 200, 220], 3, 6);
    expect(res.status).toBe('FORECASTED');
    expect(res.predictions).toHaveLength(3);
    expect(res.backtest.mae).toBe(0);
    expect(res.predictions[0].pointEstimate).toBeCloseTo(240, 1);
    expect(res.predictions[0].lowerBound).toBeLessThanOrEqual(res.predictions[0].pointEstimate);
    expect(res.predictions[0].upperBound).toBeGreaterThanOrEqual(res.predictions[0].pointEstimate);
  });
});
