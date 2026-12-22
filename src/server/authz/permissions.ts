import { PrismaClient, WorkspaceType } from '@prisma/client';

export const PERMISSIONS = {
  WORKSPACE_READ: 'workspace:read',
  WORKSPACE_UPDATE: 'workspace:update',
  WORKSPACE_TRANSFER_OWNERSHIP: 'workspace:transfer_ownership',
  MEMBERS_READ: 'members:read',
  MEMBERS_INVITE: 'members:invite',
  MEMBERS_UPDATE_ROLE: 'members:update_role',
  MEMBERS_REMOVE: 'members:remove',
  PROJECTS_READ: 'projects:read',
  PROJECTS_CREATE: 'projects:create',
  PROJECTS_UPDATE: 'projects:update',
  PROJECTS_DELETE: 'projects:delete',
  AI_RUN: 'ai:run',
  ASSETS_MANAGE: 'assets:manage',
  REVIEW_COMMENT: 'review:comment',
  APPROVALS_SIGNOFF: 'approvals:signoff',
  PUBLISHING_PUBLISH: 'publishing:publish',
  ANALYTICS_READ: 'analytics:read',
  ANALYTICS_MANAGE: 'analytics:manage',
  BILLING_MANAGE: 'billing:manage',
  SETTINGS_MANAGE: 'settings:manage',
  AUDIT_READ: 'audit:read',
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSION_DEFINITIONS: ReadonlyArray<{
  key: PermissionKey;
  resource: string;
  action: string;
  description: string;
}> = [
  { key: PERMISSIONS.WORKSPACE_READ, resource: 'workspace', action: 'read', description: 'View workspace metadata' },
  { key: PERMISSIONS.WORKSPACE_UPDATE, resource: 'workspace', action: 'update', description: 'Update workspace details' },
  { key: PERMISSIONS.WORKSPACE_TRANSFER_OWNERSHIP, resource: 'workspace', action: 'transfer_ownership', description: 'Transfer workspace ownership' },
  { key: PERMISSIONS.MEMBERS_READ, resource: 'members', action: 'read', description: 'View workspace members' },
  { key: PERMISSIONS.MEMBERS_INVITE, resource: 'members', action: 'invite', description: 'Invite workspace members' },
  { key: PERMISSIONS.MEMBERS_UPDATE_ROLE, resource: 'members', action: 'update_role', description: 'Change member roles' },
  { key: PERMISSIONS.MEMBERS_REMOVE, resource: 'members', action: 'remove', description: 'Remove workspace members' },
  { key: PERMISSIONS.PROJECTS_READ, resource: 'projects', action: 'read', description: 'View workspace projects' },
  { key: PERMISSIONS.PROJECTS_CREATE, resource: 'projects', action: 'create', description: 'Create workspace projects' },
  { key: PERMISSIONS.PROJECTS_UPDATE, resource: 'projects', action: 'update', description: 'Edit workspace projects' },
  { key: PERMISSIONS.PROJECTS_DELETE, resource: 'projects', action: 'delete', description: 'Delete or archive workspace projects' },
  { key: PERMISSIONS.AI_RUN, resource: 'ai', action: 'run', description: 'Run AI research and script agents' },
  { key: PERMISSIONS.ASSETS_MANAGE, resource: 'assets', action: 'manage', description: 'Manage studio assets' },
  { key: PERMISSIONS.REVIEW_COMMENT, resource: 'review', action: 'comment', description: 'Add review comments' },
  { key: PERMISSIONS.APPROVALS_SIGNOFF, resource: 'approvals', action: 'signoff', description: 'Approve or reject deliverables' },
  { key: PERMISSIONS.PUBLISHING_PUBLISH, resource: 'publishing', action: 'publish', description: 'Publish approved deliverables' },
  { key: PERMISSIONS.ANALYTICS_READ, resource: 'analytics', action: 'read', description: 'View workspace analytics and reports' },
  { key: PERMISSIONS.ANALYTICS_MANAGE, resource: 'analytics', action: 'manage', description: 'Manage analytics syncs, experiments, and recommendations' },
  { key: PERMISSIONS.BILLING_MANAGE, resource: 'billing', action: 'manage', description: 'Manage billing and credits' },
  { key: PERMISSIONS.SETTINGS_MANAGE, resource: 'settings', action: 'manage', description: 'Manage workspace security settings' },
  { key: PERMISSIONS.AUDIT_READ, resource: 'audit', action: 'read', description: 'Read immutable workspace audit logs' },
];

export const ROLE_KEYS = {
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
  EDITOR: 'EDITOR',
  VIEWER: 'VIEWER',
  AGENCY_OWNER: 'AGENCY_OWNER',
  AGENCY_ADMIN: 'AGENCY_ADMIN',
  AGENCY_MEMBER: 'AGENCY_MEMBER',
  CLIENT: 'CLIENT',
} as const;

export type RoleKey = (typeof ROLE_KEYS)[keyof typeof ROLE_KEYS];

const ALL_PERMISSIONS = Object.values(PERMISSIONS);

const ADMIN_PERMISSIONS: PermissionKey[] = [
  PERMISSIONS.WORKSPACE_READ,
  PERMISSIONS.WORKSPACE_UPDATE,
  PERMISSIONS.MEMBERS_READ,
  PERMISSIONS.MEMBERS_INVITE,
  PERMISSIONS.MEMBERS_UPDATE_ROLE,
  PERMISSIONS.MEMBERS_REMOVE,
  PERMISSIONS.PROJECTS_READ,
  PERMISSIONS.PROJECTS_CREATE,
  PERMISSIONS.PROJECTS_UPDATE,
  PERMISSIONS.PROJECTS_DELETE,
  PERMISSIONS.AI_RUN,
  PERMISSIONS.ASSETS_MANAGE,
  PERMISSIONS.REVIEW_COMMENT,
  PERMISSIONS.APPROVALS_SIGNOFF,
  PERMISSIONS.PUBLISHING_PUBLISH,
  PERMISSIONS.ANALYTICS_READ,
  PERMISSIONS.ANALYTICS_MANAGE,
  PERMISSIONS.AUDIT_READ,
];

const EDITOR_PERMISSIONS: PermissionKey[] = [
  PERMISSIONS.WORKSPACE_READ,
  PERMISSIONS.MEMBERS_READ,
  PERMISSIONS.PROJECTS_READ,
  PERMISSIONS.PROJECTS_CREATE,
  PERMISSIONS.PROJECTS_UPDATE,
  PERMISSIONS.AI_RUN,
  PERMISSIONS.ASSETS_MANAGE,
  PERMISSIONS.REVIEW_COMMENT,
  PERMISSIONS.ANALYTICS_READ,
  PERMISSIONS.ANALYTICS_MANAGE,
];

const CLIENT_PERMISSIONS: PermissionKey[] = [
  PERMISSIONS.WORKSPACE_READ,
  PERMISSIONS.PROJECTS_READ,
  PERMISSIONS.REVIEW_COMMENT,
  PERMISSIONS.APPROVALS_SIGNOFF,
  PERMISSIONS.ANALYTICS_READ,
];

const VIEWER_PERMISSIONS: PermissionKey[] = [
  PERMISSIONS.WORKSPACE_READ,
  PERMISSIONS.PROJECTS_READ,
  PERMISSIONS.ANALYTICS_READ,
];

export const ROLE_DEFINITIONS: ReadonlyArray<{
  key: RoleKey;
  name: string;
  description: string;
  permissions: PermissionKey[];
}> = [
  {
    key: ROLE_KEYS.OWNER,
    name: 'Owner',
    description: 'Full ownership, billing, security, and transfer authority.',
    permissions: ALL_PERMISSIONS,
  },
  {
    key: ROLE_KEYS.ADMIN,
    name: 'Admin',
    description: 'Manages team members, projects, approvals, and publishing.',
    permissions: ADMIN_PERMISSIONS,
  },
  {
    key: ROLE_KEYS.EDITOR,
    name: 'Editor',
    description: 'Creates and edits projects, scripts, and studio assets.',
    permissions: EDITOR_PERMISSIONS,
  },
  {
    key: ROLE_KEYS.VIEWER,
    name: 'Viewer',
    description: 'Read-only access to workspace projects.',
    permissions: VIEWER_PERMISSIONS,
  },
  {
    key: ROLE_KEYS.AGENCY_OWNER,
    name: 'Agency Owner',
    description: 'Full agency ownership, multi-client governance, and transfer authority.',
    permissions: ALL_PERMISSIONS,
  },
  {
    key: ROLE_KEYS.AGENCY_ADMIN,
    name: 'Agency Admin',
    description: 'Manages agency staff, client invitations, and production workflows.',
    permissions: ADMIN_PERMISSIONS,
  },
  {
    key: ROLE_KEYS.AGENCY_MEMBER,
    name: 'Agency Member',
    description: 'Produces content and manages studio workflows across agency projects.',
    permissions: EDITOR_PERMISSIONS,
  },
  {
    key: ROLE_KEYS.CLIENT,
    name: 'Client',
    description: 'Client-scoped external reviewer limited strictly to their assigned brand.',
    permissions: CLIENT_PERMISSIONS,
  },
];

export const ALLOWED_ROLES_BY_WORKSPACE_TYPE: Record<WorkspaceType, readonly RoleKey[]> = {
  [WorkspaceType.PERSONAL]: [ROLE_KEYS.OWNER],
  [WorkspaceType.BUSINESS]: [
    ROLE_KEYS.OWNER,
    ROLE_KEYS.ADMIN,
    ROLE_KEYS.EDITOR,
    ROLE_KEYS.VIEWER,
  ],
  [WorkspaceType.AGENCY]: [
    ROLE_KEYS.AGENCY_OWNER,
    ROLE_KEYS.AGENCY_ADMIN,
    ROLE_KEYS.AGENCY_MEMBER,
    ROLE_KEYS.CLIENT,
    ROLE_KEYS.VIEWER,
  ],
};

export function getOwnerRoleForWorkspaceType(type: WorkspaceType): RoleKey {
  return type === WorkspaceType.AGENCY ? ROLE_KEYS.AGENCY_OWNER : ROLE_KEYS.OWNER;
}

export function getAdminRoleForWorkspaceType(type: WorkspaceType): RoleKey {
  return type === WorkspaceType.AGENCY ? ROLE_KEYS.AGENCY_ADMIN : ROLE_KEYS.ADMIN;
}

export function isOwnerRole(roleKey: string): boolean {
  return roleKey === ROLE_KEYS.OWNER || roleKey === ROLE_KEYS.AGENCY_OWNER;
}

export function isRoleAllowedInWorkspace(type: WorkspaceType, roleKey: string): boolean {
  return ALLOWED_ROLES_BY_WORKSPACE_TYPE[type].includes(roleKey as RoleKey);
}

/**
 * Ensures canonical RBAC roles, permissions, and mappings exist in PostgreSQL.
 * Safe and idempotent to call from seeds, migrations, or workspace bootstrap.
 */
export async function ensureSystemRbac(client: PrismaClient): Promise<Map<string, string>> {
  const permissionIdByKey = new Map<string, string>();
  for (const perm of ALL_PERMISSION_DEFINITIONS) {
    const record = await client.permission.upsert({
      where: { key: perm.key },
      update: { description: perm.description },
      create: {
        key: perm.key,
        resource: perm.resource,
        action: perm.action,
        description: perm.description,
      },
    });
    permissionIdByKey.set(perm.key, record.id);
  }

  const roleIdByKey = new Map<string, string>();
  for (const roleDef of ROLE_DEFINITIONS) {
    const role = await client.role.upsert({
      where: { key: roleDef.key },
      update: { name: roleDef.name, description: roleDef.description },
      create: {
        key: roleDef.key,
        name: roleDef.name,
        description: roleDef.description,
        isSystem: true,
      },
    });
    roleIdByKey.set(roleDef.key, role.id);

    for (const permKey of roleDef.permissions) {
      const permissionId = permissionIdByKey.get(permKey);
      if (!permissionId) continue;
      await client.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  return roleIdByKey;
}
