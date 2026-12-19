import { WorkspaceId } from '../types';

export interface MockAuthResult {
  ok: boolean;
  message: string;
  email?: string;
  resetToken?: string;
}

/**
 * Clearly labelled MOCK authentication adapter for frontend prototype flows.
 * Replace this module with a real backend identity provider (Firebase Auth,
 * OIDC/SAML, or session-cookie API) before production launch.
 */
export const mockAuthService = {
  async signIn(email: string, password: string): Promise<MockAuthResult> {
    if (!email.trim() || !email.includes('@')) {
      return { ok: false, message: 'Enter a valid work email address.' };
    }
    if (password.length > 0 && password.length < 4) {
      return { ok: false, message: 'Mock password must be at least 4 characters.' };
    }
    return {
      ok: true,
      email: email.trim(),
      message: 'Signed in using local mock authentication session.',
    };
  },

  async signUp(name: string, email: string, password: string): Promise<MockAuthResult> {
    if (!name.trim()) {
      return { ok: false, message: 'Full name is required.' };
    }
    if (!email.trim() || !email.includes('@')) {
      return { ok: false, message: 'Enter a valid email address.' };
    }
    if (password.length < 6) {
      return { ok: false, message: 'Choose a password of at least 6 characters.' };
    }
    return {
      ok: true,
      email: email.trim(),
      message: 'Local mock account created. Proceeding to workspace onboarding.',
    };
  },

  async requestPasswordReset(email: string): Promise<MockAuthResult> {
    if (!email.trim() || !email.includes('@')) {
      return { ok: false, message: 'Enter the email address associated with your account.' };
    }
    const token = `ZW-RESET-${Math.floor(1000 + Math.random() * 9000)}`;
    return {
      ok: true,
      email: email.trim(),
      resetToken: token,
      message: `Mock reset code generated (${token}). No real email was sent.`,
    };
  },

  async resetPassword(token: string, nextPassword: string, confirmPassword: string): Promise<MockAuthResult> {
    if (!token.trim()) {
      return { ok: false, message: 'Enter the mock reset code.' };
    }
    if (nextPassword.length < 6) {
      return { ok: false, message: 'New password must be at least 6 characters.' };
    }
    if (nextPassword !== confirmPassword) {
      return { ok: false, message: 'Passwords do not match.' };
    }
    return {
      ok: true,
      message: 'Mock password updated locally. You can now sign in.',
    };
  },

  describeWorkspaceOnboarding(type: WorkspaceId): string {
    switch (type) {
      case 'personal':
        return 'Configured for solo creators with simplified review and asset views.';
      case 'agency':
        return 'Configured for multi-client brand isolation and agency role menus.';
      default:
        return 'Configured for internal marketing teams with QA approval gates.';
    }
  },
};
