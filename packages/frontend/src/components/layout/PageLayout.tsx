import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageLayout({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex h-full w-full flex-col overflow-hidden bg-slate-50/50 dark:bg-slate-900/30", className)}>
      <div className="mt-2 flex max-w-full flex-1 flex-col space-y-4 overflow-hidden px-2 py-4 sm:px-4 md:px-6">{children}</div>
    </div>
  );
}

export function PageToolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex w-full shrink-0 flex-col flex-wrap justify-between gap-4 px-2 pb-2 sm:flex-row sm:items-center", className)}>{children}</div>;
}

export function PageContent({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("custom-scrollbar flex-1 overflow-y-auto px-1 pt-2", className)}>{children}</div>;
}

export function PageCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex w-full flex-col overflow-hidden rounded-xl border-0 bg-white/90 transition-shadow dark:bg-slate-800/90", className)}>{children}</div>;
}
