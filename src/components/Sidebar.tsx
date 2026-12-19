import React, { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { RouteId } from '../types';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

interface NavItem {
  id: RouteId;
  label: string;
  icon: string;
  badge?: number;
}

interface SidebarProps {
  onNavigate?: (id: RouteId) => void;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ onNavigate, onCloseMobile }) => {
  const { route, setRoute, pendingApprovalCount, workspaceId, activeRole } = useApp();

  const primaryNav: NavItem[] = useMemo(
    () => [
      { id: 'overview', label: 'Overview', icon: 'dashboard' },
      { id: 'projects', label: 'My Projects', icon: 'folder_copy' },
    ],
    []
  );

  const studioNav: NavItem[] = useMemo(
    () => [
      { id: 'research', label: 'AI Research', icon: 'travel_explore' },
      { id: 'strategy', label: 'Content Strategy', icon: 'calendar_month' },
      { id: 'scripts', label: 'Script Studio', icon: 'edit_note' },
      { id: 'video', label: 'Video Studio', icon: 'movie_edit' },
      { id: 'audio', label: 'Audio Studio', icon: 'graphic_eq' },
      { id: 'assets', label: 'Asset Library', icon: 'perm_media' },
    ],
    []
  );

  const operationsNav: NavItem[] = useMemo(
    () => [
      {
        id: 'approval',
        label: 'Review & Approval',
        icon: 'fact_check',
        badge: pendingApprovalCount > 0 ? pendingApprovalCount : undefined,
      },
      { id: 'publishing', label: 'Publishing', icon: 'send' },
      { id: 'analytics', label: 'Analytics', icon: 'insights' },
      { id: 'agents', label: 'AI Agents', icon: 'smart_toy' },
    ],
    [pendingApprovalCount]
  );

  const bottomNav: NavItem[] = useMemo(() => {
    const items: NavItem[] = [
      {
        id: 'team',
        label: workspaceId === 'agency' ? 'Clients & Team' : 'Team Management',
        icon: 'group',
      },
    ];
    // Frontend UI visibility preview only — backend authorization must enforce real access
    if (activeRole === 'Owner' || activeRole === 'Creative Director') {
      items.push({ id: 'billing', label: 'Billing', icon: 'credit_card' });
    }
    items.push({ id: 'settings', label: 'Settings', icon: 'settings' });
    return items;
  }, [activeRole, workspaceId]);

  const handleSelect = (id: RouteId) => {
    setRoute(id);
    onNavigate?.(id);
  };

  const renderItem = (item: NavItem) => {
    const active = route === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleSelect(item.id)}
        className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] transition-colors whitespace-nowrap shrink-0 text-left cursor-pointer ${
          active
            ? 'bg-light-secondary-container text-light-on-secondary-container font-semibold'
            : 'text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface font-medium'
        }`}
      >
        <span
          className={`material-symbols-outlined text-[19px] shrink-0 ${
            active ? 'text-light-primary material-symbols-filled' : 'text-light-on-surface-variant'
          }`}
        >
          {item.icon}
        </span>
        <span className="flex-1 truncate">{item.label}</span>
        {typeof item.badge === 'number' && (
          <span className="px-1.5 py-0.5 text-[11px] font-semibold font-mono tabular-nums rounded-full bg-warning-container text-on-warning-container shrink-0">
            {item.badge}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="h-full flex flex-col bg-light-surface-container-lowest border-r border-light-surface-variant">
      {/* Brand header */}
      <div className="h-16 px-4 flex items-center gap-2.5 border-b border-light-surface-variant shrink-0">
        <button
          type="button"
          onClick={() => handleSelect('overview')}
          className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
        >
          <div className="h-9 w-9 rounded-xl bg-light-primary flex items-center justify-center shrink-0 shadow-sm">
            <span className="material-symbols-outlined text-light-on-primary text-[20px]">
              waves
            </span>
          </div>
          <div className="min-w-0">
            <div className="font-display text-[17px] leading-tight text-light-on-surface tracking-tight">
              ZunoWave
            </div>
            <div className="text-[11px] leading-tight text-light-on-surface-variant truncate">
              Create Beyond Limits.
            </div>
          </div>
        </button>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-lg hover:bg-light-surface-container text-light-on-surface-variant"
            aria-label="Close navigation menu"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        )}
      </div>

      <WorkspaceSwitcher />

      {/* Navigation Sections */}
      <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-5" aria-label="Primary navigation">
        <div className="space-y-0.5">{primaryNav.map(renderItem)}</div>

        <div>
          <div className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-light-outline">
            Production Studios
          </div>
          <div className="space-y-0.5">{studioNav.map(renderItem)}</div>
        </div>

        <div>
          <div className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-light-outline">
            Operations
          </div>
          <div className="space-y-0.5">{operationsNav.map(renderItem)}</div>
        </div>
      </nav>

      {/* Bottom Workspace Links */}
      <div className="px-3 py-3 border-t border-light-surface-variant space-y-0.5 shrink-0">
        {bottomNav.map(renderItem)}
      </div>
    </div>
  );
};
