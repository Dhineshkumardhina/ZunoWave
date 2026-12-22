import React, { useMemo, useState } from 'react';
import { type ReviewStatus, useApp } from '../context/AppContext';
import { IMAGES } from '../data/seedData';
import {
  useAddReviewCommentMutation,
  useApprovalDecisionMutation,
  useProjectApprovalQuery,
  useProjectsQuery,
} from '../hooks/useDomainQueries';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { QualityIntelligencePanel } from '../components/QualityIntelligencePanel';

type PreviewTab = 'video' | 'script' | 'audio';

export const ReviewApprovalPage: React.FC = () => {
  const {
    activeWorkspaceUuid,
    selectedProjectId,
    qaChecks,
    autoFixQaCheck,
    reviewComments: localComments,
    addReviewComment: addLocalComment,
    reviewStatus: localReviewStatus,
    setReviewDecision: setLocalReviewDecision,
    scriptScenes,
    setRoute,
    pushToast,
  } = useApp();

  const projectsQuery = useProjectsQuery(activeWorkspaceUuid);
  const activeProjectId = useMemo(() => {
    if (!activeWorkspaceUuid) return null;
    const list = projectsQuery.data?.projects ?? [];
    if (list.length === 0) return null;
    return list.find((p) => p.id === selectedProjectId)?.id ?? list[0].id;
  }, [activeWorkspaceUuid, projectsQuery.data?.projects, selectedProjectId]);

  const approvalQuery = useProjectApprovalQuery(activeWorkspaceUuid, activeProjectId);
  const addCommentMutation = useAddReviewCommentMutation(activeWorkspaceUuid, activeProjectId);
  const decisionMutation = useApprovalDecisionMutation(activeWorkspaceUuid, activeProjectId);

  const approval = approvalQuery.data?.approval;

  const reviewStatus: ReviewStatus = useMemo(() => {
    if (!activeWorkspaceUuid || !approval) return localReviewStatus;
    const st = approval.status;
    if (st === 'APPROVED') return 'approved';
    if (st === 'CHANGES_REQUESTED') return 'changes_requested';
    if (st === 'REJECTED') return 'rejected';
    return 'pending';
  }, [activeWorkspaceUuid, approval, localReviewStatus]);

  const reviewComments = useMemo(() => {
    if (!activeWorkspaceUuid || !approval) return localComments;
    return approval.comments.map((c) => ({
      id: c.id,
      author: 'Workspace Reviewer',
      timestamp: c.timecode,
      text: c.body,
      tone: 'user' as const,
    }));
  }, [activeWorkspaceUuid, approval, localComments]);

  const addReviewComment = (text: string, timestamp = '02:14') => {
    if (activeWorkspaceUuid && activeProjectId) {
      addCommentMutation.mutate(
        { timecode: timestamp, body: text.trim() },
        {
          onSuccess: () => pushToast('Review comment saved', 'success'),
          onError: (err) =>
            pushToast(err instanceof Error ? err.message : 'Failed to post comment.', 'error'),
        }
      );
      return;
    }
    addLocalComment(text, timestamp);
  };

  const setReviewDecision = (status: ReviewStatus) => {
    if (activeWorkspaceUuid && activeProjectId) {
      const apiStatus =
        status === 'approved'
          ? 'APPROVED'
          : status === 'rejected'
            ? 'REJECTED'
            : 'CHANGES_REQUESTED';
      decisionMutation.mutate(
        { status: apiStatus },
        {
          onSuccess: () => pushToast(`Approval decision saved: ${apiStatus}`, 'success'),
          onError: (err) =>
            pushToast(
              err instanceof Error ? err.message : 'Insufficient permissions for sign-off.',
              'error'
            ),
        }
      );
      return;
    }
    setLocalReviewDecision(status);
  };

  const [tab, setTab] = useState<PreviewTab>('video');
  const [commentText, setCommentText] = useState('');

  const handleAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    addReviewComment(commentText, '02:14');
    setCommentText('');
  };

  const bannerTone =
    reviewStatus === 'approved'
      ? 'bg-success-container text-on-success-container border-success/40'
      : reviewStatus === 'rejected'
        ? 'bg-light-error-container text-light-on-error-container border-light-error/50'
        : reviewStatus === 'changes_requested'
          ? 'bg-light-error-container text-light-on-error-container border-light-error/40'
          : 'bg-warning-container text-on-warning-container border-warning/40';

  const bannerIcon =
    reviewStatus === 'approved'
      ? 'verified'
      : reviewStatus === 'rejected'
        ? 'cancel'
        : reviewStatus === 'changes_requested'
          ? 'edit_note'
          : 'shield';

  const bannerTitle =
    reviewStatus === 'approved'
      ? 'Approved — Publishing Draft Queue Unlocked'
      : reviewStatus === 'rejected'
        ? 'Rejected — Publishing Remains Locked'
        : reviewStatus === 'changes_requested'
          ? 'Changes Requested — Publishing Remains Locked'
          : 'Human Authorization Required (Publishing Locked)';

  const bannerBody =
    reviewStatus === 'approved'
      ? 'Maya Lin authorized Founders Uncut Ep. 12. It can now be staged inside Publishing Center.'
      : reviewStatus === 'rejected'
        ? 'This deliverable was rejected in QA review and moved back to Draft status.'
        : reviewStatus === 'changes_requested'
          ? 'Studio agents received your revision notes and reopened timeline editing.'
          : 'Review the QA checklist and flagged subtitle drift at 02:14 before unlocking Founders Uncut Ep. 12.';

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">
            Quality Review & Approval
          </h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Founders Uncut Ep. 12 • Final human-in-the-loop gate before publishing.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setReviewDecision('rejected')}
            className="px-3.5 py-2 rounded-lg border border-light-error bg-light-error-container/50 hover:bg-light-error-container text-light-on-error-container text-[13px] font-medium whitespace-nowrap cursor-pointer"
          >
            Reject
          </button>
          <button
            type="button"
            onClick={() => setReviewDecision('changes_requested')}
            className="px-3.5 py-2 rounded-lg border border-warning/50 bg-light-surface-container-lowest hover:bg-warning-container/40 text-warning text-[13px] font-medium whitespace-nowrap cursor-pointer"
          >
            Request Changes
          </button>
          <button
            type="button"
            onClick={() => setReviewDecision('approved')}
            className="px-4 py-2 rounded-lg bg-success hover:opacity-95 text-on-success text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">check_circle</span>
            <span>Approve</span>
          </button>
        </div>
      </div>

      {/* Human Authorization Banner */}
      <div className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${bannerTone}`}>
        <div className="flex items-start gap-3">
          <span className="material-symbols-outlined text-[22px] mt-0.5 shrink-0">
            {bannerIcon}
          </span>
          <div>
            <div className="text-[14px] font-semibold">{bannerTitle}</div>
            <div className="text-[12.5px] opacity-90 mt-0.5">{bannerBody}</div>
          </div>
        </div>
        {reviewStatus === 'approved' && (
          <button
            type="button"
            onClick={() => setRoute('publishing')}
            className="px-3.5 py-1.5 rounded-lg bg-success text-on-success text-[12.5px] font-semibold whitespace-nowrap"
          >
            Open Publishing →
          </button>
        )}
      </div>

      {/* 7/5 Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-5">
          {/* Preview Monitor */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-light-surface-variant flex items-center gap-2 bg-light-surface-container-low">
              {(
                [
                  { id: 'video', label: 'Video Preview' },
                  { id: 'script', label: 'Script Review' },
                  { id: 'audio', label: 'Audio Review' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium whitespace-nowrap ${
                    tab === t.id
                      ? 'bg-light-surface-container-lowest text-light-on-surface shadow-sm'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="p-4">
              {tab === 'video' && (
                <div className="relative rounded-xl overflow-hidden aspect-video bg-dark-surface-container-lowest">
                  <ImageWithFallback
                    src={IMAGES.thumbPodcastSeries}
                    alt="Founders Uncut Ep. 12 preview"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-light-scrim/70 text-light-on-primary font-mono text-[11.5px]">
                    TC 02:14:08
                  </div>
                  <div className="absolute inset-x-4 bottom-4 flex justify-center">
                    <span className="px-3 py-1 rounded-md bg-warning text-on-warning text-[12px] font-semibold">
                      Subtitle cue: "autonomous pipeline" (02:14)
                    </span>
                  </div>
                </div>
              )}

              {tab === 'script' && (
                <div className="space-y-3 max-h-[300px] overflow-y-auto">
                  {scriptScenes.map((sc) => (
                    <div
                      key={sc.id}
                      className="p-3.5 rounded-xl bg-light-surface-container-low border border-light-surface-variant"
                    >
                      <div className="text-[11.5px] font-mono font-semibold text-light-primary">
                        {sc.indexLabel} • {sc.timeRange}
                      </div>
                      <div className="text-[13.5px] font-semibold text-light-on-surface mt-0.5">
                        {sc.title}
                      </div>
                      <p className="text-[12.5px] text-light-on-surface-variant mt-1.5 leading-relaxed">
                        {sc.narration}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {tab === 'audio' && (
                <div className="p-5 rounded-xl bg-light-surface-container-low space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[13px] font-semibold">
                      VO_Founders_Ep12_Master.wav
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-success-container text-on-success-container text-[11px] font-semibold">
                      -14.0 LUFS Verified
                    </span>
                  </div>
                  <div className="h-16 flex items-end gap-1">
                    {[30, 62, 44, 80, 52, 74, 38, 90, 56, 48, 70, 84, 42, 66, 50, 76, 36, 60].map(
                      (h, i) => (
                        <div
                          key={i}
                          className="flex-1 rounded-full bg-light-primary/80"
                          style={{ height: `${h}%` }}
                        />
                      )
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Review Comments */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
            <h2 className="font-headline text-[17px] text-light-on-surface">Review Comments</h2>
            <div className="space-y-2.5">
              {reviewComments.map((cmt) => (
                <div
                  key={cmt.id}
                  className={`p-3 rounded-xl border text-[13px] ${
                    cmt.tone === 'warning'
                      ? 'bg-warning-container/45 border-warning/30'
                      : 'bg-light-surface-container-low border-light-surface-variant'
                  }`}
                >
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-light-on-surface">{cmt.author}</span>
                    <span className="font-mono text-light-on-surface-variant">{cmt.timestamp}</span>
                  </div>
                  <p className="mt-1 text-light-on-surface leading-relaxed">{cmt.text}</p>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddComment} className="flex gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Leave timestamped feedback (pinned at 02:14)…"
                className="flex-1 px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low/50 text-[13px] focus:outline-none focus:border-light-primary"
              />
              <button
                type="submit"
                disabled={!commentText.trim()}
                className="px-4 py-2 rounded-lg bg-light-primary hover:bg-light-primary-container disabled:opacity-50 text-light-on-primary text-[13px] font-medium whitespace-nowrap"
              >
                Post Comment
              </button>
            </form>
          </section>
        </div>

        {/* Right 5 cols: Quality & Policy Checklist */}
        <aside className="xl:col-span-5 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-[18px] text-light-on-surface">
              Quality & Policy Checklist
            </h2>
            <span className="font-mono text-[12px] text-light-on-surface-variant tabular-nums">
              {qaChecks.filter((c) => c.status === 'Passed').length}/{qaChecks.length} passed
            </span>
          </div>

          <div className="space-y-3">
            {qaChecks.map((check) => {
              const passed = check.status === 'Passed';
              return (
                <div
                  key={check.id}
                  className={`p-3.5 rounded-xl border space-y-2 ${
                    passed
                      ? 'bg-success-container/30 border-success/30'
                      : 'bg-warning-container/45 border-warning/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`material-symbols-outlined text-[20px] mt-0.5 shrink-0 ${
                          passed ? 'text-success' : 'text-warning'
                        }`}
                      >
                        {passed ? 'check_circle' : 'warning'}
                      </span>
                      <div>
                        <div className="text-[13.5px] font-semibold text-light-on-surface">
                          {check.title}
                        </div>
                        <div className="text-[12px] text-light-on-surface-variant mt-0.5">
                          {check.detail}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                        passed
                          ? 'bg-success-container text-on-success-container'
                          : 'bg-warning-container text-on-warning-container'
                      }`}
                    >
                      {check.status}
                    </span>
                  </div>
                  {!passed && (
                    <div className="pl-7">
                      <button
                        type="button"
                        onClick={() => autoFixQaCheck(check.id)}
                        className="px-3 py-1.5 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[12px] font-medium inline-flex items-center gap-1"
                      >
                        <span className="material-symbols-outlined text-[15px]">auto_fix_high</span>
                        <span>Auto-Fix Subtitle Sync</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
      </div>

      <QualityIntelligencePanel projectId={activeProjectId} />
    </div>
  );
};
