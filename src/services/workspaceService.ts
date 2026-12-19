const STORAGE_KEY = 'zunowave_state_v1';

/**
 * Local storage persistence adapter for the frontend foundation.
 * Swap this implementation for authenticated REST/database API calls
 * once backend persistence is ready.
 */
export const workspaceService = {
  load<T>(fallback: T, merge?: (parsed: Partial<T>, base: T) => T): T {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Partial<T>;
      return merge ? merge(parsed, fallback) : { ...fallback, ...parsed };
    } catch {
      return fallback;
    }
  },

  save<T>(state: T): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors in preview environments
    }
  },

  clear(): void {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  },
};
