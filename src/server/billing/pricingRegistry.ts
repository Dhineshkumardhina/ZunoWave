import { prisma } from '../db/prisma.ts';
import { assertNotInRecoveryMode } from '../config/env.ts';
import { HttpError } from '../http/errors.ts';

export const METERED_RESOURCE_TYPES = [
  'AI_INPUT_TOKENS',
  'AI_OUTPUT_TOKENS',
  'AI_CACHED_TOKENS',
  'IMAGE_GENERATION',
  'VIDEO_GENERATION_SEC',
  'TTS_CHARS',
  'TRANSCRIPTION_SEC',
  'TRANSLATION_CHARS',
  'DUBBING_SEC',
  'AGENT_EXECUTION',
  'CPU_RENDER_SEC',
  'GPU_RENDER_SEC',
  'MEDIA_STORAGE_MB',
  'NETWORK_EGRESS_MB',
  'BACKGROUND_JOB',
] as const;

export type MeteredResourceType = (typeof METERED_RESOURCE_TYPES)[number];

const DEFAULT_PRICING: Array<{
  resourceType: MeteredResourceType;
  unit: string;
  creditsPerUnit: number;
  estMicroUsdPerUnit: bigint;
}> = [
  { resourceType: 'AI_INPUT_TOKENS', unit: '1k_tokens', creditsPerUnit: 1, estMicroUsdPerUnit: 150n },
  { resourceType: 'AI_OUTPUT_TOKENS', unit: '1k_tokens', creditsPerUnit: 3, estMicroUsdPerUnit: 600n },
  { resourceType: 'AI_CACHED_TOKENS', unit: '1k_tokens', creditsPerUnit: 1, estMicroUsdPerUnit: 40n },
  { resourceType: 'IMAGE_GENERATION', unit: 'image', creditsPerUnit: 15, estMicroUsdPerUnit: 40_000n },
  { resourceType: 'VIDEO_GENERATION_SEC', unit: 'second', creditsPerUnit: 50, estMicroUsdPerUnit: 100_000n },
  { resourceType: 'TTS_CHARS', unit: '1k_chars', creditsPerUnit: 10, estMicroUsdPerUnit: 15_000n },
  { resourceType: 'TRANSCRIPTION_SEC', unit: 'minute', creditsPerUnit: 4, estMicroUsdPerUnit: 6_000n },
  { resourceType: 'TRANSLATION_CHARS', unit: '1k_chars', creditsPerUnit: 2, estMicroUsdPerUnit: 500n },
  { resourceType: 'DUBBING_SEC', unit: 'minute', creditsPerUnit: 25, estMicroUsdPerUnit: 50_000n },
  { resourceType: 'AGENT_EXECUTION', unit: 'run', creditsPerUnit: 5, estMicroUsdPerUnit: 5_000n },
  { resourceType: 'CPU_RENDER_SEC', unit: 'minute', creditsPerUnit: 3, estMicroUsdPerUnit: 2_000n },
  { resourceType: 'GPU_RENDER_SEC', unit: 'minute', creditsPerUnit: 12, estMicroUsdPerUnit: 20_000n },
  { resourceType: 'MEDIA_STORAGE_MB', unit: 'gb_month', creditsPerUnit: 2, estMicroUsdPerUnit: 23_000n },
  { resourceType: 'NETWORK_EGRESS_MB', unit: 'gb', creditsPerUnit: 2, estMicroUsdPerUnit: 90_000n },
  { resourceType: 'BACKGROUND_JOB', unit: 'job', creditsPerUnit: 1, estMicroUsdPerUnit: 500n },
];

let pricingSeeded = false;
let seedingPromise: Promise<void> | null = null;

export async function ensureUsagePricingSeeded() {
  if (pricingSeeded) return;
  if (!seedingPromise) {
    seedingPromise = (async () => {
      for (const p of DEFAULT_PRICING) {
        await prisma.usagePriceVersion.upsert({
          where: {
            resourceType_versionNumber: {
              resourceType: p.resourceType,
              versionNumber: 1,
            },
          },
          update: {},
          create: {
            resourceType: p.resourceType,
            unit: p.unit,
            creditsPerUnit: p.creditsPerUnit,
            estMicroUsdPerUnit: p.estMicroUsdPerUnit,
            versionNumber: 1,
            isCurrent: true,
          },
        });
      }
      pricingSeeded = true;
    })();
  }
  await seedingPromise;
}

export function assertGenerationNotShutdown() {
  assertNotInRecoveryMode('paid_ai_generation');
  if (process.env.ZUNOWAVE_EMERGENCY_GENERATION_SHUTDOWN === 'true') {
    throw new HttpError(
      503,
      'EMERGENCY_GENERATION_SHUTDOWN',
      'Paid AI/media generation is temporarily paused by administrator emergency shutdown.'
    );
  }
}

export async function getCurrentUsagePrice(resourceType: string) {
  await ensureUsagePricingSeeded();
  const price = await prisma.usagePriceVersion.findFirst({
    where: { resourceType, isCurrent: true },
    orderBy: { versionNumber: 'desc' },
  });
  if (!price) {
    throw new HttpError(
      400,
      'PRICING_VERSION_UNAVAILABLE',
      `No active pricing version configured for resource "${resourceType}". Failing closed.`
    );
  }
  return price;
}
