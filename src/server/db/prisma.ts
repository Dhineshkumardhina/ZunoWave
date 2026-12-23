import { Prisma, PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  __zunowavePrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.__zunowavePrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__zunowavePrisma = prisma;
}

export interface DatabaseHealthResult {
  status: 'up' | 'down' | 'unconfigured';
  latencyMs?: number;
}

/**
 * Checks PostgreSQL connectivity using a minimal SELECT 1 query.
 * Never returns connection strings, credentials, or raw driver errors.
 */
export async function checkDatabaseHealth(): Promise<DatabaseHealthResult> {
  if (!process.env.DATABASE_URL?.trim()) {
    return { status: 'unconfigured' };
  }

  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: 'up',
      latencyMs: Date.now() - startedAt,
    };
  } catch {
    return { status: 'down' };
  }
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TenantDbContext {
  workspaceId: string;
  scopedClientLabel?: string | null;
}

/**
 * Executes a Prisma interactive transaction under the restricted non-superuser
 * PostgreSQL role (`zunowave_app`) with `app.current_workspace_id` (and optional
 * `app.scoped_client_label` for Agency Client roles) bound transaction-locally
 * (`is_local = true`).
 *
 * Because PostgreSQL resets `SET LOCAL ROLE` and `set_config(..., true)` at
 * transaction commit/rollback, connection pooling cannot leak tenant context
 * between requests.
 */
export async function withTenantDb<T>(
  context: string | TenantDbContext,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  const workspaceId = typeof context === 'string' ? context : context.workspaceId;
  const scopedClientLabel =
    typeof context === 'string' ? '' : (context.scopedClientLabel?.trim() ?? '');

  if (!UUID_REGEX.test(workspaceId)) {
    throw new Error('Invalid workspace identifier for tenant-scoped database context.');
  }

  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE zunowave_app`;
      await tx.$executeRaw`SELECT set_config('app.current_workspace_id', ${workspaceId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.scoped_client_label', ${scopedClientLabel}, true)`;
      return fn(tx);
    },
    { maxWait: 15_000, timeout: 15_000 }
  );
}

export interface DatabaseRoleSecurityStatus {
  roleExists: boolean;
  isSuperuser: boolean;
  canBypassRls: boolean;
  secure: boolean;
}

/**
 * Verifies that the runtime `zunowave_app` PostgreSQL role does not have
 * superuser or BYPASSRLS privileges.
 */
export async function verifyDatabaseRoleSecurity(): Promise<DatabaseRoleSecurityStatus> {
  const rows = await prisma.$queryRaw<
    Array<{ rolsuper: boolean; rolbypassrls: boolean }>
  >`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'zunowave_app' LIMIT 1`;

  if (rows.length === 0) {
    return {
      roleExists: false,
      isSuperuser: false,
      canBypassRls: false,
      secure: false,
    };
  }

  const { rolsuper, rolbypassrls } = rows[0];
  return {
    roleExists: true,
    isSuperuser: rolsuper,
    canBypassRls: rolbypassrls,
    secure: !rolsuper && !rolbypassrls,
  };
}
