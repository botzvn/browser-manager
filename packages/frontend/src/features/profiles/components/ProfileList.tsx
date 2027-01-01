import * as React from 'react';

import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { Apple, AppWindow, Check, ChevronRight, Chrome, Copy, Cpu, Eraser, Eye, Loader2 } from 'lucide-react';
import { Monitor, MonitorPlay, MoreVertical, Play, Plus, Settings, Shield, Square, Trash2, X } from 'lucide-react';

import { request } from '@/lib/request';
import { Button } from '@/components/ui/button';
import { useUIStore } from '@/store/useUIStore';
import { cn, copyToClipboard } from '@/lib/utils';
import { Checkbox } from '@/components/ui/checkbox';
import { handleApiError } from '@/lib/error-handler';
import { DataTable } from '@/components/ui/data-table';
import { TableCell, TableRow } from '@/components/ui/table';
import { hasActiveSidecarFeature } from '@/lib/sidecar-remote';
import { DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';

import { clearProfileData } from '../api';
import { ContextActions } from './ContextActions';
import { useAppStore } from '../../profiles/store';
import { DockerGuideDialog } from './DockerGuideDialog';
import { ProfileLimitDialog } from './ProfileLimitDialog';
import { ProfileViewerDialog } from './ProfileViewerDialog';
import { SessionDetailDialog } from './SessionDetailDialog';
import { SessionIdentityDialog } from './SessionIdentityDialog';
import { remoteViewerManager } from '../utils/RemoteViewerManager';
import { RuntimeContextStatusBadge } from './RuntimeContextStatusBadge';
import { openRuntimeContextViewer, rotateRuntimeContext } from '../runtime.api';
import { startRuntimeContext, startRuntimeHost, stopRuntimeContext } from '../runtime.api';
import { createRuntimeContext, disposeRuntimeContext, listProfileContexts } from '../runtime.api';

import type { ProfileData } from '../../profiles/types';
import type { RuntimeContext, RuntimeIdentityOverride } from '../runtime.api';
import type { ColumnDef, RowSelectionState, Table } from '@tanstack/react-table';


function isSharedBrowserProfile(profile: ProfileData) {
  return (profile.runtimeMode ?? 'dedicated_process') === 'native_context';
}


export function ProfileList() {
  const { t } = useTranslation('profiles');

  const navigate = useNavigate();

  const autoOpenViewer = useUIStore((s) => s.autoOpenViewer);

  const [actionLoading, setActionLoading] = React.useState<ReadonlySet<string>>(new Set());

  const [sessionActionLoading, setSessionActionLoading] = React.useState<ReadonlySet<string>>(new Set());

  const [confirmDelete, setConfirmDelete] = React.useState(false);

  const [viewerProfile, setViewerProfile] = React.useState<ProfileData | null>(null);

  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const [dockerGuideOpen, setDockerGuideOpen] = React.useState(false);

  const [showLimitDialog, setShowLimitDialog] = React.useState(false);

  const [limitType, setLimitType] = React.useState<'create' | 'run'>('create');

  const [expandedProfileIds, setExpandedProfileIds] = React.useState<ReadonlySet<string>>(new Set());

  const [loadingProfileSessions, setLoadingProfileSessions] = React.useState<ReadonlySet<string>>(new Set());

  const [contextsByProfile, setContextsByProfile] = React.useState<Record<string, RuntimeContext[]>>({});

  const [creatingSessionFor, setCreatingSessionFor] = React.useState<string | null>(null);

  const [copiedContextId, setCopiedContextId] = React.useState<string | null>(null);

  const [detailSessionTarget, setDetailSessionTarget] = React.useState<RuntimeContext | null>(null);
  const [workerByProfile, setWorkerByProfile] = React.useState<
    Record<string, { homeWorkerId: string | null; snapshotVersion: number }>
  >({});

  const [sessionConfigTarget, setSessionConfigTarget] = React.useState<{
    profile: ProfileData;
    context?: RuntimeContext;
  } | null>(null);

  const openedWindows = React.useRef<Record<string, Window | null>>(
    ((window as any).openedProfileWindows = (window as any).openedProfileWindows || {}),
  );

  const openedSessionWindows = React.useRef<Record<string, Window | null>>(
    ((window as any).openedSessionWindows = (window as any).openedSessionWindows || {}),
  );

  const {
    profiles,
    filterConfig,
    isLoading,
    loadProfiles,
    hydratePage,
    startProfile,
    stopProfile,
    deleteProfiles,
    selectAllProfiles,
    selectedProfiles,
    duplicateProfile,
  } = useAppStore(
    useShallow((s) => ({
      deleteProfiles: s.deleteProfiles,
      duplicateProfile: s.duplicateProfile,
      filterConfig: s.filterConfig,
      hydratePage: s.hydratePage,
      isLoading: s.isLoading,
      loadProfiles: s.loadProfiles,
      profiles: s.profiles,
      selectAllProfiles: s.selectAllProfiles,
      selectedProfiles: s.selectedProfiles,
      startProfile: s.startProfile,
      stopProfile: s.stopProfile,
    })),
  );

  const rowSelection = React.useMemo<RowSelectionState>(() => {
    const state: RowSelectionState = {};

    selectedProfiles.forEach((id) => {
      state[id] = true;
    });

    return state;
  }, [selectedProfiles]);

  const expandedProfileIdsRef = React.useRef(expandedProfileIds);

  const refreshContextsInFlightRef = React.useRef(false);

  const loadingProfileSessionsRef = React.useRef<Set<string>>(new Set());

  const handleRowSelectionChange = React.useCallback(
    (updater: React.SetStateAction<RowSelectionState>) => {
      const next = typeof updater === 'function' ? updater(rowSelection) : updater;
      const selectedIds = Object.keys(next).filter((id) => next[id]);
      selectAllProfiles(selectedIds);
    },
    [rowSelection, selectAllProfiles],
  );

  const refreshContexts = React.useCallback(async () => {
    if (refreshContextsInFlightRef.current) return;

    const profileIds = [...expandedProfileIdsRef.current].filter(
      (profileId) => !loadingProfileSessionsRef.current.has(profileId),
    );

    if (profileIds.length === 0) return;

    refreshContextsInFlightRef.current = true;
    try {
      const results = await Promise.allSettled(
        profileIds.map(async (profileId) => {
          const contexts = await listProfileContexts(profileId);
          return { profileId, contexts };
        }),
      );

      setContextsByProfile((prev) => {
        const next = { ...prev };
        for (const result of results) {
          if (result.status === 'fulfilled') {
            const { contexts, profileId } = result.value;
            const visible = contexts.filter((c) => c.state !== 'disposed');
            visible.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
            next[profileId] = visible;
          }
        }
        return next;
      });
    } catch (error) {
      // Runtime details are supplementary; the profile table must remain usable if diagnostics are unavailable.
      console.error('Failed to load runtime sessions', error);
    } finally {
      refreshContextsInFlightRef.current = false;
    }
  }, []); // stable — reads latest profileIds via ref

  React.useEffect(() => {
    if (!hasActiveSidecarFeature('worker-pool')) return;
    request<Array<{ homeWorkerId: string | null; id: string; snapshotVersion: number }>>('/worker-pool/profiles')
      .then((list) => {
        if (!Array.isArray(list)) return;
        const map: Record<string, { homeWorkerId: string | null; snapshotVersion: number }> = {};
        for (const item of list) {
          map[item.id] = { homeWorkerId: item.homeWorkerId, snapshotVersion: Number(item.snapshotVersion) || 0 };
        }
        setWorkerByProfile(map);
      })
      .catch(() => {});
  }, [profiles.length]);

  const toggleProfileSessions = React.useCallback(async (profileId: string) => {
    let isExpanding = false;

    setExpandedProfileIds((current) => {
      const next = new Set(current);
      if (next.has(profileId)) {
        next.delete(profileId);
      } else {
        next.add(profileId);
        isExpanding = true;
      }
      return next;
    });

    if (isExpanding) {
      loadingProfileSessionsRef.current.add(profileId);

      setLoadingProfileSessions((prev) => {
        const next = new Set(prev);
        next.add(profileId);

        return next;
      });

      try {
        const contexts = await listProfileContexts(profileId);
        const visible = contexts.filter((c) => c.state !== 'disposed');
        visible.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setContextsByProfile((prev) => ({ ...prev, [profileId]: visible }));
      } catch (error) {
        console.error('Failed to load sessions on expand', error);
      } finally {
        loadingProfileSessionsRef.current.delete(profileId);

        setLoadingProfileSessions((prev) => {
          const next = new Set(prev);
          next.delete(profileId);

          return next;
        });
      }
    }
  }, []);

  const handleLaunchError = React.useCallback(
    (err: any, fallbackMessage?: string) => {
      const errorCode = err?.data?.error?.code || err?.data?.code || err?.code;
      const rawMessage = String(err?.data?.error?.message || err?.data?.error || err?.message || '');
      if (errorCode === 'OS_NOT_LINUX') {
        setDockerGuideOpen(true);
        return;
      }

      if (
        errorCode === 'ERR_0X20_21' ||
        errorCode === 'ERR_0X20_27' ||
        errorCode === 'THREAD_LIMIT_REACHED' ||
        errorCode === 'INTERACTIVE_SLOT_LIMIT' ||
        /0x20-27|LIMIT_THREAD|concurrent browsers|display-slot limit/i.test(rawMessage)
      ) {
        setLimitType(errorCode === 'ERR_0X20_21' ? 'create' : 'run');
        setShowLimitDialog(true);
        return;
      }

      handleApiError(err, fallbackMessage);
    },
    [],
  );

  const createSession = React.useCallback(
    async (
      profile: ProfileData,
      config: {
        override?: RuntimeIdentityOverride;
        interactionMode?: 'automation' | 'interactive';
        storageMode?: 'persistent' | 'ephemeral';
      } = {},
    ) => {
      const existingSessions = contextsByProfile[profile.id] || [];
      if (existingSessions.length >= 4) {
        toast.error(t('list.sessionLimitReached', 'Mỗi profile chỉ được tạo tối đa 4 session.'));

        return;
      }

      const { interactionMode = 'automation', override, storageMode = 'persistent' } = config;
      setCreatingSessionFor(profile.id);
      try {
        // Profile snapshots can lag behind the runtime. Resolve an existing
        // context first so a running profile receives an additional session
        // rather than a second start request.
        let hostId =
          profile.hostId || contextsByProfile[profile.id]?.find((context) => context.state === 'active')?.hostId;
        if (!hostId) {
          const activeContext = (await listProfileContexts(profile.id)).find((context) => context.state === 'active');
          hostId = activeContext?.hostId;
        }

        // If no host is running, start a clean RuntimeHost without waking up old sessions
        if (!hostId) {
          const host = await startRuntimeHost(profile.id);
          hostId = host.id;
        }

        const created = await createRuntimeContext(hostId, {
          interactionMode,
          override,
          storageMode,
          profileId: profile.id,
        });

        if (interactionMode === 'interactive') await openRuntimeContextViewer(created.id);
        setExpandedProfileIds((prev) => new Set(prev).add(profile.id));
        await refreshContexts();
      } catch (error) {
        handleLaunchError(error);
      } finally {
        setCreatingSessionFor(null);
      }
    },
    [contextsByProfile, handleLaunchError, refreshContexts],
  );

  const stopSession = React.useCallback(
    async (contextId: string) => {
      setSessionActionLoading((prev) => new Set(prev).add(contextId));
      try {
        const win = openedSessionWindows.current[contextId];
        if (win && !win.closed) {
          try {
            win.close();
          } catch {}
        }
        delete openedSessionWindows.current[contextId];

        try {
          const channel = new BroadcastChannel('botzvn-session-channel');
          channel.postMessage({ type: 'close', contextId });
          channel.close();
        } catch {}

        await stopRuntimeContext(contextId);
        await refreshContexts();
      } catch (err) {
        handleApiError(err);
      } finally {
        setSessionActionLoading((prev) => {
          const next = new Set(prev);
          next.delete(contextId);

          return next;
        });
      }
    },
    [refreshContexts],
  );

  const startSession = React.useCallback(
    async (contextId: string) => {
      setSessionActionLoading((prev) => new Set(prev).add(contextId));
      try {
        await startRuntimeContext(contextId);
        await refreshContexts();
      } catch (err) {
        handleLaunchError(err);
      } finally {
        setSessionActionLoading((prev) => {
          const next = new Set(prev);
          next.delete(contextId);

          return next;
        });
      }
    },
    [handleLaunchError, refreshContexts],
  );

  const deleteSession = React.useCallback(
    async (contextId: string) => {
      try {
        await disposeRuntimeContext(contextId);
        await refreshContexts();
      } catch (err) {
        handleApiError(err);
      }
    },
    [refreshContexts],
  );

  const handleSessionConfigSave = React.useCallback(
    async (config: { override?: RuntimeIdentityOverride; interactionMode: 'automation' | 'interactive' }) => {
      const { interactionMode, override } = config;
      const target = sessionConfigTarget;
      if (!target) return;

      if (target.context) {
        const rotated = await rotateRuntimeContext(target.context.id, {
          interactionMode,
          override,
          policy: 'immediate',
          profileId: target.profile.id,
        });

        if (interactionMode === 'interactive') await openRuntimeContextViewer(rotated.id);
        await refreshContexts();

        return;
      }

      await createSession(target.profile, config);
    },
    [createSession, refreshContexts, sessionConfigTarget],
  );

  const handleCopyContextCdp = React.useCallback(async (context: RuntimeContext) => {
    const endpoint = `${window.location.origin}/api/v1/runtime-contexts/${context.id}/cdp`;
    if (await copyToClipboard(endpoint)) {
      setCopiedContextId(context.id);
      window.setTimeout(() => setCopiedContextId(null), 2000);
    }
  }, []);

  const handlePageChange = React.useCallback(
    (visibleRows: ProfileData[]) => {
      const ids = visibleRows.map((p) => p.id);
      hydratePage(ids);
    },
    [hydratePage],
  );

  const handleStart = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setActionLoading((prev) => new Set([...prev, id]));
    try {
      await startProfile(id);
      if (autoOpenViewer) {
        const profile = profiles.find((p) => p.id === id);
        remoteViewerManager.open(id, profile);
      }
    } catch (err: any) {
      console.error('Start failed:', err);
      handleLaunchError(err, t('list.startFailed', 'Failed to start profile'));
    } finally {
      setActionLoading((prev) => {
        const next = new Set(prev);
        next.delete(id);

        return next;
      });
    }
  };

  const handleStop = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    console.log('[DEBUG ProfileList] handleStop initiated for profileId:', id);
    setActionLoading((prev) => new Set([...prev, id]));
    try {
      const profileContexts = contextsByProfile[id] || [];
      console.log('[DEBUG ProfileList] profileContexts found:', profileContexts);
      try {
        const sessionChannel = new BroadcastChannel('botzvn-session-channel');
        for (const ctx of profileContexts) {
          const win = openedSessionWindows.current[ctx.id];
          console.log('[DEBUG ProfileList] closing win for ctx.id:', ctx.id, win, 'isClosed:', win?.closed);
          if (win && !win.closed) {
            try {
              win.close();
              console.log('[DEBUG ProfileList] win.close() called for ctx.id:', ctx.id);
            } catch (err) {
              console.error('[DEBUG ProfileList] win.close() error:', err);
            }
          }
          delete openedSessionWindows.current[ctx.id];
          sessionChannel.postMessage({ type: 'close', contextId: ctx.id, profileId: id });
        }
        // Also broadcast close with profileId
        sessionChannel.postMessage({ type: 'close', profileId: id });
        sessionChannel.close();
      } catch (err) {
        console.error('[DEBUG ProfileList] broadcast error:', err);
      }

      await stopProfile(id);
      await refreshContexts();
    } catch (err: any) {
      console.error('Stop failed:', err);
      handleApiError(err, t('list.stopFailed', 'Failed to stop profile'));
    } finally {
      setActionLoading((prev) => {
        const next = new Set(prev);
        next.delete(id);

        return next;
      });
    }
  };

  const handleDuplicate = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setActionLoading((prev) => new Set([...prev, id]));
    try {
      await duplicateProfile(id);
    } catch (err) {
      console.error('Duplicate failed:', err);
    } finally {
      setActionLoading((prev) => {
        const next = new Set(prev);
        next.delete(id);

        return next;
      });
    }
  };

  const handleCopyCdp = React.useCallback(async (e: React.MouseEvent, profile: ProfileData) => {
    e.stopPropagation();
    if (!profile.wsEndpoint) return;

    let url = profile.wsEndpoint;
    if (/^(ws|http)s?:\/\//i.test(url)) {
      if (/^ws:\/\//i.test(url)) {
        url = url.replace(/^ws:\/\//i, 'http://');
      } else if (/^wss:\/\//i.test(url)) {
        url = url.replace(/^wss:\/\//i, 'https://');
      }
    } else {
      const apiBase: string = import.meta.env?.VITE_API_URL || '';
      let origin: string;
      if (apiBase && /^https?:\/\//i.test(apiBase)) {
        const parsed = new URL(apiBase);
        origin = `${parsed.protocol}//${parsed.host}`;
      } else {
        origin = `${window.location.protocol}//${window.location.host}`;
      }
      url = `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
    }
    try {
      const success = await copyToClipboard(url);
      if (success) {
        setCopiedId(profile.id);
        setTimeout(() => setCopiedId(null), 2000);
      } else {
        throw new Error('copyToClipboard failed');
      }
    } catch (err) {
      console.error('Failed to copy CDP URL:', err);
    }
  }, []);

  const columns: ColumnDef<ProfileData>[] = [
    {
      id: 'select',
      size: 45,
      meta: { className: 'w-[45px] max-w-[45px] shrink-0' },
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllPageRowsSelected()}
          onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
          aria-label="Select all"
          className="translate-y-[1px]"
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(v) => row.toggleSelected(!!v)}
          aria-label="Select row"
          className="translate-y-[1px]"
        />
      ),
      enableSorting: false,
      enableHiding: false,
    },
    {
      id: 'index',
      size: 45,
      meta: { className: 'w-[45px] max-w-[45px] shrink-0' },
      header: () => t('list.no'),
      cell: ({ row, table }) => {
        const { pageIndex, pageSize } = table.getState().pagination;
        return <span className="pl-2 font-medium text-slate-500">{pageIndex * pageSize + row.index + 1}</span>;
      },
    },
    {
      id: 'status',
      size: 175,
      meta: { className: 'w-[175px] min-w-[175px] max-w-[175px] shrink-0' },
      header: () => '',
      cell: ({ row }) => {
        const profile = row.original;
        const isRunning = profile.status === 'running';
        const isThisLoading = actionLoading.has(profile.id);

        const hasActiveContexts = (contextsByProfile[profile.id] || []).some(
          (context) => context.state === 'active' || context.state === 'draining',
        );

        return (
          <div className="flex w-[175px] max-w-[175px] min-w-[175px] items-center">
            {/* Left optical spacer to mirror the 28px ⋮ button on the right */}
            <div className="w-7 shrink-0" />

            <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5 px-1">
              {isThisLoading ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled
                  className="h-7 w-[76px] rounded-full bg-white px-2.5 dark:bg-slate-800"
                >
                  <Loader2 className="mr-1 h-3 w-3 animate-spin text-slate-400" />
                  <span className="text-[11px] text-slate-400">...</span>
                </Button>
              ) : isSharedBrowserProfile(profile) ? (
                (() => {
                  const profileSessions = contextsByProfile[profile.id] || [];
                  const isLimitReached = profileSessions.length >= 4;

                  const sessionBtn = (
                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(
                        'hover:bg-primary/5 hover:text-primary h-7 gap-1 rounded-full bg-white/90 px-2.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700',
                        isLimitReached && 'pointer-events-none cursor-not-allowed opacity-40',
                      )}
                      disabled={creatingSessionFor === profile.id || isLimitReached}
                      onClick={(e) => {
                        e.stopPropagation();
                        createSession(profile);
                      }}
                    >
                      {creatingSessionFor === profile.id ? (
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                      ) : (
                        <Plus className="text-primary h-3 w-3 shrink-0" />
                      )}
                      <span>{t('list.createSession', 'Session')}</span>
                    </Button>
                  );

                  const sessionBtnWithTooltip = isLimitReached ? (
                    <Tooltip>
                      <TooltipTrigger render={<span className="inline-flex cursor-not-allowed">{sessionBtn}</span>} />
                      <TooltipContent side="top">
                        <span className="font-medium">
                          {t('list.sessionLimitReached', 'Đã đạt tối đa 4 session cho profile này')}
                        </span>
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    sessionBtn
                  );

                  return isRunning || hasActiveContexts ? (
                    <>
                      {sessionBtnWithTooltip}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 rounded-full text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                              onClick={(e) => handleStop(e, profile.id)}
                              aria-label={t('list.stopAll', 'Dừng tất cả')}
                            >
                              <Square className="h-2.5 w-2.5 fill-rose-500 text-rose-500" />
                            </Button>
                          }
                        />
                        <TooltipContent side="top">
                          <span className="font-medium">{t('list.stopAll', 'Dừng tất cả')}</span>
                        </TooltipContent>
                      </Tooltip>
                    </>
                  ) : (
                    sessionBtnWithTooltip
                  );
                })()
              ) : isRunning ? (
                <>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 rounded-full text-slate-400 hover:text-violet-600 dark:hover:text-violet-300"
                          onClick={(e) => {
                            e.stopPropagation();
                            remoteViewerManager.open(profile.id, profile);
                          }}
                          title={t('list.openNovnc', 'Open Browser')}
                        >
                          <MonitorPlay className="h-3.5 w-3.5" />
                        </Button>
                      }
                    />
                    <TooltipContent side="top">
                      <span className="font-medium">{t('list.openNovnc', 'Open Browser')}</span>
                    </TooltipContent>
                  </Tooltip>

                  {profile.wsEndpoint && (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            onClick={(e) => handleCopyCdp(e, profile)}
                            title={t('list.copyCdp', 'Copy CDP URL')}
                          >
                            {copiedId === profile.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        }
                      />
                      <TooltipContent side="top">
                        {copiedId === profile.id ? (
                          <span className="font-medium text-emerald-400">{t('list.cdpCopied', 'Copied!')}</span>
                        ) : (
                          <div className="flex flex-col gap-0.5">
                            <span className="font-medium">{t('list.copyCdp', 'Copy CDP URL')}</span>
                            <span className="max-w-[280px] truncate font-mono text-[10px] text-slate-400">
                              {profile.wsEndpoint}
                            </span>
                          </div>
                        )}
                      </TooltipContent>
                    </Tooltip>
                  )}

                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 rounded-full text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                          onClick={(e) => handleStop(e, profile.id)}
                          title={t('list.stop')}
                        >
                          <Square className="h-2.5 w-2.5 fill-rose-500 text-rose-500" />
                        </Button>
                      }
                    />
                    <TooltipContent side="top">
                      <span className="font-medium">{t('list.stop')}</span>
                    </TooltipContent>
                  </Tooltip>
                </>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="hover:bg-primary/5 hover:text-primary h-7 gap-1 rounded-full bg-white/90 px-3 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  onClick={(e) => handleStart(e, profile.id)}
                >
                  <Play className="h-2.5 w-2.5 shrink-0 fill-current" />
                  <span>{t('list.start')}</span>
                </Button>
              )}
            </div>

            <div className="flex w-7 shrink-0 items-center justify-center">
              <DropdownMenu>
                <DropdownMenuTrigger className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus:outline-none dark:hover:bg-slate-800 dark:hover:text-slate-200">
                  <MoreVertical className="h-3.5 w-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onClick={() => navigate('/profile/edit/' + profile.id)}>
                    <Settings className="mr-2 h-4 w-4" />
                    {t('list.edit', 'Edit Profile')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={(e) => handleDuplicate(e, profile.id)}>
                    <Copy className="mr-2 h-4 w-4" />
                    {t('list.duplicate', 'Duplicate Profile')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-red-600 focus:bg-red-50 focus:text-red-600 dark:focus:bg-red-950"
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (
                        window.confirm(
                          t(
                            'list.confirmClearDataDesc',
                            'Are you sure you want to clear all browsing data (Cookies, LocalStorage, Cache) for this profile? This cannot be undone.',
                            { count: 1 },
                          ),
                        )
                      ) {
                        try {
                          await clearProfileData(profile.id);
                          toast.success(t('list.clearDataSuccess', 'Browsing data cleared successfully!'));
                          window.dispatchEvent(new CustomEvent('botzvn:storage-updated'));
                        } catch (err: any) {
                          toast.error(
                            t('list.clearDataFailed', 'Failed to clear data: ') + (err.message || String(err)),
                          );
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
                          t('list.confirmMoveToTrash', 'Move profile "{{name}}" to trash?', {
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
                    {t('list.delete', 'Delete')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        );
      },
    },
    {
      id: 'name',
      meta: { className: 'min-w-[260px]' },
      header: () => t('list.profiles'),
      cell: ({ row }) => {
        const profile = row.original;
        const isShared = isSharedBrowserProfile(profile);

        return (
          <div className="flex items-center gap-4 py-1.5">
            {isShared ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                onClick={(event) => {
                  event.stopPropagation();
                  toggleProfileSessions(profile.id);
                }}
                aria-expanded={expandedProfileIds.has(profile.id)}
                aria-label={
                  expandedProfileIds.has(profile.id)
                    ? t('list.collapseSessions', 'Thu gọn sessions')
                    : t('list.expandSessions', 'Xem sessions')
                }
                title={
                  expandedProfileIds.has(profile.id)
                    ? t('list.collapseSessions', 'Thu gọn sessions')
                    : t('list.expandSessions', 'Xem sessions')
                }
              >
                <ChevronRight
                  className={`h-4 w-4 transition-transform ${expandedProfileIds.has(profile.id) ? 'rotate-90' : ''}`}
                />
              </Button>
            ) : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center text-slate-300 dark:text-slate-600">
                      <Cpu className="h-3.5 w-3.5" />
                    </div>
                  }
                />
                <TooltipContent side="top">
                  <span className="text-xs font-medium">Dedicated Profile (Trình duyệt độc lập)</span>
                </TooltipContent>
              </Tooltip>
            )}
            <div className="relative flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-xl bg-slate-100/80 dark:bg-slate-800/80">
              {profile.os === 'mac' ? (
                <Apple className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              ) : (
                <Monitor className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              )}
              <div
                className="absolute -right-1 -bottom-1 flex items-center gap-0.5 rounded-full border border-slate-100 bg-white p-[2px] shadow-sm dark:border-slate-800 dark:bg-slate-900"
                title={
                  profile.nativeFingerprint ? 'Chrome + Native Fingerprint Isolation Active' : 'Chrome browser profile'
                }
              >
                <Chrome className="h-[10px] w-[10px] text-blue-500" />
                {profile.nativeFingerprint && <Shield className="h-[10px] w-[10px] fill-emerald-50 text-emerald-500" />}
              </div>
            </div>

            <div className="flex max-w-[280px] min-w-0 flex-1 flex-col justify-center gap-0.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className="hover:text-primary cursor-pointer truncate text-[14px] leading-tight font-semibold text-slate-800 transition-colors dark:text-slate-200"
                  onClick={() => navigate('/profile/edit/' + profile.id)}
                  title={profile.name}
                >
                  {profile.name}
                </span>
              </div>
              {profile.group_name ? (
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: profile.group_color || '#64748b' }}
                  />
                  <span className="truncate text-[10px] font-bold tracking-widest text-slate-500 uppercase dark:text-slate-400">
                    {profile.group_name}
                  </span>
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
      id: 'proxy',
      meta: { className: 'whitespace-nowrap' },
      header: () => t('list.proxy'),
      cell: ({ row }) => {
        const p = row.original;
        if (!p.proxy_host || !p.proxy_port)
          return <div className="whitespace-nowrap text-slate-500">{t('list.notConfigured', 'Not configured')}</div>;

        return (
          <div className="flex flex-col text-sm whitespace-nowrap">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {p.proxy_host}:{p.proxy_port}
            </span>
            {p.proxy_type && <span className="mt-0.5 text-xs text-slate-400 uppercase">{p.proxy_type}</span>}
          </div>
        );
      },
    },
    {
      id: 'worker',
      meta: { className: 'whitespace-nowrap' },
      header: () => t('list.worker', 'Worker'),
      cell: ({ row }) => {
        const assignment = workerByProfile[row.original.id];
        if (!assignment?.homeWorkerId) {
          return <span className="text-xs whitespace-nowrap text-slate-400">{t('list.workerAuto', 'Auto')}</span>;
        }

        return (
          <div className="flex flex-col items-start gap-0.5 whitespace-nowrap">
            <span className="inline-flex items-center gap-1 rounded-full border-0 bg-slate-100/80 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-slate-700 shadow-none dark:bg-slate-800 dark:text-slate-200">
              <Cpu className="h-3 w-3 shrink-0 text-slate-500" />
              {assignment.homeWorkerId}
            </span>
            {assignment.snapshotVersion > 0 && (
              <span className="px-1 text-[10px] text-slate-400">v{assignment.snapshotVersion}</span>
            )}
          </div>
        );
      },
    },
    {
      accessorKey: 'notes',
      header: () => t('list.notes'),
      cell: ({ row }) => {
        const notes = (row.getValue('notes') as string) || '';

        return (
          <div className="max-w-[160px] truncate text-slate-500" title={notes || undefined}>
            {notes || '--'}
          </div>
        );
      },
    },
    {
      accessorKey: 'tags',
      header: () => t('list.tags'),
      cell: ({ row }) => {
        const rawTags = String(row.getValue('tags') || '').trim();
        if (!rawTags) {
          return <span className="text-slate-500">--</span>;
        }

        const tags = rawTags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean);

        if (tags.length === 0) {
          return <span className="text-slate-500">--</span>;
        }

        const visibleTags = tags.slice(0, 2);
        const overflowCount = tags.length - visibleTags.length;

        return (
          <div className="flex max-w-[220px] flex-nowrap items-center gap-1 overflow-hidden" title={tags.join(', ')}>
            {visibleTags.map((tag, idx) => (
              <span
                className="inline-block max-w-[110px] truncate rounded-full border-0 bg-slate-100/80 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-slate-600 shadow-none dark:bg-slate-800 dark:text-slate-300"
                key={`${tag}-${idx}`}
              >
                {tag}
              </span>
            ))}
            {overflowCount > 0 ? (
              <span className="inline-flex shrink-0 items-center rounded-full border-0 bg-slate-100/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 shadow-none dark:bg-slate-800 dark:text-slate-400">
                +{overflowCount}
              </span>
            ) : null}
          </div>
        );
      },
    },
  ];

  const filteredProfiles = React.useMemo(() => {
    return profiles.filter((p) => {
      if (filterConfig.status && filterConfig.status !== 'all') {
        if (p.status !== filterConfig.status) return false;
      }

      if (filterConfig.os && filterConfig.os !== 'all') {
        if (p.os !== filterConfig.os) return false;
      }

      if (filterConfig.proxy_type && filterConfig.proxy_type !== 'all') {
        if (filterConfig.proxy_type === 'none') {
          if (p.proxy_type || p.proxy_host) return false;
        } else if (filterConfig.proxy_type === 'http') {
          if (p.proxy_type !== 'http' && p.proxy_type !== 'https') return false;
        } else if (filterConfig.proxy_type === 'socks5') {
          if (p.proxy_type !== 'socks5') return false;
        }
      }

      if (filterConfig.tag && filterConfig.tag.trim() !== '') {
        const queryTag = filterConfig.tag.trim().toLowerCase();
        const pTags = (p.tags || '').toLowerCase();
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

  const renderExpandedRows = (profile: ProfileData) => {
    const sessions = contextsByProfile[profile.id] ?? [];
    const isSessionsLoading = loadingProfileSessions.has(profile.id);

    if (isSessionsLoading && sessions.length === 0) {
      return (
        <TableRow className="border-0 bg-slate-50/10 dark:bg-slate-900/5">
          <TableCell colSpan={7} className="border-0 py-4 text-center align-middle">
            <div className="flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
              <span>{t('list.loadingSessions', 'Đang tải các session...')}</span>
            </div>
          </TableCell>
        </TableRow>
      );
    }

    if (!isSessionsLoading && sessions.length === 0) {
      return (
        <TableRow className="border-0 bg-slate-50/10 dark:bg-slate-900/5">
          <TableCell colSpan={7} className="border-0 py-4 text-center align-middle">
            <span className="text-xs text-slate-400">
              {t('list.noActiveSessions', 'Không có session nào đang hoạt động')}
            </span>
          </TableCell>
        </TableRow>
      );
    }

    return (
      <>
        {sessions.map((context, index) => (
          <TableRow
            key={context.id}
            className="border-0 bg-slate-50/50 transition-colors hover:bg-slate-50/70 dark:bg-slate-900/30 dark:hover:bg-slate-800/50"
          >
            {/* 1. Select Column (checkbox) */}
            <TableCell className="w-[45px] max-w-[45px] shrink-0 border-0 py-1 align-middle" />

            {/* 2. Index Column (No.) */}
            <TableCell className="w-[45px] max-w-[45px] shrink-0 border-0 py-1 align-middle" />

            {/* 3. Status Column (Actions) — aligned with parent actions */}
            <TableCell className="w-[175px] max-w-[175px] min-w-[175px] shrink-0 border-0 py-1 align-middle">
              <div className="flex w-[175px] max-w-[175px] min-w-[175px] items-center">
                {/* Left optical spacer to mirror the 28px ⋮ button on the right */}
                <div className="w-7 shrink-0" />

                <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5 px-1">
                  {context.state === 'stopped' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-full text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                      onClick={() => startSession(context.id)}
                      disabled={sessionActionLoading.has(context.id)}
                      title={t('list.restartSession', 'Khởi động lại session')}
                    >
                      {sessionActionLoading.has(context.id) ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current" />
                      )}
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 rounded-full text-slate-400 hover:text-violet-600 dark:hover:text-violet-300"
                        disabled={context.state !== 'active'}
                        onClick={() => {
                          const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
                          const existingWin = openedSessionWindows.current[context.id];
                          if (existingWin && !existingWin.closed) {
                            existingWin.focus();

                            return;
                          }

                          const url = `/profile/session-view/${context.id}`;
                          let newWin: Window | null = null;
                          if (isMobile) {
                            newWin = window.open(url, '_blank');
                          } else {
                            const { width, height, left, top } = remoteViewerManager.getPopupDimensions(profile, {
                              slot: context.displaySlot,
                            });

                            newWin = window.open(
                              url,
                              `botzvn-session-${context.id}`,
                              `width=${width},height=${height},left=${left},top=${top}`,
                            );
                          }

                          if (newWin) {
                            openedSessionWindows.current[context.id] = newWin;
                          }
                        }}
                        title={t('list.openInteractive', 'Mở cửa sổ Interactive của session')}
                      >
                        <MonitorPlay className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        disabled={context.state !== 'active'}
                        onClick={() => handleCopyContextCdp(context)}
                        title={t('list.copyCdp', 'Copy CDP endpoint của session')}
                      >
                        {copiedContextId === context.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      {/* Stop — only for persistent active sessions */}
                      {context.storageMode === 'persistent' && context.state === 'active' && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 rounded-full text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                          onClick={() => stopSession(context.id)}
                          disabled={sessionActionLoading.has(context.id)}
                          title={t('list.stopSession', 'Dừng session')}
                        >
                          {sessionActionLoading.has(context.id) ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Square className="h-2.5 w-2.5 fill-rose-500 text-rose-500" />
                          )}
                        </Button>
                      )}
                    </>
                  )}
                </div>

                <div className="flex w-7 shrink-0 items-center justify-center">
                  <ContextActions
                    context={context}
                    onUpdated={refreshContexts}
                    onEdit={() => setSessionConfigTarget({ profile, context })}
                    onViewDetails={() => setDetailSessionTarget(context)}
                  />
                </div>
              </div>
            </TableCell>

            {/* 4. Name Column — aligned with parent profile name */}
            <TableCell colSpan={4} className="border-0 py-1.5 align-middle">
              <div className="flex items-center gap-4 py-1.5">
                {/* Tree branch connector to match the parent's expand chevron button area */}
                <div className="flex h-7 w-7 shrink-0 items-center justify-center font-mono text-sm leading-none text-slate-300 select-none dark:text-slate-600">
                  {index === sessions.length - 1 ? '└─' : '├─'}
                </div>

                {/* Clickable session info wrapper to open details dialog */}
                <div
                  className="group/session flex min-w-0 flex-1 cursor-pointer items-center gap-4 select-none"
                  onClick={() => setSessionConfigTarget({ profile, context })}
                  title={t('list.clickToEdit', 'Click để chỉnh sửa fingerprint & proxy của session')}
                >
                  {/* Wrapper to match the parent's 34px OS icon container */}
                  <div className="relative flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-xl bg-blue-100/40 transition-colors group-hover/session:border-blue-200 group-hover/session:bg-blue-100/50 dark:bg-blue-950/40 dark:group-hover/session:border-blue-800 dark:group-hover/session:bg-blue-900/30">
                    <AppWindow className="h-4 w-4 text-blue-500 group-hover/session:text-blue-600 dark:group-hover/session:text-blue-400" />
                    {context.nativeFingerprint && (
                      <div
                        className="absolute -right-1 -bottom-1 rounded-full border border-slate-100 bg-white p-[2px] shadow-sm dark:border-slate-800 dark:bg-slate-900"
                        title="Native Fingerprint Isolation Active"
                      >
                        <Shield className="h-[10px] w-[10px] fill-emerald-50 text-emerald-500" />
                      </div>
                    )}
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="group-hover/session:text-primary text-sm font-semibold text-slate-800 transition-colors dark:text-slate-200">
                        {context.id === profile.contextId
                          ? t('list.defaultSession', 'Session mặc định')
                          : `${t('list.sessionName', 'Session')} ${index + 1}`}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </>
    );
  };

  React.useEffect(() => {
    if (confirmDelete) {
      const timer = setTimeout(() => setConfirmDelete(false), 3000);
      return () => clearTimeout(timer);
    }
  }, [confirmDelete]);

  React.useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  React.useEffect(() => {
    expandedProfileIdsRef.current = expandedProfileIds;
  }, [expandedProfileIds]);

  React.useEffect(() => {
    if (expandedProfileIds.size === 0) return;

    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void refreshContexts();
    }

    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void refreshContexts();
      }
    }, 5000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshContexts();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [expandedProfileIds.size, refreshContexts]);

  return (
    <TooltipProvider delay={150}>
      <DataTable<ProfileData>
        data={filteredProfiles}
        columns={columns}
        getRowId={(row) => row.id}
        rowSelection={rowSelection}
        onRowSelectionChange={handleRowSelectionChange}
        isLoading={isLoading && profiles.length === 0}
        emptyContent={t('list.noProfiles')}
        footerLeft={footerLeft}
        onPageChange={handlePageChange}
        expandedRowIds={expandedProfileIds}
        renderExpandedRows={renderExpandedRows}
      />
      <ProfileViewerDialog profile={viewerProfile} onClose={() => setViewerProfile(null)} />
      <DockerGuideDialog open={dockerGuideOpen} onOpenChange={setDockerGuideOpen} />
      <ProfileLimitDialog open={showLimitDialog} limitType={limitType} onClose={() => setShowLimitDialog(false)} />
      <SessionIdentityDialog
        open={sessionConfigTarget !== null}
        profile={sessionConfigTarget?.profile ?? null}
        mode={sessionConfigTarget?.context ? 'rotate' : 'create'}
        onClose={() => setSessionConfigTarget(null)}
        onSave={handleSessionConfigSave}
      />
      <SessionDetailDialog
        open={detailSessionTarget !== null}
        context={detailSessionTarget}
        onClose={() => setDetailSessionTarget(null)}
      />
    </TooltipProvider>
  );
}
