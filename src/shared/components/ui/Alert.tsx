import { type HTMLAttributes, type ReactNode } from 'react';
import { AlertCircle, CheckCircle, Info, AlertTriangle, X } from 'lucide-react';
import { cn } from '@/shared/utils/cn';

export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

export interface AlertProps extends HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant;
  title?: string;
  onClose?: () => void;
  icon?: ReactNode;
}

const variantStyles: Record<
  AlertVariant,
  { container: string; text: string; defaultIcon: ReactNode }
> = {
  info: {
    container: 'bg-primary-50 border-primary-200 text-primary-900',
    text: 'text-primary-800',
    defaultIcon: <Info className="w-5 h-5 text-primary-600 shrink-0" />,
  },
  success: {
    container: 'bg-success-50 border-success-200 text-success-900',
    text: 'text-success-800',
    defaultIcon: <CheckCircle className="w-5 h-5 text-success-600 shrink-0" />,
  },
  warning: {
    container: 'bg-warning-50 border-warning-200 text-warning-900',
    text: 'text-warning-800',
    defaultIcon: <AlertTriangle className="w-5 h-5 text-warning-600 shrink-0" />,
  },
  error: {
    container: 'bg-danger-50 border-danger-200 text-danger-900',
    text: 'text-danger-800',
    defaultIcon: <AlertCircle className="w-5 h-5 text-danger-600 shrink-0" />,
  },
};

export function Alert({
  variant = 'info',
  title,
  onClose,
  icon,
  className,
  children,
  ...props
}: AlertProps) {
  const config = variantStyles[variant];

  return (
    <div
      role="alert"
      className={cn(
        'relative flex items-start gap-3 p-4 rounded-lg border text-sm',
        config.container,
        className
      )}
      {...props}
    >
      <div className="pt-0.5">{icon ?? config.defaultIcon}</div>

      <div className="flex-1 space-y-1 text-right">
        {title && <h5 className="font-semibold leading-tight">{title}</h5>}
        <div className={cn('text-sm', config.text)}>{children}</div>
      </div>

      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق التنبيه"
          className="shrink-0 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-black/5 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
