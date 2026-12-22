import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { Project, ProjectStatus } from '../types';
import { IMAGES } from '../data/seedData';
import { type ApiProjectRecord } from '../services/domainApiService';
import {
  useDeleteProjectMutation,
  useProjectsQuery,
  useUpdateProjectMutation,
} from '../hooks/useDomainQueries';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { EmptyState, LoadingState } from '../components/ui';

const STATUS_FILTERS: ('All' | ProjectStatus)[] = [
  'All',
  'Draft',
  'Planning',
  'In Production',
  'In Review',
  'Approved',
  'Published',
];

const API_TO_UI_STATUS: Record<ApiProjectRecord['status'], ProjectStatus> = {
  DRAFT: 'Draft',
  PLANNING: 'Planning',
  IN_PRODUCTION: 'In Production',
  IN_REVIEW: 'In Review',
  APPROVED: 'Approved',
  PUBLISHED: 'Published',
  ARCHIVED: 'Draft',
};

const UI_TO_API_STATUS: Record<ProjectStatus, ApiProjectRecord['status']> = {
  Draft: 'DRAFT',
  Planning: 'PLANNING',
  'In Production': 'IN_PRODUCTION',
  'In Review': 'IN_REVIEW',
  Approved: 'APPROVED',
  Published: 'PUBLISHED',
};

const THUMBS = [
  IMAGES.thumbProductLaunch,
  IMAGES.thumbAiDocumentary,
  IMAGES.thumbPodcastSeries,
  IMAGES.thumbBrandCampaign,
];

function mapApiProjectToUi(p: ApiProjectRecord, idx: number): Project {
  const uiStatus = API_TO_UI_STATUS[p.status] ?? 'Draft';
  return {
    id: p.id,
    title: p.title,
    format: p.format,
    category: p.category,
    language: p.language,
    platform: p.platform,
    ratio: p.ratio,
    status: uiStatus,
    dashboardBucket: uiStatus === 'In Review' ? 'approval' : 'production',
    stageLabel: p.stageLabel,
    progress: p.progress,
    updatedAt: new Date(p.updatedAt).toLocaleDateString(),
    thumbnail: THUMBS[idx % THUMBS.length],
    actionLabel: 'Open Script Studio',
    actionRoute: 'scripts',
    audience: p.audience || 'Marketing Leads',
    objective: p.objective || 'Organic Reach',
    brief: p.brief || 'Production brief stored in PostgreSQL.',
    workspaceClient: p.clientLabel || 'Workspace',
    requireHumanSignOff: p.requireHumanSignOff,
    timeline: [],
  };
}

export const ProjectsPage: React.FC = () => {
  const {
    activeWorkspaceUuid,
    projects: localProjects,
    selectedProject: localSelectedProject,
    selectedProjectId,
    setSelectedProjectId,
    updateProject: updateLocalProject,
    deleteProject: deleteLocalProject,
    addProjectTimelineEntry,
    setCreateProjectModalOpen,
    setRoute,
    pushToast,
  } = useApp();

  const projectsQuery = useProjectsQuery(activeWorkspaceUuid);
  const updateProjectMutation = useUpdateProjectMutation(activeWorkspaceUuid);
  const deleteProjectMutation = useDeleteProjectMutation(activeWorkspaceUuid);

  const projects = useMemo(() => {
    if (!activeWorkspaceUuid) return localProjects;
    return (projectsQuery.data?.projects ?? []).map(mapApiProjectToUi);
  }, [activeWorkspaceUuid, localProjects, projectsQuery.data?.projects]);

  const selectedProject = useMemo(() => {
    if (!activeWorkspaceUuid) return localSelectedProject;
    return projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;
  }, [activeWorkspaceUuid, localSelectedProject, projects, selectedProjectId]);

  const updateProject = (id: string, patch: Partial<Project>) => {
    if (activeWorkspaceUuid) {
      updateProjectMutation.mutate(
        {
          projectId: id,
          patch: {
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.status !== undefined ? { status: UI_TO_API_STATUS[patch.status] } : {}),
            ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
            ...(patch.brief !== undefined ? { brief: patch.brief } : {}),
          },
        },
        {
          onError: (err) =>
            pushToast(err instanceof Error ? err.message : 'Failed to update project.', 'error'),
        }
      );
      return;
    }
    updateLocalProject(id, patch);
  };

  const deleteProject = (id: string) => {
    if (activeWorkspaceUuid) {
      deleteProjectMutation.mutate(id, {
        onSuccess: () => pushToast('Project deleted from workspace', 'info'),
        onError: (err) =>
          pushToast(err instanceof Error ? err.message : 'Failed to delete project.', 'error'),
      });
      return;
    }
    deleteLocalProject(id);
  };

  const [filter, setFilter] = useState<'All' | ProjectStatus>('All');
  const [inspectorTab, setInspectorTab] = useState<'workspace' | 'timeline' | 'settings'>(
    'workspace'
  );
  const [historyNote, setHistoryNote] = useState('');

  const filtered = useMemo(() => {
    if (filter === 'All') return projects;
    return projects.filter((p) => p.status === filter);
  }, [filter, projects]);

  const badgeClass = (status: ProjectStatus) => {
    switch (status) {
      case 'Published':
      case 'Approved':
        return 'bg-success-container text-on-success-container';
      case 'In Review':
        return 'bg-warning-container text-on-warning-container';
      case 'In Production':
        return 'bg-info-container text-on-info-container';
      case 'Planning':
        return 'bg-light-secondary-container text-light-on-secondary-container';
      default:
        return 'bg-light-surface-container-highest text-light-on-surface-variant';
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">Project Management</h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Track deliverables across every stage from research brief to final publication.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateProjectModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium whitespace-nowrap shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]">add</span>
          <span>New Project</span>
        </button>
      </div>

      {/* Status Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {STATUS_FILTERS.map((st) => {
          const count = st === 'All' ? projects.length : projects.filter((p) => p.status === st).length;
          const active = filter === st;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setFilter(st)}
              className={`px-3 py-1.5 rounded-full text-[12.5px] font-medium border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                active
                  ? 'bg-light-primary text-light-on-primary border-light-primary'
                  : 'bg-light-surface-container-lowest text-light-on-surface-variant border-light-outline-variant/70 hover:border-light-primary/40'
              }`}
            >
              {st} ({count})
            </button>
          );
        })}
      </div>

      {/* Loading / Error / Empty States for PostgreSQL Hydration */}
      {activeWorkspaceUuid && projectsQuery.isLoading && (
        <LoadingState label="Loading workspace projects…" />
      )}
      {activeWorkspaceUuid && projectsQuery.isError && (
        <div className="p-4 rounded-xl bg-light-error-container text-light-on-error-container text-[13px]">
          Unable to load workspace projects. Please refresh or check your connection.
        </div>
      )}
      {activeWorkspaceUuid && !projectsQuery.isLoading && !projectsQuery.isError && projects.length === 0 && (
        <EmptyState
          icon="folder_open"
          title="No projects in this workspace yet"
          description="Create your first production project to start planning, scripting, and reviewing deliverables."
          action={
            <button
              type="button"
              onClick={() => setCreateProjectModalOpen(true)}
              className="px-4 py-2 rounded-lg bg-light-primary text-light-on-primary text-[13px] font-medium cursor-pointer"
            >
              + New Project
            </button>
          }
        />
      )}

      {/* 8/4 Split */}
      {selectedProject && (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Table (8 cols) */}
        <div className="xl:col-span-8 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11.5px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
                  <th className="py-3 px-4">Project</th>
                  <th className="py-3 px-4">Platform</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Progress</th>
                  <th className="py-3 px-4 text-right">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-surface-variant text-[13px]">
                {filtered.map((proj) => {
                  const selected = proj.id === selectedProject.id;
                  return (
                    <tr
                      key={proj.id}
                      onClick={() => setSelectedProjectId(proj.id)}
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? 'bg-light-secondary-container/35'
                          : 'hover:bg-light-surface-container-low/60'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3 min-w-[200px]">
                          <ImageWithFallback
                            src={proj.thumbnail}
                            alt={proj.title}
                            className="h-10 w-16 rounded-md object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-light-on-surface truncate">
                              {proj.title}
                            </div>
                            <div className="text-[11.5px] text-light-on-surface-variant truncate">
                              {proj.format} • {proj.language}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-light-on-surface-variant whitespace-nowrap">
                        <div>{proj.platform}</div>
                        <div className="text-[11px] font-mono text-light-outline">{proj.ratio}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${badgeClass(
                            proj.status
                          )}`}
                        >
                          {proj.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 min-w-[130px]">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-light-surface-container overflow-hidden">
                            <div
                              className="h-full rounded-full bg-light-primary"
                              style={{ width: `${proj.progress}%` }}
                            />
                          </div>
                          <span className="font-mono text-[12px] font-medium text-light-on-surface tabular-nums w-9 text-right">
                            {proj.progress}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right text-[12px] text-light-on-surface-variant whitespace-nowrap">
                        {proj.updatedAt}
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-10 text-center text-[13px] text-light-on-surface-variant"
                    >
                      No projects match this status filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Inspector Panel (4 cols) */}
        <aside className="xl:col-span-4 rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
          <div className="aspect-video w-full relative overflow-hidden bg-light-surface-container">
            <ImageWithFallback
              src={selectedProject.thumbnail}
              alt={selectedProject.title}
              className="w-full h-full object-cover"
            />
            <span
              className={`absolute top-3 left-3 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${badgeClass(
                selectedProject.status
              )}`}
            >
              {selectedProject.status}
            </span>
          </div>

          <div className="p-5">
            <h2 className="font-headline text-[18px] text-light-on-surface leading-snug">
              {selectedProject.title}
            </h2>
            <p className="text-[12px] text-light-on-surface-variant mt-0.5">
              {selectedProject.format} • {selectedProject.platform} • {selectedProject.ratio}
            </p>

            {/* Tabs */}
            <div className="mt-4 flex border-b border-light-surface-variant">
              {(
                [
                  { id: 'workspace', label: 'Workspace' },
                  { id: 'timeline', label: 'Activity Timeline' },
                  { id: 'settings', label: 'Settings' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInspectorTab(t.id)}
                  className={`flex-1 pb-2 text-[12px] font-semibold border-b-2 transition-colors whitespace-nowrap ${
                    inspectorTab === t.id
                      ? 'border-light-primary text-light-primary'
                      : 'border-transparent text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {inspectorTab === 'workspace' && (
              <div className="mt-4 space-y-3.5 text-[13px]">
                <p className="text-light-on-surface-variant leading-relaxed">
                  {selectedProject.brief}
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-lg bg-light-surface-container-low">
                    <div className="text-[11px] text-light-outline uppercase font-semibold">
                      Audience
                    </div>
                    <div className="text-[12.5px] font-medium text-light-on-surface mt-0.5">
                      {selectedProject.audience}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-light-surface-container-low">
                    <div className="text-[11px] text-light-outline uppercase font-semibold">
                      Objective
                    </div>
                    <div className="text-[12.5px] font-medium text-light-on-surface mt-0.5">
                      {selectedProject.objective}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setRoute(selectedProject.actionRoute)}
                  className="w-full py-2.5 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <span>{selectedProject.actionLabel}</span>
                  <span className="material-symbols-outlined text-[17px]">arrow_forward</span>
                </button>
              </div>
            )}

            {inspectorTab === 'timeline' && (
              <div className="mt-4 space-y-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!historyNote.trim()) return;
                    addProjectTimelineEntry(selectedProject.id, historyNote);
                    setHistoryNote('');
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={historyNote}
                    onChange={(e) => setHistoryNote(e.target.value)}
                    placeholder="Log milestone or note…"
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-light-outline-variant text-[12px]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-light-primary text-light-on-primary text-[12px] font-medium"
                  >
                    Add
                  </button>
                </form>
                {selectedProject.timeline.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-start gap-2.5 p-2.5 rounded-lg bg-light-surface-container-low"
                  >
                    <span
                      className={`material-symbols-outlined text-[17px] mt-0.5 shrink-0 ${
                        ev.tone === 'success'
                          ? 'text-success'
                          : ev.tone === 'warning'
                            ? 'text-warning'
                            : 'text-info'
                      }`}
                    >
                      {ev.tone === 'success'
                        ? 'check_circle'
                        : ev.tone === 'warning'
                          ? 'warning'
                          : 'info'}
                    </span>
                    <div>
                      <div className="text-[12.5px] font-medium text-light-on-surface">
                        {ev.text}
                      </div>
                      <div className="text-[11px] text-light-on-surface-variant mt-0.5">
                        {ev.meta}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {inspectorTab === 'settings' && (
              <div className="mt-4 space-y-4 text-[13px]">
                <div>
                  <div className="flex justify-between text-[12px] font-semibold mb-1">
                    <span>Project Progress</span>
                    <span className="font-mono text-light-primary tabular-nums">
                      {selectedProject.progress}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={selectedProject.progress}
                    onChange={(e) =>
                      updateProject(selectedProject.id, { progress: Number(e.target.value) })
                    }
                    className="w-full accent-light-primary"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
                    Workspace / Client Brand
                  </label>
                  <select
                    value={selectedProject.workspaceClient}
                    onChange={(e) => {
                      updateProject(selectedProject.id, { workspaceClient: e.target.value });
                      pushToast('Project client assignment updated', 'success');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[12.5px]"
                  >
                    <option>Business Workspace (Internal)</option>
                    <option>Personal Workspace</option>
                    <option>Agency — Acme Hardware</option>
                    <option>Agency — Veloce Mobility</option>
                    <option>Agency — Lumen Skincare</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-light-on-surface mb-1">
                    Workflow Status
                  </label>
                  <select
                    value={selectedProject.status}
                    onChange={(e) => {
                      updateProject(selectedProject.id, {
                        status: e.target.value as ProjectStatus,
                      });
                      pushToast(`Status set to ${e.target.value}`, 'success');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[12.5px]"
                  >
                    {STATUS_FILTERS.filter((s) => s !== 'All').map((st) => (
                      <option key={st}>{st}</option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-light-surface-container-low cursor-pointer">
                  <div>
                    <div className="text-[12.5px] font-semibold text-light-on-surface">
                      Require Human Sign-Off
                    </div>
                    <div className="text-[11px] text-light-on-surface-variant">
                      Block auto-publish until approved in QA
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={selectedProject.requireHumanSignOff}
                    onChange={(e) => {
                      updateProject(selectedProject.id, {
                        requireHumanSignOff: e.target.checked,
                      });
                      pushToast('Human authorization rule updated', 'info');
                    }}
                    className="h-4 w-4 accent-light-primary"
                  />
                </label>

                {projects.length > 1 && (
                  <button
                    type="button"
                    onClick={() => deleteProject(selectedProject.id)}
                    className="w-full py-2 rounded-lg border border-light-error/40 text-light-error hover:bg-light-error-container/30 text-[12.5px] font-medium"
                  >
                    Remove Project
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
      )}
    </div>
  );
};
