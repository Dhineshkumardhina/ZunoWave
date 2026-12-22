import { execFile } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { resolveFfmpegPath } from '../../media/ffmpegBinary.ts';
import type {
  ProviderPollResult,
  ProviderSubmitRequest,
  ProviderSubmitResult,
  VideoGenerationProvider,
} from './videoProvider.ts';

const execFileAsync = promisify(execFile);

/**
 * Deterministic mock adapter for automated testing when external video
 * generation provider credentials are not configured. Never claims live AI.
 */
export class MockVideoProvider implements VideoGenerationProvider {
  public readonly providerKey = 'mock' as const;
  private jobs = new Map<string, { req: ProviderSubmitRequest; cancelled: boolean }>();

  public isConfigured(): boolean {
    return true;
  }

  public async submitGeneration(req: ProviderSubmitRequest): Promise<ProviderSubmitResult> {
    const providerJobId = `mock-vgen-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.jobs.set(providerJobId, { req, cancelled: false });
    return {
      providerJobId,
      status: 'QUEUED',
      executionMode: 'deterministic-mock',
    };
  }

  public async pollGeneration(providerJobId: string): Promise<ProviderPollResult> {
    const entry = this.jobs.get(providerJobId);
    if (!entry) {
      return { providerJobId, status: 'FAILED', errorMessage: 'Mock job not found.' };
    }
    if (entry.cancelled) {
      return { providerJobId, status: 'CANCELLED' };
    }

    const ffmpegPath = await resolveFfmpegPath();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zunowave-vgen-mock-'));
    try {
      const outPath = path.join(tmpDir, 'mock_gen.mp4');
      const dims =
        entry.req.aspectRatio === '9:16'
          ? '720x1280'
          : entry.req.aspectRatio === '1:1'
            ? '720x720'
            : entry.req.aspectRatio === '4:5'
              ? '720x900'
              : '1280x720';
      const dur = Math.min(2, entry.req.durationSec);
      await execFileAsync(ffmpegPath, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=purple:s=${dims}:r=30:d=${dur}`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=330:sample_rate=48000:duration=${dur}`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        outPath,
      ]);
      const localMockBuffer = await fs.readFile(outPath);
      return {
        providerJobId,
        status: 'SUCCEEDED',
        localMockBuffer,
      };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  public async cancelGeneration(providerJobId: string): Promise<boolean> {
    const entry = this.jobs.get(providerJobId);
    if (entry) {
      entry.cancelled = true;
      return true;
    }
    return false;
  }
}
