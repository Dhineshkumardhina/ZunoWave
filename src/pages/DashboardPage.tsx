import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { WORKSPACES } from '../data/seedData';
import { RouteId } from '../types';
import { ImageWithFallback } from '../components/ImageWithFallback';

type ProjectTab = 'all' | 'production' | 'approval';

const PIPELINE_STAGES: {
  label: string;
  count: number;
  icon: string;
  route: RouteId;
  state: 'normal' | 'active' | 'flag' | 'done';
}[] = [
  { label: 'Research', count: 2, icon: 'travel_explore', route: 'research', state: 'normal' },
  { label: 'Strategy', count: 1, icon: 'calendar_month', route: 'strategy', state: 'normal' },
  { label: 'Script', count: 2, icon: 'edit_note', route: 'scripts', state: 'normal' },
  { label: 'Video Production', count: 3, icon: 'movie_edit', route: 'video', state: 'active' },
  { label: 'Quality Review', count: 1, icon: 'fact_check', route: 'approval', state: 'flag' },
  { label: 'Approval', count: 2, icon: 'verified', route: 'approval', state: 'normal' },
  { label: 'Published', count: 318, icon: 'rocket_launch', route: 'publishing', state: 'done' },
];

export const DashboardPage: React.FC = () => {
  const {
    workspaceId,
    projects,
    agents,
    activityFeed,
    extraCredits,
    setRoute,
    setSelectedProjectId,
    setCreateProjectModalOpen,
  } = useApp();

  const [tab, setTab] = useState<ProjectTab>('all');
  const ws = WORKSPACES[workspaceId];

  const creditsLimit = ws.stats.creditsLimit + extraCredits;
  const creditsPct = Math.min(100, (ws.stats.creditsUsed / creditsLimit) * 100);

  const visibleProjects = useMemo(() => {
    if (tab === 'production') return projects.filter((p) => p.dashboardBucket === 'production').slice(0, 4);
    if (tab === 'approval') return projects.filter((p) => p.dashboardBucket === 'approval').slice(0, 4);
    return projects.slice(0, 4);
  }, [projects, tab]);

  const statusTone = (status: string) => {
    switch (status) {
      case 'Published':
      case 'Approved':
        return 'bg-success-container text-on-success-container';
      case 'In Review':
        return 'bg-warning-container text-on-warning-container';
      case 'In Production':
        return 'bg-info-container text-on-info-container';
      default:
        return 'bg-light-secondary-container text-light-on-secondary-container';
    }
  };

  const agentBadge = (status: string) => {
    switch (status) {
      case 'Working':
        return 'bg-info-container text-on-info-container';
      case 'Completed':
        return 'bg-success-container text-on-success-container';
      case 'Needs Attention':
        return 'bg-warning-container text-on-warning-container';
      default:
        return 'bg-light-surface-container-highest text-light-on-surface-variant';
    }
  };

  return (
    <div className="space-y-6">
      {/* Welcome Banner Card */}
      <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-light-primary uppercase tracking-wider">
            {ws.name} • {ws.tier}
          </div>
          <h1 className="font-headline text-[26px] leading-tight text-light-on-surface">
            Good morning, Creator!
          </h1>
          <p className="text-[14px] text-light-on-surface-variant max-w-xl">
            Your 7-stage autonomous production pipeline is active with 3 videos rendering and 1 item
            awaiting final human sign-off.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setCreateProjectModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">add</span>
            <span>Create New Project</span>
          </button>
          <button
            type="button"
            onClick={() => setRoute('scripts')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-light-secondary-container hover:bg-light-surface-variant text-light-on-secondary-container text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">auto_awesome</span>
            <span>Generate Content</span>
          </button>
          <button
            type="button"
            onClick={() => setRoute('video')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container-low text-light-on-surface text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">movie_edit</span>
            <span>Start Video Production</span>
          </button>
        </div>
      </section>

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
          <div className="flex items-center justify-between text-[12.5px] font-medium text-light-on-surface-variant">
            <span>Total Projects</span>
            <span className="material-symbols-outlined text-[19px] text-light-primary">
              folder_copy
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2.5">
            <span className="font-display text-[30px] leading-none text-light-on-surface tabular-nums">
              {ws.stats.projects}
            </span>
            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-success-container text-on-success-container tabular-nums">
              +12%
            </span>
          </div>
          <div className="mt-2 text-[12px] text-light-on-surface-variant">
            {projects.length} active briefs tracked
          </div>
        </div>

        <div className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
          <div className="flex items-center justify-between text-[12.5px] font-medium text-light-on-surface-variant">
            <span>Videos Produced</span>
            <span className="material-symbols-outlined text-[19px] text-info">videocam</span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2.5">
            <span className="font-display text-[30px] leading-none text-light-on-surface tabular-nums">
              {ws.stats.videos}
            </span>
            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-success-container text-on-success-container tabular-nums">
              +18.4%
            </span>
          </div>
          <div className="mt-2 text-[12px] text-light-on-surface-variant">
            4K renders delivered on schedule
          </div>
        </div>

        <div className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
          <div className="flex items-center justify-between text-[12.5px] font-medium text-light-on-surface-variant">
            <span>Content Published</span>
            <span className="material-symbols-outlined text-[19px] text-success">
              rocket_launch
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2.5">
            <span className="font-display text-[30px] leading-none text-light-on-surface tabular-nums">
              {ws.stats.published}
            </span>
            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-success-container text-on-success-container tabular-nums">
              +24%
            </span>
          </div>
          <div className="mt-2 text-[12px] text-light-on-surface-variant">
            Across YouTube, Reels & LinkedIn
          </div>
        </div>

        <div className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
          <div className="flex items-center justify-between text-[12.5px] font-medium text-light-on-surface-variant">
            <span>AI Credits Used</span>
            <span className="material-symbols-outlined text-[19px] text-light-primary">bolt</span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="font-display text-[26px] leading-none text-light-on-surface tabular-nums">
              {ws.stats.creditsUsed.toLocaleString()}
            </span>
            <span className="text-[12px] text-light-on-surface-variant font-mono tabular-nums">
              / {creditsLimit.toLocaleString()}
            </span>
          </div>
          <div className="mt-3 h-2 w-full rounded-full bg-light-surface-container overflow-hidden">
            <div
              className="h-full rounded-full bg-light-primary transition-all"
              style={{ width: `${creditsPct}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11.5px] text-light-on-surface-variant tabular-nums">
            <span>{creditsPct.toFixed(1)}% utilized</span>
            <button
              type="button"
              onClick={() => setRoute('billing')}
              className="font-medium text-light-primary hover:underline"
            >
              Manage quota
            </button>
          </div>
        </div>
      </section>

      {/* 7-Stage Production Pipeline */}
      <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="font-headline text-[18px] text-light-on-surface">
              Production Pipeline
            </h2>
            <p className="text-[12.5px] text-light-on-surface-variant">
              End-to-end 7-stage handoff monitored by the Central AI Orchestrator.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRoute('agents')}
            className="text-[12.5px] font-semibold text-light-primary hover:underline inline-flex items-center gap-1"
          >
            <span>View AI Agent Graph</span>
            <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {PIPELINE_STAGES.map((stage) => {
            const boxClass =
              stage.state === 'active'
                ? 'bg-light-secondary-container/70 border-light-primary'
                : stage.state === 'flag'
                  ? 'bg-warning-container/60 border-warning/50'
                  : stage.state === 'done'
                    ? 'bg-success-container/50 border-success/40'
                    : 'bg-light-surface-container-low border-light-outline-variant/50';
            return (
              <button
                key={stage.label}
                type="button"
                onClick={() => setRoute(stage.route)}
                className={`p-3.5 rounded-xl border text-left transition-all hover:shadow-sm hover:-translate-y-0.5 ${boxClass}`}
              >
                <div className="flex items-center justify-between">
                  <span className="material-symbols-outlined text-[19px] text-light-on-surface">
                    {stage.icon}
                  </span>
                  {stage.state === 'flag' && (
                    <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full bg-warning text-on-warning">
                      Flag
                    </span>
                  )}
                </div>
                <div className="mt-3 font-display text-[22px] leading-none text-light-on-surface tabular-nums">
                  {stage.count}
                </div>
                <div className="mt-1 text-[12px] font-medium text-light-on-surface-variant truncate">
                  {stage.label}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 7/5 Main Content Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Recent Projects (7 cols) */}
        <section className="xl:col-span-7 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="font-headline text-[18px] text-light-on-surface">Recent Projects</h2>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-light-surface-container-low border border-light-surface-variant">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'production', label: 'In Production' },
                  { id: 'approval', label: 'Approval' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-3 py-1 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors ${
                    tab === t.id
                      ? 'bg-light-surface-container-lowest text-light-on-surface shadow-sm'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 flex-1">
            {visibleProjects.map((proj) => (
              <div
                key={proj.id}
                className="rounded-xl border border-light-surface-variant bg-light-surface-container-lowest overflow-hidden flex flex-col hover:border-light-primary/40 transition-colors"
              >
                <div className="aspect-video w-full bg-light-surface-container relative overflow-hidden">
                  <ImageWithFallback
                    src={proj.thumbnail}
                    alt={proj.title}
                    fallbackLabel={proj.format}
                    className="w-full h-full object-cover"
                  />
                  <span
                    className={`absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${statusTone(
                      proj.status
                    )}`}
                  >
                    {proj.status}
                  </span>
                </div>

                <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="text-[14px] font-semibold text-light-on-surface leading-snug">
                      {proj.title}
                    </div>
                    <div className="text-[12px] text-light-on-surface-variant mt-0.5">
                      {proj.format} • {proj.platform} • {proj.updatedAt}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11.5px] mb-1">
                      <span className="text-light-on-surface-variant">{proj.stageLabel}</span>
                      <span className="font-mono font-semibold text-light-on-surface tabular-nums">
                        {proj.progress}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-light-surface-container overflow-hidden">
                      <div
                        className="h-full rounded-full bg-light-primary"
                        style={{ width: `${proj.progress}%` }}
                      />
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProjectId(proj.id);
                          setRoute('projects');
                        }}
                        className="text-[12px] font-medium text-light-on-surface-variant hover:text-light-on-surface"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProjectId(proj.id);
                          setRoute(proj.actionRoute);
                        }}
                        className="text-[12px] font-semibold text-light-primary hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>{proj.actionLabel}</span>
                        <span className="material-symbols-outlined text-[15px]">
                          arrow_forward
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Right Column: AI Agent Activity + Recent Activity (5 cols) */}
        <div className="xl:col-span-5 space-y-6">
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
            <div className="flex items-center justify-between mb-3.5">
              <h2 className="font-headline text-[17px] text-light-on-surface">
                AI Agent Activity
              </h2>
              <button
                type="button"
                onClick={() => setRoute('agents')}
                className="text-[12px] font-semibold text-light-primary hover:underline"
              >
                Control Center
              </button>
            </div>
            <div className="divide-y divide-light-surface-variant">
              {agents.slice(0, 7).map((agent) => (
                <div key={agent.id} className="py-2.5 flex items-center gap-3">
                  <div className="h-8 w-8 rounded-lg bg-light-surface-container-low text-light-primary flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[17px]">smart_toy</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-light-on-surface truncate">
                      {agent.name}
                    </div>
                    <div className="text-[11.5px] text-light-on-surface-variant truncate">
                      {agent.progressLabel}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 ${agentBadge(
                      agent.status
                    )}`}
                  >
                    {agent.status}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
            <h2 className="font-headline text-[17px] text-light-on-surface mb-3.5">
              Recent Activity
            </h2>
            <div className="space-y-3">
              {activityFeed.slice(0, 3).map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-3 p-2.5 rounded-xl bg-light-surface-container-low/70"
                >
                  <span
                    className={`material-symbols-outlined text-[19px] mt-0.5 shrink-0 ${
                      item.tone === 'warning'
                        ? 'text-warning'
                        : item.tone === 'success'
                          ? 'text-success'
                          : 'text-info'
                    }`}
                  >
                    {item.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] text-light-on-surface leading-snug">
                      <span className="font-semibold">{item.highlight}</span> {item.title}
                    </div>
                    <div className="text-[11.5px] text-light-on-surface-variant mt-0.5">
                      {item.meta}
                    </div>
                  </div>
                  {item.actionLabel && item.actionRoute && (
                    <button
                      type="button"
                      onClick={() => setRoute(item.actionRoute!)}
                      className="text-[12px] font-semibold text-light-primary hover:underline whitespace-nowrap shrink-0"
                    >
                      {item.actionLabel}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
