import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppProvider, useApp } from './AppContext';

const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AppProvider>{children}</AppProvider>
);

describe('AppContext project & workspace operations', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState({}, '', '/dashboard');
  });

  it('creates, updates, and deletes a project while keeping at least one project', () => {
    const { result } = renderHook(() => useApp(), { wrapper });
    const initialCount = result.current.projects.length;

    let createdId = '';
    act(() => {
      const created = result.current.createProject({
        title: '   Launch Teaser   ',
        format: 'Product Video',
        platform: 'YouTube 16:9',
        ratio: '16:9',
        language: 'English',
        audience: 'Founders',
        objective: 'Signups',
        brief: 'Short teaser clip',
      });
      createdId = created.id;
    });

    expect(result.current.projects.length).toBe(initialCount + 1);
    expect(result.current.selectedProject.id).toBe(createdId);
    expect(result.current.selectedProject.title).toBe('Launch Teaser');

    act(() => {
      result.current.updateProject(createdId, { status: 'In Production', progress: 55 });
    });

    expect(result.current.selectedProject.status).toBe('In Production');
    expect(result.current.selectedProject.progress).toBe(55);

    act(() => {
      result.current.deleteProject(createdId);
    });

    expect(result.current.projects.length).toBe(initialCount);
    expect(result.current.projects.some((p) => p.id === createdId)).toBe(false);
  });

  it('falls back to Untitled Production when project title is blank', () => {
    const { result } = renderHook(() => useApp(), { wrapper });

    act(() => {
      result.current.createProject({
        title: '    ',
        format: 'Short',
        platform: 'Reels',
        ratio: '9:16',
        language: 'English',
        audience: 'Creators',
        objective: 'Reach',
        brief: '',
      });
    });

    expect(result.current.selectedProject.title).toBe('Untitled Production');
  });

  it('switches between personal, business, and agency workspaces and updates settings name', () => {
    const { result } = renderHook(() => useApp(), { wrapper });

    expect(result.current.workspaceId).toBe('business');

    act(() => {
      result.current.setWorkspaceId('agency');
    });
    expect(result.current.workspaceId).toBe('agency');
    expect(result.current.settings.workspaceName).toBe('Agency Workspace');

    act(() => {
      result.current.setWorkspaceId('personal');
    });
    expect(result.current.workspaceId).toBe('personal');
    expect(result.current.settings.workspaceName).toBe('Personal Workspace');
  });
});
