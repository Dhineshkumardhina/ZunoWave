import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.ts';
import { type AuthenticatedRequest, requireAuth } from './middleware.ts';

const uuidParamSchema = z.string().uuid();

export function createAuthApiRouter(): Router {
  const router = Router();

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      user: req.authUser,
      session: {
        id: req.authSession!.id,
        expiresAt: req.authSession!.expiresAt.toISOString(),
      },
    });
  });

  router.get('/sessions', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const sessions = await prisma.session.findMany({
      where: {
        userId: req.authUser!.id,
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({
      sessions: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === req.authSession!.id,
      })),
    });
  });

  router.post(
    '/sessions/:sessionId/revoke',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = uuidParamSchema.safeParse(req.params.sessionId);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid session identifier.' });
        return;
      }

      const deleted = await prisma.session.deleteMany({
        where: {
          id: parsed.data,
          userId: req.authUser!.id,
        },
      });

      if (deleted.count === 0) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }

      res.json({ ok: true, revokedSessionId: parsed.data });
    }
  );

  router.post(
    '/sessions/revoke-others',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const deleted = await prisma.session.deleteMany({
        where: {
          userId: req.authUser!.id,
          id: { not: req.authSession!.id },
        },
      });

      res.json({ ok: true, revokedCount: deleted.count });
    }
  );

  router.get('/export', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.authUser!.id;
    const [user, memberships, sessions] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true, status: true, createdAt: true },
      }),
      prisma.workspaceMembership.findMany({
        where: { userId },
        select: {
          workspaceId: true,
          role: { select: { name: true } },
          createdAt: true,
        },
      }),
      prisma.session.findMany({
        where: { userId, expiresAt: { gt: new Date() } },
        select: { id: true, createdAt: true, expiresAt: true },
      }),
    ]);

    res.json({
      exportedAt: new Date().toISOString(),
      user,
      workspaceMemberships: memberships,
      activeSessions: sessions,
    });
  });

  return router;
}
