import React from "react";

import { Lock } from "lucide-react";

import { cn } from "@/lib/utils";

interface SettingsSectionProps {
  id: string;
  title: string;
  description?: string;
  icon?: React.ReactNode;
  locked?: boolean;
  lockedMessage?: string;
  children: React.ReactNode;
  className?: string;
}


export function SettingsSection({ children, className, description, icon, id, locked, title, lockedMessage = "This feature is only available for paid plans." }: SettingsSectionProps) {
  return (
    <div
      id={id}
      className={cn(
        "text-card-foreground overflow-hidden rounded-xl border-0 bg-white/90 shadow-none dark:bg-slate-800/90",
        className,
      )}
    >
      {/* Section header */}
      <div className="flex items-center gap-3 px-6 pt-5 pb-4">
        {icon && (
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-0 bg-slate-100/70 text-slate-700 shadow-none dark:bg-slate-700/60 dark:text-slate-200">
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2 className="text-sm leading-tight font-semibold text-slate-900 dark:text-white">{title}</h2>
          {description && <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>}
        </div>
        {locked && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border-0 bg-amber-500/10 px-2 py-1 text-[10px] font-semibold text-amber-700 shadow-none dark:text-amber-400">
            <Lock className="h-3 w-3" />
            PAID
          </span>
        )}
      </div>

      {/* Locked overlay notice */}
      {locked && (
        <div className="mx-6 mb-4 rounded-xl border-0 bg-amber-500/10 px-4 py-3 shadow-none">
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {lockedMessage}&nbsp;

            <a href="#" className="font-medium underline hover:text-amber-800 dark:hover:text-amber-300">
              Renew your plan
            </a>
          </p>
        </div>
      )}

      {/* Content */}
      <div className={cn("space-y-6 pb-6", locked && "pointer-events-none opacity-50 select-none")}>{children}</div>
    </div>
  );
}
