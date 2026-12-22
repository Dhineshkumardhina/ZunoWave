import { getJson, postJson } from './apiClient';

export interface SocialPlatformInfo {
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'FACEBOOK' | 'TIKTOK' | 'LINKEDIN' | 'X';
  displayName: string;
  configured: boolean;
  missingEnvKeys: string[];
  requiredScopes: string[];
  supportsVideo: boolean;
  supportsImage: boolean;
  supportsText: boolean;
  supportsNativeSchedule: boolean;
  appReviewNote: string;
}

export interface SocialConnectionItem {
  id: string;
  status: string;
  grantedScopes: string[];
  lastVerifiedAt: string | null;
  lastError: string | null;
  socialAccount: {
    id: string;
    platform: SocialPlatformInfo['platform'];
    externalAccountId: string;
    accountHandle: string;
    displayName: string;
    accountType: string;
  };
  credential?: {
    accessExpiresAt: string | null;
  } | null;
}

export const socialAccountsApi = {
  listPlatforms(workspaceId: string) {
    return getJson<{ platforms: SocialPlatformInfo[] }>(
      `/api/v1/workspaces/${workspaceId}/social-accounts/platforms`
    );
  },

  listConnections(workspaceId: string) {
    return getJson<{ connections: SocialConnectionItem[] }>(
      `/api/v1/workspaces/${workspaceId}/social-accounts/connections`
    );
  },

  startOAuth(workspaceId: string, platform: SocialPlatformInfo['platform'], redirectUri: string) {
    return postJson<{ redirectUri: string }, { authorizationUrl: string; state: string }>(
      `/api/v1/workspaces/${workspaceId}/social-accounts/oauth/${platform}/start`,
      { redirectUri }
    );
  },

  disconnect(workspaceId: string, connectionId: string) {
    return postJson<Record<string, never>, { connection: SocialConnectionItem }>(
      `/api/v1/workspaces/${workspaceId}/social-accounts/connections/${connectionId}/disconnect`,
      {}
    );
  },

  refresh(workspaceId: string, connectionId: string) {
    return postJson<Record<string, never>, { connection: SocialConnectionItem }>(
      `/api/v1/workspaces/${workspaceId}/social-accounts/connections/${connectionId}/refresh`,
      {}
    );
  },

  checkHealth(workspaceId: string, connectionId: string) {
    return postJson<
      Record<string, never>,
      { connectionId: string; status: string; healthy: boolean; reason?: string }
    >(
      `/api/v1/workspaces/${workspaceId}/social-accounts/connections/${connectionId}/health`,
      {}
    );
  },

  listAuditEvents(workspaceId: string) {
    return getJson<{
      events: Array<{
        id: string;
        eventType: string;
        platform: string | null;
        message: string;
        createdAt: string;
      }>;
    }>(`/api/v1/workspaces/${workspaceId}/social-accounts/audit-events`);
  },
};
