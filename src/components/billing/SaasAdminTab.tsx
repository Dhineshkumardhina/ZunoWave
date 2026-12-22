import React, { useCallback, useEffect, useState } from 'react';
import { billingApi, type PlatformAdminOverview } from '../../services/billingApi';
import { Button, Card, CardHeader, LoadingState, StatusBadge } from '../ui';

interface SaasAdminTabProps {
  pushToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const SaasAdminTab: React.FC<SaasAdminTabProps> = ({ pushToast }) => {
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [overview, setOverview] = useState<PlatformAdminOverview | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAdmin = useCallback(async () => {
    setLoading(true);
    setForbidden(false);
    try {
      const res = await billingApi.getAdminOverview();
      setOverview(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('administrator') || msg.includes('403')) {
        setForbidden(true);
      } else {
        setForbidden(true);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      if (!cancelled) void loadAdmin();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [loadAdmin]);

  if (loading) return <LoadingState label="Checking platform administrator authorization..." />;

  if (forbidden || !overview) {
    return (
      <Card className="p-6 space-y-3 border-warning/40 bg-warning-container/30">
        <div className="flex items-center gap-2.5 text-on-warning-container">
          <span className="material-symbols-outlined text-[22px]">admin_panel_settings</span>
          <h3 className="text-[15px] font-semibold">Platform Administrator Authorization Required</h3>
        </div>
        <p className="text-[13px] text-light-on-surface-variant">
          Ordinary workspace owners cannot access SaaS platform-wide revenue, provider cost
          configuration, ledger discrepancy monitoring, or global emergency shutdown controls
          (enforced server-side via <span className="font-mono">requirePlatformAdmin</span>).
        </p>
      </Card>
    );
  }

  const fmtUsd = (minor: number) => `$${(minor / 100).toFixed(2)}`;
  const fmtMicroUsd = (micro: number) => `$${(micro / 1_000_000).toFixed(4)}`;

  return (
    <div className="space-y-5">
      <div className="p-3.5 rounded-xl bg-info-container/50 border border-info/30 text-on-info-container text-[12.5px]">
        <strong>Revenue Separation Policy:</strong> Live customer revenue (
        <span className="font-mono">{fmtUsd(overview.liveRevenueMinor)}</span>) and Sandbox/Simulated
        revenue (<span className="font-mono">{fmtUsd(overview.simulatedRevenueMinor)}</span>) are
        tracked separately. Simulated transactions are never reported as real business revenue.
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-[12px] text-light-on-surface-variant">Workspaces / Subscriptions</div>
          <div className="text-[22px] font-mono font-semibold mt-1">
            {overview.workspaceCount} / {overview.subscriptionCount}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[12px] text-light-on-surface-variant">Live Revenue (Verified)</div>
          <div className="text-[22px] font-mono font-semibold mt-1">
            {fmtUsd(overview.liveRevenueMinor)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[12px] text-light-on-surface-variant">Est. Provider + Infra Cost</div>
          <div className="text-[22px] font-mono font-semibold mt-1">
            {fmtMicroUsd(overview.estimatedProviderCostMicroUsd + overview.infraCostMicroUsd)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[12px] text-light-on-surface-variant">Discrepancies / Failed Pay</div>
          <div className="text-[22px] font-mono font-semibold mt-1">
            {overview.discrepancyCount} / {overview.failedPaymentsCount}
          </div>
        </Card>
      </div>

      <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <CardHeader
            title="Global Emergency Generation Shutdown"
            subtitle="Immediately fails closed (HTTP 503) on all new paid credit reservations platform-wide."
            className="mb-0"
          />
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge
            label={overview.emergencyGenerationShutdown ? 'SHUTDOWN ACTIVE' : 'OPERATIONAL'}
            tone={overview.emergencyGenerationShutdown ? 'error' : 'success'}
          />
          <Button
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await billingApi.toggleEmergencyShutdown(
                  !overview.emergencyGenerationShutdown
                );
                setOverview({
                  ...overview,
                  emergencyGenerationShutdown: res.emergencyGenerationShutdown,
                });
                pushToast(
                  res.emergencyGenerationShutdown
                    ? 'Global emergency generation shutdown ENABLED.'
                    : 'Global emergency generation shutdown DISABLED.',
                  'warning'
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {overview.emergencyGenerationShutdown ? 'Disable Shutdown' : 'Enable Emergency Shutdown'}
          </Button>
        </div>
      </Card>
    </div>
  );
};
