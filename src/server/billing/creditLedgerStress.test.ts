import { describe, expect, it } from 'vitest';
import { prisma, withTenantDb } from '../db/prisma.ts';
import { grantCredits, reserveCredits, settleReservation } from './creditLedgerService.ts';

/**
 * High-concurrency financial ledger stress test (>5 concurrent requests: 25 parallel reservations).
 * Executed as part of `npm run test:db` when PostgreSQL 16 is running.
 */
describe.skipIf(!process.env.DATABASE_URL)('CreditLedger High-Concurrency Stress (Phase 11D)', () => {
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

      // 25 concurrent reservations of 10 credits each = 250 requested, only 100 available -> max 10 succeed
      const attempts = Array.from({ length: 25 }, (_, i) =>
        reserveCredits({
          workspaceId: workspace.id,
          actorUserId: user.id,
          operationType: 'AI_TEXT_GENERATION',
          estimatedCredits: 10n,
          idempotencyKey: `res_${unique}_${i}`,
          description: `Stress reservation #${i}`,
        })
          .then((r) => ({ ok: true as const, r }))
          .catch(() => ({ ok: false as const }))
      );

      const results = await Promise.all(attempts);
      const succeeded = results.filter((x) => x.ok);
      expect(succeeded.length).toBe(10);

      // Settle all 10 reservations in parallel
      await Promise.all(
        succeeded.map((s, i) =>
          settleReservation({
            workspaceId: workspace.id,
            reservationId: s.r.reservation.id,
            actualCredits: 10n,
            idempotencyKey: `settle_${unique}_${i}`,
            description: `Stress settle #${i}`,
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
