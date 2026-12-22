import { describe, expect, it } from 'vitest';
import { createExecutionPlan } from './orchestrator';
import { SPECIALIST_AGENTS, listSpecialistAgentsMetadata } from './specialistAgents';
import { AGENT_IDS } from './types';

describe('Phase 3C Multi-Agent Orchestration Unit Tests', () => {
  it('registers all 7 specialist agents with unique IDs, schemas, and no autonomous publish', () => {
    const metadata = listSpecialistAgentsMetadata();
    expect(metadata.length).toBe(7);

    const ids = new Set(metadata.map((m) => m.id));
    expect(ids.size).toBe(7);

    for (const id of AGENT_IDS) {
      const agent = SPECIALIST_AGENTS[id];
      expect(agent).toBeDefined();
      expect(agent.canAutonomousPublish).toBe(false);
      expect(agent.requiredPermission).toBe('ai:run');
      expect(agent.defaultTimeoutMs).toBeGreaterThan(0);
      expect(agent.maxRetries).toBeGreaterThanOrEqual(1);
    }
  });

  it('builds a 5-wave DAG plan with parallel waves and task dependencies', () => {
    const plan = createExecutionPlan({ enableSeo: true, enableOptimization: true });
    expect(plan.length).toBe(7);

    const wave1 = plan.filter((s) => s.wave === 1).map((s) => s.agentId);
    expect(wave1).toEqual(['research-agent', 'audience-intelligence-agent']);

    const strategy = plan.find((s) => s.agentId === 'strategy-agent');
    expect(strategy?.dependsOn).toEqual(['research-agent', 'audience-intelligence-agent']);

    const wave4 = plan.filter((s) => s.wave === 4).map((s) => s.agentId);
    expect(wave4).toEqual(['seo-agent', 'content-optimization-agent']);

    const qa = plan.find((s) => s.agentId === 'qa-agent');
    expect(qa?.dependsOn).toEqual([
      'scriptwriting-agent',
      'seo-agent',
      'content-optimization-agent',
    ]);
  });

  it('adjusts QA dependencies when conditional agents are disabled', () => {
    const plan = createExecutionPlan({ enableSeo: false, enableOptimization: false });
    const qa = plan.find((s) => s.agentId === 'qa-agent');
    expect(qa?.dependsOn).toEqual(['scriptwriting-agent']);
  });
});
