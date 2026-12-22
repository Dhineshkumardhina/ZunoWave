import { createHash } from 'crypto';
import { HttpError } from '../../http/errors.ts';
import type {
  DiscoveredSocialAccount,
  OAuthTokenBundle,
  SocialAccountAdapter,
  SocialPlatformCapabilitySpec,
  SocialPlatformKey,
} from './socialProvider.ts';

function getMissingEnv(keys: string[]): string[] {
  return keys.filter((k) => !process.env[k]?.trim());
}

function pkceChallengeFromVerifier(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

class BaseOAuthAdapter implements SocialAccountAdapter {
  readonly platform: SocialPlatformKey;
  private readonly displayName: string;
  private readonly clientIdEnv: string;
  private readonly clientSecretEnv: string;
  private readonly authEndpoint: string;
  private readonly tokenEndpoint: string;
  private readonly revokeEndpoint?: string;
  private readonly requiredScopes: string[];
  private readonly supportsPkce: boolean;
  private readonly caps: Omit<
    SocialPlatformCapabilitySpec,
    'platform' | 'displayName' | 'configured' | 'missingEnvKeys' | 'requiredScopes' | 'supportsPkce'
  >;

  constructor(config: {
    platform: SocialPlatformKey;
    displayName: string;
    clientIdEnv: string;
    clientSecretEnv: string;
    authEndpoint: string;
    tokenEndpoint: string;
    revokeEndpoint?: string;
    requiredScopes: string[];
    supportsPkce: boolean;
    caps: Omit<
      SocialPlatformCapabilitySpec,
      'platform' | 'displayName' | 'configured' | 'missingEnvKeys' | 'requiredScopes' | 'supportsPkce'
    >;
  }) {
    this.platform = config.platform;
    this.displayName = config.displayName;
    this.clientIdEnv = config.clientIdEnv;
    this.clientSecretEnv = config.clientSecretEnv;
    this.authEndpoint = config.authEndpoint;
    this.tokenEndpoint = config.tokenEndpoint;
    this.revokeEndpoint = config.revokeEndpoint;
    this.requiredScopes = config.requiredScopes;
    this.supportsPkce = config.supportsPkce;
    this.caps = config.caps;
  }

  isConfigured(): boolean {
    return getMissingEnv([this.clientIdEnv, this.clientSecretEnv]).length === 0;
  }

  getCapabilitySpec(): SocialPlatformCapabilitySpec {
    const missingEnvKeys = getMissingEnv([this.clientIdEnv, this.clientSecretEnv]);
    return {
      platform: this.platform,
      displayName: this.displayName,
      configured: missingEnvKeys.length === 0,
      missingEnvKeys,
      requiredScopes: this.requiredScopes,
      supportsPkce: this.supportsPkce,
      ...this.caps,
    };
  }

  buildAuthorizationUrl(params: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
  }): string {
    const clientId = process.env[this.clientIdEnv]?.trim();
    if (!clientId) {
      throw new HttpError(
        503,
        'OAUTH_PROVIDER_NOT_CONFIGURED',
        `${this.platform} OAuth credentials (${this.clientIdEnv}) are not configured.`
      );
    }

    const url = new URL(this.authEndpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set(
      this.platform === 'TIKTOK' ? 'client_key' : 'client_id',
      clientId
    );
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set(
      'scope',
      this.platform === 'TIKTOK' || this.platform === 'INSTAGRAM'
        ? this.requiredScopes.join(',')
        : this.requiredScopes.join(' ')
    );
    url.searchParams.set('state', params.state);
    if (this.supportsPkce) {
      url.searchParams.set('code_challenge', params.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
    }
    if (this.platform === 'YOUTUBE') {
      url.searchParams.set('access_type', 'offline');
      url.searchParams.set('prompt', 'consent');
    }
    return url.toString();
  }

  async exchangeCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<OAuthTokenBundle> {
    const clientId = process.env[this.clientIdEnv]?.trim();
    const clientSecret = process.env[this.clientSecretEnv]?.trim();
    if (!clientId || !clientSecret) {
      throw new HttpError(
        503,
        'OAUTH_PROVIDER_NOT_CONFIGURED',
        `${this.platform} OAuth credentials are not configured.`
      );
    }

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
    });
    if (this.supportsPkce) {
      body.set('code_verifier', params.codeVerifier);
    }

    const res = await fetch(this.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      throw new HttpError(
        502,
        'OAUTH_TOKEN_EXCHANGE_FAILED',
        `${this.platform} OAuth token exchange failed (${res.status}).`
      );
    }

    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!data.access_token) {
      throw new HttpError(502, 'INVALID_OAUTH_RESPONSE', 'Provider omitted access_token.');
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresInSec: data.expires_in,
      grantedScopes: data.scope
        ? data.scope.split(/[\s,]+/).filter(Boolean)
        : this.requiredScopes,
    };
  }

  async discoverAccounts(accessToken: string): Promise<DiscoveredSocialAccount[]> {
    if (this.platform === 'YOUTUBE') {
      const res = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (!res.ok) return [];
      const body = (await res.json()) as {
        items?: Array<{
          id?: string;
          snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } };
        }>;
      };
      return (body.items ?? [])
        .filter((c) => c.id && c.snippet?.title)
        .map((c) => ({
          externalAccountId: c.id!,
          accountHandle: c.snippet?.customUrl || c.id!,
          displayName: c.snippet!.title!,
          accountType: 'CHANNEL',
          avatarUrl: c.snippet?.thumbnails?.default?.url,
        }));
    }

    if (this.platform === 'X') {
      const res = await fetch('https://api.x.com/2/users/me?user.fields=profile_image_url', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return [];
      const body = (await res.json()) as {
        data?: { id?: string; username?: string; name?: string; profile_image_url?: string };
      };
      if (!body.data?.id) return [];
      return [
        {
          externalAccountId: body.data.id,
          accountHandle: `@${body.data.username || body.data.id}`,
          displayName: body.data.name || body.data.username || 'X Account',
          accountType: 'MEMBER',
          avatarUrl: body.data.profile_image_url,
        },
      ];
    }

    return [];
  }

  async refreshToken(refreshToken: string): Promise<OAuthTokenBundle> {
    const clientId = process.env[this.clientIdEnv]?.trim();
    const clientSecret = process.env[this.clientSecretEnv]?.trim();
    if (!clientId || !clientSecret) {
      throw new HttpError(
        503,
        'OAUTH_PROVIDER_NOT_CONFIGURED',
        `${this.platform} OAuth credentials are not configured.`
      );
    }

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    });
    const res = await fetch(this.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      throw new HttpError(
        401,
        'OAUTH_REFRESH_FAILED',
        `${this.platform} refresh token rejected or revoked (${res.status}).`
      );
    }

    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!data.access_token) {
      throw new HttpError(502, 'INVALID_OAUTH_RESPONSE', 'Refresh response missing access_token.');
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      expiresInSec: data.expires_in,
      grantedScopes: data.scope
        ? data.scope.split(/[\s,]+/).filter(Boolean)
        : this.requiredScopes,
    };
  }

  async revokeToken(accessToken: string): Promise<void> {
    if (!this.revokeEndpoint) return;
    await fetch(this.revokeEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: accessToken }).toString(),
      signal: AbortSignal.timeout(8_000),
    }).catch(() => undefined);
  }
}

export const SOCIAL_ADAPTERS: Record<SocialPlatformKey, SocialAccountAdapter> = {
  YOUTUBE: new BaseOAuthAdapter({
    platform: 'YOUTUBE',
    displayName: 'YouTube (Data API v3)',
    clientIdEnv: 'YOUTUBE_CLIENT_ID',
    clientSecretEnv: 'YOUTUBE_CLIENT_SECRET',
    authEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    revokeEndpoint: 'https://oauth2.googleapis.com/revoke',
    requiredScopes: ['https://www.googleapis.com/auth/youtube.upload'],
    supportsPkce: true,
    caps: {
      supportsVideo: true,
      supportsImage: false,
      supportsText: false,
      supportsNativeSchedule: true,
      supportsDelete: false, // requires youtube.force-ssl
      maxDurationSec: 43200,
      maxFileSizeMb: 256000,
      appReviewNote: 'Requires Google OAuth verification & YouTube API audit for public uploads.',
    },
  }),
  INSTAGRAM: new BaseOAuthAdapter({
    platform: 'INSTAGRAM',
    displayName: 'Instagram Business / Creator',
    clientIdEnv: 'META_APP_ID',
    clientSecretEnv: 'META_APP_SECRET',
    authEndpoint: 'https://www.instagram.com/oauth/authorize',
    tokenEndpoint: 'https://api.instagram.com/oauth/access_token',
    requiredScopes: ['instagram_business_basic', 'instagram_business_content_publish'],
    supportsPkce: false,
    caps: {
      supportsVideo: true,
      supportsImage: true,
      supportsText: false,
      supportsNativeSchedule: false,
      supportsDelete: false,
      maxDurationSec: 180,
      maxFileSizeMb: 4096,
      appReviewNote: 'Requires Meta App Review & Professional (Business/Creator) IG account.',
    },
  }),
  FACEBOOK: new BaseOAuthAdapter({
    platform: 'FACEBOOK',
    displayName: 'Facebook Pages',
    clientIdEnv: 'META_APP_ID',
    clientSecretEnv: 'META_APP_SECRET',
    authEndpoint: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenEndpoint: 'https://graph.facebook.com/v21.0/oauth/access_token',
    requiredScopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement'],
    supportsPkce: false,
    caps: {
      supportsVideo: true,
      supportsImage: true,
      supportsText: true,
      supportsNativeSchedule: true,
      supportsDelete: true,
      maxDurationSec: 14400,
      maxFileSizeMb: 10240,
      appReviewNote: 'Requires Meta App Review for pages_manage_posts.',
    },
  }),
  TIKTOK: new BaseOAuthAdapter({
    platform: 'TIKTOK',
    displayName: 'TikTok Content Posting',
    clientIdEnv: 'TIKTOK_CLIENT_KEY',
    clientSecretEnv: 'TIKTOK_CLIENT_SECRET',
    authEndpoint: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenEndpoint: 'https://open.tiktokapis.com/v2/oauth/token/',
    revokeEndpoint: 'https://open.tiktokapis.com/v2/oauth/revoke/',
    requiredScopes: ['video.publish', 'video.upload'],
    supportsPkce: true,
    caps: {
      supportsVideo: true,
      supportsImage: true,
      supportsText: false,
      supportsNativeSchedule: false,
      supportsDelete: false,
      maxDurationSec: 3600,
      maxFileSizeMb: 2048,
      appReviewNote: 'Unaudited apps restricted to SELF_ONLY visibility until TikTok audit passes.',
    },
  }),
  LINKEDIN: new BaseOAuthAdapter({
    platform: 'LINKEDIN',
    displayName: 'LinkedIn Posts API',
    clientIdEnv: 'LINKEDIN_CLIENT_ID',
    clientSecretEnv: 'LINKEDIN_CLIENT_SECRET',
    authEndpoint: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenEndpoint: 'https://www.linkedin.com/oauth/v2/accessToken',
    requiredScopes: ['w_member_social'],
    supportsPkce: false,
    caps: {
      supportsVideo: true,
      supportsImage: true,
      supportsText: true,
      supportsNativeSchedule: false,
      supportsDelete: true,
      maxDurationSec: 900,
      maxFileSizeMb: 5120,
      appReviewNote: 'Organization posting (w_organization_social) requires LinkedIn App Review.',
    },
  }),
  X: new BaseOAuthAdapter({
    platform: 'X',
    displayName: 'X (Twitter) API v2',
    clientIdEnv: 'X_CLIENT_ID',
    clientSecretEnv: 'X_CLIENT_SECRET',
    authEndpoint: 'https://x.com/i/oauth2/authorize',
    tokenEndpoint: 'https://api.x.com/2/oauth2/token',
    revokeEndpoint: 'https://api.x.com/2/oauth2/revoke',
    requiredScopes: ['tweet.write', 'tweet.read', 'media.write', 'users.read', 'offline.access'],
    supportsPkce: true,
    caps: {
      supportsVideo: true,
      supportsImage: true,
      supportsText: true,
      supportsNativeSchedule: false,
      supportsDelete: true,
      maxDurationSec: 140,
      maxFileSizeMb: 512,
      appReviewNote: 'Requires active X Developer pay-per-use billing credits.',
    },
  }),
};

export function getSocialAdapter(platform: SocialPlatformKey): SocialAccountAdapter {
  return SOCIAL_ADAPTERS[platform];
}

export function listAllSocialCapabilities(): SocialPlatformCapabilitySpec[] {
  return Object.values(SOCIAL_ADAPTERS).map((a) => a.getCapabilitySpec());
}

export { pkceChallengeFromVerifier };
