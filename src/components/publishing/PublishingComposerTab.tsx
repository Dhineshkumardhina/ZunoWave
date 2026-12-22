import React, { useMemo, useState } from 'react';
import {
  publishingApi,
  type PlatformVariantItem,
} from '../../services/publishingApi';
import type {
  SocialConnectionItem,
  SocialPlatformInfo,
} from '../../services/socialAccountsApi';
import type { MediaQualityAssessmentItem } from '../../services/qualityIntelligenceApi';
import { IMAGES } from '../../data/seedData';
import { ImageWithFallback } from '../ImageWithFallback';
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
  Textarea,
} from '../ui';

interface ProjectSummary {
  id: string;
  title: string;
}

interface PublishingComposerTabProps {
  workspaceId: string;
  projects: ProjectSummary[];
  selectedProjectId: string;
  onSelectProject: (id: string) => void;
  variants: PlatformVariantItem[];
  platforms: SocialPlatformInfo[];
  connections: SocialConnectionItem[];
  qualityAssessments: MediaQualityAssessmentItem[];
  onRefreshAll: () => Promise<void>;
  onNavigateReview: () => void;
  pushToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'Australia/Sydney',
];

export const PublishingComposerTab: React.FC<PublishingComposerTabProps> = ({
  workspaceId,
  projects,
  selectedProjectId,
  onSelectProject,
  variants,
  platforms,
  connections,
  qualityAssessments,
  onRefreshAll,
  onNavigateReview,
  pushToast,
}) => {
  const approvedVariants = useMemo(
    () => variants.filter((v) => v.approvalStatus === 'APPROVED'),
    [variants]
  );

  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const activeVariant =
    approvedVariants.find((v) => v.id === selectedVariantId) ?? approvedVariants[0] ?? null;

  const platformInfo = platforms.find((p) => p.platform === activeVariant?.platform) ?? null;
  const eligibleConnections = connections.filter(
    (c) => c.socialAccount.platform === activeVariant?.platform && c.status === 'ACTIVE'
  );
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>('');
  const activeConnection =
    eligibleConnections.find((c) => c.id === selectedConnectionId) ?? eligibleConnections[0] ?? null;

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [caption, setCaption] = useState('');
  const [hashtags, setHashtags] = useState('#ZunoWave #CreatorOps');
  const [visibility, setVisibility] = useState<'private' | 'unlisted' | 'public'>('private');
  const [publishMode, setPublishMode] = useState<'NOW' | 'SCHEDULE'>('SCHEDULE');
  const [localWallTime, setLocalWallTime] = useState('2027-06-15T10:30');
  const [userTimezone, setUserTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );
  const [authorizationReviewed, setAuthorizationReviewed] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const displayTitle = title || activeVariant?.title || 'Untitled Variant';
  const displayDescription = description || activeVariant?.description || '';
  const displayCaption = caption || activeVariant?.caption || '';

  const relatedAssessment = activeVariant?.mediaAssetId
    ? qualityAssessments.find((q) => q.mediaAssetId === activeVariant.mediaAssetId)
    : qualityAssessments[0];
  const openCriticalIssues =
    relatedAssessment?.issues.filter((i) => i.severity === 'CRITICAL' && i.status === 'OPEN') ?? [];

  const supportsTitle =
    activeVariant?.platform === 'YOUTUBE' || activeVariant?.platform === 'LINKEDIN';
  const supportsVisibility =
    activeVariant?.platform === 'YOUTUBE' ||
    activeVariant?.platform === 'FACEBOOK' ||
    activeVariant?.platform === 'LINKEDIN';

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVariant || !activeConnection || !authorizationReviewed) return;
    setConfirmModalOpen(true);
  };

  const handleConfirmedSubmit = async () => {
    if (!activeVariant || !activeConnection) return;
    setSubmitting(true);
    try {
      const campaignRes = await publishingApi.createCampaign(workspaceId, {
        projectId: selectedProjectId,
        title: `${displayTitle} (${activeVariant.platform})`,
        destinations: [
          {
            platformVariantId: activeVariant.id,
            connectionId: activeConnection.id,
            privacyStatus: visibility,
          },
        ],
      });
      const job = campaignRes.jobs[0];
      if (!job) throw new Error('Publishing job was not created.');

      if (publishMode === 'NOW') {
        await publishingApi.authorizeJob(workspaceId, job.id, {
          privacyStatus: visibility,
          scheduledAtUtc: null,
        });
        const execRes = await publishingApi.executeJob(workspaceId, job.id);
        pushToast(
          `Publish Now triggered (${execRes.job.status}).`,
          execRes.job.status === 'PUBLISHED' ? 'success' : 'info'
        );
      } else {
        const schedRes = await publishingApi.scheduleJob(workspaceId, job.id, {
          localWallTime,
          userTimezone,
          privacyStatus: visibility,
        });
        pushToast(
          `Scheduled for ${schedRes.schedule.localWallTime} (${schedRes.schedule.userTimezone}).`,
          'success'
        );
      }

      setConfirmModalOpen(false);
      await onRefreshAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Publishing action failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Selection, Preview & Quality Gates */}
      <div className="xl:col-span-5 space-y-4">
        <Card className="space-y-4">
          <CardHeader
            title="1. Select Approved Content & Account"
            subtitle="Only human-approved platform variants can be authorized for external publishing."
          />
          <div>
            <FieldLabel htmlFor="composer-project">Project</FieldLabel>
            <Select
              id="composer-project"
              value={selectedProjectId}
              onChange={(e) => onSelectProject(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </Select>
          </div>

          {approvedVariants.length === 0 ? (
            <EmptyState
              icon="fact_check"
              title="No Approved Platform Variants"
              description="Approve a platform variant in Platform Optimization or Review & Approval before publishing."
              action={
                <Button size="sm" variant="outline" onClick={onNavigateReview}>
                  Open Review & Approval
                </Button>
              }
            />
          ) : (
            <>
              <div>
                <FieldLabel htmlFor="composer-variant">Approved Platform Variant</FieldLabel>
                <Select
                  id="composer-variant"
                  value={activeVariant?.id ?? ''}
                  onChange={(e) => setSelectedVariantId(e.target.value)}
                >
                  {approvedVariants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.platform} · {v.aspectRatio} · {v.durationSec}s — {v.title ?? 'Untitled'}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <FieldLabel htmlFor="composer-account">Connected Destination Account</FieldLabel>
                {eligibleConnections.length > 0 ? (
                  <Select
                    id="composer-account"
                    value={activeConnection?.id ?? ''}
                    onChange={(e) => setSelectedConnectionId(e.target.value)}
                  >
                    {eligibleConnections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.socialAccount.displayName} ({c.socialAccount.accountHandle})
                      </option>
                    ))}
                  </Select>
                ) : (
                  <div className="p-3 rounded-xl bg-warning-container/60 border border-warning/30 text-[12px] text-on-warning-container">
                    No active {activeVariant?.platform} account connected. Connect an account in the
                    Social Accounts tab first.
                  </div>
                )}
              </div>
            </>
          )}
        </Card>

        {activeVariant && (
          <Card className="space-y-3">
            <CardHeader
              title="Media & Compatibility Preview"
              subtitle={`${activeVariant.platform} · ${activeVariant.aspectRatio} · ${activeVariant.durationSec}s`}
            />
            <div className="aspect-video rounded-xl overflow-hidden bg-light-surface-container">
              <ImageWithFallback
                src={IMAGES.thumbPodcastSeries}
                alt={displayTitle}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex items-center justify-between text-[12px] pt-1">
              <span className="text-light-on-surface-variant">Human Content Approval</span>
              <StatusBadge label="APPROVED" tone="success" />
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-light-on-surface-variant">Quality Gate</span>
              <StatusBadge
                label={
                  openCriticalIssues.length > 0
                    ? `${openCriticalIssues.length} Critical Issues`
                    : relatedAssessment?.gateStatus ?? 'CHECKED'
                }
                tone={openCriticalIssues.length > 0 ? 'error' : 'success'}
              />
            </div>
            {platformInfo && (
              <div className="text-[11.5px] text-light-on-surface-variant bg-light-surface-container-low p-2.5 rounded-xl">
                {platformInfo.appReviewNote}
              </div>
            )}
          </Card>
        )}
      </div>

      {/* Right: Platform-Specific Metadata, Schedule & Separate Publishing Authorization */}
      <Card className="xl:col-span-7">
        <CardHeader
          title="2. Platform Metadata & Publishing Authorization"
          subtitle="Only controls supported by the selected platform are displayed. Publishing Authorization is separate from Content Approval."
        />
        <form onSubmit={handleOpenConfirm} className="space-y-4">
          {supportsTitle && (
            <div>
              <FieldLabel htmlFor="comp-title">Platform Title</FieldLabel>
              <Input
                id="comp-title"
                value={displayTitle}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Enter platform title"
              />
            </div>
          )}

          {supportsTitle && (
            <div>
              <FieldLabel htmlFor="comp-desc">Description</FieldLabel>
              <Textarea
                id="comp-desc"
                rows={3}
                value={displayDescription}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Enter video/post description"
              />
            </div>
          )}

          <div>
            <FieldLabel htmlFor="comp-caption">Caption / Post Copy</FieldLabel>
            <Textarea
              id="comp-caption"
              rows={3}
              value={displayCaption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write platform caption"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <FieldLabel htmlFor="comp-tags">Hashtags</FieldLabel>
              <Input
                id="comp-tags"
                value={hashtags}
                onChange={(e) => setHashtags(e.target.value)}
              />
            </div>
            {supportsVisibility && (
              <div>
                <FieldLabel htmlFor="comp-visibility">Visibility</FieldLabel>
                <Select
                  id="comp-visibility"
                  value={visibility}
                  onChange={(e) =>
                    setVisibility(e.target.value as 'private' | 'unlisted' | 'public')
                  }
                >
                  <option value="private">Private</option>
                  <option value="unlisted">Unlisted</option>
                  <option value="public">Public</option>
                </Select>
              </div>
            )}
          </div>

          {/* Timing Mode */}
          <div className="p-3.5 rounded-xl border border-light-outline-variant bg-light-surface-container-low space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-light-on-surface">
                Distribution Timing
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={publishMode === 'NOW' ? 'primary' : 'outline'}
                  onClick={() => setPublishMode('NOW')}
                >
                  Publish Now
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={publishMode === 'SCHEDULE' ? 'primary' : 'outline'}
                  onClick={() => setPublishMode('SCHEDULE')}
                >
                  Schedule Publishing
                </Button>
              </div>
            </div>

            {publishMode === 'SCHEDULE' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="comp-datetime">Local Date & Time</FieldLabel>
                  <Input
                    id="comp-datetime"
                    type="datetime-local"
                    value={localWallTime}
                    onChange={(e) => setLocalWallTime(e.target.value)}
                    className="font-mono"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="comp-tz">IANA Timezone</FieldLabel>
                  <Select
                    id="comp-tz"
                    value={userTimezone}
                    onChange={(e) => setUserTimezone(e.target.value)}
                  >
                    {Array.from(new Set([userTimezone, ...COMMON_TIMEZONES])).map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            )}
          </div>

          {/* Separate Publishing Authorization Gate */}
          <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-primary/30 bg-primary-container/25 cursor-pointer text-[12.5px]">
            <input
              type="checkbox"
              checked={authorizationReviewed}
              onChange={(e) => setAuthorizationReviewed(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <div>
              <div className="font-semibold text-light-on-surface">
                Grant Explicit Publishing Authorization
              </div>
              <div className="text-light-on-surface-variant mt-0.5">
                I authorize ZunoWave to publish this approved content snapshot to{' '}
                <strong>{activeConnection?.socialAccount.displayName ?? 'selected account'}</strong>.
                Changing metadata or content later will invalidate this authorization.
              </div>
            </div>
          </label>

          <Button
            type="submit"
            disabled={
              !activeVariant ||
              !activeConnection ||
              !authorizationReviewed ||
              openCriticalIssues.length > 0
            }
            className="w-full"
            icon={publishMode === 'NOW' ? 'publish' : 'schedule_send'}
          >
            {publishMode === 'NOW'
              ? 'Review & Publish Now'
              : 'Review & Schedule Publishing'}
          </Button>
        </form>
      </Card>

      <Modal
        open={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title={publishMode === 'NOW' ? 'Confirm External Publishing' : 'Confirm Scheduled Publishing'}
        subtitle="Explicit human publishing authorization"
        size="sm"
      >
        <div className="space-y-4 text-[13px] text-light-on-surface-variant">
          <p>
            Destination:{' '}
            <strong className="text-light-on-surface">
              {activeVariant?.platform} — {activeConnection?.socialAccount.displayName}
            </strong>
          </p>
          <p>
            Timing:{' '}
            <strong className="text-light-on-surface font-mono">
              {publishMode === 'NOW' ? 'Immediate Execution' : `${localWallTime} (${userTimezone})`}
            </strong>
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleConfirmedSubmit} disabled={submitting}>
              {submitting ? 'Submitting...' : 'Confirm & Authorize'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
