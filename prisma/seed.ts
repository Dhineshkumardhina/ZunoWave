import 'dotenv/config';
import crypto from 'crypto';
import { PrismaClient, ProjectStatus, WorkspaceType } from '@prisma/client';
import { ROLE_KEYS, ensureSystemRbac } from '../src/server/authz/permissions.ts';

const prisma = new PrismaClient();

export async function seedDatabase(client: PrismaClient = prisma): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run development seed in production environment.');
  }

  // 1 & 2. Seed canonical RBAC permissions, roles, and mappings from centralized catalog
  const roleByKey = await ensureSystemRbac(client);

  // 3. Seed synthetic development users (never real production data)
  const devOwner = await client.user.upsert({
    where: { email: 'maya.dev@zunowave.local' },
    update: { name: 'Maya Lin (Dev)' },
    create: {
      email: 'maya.dev@zunowave.local',
      emailVerified: true,
      name: 'Maya Lin (Dev)',
    },
  });

  const devProducer = await client.user.upsert({
    where: { email: 'devon.dev@zunowave.local' },
    update: { name: 'Devon Brooks (Dev)' },
    create: {
      email: 'devon.dev@zunowave.local',
      emailVerified: true,
      name: 'Devon Brooks (Dev)',
    },
  });

  const devReviewer = await client.user.upsert({
    where: { email: 'sora.dev@zunowave.local' },
    update: { name: 'Sora Patel (Dev)' },
    create: {
      email: 'sora.dev@zunowave.local',
      emailVerified: true,
      name: 'Sora Patel (Dev)',
    },
  });

  // 4. Seed Personal, Business, and Agency workspaces
  const personalWs = await client.workspace.upsert({
    where: { slug: 'dev-personal-studio' },
    update: { name: 'Personal Creator Studio (Dev)' },
    create: {
      slug: 'dev-personal-studio',
      name: 'Personal Creator Studio (Dev)',
      type: WorkspaceType.PERSONAL,
      ownerId: devOwner.id,
      goal: 'Weekly solo creator video pipeline',
      requireHumanApproval: false,
    },
  });

  const businessWs = await client.workspace.upsert({
    where: { slug: 'dev-business-marketing' },
    update: { name: 'Business Marketing Team (Dev)' },
    create: {
      slug: 'dev-business-marketing',
      name: 'Business Marketing Team (Dev)',
      type: WorkspaceType.BUSINESS,
      ownerId: devOwner.id,
      goal: 'Ship localized B2B launch campaigns',
      requireHumanApproval: true,
    },
  });

  const agencyWs = await client.workspace.upsert({
    where: { slug: 'dev-agency-hub' },
    update: { name: 'Northstar Agency Hub (Dev)' },
    create: {
      slug: 'dev-agency-hub',
      name: 'Northstar Agency Hub (Dev)',
      type: WorkspaceType.AGENCY,
      ownerId: devOwner.id,
      goal: 'Multi-client brand production with isolated approvals',
      requireHumanApproval: true,
    },
  });

  // 5. Seed workspace memberships
  const ownerRoleId = roleByKey.get(ROLE_KEYS.OWNER)!;
  const editorRoleId = roleByKey.get(ROLE_KEYS.EDITOR)!;
  const viewerRoleId = roleByKey.get(ROLE_KEYS.VIEWER)!;
  const agencyOwnerRoleId = roleByKey.get(ROLE_KEYS.AGENCY_OWNER)!;
  const agencyMemberRoleId = roleByKey.get(ROLE_KEYS.AGENCY_MEMBER)!;

  const memberships = [
    { workspaceId: personalWs.id, userId: devOwner.id, roleId: ownerRoleId },
    { workspaceId: businessWs.id, userId: devOwner.id, roleId: ownerRoleId },
    { workspaceId: businessWs.id, userId: devProducer.id, roleId: editorRoleId },
    { workspaceId: businessWs.id, userId: devReviewer.id, roleId: viewerRoleId },
    { workspaceId: agencyWs.id, userId: devOwner.id, roleId: agencyOwnerRoleId },
    { workspaceId: agencyWs.id, userId: devProducer.id, roleId: agencyMemberRoleId },
  ];

  for (const m of memberships) {
    await client.workspaceMembership.upsert({
      where: { workspaceId_userId: { workspaceId: m.workspaceId, userId: m.userId } },
      update: { roleId: m.roleId },
      create: m,
    });
  }

  // 6. Seed deterministic dev invitation
  const devInviteTokenHash = crypto
    .createHash('sha256')
    .update('zunowave-dev-invite-token-v1')
    .digest('hex');

  await client.workspaceInvitation.upsert({
    where: { tokenHash: devInviteTokenHash },
    update: {},
    create: {
      workspaceId: agencyWs.id,
      email: 'client.reviewer@example.local',
      roleId: roleByKey.get(ROLE_KEYS.CLIENT)!,
      scopedClientLabel: 'Acme Robotics',
      invitedByUserId: devOwner.id,
      tokenHash: devInviteTokenHash,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  // 7. Seed sample projects per workspace (idempotent by workspaceId + title)
  const sampleProjects = [
    {
      workspaceId: personalWs.id,
      createdByUserId: devOwner.id,
      title: 'Solo Creator Setup Walkthrough',
      format: 'YouTube Deep-Dive',
      category: 'Educational',
      platform: 'YouTube 16:9',
      ratio: '16:9',
      status: ProjectStatus.PLANNING,
      stageLabel: 'Script',
      progress: 35,
      brief: 'Synthetic dev seed project for Personal workspace.',
      requireHumanSignOff: false,
    },
    {
      workspaceId: businessWs.id,
      createdByUserId: devOwner.id,
      title: 'Q4 Hardware Launch Film',
      format: 'Product Video',
      category: 'Product Ad',
      platform: 'YouTube 16:9',
      ratio: '16:9',
      status: ProjectStatus.IN_PRODUCTION,
      stageLabel: 'Video Production',
      progress: 78,
      brief: 'Synthetic dev seed project for Business workspace.',
      requireHumanSignOff: true,
    },
    {
      workspaceId: agencyWs.id,
      createdByUserId: devProducer.id,
      title: 'Acme Robotics Brand Campaign',
      format: 'Social Campaign',
      category: 'Brand Film',
      platform: 'Reels & TikTok',
      ratio: '9:16',
      status: ProjectStatus.IN_REVIEW,
      stageLabel: 'Approval',
      progress: 92,
      clientLabel: 'Acme Robotics',
      brief: 'Synthetic dev seed project for Agency workspace.',
      requireHumanSignOff: true,
    },
  ];

  for (const proj of sampleProjects) {
    const existing = await client.project.findFirst({
      where: { workspaceId: proj.workspaceId, title: proj.title, deletedAt: null },
    });
    if (!existing) {
      await client.project.create({ data: proj });
    }
  }

  // 8. Seed initial audit log entry if none exists for business workspace
  const existingAudit = await client.auditLog.findFirst({
    where: { workspaceId: businessWs.id, action: 'workspace.seeded' },
  });
  if (!existingAudit) {
    await client.auditLog.create({
      data: {
        workspaceId: businessWs.id,
        actorUserId: devOwner.id,
        action: 'workspace.seeded',
        resourceType: 'Workspace',
        resourceId: businessWs.id,
        metadata: { environment: 'development' },
      },
    });
  }
}

const isDirectExecution =
  process.argv[1]?.replace(/\\/g, '/').endsWith('/prisma/seed.ts') ?? false;

if (isDirectExecution) {
  seedDatabase()
    .then(async () => {
      console.log('ZunoWave development database seeded successfully.');
      await prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error('Database seed failed:', err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
