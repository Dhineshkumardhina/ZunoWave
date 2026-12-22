import { HttpError } from '../../http/errors.ts';
import type {
  ProviderPollResult,
  ProviderSubmitRequest,
  ProviderSubmitResult,
  VideoGenerationProvider,
} from './videoProvider.ts';

export class VertexVeoProvider implements VideoGenerationProvider {
  public readonly providerKey = 'vertex_veo' as const;

  private getConfig() {
    const projectId = process.env.GOOGLE_CLOUD_PROJECT?.trim();
    const location = process.env.VERTEX_AI_LOCATION?.trim() || 'us-central1';
    const accessToken = process.env.GOOGLE_CLOUD_ACCESS_TOKEN?.trim();
    return { projectId, location, accessToken };
  }

  public isConfigured(): boolean {
    const { projectId, accessToken } = this.getConfig();
    return Boolean(projectId && accessToken);
  }

  public async submitGeneration(req: ProviderSubmitRequest): Promise<ProviderSubmitResult> {
    const { projectId, location, accessToken } = this.getConfig();
    if (!projectId || !accessToken) {
      throw new HttpError(
        503,
        'PROVIDER_UNCONFIGURED',
        'GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_ACCESS_TOKEN are required for Vertex AI Veo.'
      );
    }

    const url = `https://${location}-aiplatform.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(req.modelKey)}:predictLongRunning`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          instances: [
            {
              prompt: req.prompt,
              ...(req.sourceImageUrl ? { image: { gcsUri: req.sourceImageUrl } } : {}),
            },
          ],
          parameters: {
            aspectRatio: req.aspectRatio,
            durationSeconds: req.durationSec,
            generateAudio: req.generateAudio,
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new HttpError(502, 'PROVIDER_ERROR', `Vertex AI Veo returned HTTP ${res.status}.`);
      }

      const data = (await res.json()) as { name: string };
      return {
        providerJobId: data.name,
        status: 'QUEUED',
        executionMode: 'live-provider',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async pollGeneration(providerJobId: string): Promise<ProviderPollResult> {
    const { location, accessToken } = this.getConfig();
    if (!accessToken) {
      throw new HttpError(503, 'PROVIDER_UNCONFIGURED', 'Vertex AI access token missing.');
    }

    const res = await fetch(`https://${location}-aiplatform.googleapis.com/v1/${providerJobId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw new HttpError(502, 'PROVIDER_ERROR', `Vertex AI poll returned HTTP ${res.status}.`);
    }

    const data = (await res.json()) as {
      done?: boolean;
      error?: { message?: string };
      response?: { videos?: Array<{ gcsUri?: string }> };
    };

    if (!data.done) {
      return { providerJobId, status: 'PROCESSING' };
    }
    if (data.error) {
      return { providerJobId, status: 'FAILED', errorMessage: data.error.message };
    }
    return {
      providerJobId,
      status: 'SUCCEEDED',
      outputUrl: data.response?.videos?.[0]?.gcsUri,
    };
  }

  public async cancelGeneration(): Promise<boolean> {
    return false;
  }
}
