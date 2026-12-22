import 'dotenv/config';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import { withTenantDb } from '../db/prisma.ts';
import {
  grantCredits,
  reconcileWorkspaceLedger,
  releaseCreditReservation,
  reserveCredits,
  settleCreditReservation,
} from '../billing/creditLedgerService.ts';

const RUN = `cred-10c-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 10C AI Usage Metering & Credit Ledger (Integration & Concurrency)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let userAId = '';
  let workspaceA = '';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `Cred ${tag}`,
        email,
        password: 'StrongPassword!2026',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user?: { id: string } };
    return { userId: body.user?.id ?? '', cookie: getCookie(res) };
  }

  async function api(cookie: string, method: string, reqPath: string, body?: unknown) {
    return fetch(`${baseUrl}${reqPath}`, {
      method,
      headers: {
        Cookie: cookie,
        Origin: 'http://localhost:3000',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  beforeAll(async () => {
    const app = await createApp({
      enableFrontend: false,
      authRateLimit: { windowMs: 60_000, max: 500 },
      apiRateLimit: { windowMs: 60_000, max: 500 },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const a = await register('a');
    const b = await register('b');
    userAId = a.userId;
    cookieA = a.cookie;
    cookieB = b.cookie;

    const wsA = await api(cookieA, 'POST', '/api/v1/workspaces', {
      name: `${RUN} WS A`,
      slug: `${RUN}-ws-a`,
      type: 'BUSINESS',
    });
    workspaceA = ((await wsA.json()) as { workspace: { id: string } }).workspace.id;

    await api(cookieB, 'POST', '/api/v1/workspaces', {
      name: `${RUN} WS B`,
      slug: `${RUN}-ws-b`,
      type: 'BUSINESS',
    });
  }, 60_000);

  afterAll(async () => {
    delete process.env.ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('prevents concurrent double-spend via SELECT FOR UPDATE, enforces idempotency, handles uncertain billing, and reconciles ledger', async () => {
    // 1. Grant 100 credits (idempotent replay returns same grant without doubling)
    const g1 = await grantCredits({
      workspaceId: workspaceA,
      actorUserId: userAId,
      sourceType: 'TOPUP_PURCHASE',
      amountCredits: 100n,
      idempotencyKey: `${RUN}-grant-1`,
      description: 'Initial 100 credit pack',
    });
    expect(g1.idempotentReplay).toBe(false);

    const g1Dup = await grantCredits({
      workspaceId: workspaceA,
      actorUserId: userAId,
      sourceType: 'TOPUP_PURCHASE',
      amountCredits: 100n,
      idempotencyKey: `${RUN}-grant-1`,
      description: 'Duplicate grant replay',
    });
    expect(g1Dup.idempotentReplay).toBe(true);

    // 2. Concurrent race: 5 simultaneous jobs each reserving 45 credits (VIDEO_GENERATION_SEC = 50 credits/sec, wait: IMAGE_GENERATION = 15 credits/img -> qty 3 = 45 credits)
    // Out of 100 credits, ONLY 2 jobs (90 credits) can succeed; 3 must fail with 402 INSUFFICIENT_CREDITS!
    const concurrentResults = await Promise.allSettled(
      [1, 2, 3, 4, 5].map((i) =>
        reserveCredits({
          workspaceId: workspaceA,
          resourceType: 'IMAGE_GENERATION',
          quantity: 3, // 3 * 15 = 45 credits
          idempotencyKey: `${RUN}-race-${i}`,
        })
      )
    );
    const succeeded = concurrentResults.filter((r) => r.status === 'fulfilled');
    const rejected = concurrentResults.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(2);
    expect(rejected).toHaveLength(3);

    // 3. Settle first reservation with lower actual usage (qty 2 = 30 credits -> 15 unused released)
    const resv1 = (succeeded[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof reserveCredits>>>)
      .value.reservation;
    const settle1 = await settleCreditReservation({
      workspaceId: workspaceA,
      reservationId: resv1.id,
      userId: userAId,
      actualQuantity: 2,
      provider: 'gemini-imagen',
      executionMode: 'MOCK_HARNESS',
      actualProviderMicroUsd: 78_000n,
      externalBillingStatus: 'CONFIRMED',
      idempotencyKey: `${RUN}-settle-1`,
    });
    expect(settle1.idempotentReplay).toBe(false);

    // Duplicate settlement is idempotent
    const settle1Dup = await settleCreditReservation({
      workspaceId: workspaceA,
      reservationId: resv1.id,
      userId: userAId,
      actualQuantity: 2,
      provider: 'gemini-imagen',
      executionMode: 'MOCK_HARNESS',
      externalBillingStatus: 'CONFIRMED',
      idempotencyKey: `${RUN}-settle-1`,
    });
    expect(settle1Dup.idempotentReplay).toBe(true);

    // 4. Uncertain external billing on 2nd reservation: holds reservation & refuses auto-release!
    const resv2 = (succeeded[1] as PromiseFulfilledResult<Awaited<ReturnType<typeof reserveCredits>>>)
      .value.reservation;
    const uncertainSettle = await settleCreditReservation({
      workspaceId: workspaceA,
      reservationId: resv2.id,
      userId: userAId,
      actualQuantity: 3,
      provider: 'runway',
      executionMode: 'MOCK_HARNESS',
      externalBillingStatus: 'UNKNOWN',
      idempotencyKey: `${RUN}-settle-2-uncertain`,
    });
    expect(uncertainSettle.heldForUncertainBilling).toBe(true);

    await expect(
      releaseCreditReservation({
        workspaceId: workspaceA,
        reservationId: resv2.id,
        externalBillingStatus: 'UNKNOWN',
        reason: 'Timeout',
        idempotencyKey: `${RUN}-rel-uncertain`,
      })
    ).rejects.toThrow(/UNKNOWN/i);

    // Once confirmed no charge, release succeeds idempotently
    const relOk = await releaseCreditReservation({
      workspaceId: workspaceA,
      reservationId: resv2.id,
      externalBillingStatus: 'CONFIRMED_NO_CHARGE',
      reason: 'Provider confirmed no charge',
      idempotencyKey: `${RUN}-rel-ok`,
    });
    expect(relOk.idempotentReplay).toBe(false);

    // 5. Ledger immutability: zunowave_app cannot delete credit_ledger_entries
    await expect(
      withTenantDb(workspaceA, (tx) => tx.creditLedgerEntry.deleteMany())
    ).rejects.toThrow(/permission denied/i);

    // 6. Exact reconciliation: 100 granted - 30 settled = 70 available, 0 reserved
    const rec = await reconcileWorkspaceLedger(workspaceA);
    expect(rec.isBalanced).toBe(true);
    expect(rec.walletTotal).toBe(70);
    expect(rec.availableCredits).toBe(70);
    expect(rec.reservedCredits).toBe(0);
    expect(rec.providerCostDiscrepancies).toBe(1);

    // 7. Emergency shutdown fails closed (503)
    process.env.ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN = 'true';
    const shutRes = await api(
      cookieA,
      'POST',
      `/api/v1/workspaces/${workspaceA}/billing/credits/reserve`,
      { resourceType: 'AI_INPUT_TOKENS', quantity: 1, idempotencyKey: `${RUN}-shut` }
    );
    expect(shutRes.status).toBe(503);
    delete process.env.ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN;

    // 8. Cross-tenant isolation: User B gets 403
    const crossRes = await api(
      cookieB,
      'GET',
      `/api/v1/workspaces/${workspaceA}/billing/credits/wallet`
    );
    expect(crossRes.status).toBe(403);
  });
});
