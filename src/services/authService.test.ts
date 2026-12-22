import { afterEach, describe, expect, it, vi } from 'vitest';
import { authService } from './authService';

describe('authService client validation and HTTP handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates email and minimum 8-char password before calling backend', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    expect((await authService.signIn('', 'StrongPass123')).ok).toBe(false);
    expect((await authService.signIn('not-an-email', 'StrongPass123')).ok).toBe(false);
    expect((await authService.signIn('maya@zunowave.ai', 'short')).ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends credentials: include on signIn and returns generic error on 401', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'User not found' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const res = await authService.signIn('maya@zunowave.ai', 'WrongPassword123');
    expect(res.ok).toBe(false);
    expect(res.message).toBe('Invalid email or password.');
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/auth/sign-in/email',
      expect.objectContaining({ credentials: 'include', method: 'POST' })
    );
  });

  it('surfaces rate-limit 429 cleanly on signIn', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 })
    );

    const res = await authService.signIn('maya@zunowave.ai', 'StrongPass123');
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/too many authentication attempts/i);
  });

  it('validates signUp fields and resetPassword confirmation', async () => {
    expect((await authService.signUp('  ', 'a@b.com', 'StrongPass123')).ok).toBe(false);
    expect((await authService.signUp('Maya', 'bad', 'StrongPass123')).ok).toBe(false);
    expect((await authService.signUp('Maya', 'maya@zunowave.ai', '1234567')).ok).toBe(false);

    expect((await authService.resetPassword('  ', 'StrongPass123', 'StrongPass123')).ok).toBe(false);
    expect((await authService.resetPassword('tok', 'short', 'short')).ok).toBe(false);
    expect((await authService.resetPassword('tok', 'StrongPass123', 'Mismatch123')).ok).toBe(false);
  });

  it('returns anti-enumeration message on requestPasswordReset regardless of account existence', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ status: true }), { status: 200 })
    );

    const res = await authService.requestPasswordReset('unknown@example.com');
    expect(res.ok).toBe(true);
    expect(res.message).toMatch(/if an account exists/i);
  });
});
