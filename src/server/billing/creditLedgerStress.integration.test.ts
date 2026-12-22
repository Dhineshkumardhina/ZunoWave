import { describe, expect, it } from 'vitest';
import { prisma, withTenantDb } from '../db/prisma.ts';
import { grantCredits, reserveCredits, settleCreditReservation } from './creditLedgerService.ts';

/**
 * High-concurrency financial ledger stress test (25 parallel reservations).
 * Executed as part of `npm run test:db`.
 */
describe.skipIf(!process.env.DATABASE_URL)('CreditLedger High-Concurrency Stress (Phase 11D/11F)', () => {
  it('prevents overdraft and reconciles exact balance across 25 parallel reservations', async () => {
    const unique = `stress_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const user = await prisma.user.create({
      data: { email: `${unique}@test.zunowave.local`, name: 'Stress Tester' },
    });
    const workspace = await prisma.workspace.create({
      data: { name: `Stress WS ${unique}`, slug: unique, type: 'PERSONAL', ownerId: user.id },
    });

    try {
      await grantCredits({
        workspaceId: workspace.id,
        actorUserId: user.id,
        sourceType: 'TOPUP_PURCHASE',
        amountCredits: 100n,
        idempotencyKey: `grant_${unique}`,
        description: 'Stress test grant (100 credits)',
      });

      // AGENT_EXECUTION = 5 credits/unit, quantity 2 = 10 credits each.
      // 25 concurrent reservations = 250 requested, only 100 available -> max 10 succeed.
      const attempts = Array.from({ length: 25 }, (_, i) =>
        reserveCredits({
          workspaceId: workspace.id,
          resourceType: 'AGENT_EXECUTION',
          quantity: 2,
          idempotencyKey: `res_${unique}_${i}`,
        })
          .then((r) => ({ ok: true as const, r }))
          .catch(() => ({ ok: false as const }))
      );

      const results = await Promise.all(attempts);
      const succeeded = results.filter((x) => x.ok);
      expect(succeeded.length).toBe(10);

      await Promise.all(
        succeeded.map((s, i) =>
          settleCreditReservation({
            workspaceId: workspace.id,
            reservationId: s.r.reservation.id,
            userId: user.id,
            actualQuantity: 2,
            provider: 'synthetic-stress',
            executionMode: 'SYNTHETIC_FIXTURE',
            externalBillingStatus: 'CONFIRMED',
            idempotencyKey: `settle_${unique}_${i}`,
          })
        )
      );

      const wallet = await withTenantDb(workspace.id, (tx) =>
        tx.creditWallet.findUniqueOrThrow({ where: { workspaceId: workspace.id } })
      );
      expect(wallet.availableCredits).toBe(0n);
      expect(wallet.reservedCredits).toBe(0n);
    } finally {
      await prisma.workspace.delete({ where: { id: workspace.id } }).catch(() => {});
      await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    }
  });
});
