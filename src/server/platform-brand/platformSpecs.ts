export const SUPPORTED_PLATFORMS = [
  'YOUTUBE',
  'YOUTUBE_SHORTS',
  'INSTAGRAM_REELS',
  'INSTAGRAM_FEED',
  'FACEBOOK',
  'TIKTOK',
  'LINKEDIN',
  'X',
] as const;

export type PlatformKey = (typeof SUPPORTED_PLATFORMS)[number];

export interface PlatformSpecification {
  platform: PlatformKey;
  specVersion: string;
  lastVerifiedAt: string;
  sourceDocUrl: string;
  mandatory: {
    aspectRatios: string[];
    supportedResolutions: string[];
    minDurationSec: number;
    maxDurationSec: number;
    maxFileSizeMb: number;
    supportedCodecs: string[];
    titleMaxChars: number | null;
    descriptionMaxChars: number;
  };
  optionalRecommendations: {
    recommendedAspectRatio: string;
    recommendedDurationRangeSec: [number, number];
    captionGuidance: string;
    safeZoneGuidance: string;
    hashtagLimit: number;
  };
}

export const PLATFORM_SPECIFICATIONS: Record<PlatformKey, PlatformSpecification> = {
  YOUTUBE: {
    platform: 'YOUTUBE',
    specVersion: '2026-12',
    lastVerifiedAt: '2026-12-21',
    sourceDocUrl: 'https://support.google.com/youtube/answer/1722171',
    mandatory: {
      aspectRatios: ['16:9', '4:3'],
      supportedResolutions: ['1280x720', '1920x1080', '3840x2160'],
      minDurationSec: 1,
      maxDurationSec: 43200, // 12 hours (verified accounts)
      maxFileSizeMb: 256000,
      supportedCodecs: ['h264', 'hevc', 'vp9', 'av1'],
      titleMaxChars: 100,
      descriptionMaxChars: 5000,
    },
    optionalRecommendations: {
      recommendedAspectRatio: '16:9',
      recommendedDurationRangeSec: [120, 900],
      captionGuidance: 'Upload SRT/VTT closed captions for searchability and accessibility.',
      safeZoneGuidance: 'Keep lower-third text above bottom 12% player scrub bar.',
      hashtagLimit: 3,
    },
  },
  YOUTUBE_SHORTS: {
    platform: 'YOUTUBE_SHORTS',
    specVersion: '2026-12',
    lastVerifiedAt: '2026-12-21',
    sourceDocUrl: 'https://support.google.com/youtube/answer/10059070',
    mandatory: {
      aspectRatios: ['9:16', '1:1'],
      supportedResolutions: ['1080x1920', '1080x1080'],
      minDurationSec: 1,
      maxDurationSec: 180, // Up to 3 minutes
      maxFileSizeMb: 256000,
      supportedCodecs: ['h264', 'hevc', 'vp9', 'av1'],
      titleMaxChars: 100,
      descriptionMaxChars: 5000,
    },
    optionalRecommendations: {
      recommendedAspectRatio: '9:16',
      recommendedDurationRangeSec: [15, 60],
      captionGuidance: 'Burned-in or synced captions recommended within center safe zone.',
      safeZoneGuidance: 'Avoid bottom 25% (channel/title) and right 15% (action buttons).',
      hashtagLimit: 3,
    },
  },
  INSTAGRAM_REELS: {
    platform: 'INSTAGRAM_REELS',
    specVersion: '2026-12',
    lastVerifiedAt: '2026-12-21',
    sourceDocUrl: 'https://help.instagram.com/1038071743007909',
    mandatory: {
      aspectRatios: ['9:16'],
      supportedResolutions: ['1080x1920', '720x1280'],
      minDurationSec: 3,
      maxDurationSec: 180,
      maxFileSizeMb: 4096,
      supportedCodecs: ['h264', 'hevc'],
      titleMaxChars: null,
      descriptionMaxChars: 2200,
    },
    optionalRecommendations: {
      recommendedAspectRatio: '9:16',
      recommendedDurationRangeSec: [15, 90],
      captionGuidance: 'Keep key captions centered inside the safe zone.',
      safeZoneGuidance: 'Avoid top 14% (~220px), bottom 35% (~450px), and 6% side margins.',
      hashtagLimit: 5,
    },
  },
  INSTAGRAM_FEED: {
    platform: 'INSTAGRAM_FEED',
    specVersion: '2026-12',
    lastVerifiedAt: '2026-12-21',
    sourceDocUrl: 'https://help.instagram.com/1631821640426723',
    mandatory: {
      aspectRatios: ['4:5', '1:1', '16:9'],
      supportedResolutions: ['1080x1350', '1080x1080', '1920x1080'],
      minDurationSec: 3,
      maxDurationSec: 3600,
      maxFileSizeMb: 4096,
      supportedCodecs: ['h264', 'hevc'],
      titleMaxChars: null,
      descriptionMaxChars: 2200,
    },
    optionalRecommendations: {
      recommendedAspectRatio: '4:5',
      recommendedDurationRangeSec: [15, 60],
      captionGuidance: 'Include closed captions for sound-off feed autoplay.',
      safeZoneGuidance: 'Keep primary subject centered for 1:1 profile grid crop.',
      hashtagLimit: 5,
    },
  },
  FACEBOOK: {
    platform: 'FACEBOOK',
    specVersion: '2026-12',
    lastVerifiedAt: '2026-12-21',
    sourceDocUrl: 'https://www.facebook.com/business/help/103816146375741',
    mandatory: {
      aspectRatios: ['16:9', '1:1', '4:5', '9:16'],
      supportedResolutions: ['1280x720', '1920x1080', '1080x1080', '1080x1920'],
      minDurationSec: 1,
      maxDurationSec: 14400, // 240 minutes
      maxFileSizeMb: 10240,
      supportedCodecs: ['h264'],
      titleMaxChars: 255,
      descriptionMaxChars: 63206,
    },
    optionalRecommendations: {
      recommendedAspectRatio: '4:5',
      recommendedDurationRangeSec: [15, 90],
      captionGuidance: 'SRT captions strongly recommended for mobile silent autoplay.',
      safeZoneGuidance: 'Keep text away from bottom 15% caption overlay.',
      hashtagLimit: 3,
    },
  },
  TIKTOK: {
    platform: 'TIKTOK',
    specVersion: '2026-12',
    lastVerifiedAt: '2026-12-21',
    sourceDocUrl: 'https://support.tiktok.com/en/using-tiktok/creating-videos',
    mandatory: {
      aspectRatios: ['9:16'],
      supportedResolutions: ['1080x1920', '720x1280'],
      minDurationSec: 1,
      maxDurationSec: 3600, // Up to 60 min web upload
      maxFileSizeMb: 2048,
      supportedCodecs: ['h264', 'hevc'],
      titleMaxChars: null,
      descriptionMaxChars: 4000,
    },
    optionalRecommendations: {
      recommendedAspectRatio: '9:16',
      recommendedDurationRangeSec: [15, 60],
      captionGuidance: 'Native auto-captions or burned-in center captions.',
      safeZoneGuidance: 'Avoid top 150-200px, right 120-180px, and bottom 250-370px.',
      hashtagLimit: 5,
    },
  },
  LINKEDIN: {
    platform: 'LINKEDIN',
    specVersion: '2026-12',
    lastVerifiedAt: '2026-12-21',
    sourceDocUrl: 'https://www.linkedin.com/help/linkedin/answer/a521941',
    mandatory: {
      aspectRatios: ['16:9', '1:1', '4:5', '9:16'],
      supportedResolutions: ['1920x1080', '1080x1350', '1080x1080', '1080x1920'],
      minDurationSec: 3,
      maxDurationSec: 900, // 15 minutes organic
      maxFileSizeMb: 5120,
      supportedCodecs: ['h264'],
      titleMaxChars: null,
      descriptionMaxChars: 3000,
    },
    optionalRecommendations: {
      recommendedAspectRatio: '4:5',
      recommendedDurationRangeSec: [30, 120],
      captionGuidance: 'SRT captions recommended for B2B silent feed viewing.',
      safeZoneGuidance: 'Keep headlines inside 10% inner margin.',
      hashtagLimit: 3,
    },
  },
  X: {
    platform: 'X',
    specVersion: '2026-12',
    lastVerifiedAt: '2026-12-21',
    sourceDocUrl: 'https://help.x.com/en/using-x/x-videos',
    mandatory: {
      aspectRatios: ['16:9', '1:1', '9:16'],
      supportedResolutions: ['1280x720', '1920x1080', '1080x1920'],
      minDurationSec: 1,
      maxDurationSec: 140, // Standard account limit (2m20s)
      maxFileSizeMb: 512,
      supportedCodecs: ['h264'],
      titleMaxChars: null,
      descriptionMaxChars: 280,
    },
    optionalRecommendations: {
      recommendedAspectRatio: '16:9',
      recommendedDurationRangeSec: [15, 60],
      captionGuidance: 'Include closed captions and concise post copy.',
      safeZoneGuidance: 'Keep central 80% clear for Immersive Media Viewer.',
      hashtagLimit: 2,
    },
  },
};

export function validateAgainstPlatformSpec(params: {
  platform: PlatformKey;
  aspectRatio: string;
  durationSec: number;
  title?: string;
  description?: string;
  codec?: string;
  fileSizeMb?: number;
}) {
  const spec = PLATFORM_SPECIFICATIONS[params.platform];
  const mandatoryFailures: string[] = [];
  const creativeRecommendations: string[] = [];

  if (!spec.mandatory.aspectRatios.includes(params.aspectRatio)) {
    mandatoryFailures.push(
      `Aspect ratio "${params.aspectRatio}" is not supported on ${params.platform} (allowed: ${spec.mandatory.aspectRatios.join(', ')}).`
    );
  }
  if (
    params.durationSec < spec.mandatory.minDurationSec ||
    params.durationSec > spec.mandatory.maxDurationSec
  ) {
    mandatoryFailures.push(
      `Duration ${params.durationSec}s is outside ${params.platform} limits (${spec.mandatory.minDurationSec}s–${spec.mandatory.maxDurationSec}s).`
    );
  }
  if (
    spec.mandatory.titleMaxChars !== null &&
    params.title &&
    params.title.length > spec.mandatory.titleMaxChars
  ) {
    mandatoryFailures.push(
      `Title length (${params.title.length}) exceeds ${spec.mandatory.titleMaxChars} chars.`
    );
  }
  if (
    params.description &&
    params.description.length > spec.mandatory.descriptionMaxChars
  ) {
    mandatoryFailures.push(
      `Description length (${params.description.length}) exceeds ${spec.mandatory.descriptionMaxChars} chars.`
    );
  }
  if (
    params.codec &&
    !spec.mandatory.supportedCodecs.includes(params.codec.toLowerCase())
  ) {
    mandatoryFailures.push(
      `Codec "${params.codec}" not in ${spec.mandatory.supportedCodecs.join(', ')}.`
    );
  }
  if (params.fileSizeMb && params.fileSizeMb > spec.mandatory.maxFileSizeMb) {
    mandatoryFailures.push(
      `File size (${params.fileSizeMb} MB) exceeds ${spec.mandatory.maxFileSizeMb} MB.`
    );
  }

  // Optional creative recommendations
  if (params.aspectRatio !== spec.optionalRecommendations.recommendedAspectRatio) {
    creativeRecommendations.push(
      `Consider ${spec.optionalRecommendations.recommendedAspectRatio} for optimal ${params.platform} viewport coverage.`
    );
  }
  const [recMin, recMax] = spec.optionalRecommendations.recommendedDurationRangeSec;
  if (params.durationSec < recMin || params.durationSec > recMax) {
    creativeRecommendations.push(
      `Recommended creative duration for ${params.platform} is ${recMin}s–${recMax}s (advisory).`
    );
  }

  return {
    platform: params.platform,
    specVersion: spec.specVersion,
    lastVerifiedAt: spec.lastVerifiedAt,
    sourceDocUrl: spec.sourceDocUrl,
    mandatoryCompliant: mandatoryFailures.length === 0,
    mandatoryFailures,
    creativeRecommendations,
  };
}
