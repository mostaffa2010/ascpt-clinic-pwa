import { type HTMLAttributes } from 'react';
import { cn } from '@/shared/utils/cn';

export interface PageContainerProps extends HTMLAttributes<HTMLDivElement> {
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';
}

const maxWidthClasses = {
  sm: 'max-w-screen-sm',
  md: 'max-w-screen-md',
  lg: 'max-w-screen-lg',
  xl: 'max-w-screen-xl',
  '2xl': 'max-w-7xl',
  full: 'max-w-full',
};

export function PageContainer({
  maxWidth = '2xl',
  className,
  children,
  ...props
}: PageContainerProps) {
  return (
    <div
      className={cn('w-full mx-auto px-4 sm:px-6 lg:px-8 py-6', maxWidthClasses[maxWidth], className)}
      {...props}
    >
      {children}
    </div>
  );
}
