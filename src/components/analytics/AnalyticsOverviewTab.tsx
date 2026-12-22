import React, { useMemo } from 'react';
import type {
  AnalyticsConnectionItem,
  AnalyticsProviderSpec,
  ContentCohortsResponse,
  PerformanceOverviewResponse,
} from '../../services/analyticsApi';
import { Button, Card, CardHeader, EmptyState, StatusBadge } from '../ui';

interface AnalyticsOverviewTabProps {
  overview: PerformanceOverviewResponse | null;
  cohorts: ContentCohortsResponse | null;
  providers: AnalyticsProviderSpec[];
  connections: AnalyticsConnectionItem[];
  onOpenProjects: () => void;
}

export const AnalyticsOverviewTab: React.FC<AnalyticsOverviewTabProps> = ({
  overview,
  cohorts,
  providers,
  connections,
  onOpenProjects,
}) => {
  const summaries = useMemo(() => overview?.platformSummaries ?? [], [overview]);

  const activeSeries = useMemo(() => {
    const first = summaries[0];
    return first?.timeSeries ?? [];
  }, [summaries]);

  const polylinePoints = useMemo(() => {
    if (activeSeries.length < 2) return '';
    const maxVal = Math.max(1, ...activeSeries.map((p) => p.views));
    const w = 640;
    const h = 180;
    const pad = 20;
    return activeSeries
      .map((pt, idx) => {
        const x = pad + (idx / (activeSeries.length - 1)) * (w - pad * 2);
        const y = h - pad - (pt.views / maxVal) * (h - pad * 2);
        return `${x},${y}`;
      })
      .join(' ');
  }, [activeSeries]);

  return (
    <div className="space-y-6">
      {/* Data Availability & Freshness Status */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-light-on-surface">
            Data Availability & Platform Freshness
          </span>
          <span className="text-[11.5px] text-light-on-surface-variant">
            {overview?.snapshotCount ?? 0} observed snapshot(s) · Timezone: {overview?.timeZone ?? 'UTC'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[12px]">
          {providers.map((prov) => {
            const conn = connections.find((c) => c.provider.platform === prov.platform);
            const label = conn
              ? conn.status
              : prov.configured
                ? 'Not Connected'
                : 'Missing Credentials';
            const tone =
              conn?.status === 'ACTIVE'
                ? 'success'
                : conn?.status === 'INSUFFICIENT_SCOPES'
                  ? 'error'
                  : 'warning';
            return (
              <div
                key={prov.platform}
                className="p-2.5 rounded-xl border border-light-outline-variant bg-light-surface-container-low flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-semibold text-light-on-surface">{prov.platform}</div>
                  <div className="text-[11px] text-light-on-surface-variant">
                    {conn?.lastSyncedAt
                      ? `Synced ${new Date(conn.lastSyncedAt).toLocaleString()}`
                      : prov.configured
                        ? 'Ready for OAuth sync'
                        : `Missing: ${prov.missingEnvKeys.join(', ')}`}
                  </div>
                </div>
                <StatusBadge label={label} tone={tone} />
              </div>
            );
          })}
        </div>
      </Card>

      {summaries.length === 0 ? (
        <EmptyState
          icon="analytics"
          title="No Observed Platform Analytics Yet"
          description="Connect an authorized social account and run an analytics sync, or review platform capability requirements above. Unconfigured platforms never display fabricated customer metrics."
          action={
            <Button size="sm" variant="outline" onClick={onOpenProjects}>
              View Content Projects
            </Button>
          }
        />
      ) : (
        <>
          <div className="p-3.5 rounded-xl bg-info-container/50 border border-info/30 text-on-info-container text-[12.5px]">
            <strong>Metric Integrity:</strong> {overview?.crossPlatformNote}
          </div>

          {/* Per-Platform KPI Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {summaries.map((p) => (
              <Card key={p.platform} className="p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[15px] font-semibold text-light-on-surface">
                      {p.platform} Performance
                    </h3>
                    <p className="text-[11.5px] text-light-on-surface-variant">
                      Trend: {p.trend.status === 'DETECTED' ? p.trend.direction : 'Insufficient sample'}
                    </p>
                  </div>
                  <StatusBadge
                    label={p.trend.direction}
                    tone={
                      p.trend.direction === 'UPWARD'
                        ? 'success'
                        : p.trend.direction === 'DOWNWARD'
                          ? 'error'
                          : 'neutral'
                    }
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
                  <div className="p-2.5 rounded-xl bg-light-surface-container-low">
                    <div className="text-light-on-surface-variant">
                      {p.observedTotals.views !== null ? 'Views' : 'Impressions'}
                    </div>
                    <div className="font-mono font-semibold text-[16px] mt-0.5">
                      {(p.observedTotals.views ?? p.observedTotals.impressions ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-light-surface-container-low">
                    <div className="text-light-on-surface-variant">Engagement Rate</div>
                    <div className="font-mono font-semibold text-[16px] mt-0.5">
                      {p.calculatedMetrics.engagementRate.value !== null
                        ? `${p.calculatedMetrics.engagementRate.value}%`
                        : 'Unavailable'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-light-surface-container-low">
                    <div className="text-light-on-surface-variant">Watch Time</div>
                    <div className="font-mono font-semibold text-[16px] mt-0.5">
                      {p.observedTotals.watchTimeSec !== null
                        ? `${Math.round(p.observedTotals.watchTimeSec / 60)}m`
                        : 'Unsupported'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-light-surface-container-low">
                    <div className="text-light-on-surface-variant">CTR</div>
                    <div className="font-mono font-semibold text-[16px] mt-0.5">
                      {p.calculatedMetrics.clickThroughRate.value !== null
                        ? `${p.calculatedMetrics.clickThroughRate.value}%`
                        : 'Unavailable'}
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>

          {/* Trend Chart */}
          {activeSeries.length >= 2 && (
            <Card className="p-5 space-y-3">
              <CardHeader
                title={`${summaries[0].platform} Views Trend`}
                subtitle={`Daily observed series (${activeSeries.length} points)`}
              />
              <svg
                viewBox="0 0 640 180"
                className="w-full h-44 bg-light-surface-container-low rounded-xl"
                role="img"
                aria-label="Platform views trend chart"
              >
                <polyline
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  className="text-light-primary"
                  points={polylinePoints}
                />
              </svg>
            </Card>
          )}
        </>
      )}

      {/* Top & Underperforming Content Cohorts */}
      {cohorts && (cohorts.topPerforming.length > 0 || cohorts.underperforming.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-4 space-y-3">
            <CardHeader title="Top-Performing Content" />
            <div className="space-y-2 text-[12.5px]">
              {cohorts.topPerforming.map((item) => (
                <div
                  key={`${item.platform}:${item.externalContentId}`}
                  className="p-2.5 rounded-xl border border-light-outline-variant flex items-center justify-between"
                >
                  <div>
                    <span className="font-semibold">{item.platform}</span> ·{' '}
                    <span className="font-mono">{item.externalContentId}</span>
                  </div>
                  <span className="font-mono font-semibold">
                    {item.views.toLocaleString()} views · {item.engagements} eng
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <CardHeader title="Underperforming Content" />
            <div className="space-y-2 text-[12.5px]">
              {cohorts.underperforming.map((item) => (
                <div
                  key={`low-${item.platform}:${item.externalContentId}`}
                  className="p-2.5 rounded-xl border border-light-outline-variant flex items-center justify-between"
                >
                  <div>
                    <span className="font-semibold">{item.platform}</span> ·{' '}
                    <span className="font-mono">{item.externalContentId}</span>
                  </div>
                  <span className="font-mono text-light-on-surface-variant">
                    {item.views.toLocaleString()} views · {item.engagements} eng
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
