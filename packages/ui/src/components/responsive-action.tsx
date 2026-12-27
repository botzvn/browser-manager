import * as React from 'react';

import { Button } from './button';
import { cn } from '../lib/utils';

export type ResponsiveBreakpoint = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
export type ResponsiveScope = 'container' | 'viewport';

interface ResponsiveVisibilityClasses {
  button: string;
  label: string;
}

const responsiveClasses: Record<ResponsiveScope, Record<ResponsiveBreakpoint, ResponsiveVisibilityClasses>> = {
  container: {
    '2xl': { button: '@2xl:w-auto @2xl:gap-1.5 @2xl:px-2.5', label: 'hidden @2xl:inline' },
    lg: { button: '@lg:w-auto @lg:gap-1.5 @lg:px-2.5', label: 'hidden @lg:inline' },
    md: { button: '@md:w-auto @md:gap-1.5 @md:px-2.5', label: 'hidden @md:inline' },
    sm: { button: '@sm:w-auto @sm:gap-1.5 @sm:px-2.5', label: 'hidden @sm:inline' },
    xl: { button: '@xl:w-auto @xl:gap-1.5 @xl:px-2.5', label: 'hidden @xl:inline' },
    xs: { button: '@xs:w-auto @xs:gap-1.5 @xs:px-2.5', label: 'hidden @xs:inline' },
  },
  viewport: {
    '2xl': { button: '2xl:w-auto 2xl:gap-1.5 2xl:px-2.5', label: 'hidden 2xl:inline' },
    lg: { button: 'lg:w-auto lg:gap-1.5 lg:px-2.5', label: 'hidden lg:inline' },
    md: { button: 'md:w-auto md:gap-1.5 md:px-2.5', label: 'hidden md:inline' },
    sm: { button: 'sm:w-auto sm:gap-1.5 sm:px-2.5', label: 'hidden sm:inline' },
    xl: { button: 'xl:w-auto xl:gap-1.5 xl:px-2.5', label: 'hidden xl:inline' },
    xs: { button: 'xs:w-auto xs:gap-1.5 xs:px-2.5', label: 'hidden xs:inline' },
  },
};

export interface ResponsiveActionLabelProps {
  children: React.ReactNode;
  className?: string;
  collapseAt?: ResponsiveBreakpoint;
  responsiveScope?: ResponsiveScope;
}


export function ResponsiveActionLabel({
  children,
  className,
  collapseAt = 'sm',
  responsiveScope = 'viewport',
}: ResponsiveActionLabelProps) {
  return <span className={cn(responsiveClasses[responsiveScope][collapseAt].label, className)}>{children}</span>;
}

export interface ResponsiveActionButtonProps extends Omit<React.ComponentProps<typeof Button>, 'children'> {
  collapseAt?: ResponsiveBreakpoint;
  compactClassName?: string;
  icon: React.ReactNode;
  label: React.ReactNode;
  labelClassName?: string;
  responsiveScope?: ResponsiveScope;
  trailing?: React.ReactNode;
}

export const ResponsiveActionButton = React.forwardRef<HTMLButtonElement, ResponsiveActionButtonProps>(
  (
    {
      className,
      collapseAt = 'sm',
      compactClassName,
      icon,
      label,
      labelClassName,
      responsiveScope = 'viewport',
      size = 'default',
      title,
      trailing,
      'aria-label': ariaLabel,
      ...buttonProps
    },
    ref,
  ) => {
    const fallbackLabel = typeof label === 'string' ? label : undefined;
    const accessibleLabel = ariaLabel ?? fallbackLabel;
    const visibilityClasses = responsiveClasses[responsiveScope][collapseAt];

    return (
      <Button
        ref={ref}
        {...buttonProps}
        aria-label={accessibleLabel}
        className={cn('w-8 justify-center gap-0 px-0', compactClassName, visibilityClasses.button, className)}
        size={size}
        title={title ?? accessibleLabel}
      >
        {icon}
        <ResponsiveActionLabel className={labelClassName} collapseAt={collapseAt} responsiveScope={responsiveScope}>
          {label}
        </ResponsiveActionLabel>
        {trailing}
      </Button>
    );
  },
);

ResponsiveActionButton.displayName = 'ResponsiveActionButton';
