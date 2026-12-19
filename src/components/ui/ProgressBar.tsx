import React from 'react';
import { cn } from '../../utils/formatters';

interface ProgressBarProps {
  value: number;
  max?: number;
  toneClass?: string;
  heightClass?: string;
  className?: string;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({
  value,
  max = 100,
  toneClass = 'bg-light-primary',
  heightClass = 'h-2',
  className,
}) => {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('w-full rounded-full bg-light-surface-container overflow-hidden', heightClass, className)}
    >
      <div className={cn('h-full rounded-full transition-all', toneClass)} style={{ width: `${pct}%` }} />
    </div>
  );
};
