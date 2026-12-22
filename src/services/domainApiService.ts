import { deleteJson, getJson, patchJson, postJson, putJson } from './apiClient';

export interface PaginationInfo {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface ApiWorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  type: 'PERSONAL' | 'BUSINESS' | 'AGENCY';
  goal?: string | null;
  ownerId?: string;
  roleKey: string;
  roleName?: string;
  permissions?: string[];
  scopedClientLabel?: string | null;
}

export interface ApiProjectRecord {
  id: string;
  workspaceId: string;
  createdByUserId: string;
  title: string;
  format: string;
  category: string;
  language: string;
  platform: string;
  ratio: string;
  status: 'DRAFT' | 'PLANNING' | 'IN_PRODUCTION' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED';
  stageLabel: string;
  progress: number;
  audience: string | null;
  objective: string | null;
  brief: string | null;
  clientLabel: string | null;
  requireHumanSignOff: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApiResearchFinding {
  id: string;
  workspaceId: string;
  topic: string;
  angle: string;
  trendScore: string;
  relevance: string;
  competition: 'Low' | 'Medium' | 'High';
  platform: string | null;
  audience: string | null;
  source: string;
  saved: boolean;
  converted: boolean;
  createdAt: string;
}

export interface ApiStrategySlot {
  id: string;
  workspaceId: string;
  scheduledDate: string;
  platform: string;
  title: string;
  audience: string;
  pillar: string | null;
  campaign: string | null;
  createdAt: string;
}

export interface ApiScriptScene {
  id: string;
  workspaceId: string;
  projectId: string;
  position: number;
  indexLabel: string;
  timeRange: string;
  title: string;
  visualDirection: string;
  narration: string;
  dialogue: string | null;
}

export interface ApiAssetRecord {
  id: string;
  workspaceId: string;
  name: string;
  category: 'VIDEOS' | 'IMAGES' | 'AUDIO' | 'THUMBNAILS' | 'BRAND_ASSETS';
  folderName: string;
  mimeType: string;
  byteSize: number;
  status: string;
  createdAt: string;
}

export interface ApiReviewComment {
  id: string;
  authorUserId: string;
  timecode: string;
  body: string;
  createdAt: string;
}

export interface ApiApprovalGate {
  id: string;
  workspaceId: string;
  projectId: string;
  status: 'PENDING' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';
  decidedById: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  comments: ApiReviewComment[];
}

export interface ApiWorkspaceMember {
  id: string;
  userId: string;
  email: string;
  name: string;
  roleKey: string;
  roleName: string;
  status: string;
  scopedClientLabel: string | null;
}

export const domainApiService = {
  // Workspaces
  listWorkspaces() {
    return getJson<{ workspaces: ApiWorkspaceSummary[] }>('/api/v1/workspaces');
  },

  createWorkspace(input: {
    name: string;
    slug: string;
    type: 'PERSONAL' | 'BUSINESS' | 'AGENCY';
    goal?: string;
  }) {
    return postJson<typeof input, { workspace: ApiWorkspaceSummary }>(
      '/api/v1/workspaces',
      input
    );
  },

  switchWorkspace(workspaceId: string) {
    return postJson<Record<string, never>, { activeWorkspaceId: string; roleKey: string }>(
      `/api/v1/workspaces/${workspaceId}/switch`,
      {}
    );
  },

  // Projects
  listProjects(
    workspaceId: string,
    params?: { status?: string; search?: string; limit?: number; offset?: number }
  ) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return getJson<{ projects: ApiProjectRecord[]; pagination: PaginationInfo }>(
      `/api/v1/workspaces/${workspaceId}/projects${query}`
    );
  },

  createProject(
    workspaceId: string,
    input: {
      title: string;
      format?: string;
      category?: string;
      language?: string;
      platform?: string;
      ratio?: string;
      brief?: string;
      clientLabel?: string;
    }
  ) {
    return postJson<typeof input, { project: ApiProjectRecord }>(
      `/api/v1/workspaces/${workspaceId}/projects`,
      input
    );
  },

  updateProject(
    workspaceId: string,
    projectId: string,
    patch: { title?: string; status?: ApiProjectRecord['status']; progress?: number; brief?: string }
  ) {
    return patchJson<typeof patch, { project: ApiProjectRecord }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}`,
      patch
    );
  },

  deleteProject(workspaceId: string, projectId: string) {
    return deleteJson<{ ok: boolean; deletedProjectId: string }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}`
    );
  },

  // Research
  listResearchFindings(workspaceId: string, savedOnly = false) {
    const query = savedOnly ? '?saved=true' : '';
    return getJson<{ findings: ApiResearchFinding[]; pagination: PaginationInfo }>(
      `/api/v1/workspaces/${workspaceId}/research/findings${query}`
    );
  },

  createResearchFinding(
    workspaceId: string,
    input: {
      topic: string;
      angle: string;
      trendScore?: string;
      relevance?: string;
      competition?: 'Low' | 'Medium' | 'High';
      platform?: string;
      audience?: string;
      source?: 'manual' | 'gemini';
    }
  ) {
    return postJson<typeof input, { finding: ApiResearchFinding }>(
      `/api/v1/workspaces/${workspaceId}/research/findings`,
      input
    );
  },

  updateResearchFinding(
    workspaceId: string,
    findingId: string,
    patch: { saved?: boolean; topic?: string; angle?: string }
  ) {
    return patchJson<typeof patch, { finding: ApiResearchFinding }>(
      `/api/v1/workspaces/${workspaceId}/research/findings/${findingId}`,
      patch
    );
  },

  convertFindingToStrategy(workspaceId: string, findingId: string) {
    return postJson<Record<string, never>, { finding: ApiResearchFinding; slot: ApiStrategySlot }>(
      `/api/v1/workspaces/${workspaceId}/research/findings/${findingId}/convert-to-strategy`,
      {}
    );
  },

  // Strategy
  listStrategySlots(workspaceId: string, platform?: string) {
    const query = platform && platform !== 'All' ? `?platform=${encodeURIComponent(platform)}` : '';
    return getJson<{ slots: ApiStrategySlot[]; pagination: PaginationInfo }>(
      `/api/v1/workspaces/${workspaceId}/strategy/slots${query}`
    );
  },

  createStrategySlot(
    workspaceId: string,
    input: {
      scheduledDate: string;
      platform: 'YouTube' | 'Reels' | 'LinkedIn' | 'TikTok';
      title: string;
      audience: string;
      pillar?: string;
      campaign?: string;
    }
  ) {
    return postJson<typeof input, { slot: ApiStrategySlot }>(
      `/api/v1/workspaces/${workspaceId}/strategy/slots`,
      input
    );
  },

  updateStrategySlot(workspaceId: string, slotId: string, patch: Record<string, unknown>) {
    return patchJson<Record<string, unknown>, { slot: ApiStrategySlot }>(
      `/api/v1/workspaces/${workspaceId}/strategy/slots/${slotId}`,
      patch
    );
  },

  deleteStrategySlot(workspaceId: string, slotId: string) {
    return deleteJson<{ ok: boolean; deletedSlotId: string }>(
      `/api/v1/workspaces/${workspaceId}/strategy/slots/${slotId}`
    );
  },

  // Scripts
  listScriptScenes(workspaceId: string, projectId: string) {
    return getJson<{ scenes: ApiScriptScene[] }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}/scripts/scenes`
    );
  },

  createScriptScene(
    workspaceId: string,
    projectId: string,
    input: {
      indexLabel?: string;
      timeRange?: string;
      title: string;
      visualDirection: string;
      narration: string;
      dialogue?: string;
    }
  ) {
    return postJson<typeof input, { scene: ApiScriptScene }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}/scripts/scenes`,
      input
    );
  },

  updateScriptScene(
    workspaceId: string,
    projectId: string,
    sceneId: string,
    patch: Partial<ApiScriptScene>
  ) {
    return patchJson<typeof patch, { scene: ApiScriptScene }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}/scripts/scenes/${sceneId}`,
      patch
    );
  },

  deleteScriptScene(workspaceId: string, projectId: string, sceneId: string) {
    return deleteJson<{ ok: boolean; deletedSceneId: string }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}/scripts/scenes/${sceneId}`
    );
  },

  // Assets
  listAssets(workspaceId: string, category?: string) {
    const query = category ? `?category=${encodeURIComponent(category)}` : '';
    return getJson<{ assets: ApiAssetRecord[]; pagination: PaginationInfo }>(
      `/api/v1/workspaces/${workspaceId}/assets${query}`
    );
  },

  createAsset(
    workspaceId: string,
    input: {
      name: string;
      category: ApiAssetRecord['category'];
      folderName?: string;
      mimeType?: string;
      byteSize?: number;
    }
  ) {
    return postJson<typeof input, { asset: ApiAssetRecord }>(
      `/api/v1/workspaces/${workspaceId}/assets`,
      input
    );
  },

  deleteAsset(workspaceId: string, assetId: string) {
    return deleteJson<{ ok: boolean; deletedAssetId: string }>(
      `/api/v1/workspaces/${workspaceId}/assets/${assetId}`
    );
  },

  // Approvals
  getProjectApproval(workspaceId: string, projectId: string) {
    return getJson<{ approval: ApiApprovalGate }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}/approvals`
    );
  },

  addReviewComment(
    workspaceId: string,
    projectId: string,
    input: { timecode: string; body: string }
  ) {
    return postJson<typeof input, { comment: ApiReviewComment }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}/approvals/comments`,
      input
    );
  },

  submitApprovalDecision(
    workspaceId: string,
    projectId: string,
    input: { status: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED'; decisionNote?: string }
  ) {
    return postJson<typeof input, { approval: ApiApprovalGate }>(
      `/api/v1/workspaces/${workspaceId}/projects/${projectId}/approvals/decision`,
      input
    );
  },

  // Members & Invitations
  listMembers(workspaceId: string) {
    return getJson<{ members: ApiWorkspaceMember[] }>(
      `/api/v1/workspaces/${workspaceId}/members`
    );
  },

  inviteMember(
    workspaceId: string,
    input: { email: string; roleKey: string; scopedClientLabel?: string }
  ) {
    return postJson<
      typeof input,
      { invitation: { id: string; email: string; roleKey: string; expiresAt: string; token?: string } }
    >(`/api/v1/workspaces/${workspaceId}/invitations`, input);
  },

  updateMemberRole(
    workspaceId: string,
    memberId: string,
    input: { roleKey: string; scopedClientLabel?: string | null }
  ) {
    return patchJson<typeof input, { member: { id: string; roleKey: string } }>(
      `/api/v1/workspaces/${workspaceId}/members/${memberId}/role`,
      input
    );
  },

  removeMember(workspaceId: string, memberId: string) {
    return deleteJson<{ ok: boolean; removedUserId: string }>(
      `/api/v1/workspaces/${workspaceId}/members/${memberId}`
    );
  },

  // Phase 3B Content Intelligence Workflows
  runResearchIntelligence(
    workspaceId: string,
    input: {
      mode: 'discover' | 'expand' | 'summarize';
      topic: string;
      audience: string;
      platform: string;
      allowFallback?: boolean;
    }
  ) {
    return postJson<
      typeof input,
      {
        summary: string;
        sourceType: string;
        findings: ApiResearchFinding[];
        executionMode: string;
      }
    >(`/api/v1/workspaces/${workspaceId}/intelligence/research/run`, input);
  },

  generateStrategyPlan(
    workspaceId: string,
    input: {
      objective: string;
      targetAudience: string;
      platforms: Array<'YouTube' | 'Reels' | 'LinkedIn' | 'TikTok'>;
      persistCalendarSlots?: boolean;
      allowFallback?: boolean;
    }
  ) {
    return postJson<typeof input, { strategyPlan: unknown; executionMode: string }>(
      `/api/v1/workspaces/${workspaceId}/intelligence/strategy/generate`,
      input
    );
  },

  generateProjectScript(
    workspaceId: string,
    projectId: string,
    input: {
      format: string;
      topic: string;
      objective?: string;
      targetAudience?: string;
      platform?: string;
      language?: string;
      duration?: string;
      tone?: string;
      sceneCount?: number;
      allowFallback?: boolean;
    }
  ) {
    return postJson<
      typeof input,
      {
        scriptVersion: { id: string; label: string; qualityScore: number };
        scenes: ApiScriptScene[];
        executionMode: string;
      }
    >(`/api/v1/workspaces/${workspaceId}/intelligence/projects/${projectId}/scripts/generate`, input);
  },

  // Multi-Agent Orchestration
  listOrchestrationRuns(workspaceId: string) {
    return getJson<{
      runs: Array<{
        id: string;
        objective: string;
        status: string;
        executionMode: string;
        totalTokens: number;
        totalDurationMs: number;
        tasks: Array<{
          id: string;
          agentId: string;
          agentName: string;
          stepOrder: number;
          status: string;
          durationMs: number;
          retryCount: number;
          totalTokens: number;
        }>;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/orchestration/runs`);
  },

  createOrchestrationRun(
    workspaceId: string,
    input: {
      projectId?: string | null;
      objective: string;
      targetAudience?: string;
      platform?: string;
      format?: string;
      enableSeo?: boolean;
      enableOptimization?: boolean;
      allowFallback?: boolean;
      autoStart?: boolean;
    }
  ) {
    return postJson<typeof input, { run: { id: string; status: string; executionMode: string } }>(
      `/api/v1/workspaces/${workspaceId}/orchestration/runs`,
      input
    );
  },

  pauseOrchestrationRun(workspaceId: string, runId: string) {
    return postJson<Record<string, never>, { run: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/orchestration/runs/${runId}/pause`,
      {}
    );
  },

  cancelOrchestrationRun(workspaceId: string, runId: string) {
    return postJson<Record<string, never>, { run: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/orchestration/runs/${runId}/cancel`,
      {}
    );
  },

  reviewOrchestrationRun(
    workspaceId: string,
    runId: string,
    input: { decision: 'APPROVE' | 'REJECT'; note?: string }
  ) {
    return postJson<typeof input, { run: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/orchestration/runs/${runId}/review`,
      input
    );
  },

  // Media Asset Infrastructure (Phase 4B)
  listMediaAssets(workspaceId: string) {
    return getJson<{
      assets: Array<{
        id: string;
        originalName: string;
        mediaType: string;
        mimeType: string;
        byteSize: number;
        lifecycleStatus: string;
        currentVersion: number;
        durationSec: number | null;
        width: number | null;
        height: number | null;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/media`);
  },

  uploadMediaAsset(
    workspaceId: string,
    input: {
      filename: string;
      declaredMimeType?: string;
      projectId?: string | null;
      contentBase64: string;
    }
  ) {
    return postJson<
      typeof input,
      { asset: { id: string; originalName: string; mediaType: string }; jobId: string }
    >(`/api/v1/workspaces/${workspaceId}/media/upload`, input);
  },

  getMediaDownloadUrl(workspaceId: string, assetId: string) {
    return getJson<{ downloadUrl: string; expiresAt: string }>(
      `/api/v1/workspaces/${workspaceId}/media/${assetId}/download-url`
    );
  },

  deleteMediaAsset(workspaceId: string, assetId: string) {
    return deleteJson<{ deleted: boolean; assetId: string }>(
      `/api/v1/workspaces/${workspaceId}/media/${assetId}`
    );
  },

  // Video Processing & Rendering (Phase 4C)
  listVideoRenderJobs(workspaceId: string) {
    return getJson<{
      jobs: Array<{
        id: string;
        status: string;
        aspectRatio: string;
        resolution: string;
        fps: number;
        codec: string;
        progressPct: number;
        outputAssetId: string | null;
        outputMetadata: Record<string, unknown>;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/video/render-jobs`);
  },

  createVideoRenderJob(
    workspaceId: string,
    input: {
      projectId?: string | null;
      aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
      resolution: '480p' | '720p' | '1080p' | '4K';
      fps: 24 | 30 | 60;
      codec: 'H264' | 'HEVC';
      idempotencyKey?: string;
      clips: Array<{
        assetId: string;
        startSec: number;
        endSec: number;
        transition: 'none' | 'fade';
      }>;
    }
  ) {
    return postJson<
      typeof input,
      {
        job: {
          id: string;
          status: string;
          progressPct: number;
          outputAssetId: string | null;
          outputMetadata: Record<string, unknown>;
        };
      }
    >(`/api/v1/workspaces/${workspaceId}/video/render-jobs`, input);
  },

  cancelVideoRenderJob(workspaceId: string, jobId: string) {
    return postJson<Record<string, never>, { job: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/video/render-jobs/${jobId}/cancel`,
      {}
    );
  },

  approveVideoRenderJob(workspaceId: string, jobId: string) {
    return postJson<Record<string, never>, { approved: boolean; job: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/video/render-jobs/${jobId}/approve`,
      {}
    );
  },

  getVideoTimeline(workspaceId: string, projectId: string) {
    return getJson<{
      timeline: {
        aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
        resolution: '480p' | '720p' | '1080p' | '4K';
        fps: number;
        tracks: Record<string, unknown>;
      } | null;
    }>(`/api/v1/workspaces/${workspaceId}/video/projects/${projectId}/timeline`);
  },

  saveVideoTimeline(
    workspaceId: string,
    projectId: string,
    input: {
      aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
      resolution: '480p' | '720p' | '1080p' | '4K';
      fps: number;
      tracks: Record<string, unknown>;
    }
  ) {
    return putJson<typeof input, { saved: boolean; timelineId: string }>(
      `/api/v1/workspaces/${workspaceId}/video/projects/${projectId}/timeline`,
      input
    );
  },

  generateAiEditPlan(
    workspaceId: string,
    input: {
      scriptSummary?: string;
      clips: Array<{ id: string; name: string; durationSec: number; tag: string }>;
      allowFallback?: boolean;
    }
  ) {
    return postJson<
      typeof input,
      {
        executionMode: string;
        plan: {
          usefulScenes: string[];
          removeSuggestions: string[];
          arrangementOrder: string[];
          brollRecommendations: string[];
          transitionSuggestions: Array<{ clipId: string; transition: 'none' | 'fade' }>;
          subtitleCues: string[];
        };
      }
    >(`/api/v1/workspaces/${workspaceId}/video/ai-edit-plan`, input);
  },

  // Audio, Subtitles & B-Roll Intelligence (Phase 4E)
  enhanceWorkspaceAudio(
    workspaceId: string,
    input: {
      assetId: string;
      musicAssetId?: string | null;
      noiseReduction?: boolean;
      loudnessNormalization?: boolean;
      fadeInSec?: number;
      fadeOutSec?: number;
      voiceVolume?: number;
      musicVolume?: number;
    }
  ) {
    return postJson<
      typeof input,
      { asset: { id: string; originalName: string; durationSec: number | null } }
    >(`/api/v1/workspaces/${workspaceId}/audio-subtitle/audio/enhance`, input);
  },

  generateWorkspaceSubtitles(
    workspaceId: string,
    input: { assetId: string; language?: string; transcriptHint?: string }
  ) {
    return postJson<
      typeof input,
      {
        sttEngine: string;
        language: string;
        srt: string;
        vtt: string;
        cues: Array<{ index: number; startSec: number; endSec: number; text: string }>;
      }
    >(`/api/v1/workspaces/${workspaceId}/audio-subtitle/subtitles/generate`, input);
  },

  // Phase 5B/5C/5D: AI Video Generation, Scenes & Automated Production
  listVideoGenModels(workspaceId: string) {
    return getJson<{
      models: Array<{
        providerKey: 'runway' | 'vertex_veo' | 'mock';
        modelKey: string;
        displayName: string;
        costPerSecUsd: number;
        supportsImageToVideo: boolean;
        supportedAspectRatios: string[];
        supportedResolutions: string[];
      }>;
      liveCredentials: { runwayConfigured: boolean; vertexVeoConfigured: boolean };
    }>(`/api/v1/workspaces/${workspaceId}/video-generation/models`);
  },

  listVideoGenJobs(workspaceId: string) {
    return getJson<{
      jobs: Array<{
        id: string;
        status: string;
        executionMode: string;
        errorMessage: string | null;
        generatedAssets: Array<{ mediaAssetId: string; width: number; height: number }>;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/video-generation/jobs`);
  },

  submitVideoGenJob(
    workspaceId: string,
    input: {
      providerKey: 'runway' | 'vertex_veo' | 'mock';
      modelKey?: string;
      mode: 'TEXT_TO_VIDEO' | 'IMAGE_TO_VIDEO';
      prompt: string;
      aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
      resolution: '480p' | '720p' | '1080p';
      durationSec: number;
      sourceAssetId?: string | null;
      projectId?: string | null;
      allowMockFallback?: boolean;
    }
  ) {
    return postJson<typeof input, { job: { id: string; status: string; executionMode: string } }>(
      `/api/v1/workspaces/${workspaceId}/video-generation/jobs`,
      input
    );
  },

  listProjectVideoScenes(workspaceId: string, projectId: string) {
    return getJson<{
      scenes: Array<{
        id: string;
        sceneNumber: number;
        durationSec: number;
        narrativePurpose: string;
        visualDescription: string;
        generationPrompt: string;
        aspectRatio: string;
        targetResolution: string;
        providerKey: string;
        modelKey: string;
        generationStatus: string;
        reviewStatus: string;
        activeMediaAssetId: string | null;
        attemptCount: number;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/video-generation/projects/${projectId}/scenes`);
  },

  generateSceneClip(
    workspaceId: string,
    sceneId: string,
    input: { promptOverride?: string; allowMockFallback?: boolean; pollImmediately?: boolean }
  ) {
    return postJson<typeof input, { scene: { id: string; generationStatus: string } }>(
      `/api/v1/workspaces/${workspaceId}/video-generation/scenes/${sceneId}/generate`,
      input
    );
  },

  reviewVideoScene(workspaceId: string, sceneId: string, decision: 'APPROVE' | 'REJECT') {
    return postJson<{ decision: 'APPROVE' | 'REJECT' }, { scene: { id: string; reviewStatus: string } }>(
      `/api/v1/workspaces/${workspaceId}/video-generation/scenes/${sceneId}/review`,
      { decision }
    );
  },

  listProductionRuns(workspaceId: string) {
    return getJson<{
      runs: Array<{
        id: string;
        objective: string;
        status: string;
        currentStep: number;
        progressPct: number;
        estimatedCostUsd: number;
        actualCostUsd: number;
        costAuthorized: boolean;
        planApproved: boolean;
        finalAssetId: string | null;
        subtitleSrt: string | null;
        failureReason: string | null;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/video-generation/production-runs`);
  },

  startProductionRun(
    workspaceId: string,
    input: {
      projectId: string;
      objective: string;
      contentStyle?: string;
      aspectRatio?: '16:9' | '9:16' | '1:1' | '4:5';
      resolution?: '480p' | '720p' | '1080p';
      providerKey?: 'runway' | 'vertex_veo' | 'mock';
      modelKey?: string;
      allowFallback?: boolean;
    }
  ) {
    return postJson<typeof input, { run: { id: string; status: string; estimatedCostUsd: number } }>(
      `/api/v1/workspaces/${workspaceId}/video-generation/production-runs`,
      input
    );
  },

  authorizeProductionRun(
    workspaceId: string,
    runId: string,
    input: { approvePlan: true; authorizeCost: true; allowMockFallback?: boolean }
  ) {
    return postJson<typeof input, { run: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/video-generation/production-runs/${runId}/authorize`,
      input
    );
  },

  assembleProductionRun(workspaceId: string, runId: string) {
    return postJson<Record<string, never>, { run: { id: string; status: string; finalAssetId: string | null } }>(
      `/api/v1/workspaces/${workspaceId}/video-generation/production-runs/${runId}/assemble`,
      {}
    );
  },

  cancelProductionRun(workspaceId: string, runId: string) {
    return postJson<Record<string, never>, { run: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/video-generation/production-runs/${runId}/cancel`,
      {}
    );
  },

  approveProductionRun(workspaceId: string, runId: string, decision: 'APPROVE' | 'REJECT') {
    return postJson<{ decision: 'APPROVE' | 'REJECT' }, { run: { id: string; status: string } }>(
      `/api/v1/workspaces/${workspaceId}/video-generation/production-runs/${runId}/approve`,
      { decision }
    );
  },
};
