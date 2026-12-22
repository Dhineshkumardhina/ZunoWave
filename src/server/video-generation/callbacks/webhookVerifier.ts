import crypto from 'crypto';
import { HttpError } from '../../http/errors.ts';

function getWebhookSecret(providerKey: string): string {
  const specific =
    providerKey === 'runway'
      ? process.env.RUNWAY_WEBHOOK_SECRET?.trim()
      : process.env.VERTEX_WEBHOOK_SECRET?.trim();
  return specific || process.env.VIDEO_WEBHOOK_SECRET?.trim() || 'zunowave-dev-video-webhook-secret';
}

export function signVideoWebhookPayload(
  providerKey: string,
  rawBody: string,
  timestampSec: number
): string {
  const secret = getWebhookSecret(providerKey);
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
}

export function verifyVideoWebhookSignature(params: {
  providerKey: string;
  rawBody: string;
  signatureHeader: string | undefined;
  timestampHeader: string | undefined;
  maxAgeSec?: number;
}): void {
  const maxAge = params.maxAgeSec ?? 300;
  const ts = Number(params.timestampHeader);
  if (!Number.isFinite(ts)) {
    throw new HttpError(401, 'INVALID_WEBHOOK_TIMESTAMP', 'Missing or invalid webhook timestamp.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > maxAge) {
    throw new HttpError(401, 'WEBHOOK_REPLAY_EXPIRED', 'Webhook timestamp outside replay window.');
  }

  const sig = params.signatureHeader?.trim() || '';
  const expected = signVideoWebhookPayload(params.providerKey, params.rawBody, ts);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');

  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new HttpError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook HMAC signature mismatch.');
  }
}
