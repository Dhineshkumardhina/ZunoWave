import React from 'react';

interface LoadingStateProps {
  label?: string;
}

export const LoadingState: React.FC<LoadingStateProps> = ({ label = 'Loading workspace…' }) => (
  <div className="flex flex-col items-center justify-center gap-3 py-12 text-light-on-surface-variant">
    <span className="material-symbols-outlined text-[26px] text-light-primary animate-spin">
      progress_activity
    </span>
    <span className="text-[13px] font-medium">{label}</span>
  </div>
);
