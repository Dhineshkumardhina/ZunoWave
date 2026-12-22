import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  useInviteMemberMutation,
  useUpdateMemberRoleMutation,
  useWorkspaceMembersQuery,
} from '../hooks/useDomainQueries';
import { getInitials } from '../utils/formatters';
import { Avatar } from '../components/ImageWithFallback';

type TeamMode = 'personal' | 'business' | 'agency';

export const TeamPage: React.FC = () => {
  const {
    activeWorkspaceUuid,
    teamMembers: localMembers,
    clientBrands,
    projects,
    inviteMember: inviteLocalMember,
    updateTeamMemberRole: updateLocalRole,
    setRoute,
    pushToast,
  } = useApp();

  const membersQuery = useWorkspaceMembersQuery(activeWorkspaceUuid);
  const inviteMutation = useInviteMemberMutation(activeWorkspaceUuid);
  const updateRoleMutation = useUpdateMemberRoleMutation(activeWorkspaceUuid);

  const teamMembers = useMemo(() => {
    if (!activeWorkspaceUuid) return localMembers;
    return (membersQuery.data?.members ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      initials: getInitials(m.name),
      avatar: undefined as string | undefined,
      role: m.roleName || m.roleKey,
      authority: m.scopedClientLabel ? `Client: ${m.scopedClientLabel}` : m.roleKey,
      status: (m.status === 'ACTIVE' ? 'Active' : 'Invited') as 'Active' | 'Invited',
    }));
  }, [activeWorkspaceUuid, localMembers, membersQuery.data?.members]);

  const inviteMember = (nameArg: string, emailArg: string, roleArg: string, authorityArg: string) => {
    if (activeWorkspaceUuid) {
      const roleKey =
        roleArg.includes('Director') || roleArg.includes('Admin')
          ? 'ADMIN'
          : roleArg.includes('Reviewer') || roleArg.includes('Viewer')
            ? 'VIEWER'
            : 'EDITOR';
      inviteMutation.mutate(
        { email: emailArg.trim(), roleKey },
        {
          onSuccess: () => pushToast(`Invitation created for ${emailArg.trim()}`, 'success'),
          onError: (err) =>
            pushToast(err instanceof Error ? err.message : 'Invitation failed.', 'error'),
        }
      );
      return;
    }
    inviteLocalMember(nameArg, emailArg, roleArg, authorityArg);
  };

  const updateTeamMemberRole = (id: string, roleArg: string, authorityArg: string) => {
    if (activeWorkspaceUuid) {
      const roleKey =
        roleArg.includes('Director') || roleArg.includes('Admin')
          ? 'ADMIN'
          : roleArg.includes('Reviewer') || roleArg.includes('Viewer')
            ? 'VIEWER'
            : 'EDITOR';
      updateRoleMutation.mutate(
        { memberId: id, roleKey },
        {
          onSuccess: () => pushToast(`Updated role to ${roleKey}`, 'success'),
          onError: (err) =>
            pushToast(err instanceof Error ? err.message : 'Role update denied.', 'error'),
        }
      );
      return;
    }
    updateLocalRole(id, roleArg, authorityArg);
  };
  const [mode, setMode] = useState<TeamMode>('business');
  const [selectedBrandName, setSelectedBrandName] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('Video Producer');
  const [authority, setAuthority] = useState('Studio Edit & QA Review');

  const handleInvite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    inviteMember(name, email, role, authority);
    setName('');
    setEmail('');
    setInviteOpen(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">
            Team & Client Management
          </h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Manage seats, approval authority, and isolated agency client brand workspaces.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setInviteOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium whitespace-nowrap cursor-pointer"
        >
          <span className="material-symbols-outlined text-[18px]">person_add</span>
          <span>Invite Member</span>
        </button>
      </div>

      {/* Mode Tabs */}
      <div className="inline-flex p-1 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant/70">
        {(
          [
            { id: 'personal', label: 'Personal' },
            { id: 'business', label: 'Business' },
            { id: 'agency', label: 'Agency' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setMode(t.id)}
            className={`px-4 py-1.5 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
              mode === t.id
                ? 'bg-light-primary text-light-on-primary'
                : 'text-light-on-surface-variant hover:text-light-on-surface'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {mode === 'business' && (
        <>
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { label: 'Active Team Seats', value: `${teamMembers.length} / 8`, sub: 'Business Pro plan' },
              { label: 'Approval Sign-Off Owners', value: '2', sub: 'Final publish authority' },
              { label: 'Shared Brand Kits', value: '4', sub: 'Fonts, palettes & safe zones' },
            ].map((k) => (
              <div
                key={k.label}
                className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5"
              >
                <div className="text-[12.5px] font-medium text-light-on-surface-variant">{k.label}</div>
                <div className="mt-2 font-display text-[28px] text-light-on-surface tabular-nums">
                  {k.value}
                </div>
                <div className="text-[12px] text-light-outline mt-1">{k.sub}</div>
              </div>
            ))}
          </section>

          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 overflow-hidden">
            <div className="px-5 py-4 border-b border-light-surface-variant">
              <h2 className="font-headline text-[18px] text-light-on-surface">
                Team Members & Permissions (Mock Data)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-container-low border-b border-light-surface-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-semibold">
                    <th className="py-3 px-4">Member</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Authority</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-surface-variant text-[13px]">
                  {teamMembers.map((m) => (
                    <tr key={m.id} className="hover:bg-light-surface-container-low/50">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <Avatar src={m.avatar} alt={m.name} initials={m.initials} sizeClass="h-9 w-9" />
                          <div>
                            <div className="font-semibold text-light-on-surface">{m.name}</div>
                            <div className="text-[11.5px] text-light-on-surface-variant">{m.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={m.role}
                          onChange={(e) => {
                            const nextRole = e.target.value;
                            const nextAuth =
                              nextRole === 'Workspace Owner'
                                ? 'Final Publish & Billing'
                                : nextRole === 'Creative Director'
                                  ? 'Script & Video Sign-off'
                                  : 'Studio Edit & QA Review';
                            updateTeamMemberRole(m.id, nextRole, nextAuth);
                          }}
                          className="px-2.5 py-1 rounded-lg border border-light-outline-variant text-[12.5px] bg-light-surface-container-lowest"
                        >
                          <option>Workspace Owner</option>
                          <option>Creative Director</option>
                          <option>Video Producer</option>
                          <option>QA Reviewer</option>
                        </select>
                      </td>
                      <td className="py-3 px-4 text-light-on-surface-variant">{m.authority}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            m.status === 'Active'
                              ? 'bg-success-container text-on-success-container'
                              : 'bg-warning-container text-on-warning-container'
                          }`}
                        >
                          {m.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {mode === 'personal' && (
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            { label: 'Creator Seat', value: '1 / 1', sub: 'Solo production mode' },
            { label: 'Published Projects', value: '92', sub: 'Across YouTube & Reels' },
            { label: 'Guest Reviewer Links', value: '3 active', sub: 'Read-only timecode review' },
          ].map((k) => (
            <div
              key={k.label}
              className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5"
            >
              <div className="text-[12.5px] font-medium text-light-on-surface-variant">{k.label}</div>
              <div className="mt-2 font-display text-[28px] text-light-on-surface tabular-nums">
                {k.value}
              </div>
              <div className="text-[12px] text-light-outline mt-1">{k.sub}</div>
            </div>
          ))}
        </section>
      )}

      {mode === 'agency' && (
        <div className="space-y-5">
          <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {clientBrands.map((brand) => (
              <div
                key={brand.id}
                className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-headline text-[18px] text-light-on-surface">{brand.name}</h2>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        brand.status === 'Isolated Brand'
                          ? 'bg-success-container text-on-success-container'
                          : 'bg-warning-container text-on-warning-container'
                      }`}
                    >
                      {brand.status}
                    </span>
                  </div>
                  <p className="text-[13px] text-light-on-surface-variant">{brand.summary}</p>
                </div>
                <div className="pt-3 border-t border-light-surface-variant flex items-center justify-between">
                  <span className="text-[12px] font-mono font-semibold text-light-primary">
                    {brand.metric}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedBrandName(brand.name)}
                    className="text-[12px] font-semibold text-light-on-surface hover:text-light-primary cursor-pointer"
                  >
                    View Projects →
                  </button>
                </div>
              </div>
            ))}
          </section>

          {selectedBrandName && (
            <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-headline text-[17px] text-light-on-surface">
                  Client Projects — {selectedBrandName}
                </h3>
                <button
                  type="button"
                  onClick={() => setSelectedBrandName(null)}
                  className="text-[12px] text-light-on-surface-variant hover:text-light-on-surface cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {projects.slice(0, 2).map((p) => (
                  <div
                    key={p.id}
                    className="p-3.5 rounded-xl bg-light-surface-container-low border border-light-surface-variant flex items-center justify-between"
                  >
                    <div>
                      <div className="text-[13px] font-semibold text-light-on-surface">{p.title}</div>
                      <div className="text-[11.5px] text-light-on-surface-variant">
                        {p.status} • {p.platform}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRoute('projects')}
                      className="text-[12px] font-semibold text-light-primary hover:underline cursor-pointer"
                    >
                      Open →
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Invite Member Modal */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-scrim/45 backdrop-blur-[2px] p-4"
          onClick={() => setInviteOpen(false)}
        >
          <form
            onSubmit={handleInvite}
            className="w-full max-w-md rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-[18px] text-light-on-surface">
                Invite Team Member
              </h3>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="p-1 rounded-lg hover:bg-light-surface-container"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
            <div>
              <label className="block text-[12px] font-semibold mb-1">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alex Rivera"
                className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold mb-1">Work Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@zunowave.ai"
                className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-semibold mb-1">Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
                >
                  <option>Video Producer</option>
                  <option>Creative Director</option>
                  <option>Script Editor</option>
                  <option>QA Reviewer</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold mb-1">Authority</label>
                <select
                  value={authority}
                  onChange={(e) => setAuthority(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
                >
                  <option>Studio Edit & QA Review</option>
                  <option>Script & Video Sign-off</option>
                  <option>Final Publish & Billing</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="px-4 py-2 rounded-lg border border-light-outline-variant text-[13px] font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-light-primary text-light-on-primary text-[13px] font-medium"
              >
                Send Invite
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
