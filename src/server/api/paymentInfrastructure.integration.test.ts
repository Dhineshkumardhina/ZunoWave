import 'dotenv/config';
import { createHmac } from 'crypto';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server.ts';
import type { PaymentProviderAdapter } from '../billing/payments/paymentProvider.ts';
import {
  createHostedCheckoutSession,
  issuePaymentRefund,
} from '../billing/payments/paymentService.ts';
import { getCreditWalletSummary } from '../billing/creditLedgerService.ts';

const RUN = `pay-10d-${Date.now()}`;

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

function makeMockRazorpayAdapter(secret: string): PaymentProviderAdapter {
  return {
    provider: 'RAZORPAY',
    isConfigured: () => true,
    getCapabilities: () => ({
      provider: 'RAZORPAY',
      displayName: 'Razorpay Sandbox Harness',
      configured: true,
      missingEnvKeys: [],
      supportsUpiAutoPay: true,
      supportsMerchantOfRecordTax: false,
      supportsHostedCheckout: true,
      supportsRefunds: true,
    }),
    createCustomer: async ({ workspaceId }) => ({
      externalCustomerId: `cust_mock_${workspaceId.slice(0, 8)}`,
    }),
    createCheckoutSession: async ({ idempotencyKey }) => ({
      externalCheckoutId: `chk_mock_${idempotencyKey}`,
      checkoutUrl: `https://checkout.razorpay.com/mock/${idempotencyKey}`,
      status: 'PENDING',
      executionMode: 'MOCK_HARNESS',
    }),
    createRefund: async ({ amountMinor }) => ({
      externalRefundId: `rfnd_mock_${Date.now()}`,
      status: amountMinor < 4900 ? 'PARTIALLY_REFUNDED' : 'REFUNDED',
    }),
    verifyWebhookSignature: (rawBody, sig) => {
      if (!sig) return false;
      const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
      return sig === expected;
    },
  };
}

describe('Phase 10D Payment Infrastructure, Webhooks, Refunds & Invoices (Integration)', () => {
  let server: Server;
  let baseUrl = '';
  let cookieA = '';
  let cookieB = '';
  let userAId = '';
  let workspaceA = '';
  const prevWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const testSecret = 'whsec_test_phase10d_secret';

  async function register(tag: string) {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `Pay ${tag}`,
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
    process.env.RAZORPAY_WEBHOOK_SECRET = testSecret;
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
    if (prevWebhookSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevWebhookSecret;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('creates checkout without premature grants, verifies raw-body HMAC webhooks, blocks replays, refunds with reversal, and isolates invoices', async () => {
    // 1. Discover payment providers honestly
    const provRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/billing/payments/providers`
    );
    expect(provRes.status).toBe(200);
    const provBody = (await provRes.json()) as {
      providers: Array<{ provider: string; configured: boolean }>;
    };
    expect(provBody.providers.map((p) => p.provider)).toEqual(['RAZORPAY', 'PADDLE']);

    // 2. Create hosted checkout session (server resolves 4900 cents for PACK_10K)
    const mockAdapter = makeMockRazorpayAdapter(testSecret);
    const chk = await createHostedCheckoutSession({
      workspaceId: workspaceA,
      userId: userAId,
      userEmail: 'pay-a@zunowave.local',
      provider: 'RAZORPAY',
      kind: 'CREDIT_PACK',
      creditPackCode: 'PACK_10K',
      successUrl: 'http://localhost:3000/billing?success=1',
      cancelUrl: 'http://localhost:3000/billing?cancel=1',
      idempotencyKey: `${RUN}-chk-1`,
      adapterOverride: mockAdapter,
    });
    expect(chk.transaction.amountMinor).toBe(4900);
    expect(chk.transaction.status).toBe('PENDING');

    // Checkout redirect alone does NOT grant credits!
    const walletBefore = await getCreditWalletSummary(workspaceA);
    expect(Number(walletBefore.wallet.availableCredits)).toBe(0);

    // 3. Forged webhook signature is rejected (401)
    const webhookPayload = JSON.stringify({
      eventId: `${RUN}-evt-1`,
      eventType: 'payment.captured',
      workspaceId: workspaceA,
      transactionId: chk.transaction.id,
      creditPackCode: 'PACK_10K',
    });
    const forgedRes = await fetch(`${baseUrl}/api/v1/webhooks/payments/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': '0000forgedsignature',
      },
      body: webhookPayload,
    });
    expect(forgedRes.status).toBe(401);

    // 4. Valid HMAC-SHA256 webhook grants 10,000 credits & issues invoice
    const validSig = createHmac('sha256', testSecret).update(webhookPayload).digest('hex');
    const whRes = await fetch(`${baseUrl}/api/v1/webhooks/payments/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': validSig,
      },
      body: webhookPayload,
    });
    expect(whRes.status).toBe(200);
    const whBody = (await whRes.json()) as { duplicate: boolean; processed: boolean };
    expect(whBody.duplicate).toBe(false);
    expect(whBody.processed).toBe(true);

    const walletAfter = await getCreditWalletSummary(workspaceA);
    expect(Number(walletAfter.wallet.availableCredits)).toBe(10000);

    // 5. Replay of identical webhook is blocked without double-granting credits!
    const replayRes = await fetch(`${baseUrl}/api/v1/webhooks/payments/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': validSig,
      },
      body: webhookPayload,
    });
    expect(replayRes.status).toBe(200);
    const replayBody = (await replayRes.json()) as { duplicate: boolean; processed: boolean };
    expect(replayBody.duplicate).toBe(true);
    expect(replayBody.processed).toBe(false);

    const walletAfterReplay = await getCreditWalletSummary(workspaceA);
    expect(Number(walletAfterReplay.wallet.availableCredits)).toBe(10000);

    // 6. Invoice listing & download
    const invRes = await api(cookieA, 'GET', `/api/v1/workspaces/${workspaceA}/billing/invoices`);
    expect(invRes.status).toBe(200);
    const invBody = (await invRes.json()) as { invoices: Array<{ id: string; status: string }> };
    expect(invBody.invoices).toHaveLength(1);
    expect(invBody.invoices[0].status).toBe('PAID');

    const dlRes = await api(
      cookieA,
      'GET',
      `/api/v1/workspaces/${workspaceA}/billing/invoices/${invBody.invoices[0].id}/download`
    );
    expect(dlRes.status).toBe(200);

    // 7. Partial refund (2450 / 4900) reverses 5,000 credits cleanly
    await issuePaymentRefund({
      workspaceId: workspaceA,
      userId: userAId,
      transactionId: chk.transaction.id,
      amountMinor: 2450,
      reason: 'Customer requested partial refund',
      adapterOverride: mockAdapter,
    });
    const walletAfterRefund = await getCreditWalletSummary(workspaceA);
    expect(Number(walletAfterRefund.wallet.availableCredits)).toBe(5000);

    // 8. Cross-tenant isolation: User B gets 403 on Workspace A invoices
    const crossRes = await api(cookieB, 'GET', `/api/v1/workspaces/${workspaceA}/billing/invoices`);
    expect(crossRes.status).toBe(403);
  });
});
