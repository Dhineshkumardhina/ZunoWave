import React from 'react';
import type { AudienceOverviewResponse } from '../../services/analyticsApi';
import { Card, CardHeader, EmptyState, StatusBadge } from '../ui';

interface AudienceIntelligenceTabProps {
  audience: AudienceOverviewResponse | null;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const AudienceIntelligenceTab: React.FC<AudienceIntelligenceTabProps> = ({ audience }) => {
  if (!audience) return null;

  const hasData =
    audience.demographics.length > 0 ||
    audience.activityWindows.length > 0 ||
    audience.accountGrowthHistory.length > 0;

  return (
    <div className="space-y-5">
      <div className="p-4 rounded-2xl bg-info-container/50 border border-info/30 text-on-info-container flex items-start gap-2.5 text-[12.5px]">
        <span className="material-symbols-outlined text-[20px] shrink-0">privacy_tip</span>
        <span>{audience.privacyNotice}</span>
      </div>

      {!hasData ? (
        <EmptyState
          icon="groups"
          title="No Aggregated Audience Data Yet"
          description="Audience demographics, geography, and follower growth will appear once an analytics-enabled account is synced and meets platform privacy thresholds (e.g., >=100 followers on Instagram)."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-4 space-y-3">
            <CardHeader title="Audience Demographics & Geography" />
            {audience.demographics.length === 0 ? (
              <p className="text-[12.5px] text-light-on-surface-variant">
                Demographics unavailable or suppressed under platform privacy thresholds.
              </p>
            ) : (
              <div className="space-y-3">
                {audience.demographics.map((dem) => (
                  <div
                    key={dem.id}
                    className="p-3 rounded-xl border border-light-outline-variant space-y-2 text-[12px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{dem.dimensionType}</span>
                      <StatusBadge
                        label={dem.minFollowerThresholdMet ? dem.executionMode : 'THRESHOLD_NOT_MET'}
                        tone={dem.minFollowerThresholdMet ? 'info' : 'warning'}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {dem.bucketsJson.map((b) => (
                        <span
                          key={b.key}
                          className="px-2.5 py-1 rounded-full bg-light-surface-container text-[11.5px] font-mono"
                        >
                          {b.key}: {b.percentage !== undefined ? `${b.percentage}%` : b.count}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4 space-y-3">
            <CardHeader title="Follower / Subscriber Growth & Activity" />
            {audience.accountGrowthHistory.length > 0 && (
              <div className="space-y-2 text-[12px]">
                {audience.accountGrowthHistory.slice(0, 7).map((g, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-xl bg-light-surface-container-low flex items-center justify-between"
                  >
                    <span className="font-mono">
                      {new Date(g.metricDate).toISOString().slice(0, 10)}
                    </span>
                    <span className="font-mono font-semibold">
                      Followers: {g.followersTotal ?? 'N/A'} (
                      {g.followerDelta !== null && g.followerDelta >= 0 ? '+' : ''}
                      {g.followerDelta ?? 0})
                    </span>
                  </div>
                ))}
              </div>
            )}
            {audience.activityWindows.length > 0 && (
              <div className="pt-2 space-y-1.5 text-[12px]">
                <div className="font-semibold text-light-on-surface">Peak Activity Windows (UTC)</div>
                <div className="flex flex-wrap gap-1.5">
                  {audience.activityWindows.slice(0, 8).map((w, i) => (
                    <span
                      key={i}
                      className="px-2 py-1 rounded-lg bg-light-surface-container font-mono text-[11px]"
                    >
                      {DAY_NAMES[w.dayOfWeek] ?? w.dayOfWeek} {String(w.hourUtc).padStart(2, '0')}:00
                    </span>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};
