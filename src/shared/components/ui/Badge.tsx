import { type HTMLAttributes } from 'react';
import { cn } from '@/shared/utils/cn';

export type BadgeVariant = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'purple';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  size?: BadgeSize;
}

const variantClasses: Record<BadgeVariant, string> = {
  success: 'bg-success-100 text-success-800 border-success-500/20',
  warning: 'bg-warning-100 text-warning-800 border-warning-500/20',
  danger: 'bg-danger-100 text-danger-800 border-danger-500/20',
  info: 'bg-primary-100 text-primary-800 border-primary-500/20',
  neutral: 'bg-slate-100 text-slate-700 border-slate-300',
  purple: 'bg-purple-100 text-purple-800 border-purple-500/20',
};

const sizeClasses: Record<BadgeSize, string> = {
  sm: 'px-2 py-0.5 text-xs font-medium',
  md: 'px-2.5 py-1 text-sm font-medium',
};

export function Badge({
  variant = 'neutral',
  size = 'sm',
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border leading-none select-none transition-colors',
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
