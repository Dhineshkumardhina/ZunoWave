import { describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma.ts';
import { assertNotInRecoveryMode } from '../config/env.ts';
import { assertWorkspaceEntitlement } from './entitlementService.ts';
import { ensureBillingPlansSeeded } from './planRegistry.ts';

describe.skipIf(!process.env.DATABASE_URL)(
  'Phase 12A Complete Entitlement & Recovery Enforcement',
  () => {
    it('blocks expired subscriptions across all paid features and concurrent jobs', async () => {
      await ensureBillingPlansSeeded();
      const unique = `ent12a_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const user = await prisma.user.create({
        data: { email: `${unique}@test.zunowave.local`, name: 'Entitlement Tester' },
      });
      const ws = await prisma.workspace.create({
        data: { name: `Ent WS ${unique}`, slug: unique, type: 'BUSINESS', ownerId: user.id },
      });

      try {
        const planVersion = await prisma.planVersion.findFirstOrThrow();
        await prisma.subscription.create({
          data: {
            workspaceId: ws.id,
            planVersionId: planVersion.id,
            status: 'EXPIRED',
            currentPeriodStart: new Date(Date.now() - 31 * 86400_000),
            currentPeriodEnd: new Date(Date.now() - 86400_000),
          },
        });

        for (const feature of [
          'allowAiText',
          'allowAgentExecution',
          'allowAiVideo',
          'allowVoiceGeneration',
          'allowTranscription',
          'allowMultilingualDubbing',
        ] as const) {
          await expect(
            assertWorkspaceEntitlement(ws.id, { kind: 'FEATURE', feature })
          ).rejects.toThrow(/EXPIRED/i);
        }

        await expect(
          assertWorkspaceEntitlement(ws.id, { kind: 'CONCURRENT_JOBS' })
        ).rejects.toThrow(/EXPIRED/i);
      } finally {
        await prisma.workspace.delete({ where: { id: ws.id } }).catch(() => {});
        await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
      }
    });

    it('blocks publishing and analytics even when feature flags are enabled if recovery mode is active', () => {
      const prevRec = process.env.ZUNOWAVE_RECOVERY_MODE;
      const prevPub = process.env.FEATURE_LIVE_SOCIAL_PUBLISHING;
      process.env.ZUNOWAVE_RECOVERY_MODE = 'true';
      process.env.FEATURE_LIVE_SOCIAL_PUBLISHING = 'true';
      try {
        expect(() => assertNotInRecoveryMode('publishing_external_action')).toThrow(
          /recovery mode is active/i
        );
        expect(() => assertNotInRecoveryMode('analytics_live_sync')).toThrow(
          /recovery mode is active/i
        );
      } finally {
        process.env.ZUNOWAVE_RECOVERY_MODE = prevRec;
        process.env.FEATURE_LIVE_SOCIAL_PUBLISHING = prevPub;
      }
    });
  }
);
