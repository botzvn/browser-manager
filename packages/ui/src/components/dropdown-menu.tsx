import * as React from "react";

import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";

import { cn } from "../lib/utils";


function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}


function DropdownMenuPortal({ ...props }: MenuPrimitive.Portal.Props) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />;
}


function DropdownMenuTrigger({ asChild, children, className, ...props }: MenuPrimitive.Trigger.Props & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    const childProps = children.props as any;

    return (
      <MenuPrimitive.Trigger
        data-slot="dropdown-menu-trigger"
        render={React.cloneElement(children as React.ReactElement<any>, {
          className: cn("outline-none focus:outline-none focus-visible:outline-none", childProps.className),
        })}
        {...props}
      />
    );
  }

  return (
    <MenuPrimitive.Trigger
      className={cn("outline-none focus:outline-none focus-visible:outline-none", className)}
      data-slot="dropdown-menu-trigger"
      {...props}
    >
      {children}
    </MenuPrimitive.Trigger>
  );
}


function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 6,
  className,
  ...props
}: MenuPrimitive.Popup.Props & Pick<MenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner align={align} alignOffset={alignOffset} className="isolate z-50 outline-none" side={side} sideOffset={sideOffset}>
        <MenuPrimitive.Popup
          className={cn(
            "text-popover-foreground data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 shadow-dropdown z-50 max-h-(--available-height) w-auto min-w-[max(var(--anchor-width),11rem)] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-xl border-0 bg-white/95 p-1.5 backdrop-blur-xl duration-100 outline-none data-closed:overflow-hidden dark:bg-slate-900/95",
            className,
          )}
          data-slot="dropdown-menu-content"
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}


function DropdownMenuGroup({ ...props }: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}


function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<"div"> & {
  inset?: boolean;
}) {
  return (
    <div
      className={cn("text-muted-foreground px-2 py-1 text-[10px] font-semibold tracking-wider uppercase select-none data-inset:pl-7", className)}
      data-inset={inset}
      data-slot="dropdown-menu-label"
      {...props}
    />
  );
}


function DropdownMenuItem({
  asChild,
  children,
  className,
  inset,
  variant = "default",
  ...props
}: MenuPrimitive.Item.Props & {
  asChild?: boolean;
  inset?: boolean;
  variant?: "default" | "destructive";
}) {
  const itemClassName = cn(
    "group/dropdown-menu-item data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:*:[svg]:text-destructive relative flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors outline-hidden select-none hover:bg-slate-100/80 hover:text-slate-900 focus:bg-slate-100/80 focus:text-slate-900 data-disabled:pointer-events-none data-disabled:opacity-50 data-inset:pl-7 data-[highlighted]:bg-slate-100/80 data-[highlighted]:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/80 dark:hover:text-slate-100 dark:focus:bg-slate-800/80 dark:focus:text-slate-100 dark:data-[highlighted]:bg-slate-800/80 dark:data-[highlighted]:text-slate-100 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
    className,
  );

  if (asChild && React.isValidElement(children)) {
    return (
      <MenuPrimitive.Item
        className={itemClassName}
        data-inset={inset}
        data-slot="dropdown-menu-item"
        data-variant={variant}
        render={children}
        {...props}
      />
    );
  }

  return (
    <MenuPrimitive.Item
      className={itemClassName}
      data-inset={inset}
      data-slot="dropdown-menu-item"
      data-variant={variant}
      {...props}
    >
      {children}
    </MenuPrimitive.Item>
  );
}


function DropdownMenuSub({ ...props }: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}


function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.SubmenuTrigger
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors outline-hidden select-none hover:bg-slate-100/80 hover:text-slate-900 focus:bg-slate-100/80 focus:text-slate-900 data-inset:pl-7 data-open:bg-slate-100/80 data-open:text-slate-900 data-popup-open:bg-slate-100/80 data-popup-open:text-slate-900 data-[highlighted]:bg-slate-100/80 data-[highlighted]:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/80 dark:hover:text-slate-100 dark:focus:bg-slate-800/80 dark:focus:text-slate-100 dark:data-open:bg-slate-800/80 dark:data-open:text-slate-100 dark:data-popup-open:bg-slate-800/80 dark:data-popup-open:text-slate-100 dark:data-[highlighted]:bg-slate-800/80 dark:data-[highlighted]:text-slate-100 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      data-inset={inset}
      data-slot="dropdown-menu-sub-trigger"
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  );
}


function DropdownMenuSubContent({ align = "start", alignOffset = -3, side = "right", sideOffset = 0, className, ...props }: React.ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent
      align={align}
      alignOffset={alignOffset}
      className={cn("w-auto min-w-[96px]", className)}
      data-slot="dropdown-menu-sub-content"
      side={side}
      sideOffset={sideOffset}
      {...props}
    />
  );
}


function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  ...props
}: MenuPrimitive.CheckboxItem.Props & {
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.CheckboxItem
      checked={checked}
      className={cn(
        "relative flex cursor-pointer items-center gap-2 rounded-lg py-1.5 pr-8 pl-2.5 text-xs font-medium text-slate-700 transition-colors outline-hidden select-none hover:bg-slate-100/80 hover:text-slate-900 focus:bg-slate-100/80 focus:text-slate-900 data-disabled:pointer-events-none data-disabled:opacity-50 data-inset:pl-7 data-[highlighted]:bg-slate-100/80 data-[highlighted]:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/80 dark:hover:text-slate-100 dark:focus:bg-slate-800/80 dark:focus:text-slate-100 dark:data-[highlighted]:bg-slate-800/80 dark:data-[highlighted]:text-slate-100 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      data-inset={inset}
      data-slot="dropdown-menu-checkbox-item"
      {...props}
    >
      <span className="pointer-events-none absolute right-2.5 flex items-center justify-center" data-slot="dropdown-menu-checkbox-item-indicator">
        <MenuPrimitive.CheckboxItemIndicator>
          <CheckIcon className="text-primary size-3.5" />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}


function DropdownMenuRadioGroup({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}


function DropdownMenuRadioItem({
  className,
  children,
  inset,
  ...props
}: MenuPrimitive.RadioItem.Props & {
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.RadioItem
      className={cn(
        "relative flex cursor-pointer items-center gap-2 rounded-lg py-1.5 pr-8 pl-2.5 text-xs font-medium text-slate-700 transition-colors outline-hidden select-none hover:bg-slate-100/80 hover:text-slate-900 focus:bg-slate-100/80 focus:text-slate-900 data-disabled:pointer-events-none data-disabled:opacity-50 data-inset:pl-7 data-[highlighted]:bg-slate-100/80 data-[highlighted]:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/80 dark:hover:text-slate-100 dark:focus:bg-slate-800/80 dark:focus:text-slate-100 dark:data-[highlighted]:bg-slate-800/80 dark:data-[highlighted]:text-slate-100 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      data-inset={inset}
      data-slot="dropdown-menu-radio-item"
      {...props}
    >
      <span className="pointer-events-none absolute right-2.5 flex items-center justify-center" data-slot="dropdown-menu-radio-item-indicator">
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon className="text-primary size-3.5" />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}


function DropdownMenuSeparator({ className, ...props }: MenuPrimitive.Separator.Props) {
  return <MenuPrimitive.Separator className={cn("bg-border/40 -mx-1 my-1 h-px", className)} data-slot="dropdown-menu-separator" {...props} />;
}


function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span className={cn("text-muted-foreground ml-auto text-[11px] tracking-widest", className)} data-slot="dropdown-menu-shortcut" {...props} />
  );
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
};
