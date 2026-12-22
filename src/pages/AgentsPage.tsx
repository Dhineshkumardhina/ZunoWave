import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useApp } from '../context/AppContext';
import { domainApiService } from '../services/domainApiService';
import { AgentStatus } from '../types';
import { Button, Modal, ProgressBar, StatusBadge } from '../components/ui';

const HANDOFF_STAGES = [
  { label: 'Research', pct: '64%', active: false },
  { label: 'Strategy', pct: '100%', active: false },
  { label: 'Script', pct: '45%', active: false },
  { label: 'Video', pct: '78%', active: true },
  { label: 'Audio', pct: '0%', active: false },
  { label: 'QA', pct: '92%', active: false },
  { label: 'Publish', pct: '100%', active: false },
  { label: 'Analytics', pct: '100%', active: false },
];

export const AgentsPage: React.FC = () => {
  const { agents, toggleAgentEnabled, triggerAgentRun, activeWorkspaceUuid, selectedProjectId, pushToast } =
    useApp();
  const [selectedAgent, setSelectedAgent] = useState<AgentStatus | null>(null);
  const [isRunningWorkflow, setIsRunningWorkflow] = useState(false);
  const queryClient = useQueryClient();

  const runsQuery = useQuery({
    queryKey: ['orchestration', 'runs', activeWorkspaceUuid],
    queryFn: () => domainApiService.listOrchestrationRuns(activeWorkspaceUuid!),
    enabled: Boolean(activeWorkspaceUuid),
  });
  const latestRun = runsQuery.data?.runs[0] ?? null;

  const refreshRuns = async () => {
    if (!activeWorkspaceUuid) return;
    await queryClient.invalidateQueries({
      queryKey: ['orchestration', 'runs', activeWorkspaceUuid],
    });
  };

  const handleRunOrchestration = async () => {
    if (!activeWorkspaceUuid) {
      pushToast('Sign in to a workspace to execute the backend orchestrator', 'info');
      return;
    }
    setIsRunningWorkflow(true);
    try {
      const res = await domainApiService.createOrchestrationRun(activeWorkspaceUuid, {
        projectId: selectedProjectId || null,
        objective: 'Produce an approved multi-channel launch script with brand QA',
        platform: 'YouTube',
        format: 'YouTube Script',
        allowFallback: true,
        autoStart: true,
      });
      await refreshRuns();
      pushToast(
        `Orchestration run ${res.run.status} (${res.run.executionMode})`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Orchestration failed.', 'error');
    } finally {
      setIsRunningWorkflow(false);
    }
  };

  const handleReviewRun = async (decision: 'APPROVE' | 'REJECT') => {
    if (!activeWorkspaceUuid || !latestRun) return;
    try {
      await domainApiService.reviewOrchestrationRun(activeWorkspaceUuid, latestRun.id, {
        decision,
        note: `Reviewed in AI Agent Control Center (${decision})`,
      });
      await refreshRuns();
      pushToast(`Workflow run ${decision === 'APPROVE' ? 'approved' : 'rejected'}`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Review action failed.', 'error');
    }
  };

  const badgeTone = (status: string) => {
    switch (status) {
      case 'Working':
        return 'info' as const;
      case 'Completed':
        return 'success' as const;
      case 'Needs Attention':
        return 'warning' as const;
      default:
        return 'neutral' as const;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] text-light-on-surface">
            AI Agent Control Center
          </h1>
          <p className="text-[13.5px] text-light-on-surface-variant">
            Inspect task handoffs, assigned projects, and controls across 9 orchestration roles.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            label={
              latestRun
                ? `Orchestrator: ${latestRun.status} • 7 Specialist Agents`
                : 'Mock Orchestration Preview • 9 Agents'
            }
            tone={latestRun ? 'success' : 'warning'}
            dot
          />
          <Button
            size="sm"
            icon="play_arrow"
            disabled={isRunningWorkflow}
            onClick={handleRunOrchestration}
          >
            {isRunningWorkflow ? 'Running DAG…' : 'Run Workflow'}
          </Button>
          {latestRun?.status === 'AWAITING_APPROVAL' && (
            <>
              <Button size="sm" variant="outline" onClick={() => handleReviewRun('APPROVE')}>
                Approve Output
              </Button>
              <Button size="sm" variant="outline" onClick={() => handleReviewRun('REJECT')}>
                Reject
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Honest Orchestration Banner */}
      <div className="px-4 py-2.5 rounded-xl bg-info-container/60 border border-info/30 text-on-info-container text-[12.5px] flex items-center gap-2">
        <span className="material-symbols-outlined text-[18px] shrink-0">info</span>
        <span>
          Mock orchestration service active — independent background agents are <strong>not</strong>{' '}
          executing autonomously. Prepared as a clean interface for a future orchestration engine.
        </span>
      </div>

      {/* Central AI Orchestrator Graph */}
      <section className="rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-headline text-[18px] text-light-on-surface">
              Central AI Orchestrator — Task Handoff Graph
            </h2>
            <p className="text-[12.5px] text-light-on-surface-variant">
              Sample 8-stage handoff sequence illustrating planned agent coordination.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto pb-2">
          <div className="min-w-[780px] flex items-center justify-between gap-2">
            {HANDOFF_STAGES.map((stage, idx) => (
              <React.Fragment key={stage.label}>
                <div
                  className={`flex-1 p-3 rounded-xl border text-center ${
                    stage.active
                      ? 'bg-light-primary text-light-on-primary border-light-primary shadow-sm'
                      : 'bg-light-surface-container-low text-light-on-surface border-light-outline-variant/60'
                  }`}
                >
                  <div className="text-[12.5px] font-semibold">{stage.label}</div>
                  <div
                    className={`mt-1 font-mono text-[13px] font-bold tabular-nums ${
                      stage.active ? 'text-light-on-primary' : 'text-light-primary'
                    }`}
                  >
                    {stage.pct}
                  </div>
                </div>
                {idx < HANDOFF_STAGES.length - 1 && (
                  <span className="material-symbols-outlined text-[18px] text-light-outline shrink-0">
                    arrow_forward
                  </span>
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      </section>

      {/* 8 Specialized Agent Cards */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {agents.map((agent) => {
          const pctMatch = agent.progressLabel.match(/(\d+)%/);
          const pct = pctMatch ? Number(pctMatch[1]) : 0;
          return (
            <div
              key={agent.id}
              className={`rounded-2xl bg-light-surface-container-lowest border p-5 flex flex-col justify-between gap-4 transition-opacity ${
                agent.enabled
                  ? 'border-light-outline-variant/60'
                  : 'border-light-surface-variant opacity-75'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="h-9 w-9 rounded-xl bg-light-secondary-container text-light-primary flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[20px]">smart_toy</span>
                  </div>
                  <StatusBadge label={agent.status} tone={badgeTone(agent.status)} />
                </div>

                <div>
                  <h3 className="text-[14.5px] font-semibold text-light-on-surface">
                    {agent.name}
                  </h3>
                  <p className="text-[12px] text-light-on-surface-variant mt-1 leading-relaxed">
                    {agent.description}
                  </p>
                </div>

                <div className="p-2.5 rounded-lg bg-light-surface-container-low text-[12px] space-y-1.5">
                  <div className="text-light-on-surface font-medium truncate">
                    {agent.currentTask}
                  </div>
                  <ProgressBar value={pct} heightClass="h-1.5" />
                  <div className="font-mono text-[11px] text-light-on-surface-variant">
                    {agent.progressLabel}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-surface-variant">
                <button
                  type="button"
                  onClick={() => setSelectedAgent(agent)}
                  className="text-[12px] font-semibold text-light-primary hover:underline cursor-pointer"
                >
                  Details & History
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleAgentEnabled(agent.id)}
                    className="text-[11.5px] text-light-on-surface-variant hover:text-light-on-surface cursor-pointer"
                  >
                    {agent.enabled ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerAgentRun(agent.id)}
                    className="px-2.5 py-1 rounded-lg bg-light-secondary-container hover:bg-light-surface-variant text-light-on-secondary-container text-[11.5px] font-semibold cursor-pointer"
                  >
                    Run Mock
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </section>

      {/* Agent Detail Panel Modal */}
      <Modal
        open={Boolean(selectedAgent)}
        onClose={() => setSelectedAgent(null)}
        title={selectedAgent?.name ?? ''}
        subtitle={selectedAgent ? `Assigned project: ${selectedAgent.workspace}` : ''}
        size="md"
      >
        {selectedAgent && (
          <div className="space-y-4 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-light-on-surface-variant">Current Status</span>
              <StatusBadge label={selectedAgent.status} tone={badgeTone(selectedAgent.status)} />
            </div>
            <div className="p-3.5 rounded-xl bg-light-surface-container-low space-y-1">
              <div className="text-[11.5px] font-semibold uppercase text-light-outline">
                Current Task
              </div>
              <div className="font-medium text-light-on-surface">{selectedAgent.currentTask}</div>
            </div>
            <div className="space-y-2">
              <div className="text-[11.5px] font-semibold uppercase text-light-outline">
                Sample Task History (Mock)
              </div>
              <div className="space-y-2 text-[12.5px]">
                <div className="p-2.5 rounded-lg border border-light-surface-variant flex justify-between">
                  <span>Handoff initialized from Orchestrator</span>
                  <span className="font-mono text-light-outline">14m ago</span>
                </div>
                <div className="p-2.5 rounded-lg border border-light-surface-variant flex justify-between">
                  <span>Context loaded for {selectedAgent.workspace}</span>
                  <span className="font-mono text-light-outline">1h ago</span>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setSelectedAgent(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  triggerAgentRun(selectedAgent.id);
                  setSelectedAgent(null);
                }}
              >
                Trigger Mock Pass
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
