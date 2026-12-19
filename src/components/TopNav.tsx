import React, { useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { RouteId } from '../types';
import { IMAGES } from '../data/seedData';
import { useClickOutside } from '../hooks/useClickOutside';
import { getInitials } from '../utils/formatters';
import { Avatar } from './ImageWithFallback';

const ROUTE_META: Record<RouteId, { section: string; label: string }> = {
  auth: { section: 'Account', label: 'Sign In' },
  overview: { section: 'Overview', label: 'Dashboard' },
  projects: { section: 'Workspace', label: 'My Projects' },
  research: { section: 'Production Studios', label: 'AI Research Room' },
  strategy: { section: 'Production Studios', label: 'Content Strategy' },
  scripts: { section: 'Production Studios', label: 'AI Script Studio' },
  video: { section: 'Production Studios', label: 'Video Studio' },
  audio: { section: 'Production Studios', label: 'Audio Studio' },
  assets: { section: 'Production Studios', label: 'Asset Library' },
  approval: { section: 'Operations', label: 'Quality Review & Approval' },
  publishing: { section: 'Operations', label: 'Publishing Center' },
  analytics: { section: 'Operations', label: 'Analytics & Intelligence' },
  agents: { section: 'Operations', label: 'AI Agent Control Center' },
  team: { section: 'Workspace', label: 'Team & Client Management' },
  billing: { section: 'Workspace', label: 'Billing & Subscription' },
  settings: { section: 'Workspace', label: 'Settings & Security' },
  'not-found': { section: 'Navigation', label: 'Page Not Found' },
};

interface TopNavProps {
  onOpenMobileMenu: () => void;
  onOpenHelp: () => void;
}

export const TopNav: React.FC<TopNavProps> = ({ onOpenMobileMenu, onOpenHelp }) => {
  const {
    route,
    setRoute,
    pendingApprovalCount,
    setCreateProjectModalOpen,
    setCommandPaletteOpen,
    activityFeed,
    settings,
    authSession,
    signOutLocal,
    resetDemoState,
  } = useApp();

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useClickOutside(notifRef, () => setNotifOpen(false), notifOpen);
  useClickOutside(profileRef, () => setProfileOpen(false), profileOpen);

  const currentMeta = ROUTE_META[route];
  const initials = getInitials(settings.fullName);

  return (
    <header className="sticky top-0 z-30 h-16 bg-light-surface-container-lowest/95 backdrop-blur border-b border-light-surface-variant px-4 lg:px-6 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 -ml-1 rounded-lg hover:bg-light-surface-container text-light-on-surface shrink-0"
          aria-label="Open navigation menu"
        >
          <span className="material-symbols-outlined text-[22px]">menu</span>
        </button>
        <div className="flex items-center gap-2 text-[13px] min-w-0 whitespace-nowrap">
          <span className="hidden sm:inline text-light-on-surface-variant font-medium">
            {currentMeta.section}
          </span>
          <span className="hidden sm:inline text-light-outline-variant">/</span>
          <span className="font-semibold text-light-on-surface truncate">{currentMeta.label}</span>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {/* Search Command Trigger */}
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-light-surface-container-low border border-light-outline-variant/60 hover:border-light-primary/40 text-light-on-surface-variant text-[13px] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <span className="material-symbols-outlined text-[17px]">search</span>
          <span className="text-light-outline pr-4">Search studios, projects…</span>
          <kbd className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface-variant">
            ⌘K
          </kbd>
        </button>
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="md:hidden p-2 rounded-lg hover:bg-light-surface-container text-light-on-surface-variant shrink-0"
          aria-label="Search"
        >
          <span className="material-symbols-outlined text-[20px]">search</span>
        </button>

        {/* Notifications */}
        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={() => {
              setNotifOpen((o) => !o);
              setProfileOpen(false);
            }}
            className="relative p-2 rounded-lg hover:bg-light-surface-container text-light-on-surface-variant shrink-0 transition-colors cursor-pointer"
            aria-label="Notifications"
          >
            <span className="material-symbols-outlined text-[20px]">notifications</span>
            {pendingApprovalCount > 0 && (
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-light-error" />
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-xl p-3 z-40">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-light-surface-variant">
                <span className="text-[13px] font-semibold text-light-on-surface">
                  Studio Activity
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    setRoute('approval');
                  }}
                  className="text-[12px] font-medium text-light-primary hover:underline cursor-pointer"
                >
                  Open Review Queue
                </button>
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {activityFeed.slice(0, 4).map((item) => (
                  <div
                    key={item.id}
                    className="p-2 rounded-lg hover:bg-light-surface-container-low flex items-start gap-2.5 text-[12px]"
                  >
                    <span
                      className={`material-symbols-outlined text-[16px] mt-0.5 shrink-0 ${
                        item.tone === 'warning'
                          ? 'text-warning'
                          : item.tone === 'success'
                            ? 'text-success'
                            : 'text-info'
                      }`}
                    >
                      {item.icon}
                    </span>
                    <div className="min-w-0">
                      <div className="text-light-on-surface leading-snug">
                        <span className="font-semibold">{item.highlight}</span> {item.title}
                      </div>
                      <div className="text-[11px] text-light-on-surface-variant mt-0.5">
                        {item.meta}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Help */}
        <button
          type="button"
          onClick={onOpenHelp}
          className="hidden sm:flex p-2 rounded-lg hover:bg-light-surface-container text-light-on-surface-variant shrink-0 transition-colors cursor-pointer"
          aria-label="Help & Shortcuts"
        >
          <span className="material-symbols-outlined text-[20px]">help</span>
        </button>

        {/* Primary Contextual CTA */}
        <button
          type="button"
          onClick={() => setCreateProjectModalOpen(true)}
          className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <span className="material-symbols-outlined text-[17px]">add</span>
          <span>New Project</span>
        </button>

        {/* Profile Dropdown */}
        <div className="relative" ref={profileRef}>
          <button
            type="button"
            onClick={() => {
              setProfileOpen((o) => !o);
              setNotifOpen(false);
            }}
            className="flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-full hover:bg-light-surface-container transition-colors shrink-0 cursor-pointer"
            aria-label="User menu"
          >
            <Avatar
              src={IMAGES.avatarCreator}
              alt={settings.fullName}
              initials={initials}
              sizeClass="h-8 w-8"
            />
            <span className="hidden xl:inline text-[13px] font-medium text-light-on-surface whitespace-nowrap">
              {settings.fullName}
            </span>
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-60 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-xl p-1.5 z-40">
              <div className="px-2.5 py-2 border-b border-light-surface-variant mb-1">
                <div className="text-[13px] font-semibold text-light-on-surface truncate">
                  {settings.fullName}
                </div>
                <div className="text-[11px] text-light-on-surface-variant truncate">
                  {authSession.email}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setRoute('settings');
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-light-on-surface hover:bg-light-surface-container-low text-left cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">settings</span>
                <span>Workspace Settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setRoute('billing');
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-light-on-surface hover:bg-light-surface-container-low text-left cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">credit_card</span>
                <span>Billing & Credits</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  signOutLocal();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-light-on-surface hover:bg-light-surface-container-low text-left cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">logout</span>
                <span>Switch Account / Sign Out</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  resetDemoState();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-light-error hover:bg-light-error-container/40 text-left cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">restart_alt</span>
                <span>Reset Sample Data</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
