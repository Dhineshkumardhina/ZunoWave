export interface AudioEnhancementOptions {
  noiseReduction: boolean;
  voiceIsolation: boolean;
  loudnessNormalization: boolean;
  voiceVolume: number;
  musicBedLevel: number;
}

export interface AudioJobTicket {
  id: string;
  fileName: string;
  summary: string;
  status: 'Queued (Mock Processing State)';
  createdAt: string;
}

/**
 * Service interface prepared for future backend audio DSP / voiceover synthesis.
 * Explicitly flags outputs as mock processing states until server workers exist.
 */
export const audioProcessingService = {
  isBackendConnected(): boolean {
    return false;
  },

  queueEnhancement(fileName: string, options: AudioEnhancementOptions): AudioJobTicket {
    const enabledFlags = [
      options.noiseReduction ? 'Noise Reduction' : null,
      options.voiceIsolation ? 'Voice Isolation' : null,
      options.loudnessNormalization ? '-14 LUFS Norm' : null,
    ].filter(Boolean);

    return {
      id: `aud-job-${Date.now()}`,
      fileName,
      summary: `${enabledFlags.join(', ') || 'Dry pass'} • VO ${options.voiceVolume}% / Bed ${options.musicBedLevel}%`,
      status: 'Queued (Mock Processing State)',
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
  },

  queueVoiceover(profile: string, textLength: number): AudioJobTicket {
    return {
      id: `vo-job-${Date.now()}`,
      fileName: `VO_${profile.split(' ')[0]}_Preview.wav`,
      summary: `Voiceover draft (${textLength} chars) via ${profile}`,
      status: 'Queued (Mock Processing State)',
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
  },
};
