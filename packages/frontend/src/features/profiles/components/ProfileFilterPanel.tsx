import { Filter, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

import { useAppStore } from '../store';

type FilterConfig = {
  os?: 'mac' | 'windows' | 'linux' | 'all';
  proxy_type?: 'http' | 'socks5' | 'none' | 'all';
  status?: 'running' | 'stopped' | 'all';
};

type ChipGroupProps<T extends string> = {
  label: string;
  options: { label: string; value: T; }[];
  value: T | undefined;
  onChange: (v: T) => void;
};


function ChipGroup<T extends string>({ label, options, value, onChange }: ChipGroupProps<T>) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="px-0.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
        {label}
      </span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => {
          const isActive = (value ?? 'all') === opt.value;
          return (
            <button
              className={cn(
                'cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-all duration-100',
                isActive
                  ? 'bg-primary text-white shadow-sm'
                  : 'hover:text-primary bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
              )}
              key={opt.value}
              onClick={() => onChange(opt.value)}
              type="button"
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}


export function ProfileFilterPanel() {
  const { t } = useTranslation('profiles');

  const { filterConfig, setFilterConfig } = useAppStore(
    useShallow((s) => ({
      filterConfig: s.filterConfig,
      setFilterConfig: s.setFilterConfig,
    })),
  );

  const activeCount = [
    filterConfig.status && filterConfig.status !== 'all',
    filterConfig.os && filterConfig.os !== 'all',
    filterConfig.proxy_type && filterConfig.proxy_type !== 'all',
  ].filter(Boolean).length;

  const handleReset = () => {
    setFilterConfig({ status: 'all', os: 'all', proxy_type: 'all' });
  };

  const statusOptions: { label: string; value: FilterConfig['status'] & string; }[] = [
    { value: 'all', label: t('list.all', 'All') },
    { value: 'running', label: t('filter.running', 'Running') },
    { value: 'stopped', label: t('filter.stopped', 'Stopped') },
  ];

  const osOptions: { label: string; value: FilterConfig['os'] & string; }[] = [
    { value: 'all', label: t('list.all', 'All') },
    { value: 'windows', label: 'Windows' },
    { value: 'mac', label: 'macOS' },
    { value: 'linux', label: 'Linux' },
  ];

  const proxyOptions: { label: string; value: FilterConfig['proxy_type'] & string; }[] = [
    { value: 'all', label: t('list.all', 'All') },
    { value: 'http', label: 'HTTP / HTTPS' },
    { value: 'socks5', label: 'SOCKS5' },
    { value: 'none', label: t('filter.noProxy', 'No Proxy') },
  ];

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            aria-label={t('filter.label', 'Filter')}
            className={cn(
              'relative h-8 w-8 cursor-pointer rounded-lg border-0 shadow-none transition-colors',
              activeCount > 0
                ? 'bg-primary/10 text-primary hover:bg-primary/15 dark:bg-primary/20'
                : 'bg-transparent text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100',
            )}
            id="profile-filter-btn"
            size="icon"
            variant="ghost"
          >
            <Filter className="h-4 w-4" />
            {activeCount > 0 && (
              <span className="bg-primary absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ring-2 ring-white dark:ring-slate-900">
                {activeCount}
              </span>
            )}
          </Button>
        }
      />

      <PopoverContent
        align="end"
        className="w-72 overflow-hidden rounded-2xl border-0 bg-white p-0 shadow-xl ring-0 dark:bg-slate-900"
        side="bottom"
        sideOffset={8}
      >
        <div className="flex items-center justify-between px-4 pt-3.5 pb-1">
          <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {t('filter.label', 'Filter')}
          </span>
          {activeCount > 0 && (
            <button
              className="flex cursor-pointer items-center gap-1 text-xs text-slate-400 transition-colors hover:text-red-500"
              onClick={handleReset}
              type="button"
            >
              <X className="h-3 w-3" />
              {t('filter.reset', 'Reset')}
            </button>
          )}
        </div>

        <div className="flex flex-col gap-4 px-4 py-3">
          <ChipGroup
            label={t('filter.status', 'Status')}
            onChange={(v) => setFilterConfig({ status: v as FilterConfig['status'] })}
            options={statusOptions}
            value={filterConfig.status}
          />

          <ChipGroup
            label={t('filter.os', 'OS')}
            onChange={(v) => setFilterConfig({ os: v as FilterConfig['os'] })}
            options={osOptions}
            value={filterConfig.os}
          />

          <ChipGroup
            label={t('filter.proxy', 'Proxy')}
            onChange={(v) => setFilterConfig({ proxy_type: v as FilterConfig['proxy_type'] })}
            options={proxyOptions}
            value={filterConfig.proxy_type}
          />
        </div>

        {activeCount > 0 && (
          <>
            <div className="mx-4 h-px bg-slate-900/5 dark:bg-white/5" />
            <div className="flex flex-wrap gap-1.5 px-4 py-3">
              {filterConfig.status && filterConfig.status !== 'all' && (
                <ActiveTag
                  label={
                    filterConfig.status === 'running' ? t('filter.running', 'Running') : t('filter.stopped', 'Stopped')
                  }
                  onRemove={() => setFilterConfig({ status: 'all' })}
                />
              )}
              {filterConfig.os && filterConfig.os !== 'all' && (
                <ActiveTag
                  label={filterConfig.os === 'mac' ? 'macOS' : filterConfig.os === 'windows' ? 'Windows' : 'Linux'}
                  onRemove={() => setFilterConfig({ os: 'all' })}
                />
              )}
              {filterConfig.proxy_type && filterConfig.proxy_type !== 'all' && (
                <ActiveTag
                  label={
                    filterConfig.proxy_type === 'none'
                      ? t('filter.noProxy', 'No Proxy')
                      : filterConfig.proxy_type.toUpperCase()
                  }
                  onRemove={() => setFilterConfig({ proxy_type: 'all' })}
                />
              )}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}


function ActiveTag({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="bg-primary/10 text-primary inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium">
      {label}
      <button
        aria-label="Remove filter"
        className="cursor-pointer transition-colors hover:text-red-500"
        onClick={onRemove}
        type="button"
      >
        <X className="h-2.5 w-2.5" />
      </button>
    </span>
  );
}
