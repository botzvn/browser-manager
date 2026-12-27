import { useCallback, useEffect, useState } from "react";

import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { HardDrive, Layers, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { AlertOctagon, AlertTriangle, Cpu, ExternalLink } from "lucide-react";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { emptySystemTrash, fetchSystemStorage } from "@/features/setup/api";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import type { SystemStorageResponse } from "@/features/setup/api";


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

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={cn(
              "group relative flex h-9 items-center gap-2 rounded-lg px-2.5 text-xs font-medium transition-all duration-200 focus:outline-none",
              isCritical
                ? "border border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20"
                : isWarning
                  ? "border border-amber-500/40 bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:text-amber-400"
                  : "border border-border bg-card text-foreground hover:bg-muted shadow-outline",
            )}
            title={
              disk
                ? `${t("system.disk", "Disk Storage")}: ${usedPercent}% (${freeFormatted} ${t("system.free", "Free")})`
                : t("system.storage", "Server Storage")
            }
          />
        }
      >
        <span className="relative flex items-center justify-center">
          {isCritical ? (
            <AlertOctagon className="h-4 w-4 animate-bounce text-destructive" />
          ) : isWarning ? (
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          ) : (
            <HardDrive className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-foreground" />
          )}

          {(isWarning || isCritical) && (
            <span className="absolute -top-1 -right-1 flex h-2 w-2">
              <span
                className={cn(
                  "absolute inline-flex h-full w-full rounded-full opacity-75 animate-ping",
                  isCritical ? "bg-destructive/80" : "bg-amber-400",
                )}
              />
              <span
                className={cn(
                  "relative inline-flex h-2 w-2 rounded-full",
                  isCritical ? "bg-destructive" : "bg-amber-500",
                )}
              />
            </span>
          )}
        </span>

        {disk ? (
          <span className="flex items-center gap-1.5 font-mono tabular-nums">
            <span className="hidden sm:inline">
              {isCritical
                ? `${usedPercent}% ${t("system.critical", "Critical")}`
                : isWarning
                  ? `${usedPercent}% ${t("system.warning", "Warning")}`
                  : `${freeFormatted} ${t("system.free", "free")}`}
            </span>
            <span className="inline sm:hidden">{`${usedPercent}%`}</span>
          </span>
        ) : (
          <span className="hidden sm:inline font-mono tabular-nums text-muted-foreground">--</span>
        )}
      </PopoverTrigger>

      <PopoverContent align="end" sideOffset={8} className="w-80 p-4 sm:w-92 shadow-dropdown border-border bg-popover text-popover-foreground">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-muted-foreground" />
            <h4 className="font-semibold text-foreground text-sm">
              {t("system.status", "System Status")}
            </h4>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge
              variant={isCritical ? "destructive" : isWarning ? "secondary" : "outline"}
              className="text-[11px] font-medium"
            >
              {isCritical
                ? t("system.critical", "Critical")
                : isWarning
                  ? t("system.warning", "Warning")
                  : t("system.optimal", "Optimal")}
            </Badge>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={() => loadData()}
              disabled={loading}
              title={t("common.refresh", "Refresh")}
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
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500",
                isCritical
                  ? "bg-destructive"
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
        <div className="mt-3.5 grid grid-cols-2 gap-2 border-t border-border pt-3">
          <div className="rounded-lg border border-border bg-muted/40 p-2">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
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

          <div className="rounded-lg border border-border bg-muted/40 p-2">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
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
              "mt-3 rounded-lg border p-2.5 text-xs leading-relaxed",
              isCritical
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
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
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-border pt-3">
          {data?.profiles && data.profiles.trash > 0 ? (
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs text-destructive hover:bg-destructive/10 shadow-outline"
              onClick={handleEmptyTrash}
              disabled={cleaning}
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
              {t("trash.empty", "Thùng rác trống")}
            </span>
          )}

          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-8 text-xs text-foreground hover:bg-muted"
            onClick={() => {
              navigate("/profiles");
              setOpen(false);
            }}
          >
            <span>{t("system.manageProfiles", "Manage Profiles")}</span>
            <ExternalLink className="ml-1 h-3 w-3" />
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
