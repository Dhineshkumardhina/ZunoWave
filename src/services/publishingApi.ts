import { getJson, patchJson, postJson } from './apiClient';
import type { SocialPlatformInfo } from './socialAccountsApi';

export type PublishingJobStatus =
  | 'DRAFT'
  | 'AWAITING_APPROVAL'
  | 'AUTHORIZED'
  | 'SCHEDULED'
  | 'QUEUED'
  | 'UPLOADING'
  | 'PLATFORM_PROCESSING'
  | 'PUBLISHED'
  | 'FAILED'
  | 'BLOCKED'
  | 'CANCELLED'
  | 'REQUIRES_REAUTHORIZATION'
  | 'UNKNOWN_EXTERNAL_STATUS';

export interface PlatformVariantItem {
  id: string;
  projectId: string;
  platform: SocialPlatformInfo['platform'];
  aspectRatio: string;
  durationSec: number;
  title: string | null;
  description: string | null;
  caption: string | null;
  hashtagsJson: unknown;
  approvalStatus: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  mediaAssetId: string | null;
  compatibilityStatus?: string | null;
  createdAt: string;
}

export interface PublishingJobItem {
  id: string;
  workspaceId: string;
  campaignId: string | null;
  platformVariantId: string;
  connectionId: string;
  platform: SocialPlatformInfo['platform'];
  status: PublishingJobStatus;
  privacyStatus: 'private' | 'unlisted' | 'public';
  executionMode: string | null;
  uploadProgressPct: number;
  externalContainerId: string | null;
  externalPostId: string | null;
  externalPostUrl: string | null;
  attemptCount: number;
  maxAttempts: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  publishedAt: string | null;
  createdAt: string;
  published?: {
    id: string;
    platform: string;
    externalPostId: string;
    externalUrl: string | null;
    publishedAt: string;
    deletedExternallyAt: string | null;
  } | null;
  authorization?: {
    id: string;
    authorizedById: string;
    contentSnapshotHash: string;
    scheduledAtUtc: string | null;
    authorizedAt: string;
  } | null;
}

export interface PublishingScheduleItem {
  id: string;
  workspaceId: string;
  publishingJobId: string;
  scheduledAtUtc: string;
  userTimezone: string;
  localWallTime: string;
  dstNotice: string | null;
  status: 'SCHEDULED' | 'DISPATCHED' | 'MISSED' | 'CANCELLED';
  bullmqJobId: string | null;
  dispatchedAt: string | null;
  cancelledAt: string | null;
  publishingJob?: {
    id: string;
    platform: SocialPlatformInfo['platform'];
    status: PublishingJobStatus;
    campaignId: string | null;
  };
}

export interface PublishingNotificationItem {
  id: string;
  publishingJobId: string | null;
  type: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface RecurringPolicyItem {
  id: string;
  name: string;
  cronExpression: string;
  userTimezone: string;
  permittedAccountIdsJson: string[];
  contentScope: string;
  maxExecutions: number;
  executedCount: number;
  expiresAt: string;
  status: 'ACTIVE' | 'PAUSED' | 'CANCELLED' | 'EXPIRED';
  createdAt: string;
}

export interface PublishedHistoryItem {
  id: string;
  publishingJobId: string;
  platform: string;
  externalPostId: string;
  externalUrl: string | null;
  publishedAt: string;
  deletedExternallyAt: string | null;
}

export const publishingApi = {
  listProjectVariants(workspaceId: string, projectId: string) {
    return getJson<{ variants: PlatformVariantItem[] }>(
      `/api/v1/workspaces/${workspaceId}/platform-brand/projects/${projectId}/variants`
    );
  },

  approveVariant(workspaceId: string, variantId: string) {
    return postJson<Record<string, never>, { variant: PlatformVariantItem }>(
      `/api/v1/workspaces/${workspaceId}/platform-brand/variants/${variantId}/approve`,
      {}
    );
  },

  createCampaign(
    workspaceId: string,
    payload: {
      projectId: string;
      title: string;
      destinations: Array<{
        platformVariantId: string;
        connectionId: string;
        privacyStatus: 'private' | 'unlisted' | 'public';
      }>;
    }
  ) {
    return postJson<
      typeof payload,
      { campaign: { id: string; title: string; status: string }; jobs: PublishingJobItem[] }
    >(`/api/v1/workspaces/${workspaceId}/publishing/campaigns`, payload);
  },

  listJobs(workspaceId: string) {
    return getJson<{ jobs: PublishingJobItem[] }>(
      `/api/v1/workspaces/${workspaceId}/publishing/jobs`
    );
  },

  authorizeJob(
    workspaceId: string,
    jobId: string,
    payload: { privacyStatus?: 'private' | 'unlisted' | 'public'; scheduledAtUtc?: string | null }
  ) {
    return postJson<typeof payload, { job: PublishingJobItem }>(
      `/api/v1/workspaces/${workspaceId}/publishing/jobs/${jobId}/authorize`,
      payload
    );
  },

  executeJob(workspaceId: string, jobId: string, payload: { publicHttpsMediaUrl?: string } = {}) {
    return postJson<typeof payload, { job: PublishingJobItem; outcome?: string }>(
      `/api/v1/workspaces/${workspaceId}/publishing/jobs/${jobId}/execute`,
      payload
    );
  },

  reconcileJob(workspaceId: string, jobId: string) {
    return postJson<Record<string, never>, { job: PublishingJobItem }>(
      `/api/v1/workspaces/${workspaceId}/publishing/jobs/${jobId}/reconcile`,
      {}
    );
  },

  cancelJob(workspaceId: string, jobId: string) {
    return postJson<Record<string, never>, { job: PublishingJobItem }>(
      `/api/v1/workspaces/${workspaceId}/publishing/jobs/${jobId}/cancel`,
      {}
    );
  },

  scheduleJob(
    workspaceId: string,
    jobId: string,
    payload: {
      localWallTime: string;
      userTimezone: string;
      disambiguation?: 'earlier' | 'later' | 'reject';
      privacyStatus?: 'private' | 'unlisted' | 'public';
    }
  ) {
    return postJson<
      typeof payload,
      {
        schedule: PublishingScheduleItem;
        job: PublishingJobItem;
        queuedInRedis: boolean;
        dstNotice: string | null;
      }
    >(`/api/v1/workspaces/${workspaceId}/publishing/jobs/${jobId}/schedule`, payload);
  },

  rescheduleJob(
    workspaceId: string,
    jobId: string,
    payload: {
      localWallTime: string;
      userTimezone: string;
      disambiguation?: 'earlier' | 'later' | 'reject';
    }
  ) {
    return patchJson<
      typeof payload,
      { schedule: PublishingScheduleItem; queuedInRedis: boolean; dstNotice: string | null }
    >(`/api/v1/workspaces/${workspaceId}/publishing/jobs/${jobId}/reschedule`, payload);
  },

  cancelSchedule(workspaceId: string, jobId: string) {
    return postJson<Record<string, never>, { job: PublishingJobItem; cancellationScope: string }>(
      `/api/v1/workspaces/${workspaceId}/publishing/jobs/${jobId}/cancel-schedule`,
      {}
    );
  },

  getCalendar(workspaceId: string) {
    return getJson<{ schedules: PublishingScheduleItem[] }>(
      `/api/v1/workspaces/${workspaceId}/publishing/calendar`
    );
  },

  getNotifications(workspaceId: string) {
    return getJson<{ notifications: PublishingNotificationItem[] }>(
      `/api/v1/workspaces/${workspaceId}/publishing/notifications`
    );
  },

  listHistory(workspaceId: string) {
    return getJson<{ history: PublishedHistoryItem[] }>(
      `/api/v1/workspaces/${workspaceId}/publishing/history`
    );
  },

  listRecurringPolicies(workspaceId: string) {
    return getJson<{ policies: RecurringPolicyItem[] }>(
      `/api/v1/workspaces/${workspaceId}/publishing/recurring-policies`
    );
  },

  createRecurringPolicy(
    workspaceId: string,
    payload: {
      name: string;
      cronExpression: string;
      userTimezone: string;
      permittedAccountIds: string[];
      contentScope: string;
      maxExecutions: number;
      expiresAt: string;
    }
  ) {
    return postJson<typeof payload, { policy: RecurringPolicyItem }>(
      `/api/v1/workspaces/${workspaceId}/publishing/recurring-policies`,
      payload
    );
  },

  updateRecurringPolicy(workspaceId: string, policyId: string, action: 'pause' | 'resume' | 'cancel') {
    return postJson<Record<string, never>, { policy: RecurringPolicyItem }>(
      `/api/v1/workspaces/${workspaceId}/publishing/recurring-policies/${policyId}/${action}`,
      {}
    );
  },

  recommendSchedule(
    workspaceId: string,
    payload: { platforms: string[]; userTimezone: string; startDateIso?: string }
  ) {
    return postJson<
      typeof payload,
      {
        advisoryOnly: boolean;
        disclaimer: string;
        suggestions: Array<{
          platform: string;
          suggestedLocalWallTime: string;
          userTimezone: string;
          suggestedUtc: string;
          rationale: string;
        }>;
      }
    >(`/api/v1/workspaces/${workspaceId}/publishing/recommend-schedule`, payload);
  },

  deleteExternalPost(workspaceId: string, publishedContentId: string) {
    return postJson<{ confirmExternalDeletion: true }, { publishedContent: PublishedHistoryItem }>(
      `/api/v1/workspaces/${workspaceId}/publishing/published/${publishedContentId}/delete-external`,
      { confirmExternalDeletion: true }
    );
  },
};
