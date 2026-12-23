import React, { useState } from 'react';
import { useApp } from '../context/AppContext';

export const SettingsPage: React.FC = () => {
  const { settings, updateSettings, activeRole, setActiveRole, pushToast } = useApp();
  const [confirmArchive, setConfirmArchive] = useState(false);

  const handleSave = () => {
    pushToast('Workspace settings and security guardrails saved', 'success');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">Settings & Security</h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Configure workspace defaults, human approval guardrails, authentication, and alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={handleSave}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium whitespace-nowrap cursor-pointer"
        >
          <span className="material-symbols-outlined text-[18px]">save</span>
          <span>Save Changes</span>
        </button>
      </div>

      {/* 7/5 Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-5">
          {/* Profile & Workspace */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-4">
            <h2 className="font-headline text-[18px] text-light-on-surface">
              Profile & Workspace
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-semibold mb-1">Full Name</label>
                <input
                  type="text"
                  value={settings.fullName}
                  onChange={(e) => updateSettings({ fullName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold mb-1">Workspace Name</label>
                <input
                  type="text"
                  value={settings.workspaceName}
                  onChange={(e) => updateSettings({ workspaceName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold mb-1">Default Language</label>
                <select
                  value={settings.defaultLanguage}
                  onChange={(e) => updateSettings({ defaultLanguage: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
                >
                  <option>English (US)</option>
                  <option>English (UK)</option>
                  <option>Spanish</option>
                  <option>French</option>
                  <option>German</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold mb-1">
                  Role UI Visibility Preview
                </label>
                <select
                  value={activeRole}
                  onChange={(e) =>
                    setActiveRole(
                      e.target.value as 'Owner' | 'Creative Director' | 'Producer' | 'Reviewer'
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant text-[13px]"
                >
                  <option>Owner</option>
                  <option>Creative Director</option>
                  <option>Producer</option>
                  <option>Reviewer</option>
                </select>
              </div>
            </div>
            <p className="text-[11.5px] text-light-on-surface-variant bg-light-surface-container-low p-2.5 rounded-lg">
              Role preview adjusts sidebar visibility only (e.g. hiding Billing for Producer /
              Reviewer). Frontend visibility is never a substitute for backend authorization.
            </p>
          </section>

          {/* AI Agent Preferences & Guardrails */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-3">
            <h2 className="font-headline text-[18px] text-light-on-surface">
              AI Agent Preferences & Guardrails
            </h2>
            <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-light-surface-container-low cursor-pointer">
              <div>
                <div className="text-[13.5px] font-semibold text-light-on-surface">
                  Require Human Approval Before Publishing
                </div>
                <div className="text-[12px] text-light-on-surface-variant">
                  Enforce manual sign-off in Review & Approval before staging drafts.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.requireHumanApproval}
                onChange={(e) => updateSettings({ requireHumanApproval: e.target.checked })}
                className="h-4 w-4 accent-light-primary shrink-0"
              />
            </label>
            <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-light-surface-container-low cursor-pointer">
              <div>
                <div className="text-[13.5px] font-semibold text-light-on-surface">
                  Auto-Run Brand Consistency Checks
                </div>
                <div className="text-[12px] text-light-on-surface-variant">
                  Automatically verify logo safe-zones, fonts, and -14 LUFS loudness on export.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoRunBrandCheck}
                onChange={(e) => updateSettings({ autoRunBrandCheck: e.target.checked })}
                className="h-4 w-4 accent-light-primary shrink-0"
              />
            </label>
          </section>

          {/* Integration Settings */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-3">
            <h2 className="font-headline text-[18px] text-light-on-surface">
              Integration Readiness
            </h2>
            {[
              { name: 'Gemini Server API', note: 'Server-side endpoint wired at /api/ai/*', state: 'Env Key Required' },
              { name: 'FFmpeg Video Worker', note: 'Interface ready in videoProcessingService', state: 'Pending Backend' },
              { name: 'Audio DSP & TTS Worker', note: 'Server-side endpoints wired at /api/v1/workspaces/:id/audio-generation & /speech-intelligence', state: 'Operational' },
              { name: 'Social OAuth Connectors', note: 'YouTube, IG, LinkedIn, TikTok, FB', state: 'Not Connected' },
            ].map((intg) => (
              <div
                key={intg.name}
                className="p-3 rounded-xl bg-light-surface-container-low flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-[13px] font-semibold text-light-on-surface">{intg.name}</div>
                  <div className="text-[11.5px] text-light-on-surface-variant">{intg.note}</div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-warning-container text-on-warning-container text-[11px] font-semibold whitespace-nowrap">
                  {intg.state}
                </span>
              </div>
            ))}
          </section>
        </div>

        <aside className="xl:col-span-5 space-y-5">
          {/* Security & Authentication */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-3">
            <h2 className="font-headline text-[18px] text-light-on-surface">
              Security & Authentication
            </h2>
            <div className="p-3.5 rounded-xl bg-light-surface-container-low flex items-center justify-between">
              <div>
                <div className="text-[13.5px] font-semibold text-light-on-surface">
                  Two-Factor Authentication (2FA)
                </div>
                <div className="text-[12px] text-light-on-surface-variant">
                  Authenticator app & hardware keys (planned)
                </div>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-success-container text-on-success-container text-[11px] font-semibold">
                {settings.twoFactorEnabled ? 'Enabled (Mock)' : 'Disabled'}
              </span>
            </div>
            <div className="p-3.5 rounded-xl bg-light-surface-container-low flex items-center justify-between">
              <div>
                <div className="text-[13.5px] font-semibold text-light-on-surface">
                  Enterprise SAML SSO
                </div>
                <div className="text-[12px] text-light-on-surface-variant">
                  Okta / Google Workspace directory (planned)
                </div>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-info-container text-on-info-container text-[11px] font-semibold">
                {settings.ssoConfigured ? 'Configured (Mock)' : 'Off'}
              </span>
            </div>
          </section>

          {/* Notifications */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5 space-y-3">
            <h2 className="font-headline text-[18px] text-light-on-surface">Notifications</h2>
            {[
              {
                label: 'Approval & QA Flag Alerts',
                checked: settings.notifyApprovals,
                key: 'notifyApprovals' as const,
              },
              {
                label: '4K Export Completions',
                checked: settings.notifyExports,
                key: 'notifyExports' as const,
              },
              {
                label: 'Weekly Analytics Digest',
                checked: settings.notifyDigest,
                key: 'notifyDigest' as const,
              },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between p-3 rounded-xl bg-light-surface-container-low cursor-pointer"
              >
                <span className="text-[13px] font-medium text-light-on-surface">{item.label}</span>
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => updateSettings({ [item.key]: e.target.checked })}
                  className="h-4 w-4 accent-light-primary"
                />
              </label>
            ))}
          </section>

          {/* Account Management */}
          <section className="rounded-2xl bg-light-surface-container-lowest border border-light-error/30 p-5 space-y-3">
            <h2 className="font-headline text-[17px] text-light-error">Account Management</h2>
            <p className="text-[12.5px] text-light-on-surface-variant">
              Archiving pauses all active AI agents and locks scheduled publications immediately.
            </p>
            <button
              type="button"
              onClick={() => setConfirmArchive(true)}
              className="px-4 py-2 rounded-lg border border-light-error/50 text-light-error hover:bg-light-error-container/40 text-[13px] font-medium"
            >
              Archive Workspace
            </button>
          </section>
        </aside>
      </div>

      {/* Confirm Archive Dialog */}
      {confirmArchive && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-scrim/45 backdrop-blur-[2px] p-4"
          onClick={() => setConfirmArchive(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-headline text-[18px] text-light-on-surface">
              Archive Workspace?
            </h3>
            <p className="text-[13px] text-light-on-surface-variant leading-relaxed">
              This will pause running agents and stop queued publishing slots for{' '}
              <span className="font-semibold text-light-on-surface">{settings.workspaceName}</span>.
              You can restore it anytime.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmArchive(false)}
                className="px-4 py-2 rounded-lg border border-light-outline-variant text-[13px] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmArchive(false);
                  pushToast('Workspace archive request logged (demo safeguard active)', 'warning');
                }}
                className="px-4 py-2 rounded-lg bg-light-error text-light-on-error text-[13px] font-medium"
              >
                Confirm Archive
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
