import type { NextFunction, Response } from 'express';
import { type TenantAuthenticatedRequest } from '../authz/middleware.ts';
import { assertNotInRecoveryMode } from '../config/env.ts';
import { withTenantDb } from '../db/prisma.ts';
import { HttpError } from '../http/errors.ts';
import { ensureBillingPlansSeeded, type EntitlementDefinition } from './planRegistry.ts';

const RESOLUTION_RANK: Record<string, number> = {
  '480p': 1,
  '720p': 2,
  '1080p': 3,
  '4K': 4,
};

const IMPLICIT_DEV_ENTITLEMENTS: EntitlementDefinition = {
  maxMembers: 25,
  maxProjects: 100,
  storageQuotaMb: 102400,
  maxConcurrentJobs: 10,
  allowAgentExecution: true,
  allowAiText: true,
  allowAiImage: true,
  allowAiVideo: true,
  allowVoiceGeneration: true,
  allowTranscription: true,
  allowMultilingualDubbing: true,
  maxExportResolution: '4K',
  maxRenderDurationSec: 3600,
  maxSocialAccounts: 25,
  maxPublishingSchedules: 500,
  analyticsHistoryDays: 365,
  allowPremiumProviders: true,
};

export interface ResolvedEntitlements {
  hasExplicitSubscription: boolean;
  subscriptionStatus: string;
  planCode: string;
  entitlements: EntitlementDefinition;
}

export async function getWorkspaceEntitlements(
  workspaceId: string
): Promise<ResolvedEntitlements> {
  await ensureBillingPlansSeeded();

  return withTenantDb(workspaceId, async (tx) => {
    const sub = await tx.subscription.findFirst({
      orderBy: { createdAt: 'desc' },
      include: {
        planVersion: {
          include: { plan: true, entitlements: true },
        },
      },
    });

    if (!sub) {
      return {
        hasExplicitSubscription: false,
        subscriptionStatus: 'UNSUBSCRIBED_SANDBOX_DEFAULT',
        planCode: 'SANDBOX_DEFAULT',
        entitlements: IMPLICIT_DEV_ENTITLEMENTS,
      };
    }

    // Expired, cancelled, or paused subscriptions block paid/active entitlements
    if (sub.status === 'EXPIRED' || sub.status === 'CANCELLED' || sub.status === 'PAUSED') {
      return {
        hasExplicitSubscription: true,
        subscriptionStatus: sub.status,
        planCode: sub.planVersion.plan.code,
        entitlements: {
          maxMembers: 1,
          maxProjects: 0,
          storageQuotaMb: 0,
          maxConcurrentJobs: 0,
          allowAgentExecution: false,
          allowAiText: false,
          allowAiImage: false,
          allowAiVideo: false,
          allowVoiceGeneration: false,
          allowTranscription: false,
          allowMultilingualDubbing: false,
          maxExportResolution: '480p',
          maxRenderDurationSec: 0,
          maxSocialAccounts: 0,
          maxPublishingSchedules: 0,
          analyticsHistoryDays: 0,
          allowPremiumProviders: false,
        },
      };
    }

    const map = new Map<string, { intLimit: number | null; boolEnabled: boolean | null; stringValue: string | null }>();
    for (const row of sub.planVersion.entitlements) {
      map.set(row.featureKey, row);
    }

    const getInt = (k: keyof EntitlementDefinition, def: number) => map.get(k)?.intLimit ?? def;
    const getBool = (k: keyof EntitlementDefinition, def: boolean) => map.get(k)?.boolEnabled ?? def;
    const getStr = (k: keyof EntitlementDefinition, def: string) => map.get(k)?.stringValue ?? def;

    return {
      hasExplicitSubscription: true,
      subscriptionStatus: sub.status,
      planCode: sub.planVersion.plan.code,
      entitlements: {
        maxMembers: getInt('maxMembers', 1),
        maxProjects: getInt('maxProjects', 2),
        storageQuotaMb: getInt('storageQuotaMb', 512),
        maxConcurrentJobs: getInt('maxConcurrentJobs', 1),
        allowAgentExecution: getBool('allowAgentExecution', true),
        allowAiText: getBool('allowAiText', true),
        allowAiImage: getBool('allowAiImage', false),
        allowAiVideo: getBool('allowAiVideo', false),
        allowVoiceGeneration: getBool('allowVoiceGeneration', true),
        allowTranscription: getBool('allowTranscription', true),
        allowMultilingualDubbing: getBool('allowMultilingualDubbing', false),
        maxExportResolution: getStr('maxExportResolution', '720p') as EntitlementDefinition['maxExportResolution'],
        maxRenderDurationSec: getInt('maxRenderDurationSec', 120),
        maxSocialAccounts: getInt('maxSocialAccounts', 1),
        maxPublishingSchedules: getInt('maxPublishingSchedules', 5),
        analyticsHistoryDays: getInt('analyticsHistoryDays', 7),
        allowPremiumProviders: getBool('allowPremiumProviders', false),
      },
    };
  });
}

export type EntitlementCheck =
  | { kind: 'CREATE_PROJECT' }
  | { kind: 'INVITE_MEMBER' }
  | { kind: 'UPLOAD_MEDIA'; additionalBytes: number }
  | { kind: 'RENDER_RESOLUTION'; resolution: string; durationSec?: number }
  | { kind: 'FEATURE'; feature: keyof Pick<EntitlementDefinition, 'allowAgentExecution' | 'allowAiText' | 'allowAiImage' | 'allowAiVideo' | 'allowVoiceGeneration' | 'allowTranscription' | 'allowMultilingualDubbing' | 'allowPremiumProviders'> }
  | { kind: 'CONNECT_SOCIAL_ACCOUNT' }
  | { kind: 'SCHEDULE_PUBLISH' }
  | { kind: 'CONCURRENT_JOBS' };

export async function assertWorkspaceEntitlement(workspaceId: string, check: EntitlementCheck) {
  const resolved = await getWorkspaceEntitlements(workspaceId);
  if (!resolved.hasExplicitSubscription) {
    return resolved;
  }

  if (
    resolved.subscriptionStatus === 'EXPIRED' ||
    resolved.subscriptionStatus === 'CANCELLED' ||
    resolved.subscriptionStatus === 'PAUSED'
  ) {
    throw new HttpError(
      403,
      'SUBSCRIPTION_INACTIVE',
      `Workspace subscription is ${resolved.subscriptionStatus}. Renew or reactivate your plan to perform this action.`
    );
  }

  const ent = resolved.entitlements;

  if (check.kind === 'CREATE_PROJECT') {
    const count = await withTenantDb(workspaceId, (tx) =>
      tx.project.count({ where: { deletedAt: null } })
    );
    if (count >= ent.maxProjects) {
      throw new HttpError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        `Plan ${resolved.planCode} allows up to ${ent.maxProjects} active projects.`
      );
    }
  } else if (check.kind === 'INVITE_MEMBER') {
    const count = await withTenantDb(workspaceId, (tx) => tx.workspaceMembership.count());
    if (count >= ent.maxMembers) {
      throw new HttpError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        `Plan ${resolved.planCode} allows up to ${ent.maxMembers} workspace members.`
      );
    }
  } else if (check.kind === 'UPLOAD_MEDIA') {
    const agg = await withTenantDb(workspaceId, (tx) =>
      tx.mediaAsset.aggregate({ _sum: { byteSize: true } })
    );
    const usedMb = (Number(agg._sum?.byteSize ?? 0) + check.additionalBytes) / (1024 * 1024);
    if (usedMb > ent.storageQuotaMb) {
      throw new HttpError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        `Plan ${resolved.planCode} storage quota (${ent.storageQuotaMb} MB) exceeded.`
      );
    }
  } else if (check.kind === 'RENDER_RESOLUTION') {
    const reqRank = RESOLUTION_RANK[check.resolution] ?? 2;
    const maxRank = RESOLUTION_RANK[ent.maxExportResolution] ?? 2;
    if (reqRank > maxRank) {
      throw new HttpError(
        403,
        'ENTITLEMENT_FEATURE_RESTRICTED',
        `Plan ${resolved.planCode} supports up to ${ent.maxExportResolution} export resolution (requested ${check.resolution}).`
      );
    }
    if (check.durationSec && check.durationSec > ent.maxRenderDurationSec) {
      throw new HttpError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        `Plan ${resolved.planCode} supports render durations up to ${ent.maxRenderDurationSec}s.`
      );
    }
  } else if (check.kind === 'FEATURE') {
    if (!ent[check.feature]) {
      throw new HttpError(
        403,
        'ENTITLEMENT_FEATURE_RESTRICTED',
        `Feature ${check.feature} is not included in plan ${resolved.planCode}.`
      );
    }
  } else if (check.kind === 'CONNECT_SOCIAL_ACCOUNT') {
    const count = await withTenantDb(workspaceId, (tx) =>
      tx.socialAccountConnection.count({ where: { status: { not: 'REVOKED' } } })
    );
    if (count >= ent.maxSocialAccounts) {
      throw new HttpError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        `Plan ${resolved.planCode} allows up to ${ent.maxSocialAccounts} connected social accounts.`
      );
    }
  } else if (check.kind === 'SCHEDULE_PUBLISH') {
    const count = await withTenantDb(workspaceId, (tx) =>
      tx.publishingSchedule.count({ where: { status: 'SCHEDULED' } })
    );
    if (count >= ent.maxPublishingSchedules) {
      throw new HttpError(
        403,
        'ENTITLEMENT_LIMIT_EXCEEDED',
        `Plan ${resolved.planCode} allows up to ${ent.maxPublishingSchedules} active scheduled posts.`
      );
    }
  } else if (check.kind === 'CONCURRENT_JOBS') {
    const active = await withTenantDb(workspaceId, (tx) =>
      tx.mediaProcessingJob.count({ where: { status: { in: ['QUEUED', 'PROCESSING'] } } })
    );
    if (active >= ent.maxConcurrentJobs) {
      throw new HttpError(
        429,
        'ENTITLEMENT_CONCURRENT_JOB_LIMIT',
        `Plan ${resolved.planCode} allows up to ${ent.maxConcurrentJobs} concurrent processing jobs.`
      );
    }
  }

  return resolved;
}

/**
 * Express middleware enforcing a feature entitlement on mutating POST requests
 * (excluding cancellation endpoints so users can always abort jobs).
 */
export function requireFeatureEntitlement(
  feature: Extract<EntitlementCheck, { kind: 'FEATURE' }>['feature']
) {
  return async (req: TenantAuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      if (
        req.method === 'POST' &&
        !req.path.endsWith('/cancel') &&
        req.workspaceContext?.workspaceId
      ) {
        await assertWorkspaceEntitlement(req.workspaceContext.workspaceId, {
          kind: 'FEATURE',
          feature,
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Express middleware blocking mutating external operations while ZUNOWAVE_RECOVERY_MODE=true.
 */
export function requireRecoveryGuard(operation: string) {
  return (req: TenantAuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
        assertNotInRecoveryMode(operation);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
