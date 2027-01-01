import * as React from 'react';

import { toast } from 'sonner';
import { CheckCircle2, Loader2, Lock, Pencil, Plus } from 'lucide-react';
import { RefreshCw, Server, Star, Trash2, TriangleAlert } from 'lucide-react';

import { registry } from '@/lib/registry';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useUIStore } from '@/store/useUIStore';
import { DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Dialog, DialogContent, DialogDescription } from '@/components/ui/dialog';
import { ProfileLimitDialog } from '@/features/profiles/components/ProfileLimitDialog';
import { PageCard, PageContent, PageLayout, PageToolbar } from '@/components/layout/PageLayout';

import { createWorker, deleteWorker, fetchWorkers, testSavedWorker, testUnsavedWorker, updateWorker } from './api';

import type { PublicBrowserWorker, WorkerHealthResult, WorkerListResponse } from './api';


function formatCompactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);

    return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  } catch {
    return rawUrl;
  }
}


function notifyWorkerConfigChanged(): void {
  window.dispatchEvent(new CustomEvent('botzvn:worker-config-changed'));
}


export function WorkersPage() {
  const setPageTitle = useUIStore((s) => s.setPageTitle);
  const [data, setData] = React.useState<WorkerListResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [healthById, setHealthById] = React.useState<Record<string, WorkerHealthResult>>({});
  const [testingId, setTestingId] = React.useState<string | null>(null);

  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<PublicBrowserWorker | null>(null);
  const [name, setName] = React.useState('');
  const [url, setUrl] = React.useState('');
  const [token, setToken] = React.useState('');
  const [clearToken, setClearToken] = React.useState(false);
  const [maxSessions, setMaxSessions] = React.useState('5');
  const [saving, setSaving] = React.useState(false);
  const [testingModal, setTestingModal] = React.useState(false);
  const [modalTest, setModalTest] = React.useState<WorkerHealthResult | null>(null);

  const [limitOpen, setLimitOpen] = React.useState(false);
  const [, setRegistryTick] = React.useState(0);

  React.useEffect(() => {
    setPageTitle('Workers');

    return () => setPageTitle('');
  }, [setPageTitle]);

  React.useEffect(() => {
    const unsub = registry.subscribe(() => setRegistryTick((t) => t + 1));

    return () => {
      unsub();
    };
  }, []);

  const checkAllHealth = React.useCallback(async (workers: PublicBrowserWorker[]) => {
    const results = await Promise.all(
      workers.map(async (worker) => {
        const res = await testSavedWorker(worker.id).catch(() => null);

        return [worker.id, res] as const;
      }),
    );

    setHealthById((prev) => {
      const next = { ...prev };
      for (const [id, res] of results) {
        if (res) next[id] = res;
      }

      return next;
    });
  }, []);

  const loadWorkers = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchWorkers();
      setData(res);
      void checkAllHealth(res.workers);
    } catch {
      toast.error('Failed to load browser workers');
    } finally {
      setLoading(false);
    }
  }, [checkAllHealth]);

  React.useEffect(() => {
    void loadWorkers();
  }, [loadWorkers]);

  const openAddDialog = () => {
    if (data && !data.canAddMore) {
      setLimitOpen(true);
      return;
    }
    setEditing(null);
    setName('');
    setUrl('');
    setToken('');
    setClearToken(false);
    setMaxSessions('5');
    setModalTest(null);
    setEditorOpen(true);
  };

  const openEditDialog = (worker: PublicBrowserWorker) => {
    setEditing(worker);
    setName(worker.name);
    setUrl(worker.url);
    setToken('');
    setClearToken(false);
    setMaxSessions(String(worker.maxSessions || 5));
    setModalTest(healthById[worker.id] ?? null);
    setEditorOpen(true);
  };

  const handleTestSingle = async (worker: PublicBrowserWorker) => {
    setTestingId(worker.id);
    try {
      const res = await testSavedWorker(worker.id);
      setHealthById((prev) => ({ ...prev, [worker.id]: res }));
      if (res.ok) {
        toast.success(`Connected to ${worker.name}`);
      } else {
        toast.error(res.error || 'Worker connection failed');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Worker connection failed');
    } finally {
      setTestingId(null);
    }
  };

  const handleTestModal = async () => {
    setTestingModal(true);
    setModalTest(null);
    try {
      const trimmedUrl = url.trim();
      const trimmedToken = clearToken ? '' : token.trim();

      const res = editing
        ? await testSavedWorker(editing.id, {
            url: trimmedUrl,
            ...(trimmedToken ? { token: trimmedToken } : {}),
          })
        : await testUnsavedWorker({
            url: trimmedUrl,
            ...(trimmedToken ? { token: trimmedToken } : {}),
          });

      setModalTest(res);
      if (res.ok) {
        toast.success('Connected to browser worker');
      } else {
        toast.error(res.error || 'Worker connection failed');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Worker connection failed';
      setModalTest({ error: message, healthOk: false, ok: false, readyOk: false, workerUrl: url.trim() });
      toast.error(message);
    } finally {
      setTestingModal(false);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = {
        clearToken,
        maxSessions: Math.max(1, Number.parseInt(maxSessions, 10) || 5),
        name: name.trim() || 'Browser Worker',
        ...(token.trim() ? { token: token.trim() } : {}),
        url: url.trim(),
      };

      if (editing) {
        await updateWorker(editing.id, payload);
        toast.success('Browser worker updated');
      } else {
        await createWorker(payload);
        toast.success('Browser worker added');
      }

      setEditorOpen(false);
      notifyWorkerConfigChanged();
      await loadWorkers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save browser worker');
    } finally {
      setSaving(false);
    }
  };

  const handleSetDefault = async (worker: PublicBrowserWorker) => {
    try {
      await updateWorker(worker.id, { isDefault: true });
      notifyWorkerConfigChanged();
      toast.success(`${worker.name} set as primary worker`);
      await loadWorkers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update primary worker');
    }
  };

  const handleDelete = async (worker: PublicBrowserWorker) => {
    if (!window.confirm(`Remove worker "${worker.name}"?`)) return;
    try {
      await deleteWorker(worker.id);
      notifyWorkerConfigChanged();
      toast.success('Browser worker removed');
      await loadWorkers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove browser worker');
    }
  };

  const workers = data?.workers ?? [];
  const maxWorkers = data?.maxWorkers ?? 1;
  const canAddMore = data?.canAddMore ?? true;

  return (
    <PageLayout>
      <PageToolbar>
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm font-medium text-slate-500">
            <span>Manage browser worker nodes used to launch profiles and VNC sessions</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {workers.length} / {maxWorkers}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button disabled={loading} onClick={() => void loadWorkers()} size="icon" title="Refresh" variant="ghost">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            {registry.renderSlot('workers-header-actions', { canAddMore, maxWorkers, onRefresh: loadWorkers, workers })}
            <Button onClick={openAddDialog} size="sm">
              {canAddMore ? <Plus className="mr-1.5 h-4 w-4" /> : <Lock className="mr-1.5 h-3.5 w-3.5" />}
              Add Worker
            </Button>
          </div>
        </div>
      </PageToolbar>

      <PageContent>
        <PageCard className="overflow-hidden">
          {loading && workers.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading workers...
            </div>
          ) : workers.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-200 px-6 py-12 text-center dark:border-slate-700">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                <Server className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">No browser worker configured</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Connect a running <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] dark:bg-slate-800">botzvn/browser-worker</code> node to launch browser profiles.
                </p>
              </div>
              <Button onClick={openAddDialog} size="sm">
                <Plus className="mr-1.5 h-4 w-4" />
                Add Worker
              </Button>
            </div>
          ) : (
            <div className="space-y-2 p-2">
              {workers.map((worker) => {
                const health = healthById[worker.id];
                const isTesting = testingId === worker.id;

                return (
                  <div
                    className="flex flex-col gap-2.5 rounded-xl bg-slate-100/70 px-4 py-3.5 transition-colors hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800"
                    key={worker.id}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                          <Server className="h-4 w-4" />
                        </div>
                        <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {worker.name}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {registry.renderSlot('workers-row-actions', { onRefresh: loadWorkers, worker })}
                        <Button
                          disabled={isTesting}
                          onClick={() => void handleTestSingle(worker)}
                          size="sm"
                          variant="ghost"
                        >
                          {isTesting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                          Test
                        </Button>
                        {!worker.isDefault && (
                          <Button
                            onClick={() => void handleSetDefault(worker)}
                            size="icon"
                            title="Set as primary worker"
                            variant="ghost"
                          >
                            <Star className="h-4 w-4 text-slate-400" />
                          </Button>
                        )}
                        <Button onClick={() => openEditDialog(worker)} size="icon" title="Edit worker" variant="ghost">
                          <Pencil className="h-4 w-4 text-slate-500" />
                        </Button>
                        <Button onClick={() => void handleDelete(worker)} size="icon" title="Remove worker" variant="ghost">
                          <Trash2 className="h-4 w-4 text-slate-500 hover:text-rose-600" />
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pl-10">
                      <div className="flex flex-wrap items-center gap-2">
                        {worker.isDefault && (
                          <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                            Primary
                          </span>
                        )}
                        <span className="rounded-full bg-white/90 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                          {formatCompactUrl(worker.url)}
                        </span>
                        <span className="rounded-full bg-white/90 px-2 py-0.5 text-[11px] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                          {worker.hasToken ? 'Token saved' : 'No auth'}
                        </span>
                        {health?.ok ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/90 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Connected
                          </span>
                        ) : health && !health.ok ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-rose-100/90 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:bg-rose-900/30 dark:text-rose-300"
                            title={health.error}
                          >
                            <TriangleAlert className="h-3 w-3" />
                            Unreachable
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <span>Max {worker.maxSessions} sessions</span>
                        <span>·</span>
                        <span className="uppercase">{worker.placement}</span>
                      </div>
                    </div>

                    {health?.error && (
                      <div className="ml-10 rounded-lg bg-rose-50 px-3 py-1.5 text-xs text-rose-700 dark:bg-rose-900/20 dark:text-rose-300">
                        {health.error}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </PageCard>

        {registry.renderSlot('workers-extra-panels', { onRefresh: loadWorkers, workers })}
      </PageContent>

      <Dialog onOpenChange={setEditorOpen} open={editorOpen}>
        <DialogContent className="shadow-border flex max-h-[82vh] max-w-lg flex-col border-0 sm:max-w-lg">
          <DialogHeader className="shrink-0">
            <DialogTitle>{editing ? 'Edit Browser Worker' : 'Add Browser Worker'}</DialogTitle>
            <DialogDescription>
              Connect to a running botzvn/browser-worker instance. Health check verifies the endpoint reports{' '}
              <code className="font-mono text-[11px]">@botzvn/browser-runtime</code>.
            </DialogDescription>
          </DialogHeader>

          <form
            autoComplete="off"
            className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pt-1"
            onSubmit={handleSave}
          >
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300" htmlFor="bw-name">
                Display Name
              </label>
              <Input
                autoComplete="off"
                className="shadow-border hover:shadow-border-hover border-0 bg-white focus-visible:ring-1 focus-visible:ring-slate-300 dark:bg-slate-900"
                id="bw-name"
                name="botzvn_worker_label"
                onChange={(e) => setName(e.target.value)}
                placeholder="Primary Worker"
                value={name}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300" htmlFor="bw-url">
                Worker URL
              </label>
              <Input
                autoComplete="off"
                className="shadow-border hover:shadow-border-hover border-0 bg-white focus-visible:ring-1 focus-visible:ring-slate-300 dark:bg-slate-900"
                data-1p-ignore="true"
                data-lpignore="true"
                id="bw-url"
                name="botzvn_worker_endpoint"
                onChange={(e) => setUrl(e.target.value)}
                placeholder="http://127.0.0.1:18085"
                required
                type="url"
                value={url}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300" htmlFor="bw-token">
                  Bearer Token
                </label>
                <Input
                  autoComplete="new-password"
                  className="shadow-border hover:shadow-border-hover border-0 bg-white focus-visible:ring-1 focus-visible:ring-slate-300 dark:bg-slate-900"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  disabled={clearToken}
                  id="bw-token"
                  name="botzvn_worker_bearer"
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={editing?.hasToken ? 'Leave blank to keep saved token' : 'Optional if no auth'}
                  type="password"
                  value={token}
                />
                {editing?.hasToken && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500">
                    <input
                      checked={clearToken}
                      onChange={(e) => setClearToken(e.target.checked)}
                      type="checkbox"
                    />
                    Clear saved token
                  </label>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300" htmlFor="bw-sessions">
                  Max Concurrent Sessions
                </label>
                <Input
                  autoComplete="off"
                  className="shadow-border hover:shadow-border-hover border-0 bg-white focus-visible:ring-1 focus-visible:ring-slate-300 dark:bg-slate-900"
                  id="bw-sessions"
                  max={100}
                  min={1}
                  name="botzvn_worker_sessions"
                  onChange={(e) => setMaxSessions(e.target.value)}
                  type="number"
                  value={maxSessions}
                />
              </div>
            </div>

            {modalTest && (
              <div
                className={`rounded-lg px-3 py-2 text-xs ${
                  modalTest.ok
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300'
                    : 'bg-rose-50 text-rose-700 dark:bg-rose-900/20 dark:text-rose-300'
                }`}
              >
                {modalTest.ok
                  ? `Connected to ${modalTest.service || '@botzvn/browser-runtime'}.`
                  : modalTest.error || 'Connection failed.'}
              </div>
            )}

            <DialogFooter className="shrink-0 pt-2">
              <Button
                disabled={testingModal || saving || !url.trim()}
                onClick={() => void handleTestModal()}
                type="button"
                variant="ghost"
              >
                {testingModal && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Test connection
              </Button>
              <Button onClick={() => setEditorOpen(false)} type="button" variant="ghost">
                Cancel
              </Button>
              <Button disabled={saving || testingModal || !url.trim()} type="submit">
                {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                {editing ? 'Save changes' : 'Add worker'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ProfileLimitDialog limitType="feature" onClose={() => setLimitOpen(false)} open={limitOpen} />
    </PageLayout>
  );
}
