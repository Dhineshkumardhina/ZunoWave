import { Prisma } from '@prisma/client';
import { withTenantDb } from '../db/prisma.ts';
import { HttpError } from '../http/errors.ts';
import {
  assertGenerationNotShutdown,
  getCurrentUsagePrice,
} from './pricingRegistry.ts';

async function lockOrInitWallet(tx: Prisma.TransactionClient, workspaceId: string) {
  await tx.creditWallet.upsert({
    where: { workspaceId },
    update: {},
    create: { workspaceId, availableCredits: 0n, reservedCredits: 0n },
  });
  const rows = await tx.$queryRaw<
    Array<{ id: string; available_credits: bigint; reserved_credits: bigint }>
  >`SELECT id, available_credits, reserved_credits FROM credit_wallets WHERE workspace_id = ${workspaceId}::uuid FOR UPDATE`;

  if (!rows[0]) {
    throw new HttpError(500, 'WALLET_LOCK_FAILED', 'Failed to lock workspace credit wallet.');
  }
  return {
    id: rows[0].id,
    availableCredits: BigInt(rows[0].available_credits),
    reservedCredits: BigInt(rows[0].reserved_credits),
  };
}

export async function getCreditWalletSummary(workspaceId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const wallet = await tx.creditWallet.upsert({
      where: { workspaceId },
      update: {},
      create: { workspaceId, availableCredits: 0n, reservedCredits: 0n },
    });
    const grants = await tx.creditGrant.findMany({
      where: { remainingCredits: { gt: 0n } },
      orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }],
    });
    const ledger = await tx.creditLedgerEntry.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return {
      wallet,
      lowCreditWarning: wallet.availableCredits < 100n,
      grants,
      recentLedger: ledger,
    };
  });
}

export async function grantCredits(params: {
  workspaceId: string;
  actorUserId?: string;
  sourceType: 'SUBSCRIPTION_INCLUDED' | 'TOPUP_PURCHASE' | 'PROMOTIONAL' | 'TRIAL';
  amountCredits: bigint;
  expiresAt?: Date | null;
  referenceId?: string;
  idempotencyKey: string;
  description: string;
}) {
  if (params.amountCredits <= 0n) {
    throw new HttpError(400, 'INVALID_CREDIT_AMOUNT', 'Grant amountCredits must be > 0.');
  }

  return withTenantDb(params.workspaceId, async (tx) => {
    const existingEntry = await tx.creditLedgerEntry.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
    });
    if (existingEntry) {
      const wallet = await tx.creditWallet.findUniqueOrThrow({ where: { workspaceId: params.workspaceId } });
      return { wallet, ledgerEntry: existingEntry, idempotentReplay: true };
    }

    const wallet = await lockOrInitWallet(tx, params.workspaceId);
    const newAvail = wallet.availableCredits + params.amountCredits;

    const grant = await tx.creditGrant.create({
      data: {
        workspaceId: params.workspaceId,
        sourceType: params.sourceType,
        initialCredits: params.amountCredits,
        remainingCredits: params.amountCredits,
        expiresAt: params.expiresAt ?? null,
        referenceId: params.referenceId ?? null,
      },
    });

    const updatedWallet = await tx.creditWallet.update({
      where: { id: wallet.id },
      data: { availableCredits: newAvail },
    });

    const ledgerEntry = await tx.creditLedgerEntry.create({
      data: {
        workspaceId: params.workspaceId,
        entryType: 'GRANT',
        amountCredits: params.amountCredits,
        balanceAfter: newAvail + wallet.reservedCredits,
        grantId: grant.id,
        idempotencyKey: params.idempotencyKey,
        description: params.description,
      },
    });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId ?? null,
        eventType: 'CREDITS_GRANTED',
        metadataJson: {
          grantId: grant.id,
          sourceType: params.sourceType,
          amountCredits: Number(params.amountCredits),
        },
      },
    });

    return { wallet: updatedWallet, grant, ledgerEntry, idempotentReplay: false };
  });
}

export async function reserveCredits(params: {
  workspaceId: string;
  resourceType: string;
  quantity: number;
  idempotencyKey: string;
  ttlSec?: number;
  perOperationMaxCredits?: bigint;
  monthlySpendCapCredits?: bigint;
}) {
  assertGenerationNotShutdown();
  if (!Number.isInteger(params.quantity) || params.quantity < 1) {
    throw new HttpError(400, 'INVALID_QUANTITY', 'Metered quantity must be a positive integer.');
  }

  const price = await getCurrentUsagePrice(params.resourceType);
  const creditsNeeded = BigInt(price.creditsPerUnit) * BigInt(params.quantity);

  if (params.perOperationMaxCredits && creditsNeeded > params.perOperationMaxCredits) {
    throw new HttpError(
      403,
      'PER_OPERATION_BUDGET_EXCEEDED',
      `Estimated ${creditsNeeded} credits exceeds per-operation cap (${params.perOperationMaxCredits}).`
    );
  }

  const expiresAt = new Date(Date.now() + (params.ttlSec ?? 900) * 1000);

  return withTenantDb(params.workspaceId, async (tx) => {
    const existingRes = await tx.creditReservation.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
    });
    if (existingRes) {
      return { reservation: existingRes, priceVersion: price, idempotentReplay: true };
    }

    if (params.monthlySpendCapCredits) {
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      monthStart.setUTCHours(0, 0, 0, 0);
      const spentAgg = await tx.usageEvent.aggregate({
        where: { createdAt: { gte: monthStart } },
        _sum: { creditsCharged: true },
      });
      const spent = BigInt(spentAgg._sum?.creditsCharged ?? 0n);
      if (spent + creditsNeeded > params.monthlySpendCapCredits) {
        throw new HttpError(
          403,
          'MONTHLY_SPEND_CAP_EXCEEDED',
          `Monthly spend cap (${params.monthlySpendCapCredits}) would be exceeded.`
        );
      }
    }

    const wallet = await lockOrInitWallet(tx, params.workspaceId);
    if (wallet.availableCredits < creditsNeeded) {
      throw new HttpError(
        402,
        'INSUFFICIENT_CREDITS',
        `Insufficient credits: need ${creditsNeeded}, available ${wallet.availableCredits}.`
      );
    }

    const newAvail = wallet.availableCredits - creditsNeeded;
    const newReserved = wallet.reservedCredits + creditsNeeded;

    await tx.creditWallet.update({
      where: { id: wallet.id },
      data: { availableCredits: newAvail, reservedCredits: newReserved },
    });

    const reservation = await tx.creditReservation.create({
      data: {
        workspaceId: params.workspaceId,
        resourceType: params.resourceType,
        reservedCredits: creditsNeeded,
        status: 'ACTIVE',
        idempotencyKey: params.idempotencyKey,
        expiresAt,
      },
    });

    await tx.creditLedgerEntry.create({
      data: {
        workspaceId: params.workspaceId,
        entryType: 'RESERVE',
        amountCredits: 0n,
        balanceAfter: newAvail + newReserved,
        reservationId: reservation.id,
        idempotencyKey: `res-ledger:${params.idempotencyKey}`,
        description: `Reserved ${creditsNeeded} credits for ${params.resourceType}`,
      },
    });

    return { reservation, priceVersion: price, idempotentReplay: false };
  });
}

export async function settleCreditReservation(params: {
  workspaceId: string;
  reservationId: string;
  userId?: string;
  actualQuantity: number;
  provider: string;
  model?: string;
  jobId?: string;
  executionMode: 'LIVE' | 'MOCK_HARNESS' | 'SYNTHETIC_FIXTURE';
  actualProviderMicroUsd?: bigint | null;
  infraMicroUsd?: bigint;
  externalBillingStatus: 'CONFIRMED' | 'UNKNOWN';
  idempotencyKey: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const resv = await tx.creditReservation.findUnique({
      where: { id: params.reservationId },
    });
    if (!resv) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Credit reservation not found.');

    if (resv.status === 'SETTLED') {
      return { reservation: resv, idempotentReplay: true };
    }
    if (resv.status === 'RELEASED') {
      throw new HttpError(409, 'RESERVATION_ALREADY_RELEASED', 'Cannot settle a released reservation.');
    }

    const price = await getCurrentUsagePrice(resv.resourceType);
    const actualCredits = BigInt(price.creditsPerUnit) * BigInt(Math.max(0, params.actualQuantity));
    const estMicroUsd = BigInt(price.estMicroUsdPerUnit) * BigInt(Math.max(0, params.actualQuantity));

    // Uncertain external billing: DO NOT release reservation automatically; flag discrepancy
    if (params.externalBillingStatus === 'UNKNOWN') {
      const costRec = await tx.providerCostRecord.create({
        data: {
          workspaceId: params.workspaceId,
          provider: params.provider,
          estimatedMicroUsd: estMicroUsd,
          actualMicroUsd: params.actualProviderMicroUsd ?? null,
          infraMicroUsd: params.infraMicroUsd ?? 0n,
          reconciliationStatus: 'DISCREPANCY_REVIEW',
        },
      });
      return {
        reservation: resv,
        costRecord: costRec,
        heldForUncertainBilling: true,
        idempotentReplay: false,
      };
    }

    const wallet = await lockOrInitWallet(tx, params.workspaceId);
    const diff = resv.reservedCredits - actualCredits; // positive = unused to release; negative = overrun
    let newAvail = wallet.availableCredits + diff;
    const newReserved = wallet.reservedCredits - resv.reservedCredits;

    if (newAvail < 0n) {
      // Actual exceeded estimate beyond available balance; clamp available at 0 & flag discrepancy
      newAvail = 0n;
    }

    // Consume active grants in FEFO order
    let toConsume = actualCredits;
    const activeGrants = await tx.creditGrant.findMany({
      where: { remainingCredits: { gt: 0n } },
      orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }],
    });
    for (const g of activeGrants) {
      if (toConsume <= 0n) break;
      const take = g.remainingCredits >= toConsume ? toConsume : g.remainingCredits;
      await tx.creditGrant.update({
        where: { id: g.id },
        data: { remainingCredits: g.remainingCredits - take },
      });
      toConsume -= take;
    }

    await tx.creditWallet.update({
      where: { id: wallet.id },
      data: { availableCredits: newAvail, reservedCredits: newReserved },
    });

    const settled = await tx.creditReservation.update({
      where: { id: resv.id },
      data: {
        status: 'SETTLED',
        settledCredits: actualCredits,
        settledAt: new Date(),
      },
    });

    const usageEvent = await tx.usageEvent.create({
      data: {
        workspaceId: params.workspaceId,
        userId: params.userId ?? null,
        resourceType: resv.resourceType,
        quantity: BigInt(Math.max(0, params.actualQuantity)),
        unit: price.unit,
        creditsCharged: actualCredits,
        priceVersionId: price.id,
        idempotencyKey: params.idempotencyKey,
        metadataJson: {
          provider: params.provider,
          model: params.model ?? null,
          jobId: params.jobId ?? null,
          executionMode: params.executionMode,
        },
      },
    });

    const costRecord = await tx.providerCostRecord.create({
      data: {
        workspaceId: params.workspaceId,
        usageEventId: usageEvent.id,
        provider: params.provider,
        estimatedMicroUsd: estMicroUsd,
        actualMicroUsd: params.actualProviderMicroUsd ?? null,
        infraMicroUsd: params.infraMicroUsd ?? 0n,
        reconciliationStatus:
          params.actualProviderMicroUsd !== undefined && params.actualProviderMicroUsd !== null
            ? 'VERIFIED'
            : 'ESTIMATED',
      },
    });

    await tx.creditLedgerEntry.create({
      data: {
        workspaceId: params.workspaceId,
        entryType: 'SETTLE',
        amountCredits: -actualCredits,
        balanceAfter: newAvail + newReserved,
        reservationId: resv.id,
        usageEventId: usageEvent.id,
        idempotencyKey: `settle-ledger:${params.idempotencyKey}`,
        description: `Settled ${actualCredits} credits for ${resv.resourceType} (reserved ${resv.reservedCredits})`,
      },
    });

    return {
      reservation: settled,
      usageEvent,
      costRecord,
      idempotentReplay: false,
    };
  });
}

export async function releaseCreditReservation(params: {
  workspaceId: string;
  reservationId: string;
  externalBillingStatus: 'CONFIRMED_NO_CHARGE' | 'UNKNOWN';
  reason: string;
  idempotencyKey: string;
}) {
  if (params.externalBillingStatus === 'UNKNOWN') {
    throw new HttpError(
      409,
      'UNCERTAIN_EXTERNAL_BILLING',
      'Cannot automatically release reservation while external provider billing status is UNKNOWN.'
    );
  }

  return withTenantDb(params.workspaceId, async (tx) => {
    const resv = await tx.creditReservation.findUnique({ where: { id: params.reservationId } });
    if (!resv) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');

    if (resv.status === 'RELEASED' || resv.status === 'SETTLED') {
      return { reservation: resv, idempotentReplay: true };
    }

    const wallet = await lockOrInitWallet(tx, params.workspaceId);
    const newAvail = wallet.availableCredits + resv.reservedCredits;
    const newReserved = wallet.reservedCredits - resv.reservedCredits;

    await tx.creditWallet.update({
      where: { id: wallet.id },
      data: { availableCredits: newAvail, reservedCredits: newReserved },
    });

    const released = await tx.creditReservation.update({
      where: { id: resv.id },
      data: { status: 'RELEASED', settledCredits: 0n, settledAt: new Date() },
    });

    await tx.creditLedgerEntry.create({
      data: {
        workspaceId: params.workspaceId,
        entryType: 'RELEASE',
        amountCredits: 0n,
        balanceAfter: newAvail + newReserved,
        reservationId: resv.id,
        idempotencyKey: `release-ledger:${params.idempotencyKey}`,
        description: `Released ${resv.reservedCredits} credits: ${params.reason}`,
      },
    });

    return { reservation: released, idempotentReplay: false };
  });
}

export async function adjustCredits(params: {
  workspaceId: string;
  actorUserId: string;
  deltaCredits: bigint;
  idempotencyKey: string;
  description: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.creditLedgerEntry.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
    });
    if (existing) {
      return { ledgerEntry: existing, idempotentReplay: true };
    }

    const wallet = await lockOrInitWallet(tx, params.workspaceId);
    const nextAvail = wallet.availableCredits + params.deltaCredits;
    if (nextAvail < 0n) {
      throw new HttpError(409, 'NEGATIVE_BALANCE_FORBIDDEN', 'Adjustment would result in negative available balance.');
    }

    await tx.creditWallet.update({
      where: { id: wallet.id },
      data: { availableCredits: nextAvail },
    });

    const entry = await tx.creditLedgerEntry.create({
      data: {
        workspaceId: params.workspaceId,
        entryType: 'ADJUST',
        amountCredits: params.deltaCredits,
        balanceAfter: nextAvail + wallet.reservedCredits,
        idempotencyKey: params.idempotencyKey,
        description: params.description,
      },
    });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.actorUserId,
        eventType: 'CREDITS_ADJUSTED',
        metadataJson: { deltaCredits: Number(params.deltaCredits), description: params.description },
      },
    });

    return { ledgerEntry: entry, idempotentReplay: false };
  });
}

export async function reconcileWorkspaceLedger(workspaceId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const wallet = await tx.creditWallet.upsert({
      where: { workspaceId },
      update: {},
      create: { workspaceId, availableCredits: 0n, reservedCredits: 0n },
    });
    const ledgerAgg = await tx.creditLedgerEntry.aggregate({
      _sum: { amountCredits: true },
    });
    const ledgerTotal = BigInt(ledgerAgg._sum?.amountCredits ?? 0n);
    const walletTotal = wallet.availableCredits + wallet.reservedCredits;
    const discrepancies = await tx.providerCostRecord.count({
      where: { reconciliationStatus: 'DISCREPANCY_REVIEW' },
    });

    return {
      isBalanced: ledgerTotal === walletTotal,
      ledgerNetTotal: Number(ledgerTotal),
      walletTotal: Number(walletTotal),
      availableCredits: Number(wallet.availableCredits),
      reservedCredits: Number(wallet.reservedCredits),
      providerCostDiscrepancies: discrepancies,
    };
  });
}
