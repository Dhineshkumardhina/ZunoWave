import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { AccountStatus } from '@prisma/client';
import { prisma } from '../db/prisma.ts';
import { auth } from './auth.ts';
export {
  type ApiRateLimitOptions as AuthRateLimitOptions,
  createAuthRateLimiter,
} from '../http/rateLimit.ts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  status: AccountStatus;
}

export interface AuthenticatedSession {
  id: string;
  userId: string;
  expiresAt: Date;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
  authSession?: AuthenticatedSession;
}

/**
 * Verifies the Better Auth session cookie against PostgreSQL, enforces
 * expiration, and confirms the user account is ACTIVE and not soft-deleted.
 */
export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!result?.session || !result?.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: result.user.id },
      select: {
        id: true,
        email: true,
        name: true,
        emailVerified: true,
        status: true,
        deletedAt: true,
      },
    });

    if (!dbUser || dbUser.deletedAt !== null) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (dbUser.status !== AccountStatus.ACTIVE) {
      res.status(403).json({ error: 'Account is suspended or disabled.' });
      return;
    }

    req.authUser = {
      id: dbUser.id,
      email: dbUser.email,
      name: dbUser.name,
      emailVerified: dbUser.emailVerified,
      status: dbUser.status,
    };
    req.authSession = {
      id: result.session.id,
      userId: result.session.userId,
      expiresAt: new Date(result.session.expiresAt),
    };

    next();
  } catch {
    res.status(401).json({ error: 'Authentication required.' });
  }
}
