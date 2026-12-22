import { getJson, postJson } from './apiClient';

export interface SubscriptionPlanItem {
  id: string;
  code: 'FREE_TRIAL' | 'PERSONAL' | 'BUSINESS' | 'AGENCY';
  name: string;
  description: string;
  tierRank: number;
  versions: Array<{
    id: string;
    billingInterval: 'MONTHLY' | 'ANNUAL';
    currency: string;
    amountMinor: number;
    includedCredits: number;
    trialDays: number;
    entitlements: Array<{
      featureKey: string;
      intLimit: number | null;
      boolEnabled: boolean | null;
      stringValue: string | null;
    }>;
  }>;
}

export interface SubscriptionItem {
  id: string;
  status: string;
  isSimulated: boolean;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  planVersion: {
    billingInterval: 'MONTHLY' | 'ANNUAL';
    amountMinor: number;
    currency: string;
    includedCredits: number;
    plan: { code: string; name: string };
  };
  pendingPlanVersion?: {
    plan: { code: string; name: string };
  } | null;
}

export interface CreditWalletSummaryResponse {
  wallet: {
    availableCredits: number;
    reservedCredits: number;
  };
  lowCreditWarning: boolean;
  grants: Array<{
    id: string;
    sourceType: string;
    initialCredits: number;
    remainingCredits: number;
    expiresAt: string | null;
  }>;
  recentLedger: Array<{
    id: string;
    entryType: string;
    amountCredits: number;
    balanceAfter: number;
    description: string;
    createdAt: string;
  }>;
}

export interface UsageEventItem {
  id: string;
  resourceType: string;
  quantity: number;
  unit: string;
  creditsCharged: number;
  metadataJson: { provider?: string; model?: string; executionMode?: string };
  createdAt: string;
}

export interface PaymentProviderInfo {
  provider: 'RAZORPAY' | 'PADDLE';
  displayName: string;
  configured: boolean;
  missingEnvKeys: string[];
  supportsUpiAutoPay: boolean;
  supportsMerchantOfRecordTax: boolean;
}

export interface BillingInvoiceItem {
  id: string;
  invoiceNumber: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  status: string;
  issuedAt: string;
}

export interface PlatformAdminOverview {
  workspaceCount: number;
  subscriptionCount: number;
  liveRevenueMinor: number;
  simulatedRevenueMinor: number;
  estimatedProviderCostMicroUsd: number;
  actualProviderCostMicroUsd: number;
  infraCostMicroUsd: number;
  discrepancyCount: number;
  failedPaymentsCount: number;
  emergencyGenerationShutdown: boolean;
}

export const billingApi = {
  listPlans(workspaceId: string) {
    return getJson<{ plans: SubscriptionPlanItem[] }>(
      `/api/v1/workspaces/${workspaceId}/billing/plans`
    );
  },

  getSubscription(workspaceId: string) {
    return getJson<{ subscription: SubscriptionItem | null }>(
      `/api/v1/workspaces/${workspaceId}/billing/subscription`
    );
  },

  getEntitlements(workspaceId: string) {
    return getJson<{
      hasExplicitSubscription: boolean;
      subscriptionStatus: string;
      planCode: string;
      entitlements: Record<string, unknown>;
    }>(`/api/v1/workspaces/${workspaceId}/billing/entitlements`);
  },

  startTrial(workspaceId: string) {
    return postJson<{ trialDays?: number }, { subscription: SubscriptionItem }>(
      `/api/v1/workspaces/${workspaceId}/billing/subscription/trial`,
      {}
    );
  },

  activatePlan(
    workspaceId: string,
    planCode: 'PERSONAL' | 'BUSINESS' | 'AGENCY',
    billingInterval: 'MONTHLY' | 'ANNUAL'
  ) {
    return postJson<
      { planCode: string; billingInterval: string },
      { subscription: SubscriptionItem }
    >(`/api/v1/workspaces/${workspaceId}/billing/subscription/activate`, {
      planCode,
      billingInterval,
    });
  },

  upgradePlan(
    workspaceId: string,
    targetPlanCode: 'PERSONAL' | 'BUSINESS' | 'AGENCY',
    billingInterval: 'MONTHLY' | 'ANNUAL'
  ) {
    return postJson<
      { targetPlanCode: string; billingInterval: string },
      { subscription: SubscriptionItem }
    >(`/api/v1/workspaces/${workspaceId}/billing/subscription/upgrade`, {
      targetPlanCode,
      billingInterval,
    });
  },

  downgradePlan(
    workspaceId: string,
    targetPlanCode: 'FREE_TRIAL' | 'PERSONAL' | 'BUSINESS',
    billingInterval: 'MONTHLY' | 'ANNUAL'
  ) {
    return postJson<
      { targetPlanCode: string; billingInterval: string },
      { subscription: SubscriptionItem }
    >(`/api/v1/workspaces/${workspaceId}/billing/subscription/downgrade`, {
      targetPlanCode,
      billingInterval,
    });
  },

  cancelSubscription(workspaceId: string, immediate = false) {
    return postJson<{ immediate: boolean }, { subscription: SubscriptionItem }>(
      `/api/v1/workspaces/${workspaceId}/billing/subscription/cancel`,
      { immediate }
    );
  },

  getWallet(workspaceId: string) {
    return getJson<CreditWalletSummaryResponse>(
      `/api/v1/workspaces/${workspaceId}/billing/credits/wallet`
    );
  },

  getUsage(workspaceId: string) {
    return getJson<{ usageEvents: UsageEventItem[] }>(
      `/api/v1/workspaces/${workspaceId}/billing/credits/usage`
    );
  },

  listPaymentProviders(workspaceId: string) {
    return getJson<{
      providers: PaymentProviderInfo[];
      creditPacks: Array<{ code: string; name: string; credits: number; amountMinorUsd: number }>;
    }>(`/api/v1/workspaces/${workspaceId}/billing/payments/providers`);
  },

  listTransactions(workspaceId: string) {
    return getJson<{
      transactions: Array<{
        id: string;
        provider: string;
        kind: string;
        currency: string;
        amountMinor: number;
        status: string;
        isSimulated: boolean;
        createdAt: string;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/billing/payments/transactions`);
  },

  listInvoices(workspaceId: string) {
    return getJson<{ invoices: BillingInvoiceItem[] }>(
      `/api/v1/workspaces/${workspaceId}/billing/invoices`
    );
  },

  getAdminOverview() {
    return getJson<PlatformAdminOverview>('/api/v1/admin/overview');
  },

  toggleEmergencyShutdown(enabled: boolean) {
    return postJson<{ enabled: boolean }, { emergencyGenerationShutdown: boolean }>(
      '/api/v1/admin/emergency-shutdown',
      { enabled }
    );
  },
};
