import crypto from 'crypto';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|apikey|api_key|authorization|cookie|credential|private_key|privatekey|signedurl|signed_url|signature)/i;

function scrubString(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/X-Amz-Signature=[a-f0-9]+/gi, 'X-Amz-Signature=[REDACTED]')
    .replace(/((?:[?&\s]|^)token=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[REDACTED_API_KEY]');
}

export function redactSensitiveFields<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'string') return scrubString(value) as unknown as T;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveFields(item, depth + 1)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitiveFields(v, depth + 1);
    }
  }
  return out as T;
}

export interface StructuredLogFields {
  event: string;
  requestId?: string;
  traceId?: string;
  jobId?: string;
  workspaceId?: string;
  errorClassification?: string;
  [key: string]: unknown;
}

export function generateTraceId(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function extractTraceId(traceparentHeader?: string): string {
  if (traceparentHeader) {
    const parts = traceparentHeader.trim().split('-');
    if (parts.length === 4 && /^[0-9a-f]{32}$/i.test(parts[1])) {
      return parts[1].toLowerCase();
    }
  }
  return generateTraceId();
}

export function logStructured(level: LogLevel, fields: StructuredLogFields): void {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
    return;
  }
  const safeFields = redactSensitiveFields(fields);
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: process.env.ZUNOWAVE_SERVICE_NAME || 'zunowave-api',
    environment: process.env.NODE_ENV || 'development',
    ...safeFields,
  };
  const line = JSON.stringify(entry);
  if (level === 'error' || level === 'fatal') {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}
