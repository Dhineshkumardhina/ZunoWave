import { VideoExportJobSpec } from '../types';

export interface VideoProcessingBackend {
  createExportJobSpec(input: Omit<VideoExportJobSpec, 'id' | 'status' | 'createdAt'>): VideoExportJobSpec;
  isBackendConnected(): boolean;
}

/**
 * Service interface prepared for a future server-side FFmpeg worker.
 * Actual trimming, transcoding, subtitle burn-in, and rendering are NOT
 * executed in the browser or faked as completed.
 */
export const videoProcessingService: VideoProcessingBackend = {
  isBackendConnected(): boolean {
    return false;
  },

  createExportJobSpec(input): VideoExportJobSpec {
    return {
      ...input,
      id: `ffmpeg-job-${Date.now()}`,
      status: 'Awaiting FFmpeg Backend',
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
  },
};
