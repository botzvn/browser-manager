import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useShallow } from "zustand/react/shallow";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { useAppStore } from "../store";

type FilterConfig = {
  status?: "running" | "stopped" | "all";
  os?: "mac" | "windows" | "linux" | "all";
  proxy_type?: "http" | "socks5" | "none" | "all";
};

type ChipGroupProps<T extends string> = {
  label: string;
  value: T | undefined;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
};

function ChipGroup<T extends string>({ label, value, options, onChange }: ChipGroupProps<T>) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="px-0.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => {
          const isActive = (value ?? "all") === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-all duration-100",
                isActive ? "bg-primary text-white shadow-sm" : "hover:text-primary bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700",
              )}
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
  const { t } = useTranslation("profiles");
  const { filterConfig, setFilterConfig } = useAppStore(
    useShallow((s) => ({
      filterConfig: s.filterConfig,
      setFilterConfig: s.setFilterConfig,
    })),
  );

  const activeCount = [filterConfig.status && filterConfig.status !== "all", filterConfig.os && filterConfig.os !== "all", filterConfig.proxy_type && filterConfig.proxy_type !== "all"].filter(
    Boolean,
  ).length;

  const handleReset = () => {
    setFilterConfig({ status: "all", os: "all", proxy_type: "all" });
  };

  const statusOptions: { value: FilterConfig["status"] & string; label: string }[] = [
    { value: "all", label: t("list.all", "All") },
    { value: "running", label: t("filter.running", "Running") },
    { value: "stopped", label: t("filter.stopped", "Stopped") },
  ];

  const osOptions: { value: FilterConfig["os"] & string; label: string }[] = [
    { value: "all", label: t("list.all", "All") },
    { value: "windows", label: "Windows" },
    { value: "mac", label: "macOS" },
    { value: "linux", label: "Linux" },
  ];

  const proxyOptions: { value: FilterConfig["proxy_type"] & string; label: string }[] = [
    { value: "all", label: t("list.all", "All") },
    { value: "http", label: "HTTP / HTTPS" },
    { value: "socks5", label: "SOCKS5" },
    { value: "none", label: t("filter.noProxy", "No Proxy") },
  ];

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            className={cn(
              "relative h-9 w-9 border-0 bg-white shadow-sm transition-colors dark:bg-slate-800",
              activeCount > 0 ? "text-primary ring-primary/30 ring-2" : "hover:text-primary text-slate-500",
            )}
            id="profile-filter-btn"
            aria-label={t("filter.label", "Filter")}
          >
            <Filter className="h-4 w-4" />
            {activeCount > 0 && (
              <span className="bg-primary absolute -top-1.5 -right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shadow-sm">
                {activeCount}
              </span>
            )}
          </Button>
        }
      />

      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-72 overflow-hidden rounded-xl p-0 shadow-sm ring-0">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{t("filter.label", "Filter")}</span>
          {activeCount > 0 && (
            <button type="button" onClick={handleReset} className="flex cursor-pointer items-center gap-1 text-xs text-slate-400 transition-colors hover:text-red-500">
              <X className="h-3 w-3" />
              {t("filter.reset", "Reset")}
            </button>
          )}
        </div>

        <div className="mx-4 h-px bg-slate-900/5 dark:bg-white/5" />

        <div className="flex flex-col gap-4 p-4">
          <ChipGroup label={t("filter.status", "Status")} value={filterConfig.status} options={statusOptions} onChange={(v) => setFilterConfig({ status: v as FilterConfig["status"] })} />

          <ChipGroup label={t("filter.os", "OS")} value={filterConfig.os} options={osOptions} onChange={(v) => setFilterConfig({ os: v as FilterConfig["os"] })} />

          <ChipGroup label={t("filter.proxy", "Proxy")} value={filterConfig.proxy_type} options={proxyOptions} onChange={(v) => setFilterConfig({ proxy_type: v as FilterConfig["proxy_type"] })} />
        </div>

        {activeCount > 0 && (
          <>
            <div className="mx-4 h-px bg-slate-900/5 dark:bg-white/5" />
            <div className="flex flex-wrap gap-1.5 px-4 py-3">
              {filterConfig.status && filterConfig.status !== "all" && (
                <ActiveTag label={filterConfig.status === "running" ? t("filter.running", "Running") : t("filter.stopped", "Stopped")} onRemove={() => setFilterConfig({ status: "all" })} />
              )}
              {filterConfig.os && filterConfig.os !== "all" && (
                <ActiveTag label={filterConfig.os === "mac" ? "macOS" : filterConfig.os === "windows" ? "Windows" : "Linux"} onRemove={() => setFilterConfig({ os: "all" })} />
              )}
              {filterConfig.proxy_type && filterConfig.proxy_type !== "all" && (
                <ActiveTag
                  label={filterConfig.proxy_type === "none" ? t("filter.noProxy", "No Proxy") : filterConfig.proxy_type.toUpperCase()}
                  onRemove={() => setFilterConfig({ proxy_type: "all" })}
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
      <button type="button" onClick={onRemove} className="cursor-pointer transition-colors hover:text-red-500" aria-label="Remove filter">
        <X className="h-2.5 w-2.5" />
      </button>
    </span>
  );
}
