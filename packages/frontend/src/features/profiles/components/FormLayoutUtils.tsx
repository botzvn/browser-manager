import React from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";

export function TabButton({ children, active, onClick }: { children: React.ReactNode; active?: boolean; onClick?: () => void }) {
  return (
    <Button
      variant="ghost"
      onClick={onClick}
      className={`-mb-px rounded-none border-0 border-b-2 px-2 py-2 text-sm font-semibold transition-colors hover:bg-transparent ${
        active ? "text-primary border-primary" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
      }`}
    >
      {children}
    </Button>
  );
}

export function SectionDivider({ label }: { label: React.ReactNode }) {
  return (
    <div className="bg-border/50 relative h-px w-full">
      <div className="absolute -top-3 left-8 bg-[#FAFAFA] px-2 text-sm font-medium text-slate-400 dark:bg-slate-900/40">{label}</div>
    </div>
  );
}

export function SegmentedControl({ options, active, onChange }: { options: (string | { label: React.ReactNode; value: string })[]; active: string; onChange?: (val: string) => void }) {
  return (
    <div className="no-scrollbar inline-flex max-w-full overflow-x-auto rounded-lg bg-slate-100 p-1 shadow-inner dark:bg-slate-800/50">
      {options.map((opt) => {
        const isObj = typeof opt === "object";
        const val = isObj ? opt.value : opt;
        const label = isObj ? opt.label : opt;
        return (
          <Button
            variant="ghost"
            size="sm"
            key={val}
            onClick={() => onChange?.(val)}
            className={`h-auto shrink-0 px-4 py-1.5 text-sm font-medium transition-all hover:bg-transparent ${
              active === val
                ? "text-primary rounded-lg bg-white shadow-sm hover:bg-white dark:bg-slate-700 dark:hover:bg-slate-700"
                : "text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            {label}
          </Button>
        );
      })}
    </div>
  );
}

export function Toggle({ active }: { active?: boolean }) {
  return (
    <div className={`relative h-5 w-10 shrink-0 rounded-full shadow-inner transition-colors ${active ? "bg-primary" : "bg-slate-200 dark:bg-slate-700"}`}>
      <div className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${active ? "translate-x-5" : "translate-x-0"}`} />
    </div>
  );
}

export function ToggleRow({ label, active, onChange }: { label: string; active?: boolean; onChange?: (val: boolean) => void }) {
  return (
    <div className="flex cursor-pointer items-center gap-2" onClick={() => onChange?.(!active)}>
      <Toggle active={active} />
      <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
    </div>
  );
}

export function DisabledToggleRow({ label, badge, tooltip }: { label: string; badge?: string; tooltip?: string }) {
  return (
    <div className="flex cursor-not-allowed items-center gap-2 opacity-60" title={tooltip}>
      {/* Locked toggle — visually off, non-interactive */}
      <div className="relative h-5 w-10 shrink-0 rounded-full bg-slate-200 shadow-inner dark:bg-slate-700">
        <div className="absolute top-0.5 left-0.5 h-4 w-4 translate-x-0 rounded-full bg-white shadow transition-transform" />
      </div>
      <span className="text-sm font-medium text-slate-500 dark:text-slate-400">{label}</span>
      {badge && (
        <span className="ml-0.5 inline-flex items-center gap-1 rounded-md border border-amber-200/60 bg-amber-100 px-1.5 py-0.5 text-[10px] leading-none font-bold text-amber-700 select-none dark:border-amber-700/40 dark:bg-amber-900/40 dark:text-amber-300">
          <Lock className="h-2.5 w-2.5 shrink-0" />
          {badge}
        </span>
      )}
    </div>
  );
}

export function FormRow({ label, children, overflowVisible }: { label: React.ReactNode; children: React.ReactNode; overflowVisible?: boolean }) {
  return (
    <div className="flex flex-col gap-2 md:flex-row md:items-start md:gap-6">
      <div className="shrink-0 pt-2.5 text-sm font-medium text-slate-700 md:w-32 md:text-right dark:text-slate-300">{label}</div>
      <div className={`max-w-2xl flex-1 ${overflowVisible ? "overflow-visible" : "overflow-hidden"}`}>{children}</div>
    </div>
  );
}

export function OsButton({ icon, label, active, onClick, proOnly }: { icon: React.ReactNode; label: string; active?: boolean; onClick?: () => void; proOnly?: boolean }) {
  return (
    <Button
      variant="ghost"
      onClick={onClick}
      type="button"
      className={`focus-visible:shadow-border-focus relative flex items-center gap-2 rounded-lg border-0 px-3 py-5 transition-all duration-150 focus:outline-none ${
        proOnly
          ? "shadow-border cursor-pointer bg-white text-slate-300 hover:bg-amber-50/50 hover:text-slate-400 dark:bg-slate-800 dark:text-slate-600 dark:hover:bg-amber-950/20"
          : active
            ? "bg-primary/5 text-primary hover:bg-primary/5 hover:text-primary font-medium shadow-[0_4px_12px_rgba(0,0,0,0.05),inset_0_0_0_1.5px_var(--color-primary)]"
            : "shadow-border bg-white text-slate-500 hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700"
      }`}
    >
      {icon}
      <span className="text-sm">{label}</span>
      {proOnly && (
        <span className="absolute -top-1.5 -right-1.5 inline-flex items-center rounded bg-gradient-to-r from-amber-400 to-orange-500 px-1 py-0.5 text-[9px] leading-none font-bold tracking-wide text-white shadow-sm">
          PRO
        </span>
      )}
    </Button>
  );
}

export function OverviewRow({ label, value, multiLine }: { label: string; value: string; multiLine?: boolean }) {
  return (
    <div className={`flex ${multiLine ? "flex-col gap-1" : "items-start justify-between gap-4"}`}>
      <div className="min-w-32 shrink-0 text-slate-400">{label}</div>
      <div className={`font-medium text-slate-700 dark:text-slate-200 ${multiLine ? "text-left" : "text-right break-words"}`}>{value}</div>
    </div>
  );
}
