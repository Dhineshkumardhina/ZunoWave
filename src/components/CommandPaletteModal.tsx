import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { RouteId } from '../types';

interface SearchResult {
  id: string;
  label: string;
  subtitle: string;
  icon: string;
  category: 'Modules' | 'Projects' | 'Assets';
  action: () => void;
}

const MODULE_ITEMS: { id: RouteId; label: string; subtitle: string; icon: string }[] = [
  { id: 'auth', label: 'Sign In / Switch Account', subtitle: 'Workspace authentication preview', icon: 'login' },
  { id: 'overview', label: 'Overview Dashboard', subtitle: 'KPIs, pipeline & activity', icon: 'dashboard' },
  { id: 'projects', label: 'My Projects', subtitle: 'Manage active productions', icon: 'folder_copy' },
  { id: 'research', label: 'AI Research Room', subtitle: 'Trend discovery & agent chat', icon: 'travel_explore' },
  { id: 'strategy', label: 'Content Strategy Room', subtitle: 'Pillars & campaign calendar', icon: 'calendar_month' },
  { id: 'scripts', label: 'AI Script Studio', subtitle: 'Scene editor & AI revisions', icon: 'edit_note' },
  { id: 'video', label: 'Advanced AI Video Studio', subtitle: 'Monitor, AI edit & timeline', icon: 'movie_edit' },
  { id: 'audio', label: 'Audio Studio', subtitle: 'Voiceover, LUFS & music mix', icon: 'graphic_eq' },
  { id: 'assets', label: 'Asset Library', subtitle: 'Media folders & brand kit', icon: 'perm_media' },
  { id: 'approval', label: 'Review & Approval', subtitle: 'QA checklist & human sign-off', icon: 'fact_check' },
  { id: 'publishing', label: 'Publishing Center', subtitle: 'Draft queue & OAuth requirements', icon: 'send' },
  { id: 'analytics', label: 'Analytics & Intelligence', subtitle: 'Performance trends & ROI', icon: 'insights' },
  { id: 'agents', label: 'AI Agent Control Center', subtitle: 'Orchestrator & 8 agents', icon: 'smart_toy' },
  { id: 'team', label: 'Team & Client Management', subtitle: 'Roles & agency brands', icon: 'group' },
  { id: 'billing', label: 'Billing & Subscription', subtitle: 'Plan, usage & invoices', icon: 'credit_card' },
  { id: 'settings', label: 'Settings & Security', subtitle: 'Workspace, 2FA & guardrails', icon: 'settings' },
];

export const CommandPaletteModal: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setRoute,
    projects,
    setSelectedProjectId,
    assets,
  } = useApp();
  const [query, setQuery] = useState('');

  const results = useMemo<SearchResult[]>(() => {
    const q = query.trim().toLowerCase();
    const list: SearchResult[] = [];

    for (const mod of MODULE_ITEMS) {
      if (!q || mod.label.toLowerCase().includes(q) || mod.subtitle.toLowerCase().includes(q)) {
        list.push({
          id: `mod-${mod.id}`,
          label: mod.label,
          subtitle: mod.subtitle,
          icon: mod.icon,
          category: 'Modules',
          action: () => {
            setRoute(mod.id);
            setCommandPaletteOpen(false);
          },
        });
      }
    }

    for (const proj of projects) {
      if (!q || proj.title.toLowerCase().includes(q) || proj.status.toLowerCase().includes(q)) {
        list.push({
          id: `proj-${proj.id}`,
          label: proj.title,
          subtitle: `${proj.status} • ${proj.platform}`,
          icon: 'movie',
          category: 'Projects',
          action: () => {
            setSelectedProjectId(proj.id);
            setRoute('projects');
            setCommandPaletteOpen(false);
          },
        });
      }
    }

    for (const asset of assets) {
      if (!q || asset.name.toLowerCase().includes(q) || asset.category.toLowerCase().includes(q)) {
        list.push({
          id: `ast-${asset.id}`,
          label: asset.name,
          subtitle: `${asset.category} • ${asset.meta}`,
          icon: 'description',
          category: 'Assets',
          action: () => {
            setRoute('assets');
            setCommandPaletteOpen(false);
          },
        });
      }
    }

    return list.slice(0, 14);
  }, [assets, projects, query, setCommandPaletteOpen, setRoute, setSelectedProjectId]);

  if (!commandPaletteOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-light-scrim/45 backdrop-blur-[2px] p-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-lg rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-light-surface-variant">
          <span className="material-symbols-outlined text-[20px] text-light-on-surface-variant">
            search
          </span>
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to studio, project, or asset…"
            className="flex-1 text-[14px] text-light-on-surface bg-transparent focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(false)}
            className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-light-surface-container border border-light-outline-variant text-light-on-surface-variant"
          >
            ESC
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {results.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-light-on-surface-variant">
              No matching modules, projects, or assets found.
            </div>
          ) : (
            results.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.action}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-light-surface-container-low text-left transition-colors"
              >
                <div className="h-8 w-8 rounded-lg bg-light-secondary-container/70 text-light-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[18px]">{item.icon}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-light-on-surface truncate">
                    {item.label}
                  </div>
                  <div className="text-[11.5px] text-light-on-surface-variant truncate">
                    {item.subtitle}
                  </div>
                </div>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-light-surface-container text-light-on-surface-variant shrink-0">
                  {item.category}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
