export interface MetricsSnapshot {
  http: {
    requestsTotal: number;
    errorsTotal: number;
    activeRequests: number;
    authFailuresTotal: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    windowRequests: number;
    windowErrors: number;
    windowErrorRate: number;
  };
  mediaAndAi: {
    uploadFailuresTotal: number;
    ffmpegRenderCount: number;
    ffmpegRenderFailuresTotal: number;
    ffmpegAvgDurationMs: number;
    aiRequestsTotal: number;
    aiErrorsTotal: number;
    aiRateLimitsTotal: number;
    aiEstimatedCostMicroUsd: number;
  };
  financial: {
    creditReservationFailuresTotal: number;
    paymentWebhookFailuresTotal: number;
    paymentWebhookDuplicatesTotal: number;
    windowWebhookFailures: number;
    ledgerDiscrepanciesActive: number;
    emergencyShutdownActive: boolean;
    recoveryModeActive: boolean;
  };
  worker: {
    jobsCompletedTotal: number;
    jobsFailedTotal: number;
    windowJobFailures: number;
  };
  process: {
    uptimeSec: number;
    rssBytes: number;
    heapUsedBytes: number;
  };
}

export interface AlertCondition {
  id: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  firing: boolean;
  status: 'FIRING' | 'RESOLVED';
  summary: string;
  threshold: string;
  observedValue: number | boolean;
  lastTransitionAt: string;
}

const ALERT_WINDOW_MS = 5 * 60 * 1000;
const MIN_API_OBSERVATION_VOLUME = 20;
const MAX_LATENCY_SAMPLES = 500;
const httpLatencies: number[] = [];

const httpWindowEvents: Array<{ ts: number; isError: boolean }> = [];
const webhookFailureTimestamps: number[] = [];
const workerFailureTimestamps: number[] = [];
const alertStates = new Map<string, { firing: boolean; lastTransitionAt: string }>();

const state = {
  requestsTotal: 0,
  errorsTotal: 0,
  activeRequests: 0,
  authFailuresTotal: 0,
  latencySumMs: 0,
  uploadFailuresTotal: 0,
  ffmpegRenderCount: 0,
  ffmpegRenderFailuresTotal: 0,
  ffmpegDurationSumMs: 0,
  aiRequestsTotal: 0,
  aiErrorsTotal: 0,
  aiRateLimitsTotal: 0,
  aiEstimatedCostMicroUsd: 0,
  creditReservationFailuresTotal: 0,
  paymentWebhookFailuresTotal: 0,
  paymentWebhookDuplicatesTotal: 0,
  ledgerDiscrepanciesActive: 0,
  jobsCompletedTotal: 0,
  jobsFailedTotal: 0,
};

function pruneOlderThan(arr: Array<{ ts: number }>, cutoff: number): void {
  while (arr.length > 0 && arr[0].ts < cutoff) arr.shift();
}

function pruneTimestamps(arr: number[], cutoff: number): void {
  while (arr.length > 0 && arr[0] < cutoff) arr.shift();
}

export function incrementActiveRequests(): void {
  state.activeRequests++;
}

export function decrementActiveRequests(): void {
  state.activeRequests = Math.max(0, state.activeRequests - 1);
}

export function recordHttpRequest(statusCode: number, durationMs: number, nowMs = Date.now()): void {
  state.requestsTotal++;
  state.latencySumMs += durationMs;
  if (httpLatencies.length >= MAX_LATENCY_SAMPLES) httpLatencies.shift();
  httpLatencies.push(durationMs);

  const isError = statusCode >= 500;
  httpWindowEvents.push({ ts: nowMs, isError });
  pruneOlderThan(httpWindowEvents, nowMs - ALERT_WINDOW_MS);

  if (isError) state.errorsTotal++;
  if (statusCode === 401 || statusCode === 403) state.authFailuresTotal++;
}

export function recordMediaRender(durationMs: number, success: boolean): void {
  state.ffmpegRenderCount++;
  state.ffmpegDurationSumMs += durationMs;
  if (!success) state.ffmpegRenderFailuresTotal++;
}

export function recordMediaUploadFailure(): void {
  state.uploadFailuresTotal++;
}

export function recordAiCall(opts: {
  success: boolean;
  rateLimited?: boolean;
  estimatedCostMicroUsd?: number;
}): void {
  state.aiRequestsTotal++;
  if (!opts.success) state.aiErrorsTotal++;
  if (opts.rateLimited) state.aiRateLimitsTotal++;
  if (opts.estimatedCostMicroUsd) state.aiEstimatedCostMicroUsd += opts.estimatedCostMicroUsd;
}

export function recordFinancialEvent(
  kind: 'RESERVATION_FAILURE' | 'WEBHOOK_FAILURE' | 'WEBHOOK_DUPLICATE' | 'LEDGER_DISCREPANCY',
  nowMs = Date.now()
): void {
  if (kind === 'RESERVATION_FAILURE') state.creditReservationFailuresTotal++;
  if (kind === 'WEBHOOK_FAILURE') {
    state.paymentWebhookFailuresTotal++;
    webhookFailureTimestamps.push(nowMs);
    pruneTimestamps(webhookFailureTimestamps, nowMs - ALERT_WINDOW_MS);
  }
  if (kind === 'WEBHOOK_DUPLICATE') state.paymentWebhookDuplicatesTotal++;
  if (kind === 'LEDGER_DISCREPANCY') state.ledgerDiscrepanciesActive++;
}

export function clearActiveLedgerDiscrepancies(): void {
  state.ledgerDiscrepanciesActive = 0;
}

export function recordWorkerJob(success: boolean, nowMs = Date.now()): void {
  if (success) {
    state.jobsCompletedTotal++;
  } else {
    state.jobsFailedTotal++;
    workerFailureTimestamps.push(nowMs);
    pruneTimestamps(workerFailureTimestamps, nowMs - ALERT_WINDOW_MS);
  }
}

export function resetMetricsForTest(): void {
  httpLatencies.length = 0;
  httpWindowEvents.length = 0;
  webhookFailureTimestamps.length = 0;
  workerFailureTimestamps.length = 0;
  alertStates.clear();
  for (const k of Object.keys(state) as Array<keyof typeof state>) {
    state[k] = 0;
  }
}

export function getMetricsSnapshot(nowMs = Date.now()): MetricsSnapshot {
  const cutoff = nowMs - ALERT_WINDOW_MS;
  pruneOlderThan(httpWindowEvents, cutoff);
  pruneTimestamps(webhookFailureTimestamps, cutoff);
  pruneTimestamps(workerFailureTimestamps, cutoff);

  const windowRequests = httpWindowEvents.length;
  const windowErrors = httpWindowEvents.filter((e) => e.isError).length;
  const windowErrorRate = windowRequests > 0 ? Number((windowErrors / windowRequests).toFixed(4)) : 0;

  const sorted = [...httpLatencies].sort((a, b) => a - b);
  const p95 =
    sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
  const mem = process.memoryUsage();

  return {
    http: {
      requestsTotal: state.requestsTotal,
      errorsTotal: state.errorsTotal,
      activeRequests: state.activeRequests,
      authFailuresTotal: state.authFailuresTotal,
      avgLatencyMs:
        state.requestsTotal > 0 ? Number((state.latencySumMs / state.requestsTotal).toFixed(2)) : 0,
      p95LatencyMs: Number(p95.toFixed(2)),
      windowRequests,
      windowErrors,
      windowErrorRate,
    },
    mediaAndAi: {
      uploadFailuresTotal: state.uploadFailuresTotal,
      ffmpegRenderCount: state.ffmpegRenderCount,
      ffmpegRenderFailuresTotal: state.ffmpegRenderFailuresTotal,
      ffmpegAvgDurationMs:
        state.ffmpegRenderCount > 0
          ? Number((state.ffmpegDurationSumMs / state.ffmpegRenderCount).toFixed(2))
          : 0,
      aiRequestsTotal: state.aiRequestsTotal,
      aiErrorsTotal: state.aiErrorsTotal,
      aiRateLimitsTotal: state.aiRateLimitsTotal,
      aiEstimatedCostMicroUsd: state.aiEstimatedCostMicroUsd,
    },
    financial: {
      creditReservationFailuresTotal: state.creditReservationFailuresTotal,
      paymentWebhookFailuresTotal: state.paymentWebhookFailuresTotal,
      paymentWebhookDuplicatesTotal: state.paymentWebhookDuplicatesTotal,
      windowWebhookFailures: webhookFailureTimestamps.length,
      ledgerDiscrepanciesActive: state.ledgerDiscrepanciesActive,
      emergencyShutdownActive: process.env.ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN === 'true',
      recoveryModeActive: process.env.ZUNOWAVE_RECOVERY_MODE === 'true',
    },
    worker: {
      jobsCompletedTotal: state.jobsCompletedTotal,
      jobsFailedTotal: state.jobsFailedTotal,
      windowJobFailures: workerFailureTimestamps.length,
    },
    process: {
      uptimeSec: Math.round(process.uptime()),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
    },
  };
}

function transitionAlert(
  id: string,
  severity: AlertCondition['severity'],
  firing: boolean,
  summary: string,
  threshold: string,
  observedValue: number | boolean,
  nowIso: string
): AlertCondition {
  const prev = alertStates.get(id);
  const lastTransitionAt =
    !prev || prev.firing !== firing ? nowIso : prev.lastTransitionAt;
  alertStates.set(id, { firing, lastTransitionAt });
  return {
    id,
    severity,
    firing,
    status: firing ? 'FIRING' : 'RESOLVED',
    summary,
    threshold,
    observedValue,
    lastTransitionAt,
  };
}

/**
 * Evaluates operational alerts using 5-minute sliding windows with minimum volume gates
 * and automatic recovery when conditions clear.
 */
export function evaluateOperationalAlerts(
  snapshot?: MetricsSnapshot,
  nowMs = Date.now()
): AlertCondition[] {
  const s = snapshot ?? getMetricsSnapshot(nowMs);
  const nowIso = new Date(nowMs).toISOString();

  const apiErrorFiring =
    s.http.windowRequests >= MIN_API_OBSERVATION_VOLUME && s.http.windowErrorRate > 0.05;

  return [
    transitionAlert(
      'ALT-API-5XX',
      'CRITICAL',
      apiErrorFiring,
      'Elevated HTTP 5xx API error rate (>5% in 5m window)',
      `windowRequests >= ${MIN_API_OBSERVATION_VOLUME} AND windowErrorRate > 0.05`,
      s.http.windowErrorRate,
      nowIso
    ),
    transitionAlert(
      'ALT-LEDGER-DRIFT',
      'CRITICAL',
      s.financial.ledgerDiscrepanciesActive > 0,
      'Unresolved financial ledger discrepancy detected',
      'ledgerDiscrepanciesActive > 0',
      s.financial.ledgerDiscrepanciesActive,
      nowIso
    ),
    transitionAlert(
      'ALT-WEBHOOK-FAIL',
      'HIGH',
      s.financial.windowWebhookFailures >= 3,
      'Repeated payment webhook failures (>=3 in 5m window)',
      'windowWebhookFailures >= 3',
      s.financial.windowWebhookFailures,
      nowIso
    ),
    transitionAlert(
      'ALT-WORKER-FAIL',
      'HIGH',
      s.worker.windowJobFailures >= 3,
      'Repeated worker job failures (>=3 in 5m window)',
      'windowJobFailures >= 3',
      s.worker.windowJobFailures,
      nowIso
    ),
    transitionAlert(
      'ALT-SHUTDOWN-ACTIVE',
      'HIGH',
      s.financial.emergencyShutdownActive,
      'Emergency AI generation shutdown is active',
      'ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN == true',
      s.financial.emergencyShutdownActive,
      nowIso
    ),
    transitionAlert(
      'ALT-RECOVERY-MODE',
      'HIGH',
      s.financial.recoveryModeActive,
      'Fail-closed disaster recovery mode is active',
      'ZUNOWAVE_RECOVERY_MODE == true',
      s.financial.recoveryModeActive,
      nowIso
    ),
  ];
}

export function renderPrometheusMetrics(): string {
  const s = getMetricsSnapshot();
  return [
    `# TYPE zunowave_http_requests_total counter`,
    `zunowave_http_requests_total ${s.http.requestsTotal}`,
    `# TYPE zunowave_http_errors_total counter`,
    `zunowave_http_errors_total ${s.http.errorsTotal}`,
    `# TYPE zunowave_http_window_error_rate gauge`,
    `zunowave_http_window_error_rate ${s.http.windowErrorRate}`,
    `# TYPE zunowave_http_active_requests gauge`,
    `zunowave_http_active_requests ${s.http.activeRequests}`,
    `# TYPE zunowave_http_p95_latency_ms gauge`,
    `zunowave_http_p95_latency_ms ${s.http.p95LatencyMs}`,
    `# TYPE zunowave_auth_failures_total counter`,
    `zunowave_auth_failures_total ${s.http.authFailuresTotal}`,
    `# TYPE zunowave_ffmpeg_render_failures_total counter`,
    `zunowave_ffmpeg_render_failures_total ${s.mediaAndAi.ffmpegRenderFailuresTotal}`,
    `# TYPE zunowave_ai_provider_errors_total counter`,
    `zunowave_ai_provider_errors_total ${s.mediaAndAi.aiErrorsTotal}`,
    `# TYPE zunowave_ledger_discrepancies_active gauge`,
    `zunowave_ledger_discrepancies_active ${s.financial.ledgerDiscrepanciesActive}`,
    `# TYPE zunowave_payment_webhook_failures_window gauge`,
    `zunowave_payment_webhook_failures_window ${s.financial.windowWebhookFailures}`,
    `# TYPE zunowave_worker_job_failures_window gauge`,
    `zunowave_worker_job_failures_window ${s.worker.windowJobFailures}`,
    `# TYPE process_resident_memory_bytes gauge`,
    `process_resident_memory_bytes ${s.process.rssBytes}`,
  ].join('\n');
}
