export const SOCIAL_PLATFORMS = [
  'YOUTUBE',
  'INSTAGRAM',
  'FACEBOOK',
  'TIKTOK',
  'LINKEDIN',
  'X',
] as const;

export type SocialPlatformKey = (typeof SOCIAL_PLATFORMS)[number];

export interface SocialPlatformCapabilitySpec {
  platform: SocialPlatformKey;
  displayName: string;
  configured: boolean;
  missingEnvKeys: string[];
  requiredScopes: string[];
  supportsPkce: boolean;
  supportsVideo: boolean;
  supportsImage: boolean;
  supportsText: boolean;
  supportsNativeSchedule: boolean;
  supportsDelete: boolean;
  maxDurationSec: number;
  maxFileSizeMb: number;
  appReviewNote: string;
}

export interface DiscoveredSocialAccount {
  externalAccountId: string;
  accountHandle: string;
  displayName: string;
  accountType: 'CHANNEL' | 'BUSINESS' | 'CREATOR' | 'PAGE' | 'MEMBER' | 'ORGANIZATION';
  avatarUrl?: string;
}

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken?: string;
  expiresInSec?: number;
  refreshExpiresInSec?: number;
  grantedScopes: string[];
}

export interface SocialAccountAdapter {
  readonly platform: SocialPlatformKey;
  isConfigured(): boolean;
  getCapabilitySpec(): SocialPlatformCapabilitySpec;
  buildAuthorizationUrl(params: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
  }): string;
  exchangeCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<OAuthTokenBundle>;
  discoverAccounts(accessToken: string): Promise<DiscoveredSocialAccount[]>;
  refreshToken(refreshToken: string): Promise<OAuthTokenBundle>;
  revokeToken(accessToken: string): Promise<void>;
}
