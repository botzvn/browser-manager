import * as React from 'react';

import { Input as InputPrimitive } from '@base-ui/react/input';

import { cn } from '../lib/utils';

const inputSizeClasses = { sm: 'h-7', default: 'h-8', lg: 'h-8' } as const;


function Input({
  className,
  type,
  size = 'default',
  ...props
}: Omit<React.ComponentProps<'input'>, 'size'> & { size?: 'sm' | 'default' | 'lg' }) {
  const isBare =
    typeof className === 'string' && (/\bshadow-none\b/.test(className) || /\bbg-transparent\b/.test(className));

  return (
    <InputPrimitive
      className={cn(
        `flex ${inputSizeClasses[size]} file:text-foreground w-full min-w-0 rounded-lg border-0 px-3 py-2 text-sm transition-shadow outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:font-medium placeholder:text-slate-400 disabled:cursor-not-allowed disabled:opacity-50`,
        !isBare && 'bg-white dark:bg-slate-800',
        `[&_input]:h-full [&_input]:w-full [&_input]:border-none [&_input]:bg-transparent [&_input]:p-0 [&_input]:outline-none`,
        className,
        !isBare &&
          'shadow-border hover:shadow-border-hover focus-within:shadow-border-focus focus-visible:shadow-border-focus border-0',
      )}
      data-slot="input"
      type={type}
      {...props}
    />
  );
}

export { Input };
