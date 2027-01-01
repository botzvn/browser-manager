import { useCallback, useEffect, useState } from "react";

import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Cpu, ExternalLink, HardDrive, Layers, Loader2, RotateCcw, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { emptySystemTrash, fetchSystemStorage } from "@/features/setup/api";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import type { SystemStorageResponse } from "@/features/setup/api";


const RING_RADIUS = 13;
const RING_STROKE_WIDTH = 1.75;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;


function formatBytes(bytes: number, decimals = 1): string {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}


export function SystemStorageIndicator() {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const [data, setData] = useState<SystemStorageResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [open, setOpen] = useState(false);

  const loadData = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await fetchSystemStorage();
      if (res && res.ok) {
        setData(res);
      }
    } catch {
      // Ignore network errors on background poll
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const handleUpdate = () => loadData(true);

    const interval = setInterval(() => {
      loadData(true);
    }, 30000);

    window.addEventListener("botzvn:storage-updated", handleUpdate);
    window.addEventListener("focus", handleUpdate);

    return () => {
      clearInterval(interval);
      window.removeEventListener("botzvn:storage-updated", handleUpdate);
      window.removeEventListener("focus", handleUpdate);
    };
  }, [loadData]);

  const handleEmptyTrash = async () => {
    if (!confirm(t("system.emptyTrashConfirm", "Are you sure you want to permanently delete all profiles in the trash and their disk data?"))) {
      return;
    }
    setCleaning(true);
    try {
      const res = await emptySystemTrash();
      toast.success(t("system.emptyTrashSuccess", "Emptied trash and freed disk space!"));
      await loadData(true);
      window.dispatchEvent(new CustomEvent("botzvn:storage-updated"));
      if (res.deletedCount > 0) {
        window.dispatchEvent(new CustomEvent("botzvn:trash-updated"));
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to empty trash");
    } finally {
      setCleaning(false);
    }
  };

  const disk = data?.disk;
  const status = disk?.status || "normal";
  const usedPercent = disk ? disk.usedPercent : 0;
  const freeFormatted = disk ? formatBytes(disk.freeBytes) : "";
  const usedFormatted = disk ? formatBytes(disk.usedBytes) : "";
  const totalFormatted = disk ? formatBytes(disk.totalBytes) : "";

  const isWarning = status === "warning";
  const isCritical = status === "critical";
  const clampedPercent = Math.min(100, Math.max(0, Math.round(usedPercent)));
  const ringDashOffset = RING_CIRCUMFERENCE * (1 - clampedPercent / 100);

  const triggerTitle = disk
    ? `${t("system.disk", "Disk Storage")}: ${usedPercent}%${
        isCritical
          ? ` ${t("system.critical", "Critical")}`
          : isWarning
            ? ` ${t("system.warning", "Warning")}`
            : ""
      } (${freeFormatted} ${t("system.free", "Free")})`
    : t("system.storage", "Server Storage");

  return (
    <TooltipProvider delay={150}>
      <Popover onOpenChange={setOpen} open={open}>
        <Tooltip disabled={open}>
          <PopoverTrigger
            aria-label={triggerTitle}
            render={
              <TooltipTrigger
                render={
                  <button
                    className={cn(
                      "group relative inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 shadow-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-slate-300 dark:focus-visible:ring-slate-600",
                      isCritical
                        ? "bg-rose-500/10 text-rose-600 hover:bg-rose-500/15 dark:text-rose-400"
                        : isWarning
                          ? "bg-amber-500/10 text-amber-600 hover:bg-amber-500/15 dark:text-amber-400"
                          : "bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700",
                    )}
                    type="button"
                  />
                }
              />
            }
          >
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 28 28">
              <circle
                className={cn(
                  isCritical
                    ? "stroke-rose-500/20"
                    : isWarning
                      ? "stroke-amber-500/20"
                      : "stroke-slate-300/70 dark:stroke-slate-600/60",
                )}
                cx="14"
                cy="14"
                fill="none"
                r={RING_RADIUS}
                strokeWidth={RING_STROKE_WIDTH}
              />
              {disk && (
                <circle
                  className={cn(
                    "transition-all duration-500",
                    isCritical
                      ? "stroke-rose-500/90 dark:stroke-rose-400"
                      : isWarning
                        ? "stroke-amber-500/90 dark:stroke-amber-400"
                        : "stroke-slate-500 dark:stroke-slate-400",
                  )}
                  cx="14"
                  cy="14"
                  fill="none"
                  r={RING_RADIUS}
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={ringDashOffset}
                  strokeLinecap={clampedPercent > 0 && clampedPercent < 95 ? "round" : "butt"}
                  strokeWidth={RING_STROKE_WIDTH}
                />
              )}
            </svg>

            {disk ? (
              <span className="relative flex items-baseline justify-center leading-none tabular-nums">
                <span className="text-[9px] font-semibold tracking-tighter">{clampedPercent}</span>
                <span className="text-[6px] font-medium opacity-80">%</span>
              </span>
            ) : (
              <span className="relative text-[9px] font-medium leading-none text-slate-400 tabular-nums">--</span>
            )}
          </PopoverTrigger>
          <TooltipContent align="end" side="bottom" sideOffset={8}>
            {disk ? (
              <div className="flex flex-col gap-0.5 tabular-nums">
                <div className="flex items-center gap-1.5 font-medium">
                  <span>{t("system.disk", "Disk Storage")}:</span>
                  <span className={cn(isCritical ? "text-rose-400 dark:text-rose-600" : isWarning && "text-amber-400 dark:text-amber-600")}>
                    {usedPercent}%
                    {isCritical
                      ? ` ${t("system.critical", "Critical")}`
                      : isWarning
                        ? ` ${t("system.warning", "Warning")}`
                        : ""}
                  </span>
                </div>
                <div className="text-[11px] opacity-80">
                  {usedFormatted} / {totalFormatted} · {freeFormatted} {t("system.free", "Free")}
                </div>
              </div>
            ) : (
              <span>{t("system.storage", "Server Storage")}</span>
            )}
          </TooltipContent>
        </Tooltip>

      <PopoverContent align="end" className="shadow-dropdown bg-popover text-popover-foreground w-80 rounded-2xl border-0 p-4 sm:w-92" sideOffset={8}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border/40 pb-3">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            <h4 className="text-foreground text-sm font-semibold">
              {t("system.status", "System Status")}
            </h4>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge
              className={cn(
                "border-0 px-2 py-0.5 text-[11px] font-medium shadow-none",
                isCritical
                  ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                  : isWarning
                    ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
              )}
              variant="secondary"
            >
              {isCritical
                ? t("system.critical", "Critical")
                : isWarning
                  ? t("system.warning", "Warning")
                  : t("system.optimal", "Optimal")}
            </Badge>
            <Button
              className="h-7 w-7 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              disabled={loading}
              onClick={() => loadData()}
              size="icon"
              title={t("common.refresh", "Refresh")}
              variant="ghost"
            >
              <RotateCcw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* Disk Usage Section */}
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">
              {t("system.disk", "Disk Storage")}
            </span>
            <span className="font-mono text-muted-foreground tabular-nums">
              {usedFormatted} / {totalFormatted} ({usedPercent}%)
            </span>
          </div>

          {/* Progress bar */}
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500",
                isCritical
                  ? "bg-rose-500"
                  : isWarning
                    ? "bg-amber-500"
                    : "bg-primary",
              )}
              style={{ width: `${Math.min(100, Math.max(2, usedPercent))}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              {t("system.free", "Free")}: <strong className="font-medium text-foreground">{freeFormatted}</strong>
            </span>
            <span>
              {t("system.used", "Used")}: <strong className="font-medium text-foreground">{usedFormatted}</strong>
            </span>
          </div>
        </div>

        {/* Secondary Metrics (RAM & CPU) */}
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <div className="rounded-xl border-0 bg-slate-100/70 p-2.5 shadow-none dark:bg-slate-800/50">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Cpu className="h-3 w-3" />
              <span>{t("system.memory", "RAM Memory")}</span>
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-mono text-xs font-semibold text-foreground">
                {data?.memory ? `${data.memory.usedPercent}%` : "--"}
              </span>
              <span className="text-[10px] text-muted-foreground">
                {data?.memory ? formatBytes(data.memory.totalBytes, 0) : ""}
              </span>
            </div>
          </div>

          <div className="rounded-xl border-0 bg-slate-100/70 p-2.5 shadow-none dark:bg-slate-800/50">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Layers className="h-3 w-3" />
              <span>{t("system.profiles", "Profiles")}</span>
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-mono text-xs font-semibold text-foreground">
                {data?.profiles ? `${data.profiles.running} / ${data.profiles.total}` : "--"}
              </span>
              <span className="text-[10px] text-muted-foreground">
                {t("system.running", "running")}
              </span>
            </div>
          </div>
        </div>

        {/* Warning Callout when disk >= 75% */}
        {(isWarning || isCritical) && (
          <div
            className={cn(
              "mt-3 rounded-xl border-0 p-2.5 text-xs leading-relaxed shadow-none",
              isCritical
                ? "bg-rose-500/10 text-rose-700 dark:text-rose-300"
                : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
            )}
          >
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {t(
                  "system.warningHint",
                  "Server disk space is running low. Chromium profiles generate substantial cache and browsing storage on disk. Empty the trash or Reset Data on unused profiles to free up space.",
                )}
              </span>
            </div>
          </div>
        )}

        {/* Quick Actions Footer */}
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-border/40 pt-3">
          {data?.profiles && data.profiles.trash > 0 ? (
            <Button
              className="h-8 rounded-lg border-0 bg-rose-500/10 text-xs text-rose-600 shadow-none hover:bg-rose-500/15 dark:text-rose-400"
              disabled={cleaning}
              onClick={handleEmptyTrash}
              size="sm"
              variant="ghost"
            >
              {cleaning ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              )}
              {t("system.emptyTrash", "Empty Trash")} ({data.profiles.trash})
            </Button>
          ) : (
            <span className="text-[11px] text-muted-foreground">
              {t("trash.empty", "Trash is empty")}
            </span>
          )}

          <Button
            className="ml-auto h-8 rounded-lg text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            onClick={() => {
              navigate("/profiles");
              setOpen(false);
            }}
            size="sm"
            variant="ghost"
          >
            <span>{t("system.manageProfiles", "Manage Profiles")}</span>
            <ExternalLink className="ml-1 h-3 w-3" />
          </Button>
        </div>
      </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}
