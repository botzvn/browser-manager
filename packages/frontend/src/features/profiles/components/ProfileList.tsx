import * as React from "react";

import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import type { ColumnDef, RowSelectionState, Table } from "@tanstack/react-table";
import { Apple, Check, Chrome, Copy, Eraser, Eye, Loader2, Monitor, MoreVertical, Play, Settings, Square, Trash2 } from "lucide-react";

import { copyToClipboard } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/request";
import { Checkbox } from "@/components/ui/checkbox";
import { handleApiError } from "@/lib/error-handler";
import { DataTable } from "@/components/ui/data-table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

import { clearProfileData } from "../api";
import { useAppStore } from "../../profiles/store";
import { DockerGuideDialog } from "./DockerGuideDialog";
import type { ProfileData } from "../../profiles/types";
import { ProfileLimitDialog } from "./ProfileLimitDialog";
import { ProfileViewerDialog } from "./ProfileViewerDialog";
import { remoteViewerManager } from "../utils/RemoteViewerManager";

export function ProfileList() {
  const { t } = useTranslation("profiles");
  const navigate = useNavigate();
  const { profiles, filterConfig, isLoading, loadProfiles, hydratePage, startProfile, stopProfile, deleteProfiles, selectAllProfiles, selectedProfiles, duplicateProfile } = useAppStore(
    useShallow((s) => ({
      profiles: s.profiles,
      filterConfig: s.filterConfig,
      isLoading: s.isLoading,
      loadProfiles: s.loadProfiles,
      hydratePage: s.hydratePage,
      startProfile: s.startProfile,
      stopProfile: s.stopProfile,
      deleteProfiles: s.deleteProfiles,
      selectAllProfiles: s.selectAllProfiles,
      selectedProfiles: s.selectedProfiles,
      duplicateProfile: s.duplicateProfile,
    })),
  );

  const rowSelection = React.useMemo<RowSelectionState>(() => {
    const state: RowSelectionState = {};
    selectedProfiles.forEach((id) => {
      state[id] = true;
    });
    return state;
  }, [selectedProfiles]);

  const handleRowSelectionChange = React.useCallback(
    (updater: React.SetStateAction<RowSelectionState>) => {
      const next = typeof updater === "function" ? updater(rowSelection) : updater;
      const selectedIds = Object.keys(next).filter((id) => next[id]);
      selectAllProfiles(selectedIds);
    },
    [rowSelection, selectAllProfiles],
  );

  const [actionLoading, setActionLoading] = React.useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [viewerProfile, setViewerProfile] = React.useState<ProfileData | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [dockerGuideOpen, setDockerGuideOpen] = React.useState(false);
  const [showLimitDialog, setShowLimitDialog] = React.useState(false);
  const [limitType, setLimitType] = React.useState<"create" | "run">("create");

  const openedWindows = React.useRef<Record<string, Window | null>>(((window as any).openedProfileWindows = (window as any).openedProfileWindows || {}));

  React.useEffect(() => {
    if (confirmDelete) {
      const timer = setTimeout(() => setConfirmDelete(false), 3000);
      return () => clearTimeout(timer);
    }
  }, [confirmDelete]);

  React.useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  const handlePageChange = React.useCallback(
    (visibleRows: ProfileData[]) => {
      const ids = visibleRows.map((p) => p.id);
      hydratePage(ids);
    },
    [hydratePage],
  );

  const handleStart = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setActionLoading(id);
    try {
      await startProfile(id);
    } catch (err: any) {
      console.error("Start failed:", err);
      const errorCode = err?.data?.error?.code || err?.data?.code || err?.code;
      if (errorCode === "OS_NOT_LINUX") {
        setDockerGuideOpen(true);
      } else if (errorCode === "ERR_0X20_21" || errorCode === "ERR_0X20_27") {
        setLimitType(errorCode === "ERR_0X20_27" ? "run" : "create");
        setShowLimitDialog(true);
      } else {
        handleApiError(err, t("list.startFailed", "Failed to start profile"));
      }
    } finally {
      setActionLoading(null);
    }
  };

  const handleStop = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setActionLoading(id);
    try {
      await stopProfile(id);
    } catch (err: any) {
      console.error("Stop failed:", err);
      handleApiError(err, t("list.stopFailed", "Failed to stop profile"));
    } finally {
      setActionLoading(null);
    }
  };

  const handleDuplicate = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setActionLoading(id);
    try {
      await duplicateProfile(id);
    } catch (err) {
      console.error("Duplicate failed:", err);
    } finally {
      setActionLoading(null);
    }
  };

  const handleCopyCdp = React.useCallback(async (e: React.MouseEvent, profile: ProfileData) => {
    e.stopPropagation();
    if (!profile.wsEndpoint) return;
    let url = profile.wsEndpoint;
    if (!url.startsWith("ws://") && !url.startsWith("wss://") && !url.startsWith("http://") && !url.startsWith("https://")) {
      const apiBase: string = import.meta.env?.VITE_API_URL || "";
      let origin: string;
      if (apiBase && /^https?:\/\//i.test(apiBase)) {
        const parsed = new URL(apiBase);
        const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
        origin = `${wsProto}//${parsed.host}`;
      } else {
        const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
        origin = `${wsProto}//${window.location.host}`;
      }
      url = `${origin}${url.startsWith("/") ? "" : "/"}${url}`;
    }
    try {
      const success = await copyToClipboard(url);
      if (success) {
        setCopiedId(profile.id);
        setTimeout(() => setCopiedId(null), 2000);
      } else {
        throw new Error("copyToClipboard failed");
      }
    } catch (err) {
      console.error("Failed to copy CDP URL:", err);
    }
  }, []);

  const columns: ColumnDef<ProfileData>[] = [
    {
      id: "select",
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllPageRowsSelected()}
          onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
          aria-label="Select all"
          className="data-[state=checked]:bg-primary translate-y-[2px] border-0 bg-white shadow-sm dark:bg-slate-800"
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(v) => row.toggleSelected(!!v)}
          aria-label="Select row"
          className="data-[state=checked]:bg-primary translate-y-[2px] border-0 bg-white shadow-sm dark:bg-slate-800"
        />
      ),
      enableSorting: false,
      enableHiding: false,
    },
    {
      id: "index",
      header: () => t("list.no"),
      cell: ({ row, table }) => {
        const { pageIndex, pageSize } = table.getState().pagination;
        return <span className="pl-2 font-medium text-slate-500">{pageIndex * pageSize + row.index + 1}</span>;
      },
    },
    {
      id: "status",
      header: () => "",
      cell: ({ row }) => {
        const profile = row.original;
        const isRunning = profile.status === "running";
        const isThisLoading = actionLoading === profile.id;

        return (
          <div className="flex items-center justify-center">
            {isThisLoading ? (
              <Button variant="outline" size="sm" disabled className="h-[30px] w-[86px] rounded-full border-slate-200 bg-white px-4 shadow-sm">
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-slate-400" />
                <span className="text-xs text-slate-400">...</span>
              </Button>
            ) : isRunning ? (
              <div className="flex h-[30px] items-center overflow-hidden rounded-full border border-rose-200/50 bg-rose-50/50 shadow-sm dark:border-rose-500/20 dark:bg-rose-500/10">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-full rounded-r-none border-r border-rose-200/50 px-3.5 text-rose-600 transition-none hover:bg-rose-100 dark:border-rose-500/20 dark:text-rose-400 dark:hover:bg-rose-500/20"
                  onClick={(e) => handleStop(e, profile.id)}
                >
                  <Square className="mr-1.5 h-3 w-3 fill-current stroke-current" />
                  <span className="text-xs font-semibold">{t("list.stop")}</span>
                </Button>
                {profile.wsEndpoint && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon"
                          className={`h-full w-[30px] shrink-0 rounded-l-none transition-colors ${
                            copiedId === profile.id
                              ? "bg-emerald-50 text-emerald-600 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
                              : "text-rose-500 hover:bg-rose-100 dark:text-rose-400 dark:hover:bg-rose-500/20"
                          }`}
                          onClick={(e) => handleCopyCdp(e, profile)}
                        >
                          {copiedId === profile.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        </Button>
                      }
                    />
                    <TooltipContent side="top">
                      {copiedId === profile.id ? (
                        <span className="font-medium text-emerald-400">{t("list.cdpCopied", "Copied!")}</span>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          <span className="font-medium">{t("list.copyCdp", "Copy CDP URL")}</span>
                          <span className="max-w-[280px] truncate font-mono text-[10px] text-slate-400">{profile.wsEndpoint}</span>
                        </div>
                      )}
                    </TooltipContent>
                  </Tooltip>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-full w-[30px] shrink-0 text-rose-500 hover:bg-rose-100 dark:text-rose-400 dark:hover:bg-rose-500/20"
                  onClick={(e) => {
                    e.stopPropagation();
                    remoteViewerManager.open(profile.id, profile);
                  }}
                  title={t("list.openNovnc", "Open noVNC view")}
                >
                  <Eye className="h-3 w-3" />
                </Button>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="hover:bg-primary hover:text-primary-foreground dark:hover:bg-primary h-[30px] rounded-full border border-transparent bg-slate-100/80 px-4 text-slate-700 shadow-sm transition-none hover:shadow-md disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-800 dark:text-slate-300"
                onClick={(e) => handleStart(e, profile.id)}
              >
                <Play className="mr-1.5 h-3 w-3 fill-current" />
                <span className="text-xs font-semibold">{t("list.start")}</span>
              </Button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger className="ml-1 flex h-[30px] w-[30px] items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus:outline-none dark:hover:bg-slate-800">
                <MoreVertical className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => navigate("/profile/edit/" + profile.id)}>
                  <Settings className="mr-2 h-4 w-4" />
                  {t("list.edit", "Edit Profile")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={(e) => handleDuplicate(e, profile.id)}>
                  <Copy className="mr-2 h-4 w-4" />
                  {t("list.duplicate", "Duplicate Profile")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-red-600 focus:bg-red-50 focus:text-red-600 dark:focus:bg-red-950"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (window.confirm("Are you sure you want to clear all browsing data (Cookies, LocalStorage, Cache) for this profile? This cannot be undone.")) {
                      try {
                        await clearProfileData(profile.id);
                        alert("Browsing data cleared successfully!");
                      } catch (err: any) {
                        alert("Failed to clear data: " + (err.message || String(err)));
                      }
                    }
                  }}
                >
                  <Eraser className="mr-2 h-4 w-4" />
                  Reset Data (Disk)
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (
                      window.confirm(
                        t("list.confirmMoveToTrash", 'Move profile "{{name}}" to trash?', {
                          name: profile.name,
                        }),
                      )
                    ) {
                      deleteProfiles([profile.id])
                        .then(() => {
                          selectAllProfiles(selectedProfiles.filter((id) => id !== profile.id));
                        })
                        .catch(console.error);
                    }
                  }}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t("list.delete", "Delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    },
    {
      id: "name",
      header: () => t("list.profiles"),
      cell: ({ row }) => {
        const profile = row.original;

        return (
          <div className="flex items-center gap-4 py-1.5">
            <div className="relative flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-xl border border-slate-200/60 bg-slate-50 shadow-sm dark:border-slate-700 dark:bg-slate-800/80">
              {profile.os === "mac" ? <Apple className="h-4 w-4 text-slate-600 dark:text-slate-400" /> : <Monitor className="h-4 w-4 text-slate-600 dark:text-slate-400" />}
              <div className="absolute -right-1 -bottom-1 rounded-full border border-slate-100 bg-white p-[2px] shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <Chrome className="h-[10px] w-[10px] text-blue-500" />
              </div>
            </div>

            <div className="flex w-[140px] shrink-0 flex-col justify-center gap-0.5 md:w-[250px]">
              <span
                className="hover:text-primary cursor-pointer truncate text-[14px] leading-tight font-semibold text-slate-800 transition-colors dark:text-slate-200"
                onClick={() => navigate("/profile/edit/" + profile.id)}
                title={profile.name}
              >
                {profile.name}
              </span>
              {profile.group_name ? (
                <div className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: profile.group_color || "#64748b" }} />
                  <span className="truncate text-[10px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400">{profile.group_name}</span>
                </div>
              ) : (
                <span className="text-[10px] text-slate-400 dark:text-slate-500">--</span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      id: "proxy",
      header: () => t("list.proxy"),
      cell: ({ row }) => {
        const p = row.original;
        if (!p.proxy_host || !p.proxy_port) return <div className="text-slate-500">{t("list.notConfigured", "Not configured")}</div>;
        return (
          <div className="flex flex-col text-sm">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {p.proxy_host}:{p.proxy_port}
            </span>
            {p.proxy_type && <span className="mt-0.5 text-xs text-slate-400 uppercase">{p.proxy_type}</span>}
          </div>
        );
      },
    },
    {
      accessorKey: "notes",
      header: () => t("list.notes"),
      cell: ({ row }) => <div className="max-w-[150px] truncate text-slate-500">{row.getValue("notes") || "--"}</div>,
    },
    {
      accessorKey: "tags",
      header: () => t("list.tags"),
      cell: ({ row }) => <div className="text-slate-500">{row.getValue("tags") || "--"}</div>,
    },
  ];

  const filteredProfiles = React.useMemo(() => {
    return profiles.filter((p) => {
      if (filterConfig.status && filterConfig.status !== "all") {
        if (p.status !== filterConfig.status) return false;
      }

      if (filterConfig.os && filterConfig.os !== "all") {
        if (p.os !== filterConfig.os) return false;
      }

      if (filterConfig.proxy_type && filterConfig.proxy_type !== "all") {
        if (filterConfig.proxy_type === "none") {
          if (p.proxy_type || p.proxy_host) return false;
        } else if (filterConfig.proxy_type === "http") {
          if (p.proxy_type !== "http" && p.proxy_type !== "https") return false;
        } else if (filterConfig.proxy_type === "socks5") {
          if (p.proxy_type !== "socks5") return false;
        }
      }

      if (filterConfig.tag && filterConfig.tag.trim() !== "") {
        const queryTag = filterConfig.tag.trim().toLowerCase();
        const pTags = (p.tags || "").toLowerCase();
        if (!pTags.includes(queryTag)) return false;
      }

      return true;
    });
  }, [profiles, filterConfig]);

  const footerLeft = () => {
    return (
      <span className="text-xs text-slate-400">
        Showing {filteredProfiles.length} of {profiles.length} profiles
      </span>
    );
  };

  return (
    <TooltipProvider delay={150}>
      <DataTable<ProfileData>
        data={filteredProfiles}
        columns={columns}
        getRowId={(row) => row.id}
        rowSelection={rowSelection}
        onRowSelectionChange={handleRowSelectionChange}
        isLoading={isLoading && profiles.length === 0}
        emptyContent={t("list.noProfiles")}
        footerLeft={footerLeft}
        onPageChange={handlePageChange}
      />
      <ProfileViewerDialog profile={viewerProfile} onClose={() => setViewerProfile(null)} />
      <DockerGuideDialog open={dockerGuideOpen} onOpenChange={setDockerGuideOpen} />
      <ProfileLimitDialog open={showLimitDialog} limitType={limitType} onClose={() => setShowLimitDialog(false)} />
    </TooltipProvider>
  );
}
