import 'dotenv/config';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server';
import { prisma, withTenantDb } from '../db/prisma';

const RUN = `tenant-sec-${Date.now()}`;

interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

function getCookie(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
}

describe('Phase 2D Cross-Tenant Isolation & RBAC Security Suite', () => {
  let server: Server;
  let baseUrl: string;

  async function registerUser(tag: string): Promise<TestUser> {
    const email = `${RUN}-${tag}@zunowave.local`;
    const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        name: `User ${tag}`,
        email,
        password: 'StrongPassword!2026',
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { user: { id: string; email: string } };
    return { id: data.user.id, email: data.user.email, cookie: getCookie(res) };
  }

  async function api(
    cookie: string,
    method: string,
    path: string,
    body?: unknown
  ): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Cookie: cookie,
        Origin: 'http://localhost:3000',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  beforeAll(async () => {
    const app = await createApp({
      enableFrontend: false,
      authRateLimit: { windowMs: 60_000, max: 500 },
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.workspace.deleteMany({ where: { slug: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.$disconnect();
  });

  it('prevents User A from accessing or switching into User B personal workspace', async () => {
    const userA = await registerUser('personal-a');
    const userB = await registerUser('personal-b');

    const createB = await api(userB.cookie, 'POST', '/api/v1/workspaces', {
      name: 'User B Personal',
      slug: `${RUN}-personal-b`,
      type: 'PERSONAL',
    });
    expect(createB.status).toBe(201);
    const { workspace: wsB } = (await createB.json()) as { workspace: { id: string } };

    // User A cannot list User B's workspace
    const listA = await api(userA.cookie, 'GET', '/api/v1/workspaces');
    const { workspaces: listAData } = (await listA.json()) as { workspaces: Array<{ id: string }> };
    expect(listAData.some((w) => w.id === wsB.id)).toBe(false);

    // User A cannot switch into User B's personal workspace
    expect((await api(userA.cookie, 'POST', `/api/v1/workspaces/${wsB.id}/switch`)).status).toBe(403);

    // User A cannot read or create projects in User B's personal workspace
    expect((await api(userA.cookie, 'GET', `/api/v1/workspaces/${wsB.id}/projects`)).status).toBe(403);
    expect(
      (
        await api(userA.cookie, 'POST', `/api/v1/workspaces/${wsB.id}/projects`, {
          title: 'Unauthorized Injection',
        })
      ).status
    ).toBe(403);

    // Personal workspaces do not allow inviting members
    expect(
      (
        await api(userB.cookie, 'POST', `/api/v1/workspaces/${wsB.id}/invitations`, {
          email: userA.email,
          roleKey: 'VIEWER',
        })
      ).status
    ).toBe(400);
  });

  it('isolates Business workspaces, blocks cross-tenant IDOR, and enforces Viewer/Editor/Admin/Owner RBAC', async () => {
    const ownerA = await registerUser('biz-owner-a');
    const editorA = await registerUser('biz-editor-a');
    const viewerA = await registerUser('biz-viewer-a');
    const adminA = await registerUser('biz-admin-a');
    const ownerB = await registerUser('biz-owner-b');

    const wsARes = await api(ownerA.cookie, 'POST', '/api/v1/workspaces', {
      name: 'Business A',
      slug: `${RUN}-biz-a`,
      type: 'BUSINESS',
    });
    const { workspace: wsA } = (await wsARes.json()) as { workspace: { id: string; slug: string } };

    const wsBRes = await api(ownerB.cookie, 'POST', '/api/v1/workspaces', {
      name: 'Business B',
      slug: `${RUN}-biz-b`,
      type: 'BUSINESS',
    });
    const { workspace: wsB } = (await wsBRes.json()) as { workspace: { id: string } };

    // Create a project in Business B
    const projBRes = await api(ownerB.cookie, 'POST', `/api/v1/workspaces/${wsB.id}/projects`, {
      title: 'Secret Business B Launch',
    });
    expect(projBRes.status).toBe(201);
    const { project: projB } = (await projBRes.json()) as { project: { id: string } };

    // IDOR test: Owner A trying to read Business B project via Business A URL gets 404 (RLS blocked)
    expect(
      (await api(ownerA.cookie, 'GET', `/api/v1/workspaces/${wsA.id}/projects/${projB.id}`)).status
    ).toBe(404);
    // Direct cross-workspace access gets 403
    expect(
      (await api(ownerA.cookie, 'GET', `/api/v1/workspaces/${wsB.id}/projects/${projB.id}`)).status
    ).toBe(403);

    // Invite Editor, Viewer, and Admin into Business A
    for (const [target, roleKey] of [
      [editorA, 'EDITOR'],
      [viewerA, 'VIEWER'],
      [adminA, 'ADMIN'],
    ] as const) {
      const inv = await api(ownerA.cookie, 'POST', `/api/v1/workspaces/${wsA.id}/invitations`, {
        email: target.email,
        roleKey,
      });
      expect(inv.status).toBe(201);
      const { invitation } = (await inv.json()) as { invitation: { token: string } };
      const acc = await api(target.cookie, 'POST', '/api/v1/workspaces/invitations/accept', {
        token: invitation.token,
      });
      expect(acc.status).toBe(200);
    }

    // Viewer can read projects (200) but CANNOT create projects (403) or invite (403)
    expect((await api(viewerA.cookie, 'GET', `/api/v1/workspaces/${wsA.id}/projects`)).status).toBe(200);
    expect(
      (
        await api(viewerA.cookie, 'POST', `/api/v1/workspaces/${wsA.id}/projects`, {
          title: 'Viewer Attempt',
        })
      ).status
    ).toBe(403);
    expect(
      (
        await api(viewerA.cookie, 'POST', `/api/v1/workspaces/${wsA.id}/invitations`, {
          email: 'nobody@zunowave.local',
          roleKey: 'VIEWER',
        })
      ).status
    ).toBe(403);

    // Editor can create & update projects (201/200) but CANNOT delete (403), read audit logs (403), or transfer ownership (403)
    const edProjRes = await api(editorA.cookie, 'POST', `/api/v1/workspaces/${wsA.id}/projects`, {
      title: 'Editor Created Film',
    });
    expect(edProjRes.status).toBe(201);
    const { project: edProj } = (await edProjRes.json()) as { project: { id: string } };

    expect(
      (
        await api(editorA.cookie, 'PATCH', `/api/v1/workspaces/${wsA.id}/projects/${edProj.id}`, {
          progress: 50,
        })
      ).status
    ).toBe(200);
    expect(
      (await api(editorA.cookie, 'DELETE', `/api/v1/workspaces/${wsA.id}/projects/${edProj.id}`))
        .status
    ).toBe(403);
    expect((await api(editorA.cookie, 'GET', `/api/v1/workspaces/${wsA.id}/audit-logs`)).status).toBe(
      403
    );
    expect(
      (
        await api(editorA.cookie, 'POST', `/api/v1/workspaces/${wsA.id}/transfer-ownership`, {
          targetUserId: editorA.id,
          confirmWorkspaceSlug: wsA.slug,
        })
      ).status
    ).toBe(403);

    // Privilege escalation: Admin cannot invite directly as OWNER or promote self/others to OWNER
    expect(
      (
        await api(adminA.cookie, 'POST', `/api/v1/workspaces/${wsA.id}/invitations`, {
          email: 'escalate@zunowave.local',
          roleKey: 'OWNER',
        })
      ).status
    ).toBe(403);

    const membersRes = await api(adminA.cookie, 'GET', `/api/v1/workspaces/${wsA.id}/members`);
    const { members } = (await membersRes.json()) as {
      members: Array<{ id: string; userId: string; roleKey: string }>;
    };
    const editorMember = members.find((m) => m.userId === editorA.id)!;
    const ownerMember = members.find((m) => m.userId === ownerA.id)!;

    expect(
      (
        await api(
          adminA.cookie,
          'PATCH',
          `/api/v1/workspaces/${wsA.id}/members/${editorMember.id}/role`,
          { roleKey: 'OWNER' }
        )
      ).status
    ).toBe(403);
    expect(
      (
        await api(
          adminA.cookie,
          'PATCH',
          `/api/v1/workspaces/${wsA.id}/members/${ownerMember.id}/role`,
          { roleKey: 'VIEWER' }
        )
      ).status
    ).toBe(403);

    // Remove editorA and verify immediate access revocation
    const removeRes = await api(
      adminA.cookie,
      'DELETE',
      `/api/v1/workspaces/${wsA.id}/members/${editorMember.id}`
    );
    expect(removeRes.status).toBe(200);
    expect((await api(editorA.cookie, 'GET', `/api/v1/workspaces/${wsA.id}/projects`)).status).toBe(
      403
    );

    // Ownership transfer safeguards: wrong slug fails, viewer target fails, valid transfer to adminA succeeds
    expect(
      (
        await api(ownerA.cookie, 'POST', `/api/v1/workspaces/${wsA.id}/transfer-ownership`, {
          targetUserId: adminA.id,
          confirmWorkspaceSlug: 'wrong-slug',
        })
      ).status
    ).toBe(400);
    expect(
      (
        await api(ownerA.cookie, 'POST', `/api/v1/workspaces/${wsA.id}/transfer-ownership`, {
          targetUserId: viewerA.id,
          confirmWorkspaceSlug: wsA.slug,
        })
      ).status
    ).toBe(400);

    const transferOk = await api(
      ownerA.cookie,
      'POST',
      `/api/v1/workspaces/${wsA.id}/transfer-ownership`,
      { targetUserId: adminA.id, confirmWorkspaceSlug: wsA.slug }
    );
    expect(transferOk.status).toBe(200);

    // Audit logs recorded sensitive actions
    const auditRes = await api(adminA.cookie, 'GET', `/api/v1/workspaces/${wsA.id}/audit-logs`);
    expect(auditRes.status).toBe(200);
    const { auditLogs } = (await auditRes.json()) as { auditLogs: Array<{ action: string }> };
    const actions = new Set(auditLogs.map((l) => l.action));
    expect(actions.has('workspace.created')).toBe(true);
    expect(actions.has('member.removed')).toBe(true);
    expect(actions.has('workspace.ownership_transferred')).toBe(true);
  });

  it('enforces Agency multi-client isolation so Client A cannot access Client B projects', async () => {
    const agencyOwner = await registerUser('ag-owner');
    const clientA = await registerUser('ag-client-a');
    const clientB = await registerUser('ag-client-b');

    const wsRes = await api(agencyOwner.cookie, 'POST', '/api/v1/workspaces', {
      name: 'Apex Agency',
      slug: `${RUN}-agency`,
      type: 'AGENCY',
    });
    expect(wsRes.status).toBe(201);
    const { workspace: agencyWs } = (await wsRes.json()) as { workspace: { id: string } };

    // Create projects for two separate clients
    const projARes = await api(agencyOwner.cookie, 'POST', `/api/v1/workspaces/${agencyWs.id}/projects`, {
      title: 'Acme Robotics Launch',
      clientLabel: 'Acme Robotics',
    });
    const { project: projA } = (await projARes.json()) as { project: { id: string } };

    const projBRes = await api(agencyOwner.cookie, 'POST', `/api/v1/workspaces/${agencyWs.id}/projects`, {
      title: 'Globex Corp Launch',
      clientLabel: 'Globex Corp',
    });
    const { project: projB } = (await projBRes.json()) as { project: { id: string } };

    // Invite Client A scoped to 'Acme Robotics' and Client B scoped to 'Globex Corp'
    for (const [client, brand] of [
      [clientA, 'Acme Robotics'],
      [clientB, 'Globex Corp'],
    ] as const) {
      const inv = await api(agencyOwner.cookie, 'POST', `/api/v1/workspaces/${agencyWs.id}/invitations`, {
        email: client.email,
        roleKey: 'CLIENT',
        scopedClientLabel: brand,
      });
      expect(inv.status).toBe(201);
      const { invitation } = (await inv.json()) as { invitation: { token: string } };
      expect(
        (
          await api(client.cookie, 'POST', '/api/v1/workspaces/invitations/accept', {
            token: invitation.token,
          })
        ).status
      ).toBe(200);
    }

    // Client A sees ONLY Acme Robotics project
    const listClientA = await api(clientA.cookie, 'GET', `/api/v1/workspaces/${agencyWs.id}/projects`);
    expect(listClientA.status).toBe(200);
    const { projects: clientAProjects } = (await listClientA.json()) as {
      projects: Array<{ id: string; clientLabel: string }>;
    };
    expect(clientAProjects).toHaveLength(1);
    expect(clientAProjects[0].id).toBe(projA.id);

    // Client A attempting direct IDOR GET on Client B's project returns 404 (PostgreSQL RLS blocked)
    expect(
      (await api(clientA.cookie, 'GET', `/api/v1/workspaces/${agencyWs.id}/projects/${projB.id}`))
        .status
    ).toBe(404);
  });

  it('prevents invitation abuse: expired tokens, wrong-email hijacking, and token replay', async () => {
    const owner = await registerUser('inv-owner');
    const invitee = await registerUser('inv-target');
    const attacker = await registerUser('inv-attacker');

    const wsRes = await api(owner.cookie, 'POST', '/api/v1/workspaces', {
      name: 'Invite Test Business',
      slug: `${RUN}-inv-biz`,
      type: 'BUSINESS',
    });
    const { workspace: ws } = (await wsRes.json()) as { workspace: { id: string } };

    // 1. Wrong-email hijacking blocked (403)
    const inv1 = await api(owner.cookie, 'POST', `/api/v1/workspaces/${ws.id}/invitations`, {
      email: invitee.email,
      roleKey: 'EDITOR',
    });
    const { invitation: inv1Data } = (await inv1.json()) as {
      invitation: { id: string; token: string };
    };

    expect(
      (
        await api(attacker.cookie, 'POST', '/api/v1/workspaces/invitations/accept', {
          token: inv1Data.token,
        })
      ).status
    ).toBe(403);

    // 2. Valid acceptance works (200), replay fails (410)
    expect(
      (
        await api(invitee.cookie, 'POST', '/api/v1/workspaces/invitations/accept', {
          token: inv1Data.token,
        })
      ).status
    ).toBe(200);
    expect(
      (
        await api(invitee.cookie, 'POST', '/api/v1/workspaces/invitations/accept', {
          token: inv1Data.token,
        })
      ).status
    ).toBe(410);

    // 3. Expired invitation fails (410)
    const inv2 = await api(owner.cookie, 'POST', `/api/v1/workspaces/${ws.id}/invitations`, {
      email: attacker.email,
      roleKey: 'VIEWER',
    });
    const { invitation: inv2Data } = (await inv2.json()) as {
      invitation: { id: string; token: string };
    };
    await prisma.workspaceInvitation.update({
      where: { id: inv2Data.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    expect(
      (
        await api(attacker.cookie, 'POST', '/api/v1/workspaces/invitations/accept', {
          token: inv2Data.token,
        })
      ).status
    ).toBe(410);
  });

  it('enforces PostgreSQL AuditLog immutability and concurrent pooled connection isolation', async () => {
    const ws1 = await prisma.workspace.findUniqueOrThrow({
      where: { slug: 'dev-personal-studio' },
    });
    const ws2 = await prisma.workspace.findUniqueOrThrow({
      where: { slug: 'dev-business-marketing' },
    });

    // Attempting UPDATE or DELETE on audit_logs under zunowave_app is rejected by PostgreSQL
    await expect(
      withTenantDb(ws2.id, (tx) => tx.auditLog.deleteMany())
    ).rejects.toThrow(/permission denied for table audit_logs/i);

    // Concurrent transactions over the same Prisma connection pool never leak tenant context
    const [res1, res2, res1Again, res2Again] = await Promise.all([
      withTenantDb(ws1.id, (tx) => tx.project.findMany()),
      withTenantDb(ws2.id, (tx) => tx.project.findMany()),
      withTenantDb(ws1.id, (tx) => tx.project.findMany()),
      withTenantDb(ws2.id, (tx) => tx.project.findMany()),
    ]);

    expect(res1.every((p) => p.workspaceId === ws1.id)).toBe(true);
    expect(res1Again.every((p) => p.workspaceId === ws1.id)).toBe(true);
    expect(res2.every((p) => p.workspaceId === ws2.id)).toBe(true);
    expect(res2Again.every((p) => p.workspaceId === ws2.id)).toBe(true);
  });
});
