import React from 'react';

import { Lock } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export interface TabButtonProps {
  active?: boolean;
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}

export interface SectionDividerProps {
  className?: string;
  label: React.ReactNode;
}

export interface SegmentedControlOption {
  label: React.ReactNode;
  value: string;
}

export interface SegmentedControlProps {
  active: string;
  className?: string;
  options: (string | SegmentedControlOption)[];
  onChange?: (val: string) => void;
}

export interface ToggleProps {
  active?: boolean;
  className?: string;
}

export interface ToggleRowProps {
  active?: boolean;
  className?: string;
  label: string;
  onChange?: (val: boolean) => void;
}

export interface DisabledToggleRowProps {
  badge?: string;
  className?: string;
  label: string;
  tooltip?: string;
}

export interface FormRowProps {
  children: React.ReactNode;
  className?: string;
  label: React.ReactNode;
  overflowVisible?: boolean;
}

export interface OsButtonProps {
  active?: boolean;
  className?: string;
  icon: React.ReactNode;
  label: string;
  proOnly?: boolean;
  onClick?: () => void;
}

export interface OverviewRowProps {
  className?: string;
  label: string;
  multiLine?: boolean;
  value: string;
}


export function TabButton({ children, className, active = false, onClick }: TabButtonProps) {
  return (
    <button
      aria-selected={active}
      className={cn(
        '-mb-px inline-flex h-full cursor-pointer items-center justify-center gap-1.5 border-b-2 px-1 text-sm font-semibold transition-colors outline-none select-none',
        active
          ? 'text-primary border-primary'
          : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
        className,
      )}
      onClick={onClick}
      role="tab"
      type="button"
    >
      {children}
    </button>
  );
}


export function SectionDivider({ className, label }: SectionDividerProps) {
  return (
    <div className={cn('bg-border/60 relative my-6 h-px w-full', className)}>
      <div className="absolute -top-2.5 left-4 bg-white px-2 text-xs font-semibold tracking-wider text-slate-400 uppercase dark:bg-slate-900 dark:text-slate-500">
        {label}
      </div>
    </div>
  );
}


export function SegmentedControl({ active, className, options, onChange }: SegmentedControlProps) {
  return (
    <div
      aria-orientation="horizontal"
      className={cn(
        'no-scrollbar inline-flex h-8 max-w-full items-center overflow-x-auto rounded-lg bg-slate-100 p-1 dark:bg-slate-800/70',
        className,
      )}
      role="radiogroup"
    >
      {options.map((opt) => {
        const isObj = typeof opt === 'object';
        const val = isObj ? opt.value : opt;
        const label = isObj ? opt.label : opt;
        const isSelected = active === val;

        return (
          <button
            aria-checked={isSelected}
            className={cn(
              'inline-flex h-full shrink-0 cursor-pointer items-center justify-center rounded-md px-3 text-xs font-medium whitespace-nowrap transition-all outline-none',
              isSelected
                ? 'text-primary bg-white font-semibold shadow-sm dark:bg-slate-700 dark:text-blue-400'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200',
            )}
            key={val}
            onClick={() => onChange?.(val)}
            role="radio"
            type="button"
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}


export function Toggle({ className, active = false }: ToggleProps) {
  return (
    <div
      aria-checked={active}
      className={cn(
        'relative h-5 w-10 shrink-0 rounded-full shadow-inner transition-colors',
        active ? 'bg-primary' : 'bg-slate-200 dark:bg-slate-700',
        className,
      )}
      role="switch"
    >
      <div
        className={cn(
          'absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform',
          active ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </div>
  );
}


export function ToggleRow({ className, label, active = false, onChange }: ToggleRowProps) {
  return (
    <div
      className={cn('flex cursor-pointer items-center gap-2 select-none', className)}
      onClick={() => onChange?.(!active)}
      onKeyDown={(event) => {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          onChange?.(!active);
        }
      }}
      role="button"
      tabIndex={0}
    >
      <Toggle active={active} />
      <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
    </div>
  );
}


export function DisabledToggleRow({ badge, className, label, tooltip }: DisabledToggleRowProps) {
  return (
    <div className={cn('flex cursor-not-allowed items-center gap-2 opacity-60 select-none', className)} title={tooltip}>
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


export function FormRow({ children, className, label, overflowVisible = false }: FormRowProps) {
  return (
    <div className={cn('flex flex-col gap-2 md:flex-row md:items-start md:gap-6', className)}>
      <div className="shrink-0 pt-1 text-sm font-medium text-slate-700 md:w-32 md:text-right dark:text-slate-300">
        {label}
      </div>
      <div className={cn('max-w-2xl min-w-0 flex-1', overflowVisible ? 'overflow-visible' : 'overflow-hidden')}>
        {children}
      </div>
    </div>
  );
}


export function OsButton({ className, icon, label, active = false, proOnly = false, onClick }: OsButtonProps) {
  return (
    <Button
      className={cn(
        'relative flex items-center gap-2 rounded-lg border px-3 py-4 transition-all duration-150 focus:outline-none',
        proOnly
          ? 'border-border/50 bg-muted/20 cursor-pointer text-slate-400 hover:bg-amber-500/5 hover:text-slate-500 dark:bg-slate-800/40 dark:text-slate-600'
          : active
            ? 'border-primary bg-primary/10 text-primary hover:bg-primary/10 ring-primary/30 font-medium ring-1'
            : 'border-border/60 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
        className,
      )}
      onClick={onClick}
      type="button"
      variant="ghost"
    >
      {icon}
      <span className="text-sm">{label}</span>
      {proOnly && (
        <span className="absolute -top-1.5 -right-1.5 inline-flex items-center rounded bg-gradient-to-r from-amber-400 to-orange-500 px-1 py-0.5 text-[9px] leading-none font-bold tracking-wide text-white">
          PRO
        </span>
      )}
    </Button>
  );
}


export function OverviewRow({ className, label, value, multiLine = false }: OverviewRowProps) {
  return (
    <div className={cn('flex', multiLine ? 'flex-col gap-1' : 'items-start justify-between gap-4', className)}>
      <div className="min-w-32 shrink-0 text-slate-400">{label}</div>
      <div
        className={cn(
          'font-medium text-slate-700 dark:text-slate-200',
          multiLine ? 'text-left' : 'text-right break-words',
        )}
      >
        {value}
      </div>
    </div>
  );
}
