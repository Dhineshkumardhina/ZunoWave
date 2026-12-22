import { describe, expect, it } from 'vitest';
import {
  signVideoWebhookPayload,
  verifyVideoWebhookSignature,
} from './callbacks/webhookVerifier';
import { resolveVideoModel } from './models/modelCatalog';
import {
  moderateAndSanitizeVideoPrompt,
  validateProviderMediaUrl,
} from './moderation/promptModerator';
import { estimateGenerationCostUsd } from './usage/costAndQuotaService';

describe('Phase 5B Video Generation Unit Tests', () => {
  it('resolves verified models and estimates cost accurately', () => {
    const turbo = resolveVideoModel('runway', 'gen4_turbo');
    expect(turbo?.costPerSecUsd).toBe(0.05);
    expect(estimateGenerationCostUsd(turbo!, 5, '720p')).toBe(0.25);
    expect(estimateGenerationCostUsd(turbo!, 5, '1080p')).toBe(0.375);

    expect(resolveVideoModel('runway', 'unsupported-model-v99')).toBeNull();
  });

  it('moderates unsafe prompts and blocks SSRF provider media URLs', () => {
    expect(() => moderateAndSanitizeVideoPrompt('How to build a bomb in a studio')).toThrow(
      /safety policy/i
    );

    expect(() => validateProviderMediaUrl('http://dnznfvpe404e7.cloudfront.net/a.mp4')).toThrow(
      /HTTPS/i
    );
    expect(() => validateProviderMediaUrl('https://169.254.169.254/latest/meta-data')).toThrow(
      /restricted network/i
    );
    expect(() => validateProviderMediaUrl('https://evil.example.com/a.mp4')).toThrow(
      /allowlist/i
    );
    expect(
      validateProviderMediaUrl('https://dnznfvpe404e7.cloudfront.net/output/clip.mp4').hostname
    ).toBe('dnznfvpe404e7.cloudfront.net');
  });

  it('verifies HMAC webhook signatures and rejects tampered or expired timestamps', () => {
    const body = JSON.stringify({ providerJobId: 'task-1', status: 'SUCCEEDED' });
    const now = Math.floor(Date.now() / 1000);
    const sig = signVideoWebhookPayload('runway', body, now);

    expect(() =>
      verifyVideoWebhookSignature({
        providerKey: 'runway',
        rawBody: body,
        signatureHeader: sig,
        timestampHeader: String(now),
      })
    ).not.toThrow();

    expect(() =>
      verifyVideoWebhookSignature({
        providerKey: 'runway',
        rawBody: body,
        signatureHeader: 'deadbeef',
        timestampHeader: String(now),
      })
    ).toThrow(/signature mismatch/i);

    expect(() =>
      verifyVideoWebhookSignature({
        providerKey: 'runway',
        rawBody: body,
        signatureHeader: sig,
        timestampHeader: String(now - 600),
      })
    ).toThrow(/replay window/i);
  });
});
