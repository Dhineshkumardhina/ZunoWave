import { HttpError } from '../../http/errors.ts';
import type {
  NormalizedProviderStatus,
  ProviderPollResult,
  ProviderSubmitRequest,
  ProviderSubmitResult,
  VideoGenerationProvider,
} from './videoProvider.ts';

const RUNWAY_BASE_URL = 'https://api.dev.runwayml.com/v1';

const ASPECT_RATIO_MAP: Record<ProviderSubmitRequest['aspectRatio'], string> = {
  '16:9': '1280:720',
  '9:16': '720:1280',
  '1:1': '960:960',
  '4:5': '864:1080',
};

function mapRunwayStatus(raw: string): NormalizedProviderStatus {
  switch (raw.toUpperCase()) {
    case 'PENDING':
    case 'THROTTLED':
      return 'QUEUED';
    case 'RUNNING':
      return 'PROCESSING';
    case 'SUCCEEDED':
      return 'SUCCEEDED';
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      return 'FAILED';
  }
}

export class RunwayVideoProvider implements VideoGenerationProvider {
  public readonly providerKey = 'runway' as const;

  private getApiKey(): string | null {
    return process.env.RUNWAY_API_KEY?.trim() || null;
  }

  public isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  private async requestJson<T>(method: string, path: string, body?: unknown): Promise<T> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new HttpError(503, 'PROVIDER_UNCONFIGURED', 'RUNWAY_API_KEY is not configured.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(`${RUNWAY_BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'X-Runway-Version': '2024-11-06',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (res.status === 429) {
        throw new HttpError(429, 'PROVIDER_RATE_LIMITED', 'Runway API rate limit reached.');
      }
      if (!res.ok) {
        throw new HttpError(
          502,
          'PROVIDER_ERROR',
          `Runway API returned HTTP ${res.status}.`
        );
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  public async submitGeneration(req: ProviderSubmitRequest): Promise<ProviderSubmitResult> {
    const endpoint = req.mode === 'IMAGE_TO_VIDEO' ? '/image_to_video' : '/text_to_video';
    const payload =
      req.mode === 'IMAGE_TO_VIDEO'
        ? {
            model: req.modelKey,
            promptImage: req.sourceImageUrl,
            promptText: req.prompt,
            ratio: ASPECT_RATIO_MAP[req.aspectRatio],
            duration: req.durationSec,
          }
        : {
            model: req.modelKey,
            promptText: req.prompt,
            ratio: ASPECT_RATIO_MAP[req.aspectRatio],
            duration: req.durationSec,
          };

    const data = await this.requestJson<{ id: string }>('POST', endpoint, payload);
    return {
      providerJobId: data.id,
      status: 'QUEUED',
      executionMode: 'live-provider',
    };
  }

  public async pollGeneration(providerJobId: string): Promise<ProviderPollResult> {
    const data = await this.requestJson<{
      id: string;
      status: string;
      output?: string[];
      failure?: string;
    }>('GET', `/tasks/${encodeURIComponent(providerJobId)}`);

    return {
      providerJobId: data.id,
      status: mapRunwayStatus(data.status),
      outputUrl: Array.isArray(data.output) ? data.output[0] : undefined,
      errorMessage: data.failure,
    };
  }

  public async cancelGeneration(providerJobId: string): Promise<boolean> {
    await this.requestJson('DELETE', `/tasks/${encodeURIComponent(providerJobId)}`);
    return true;
  }
}
