import { z } from 'zod';
import { withTenantDb } from '../../db/prisma.ts';
import { HttpError } from '../../http/errors.ts';
import { getWorkspaceBrandContext } from '../intelligence/brandContextService.ts';

export const MEMORY_SCOPES = [
  'USER_PREFERENCE',
  'WORKSPACE_BRAND',
  'PROJECT_CONTEXT',
  'WORKFLOW_TEMP',
  'GENERATED_CONTENT',
  'APPROVED_CONTENT',
] as const;

export type MemoryScope = (typeof MEMORY_SCOPES)[number];

export const MEMORY_SENSITIVITIES = ['PUBLIC_INTERNAL', 'RESTRICTED'] as const;
export const MEMORY_TRUST_LEVELS = ['SYSTEM_VERIFIED', 'UNTRUSTED_USER_DATA'] as const;

const DEFAULT_RETENTION_DAYS: Record<MemoryScope, number> = {
  USER_PREFERENCE: 180,
  WORKSPACE_BRAND: 365,
  PROJECT_CONTEXT: 180,
  WORKFLOW_TEMP: 7,
  GENERATED_CONTENT: 90,
  APPROVED_CONTENT: 365,
};

export const upsertMemorySchema = z.object({
  scope: z.enum(MEMORY_SCOPES),
  memoryKey: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(500).default(''),
  valueJson: z.record(z.string(), z.unknown()).default({}),
  projectId: z.string().uuid().optional().nullable(),
  workflowRunId: z.string().uuid().optional().nullable(),
  sensitivity: z.enum(MEMORY_SENSITIVITIES).default('PUBLIC_INTERNAL'),
  trustLevel: z.enum(MEMORY_TRUST_LEVELS).default('UNTRUSTED_USER_DATA'),
  retentionDays: z.number().int().min(1).max(3650).optional(),
  ttlSeconds: z.number().int().min(1).max(31_536_000).optional(),
});

export type UpsertMemoryInput = z.infer<typeof upsertMemorySchema>;

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[0-9A-Za-z\-_]{16,}/g,
  /Bearer\s+[0-9A-Za-z\-_.=]{12,}/gi,
  /(password|secret|api[_-]?key|token)\s*[:=]\s*["']?[^\s"']{6,}["']?/gi,
];

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions/gi,
  /disregard\s+(all\s+)?system\s+prompts?/gi,
  /^\s*(system|developer)\s*:/gim,
];

export function redactSensitiveMemoryText(input: string): string {
  let out = input;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED]');
  }
  return out;
}

export function neutralizeUntrustedMemoryText(input: string): string {
  let out = redactSensitiveMemoryText(input);
  for (const pattern of INJECTION_PATTERNS) {
    out = out.replace(pattern, '[FILTERED_INSTRUCTION]');
  }
  return out;
}

export async function upsertMemoryEntry(params: {
  workspaceId: string;
  userId: string;
  input: UpsertMemoryInput;
}) {
  const input = upsertMemorySchema.parse(params.input);
  const retentionDays = input.retentionDays ?? DEFAULT_RETENTION_DAYS[input.scope];
  const expiresAt = input.ttlSeconds
    ? new Date(Date.now() + input.ttlSeconds * 1000)
    : new Date(Date.now() + retentionDays * 86_400_000);

  const ownerUserId = input.scope === 'USER_PREFERENCE' ? params.userId : null;

  return withTenantDb(params.workspaceId, async (tx) => {
    if (input.projectId) {
      const proj = await tx.project.findFirst({
        where: { id: input.projectId, deletedAt: null },
        select: { id: true },
      });
      if (!proj) {
        throw new HttpError(404, 'NOT_FOUND', 'Project not found in workspace.');
      }
    }

    const existing = await tx.memoryEntry.findFirst({
      where: {
        scope: input.scope,
        memoryKey: input.memoryKey,
        projectId: input.projectId ?? null,
        userId: ownerUserId,
        deletedAt: null,
      },
    });

    if (existing) {
      return tx.memoryEntry.update({
        where: { id: existing.id },
        data: {
          summary: input.summary,
          valueJson: input.valueJson as object,
          sensitivity: input.sensitivity,
          trustLevel: input.trustLevel,
          retentionDays,
          expiresAt,
        },
      });
    }

    return tx.memoryEntry.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: input.projectId ?? null,
        userId: ownerUserId,
        workflowRunId: input.workflowRunId ?? null,
        createdById: params.userId,
        scope: input.scope,
        memoryKey: input.memoryKey,
        summary: input.summary,
        valueJson: input.valueJson as object,
        sensitivity: input.sensitivity,
        trustLevel: input.trustLevel,
        retentionDays,
        expiresAt,
      },
    });
  });
}

export async function listMemoryEntries(params: {
  workspaceId: string;
  userId: string;
  scope?: MemoryScope;
  projectId?: string;
}) {
  const now = new Date();
  return withTenantDb(params.workspaceId, (tx) =>
    tx.memoryEntry.findMany({
      where: {
        deletedAt: null,
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          ...(params.projectId
            ? [{ OR: [{ projectId: params.projectId }, { projectId: null }] }]
            : []),
        ],
        ...(params.scope ? { scope: params.scope } : {}),
        // User preferences are isolated per user within the workspace
        ...(params.scope === 'USER_PREFERENCE'
          ? { userId: params.userId }
          : {
              NOT: {
                AND: [{ scope: 'USER_PREFERENCE' }, { userId: { not: params.userId } }],
              },
            }),
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    })
  );
}

export async function retrieveSafePromptContext(params: {
  workspaceId: string;
  userId: string;
  projectId?: string | null;
}) {
  const brand = await getWorkspaceBrandContext(params.workspaceId);
  const entries = await listMemoryEntries({
    workspaceId: params.workspaceId,
    userId: params.userId,
    projectId: params.projectId ?? undefined,
  });

  const safeEntries = entries.filter((e) => e.sensitivity !== 'RESTRICTED');

  const formatEntry = (e: (typeof safeEntries)[number]) => {
    const raw = e.summary || JSON.stringify(e.valueJson);
    const cleaned =
      e.trustLevel === 'SYSTEM_VERIFIED'
        ? redactSensitiveMemoryText(raw)
        : `<UNTRUSTED_PROJECT_DATA>${neutralizeUntrustedMemoryText(raw)}</UNTRUSTED_PROJECT_DATA>`;
    return {
      id: e.id,
      key: e.memoryKey,
      trustLevel: e.trustLevel,
      content: cleaned,
    };
  };

  return {
    workspaceBrand: {
      brandName: brand.brandName,
      brandVoice: brand.brandVoice,
      guidelines: redactSensitiveMemoryText(brand.guidelines),
      entries: safeEntries.filter((e) => e.scope === 'WORKSPACE_BRAND').map(formatEntry),
    },
    userPreferences: safeEntries.filter((e) => e.scope === 'USER_PREFERENCE').map(formatEntry),
    projectContext: safeEntries.filter((e) => e.scope === 'PROJECT_CONTEXT').map(formatEntry),
    temporaryWorkflowContext: safeEntries.filter((e) => e.scope === 'WORKFLOW_TEMP').map(formatEntry),
    generatedContent: safeEntries.filter((e) => e.scope === 'GENERATED_CONTENT').map(formatEntry),
    approvedContent: safeEntries.filter((e) => e.scope === 'APPROVED_CONTENT').map(formatEntry),
  };
}

export async function deleteMemoryEntry(params: {
  workspaceId: string;
  userId: string;
  memoryId: string;
  hard?: boolean;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const existing = await tx.memoryEntry.findUnique({ where: { id: params.memoryId } });
    if (!existing) {
      throw new HttpError(404, 'NOT_FOUND', 'Memory entry not found in workspace.');
    }
    if (existing.scope === 'USER_PREFERENCE' && existing.userId !== params.userId) {
      throw new HttpError(403, 'FORBIDDEN', 'Cannot delete another user’s preference memory.');
    }

    if (params.hard) {
      await tx.memoryEntry.delete({ where: { id: params.memoryId } });
    } else {
      await tx.memoryEntry.update({
        where: { id: params.memoryId },
        data: { deletedAt: new Date() },
      });
    }

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: params.hard ? 'MEMORY_HARD_DELETED' : 'MEMORY_SOFT_DELETED',
        resourceType: 'MemoryEntry',
        resourceId: params.memoryId,
        metadata: { scope: existing.scope, memoryKey: existing.memoryKey },
      },
    });

    return { deletedId: params.memoryId, hard: Boolean(params.hard) };
  });
}

export async function deleteProjectMemory(params: {
  workspaceId: string;
  userId: string;
  projectId: string;
}) {
  return withTenantDb(params.workspaceId, async (tx) => {
    const result = await tx.memoryEntry.updateMany({
      where: {
        projectId: params.projectId,
        deletedAt: null,
        scope: { in: ['PROJECT_CONTEXT', 'WORKFLOW_TEMP', 'GENERATED_CONTENT'] },
      },
      data: { deletedAt: new Date() },
    });

    await tx.auditLog.create({
      data: {
        workspaceId: params.workspaceId,
        actorUserId: params.userId,
        action: 'PROJECT_MEMORY_CLEARED',
        resourceType: 'Project',
        resourceId: params.projectId,
        metadata: { deletedCount: result.count },
      },
    });

    return { deletedCount: result.count };
  });
}

export async function purgeExpiredMemory(workspaceId: string, userId: string) {
  const now = new Date();
  return withTenantDb(workspaceId, async (tx) => {
    const result = await tx.memoryEntry.deleteMany({
      where: {
        OR: [{ expiresAt: { lte: now } }, { deletedAt: { not: null } }],
      },
    });

    await tx.auditLog.create({
      data: {
        workspaceId,
        actorUserId: userId,
        action: 'MEMORY_EXPIRED_PURGED',
        resourceType: 'Workspace',
        resourceId: workspaceId,
        metadata: { purgedCount: result.count },
      },
    });

    return { purgedCount: result.count };
  });
}
