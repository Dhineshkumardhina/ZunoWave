import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { domainApiService } from '../services/domainApiService';
import {
  publishingApi,
  type PlatformVariantItem,
  type PublishedHistoryItem,
  type PublishingJobItem,
  type PublishingNotificationItem,
  type PublishingScheduleItem,
  type RecurringPolicyItem,
} from '../services/publishingApi';
import { qualityIntelligenceApi, type MediaQualityAssessmentItem } from '../services/qualityIntelligenceApi';
import {
  socialAccountsApi,
  type SocialConnectionItem,
  type SocialPlatformInfo,
} from '../services/socialAccountsApi';
import { ContentCalendarTab } from '../components/publishing/ContentCalendarTab';
import { PublishingComposerTab } from '../components/publishing/PublishingComposerTab';
import { PublishingQueueTab } from '../components/publishing/PublishingQueueTab';
import { SocialAccountsTab } from '../components/publishing/SocialAccountsTab';
import { Button, Card, EmptyState, LoadingState, StatusBadge, Tabs } from '../components/ui';

type PublishingTabId = 'composer' | 'calendar' | 'queue' | 'accounts';

export const PublishingPage: React.FC = () => {
  const { activeWorkspaceUuid, reviewStatus, setRoute, pushToast } = useApp();

  const [activeTab, setActiveTab] = useState<PublishingTabId>('composer');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [projects, setProjects] = useState<Array<{ id: string; title: string }>>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [variants, setVariants] = useState<PlatformVariantItem[]>([]);
  const [platforms, setPlatforms] = useState<SocialPlatformInfo[]>([]);
  const [connections, setConnections] = useState<SocialConnectionItem[]>([]);
  const [selectedConnectionIds, setSelectedConnectionIds] = useState<Record<string, string>>({});
  const [jobs, setJobs] = useState<PublishingJobItem[]>([]);
  const [schedules, setSchedules] = useState<PublishingScheduleItem[]>([]);
  const [notifications, setNotifications] = useState<PublishingNotificationItem[]>([]);
  const [history, setHistory] = useState<PublishedHistoryItem[]>([]);
  const [policies, setPolicies] = useState<RecurringPolicyItem[]>([]);
  const [qualityAssessments, setQualityAssessments] = useState<MediaQualityAssessmentItem[]>([]);

  const loadPublishingData = useCallback(async () => {
    if (!activeWorkspaceUuid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [projRes, platRes, connRes, jobsRes, calRes, notifRes, histRes, polRes] =
        await Promise.all([
          domainApiService.listProjects(activeWorkspaceUuid),
          socialAccountsApi.listPlatforms(activeWorkspaceUuid),
          socialAccountsApi.listConnections(activeWorkspaceUuid),
          publishingApi.listJobs(activeWorkspaceUuid),
          publishingApi.getCalendar(activeWorkspaceUuid),
          publishingApi.getNotifications(activeWorkspaceUuid),
          publishingApi.listHistory(activeWorkspaceUuid),
          publishingApi.listRecurringPolicies(activeWorkspaceUuid),
        ]);

      const projList = projRes.projects.map((p) => ({ id: p.id, title: p.title }));
      setProjects(projList);
      setPlatforms(platRes.platforms);
      setConnections(connRes.connections);
      setJobs(jobsRes.jobs);
      setSchedules(calRes.schedules);
      setNotifications(notifRes.notifications);
      setHistory(histRes.history);
      setPolicies(polRes.policies);

      const activeProjId = selectedProjectId || projList[0]?.id || '';
      if (activeProjId && activeProjId !== selectedProjectId) {
        setSelectedProjectId(activeProjId);
      }

      if (activeProjId) {
        const varRes = await publishingApi.listProjectVariants(activeWorkspaceUuid, activeProjId);
        setVariants(varRes.variants);
        const firstAssetId = varRes.variants.find((v) => v.mediaAssetId)?.mediaAssetId;
        if (firstAssetId) {
          const qaRes = await qualityIntelligenceApi
            .getAssetQualityHistory(activeWorkspaceUuid, firstAssetId)
            .catch(() => ({ history: [] as MediaQualityAssessmentItem[] }));
          setQualityAssessments(qaRes.history);
        } else {
          setQualityAssessments([]);
        }
      } else {
        setVariants([]);
        setQualityAssessments([]);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to load Publishing Studio data.'
      );
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceUuid, selectedProjectId]);

  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      if (!cancelled) void loadPublishingData();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [loadPublishingData]);

  const approvedVariantCount = useMemo(
    () => variants.filter((v) => v.approvalStatus === 'APPROVED').length,
    [variants]
  );
  const authorizedJobCount = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.status === 'AUTHORIZED' ||
          j.status === 'SCHEDULED' ||
          j.status === 'PUBLISHED' ||
          j.status === 'UPLOADING' ||
          j.status === 'PLATFORM_PROCESSING'
      ).length,
    [jobs]
  );
  const activeConnCount = useMemo(
    () => connections.filter((c) => c.status === 'ACTIVE').length,
    [connections]
  );

  const pipelineStages = [
    { label: 'Content Creation', done: projects.length > 0 },
    { label: 'Media Production', done: projects.length > 0 },
    { label: 'Quality Assessment', done: qualityAssessments.length > 0 },
    { label: 'Human Content Approval', done: reviewStatus === 'approved' || approvedVariantCount > 0 },
    { label: 'Platform Optimization', done: variants.length > 0 },
    { label: 'Publishing Authorization', done: authorizedJobCount > 0 },
    { label: 'Scheduling', done: schedules.length > 0 },
    { label: 'External Publishing', done: jobs.some((j) => j.status === 'PUBLISHED') },
    { label: 'Publishing History', done: history.length > 0 },
  ];

  if (!activeWorkspaceUuid) {
    return (
      <EmptyState
        icon="publish"
        title="No Workspace Selected"
        description="Select or create a workspace to manage social accounts, publishing, and scheduling."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">Publishing Studio</h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Manage OAuth social accounts, compose platform-specific releases, schedule in your
            timezone, and monitor real backend publishing jobs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge
            label={`${activeConnCount} Active Account(s)`}
            tone={activeConnCount > 0 ? 'success' : 'warning'}
          />
          <Button size="sm" variant="outline" icon="refresh" onClick={() => void loadPublishingData()}>
            Refresh
          </Button>
        </div>
      </div>

      {/* 9-Stage Production Pipeline Strip */}
      <Card className="p-4">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-[12px] font-semibold uppercase tracking-wider text-light-on-surface-variant">
            Production & Distribution Pipeline
          </span>
          <span className="text-[11.5px] text-light-on-surface-variant">
            Content Approval & Publishing Authorization are enforced separately
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          {pipelineStages.map((stage, idx) => (
            <React.Fragment key={stage.label}>
              <span
                className={`px-2.5 py-1 rounded-full border font-medium ${
                  stage.done
                    ? 'bg-success-container/60 border-success/30 text-on-success-container'
                    : 'bg-light-surface-container-low border-light-outline-variant text-light-on-surface-variant'
                }`}
              >
                {stage.label}
              </span>
              {idx < pipelineStages.length - 1 && (
                <span className="text-light-on-surface-variant">→</span>
              )}
            </React.Fragment>
          ))}
        </div>
      </Card>

      {/* Alerts / Notifications Banner */}
      {notifications.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-3 text-[12.5px]">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px] text-primary">
              notifications_active
            </span>
            <span>
              <strong>Latest Alert:</strong> {notifications[0].message}
            </span>
          </div>
          <StatusBadge label={notifications[0].type} tone="info" />
        </div>
      )}

      {loadError && (
        <div className="p-4 rounded-2xl bg-error-container/60 border border-light-error/30 text-on-error-container flex items-center justify-between gap-3 text-[13px]">
          <span>{loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void loadPublishingData()}>
            Retry
          </Button>
        </div>
      )}

      <Tabs
        variant="underline"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { id: 'composer', label: 'Publishing Composer' },
          { id: 'calendar', label: `Content Calendar (${schedules.length})` },
          { id: 'queue', label: `Queue & Campaigns (${jobs.length})` },
          { id: 'accounts', label: `Social Accounts (${activeConnCount})` },
        ]}
      />

      {loading ? (
        <LoadingState label="Loading Publishing Studio..." />
      ) : (
        <>
          {activeTab === 'composer' && (
            <PublishingComposerTab
              workspaceId={activeWorkspaceUuid}
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              variants={variants}
              platforms={platforms}
              connections={connections}
              qualityAssessments={qualityAssessments}
              onRefreshAll={loadPublishingData}
              onNavigateReview={() => setRoute('approval')}
              pushToast={pushToast}
            />
          )}

          {activeTab === 'calendar' && (
            <ContentCalendarTab
              workspaceId={activeWorkspaceUuid}
              schedules={schedules}
              jobs={jobs}
              connections={connections}
              onRefresh={loadPublishingData}
              pushToast={pushToast}
            />
          )}

          {activeTab === 'queue' && (
            <PublishingQueueTab
              workspaceId={activeWorkspaceUuid}
              projects={projects}
              selectedProjectId={selectedProjectId}
              variants={variants}
              connections={connections}
              jobs={jobs}
              history={history}
              policies={policies}
              onRefresh={loadPublishingData}
              pushToast={pushToast}
            />
          )}

          {activeTab === 'accounts' && (
            <SocialAccountsTab
              workspaceId={activeWorkspaceUuid}
              platforms={platforms}
              connections={connections}
              selectedConnectionIds={selectedConnectionIds}
              onSelectConnection={(plat, connId) =>
                setSelectedConnectionIds((prev) => ({ ...prev, [plat]: connId }))
              }
              onRefresh={loadPublishingData}
              pushToast={pushToast}
            />
          )}
        </>
      )}
    </div>
  );
};
