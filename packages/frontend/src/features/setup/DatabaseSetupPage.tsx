import { useEffect, useState } from 'react';

import { Activity, Check, CheckCircle2, Cpu, Database, Info } from 'lucide-react';
import { Loader2, MonitorPlay, Server, Shield, TriangleAlert, Zap } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

import { configureDatabase, configureSettings, configureWorker, fetchSystemInfo, testWorkerConnection } from './api';

import type { LucideIcon } from 'lucide-react';
import type { DatabaseSetupStatus, SetupStatusResponse, SystemInfoResponse, WorkerTestResponse } from './api';

type WizardStep = 'resources' | 'worker';

const STEPS: Array<{ id: WizardStep; label: string }> = [
  { id: 'resources', label: 'Resource Mode' },
  { id: 'worker', label: 'Browser Worker' },
];

type DatabaseSetupPageProps = {
  onConfigured: () => void;
  status: DatabaseSetupStatus;
  worker?: SetupStatusResponse['worker'];
};


export function DatabaseSetupPage({ onConfigured, status, worker }: DatabaseSetupPageProps) {
  const initialStep: WizardStep = !status.configured ? 'resources' : 'worker';
  const [step, setStep] = useState<WizardStep>(initialStep);
  const sqliteFile = status.recommended?.sqliteFile || status.filename || '/data/botzvn-manager.db';

  const [sysInfo, setSysInfo] = useState<SystemInfoResponse | null>(null);
  const [isLoadingSysInfo, setIsLoadingSysInfo] = useState(false);
  const [resourceMode, setResourceMode] = useState('light');
  const [renderingStrategy, setRenderingStrategy] = useState('adaptive');
  const [memoryMode, setMemoryMode] = useState('off');
  const [isSavingResources, setIsSavingResources] = useState(false);
  const [resourceError, setResourceError] = useState<string | null>(null);

  const [workerUrl, setWorkerUrl] = useState(worker?.workerUrl || 'http://127.0.0.1:18085');
  const [workerToken, setWorkerToken] = useState('');
  const [testingWorker, setTestingWorker] = useState(false);
  const [savingWorker, setSavingWorker] = useState(false);
  const [workerTestResult, setWorkerTestResult] = useState<WorkerTestResponse | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);

  useEffect(() => {
    if (step !== 'resources' || sysInfo || isLoadingSysInfo) return;
    setIsLoadingSysInfo(true);
    fetchSystemInfo()
      .then((info) => {
        setSysInfo(info);
        setResourceMode(info.recommendedResourceMode);
        setRenderingStrategy(info.recommendedRenderingStrategy);
        setMemoryMode(info.recommendedMemoryMode || 'off');
      })
      .catch((err) => {
        console.warn('Failed to fetch system info', err);
      })
      .finally(() => {
        setIsLoadingSysInfo(false);
      });
  }, [step, sysInfo, isLoadingSysInfo]);

  const handleResourceSubmit = async () => {
    setIsSavingResources(true);
    setResourceError(null);
    try {
      if (!status.configured) {
        await configureDatabase({ client: 'sqlite', filename: sqliteFile });
      }
      await configureSettings({
        memoryMode,
        renderingStrategy,
        resourceSavingMode: resourceMode,
      });
      setStep('worker');
    } catch (err) {
      setResourceError(err instanceof Error ? err.message : 'Failed to save setup settings');
    } finally {
      setIsSavingResources(false);
    }
  };

  const handleTestWorker = async () => {
    setTestingWorker(true);
    setWorkerError(null);
    setWorkerTestResult(null);
    try {
      const result = await testWorkerConnection({
        ...(workerToken.trim() ? { workerToken: workerToken.trim() } : {}),
        workerUrl: workerUrl.trim(),
      });
      setWorkerTestResult(result);
      if (!result.ok) {
        setWorkerError(result.error || 'Could not reach browser worker');
      }
    } catch (err) {
      setWorkerError(err instanceof Error ? err.message : 'Could not reach browser worker');
    } finally {
      setTestingWorker(false);
    }
  };

  const handleWorkerSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedUrl = workerUrl.trim();
    if (!trimmedUrl) {
      setWorkerError('Worker URL is required');
      return;
    }

    setSavingWorker(true);
    setWorkerError(null);
    try {
      const check = await testWorkerConnection({
        ...(workerToken.trim() ? { workerToken: workerToken.trim() } : {}),
        workerUrl: trimmedUrl,
      });

      setWorkerTestResult(check);
      if (!check.ok) {
        setWorkerError(check.error || 'Browser worker connection failed. Check URL and token.');
        return;
      }

      if (!status.configured) {
        await configureDatabase({ client: 'sqlite', filename: sqliteFile });
      }

      await configureWorker({
        ...(workerToken.trim() ? { workerToken: workerToken.trim() } : {}),
        workerUrl: trimmedUrl,
      });

      onConfigured();
    } catch (err) {
      setWorkerError(err instanceof Error ? err.message : 'Failed to save browser worker configuration');
    } finally {
      setSavingWorker(false);
    }
  };

  const activeIndex = STEPS.findIndex((item) => item.id === step);

  const headerMeta: Record<WizardStep, { description: string; icon: LucideIcon; title: string }> = {
    resources: {
      description: 'Choose default rendering and resource limits based on your machine specs. SQLite initializes automatically.',
      icon: Cpu,
      title: 'Resource Mode',
    },
    worker: {
      description: 'Connect to a running browser worker to launch and view your profiles.',
      icon: Server,
      title: 'Connect Browser Worker',
    },
  };

  const HeaderIcon = headerMeta[step].icon;

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-slate-50/70 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
      <section className="shadow-border flex h-[630px] max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border-0 bg-white shadow-xl dark:bg-slate-900">
        <div className="shrink-0 space-y-5 px-6 pt-6 pb-4">
          <div className="flex items-center gap-3">
            <div className="bg-primary/10 text-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
              <HeaderIcon className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900 dark:text-white">{headerMeta[step].title}</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">{headerMeta[step].description}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {STEPS.map((item, idx) => {
              const isCompleted = idx < activeIndex;
              const isCurrent = idx === activeIndex;

              return (
                <div
                  key={item.id}
                  className={`flex flex-1 items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    isCurrent
                      ? 'bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary'
                      : isCompleted
                        ? 'bg-slate-100/70 text-slate-700 dark:bg-slate-800/70 dark:text-slate-300'
                        : 'bg-slate-100/60 text-slate-400 dark:bg-slate-800/50 dark:text-slate-500'
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                      isCurrent
                        ? 'bg-primary text-white'
                        : isCompleted
                          ? 'bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400'
                          : 'bg-slate-200/80 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
                    }`}
                  >
                    {isCompleted ? <Check className="h-3 w-3" /> : idx + 1}
                  </span>
                  <span className="truncate">{item.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {step === 'resources' && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pt-2 pb-4">
            {isLoadingSysInfo ? (
              <div className="flex h-32 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
              </div>
            ) : sysInfo ? (
              <>
                <div className="flex items-center justify-between rounded-xl bg-slate-100/70 p-4 dark:bg-slate-800/70">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-slate-500" />
                      <span className="text-sm font-semibold">{sysInfo.cores} Cores</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Database className="h-4 w-4 text-slate-500" />
                      <span className="text-sm font-semibold">{sysInfo.memoryGB} GB RAM</span>
                    </div>
                    <div className="hidden items-center gap-2 sm:flex">
                      <MonitorPlay className="h-4 w-4 text-slate-500" />
                      <span className="text-sm font-semibold capitalize">
                        {sysInfo.platform} ({sysInfo.arch})
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    <Check className="h-4 w-4" />
                    System Analyzed
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">Default Resource Saving Mode</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <SetupOption
                      active={resourceMode === 'maximum'}
                      icon={Shield}
                      title="Maximum"
                      description="Best for weak servers (< 2 Cores)."
                      onClick={() => setResourceMode('maximum')}
                    />
                    <SetupOption
                      active={resourceMode === 'balanced'}
                      icon={Activity}
                      title="Balanced"
                      description="Optimal for most standard setups."
                      onClick={() => setResourceMode('balanced')}
                    />
                    <SetupOption
                      active={resourceMode === 'light'}
                      icon={Zap}
                      title="Light"
                      description="High performance, smooth UI."
                      onClick={() => setResourceMode('light')}
                    />
                    <SetupOption
                      active={resourceMode === 'off'}
                      icon={MonitorPlay}
                      title="Off"
                      description="No limits. Best for powerful servers."
                      onClick={() => setResourceMode('off')}
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">Default Rendering Strategy</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SetupOption
                      active={renderingStrategy === 'fixed-frame-rate'}
                      icon={Check}
                      title="Fixed Frame Rate"
                      description="Low CPU usage. Recommended for < 2 Cores."
                      onClick={() => setRenderingStrategy('fixed-frame-rate')}
                    />
                    <SetupOption
                      active={renderingStrategy === 'adaptive'}
                      icon={Zap}
                      title="Adaptive"
                      description="Smooth rendering. Requires >= 2 Cores."
                      onClick={() => setRenderingStrategy('adaptive')}
                    />
                  </div>
                </div>
              </>
            ) : null}

            {resourceError && (
              <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-900/20 dark:text-rose-300">
                {resourceError}
              </div>
            )}
            </div>

            <div className="flex shrink-0 items-center justify-between px-6 pt-3 pb-6">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Info className="h-4 w-4" />
                These can be overridden per profile later.
              </div>
              <Button onClick={handleResourceSubmit} disabled={isSavingResources} className="min-w-32">
                {isSavingResources && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Continue
              </Button>
            </div>
          </div>
        )}

        {step === 'worker' && (
          <form onSubmit={handleWorkerSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pt-2 pb-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="setup-worker-url" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Worker URL
                </label>
                <Input
                  id="setup-worker-url"
                  name="botzvn_worker_endpoint"
                  type="url"
                  autoComplete="off"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  required
                  placeholder="http://127.0.0.1:18085"
                  value={workerUrl}
                  onChange={(e) => setWorkerUrl(e.target.value)}
                  className="shadow-border hover:shadow-border-hover border-0 bg-white focus-visible:ring-1 focus-visible:ring-slate-300 dark:bg-slate-900 dark:focus-visible:ring-slate-600"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="setup-worker-token" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Worker Bearer Token
                </label>
                <Input
                  id="setup-worker-token"
                  name="botzvn_worker_bearer"
                  type="password"
                  autoComplete="new-password"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  placeholder={worker?.hasToken ? 'Token saved (leave blank to keep)' : 'Optional if worker has no auth'}
                  value={workerToken}
                  onChange={(e) => setWorkerToken(e.target.value)}
                  className="shadow-border hover:shadow-border-hover border-0 bg-white focus-visible:ring-1 focus-visible:ring-slate-300 dark:bg-slate-900 dark:focus-visible:ring-slate-600"
                />
              </div>
            </div>

            {workerTestResult?.ok && (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Connected to browser worker and ready.
              </div>
            )}

            {workerError && (
              <div className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-900/20 dark:text-rose-300">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{workerError}</span>
              </div>
            )}

            <div className="flex flex-col gap-3 rounded-xl bg-slate-100/70 p-4 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              <div className="font-semibold text-slate-800 dark:text-slate-100">Before you connect</div>
              <ul className="flex flex-col gap-2.5 leading-relaxed">
                <li className="flex items-start gap-2.5">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                  <span>Make sure your browser worker is running and reachable at the URL above.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                  <span>We will verify the connection automatically before saving. Leave the token blank if your worker does not require authentication.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                  <span>
                    Prefer automated setup? Set{' '}
                    <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-slate-900">
                      BOTZVN_WORKER_URL
                    </code>{' '}
                    and{' '}
                    <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-slate-900">
                      BOTZVN_WORKER_TOKEN
                    </code>{' '}
                    in{' '}
                    <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] dark:bg-slate-900">
                      apps/api/.env
                    </code>{' '}
                    to skip this step.
                  </span>
                </li>
              </ul>
            </div>
            </div>

            <div className="flex shrink-0 items-center justify-between px-6 pt-3 pb-6">
              <Button
                type="button"
                variant="ghost"
                className="text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                onClick={() => setStep('resources')}
                disabled={savingWorker || testingWorker}
              >
                Back
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  className="text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  onClick={handleTestWorker}
                  disabled={testingWorker || savingWorker || !workerUrl.trim()}
                >
                  {testingWorker && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Test connection
                </Button>
                <Button type="submit" disabled={savingWorker || testingWorker || !workerUrl.trim()} className="min-w-36">
                  {savingWorker && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Complete Setup
                </Button>
              </div>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}


function SetupOption({
  active,
  description,
  icon: Icon,
  title,
  onClick,
}: {
  active: boolean;
  icon: LucideIcon;
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`cursor-pointer rounded-xl border-0 p-4 text-left transition-colors outline-none focus:outline-none ${
        active
          ? 'bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary'
          : 'bg-slate-100/70 text-slate-700 hover:bg-slate-200/60 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-700/70'
      }`}
    >
      <Icon className="mb-3 h-5 w-5" />
      <div className="text-sm font-semibold">{title}</div>
      <div className={`mt-1 text-xs ${active ? 'text-primary/80' : 'text-slate-500 dark:text-slate-400'}`}>
        {description}
      </div>
    </button>
  );
}
