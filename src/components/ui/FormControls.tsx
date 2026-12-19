import React from 'react';
import { cn } from '../../utils/formatters';

export const FieldLabel: React.FC<{ children: React.ReactNode; htmlFor?: string }> = ({
  children,
  htmlFor,
}) => (
  <label htmlFor={htmlFor} className="block text-[12px] font-semibold text-light-on-surface mb-1">
    {children}
  </label>
);

export const Input: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({
  className,
  ...rest
}) => (
  <input
    className={cn(
      'w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary',
      className
    )}
    {...rest}
  />
);

export const Select: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = ({
  className,
  children,
  ...rest
}) => (
  <select
    className={cn(
      'w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary',
      className
    )}
    {...rest}
  >
    {children}
  </select>
);

export const Textarea: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = ({
  className,
  ...rest
}) => (
  <textarea
    className={cn(
      'w-full p-3 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary',
      className
    )}
    {...rest}
  />
);

interface ToggleRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export const ToggleRow: React.FC<ToggleRowProps> = ({
  label,
  description,
  checked,
  onChange,
}) => (
  <label className="flex items-center justify-between gap-4 p-3 rounded-xl bg-light-surface-container-low cursor-pointer">
    <div>
      <div className="text-[13px] font-semibold text-light-on-surface">{label}</div>
      {description && (
        <div className="text-[11.5px] text-light-on-surface-variant mt-0.5">{description}</div>
      )}
    </div>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 accent-light-primary shrink-0"
    />
  </label>
);
