export type ApiErrorCode =
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR'
  | 'INVALID_JSON'
  | 'EMPTY_RESPONSE';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorCode;

  constructor(message: string, status: number, code: ApiErrorCode = 'HTTP_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  public get isNetworkError(): boolean {
    return this.code === 'NETWORK_ERROR';
  }
}

const SENSITIVE_ERROR_PATTERN =
  /(stack|at\s+\S+\s+\(|econnrefused|enotfound|postgres|sql|prisma|secret|api[_-]?key|bearer\s+|c:\\|\/usr\/|\/var\/|node_modules)/i;

function sanitizeErrorMessage(raw: unknown, status: number): string {
  const fallback =
    status >= 500
      ? `Service temporarily unavailable (${status}). Please try again.`
      : `Request failed (${status}).`;

  if (typeof raw !== 'string') {
    return fallback;
  }

  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 240 || SENSITIVE_ERROR_PATTERN.test(trimmed)) {
    return fallback;
  }

  return trimmed;
}

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

export async function postJson<TRequest, TResponse>(
  url: string,
  payload: TRequest
): Promise<TResponse> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError(
      'Unable to reach the server. Check your connection and try again.',
      0,
      'NETWORK_ERROR'
    );
  }

  let rawText: string;
  try {
    rawText = await response.text();
  } catch {
    throw new ApiError(
      'Failed to read response from server.',
      response.status,
      'NETWORK_ERROR'
    );
  }

  const trimmed = rawText.trim();
  const parsed = trimmed ? tryParseJson(trimmed) : { ok: false as const };

  if (!response.ok) {
    const errorPayload =
      parsed.ok && parsed.value && typeof parsed.value === 'object'
        ? (parsed.value as { error?: unknown; message?: unknown })
        : null;
    const rawMessage = errorPayload?.error ?? errorPayload?.message;
    throw new ApiError(
      sanitizeErrorMessage(rawMessage, response.status),
      response.status,
      'HTTP_ERROR'
    );
  }

  if (!trimmed) {
    throw new ApiError(
      'Server returned an empty response.',
      response.status,
      'EMPTY_RESPONSE'
    );
  }

  if (!parsed.ok) {
    throw new ApiError(
      'Server returned an unexpected response format.',
      response.status,
      'INVALID_JSON'
    );
  }

  return parsed.value as TResponse;
}
