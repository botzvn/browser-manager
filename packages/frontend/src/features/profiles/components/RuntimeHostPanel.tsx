import * as React from "react";

import { ChevronDown, ChevronRight, Loader2, Plus, Server, Shield, ShieldOff, StopCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { handleApiError } from "@/lib/error-handler";

import { ContextActions } from "./ContextActions";
import { RuntimeContextStatusBadge } from "./RuntimeContextStatusBadge";
import { createRuntimeContext, listRuntimeContexts, listRuntimeHosts, stopRuntimeHost } from "../runtime.api";

import type { RuntimeContext, RuntimeHost } from "../runtime.api";

interface Props {
  profileId: string;
  /** Call when any mutation happens so the parent can reload profile status. */
  onMutated?: () => void;
}


/**
 * Collapsible panel showing RuntimeHosts and their contexts for a profile.
 *
 * Rendered inline under a running profile row in the profiles list.
 * Only shown when at least one RuntimeHost exists for the profile.
 */
export function RuntimeHostPanel({ onMutated, profileId }: Props) {
  const [open, setOpen] = React.useState(false);
  const [hosts, setHosts] = React.useState<RuntimeHost[]>([]);
  const [contexts, setContexts] = React.useState<Record<string, RuntimeContext[]>>({});
  const [loadingHosts, setLoadingHosts] = React.useState(false);
  const [creatingContext, setCreatingContext] = React.useState<string | null>(null);
  const [stoppingHost, setStoppingHost] = React.useState<string | null>(null);

  const profileHosts = hosts.filter((h) => h.profileId === profileId);

  const refresh = React.useCallback(async () => {
    try {
      const all = await listRuntimeHosts();
      setHosts(all);
      const filtered = all.filter((h) => h.profileId === profileId);
      const ctxMap: Record<string, RuntimeContext[]> = {};
      await Promise.all(
        filtered.map(async (h) => {
          try {
            ctxMap[h.id] = await listRuntimeContexts(h.id);
          } catch {
            ctxMap[h.id] = [];
          }
        }),
      );
      setContexts(ctxMap);
    } catch {
      // silently ignore — host manager may not be initialized yet
    }
  }, [profileId]);

  React.useEffect(() => {
    setLoadingHosts(true);
    refresh().finally(() => setLoadingHosts(false));
  }, [refresh]);

  // Poll lightly while panel is open to catch state transitions
  React.useEffect(() => {
    if (!open) return;
    const interval = setInterval(refresh, 4000);
    return () => clearInterval(interval);
  }, [open, refresh]);

  if (loadingHosts || profileHosts.length === 0) return null;

  const totalActive = profileHosts.reduce((s, h) => s + h.activeContextCount, 0);

  const hasNative = Object.values(contexts)
    .flat()
    .some((c) => c.nativeFingerprint && c.state === "active");

  async function handleCreateContext(hostId: string) {
    setCreatingContext(hostId);
    try {
      await createRuntimeContext(hostId, { storageMode: "persistent" });
      await refresh();
      onMutated?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setCreatingContext(null);
    }
  }

  async function handleStopHost(hostId: string) {
    setStoppingHost(hostId);
    try {
      await stopRuntimeHost(hostId);
      await refresh();
      onMutated?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setStoppingHost(null);
    }
  }

  return (
    <div className="border-t border-slate-100 bg-slate-50/50 dark:border-slate-700/50 dark:bg-slate-900/30">
      {/* Header toggle */}
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-xs text-slate-500 transition-colors hover:text-slate-700 dark:hover:text-slate-300"
        onClick={() => setOpen((o) => !o)}
        id={`runtime-hosts-toggle-${profileId}`}
        aria-expanded={open}
      >
        {open ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
        <Server className="h-3 w-3 shrink-0" />
        <span className="font-medium">
          Runtime Hosts ({profileHosts.length}) · {totalActive} active contexts
        </span>
        {/* Native fingerprint indicator in collapsed header */}
        {hasNative && (
          <span
            className="ml-1 inline-flex items-center gap-0.5 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400"
            title="Native fingerprint isolation active"
          >
            <Shield className="h-2.5 w-2.5" />
            Native FP
          </span>
        )}
      </button>

      {open && (
        <div className="space-y-2 px-4 pt-1 pb-3">
          {profileHosts.map((host) => {
            const hostContexts = contexts[host.id] ?? [];
            const activeCtxs = hostContexts.filter((c) => c.state === "active" || c.state === "draining");
            const hostNative = hostContexts.some((c) => c.nativeFingerprint && c.state === "active");

            return (
              <div key={host.id} className="rounded-md border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                {/* Host header */}
                <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-700/50">
                  {/* Status dot */}
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${host.status === "ready" ? "bg-emerald-400" : host.status === "stopped" ? "bg-slate-400" : "animate-pulse bg-amber-400"}`}
                    title={`Host status: ${host.status}`}
                  />

                  {/* Host identity */}
                  <span className="flex-1 truncate font-mono text-xs text-slate-500">
                    {host.id.slice(0, 8)}
                    <span className="text-slate-300 dark:text-slate-600"> · </span>
                    CDP :{host.cdpPort}
                    <span className="text-slate-300 dark:text-slate-600"> · </span>
                    {host.display}
                    {activeCtxs.length > 0 && (
                      <span className="ml-1.5 text-slate-400">
                        {activeCtxs.length} ctx{activeCtxs.length > 1 ? "s" : ""}
                      </span>
                    )}
                  </span>

                  {/* Native fingerprint host badge */}
                  {hostNative ? (
                    <span className="shrink-0 text-[10px] text-emerald-500 dark:text-emerald-400" title="Native fingerprint isolation active on this host">
                      <Shield className="h-3 w-3" />
                    </span>
                  ) : (
                    <span className="shrink-0 text-[10px] text-slate-300 dark:text-slate-700" title="No native fingerprint isolation">
                      <ShieldOff className="h-3 w-3" />
                    </span>
                  )}

                  {/* Host family key */}
                  <span className="max-w-[120px] shrink-0 truncate text-[10px] text-slate-400" title={host.hostFamilyKey}>
                    {host.hostFamilyKey}
                  </span>

                  {/* Create context */}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-5 w-5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-300"
                    title="Create new context in this host"
                    disabled={creatingContext === host.id || host.status !== "ready"}
                    onClick={() => handleCreateContext(host.id)}
                    id={`create-ctx-${host.id}`}
                  >
                    {creatingContext === host.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                  </Button>

                  {/* Stop host */}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-5 w-5 text-slate-400 hover:text-red-500"
                    title="Stop this host (disposes all contexts)"
                    disabled={stoppingHost === host.id}
                    onClick={() => handleStopHost(host.id)}
                    id={`stop-host-${host.id}`}
                  >
                    {stoppingHost === host.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <StopCircle className="h-3 w-3" />}
                  </Button>
                </div>

                {/* Contexts */}
                {hostContexts.length === 0 ? (
                  <div className="px-3 py-2 text-[11px] text-slate-400">No contexts</div>
                ) : (
                  <div className="divide-y divide-slate-50 dark:divide-slate-800">
                    {hostContexts.map((ctx) => (
                      <div key={ctx.id} className="flex items-center gap-2 px-3 py-1.5" id={`runtime-ctx-${ctx.id}`}>
                        <RuntimeContextStatusBadge state={ctx.state} nativeFingerprint={ctx.nativeFingerprint} className="min-w-[80px] shrink-0" />

                        {/* Context ID / browser context ID */}
                        <span className="flex-1 truncate font-mono text-[10px] text-slate-400">{ctx.browserContextId ? ctx.browserContextId.slice(0, 12) + "…" : ctx.id.slice(0, 8)}</span>

                        {/* Storage mode badge */}
                        <span className="shrink-0 rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-medium text-emerald-600 dark:bg-emerald-900/20" title={`Storage mode: ${ctx.storageMode}`}>
                          persistent
                        </span>

                        {/* Fingerprint digest */}
                        {ctx.fingerprintDigest && (
                          <span className="shrink-0 font-mono text-[10px] text-slate-400" title={`Fingerprint digest: ${ctx.fingerprintDigest}`}>
                            fp:{ctx.fingerprintDigest.slice(0, 8)}
                          </span>
                        )}

                        {/* Proxy digest */}
                        {ctx.proxyDigest && (
                          <span className="shrink-0 font-mono text-[10px] text-amber-400" title={`Proxy digest: ${ctx.proxyDigest}`}>
                            px:{ctx.proxyDigest.slice(0, 8)}
                          </span>
                        )}

                        <ContextActions
                          context={ctx}
                          onUpdated={async () => {
                            await refresh();
                            onMutated?.();
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
