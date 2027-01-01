import { useCallback, useEffect, useState } from 'react';

import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export type ModuleUpdatePhase =
  'applying' | 'checking' | 'downloading' | 'error' | 'extracting' | 'idle' | 'ready' | 'rolled_back' | 'verifying';

export interface ModuleUpdateStatus {
  activeVersion: string | null;
  available: {
    downloadUrl: string;
    id: string;
    isMandatory?: boolean;
    releaseNotes?: string;
    sizeBytes?: number;
    target: 'core' | 'sidecar';
    variant?: string;
    version: string;
  } | null;
  bytesDownloaded: number;
  bytesTotal: number;
  error: string | null;
  lastCheckedAt: string | null;
  manifestConfigured: boolean;
  phase: ModuleUpdatePhase;
  progress: number;
  releaseNotes: string | null;
  stagedVersion: string | null;
  target: 'core' | 'sidecar';
  variant: string;
}

const ACTIVE_PHASES = new Set<ModuleUpdatePhase>(['applying', 'checking', 'downloading', 'extracting', 'verifying']);


function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';

  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));

  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}


function formatPhaseLabel(phase: ModuleUpdatePhase): string {
  switch (phase) {
    case 'checking':
      return 'Checking for updates...';
    case 'downloading':
      return 'Downloading bundle...';
    case 'verifying':
      return 'Verifying checksum...';
    case 'extracting':
      return 'Preparing update...';
    case 'ready':
      return 'Ready to activate';
    case 'applying':
      return 'Activating update...';
    case 'rolled_back':
      return 'Rolled back safely';
    case 'error':
      return 'Update failed';
    default:
      return 'Up to date';
  }
}


export function UpdateStatusIndicator() {
  const [status, setStatus] = useState<ModuleUpdateStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/modules/update/status', { credentials: 'include' });
      if (res.status === 404 || res.status === 401) {
        setUnavailable(true);

        return;
      }

      if (!res.ok) return;

      const data = (await res.json()) as ModuleUpdateStatus;
      setStatus(data);
    } catch {
      // Quietly ignore transient network failures on background status polling.
    }
  }, []);

  const handleStart = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/modules/update/start', {
        credentials: 'include',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message || 'Failed to start download.');
      }

      setStatus((await res.json()) as ModuleUpdateStatus);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to start update.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/modules/update/cancel', {
        credentials: 'include',
        method: 'POST',
      });
      if (res.ok) {
        setStatus((await res.json()) as ModuleUpdateStatus);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/modules/update/activate', {
        credentials: 'include',
        method: 'POST',
      });

      const payload = (await res.json().catch(() => null)) as ModuleUpdateStatus | null;
      if (payload) setStatus(payload);

      if (!res.ok || payload?.phase === 'error' || payload?.phase === 'rolled_back') {
        toast.error(payload?.error || 'Failed to activate update.');

        return;
      }

      toast.success(`Updated ${payload?.variant ?? 'module'} to ${payload?.activeVersion ?? 'latest'}. Reloading...`);
      setOpen(false);

      window.setTimeout(() => {
        window.location.reload();
      }, 600);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to activate update.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (unavailable) return;

    void fetchStatus();
    const isBusyPhase = status ? ACTIVE_PHASES.has(status.phase) : false;
    const intervalMs = isBusyPhase ? 2000 : 60_000;

    const timer = window.setInterval(() => {
      void fetchStatus();
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [fetchStatus, status?.phase, unavailable]);

  if (unavailable || !status) return null;

  const hasAvailable = Boolean(status.available);
  const isDownloadingLike =
    status.phase === 'downloading' || status.phase === 'verifying' || status.phase === 'extracting';
  const isReady = status.phase === 'ready';
  const isApplying = status.phase === 'applying';
  const isError = status.phase === 'error' || status.phase === 'rolled_back';

  // Hide completely when there is nothing to show so the header stays quiet.
  if (status.phase === 'idle' && !hasAvailable) return null;
  if (status.phase === 'checking' && !hasAvailable) return null;

  const targetVersion = status.stagedVersion || status.available?.version || '';
  const targetLabel = status.target === 'core' ? `Core ${targetVersion}`.trim() : `Pro ${targetVersion}`.trim();

  const triggerLabel = isDownloadingLike
    ? status.phase === 'downloading'
      ? `${status.progress}%`
      : status.phase === 'verifying'
        ? 'Verifying'
        : 'Preparing'
    : isApplying
      ? 'Activating'
      : isReady
        ? 'Update ready'
        : isError
          ? status.phase === 'rolled_back'
            ? 'Rolled back'
            : 'Update issue'
          : targetLabel;

  const triggerTone = isReady
    ? 'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300'
    : isError
      ? 'bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300'
      : 'bg-slate-100/80 text-slate-700 hover:bg-slate-200/70 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800';

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        aria-label={`${targetLabel}: ${formatPhaseLabel(status.phase)}`}
        render={
          <button
            className={cn(
              'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 text-xs font-medium shadow-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-slate-300 dark:focus-visible:ring-slate-600',
              triggerTone,
            )}
            type="button"
          />
        }
      >
        {isDownloadingLike || isApplying ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
        ) : isReady ? (
          <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
        ) : isError ? (
          <AlertTriangle className="size-3.5 shrink-0" />
        ) : (
          <Download className="size-3.5 shrink-0" />
        )}
        <span className="leading-none whitespace-nowrap">{triggerLabel}</span>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-72 rounded-xl border-0 p-3.5 shadow-lg">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {targetLabel || status.variant}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {formatPhaseLabel(status.phase)}
              </div>
            </div>
            {isReady && <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />}
            {isError && <AlertTriangle className="size-4 shrink-0 text-amber-500" />}
          </div>

          {isDownloadingLike && (
            <div className="space-y-1.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-slate-700 transition-all duration-300 dark:bg-slate-300"
                  style={{ width: `${status.phase === 'downloading' ? status.progress : 100}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400">
                <span>
                  {status.bytesTotal > 0
                    ? `${formatBytes(status.bytesDownloaded)} / ${formatBytes(status.bytesTotal)}`
                    : formatBytes(status.bytesDownloaded)}
                </span>
                <span>{status.phase === 'downloading' ? `${status.progress}%` : formatPhaseLabel(status.phase)}</span>
              </div>
            </div>
          )}

          {status.activeVersion && targetVersion && status.activeVersion !== targetVersion && (
            <div className="rounded-lg bg-slate-100/70 px-2.5 py-1.5 font-mono text-[10.5px] text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
              {status.activeVersion} → {targetVersion}
            </div>
          )}

          {status.releaseNotes && (
            <p className="line-clamp-3 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
              {status.releaseNotes}
            </p>
          )}

          {status.error && (
            <div className="rounded-lg bg-amber-500/10 px-2.5 py-2 text-[11px] leading-snug text-amber-800 dark:text-amber-200">
              {status.error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-0.5">
            {isDownloadingLike && (
              <Button
                className="h-7 px-2.5 text-[11px]"
                disabled={busy}
                onClick={() => void handleCancel()}
                size="sm"
                type="button"
                variant="ghost"
              >
                <X className="mr-1 size-3" />
                Cancel
              </Button>
            )}

            {isReady && (
              <Button
                className="h-7 px-3 text-[11px] font-semibold"
                disabled={busy}
                onClick={() => void handleActivate()}
                size="sm"
                type="button"
              >
                {busy && <Loader2 className="mr-1 size-3 animate-spin" />}
                Activate now
              </Button>
            )}

            {!isDownloadingLike && !isReady && !isApplying && hasAvailable && (
              <Button
                className="h-7 px-3 text-[11px] font-semibold"
                disabled={busy}
                onClick={() => void handleStart()}
                size="sm"
                type="button"
              >
                {isError ? <RefreshCw className="mr-1 size-3" /> : <Download className="mr-1 size-3" />}
                {isError ? 'Retry' : 'Download'}
              </Button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
