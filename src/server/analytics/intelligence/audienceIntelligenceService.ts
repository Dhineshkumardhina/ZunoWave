import { Prisma } from '@prisma/client';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import {
  calculateClickThroughRate,
  calculateEngagementRate,
  calculateGrowthRate,
  computeMovingAverage,
  detectOutliers,
  detectTrend,
  safeDivideMetric,
} from './statisticalEngine.ts';

export type PeriodKey = '7d' | '30d' | '90d';

function periodDays(period: PeriodKey): number {
  return period === '7d' ? 7 : period === '90d' ? 90 : 30;
}

function formatDayInTz(date: Date, timeZone: string): { day: string; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    const hour = Number(map.hour === '24' ? '0' : map.hour);
    return { day: `${map.year}-${map.month}-${map.day}`, hour };
  } catch {
    return {
      day: date.toISOString().slice(0, 10),
      hour: date.getUTCHours(),
    };
  }
}

export async function getWorkspacePerformanceOverview(params: {
  workspaceId: string;
  period?: PeriodKey;
  platform?: string;
  timeZone?: string;
  minSampleSize?: number;
}) {
  const period = params.period ?? '30d';
  const days = periodDays(period);
  const tz = params.timeZone ?? 'UTC';
  const minSamples = params.minSampleSize ?? 5;
  const since = new Date(Date.now() - days * 86_400_000);

  return withTenantDb(params.workspaceId, async (tx) => {
    const snapshots = await tx.contentMetricSnapshot.findMany({
      where: {
        metricDate: { gte: since },
        ...(params.platform && params.platform !== 'ALL' ? { platform: params.platform } : {}),
      },
      orderBy: { metricDate: 'asc' },
    });

    const accountSnaps = await tx.accountMetricSnapshot.findMany({
      where: { metricDate: { gte: since } },
      orderBy: { metricDate: 'asc' },
    });

    // Group strictly per-platform so incompatible metric definitions are never blindly merged
    const byPlatform = new Map<
      string,
      {
        views: number | null;
        impressions: number | null;
        likes: number;
        comments: number;
        shares: number;
        clicks: number | null;
        watchTimeSec: number | null;
        dailySeries: Map<string, { views: number; engagements: number; watchTimeSec: number }>;
      }
    >();

    for (const snap of snapshots) {
      let bucket = byPlatform.get(snap.platform);
      if (!bucket) {
        bucket = {
          views: null,
          impressions: null,
          likes: 0,
          comments: 0,
          shares: 0,
          clicks: null,
          watchTimeSec: null,
          dailySeries: new Map(),
        };
        byPlatform.set(snap.platform, bucket);
      }

      if (snap.views !== null) bucket.views = (bucket.views ?? 0) + Number(snap.views);
      if (snap.impressions !== null)
        bucket.impressions = (bucket.impressions ?? 0) + Number(snap.impressions);
      bucket.likes += Number(snap.likes ?? 0n);
      bucket.comments += Number(snap.comments ?? 0n);
      bucket.shares += Number(snap.shares ?? 0n);
      if (snap.clicks !== null) bucket.clicks = (bucket.clicks ?? 0) + Number(snap.clicks);
      if (snap.watchTimeSec !== null)
        bucket.watchTimeSec = (bucket.watchTimeSec ?? 0) + Number(snap.watchTimeSec);

      const { day } = formatDayInTz(snap.metricDate, tz);
      const dayEntry = bucket.dailySeries.get(day) ?? { views: 0, engagements: 0, watchTimeSec: 0 };
      dayEntry.views += Number(snap.views ?? 0n);
      dayEntry.engagements +=
        Number(snap.likes ?? 0n) + Number(snap.comments ?? 0n) + Number(snap.shares ?? 0n);
      dayEntry.watchTimeSec += Number(snap.watchTimeSec ?? 0n);
      bucket.dailySeries.set(day, dayEntry);
    }

    const platformSummaries = Array.from(byPlatform.entries()).map(([platform, data]) => {
      const daysSorted = Array.from(data.dailySeries.entries()).sort(([a], [b]) =>
        a.localeCompare(b)
      );
      const viewsSeries = daysSorted.map(([, d]) => d.views);

      const denominatorVal =
        platform === 'LINKEDIN' || platform === 'X' ? data.impressions : data.views;
      const denominatorName =
        platform === 'LINKEDIN' || platform === 'X' ? 'impressions' : 'views';

      return {
        platform,
        observedTotals: {
          views: data.views,
          impressions: data.impressions,
          likes: data.likes,
          comments: data.comments,
          shares: data.shares,
          clicks: data.clicks,
          watchTimeSec: data.watchTimeSec,
        },
        calculatedMetrics: {
          engagementRate: calculateEngagementRate({
            likes: data.likes,
            comments: data.comments,
            shares: data.shares,
            denominatorValue: denominatorVal,
            denominatorName,
            reportingPeriod: period,
            platform,
          }),
          avgWatchDurationSec: safeDivideMetric({
            numerator: data.watchTimeSec,
            denominator: data.views,
            formula: 'watchTimeSec / views',
            reportingPeriod: period,
            sourceMetrics: ['watchTimeSec', 'views'],
            platformDefinition: `${platform} average watch duration`,
          }),
          clickThroughRate: calculateClickThroughRate({
            clicks: data.clicks,
            impressions: data.impressions,
            reportingPeriod: period,
            platform,
          }),
        },
        timeSeries: daysSorted.map(([date, d]) => ({ date, ...d })),
        movingAverageViews: computeMovingAverage(viewsSeries, 3),
        trend: detectTrend(viewsSeries, minSamples),
        anomalies: detectOutliers(viewsSeries, 2.0, minSamples),
      };
    });

    const firstAcc = accountSnaps[0];
    const lastAcc = accountSnaps[accountSnaps.length - 1];
    const followerGrowth =
      firstAcc && lastAcc
        ? calculateGrowthRate({
            startTotal:
              firstAcc.followersTotal !== null ? Number(firstAcc.followersTotal) : null,
            endTotal: lastAcc.followersTotal !== null ? Number(lastAcc.followersTotal) : null,
            reportingPeriod: period,
            platform: params.platform ?? 'WORKSPACE_ACCOUNTS',
          })
        : null;

    return {
      period,
      timeZone: tz,
      crossPlatformNote:
        'Metrics are grouped per platform because platform definitions (e.g., views vs impressions) are not directly interchangeable.',
      platformSummaries,
      followerGrowth,
      snapshotCount: snapshots.length,
    };
  });
}

export async function getContentCohortsAndBreakdowns(params: {
  workspaceId: string;
  period?: PeriodKey;
  timeZone?: string;
}) {
  const period = params.period ?? '30d';
  const since = new Date(Date.now() - periodDays(period) * 86_400_000);
  const tz = params.timeZone ?? 'UTC';

  return withTenantDb(params.workspaceId, async (tx) => {
    const snapshots = await tx.contentMetricSnapshot.findMany({
      where: { metricDate: { gte: since } },
      orderBy: { metricDate: 'desc' },
    });
    const retention = await tx.videoRetentionSnapshot.findMany();
    const variants = await tx.platformVariant.findMany({
      select: { id: true, platform: true, aspectRatio: true, title: true },
    });

    const byContent = new Map<
      string,
      {
        platform: string;
        externalContentId: string;
        views: number;
        engagements: number;
        watchTimeSec: number;
        avgCompletionPct: number | null;
        publishHours: number[];
      }
    >();

    for (const s of snapshots) {
      const key = `${s.platform}:${s.externalContentId}`;
      const cur = byContent.get(key) ?? {
        platform: s.platform,
        externalContentId: s.externalContentId,
        views: 0,
        engagements: 0,
        watchTimeSec: 0,
        avgCompletionPct: s.completionRatePct,
        publishHours: [],
      };
      cur.views += Number(s.views ?? 0n);
      cur.engagements +=
        Number(s.likes ?? 0n) + Number(s.comments ?? 0n) + Number(s.shares ?? 0n);
      cur.watchTimeSec += Number(s.watchTimeSec ?? 0n);
      const { hour } = formatDayInTz(s.metricDate, tz);
      cur.publishHours.push(hour);
      byContent.set(key, cur);
    }

    const ranked = Array.from(byContent.values()).sort((a, b) => b.views - a.views);
    const byHour = new Map<number, { count: number; totalEngagements: number }>();
    for (const item of ranked) {
      const hr = item.publishHours[0] ?? 0;
      const cur = byHour.get(hr) ?? { count: 0, totalEngagements: 0 };
      cur.count++;
      cur.totalEngagements += item.engagements;
      byHour.set(hr, cur);
    }

    return {
      period,
      topPerforming: ranked.slice(0, 5),
      underperforming: [...ranked].reverse().slice(0, 5),
      retentionCurves: retention,
      formatBreakdown: variants.reduce<Record<string, number>>((acc, v) => {
        acc[v.aspectRatio] = (acc[v.aspectRatio] ?? 0) + 1;
        return acc;
      }, {}),
      hourlyDistribution: Array.from(byHour.entries())
        .sort(([a], [b]) => a - b)
        .map(([hour, stats]) => ({
          hour,
          timeZone: tz,
          sampleSize: stats.count,
          avgEngagements: Number((stats.totalEngagements / stats.count).toFixed(2)),
        })),
    };
  });
}

export async function getAudienceIntelligence(workspaceId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const demographics = await tx.audienceDemographicSnapshot.findMany({
      orderBy: { metricDate: 'desc' },
      take: 30,
    });
    const activity = await tx.audienceActivitySnapshot.findMany({
      orderBy: [{ dayOfWeek: 'asc' }, { hourUtc: 'asc' }],
    });
    const accountSnaps = await tx.accountMetricSnapshot.findMany({
      orderBy: { metricDate: 'desc' },
      take: 30,
    });

    return {
      privacyNotice:
        'Aggregated platform-level audience distributions only. No individual viewer PII is collected or inferred.',
      demographics,
      activityWindows: activity,
      accountGrowthHistory: accountSnaps.map((a) => ({
        metricDate: a.metricDate,
        followersTotal: a.followersTotal !== null ? Number(a.followersTotal) : null,
        followerDelta: a.followerDelta !== null ? Number(a.followerDelta) : null,
        subscribersTotal: a.subscribersTotal !== null ? Number(a.subscribersTotal) : null,
        subscriberDelta: a.subscriberDelta !== null ? Number(a.subscriberDelta) : null,
      })),
    };
  });
}

export async function computeCampaignPerformance(workspaceId: string, campaignId: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const campaign = await tx.publishingCampaign.findUnique({
      where: { id: campaignId },
      include: { jobs: { include: { published: true } } },
    });
    if (!campaign) {
      throw new HttpError(404, 'CAMPAIGN_NOT_FOUND', 'Publishing campaign not found.');
    }

    const perPlatform: Record<string, { views: number; engagements: number; watchTimeSec: number }> =
      {};
    let totalViews = 0;
    let totalEngagements = 0;
    let totalWatchTimeSec = 0;

    for (const job of campaign.jobs) {
      if (!job.published) continue;
      const snaps = await tx.contentMetricSnapshot.findMany({
        where: {
          platform: job.published.platform,
          externalContentId: job.published.externalPostId,
        },
      });
      const entry = perPlatform[job.platform] ?? { views: 0, engagements: 0, watchTimeSec: 0 };
      for (const s of snaps) {
        const v = Number(s.views ?? 0n);
        const e = Number(s.likes ?? 0n) + Number(s.comments ?? 0n) + Number(s.shares ?? 0n);
        const w = Number(s.watchTimeSec ?? 0n);
        entry.views += v;
        entry.engagements += e;
        entry.watchTimeSec += w;
        totalViews += v;
        totalEngagements += e;
        totalWatchTimeSec += w;
      }
      perPlatform[job.platform] = entry;
    }

    return tx.campaignPerformance.create({
      data: {
        workspaceId,
        campaignId,
        windowStart: campaign.createdAt,
        windowEnd: new Date(),
        totalViews: BigInt(totalViews),
        totalEngagements: BigInt(totalEngagements),
        totalWatchTimeSec: BigInt(totalWatchTimeSec),
        perPlatformBreakdownJson: perPlatform as Prisma.InputJsonValue,
      },
    });
  });
}

export async function generateContentPerformanceReport(params: {
  workspaceId: string;
  projectId?: string;
  period?: PeriodKey;
  timeZone?: string;
}) {
  const period = params.period ?? '30d';
  const overview = await getWorkspacePerformanceOverview({
    workspaceId: params.workspaceId,
    period,
    timeZone: params.timeZone,
  });
  const cohorts = await getContentCohortsAndBreakdowns({
    workspaceId: params.workspaceId,
    period,
    timeZone: params.timeZone,
  });

  return withTenantDb(params.workspaceId, (tx) =>
    tx.contentPerformanceReport.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: params.projectId ?? null,
        reportPeriod: period.toUpperCase(),
        observedSummaryJson: overview as unknown as Prisma.InputJsonValue,
        statisticalInsightsJson: cohorts as unknown as Prisma.InputJsonValue,
      },
    })
  );
}
