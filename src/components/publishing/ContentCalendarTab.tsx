import React, { useMemo, useState } from 'react';
import {
  publishingApi,
  type PublishingJobItem,
  type PublishingScheduleItem,
} from '../../services/publishingApi';
import type { SocialConnectionItem } from '../../services/socialAccountsApi';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  FieldLabel,
  Input,
  Modal,
  Select,
  StatusBadge,
} from '../ui';

interface ContentCalendarTabProps {
  workspaceId: string;
  schedules: PublishingScheduleItem[];
  jobs: PublishingJobItem[];
  connections: SocialConnectionItem[];
  onRefresh: () => Promise<void>;
  pushToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

type CalendarViewMode = 'month' | 'week' | 'day' | 'list';

function formatInTz(utcIso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(utcIso));
  } catch {
    return utcIso;
  }
}

function scheduleTone(status: PublishingScheduleItem['status']) {
  if (status === 'DISPATCHED') return 'success';
  if (status === 'SCHEDULED') return 'info';
  if (status === 'MISSED') return 'error';
  return 'neutral';
}

export const ContentCalendarTab: React.FC<ContentCalendarTabProps> = ({
  workspaceId,
  schedules,
  jobs,
  connections,
  onRefresh,
  pushToast,
}) => {
  const [viewMode, setViewMode] = useState<CalendarViewMode>('list');
  const [platformFilter, setPlatformFilter] = useState<string>('ALL');
  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [campaignFilter, setCampaignFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [displayTz, setDisplayTz] = useState<string>(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );

  const [selectedSchedule, setSelectedSchedule] = useState<PublishingScheduleItem | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<PublishingScheduleItem | null>(null);
  const [newLocalTime, setNewLocalTime] = useState('2027-07-01T10:00');
  const [newTimezone, setNewTimezone] = useState('UTC');
  const [cancelTarget, setCancelTarget] = useState<PublishingScheduleItem | null>(null);
  const [busy, setBusy] = useState(false);

  const jobMap = useMemo(() => {
    const m = new Map<string, PublishingJobItem>();
    for (const j of jobs) m.set(j.id, j);
    return m;
  }, [jobs]);

  const campaignIds = useMemo(() => {
    const ids = new Set<string>();
    for (const j of jobs) {
      if (j.campaignId) ids.add(j.campaignId);
    }
    return Array.from(ids);
  }, [jobs]);

  const filtered = useMemo(() => {
    return schedules.filter((s) => {
      const job = jobMap.get(s.publishingJobId);
      const plat = s.publishingJob?.platform ?? job?.platform ?? '';
      const jobStatus = s.publishingJob?.status ?? job?.status ?? s.status;
      if (platformFilter !== 'ALL' && plat !== platformFilter) return false;
      if (accountFilter !== 'ALL' && job?.connectionId !== accountFilter) return false;
      if (campaignFilter !== 'ALL' && job?.campaignId !== campaignFilter) return false;
      if (statusFilter !== 'ALL' && jobStatus !== statusFilter && s.status !== statusFilter)
        return false;
      return true;
    });
  }, [schedules, jobMap, platformFilter, accountFilter, campaignFilter, statusFilter]);

  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget) return;
    setBusy(true);
    try {
      const res = await publishingApi.rescheduleJob(workspaceId, rescheduleTarget.publishingJobId, {
        localWallTime: newLocalTime,
        userTimezone: newTimezone,
      });
      pushToast(
        `Rescheduled to ${res.schedule.localWallTime} (${res.schedule.userTimezone}).`,
        'success'
      );
      setRescheduleTarget(null);
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Reschedule failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await publishingApi.cancelSchedule(workspaceId, cancelTarget.publishingJobId);
      pushToast('Scheduled publishing cancelled.', 'info');
      setCancelTarget(null);
      setSelectedSchedule(null);
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Cancellation failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar: Views + Filters + Timezone */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Calendar view mode">
            {(['month', 'week', 'day', 'list'] as const).map((mode) => (
              <Button
                key={mode}
                size="sm"
                variant={viewMode === mode ? 'primary' : 'outline'}
                onClick={() => setViewMode(mode)}
              >
                {mode.charAt(0).toUpperCase() + mode.slice(1)} View
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-[12px]">
            <span className="text-light-on-surface-variant">Display Timezone:</span>
            <Select
              aria-label="Calendar display timezone"
              value={displayTz}
              onChange={(e) => setDisplayTz(e.target.value)}
            >
              {Array.from(
                new Set([displayTz, 'UTC', 'America/New_York', 'Europe/London', 'Asia/Kolkata'])
              ).map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <FieldLabel htmlFor="cal-plat-filter">Platform</FieldLabel>
            <Select
              id="cal-plat-filter"
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
            >
              <option value="ALL">All Platforms</option>
              {['YOUTUBE', 'INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'LINKEDIN', 'X'].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="cal-acct-filter">Account</FieldLabel>
            <Select
              id="cal-acct-filter"
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
            >
              <option value="ALL">All Accounts</option>
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.socialAccount.platform} · {c.socialAccount.displayName}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="cal-camp-filter">Campaign</FieldLabel>
            <Select
              id="cal-camp-filter"
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
            >
              <option value="ALL">All Campaigns</option>
              {campaignIds.map((id) => (
                <option key={id} value={id}>
                  Campaign {id.slice(0, 8)}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="cal-status-filter">Status</FieldLabel>
            <Select
              id="cal-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All Statuses</option>
              {['SCHEDULED', 'DISPATCHED', 'MISSED', 'CANCELLED', 'PUBLISHED', 'FAILED'].map(
                (st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                )
              )}
            </Select>
          </div>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          icon="calendar_month"
          title="No Scheduled Content Matching Filters"
          description="Schedule content from the Publishing Composer or adjust your calendar filters."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <Card className="xl:col-span-8 overflow-hidden" padded={false}>
            <div className="px-5 py-4 border-b border-light-surface-variant flex items-center justify-between">
              <CardHeader
                title={`Content Calendar (${viewMode.toUpperCase()})`}
                subtitle={`Showing ${filtered.length} scheduled slot(s) in ${displayTz}`}
                className="mb-0"
              />
            </div>

            {viewMode === 'month' || viewMode === 'week' ? (
              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filtered.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedSchedule(item)}
                    className="text-left p-3 rounded-xl border border-light-outline-variant hover:border-primary/50 bg-light-surface transition-colors space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-light-on-surface">
                        {item.publishingJob?.platform ?? 'PLATFORM'}
                      </span>
                      <StatusBadge label={item.status} tone={scheduleTone(item.status)} />
                    </div>
                    <div className="text-[12px] font-mono text-light-on-surface-variant">
                      {formatInTz(item.scheduledAtUtc, displayTz)}
                    </div>
                    <div className="text-[11px] text-light-on-surface-variant">
                      Origin: {item.localWallTime} ({item.userTimezone})
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
                      <th className="py-3 px-4">Platform</th>
                      <th className="py-3 px-4">Display Time ({displayTz})</th>
                      <th className="py-3 px-4">Canonical UTC</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-surface-variant text-[13px]">
                    {filtered.map((item) => (
                      <tr
                        key={item.id}
                        className="hover:bg-light-surface-container-low/50 cursor-pointer"
                        onClick={() => setSelectedSchedule(item)}
                      >
                        <td className="py-3 px-4 font-semibold text-light-on-surface">
                          {item.publishingJob?.platform ?? 'UNKNOWN'}
                        </td>
                        <td className="py-3 px-4 font-mono text-[12px]">
                          {formatInTz(item.scheduledAtUtc, displayTz)}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11.5px] text-light-on-surface-variant">
                          {new Date(item.scheduledAtUtc).toISOString()}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge label={item.status} tone={scheduleTone(item.status)} />
                        </td>
                        <td
                          className="py-3 px-4 text-right space-x-2 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {item.status === 'SCHEDULED' && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setRescheduleTarget(item);
                                  setNewLocalTime(item.localWallTime.slice(0, 16));
                                  setNewTimezone(item.userTimezone);
                                }}
                              >
                                Reschedule
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setCancelTarget(item)}
                              >
                                Cancel
                              </Button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Preview Panel */}
          <Card className="xl:col-span-4 space-y-3">
            <CardHeader title="Scheduled Content Preview" />
            {selectedSchedule ? (
              <div className="space-y-3 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-light-on-surface">
                    {selectedSchedule.publishingJob?.platform ?? 'Platform'}
                  </span>
                  <StatusBadge
                    label={selectedSchedule.status}
                    tone={scheduleTone(selectedSchedule.status)}
                  />
                </div>
                <div className="p-3 rounded-xl bg-light-surface-container-low space-y-1">
                  <div>
                    <span className="text-light-on-surface-variant">Local Wall Time: </span>
                    <span className="font-mono">{selectedSchedule.localWallTime}</span>
                  </div>
                  <div>
                    <span className="text-light-on-surface-variant">Timezone: </span>
                    <span className="font-mono">{selectedSchedule.userTimezone}</span>
                  </div>
                  <div>
                    <span className="text-light-on-surface-variant">UTC: </span>
                    <span className="font-mono">
                      {new Date(selectedSchedule.scheduledAtUtc).toISOString()}
                    </span>
                  </div>
                  {selectedSchedule.dstNotice && (
                    <div className="text-warning font-medium">
                      DST Notice: {selectedSchedule.dstNotice}
                    </div>
                  )}
                </div>
                {selectedSchedule.status === 'SCHEDULED' && (
                  <div className="flex gap-2 pt-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={() => {
                        setRescheduleTarget(selectedSchedule);
                        setNewLocalTime(selectedSchedule.localWallTime.slice(0, 16));
                        setNewTimezone(selectedSchedule.userTimezone);
                      }}
                    >
                      Reschedule
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={() => setCancelTarget(selectedSchedule)}
                    >
                      Cancel Schedule
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[12.5px] text-light-on-surface-variant">
                Select any scheduled item from the calendar to inspect its canonical UTC time, DST
                status, or reschedule/cancel it.
              </p>
            )}
          </Card>
        </div>
      )}

      {/* Reschedule Confirmation Modal */}
      <Modal
        open={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title="Reschedule & Re-confirm Authorization"
        subtitle="Changing the publishing schedule updates the authorized release time"
        size="sm"
      >
        <div className="space-y-3 text-[13px]">
          <div className="p-3 rounded-xl bg-warning-container/60 border border-warning/30 text-on-warning-container text-[12px]">
            Confirming a new time updates your existing publishing authorization to the new UTC
            timestamp.
          </div>
          <div>
            <FieldLabel htmlFor="resched-dt">New Local Date & Time</FieldLabel>
            <Input
              id="resched-dt"
              type="datetime-local"
              value={newLocalTime}
              onChange={(e) => setNewLocalTime(e.target.value)}
              className="font-mono"
            />
          </div>
          <div>
            <FieldLabel htmlFor="resched-tz">IANA Timezone</FieldLabel>
            <Select
              id="resched-tz"
              value={newTimezone}
              onChange={(e) => setNewTimezone(e.target.value)}
            >
              {['UTC', 'America/New_York', 'Europe/London', 'Asia/Kolkata', 'Asia/Tokyo'].map(
                (tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                )
              )}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setRescheduleTarget(null)}>
              Keep Current
            </Button>
            <Button onClick={handleConfirmReschedule} disabled={busy}>
              {busy ? 'Saving...' : 'Confirm Reschedule'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Cancel Schedule Confirmation Modal */}
      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title="Cancel Scheduled Publishing"
        subtitle="This revokes the queued schedule and publishing authorization"
        size="sm"
      >
        <div className="space-y-4 text-[13px] text-light-on-surface-variant">
          <p>
            Are you sure you want to cancel the scheduled release for{' '}
            <strong className="text-light-on-surface">
              {cancelTarget?.publishingJob?.platform}
            </strong>{' '}
            at <span className="font-mono">{cancelTarget?.localWallTime}</span>?
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCancelTarget(null)}>
              Keep Schedule
            </Button>
            <Button onClick={handleConfirmCancel} disabled={busy}>
              {busy ? 'Cancelling...' : 'Confirm Cancellation'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
