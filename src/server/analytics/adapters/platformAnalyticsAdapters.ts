import {
  AnalyticsPermissionError,
  AnalyticsRateLimitError,
  type AnalyticsCapabilitySpec,
  type AnalyticsPlatformKey,
  type AnalyticsProviderAdapter,
  type FetchAnalyticsPageResult,
} from './analyticsProvider.ts';

function missingEnvs(keys: string[]): string[] {
  return keys.filter((k) => !process.env[k]?.trim());
}

function createYouTubeAdapter(): AnalyticsProviderAdapter {
  const requiredEnv = ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'];
  return {
    platform: 'YOUTUBE',
    isConfigured: () => missingEnvs(requiredEnv).length === 0,
    getCapabilitySpec: () => ({
      platform: 'YOUTUBE',
      displayName: 'YouTube Analytics & Data API v3',
      configured: missingEnvs(requiredEnv).length === 0,
      missingEnvKeys: missingEnvs(requiredEnv),
      requiredScopes: [
        'https://www.googleapis.com/auth/yt-analytics.readonly',
        'https://www.googleapis.com/auth/youtube.readonly',
      ],
      sourceApiVersion: 'v2/reports',
      supportsDemographics: true,
      supportsRetentionCurve: true,
      supportsTimeSeries: true,
      maxBackfillDays: 365,
      typicalLatencyHours: 48,
      supportedContentMetrics: [
        'views',
        'likes',
        'comments',
        'shares',
        'estimatedMinutesWatched',
        'averageViewDuration',
        'subscribersGained',
        'subscribersLost',
      ],
      notes: 'Requires yt-analytics.readonly paired with youtube.readonly. 24-72h analytics processing delay.',
    }),
    fetchPage: async ({ accessToken, windowStart, windowEnd }) => {
      if (missingEnvs(requiredEnv).length > 0) {
        throw new Error('BLOCKED_CREDENTIALS: YouTube OAuth client credentials are not configured.');
      }
      const start = windowStart.toISOString().slice(0, 10);
      const end = windowEnd.toISOString().slice(0, 10);
      const url = new URL('https://youtubeanalytics.googleapis.com/v2/reports');
      url.searchParams.set('ids', 'channel==MINE');
      url.searchParams.set('startDate', start);
      url.searchParams.set('endDate', end);
      url.searchParams.set(
        'metrics',
        'views,likes,comments,shares,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost'
      );
      url.searchParams.set('dimensions', 'day,video');
      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.status === 429) throw new AnalyticsRateLimitError('YouTube Analytics quota exceeded', 60);
      if (res.status === 401 || res.status === 403) {
        throw new AnalyticsPermissionError('YouTube Analytics permission denied.');
      }
      if (!res.ok) throw new Error(`YouTube Analytics error: ${res.status}`);
      const json = (await res.json()) as {
        columnHeaders?: Array<{ name: string }>;
        rows?: Array<Array<string | number>>;
      };
      const headers = (json.columnHeaders ?? []).map((h) => h.name);
      const contentRecords = (json.rows ?? []).map((row) => {
        const map: Record<string, string | number> = {};
        headers.forEach((h, i) => {
          map[h] = row[i];
        });
        return {
          externalAccountId: 'MINE',
          externalContentId: String(map.video ?? ''),
          metricDate: new Date(`${String(map.day)}T00:00:00.000Z`),
          granularity: 'DAY' as const,
          sourceApiVersion: 'v2/reports',
          executionMode: 'LIVE' as const,
          rawMetrics: {
            views: Number(map.views ?? 0),
            likes: Number(map.likes ?? 0),
            comments: Number(map.comments ?? 0),
            shares: Number(map.shares ?? 0),
            estimatedMinutesWatched: Number(map.estimatedMinutesWatched ?? 0),
            averageViewDuration: Number(map.averageViewDuration ?? 0),
          },
        };
      });
      return { contentRecords, accountRecords: [], demographicRecords: [], nextCursor: null };
    },
  };
}

function createStubbedOfficialAdapter(spec: Omit<AnalyticsCapabilitySpec, 'configured' | 'missingEnvKeys'>, envKeys: string[]): AnalyticsProviderAdapter {
  return {
    platform: spec.platform,
    isConfigured: () => missingEnvs(envKeys).length === 0,
    getCapabilitySpec: () => ({
      ...spec,
      configured: missingEnvs(envKeys).length === 0,
      missingEnvKeys: missingEnvs(envKeys),
    }),
    fetchPage: async (): Promise<FetchAnalyticsPageResult> => {
      const missing = missingEnvs(envKeys);
      if (missing.length > 0) {
        throw new Error(`BLOCKED_CREDENTIALS: Missing ${missing.join(', ')} for ${spec.platform}.`);
      }
      throw new Error(`BLOCKED_APP_REVIEW: Live ${spec.platform} analytics requires approved developer app scopes.`);
    },
  };
}

const ADAPTER_REGISTRY: Record<AnalyticsPlatformKey, AnalyticsProviderAdapter> = {
  YOUTUBE: createYouTubeAdapter(),
  INSTAGRAM: createStubbedOfficialAdapter(
    {
      platform: 'INSTAGRAM',
      displayName: 'Instagram Insights (Graph API)',
      requiredScopes: ['instagram_basic', 'instagram_manage_insights', 'pages_read_engagement'],
      sourceApiVersion: 'v21.0',
      supportsDemographics: true,
      supportsRetentionCurve: false,
      supportsTimeSeries: true,
      maxBackfillDays: 90,
      typicalLatencyHours: 48,
      supportedContentMetrics: ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'ig_reels_avg_watch_time'],
      notes: 'Requires Business/Creator IG account. Demographics require >=100 followers.',
    },
    ['META_APP_ID', 'META_APP_SECRET']
  ),
  FACEBOOK: createStubbedOfficialAdapter(
    {
      platform: 'FACEBOOK',
      displayName: 'Facebook Page Insights (Graph API)',
      requiredScopes: ['read_insights', 'pages_read_engagement', 'pages_show_list'],
      sourceApiVersion: 'v21.0',
      supportsDemographics: true,
      supportsRetentionCurve: false,
      supportsTimeSeries: true,
      maxBackfillDays: 90,
      typicalLatencyHours: 48,
      supportedContentMetrics: ['page_impressions', 'page_impressions_unique', 'page_engaged_users', 'page_post_engagements'],
      notes: 'Requires Page Access Token and Meta App Review.',
    },
    ['META_APP_ID', 'META_APP_SECRET']
  ),
  TIKTOK: createStubbedOfficialAdapter(
    {
      platform: 'TIKTOK',
      displayName: 'TikTok Display API',
      requiredScopes: ['user.info.basic', 'video.list'],
      sourceApiVersion: 'v2',
      supportsDemographics: false,
      supportsRetentionCurve: false,
      supportsTimeSeries: false,
      maxBackfillDays: 365,
      typicalLatencyHours: 24,
      supportedContentMetrics: ['view_count', 'like_count', 'comment_count', 'share_count'],
      notes: 'Commercial Display API exposes lifetime public video counters only; Research API is academic/non-profit only.',
    },
    ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET']
  ),
  LINKEDIN: createStubbedOfficialAdapter(
    {
      platform: 'LINKEDIN',
      displayName: 'LinkedIn Organization Analytics',
      requiredScopes: ['rw_organization_admin'],
      sourceApiVersion: '202501',
      supportsDemographics: true,
      supportsRetentionCurve: false,
      supportsTimeSeries: true,
      maxBackfillDays: 365,
      typicalLatencyHours: 24,
      supportedContentMetrics: ['impressionCount', 'uniqueImpressionsCount', 'clickCount', 'likeCount', 'commentCount', 'shareCount', 'engagement'],
      notes: 'Organic organization share stats restricted to rolling 12-month window.',
    },
    ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET']
  ),
  X: createStubbedOfficialAdapter(
    {
      platform: 'X',
      displayName: 'X API v2 Metrics',
      requiredScopes: ['tweet.read', 'users.read', 'offline.access'],
      sourceApiVersion: 'v2',
      supportsDemographics: false,
      supportsRetentionCurve: false,
      supportsTimeSeries: false,
      maxBackfillDays: 30,
      typicalLatencyHours: 1,
      supportedContentMetrics: ['impression_count', 'like_count', 'reply_count', 'retweet_count', 'quote_count', 'bookmark_count', 'url_link_clicks'],
      notes: 'non_public_metrics & organic_metrics limited to posts <=30 days old. Pay-per-use credit pricing.',
    },
    ['X_CLIENT_ID', 'X_CLIENT_SECRET']
  ),
};

export function getAnalyticsAdapter(platform: AnalyticsPlatformKey): AnalyticsProviderAdapter {
  const adapter = ADAPTER_REGISTRY[platform];
  if (!adapter) {
    throw new Error(`Unsupported analytics platform: ${platform}`);
  }
  return adapter;
}

export function listAnalyticsCapabilitySpecs(): AnalyticsCapabilitySpec[] {
  return (Object.keys(ADAPTER_REGISTRY) as AnalyticsPlatformKey[]).map((key) =>
    ADAPTER_REGISTRY[key].getCapabilitySpec()
  );
}
