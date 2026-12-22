export interface AuthEmailMessage {
  type: 'email-verification' | 'password-reset';
  to: string;
  url: string;
  token: string;
  sentAt: string;
}

const MAX_OUTBOX = 50;
const devOutbox: AuthEmailMessage[] = [];

/**
 * Auth email delivery adapter.
 * - Never prints raw verification/reset tokens to logs or stdout.
 * - In non-production environments, stores messages in a bounded in-memory
 *   outbox so automated security tests can verify delivery end-to-end.
 * - In production, wire SMTP / transactional email provider (Resend, Postmark, SES).
 */
export async function deliverAuthEmail(
  message: Omit<AuthEmailMessage, 'sentAt'>
): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    devOutbox.unshift({
      ...message,
      sentAt: new Date().toISOString(),
    });
    if (devOutbox.length > MAX_OUTBOX) {
      devOutbox.length = MAX_OUTBOX;
    }
    return;
  }

  // Production hook: replace with configured SMTP / transactional email transport.
  // Intentionally does NOT log tokens or URLs.
}

export function getCapturedAuthEmails(
  email?: string,
  type?: AuthEmailMessage['type']
): AuthEmailMessage[] {
  if (process.env.NODE_ENV === 'production') {
    return [];
  }
  return devOutbox.filter((msg) => {
    if (email && msg.to.toLowerCase() !== email.toLowerCase()) return false;
    if (type && msg.type !== type) return false;
    return true;
  });
}

export function clearCapturedAuthEmails(): void {
  devOutbox.length = 0;
}
