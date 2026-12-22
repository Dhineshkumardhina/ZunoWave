import { WorkspaceId } from '../types';

export interface AuthUserSummary {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export interface AuthResult {
  ok: boolean;
  message: string;
  user?: AuthUserSummary;
}

export interface SessionSnapshot {
  authenticated: boolean;
  user?: AuthUserSummary;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const text = await response.text();
    if (!text.trim()) return fallback;
    const data = JSON.parse(text) as { message?: string; error?: string };
    const candidate = data.message || data.error;
    if (typeof candidate === 'string' && candidate.trim().length > 0 && candidate.length <= 200) {
      return candidate.trim();
    }
  } catch {
    // Fall back to safe generic message
  }
  return fallback;
}

/**
 * Production authentication client backed by Better Auth (/api/auth/*).
 * Uses HttpOnly, SameSite cookies via credentials: 'include' and never stores
 * session tokens or passwords in localStorage.
 */
export const authService = {
  async getSession(): Promise<SessionSnapshot> {
    try {
      const response = await fetch('/api/auth/get-session', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        return { authenticated: false };
      }
      const data = (await response.json()) as {
        user?: AuthUserSummary;
        session?: { id: string };
      } | null;
      if (!data?.user || !data?.session) {
        return { authenticated: false };
      }
      return {
        authenticated: true,
        user: {
          id: data.user.id,
          email: data.user.email,
          name: data.user.name,
          emailVerified: Boolean(data.user.emailVerified),
        },
      };
    } catch {
      return { authenticated: false };
    }
  },

  async signIn(email: string, password: string): Promise<AuthResult> {
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      return { ok: false, message: 'Enter a valid work email address.' };
    }
    if (!password || password.length < 8) {
      return { ok: false, message: 'Password must be at least 8 characters.' };
    }

    try {
      const response = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password }),
      });

      if (!response.ok) {
        if (response.status === 429) {
          return {
            ok: false,
            message: 'Too many authentication attempts. Please try again later.',
          };
        }
        if (response.status === 403) {
          return {
            ok: false,
            message: await parseErrorMessage(response, 'Account is not active.'),
          };
        }
        // Generic credential error prevents account enumeration
        return { ok: false, message: 'Invalid email or password.' };
      }

      const data = (await response.json()) as { user?: AuthUserSummary };
      return {
        ok: true,
        user: data.user,
        message: 'Signed in securely.',
      };
    } catch {
      return { ok: false, message: 'Unable to reach authentication server.' };
    }
  },

  async signUp(name: string, email: string, password: string): Promise<AuthResult> {
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanName) {
      return { ok: false, message: 'Full name is required.' };
    }
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      return { ok: false, message: 'Enter a valid email address.' };
    }
    if (password.length < 8) {
      return { ok: false, message: 'Choose a password of at least 8 characters.' };
    }

    try {
      const response = await fetch('/api/auth/sign-up/email', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          email: cleanEmail,
          password,
        }),
      });

      if (!response.ok) {
        if (response.status === 429) {
          return {
            ok: false,
            message: 'Too many registration attempts. Please try again later.',
          };
        }
        const message = await parseErrorMessage(
          response,
          'Unable to create account. Check your details and try again.'
        );
        return { ok: false, message };
      }

      const data = (await response.json()) as { user?: AuthUserSummary };
      return {
        ok: true,
        user: data.user,
        message: 'Account created. Check your inbox to verify your email address.',
      };
    } catch {
      return { ok: false, message: 'Unable to reach authentication server.' };
    }
  },

  async signOut(): Promise<void> {
    try {
      await fetch('/api/auth/sign-out', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
    } catch {
      // Clear local UI state even if network fails
    }
  },

  async requestPasswordReset(email: string): Promise<AuthResult> {
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      return { ok: false, message: 'Enter the email address associated with your account.' };
    }

    try {
      const redirectTo = `${window.location.origin}/auth`;
      const response = await fetch('/api/auth/request-password-reset', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email: cleanEmail, redirectTo }),
      });

      if (response.status === 429) {
        return {
          ok: false,
          message: 'Too many reset requests. Please try again later.',
        };
      }

      // Always return a generic success message to prevent account enumeration
      return {
        ok: true,
        message:
          'If an account exists for that email, a password reset link and token have been sent.',
      };
    } catch {
      return { ok: false, message: 'Unable to reach authentication server.' };
    }
  },

  async resetPassword(
    token: string,
    nextPassword: string,
    confirmPassword: string
  ): Promise<AuthResult> {
    const cleanToken = token.trim();
    if (!cleanToken) {
      return { ok: false, message: 'Enter the password reset token.' };
    }
    if (nextPassword.length < 8) {
      return { ok: false, message: 'New password must be at least 8 characters.' };
    }
    if (nextPassword !== confirmPassword) {
      return { ok: false, message: 'Passwords do not match.' };
    }

    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ token: cleanToken, newPassword: nextPassword }),
      });

      if (!response.ok) {
        const message = await parseErrorMessage(
          response,
          'Reset token is invalid or has expired.'
        );
        return { ok: false, message };
      }

      return {
        ok: true,
        message: 'Password updated successfully. You can now sign in.',
      };
    } catch {
      return { ok: false, message: 'Unable to reach authentication server.' };
    }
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
