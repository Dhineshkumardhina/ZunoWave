/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppProvider, useApp } from './context/AppContext';
import { AppShell } from './components/AppShell';
import { CreateProjectModal } from './components/CreateProjectModal';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { ToastContainer } from './components/ToastContainer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoadingState } from './components/ui';

const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const ProjectsPage = lazy(() =>
  import('./pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage }))
);
const ResearchPage = lazy(() =>
  import('./pages/ResearchPage').then((m) => ({ default: m.ResearchPage }))
);
const StrategyPage = lazy(() =>
  import('./pages/StrategyPage').then((m) => ({ default: m.StrategyPage }))
);
const ScriptStudioPage = lazy(() =>
  import('./pages/ScriptStudioPage').then((m) => ({ default: m.ScriptStudioPage }))
);
const VideoStudioPage = lazy(() =>
  import('./pages/VideoStudioPage').then((m) => ({ default: m.VideoStudioPage }))
);
const AudioStudioPage = lazy(() =>
  import('./pages/AudioStudioPage').then((m) => ({ default: m.AudioStudioPage }))
);
const AssetLibraryPage = lazy(() =>
  import('./pages/AssetLibraryPage').then((m) => ({ default: m.AssetLibraryPage }))
);
const AgentsPage = lazy(() =>
  import('./pages/AgentsPage').then((m) => ({ default: m.AgentsPage }))
);
const ReviewApprovalPage = lazy(() =>
  import('./pages/ReviewApprovalPage').then((m) => ({ default: m.ReviewApprovalPage }))
);
const PublishingPage = lazy(() =>
  import('./pages/PublishingPage').then((m) => ({ default: m.PublishingPage }))
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
);
const TeamPage = lazy(() => import('./pages/TeamPage').then((m) => ({ default: m.TeamPage })));
const BillingPage = lazy(() =>
  import('./pages/BillingPage').then((m) => ({ default: m.BillingPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
);

const ActiveView: React.FC = () => {
  const { route } = useApp();

  switch (route) {
    case 'projects':
      return <ProjectsPage />;
    case 'research':
      return <ResearchPage />;
    case 'strategy':
      return <StrategyPage />;
    case 'scripts':
      return <ScriptStudioPage />;
    case 'video':
      return <VideoStudioPage />;
    case 'audio':
      return <AudioStudioPage />;
    case 'assets':
      return <AssetLibraryPage />;
    case 'agents':
      return <AgentsPage />;
    case 'approval':
      return <ReviewApprovalPage />;
    case 'publishing':
      return <PublishingPage />;
    case 'analytics':
      return <AnalyticsPage />;
    case 'team':
      return <TeamPage />;
    case 'billing':
      return <BillingPage />;
    case 'settings':
      return <SettingsPage />;
    case 'not-found':
      return <NotFoundPage />;
    case 'overview':
    default:
      return <DashboardPage />;
  }
};

const RootRouter: React.FC = () => {
  const { route, setRoute, authSession, authLoading } = useApp();

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-light-surface-container-low">
        <LoadingState label="Verifying session…" />
      </div>
    );
  }

  if (!authSession.authenticated || route === 'auth') {
    return (
      <ErrorBoundary resetKey={route} scopeLabel="Authentication" onNavigateHome={() => setRoute('overview')}>
        <Suspense fallback={<LoadingState label="Loading authentication…" />}>
          <AuthPage />
        </Suspense>
        <ToastContainer />
      </ErrorBoundary>
    );
  }

  return (
    <>
      <AppShell>
        <ErrorBoundary resetKey={route} onNavigateHome={() => setRoute('overview')}>
          <Suspense fallback={<LoadingState label="Loading module…" />}>
            <ActiveView />
          </Suspense>
        </ErrorBoundary>
      </AppShell>
      <CreateProjectModal />
      <CommandPaletteModal />
      <ToastContainer />
    </>
  );
};

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  return (
    <ErrorBoundary scopeLabel="ZunoWave">
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <RootRouter />
        </AppProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
