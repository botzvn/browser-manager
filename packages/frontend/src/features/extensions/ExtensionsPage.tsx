import { useCallback, useEffect, useMemo, useState } from "react";

import { useTranslation } from "react-i18next";
import { ExternalLink, Globe, Loader2, Puzzle, RefreshCw, Search, Trash2, Upload } from "lucide-react";

import { cn } from "@/lib/utils";
import * as api from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/request";
import { Switch } from "@/components/ui/switch";
import { useUIStore } from "@/store/useUIStore";
import { Checkbox } from "@/components/ui/checkbox";
import { handleApiError } from "@/lib/error-handler";
import { Separator } from "@/components/ui/separator";
import { DataTable } from "@/components/ui/data-table";
import { BlurBaseDialog } from "@/components/BaseDialog";
import { SearchSelect } from "@/components/ui/search-select";
import { ResponsiveActionButton } from "@/components/ui/responsive-action";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PageCard, PageContent, PageLayout, PageToolbar } from "@/components/layout/PageLayout";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { UploadExtensionDialog } from "./UploadExtensionDialog";

import type { ExtensionData, ExtensionType } from "@/lib/api";
import type { SelectOption } from "@/components/ui/search-select";
import type { ColumnDef, RowSelectionState } from "@tanstack/react-table";

const TYPE_CONFIG: Record<ExtensionType | "ALL", { color: string; labelKey: string }> = {
  ALL: { color: "#348dfe", labelKey: "typeLabels.ALL" },
  PERSONAL: { color: "#3b82f6", labelKey: "typeLabels.PERSONAL" },
  SYSTEM: { color: "#10b981", labelKey: "typeLabels.SYSTEM" },
  TEAM: { color: "#f59e0b", labelKey: "typeLabels.TEAM" },
};


export function ExtensionsPage() {
  const { t } = useTranslation("extensions");

  const setPageTitle = useUIStore((s) => s.setPageTitle);

  const [extensions, setExtensions] = useState<ExtensionData[]>([]);

  const [loading, setLoading] = useState(true);

  const [isRefreshing, setIsRefreshing] = useState(false);

  const [typeFilter, setTypeFilter] = useState<ExtensionType | "ALL">("ALL");

  const [search, setSearch] = useState("");

  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [showUpload, setShowUpload] = useState(false);

  const [popoverOpenId, setPopoverOpenId] = useState<string | null>(null);

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false);

  const [isDeletingBatch, setIsDeletingBatch] = useState(false);

  const selectedIds = useMemo(
    () => Object.keys(rowSelection).filter((id) => rowSelection[id]),
    [rowSelection],
  );

  const selectedCount = selectedIds.length;

  const typeOptions = useMemo<SelectOption[]>(
    () => [
      { color: TYPE_CONFIG.ALL.color, label: t(TYPE_CONFIG.ALL.labelKey, "All"), value: "ALL" },
      { color: TYPE_CONFIG.PERSONAL.color, label: t(TYPE_CONFIG.PERSONAL.labelKey, "Personal"), value: "PERSONAL" },
      { color: TYPE_CONFIG.SYSTEM.color, label: t(TYPE_CONFIG.SYSTEM.labelKey, "System"), value: "SYSTEM" },
      { color: TYPE_CONFIG.TEAM.color, label: t(TYPE_CONFIG.TEAM.labelKey, "Team"), value: "TEAM" },
    ],
    [t],
  );

  const selectedTypeOption = useMemo(
    () => typeOptions.find((opt) => opt.value === typeFilter) || typeOptions[0],
    [typeOptions, typeFilter],
  );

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

  const confirmDelete = async (id: string) => {
    try {
      await api.deleteExtension(id);
      setExtensions((prev) => prev.filter((e) => e.id !== id));
      setRowSelection((prev) => {
        if (!prev[id]) return prev;
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      setPopoverOpenId(null);
    } catch (err) {
      handleApiError(t("deleteFailed", "Failed to delete: ") + getErrorMessage(err));
    }
  };

  const confirmBatchDelete = async () => {
    if (selectedIds.length === 0) return;
    setIsDeletingBatch(true);
    try {
      await Promise.all(selectedIds.map((id) => api.deleteExtension(id)));
      setExtensions((prev) => prev.filter((e) => !selectedIds.includes(e.id)));
      setRowSelection({});
      setBatchDeleteConfirmOpen(false);
    } catch (err) {
      handleApiError(t("deleteFailed", "Failed to delete: ") + getErrorMessage(err));
    } finally {
      setIsDeletingBatch(false);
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

  const columns = useMemo<ColumnDef<ExtensionData>[]>(
    () => [
      {
        id: "select",
        size: 45,
        meta: { className: "w-[45px] max-w-[45px] shrink-0 pl-4" },
        header: ({ table }) => (
          <Checkbox
            aria-label="Select all"
            checked={table.getIsAllPageRowsSelected()}
            className="data-[state=checked]:bg-primary translate-y-[2px] border-0 bg-white shadow-xs dark:bg-slate-800"
            onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            aria-label="Select row"
            checked={row.getIsSelected()}
            className="data-[state=checked]:bg-primary translate-y-[2px] border-0 bg-white shadow-xs dark:bg-slate-800"
            onCheckedChange={(v) => row.toggleSelected(!!v)}
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        id: "index",
        size: 50,
        meta: { className: "w-[50px] max-w-[50px] shrink-0" },
        header: () => t("table.no", "NO."),
        cell: ({ row, table }) => {
          const { pageIndex, pageSize } = table.getState().pagination;
          return <span className="pl-1 text-xs font-medium text-slate-500">{pageIndex * pageSize + row.index + 1}</span>;
        },
      },
      {
        id: "name",
        accessorKey: "name",
        meta: { className: "w-full min-w-[220px]" },
        header: () => t("table.name"),
        cell: ({ row }) => {
          const ext = row.original;
          return (
            <div className="group/item flex items-center gap-3 py-1">
              {ext.iconUrl ? (
                <div className="relative shrink-0">
                  <img
                    alt=""
                    className="h-9 w-9 rounded-xl border-0 bg-white object-cover p-1 shadow-[0_2px_10px_rgba(0,0,0,0.08)] transition-transform duration-300 group-hover/item:scale-105"
                    onError={(e) => {
                      (e.target as HTMLImageElement).parentElement!.style.display = "none";
                    }}
                    src={api.getExtensionIconUrl(ext.id)}
                  />
                  <div className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-slate-900/5 ring-inset" />
                </div>
              ) : (
                <div className="from-primary/10 to-primary/5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br shadow-xs transition-transform duration-300 group-hover/item:scale-105">
                  <Puzzle className="text-primary h-4.5 w-4.5" />
                </div>
              )}
              <div className="flex min-w-0 flex-col">
                <span className="group-hover/item:text-primary truncate text-xs font-semibold text-slate-900 transition-colors dark:text-white">
                  {ext.name}
                </span>
                {ext.description && !ext.description.includes("__MSG_") && (
                  <span className="mt-0.5 line-clamp-1 max-w-[320px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {ext.description}
                  </span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        id: "version",
        accessorKey: "version",
        size: 90,
        meta: { className: "w-[90px] shrink-0" },
        header: () => t("table.version"),
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            v{row.original.version || "1.0.0"}
          </span>
        ),
      },
      {
        id: "extensionType",
        accessorKey: "extensionType",
        size: 110,
        meta: { className: "w-[110px] shrink-0" },
        header: () => t("table.type"),
        cell: ({ row }) => <TypeBadge t={t} type={row.original.extensionType} />,
      },
      {
        id: "sourceType",
        accessorKey: "sourceType",
        size: 130,
        meta: { className: "w-[130px] shrink-0" },
        header: () => t("table.source"),
        cell: ({ row }) => {
          const ext = row.original;
          if (ext.sourceType === "CHROME_STORE") {
            return (
              <button
                className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-500 transition-colors hover:text-primary dark:text-slate-400 dark:hover:text-primary whitespace-nowrap"
                onClick={(e) => {
                  e.stopPropagation();
                  const url = ext.storeUrl;
                  if (url) {
                    if ((window as any).runtime?.BrowserOpenURL) {
                      (window as any).runtime.BrowserOpenURL(url);
                    } else {
                      window.open(url, "_blank");
                    }
                  }
                }}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Chrome Store</span>
                <ExternalLink className="h-2.5 w-2.5 opacity-60" />
              </button>
            );
          }
          return <span className="text-xs text-slate-500 dark:text-slate-400">{t("sourceLocal")}</span>;
        },
      },
      {
        id: "status",
        size: 120,
        meta: { className: "w-[120px] shrink-0" },
        header: () => t("table.status"),
        cell: ({ row }) => {
          const ext = row.original;
          return (
            <div className="flex items-center gap-2">
              <Switch
                checked={ext.isActive}
                onCheckedChange={() => handleToggle(ext.id)}
              />
              <span className={cn("text-xs font-medium", ext.isActive ? "text-slate-700 dark:text-slate-200" : "text-slate-400")}>
                {ext.isActive ? t("status.active") : t("status.disabled")}
              </span>
            </div>
          );
        },
      },
      {
        id: "actions",
        size: 60,
        meta: { className: "w-[60px] shrink-0 text-right pr-4" },
        header: () => <div className="text-right pr-2">{t("table.actions")}</div>,
        cell: ({ row }) => {
          const ext = row.original;
          return (
            <div className="text-right pr-2">
              <Popover onOpenChange={(open) => setPopoverOpenId(open ? ext.id : null)} open={popoverOpenId === ext.id}>
                <PopoverTrigger
                  render={
                    <Button
                      className="hover:text-destructive hover:bg-destructive/10 h-7 w-7 cursor-pointer rounded-lg text-slate-400 transition-colors"
                      size="icon"
                      title="Delete"
                      variant="ghost"
                    />
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </PopoverTrigger>
                <PopoverContent align="end" className="w-64 p-3 shadow-lg">
                  <div className="space-y-3">
                    <div className="flex flex-col gap-1 text-left">
                      <span className="text-sm leading-none font-semibold text-slate-900 dark:text-white">Confirm Deletion</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">{t("deleteConfirm", { name: ext.name })}</span>
                    </div>
                    <div className="flex justify-end gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                      <Button className="h-7 cursor-pointer px-3 text-xs" onClick={() => setPopoverOpenId(null)} size="sm" variant="ghost">
                        Cancel
                      </Button>
                      <Button className="h-7 cursor-pointer px-3 text-xs shadow-xs" onClick={() => confirmDelete(ext.id)} size="sm" variant="destructive">
                        Delete
                      </Button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          );
        },
      },
    ],
    [t, popoverOpenId],
  );

  const handleUploadComplete = (ext: ExtensionData) => {
    setExtensions((prev) => [ext, ...prev]);
    setShowUpload(false);
  };

  const handleTypeChange = (option: SelectOption | null) => {
    setTypeFilter((option?.value as ExtensionType | "ALL") || "ALL");
  };

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    loadExtensions();
    setPageTitle(t("title") as string);
    return () => setPageTitle("");
  }, [typeFilter, debouncedSearch, setPageTitle, t]);

  return (
    <PageLayout>
      <PageToolbar className="gap-3">
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <SearchSelect<SelectOption, false>
            className="flex-1 sm:max-w-[200px] sm:min-w-[140px]"
            formatOptionLabel={formatTypeOptionLabel}
            isClearable={false}
            isMulti={false}
            onChange={handleTypeChange}
            options={typeOptions}
            value={selectedTypeOption}
          />

          <ResponsiveActionButton
            className="h-8 shrink-0 rounded-lg border-0 font-medium text-white sm:hidden"
            collapseAt="sm"
            icon={<Upload className="h-4 w-4" />}
            label={t("btnInstall")}
            onClick={() => setShowUpload(true)}
          />
        </div>

        <div className="flex w-full flex-1 items-center gap-2 overflow-x-auto sm:w-auto sm:flex-none sm:flex-nowrap sm:justify-end sm:overflow-visible">
          <div className="relative flex-1 sm:w-[260px] sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              className="h-8 w-full rounded-lg border-0 bg-slate-100/80 pl-9 text-xs text-slate-700 shadow-none placeholder:text-slate-400 focus-visible:bg-slate-200/60 focus-visible:ring-0 dark:bg-slate-800/70 dark:text-slate-200 dark:focus-visible:bg-slate-800"
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              type="text"
              value={search}
            />
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              className="h-8 w-8 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent text-slate-500 shadow-none hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              disabled={loading || isRefreshing}
              onClick={() => loadExtensions()}
              size="icon"
              title={t("refresh", "Refresh")}
              variant="ghost"
            >
              {loading || isRefreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </Button>

            <Separator className="mx-1 h-4 w-px" orientation="vertical" />

            <ResponsiveActionButton
              className="h-8 shrink-0 cursor-pointer rounded-lg border-0 px-3.5 text-xs font-medium text-white"
              collapseAt="sm"
              icon={<Upload className="h-4 w-4" />}
              label={t("btnInstall")}
              onClick={() => setShowUpload(true)}
            />
          </div>
        </div>
      </PageToolbar>

      <PageContent>
        <PageCard className="h-full">
          {selectedCount > 0 && (
            <div className="z-10 flex shrink-0 items-center justify-between border-b border-slate-200/60 bg-slate-100/80 px-3 py-2 text-sm backdrop-blur-xs sm:px-6 dark:border-slate-700/50 dark:bg-slate-800/70">
              <div className="custom-scrollbar flex items-center gap-1.5 overflow-x-auto sm:gap-2">
                <span className="bg-primary text-primary-foreground flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 font-mono text-xs font-bold shadow-xs">
                  {selectedCount}
                </span>
                <Button
                  className="hover:text-primary dark:hover:text-primary flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-700"
                  onClick={() => setRowSelection({})}
                  size="sm"
                  variant="ghost"
                >
                  {t("clearSelection", "Deselect")}
                </Button>
              </div>
              <Button
                className="hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400 flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-500 transition-colors dark:text-slate-400"
                onClick={() => setBatchDeleteConfirmOpen(true)}
                size="sm"
                variant="ghost"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t("delete", "Delete")}</span>
              </Button>
            </div>
          )}

          <DataTable<ExtensionData>
            columns={columns}
            data={extensions}
            defaultPageSize={50}
            emptyContent={
              <div className="flex flex-col items-center justify-center px-8 py-16 text-center">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-700">
                  <Puzzle className="h-7 w-7 text-slate-400" />
                </div>
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{t("noExtensionsTitle")}</p>
                <p className="mt-1 text-xs text-slate-400">{t("noExtensionsDesc")}</p>
              </div>
            }
            footerLeft={() => (
              <span className="text-xs text-slate-400">
                {t("footerShowing", {
                  count: extensions.length,
                  defaultValue: `Showing ${extensions.length} of ${extensions.length} extensions`,
                  total: extensions.length,
                })}
              </span>
            )}
            getRowId={(row) => row.id}
            isLoading={loading && extensions.length === 0}
            labels={{
              empty: t("noExtensionsTitle", "No extensions found"),
              loading: t("loading", "Loading extensions..."),
              perPage: (size) => `${size} / ${t("table.page", "page")}`,
            }}
            onRowSelectionChange={setRowSelection}
            rowClassName={(_row, isSelected) =>
              isSelected ? "bg-primary/[0.04] dark:bg-primary/[0.08]" : ""
            }
            rowSelection={rowSelection}
          />
        </PageCard>
      </PageContent>

      <BlurBaseDialog
        onClose={() => setBatchDeleteConfirmOpen(false)}
        open={batchDeleteConfirmOpen}
        variant="destructive"
      >
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-red-500/10 to-red-500/5 text-red-500 shadow-xs dark:from-red-500/15 dark:to-red-500/5 dark:text-red-400">
            <Trash2 className="h-7 w-7" />
          </div>
          <DialogHeader className="mb-4">
            <DialogTitle className="text-center text-lg font-bold text-slate-800 dark:text-slate-100">
              {t("confirmBatchDeleteTitle", "Delete Extensions")}
            </DialogTitle>
            <DialogDescription className="text-center text-xs text-slate-500 dark:text-slate-400">
              {t("confirmBatchDeleteDesc", {
                count: selectedCount,
                defaultValue: `Are you sure you want to delete ${selectedCount} selected extension(s)? This cannot be undone.`,
              })}
            </DialogDescription>
          </DialogHeader>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            className="flex-1 rounded-xl"
            disabled={isDeletingBatch}
            onClick={() => setBatchDeleteConfirmOpen(false)}
            variant="outline"
          >
            {t("cancel", "Cancel")}
          </Button>
          <Button
            className="flex-1 rounded-xl bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-700"
            disabled={isDeletingBatch}
            onClick={confirmBatchDelete}
          >
            {isDeletingBatch ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
            {t("delete", "Delete")}
          </Button>
        </DialogFooter>
      </BlurBaseDialog>

      {showUpload && <UploadExtensionDialog onClose={() => setShowUpload(false)} onSuccess={handleUploadComplete} />}
    </PageLayout>
  );
}


function formatTypeOptionLabel(option: SelectOption) {
  const dotColor = option.color || TYPE_CONFIG.ALL.color;

  return (
    <div className="flex items-center gap-2">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
      <span>{option.label}</span>
    </div>
  );
}


function TypeBadge({ t, type }: { t: any; type: ExtensionType }) {
  const cfg = TYPE_CONFIG[type] || TYPE_CONFIG.PERSONAL;

  return (
    <div className="flex items-center gap-1.5">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: cfg.color }} />
      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
        {t(cfg.labelKey) || type}
      </span>
    </div>
  );
}
