import { Router, type Response } from 'express';
import { z } from 'zod';
import { type AuthenticatedRequest, requireAuth } from '../auth/middleware.ts';
import { prisma } from '../db/prisma.ts';
import { asyncHandler, HttpError } from '../http/errors.ts';
import { validateBody } from '../http/validate.ts';
import { adjustCredits } from '../billing/creditLedgerService.ts';
import { ensureUsagePricingSeeded } from '../billing/pricingRegistry.ts';
import { checkRuntimeConnectivity } from '../config/env.ts';
import { getProviderCertificationStatus, getReleaseCapabilityMatrix } from '../config/releasePolicy.ts';
import { evaluateOperationalAlerts, getMetricsSnapshot } from '../observability/metrics.ts';

function isPlatformAdmin(email: string | undefined): boolean {
  if (!email) return false;
  const allowlist = (process.env.ZUNOWAVE_PLATFORM_ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return allowlist.includes(email.toLowerCase());
}

function requirePlatformAdmin(req: AuthenticatedRequest, _res: Response, next: () => void) {
  if (!req.authUser || !isPlatformAdmin(req.authUser.email)) {
    throw new HttpError(
      403,
      'PLATFORM_ADMIN_REQUIRED',
      'SaaS Platform Administration requires an authorized platform administrator account.'
    );
  }
  next();
}

function serializeBigInts<T>(data: T): T {
  return JSON.parse(
    JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? Number(v) : v))
  ) as T;
}

export function createPlatformAdminRouter(): Router {
  const router = Router();
  router.use(requireAuth, requirePlatformAdmin);

  router.get(
    '/overview',
    asyncHandler<AuthenticatedRequest>(async (_req, res) => {
      await ensureUsagePricingSeeded();
      const [
        workspaceCount,
        subscriptionCount,
        txns,
        costAgg,
        discrepancyCount,
        failedPaymentsCount,
        usagePrices,
      ] = await Promise.all([
        prisma.workspace.count({ where: { deletedAt: null } }),
        prisma.subscription.count(),
        prisma.paymentTransaction.findMany({
          where: { status: 'CAPTURED' },
          select: { amountMinor: true, isSimulated: true },
        }),
        prisma.providerCostRecord.aggregate({
          _sum: { estimatedMicroUsd: true, actualMicroUsd: true, infraMicroUsd: true },
        }),
        prisma.providerCostRecord.count({ where: { reconciliationStatus: 'DISCREPANCY_REVIEW' } }),
        prisma.paymentTransaction.count({ where: { status: 'FAILED' } }),
        prisma.usagePriceVersion.findMany({ where: { isCurrent: true } }),
      ]);

      const liveRevenueMinor = txns
        .filter((t) => !t.isSimulated)
        .reduce((a, b) => a + b.amountMinor, 0);
      const simulatedRevenueMinor = txns
        .filter((t) => t.isSimulated)
        .reduce((a, b) => a + b.amountMinor, 0);

      res.json(
        serializeBigInts({
          workspaceCount,
          subscriptionCount,
          liveRevenueMinor,
          simulatedRevenueMinor,
          estimatedProviderCostMicroUsd: costAgg._sum?.estimatedMicroUsd ?? 0n,
          actualProviderCostMicroUsd: costAgg._sum?.actualMicroUsd ?? 0n,
          infraCostMicroUsd: costAgg._sum?.infraMicroUsd ?? 0n,
          discrepancyCount,
          failedPaymentsCount,
          emergencyGenerationShutdown:
            process.env.ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN === 'true',
          usagePrices,
        })
      );
    })
  );

  router.get(
    '/provider-readiness',
    asyncHandler<AuthenticatedRequest>(async (_req, res) => {
      res.json({
        providers: getProviderCertificationStatus(),
        capabilities: getReleaseCapabilityMatrix(),
        checkedAt: new Date().toISOString(),
      });
    })
  );

  router.get(
    '/observability',
    asyncHandler<AuthenticatedRequest>(async (_req, res) => {
      const [connectivity, metrics] = await Promise.all([
        checkRuntimeConnectivity(),
        Promise.resolve(getMetricsSnapshot()),
      ]);
      const alerts = evaluateOperationalAlerts(metrics);
      res.json({
        connectivity,
        metrics,
        alerts,
        evaluatedAt: new Date().toISOString(),
      });
    })
  );

  router.post(
    '/emergency-shutdown',
    validateBody(z.object({ enabled: z.boolean() })),
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      process.env.ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN = req.body.enabled ? 'true' : 'false';
      res.json({
        emergencyGenerationShutdown: req.body.enabled,
        updatedBy: req.authUser!.email,
      });
    })
  );

  router.post(
    '/recovery-mode',
    validateBody(
      z.object({
        enabled: z.boolean(),
        reconciled: z.boolean().optional(),
        auditNote: z.string().trim().min(5).max(300).optional(),
      })
    ),
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      if (!req.body.enabled && (!req.body.reconciled || !req.body.auditNote)) {
        throw new HttpError(
          400,
          'RECONCILIATION_CONFIRMATION_REQUIRED',
          'Disabling recovery mode requires reconciled=true and a non-empty auditNote.'
        );
      }
      process.env.ZUNOWAVE_RECOVERY_MODE = req.body.enabled ? 'true' : 'false';
      res.json({
        recoveryModeActive: req.body.enabled,
        updatedBy: req.authUser!.email,
        auditNote: req.body.auditNote ?? null,
      });
    })
  );

  router.post(
    '/workspaces/:workspaceId/credits/adjust',
    validateBody(
      z.object({
        deltaCredits: z.number().int(),
        idempotencyKey: z.string().min(4).max(160),
        description: z.string().min(3).max(300),
      })
    ),
    asyncHandler<AuthenticatedRequest>(async (req, res) => {
      const result = await adjustCredits({
        workspaceId: String(req.params.workspaceId),
        actorUserId: req.authUser!.id,
        deltaCredits: BigInt(req.body.deltaCredits),
        idempotencyKey: req.body.idempotencyKey,
        description: `[PlatformAdmin ${req.authUser!.email}] ${req.body.description}`,
      });
      res.json(serializeBigInts(result));
    })
  );

  return router;
}
