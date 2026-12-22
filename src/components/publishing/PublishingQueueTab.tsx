import React, { useMemo, useState } from 'react';
import {
  publishingApi,
  type PlatformVariantItem,
  type PublishedHistoryItem,
  type PublishingJobItem,
  type PublishingJobStatus,
  type RecurringPolicyItem,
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

interface ProjectSummary {
  id: string;
  title: string;
}

interface PublishingQueueTabProps {
  workspaceId: string;
  projects: ProjectSummary[];
  selectedProjectId: string;
  variants: PlatformVariantItem[];
  connections: SocialConnectionItem[];
  jobs: PublishingJobItem[];
  history: PublishedHistoryItem[];
  policies: RecurringPolicyItem[];
  onRefresh: () => Promise<void>;
  pushToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const ALL_JOB_STATES: PublishingJobStatus[] = [
  'SCHEDULED',
  'QUEUED',
  'UPLOADING',
  'PLATFORM_PROCESSING',
  'PUBLISHED',
  'FAILED',
  'BLOCKED',
  'CANCELLED',
  'REQUIRES_REAUTHORIZATION',
  'UNKNOWN_EXTERNAL_STATUS',
];

function jobTone(status: PublishingJobStatus) {
  if (status === 'PUBLISHED') return 'success';
  if (status === 'SCHEDULED' || status === 'QUEUED' || status === 'UPLOADING' || status === 'PLATFORM_PROCESSING')
    return 'info';
  if (status === 'FAILED' || status === 'BLOCKED' || status === 'REQUIRES_REAUTHORIZATION')
    return 'error';
  if (status === 'UNKNOWN_EXTERNAL_STATUS') return 'warning';
  return 'neutral';
}

export const PublishingQueueTab: React.FC<PublishingQueueTabProps> = ({
  workspaceId,
  selectedProjectId,
  variants,
  connections,
  jobs,
  history,
  policies,
  onRefresh,
  pushToast,
}) => {
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublishedHistoryItem | null>(null);

  // Multi-destination Campaign Builder state
  const [campaignTitle, setCampaignTitle] = useState('');
  const [selectedVariantIds, setSelectedVariantIds] = useState<string[]>([]);
  const [destTimes, setDestTimes] = useState<Record<string, string>>({});
  const [campaignTimezone, setCampaignTimezone] = useState('UTC');
  const [creatingCampaign, setCreatingCampaign] = useState(false);

  const approvedVariants = useMemo(
    () => variants.filter((v) => v.approvalStatus === 'APPROVED'),
    [variants]
  );

  const filteredJobs = useMemo(
    () =>
      statusFilter === 'ALL' ? jobs : jobs.filter((j) => j.status === statusFilter),
    [jobs, statusFilter]
  );

  const toggleVariant = (id: string) => {
    setSelectedVariantIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campaignTitle.trim() || selectedVariantIds.length === 0) return;

    const destinations: Array<{
      platformVariantId: string;
      connectionId: string;
      privacyStatus: 'private' | 'unlisted' | 'public';
      localTime?: string;
    }> = [];

    for (const vid of selectedVariantIds) {
      const v = approvedVariants.find((item) => item.id === vid);
      if (!v) continue;
      const conn = connections.find(
        (c) => c.socialAccount.platform === v.platform && c.status === 'ACTIVE'
      );
      if (!conn) {
        pushToast(`No active ${v.platform} connection for selected variant.`, 'warning');
        return;
      }
      destinations.push({
        platformVariantId: v.id,
        connectionId: conn.id,
        privacyStatus: 'private',
        localTime: destTimes[v.id],
      });
    }

    setCreatingCampaign(true);
    try {
      const res = await publishingApi.createCampaign(workspaceId, {
        projectId: selectedProjectId,
        title: campaignTitle.trim(),
        destinations: destinations.map(({ platformVariantId, connectionId, privacyStatus }) => ({
          platformVariantId,
          connectionId,
          privacyStatus,
        })),
      });

      // Apply independent publishing times if specified
      for (const job of res.jobs) {
        const customTime = destTimes[job.platformVariantId];
        if (customTime) {
          await publishingApi.scheduleJob(workspaceId, job.id, {
            localWallTime: customTime,
            userTimezone: campaignTimezone,
            privacyStatus: 'private',
          });
        }
      }

      pushToast(`Campaign created with ${res.jobs.length} destination job(s).`, 'success');
      setCampaignTitle('');
      setSelectedVariantIds([]);
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Campaign creation failed.', 'error');
    } finally {
      setCreatingCampaign(false);
    }
  };

  const handleJobAction = async (
    job: PublishingJobItem,
    action: 'authorize' | 'execute' | 'reconcile' | 'cancel'
  ) => {
    setBusyJobId(job.id);
    try {
      if (action === 'authorize') {
        await publishingApi.authorizeJob(workspaceId, job.id, { privacyStatus: job.privacyStatus });
        pushToast('Job authorized.', 'success');
      } else if (action === 'execute') {
        await publishingApi.executeJob(workspaceId, job.id);
        pushToast('Job execution triggered.', 'info');
      } else if (action === 'reconcile') {
        await publishingApi.reconcileJob(workspaceId, job.id);
        pushToast('External status reconciled.', 'info');
      } else {
        await publishingApi.cancelJob(workspaceId, job.id);
        pushToast('Job cancelled.', 'info');
      }
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : `Job ${action} failed.`, 'error');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleConfirmExternalDelete = async () => {
    if (!deleteTarget) return;
    try {
      await publishingApi.deleteExternalPost(workspaceId, deleteTarget.id);
      pushToast('External post marked deleted.', 'info');
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'External delete failed.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Publishing Queue */}
      <Card className="overflow-hidden" padded={false}>
        <div className="px-5 py-4 border-b border-light-surface-variant flex flex-wrap items-center justify-between gap-3">
          <CardHeader
            title="Live Publishing Queue"
            subtitle="Real backend job states, error codes, and external reconciliation — no simulated progress."
            className="mb-0"
          />
          <div className="w-56">
            <Select
              aria-label="Filter queue by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All Job States ({jobs.length})</option>
              {ALL_JOB_STATES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {filteredJobs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon="queue"
              title="No Publishing Jobs"
              description="Create a campaign or schedule an approved variant to populate the publishing queue."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
                  <th className="py-3 px-4">Platform</th>
                  <th className="py-3 px-4">State</th>
                  <th className="py-3 px-4">Mode / Attempts</th>
                  <th className="py-3 px-4">External Outcome / Error</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-surface-variant text-[12.5px]">
                {filteredJobs.map((job) => (
                  <tr key={job.id} className="hover:bg-light-surface-container-low/50">
                    <td className="py-3 px-4 font-semibold text-light-on-surface">
                      {job.platform}
                      {job.campaignId && (
                        <div className="text-[11px] font-mono text-light-on-surface-variant">
                          Camp: {job.campaignId.slice(0, 8)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge label={job.status} tone={jobTone(job.status)} />
                    </td>
                    <td className="py-3 px-4 text-light-on-surface-variant">
                      <div>
                        {job.executionMode === 'test-harness'
                          ? 'Dev Mock Harness'
                          : job.executionMode ?? 'Pending'}
                      </div>
                      <div className="text-[11px] font-mono">
                        Attempts: {job.attemptCount}/{job.maxAttempts}
                      </div>
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      {job.externalPostUrl ? (
                        <a
                          href={job.externalPostUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary underline break-all"
                        >
                          {job.externalPostId ?? job.externalPostUrl}
                        </a>
                      ) : job.lastErrorMessage ? (
                        <span className="text-light-error text-[12px]">
                          [{job.lastErrorCode ?? 'ERR'}] {job.lastErrorMessage}
                        </span>
                      ) : (
                        <span className="text-light-on-surface-variant">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                      {(job.status === 'DRAFT' || job.status === 'AWAITING_APPROVAL') && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyJobId === job.id}
                          onClick={() => handleJobAction(job, 'authorize')}
                        >
                          Authorize
                        </Button>
                      )}
                      {(job.status === 'AUTHORIZED' || job.status === 'FAILED') && (
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={busyJobId === job.id}
                          onClick={() => handleJobAction(job, 'execute')}
                        >
                          {job.status === 'FAILED' ? 'Retry' : 'Execute'}
                        </Button>
                      )}
                      {(job.status === 'PLATFORM_PROCESSING' ||
                        job.status === 'UNKNOWN_EXTERNAL_STATUS') && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyJobId === job.id}
                          onClick={() => handleJobAction(job, 'reconcile')}
                        >
                          Reconcile
                        </Button>
                      )}
                      {job.status !== 'PUBLISHED' && job.status !== 'CANCELLED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyJobId === job.id}
                          onClick={() => handleJobAction(job, 'cancel')}
                        >
                          Cancel
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Multi-Destination Campaign Builder & Recurring Policies */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-7 space-y-4">
          <CardHeader
            title="Multi-Platform Campaign Builder"
            subtitle="Select approved platform/language variants and assign independent publishing times."
          />
          <form onSubmit={handleCreateCampaign} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <FieldLabel htmlFor="camp-title">Campaign Title</FieldLabel>
                <Input
                  id="camp-title"
                  value={campaignTitle}
                  onChange={(e) => setCampaignTitle(e.target.value)}
                  placeholder="e.g. Q4 Product Launch Multi-Platform"
                />
              </div>
              <div>
                <FieldLabel htmlFor="camp-tz">Campaign Timezone</FieldLabel>
                <Select
                  id="camp-tz"
                  value={campaignTimezone}
                  onChange={(e) => setCampaignTimezone(e.target.value)}
                >
                  {['UTC', 'America/New_York', 'Europe/London', 'Asia/Kolkata'].map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {approvedVariants.length === 0 ? (
              <p className="text-[12.5px] text-light-on-surface-variant">
                No approved variants available in this project.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {approvedVariants.map((v) => {
                  const checked = selectedVariantIds.includes(v.id);
                  return (
                    <div
                      key={v.id}
                      className="p-3 rounded-xl border border-light-outline-variant flex flex-wrap items-center justify-between gap-3 text-[12.5px]"
                    >
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleVariant(v.id)}
                          className="h-4 w-4 accent-primary"
                        />
                        <span>
                          <strong>{v.platform}</strong> · {v.aspectRatio} ·{' '}
                          {v.title ?? 'Untitled Variant'}
                        </span>
                      </label>
                      {checked && (
                        <Input
                          type="datetime-local"
                          aria-label={`Schedule time for ${v.platform}`}
                          value={destTimes[v.id] ?? ''}
                          onChange={(e) =>
                            setDestTimes((prev) => ({ ...prev, [v.id]: e.target.value }))
                          }
                          className="w-52 font-mono text-[12px]"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <Button
              type="submit"
              disabled={creatingCampaign || !campaignTitle.trim() || selectedVariantIds.length === 0}
              icon="campaign"
            >
              {creatingCampaign ? 'Creating Campaign...' : 'Create Multi-Platform Campaign'}
            </Button>
          </form>
        </Card>

        {/* Published History & Bounded Recurring Policies */}
        <div className="xl:col-span-5 space-y-4">
          <Card className="space-y-3">
            <CardHeader
              title="Bounded Recurring Policies"
              subtitle="Explicitly authorized & bounded policies (no unlimited autonomous posting)."
            />
            {policies.length === 0 ? (
              <p className="text-[12.5px] text-light-on-surface-variant">
                No recurring schedule policies configured.
              </p>
            ) : (
              <div className="space-y-2">
                {policies.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-xl border border-light-outline-variant text-[12px] flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-light-on-surface">{p.name}</div>
                      <div className="font-mono text-light-on-surface-variant">
                        {p.cronExpression} ({p.userTimezone}) · {p.executedCount}/{p.maxExecutions}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge
                        label={p.status}
                        tone={p.status === 'ACTIVE' ? 'success' : 'neutral'}
                      />
                      {p.status === 'ACTIVE' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await publishingApi.updateRecurringPolicy(workspaceId, p.id, 'pause');
                            await onRefresh();
                          }}
                        >
                          Pause
                        </Button>
                      )}
                      {p.status === 'PAUSED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await publishingApi.updateRecurringPolicy(workspaceId, p.id, 'resume');
                            await onRefresh();
                          }}
                        >
                          Resume
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="space-y-3">
            <CardHeader title="Publishing History" />
            {history.length === 0 ? (
              <p className="text-[12.5px] text-light-on-surface-variant">
                No published content recorded yet.
              </p>
            ) : (
              <div className="space-y-2">
                {history.slice(0, 6).map((h) => (
                  <div
                    key={h.id}
                    className="p-2.5 rounded-xl border border-light-outline-variant text-[12px] flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold">
                        {h.platform} · <span className="font-mono">{h.externalPostId}</span>
                      </div>
                      <div className="text-[11px] text-light-on-surface-variant">
                        {new Date(h.publishedAt).toLocaleString()}
                        {h.deletedExternallyAt ? ' · Marked Deleted' : ''}
                      </div>
                    </div>
                    {!h.deletedExternallyAt && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDeleteTarget(h)}
                      >
                        Delete External
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Confirm External Post Deletion"
        subtitle="Explicitly separated from schedule cancellation"
        size="sm"
      >
        <div className="space-y-4 text-[13px] text-light-on-surface-variant">
          <p>
            Confirm external deletion for{' '}
            <strong className="text-light-on-surface">{deleteTarget?.platform}</strong> post{' '}
            <span className="font-mono">{deleteTarget?.externalPostId}</span>?
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button onClick={handleConfirmExternalDelete}>Confirm External Delete</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
