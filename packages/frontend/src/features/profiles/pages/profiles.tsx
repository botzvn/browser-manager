import { useEffect, useRef, useState } from "react";
import { type ChangeEvent, type ElementType } from "react";

import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import { Download, Edit3, Eye, Loader2, MonitorPlay, Play, RefreshCw, Search, Square, Trash2 } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useUIStore } from "@/store/useUIStore";
import { handleApiError } from "@/lib/error-handler";
import { SearchSelect } from "@/components/ui/search-select";
import { PageCard, PageContent, PageLayout, PageToolbar } from "@/components/layout/PageLayout";
import { BlurBaseDialog } from "@/components/BaseDialog";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { useAppStore } from "../store";
import { useGroupStore } from "../../groups/store";
import { ProfileList } from "../components/ProfileList";
import { remoteViewerManager } from "../utils/RemoteViewerManager";
import { ProfileFilterPanel } from "../components/ProfileFilterPanel";
import { ProfileLimitDialog } from "../components/ProfileLimitDialog";
import { BulkOpenVncResultsDialog } from "../components/BulkOpenVncResultsDialog";

export function ProfilesPage() {
  const { t } = useTranslation("profiles");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [bulkLoading, setBulkLoading] = useState(false);
  const navigate = useNavigate();
  const setPageTitle = useUIStore((s) => s.setPageTitle);
  const { groups, loadGroups } = useGroupStore();
  const {
    profiles,
    selectedProfiles,
    isLoading,
    searchQuery,
    setSearchQuery,
    loadProfiles,
    createProfile,
    startProfile,
    stopProfile,
    deleteProfiles,
    clearProfileSelection,
    selectedGroupIds,
    setSelectedGroupIds,
  } = useAppStore(
    useShallow((s) => ({
      profiles: s.profiles,
      selectedProfiles: s.selectedProfiles,
      isLoading: s.isLoading,
      searchQuery: s.searchQuery,
      setSearchQuery: s.setSearchQuery,
      loadProfiles: s.loadProfiles,
      createProfile: s.createProfile,
      startProfile: s.startProfile,
      stopProfile: s.stopProfile,
      deleteProfiles: s.deleteProfiles,
      clearProfileSelection: s.clearProfileSelection,
      selectedGroupIds: s.selectedGroupIds,
      setSelectedGroupIds: s.setSelectedGroupIds,
    })),
  );

  useEffect(() => {
    setPageTitle(t("sidebar.items.Profiles", "Profiles"));
    return () => setPageTitle("");
  }, [setPageTitle, t]);

  useEffect(() => {
    loadGroups();
    loadProfiles();
  }, [loadGroups, loadProfiles]);

  const [resultsDialogOpen, setResultsDialogOpen] = useState(false);
  const [bulkVncResults, setBulkVncResults] = useState<
    Array<{
      id: string;
      name: string;
      status: "opened" | "already_open" | "failed" | "blocked";
      error?: string;
    }>
  >([]);
  const [showLimitDialog, setShowLimitDialog] = useState(false);
  const [limitType, setLimitType] = useState<"create" | "run">("create");
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const handleCreate = () => {
    navigate("/profile/create");
  };

  const handleGroupChange = (options: any) => {
    const ids = (options || []).map((opt: any) => opt.value);
    let nextIds = ids;
    if (ids.includes("all")) {
      const prevHasAll = selectedGroupIds.includes("all");
      if (!prevHasAll) {
        nextIds = ["all"];
      } else {
        nextIds = ids.filter((id: string) => id !== "all");
      }
    }

    if (nextIds.length === 0) {
      nextIds = ["all"];
    }

    setSelectedGroupIds(nextIds);
    window.setTimeout(() => loadProfiles(), 0);
  };

  /*
   * Opens VNC popups in bulk for all selected profiles that are currently running.
   */
  const handleBulkOpenVnc = () => {
    const selected = profiles.filter((p) => selectedProfiles.includes(p.id) && p.status === "running");
    if (selected.length === 0) {
      handleApiError(t("list.noRunningSelected", "Please select running profiles to open noVNC"));
      return;
    }
    const res = remoteViewerManager.openMany(selected);
    setBulkVncResults(res);
    setResultsDialogOpen(true);
  };

  /*
   * Performs bulk starts and VNC popup openings.
   * Runs startup on browser runtimes in sequence/concurrency groups, and triggers popups.
   */
  const handleBulkStartAndOpenVnc = async () => {
    const selected = profiles.filter((p) => selectedProfiles.includes(p.id));
    if (selected.length === 0) return;
    setBulkLoading(true);
    try {
      const res = await remoteViewerManager.startAndOpenMany(selected, startProfile);
      setBulkVncResults(res);
      setResultsDialogOpen(true);
    } catch (err: any) {
      console.error("Bulk start & open failed:", err);
      const errorCode = err?.data?.error?.code || err?.data?.code || err?.code;
      if (errorCode === "ERR_0X20_21" || errorCode === "ERR_0X20_27") {
        setLimitType(errorCode === "ERR_0X20_27" ? "run" : "create");
        setShowLimitDialog(true);
      } else {
        handleApiError(err, t("list.bulkStartFailed", "Failed to start profiles"));
      }
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkStart = async () => {
    setBulkLoading(true);
    try {
      await Promise.all(selectedProfiles.map((id) => startProfile(id)));
    } catch (err: any) {
      console.error("Bulk start failed:", err);
      const errorCode = err?.data?.error?.code || err?.data?.code || err?.code;
      if (errorCode === "ERR_0X20_21" || errorCode === "ERR_0X20_27") {
        setLimitType(errorCode === "ERR_0X20_27" ? "run" : "create");
        setShowLimitDialog(true);
      } else {
        handleApiError(err, t("list.bulkStartFailed", "Failed to start profiles"));
      }
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkStop = async () => {
    setBulkLoading(true);
    try {
      await Promise.all(selectedProfiles.map((id) => stopProfile(id)));
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkExport = () => {
    const selected = profiles.filter((p) => selectedProfiles.includes(p.id));
    const blob = new Blob([JSON.stringify(selected, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `profiles_export_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBulkLoading(true);
    try {
      const items = JSON.parse(await file.text());
      if (!Array.isArray(items)) throw new Error(t("list.jsonArrayError", "JSON must be an array"));
      for (const item of items) {
        await createProfile({
          name: item.name || t("list.importedProfileDefault", "Imported Profile"),
          os: item.os,
          browser_type: item.browser_type,
          proxy_type: item.proxy_type,
          proxy_host: item.proxy_host,
          proxy_port: item.proxy_port,
          proxy_username: item.proxy_username,
          proxy_password: item.proxy_password,
          proxy_reset_url: item.proxy_reset_url,
          platform_url: item.platform_url || item.url || "https://bot.sannysoft.com/",
          fingerprint: item.fingerprint || { screen: item.screen || { width: 1365, height: 768 } },
          cookies: item.cookies || [],
          startup_args: item.startup_args || item.launchArgs || [],
          resource_saving_mode: item.resource_saving_mode,
          performance_mode: item.performance_mode,
          notes: item.notes || "",
          tags: item.tags || "",
          group_id: item.group_id,
        });
      }
      await loadProfiles();
    } catch (err: any) {
      const errorCode = err?.data?.error?.code || err?.data?.code || err?.code;
      if (errorCode === "ERR_0X20_21" || errorCode === "ERR_0X20_27") {
        setLimitType(errorCode === "ERR_0X20_27" ? "run" : "create");
        setShowLimitDialog(true);
      } else {
        handleApiError(err, t("list.importFailed", "Import failed"));
      }
    } finally {
      setBulkLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <PageLayout>
      <PageToolbar className="gap-3">
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <SearchSelect
            isMulti
            value={
              selectedGroupIds.length === 0 || selectedGroupIds.includes("all")
                ? [{ value: "all", label: t("list.all", "All"), color: "#348dfe" }]
                : selectedGroupIds.map((gid) => {
                    const g = groups.find((group) => group.id === gid);
                    return {
                      value: gid,
                      label: gid === "uncategorized" ? t("editor.general.uncategorized", "Uncategorized") : g?.name || gid,
                      color: gid === "uncategorized" ? "#64748b" : g?.color || "#64748b",
                    };
                  })
            }
            onChange={handleGroupChange}
            options={[
              { value: "all", label: t("list.all", "All"), color: "#348dfe" },
              {
                value: "uncategorized",
                label: t("editor.general.uncategorized", "Uncategorized"),
                color: "#64748b",
              },
              ...groups.map((g) => ({ value: g.id, label: g.name, color: g.color || "#64748b" })),
            ]}
            formatOptionLabel={(option: any) => {
              let dotColor = "#64748b";
              if (option.value === "all") {
                dotColor = "#348dfe";
              } else if (option.value === "uncategorized") {
                dotColor = "#64748b";
              } else {
                dotColor = groups.find((g) => g.id === option.value)?.color || "#64748b";
              }
              return (
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
                  <span>{option.label}</span>
                </div>
              );
            }}
            isClearable={false}
            className="flex-1 sm:max-w-[280px] sm:min-w-[140px]"
          />

          <Button size="sm" className="bg-primary hover:bg-primary/90 h-9 shrink-0 border-0 px-3 font-medium text-white shadow-sm sm:hidden" onClick={handleCreate}>
            {t("list.newProfile", "New profile")}
          </Button>
        </div>

        <div className="flex w-full flex-1 items-center gap-2 overflow-x-auto sm:w-auto sm:flex-none sm:flex-nowrap sm:justify-end sm:overflow-visible">
          <div className="relative flex-1 sm:w-[280px] sm:flex-none">
            <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              type="text"
              placeholder={t("list.searchPlaceholder", "Search profiles...")}
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                window.setTimeout(() => loadProfiles(), 0);
              }}
              className="focus-visible:ring-primary h-9 w-full border-slate-200 bg-white pl-9 text-slate-700 shadow-sm focus-visible:ring-1 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <ProfileFilterPanel />

            <Button
              variant="outline"
              size="icon"
              className="hover:text-primary h-9 w-9 shrink-0 cursor-pointer border-slate-200 bg-white text-slate-500 shadow-sm dark:border-slate-700 dark:bg-slate-800"
              onClick={() => loadProfiles()}
              disabled={isLoading}
            >
              {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </Button>

            <div className="bg-border mx-0.5 h-6 w-px shrink-0" />

            <Button
              variant="outline"
              size="icon"
              disabled={bulkLoading}
              onClick={() => fileInputRef.current?.click()}
              className="h-9 w-9 shrink-0 border-0 bg-white font-medium text-slate-700 shadow-sm sm:w-auto sm:px-3 dark:bg-slate-800 dark:text-slate-300"
            >
              <Download className="text-primary h-4 w-4 sm:mr-1.5" />
              <span className="hidden sm:inline">{t("list.bulkImport", "Bulk import")}</span>
            </Button>
            <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleFileChange} />

            <Button size="sm" className="bg-primary hover:bg-primary/90 hidden h-9 shrink-0 cursor-pointer border-0 px-4 font-medium text-white shadow-sm sm:flex" onClick={handleCreate}>
              {t("list.newProfile", "New profile")}
            </Button>
          </div>
        </div>
      </PageToolbar>

      <PageContent>
        <PageCard className="h-full">
          {selectedProfiles.length > 0 && (
            <div className="bg-primary/5 dark:bg-primary/10 border-primary/10 z-10 flex shrink-0 items-center justify-between border-b p-2.5 px-3 text-sm sm:px-6">
              <div className="custom-scrollbar flex items-center gap-1 overflow-x-auto pb-1 sm:gap-2 sm:pb-0">
                <span className="bg-primary text-primary-foreground flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 font-mono text-xs font-bold shadow-sm">
                  {selectedProfiles.length}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearProfileSelection}
                  className="hover:text-primary dark:hover:text-primary flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {t("list.clearSelection", "Deselect")}
                </Button>
                <div className="bg-primary/20 mx-2 h-4 w-px dark:bg-slate-600" />
                <BulkActionButton icon={Play} label={t("list.start", "Start")} onClick={handleBulkStart} disabled={bulkLoading} />
                <BulkActionButton icon={Square} label={t("list.stop", "Stop")} onClick={handleBulkStop} disabled={bulkLoading} />
                <BulkActionButton icon={Eye} label={t("list.openVnc", "Open noVNC")} onClick={handleBulkOpenVnc} disabled={bulkLoading} />
                <BulkActionButton icon={MonitorPlay} label={t("list.startAndOpenVnc", "Start & Open noVNC")} onClick={handleBulkStartAndOpenVnc} disabled={bulkLoading} />
                <BulkActionButton icon={Download} label={t("list.export", "Export")} onClick={handleBulkExport} />
                <BulkActionButton icon={Edit3} label={t("list.modify", "Modify")} disabled />
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="ml-2 h-8 w-8 shrink-0 rounded-lg bg-red-50/50 text-red-500 transition-colors hover:bg-red-500 hover:text-white dark:bg-red-950/20 dark:text-red-400 dark:hover:bg-red-600 dark:hover:text-white"
                onClick={() => setDeleteConfirmOpen(true)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          )}

          <ProfileList />
          <BulkOpenVncResultsDialog open={resultsDialogOpen} onOpenChange={setResultsDialogOpen} results={bulkVncResults} />
          <ProfileLimitDialog open={showLimitDialog} limitType={limitType} onClose={() => setShowLimitDialog(false)} />
          <BlurBaseDialog open={deleteConfirmOpen} onClose={() => setDeleteConfirmOpen(false)} variant="primary">
            <div className="mb-5 flex flex-col items-center text-center">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-red-500/10 to-red-500/5 text-red-500 shadow-sm dark:from-red-500/15 dark:to-red-500/5 dark:text-red-400">
                <Trash2 className="h-7 w-7" />
              </div>
              <DialogHeader className="mb-4">
                <DialogTitle className="text-center text-xl">{t("list.confirmDeleteTitle", "Move to Trash")}</DialogTitle>
                <DialogDescription className="mt-1.5 text-center text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                  {t("list.confirmDeleteDesc", "Are you sure you want to move the selected profiles to the trash?")}
                </DialogDescription>
              </DialogHeader>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Button type="button" variant="ghost" className="h-11 w-full text-slate-500" onClick={() => setDeleteConfirmOpen(false)}>
                {t("list.cancel", "Cancel")}
              </Button>
              <Button
                type="button"
                className="h-11 w-full bg-gradient-to-r from-red-500 to-rose-600 font-semibold text-white shadow-md shadow-red-500/20 transition-opacity hover:opacity-90"
                onClick={() => {
                  deleteProfiles(selectedProfiles);
                  setDeleteConfirmOpen(false);
                }}
              >
                {t("list.delete", "Delete")}
              </Button>
            </div>
          </BlurBaseDialog>
        </PageCard>
      </PageContent>
    </PageLayout>
  );
}

function BulkActionButton({ icon: Icon, label, onClick, disabled }: { icon: ElementType; label: string; onClick?: () => void; disabled?: boolean }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      disabled={disabled}
      className="hover:text-primary dark:hover:text-primary flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 font-medium whitespace-nowrap text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
    >
      <Icon className="h-3.5 w-3.5" />
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
