import { createHmac, timingSafeEqual } from 'crypto';

export type PaymentProviderKey = 'RAZORPAY' | 'PADDLE';

export type PaymentLifecycleStatus =
  | 'CREATED'
  | 'PENDING'
  | 'AUTHORIZED'
  | 'CAPTURED'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED'
  | 'DISPUTED'
  | 'UNKNOWN';

export interface PaymentProviderCapabilities {
  provider: PaymentProviderKey;
  displayName: string;
  configured: boolean;
  missingEnvKeys: string[];
  supportsUpiAutoPay: boolean;
  supportsMerchantOfRecordTax: boolean;
  supportsHostedCheckout: boolean;
  supportsRefunds: boolean;
}

export interface CheckoutSessionResult {
  externalCheckoutId: string;
  checkoutUrl: string;
  status: PaymentLifecycleStatus;
  executionMode: 'SANDBOX' | 'LIVE' | 'MOCK_HARNESS';
}

export interface PaymentProviderAdapter {
  readonly provider: PaymentProviderKey;
  isConfigured(): boolean;
  getCapabilities(): PaymentProviderCapabilities;
  createCustomer(params: { workspaceId: string; email: string }): Promise<{ externalCustomerId: string }>;
  createCheckoutSession(params: {
    externalCustomerId: string;
    amountMinor: number;
    currency: string;
    description: string;
    successUrl: string;
    cancelUrl: string;
    idempotencyKey: string;
  }): Promise<CheckoutSessionResult>;
  createRefund(params: {
    externalTxnId: string;
    amountMinor: number;
    reason: string;
  }): Promise<{ externalRefundId: string; status: 'REFUNDED' | 'PARTIALLY_REFUNDED' | 'PENDING' }>;
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean;
}

function missingEnvs(keys: string[]): string[] {
  return keys.filter((k) => !process.env[k]?.trim());
}

export function verifyHmacSha256Hex(rawBody: Buffer, signatureHex: string | undefined, secret: string): boolean {
  if (!signatureHex || !secret) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHex.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const RAZORPAY_ADAPTER: PaymentProviderAdapter = {
  provider: 'RAZORPAY',
  isConfigured: () =>
    missingEnvs(['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']).length === 0,
  getCapabilities: () => {
    const missing = missingEnvs(['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']);
    return {
      provider: 'RAZORPAY',
      displayName: 'Razorpay (India UPI AutoPay, Cards & e-Mandate)',
      configured: missing.length === 0,
      missingEnvKeys: missing,
      supportsUpiAutoPay: true,
      supportsMerchantOfRecordTax: false,
      supportsHostedCheckout: true,
      supportsRefunds: true,
    };
  },
  createCustomer: async () => {
    if (!RAZORPAY_ADAPTER.isConfigured()) {
      throw new Error('BLOCKED_CREDENTIALS: Razorpay API keys are not configured.');
    }
    throw new Error('BLOCKED_MERCHANT_APPROVAL: Live Razorpay API call requires verified merchant keys.');
  },
  createCheckoutSession: async () => {
    if (!RAZORPAY_ADAPTER.isConfigured()) {
      throw new Error('BLOCKED_CREDENTIALS: Razorpay API keys are not configured.');
    }
    throw new Error('BLOCKED_MERCHANT_APPROVAL: Live Razorpay checkout requires verified merchant keys.');
  },
  createRefund: async () => {
    if (!RAZORPAY_ADAPTER.isConfigured()) {
      throw new Error('BLOCKED_CREDENTIALS: Razorpay API keys are not configured.');
    }
    throw new Error('BLOCKED_MERCHANT_APPROVAL: Live Razorpay refund requires verified merchant keys.');
  },
  verifyWebhookSignature: (rawBody, signatureHeader) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() ?? '';
    return verifyHmacSha256Hex(rawBody, signatureHeader, secret);
  },
};

const PADDLE_ADAPTER: PaymentProviderAdapter = {
  provider: 'PADDLE',
  isConfigured: () => missingEnvs(['PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET']).length === 0,
  getCapabilities: () => {
    const missing = missingEnvs(['PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET']);
    return {
      provider: 'PADDLE',
      displayName: 'Paddle (Global Merchant of Record)',
      configured: missing.length === 0,
      missingEnvKeys: missing,
      supportsUpiAutoPay: false,
      supportsMerchantOfRecordTax: true,
      supportsHostedCheckout: true,
      supportsRefunds: true,
    };
  },
  createCustomer: async () => {
    throw new Error('BLOCKED_CREDENTIALS: Paddle API key is not configured.');
  },
  createCheckoutSession: async () => {
    throw new Error('BLOCKED_CREDENTIALS: Paddle API key is not configured.');
  },
  createRefund: async () => {
    throw new Error('BLOCKED_CREDENTIALS: Paddle API key is not configured.');
  },
  verifyWebhookSignature: (rawBody, signatureHeader) => {
    const secret = process.env.PADDLE_WEBHOOK_SECRET?.trim() ?? '';
    return verifyHmacSha256Hex(rawBody, signatureHeader, secret);
  },
};

export function getPaymentProviderAdapter(provider: PaymentProviderKey): PaymentProviderAdapter {
  return provider === 'PADDLE' ? PADDLE_ADAPTER : RAZORPAY_ADAPTER;
}

export function listPaymentProviders(): PaymentProviderCapabilities[] {
  return [RAZORPAY_ADAPTER.getCapabilities(), PADDLE_ADAPTER.getCapabilities()];
}
