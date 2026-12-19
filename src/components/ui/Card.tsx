import React from 'react';
import { cn } from '../../utils/formatters';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}

export const Card: React.FC<CardProps> = ({ children, className, padded = true }) => (
  <div
    className={cn(
      'rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/60',
      padded && 'p-5',
      className
    )}
  >
    {children}
  </div>
);

interface CardHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
}

export const CardHeader: React.FC<CardHeaderProps> = ({ title, subtitle, action, className }) => (
  <div className={cn('flex flex-wrap items-center justify-between gap-3 mb-4', className)}>
    <div>
      <h2 className="font-headline text-[18px] text-light-on-surface leading-snug">{title}</h2>
      {subtitle && <p className="text-[12.5px] text-light-on-surface-variant mt-0.5">{subtitle}</p>}
    </div>
    {action}
  </div>
);
