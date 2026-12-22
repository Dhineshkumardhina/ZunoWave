import { HttpError } from '../../http/errors.ts';

export type AiErrorCategory =
  | 'UNCONFIGURED'
  | 'INVALID_MODEL'
  | 'INVALID_INPUT'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'SAFETY_BLOCKED'
  | 'MALFORMED_OUTPUT'
  | 'PROVIDER_UNAVAILABLE';

export class AiServiceError extends HttpError {
  public readonly category: AiErrorCategory;
  public readonly retryable: boolean;

  constructor(
    status: number,
    code: string,
    message: string,
    category: AiErrorCategory,
    retryable = false
  ) {
    super(status, code, message);
    this.name = 'AiServiceError';
    this.category = category;
    this.retryable = retryable;
  }
}

export function sanitizeAiTextInput(raw: string, maxLength: number): string {
  let cleaned = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    const isDisallowedControl =
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127;
    if (!isDisallowedControl) {
      cleaned += raw[i];
    }
  }
  return cleaned.trim().slice(0, maxLength);
}

/**
 * Maps raw Gemini SDK / network / HTTP errors into safe, classified AiServiceErrors
 * without ever leaking API keys, internal URLs, or raw SDK stack traces.
 */
export function classifyGeminiError(err: unknown): AiServiceError {
  if (err instanceof AiServiceError) {
    return err;
  }
  if (err instanceof HttpError) {
    return new AiServiceError(
      err.status,
      err.code,
      err.message,
      err.status === 504 ? 'TIMEOUT' : 'PROVIDER_UNAVAILABLE',
      err.status >= 500
    );
  }

  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status =
    err && typeof err === 'object' && 'status' in err && typeof err.status === 'number'
      ? err.status
      : undefined;

  if (name === 'AbortError' || /timeout|timed out|aborted/i.test(msg)) {
    return new AiServiceError(
      504,
      'AI_TIMEOUT',
      'AI provider request timed out. Please retry.',
      'TIMEOUT',
      true
    );
  }

  if (status === 429 || /resource_exhausted|rate limit|quota/i.test(msg)) {
    return new AiServiceError(
      429,
      'AI_UPSTREAM_RATE_LIMIT',
      'AI provider rate limit reached. Please retry shortly.',
      'RATE_LIMITED',
      true
    );
  }

  if (status === 400 || /invalid argument/i.test(msg)) {
    return new AiServiceError(
      400,
      'AI_INVALID_REQUEST',
      'AI request could not be processed with the provided input.',
      'INVALID_INPUT',
      false
    );
  }

  if (status === 401 || status === 403 || /api key|permission denied|unauthorized/i.test(msg)) {
    return new AiServiceError(
      503,
      'AI_PROVIDER_AUTH_ERROR',
      'AI provider credentials are invalid or not authorized.',
      'UNCONFIGURED',
      false
    );
  }

  if (/safety|blocked|prohibited/i.test(msg)) {
    return new AiServiceError(
      422,
      'AI_SAFETY_BLOCKED',
      'The AI request was blocked by safety filters.',
      'SAFETY_BLOCKED',
      false
    );
  }

  return new AiServiceError(
    502,
    'AI_PROVIDER_UNAVAILABLE',
    'AI provider is temporarily unavailable. Please try again.',
    'PROVIDER_UNAVAILABLE',
    true
  );
}
