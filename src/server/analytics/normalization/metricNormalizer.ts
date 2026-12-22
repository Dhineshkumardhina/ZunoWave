import type {
  AnalyticsPlatformKey,
  MetricValueStatus,
  RawContentMetricRecord,
} from '../adapters/analyticsProvider.ts';

export interface NormalizedContentMetrics {
  views: bigint | null;
  impressions: bigint | null;
  reach: bigint | null;
  likes: bigint | null;
  comments: bigint | null;
  shares: bigint | null;
  saves: bigint | null;
  clicks: bigint | null;
  watchTimeSec: bigint | null;
  avgViewDurationSec: number | null;
  completionRatePct: number | null;
  engagementRatePct: number | null;
  conversions: bigint | null;
  metricStatuses: Record<string, MetricValueStatus>;
  provenance: {
    platform: AnalyticsPlatformKey;
    sourceApiVersion: string;
    denominatorUsed: string | null;
    isDerivedCompletion: boolean;
    rawMetricKeys: string[];
  };
}

function classifyInt(
  raw: Record<string, number | null>,
  key: string,
  supported: boolean
): { value: bigint | null; status: MetricValueStatus } {
  if (!supported) return { value: null, status: 'UNSUPPORTED' };
  if (!(key in raw)) return { value: null, status: 'MISSING' };
  const val = raw[key];
  if (val === null || val === undefined || Number.isNaN(val)) {
    return { value: null, status: 'MISSING' };
  }
  const intVal = Math.max(0, Math.round(val));
  return {
    value: BigInt(intVal),
    status: intVal === 0 ? 'ZERO' : 'MEASURED',
  };
}

function classifyFloat(
  raw: Record<string, number | null>,
  key: string,
  supported: boolean
): { value: number | null; status: MetricValueStatus } {
  if (!supported) return { value: null, status: 'UNSUPPORTED' };
  if (!(key in raw)) return { value: null, status: 'MISSING' };
  const val = raw[key];
  if (val === null || val === undefined || Number.isNaN(val)) {
    return { value: null, status: 'MISSING' };
  }
  return {
    value: val,
    status: val === 0 ? 'ZERO' : 'MEASURED',
  };
}

/**
 * Normalizes raw platform content metrics while preserving null-vs-zero semantics
 * and full provenance. Never coerces unsupported metrics to 0.
 */
export function normalizeContentMetrics(
  platform: AnalyticsPlatformKey,
  record: RawContentMetricRecord
): NormalizedContentMetrics {
  const raw = record.rawMetrics;
  const statuses: Record<string, MetricValueStatus> = {};

  const viewKey = platform === 'TIKTOK' ? 'view_count' : 'views';
  const impKey =
    platform === 'FACEBOOK'
      ? 'page_impressions'
      : platform === 'LINKEDIN'
        ? 'impressionCount'
        : 'impression_count';
  const reachKey =
    platform === 'FACEBOOK'
      ? 'page_impressions_unique'
      : platform === 'LINKEDIN'
        ? 'uniqueImpressionsCount'
        : 'reach';
  const likeKey =
    platform === 'TIKTOK' || platform === 'X'
      ? 'like_count'
      : platform === 'LINKEDIN'
        ? 'likeCount'
        : 'likes';
  const commentKey =
    platform === 'TIKTOK'
      ? 'comment_count'
      : platform === 'X'
        ? 'reply_count'
        : platform === 'LINKEDIN'
          ? 'commentCount'
          : 'comments';
  const shareKey =
    platform === 'TIKTOK'
      ? 'share_count'
      : platform === 'X'
        ? 'retweet_count'
        : platform === 'LINKEDIN'
          ? 'shareCount'
          : 'shares';
  const saveKey = platform === 'X' ? 'bookmark_count' : 'saved';
  const clickKey = platform === 'LINKEDIN' ? 'clickCount' : 'url_link_clicks';

  const views = classifyInt(raw, viewKey, platform === 'YOUTUBE' || platform === 'INSTAGRAM' || platform === 'TIKTOK' || platform === 'FACEBOOK');
  const impressions = classifyInt(raw, impKey, platform === 'FACEBOOK' || platform === 'LINKEDIN' || platform === 'X');
  const reach = classifyInt(raw, reachKey, platform === 'INSTAGRAM' || platform === 'FACEBOOK' || platform === 'LINKEDIN');
  const likes = classifyInt(raw, likeKey, true);
  const comments = classifyInt(raw, commentKey, true);
  const shares = classifyInt(raw, shareKey, true);
  const saves = classifyInt(raw, saveKey, platform === 'INSTAGRAM' || platform === 'X');
  const clicks = classifyInt(raw, clickKey, platform === 'LINKEDIN' || platform === 'X' || platform === 'FACEBOOK');

  statuses.views = views.status;
  statuses.impressions = impressions.status;
  statuses.reach = reach.status;
  statuses.likes = likes.status;
  statuses.comments = comments.status;
  statuses.shares = shares.status;
  statuses.saves = saves.status;
  statuses.clicks = clicks.status;
  statuses.conversions = 'UNSUPPORTED';

  let watchTimeSec: bigint | null = null;
  if (platform === 'YOUTUBE' && 'estimatedMinutesWatched' in raw && raw.estimatedMinutesWatched !== null) {
    watchTimeSec = BigInt(Math.max(0, Math.round(raw.estimatedMinutesWatched * 60)));
    statuses.watchTimeSec = watchTimeSec === 0n ? 'ZERO' : 'MEASURED';
  } else {
    statuses.watchTimeSec = platform === 'YOUTUBE' ? 'MISSING' : 'UNSUPPORTED';
  }

  const avgDurKey = platform === 'INSTAGRAM' ? 'ig_reels_avg_watch_time' : 'averageViewDuration';
  const avgViewDuration = classifyFloat(
    raw,
    avgDurKey,
    platform === 'YOUTUBE' || platform === 'INSTAGRAM'
  );
  statuses.avgViewDurationSec = avgViewDuration.status;

  let completionRatePct: number | null = null;
  let isDerivedCompletion = false;
  if (
    avgViewDuration.value !== null &&
    record.videoDurationSec &&
    record.videoDurationSec > 0
  ) {
    completionRatePct = Math.min(
      100,
      Number(((avgViewDuration.value / record.videoDurationSec) * 100).toFixed(2))
    );
    isDerivedCompletion = true;
    statuses.completionRatePct = 'MEASURED';
  } else {
    statuses.completionRatePct = 'UNSUPPORTED';
  }

  let engagementRatePct: number | null = null;
  let denominatorUsed: string | null = null;
  const engSum =
    Number(likes.value ?? 0n) + Number(comments.value ?? 0n) + Number(shares.value ?? 0n);

  if (views.value !== null && views.value > 0n) {
    engagementRatePct = Number(((engSum / Number(views.value)) * 100).toFixed(4));
    denominatorUsed = viewKey;
    statuses.engagementRatePct = 'MEASURED';
  } else if (impressions.value !== null && impressions.value > 0n) {
    engagementRatePct = Number(((engSum / Number(impressions.value)) * 100).toFixed(4));
    denominatorUsed = impKey;
    statuses.engagementRatePct = 'MEASURED';
  } else {
    statuses.engagementRatePct = views.status === 'ZERO' || impressions.status === 'ZERO' ? 'ZERO' : 'MISSING';
  }

  return {
    views: views.value,
    impressions: impressions.value,
    reach: reach.value,
    likes: likes.value,
    comments: comments.value,
    shares: shares.value,
    saves: saves.value,
    clicks: clicks.value,
    watchTimeSec,
    avgViewDurationSec: avgViewDuration.value,
    completionRatePct,
    engagementRatePct,
    conversions: null,
    metricStatuses: statuses,
    provenance: {
      platform,
      sourceApiVersion: record.sourceApiVersion,
      denominatorUsed,
      isDerivedCompletion,
      rawMetricKeys: Object.keys(raw),
    },
  };
}
