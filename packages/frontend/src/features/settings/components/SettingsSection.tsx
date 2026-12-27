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
        "overflow-hidden rounded-xl border-0 bg-white/90 shadow-[0_4px_24px_rgb(0,0,0,0.04)] backdrop-blur-md transition-shadow hover:shadow-[0_8px_30px_rgb(0,0,0,0.07)] dark:bg-slate-800/90",
        className,
      )}
    >
      {/* Section header */}
      <div className="flex items-center gap-3 border-b border-slate-100 px-6 py-4 dark:border-slate-700/50">
        {icon && <span className="bg-primary/10 text-primary inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg shadow-sm">{icon}</span>}
        <div className="min-w-0 flex-1">
          <h2 className="text-sm leading-tight font-semibold text-slate-900 dark:text-white">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</p>}
        </div>
        {locked && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-1 text-[10px] font-semibold text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
            <Lock className="h-3 w-3" />
            PAID
          </span>
        )}
      </div>

      {/* Locked overlay notice */}
      {locked && (

        <div className="border-b border-amber-100 bg-amber-50/60 px-6 py-3 dark:border-amber-900/20 dark:bg-amber-900/10">
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {lockedMessage}&nbsp;

            <a href="#" className="font-medium underline hover:text-amber-800">
              Renew your plan
            </a>
          </p>
        </div>
      )}

      {/* Content */}
      <div className={cn("divide-y divide-slate-100 dark:divide-slate-700/50", locked && "pointer-events-none opacity-50 select-none")}>{children}</div>
    </div>
  );
}
