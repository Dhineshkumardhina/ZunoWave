import { Prisma } from '@prisma/client';
import { prisma, withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { grantCredits } from '../creditLedgerService.ts';
import { ensureBillingPlansSeeded, type BillingInterval, type PlanCode } from '../planRegistry.ts';
import {
  activateSubscription,
  transitionSubscriptionPaymentFailure,
} from '../subscriptionService.ts';
import {
  getPaymentProviderAdapter,
  type PaymentProviderAdapter,
  type PaymentProviderKey,
} from './paymentProvider.ts';

export const CREDIT_PACKS = {
  PACK_10K: { code: 'PACK_10K', name: '10,000 AI Credits Pack', credits: 10_000n, amountMinorUsd: 4900 },
  PACK_50K: { code: 'PACK_50K', name: '50,000 AI Credits Pack', credits: 50_000n, amountMinorUsd: 19900 },
} as const;

export type CreditPackCode = keyof typeof CREDIT_PACKS;

export async function createHostedCheckoutSession(params: {
  workspaceId: string;
  userId: string;
  userEmail: string;
  provider: PaymentProviderKey;
  kind: 'SUBSCRIPTION' | 'CREDIT_PACK';
  planCode?: PlanCode;
  billingInterval?: BillingInterval;
  creditPackCode?: CreditPackCode;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
  adapterOverride?: PaymentProviderAdapter;
}) {
  await ensureBillingPlansSeeded();
  const adapter = params.adapterOverride ?? getPaymentProviderAdapter(params.provider);

  // Resolve price strictly server-side (never trust client-submitted amounts)
  let amountMinor = 0;
  const currency = 'USD';
  let description: string;
  let grantedCredits = 0n;

  if (params.kind === 'SUBSCRIPTION') {
    const planCode = params.planCode ?? 'PERSONAL';
    const interval = params.billingInterval ?? 'MONTHLY';
    const plan = await prisma.subscriptionPlan.findUnique({ where: { code: planCode } });
    const pv = plan
      ? await prisma.planVersion.findFirst({
          where: { planId: plan.id, billingInterval: interval, isCurrent: true },
        })
      : null;
    if (!pv || pv.amountMinor <= 0) {
      throw new HttpError(400, 'INVALID_SUBSCRIPTION_CHECKOUT', 'Invalid paid subscription plan.');
    }
    amountMinor = pv.amountMinor;
    grantedCredits = pv.includedCredits;
    description = `ZunoWave ${planCode} (${interval})`;
  } else {
    const pack = CREDIT_PACKS[params.creditPackCode ?? 'PACK_10K'];
    if (!pack) throw new HttpError(400, 'INVALID_CREDIT_PACK', 'Unknown credit pack.');
    amountMinor = pack.amountMinorUsd;
    grantedCredits = pack.credits;
    description = pack.name;
  }

  const existingTxn = await withTenantDb(params.workspaceId, (tx) =>
    tx.paymentTransaction.findUnique({ where: { idempotencyKey: params.idempotencyKey } })
  );
  if (existingTxn) {
    return {
      transaction: existingTxn,
      idempotentReplay: true,
      note: 'Checkout requires verified server-side webhook confirmation before activating or granting credits.',
    };
  }

  // Ensure BillingCustomer
  const customer = await withTenantDb(params.workspaceId, (tx) =>
    tx.billingCustomer.upsert({
      where: { workspaceId: params.workspaceId },
      update: { provider: params.provider, billingEmail: params.userEmail },
      create: {
        workspaceId: params.workspaceId,
        provider: params.provider,
        billingEmail: params.userEmail,
      },
    })
  );

  let extCustomerId = customer.externalCustomerId;
  if (!extCustomerId) {
    const createdCust = await adapter.createCustomer({
      workspaceId: params.workspaceId,
      email: params.userEmail,
    });
    extCustomerId = createdCust.externalCustomerId;
    await withTenantDb(params.workspaceId, (tx) =>
      tx.billingCustomer.update({
        where: { id: customer.id },
        data: { externalCustomerId: extCustomerId },
      })
    );
  }

  const session = await adapter.createCheckoutSession({
    externalCustomerId: extCustomerId,
    amountMinor,
    currency,
    description,
    successUrl: params.successUrl,
    cancelUrl: params.cancelUrl,
    idempotencyKey: params.idempotencyKey,
  });

  const txn = await withTenantDb(params.workspaceId, async (tx) => {
    const created = await tx.paymentTransaction.create({
      data: {
        workspaceId: params.workspaceId,
        provider: params.provider,
        externalTxnId: session.externalCheckoutId,
        kind: params.kind,
        currency,
        amountMinor,
        status: session.status,
        idempotencyKey: params.idempotencyKey,
        isSimulated: session.executionMode !== 'LIVE',
      },
    });
    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: 'CHECKOUT_SESSION_CREATED',
        metadataJson: {
          transactionId: created.id,
          kind: params.kind,
          amountMinor,
          currency,
          creditsPending: Number(grantedCredits),
        },
      },
    });
    return created;
  });

  return {
    transaction: txn,
    checkoutUrl: session.checkoutUrl,
    executionMode: session.executionMode,
    idempotentReplay: false,
  };
}

export async function processPaymentWebhook(params: {
  provider: PaymentProviderKey;
  rawBody: Buffer;
  signatureHeader: string | undefined;
  adapterOverride?: PaymentProviderAdapter;
}) {
  const adapter = params.adapterOverride ?? getPaymentProviderAdapter(params.provider);
  const signatureValid = adapter.verifyWebhookSignature(params.rawBody, params.signatureHeader);
  if (!signatureValid) {
    throw new HttpError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook signature verification failed.');
  }

  const payload = JSON.parse(params.rawBody.toString('utf8')) as {
    eventId: string;
    eventType: string;
    workspaceId: string;
    externalTxnId?: string;
    transactionId?: string;
    planCode?: PlanCode;
    billingInterval?: BillingInterval;
    creditPackCode?: CreditPackCode;
  };

  if (!payload.eventId || !payload.eventType || !payload.workspaceId) {
    throw new HttpError(400, 'INVALID_WEBHOOK_PAYLOAD', 'Missing eventId, eventType, or workspaceId.');
  }

  // Replay protection via unique (provider, externalEventId)
  const existingEvent = await prisma.paymentWebhookEvent.findUnique({
    where: {
      provider_externalEventId: {
        provider: params.provider,
        externalEventId: payload.eventId,
      },
    },
  });
  if (existingEvent) {
    return { duplicate: true, processed: false, event: existingEvent };
  }

  const webhookRow = await prisma.paymentWebhookEvent.create({
    data: {
      provider: params.provider,
      externalEventId: payload.eventId,
      eventType: payload.eventType,
      signatureValid: true,
      payloadJson: payload as unknown as Prisma.InputJsonValue,
    },
  });

  if (payload.eventType === 'payment.captured') {
    const txn = await withTenantDb(payload.workspaceId, async (tx) => {
      const found = payload.transactionId
        ? await tx.paymentTransaction.findUnique({ where: { id: payload.transactionId } })
        : await tx.paymentTransaction.findFirst({
            where: { externalTxnId: payload.externalTxnId },
          });
      if (!found) throw new HttpError(404, 'TRANSACTION_NOT_FOUND', 'Payment transaction not found.');
      return tx.paymentTransaction.update({
        where: { id: found.id },
        data: { status: 'CAPTURED' },
      });
    });

    if (txn.kind === 'CREDIT_PACK') {
      const pack = CREDIT_PACKS[payload.creditPackCode ?? 'PACK_10K'];
      await grantCredits({
        workspaceId: payload.workspaceId,
        sourceType: 'TOPUP_PURCHASE',
        amountCredits: pack.credits,
        referenceId: txn.id,
        idempotencyKey: `wh-grant:${txn.id}`,
        description: `Purchased ${pack.name} via ${params.provider}`,
      });
    } else if (txn.kind === 'SUBSCRIPTION') {
      const sub = await activateSubscription({
        workspaceId: payload.workspaceId,
        userId: payload.workspaceId,
        planCode: payload.planCode ?? 'PERSONAL',
        billingInterval: payload.billingInterval ?? 'MONTHLY',
        provider: params.provider,
      });
      await grantCredits({
        workspaceId: payload.workspaceId,
        sourceType: 'SUBSCRIPTION_INCLUDED',
        amountCredits: sub.planVersion.includedCredits,
        expiresAt: sub.currentPeriodEnd,
        referenceId: txn.id,
        idempotencyKey: `wh-sub-grant:${txn.id}`,
        description: `Included monthly credits for ${payload.planCode ?? 'PERSONAL'}`,
      });
    }

    // Issue BillingInvoice
    const taxMinor = Math.round(txn.amountMinor * 0.18); // 18% GST/tax line item placeholder
    await withTenantDb(payload.workspaceId, (tx) =>
      tx.billingInvoice.create({
        data: {
          workspaceId: payload.workspaceId,
          invoiceNumber: `ZW-${Date.now()}-${txn.id.slice(0, 6).toUpperCase()}`,
          currency: txn.currency,
          subtotalMinor: txn.amountMinor,
          taxMinor,
          totalMinor: txn.amountMinor + taxMinor,
          status: 'PAID',
          lineItemsJson: [
            {
              description: txn.kind === 'CREDIT_PACK' ? 'AI Credit Pack' : 'ZunoWave Subscription',
              amountMinor: txn.amountMinor,
              taxMinor,
            },
          ] as Prisma.InputJsonValue,
        },
      })
    );
  } else if (payload.eventType === 'payment.failed') {
    await withTenantDb(payload.workspaceId, async (tx) => {
      if (payload.transactionId) {
        await tx.paymentTransaction.update({
          where: { id: payload.transactionId },
          data: { status: 'FAILED' },
        });
      }
    });
    await transitionSubscriptionPaymentFailure({
      workspaceId: payload.workspaceId,
      stage: 'PAST_DUE',
    }).catch(() => {});
  } else if (payload.eventType === 'charge.dispute.created') {
    await withTenantDb(payload.workspaceId, async (tx) => {
      if (payload.transactionId) {
        await tx.paymentTransaction.update({
          where: { id: payload.transactionId },
          data: { status: 'DISPUTED' },
        });
      }
      await tx.billingAuditEvent.create({
        data: {
          workspaceId: payload.workspaceId,
          eventType: 'PAYMENT_DISPUTED',
          metadataJson: { transactionId: payload.transactionId ?? null },
        },
      });
    });
  }

  const processedEvent = await prisma.paymentWebhookEvent.update({
    where: { id: webhookRow.id },
    data: { processedAt: new Date() },
  });

  return { duplicate: false, processed: true, event: processedEvent };
}

export async function issuePaymentRefund(params: {
  workspaceId: string;
  userId: string;
  transactionId: string;
  amountMinor: number;
  reason: string;
  adapterOverride?: PaymentProviderAdapter;
}) {
  const txn = await withTenantDb(params.workspaceId, (tx) =>
    tx.paymentTransaction.findUnique({ where: { id: params.transactionId } })
  );
  if (!txn) throw new HttpError(404, 'TRANSACTION_NOT_FOUND', 'Payment transaction not found.');
  if (txn.status !== 'CAPTURED' && txn.status !== 'PARTIALLY_REFUNDED') {
    throw new HttpError(409, 'REFUND_NOT_ELIGIBLE', `Cannot refund transaction in ${txn.status} state.`);
  }
  if (params.amountMinor <= 0 || params.amountMinor > txn.amountMinor) {
    throw new HttpError(400, 'INVALID_REFUND_AMOUNT', 'Refund amountMinor exceeds captured amount.');
  }

  const adapter =
    params.adapterOverride ?? getPaymentProviderAdapter(txn.provider as PaymentProviderKey);
  const extRefund = await adapter.createRefund({
    externalTxnId: txn.externalTxnId ?? txn.id,
    amountMinor: params.amountMinor,
    reason: params.reason,
  });

  const isPartial = params.amountMinor < txn.amountMinor;

  return withTenantDb(params.workspaceId, async (tx) => {
    const refund = await tx.refund.create({
      data: {
        workspaceId: params.workspaceId,
        paymentTxnId: txn.id,
        externalRefundId: extRefund.externalRefundId,
        amountMinor: params.amountMinor,
        reason: params.reason,
        status: extRefund.status,
      },
    });

    await tx.paymentTransaction.update({
      where: { id: txn.id },
      data: { status: isPartial ? 'PARTIALLY_REFUNDED' : 'REFUNDED' },
    });

    // Reverse unspent credits from grant if any; never create negative balance or erase history
    const grant = await tx.creditGrant.findFirst({ where: { referenceId: txn.id } });
    if (grant && grant.remainingCredits > 0n) {
      const reverseAmt =
        isPartial
          ? (grant.initialCredits * BigInt(params.amountMinor)) / BigInt(txn.amountMinor)
          : grant.remainingCredits;
      const actualReverse = reverseAmt > grant.remainingCredits ? grant.remainingCredits : reverseAmt;

      if (actualReverse > 0n) {
        const wallet = await tx.creditWallet.findUnique({ where: { workspaceId: params.workspaceId } });
        const avail = wallet?.availableCredits ?? 0n;
        const deduct = actualReverse > avail ? avail : actualReverse;
        await tx.creditGrant.update({
          where: { id: grant.id },
          data: { remainingCredits: grant.remainingCredits - deduct },
        });
        if (wallet) {
          await tx.creditWallet.update({
            where: { id: wallet.id },
            data: { availableCredits: avail - deduct },
          });
          await tx.creditLedgerEntry.create({
            data: {
              workspaceId: params.workspaceId,
              entryType: 'REFUND_REVERSAL',
              amountCredits: -deduct,
              balanceAfter: avail - deduct + wallet.reservedCredits,
              grantId: grant.id,
              idempotencyKey: `refund-rev:${refund.id}`,
              description: `Credit reversal for refund ${refund.id}`,
            },
          });
        }
      }
    }

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: 'REFUND_ISSUED',
        metadataJson: { refundId: refund.id, amountMinor: params.amountMinor, reason: params.reason },
      },
    });

    return refund;
  });
}
