import React, { useEffect, useState } from 'react';
import { billingApi } from '../../services/billingApi';
import { StatusBadge } from '../ui';

interface CreditCostPreviewProps {
  workspaceId: string | null;
  operationLabel: string;
  estimatedCredits: number;
  providerName: string;
}

export const CreditCostPreview: React.FC<CreditCostPreviewProps> = ({
  workspaceId,
  operationLabel,
  estimatedCredits,
  providerName,
}) => {
  const [availableCredits, setAvailableCredits] = useState<number | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    billingApi
      .getWallet(workspaceId)
      .then((res) => {
        if (!cancelled) setAvailableCredits(res.wallet.availableCredits);
      })
      .catch(() => {
        if (!cancelled) setAvailableCredits(null);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  const sufficient = availableCredits === null || availableCredits >= estimatedCredits;

  return (
    <div className="p-3 rounded-xl border border-light-outline-variant bg-light-surface-container-low text-[12px] flex flex-wrap items-center justify-between gap-2">
      <div className="space-y-0.5">
        <div className="font-semibold text-light-on-surface">
          Cost Preview: {operationLabel}
        </div>
        <div className="text-light-on-surface-variant">
          Provider: <span className="font-mono">{providerName}</span> · Estimated:{' '}
          <span className="font-mono font-semibold">{estimatedCredits} credits</span> · Balance:{' '}
          <span className="font-mono">
            {availableCredits !== null ? `${availableCredits} credits` : 'Checking...'}
          </span>
        </div>
      </div>
      <StatusBadge
        label={sufficient ? 'Server-Side Budget Gate Active' : 'Low Balance'}
        tone={sufficient ? 'info' : 'warning'}
      />
    </div>
  );
};
