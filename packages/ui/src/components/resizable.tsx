"use client";

import * as React from "react";

import * as ResizablePrimitive from "react-resizable-panels";

import { cn } from "../lib/utils";


function ResizablePanelGroup({ className, ...props }: ResizablePrimitive.GroupProps) {
  return <ResizablePrimitive.Group data-slot="resizable-panel-group" className={cn("flex h-full w-full aria-[orientation=vertical]:flex-col", className)} {...props} />;
}

const ResizablePanel = React.forwardRef<any, any>(({ panelRef, ...props }, ref) => (
  <ResizablePrimitive.Panel ref={ref as any} panelRef={panelRef ?? (ref as any)} data-slot="resizable-panel" {...(props as any)} />
));
ResizablePanel.displayName = "ResizablePanel";


function ResizableHandle({
  withHandle,
  className,
  children,
  ...props
}: ResizablePrimitive.SeparatorProps & {
  withHandle?: boolean;
}) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      className={cn(
        "bg-border ring-offset-background focus-visible:ring-ring hover:bg-primary/50 data-[panel-group-resizing=true]:bg-primary relative flex w-px items-center justify-center transition-colors delay-150 after:absolute after:inset-y-0 after:left-1/2 after:w-6 after:-translate-x-1/2 focus-visible:ring-1 focus-visible:outline-hidden aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:h-6 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 cursor-col-resize aria-[orientation=horizontal]:cursor-row-resize [&[aria-orientation=horizontal]>div]:rotate-90",
        className,
      )}
      {...props}
    >
      {children ?? (withHandle && <div className="bg-border hover:bg-primary/50 z-10 flex h-6 w-1.5 shrink-0 rounded-lg transition-colors" />)}
    </ResizablePrimitive.Separator>
  );
}

export type ImperativePanelHandle = ResizablePrimitive.PanelImperativeHandle;
export type GroupImperativeHandle = ResizablePrimitive.GroupImperativeHandle;
export const useGroupRef = ResizablePrimitive.useGroupRef;
export const usePanelRef = ResizablePrimitive.usePanelRef;
export const useDefaultLayout = ResizablePrimitive.useDefaultLayout;
export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
