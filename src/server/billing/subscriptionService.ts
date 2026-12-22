import { prisma, withTenantDb } from '../db/prisma.ts';
import { HttpError } from '../http/errors.ts';
import {
  ensureBillingPlansSeeded,
  type BillingInterval,
  type PlanCode,
} from './planRegistry.ts';

export type SubscriptionStatus =
  | 'TRIALING'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'GRACE_PERIOD'
  | 'PAUSED'
  | 'CANCELLED'
  | 'EXPIRED';

const GRACE_PERIOD_DAYS = 7;

async function resolvePlanVersion(planCode: PlanCode, interval: BillingInterval) {
  await ensureBillingPlansSeeded();
  const plan = await prisma.subscriptionPlan.findUnique({ where: { code: planCode } });
  if (!plan) throw new HttpError(404, 'PLAN_NOT_FOUND', `Plan ${planCode} not found.`);

  const pv = await prisma.planVersion.findFirst({
    where: { planId: plan.id, billingInterval: interval, isCurrent: true },
    include: { plan: true },
  });
  if (!pv) {
    throw new HttpError(
      404,
      'PLAN_VERSION_NOT_FOUND',
      `No current ${interval} version found for plan ${planCode}.`
    );
  }
  return pv;
}

function addInterval(start: Date, interval: BillingInterval): Date {
  const end = new Date(start);
  if (interval === 'ANNUAL') {
    end.setUTCFullYear(end.getUTCFullYear() + 1);
  } else {
    end.setUTCMonth(end.getUTCMonth() + 1);
  }
  return end;
}

export async function startTrialSubscription(params: {
  workspaceId: string;
  userId: string;
  trialDays?: number;
}) {
  const pv = await resolvePlanVersion('FREE_TRIAL', 'MONTHLY');
  const now = new Date();
  const trialEnd = new Date(now.getTime() + (params.trialDays ?? pv.trialDays ?? 14) * 86_400_000);

  return withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.subscription.findFirst({
      where: { status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] } },
    });
    if (existing) {
      throw new HttpError(409, 'SUBSCRIPTION_EXISTS', 'Workspace already has an active/trial subscription.');
    }

    const sub = await tx.subscription.create({
      data: {
        workspaceId: params.workspaceId,
        planVersionId: pv.id,
        provider: 'SANDBOX',
        status: 'TRIALING',
        isSimulated: true,
        currentPeriodStart: now,
        currentPeriodEnd: trialEnd,
        trialEndsAt: trialEnd,
      },
      include: { planVersion: { include: { plan: true } } },
    });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: 'SUBSCRIPTION_TRIAL_STARTED',
        metadataJson: { subscriptionId: sub.id, planCode: 'FREE_TRIAL', trialEndsAt: trialEnd.toISOString() },
      },
    });

    return sub;
  });
}

export async function activateSubscription(params: {
  workspaceId: string;
  userId: string;
  planCode: PlanCode;
  billingInterval: BillingInterval;
  provider?: string;
}) {
  const pv = await resolvePlanVersion(params.planCode, params.billingInterval);
  const now = new Date();
  const periodEnd = addInterval(now, params.billingInterval);

  return withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.subscription.findFirst({ orderBy: { createdAt: 'desc' } });
    const sub = existing
      ? await tx.subscription.update({
          where: { id: existing.id },
          data: {
            planVersionId: pv.id,
            pendingPlanVersionId: null,
            provider: params.provider ?? 'SANDBOX',
            status: 'ACTIVE',
            isSimulated: true,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            graceEndsAt: null,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            pausedAt: null,
          },
          include: { planVersion: { include: { plan: true } } },
        })
      : await tx.subscription.create({
          data: {
            workspaceId: params.workspaceId,
            planVersionId: pv.id,
            provider: params.provider ?? 'SANDBOX',
            status: 'ACTIVE',
            isSimulated: true,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
          },
          include: { planVersion: { include: { plan: true } } },
        });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: 'SUBSCRIPTION_ACTIVATED',
        metadataJson: {
          subscriptionId: sub.id,
          planCode: params.planCode,
          billingInterval: params.billingInterval,
          isSimulated: true,
        },
      },
    });

    return sub;
  });
}

export async function changeSubscriptionPlan(params: {
  workspaceId: string;
  userId: string;
  targetPlanCode: PlanCode;
  billingInterval: BillingInterval;
  mode: 'UPGRADE' | 'DOWNGRADE';
}) {
  const targetPv = await resolvePlanVersion(params.targetPlanCode, params.billingInterval);

  return withTenantDb(params.workspaceId, async (tx) => {
    const sub = await tx.subscription.findFirst({
      orderBy: { createdAt: 'desc' },
      include: { planVersion: { include: { plan: true } } },
    });
    if (!sub) {
      throw new HttpError(404, 'SUBSCRIPTION_NOT_FOUND', 'No workspace subscription found.');
    }

    if (params.mode === 'UPGRADE' && targetPv.plan.tierRank <= sub.planVersion.plan.tierRank) {
      throw new HttpError(400, 'INVALID_UPGRADE', 'Target plan must be a higher tier than current plan.');
    }
    if (params.mode === 'DOWNGRADE' && targetPv.plan.tierRank >= sub.planVersion.plan.tierRank) {
      throw new HttpError(400, 'INVALID_DOWNGRADE', 'Target plan must be a lower tier than current plan.');
    }

    // Upgrades apply immediately; downgrades preserve all existing customer data & schedule at period end (or update immediately if requested)
    const updated =
      params.mode === 'UPGRADE'
        ? await tx.subscription.update({
            where: { id: sub.id },
            data: {
              planVersionId: targetPv.id,
              pendingPlanVersionId: null,
              status: 'ACTIVE',
              cancelAtPeriodEnd: false,
            },
            include: { planVersion: { include: { plan: true } } },
          })
        : await tx.subscription.update({
            where: { id: sub.id },
            data: {
              pendingPlanVersionId: targetPv.id,
            },
            include: { planVersion: { include: { plan: true } }, pendingPlanVersion: { include: { plan: true } } },
          });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: params.mode === 'UPGRADE' ? 'SUBSCRIPTION_UPGRADED' : 'SUBSCRIPTION_DOWNGRADE_SCHEDULED',
        metadataJson: {
          subscriptionId: sub.id,
          fromPlan: sub.planVersion.plan.code,
          toPlan: params.targetPlanCode,
          preservesExistingData: true,
        },
      },
    });

    return updated;
  });
}

export async function renewSubscription(workspaceId: string, actorUserId?: string) {
  return withTenantDb(workspaceId, async (tx) => {
    const sub = await tx.subscription.findFirst({
      orderBy: { createdAt: 'desc' },
      include: { planVersion: true, pendingPlanVersion: true },
    });
    if (!sub) throw new HttpError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found.');

    if (sub.cancelAtPeriodEnd) {
      const expired = await tx.subscription.update({
        where: { id: sub.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await tx.billingAuditEvent.create({
        data: {
          workspaceId,
          actorUserId: actorUserId ?? null,
          eventType: 'SUBSCRIPTION_CANCELLED_AT_PERIOD_END',
          metadataJson: { subscriptionId: sub.id },
        },
      });
      return expired;
    }

    const effectivePv = sub.pendingPlanVersion ?? sub.planVersion;
    const nextStart = sub.currentPeriodEnd;
    const nextEnd = addInterval(nextStart, effectivePv.billingInterval as BillingInterval);

    const renewed = await tx.subscription.update({
      where: { id: sub.id },
      data: {
        planVersionId: effectivePv.id,
        pendingPlanVersionId: null,
        status: 'ACTIVE',
        currentPeriodStart: nextStart,
        currentPeriodEnd: nextEnd,
        graceEndsAt: null,
      },
      include: { planVersion: { include: { plan: true } } },
    });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId,
        actorUserId: actorUserId ?? null,
        eventType: 'SUBSCRIPTION_RENEWED',
        metadataJson: { subscriptionId: sub.id, nextPeriodEnd: nextEnd.toISOString() },
      },
    });

    return renewed;
  });
}

export async function requestSubscriptionCancellation(params: {
  workspaceId: string;
  userId: string;
  immediate?: boolean;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const sub = await tx.subscription.findFirst({ orderBy: { createdAt: 'desc' } });
    if (!sub) throw new HttpError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found.');

    const updated = params.immediate
      ? await tx.subscription.update({
          where: { id: sub.id },
          data: { status: 'CANCELLED', cancelAtPeriodEnd: true, cancelledAt: new Date() },
        })
      : await tx.subscription.update({
          where: { id: sub.id },
          data: { cancelAtPeriodEnd: true },
        });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: params.immediate ? 'SUBSCRIPTION_CANCELLED_IMMEDIATE' : 'SUBSCRIPTION_CANCEL_REQUESTED',
        metadataJson: { subscriptionId: sub.id, immediate: Boolean(params.immediate) },
      },
    });

    return updated;
  });
}

export async function transitionSubscriptionPaymentFailure(params: {
  workspaceId: string;
  stage: 'PAST_DUE' | 'GRACE_PERIOD' | 'EXPIRED';
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const sub = await tx.subscription.findFirst({ orderBy: { createdAt: 'desc' } });
    if (!sub) throw new HttpError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found.');

    const now = new Date();
    const updated = await tx.subscription.update({
      where: { id: sub.id },
      data: {
        status: params.stage,
        graceEndsAt:
          params.stage === 'GRACE_PERIOD'
            ? new Date(now.getTime() + GRACE_PERIOD_DAYS * 86_400_000)
            : sub.graceEndsAt,
      },
    });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        eventType: `SUBSCRIPTION_${params.stage}`,
        metadataJson: { subscriptionId: sub.id },
      },
    });

    return updated;
  });
}

export async function expireDueSubscriptions(workspaceId: string, now = new Date()) {
  return withTenantDb(workspaceId, async (tx) => {
    const dueTrials = await tx.subscription.findMany({
      where: { status: 'TRIALING', trialEndsAt: { lte: now } },
    });
    const dueGrace = await tx.subscription.findMany({
      where: { status: 'GRACE_PERIOD', graceEndsAt: { lte: now } },
    });

    const expiredIds: string[] = [];
    for (const s of [...dueTrials, ...dueGrace]) {
      await tx.subscription.update({
        where: { id: s.id },
        data: { status: 'EXPIRED' },
      });
      await tx.billingAuditEvent.create({
        data: {
          workspaceId,
          eventType: 'SUBSCRIPTION_EXPIRED',
          metadataJson: { subscriptionId: s.id, previousStatus: s.status },
        },
      });
      expiredIds.push(s.id);
    }
    return { expiredCount: expiredIds.length, expiredIds };
  });
}

export async function pauseOrResumeSubscription(params: {
  workspaceId: string;
  userId: string;
  action: 'PAUSE' | 'RESUME';
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const sub = await tx.subscription.findFirst({ orderBy: { createdAt: 'desc' } });
    if (!sub) throw new HttpError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found.');

    const updated = await tx.subscription.update({
      where: { id: sub.id },
      data:
        params.action === 'PAUSE'
          ? { status: 'PAUSED', pausedAt: new Date() }
          : { status: 'ACTIVE', pausedAt: null },
    });

    await tx.billingAuditEvent.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        eventType: params.action === 'PAUSE' ? 'SUBSCRIPTION_PAUSED' : 'SUBSCRIPTION_RESUMED',
        metadataJson: { subscriptionId: sub.id },
      },
    });
    return updated;
  });
}
