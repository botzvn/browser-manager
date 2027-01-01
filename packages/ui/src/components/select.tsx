import * as React from 'react';

import { Select as SelectPrimitive } from '@base-ui/react/select';
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from 'lucide-react';

import { cn } from '../lib/utils';


function extractTriggerLabel(node: React.ReactNode): React.ReactNode {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return node;

  if (Array.isArray(node)) {
    return node;
  }

  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode; className?: string };
    const childArray = React.Children.toArray(props.children);
    if (
      node.type === 'div' &&
      childArray.length >= 2 &&
      React.isValidElement(childArray[0]) &&
      (childArray[0] as React.ReactElement<{ className?: string }>).type === 'div' &&
      !String(props.className || '').includes('flex')
    ) {
      return extractTriggerLabel((childArray[0] as React.ReactElement<{ children?: React.ReactNode }>).props.children);
    }

    return node;
  }

  return '';
}


function collectSelectItems(node: React.ReactNode, acc: Record<string, React.ReactNode>) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement(child)) return;

    const props = child.props as { children?: React.ReactNode; label?: React.ReactNode; value?: unknown };
    if (props && 'value' in props && props.value !== undefined && props.value !== null) {
      const key = String(props.value);
      acc[key] = props.label !== undefined ? props.label : extractTriggerLabel(props.children);
      return;
    }

    if (props?.children) {
      collectSelectItems(props.children, acc);
    }
  });
}


function Select<Value, Multiple extends boolean | undefined = false>({
  children,
  items: itemsProp,
  value,
  ...props
}: SelectPrimitive.Root.Props<Value, Multiple>) {
  const resolvedItems = React.useMemo(() => {
    if (itemsProp) return itemsProp;

    const map: Record<string, React.ReactNode> = {};
    collectSelectItems(children, map);

    return map;
  }, [children, itemsProp]);

  const normalizedValue =
    (value as unknown) === '' &&
    !(resolvedItems && typeof resolvedItems === 'object' && !Array.isArray(resolvedItems) && '' in resolvedItems)
      ? (null as unknown as SelectPrimitive.Root.Props<Value, Multiple>['value'])
      : value;

  return (
    <SelectPrimitive.Root items={resolvedItems} value={normalizedValue} {...props}>
      {children}
    </SelectPrimitive.Root>
  );
}


function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      className={cn('scroll-my-1 space-y-0.5 p-0.5', className)}
      data-slot="select-group"
      {...props}
    />
  );
}


function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value className={cn('flex flex-1 text-left', className)} data-slot="select-value" {...props} />
  );
}

const selectSizeClasses = {
  default: 'h-8 rounded-lg px-3 text-xs',
  lg: 'h-8 rounded-lg px-3 text-sm',
  sm: 'h-7 rounded-lg px-2.5 text-xs',
} as const;


function SelectTrigger({
  className,
  size = 'default',
  variant = 'default',
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: 'sm' | 'default' | 'lg';
  variant?: 'default' | 'ghost';
}) {
  const isBare =
    variant === 'ghost' ||
    (typeof className === 'string' && (/\bshadow-none\b/.test(className) || /\bbg-transparent\b/.test(className)));

  return (
    <SelectPrimitive.Trigger
      className={cn(
        "group/select-trigger text-foreground data-placeholder:text-muted-foreground flex w-fit cursor-pointer items-center justify-between gap-2 border-0 bg-transparent py-1 pr-2.5 pl-3 font-normal whitespace-nowrap transition-all outline-none select-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:shadow-[0_4px_12px_rgba(0,0,0,0.05),inset_0_0_0_1.5px_var(--color-destructive)] *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        selectSizeClasses[size],
        variant === 'default' && 'bg-white hover:bg-slate-50/80 dark:bg-slate-800 dark:hover:bg-slate-700/60',
        variant === 'ghost' && 'hover:bg-muted/60 dark:hover:bg-muted/60 shadow-none dark:bg-transparent',
        className,
        !isBare && 'shadow-border hover:shadow-border-hover focus-visible:shadow-border-focus border-0',
      )}
      data-size={size}
      data-slot="select-trigger"
      data-variant={variant}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        render={
          <ChevronDownIcon className="text-muted-foreground pointer-events-none size-3.5 opacity-70 transition-transform duration-200 group-data-[popup-open]/select-trigger:rotate-180" />
        }
      />
    </SelectPrimitive.Trigger>
  );
}


function SelectContent({
  className,
  children,
  positionerClassName,
  side = 'bottom',
  sideOffset = 6,
  align = 'start',
  alignOffset = 0,
  alignItemWithTrigger = false,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<SelectPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset' | 'alignItemWithTrigger'> & {
    positionerClassName?: string;
  }) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        align={align}
        alignItemWithTrigger={alignItemWithTrigger}
        alignOffset={alignOffset}
        className={cn('isolate z-50 outline-none', positionerClassName)}
        side={side}
        sideOffset={sideOffset}
      >
        <SelectPrimitive.Popup
          className={cn(
            'text-popover-foreground shadow-dropdown data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 relative isolate z-50 max-h-(--available-height) w-auto min-w-[max(var(--anchor-width),12rem)] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-xl border-0 bg-white/95 p-1.5 backdrop-blur-xl duration-100 outline-none data-[align-trigger=true]:animate-none dark:bg-slate-900/95',
            className,
          )}
          data-align-trigger={alignItemWithTrigger}
          data-slot="select-content"
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List className="space-y-0.5 outline-none">{children}</SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}


function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      className={cn(
        'text-muted-foreground px-2 py-1 text-[10px] font-semibold tracking-wider uppercase select-none',
        className,
      )}
      data-slot="select-label"
      {...props}
    />
  );
}


function SelectItem({ className, children, ...props }: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      className={cn(
        "aria-selected:bg-primary/10 aria-selected:text-primary aria-selected:hover:bg-primary/15 aria-selected:data-[highlighted]:bg-primary/15 aria-selected:data-[highlighted]:text-primary data-[selected]:bg-primary/10 data-[selected]:text-primary data-[selected]:data-[highlighted]:bg-primary/15 data-[selected]:data-[highlighted]:text-primary dark:aria-selected:bg-primary/20 dark:aria-selected:text-primary dark:aria-selected:data-[highlighted]:bg-primary/25 dark:data-[selected]:bg-primary/20 dark:data-[selected]:text-primary relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-1.5 pr-8 pl-2.5 text-xs font-medium text-slate-700 outline-hidden transition-colors select-none hover:bg-slate-100/80 hover:text-slate-900 aria-selected:font-semibold data-disabled:pointer-events-none data-disabled:opacity-50 data-[highlighted]:bg-slate-100/80 data-[highlighted]:text-slate-900 data-[selected]:font-semibold dark:text-slate-200 dark:hover:bg-slate-800/80 dark:hover:text-slate-100 dark:data-[highlighted]:bg-slate-800/80 dark:data-[highlighted]:text-slate-100 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      data-slot="select-item"
      {...props}
    >
      <SelectPrimitive.ItemText className="flex flex-1 items-center gap-2 whitespace-nowrap">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={<span className="pointer-events-none absolute right-2.5 flex size-3.5 items-center justify-center" />}
      >
        <CheckIcon className="text-primary pointer-events-none size-3.5" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}


function SelectSeparator({ className, ...props }: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      className={cn('bg-border pointer-events-none -mx-1 my-1 h-px', className)}
      data-slot="select-separator"
      {...props}
    />
  );
}


function SelectScrollUpButton({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      className={cn(
        "bg-popover top-0 z-10 flex w-full cursor-default items-center justify-center py-1 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      data-slot="select-scroll-up-button"
      {...props}
    >
      <ChevronUpIcon />
    </SelectPrimitive.ScrollUpArrow>
  );
}


function SelectScrollDownButton({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      className={cn(
        "bg-popover bottom-0 z-10 flex w-full cursor-default items-center justify-center py-1 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      data-slot="select-scroll-down-button"
      {...props}
    >
      <ChevronDownIcon />
    </SelectPrimitive.ScrollDownArrow>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
