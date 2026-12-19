import React from 'react';
import { cn } from '../../utils/formatters';

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'info' | 'error';

const BADGE_STYLES: Record<BadgeTone, string> = {
  neutral: 'bg-light-surface-container-highest text-light-on-surface-variant',
  primary: 'bg-light-secondary-container text-light-on-secondary-container',
  success: 'bg-success-container text-on-success-container',
  warning: 'bg-warning-container text-on-warning-container',
  info: 'bg-info-container text-on-info-container',
  error: 'bg-light-error-container text-light-on-error-container',
};

interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  label,
  tone = 'neutral',
  dot = false,
  className,
}) => (
  <span
    className={cn(
      'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0',
      BADGE_STYLES[tone],
      className
    )}
  >
    {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
    <span>{label}</span>
  </span>
);
