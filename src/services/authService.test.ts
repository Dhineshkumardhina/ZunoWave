import { describe, expect, it } from 'vitest';
import { mockAuthService } from './authService';

describe('mockAuthService validation', () => {
  it('rejects empty or malformed email on signIn', async () => {
    const empty = await mockAuthService.signIn('', '123456');
    expect(empty.ok).toBe(false);

    const malformed = await mockAuthService.signIn('not-an-email', '123456');
    expect(malformed.ok).toBe(false);
  });

  it('rejects short passwords on signIn and accepts valid credentials', async () => {
    const shortPw = await mockAuthService.signIn('maya@zunowave.ai', '123');
    expect(shortPw.ok).toBe(false);

    const valid = await mockAuthService.signIn('  maya@zunowave.ai  ', 'secret123');
    expect(valid.ok).toBe(true);
    expect(valid.email).toBe('maya@zunowave.ai');
  });

  it('validates required name, email, and minimum password length on signUp', async () => {
    expect((await mockAuthService.signUp('   ', 'a@b.com', '123456')).ok).toBe(false);
    expect((await mockAuthService.signUp('Maya', 'bad', '123456')).ok).toBe(false);
    expect((await mockAuthService.signUp('Maya', 'maya@zunowave.ai', '12345')).ok).toBe(false);

    const ok = await mockAuthService.signUp('Maya Lin', 'maya@zunowave.ai', '123456');
    expect(ok.ok).toBe(true);
  });

  it('generates reset token and validates password confirmation', async () => {
    const req = await mockAuthService.requestPasswordReset('maya@zunowave.ai');
    expect(req.ok).toBe(true);
    expect(req.resetToken).toMatch(/^ZW-RESET-\d{4}$/);

    const mismatch = await mockAuthService.resetPassword(req.resetToken!, 'abcdef', 'xyz123');
    expect(mismatch.ok).toBe(false);

    const emptyToken = await mockAuthService.resetPassword('  ', 'abcdef', 'abcdef');
    expect(emptyToken.ok).toBe(false);

    const done = await mockAuthService.resetPassword(req.resetToken!, 'abcdef', 'abcdef');
    expect(done.ok).toBe(true);
  });
});
