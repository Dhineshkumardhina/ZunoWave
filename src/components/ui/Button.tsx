import React from 'react';
import { cn } from '../../utils/formatters';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'success';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: string;
}

const VARIANT_STYLES: Record<ButtonVariant, string> = {
  primary: 'bg-light-primary hover:bg-light-primary-container text-light-on-primary border-transparent',
  secondary:
    'bg-light-secondary-container hover:bg-light-surface-variant text-light-on-secondary-container border-transparent',
  outline:
    'bg-light-surface-container-lowest hover:bg-light-surface-container-low text-light-on-surface border-light-outline-variant',
  ghost:
    'bg-transparent hover:bg-light-surface-container text-light-on-surface-variant hover:text-light-on-surface border-transparent',
  danger: 'bg-light-error hover:opacity-95 text-light-on-error border-transparent',
  success: 'bg-success hover:opacity-95 text-on-success border-transparent',
};

const SIZE_STYLES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-[12px] gap-1.5',
  md: 'px-4 py-2 text-[13px] gap-1.5',
  lg: 'px-5 py-2.5 text-[14px] gap-2',
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  icon,
  className,
  children,
  type = 'button',
  ...rest
}) => {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center rounded-lg border font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer',
        VARIANT_STYLES[variant],
        SIZE_STYLES[size],
        className
      )}
      {...rest}
    >
      {icon && <span className="material-symbols-outlined text-[18px]">{icon}</span>}
      {children}
    </button>
  );
};
