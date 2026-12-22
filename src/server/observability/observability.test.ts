import { describe, expect, it } from 'vitest';
import { extractTraceId, redactSensitiveFields } from './logger.ts';
import {
  evaluateOperationalAlerts,
  getMetricsSnapshot,
  recordFinancialEvent,
  recordHttpRequest,
  renderPrometheusMetrics,
} from './metrics.ts';

describe('Phase 11E Observability & Redaction', () => {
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

    const generated = extractTraceId(undefined);
    expect(generated).toMatch(/^[0-9a-f]{32}$/);
  });

  it('records metrics, renders Prometheus exposition, and fires ledger alerts', () => {
    recordHttpRequest(200, 15);
    recordHttpRequest(500, 42);
    recordFinancialEvent('LEDGER_DISCREPANCY');

    const snap = getMetricsSnapshot();
    expect(snap.http.requestsTotal).toBeGreaterThanOrEqual(2);
    expect(snap.http.errorsTotal).toBeGreaterThanOrEqual(1);

    const alerts = evaluateOperationalAlerts(snap);
    const ledgerAlert = alerts.find((a) => a.id === 'ALT-LEDGER-DRIFT');
    expect(ledgerAlert?.firing).toBe(true);

    const prom = renderPrometheusMetrics();
    expect(prom).toContain('zunowave_http_requests_total');
    expect(prom).toContain('zunowave_ledger_discrepancies_total');
  });
});
