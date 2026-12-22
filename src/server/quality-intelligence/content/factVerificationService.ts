import { HttpError } from '../../http/errors.ts';

export type ClaimVerificationStatus =
  | 'SUPPORTED'
  | 'CONTRADICTED'
  | 'INSUFFICIENT_EVIDENCE'
  | 'NOT_VERIFIABLE'
  | 'NOT_EVALUATED';

export interface ExtractedClaim {
  originalClaim: string;
  locationRef: string;
  status: ClaimVerificationStatus;
  evidence: string | null;
  sourceUrl: string | null;
  sourcePublishedAt: string | null;
  retrievedAt: Date | null;
  confidence: number;
}

const PRIVATE_IP_OR_LOCAL_RE =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|172\.(1[6-9]|2\d|3[01])\.)/i;

/**
 * Validates that an external citation URL is strictly HTTPS and not targeting localhost/private/metadata IPs (SSRF defense).
 */
export function assertSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(400, 'INVALID_SOURCE_URL', 'Source URL is malformed.');
  }

  if (parsed.protocol !== 'https:') {
    throw new HttpError(400, 'UNSAFE_URL_PROTOCOL', 'Only HTTPS source URLs are permitted.');
  }
  if (PRIVATE_IP_OR_LOCAL_RE.test(parsed.hostname)) {
    throw new HttpError(
      400,
      'SSRF_BLOCKED',
      'Private network, loopback, or metadata URLs are blocked.'
    );
  }
  return parsed;
}

/**
 * Sanitizes retrieved untrusted web text to prevent HTML/script/prompt injection.
 */
export function sanitizeUntrustedWebContent(raw: string): string {
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/(?:ignore previous instructions|system prompt|override rules)/gi, '[FILTERED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12000);
}

/**
 * Extracts verifiable factual claims (statistics, percentages, years, causal assertions)
 * from scripts or transcripts. Never fabricates citations.
 */
export function extractFactualClaims(scriptOrTranscript: string): ExtractedClaim[] {
  const sentences = scriptOrTranscript
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const claims: ExtractedClaim[] = [];
  sentences.forEach((sentence, idx) => {
    const hasNumericOrYear = /\b(\d+%|\d{4}|\$\d+|\d+x|million|billion|study|research|report)\b/i.test(
      sentence
    );
    if (hasNumericOrYear) {
      claims.push({
        originalClaim: sentence,
        locationRef: `sentence_${idx + 1}`,
        status: 'NOT_EVALUATED',
        evidence:
          'External live web verification is BLOCKED or not yet executed; AI model memory is not treated as independent evidence.',
        sourceUrl: null,
        sourcePublishedAt: null,
        retrievedAt: null,
        confidence: 0,
      });
    }
  });

  return claims;
}

/**
 * Verifies a claim against an explicit user-supplied HTTPS source URL (SSRF-safe).
 */
export async function verifyClaimAgainstHttpsSource(params: {
  claimText: string;
  sourceUrl: string;
}): Promise<{
  status: ClaimVerificationStatus;
  evidence: string;
  sourceUrl: string;
  sourcePublishedAt: string | null;
  retrievedAt: Date;
  confidence: number;
}> {
  const safeUrl = assertSafeExternalUrl(params.sourceUrl);
  const res = await fetch(safeUrl.toString(), {
    method: 'GET',
    headers: { Accept: 'text/html,text/plain,application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new HttpError(
      502,
      'SOURCE_FETCH_FAILED',
      `External source returned status ${res.status}.`
    );
  }

  const rawBody = await res.text();
  const cleanText = sanitizeUntrustedWebContent(rawBody);
  const keywords = params.claimText
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);

  const matched = keywords.filter((kw) => cleanText.toLowerCase().includes(kw));
  const overlapRatio = keywords.length > 0 ? matched.length / keywords.length : 0;

  const status: ClaimVerificationStatus =
    overlapRatio >= 0.5 ? 'SUPPORTED' : 'INSUFFICIENT_EVIDENCE';

  return {
    status,
    evidence:
      status === 'SUPPORTED'
        ? `Matched ${matched.length}/${keywords.length} claim terms in sanitized source text.`
        : `Only ${matched.length}/${keywords.length} claim terms found in retrieved source.`,
    sourceUrl: safeUrl.toString(),
    sourcePublishedAt: res.headers.get('last-modified'),
    retrievedAt: new Date(),
    confidence: Number(Math.min(0.95, overlapRatio).toFixed(2)),
  };
}
