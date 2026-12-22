import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  billingApi,
  type BillingInvoiceItem,
  type CreditWalletSummaryResponse,
  type PaymentProviderInfo,
  type SubscriptionItem,
  type SubscriptionPlanItem,
  type UsageEventItem,
} from '../services/billingApi';
import { SaasAdminTab } from '../components/billing/SaasAdminTab';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  LoadingState,
  Modal,
  Select,
  StatusBadge,
  Tabs,
} from '../components/ui';

type BillingTabId = 'plans' | 'wallet' | 'history' | 'admin';

export const BillingPage: React.FC = () => {
  const { activeWorkspaceUuid, pushToast } = useApp();

  const [activeTab, setActiveTab] = useState<BillingTabId>('plans');
  const [interval, setInterval] = useState<'MONTHLY' | 'ANNUAL'>('MONTHLY');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [plans, setPlans] = useState<SubscriptionPlanItem[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionItem | null>(null);
  const [walletSummary, setWalletSummary] = useState<CreditWalletSummaryResponse | null>(null);
  const [usageEvents, setUsageEvents] = useState<UsageEventItem[]>([]);
  const [providers, setProviders] = useState<PaymentProviderInfo[]>([]);
  const [creditPacks, setCreditPacks] = useState<
    Array<{ code: string; name: string; credits: number; amountMinorUsd: number }>
  >([]);
  const [invoices, setInvoices] = useState<BillingInvoiceItem[]>([]);
  const [transactions, setTransactions] = useState<
    Array<{
      id: string;
      provider: string;
      kind: string;
      currency: string;
      amountMinor: number;
      status: string;
      isSimulated: boolean;
      createdAt: string;
    }>
  >([]);

  const [usageResourceFilter, setUsageResourceFilter] = useState('ALL');
  const [confirmPlanAction, setConfirmPlanAction] = useState<{
    action: 'ACTIVATE' | 'UPGRADE' | 'DOWNGRADE' | 'CANCEL';
    planCode?: 'FREE_TRIAL' | 'PERSONAL' | 'BUSINESS' | 'AGENCY';
    consequence: string;
  } | null>(null);

  const loadBillingData = useCallback(async () => {
    if (!activeWorkspaceUuid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [plansRes, subRes, walletRes, usageRes, provRes, invRes, txnRes] = await Promise.all([
        billingApi.listPlans(activeWorkspaceUuid),
        billingApi.getSubscription(activeWorkspaceUuid),
        billingApi.getWallet(activeWorkspaceUuid),
        billingApi.getUsage(activeWorkspaceUuid),
        billingApi.listPaymentProviders(activeWorkspaceUuid),
        billingApi.listInvoices(activeWorkspaceUuid).catch(() => ({ invoices: [] })),
        billingApi.listTransactions(activeWorkspaceUuid).catch(() => ({ transactions: [] })),
      ]);

      setPlans(plansRes.plans);
      setSubscription(subRes.subscription);
      setWalletSummary(walletRes);
      setUsageEvents(usageRes.usageEvents);
      setProviders(provRes.providers);
      setCreditPacks(provRes.creditPacks);
      setInvoices(invRes.invoices);
      setTransactions(txnRes.transactions);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load Billing Studio.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceUuid]);

  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      if (!cancelled) void loadBillingData();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [loadBillingData]);

  const filteredUsage = useMemo(
    () =>
      usageResourceFilter === 'ALL'
        ? usageEvents
        : usageEvents.filter((u) => u.resourceType === usageResourceFilter),
    [usageEvents, usageResourceFilter]
  );

  const handleConfirmedPlanChange = async () => {
    if (!activeWorkspaceUuid || !confirmPlanAction) return;
    setBusy(true);
    try {
      if (confirmPlanAction.action === 'CANCEL') {
        await billingApi.cancelSubscription(activeWorkspaceUuid, false);
        pushToast('Cancellation scheduled for end of billing period.', 'info');
      } else if (confirmPlanAction.action === 'ACTIVATE' && confirmPlanAction.planCode) {
        if (confirmPlanAction.planCode === 'FREE_TRIAL') {
          await billingApi.startTrial(activeWorkspaceUuid);
        } else {
          await billingApi.activatePlan(
            activeWorkspaceUuid,
            confirmPlanAction.planCode,
            interval
          );
        }
        pushToast(`Activated ${confirmPlanAction.planCode} (${interval}) in Sandbox Mode.`, 'success');
      } else if (confirmPlanAction.action === 'UPGRADE' && confirmPlanAction.planCode) {
        await billingApi.upgradePlan(
          activeWorkspaceUuid,
          confirmPlanAction.planCode as 'PERSONAL' | 'BUSINESS' | 'AGENCY',
          interval
        );
        pushToast(`Upgraded to ${confirmPlanAction.planCode}.`, 'success');
      } else if (confirmPlanAction.action === 'DOWNGRADE' && confirmPlanAction.planCode) {
        await billingApi.downgradePlan(
          activeWorkspaceUuid,
          confirmPlanAction.planCode as 'FREE_TRIAL' | 'PERSONAL' | 'BUSINESS',
          interval
        );
        pushToast(`Downgrade to ${confirmPlanAction.planCode} scheduled at period end.`, 'info');
      }
      setConfirmPlanAction(null);
      await loadBillingData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Subscription update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!activeWorkspaceUuid) {
    return (
      <EmptyState
        icon="payments"
        title="No Workspace Selected"
        description="Select or create a workspace to manage subscriptions, credit balances, and invoices."
      />
    );
  }

  const currentRank =
    plans.find((p) => p.code === subscription?.planVersion.plan.code)?.tierRank ?? -1;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">
            Billing & Subscription Studio
          </h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Manage workspace plans, server-enforced entitlements, immutable AI credit ledger, and
            invoices.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge
            label={subscription ? `${subscription.planVersion.plan.name} · ${subscription.status}` : 'Sandbox Default'}
            tone={subscription?.status === 'ACTIVE' ? 'success' : 'info'}
          />
          <Button size="sm" variant="outline" icon="refresh" onClick={() => void loadBillingData()}>
            Refresh
          </Button>
        </div>
      </div>

      {/* Honest Sandbox / Non-Live Payment Banner */}
      <div className="p-3.5 rounded-xl bg-info-container/50 border border-info/30 text-on-info-container text-[12.5px] flex items-start gap-2.5">
        <span className="material-symbols-outlined text-[19px] shrink-0 mt-0.5">info</span>
        <div>
          <strong>Sandbox / Illustrative Pricing Mode:</strong> Live payment collection is disabled (
          {providers.every((p) => !p.configured)
            ? 'Razorpay & Paddle credentials not configured'
            : 'Sandbox keys active'}
          ). Simulated subscriptions are flagged <span className="font-mono">isSimulated: true</span>{' '}
          and never reported as real revenue.
        </div>
      </div>

      {loadError && (
        <div className="p-4 rounded-2xl bg-error-container/60 border border-light-error/30 text-on-error-container flex items-center justify-between gap-3 text-[13px]">
          <span>{loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void loadBillingData()}>
            Retry
          </Button>
        </div>
      )}

      <Tabs
        variant="underline"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { id: 'plans', label: 'Plans & Subscription' },
          {
            id: 'wallet',
            label: `Credit Wallet & Usage (${walletSummary?.wallet.availableCredits ?? 0})`,
          },
          { id: 'history', label: `Billing History & Invoices (${invoices.length})` },
          { id: 'admin', label: 'Platform Admin' },
        ]}
      />

      {loading ? (
        <LoadingState label="Loading Billing Studio..." />
      ) : (
        <>
          {activeTab === 'plans' && (
            <div className="space-y-6">
              {/* Current Subscription Summary */}
              {subscription && (
                <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h2 className="text-[16px] font-semibold">
                        {subscription.planVersion.plan.name} (
                        {subscription.planVersion.billingInterval})
                      </h2>
                      <StatusBadge label={subscription.status} tone="info" />
                      {subscription.isSimulated && (
                        <StatusBadge label="SANDBOX" tone="warning" />
                      )}
                    </div>
                    <p className="text-[12.5px] text-light-on-surface-variant">
                      Current Period:{' '}
                      <span className="font-mono">
                        {subscription.currentPeriodStart.slice(0, 10)} →{' '}
                        {subscription.currentPeriodEnd.slice(0, 10)}
                      </span>
                      {subscription.cancelAtPeriodEnd && ' · Cancels at period end'}
                      {subscription.pendingPlanVersion &&
                        ` · Scheduled downgrade to ${subscription.pendingPlanVersion.plan.name}`}
                    </p>
                  </div>
                  {!subscription.cancelAtPeriodEnd &&
                    subscription.status !== 'CANCELLED' &&
                    subscription.status !== 'EXPIRED' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setConfirmPlanAction({
                            action: 'CANCEL',
                            consequence:
                              'Your workspace will retain access until the current period ends, after which paid features pause while existing projects remain preserved.',
                          })
                        }
                      >
                        Request Cancellation
                      </Button>
                    )}
                </Card>
              )}

              {/* Interval Switcher */}
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-light-on-surface">
                  Available Plans (Illustrative Sandbox Pricing)
                </span>
                <div className="flex p-1 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/70">
                  {(['MONTHLY', 'ANNUAL'] as const).map((intv) => (
                    <button
                      key={intv}
                      type="button"
                      onClick={() => setInterval(intv)}
                      className={`px-3 py-1 rounded-md text-[12px] font-mono font-semibold cursor-pointer ${
                        interval === intv
                          ? 'bg-light-primary text-light-on-primary'
                          : 'text-light-on-surface-variant'
                      }`}
                    >
                      {intv}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                {plans.map((plan) => {
                  const ver =
                    plan.versions.find((v) => v.billingInterval === interval) ?? plan.versions[0];
                  const isCurrent = subscription?.planVersion.plan.code === plan.code;
                  const entMap = new Map(ver?.entitlements.map((e) => [e.featureKey, e]) ?? []);
                  const priceLabel = ver ? `$${(ver.amountMinor / 100).toFixed(0)}` : '$0';

                  return (
                    <Card key={plan.id} className="p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-[15px] font-semibold">{plan.name}</h3>
                          {isCurrent && <StatusBadge label="Current" tone="success" />}
                        </div>
                        <div className="font-display text-[26px] font-semibold">
                          {priceLabel}
                          <span className="text-[12px] font-normal text-light-on-surface-variant">
                            /{interval === 'ANNUAL' ? 'yr' : 'mo'}
                          </span>
                        </div>
                        <p className="text-[12px] text-light-on-surface-variant">
                          {plan.description}
                        </p>
                        <ul className="text-[12px] space-y-1 text-light-on-surface-variant pt-2 border-t border-light-surface-variant">
                          <li>• {ver?.includedCredits.toLocaleString() ?? 0} included AI credits</li>
                          <li>• {entMap.get('maxMembers')?.intLimit ?? 1} workspace member(s)</li>
                          <li>• {entMap.get('maxProjects')?.intLimit ?? 2} active projects</li>
                          <li>
                            • Max resolution:{' '}
                            {entMap.get('maxExportResolution')?.stringValue ?? '720p'}
                          </li>
                          <li>
                            • Premium AI providers:{' '}
                            {entMap.get('allowPremiumProviders')?.boolEnabled ? 'Included' : 'No'}
                          </li>
                        </ul>
                      </div>

                      {!isCurrent && (
                        <Button
                          size="sm"
                          variant={plan.tierRank > currentRank ? 'primary' : 'outline'}
                          onClick={() => {
                            if (!subscription) {
                              setConfirmPlanAction({
                                action: 'ACTIVATE',
                                planCode: plan.code,
                                consequence: `Activates ${plan.name} (${interval}) in Sandbox Mode and applies its server-side entitlement limits immediately.`,
                              });
                            } else if (plan.tierRank > currentRank) {
                              setConfirmPlanAction({
                                action: 'UPGRADE',
                                planCode: plan.code,
                                consequence: `Upgrades immediately to ${plan.name}, unlocking higher limits and features.`,
                              });
                            } else {
                              setConfirmPlanAction({
                                action: 'DOWNGRADE',
                                planCode: plan.code,
                                consequence: `Schedules downgrade to ${plan.name} at period end. All existing projects and media will be preserved.`,
                              });
                            }
                          }}
                        >
                          {!subscription
                            ? plan.code === 'FREE_TRIAL'
                              ? 'Start 14-Day Trial'
                              : `Activate ${plan.name}`
                            : plan.tierRank > currentRank
                              ? 'Upgrade Plan'
                              : 'Schedule Downgrade'}
                        </Button>
                      )}
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'wallet' && walletSummary && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Card className="p-5">
                  <div className="text-[12px] text-light-on-surface-variant">Available Credits</div>
                  <div className="text-[26px] font-mono font-semibold mt-1">
                    {walletSummary.wallet.availableCredits.toLocaleString()}
                  </div>
                  {walletSummary.lowCreditWarning && (
                    <div className="mt-2">
                      <StatusBadge label="Low Credit Balance" tone="warning" />
                    </div>
                  )}
                </Card>
                <Card className="p-5">
                  <div className="text-[12px] text-light-on-surface-variant">
                    Reserved (In-Flight Jobs)
                  </div>
                  <div className="text-[26px] font-mono font-semibold mt-1">
                    {walletSummary.wallet.reservedCredits.toLocaleString()}
                  </div>
                </Card>
                <Card className="p-5">
                  <div className="text-[12px] text-light-on-surface-variant">
                    Active Credit Grants
                  </div>
                  <div className="text-[26px] font-mono font-semibold mt-1">
                    {walletSummary.grants.length}
                  </div>
                </Card>
              </div>

              {/* Payment Gateway & Credit Packs */}
              <Card className="p-5 space-y-4">
                <CardHeader
                  title="Top-Up Credit Packs & Payment Gateways"
                  subtitle="Hosted checkout requires configured Razorpay or Paddle credentials."
                />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {providers.map((p) => (
                    <div
                      key={p.provider}
                      className="p-3 rounded-xl border border-light-outline-variant flex items-center justify-between text-[12px]"
                    >
                      <div>
                        <div className="font-semibold">{p.displayName}</div>
                        <div className="text-light-on-surface-variant">
                          {p.configured
                            ? 'Configured'
                            : `Missing: ${p.missingEnvKeys.join(', ')}`}
                        </div>
                      </div>
                      <StatusBadge
                        label={p.configured ? 'Ready' : 'Missing Credentials'}
                        tone={p.configured ? 'success' : 'warning'}
                      />
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-3">
                  {creditPacks.map((pack) => (
                    <div
                      key={pack.code}
                      className="p-3 rounded-xl border border-light-outline-variant text-[12.5px] flex items-center gap-3"
                    >
                      <div>
                        <div className="font-semibold">{pack.name}</div>
                        <div className="font-mono text-light-on-surface-variant">
                          ${(pack.amountMinorUsd / 100).toFixed(2)} USD
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={providers.every((p) => !p.configured)}
                      >
                        Checkout
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>

              {/* Usage Breakdown */}
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <CardHeader title="Usage Events & Ledger History" className="mb-0" />
                  <div className="w-56">
                    <Select
                      aria-label="Filter usage by resource"
                      value={usageResourceFilter}
                      onChange={(e) => setUsageResourceFilter(e.target.value)}
                    >
                      <option value="ALL">All Operations</option>
                      <option value="AI_INPUT_TOKENS">AI Input Tokens</option>
                      <option value="IMAGE_GENERATION">Image Generation</option>
                      <option value="VIDEO_GENERATION_SEC">Video Generation</option>
                      <option value="TTS_CHARS">Speech Synthesis</option>
                      <option value="CPU_RENDER_SEC">Media Rendering</option>
                    </Select>
                  </div>
                </div>
                {filteredUsage.length === 0 ? (
                  <p className="text-[12.5px] text-light-on-surface-variant">
                    No settled usage events recorded yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12.5px]">
                      <thead>
                        <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase">
                          <th className="py-2 px-3">Operation</th>
                          <th className="py-2 px-3">Quantity</th>
                          <th className="py-2 px-3">Credits</th>
                          <th className="py-2 px-3">Provider / Mode</th>
                          <th className="py-2 px-3">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-light-surface-variant">
                        {filteredUsage.map((u) => (
                          <tr key={u.id}>
                            <td className="py-2 px-3 font-semibold">{u.resourceType}</td>
                            <td className="py-2 px-3 font-mono">
                              {u.quantity} {u.unit}
                            </td>
                            <td className="py-2 px-3 font-mono">{u.creditsCharged}</td>
                            <td className="py-2 px-3">
                              {u.metadataJson.provider ?? '—'} ({u.metadataJson.executionMode ?? '—'})
                            </td>
                            <td className="py-2 px-3 font-mono">
                              {new Date(u.createdAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {activeTab === 'history' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card className="p-5 space-y-3">
                <CardHeader title="Invoices" />
                {invoices.length === 0 ? (
                  <p className="text-[12.5px] text-light-on-surface-variant">No invoices issued.</p>
                ) : (
                  <div className="space-y-2 text-[12.5px]">
                    {invoices.map((inv) => (
                      <div
                        key={inv.id}
                        className="p-3 rounded-xl border border-light-outline-variant flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-mono font-semibold">{inv.invoiceNumber}</div>
                          <div className="text-[11.5px] text-light-on-surface-variant">
                            {inv.currency} {(inv.totalMinor / 100).toFixed(2)} (Tax:{' '}
                            {(inv.taxMinor / 100).toFixed(2)}) · {inv.status}
                          </div>
                        </div>
                        <a
                          href={`/api/v1/workspaces/${activeWorkspaceUuid}/billing/invoices/${inv.id}/download`}
                          className="text-primary underline text-[12px]"
                        >
                          Download
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5 space-y-3">
                <CardHeader title="Payment Transactions" />
                {transactions.length === 0 ? (
                  <p className="text-[12.5px] text-light-on-surface-variant">
                    No payment transactions recorded.
                  </p>
                ) : (
                  <div className="space-y-2 text-[12.5px]">
                    {transactions.map((t) => (
                      <div
                        key={t.id}
                        className="p-3 rounded-xl border border-light-outline-variant flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-semibold">
                            {t.provider} · {t.kind}
                          </div>
                          <div className="font-mono text-[11.5px] text-light-on-surface-variant">
                            {t.currency} {(t.amountMinor / 100).toFixed(2)} · {t.status}
                          </div>
                        </div>
                        <StatusBadge
                          label={t.isSimulated ? 'SANDBOX' : 'LIVE'}
                          tone={t.isSimulated ? 'warning' : 'success'}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}

          {activeTab === 'admin' && <SaasAdminTab pushToast={pushToast} />}
        </>
      )}

      <Modal
        open={Boolean(confirmPlanAction)}
        onClose={() => setConfirmPlanAction(null)}
        title="Confirm Subscription Change"
        subtitle="Review consequences before confirming"
        size="sm"
      >
        {confirmPlanAction && (
          <div className="space-y-4 text-[13px] text-light-on-surface-variant">
            <p>{confirmPlanAction.consequence}</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmPlanAction(null)}>
                Cancel
              </Button>
              <Button onClick={handleConfirmedPlanChange} disabled={busy}>
                {busy ? 'Applying...' : 'Confirm Change'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
