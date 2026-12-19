import { beforeEach, describe, expect, it } from 'vitest';
import { workspaceService } from './workspaceService';

describe('workspaceService', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('returns fallback when storage is empty', () => {
    const fallback = { workspaceId: 'business', count: 1 };
    expect(workspaceService.load(fallback)).toEqual(fallback);
  });

  it('persists and loads state with merge function support', () => {
    workspaceService.save({ workspaceId: 'agency', count: 5 });
    const loaded = workspaceService.load(
      { workspaceId: 'business', count: 0, extra: true },
      (parsed, base) => ({ ...base, ...parsed, extra: base.extra })
    );
    expect(loaded).toEqual({ workspaceId: 'agency', count: 5, extra: true });
  });

  it('recovers gracefully from corrupted JSON in localStorage', () => {
    window.localStorage.setItem('zunowave_state_v1', '{invalid-json');
    const fallback = { workspaceId: 'personal' };
    expect(workspaceService.load(fallback)).toEqual(fallback);
  });

  it('clears persisted state', () => {
    workspaceService.save({ workspaceId: 'agency' });
    workspaceService.clear();
    expect(window.localStorage.getItem('zunowave_state_v1')).toBeNull();
  });
});
