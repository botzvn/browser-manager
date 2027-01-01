import * as React from 'react';

import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Download, Loader2 } from 'lucide-react';
import { Package, Power, PowerOff, RefreshCw, Trash2, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Dialog, DialogContent, DialogDescription } from '@/components/ui/dialog';

import { SettingsSection } from './SettingsSection';

import type { ModuleUpdatePhase, ModuleUpdateStatus } from '@/components/layout/UpdateStatusIndicator';

interface SidecarInfo {
  apiPrefixes: string[];
  capabilities: string[];
  coreApiVersion: string;
  enabledFeatures: string[];
  id: string;
  lastError: string | null;
  pid: number | null;
  restartCount: number;
  startedAt: string | null;
  status: string;
  uiEntry: string | null;
  variant: string;
  version: string;
}

interface InstalledModuleSummary {
  id?: string;
  variant: string;
  version: string;
}

interface SidecarRegistryResponse {
  active: SidecarInfo | null;
  installed?: InstalledModuleSummary | null;
  slot: 'single';
  status: string;
}

type ConfirmAction = 'deactivate' | 'uninstall' | null;
type BusyAction = 'activate' | 'activate-update' | 'cancel' | 'check' | 'deactivate' | 'install' | 'reload' | 'uninstall' | null;

const ACTIVE_UPDATE_PHASES = new Set<ModuleUpdatePhase>([
  'applying',
  'checking',
  'downloading',
  'extracting',
  'verifying',
]);

const DOWNLOADING_UPDATE_PHASES = new Set<ModuleUpdatePhase>(['downloading', 'extracting', 'verifying']);


function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';

  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));

  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}


function formatUpdatePhaseLabel(phase: ModuleUpdatePhase): string {
  switch (phase) {
    case 'checking':
      return 'Checking for available Pro module…';
    case 'downloading':
      return 'Downloading Pro module…';
    case 'verifying':
      return 'Verifying checksum…';
    case 'extracting':
      return 'Preparing Pro module…';
    case 'applying':
      return 'Activating Pro module…';
    case 'ready':
      return 'Ready to activate';
    case 'rolled_back':
      return 'Update rolled back safely';
    case 'error':
      return 'Update failed';
    default:
      return 'Up to date';
  }
}


function extractApiError(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const error = (payload as { error?: { message?: string } | string }).error;
  if (typeof error === 'string' && error.trim()) return error;
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message.trim()) {
    return error.message;
  }

  return fallback;
}


function resolveStatusTone(status: string): { dot: string; label: string; surface: string } {
  switch (status) {
    case 'ready':
      return {
        dot: 'bg-emerald-500',
        label: 'Active',
        surface: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      };
    case 'starting':
      return {
        dot: 'animate-pulse bg-amber-500',
        label: 'Starting',
        surface: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
      };
    case 'degraded':
    case 'error':
      return {
        dot: 'bg-rose-500',
        label: status === 'degraded' ? 'Degraded' : 'Error',
        surface: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        dot: 'bg-slate-400',
        label: 'Not active',
        surface: 'bg-slate-100/70 text-slate-600 dark:bg-slate-800/50 dark:text-slate-400',
      };
  }
}


export function ProSidecarSettings() {
  const [info, setInfo] = React.useState<SidecarRegistryResponse | null>(null);
  const [updateStatus, setUpdateStatus] = React.useState<ModuleUpdateStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [busyAction, setBusyAction] = React.useState<BusyAction>(null);
  const [confirmAction, setConfirmAction] = React.useState<ConfirmAction>(null);
  const checkedRef = React.useRef(false);
  const autoActivateRef = React.useRef(false);

  const active = info?.active ?? null;
  const installed = info?.installed ?? null;
  const tone = resolveStatusTone(active?.status ?? info?.status ?? 'idle');

  const updatePhase = updateStatus?.phase ?? 'idle';
  const hasStagedBundle = Boolean(updateStatus?.stagedVersion);
  const hasAvailable = Boolean(updateStatus?.available);
  const isUpdateBusy = ACTIVE_UPDATE_PHASES.has(updatePhase);
  const isDownloadingLike = DOWNLOADING_UPDATE_PHASES.has(updatePhase);
  const isUpdateReady = updatePhase === 'ready' && hasStagedBundle;
  const isUpdateError = updatePhase === 'error' || updatePhase === 'rolled_back';
  const targetVersion = updateStatus?.stagedVersion || updateStatus?.available?.version || '';
  const manifestConfigured = Boolean(updateStatus?.manifestConfigured);

  const checkForUpdates = React.useCallback(async (silent = false): Promise<ModuleUpdateStatus | null> => {
    try {
      const res = await fetch('/api/v1/modules/update/check', {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });

      const payload = (await res.json().catch(() => null)) as ModuleUpdateStatus | null;
      if (!res.ok) {
        if (!silent) {
          toast.error(extractApiError(payload, 'Failed to check for Pro module updates.'));
        }

        return null;
      }

      if (payload) {
        setUpdateStatus(payload);
      }

      return payload;
    } catch {
      if (!silent) {
        toast.error('Failed to check for Pro module updates.');
      }

      return null;
    }
  }, []);

  const fetchState = React.useCallback(
    async (options?: { autoCheck?: boolean }) => {
      try {
        const [modulesRes, updateRes] = await Promise.all([
          fetch('/api/v1/modules', { credentials: 'include' }),
          fetch('/api/v1/modules/update/status', { credentials: 'include' }).catch(() => null),
        ]);

        let nextInfo: SidecarRegistryResponse | null = null;
        if (modulesRes.ok) {
          nextInfo = (await modulesRes.json()) as SidecarRegistryResponse;
          setInfo(nextInfo);
        }

        if (updateRes?.ok) {
          const nextUpdate = (await updateRes.json()) as ModuleUpdateStatus;
          setUpdateStatus(nextUpdate);

          if (
            options?.autoCheck &&
            !checkedRef.current &&
            !nextInfo?.active &&
            !nextInfo?.installed &&
            nextUpdate.manifestConfigured &&
            nextUpdate.phase === 'idle' &&
            !nextUpdate.available
          ) {
            checkedRef.current = true;
            void checkForUpdates(true);
          }
        } else {
          setUpdateStatus(null);
        }
      } catch {
        toast.error('Failed to load Pro module status.');
      } finally {
        setLoading(false);
      }
    },
    [checkForUpdates],
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchState();
    if (manifestConfigured && !isDownloadingLike && updatePhase !== 'applying') {
      await checkForUpdates(true);
    }
    setRefreshing(false);
  };

  const handleCheck = async () => {
    setBusyAction('check');
    try {
      const next = await checkForUpdates(false);
      if (next && !next.available && !next.stagedVersion && next.phase === 'idle') {
        toast.info(active || installed ? 'Pro module is already up to date.' : 'No Pro module release was found.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleActivate = async () => {
    setBusyAction('activate');
    try {
      const res = await fetch('/api/v1/modules/activate', {
        credentials: 'include',
        method: 'POST',
      });

      const payload = (await res.json().catch(() => null)) as SidecarRegistryResponse | null;
      if (!res.ok) {
        throw new Error(extractApiError(payload, `HTTP ${res.status}`));
      }
      if (payload) {
        setInfo(payload);
      }
      toast.success('Pro module activated. Reloading…');

      window.setTimeout(() => {
        window.location.reload();
      }, 600);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to activate Pro module.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleActivateUpdate = React.useCallback(async () => {
    setBusyAction('activate-update');
    try {
      const res = await fetch('/api/v1/modules/update/activate', {
        credentials: 'include',
        method: 'POST',
      });

      const payload = (await res.json().catch(() => null)) as ModuleUpdateStatus | null;
      if (payload) {
        setUpdateStatus(payload);
      }

      if (!res.ok || payload?.phase === 'error' || payload?.phase === 'rolled_back') {
        throw new Error(payload?.error || extractApiError(payload, 'Failed to activate Pro module.'));
      }

      toast.success(`Pro module v${payload?.activeVersion ?? (targetVersion || 'latest')} activated. Reloading…`);

      window.setTimeout(() => {
        window.location.reload();
      }, 600);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to activate Pro module.');
    } finally {
      setBusyAction(null);
    }
  }, [targetVersion]);

  const handleInstall = async () => {
    autoActivateRef.current = !active && !installed;
    setBusyAction('install');
    try {
      const res = await fetch('/api/v1/modules/update/start', {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });

      const payload = (await res.json().catch(() => null)) as ModuleUpdateStatus | null;
      if (!res.ok) {
        autoActivateRef.current = false;
        throw new Error(extractApiError(payload, 'Failed to start Pro module download.'));
      }
      if (payload) {
        setUpdateStatus(payload);
      }
    } catch (error) {
      autoActivateRef.current = false;
      toast.error(error instanceof Error ? error.message : 'Failed to start Pro module download.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelDownload = async () => {
    autoActivateRef.current = false;
    setBusyAction('cancel');
    try {
      const res = await fetch('/api/v1/modules/update/cancel', {
        credentials: 'include',
        method: 'POST',
      });
      if (res.ok) {
        setUpdateStatus((await res.json()) as ModuleUpdateStatus);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleReload = async () => {
    setBusyAction('reload');
    try {
      const res = await fetch('/api/v1/modules/reload', {
        credentials: 'include',
        method: 'POST',
      });
      const payload = (await res.json().catch(() => null)) as SidecarRegistryResponse | null;
      if (!res.ok) {
        throw new Error(extractApiError(payload, `HTTP ${res.status}`));
      }
      if (payload) {
        setInfo(payload);
      }
      toast.success('Pro module reloaded.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to reload Pro module.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirm = async () => {
    if (!confirmAction) return;
    const removeBundle = confirmAction === 'uninstall';
    setBusyAction(confirmAction);

    try {
      const url = removeBundle ? '/api/v1/modules/active?removeBundle=true' : '/api/v1/modules/active';

      const res = await fetch(url, {
        credentials: 'include',
        method: 'DELETE',
      });

      const payload = (await res.json().catch(() => null)) as
        | (SidecarRegistryResponse & { removedVariantCount?: number })
        | null;

      if (!res.ok) {
        throw new Error(extractApiError(payload, `HTTP ${res.status}`));
      }

      if (payload) {
        setInfo(payload);
      }
      setConfirmAction(null);

      if (removeBundle) {
        const count = payload?.removedVariantCount ?? 0;

        toast.success(
          count > 0
            ? `Pro module uninstalled (${count} downloaded package${count === 1 ? '' : 's'} removed). Reloading…`
            : 'Pro module uninstalled. Reloading…',
        );
      } else {
        toast.success('Pro module deactivated. Reloading…');
      }

      window.setTimeout(() => {
        window.location.reload();
      }, 600);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : removeBundle
            ? 'Failed to uninstall Pro module.'
            : 'Failed to deactivate Pro module.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  React.useEffect(() => {
    void fetchState({ autoCheck: true });
  }, [fetchState]);

  React.useEffect(() => {
    if (!isUpdateBusy) return;

    const timer = window.setInterval(() => {
      void fetchState();
    }, 1500);

    return () => window.clearInterval(timer);
  }, [fetchState, isUpdateBusy]);

  React.useEffect(() => {
    if (isUpdateReady && autoActivateRef.current && busyAction === null) {
      autoActivateRef.current = false;
      void handleActivateUpdate();
    }
  }, [busyAction, handleActivateUpdate, isUpdateReady]);

  const showUpdateStrip = Boolean(
    updateStatus && (isDownloadingLike || isUpdateReady || hasAvailable || updatePhase === 'applying' || isUpdateError),
  );

  const renderUpdateProgress = () => {
    if (!updateStatus) return null;

    return (
      <div className="mx-auto w-full max-w-sm space-y-2 pt-1 text-left">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div
            className="h-full rounded-full bg-slate-700 transition-all duration-300 dark:bg-slate-300"
            style={{ width: `${updateStatus.phase === 'downloading' ? updateStatus.progress : 100}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            {updateStatus.bytesTotal > 0
              ? `${formatBytes(updateStatus.bytesDownloaded)} / ${formatBytes(updateStatus.bytesTotal)}`
              : formatBytes(updateStatus.bytesDownloaded)}
          </span>
          <span>
            {updateStatus.phase === 'downloading' ? `${updateStatus.progress}%` : formatUpdatePhaseLabel(updateStatus.phase)}
          </span>
        </div>
      </div>
    );
  };

  return (
    <SettingsSection
      description="Manage the installed Pro module running alongside Core."
      icon={<Package className="h-4 w-4" />}
      id="pro-sidecar"
      title="Pro Module"
    >
      <div className="px-6">
        <div className={`flex items-center gap-2.5 rounded-xl border-0 px-4 py-3 text-sm shadow-none ${tone.surface}`}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${tone.dot}`} />
          <span className="min-w-0 flex-1">
            {loading
              ? 'Checking Pro module status…'
              : active
                ? `${active.variant} v${active.version} — ${tone.label}`
                : installed
                  ? `${installed.variant} v${installed.version} — Deactivated`
                  : 'No Pro module is currently active'}
          </span>
          <Button
            className="h-6 w-6 shrink-0 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            disabled={refreshing || loading}
            onClick={() => void handleRefresh()}
            size="icon"
            title="Refresh status"
            type="button"
            variant="ghost"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {active ? (
        <div className="space-y-4 px-6">
          <div className="grid grid-cols-2 gap-4 rounded-xl border-0 bg-slate-100/60 p-4 shadow-none sm:grid-cols-4 dark:bg-slate-800/40">
            <div className="space-y-0.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Variant</div>
              <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">{active.variant}</div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Version</div>
              <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">{active.version}</div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Process</div>
              <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">
                {active.pid ? `PID ${active.pid}` : 'Stopped'}
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Restarts</div>
              <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">
                {active.restartCount}
              </div>
            </div>
          </div>

          {active.lastError && (
            <div className="rounded-xl border-0 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 shadow-none dark:text-rose-300">
              {active.lastError}
            </div>
          )}

          {showUpdateStrip && updateStatus && (
            <div
              className={`space-y-2.5 rounded-xl border-0 px-4 py-3 shadow-none ${
                isUpdateReady
                  ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : isUpdateError
                    ? 'bg-amber-500/10 text-amber-800 dark:text-amber-200'
                    : 'bg-slate-100/70 text-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    {isUpdateReady ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : isUpdateError ? (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : isDownloadingLike || updatePhase === 'applying' ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      {isUpdateReady
                        ? `Update v${targetVersion} ready to activate`
                        : isDownloadingLike || updatePhase === 'applying'
                          ? formatUpdatePhaseLabel(updatePhase)
                          : isUpdateError
                            ? formatUpdatePhaseLabel(updatePhase)
                            : `Update v${targetVersion} available`}
                    </span>
                  </div>
                  {updateStatus.error && <p className="text-[11px] opacity-90">{updateStatus.error}</p>}
                  {!updateStatus.error && updateStatus.releaseNotes && !isDownloadingLike && (
                    <p className="line-clamp-2 text-[11px] opacity-80">{updateStatus.releaseNotes}</p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {isDownloadingLike && (
                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleCancelDownload()}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      <X className="mr-1 h-3.5 w-3.5" />
                      Cancel
                    </Button>
                  )}
                  {isUpdateReady && (
                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleActivateUpdate()}
                      size="sm"
                      type="button"
                    >
                      {busyAction === 'activate-update' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                      Activate v{targetVersion}
                    </Button>
                  )}
                  {!isDownloadingLike && !isUpdateReady && updatePhase !== 'applying' && hasAvailable && (
                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleInstall()}
                      size="sm"
                      type="button"
                    >
                      {busyAction === 'install' ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : isUpdateError ? (
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      ) : (
                        <Download className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {isUpdateError ? 'Retry' : 'Download update'}
                    </Button>
                  )}
                </div>
              </div>

              {isDownloadingLike && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                    <div
                      className="h-full rounded-full bg-slate-700 transition-all duration-300 dark:bg-slate-300"
                      style={{ width: `${updateStatus.phase === 'downloading' ? updateStatus.progress : 100}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] opacity-80">
                    <span>
                      {updateStatus.bytesTotal > 0
                        ? `${formatBytes(updateStatus.bytesDownloaded)} / ${formatBytes(updateStatus.bytesTotal)}`
                        : formatBytes(updateStatus.bytesDownloaded)}
                    </span>
                    <span>
                      {updateStatus.phase === 'downloading'
                        ? `${updateStatus.progress}%`
                        : formatUpdatePhaseLabel(updateStatus.phase)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {active.enabledFeatures.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Enabled features</div>
              <div className="flex flex-wrap gap-1.5">
                {active.enabledFeatures.map((feature) => (
                  <span
                    className="rounded-md border-0 bg-slate-100/80 px-2 py-0.5 font-mono text-[11px] text-slate-600 shadow-none dark:bg-slate-800/70 dark:text-slate-300"
                    key={feature}
                  >
                    {feature}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              disabled={busyAction !== null}
              onClick={() => void handleReload()}
              size="sm"
              type="button"
              variant="ghost"
            >
              {busyAction === 'reload' ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              )}
              Reload
            </Button>

            <Button
              disabled={busyAction !== null}
              onClick={() => setConfirmAction('deactivate')}
              size="sm"
              type="button"
              variant="ghost"
            >
              <PowerOff className="mr-1.5 h-3.5 w-3.5" />
              Deactivate
            </Button>

            <Button
              className="text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
              disabled={busyAction !== null}
              onClick={() => setConfirmAction('uninstall')}
              size="sm"
              type="button"
              variant="ghost"
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              Uninstall
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 px-6">
          <div className="space-y-3 rounded-2xl border-0 bg-slate-100/70 px-4 py-8 text-center shadow-none dark:bg-slate-800/40">
            {isDownloadingLike || updatePhase === 'checking' || updatePhase === 'applying' ? (
              <Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400 dark:text-slate-500" />
            ) : isUpdateReady ? (
              <CheckCircle2 className="mx-auto h-6 w-6 text-emerald-500" />
            ) : (
              <Package className="mx-auto h-6 w-6 text-slate-300 dark:text-slate-600" />
            )}

            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {installed
                  ? 'Pro module is deactivated'
                  : isUpdateReady
                    ? `${updateStatus?.variant ?? 'Pro module'} v${targetVersion} is ready to install`
                    : isDownloadingLike || updatePhase === 'checking' || updatePhase === 'applying'
                      ? formatUpdatePhaseLabel(updatePhase)
                      : hasAvailable
                        ? `${updateStatus?.variant ?? 'Pro module'} v${targetVersion} available`
                        : 'No active Pro module'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {installed
                  ? `${installed.variant} v${installed.version} is installed and ready to be enabled again.`
                  : isUpdateReady
                    ? 'The package is downloaded and verified. Activate it to enable Pro features.'
                    : hasAvailable
                      ? updateStatus?.available?.sizeBytes
                        ? `${formatBytes(updateStatus.available.sizeBytes)} package ready to download and install.`
                        : 'Download and install the Pro module to enable Pro features.'
                      : 'Core is running in standalone mode without an active Pro module.'}
              </p>
            </div>

            {!installed && isDownloadingLike && renderUpdateProgress()}

            {!installed && isUpdateError && updateStatus?.error && (
              <div className="mx-auto max-w-md rounded-xl border-0 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 shadow-none dark:text-amber-200">
                {updateStatus.error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {installed ? (
                <>
                  <Button
                    disabled={busyAction !== null}
                    onClick={() => void handleActivate()}
                    size="sm"
                    type="button"
                  >
                    {busyAction === 'activate' ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Power className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Activate
                  </Button>
                  <Button
                    className="text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmAction('uninstall')}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Uninstall
                  </Button>
                </>
              ) : isUpdateReady ? (
                <>
                  <Button
                    disabled={busyAction !== null}
                    onClick={() => void handleActivateUpdate()}
                    size="sm"
                    type="button"
                  >
                    {busyAction === 'activate-update' ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Power className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Install &amp; Activate
                  </Button>
                  <Button
                    className="text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmAction('uninstall')}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Remove pending update ({targetVersion})
                  </Button>
                </>
              ) : isDownloadingLike ? (
                <Button
                  disabled={busyAction !== null}
                  onClick={() => void handleCancelDownload()}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <X className="mr-1.5 h-3.5 w-3.5" />
                  Cancel
                </Button>
              ) : hasAvailable ? (
                <Button
                  disabled={busyAction !== null || updatePhase === 'applying'}
                  onClick={() => void handleInstall()}
                  size="sm"
                  type="button"
                >
                  {busyAction === 'install' ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : isUpdateError ? (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  ) : (
                    <Download className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {isUpdateError ? 'Retry Install' : 'Install Pro Module'}
                </Button>
              ) : manifestConfigured && updatePhase !== 'checking' && updatePhase !== 'applying' ? (
                <Button
                  disabled={busyAction !== null}
                  onClick={() => void handleCheck()}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {busyAction === 'check' ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {isUpdateError ? 'Retry check' : 'Check for updates'}
                </Button>
              ) : null}
            </div>
          </div>

          {installed && showUpdateStrip && updateStatus && (
            <div
              className={`space-y-2.5 rounded-xl border-0 px-4 py-3 shadow-none ${
                isUpdateReady
                  ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : isUpdateError
                    ? 'bg-amber-500/10 text-amber-800 dark:text-amber-200'
                    : 'bg-slate-100/70 text-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium">
                  {isUpdateReady
                    ? `Newer version v${targetVersion} is ready to activate`
                    : isDownloadingLike || updatePhase === 'applying'
                      ? formatUpdatePhaseLabel(updatePhase)
                      : isUpdateError
                        ? updateStatus.error || formatUpdatePhaseLabel(updatePhase)
                        : `Newer version v${targetVersion} available`}
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  {isDownloadingLike && (
                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleCancelDownload()}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      <X className="mr-1 h-3.5 w-3.5" />
                      Cancel
                    </Button>
                  )}
                  {isUpdateReady && (
                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleActivateUpdate()}
                      size="sm"
                      type="button"
                    >
                      {busyAction === 'activate-update' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                      Activate v{targetVersion}
                    </Button>
                  )}
                  {!isDownloadingLike && !isUpdateReady && updatePhase !== 'applying' && hasAvailable && (
                    <Button
                      disabled={busyAction !== null}
                      onClick={() => void handleInstall()}
                      size="sm"
                      type="button"
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                      {isUpdateError ? 'Retry' : 'Download update'}
                    </Button>
                  )}
                </div>
              </div>
              {isDownloadingLike && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                  <div
                    className="h-full rounded-full bg-slate-700 transition-all duration-300 dark:bg-slate-300"
                    style={{ width: `${updateStatus.phase === 'downloading' ? updateStatus.progress : 100}%` }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <Dialog onOpenChange={(open) => !open && busyAction === null && setConfirmAction(null)} open={confirmAction !== null}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>
              {confirmAction === 'uninstall' ? 'Uninstall Pro module?' : 'Deactivate Pro module?'}
            </DialogTitle>
            <DialogDescription>
              {confirmAction === 'uninstall'
                ? 'This stops the running Pro module and deletes its downloaded package files. Your saved data is preserved.'
                : 'This stops the running Pro module so Core runs in standalone mode. Downloaded package files remain on disk.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              disabled={busyAction !== null}
              onClick={() => setConfirmAction(null)}
              type="button"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button
              className={
                confirmAction === 'uninstall'
                  ? 'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500'
                  : undefined
              }
              disabled={busyAction !== null}
              onClick={() => void handleConfirm()}
              type="button"
            >
              {busyAction !== null && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {confirmAction === 'uninstall' ? 'Uninstall' : 'Deactivate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
