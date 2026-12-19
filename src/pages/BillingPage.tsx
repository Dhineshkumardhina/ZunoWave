import React from 'react';
import { useApp } from '../context/AppContext';
import { PlanId } from '../types';

const PLANS: { id: PlanId; name: string; price: string; summary: string; perks: string[] }[] = [
  {
    id: 'personal',
    name: 'Personal Creator',
    price: '$39',
    summary: 'For solo creators & freelancers',
    perks: ['1 workspace seat', '5,000 AI credits / mo', '1080p & 4K exports', '3 social channels'],
  },
  {
    id: 'business',
    name: 'Business Pro',
    price: '$149',
    summary: 'For startups & marketing teams',
    perks: ['8 workspace seats', '25,000 AI credits / mo', 'Full 9-agent orchestrator', 'Human QA approval gates'],
  },
  {
    id: 'agency',
    name: 'Agency Scale',
    price: '$399',
    summary: 'For multi-client production teams',
    perks: ['24 isolated client brands', '80,000 AI credits / mo', 'SAML SSO & audit logs', 'Priority 4K render farm'],
  },
];

export const BillingPage: React.FC = () => {
  const { activePlan, setActivePlan, invoices, extraCredits, addCreditPack, pushToast } = useApp();

  const baseCredits = activePlan === 'personal' ? 5000 : activePlan === 'agency' ? 80000 : 25000;
  const totalCredits = baseCredits + extraCredits;
  const usedCredits = 18450;
  const pct = Math.min(100, (usedCredits / totalCredits) * 100);
  const currentPlanObj = PLANS.find((p) => p.id === activePlan) ?? PLANS[1];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">
            Billing & Subscription
          </h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Manage your ZunoWave plan, AI credit consumption, and downloadable invoices.
          </p>
        </div>
        <button
          type="button"
          onClick={addCreditPack}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium whitespace-nowrap cursor-pointer"
        >
          <span className="material-symbols-outlined text-[18px]">bolt</span>
          <span>Simulate +10,000 Credits</span>
        </button>
      </div>

      {/* Prototype Billing Banner */}
      <div className="px-4 py-2.5 rounded-xl bg-info-container/60 border border-info/30 text-on-info-container text-[12.5px] flex items-center gap-2">
        <span className="material-symbols-outlined text-[18px] shrink-0">info</span>
        <span>
          <strong>Prototype Mode:</strong> No real payments or payment methods are processed here.
          Plan switches and credit packs update local workspace state only.
        </span>
      </div>

      {/* 5/7 Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-5 space-y-5">
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold uppercase tracking-wider text-light-primary">
                Current Plan
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-success-container text-on-success-container text-[11px] font-semibold">
                Active
              </span>
            </div>
            <div>
              <div className="font-headline text-[24px] text-light-on-surface">
                {currentPlanObj.name}
              </div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="font-display text-[32px] text-light-on-surface tabular-nums">
                  {currentPlanObj.price}
                </span>
                <span className="text-[13px] text-light-on-surface-variant">/ month</span>
              </div>
            </div>
            <div className="pt-3 border-t border-light-surface-variant flex items-center justify-between text-[13px]">
              <div className="flex items-center gap-2 text-light-on-surface">
                <span className="material-symbols-outlined text-[20px] text-light-primary">
                  credit_card
                </span>
                <span className="font-mono">Visa •••• 4242</span>
              </div>
              <button
                type="button"
                onClick={() => pushToast('Payment method verification drawer ready', 'info')}
                className="text-[12.5px] font-semibold text-light-primary hover:underline"
              >
                Update Card
              </button>
            </div>
          </section>

          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
            <h2 className="font-headline text-[17px] text-light-on-surface">
              Monthly Production Usage
            </h2>
            {[
              {
                label: 'AI Credits',
                value: `${usedCredits.toLocaleString()} / ${totalCredits.toLocaleString()}`,
                pct,
              },
              { label: '4K Video Minutes', value: '142 / 240 mins', pct: 59 },
              { label: 'Asset Storage', value: '13.8 / 50 GB', pct: 28 },
            ].map((bar) => (
              <div key={bar.label} className="space-y-1.5">
                <div className="flex justify-between text-[12.5px]">
                  <span className="font-medium text-light-on-surface">{bar.label}</span>
                  <span className="font-mono text-light-on-surface-variant tabular-nums">
                    {bar.value}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-light-surface-container overflow-hidden">
                  <div
                    className="h-full rounded-full bg-light-primary transition-all"
                    style={{ width: `${bar.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </section>
        </div>

        <div className="xl:col-span-7 space-y-5">
          {/* 3 Plan Cards */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {PLANS.map((plan) => {
              const active = plan.id === activePlan;
              return (
                <div
                  key={plan.id}
                  className={`rounded-2xl bg-light-surface-container-lowest p-5 flex flex-col justify-between gap-4 border-2 ${
                    active ? 'border-light-primary shadow-sm' : 'border-light-outline-variant/60'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="font-headline text-[17px] text-light-on-surface">
                      {plan.name}
                    </div>
                    <div className="flex items-baseline gap-1">
                      <span className="font-display text-[28px] text-light-on-surface tabular-nums">
                        {plan.price}
                      </span>
                      <span className="text-[12px] text-light-on-surface-variant">/mo</span>
                    </div>
                    <p className="text-[12px] text-light-on-surface-variant">{plan.summary}</p>
                    <ul className="pt-2 space-y-1.5 text-[12px] text-light-on-surface">
                      {plan.perks.map((perk) => (
                        <li key={perk} className="flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[15px] text-success">
                            check
                          </span>
                          <span>{perk}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={active}
                    onClick={() => setActivePlan(plan.id)}
                    className={`w-full py-2 rounded-lg text-[12.5px] font-semibold ${
                      active
                        ? 'bg-light-secondary-container text-light-on-secondary-container cursor-default'
                        : 'bg-light-primary hover:bg-light-primary-container text-light-on-primary'
                    }`}
                  >
                    {active ? 'Current Plan' : 'Switch Plan'}
                  </button>
                </div>
              );
            })}
          </section>

          {/* Billing History Table */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
            <div className="px-5 py-4 border-b border-light-surface-variant">
              <h2 className="font-headline text-[18px] text-light-on-surface">Billing History</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
                    <th className="py-3 px-4">Invoice</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-surface-variant text-[13px]">
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-light-surface-container-low/50">
                      <td className="py-3 px-4 font-mono font-semibold text-light-on-surface">
                        {inv.id}
                      </td>
                      <td className="py-3 px-4 text-light-on-surface-variant">{inv.date}</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                        {inv.amount}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full bg-success-container text-on-success-container text-[11px] font-semibold">
                          {inv.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
