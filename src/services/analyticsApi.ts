import { getJson, postJson } from './apiClient';

export type AnalyticsPeriod = '7d' | '30d' | '90d';

export interface AnalyticsProviderSpec {
  platform: string;
  displayName: string;
  configured: boolean;
  missingEnvKeys: string[];
  requiredScopes: string[];
  supportsDemographics: boolean;
  supportsRetentionCurve: boolean;
  supportsTimeSeries: boolean;
  notes: string;
}

export interface AnalyticsConnectionItem {
  id: string;
  status: 'ACTIVE' | 'INSUFFICIENT_SCOPES' | 'DISCONNECTED' | 'RATE_LIMITED';
  lastSyncedAt: string | null;
  provider: {
    platform: string;
    displayName: string;
  };
}

export interface PlatformOverviewSummary {
  platform: string;
  observedTotals: {
    views: number | null;
    impressions: number | null;
    likes: number;
    comments: number;
    shares: number;
    clicks: number | null;
    watchTimeSec: number | null;
  };
  calculatedMetrics: {
    engagementRate: { value: number | null; status: string; formula: string; platformDefinition: string };
    avgWatchDurationSec: { value: number | null; status: string; formula: string; platformDefinition: string };
    clickThroughRate: { value: number | null; status: string; formula: string; platformDefinition: string };
  };
  timeSeries: Array<{ date: string; views: number; engagements: number; watchTimeSec: number }>;
  trend: { status: string; direction: string; slopePerPoint: number | null; disclaimer: string };
}

export interface PerformanceOverviewResponse {
  period: AnalyticsPeriod;
  timeZone: string;
  crossPlatformNote: string;
  platformSummaries: PlatformOverviewSummary[];
  followerGrowth: { value: number | null; status: string; formula: string } | null;
  snapshotCount: number;
}

export interface ContentCohortsResponse {
  period: AnalyticsPeriod;
  topPerforming: Array<{
    platform: string;
    externalContentId: string;
    views: number;
    engagements: number;
    watchTimeSec: number;
    avgCompletionPct: number | null;
  }>;
  underperforming: Array<{
    platform: string;
    externalContentId: string;
    views: number;
    engagements: number;
    watchTimeSec: number;
  }>;
  retentionCurves: Array<{
    id: string;
    platform: string;
    externalContentId: string;
    elapsedRatioBucketsJson: Array<{ elapsedRatio: number; watchRatio: number }>;
  }>;
  formatBreakdown: Record<string, number>;
  hourlyDistribution: Array<{
    hour: number;
    timeZone: string;
    sampleSize: number;
    avgEngagements: number;
  }>;
}

export interface AudienceOverviewResponse {
  privacyNotice: string;
  demographics: Array<{
    id: string;
    metricDate: string;
    dimensionType: string;
    bucketsJson: Array<{ key: string; percentage?: number; count?: number }>;
    minFollowerThresholdMet: boolean;
    executionMode: string;
  }>;
  activityWindows: Array<{
    dayOfWeek: number;
    hourUtc: number;
    activeAudienceCount: number | null;
    avgEngagementScore: number | null;
    sampleSize: number;
  }>;
  accountGrowthHistory: Array<{
    metricDate: string;
    followersTotal: number | null;
    followerDelta: number | null;
    subscribersTotal: number | null;
    subscriberDelta: number | null;
  }>;
}

export interface AnalyticsRecommendationItem {
  id: string;
  category: string;
  sourceType: string;
  title: string;
  rationale: string;
  supportingEvidenceJson: {
    observationPeriod?: string;
    sampleSize?: number;
    evidenceStrength?: string;
    limitations?: string;
    suggestedNextAction?: string;
    executionMode?: string;
  };
  confidenceScore: number;
  status: 'OPEN' | 'ACCEPTED' | 'DISMISSED';
  createdAt: string;
}

export interface ExperimentItem {
  id: string;
  name: string;
  hypothesis: string;
  variableType: string;
  primaryMetric: string;
  minSampleSize: number;
  status: string;
  variantsJson: Array<{ key: string; label: string; experimentType: string }>;
  results: Array<{
    id: string;
    winningVariantKey: string | null;
    pValue: number | null;
    confidencePct: number | null;
    isStatisticallySignificant: boolean;
    conclusionNote: string;
  }>;
}

export const analyticsApi = {
  listProviders(workspaceId: string) {
    return getJson<{ providers: AnalyticsProviderSpec[] }>(
      `/api/v1/workspaces/${workspaceId}/analytics/providers`
    );
  },

  listConnections(workspaceId: string) {
    return getJson<{ connections: AnalyticsConnectionItem[] }>(
      `/api/v1/workspaces/${workspaceId}/analytics/connections`
    );
  },

  getPerformanceOverview(
    workspaceId: string,
    period: AnalyticsPeriod,
    platform = 'ALL',
    timezone = 'UTC'
  ) {
    const q = new URLSearchParams({ period, platform, timezone });
    return getJson<PerformanceOverviewResponse>(
      `/api/v1/workspaces/${workspaceId}/analytics/performance/overview?${q.toString()}`
    );
  },

  getContentCohorts(workspaceId: string, period: AnalyticsPeriod, timezone = 'UTC') {
    const q = new URLSearchParams({ period, timezone });
    return getJson<ContentCohortsResponse>(
      `/api/v1/workspaces/${workspaceId}/analytics/performance/content?${q.toString()}`
    );
  },

  getAudienceOverview(workspaceId: string) {
    return getJson<AudienceOverviewResponse>(
      `/api/v1/workspaces/${workspaceId}/analytics/audience/overview`
    );
  },

  listRecommendations(workspaceId: string) {
    return getJson<{ recommendations: AnalyticsRecommendationItem[] }>(
      `/api/v1/workspaces/${workspaceId}/analytics/recommendations`
    );
  },

  generateRecommendations(workspaceId: string, period: AnalyticsPeriod, timeZone = 'UTC') {
    return postJson<
      { period: AnalyticsPeriod; timeZone: string },
      { recommendations: AnalyticsRecommendationItem[] }
    >(`/api/v1/workspaces/${workspaceId}/analytics/recommendations/generate`, { period, timeZone });
  },

  reviewRecommendation(
    workspaceId: string,
    recommendationId: string,
    action: 'ACCEPT' | 'REJECT' | 'REVERT',
    editedRationale?: string
  ) {
    return postJson<
      { action: 'ACCEPT' | 'REJECT' | 'REVERT'; editedRationale?: string },
      { recommendation: AnalyticsRecommendationItem }
    >(
      `/api/v1/workspaces/${workspaceId}/analytics/recommendations/${recommendationId}/review`,
      { action, editedRationale }
    );
  },

  listExperiments(workspaceId: string) {
    return getJson<{ experiments: ExperimentItem[] }>(
      `/api/v1/workspaces/${workspaceId}/analytics/experiments`
    );
  },

  createExperiment(
    workspaceId: string,
    payload: {
      name: string;
      hypothesis: string;
      variableType: string;
      variants: Array<{ key: string; label: string; experimentType: 'RANDOMIZED' | 'OBSERVATIONAL' }>;
      primaryMetric: string;
      minSampleSize: number;
    }
  ) {
    return postJson<typeof payload, { experiment: ExperimentItem }>(
      `/api/v1/workspaces/${workspaceId}/analytics/experiments`,
      payload
    );
  },

  stopExperiment(workspaceId: string, experimentId: string) {
    return postJson<Record<string, never>, { experiment: ExperimentItem }>(
      `/api/v1/workspaces/${workspaceId}/analytics/experiments/${experimentId}/stop`,
      {}
    );
  },

  generateReport(workspaceId: string, period: AnalyticsPeriod, timeZone = 'UTC') {
    return postJson<{ period: AnalyticsPeriod; timeZone: string }, { report: { id: string; generatedAt: string } }>(
      `/api/v1/workspaces/${workspaceId}/analytics/reports/generate`,
      { period, timeZone }
    );
  },

  getContentSnapshots(workspaceId: string) {
    return getJson<{
      snapshots: Array<{
        id: string;
        platform: string;
        externalContentId: string;
        metricDate: string;
        views: number | null;
        impressions: number | null;
        likes: number | null;
        comments: number | null;
        shares: number | null;
        watchTimeSec: number | null;
        freshnessStatus: string;
        executionMode: string;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/analytics/snapshots/content`);
  },
};
