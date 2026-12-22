import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useApp } from '../context/AppContext';
import { WORKSPACES } from '../data/seedData';
import { WorkspaceId } from '../types';
import { useClickOutside } from '../hooks/useClickOutside';
import { Button, FieldLabel, Input, Modal, Select } from './ui';

export const WorkspaceSwitcher: React.FC = () => {
  const {
    workspaceId,
    setWorkspaceId,
    activeWorkspaceUuid,
    backendWorkspaces,
    switchBackendWorkspace,
    createBackendWorkspace,
    customWorkspaceMeta,
    updateWorkspaceDetails,
  } = useApp();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<WorkspaceId>('business');
  const [newGoal, setNewGoal] = useState('Multi-channel launch production');
  const [saving, setSaving] = useState(false);

  const ref = React.useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);

  const activeBackendWs = backendWorkspaces.find((w) => w.id === activeWorkspaceUuid);
  const activeBase = WORKSPACES[workspaceId];
  const activeName =
    activeBackendWs?.name || customWorkspaceMeta[workspaceId]?.name || activeBase.name;

  const workspaceList = useMemo(
    () =>
      (Object.keys(WORKSPACES) as WorkspaceId[]).map((id) => ({
        ...WORKSPACES[id],
        displayName: customWorkspaceMeta[id]?.name || WORKSPACES[id].name,
      })),
    [customWorkspaceMeta]
  );

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || saving) return;
    setSaving(true);
    try {
      const apiType =
        newType === 'personal' ? 'PERSONAL' : newType === 'agency' ? 'AGENCY' : 'BUSINESS';
      const created = await createBackendWorkspace({
        name: newName.trim(),
        type: apiType,
        goal: newGoal.trim(),
      });
      if (created) {
        await queryClient.invalidateQueries();
      } else {
        updateWorkspaceDetails(newType, newName.trim(), newGoal.trim());
        setWorkspaceId(newType);
      }
      setNewName('');
      setCreateOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="px-3 pt-3 pb-2 shrink-0" ref={ref}>
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-light-surface-container-low border border-light-outline-variant/60 hover:border-light-primary/50 transition-colors text-left cursor-pointer"
          aria-expanded={open}
          aria-haspopup="listbox"
        >
          <div className="h-8 w-8 rounded-lg bg-light-secondary-container text-light-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[18px]">{activeBase.icon}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-light-on-surface truncate">
              {activeName}
            </div>
            <div className="text-[11px] text-light-on-surface-variant truncate">
              {activeBase.tier}
            </div>
          </div>
          <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant shrink-0">
            unfold_more
          </span>
        </button>

        {open && (
          <div
            role="listbox"
            className="absolute left-0 right-0 mt-1.5 z-40 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-xl p-1.5 space-y-0.5"
          >
            {backendWorkspaces.length > 0
              ? backendWorkspaces.map((ws) => {
                  const isSelected = ws.id === activeWorkspaceUuid;
                  const icon =
                    ws.type === 'PERSONAL'
                      ? 'person'
                      : ws.type === 'AGENCY'
                        ? 'workspaces'
                        : 'corporate_fare';
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={async () => {
                        setOpen(false);
                        await switchBackendWorkspace(ws.id);
                        await queryClient.invalidateQueries();
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-light-secondary-container text-light-on-secondary-container'
                          : 'hover:bg-light-surface-container-low text-light-on-surface'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px] text-light-primary shrink-0">
                        {icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-semibold truncate">{ws.name}</div>
                        <div className="text-[11px] text-light-on-surface-variant truncate">
                          {ws.type} • {ws.roleName || ws.roleKey}
                        </div>
                      </div>
                      {isSelected && (
                        <span className="material-symbols-outlined text-[16px] text-light-primary shrink-0">
                          check
                        </span>
                      )}
                    </button>
                  );
                })
              : workspaceList.map((ws) => {
                  const isSelected = ws.id === workspaceId;
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        setWorkspaceId(ws.id);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-light-secondary-container text-light-on-secondary-container'
                          : 'hover:bg-light-surface-container-low text-light-on-surface'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px] text-light-primary shrink-0">
                        {ws.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-semibold truncate">{ws.displayName}</div>
                        <div className="text-[11px] text-light-on-surface-variant truncate">
                          {ws.subtitle}
                        </div>
                      </div>
                      {isSelected && (
                        <span className="material-symbols-outlined text-[16px] text-light-primary shrink-0">
                          check
                        </span>
                      )}
                    </button>
                  );
                })}

            <div className="border-t border-light-surface-variant pt-1 mt-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setCreateOpen(true);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[12px] font-semibold text-light-primary hover:bg-light-secondary-container/40 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">add_business</span>
                <span>Create / Rename Workspace</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Configure Workspace"
        subtitle="Creates or customizes a workspace context in local state."
        size="sm"
      >
        <form onSubmit={handleSaveWorkspace} className="space-y-4">
          <div>
            <FieldLabel htmlFor="ws-type">Workspace Type</FieldLabel>
            <Select
              id="ws-type"
              value={newType}
              onChange={(e) => setNewType(e.target.value as WorkspaceId)}
            >
              <option value="personal">Personal Workspace</option>
              <option value="business">Business Workspace</option>
              <option value="agency">Agency Workspace</option>
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="ws-name">Workspace Name</FieldLabel>
            <Input
              id="ws-name"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Northstar Creative Studio"
            />
          </div>
          <div>
            <FieldLabel htmlFor="ws-goal">Workspace Goal</FieldLabel>
            <Input
              id="ws-goal"
              value={newGoal}
              onChange={(e) => setNewGoal(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Workspace</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
