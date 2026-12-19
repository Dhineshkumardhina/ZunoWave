import React from 'react';
import { cn } from '../../utils/formatters';

export interface TabOption<T extends string> {
  id: T;
  label: string;
}

interface TabsProps<T extends string> {
  options: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  variant?: 'segmented' | 'underline';
  className?: string;
}

export function Tabs<T extends string>({
  options,
  value,
  onChange,
  variant = 'segmented',
  className,
}: TabsProps<T>) {
  if (variant === 'underline') {
    return (
      <div className={cn('flex border-b border-light-surface-variant', className)}>
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={cn(
              'px-3.5 pb-2.5 text-[12.5px] font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer',
              value === opt.id
                ? 'border-light-primary text-light-primary'
                : 'border-transparent text-light-on-surface-variant hover:text-light-on-surface'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1 p-1 rounded-lg bg-light-surface-container-low border border-light-surface-variant',
        className
      )}
    >
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onChange(opt.id)}
          className={cn(
            'px-3 py-1 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer',
            value === opt.id
              ? 'bg-light-surface-container-lowest text-light-on-surface shadow-sm'
              : 'text-light-on-surface-variant hover:text-light-on-surface'
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
