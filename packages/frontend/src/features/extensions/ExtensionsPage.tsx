import { handleApiError } from "@/lib/error-handler";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ExternalLink, Globe, LayoutGrid, Puzzle, RefreshCw, Search, ShieldCheck, ToggleLeft, ToggleRight, Trash2, Upload, User, Users } from "lucide-react";

import { Button } from "@/components/ui/button";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageLayout, PageToolbar, PageContent, PageCard } from "@/components/layout/PageLayout";
import type { ExtensionData, ExtensionType } from "@/lib/api";
import * as api from "@/lib/api";
import { getErrorMessage } from "@/lib/request";
import { useUIStore } from "@/store/useUIStore";

import { UploadExtensionDialog } from "./UploadExtensionDialog";

export function ExtensionsPage() {
  const { t } = useTranslation("extensions");

  const TYPE_FILTERS: { label: string; value: ExtensionType | "ALL"; icon: React.ElementType }[] = useMemo(
    () => [
      { label: t("typeLabels.ALL"), value: "ALL", icon: LayoutGrid },
      { label: t("typeLabels.PERSONAL"), value: "PERSONAL", icon: User },
      { label: t("typeLabels.SYSTEM"), value: "SYSTEM", icon: ShieldCheck },
      { label: t("typeLabels.TEAM"), value: "TEAM", icon: Users },
    ],
    [t],
  );

  const setPageTitle = useUIStore((s) => s.setPageTitle);

  const [extensions, setExtensions] = useState<ExtensionData[]>([]);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [typeFilter, setTypeFilter] = useState<ExtensionType | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [showUpload, setShowUpload] = useState(false);
  const [popoverOpenId, setPopoverOpenId] = useState<string | null>(null);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadExtensions = useCallback(
    async (isInitial = false) => {
      if (isInitial || extensions.length === 0) setLoading(true);
      else setIsRefreshing(true);

      try {
        const data = await api.getExtensions(typeFilter, debouncedSearch || undefined);
        setExtensions(data);
      } catch (err) {
        console.error("Failed to load extensions:", err);
      } finally {
        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [typeFilter, debouncedSearch, extensions.length],
  );

  useEffect(() => {
    loadExtensions();
    // Use an effect with a dependency on language if translation changes
    setPageTitle(t("title") as string);
    return () => setPageTitle("");
  }, [typeFilter, debouncedSearch, setPageTitle, t]); // Only trigger on these changes

  const confirmDelete = async (id: string) => {
    try {
      await api.deleteExtension(id);
      setExtensions((prev) => prev.filter((e) => e.id !== id));
      setPopoverOpenId(null);
    } catch (err) {
      handleApiError(t("deleteFailed", "Failed to delete: ") + getErrorMessage(err));
    }
  };

  const handleToggle = async (id: string) => {
    try {
      const updated = await api.toggleExtension(id);
      setExtensions((prev) => prev.map((e) => (e.id === id ? updated : e)));
    } catch (err) {
      handleApiError(t("toggleFailed", "Failed to toggle: ") + getErrorMessage(err));
    }
  };

  const handleUploadComplete = (ext: ExtensionData) => {
    setExtensions((prev) => [ext, ...prev]);
    setShowUpload(false);
  };

  return (
    <PageLayout>
      {/* ─── Filter bar ─── */}
      <PageToolbar className="!flex-col !items-start">
        <div className="flex w-full items-center justify-between py-1">
          <div className="text-sm font-medium text-slate-500">{t("installedCount", { count: extensions.length })}</div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => loadExtensions()}
              disabled={loading || isRefreshing}
              className="hover:text-primary shadow-border flex h-9 w-9 cursor-pointer items-center justify-center border-0 bg-white p-0 text-slate-500 sm:w-auto sm:px-3 dark:bg-slate-800"
            >
              <RefreshCw className={`h-4 w-4 sm:mr-1.5 ${loading || isRefreshing ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">{isRefreshing ? "Loading..." : "Refresh"}</span>
            </Button>
            <Button onClick={() => setShowUpload(true)} className="shadow-border flex h-9 w-9 cursor-pointer items-center justify-center border-0 p-0 sm:w-auto sm:gap-2 sm:px-4">
              <Upload className="h-4 w-4" />
              <span className="hidden sm:inline">{t("btnInstall")}</span>
            </Button>
          </div>
        </div>

        <div className="flex w-full flex-col justify-between gap-4 pb-1 sm:flex-row sm:items-center">
          <div className="shadow-border flex w-full gap-1 overflow-x-auto rounded-lg border-0 bg-white p-1 sm:w-auto dark:bg-slate-800">
            {TYPE_FILTERS.map((f) => (
              <button
                key={f.value}
                disabled={isRefreshing}
                onClick={() => setTypeFilter(f.value)}
                className={`flex h-7 cursor-pointer items-center rounded-lg px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed ${
                  typeFilter === f.value
                    ? "dark:bg-primary/20 dark:text-primary bg-[#f0f6ff] text-[#2b4c7e] hover:bg-[#f0f6ff] hover:text-[#2b4c7e]"
                    : "hover:text-primary text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-700/60"
                }`}
              >
                <f.icon className={`mr-1.5 h-3.5 w-3.5 ${typeFilter === f.value ? "dark:text-primary text-[#2b4c7e]" : "group-hover:text-primary text-slate-400"}`} />
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:max-w-xs">
            {isRefreshing ? (
              <RefreshCw className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
            ) : (
              <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            )}
            <Input
              placeholder={t("searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="focus-within:shadow-border-focus h-9 w-full rounded-lg border-0 bg-white/80 pl-9 text-sm shadow-sm transition-all hover:shadow-md focus-visible:ring-0 dark:bg-slate-800/80"
            />
          </div>
        </div>
      </PageToolbar>

      {/* ─── Table ─── */}
      <PageContent className={`transition-opacity duration-300 ${isRefreshing ? "pointer-events-none opacity-50" : "opacity-100"}`}>
        <PageCard>
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-slate-400">
              <div className="border-t-primary h-7 w-7 animate-spin rounded-full border-2 border-slate-200" />
              <p className="text-sm">{t("loading")}</p>
            </div>
          ) : extensions.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-8 py-16 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-700">
                <Puzzle className="h-7 w-7 text-slate-400" />
              </div>
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{t("noExtensionsTitle")}</p>
              <p className="mt-1 text-xs text-slate-400">{t("noExtensionsDesc")}</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="border-b border-slate-200/60 bg-slate-50/70 hover:bg-slate-50/70 dark:border-slate-700/50 dark:bg-slate-800/60">
                  <TableHead className="py-3.5 text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("table.name")}</TableHead>
                  <TableHead className="py-3.5 text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("table.version")}</TableHead>
                  <TableHead className="py-3.5 text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("table.type")}</TableHead>
                  <TableHead className="py-3.5 text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("table.source")}</TableHead>
                  <TableHead className="py-3.5 text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("table.status")}</TableHead>
                  <TableHead className="py-3.5 text-right text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("table.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {extensions.map((ext) => (
                  <TableRow key={ext.id} className="border-b border-slate-100/80 transition-colors hover:bg-slate-50/60 dark:border-slate-700/30 dark:hover:bg-slate-700/30">
                    <TableCell>
                      <div className="group/item flex items-center gap-4">
                        {ext.icon_url ? (
                          <div className="relative">
                            <img
                              src={api.getExtensionIconUrl(ext.id)}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded-xl border-0 bg-white object-cover p-1 shadow-[0_2px_10px_rgba(0,0,0,0.08)] transition-transform duration-300 group-hover/item:scale-110"
                              onError={(e) => {
                                (e.target as HTMLImageElement).parentElement!.style.display = "none";
                              }}
                            />
                            <div className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-slate-900/5 ring-inset" />
                          </div>
                        ) : (
                          <div className="from-primary/10 to-primary/5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br shadow-sm transition-transform duration-300 group-hover/item:scale-110">
                            <Puzzle className="text-primary h-5 w-5" />
                          </div>
                        )}
                        <div className="flex min-w-0 flex-col">
                          <span className="group-hover/item:text-primary truncate text-sm leading-tight font-bold text-slate-900 transition-colors dark:text-white">{ext.name}</span>
                          {ext.description && !ext.description.includes("__MSG_") && (
                            <span className="mt-0.5 line-clamp-1 max-w-[250px] truncate text-xs text-slate-500 dark:text-slate-400">{ext.description}</span>
                          )}
                        </div>
                      </div>
                    </TableCell>

                    <TableCell>
                      <span className="inline-flex items-center rounded-lg border border-slate-200/60 bg-slate-100/80 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-700/50 dark:text-slate-300">
                        v{ext.version || "1.0.0"}
                      </span>
                    </TableCell>

                    <TableCell>
                      <TypeBadge type={ext.extension_type} t={t} />
                    </TableCell>

                    <TableCell>
                      {ext.source_type === "CHROME_STORE" ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const url = ext.store_url;
                            if (url) {
                              if ((window as any).runtime?.BrowserOpenURL) {
                                (window as any).runtime.BrowserOpenURL(url);
                              } else {
                                window.open(url, "_blank");
                              }
                            }
                          }}
                          className="text-primary hover:text-primary/80 inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-xs font-medium whitespace-nowrap transition-colors"
                        >
                          <Globe className="h-3.5 w-3.5" />
                          Chrome Store
                          <ExternalLink className="h-2.5 w-2.5" />
                        </button>
                      ) : (
                        <span className="text-xs font-medium text-slate-500">{t("sourceLocal")}</span>
                      )}
                    </TableCell>

                    <TableCell>
                      <span
                        onClick={() => handleToggle(ext.id)}
                        className={`-ml-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 ${
                          ext.is_active ? "text-emerald-500" : "text-slate-400"
                        }`}
                      >
                        {ext.is_active ? <ToggleRight className="h-5 w-5" /> : <ToggleLeft className="h-5 w-5" />}
                        {ext.is_active ? t("status.active") : t("status.disabled")}
                      </span>
                    </TableCell>

                    <TableCell className="text-right">
                      <Popover open={popoverOpenId === ext.id} onOpenChange={(open) => setPopoverOpenId(open ? ext.id : null)}>
                        <PopoverTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon"
                              className="hover:text-destructive hover:bg-destructive/10 h-8 w-8 cursor-pointer rounded-lg text-slate-400 transition-colors"
                              title="Delete"
                            />
                          }
                        >
                          <Trash2 className="h-4 w-4" />
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-64 p-3 shadow-lg">
                          <div className="space-y-3">
                            <div className="flex flex-col gap-1">
                              <span className="text-sm leading-none font-semibold text-slate-900 dark:text-white">Confirm Deletion</span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">Delete proxy or extension? This cannot be undone.</span>
                            </div>
                            <div className="flex justify-end gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                              <Button variant="ghost" size="sm" className="h-7 cursor-pointer px-3 text-xs" onClick={() => setPopoverOpenId(null)}>
                                Cancel
                              </Button>
                              <Button variant="destructive" size="sm" className="h-7 cursor-pointer px-3 text-xs shadow-sm" onClick={() => confirmDelete(ext.id)}>
                                Delete
                              </Button>
                            </div>
                          </div>
                        </PopoverContent>
                      </Popover>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </PageCard>
      </PageContent>

      {showUpload && <UploadExtensionDialog onClose={() => setShowUpload(false)} onSuccess={handleUploadComplete} />}
    </PageLayout>
  );
}

function TypeBadge({ type, t }: { type: ExtensionType; t: any }) {
  const styles: Record<ExtensionType, string> = {
    PERSONAL: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
    SYSTEM: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
    TEAM: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  };
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase ${styles[type]}`}>{t(`typeLabels.${type}`) || type}</span>;
}
