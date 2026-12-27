import * as React from 'react';

import { AlertTriangle, Check, CheckCircle2, Copy, Layers } from 'lucide-react';
import { Loader2, RefreshCw, Server, Shield, ShieldOff, XCircle } from 'lucide-react';

import { registry } from '@/lib/registry';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useUIStore } from '@/store/useUIStore';
import { handleApiError } from '@/lib/error-handler';

import { SettingsSection } from './SettingsSection';
import { configureSettings, fetchSetupStatus } from '../../setup/api';
import { ContextActions } from '../../profiles/components/ContextActions';
import { RuntimeContextStatusBadge } from '../../profiles/components/RuntimeContextStatusBadge';
import { getPoolSnapshot, listRuntimeContexts, listRuntimeHosts, stopRuntimeHost } from '../../profiles/runtime.api';

import type { PoolSnapshot, RuntimeContext, RuntimeHost } from '../../profiles/runtime.api';

// ─── How-to guide steps ────────────────────────────────────────────────────────

const GUIDE_STEPS = [
  {
    step: '1',
    title: 'Chọn Runtime Mode cho profile',
    description: (
      <>
        Mặc định hệ thống sử dụng <strong>⚙️ Trình duyệt riêng (Dedicated Process)</strong>. Bạn có thể đổi cách chạy
        mặc định ở trên hoặc chọn theo từng profile trong <strong>Profile Editor → Nâng cao → Cách chạy</strong>.
      </>
    ),
    code: null,
  },
  {
    code: null,
    description:
      'Vào trang Profiles → bấm nút Start. Server tự chọn RuntimeHost phù hợp và tạo native BrowserContext. Không cần set ENV.',
    step: '2',
    title: 'Start profile bình thường',
  },
  {
    code: null,
    description:
      'Profile đang chạy sẽ có badge NativeFP màu xanh lá. Nhấn vào "Runtime Hosts" để xem chi tiết host và context.',
    step: '3',
    title: 'Xem badge 🛡️ NativeFP',
  },
  {
    code: null,
    description:
      'Trong panel Runtime Hosts → bấm nút ↻ (Rotate) trên context đang active để đổi fingerprint mà không cần tắt/mở browser.',
    step: '4',
    title: 'Rotate identity (không restart browser)',
  },
  {
    code: null,
    description:
      "Nếu một profile cần process riêng (debug, yêu cầu đặc biệt), chỉnh Runtime Mode về 'Dedicated Process' trong Profile Editor. Không ảnh hưởng profile khác.",
    step: '5',
    title: 'Fallback về Dedicated Process',
  },
];


// ─── Pool snapshot panel ───────────────────────────────────────────────────────

function PoolSnapshotCard({ snapshot }: { snapshot: PoolSnapshot }) {
  if (!snapshot.enabled) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/50">
        <ShieldOff className="h-4 w-4 text-slate-400" />
        <span className="text-sm text-slate-500">
          Native session scheduler is unavailable. This does not change the Runtime Mode configured on each profile.
        </span>
      </div>
    );
  }

  const families = Object.entries(snapshot.byFamily ?? {});

  return (
    <div className="space-y-3">
      {/* Totals */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: 'Total Hosts', value: snapshot.totalHosts ?? 0, color: 'text-slate-700 dark:text-slate-200' },
          {
            color:
              (snapshot.saturatedHosts ?? 0) > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-700 dark:text-slate-200',
            label: 'Saturated',
            value: snapshot.saturatedHosts ?? 0,
          },
          { label: 'Prewarm ✈', value: snapshot.prewarmInFlight ?? 0, color: 'text-slate-700 dark:text-slate-200' },
        ].map(({ color, label, value }) => (
          <div
            key={label}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center dark:border-slate-700 dark:bg-slate-800/50"
          >
            <div className={`text-lg font-bold ${color}`}>{value}</div>
            <div className="text-[10px] text-slate-500">{label}</div>
          </div>
        ))}
      </div>

      {/* By family */}
      {families.length > 0 && (
        <div className="space-y-1.5">
          {families.map(([family, stats]) => (
            <div
              key={family}
              className="rounded-lg border border-slate-100 bg-white px-3 py-2.5 dark:border-slate-700/50 dark:bg-slate-900/50"
            >
              <div className="mb-1.5 flex items-center gap-1.5">
                <Server className="h-3 w-3 text-slate-400" />
                <span className="font-mono text-xs font-medium text-slate-600 dark:text-slate-300">{family}</span>
              </div>
              <div className="grid grid-cols-4 gap-2 text-center">
                {[
                  { label: 'Ready', value: stats.ready, color: 'text-emerald-600 dark:text-emerald-400' },
                  { label: 'Draining', value: stats.draining, color: 'text-amber-600 dark:text-amber-400' },
                  {
                    color: stats.saturated > 0 ? 'text-red-500' : 'text-slate-400',
                    label: 'Saturated',
                    value: stats.saturated,
                  },
                  { label: 'Contexts', value: stats.totalContexts, color: 'text-blue-600 dark:text-blue-400' },
                ].map(({ color, label, value }) => (
                  <div key={label}>
                    <div className={`text-sm font-semibold ${color}`}>{value}</div>
                    <div className="text-[9px] text-slate-400">{label}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


// ─── Host list panel ──────────────────────────────────────────────────────────

function HostListPanel() {
  const [hosts, setHosts] = React.useState<RuntimeHost[]>([]);

  const [contexts, setContexts] = React.useState<Record<string, RuntimeContext[]>>({});

  const [loading, setLoading] = React.useState(false);

  const [stoppingHost, setStoppingHost] = React.useState<string | null>(null);

  const [copied, setCopied] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    try {
      const all = await listRuntimeHosts();
      setHosts(all);
      const ctxMap: Record<string, RuntimeContext[]> = {};
      await Promise.all(
        all.map(async (h) => {
          try {
            ctxMap[h.id] = await listRuntimeContexts(h.id);
          } catch {
            ctxMap[h.id] = [];
          }
        }),
      );
      setContexts(ctxMap);
    } catch {
      /* may not be initialized */
    }
  }, []);

  async function handleStop(hostId: string) {
    setStoppingHost(hostId);
    try {
      await stopRuntimeHost(hostId);
      await refresh();
    } catch (err) {
      handleApiError(err);
    } finally {
      setStoppingHost(null);
    }
  }

  function copyEndpoint(contextId: string) {
    const url = `${window.location.origin}/api/v1/runtime-contexts/${contextId}/cdp`;

    navigator.clipboard.writeText(url).then(() => {
      setCopied(contextId);
      setTimeout(() => setCopied(null), 2000);
    });
  }

  React.useEffect(() => {
    setLoading(true);
    refresh().finally(() => setLoading(false));
    const interval = setInterval(refresh, 5000);
    return () => clearInterval(interval);
  }, [refresh]);

  if (loading)

    return (
      <div className="flex items-center gap-2 py-4 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading hosts…
      </div>
    );

  if (hosts.length === 0)

    return (
      <div className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center dark:border-slate-700">
        <Server className="mx-auto mb-2 h-6 w-6 text-slate-300" />
        <p className="text-sm text-slate-400">No active Runtime Hosts</p>
        <p className="mt-1 text-xs text-slate-400">Host sẽ tự tạo khi bạn chạy một profile dùng Chia sẻ trình duyệt.</p>
      </div>
    );

  return (
    <div className="space-y-3">
      {hosts.map((host) => {
        const ctxs = contexts[host.id] ?? [];
        const hasNative = ctxs.some((c) => c.nativeFingerprint && c.state === 'active');

        return (
          <div
            key={host.id}
            className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
          >
            {/* Host header */}
            <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50/50 px-4 py-2.5 dark:border-slate-700/50 dark:bg-slate-800/30">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${host.status === 'ready' ? 'bg-emerald-400' : host.status === 'stopped' ? 'bg-slate-400' : 'animate-pulse bg-amber-400'}`}
                title={`Status: ${host.status}`}
              />

              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {host.id.slice(0, 12)}
                </span>
                <span className="text-xs text-slate-400">CDP :{host.cdpPort}</span>
                <span className="text-xs text-slate-400">{host.display}</span>
                <span className="rounded bg-slate-100 px-1 text-[10px] font-medium text-slate-500 dark:bg-slate-800">
                  {host.hostFamilyKey}
                </span>
              </div>

              {hasNative && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                  <Shield className="h-2.5 w-2.5" /> NativeFP
                </span>
              )}

              <span className="shrink-0 text-xs text-slate-400">{host.activeContextCount} ctx</span>

              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0 text-slate-400 hover:text-red-500"
                disabled={stoppingHost === host.id}
                onClick={() => handleStop(host.id)}
                title="Stop host (disposes all contexts)"
              >
                {stoppingHost === host.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <XCircle className="h-3.5 w-3.5" />
                )}
              </Button>

              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0 text-slate-400 hover:text-slate-700"
                onClick={refresh}
                title="Refresh"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>

            {/* Contexts */}
            {ctxs.length === 0 ? (
              <div className="px-4 py-3 text-xs text-slate-400">No contexts</div>
            ) : (
              <div className="divide-y divide-slate-50 dark:divide-slate-800">
                {ctxs.map((ctx) => (
                  <div key={ctx.id} className="flex items-center gap-2 px-4 py-2">
                    <RuntimeContextStatusBadge
                      state={ctx.state}
                      nativeFingerprint={ctx.nativeFingerprint}
                      className="w-[90px] shrink-0"
                    />

                    <span
                      className="flex-1 truncate font-mono text-[11px] text-slate-400"
                      title={ctx.browserContextId ?? ctx.id}
                    >
                      {ctx.browserContextId ? ctx.browserContextId.slice(0, 16) + '…' : ctx.id.slice(0, 12)}
                    </span>

                    {ctx.fingerprintDigest && (
                      <span className="font-mono text-[10px] text-slate-400" title={`fp: ${ctx.fingerprintDigest}`}>
                        fp:{ctx.fingerprintDigest.slice(0, 8)}
                      </span>
                    )}

                    {ctx.proxyDigest && (
                      <span className="font-mono text-[10px] text-amber-400" title={`proxy: ${ctx.proxyDigest}`}>
                        px:{ctx.proxyDigest.slice(0, 8)}
                      </span>
                    )}

                    {/* Copy CDP endpoint button */}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 shrink-0 text-slate-400 hover:text-slate-700"
                      title="Copy CDP endpoint for this context"
                      onClick={() => copyEndpoint(ctx.id)}
                    >
                      {copied === ctx.id ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </Button>

                    <ContextActions context={ctx} onUpdated={refresh} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}


// ─── Code snippet with copy ───────────────────────────────────────────────────

function CodeSnippet({ code }: { code: string }) {
  const [copied, setCopied] = React.useState(false);

  return (
    <div className="group relative mt-1.5 flex items-center gap-2 rounded-md bg-slate-900 px-3 py-2 dark:bg-slate-950">
      <code className="flex-1 font-mono text-xs text-emerald-400">{code}</code>
      <button
        className="shrink-0 text-slate-500 opacity-0 transition-opacity group-hover:opacity-100 hover:text-slate-300"
        title="Copy"
        onClick={() => {
          navigator.clipboard.writeText(code);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}


// ─── Main component ───────────────────────────────────────────────────────────

export function NativeRuntimeSettings() {
  const experimentalMode = useUIStore((s) => s.experimentalMode);
  const setExperimentalMode = useUIStore((s) => s.setExperimentalMode);

  const [snapshot, setSnapshot] = React.useState<PoolSnapshot | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [defaultRuntimeMode, setDefaultRuntimeMode] = React.useState<string>('dedicated_process');
  const [savingDefault, setSavingDefault] = React.useState(false);
  const [savingExperimental, setSavingExperimental] = React.useState(false);

  const isEnabled = snapshot?.enabled === true;
  const hasExperimentalPermission = registry.hasPermission(['settings:experimental', 'features:experimental']);

  const fetchSnapshot = React.useCallback(async () => {
    try {
      const s = await getPoolSnapshot();
      setSnapshot(s);
    } catch {
      setSnapshot({ enabled: false });
    }
  }, []);

  async function handleRefresh() {
    setRefreshing(true);
    await fetchSnapshot();
    setRefreshing(false);
  }

  async function handleDefaultRuntimeModeChange(mode: string) {
    setDefaultRuntimeMode(mode);
    setSavingDefault(true);
    try {
      await configureSettings({ runtimeMode: mode });
    } catch (err) {
      handleApiError(err);
    } finally {
      setSavingDefault(false);
    }
  }

  async function handleExperimentalModeChange(checked: boolean) {
    setExperimentalMode(checked);
    setSavingExperimental(true);
    try {
      await configureSettings({ experimentalMode: checked });
    } catch (err) {
      handleApiError(err);
    } finally {
      setSavingExperimental(false);
    }
  }

  React.useEffect(() => {
    fetchSnapshot();
    const interval = setInterval(fetchSnapshot, 8000);
    return () => clearInterval(interval);
  }, [fetchSnapshot]);

  React.useEffect(() => {
    fetchSetupStatus()
      .then((res) => {
        if (res.defaults?.runtimeMode) {
          setDefaultRuntimeMode(res.defaults.runtimeMode);
        }
        if (typeof res.defaults?.experimentalMode === 'boolean') {
          setExperimentalMode(res.defaults.experimentalMode);
        }
      })
      .catch(() => {});
  }, [setExperimentalMode]);

  return (
    <SettingsSection
      id="native-runtime"
      icon={<Layers className="h-4 w-4" />}
      title="Native Runtime Context"
      description="Chẩn đoán RuntimeHost và Native sessions. Profile tự chọn cách chạy trong Profile Editor."
    >
      {/* Status banner */}
      <div className="px-6 py-4">
        <div
          className={`flex items-center gap-2.5 rounded-lg px-4 py-3 text-sm ${
            isEnabled
              ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-700/30 dark:bg-emerald-900/20 dark:text-emerald-300'
              : 'border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400'
          }`}
        >
          {isEnabled ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-slate-400" />
          )}
          <span>
            {isEnabled
              ? snapshot?.totalHosts
                ? `Native sessions đang hoạt động — ${snapshot.totalHosts} host`
                : 'Native sessions đã sẵn sàng — host sẽ tạo khi cần'
              : 'Không thể kiểm tra Native sessions'}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto h-6 w-6 text-slate-400"
            onClick={handleRefresh}
            title="Refresh status"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Default Runtime Mode Setting */}
      <div className="border-t border-slate-100 px-6 py-4 dark:border-slate-700/50">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Cách chạy mặc định (Default Runtime Mode)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Chọn cách chạy mặc định cho các profile mới tạo nếu không chọn thủ công trong Profile Editor.
            </p>
          </div>
          {savingDefault && (
            <span className="flex items-center gap-1.5 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang lưu…
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => handleDefaultRuntimeModeChange('dedicated_process')}
            className={`flex cursor-pointer flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
              defaultRuntimeMode === 'dedicated_process'
                ? 'border-primary bg-primary/5 ring-primary dark:bg-primary/10 ring-1'
                : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900'
            }`}
          >
            <div className="flex w-full items-center justify-between">
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">⚙️ Trình duyệt riêng</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                Mặc định hệ thống
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Mỗi profile chạy Chromium process riêng biệt. Cách ly hoàn toàn, hỗ trợ extension và debug độc lập.
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleDefaultRuntimeModeChange('native_context')}
            className={`flex cursor-pointer flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
              defaultRuntimeMode === 'native_context'
                ? 'border-primary bg-primary/5 ring-primary dark:bg-primary/10 ring-1'
                : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900'
            }`}
          >
            <div className="flex w-full items-center justify-between">
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">🛡️ Chia sẻ trình duyệt</span>
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400">
                Tiết kiệm RAM
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Nhiều session chia sẻ cùng browser process qua Native Context. Tiết kiệm tài nguyên cho tác vụ số lượng
              lớn.
            </p>
          </button>
        </div>
      </div>

      {/* Experimental Features Toggle (requires settings:experimental permission) */}
      {hasExperimentalPermission && (
        <div className="border-t border-slate-100 px-6 py-4 dark:border-slate-700/50">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5 pr-4">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-slate-700 uppercase dark:text-slate-300">
                  Chế độ thử nghiệm (Experimental Features)
                </h3>
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-400">
                  Thử nghiệm
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Bật các tính năng và cấu hình đang trong giai đoạn thử nghiệm (như Native Display Strategy, Runtime
                Scale Mode).
              </p>
            </div>
            <div className="flex items-center gap-2">
              {savingExperimental && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
              <Switch
                id="experimental-mode-switch"
                checked={experimentalMode}
                onCheckedChange={handleExperimentalModeChange}
                aria-label="Bật chế độ thử nghiệm"
              />
            </div>
          </div>
        </div>
      )}

      {/* How-to guide */}
      <div className="border-t border-slate-100 px-6 py-4 dark:border-slate-700/50">
        <h3 className="mb-3 text-xs font-semibold tracking-wide text-slate-500 uppercase">Cách sử dụng</h3>
        <div className="space-y-4">
          {GUIDE_STEPS.map(({ code, description, step, title }) => (
            <div key={step} className="flex gap-3">
              <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                {step}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{title}</p>
                <p className="mt-0.5 text-xs text-slate-500">{description}</p>
                {code && <CodeSnippet code={code} />}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Pool snapshot */}
      <div className="border-t border-slate-100 px-6 py-4 dark:border-slate-700/50">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Pool Status</h3>
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs text-slate-400" onClick={handleRefresh}>
            <RefreshCw className={`mr-1 h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
        {snapshot ? (
          <PoolSnapshotCard snapshot={snapshot} />
        ) : (
          <div className="flex items-center gap-2 py-2 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Checking pool status…
          </div>
        )}
      </div>

      {/* Active hosts / contexts */}
      <div className="border-t border-slate-100 px-6 py-4 dark:border-slate-700/50">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Active Hosts &amp; Contexts</h3>
          <span className="text-[10px] text-slate-400">auto-refresh 5s</span>
        </div>
        <HostListPanel />
      </div>
    </SettingsSection>
  );
}
