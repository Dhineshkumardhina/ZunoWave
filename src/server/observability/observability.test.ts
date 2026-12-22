import { beforeEach, describe, expect, it } from 'vitest';
import { extractTraceId, redactSensitiveFields } from './logger.ts';
import {
  clearActiveLedgerDiscrepancies,
  evaluateOperationalAlerts,
  getMetricsSnapshot,
  recordFinancialEvent,
  recordHttpRequest,
  recordWorkerJob,
  renderPrometheusMetrics,
  resetMetricsForTest,
} from './metrics.ts';

describe('Phase 11E / 11E.1 Observability, Redaction & Sliding-Window Alerts', () => {
  beforeEach(() => {
    resetMetricsForTest();
  });

  it('redacts passwords, tokens, API keys, and signed URLs from structured logs', () => {
    const redacted = redactSensitiveFields({
      event: 'auth_debug',
      password: 'super-secret-password',
      oauthToken: 'ya29.a0AfH6SMB',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      signedUrl: 'https://r2.example.com/file.mp4?X-Amz-Signature=deadbeef1234',
      nested: {
        geminiApiKey: 'AIzaSyFakeKey12345678901234567890',
        message: 'Using Bearer my_secret_bearer_token and token=abc123',
      },
    });

    expect(redacted.password).toBe('[REDACTED]');
    expect(redacted.oauthToken).toBe('[REDACTED]');
    expect(redacted.authorization).toBe('[REDACTED]');
    expect(redacted.signedUrl).toBe('[REDACTED]');
    expect(redacted.nested.geminiApiKey).toBe('[REDACTED]');
    expect(redacted.nested.message).not.toContain('my_secret_bearer_token');
    expect(redacted.nested.message).not.toContain('abc123');
  });

  it('extracts W3C traceparent traceId or generates a 32-hex traceId', () => {
    const traceId = extractTraceId('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
    expect(traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(extractTraceId(undefined)).toMatch(/^[0-9a-f]{32}$/);
  });

  it('fires sliding-window alerts and recovers automatically after the 5m window clears', () => {
    const t0 = 1_700_000_000_000;

    // 17 OK + 3 5xx = 20 reqs (15% error rate > 5%) + 3 webhook failures + 3 worker failures
    for (let i = 0; i < 17; i++) recordHttpRequest(200, 10, t0 + i);
    for (let i = 0; i < 3; i++) {
      recordHttpRequest(500, 20, t0 + 20 + i);
      recordFinancialEvent('WEBHOOK_FAILURE', t0 + 20 + i);
      recordWorkerJob(false, t0 + 20 + i);
    }
    recordFinancialEvent('LEDGER_DISCREPANCY', t0);

    const firingAlerts = evaluateOperationalAlerts(getMetricsSnapshot(t0 + 1000), t0 + 1000);
    expect(firingAlerts.find((a) => a.id === 'ALT-API-5XX')?.status).toBe('FIRING');
    expect(firingAlerts.find((a) => a.id === 'ALT-WEBHOOK-FAIL')?.status).toBe('FIRING');
    expect(firingAlerts.find((a) => a.id === 'ALT-WORKER-FAIL')?.status).toBe('FIRING');
    expect(firingAlerts.find((a) => a.id === 'ALT-LEDGER-DRIFT')?.status).toBe('FIRING');

    // Advance 6 minutes past incident + clear acknowledged ledger drift
    const tRecovered = t0 + 6 * 60 * 1000;
    clearActiveLedgerDiscrepancies();
    const recoveredAlerts = evaluateOperationalAlerts(getMetricsSnapshot(tRecovered), tRecovered);
    expect(recoveredAlerts.find((a) => a.id === 'ALT-API-5XX')?.status).toBe('RESOLVED');
    expect(recoveredAlerts.find((a) => a.id === 'ALT-WEBHOOK-FAIL')?.status).toBe('RESOLVED');
    expect(recoveredAlerts.find((a) => a.id === 'ALT-WORKER-FAIL')?.status).toBe('RESOLVED');
    expect(recoveredAlerts.find((a) => a.id === 'ALT-LEDGER-DRIFT')?.status).toBe('RESOLVED');

    const prom = renderPrometheusMetrics();
    expect(prom).toContain('zunowave_http_window_error_rate');
  });
});
