export type RouteId =
  | 'auth'
  | 'overview'
  | 'projects'
  | 'research'
  | 'strategy'
  | 'scripts'
  | 'video'
  | 'audio'
  | 'assets'
  | 'approval'
  | 'publishing'
  | 'analytics'
  | 'agents'
  | 'team'
  | 'billing'
  | 'settings'
  | 'not-found';

export type WorkspaceId = 'personal' | 'business' | 'agency';

export interface AuthSession {
  authenticated: boolean;
  id?: string;
  email: string;
  name: string;
  emailVerified?: boolean;
  mode: 'better-auth' | 'unauthenticated';
  signedInAt: string;
}

export interface WorkspaceInfo {
  id: WorkspaceId;
  name: string;
  tier: string;
  subtitle: string;
  icon: string;
  stats: {
    projects: string;
    videos: string;
    published: string;
    creditsUsed: number;
    creditsLimit: number;
  };
}

export type ProjectStatus =
  | 'Draft'
  | 'Planning'
  | 'In Production'
  | 'In Review'
  | 'Approved'
  | 'Published';

export interface ProjectActivity {
  id: string;
  text: string;
  meta: string;
  tone: 'info' | 'success' | 'warning';
}

export interface Project {
  id: string;
  title: string;
  format: string;
  category: string;
  language: string;
  platform: string;
  ratio: string;
  status: ProjectStatus;
  dashboardBucket: 'production' | 'approval';
  stageLabel: string;
  progress: number;
  updatedAt: string;
  thumbnail: string;
  actionLabel: string;
  actionRoute: RouteId;
  audience: string;
  objective: string;
  brief: string;
  workspaceClient: string;
  requireHumanSignOff: boolean;
  timeline: ProjectActivity[];
}

export interface AgentStatus {
  id: string;
  name: string;
  description: string;
  currentTask: string;
  progressLabel: string;
  status: 'Working' | 'Completed' | 'Idle' | 'Needs Attention';
  workspace: string;
  enabled: boolean;
}

export interface ResearchFinding {
  id: string;
  topic: string;
  angle: string;
  trendScore: string;
  relevance: string;
  competition: 'Low' | 'Medium' | 'High';
  platform?: string;
  audience?: string;
  source?: 'seed' | 'gemini' | 'mock';
  saved?: boolean;
  converted?: boolean;
}

export interface ResearchChatMessage {
  id: string;
  role: 'agent' | 'user';
  text: string;
  timestamp: string;
  source?: 'seed' | 'gemini' | 'mock';
}

export interface ScriptScene {
  id: string;
  indexLabel: string;
  timeRange: string;
  title: string;
  visualDirection: string;
  narration: string;
  dialogue?: string;
}

export interface VideoExportJobSpec {
  id: string;
  projectTitle: string;
  resolution: '1080p' | '4K UHD';
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:5';
  fps: 30 | 60;
  codec: 'H.264' | 'H.265 / HEVC' | 'ProRes 422';
  container: 'MP4' | 'MOV';
  burnCaptions: boolean;
  status: 'Awaiting FFmpeg Backend';
  createdAt: string;
}

export interface AudioFileItem {
  id: string;
  name: string;
  meta: string;
  durationLabel: string;
  url?: string;
  status: 'Seed Sample' | 'Local Upload' | 'Mock Queued';
}

export type WorkspaceRole = 'Owner' | 'Creative Director' | 'Producer' | 'Reviewer';

export interface CustomWorkspace {
  id: WorkspaceId;
  name: string;
  tier: string;
  subtitle: string;
  icon: string;
  goal?: string;
}

export interface ScriptConfig {
  template: string;
  tone: string;
  language: string;
  duration: string;
  platform: string;
  audience: string;
}

export interface AssetFolder {
  id: string;
  name: string;
  fileCount: number;
  size: string;
}

export type AssetCategory = 'Videos' | 'Images' | 'Audio' | 'Thumbnails' | 'Brand Assets';

export interface AssetItem {
  id: string;
  name: string;
  meta: string;
  category: AssetCategory;
  folderId: string;
  status: 'Approved' | 'AI Gen' | 'Mastered' | 'Pending';
  thumbnail: string;
}

export interface QACheck {
  id: string;
  title: string;
  detail: string;
  status: 'Passed' | 'Check';
}

export interface ReviewComment {
  id: string;
  author: string;
  timestamp: string;
  text: string;
  tone: 'warning' | 'user' | 'info';
}

export type SocialChannelStatus = 'Not Connected' | 'OAuth Required' | 'Planned';

export interface SocialChannel {
  id: string;
  name: string;
  handle: string;
  status: SocialChannelStatus;
  integrationNote: string;
}

export interface ScheduledPost {
  id: string;
  deliverable: string;
  channel: string;
  schedule: string;
  status: 'Scheduled' | 'Sample Published' | 'Draft';
  caption: string;
  thumbnail: string;
}

export interface CampaignMetric {
  id: string;
  campaign: string;
  deliverables: number;
  views: string;
  engagement: string;
  watchTime: string;
  status: 'Outperforming' | 'On Track' | 'Active' | 'Needs Hook Test';
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  initials: string;
  avatar?: string;
  role: string;
  authority: string;
  status: 'Active' | 'Invited';
}

export interface ClientBrand {
  id: string;
  name: string;
  status: 'Isolated Brand' | 'Onboarding';
  summary: string;
  metric: string;
}

export interface StrategyCalendarItem {
  id: string;
  date: string;
  platform: 'YouTube' | 'Reels' | 'LinkedIn';
  title: string;
  audience: string;
  pillar?: string;
  campaign?: string;
}

export type PlanId = 'personal' | 'business' | 'agency';

export interface InvoiceRecord {
  id: string;
  date: string;
  amount: string;
  status: 'Paid' | 'Pending';
}

export interface WorkspaceSettings {
  fullName: string;
  workspaceName: string;
  defaultLanguage: string;
  brandTone: string;
  requireHumanApproval: boolean;
  autoRunBrandCheck: boolean;
  notifyApprovals: boolean;
  notifyExports: boolean;
  notifyDigest: boolean;
  twoFactorEnabled: boolean;
  ssoConfigured: boolean;
}

export interface ActivityFeedItem {
  id: string;
  icon: string;
  tone: 'warning' | 'success' | 'info';
  title: string;
  highlight: string;
  meta: string;
  actionLabel?: string;
  actionRoute?: RouteId;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}
