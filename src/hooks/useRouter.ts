import { useCallback, useEffect, useState } from 'react';
import { RouteId } from '../types';

export const ROUTE_PATHS: Record<Exclude<RouteId, 'not-found'>, string> = {
  auth: '/auth',
  overview: '/dashboard',
  projects: '/projects',
  research: '/research',
  strategy: '/strategy',
  scripts: '/scripts',
  video: '/video-studio',
  audio: '/audio-studio',
  assets: '/assets',
  agents: '/agents',
  approval: '/review',
  publishing: '/publishing',
  analytics: '/analytics',
  team: '/team',
  billing: '/billing',
  settings: '/settings',
};

const PATH_TO_ROUTE: Record<string, RouteId> = Object.entries(ROUTE_PATHS).reduce<
  Record<string, RouteId>
>((acc, [route, path]) => {
  acc[path] = route as RouteId;
  return acc;
}, {
  '/': 'overview',
  '/overview': 'overview',
  '/video': 'video',
  '/audio': 'audio',
  '/approval': 'approval',
});

export function resolveRouteFromPath(pathname: string): RouteId {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return PATH_TO_ROUTE[normalized] ?? 'not-found';
}

export function useRouter() {
  const [route, setRouteState] = useState<RouteId>(() =>
    resolveRouteFromPath(window.location.pathname)
  );

  useEffect(() => {
    const currentPath = window.location.pathname;
    if (currentPath === '/' || currentPath === '') {
      window.history.replaceState({}, '', ROUTE_PATHS.overview);
    }

    const handlePopState = () => {
      setRouteState(resolveRouteFromPath(window.location.pathname));
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((next: RouteId, options?: { replace?: boolean }) => {
    const targetRoute: Exclude<RouteId, 'not-found'> =
      next === 'not-found' ? 'overview' : next;
    const targetPath = ROUTE_PATHS[targetRoute];
    if (window.location.pathname !== targetPath) {
      if (options?.replace) {
        window.history.replaceState({}, '', targetPath);
      } else {
        window.history.pushState({}, '', targetPath);
      }
    }
    setRouteState(targetRoute);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const currentPath =
    route === 'not-found' ? window.location.pathname : ROUTE_PATHS[route];

  return { route, navigate, path: currentPath };
}
