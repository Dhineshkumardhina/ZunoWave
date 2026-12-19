import React, { useMemo, useState } from 'react';
import { INITIAL_CAMPAIGN_METRICS } from '../data/seedData';

type RangeKey = '7d' | '30d' | '90d';
type PlatformKey = 'All Platforms' | 'YouTube' | 'Instagram' | 'LinkedIn';

const RANGE_DATA: Record<
  RangeKey,
  { views: string; engagement: string; watchTime: string; growth: string; points: number[] }
> = {
  '7d': {
    views: '342,800',
    engagement: '7.12%',
    watchTime: '9,140 hrs',
    growth: '42,600',
    points: [18, 28, 35, 32, 48, 56, 72],
  },
  '30d': {
    views: '1,482,900',
    engagement: '6.84%',
    watchTime: '38,410 hrs',
    growth: '184,200',
    points: [24, 34, 42, 55, 51, 70, 88],
  },
  '90d': {
    views: '4,120,400',
    engagement: '6.41%',
    watchTime: '112,850 hrs',
    growth: '496,300',
    points: [20, 38, 46, 60, 74, 82, 94],
  },
};

export const AnalyticsPage: React.FC = () => {
  const [range, setRange] = useState<RangeKey>('30d');
  const [platform, setPlatform] = useState<PlatformKey>('All Platforms');

  const stats = RANGE_DATA[range];

  const polylinePoints = useMemo(() => {
    const w = 640;
    const h = 210;
    const padX = 20;
    const padY = 20;
    return stats.points
      .map((val, idx) => {
        const x = padX + (idx / (stats.points.length - 1)) * (w - padX * 2);
        const y = h - padY - (val / 100) * (h - padY * 2);
        return `${x},${y}`;
      })
      .join(' ');
  }, [stats.points]);

  const areaPoints = useMemo(() => {
    return `20,190 ${polylinePoints} 620,190`;
  }, [polylinePoints]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">
            Analytics & Intelligence
          </h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Measure reach, retention, and conversion across campaigns to guide Research Agent.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex p-1 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/70">
            {(['7d', '30d', '90d'] as RangeKey[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-3 py-1 rounded-md text-[12px] font-mono font-semibold ${
                  range === r
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value as PlatformKey)}
            className="px-3 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] font-medium"
          >
            <option>All Platforms</option>
            <option>YouTube</option>
            <option>Instagram</option>
            <option>LinkedIn</option>
          </select>
        </div>
      </div>

      {/* Sample Demonstration Data Disclaimer */}
      <div className="px-4 py-2.5 rounded-xl bg-warning-container/60 border border-warning/35 text-on-warning-container text-[12.5px] flex items-center gap-2">
        <span className="material-symbols-outlined text-[18px] shrink-0">info</span>
        <span>
          <strong>Sample Demonstration Data:</strong> Views, engagement, watch time, and campaign
          trends below are realistic placeholder metrics until live channel analytics are connected.
        </span>
      </div>

      {/* Agent Insight Banner */}
      <div className="p-4 rounded-2xl bg-info-container/60 border border-info/30 text-on-info-container flex items-start gap-3">
        <span className="material-symbols-outlined text-[22px] mt-0.5 shrink-0">insights</span>
        <div className="text-[13px] leading-relaxed">
          <span className="font-semibold">Analytics Agent Insight ({platform}):</span> Product launch
          videos featuring live UI timelines in the first 5 seconds outperformed studio monologues
          by <span className="font-mono font-semibold">+42%</span> average watch time during the
          last {range}.
        </div>
      </div>

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          { label: 'Total Views', value: stats.views, delta: '+21.4%', icon: 'visibility' },
          { label: 'Avg. Engagement', value: stats.engagement, delta: '+1.2%', icon: 'thumb_up' },
          { label: 'Watch Time', value: stats.watchTime, delta: '+16.8%', icon: 'schedule' },
          { label: 'Audience Growth', value: stats.growth, delta: '+19.3%', icon: 'trending_up' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5"
          >
            <div className="flex items-center justify-between text-[12.5px] font-medium text-light-on-surface-variant">
              <span>{kpi.label}</span>
              <span className="material-symbols-outlined text-[19px] text-light-primary">
                {kpi.icon}
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="font-display text-[26px] leading-none text-light-on-surface tabular-nums">
                {kpi.value}
              </span>
              <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-success-container text-on-success-container tabular-nums">
                {kpi.delta}
              </span>
            </div>
          </div>
        ))}
      </section>

      {/* 8/4 Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-8 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-headline text-[18px] text-light-on-surface">
              Content Performance Trends
            </h2>
            <span className="text-[12px] font-mono text-light-on-surface-variant">
              Views momentum • {range}
            </span>
          </div>
          <div className="w-full overflow-hidden">
            <svg viewBox="0 0 640 210" className="w-full h-52" role="img" aria-label="Performance trend line chart">
              <defs>
                <linearGradient id="zunoAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3525CD" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#3525CD" stopOpacity="0.01" />
                </linearGradient>
              </defs>
              {[45, 95, 145, 190].map((y) => (
                <line
                  key={y}
                  x1="20"
                  y1={y}
                  x2="620"
                  y2={y}
                  stroke="#E3E0F4"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
              ))}
              <polygon points={areaPoints} fill="url(#zunoAreaGrad)" />
              <polyline
                fill="none"
                stroke="#3525CD"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polylinePoints}
              />
              {stats.points.map((val, idx) => {
                const x = 20 + (idx / (stats.points.length - 1)) * 600;
                const y = 190 - (val / 100) * 170;
                return (
                  <circle
                    key={idx}
                    cx={x}
                    cy={y}
                    r="4.5"
                    fill="#FFFFFF"
                    stroke="#3525CD"
                    strokeWidth="2.5"
                  />
                );
              })}
            </svg>
          </div>
        </section>

        <aside className="xl:col-span-4 space-y-4">
          <div className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-3.5">
            <h2 className="font-headline text-[17px] text-light-on-surface">
              Platform Comparison
            </h2>
            {[
              { name: 'YouTube', pct: 58, color: 'bg-light-primary' },
              { name: 'Instagram Reels', pct: 26, color: 'bg-info' },
              { name: 'LinkedIn', pct: 16, color: 'bg-success' },
            ].map((row) => (
              <div key={row.name} className="space-y-1">
                <div className="flex justify-between text-[12.5px]">
                  <span className="font-medium text-light-on-surface">{row.name}</span>
                  <span className="font-mono font-semibold text-light-on-surface tabular-nums">
                    {row.pct}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-light-surface-container overflow-hidden">
                  <div className={`h-full rounded-full ${row.color}`} style={{ width: `${row.pct}%` }} />
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-light-secondary-container/60 border border-light-primary/25 p-5">
            <div className="text-[11.5px] font-semibold uppercase tracking-wider text-light-primary">
              Top Converting Format
            </div>
            <div className="font-headline text-[18px] text-light-on-surface mt-1">
              4K Product Launch Films
            </div>
            <div className="text-[12.5px] text-light-on-surface-variant mt-1">
              7.4% average engagement rate • 18,920 hrs watch time this period.
            </div>
          </div>
        </aside>
      </div>

      {/* Campaign Performance Table */}
      <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
        <div className="px-5 py-4 border-b border-light-surface-variant">
          <h2 className="font-headline text-[18px] text-light-on-surface">Campaign Performance</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
                <th className="py-3 px-4">Campaign</th>
                <th className="py-3 px-4 text-right">Deliverables</th>
                <th className="py-3 px-4 text-right">Views</th>
                <th className="py-3 px-4 text-right">Engagement</th>
                <th className="py-3 px-4 text-right">Watch Time</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-surface-variant text-[13px]">
              {INITIAL_CAMPAIGN_METRICS.map((row) => {
                const badge =
                  row.status === 'Outperforming'
                    ? 'bg-success-container text-on-success-container'
                    : row.status === 'On Track' || row.status === 'Active'
                      ? 'bg-info-container text-on-info-container'
                      : 'bg-warning-container text-on-warning-container';
                return (
                  <tr key={row.id} className="hover:bg-light-surface-container-low/50">
                    <td className="py-3 px-4 font-semibold text-light-on-surface">{row.campaign}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.deliverables}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.views}</td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-light-primary tabular-nums">
                      {row.engagement}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.watchTime}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${badge}`}>
                        {row.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
