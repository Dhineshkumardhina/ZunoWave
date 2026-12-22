import type { SocialPlatformKey } from '../adapters/socialProvider.ts';

export interface PublishExecutionInput {
  platform: SocialPlatformKey;
  accessToken: string;
  externalAccountId: string;
  title: string;
  description: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  mediaBuffer?: Buffer;
  mediaMimeType?: string;
  publicHttpsMediaUrl?: string;
}

export interface PublishExecutionOutcome {
  outcome:
    | 'PUBLISHED'
    | 'PLATFORM_PROCESSING'
    | 'RETRY_LATER'
    | 'REQUIRES_REAUTHORIZATION'
    | 'UNKNOWN_EXTERNAL_STATUS'
    | 'FAILED';
  executionMode: 'live-api' | 'test-harness';
  httpStatus?: number;
  externalContainerId?: string;
  externalPostId?: string;
  externalPostUrl?: string;
  retryAfterSec?: number;
  errorCode?: string;
  errorMessage?: string;
}

export interface PublishingExecutor {
  publish(input: PublishExecutionInput): Promise<PublishExecutionOutcome>;
  reconcile(params: {
    platform: SocialPlatformKey;
    accessToken: string;
    externalContainerId?: string | null;
    externalPostId?: string | null;
  }): Promise<PublishExecutionOutcome>;
}

function parseRetryAfter(res: Response): number {
  const raw = res.headers.get('retry-after');
  const num = raw ? Number(raw) : NaN;
  return Number.isFinite(num) && num > 0 ? Math.min(3600, Math.ceil(num)) : 60;
}

function classifyHttpFailure(
  res: Response,
  detail: string
): PublishExecutionOutcome {
  if (res.status === 401) {
    return {
      outcome: 'REQUIRES_REAUTHORIZATION',
      executionMode: 'live-api',
      httpStatus: 401,
      errorCode: 'TOKEN_REJECTED',
      errorMessage: 'Platform rejected access token (401).',
    };
  }
  if (res.status === 429) {
    return {
      outcome: 'RETRY_LATER',
      executionMode: 'live-api',
      httpStatus: 429,
      retryAfterSec: parseRetryAfter(res),
      errorCode: 'RATE_LIMITED',
      errorMessage: `Rate limited by platform (429).`,
    };
  }
  if (res.status >= 500) {
    return {
      outcome: 'RETRY_LATER',
      executionMode: 'live-api',
      httpStatus: res.status,
      retryAfterSec: 30,
      errorCode: 'PLATFORM_SERVER_ERROR',
      errorMessage: `Platform server error (${res.status}).`,
    };
  }
  return {
    outcome: 'FAILED',
    executionMode: 'live-api',
    httpStatus: res.status,
    errorCode: `PLATFORM_HTTP_${res.status}`,
    errorMessage: detail.slice(0, 240) || `Platform rejected publish (${res.status}).`,
  };
}

export class OfficialSocialPublishingExecutor implements PublishingExecutor {
  async publish(input: PublishExecutionInput): Promise<PublishExecutionOutcome> {
    try {
      if (input.platform === 'X') {
        const res = await fetch('https://api.x.com/2/tweets', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${input.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text: input.description.slice(0, 280) }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) return classifyHttpFailure(res, await res.text().catch(() => ''));
        const body = (await res.json()) as { data?: { id?: string } };
        const id = body.data?.id;
        return id
          ? {
              outcome: 'PUBLISHED',
              executionMode: 'live-api',
              httpStatus: res.status,
              externalPostId: id,
              externalPostUrl: `https://x.com/i/web/status/${id}`,
            }
          : { outcome: 'UNKNOWN_EXTERNAL_STATUS', executionMode: 'live-api', httpStatus: res.status };
      }

      if (input.platform === 'LINKEDIN') {
        const res = await fetch('https://api.linkedin.com/rest/posts', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${input.accessToken}`,
            'Content-Type': 'application/json',
            'LinkedIn-Version': '202605',
            'X-Restli-Protocol-Version': '2.0.0',
          },
          body: JSON.stringify({
            author: `urn:li:person:${input.externalAccountId}`,
            commentary: input.description.slice(0, 3000),
            visibility: input.privacyStatus === 'public' ? 'PUBLIC' : 'CONNECTIONS',
            distribution: { feedDistribution: 'MAIN_FEED' },
            lifecycleState: 'PUBLISHED',
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) return classifyHttpFailure(res, await res.text().catch(() => ''));
        const postId = res.headers.get('x-restli-id') || `li-${Date.now()}`;
        return {
          outcome: 'PUBLISHED',
          executionMode: 'live-api',
          httpStatus: res.status,
          externalPostId: postId,
        };
      }

      if (input.platform === 'INSTAGRAM') {
        if (!input.publicHttpsMediaUrl) {
          return {
            outcome: 'FAILED',
            executionMode: 'live-api',
            errorCode: 'PUBLIC_HTTPS_MEDIA_REQUIRED',
            errorMessage: 'Instagram Graph API requires a public HTTPS media URL.',
          };
        }
        const createRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(input.externalAccountId)}/media`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              video_url: input.publicHttpsMediaUrl,
              media_type: 'REELS',
              caption: input.description.slice(0, 2200),
              access_token: input.accessToken,
            }),
            signal: AbortSignal.timeout(25_000),
          }
        );
        if (!createRes.ok) {
          return classifyHttpFailure(createRes, await createRes.text().catch(() => ''));
        }
        const created = (await createRes.json()) as { id?: string };
        return created.id
          ? {
              outcome: 'PLATFORM_PROCESSING',
              executionMode: 'live-api',
              httpStatus: createRes.status,
              externalContainerId: created.id,
            }
          : { outcome: 'UNKNOWN_EXTERNAL_STATUS', executionMode: 'live-api' };
      }

      if (input.platform === 'YOUTUBE') {
        if (!input.mediaBuffer) {
          return {
            outcome: 'FAILED',
            executionMode: 'live-api',
            errorCode: 'VIDEO_BUFFER_REQUIRED',
            errorMessage: 'YouTube videos.insert requires a video media payload.',
          };
        }
        const initRes = await fetch(
          'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${input.accessToken}`,
              'Content-Type': 'application/json',
              'X-Upload-Content-Length': String(input.mediaBuffer.byteLength),
              'X-Upload-Content-Type': input.mediaMimeType || 'video/mp4',
            },
            body: JSON.stringify({
              snippet: {
                title: input.title.slice(0, 100),
                description: input.description.slice(0, 5000),
              },
              status: { privacyStatus: input.privacyStatus },
            }),
            signal: AbortSignal.timeout(20_000),
          }
        );
        if (!initRes.ok) return classifyHttpFailure(initRes, await initRes.text().catch(() => ''));
        const uploadUrl = initRes.headers.get('location');
        if (!uploadUrl) return { outcome: 'UNKNOWN_EXTERNAL_STATUS', executionMode: 'live-api' };

        const putRes = await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': input.mediaMimeType || 'video/mp4' },
          body: new Uint8Array(input.mediaBuffer),
          signal: AbortSignal.timeout(60_000),
        });
        if (!putRes.ok) return classifyHttpFailure(putRes, await putRes.text().catch(() => ''));
        const vid = (await putRes.json()) as { id?: string };
        return vid.id
          ? {
              outcome: 'PUBLISHED',
              executionMode: 'live-api',
              httpStatus: putRes.status,
              externalPostId: vid.id,
              externalPostUrl: `https://www.youtube.com/watch?v=${vid.id}`,
            }
          : { outcome: 'UNKNOWN_EXTERNAL_STATUS', executionMode: 'live-api' };
      }

      if (input.platform === 'FACEBOOK') {
        const fbRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(input.externalAccountId)}/feed`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: input.description,
              published: input.privacyStatus === 'public',
              access_token: input.accessToken,
            }),
            signal: AbortSignal.timeout(20_000),
          }
        );
        if (!fbRes.ok) return classifyHttpFailure(fbRes, await fbRes.text().catch(() => ''));
        const data = (await fbRes.json()) as { id?: string };
        return data.id
          ? { outcome: 'PUBLISHED', executionMode: 'live-api', externalPostId: data.id }
          : { outcome: 'UNKNOWN_EXTERNAL_STATUS', executionMode: 'live-api' };
      }

      // TIKTOK
      const ttRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          post_info: {
            title: input.description.slice(0, 150),
            privacy_level: input.privacyStatus === 'public' ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY',
          },
          source_info: {
            source: 'PULL_FROM_URL',
            video_url: input.publicHttpsMediaUrl || '',
          },
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!ttRes.ok) return classifyHttpFailure(ttRes, await ttRes.text().catch(() => ''));
      const ttData = (await ttRes.json()) as { data?: { publish_id?: string } };
      return ttData.data?.publish_id
        ? {
            outcome: 'PLATFORM_PROCESSING',
            executionMode: 'live-api',
            externalContainerId: ttData.data.publish_id,
          }
        : { outcome: 'UNKNOWN_EXTERNAL_STATUS', executionMode: 'live-api' };
    } catch {
      return {
        outcome: 'UNKNOWN_EXTERNAL_STATUS',
        executionMode: 'live-api',
        errorCode: 'NETWORK_OR_TIMEOUT',
        errorMessage: 'Request timed out or response was lost; reconcile before retrying.',
      };
    }
  }

  async reconcile(params: {
    platform: SocialPlatformKey;
    accessToken: string;
    externalContainerId?: string | null;
    externalPostId?: string | null;
  }): Promise<PublishExecutionOutcome> {
    if (params.platform === 'INSTAGRAM' && params.externalContainerId) {
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(params.externalContainerId)}?fields=status_code&access_token=${encodeURIComponent(params.accessToken)}`,
        { signal: AbortSignal.timeout(10_000) }
      );
      if (!res.ok) return { outcome: 'UNKNOWN_EXTERNAL_STATUS', executionMode: 'live-api' };
      const body = (await res.json()) as { status_code?: string };
      if (body.status_code === 'FINISHED') {
        return {
          outcome: 'PUBLISHED',
          executionMode: 'live-api',
          externalPostId: params.externalContainerId,
        };
      }
      if (body.status_code === 'ERROR') {
        return { outcome: 'FAILED', executionMode: 'live-api', errorCode: 'IG_CONTAINER_ERROR' };
      }
      return { outcome: 'PLATFORM_PROCESSING', executionMode: 'live-api' };
    }
    return {
      outcome: params.externalPostId ? 'PUBLISHED' : 'UNKNOWN_EXTERNAL_STATUS',
      executionMode: 'live-api',
      externalPostId: params.externalPostId ?? undefined,
    };
  }
}

export const defaultPublishingExecutor = new OfficialSocialPublishingExecutor();
