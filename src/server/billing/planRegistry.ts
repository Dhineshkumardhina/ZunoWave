import { prisma } from '../db/prisma.ts';

export type PlanCode = 'FREE_TRIAL' | 'PERSONAL' | 'BUSINESS' | 'AGENCY';
export type BillingInterval = 'MONTHLY' | 'ANNUAL';

export interface EntitlementDefinition {
  maxMembers: number;
  maxProjects: number;
  storageQuotaMb: number;
  maxConcurrentJobs: number;
  allowAgentExecution: boolean;
  allowAiText: boolean;
  allowAiImage: boolean;
  allowAiVideo: boolean;
  allowVoiceGeneration: boolean;
  allowTranscription: boolean;
  allowMultilingualDubbing: boolean;
  maxExportResolution: '480p' | '720p' | '1080p' | '4K';
  maxRenderDurationSec: number;
  maxSocialAccounts: number;
  maxPublishingSchedules: number;
  analyticsHistoryDays: number;
  allowPremiumProviders: boolean;
}

const PLAN_SPECS: Array<{
  code: PlanCode;
  name: string;
  description: string;
  tierRank: number;
  monthlyMinorUsd: number;
  annualMinorUsd: number;
  includedCredits: bigint;
  trialDays: number;
  entitlements: EntitlementDefinition;
}> = [
  {
    code: 'FREE_TRIAL',
    name: 'Free Trial',
    description: '14-day evaluation tier with limited projects and 720p rendering.',
    tierRank: 0,
    monthlyMinorUsd: 0,
    annualMinorUsd: 0,
    includedCredits: 500n,
    trialDays: 14,
    entitlements: {
      maxMembers: 2,
      maxProjects: 2,
      storageQuotaMb: 512,
      maxConcurrentJobs: 1,
      allowAgentExecution: true,
      allowAiText: true,
      allowAiImage: false,
      allowAiVideo: false,
      allowVoiceGeneration: true,
      allowTranscription: true,
      allowMultilingualDubbing: false,
      maxExportResolution: '720p',
      maxRenderDurationSec: 120,
      maxSocialAccounts: 1,
      maxPublishingSchedules: 5,
      analyticsHistoryDays: 7,
      allowPremiumProviders: false,
    },
  },
  {
    code: 'PERSONAL',
    name: 'Personal Creator',
    description: 'For individual creators and freelancers.',
    tierRank: 1,
    monthlyMinorUsd: 3900,
    annualMinorUsd: 39000,
    includedCredits: 5000n,
    trialDays: 0,
    entitlements: {
      maxMembers: 1,
      maxProjects: 15,
      storageQuotaMb: 10240,
      maxConcurrentJobs: 2,
      allowAgentExecution: true,
      allowAiText: true,
      allowAiImage: true,
      allowAiVideo: true,
      allowVoiceGeneration: true,
      allowTranscription: true,
      allowMultilingualDubbing: true,
      maxExportResolution: '1080p',
      maxRenderDurationSec: 600,
      maxSocialAccounts: 3,
      maxPublishingSchedules: 50,
      analyticsHistoryDays: 90,
      allowPremiumProviders: false,
    },
  },
  {
    code: 'BUSINESS',
    name: 'Business Pro',
    description: 'For startups and internal marketing teams.',
    tierRank: 2,
    monthlyMinorUsd: 14900,
    annualMinorUsd: 149000,
    includedCredits: 25000n,
    trialDays: 0,
    entitlements: {
      maxMembers: 8,
      maxProjects: 100,
      storageQuotaMb: 102400,
      maxConcurrentJobs: 5,
      allowAgentExecution: true,
      allowAiText: true,
      allowAiImage: true,
      allowAiVideo: true,
      allowVoiceGeneration: true,
      allowTranscription: true,
      allowMultilingualDubbing: true,
      maxExportResolution: '4K',
      maxRenderDurationSec: 1800,
      maxSocialAccounts: 12,
      maxPublishingSchedules: 500,
      analyticsHistoryDays: 365,
      allowPremiumProviders: true,
    },
  },
  {
    code: 'AGENCY',
    name: 'Agency Scale',
    description: 'For agencies managing multiple clients and high-volume production.',
    tierRank: 3,
    monthlyMinorUsd: 39900,
    annualMinorUsd: 399000,
    includedCredits: 80000n,
    trialDays: 0,
    entitlements: {
      maxMembers: 25,
      maxProjects: 500,
      storageQuotaMb: 512000,
      maxConcurrentJobs: 15,
      allowAgentExecution: true,
      allowAiText: true,
      allowAiImage: true,
      allowAiVideo: true,
      allowVoiceGeneration: true,
      allowTranscription: true,
      allowMultilingualDubbing: true,
      maxExportResolution: '4K',
      maxRenderDurationSec: 3600,
      maxSocialAccounts: 50,
      maxPublishingSchedules: 2000,
      analyticsHistoryDays: 365,
      allowPremiumProviders: true,
    },
  },
];

function toEntitlementRows(planVersionId: string, ent: EntitlementDefinition) {
  return Object.entries(ent).map(([featureKey, value]) => ({
    planVersionId,
    featureKey,
    intLimit: typeof value === 'number' ? value : null,
    boolEnabled: typeof value === 'boolean' ? value : null,
    stringValue: typeof value === 'string' ? value : null,
  }));
}

let seeded = false;

export async function ensureBillingPlansSeeded() {
  if (seeded) return;
  for (const spec of PLAN_SPECS) {
    const plan = await prisma.subscriptionPlan.upsert({
      where: { code: spec.code },
      update: { name: spec.name, description: spec.description, tierRank: spec.tierRank },
      create: {
        code: spec.code,
        name: spec.name,
        description: spec.description,
        tierRank: spec.tierRank,
      },
    });

    for (const interval of ['MONTHLY', 'ANNUAL'] as const) {
      const amountMinor = interval === 'MONTHLY' ? spec.monthlyMinorUsd : spec.annualMinorUsd;
      const pv = await prisma.planVersion.upsert({
        where: {
          planId_versionNumber_billingInterval: {
            planId: plan.id,
            versionNumber: 1,
            billingInterval: interval,
          },
        },
        update: {
          amountMinor,
          includedCredits: spec.includedCredits,
          trialDays: spec.trialDays,
        },
        create: {
          planId: plan.id,
          versionNumber: 1,
          billingInterval: interval,
          currency: 'USD',
          amountMinor,
          includedCredits: spec.includedCredits,
          trialDays: spec.trialDays,
          isCurrent: true,
        },
      });

      const rows = toEntitlementRows(pv.id, spec.entitlements);
      for (const row of rows) {
        await prisma.featureEntitlement.upsert({
          where: {
            planVersionId_featureKey: {
              planVersionId: row.planVersionId,
              featureKey: row.featureKey,
            },
          },
          update: {
            intLimit: row.intLimit,
            boolEnabled: row.boolEnabled,
            stringValue: row.stringValue,
          },
          create: row,
        });
      }
    }
  }
  seeded = true;
}

export async function listSubscriptionPlans() {
  await ensureBillingPlansSeeded();
  return prisma.subscriptionPlan.findMany({
    where: { isActive: true },
    orderBy: { tierRank: 'asc' },
    include: {
      versions: {
        where: { isCurrent: true },
        include: { entitlements: true },
      },
    },
  });
}
