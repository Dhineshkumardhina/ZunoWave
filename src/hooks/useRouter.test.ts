import { describe, expect, it } from 'vitest';
import { ROUTE_PATHS, resolveRouteFromPath } from './useRouter';

describe('useRouter path resolution', () => {
  it('resolves all canonical ROUTE_PATHS correctly', () => {
    for (const [route, path] of Object.entries(ROUTE_PATHS)) {
      expect(resolveRouteFromPath(path)).toBe(route);
      expect(resolveRouteFromPath(`${path}/`)).toBe(route);
    }
  });

  it('resolves root and legacy route aliases', () => {
    expect(resolveRouteFromPath('/')).toBe('overview');
    expect(resolveRouteFromPath('/overview')).toBe('overview');
    expect(resolveRouteFromPath('/video')).toBe('video');
    expect(resolveRouteFromPath('/audio')).toBe('audio');
    expect(resolveRouteFromPath('/approval')).toBe('approval');
  });

  it('resolves unknown paths to not-found instead of silently redirecting', () => {
    expect(resolveRouteFromPath('/does-not-exist')).toBe('not-found');
    expect(resolveRouteFromPath('/projects/unknown/deep')).toBe('not-found');
  });
});
