import 'dotenv/config';
import { Prisma, WorkspaceType } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDatabase } from '../../../prisma/seed';
import { checkDatabaseHealth, prisma, withTenantDb } from './prisma';

const TEST_RUN_ID = `test-${Date.now()}`;

describe('PostgreSQL & Prisma Database Foundation (Integration)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { slug: { startsWith: TEST_RUN_ID } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: TEST_RUN_ID } } });
    await prisma.$disconnect();
  });

  it('connects to PostgreSQL and reports healthy via checkDatabaseHealth', async () => {
    const health = await checkDatabaseHealth();
    expect(health.status).toBe('up');
    expect(typeof health.latencyMs).toBe('number');
    expect(health.latencyMs!).toBeGreaterThanOrEqual(0);
  });

  it('runs development seed idempotently with all three workspace types and RBAC roles', async () => {
    const seededSlugs = ['dev-personal-studio', 'dev-business-marketing', 'dev-agency-hub'];
    const beforeCounts = {
      roles: await prisma.role.count(),
      permissions: await prisma.permission.count(),
      workspaces: await prisma.workspace.count({ where: { slug: { in: seededSlugs } } }),
      projects: await prisma.project.count({
        where: { workspace: { slug: { in: seededSlugs } } },
      }),
    };

    await seedDatabase(prisma);

    expect(await prisma.role.count()).toBe(beforeCounts.roles);
    expect(await prisma.permission.count()).toBe(beforeCounts.permissions);
    expect(
      await prisma.workspace.count({ where: { slug: { in: seededSlugs } } })
    ).toBe(beforeCounts.workspaces);
    expect(
      await prisma.project.count({ where: { workspace: { slug: { in: seededSlugs } } } })
    ).toBe(beforeCounts.projects);

    const seededWorkspaces = await prisma.workspace.findMany({
      where: { slug: { in: ['dev-personal-studio', 'dev-business-marketing', 'dev-agency-hub'] } },
      include: { memberships: { include: { role: true } }, projects: true },
    });

    const types = new Set(seededWorkspaces.map((w) => w.type));
    expect(types).toEqual(
      new Set([WorkspaceType.PERSONAL, WorkspaceType.BUSINESS, WorkspaceType.AGENCY])
    );
    expect(seededWorkspaces.every((w) => w.memberships.length >= 1)).toBe(true);
    expect(seededWorkspaces.every((w) => w.projects.length >= 1)).toBe(true);
  });

  it('enforces unique constraints on User.email, Workspace.slug, and WorkspaceMembership', async () => {
    const email = `${TEST_RUN_ID}-unique@zunowave.local`;
    const user = await prisma.user.create({
      data: { email, name: 'Unique Constraint User' },
    });

    await expect(
      prisma.user.create({ data: { email, name: 'Duplicate Email' } })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
    );

    const slug = `${TEST_RUN_ID}-ws-unique`;
    const ws = await prisma.workspace.create({
      data: { name: 'Unique WS', slug, type: WorkspaceType.BUSINESS, ownerId: user.id },
    });

    await expect(
      prisma.workspace.create({
        data: { name: 'Dup WS', slug, type: WorkspaceType.BUSINESS, ownerId: user.id },
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
    );

    const ownerRole = await prisma.role.findUniqueOrThrow({ where: { key: 'OWNER' } });
    await prisma.workspaceMembership.create({
      data: { workspaceId: ws.id, userId: user.id, roleId: ownerRole.id },
    });

    await expect(
      prisma.workspaceMembership.create({
        data: { workspaceId: ws.id, userId: user.id, roleId: ownerRole.id },
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
    );
  });

  it('enforces foreign key integrity and rejects non-existent workspace/user references', async () => {
    const fakeUuid = '00000000-0000-4000-8000-000000000099';

    await expect(
      prisma.project.create({
        data: {
          workspaceId: fakeUuid,
          createdByUserId: fakeUuid,
          title: 'Orphan Project',
          format: 'Video',
          category: 'Ad',
          platform: 'YouTube',
        },
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003'
    );
  });

  it('rejects invalid data via PostgreSQL CHECK constraints (progress out of 0..100)', async () => {
    const ws = await prisma.workspace.findUniqueOrThrow({
      where: { slug: 'dev-business-marketing' },
    });

    await expect(
      prisma.project.create({
        data: {
          workspaceId: ws.id,
          createdByUserId: ws.ownerId,
          title: 'Invalid Progress Project',
          format: 'Video',
          category: 'Ad',
          platform: 'YouTube',
          progress: 150,
        },
      })
    ).rejects.toThrow(/projects_progress_range_chk|Check constraint/i);
  });

  it('enforces database-level Row-Level Security (RLS) tenant isolation via withTenantDb', async () => {
    const personalWs = await prisma.workspace.findUniqueOrThrow({
      where: { slug: 'dev-personal-studio' },
    });
    const agencyWs = await prisma.workspace.findUniqueOrThrow({
      where: { slug: 'dev-agency-hub' },
    });

    // Querying inside personalWs context must ONLY see personalWs projects
    const personalProjects = await withTenantDb(personalWs.id, (tx) => tx.project.findMany());
    expect(personalProjects.length).toBeGreaterThanOrEqual(1);
    expect(personalProjects.every((p) => p.workspaceId === personalWs.id)).toBe(true);

    // Attempting to read an Agency project by ID inside Personal workspace context returns null
    const agencyProject = await prisma.project.findFirstOrThrow({
      where: { workspaceId: agencyWs.id },
    });
    const crossTenantRead = await withTenantDb(personalWs.id, (tx) =>
      tx.project.findUnique({ where: { id: agencyProject.id } })
    );
    expect(crossTenantRead).toBeNull();

    // Attempting to insert a project for agencyWs while scoped to personalWs is blocked by RLS WITH CHECK
    await expect(
      withTenantDb(personalWs.id, (tx) =>
        tx.project.create({
          data: {
            workspaceId: agencyWs.id,
            createdByUserId: personalWs.ownerId,
            title: 'Cross-Tenant Injection Attempt',
            format: 'Video',
            category: 'Ad',
            platform: 'YouTube',
          },
        })
      )
    ).rejects.toThrow(/row-level security policy/i);

    // Unset workspace context under zunowave_app fails closed (returns 0 rows)
    const failClosedRows = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE zunowave_app`;
      return tx.project.findMany();
    });
    expect(failClosedRows).toHaveLength(0);
  });

  it('rejects non-UUID workspace IDs in withTenantDb', async () => {
    await expect(
      withTenantDb('not-a-uuid', (tx) => tx.project.findMany())
    ).rejects.toThrow(/Invalid workspace identifier/i);
  });
});
