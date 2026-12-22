import { APIError, betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { prisma } from '../db/prisma.ts';
import { deliverAuthEmail } from './emailSink.ts';

const isProd = process.env.NODE_ENV === 'production';

function resolveAuthSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (secret && secret.length >= 32) {
    return secret;
  }
  if (isProd) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set to at least 32 characters in production.'
    );
  }
  return 'zunowave-dev-only-fallback-secret-do-not-use-in-prod-32bytes';
}

const baseURL =
  process.env.BETTER_AUTH_URL?.trim() ||
  process.env.APP_URL?.trim() ||
  'http://localhost:3000';

const trustedOrigins = Array.from(
  new Set([
    baseURL,
    ...(process.env.APP_URL ? [process.env.APP_URL.trim()] : []),
    ...(!isProd ? ['http://localhost:3000', 'http://127.0.0.1:3000'] : []),
  ])
);

const useHttpsCookies = isProd && baseURL.startsWith('https://');

export const auth = betterAuth({
  appName: 'ZunoWave',
  baseURL,
  basePath: '/api/auth',
  secret: resolveAuthSecret(),
  trustedOrigins,
  database: prismaAdapter(prisma, {
    provider: 'postgresql',
  }),
  user: {
    additionalFields: {
      status: {
        type: 'string',
        required: false,
        defaultValue: 'ACTIVE',
        input: false,
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    autoSignIn: true,
    requireEmailVerification: false,
    resetPasswordTokenExpiresIn: 60 * 30,
    async sendResetPassword({ user, url, token }) {
      await deliverAuthEmail({
        type: 'password-reset',
        to: user.email,
        url,
        token,
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60,
    async sendVerificationEmail({ user, url, token }) {
      await deliverAuthEmail({
        type: 'email-verification',
        to: user.email,
        url,
        token,
      });
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    cookieCache: {
      enabled: false,
    },
  },
  databaseHooks: {
    session: {
      create: {
        async before(session) {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { status: true, deletedAt: true },
          });
          if (!user || user.deletedAt !== null || user.status !== 'ACTIVE') {
            throw new APIError('FORBIDDEN', {
              message: 'Account is not active.',
            });
          }
          return { data: session };
        },
      },
    },
  },
  // Rate limiting is enforced uniformly at the Express edge by createAuthRateLimiter
  // so limits are configurable per environment and consistently return standard headers.
  rateLimit: {
    enabled: false,
  },
  advanced: {
    database: {
      generateId: 'uuid',
    },
    useSecureCookies: useHttpsCookies,
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: 'lax',
      secure: useHttpsCookies,
      path: '/',
    },
  },
});
