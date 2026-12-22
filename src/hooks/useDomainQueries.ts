import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ApiAssetRecord,
  type ApiProjectRecord,
  type ApiScriptScene,
  domainApiService,
} from '../services/domainApiService';

export const queryKeys = {
  workspaces: ['workspaces'] as const,
  projects: (wsId: string) => ['projects', wsId] as const,
  research: (wsId: string) => ['research', wsId] as const,
  strategy: (wsId: string) => ['strategy', wsId] as const,
  scripts: (wsId: string, projectId: string) => ['scripts', wsId, projectId] as const,
  assets: (wsId: string) => ['assets', wsId] as const,
  approval: (wsId: string, projectId: string) => ['approval', wsId, projectId] as const,
  members: (wsId: string) => ['members', wsId] as const,
};

export function useProjectsQuery(workspaceId: string | null) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.projects(workspaceId) : ['projects', 'none'],
    queryFn: () => domainApiService.listProjects(workspaceId!),
    enabled: Boolean(workspaceId),
  });
}

export function useCreateProjectMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof domainApiService.createProject>[1]) =>
      domainApiService.createProject(workspaceId!, input),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.projects(workspaceId) });
    },
  });
}

export function useUpdateProjectMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      projectId,
      patch,
    }: {
      projectId: string;
      patch: { title?: string; status?: ApiProjectRecord['status']; progress?: number; brief?: string };
    }) => domainApiService.updateProject(workspaceId!, projectId, patch),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.projects(workspaceId) });
    },
  });
}

export function useDeleteProjectMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => domainApiService.deleteProject(workspaceId!, projectId),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.projects(workspaceId) });
    },
  });
}

export function useResearchFindingsQuery(workspaceId: string | null) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.research(workspaceId) : ['research', 'none'],
    queryFn: () => domainApiService.listResearchFindings(workspaceId!),
    enabled: Boolean(workspaceId),
  });
}

export function useCreateResearchFindingMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof domainApiService.createResearchFinding>[1]) =>
      domainApiService.createResearchFinding(workspaceId!, input),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.research(workspaceId) });
    },
  });
}

export function useToggleSaveFindingMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ findingId, saved }: { findingId: string; saved: boolean }) =>
      domainApiService.updateResearchFinding(workspaceId!, findingId, { saved }),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.research(workspaceId) });
    },
  });
}

export function useConvertFindingMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (findingId: string) =>
      domainApiService.convertFindingToStrategy(workspaceId!, findingId),
    onSuccess: () => {
      if (workspaceId) {
        void qc.invalidateQueries({ queryKey: queryKeys.research(workspaceId) });
        void qc.invalidateQueries({ queryKey: queryKeys.strategy(workspaceId) });
      }
    },
  });
}

export function useStrategySlotsQuery(workspaceId: string | null) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.strategy(workspaceId) : ['strategy', 'none'],
    queryFn: () => domainApiService.listStrategySlots(workspaceId!),
    enabled: Boolean(workspaceId),
  });
}

export function useCreateStrategySlotMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof domainApiService.createStrategySlot>[1]) =>
      domainApiService.createStrategySlot(workspaceId!, input),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.strategy(workspaceId) });
    },
  });
}

export function useUpdateStrategySlotMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slotId, patch }: { slotId: string; patch: Record<string, unknown> }) =>
      domainApiService.updateStrategySlot(workspaceId!, slotId, patch),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.strategy(workspaceId) });
    },
  });
}

export function useDeleteStrategySlotMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (slotId: string) => domainApiService.deleteStrategySlot(workspaceId!, slotId),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.strategy(workspaceId) });
    },
  });
}

export function useScriptScenesQuery(workspaceId: string | null, projectId: string | null) {
  return useQuery({
    queryKey:
      workspaceId && projectId ? queryKeys.scripts(workspaceId, projectId) : ['scripts', 'none'],
    queryFn: () => domainApiService.listScriptScenes(workspaceId!, projectId!),
    enabled: Boolean(workspaceId && projectId),
  });
}

export function useCreateScriptSceneMutation(workspaceId: string | null, projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof domainApiService.createScriptScene>[2]) =>
      domainApiService.createScriptScene(workspaceId!, projectId!, input),
    onSuccess: () => {
      if (workspaceId && projectId) {
        void qc.invalidateQueries({ queryKey: queryKeys.scripts(workspaceId, projectId) });
      }
    },
  });
}

export function useUpdateScriptSceneMutation(workspaceId: string | null, projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sceneId, patch }: { sceneId: string; patch: Partial<ApiScriptScene> }) =>
      domainApiService.updateScriptScene(workspaceId!, projectId!, sceneId, patch),
    onSuccess: () => {
      if (workspaceId && projectId) {
        void qc.invalidateQueries({ queryKey: queryKeys.scripts(workspaceId, projectId) });
      }
    },
  });
}

export function useDeleteScriptSceneMutation(workspaceId: string | null, projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sceneId: string) =>
      domainApiService.deleteScriptScene(workspaceId!, projectId!, sceneId),
    onSuccess: () => {
      if (workspaceId && projectId) {
        void qc.invalidateQueries({ queryKey: queryKeys.scripts(workspaceId, projectId) });
      }
    },
  });
}

export function useAssetsQuery(workspaceId: string | null) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.assets(workspaceId) : ['assets', 'none'],
    queryFn: () => domainApiService.listAssets(workspaceId!),
    enabled: Boolean(workspaceId),
  });
}

export function useCreateAssetMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      category: ApiAssetRecord['category'];
      folderName?: string;
    }) => domainApiService.createAsset(workspaceId!, input),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.assets(workspaceId) });
    },
  });
}

export function useDeleteAssetMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (assetId: string) => domainApiService.deleteAsset(workspaceId!, assetId),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.assets(workspaceId) });
    },
  });
}

export function useProjectApprovalQuery(workspaceId: string | null, projectId: string | null) {
  return useQuery({
    queryKey:
      workspaceId && projectId
        ? queryKeys.approval(workspaceId, projectId)
        : ['approval', 'none'],
    queryFn: () => domainApiService.getProjectApproval(workspaceId!, projectId!),
    enabled: Boolean(workspaceId && projectId),
  });
}

export function useAddReviewCommentMutation(workspaceId: string | null, projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { timecode: string; body: string }) =>
      domainApiService.addReviewComment(workspaceId!, projectId!, input),
    onSuccess: () => {
      if (workspaceId && projectId) {
        void qc.invalidateQueries({ queryKey: queryKeys.approval(workspaceId, projectId) });
      }
    },
  });
}

export function useApprovalDecisionMutation(workspaceId: string | null, projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      status: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';
      decisionNote?: string;
    }) => domainApiService.submitApprovalDecision(workspaceId!, projectId!, input),
    onSuccess: () => {
      if (workspaceId && projectId) {
        void qc.invalidateQueries({ queryKey: queryKeys.approval(workspaceId, projectId) });
        void qc.invalidateQueries({ queryKey: queryKeys.projects(workspaceId) });
      }
    },
  });
}

export function useWorkspaceMembersQuery(workspaceId: string | null) {
  return useQuery({
    queryKey: workspaceId ? queryKeys.members(workspaceId) : ['members', 'none'],
    queryFn: () => domainApiService.listMembers(workspaceId!),
    enabled: Boolean(workspaceId),
  });
}

export function useInviteMemberMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; roleKey: string; scopedClientLabel?: string }) =>
      domainApiService.inviteMember(workspaceId!, input),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.members(workspaceId) });
    },
  });
}

export function useUpdateMemberRoleMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ memberId, roleKey }: { memberId: string; roleKey: string }) =>
      domainApiService.updateMemberRole(workspaceId!, memberId, { roleKey }),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.members(workspaceId) });
    },
  });
}

export function useRemoveMemberMutation(workspaceId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) => domainApiService.removeMember(workspaceId!, memberId),
    onSuccess: () => {
      if (workspaceId) void qc.invalidateQueries({ queryKey: queryKeys.members(workspaceId) });
    },
  });
}
