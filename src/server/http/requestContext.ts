import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { extractTraceId, logStructured } from '../observability/logger.ts';
import {
  decrementActiveRequests,
  incrementActiveRequests,
  recordHttpRequest,
} from '../observability/metrics.ts';

export interface RequestWithId extends Request {
  requestId?: string;
  traceId?: string;
}

/**
 * Attaches X-Request-Id and X-Trace-Id correlation headers, tracks HTTP metrics,
 * and emits redacted structured JSON access logs.
 */
export function requestContextMiddleware(
  req: RequestWithId,
  res: Response,
  next: NextFunction
): void {
  const incomingId = req.header('x-request-id');
  const requestId =
    incomingId && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId)
      ? incomingId
      : crypto.randomUUID();
  const traceId = extractTraceId(req.header('traceparent'));

  req.requestId = requestId;
  req.traceId = traceId;
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Trace-Id', traceId);

  incrementActiveRequests();
  const startedAt = Date.now();

  res.on('finish', () => {
    decrementActiveRequests();
    const durationMs = Date.now() - startedAt;
    recordHttpRequest(res.statusCode, durationMs);

    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    logStructured(level, {
      event: 'http_request',
      requestId,
      traceId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      durationMs,
    });
  });

  next();
}
