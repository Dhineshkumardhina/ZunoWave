export interface MetricsSnapshot {
  http: {
    requestsTotal: number;
    errorsTotal: number;
    activeRequests: number;
    authFailuresTotal: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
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
    ledgerDiscrepanciesTotal: number;
    emergencyShutdownActive: boolean;
  };
  worker: {
    jobsCompletedTotal: number;
    jobsFailedTotal: number;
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
  summary: string;
  threshold: string;
}

const MAX_LATENCY_SAMPLES = 500;
const httpLatencies: number[] = [];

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
  ledgerDiscrepanciesTotal: 0,
  jobsCompletedTotal: 0,
  jobsFailedTotal: 0,
};

export function incrementActiveRequests(): void {
  state.activeRequests++;
}

export function decrementActiveRequests(): void {
  state.activeRequests = Math.max(0, state.activeRequests - 1);
}

export function recordHttpRequest(statusCode: number, durationMs: number): void {
  state.requestsTotal++;
  state.latencySumMs += durationMs;
  if (httpLatencies.length >= MAX_LATENCY_SAMPLES) {
    httpLatencies.shift();
  }
  httpLatencies.push(durationMs);

  if (statusCode >= 500) {
    state.errorsTotal++;
  }
  if (statusCode === 401 || statusCode === 403) {
    state.authFailuresTotal++;
  }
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
  kind: 'RESERVATION_FAILURE' | 'WEBHOOK_FAILURE' | 'WEBHOOK_DUPLICATE' | 'LEDGER_DISCREPANCY'
): void {
  if (kind === 'RESERVATION_FAILURE') state.creditReservationFailuresTotal++;
  if (kind === 'WEBHOOK_FAILURE') state.paymentWebhookFailuresTotal++;
  if (kind === 'WEBHOOK_DUPLICATE') state.paymentWebhookDuplicatesTotal++;
  if (kind === 'LEDGER_DISCREPANCY') state.ledgerDiscrepanciesTotal++;
}

export function recordWorkerJob(success: boolean): void {
  if (success) state.jobsCompletedTotal++;
  else state.jobsFailedTotal++;
}

export function getMetricsSnapshot(): MetricsSnapshot {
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
      ledgerDiscrepanciesTotal: state.ledgerDiscrepanciesTotal,
      emergencyShutdownActive: process.env.ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN === 'true',
    },
    worker: {
      jobsCompletedTotal: state.jobsCompletedTotal,
      jobsFailedTotal: state.jobsFailedTotal,
    },
    process: {
      uptimeSec: Math.round(process.uptime()),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
    },
  };
}

export function evaluateOperationalAlerts(snapshot = getMetricsSnapshot()): AlertCondition[] {
  const errorRate =
    snapshot.http.requestsTotal > 20
      ? snapshot.http.errorsTotal / snapshot.http.requestsTotal
      : 0;

  return [
    {
      id: 'ALT-API-5XX',
      severity: 'CRITICAL',
      firing: errorRate > 0.05,
      summary: 'Elevated HTTP 5xx API error rate (>5%)',
      threshold: 'errorRate > 0.05 (min 20 reqs)',
    },
    {
      id: 'ALT-LEDGER-DRIFT',
      severity: 'CRITICAL',
      firing: snapshot.financial.ledgerDiscrepanciesTotal > 0,
      summary: 'Financial ledger discrepancy detected',
      threshold: 'ledgerDiscrepanciesTotal > 0',
    },
    {
      id: 'ALT-WEBHOOK-FAIL',
      severity: 'HIGH',
      firing: snapshot.financial.paymentWebhookFailuresTotal >= 3,
      summary: 'Repeated payment webhook signature/processing failures',
      threshold: 'paymentWebhookFailuresTotal >= 3',
    },
    {
      id: 'ALT-SHUTDOWN-ACTIVE',
      severity: 'HIGH',
      firing: snapshot.financial.emergencyShutdownActive,
      summary: 'Emergency AI generation shutdown is currently active',
      threshold: 'ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN == true',
    },
  ];
}

export function renderPrometheusMetrics(): string {
  const s = getMetricsSnapshot();
  return [
    `# TYPE zunowave_http_requests_total counter`,
    `zunowave_http_requests_total ${s.http.requestsTotal}`,
    `# TYPE zunowave_http_errors_total counter`,
    `zunowave_http_errors_total ${s.http.errorsTotal}`,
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
    `# TYPE zunowave_ledger_discrepancies_total counter`,
    `zunowave_ledger_discrepancies_total ${s.financial.ledgerDiscrepanciesTotal}`,
    `# TYPE zunowave_payment_webhook_failures_total counter`,
    `zunowave_payment_webhook_failures_total ${s.financial.paymentWebhookFailuresTotal}`,
    `# TYPE zunowave_worker_jobs_completed_total counter`,
    `zunowave_worker_jobs_completed_total ${s.worker.jobsCompletedTotal}`,
    `# TYPE process_resident_memory_bytes gauge`,
    `process_resident_memory_bytes ${s.process.rssBytes}`,
  ].join('\n');
}
