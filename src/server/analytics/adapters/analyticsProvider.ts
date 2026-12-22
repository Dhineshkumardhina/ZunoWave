export type AnalyticsPlatformKey =
  | 'YOUTUBE'
  | 'INSTAGRAM'
  | 'FACEBOOK'
  | 'TIKTOK'
  | 'LINKEDIN'
  | 'X';

export type MetricValueStatus =
  | 'MEASURED'
  | 'ZERO'
  | 'MISSING'
  | 'UNSUPPORTED'
  | 'PERMISSION_DENIED'
  | 'DELAYED'
  | 'NOT_YET_COLLECTED';

export type AnalyticsExecutionMode = 'LIVE' | 'SYNTHETIC_FIXTURE' | 'MOCK_HARNESS';

export interface AnalyticsCapabilitySpec {
  platform: AnalyticsPlatformKey;
  displayName: string;
  configured: boolean;
  missingEnvKeys: string[];
  requiredScopes: string[];
  sourceApiVersion: string;
  supportsDemographics: boolean;
  supportsRetentionCurve: boolean;
  supportsTimeSeries: boolean;
  maxBackfillDays: number;
  typicalLatencyHours: number;
  supportedContentMetrics: string[];
  notes: string;
}

export interface RawContentMetricRecord {
  externalAccountId: string;
  externalContentId: string;
  metricDate: Date;
  granularity: 'DAY' | 'LIFETIME';
  sourceApiVersion: string;
  platformDataAsOf?: Date;
  executionMode: AnalyticsExecutionMode;
  rawMetrics: Record<string, number | null>;
  videoDurationSec?: number | null;
  retentionBuckets?: Array<{ elapsedRatio: number; watchRatio: number }>;
}

export interface RawAccountMetricRecord {
  metricDate: Date;
  followersTotal: number | null;
  followerDelta: number | null;
  subscribersTotal: number | null;
  subscriberDelta: number | null;
  profileViews: number | null;
  rawMetrics: Record<string, number | null>;
  executionMode: AnalyticsExecutionMode;
}

export interface RawDemographicRecord {
  metricDate: Date;
  dimensionType: 'AGE_GENDER' | 'COUNTRY' | 'CITY' | 'INDUSTRY' | 'SENIORITY';
  buckets: Array<{ key: string; percentage?: number; count?: number }>;
  minFollowerThresholdMet: boolean;
  executionMode: AnalyticsExecutionMode;
}

export interface FetchAnalyticsPageResult {
  contentRecords: RawContentMetricRecord[];
  accountRecords: RawAccountMetricRecord[];
  demographicRecords: RawDemographicRecord[];
  nextCursor: string | null;
}

export class AnalyticsRateLimitError extends Error {
  public readonly retryAfterSec: number;
  constructor(message: string, retryAfterSec = 60) {
    super(message);
    this.name = 'AnalyticsRateLimitError';
    this.retryAfterSec = retryAfterSec;
  }
}

export class AnalyticsPermissionError extends Error {
  public readonly missingScopes: string[];
  constructor(message: string, missingScopes: string[] = []) {
    super(message);
    this.name = 'AnalyticsPermissionError';
    this.missingScopes = missingScopes;
  }
}

export interface AnalyticsProviderAdapter {
  readonly platform: AnalyticsPlatformKey;
  isConfigured(): boolean;
  getCapabilitySpec(): AnalyticsCapabilitySpec;
  fetchPage(params: {
    accessToken: string;
    externalAccountId: string;
    windowStart: Date;
    windowEnd: Date;
    cursor: string | null;
    includeDemographics?: boolean;
  }): Promise<FetchAnalyticsPageResult>;
}
