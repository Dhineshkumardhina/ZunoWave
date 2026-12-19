import React from 'react';
import { useApp } from '../context/AppContext';
import { Button } from '../components/ui';

export const NotFoundPage: React.FC = () => {
  const { setRoute } = useApp();
  const attemptedPath = typeof window !== 'undefined' ? window.location.pathname : '';

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60 p-8 text-center space-y-5">
        <div className="mx-auto h-14 w-14 rounded-2xl bg-light-secondary-container text-light-primary flex items-center justify-center">
          <span className="material-symbols-outlined text-[28px]">explore_off</span>
        </div>
        <div className="space-y-2">
          <div className="font-mono text-[12px] font-semibold uppercase tracking-wider text-light-primary">
            Error 404
          </div>
          <h1 className="font-headline text-[24px] text-light-on-surface">Page not found</h1>
          <p className="text-[13.5px] text-light-on-surface-variant leading-relaxed">
            The route{' '}
            <code className="font-mono text-[12px] px-1.5 py-0.5 rounded bg-light-surface-container text-light-on-surface">
              {attemptedPath || '/'}
            </code>{' '}
            does not match any ZunoWave workspace module.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Button
            variant="outline"
            icon="arrow_back"
            onClick={() => window.history.back()}
          >
            Go Back
          </Button>
          <Button icon="dashboard" onClick={() => setRoute('overview')}>
            Return to Dashboard
          </Button>
        </div>
      </div>
    </div>
  );
};
