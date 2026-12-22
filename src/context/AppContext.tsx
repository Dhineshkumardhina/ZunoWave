import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ActivityFeedItem,
  AgentStatus,
  AssetFolder,
  AssetItem,
  AuthSession,
  ClientBrand,
  InvoiceRecord,
  PlanId,
  Project,
  ProjectStatus,
  QACheck,
  ResearchChatMessage,
  ResearchFinding,
  ReviewComment,
  RouteId,
  ScheduledPost,
  ScriptScene,
  SocialChannel,
  StrategyCalendarItem,
  TeamMember,
  ToastMessage,
  WorkspaceId,
  WorkspaceRole,
  WorkspaceSettings,
} from '../types';
import {
  IMAGES,
  INITIAL_ACTIVITY_FEED,
  INITIAL_AGENTS,
  INITIAL_ASSET_FOLDERS,
  INITIAL_ASSETS,
  INITIAL_CLIENT_BRANDS,
  INITIAL_INVOICES,
  INITIAL_PROJECTS,
  INITIAL_QA_CHECKS,
  INITIAL_RESEARCH_CHAT,
  INITIAL_RESEARCH_FINDINGS,
  INITIAL_REVIEW_COMMENTS,
  INITIAL_SCHEDULED_POSTS,
  INITIAL_SCRIPT_SCENES,
  INITIAL_SETTINGS,
  INITIAL_SOCIAL_CHANNELS,
  INITIAL_STRATEGY_CALENDAR,
  INITIAL_TEAM_MEMBERS,
} from '../data/seedData';
import { useRouter } from '../hooks/useRouter';
import { authService } from '../services/authService';
import { type ApiWorkspaceSummary, domainApiService } from '../services/domainApiService';
import { workspaceService } from '../services/workspaceService';
import { getInitials } from '../utils/formatters';

export type ReviewStatus = 'pending' | 'approved' | 'changes_requested' | 'rejected';

interface PersistedState {
  authSession: AuthSession;
  workspaceId: WorkspaceId;
  activeWorkspaceUuid: string | null;
  activeRole: WorkspaceRole;
  customWorkspaceMeta: Partial<Record<WorkspaceId, { name: string; goal?: string }>>;
  selectedProjectId: string;
  projects: Project[];
  agents: AgentStatus[];
  activityFeed: ActivityFeedItem[];
  researchFindings: ResearchFinding[];
  researchChat: ResearchChatMessage[];
  strategyCalendar: StrategyCalendarItem[];
  scriptScenes: ScriptScene[];
  scriptVersion: string;
  assetFolders: AssetFolder[];
  assets: AssetItem[];
  qaChecks: QACheck[];
  reviewComments: ReviewComment[];
  reviewStatus: ReviewStatus;
  socialChannels: SocialChannel[];
  scheduledPosts: ScheduledPost[];
  teamMembers: TeamMember[];
  clientBrands: ClientBrand[];
  activePlan: PlanId;
  invoices: InvoiceRecord[];
  extraCredits: number;
  settings: WorkspaceSettings;
}

const DEFAULT_PERSISTED: PersistedState = {
  authSession: {
    authenticated: false,
    email: '',
    name: '',
    emailVerified: false,
    mode: 'unauthenticated',
    signedInAt: '',
  },
  workspaceId: 'business',
  activeWorkspaceUuid: null,
  activeRole: 'Owner',
  customWorkspaceMeta: {},
  selectedProjectId: INITIAL_PROJECTS[0].id,
  projects: INITIAL_PROJECTS,
  agents: INITIAL_AGENTS,
  activityFeed: INITIAL_ACTIVITY_FEED,
  researchFindings: INITIAL_RESEARCH_FINDINGS,
  researchChat: INITIAL_RESEARCH_CHAT,
  strategyCalendar: INITIAL_STRATEGY_CALENDAR,
  scriptScenes: INITIAL_SCRIPT_SCENES,
  scriptVersion: 'v2.4 Saved',
  assetFolders: INITIAL_ASSET_FOLDERS,
  assets: INITIAL_ASSETS,
  qaChecks: INITIAL_QA_CHECKS,
  reviewComments: INITIAL_REVIEW_COMMENTS,
  reviewStatus: 'pending',
  socialChannels: INITIAL_SOCIAL_CHANNELS,
  scheduledPosts: INITIAL_SCHEDULED_POSTS,
  teamMembers: INITIAL_TEAM_MEMBERS,
  clientBrands: INITIAL_CLIENT_BRANDS,
  activePlan: 'business',
  invoices: INITIAL_INVOICES,
  extraCredits: 0,
  settings: INITIAL_SETTINGS,
};

function loadInitialState(): PersistedState {
  return workspaceService.load<PersistedState>(DEFAULT_PERSISTED, (parsed, base) => ({
    ...base,
    ...parsed,
    // Always keep external social integration status honest (do not resurrect legacy 'Connected' mocks)
    socialChannels: base.socialChannels,
    // Never trust localStorage for authentication state; hydrate from Better Auth HttpOnly cookie
    authSession: base.authSession,
    settings: {
      ...base.settings,
      ...(parsed.settings ?? {}),
    },
  }));
}

export interface CreateProjectInput {
  title: string;
  format: string;
  platform: string;
  ratio: string;
  language: string;
  audience: string;
  objective: string;
  brief: string;
  openAfter?: boolean;
}

interface AppContextValue extends PersistedState {
  route: RouteId;
  currentPath: string;
  authLoading: boolean;
  backendWorkspaces: ApiWorkspaceSummary[];
  workspacesLoading: boolean;
  refreshWorkspaces: () => Promise<ApiWorkspaceSummary[]>;
  switchBackendWorkspace: (id: string) => Promise<void>;
  createBackendWorkspace: (input: {
    name: string;
    type: 'PERSONAL' | 'BUSINESS' | 'AGENCY';
    goal?: string;
  }) => Promise<ApiWorkspaceSummary | null>;
  setRoute: (route: RouteId) => void;
  signInLocal: (
    name: string,
    email: string,
    workspaceId: WorkspaceId,
    meta?: { id?: string; emailVerified?: boolean }
  ) => void;
  signOutLocal: () => void;
  selectedProject: Project;
  setSelectedProjectId: (id: string) => void;
  setWorkspaceId: (id: WorkspaceId) => void;
  setActiveRole: (role: WorkspaceRole) => void;
  updateWorkspaceDetails: (id: WorkspaceId, name: string, goal?: string) => void;
  createProjectModalOpen: boolean;
  setCreateProjectModalOpen: (open: boolean) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  toasts: ToastMessage[];
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;
  createProject: (input: CreateProjectInput) => Project;
  updateProject: (id: string, patch: Partial<Project>) => void;
  deleteProject: (id: string) => void;
  addProjectTimelineEntry: (id: string, text: string) => void;
  addActivity: (item: Omit<ActivityFeedItem, 'id'>) => void;
  toggleAgentEnabled: (id: string) => void;
  triggerAgentRun: (id: string) => void;
  addResearchFindings: (items: ResearchFinding[]) => void;
  toggleSaveResearchFinding: (id: string) => void;
  convertFindingToStrategy: (id: string) => void;
  addResearchChatMessage: (role: 'agent' | 'user', text: string, source?: 'seed' | 'gemini' | 'mock') => void;
  addStrategyCalendarItem: (item: Omit<StrategyCalendarItem, 'id'>) => void;
  updateStrategyCalendarItem: (id: string, patch: Partial<StrategyCalendarItem>) => void;
  deleteStrategyCalendarItem: (id: string) => void;
  updateScriptScene: (id: string, patch: Partial<ScriptScene>) => void;
  addScriptScene: () => void;
  deleteScriptScene: (id: string) => void;
  saveScriptVersion: () => void;
  replaceScriptScenes: (scenes: ScriptScene[], versionLabel: string) => void;
  addAsset: (asset: Omit<AssetItem, 'id'>) => void;
  autoFixQaCheck: (id: string) => void;
  addReviewComment: (text: string, timestamp?: string) => void;
  setReviewDecision: (status: ReviewStatus) => void;
  addScheduledPost: (post: Omit<ScheduledPost, 'id'>) => void;
  deleteScheduledPost: (id: string) => void;
  inviteMember: (name: string, email: string, role: string, authority: string) => void;
  updateTeamMemberRole: (id: string, role: string, authority: string) => void;
  setActivePlan: (plan: PlanId) => void;
  addCreditPack: () => void;
  updateSettings: (patch: Partial<WorkspaceSettings>) => void;
  pendingApprovalCount: number;
  resetDemoState: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<PersistedState>(() => loadInitialState());
  const [authLoading, setAuthLoading] = useState(true);
  const [backendWorkspaces, setBackendWorkspaces] = useState<ApiWorkspaceSummary[]>([]);
  const [workspacesLoading, setWorkspacesLoading] = useState(false);
  const { route, navigate, path: currentPath } = useRouter();
  const [createProjectModalOpen, setCreateProjectModalOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const refreshWorkspaces = useCallback(async (): Promise<ApiWorkspaceSummary[]> => {
    setWorkspacesLoading(true);
    try {
      const { workspaces } = await domainApiService.listWorkspaces();
      setBackendWorkspaces(workspaces);
      if (workspaces.length > 0) {
        setState((prev) => {
          const matched =
            workspaces.find((w) => w.id === prev.activeWorkspaceUuid) ?? workspaces[0];
          const wsType = matched.type.toLowerCase() as WorkspaceId;
          return {
            ...prev,
            activeWorkspaceUuid: matched.id,
            workspaceId: wsType,
            settings: {
              ...prev.settings,
              workspaceName: matched.name,
            },
          };
        });
      }
      return workspaces;
    } catch {
      return [];
    } finally {
      setWorkspacesLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    authService
      .getSession()
      .then(async (snap) => {
        if (!active) return;
        if (snap.authenticated && snap.user) {
          setState((prev) => ({
            ...prev,
            authSession: {
              authenticated: true,
              id: snap.user!.id,
              name: snap.user!.name,
              email: snap.user!.email,
              emailVerified: snap.user!.emailVerified,
              mode: 'better-auth',
              signedInAt: new Date().toISOString(),
            },
            settings: {
              ...prev.settings,
              fullName: snap.user!.name,
            },
          }));
          await refreshWorkspaces();
        } else {
          setBackendWorkspaces([]);
          setState((prev) => ({
            ...prev,
            activeWorkspaceUuid: null,
            authSession: DEFAULT_PERSISTED.authSession,
          }));
        }
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshWorkspaces]);

  // Persist ONLY harmless UI preferences in localStorage (never auth tokens or migrated domain records)
  useEffect(() => {
    workspaceService.save({
      workspaceId: state.workspaceId,
      activeWorkspaceUuid: state.activeWorkspaceUuid,
      activeRole: state.activeRole,
      customWorkspaceMeta: state.customWorkspaceMeta,
      selectedProjectId: state.selectedProjectId,
      settings: state.settings,
    });
  }, [
    state.workspaceId,
    state.activeWorkspaceUuid,
    state.activeRole,
    state.customWorkspaceMeta,
    state.selectedProjectId,
    state.settings,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setCommandPaletteOpen(false);
        setCreateProjectModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info') => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 4200);
    },
    [dismissToast]
  );

  const setRoute = useCallback(
    (next: RouteId) => {
      navigate(next);
    },
    [navigate]
  );

  const setWorkspaceId = useCallback(
    (workspaceId: WorkspaceId) => {
      const customName = state.customWorkspaceMeta[workspaceId]?.name;
      const label =
        customName ||
        (workspaceId === 'personal'
          ? 'Personal Workspace'
          : workspaceId === 'agency'
            ? 'Agency Workspace'
            : 'Business Workspace');
      setState((prev) => ({
        ...prev,
        workspaceId,
        settings: {
          ...prev.settings,
          workspaceName: label,
        },
      }));
      pushToast(`Switched to ${label}`, 'info');
    },
    [pushToast, state.customWorkspaceMeta]
  );

  const setActiveRole = useCallback(
    (activeRole: WorkspaceRole) => {
      setState((prev) => ({ ...prev, activeRole }));
      pushToast(`UI visibility preview set to ${activeRole} (frontend only)`, 'info');
    },
    [pushToast]
  );

  const updateWorkspaceDetails = useCallback(
    (id: WorkspaceId, name: string, goal?: string) => {
      setState((prev) => ({
        ...prev,
        customWorkspaceMeta: {
          ...prev.customWorkspaceMeta,
          [id]: { name: name.trim(), goal },
        },
        settings:
          prev.workspaceId === id
            ? { ...prev.settings, workspaceName: name.trim() }
            : prev.settings,
      }));
      pushToast(`Saved workspace "${name.trim()}"`, 'success');
    },
    [pushToast]
  );

  const signInLocal = useCallback(
    (
      name: string,
      email: string,
      workspaceId: WorkspaceId,
      meta?: { id?: string; emailVerified?: boolean }
    ) => {
      const cleanName = name.trim() || 'Creator';
      const cleanEmail = email.trim();
      const wsName =
        workspaceId === 'personal'
          ? 'Personal Workspace'
          : workspaceId === 'agency'
            ? 'Agency Workspace'
            : 'Business Workspace';
      setState((prev) => ({
        ...prev,
        workspaceId,
        authSession: {
          authenticated: true,
          id: meta?.id,
          name: cleanName,
          email: cleanEmail,
          emailVerified: meta?.emailVerified ?? false,
          mode: 'better-auth',
          signedInAt: new Date().toISOString(),
        },
        settings: {
          ...prev.settings,
          fullName: cleanName,
          workspaceName: wsName,
        },
      }));
      navigate('overview');
      pushToast(`Signed in to ${wsName}`, 'success');
    },
    [navigate, pushToast]
  );

  const switchBackendWorkspace = useCallback(
    async (id: string): Promise<void> => {
      try {
        await domainApiService.switchWorkspace(id);
        const found = backendWorkspaces.find((w) => w.id === id);
        setState((prev) => ({
          ...prev,
          activeWorkspaceUuid: id,
          workspaceId: found ? (found.type.toLowerCase() as WorkspaceId) : prev.workspaceId,
          settings: found
            ? { ...prev.settings, workspaceName: found.name }
            : prev.settings,
        }));
        pushToast(`Switched to ${found?.name ?? 'workspace'}`, 'info');
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Unable to switch workspace.',
          'error'
        );
      }
    },
    [backendWorkspaces, pushToast]
  );

  const createBackendWorkspace = useCallback(
    async (input: {
      name: string;
      type: 'PERSONAL' | 'BUSINESS' | 'AGENCY';
      goal?: string;
    }): Promise<ApiWorkspaceSummary | null> => {
      const baseSlug = input.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'workspace';
      const slug = `${baseSlug}-${Date.now().toString(36)}`;
      try {
        const { workspace } = await domainApiService.createWorkspace({
          name: input.name.trim(),
          slug,
          type: input.type,
          goal: input.goal?.trim() || undefined,
        });
        await refreshWorkspaces();
        setState((prev) => ({
          ...prev,
          activeWorkspaceUuid: workspace.id,
          workspaceId: workspace.type.toLowerCase() as WorkspaceId,
          settings: { ...prev.settings, workspaceName: workspace.name },
        }));
        pushToast(`Created workspace "${workspace.name}"`, 'success');
        return workspace;
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Failed to create workspace.',
          'error'
        );
        return null;
      }
    },
    [pushToast, refreshWorkspaces]
  );

  const signOutLocal = useCallback(() => {
    void authService.signOut();
    setBackendWorkspaces([]);
    setState((prev) => ({
      ...prev,
      activeWorkspaceUuid: null,
      authSession: DEFAULT_PERSISTED.authSession,
    }));
    navigate('auth');
    pushToast('Signed out securely', 'info');
  }, [navigate, pushToast]);

  const setSelectedProjectId = useCallback((id: string) => {
    setState((prev) => ({ ...prev, selectedProjectId: id }));
  }, []);

  const addActivity = useCallback((item: Omit<ActivityFeedItem, 'id'>) => {
    const entry: ActivityFeedItem = {
      ...item,
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    };
    setState((prev) => ({
      ...prev,
      activityFeed: [entry, ...prev.activityFeed].slice(0, 10),
    }));
  }, []);

  const createProject = useCallback(
    (input: CreateProjectInput): Project => {
      const thumbs = [
        IMAGES.thumbProductLaunch,
        IMAGES.thumbAiDocumentary,
        IMAGES.thumbPodcastSeries,
        IMAGES.thumbBrandCampaign,
      ];
      const newProject: Project = {
        id: `proj-${Date.now()}`,
        title: input.title.trim() || 'Untitled Production',
        format: input.format,
        category: input.format,
        language: input.language,
        platform: input.platform,
        ratio: input.ratio,
        status: 'Planning',
        dashboardBucket: 'production',
        stageLabel: 'Research',
        progress: 12,
        updatedAt: 'Just now',
        thumbnail: thumbs[state.projects.length % thumbs.length],
        actionLabel: 'Open Research',
        actionRoute: 'research',
        audience: input.audience || 'Marketing Leads',
        objective: input.objective || 'Organic Reach',
        brief: input.brief || 'Production initialized inside ZunoWave.',
        workspaceClient: state.settings.workspaceName,
        requireHumanSignOff: state.settings.requireHumanApproval,
        timeline: [
          {
            id: `tl-${Date.now()}`,
            text: `Project created by ${state.settings.fullName}`,
            meta: 'Just now • Ready for Research Agent',
            tone: 'info',
          },
        ],
      };

      setState((prev) => ({
        ...prev,
        projects: [newProject, ...prev.projects],
        selectedProjectId: newProject.id,
        activityFeed: [
          {
            id: `act-${Date.now()}`,
            icon: 'add_circle',
            tone: 'info' as const,
            title: 'initialized in Planning',
            highlight: newProject.title,
            meta: `${prev.settings.fullName} • Just now`,
            actionLabel: 'Open',
            actionRoute: 'projects' as RouteId,
          },
          ...prev.activityFeed,
        ].slice(0, 10),
      }));

      pushToast(`Created "${newProject.title}"`, 'success');
      if (input.openAfter) {
        navigate('projects');
      }
      return newProject;
    },
    [
      navigate,
      pushToast,
      state.projects.length,
      state.settings.fullName,
      state.settings.requireHumanApproval,
      state.settings.workspaceName,
    ]
  );

  const updateProject = useCallback((id: string, patch: Partial<Project>) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === id ? { ...p, ...patch, updatedAt: 'Just now' } : p
      ),
    }));
  }, []);

  const deleteProject = useCallback(
    (id: string) => {
      setState((prev) => {
        const remaining = prev.projects.filter((p) => p.id !== id);
        if (remaining.length === 0) return prev;
        return {
          ...prev,
          projects: remaining,
          selectedProjectId:
            prev.selectedProjectId === id ? remaining[0].id : prev.selectedProjectId,
        };
      });
      pushToast('Project removed from local workspace', 'info');
    },
    [pushToast]
  );

  const addProjectTimelineEntry = useCallback(
    (id: string, text: string) => {
      if (!text.trim()) return;
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === id
            ? {
                ...p,
                updatedAt: 'Just now',
                timeline: [
                  {
                    id: `tl-${Date.now()}`,
                    text: text.trim(),
                    meta: `Just now • ${prev.settings.fullName}`,
                    tone: 'info',
                  },
                  ...p.timeline,
                ],
              }
            : p
        ),
      }));
      pushToast('History note added to project', 'success');
    },
    [pushToast]
  );

  const toggleAgentEnabled = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === id
          ? {
              ...a,
              enabled: !a.enabled,
              status: !a.enabled ? 'Working' : 'Idle',
            }
          : a
      ),
    }));
  }, []);

  const triggerAgentRun = useCallback(
    (id: string) => {
      const target = state.agents.find((a) => a.id === id);
      if (!target) return;
      setState((prev) => ({
        ...prev,
        agents: prev.agents.map((a) =>
          a.id === id
            ? {
                ...a,
                enabled: true,
                status: 'Working',
                currentTask: `Running fresh pass in ${a.workspace}`,
              }
            : a
        ),
      }));
      pushToast(`${target.name} marked Working (frontend simulation)`, 'success');
    },
    [pushToast, state.agents]
  );

  const addResearchFindings = useCallback((items: ResearchFinding[]) => {
    setState((prev) => ({
      ...prev,
      researchFindings: [...items, ...prev.researchFindings],
    }));
  }, []);

  const toggleSaveResearchFinding = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        researchFindings: prev.researchFindings.map((f) =>
          f.id === id ? { ...f, saved: !f.saved } : f
        ),
      }));
      pushToast('Updated saved research list', 'info');
    },
    [pushToast]
  );

  const convertFindingToStrategy = useCallback(
    (id: string) => {
      const found = state.researchFindings.find((f) => f.id === id);
      if (!found) return;
      setState((prev) => ({
        ...prev,
        researchFindings: prev.researchFindings.map((f) =>
          f.id === id ? { ...f, converted: true } : f
        ),
        strategyCalendar: [
          {
            id: `cal-${Date.now()}`,
            date: 'Dec 29',
            platform: 'YouTube',
            title: found.topic,
            audience: found.audience || 'Marketing Leads',
            pillar: 'Autonomous Ops Education',
          },
          ...prev.strategyCalendar,
        ],
      }));
      pushToast(`Converted "${found.topic}" to Strategy Calendar`, 'success');
    },
    [pushToast, state.researchFindings]
  );

  const addResearchChatMessage = useCallback(
    (role: 'agent' | 'user', text: string, source?: 'seed' | 'gemini' | 'mock') => {
      const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setState((prev) => ({
        ...prev,
        researchChat: [
          ...prev.researchChat,
          {
            id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            role,
            text,
            timestamp,
            source,
          },
        ],
      }));
    },
    []
  );

  const addStrategyCalendarItem = useCallback(
    (item: Omit<StrategyCalendarItem, 'id'>) => {
      setState((prev) => ({
        ...prev,
        strategyCalendar: [...prev.strategyCalendar, { ...item, id: `cal-${Date.now()}` }],
      }));
      pushToast(`Planned "${item.title}" for ${item.date}`, 'success');
    },
    [pushToast]
  );

  const updateStrategyCalendarItem = useCallback(
    (id: string, patch: Partial<StrategyCalendarItem>) => {
      setState((prev) => ({
        ...prev,
        strategyCalendar: prev.strategyCalendar.map((item) =>
          item.id === id ? { ...item, ...patch } : item
        ),
      }));
      pushToast('Strategy slot updated', 'success');
    },
    [pushToast]
  );

  const deleteStrategyCalendarItem = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        strategyCalendar: prev.strategyCalendar.filter((item) => item.id !== id),
      }));
      pushToast('Strategy slot removed', 'info');
    },
    [pushToast]
  );

  const updateScriptScene = useCallback((id: string, patch: Partial<ScriptScene>) => {
    setState((prev) => ({
      ...prev,
      scriptVersion: 'Unsaved edits',
      scriptScenes: prev.scriptScenes.map((sc) => (sc.id === id ? { ...sc, ...patch } : sc)),
    }));
  }, []);

  const addScriptScene = useCallback(() => {
    setState((prev) => {
      const nextNum = prev.scriptScenes.length + 1;
      const newScene: ScriptScene = {
        id: `sc-${Date.now()}`,
        indexLabel: `SCENE ${String(nextNum).padStart(2, '0')}`,
        timeRange: '01:05–01:30',
        title: 'New Scene',
        visualDirection: 'Describe camera framing, screen capture, or B-roll cues.',
        narration: '"Draft narration for this scene."',
        dialogue: 'Host: Add optional spoken dialogue here.',
      };
      return {
        ...prev,
        scriptVersion: 'Unsaved edits',
        scriptScenes: [...prev.scriptScenes, newScene],
      };
    });
    pushToast('Added new script scene', 'info');
  }, [pushToast]);

  const deleteScriptScene = useCallback(
    (id: string) => {
      setState((prev) => {
        if (prev.scriptScenes.length <= 1) return prev;
        return {
          ...prev,
          scriptVersion: 'Unsaved edits',
          scriptScenes: prev.scriptScenes.filter((sc) => sc.id !== id),
        };
      });
      pushToast('Scene deleted', 'info');
    },
    [pushToast]
  );

  const saveScriptVersion = useCallback(() => {
    setState((prev) => ({
      ...prev,
      scriptVersion: `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    }));
    pushToast('Script draft saved locally', 'success');
  }, [pushToast]);

  const replaceScriptScenes = useCallback((scenes: ScriptScene[], versionLabel: string) => {
    setState((prev) => ({
      ...prev,
      scriptScenes: scenes,
      scriptVersion: versionLabel,
    }));
  }, []);

  const addAsset = useCallback(
    (asset: Omit<AssetItem, 'id'>) => {
      setState((prev) => ({
        ...prev,
        assets: [{ ...asset, id: `ast-${Date.now()}` }, ...prev.assets],
        assetFolders: prev.assetFolders.map((f) =>
          f.id === asset.folderId ? { ...f, fileCount: f.fileCount + 1 } : f
        ),
      }));
      pushToast(`Added "${asset.name}" to local Asset Library`, 'success');
    },
    [pushToast]
  );

  const autoFixQaCheck = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        qaChecks: prev.qaChecks.map((c) =>
          c.id === id
            ? {
                ...c,
                status: 'Passed',
                detail: 'Subtitle drift auto-aligned (0ms offset verified)',
              }
            : c
        ),
        agents: prev.agents.map((a) =>
          a.id === 'agent-qa'
            ? {
                ...a,
                status: 'Completed',
                currentTask: 'All subtitle checks passed for Founders Ep. 12',
                progressLabel: '100% • Founders Ep. 12',
              }
            : a
        ),
      }));
      pushToast('Subtitle timing auto-fixed to 0ms drift', 'success');
    },
    [pushToast]
  );

  const addReviewComment = useCallback(
    (text: string, timestamp = '02:14') => {
      if (!text.trim()) return;
      setState((prev) => ({
        ...prev,
        reviewComments: [
          ...prev.reviewComments,
          {
            id: `cmt-${Date.now()}`,
            author: prev.settings.fullName,
            timestamp,
            text: text.trim(),
            tone: 'user',
          },
        ],
      }));
      pushToast('Comment added to review timeline', 'info');
    },
    [pushToast]
  );

  const setReviewDecision = useCallback(
    (status: ReviewStatus) => {
      const nextProjStatus: ProjectStatus =
        status === 'approved'
          ? 'Approved'
          : status === 'changes_requested'
            ? 'In Production'
            : status === 'rejected'
              ? 'Draft'
              : 'In Review';
      setState((prev) => ({
        ...prev,
        reviewStatus: status,
        projects: prev.projects.map((p) =>
          p.id === 'proj-podcast'
            ? {
                ...p,
                status: nextProjStatus,
                stageLabel:
                  status === 'approved'
                    ? 'Approved'
                    : status === 'rejected'
                      ? 'Rejected'
                      : 'Approval',
                progress: status === 'approved' ? 100 : status === 'rejected' ? 20 : p.progress,
              }
            : p
        ),
        activityFeed: [
          {
            id: `act-${Date.now()}`,
            icon:
              status === 'approved'
                ? 'verified'
                : status === 'rejected'
                  ? 'cancel'
                  : 'edit_note',
            tone:
              status === 'approved'
                ? ('success' as const)
                : ('warning' as const),
            title:
              status === 'approved'
                ? 'approved for draft queue'
                : status === 'rejected'
                  ? 'rejected in QA review'
                  : 'returned for revisions',
            highlight: 'Founders Uncut Ep. 12',
            meta: `${prev.settings.fullName} • Just now`,
            actionLabel: status === 'approved' ? 'Queue' : 'Review',
            actionRoute: status === 'approved' ? ('publishing' as RouteId) : ('approval' as RouteId),
          },
          ...prev.activityFeed,
        ].slice(0, 10),
      }));
      pushToast(
        status === 'approved'
          ? 'Approved locally — Publishing draft queue unlocked'
          : status === 'rejected'
            ? 'Item rejected — Publishing remains locked'
            : 'Revision request saved — Publishing remains locked',
        status === 'approved' ? 'success' : status === 'rejected' ? 'error' : 'warning'
      );
    },
    [pushToast]
  );

  const addScheduledPost = useCallback(
    (post: Omit<ScheduledPost, 'id'>) => {
      setState((prev) => ({
        ...prev,
        scheduledPosts: [{ ...post, id: `post-${Date.now()}` }, ...prev.scheduledPosts],
      }));
      pushToast(`Saved local draft plan for "${post.deliverable}" on ${post.channel}`, 'success');
    },
    [pushToast]
  );

  const deleteScheduledPost = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        scheduledPosts: prev.scheduledPosts.filter((p) => p.id !== id),
      }));
      pushToast('Draft removed from local queue', 'info');
    },
    [pushToast]
  );

  const inviteMember = useCallback(
    (name: string, email: string, role: string, authority: string) => {
      setState((prev) => ({
        ...prev,
        teamMembers: [
          ...prev.teamMembers,
          {
            id: `tm-${Date.now()}`,
            name: name.trim(),
            email: email.trim(),
            initials: getInitials(name),
            role,
            authority,
            status: 'Invited',
          },
        ],
      }));
      pushToast(`Recorded local invite for ${email}`, 'success');
    },
    [pushToast]
  );

  const updateTeamMemberRole = useCallback(
    (id: string, role: string, authority: string) => {
      setState((prev) => ({
        ...prev,
        teamMembers: prev.teamMembers.map((m) =>
          m.id === id ? { ...m, role, authority } : m
        ),
      }));
      pushToast(`Updated permissions to ${role}`, 'success');
    },
    [pushToast]
  );

  const setActivePlan = useCallback(
    (plan: PlanId) => {
      setState((prev) => ({ ...prev, activePlan: plan }));
      const label =
        plan === 'personal' ? 'Personal Creator' : plan === 'agency' ? 'Agency Scale' : 'Business Pro';
      pushToast(`Preview plan switched to ${label}`, 'success');
    },
    [pushToast]
  );

  const addCreditPack = useCallback(() => {
    setState((prev) => ({
      ...prev,
      extraCredits: prev.extraCredits + 10000,
      invoices: [
        {
          id: `INV-2026-${Math.floor(1300 + Math.random() * 600)}`,
          date: 'Dec 18, 2026',
          amount: '$49.00',
          status: 'Paid',
        },
        ...prev.invoices,
      ],
    }));
    pushToast('Added +10,000 simulated AI Credits to local workspace', 'success');
  }, [pushToast]);

  const updateSettings = useCallback((patch: Partial<WorkspaceSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const resetDemoState = useCallback(() => {
    workspaceService.clear();
    setState(DEFAULT_PERSISTED);
    navigate('overview');
    pushToast('Workspace reset to initial sample state', 'info');
  }, [navigate, pushToast]);

  const selectedProject = useMemo(
    () => state.projects.find((p) => p.id === state.selectedProjectId) ?? state.projects[0],
    [state.projects, state.selectedProjectId]
  );

  const pendingApprovalCount = useMemo(() => {
    const qaFlagged = state.qaChecks.filter((c) => c.status === 'Check').length;
    const inReview = state.projects.filter((p) => p.status === 'In Review').length;
    return Math.max(0, inReview + qaFlagged + (state.reviewStatus === 'pending' ? 1 : 0));
  }, [state.projects, state.qaChecks, state.reviewStatus]);

  const value: AppContextValue = {
    ...state,
    route,
    currentPath,
    authLoading,
    backendWorkspaces,
    workspacesLoading,
    refreshWorkspaces,
    switchBackendWorkspace,
    createBackendWorkspace,
    setRoute,
    signInLocal,
    signOutLocal,
    selectedProject,
    setSelectedProjectId,
    setWorkspaceId,
    setActiveRole,
    updateWorkspaceDetails,
    createProjectModalOpen,
    setCreateProjectModalOpen,
    commandPaletteOpen,
    setCommandPaletteOpen,
    toasts,
    pushToast,
    dismissToast,
    createProject,
    updateProject,
    deleteProject,
    addProjectTimelineEntry,
    addActivity,
    toggleAgentEnabled,
    triggerAgentRun,
    addResearchFindings,
    toggleSaveResearchFinding,
    convertFindingToStrategy,
    addResearchChatMessage,
    addStrategyCalendarItem,
    updateStrategyCalendarItem,
    deleteStrategyCalendarItem,
    updateScriptScene,
    addScriptScene,
    deleteScriptScene,
    saveScriptVersion,
    replaceScriptScenes,
    addAsset,
    autoFixQaCheck,
    addReviewComment,
    setReviewDecision,
    addScheduledPost,
    deleteScheduledPost,
    inviteMember,
    updateTeamMemberRole,
    setActivePlan,
    addCreditPack,
    updateSettings,
    pendingApprovalCount,
    resetDemoState,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
