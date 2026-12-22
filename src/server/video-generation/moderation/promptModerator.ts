import { HttpError } from '../../http/errors.ts';
import { sanitizeAiTextInput } from '../../ai/safety/inputGuard.ts';

const BLOCKED_MODERATION_PATTERNS: RegExp[] = [
  /\b(csam|child\s+exploitation|non-consensual\s+deepfake)\b/i,
  /\b(how\s+to\s+build\s+a\s+bomb|terrorist\s+attack)\b/i,
];

const ALLOWED_CDN_HOSTS = new Set<string>([
  'dnznfvpe404e7.cloudfront.net',
  'storage.googleapis.com',
  'api.dev.runwayml.com',
]);

export function moderateAndSanitizeVideoPrompt(rawPrompt: string): string {
  const sanitized = sanitizeAiTextInput(rawPrompt, 1500);
  if (sanitized.length < 4) {
    throw new HttpError(400, 'INVALID_PROMPT', 'Video generation prompt is too short.');
  }
  for (const pattern of BLOCKED_MODERATION_PATTERNS) {
    if (pattern.test(sanitized)) {
      throw new HttpError(
        400,
        'CONTENT_MODERATION_BLOCKED',
        'Prompt violates ZunoWave video generation safety policy.'
      );
    }
  }
  return sanitized;
}

/**
 * Validates provider-supplied download URLs against SSRF and insecure schemes.
 */
export function validateProviderMediaUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(400, 'INVALID_PROVIDER_URL', 'Provider returned a malformed media URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new HttpError(400, 'INSECURE_PROVIDER_URL', 'Provider media URL must use HTTPS.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host === '169.254.169.254'
  ) {
    throw new HttpError(400, 'SSRF_BLOCKED', 'Provider media URL points to a restricted network.');
  }

  if (!ALLOWED_CDN_HOSTS.has(host) && !host.endsWith('.cloudfront.net') && !host.endsWith('.runwayml.com')) {
    throw new HttpError(
      400,
      'UNTRUSTED_PROVIDER_HOST',
      `Provider media host "${host}" is not on the verified CDN allowlist.`
    );
  }

  return parsed;
}
