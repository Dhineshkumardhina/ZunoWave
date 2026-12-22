import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.ts';
import {
  type TenantAuthenticatedRequest,
  requirePermission,
  requireWorkspaceContext,
} from '../authz/middleware.ts';
import { PERMISSIONS } from '../authz/permissions.ts';
import { withTenantDb } from '../db/prisma.ts';
import { assertNotInRecoveryMode } from '../config/env.ts';
import { asyncHandler } from '../http/errors.ts';
import { validateBody } from '../http/validate.ts';
import { getWorkspaceEntitlements } from '../billing/entitlementService.ts';
import { listSubscriptionPlans } from '../billing/planRegistry.ts';
import {
  activateSubscription,
  changeSubscriptionPlan,
  expireDueSubscriptions,
  pauseOrResumeSubscription,
  renewSubscription,
  requestSubscriptionCancellation,
  startTrialSubscription,
} from '../billing/subscriptionService.ts';
import {
  adjustCredits,
  getCreditWalletSummary,
  grantCredits,
  reconcileWorkspaceLedger,
  releaseCreditReservation,
  reserveCredits,
  settleCreditReservation,
} from '../billing/creditLedgerService.ts';
import {
  createHostedCheckoutSession,
  CREDIT_PACKS,
  issuePaymentRefund,
  processPaymentWebhook,
} from '../billing/payments/paymentService.ts';
import {
  listPaymentProviders,
  type PaymentProviderKey,
} from '../billing/payments/paymentProvider.ts';

function serializeBigInts<T>(data: T): T {
  return JSON.parse(
    JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? Number(v) : v))
  ) as T;
}

export function createBillingRouter(): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, requireWorkspaceContext);

  router.get(
    '/plans',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (_req, res) => {
      const plans = await listSubscriptionPlans();
      res.json(serializeBigInts({ plans }));
    })
  );

  router.get(
    '/subscription',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.subscription.findFirst({
          orderBy: { createdAt: 'desc' },
          include: {
            planVersion: { include: { plan: true } },
            pendingPlanVersion: { include: { plan: true } },
          },
        })
      );
      res.json(serializeBigInts({ subscription: sub }));
    })
  );

  router.get(
    '/entitlements',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const resolved = await getWorkspaceEntitlements(req.workspaceContext!.workspaceId);
      res.json(resolved);
    })
  );

  router.get(
    '/history',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const events = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.billingAuditEvent.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      );
      res.json({ history: events });
    })
  );

  router.post(
    '/subscription/trial',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(z.object({ trialDays: z.number().int().min(1).max(30).optional() })),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await startTrialSubscription({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        trialDays: req.body.trialDays,
      });
      res.status(201).json(serializeBigInts({ subscription: sub }));
    })
  );

  router.post(
    '/subscription/activate',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(
      z.object({
        planCode: z.enum(['PERSONAL', 'BUSINESS', 'AGENCY']),
        billingInterval: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await activateSubscription({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        planCode: req.body.planCode,
        billingInterval: req.body.billingInterval,
      });
      res.status(201).json(serializeBigInts({ subscription: sub }));
    })
  );

  router.post(
    '/subscription/upgrade',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(
      z.object({
        targetPlanCode: z.enum(['PERSONAL', 'BUSINESS', 'AGENCY']),
        billingInterval: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await changeSubscriptionPlan({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        targetPlanCode: req.body.targetPlanCode,
        billingInterval: req.body.billingInterval,
        mode: 'UPGRADE',
      });
      res.json(serializeBigInts({ subscription: sub }));
    })
  );

  router.post(
    '/subscription/downgrade',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(
      z.object({
        targetPlanCode: z.enum(['FREE_TRIAL', 'PERSONAL', 'BUSINESS']),
        billingInterval: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await changeSubscriptionPlan({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        targetPlanCode: req.body.targetPlanCode,
        billingInterval: req.body.billingInterval,
        mode: 'DOWNGRADE',
      });
      res.json(serializeBigInts({ subscription: sub }));
    })
  );

  router.post(
    '/subscription/cancel',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(z.object({ immediate: z.boolean().optional() })),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await requestSubscriptionCancellation({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        immediate: req.body.immediate,
      });
      res.json(serializeBigInts({ subscription: sub }));
    })
  );

  router.post(
    '/subscription/renew',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await renewSubscription(
        req.workspaceContext!.workspaceId,
        req.authUser!.id
      );
      res.json(serializeBigInts({ subscription: sub }));
    })
  );

  router.post(
    '/subscription/pause',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await pauseOrResumeSubscription({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        action: 'PAUSE',
      });
      res.json(serializeBigInts({ subscription: sub }));
    })
  );

  router.post(
    '/subscription/resume',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const sub = await pauseOrResumeSubscription({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        action: 'RESUME',
      });
      res.json(serializeBigInts({ subscription: sub }));
    })
  );

  router.post(
    '/subscription/expire-due',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await expireDueSubscriptions(req.workspaceContext!.workspaceId);
      res.json(result);
    })
  );

  // ── Phase 10C: AI Usage Metering & Transactional Credit Ledger ──────────

  router.get(
    '/credits/wallet',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const summary = await getCreditWalletSummary(req.workspaceContext!.workspaceId);
      res.json(serializeBigInts(summary));
    })
  );

  router.get(
    '/credits/usage',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const events = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.usageEvent.findMany({
          orderBy: { createdAt: 'desc' },
          take: 100,
        })
      );
      res.json(serializeBigInts({ usageEvents: events }));
    })
  );

  router.get(
    '/credits/reconcile',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const reconciliation = await reconcileWorkspaceLedger(req.workspaceContext!.workspaceId);
      res.json(reconciliation);
    })
  );

  router.post(
    '/credits/grant',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(
      z.object({
        sourceType: z.enum(['SUBSCRIPTION_INCLUDED', 'TOPUP_PURCHASE', 'PROMOTIONAL', 'TRIAL']),
        amountCredits: z.number().int().min(1).max(10_000_000),
        idempotencyKey: z.string().min(4).max(160),
        description: z.string().min(2).max(300),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await grantCredits({
        workspaceId: req.workspaceContext!.workspaceId,
        actorUserId: req.authUser!.id,
        sourceType: req.body.sourceType,
        amountCredits: BigInt(req.body.amountCredits),
        idempotencyKey: req.body.idempotencyKey,
        description: req.body.description,
      });
      res.status(201).json(serializeBigInts(result));
    })
  );

  router.post(
    '/credits/reserve',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(
      z.object({
        resourceType: z.string().min(2).max(64),
        quantity: z.number().int().min(1).max(1_000_000),
        idempotencyKey: z.string().min(4).max(160),
        perOperationMaxCredits: z.number().int().min(1).optional(),
        monthlySpendCapCredits: z.number().int().min(1).optional(),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await reserveCredits({
        workspaceId: req.workspaceContext!.workspaceId,
        resourceType: req.body.resourceType,
        quantity: req.body.quantity,
        idempotencyKey: req.body.idempotencyKey,
        perOperationMaxCredits: req.body.perOperationMaxCredits
          ? BigInt(req.body.perOperationMaxCredits)
          : undefined,
        monthlySpendCapCredits: req.body.monthlySpendCapCredits
          ? BigInt(req.body.monthlySpendCapCredits)
          : undefined,
      });
      res.status(201).json(serializeBigInts(result));
    })
  );

  router.post(
    '/credits/reservations/:reservationId/settle',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(
      z.object({
        actualQuantity: z.number().int().min(0).max(1_000_000),
        provider: z.string().min(1).max(48),
        model: z.string().max(80).optional(),
        jobId: z.string().max(120).optional(),
        executionMode: z.enum(['LIVE', 'MOCK_HARNESS', 'SYNTHETIC_FIXTURE']).default('MOCK_HARNESS'),
        actualProviderMicroUsd: z.number().int().min(0).optional().nullable(),
        externalBillingStatus: z.enum(['CONFIRMED', 'UNKNOWN']).default('CONFIRMED'),
        idempotencyKey: z.string().min(4).max(160),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await settleCreditReservation({
        workspaceId: req.workspaceContext!.workspaceId,
        reservationId: String(req.params.reservationId),
        userId: req.authUser!.id,
        actualQuantity: req.body.actualQuantity,
        provider: req.body.provider,
        model: req.body.model,
        jobId: req.body.jobId,
        executionMode: req.body.executionMode,
        actualProviderMicroUsd:
          req.body.actualProviderMicroUsd !== undefined && req.body.actualProviderMicroUsd !== null
            ? BigInt(req.body.actualProviderMicroUsd)
            : null,
        externalBillingStatus: req.body.externalBillingStatus,
        idempotencyKey: req.body.idempotencyKey,
      });
      res.json(serializeBigInts(result));
    })
  );

  router.post(
    '/credits/reservations/:reservationId/release',
    requirePermission(PERMISSIONS.AI_RUN),
    validateBody(
      z.object({
        externalBillingStatus: z.enum(['CONFIRMED_NO_CHARGE', 'UNKNOWN']).default('CONFIRMED_NO_CHARGE'),
        reason: z.string().min(2).max(200),
        idempotencyKey: z.string().min(4).max(160),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await releaseCreditReservation({
        workspaceId: req.workspaceContext!.workspaceId,
        reservationId: String(req.params.reservationId),
        externalBillingStatus: req.body.externalBillingStatus,
        reason: req.body.reason,
        idempotencyKey: req.body.idempotencyKey,
      });
      res.json(serializeBigInts(result));
    })
  );

  router.post(
    '/credits/adjust',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(
      z.object({
        deltaCredits: z.number().int(),
        idempotencyKey: z.string().min(4).max(160),
        description: z.string().min(2).max(300),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await adjustCredits({
        workspaceId: req.workspaceContext!.workspaceId,
        actorUserId: req.authUser!.id,
        deltaCredits: BigInt(req.body.deltaCredits),
        idempotencyKey: req.body.idempotencyKey,
        description: req.body.description,
      });
      res.json(serializeBigInts(result));
    })
  );

  // ── Phase 10D: Payment Providers, Checkout, Invoices & Refunds ──────────

  router.get(
    '/payments/providers',
    requirePermission(PERMISSIONS.WORKSPACE_READ),
    asyncHandler<TenantAuthenticatedRequest>(async (_req, res) => {
      res.json({
        providers: listPaymentProviders(),
        creditPacks: Object.values(CREDIT_PACKS).map((p) => ({
          ...p,
          credits: Number(p.credits),
        })),
      });
    })
  );

  router.get(
    '/payments/transactions',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const transactions = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.paymentTransaction.findMany({ orderBy: { createdAt: 'desc' }, take: 50 })
      );
      res.json({ transactions });
    })
  );

  router.get(
    '/invoices',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const invoices = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.billingInvoice.findMany({ orderBy: { issuedAt: 'desc' }, take: 50 })
      );
      res.json({ invoices });
    })
  );

  router.get(
    '/invoices/:invoiceId/download',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const invoice = await withTenantDb(req.workspaceContext!.workspaceId, (tx) =>
        tx.billingInvoice.findUnique({ where: { id: String(req.params.invoiceId) } })
      );
      if (!invoice) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${invoice.invoiceNumber}.json"`
      );
      res.send(JSON.stringify(invoice, null, 2));
    })
  );

  router.post(
    '/checkout',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(
      z.object({
        provider: z.enum(['RAZORPAY', 'PADDLE']).default('RAZORPAY'),
        kind: z.enum(['SUBSCRIPTION', 'CREDIT_PACK']),
        planCode: z.enum(['PERSONAL', 'BUSINESS', 'AGENCY']).optional(),
        billingInterval: z.enum(['MONTHLY', 'ANNUAL']).optional(),
        creditPackCode: z.enum(['PACK_10K', 'PACK_50K']).optional(),
        successUrl: z.string().url(),
        cancelUrl: z.string().url(),
        idempotencyKey: z.string().min(4).max(160),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const result = await createHostedCheckoutSession({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        userEmail: req.authUser!.email ?? 'billing@zunowave.local',
        ...req.body,
      });
      res.status(201).json(serializeBigInts(result));
    })
  );

  router.post(
    '/payments/:transactionId/refund',
    requirePermission(PERMISSIONS.BILLING_MANAGE),
    validateBody(
      z.object({
        amountMinor: z.number().int().min(1),
        reason: z.string().min(2).max(300),
      })
    ),
    asyncHandler<TenantAuthenticatedRequest>(async (req, res) => {
      const refund = await issuePaymentRefund({
        workspaceId: req.workspaceContext!.workspaceId,
        userId: req.authUser!.id,
        transactionId: String(req.params.transactionId),
        amountMinor: req.body.amountMinor,
        reason: req.body.reason,
      });
      res.status(201).json({ refund });
    })
  );

  return router;
}

export function createPaymentWebhookHandler() {
  return asyncHandler(async (req: Request, res: Response) => {
    assertNotInRecoveryMode('payment_webhook_processing');
    const provider = String(req.params.provider ?? '').toUpperCase() as PaymentProviderKey;
    if (provider !== 'RAZORPAY' && provider !== 'PADDLE') {
      res.status(400).json({ error: 'Unsupported payment webhook provider.' });
      return;
    }
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    const sig =
      (req.headers['x-razorpay-signature'] as string | undefined) ??
      (req.headers['paddle-signature'] as string | undefined);
    const result = await processPaymentWebhook({
      provider,
      rawBody,
      signatureHeader: sig,
    });
    res.json(result);
  });
}
