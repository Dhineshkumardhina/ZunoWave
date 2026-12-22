import React, { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  analyticsApi,
  type AnalyticsConnectionItem,
  type AnalyticsPeriod,
  type AnalyticsProviderSpec,
  type AnalyticsRecommendationItem,
  type AudienceOverviewResponse,
  type ContentCohortsResponse,
  type ExperimentItem,
  type PerformanceOverviewResponse,
} from '../services/analyticsApi';
import { AnalyticsOverviewTab } from '../components/analytics/AnalyticsOverviewTab';
import { AnalyticsReportingTab } from '../components/analytics/AnalyticsReportingTab';
import { AudienceIntelligenceTab } from '../components/analytics/AudienceIntelligenceTab';
import { OptimizationAndExperimentsTab } from '../components/analytics/OptimizationAndExperimentsTab';
import { Button, EmptyState, LoadingState, Select, Tabs } from '../components/ui';

type AnalyticsTabId = 'overview' | 'audience' | 'optimization' | 'reporting';

export const AnalyticsPage: React.FC = () => {
  const { activeWorkspaceUuid, setRoute, pushToast } = useApp();

  const [activeTab, setActiveTab] = useState<AnalyticsTabId>('overview');
  const [period, setPeriod] = useState<AnalyticsPeriod>('30d');
  const [platform, setPlatform] = useState<string>('ALL');
  const [timeZone, setTimeZone] = useState<string>(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [providers, setProviders] = useState<AnalyticsProviderSpec[]>([]);
  const [connections, setConnections] = useState<AnalyticsConnectionItem[]>([]);
  const [overview, setOverview] = useState<PerformanceOverviewResponse | null>(null);
  const [cohorts, setCohorts] = useState<ContentCohortsResponse | null>(null);
  const [audience, setAudience] = useState<AudienceOverviewResponse | null>(null);
  const [recommendations, setRecommendations] = useState<AnalyticsRecommendationItem[]>([]);
  const [experiments, setExperiments] = useState<ExperimentItem[]>([]);
  const [snapshots, setSnapshots] = useState<
    Awaited<ReturnType<typeof analyticsApi.getContentSnapshots>>['snapshots']
  >([]);

  const loadAnalyticsData = useCallback(async () => {
    if (!activeWorkspaceUuid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [provRes, connRes, ovRes, cohRes, audRes, recRes, expRes, snapRes] =
        await Promise.all([
          analyticsApi.listProviders(activeWorkspaceUuid),
          analyticsApi.listConnections(activeWorkspaceUuid),
          analyticsApi.getPerformanceOverview(activeWorkspaceUuid, period, platform, timeZone),
          analyticsApi.getContentCohorts(activeWorkspaceUuid, period, timeZone),
          analyticsApi.getAudienceOverview(activeWorkspaceUuid),
          analyticsApi.listRecommendations(activeWorkspaceUuid),
          analyticsApi.listExperiments(activeWorkspaceUuid),
          analyticsApi.getContentSnapshots(activeWorkspaceUuid),
        ]);

      setProviders(provRes.providers);
      setConnections(connRes.connections);
      setOverview(ovRes);
      setCohorts(cohRes);
      setAudience(audRes);
      setRecommendations(recRes.recommendations);
      setExperiments(expRes.experiments);
      setSnapshots(snapRes.snapshots);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load Analytics Studio.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceUuid, period, platform, timeZone]);

  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      if (!cancelled) void loadAnalyticsData();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [loadAnalyticsData]);

  if (!activeWorkspaceUuid) {
    return (
      <EmptyState
        icon="analytics"
        title="No Workspace Selected"
        description="Select or create a workspace to view analytics, audience intelligence, and optimization experiments."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">
            Analytics & Audience Intelligence
          </h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Real observed platform metrics, audience distributions, controlled experiments, and
            human-approved optimization insights.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex p-1 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/70">
            {(['7d', '30d', '90d'] as AnalyticsPeriod[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setPeriod(r)}
                className={`px-3 py-1 rounded-md text-[12px] font-mono font-semibold cursor-pointer ${
                  period === r
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <Select
            aria-label="Analytics platform filter"
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
          >
            <option value="ALL">All Platforms</option>
            {['YOUTUBE', 'INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'LINKEDIN', 'X'].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Analytics timezone"
            value={timeZone}
            onChange={(e) => setTimeZone(e.target.value)}
          >
            {Array.from(
              new Set([timeZone, 'UTC', 'America/New_York', 'Europe/London', 'Asia/Kolkata'])
            ).map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </Select>

          <Button size="sm" variant="outline" icon="refresh" onClick={() => void loadAnalyticsData()}>
            Refresh
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="p-4 rounded-2xl bg-error-container/60 border border-light-error/30 text-on-error-container flex items-center justify-between gap-3 text-[13px]">
          <span>{loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void loadAnalyticsData()}>
            Retry
          </Button>
        </div>
      )}

      <Tabs
        variant="underline"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { id: 'overview', label: 'Overview & Content' },
          { id: 'audience', label: 'Audience Intelligence' },
          { id: 'optimization', label: `Optimization & Experiments (${recommendations.length})` },
          { id: 'reporting', label: `Reporting & Exports (${snapshots.length})` },
        ]}
      />

      {loading ? (
        <LoadingState label="Loading Analytics Studio..." />
      ) : (
        <>
          {activeTab === 'overview' && (
            <AnalyticsOverviewTab
              overview={overview}
              cohorts={cohorts}
              providers={providers}
              connections={connections}
              onOpenProjects={() => setRoute('projects')}
            />
          )}

          {activeTab === 'audience' && <AudienceIntelligenceTab audience={audience} />}

          {activeTab === 'optimization' && (
            <OptimizationAndExperimentsTab
              workspaceId={activeWorkspaceUuid}
              period={period}
              recommendations={recommendations}
              experiments={experiments}
              onRefresh={loadAnalyticsData}
              onNavigateStudio={(r) => setRoute(r)}
              pushToast={pushToast}
            />
          )}

          {activeTab === 'reporting' && (
            <AnalyticsReportingTab
              workspaceId={activeWorkspaceUuid}
              period={period}
              snapshots={snapshots}
              pushToast={pushToast}
            />
          )}
        </>
      )}
    </div>
  );
};
