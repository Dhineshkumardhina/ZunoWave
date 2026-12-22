import { describe, expect, it } from 'vitest';
import { listAllSocialCapabilities } from './adapters/platformAdapters.ts';
import {
  assertSafeRedirectUri,
  consumeOAuthState,
  createOAuthState,
  decryptToken,
  encryptToken,
  generatePkcePair,
} from './security/tokenVault.ts';

describe('Phase 8B OAuth Security & Token Vault Unit Tests', () => {
  it('encrypts and decrypts tokens with AES-256-GCM and random IVs', () => {
    const plain = 'ya29.super-secret-oauth-token';
    const enc1 = encryptToken(plain);
    const enc2 = encryptToken(plain);
    expect(enc1.ciphertext).not.toBe(plain);
    expect(enc1.ivHex).not.toBe(enc2.ivHex);
    expect(decryptToken(enc1)).toBe(plain);
  });

  it('generates valid PKCE S256 challenge and blocks unsafe redirect URIs', () => {
    const pkce = generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThan(20);
    expect(pkce.codeChallenge).not.toBe(pkce.codeVerifier);

    expect(() => assertSafeRedirectUri('https://evil-attacker.com/cb')).toThrow(
      /application origin/
    );
    expect(assertSafeRedirectUri('http://localhost:3000/publishing')).toContain(
      'localhost:3000'
    );
  });

  it('prevents OAuth state replay and cross-user hijacking', async () => {
    const rec = await createOAuthState({
      workspaceId: 'ws-1',
      userId: 'user-a',
      platform: 'YOUTUBE',
      redirectUri: 'http://localhost:3000/publishing',
    });

    // Wrong user cannot consume state
    await expect(
      consumeOAuthState({
        state: rec.state,
        workspaceId: 'ws-1',
        userId: 'user-attacker',
        platform: 'YOUTUBE',
      })
    ).rejects.toThrow(/does not match/);

    // Re-create and consume once cleanly, then replay fails
    const rec2 = await createOAuthState({
      workspaceId: 'ws-1',
      userId: 'user-a',
      platform: 'YOUTUBE',
      redirectUri: 'http://localhost:3000/publishing',
    });
    const consumed = await consumeOAuthState({
      state: rec2.state,
      workspaceId: 'ws-1',
      userId: 'user-a',
      platform: 'YOUTUBE',
    });
    expect(consumed.platform).toBe('YOUTUBE');

    await expect(
      consumeOAuthState({
        state: rec2.state,
        workspaceId: 'ws-1',
        userId: 'user-a',
        platform: 'YOUTUBE',
      })
    ).rejects.toThrow(/invalid, expired, or already used/);
  });

  it('lists all 6 official social platform adapters accurately', () => {
    const caps = listAllSocialCapabilities();
    expect(caps.map((c) => c.platform)).toEqual([
      'YOUTUBE',
      'INSTAGRAM',
      'FACEBOOK',
      'TIKTOK',
      'LINKEDIN',
      'X',
    ]);
  });
});
