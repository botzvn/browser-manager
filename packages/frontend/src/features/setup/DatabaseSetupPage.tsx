import { useState } from 'react';

import { Activity, Check, Cpu, Database, Info, Loader2, MonitorPlay, Shield, Zap } from 'lucide-react';

import { Button } from '@/components/ui/button';

import { configureDatabase, configureSettings, fetchSystemInfo } from './api';

import type { LucideIcon } from 'lucide-react';
import type { DatabaseSetupStatus, SystemInfoResponse } from './api';

type WizardStep = 'database' | 'resources';

type DatabaseSetupPageProps = {
  status: DatabaseSetupStatus;
  onConfigured: () => void;
};


export function DatabaseSetupPage({ status, onConfigured }: DatabaseSetupPageProps) {
  const [step, setStep] = useState<WizardStep>('database');

  // DB State (SQLite is the only enabled database during this phase)
  const [isSavingDB, setIsSavingDB] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const sqliteFile = status.recommended?.sqliteFile || status.filename || '/data/botzvn-manager.db';

  // System/Resource State
  const [sysInfo, setSysInfo] = useState<SystemInfoResponse | null>(null);
  const [isLoadingSysInfo, setIsLoadingSysInfo] = useState(false);
  const [resourceMode, setResourceMode] = useState('light');
  const [renderingStrategy, setRenderingStrategy] = useState('adaptive');
  const [memoryMode, setMemoryMode] = useState('off');
  const [isSavingResources, setIsSavingResources] = useState(false);
  const [resourceError, setResourceError] = useState<string | null>(null);

  const handleDBSubmit = async () => {
    setIsSavingDB(true);
    setDbError(null);
    try {
      await configureDatabase({ client: 'sqlite', filename: sqliteFile });

      // Load sys info for next step
      setIsLoadingSysInfo(true);

      fetchSystemInfo()
        .then((info) => {
          setSysInfo(info);
          setResourceMode(info.recommendedResourceMode);
          setRenderingStrategy(info.recommendedRenderingStrategy);
          setMemoryMode(info.recommendedMemoryMode || 'off');
          setIsLoadingSysInfo(false);
        })
        .catch((err) => {
          console.warn('Failed to fetch system info', err);
          setIsLoadingSysInfo(false);
        });

      setStep('resources');
    } catch (err: any) {
      setDbError(err?.message || 'Database setup failed');
    } finally {
      setIsSavingDB(false);
    }
  };

  const handleResourceSubmit = async () => {
    setIsSavingResources(true);
    setResourceError(null);
    try {
      await configureSettings({
        memoryMode,
        renderingStrategy: renderingStrategy,
        resourceSavingMode: resourceMode,
      });
      onConfigured();
    } catch (err: any) {
      setResourceError(err?.message || 'Failed to save resource settings');
    } finally {
      setIsSavingResources(false);
    }
  };

  if (step === 'resources') {
    return (
      <div className="flex h-screen w-screen items-center justify-center p-6 text-slate-900 dark:text-slate-50">
        <section className="w-full max-w-3xl overflow-hidden rounded-lg border border-slate-200/70 bg-white/85 shadow-xl backdrop-blur dark:border-slate-700/70 dark:bg-slate-900/85">
          <div className="flex items-center gap-3 border-b border-slate-200 px-6 py-5 dark:border-slate-700">
            <div className="bg-primary/10 text-primary flex h-8 w-10 items-center justify-center rounded-lg">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900 dark:text-white">Resource Mode</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Choose default rendering and resource limits for profiles based on your server specs.
              </p>
            </div>
          </div>

          <div className="space-y-5 p-6">
            {isLoadingSysInfo ? (
              <div className="flex h-32 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
              </div>
            ) : sysInfo ? (
              <>
                <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800">
                  <div className="flex items-center gap-4">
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
                  <div className="text-primary flex items-center gap-2 text-xs font-semibold">
                    <Check className="h-4 w-4" />
                    System Analyzed
                  </div>
                </div>

                <div className="space-y-4">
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

                <div className="space-y-4 pt-2">
                  <h3 className="text-sm font-semibold">Default Rendering Strategy</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SetupOption
                      active={renderingStrategy === 'fixed-frame-rate'}
                      icon={Check}
                      title="Fixed Frame Rate"
                      description="Low CPU usage. Recommended for servers with < 2 Cores."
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
              <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700">
                {resourceError}
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Info className="h-4 w-4" />
                These can be overridden per profile later.
              </div>
              <div className="flex items-center gap-3">
                <Button variant="outline" onClick={() => setStep('database')} disabled={isSavingResources}>
                  Back
                </Button>
                <Button onClick={handleResourceSubmit} disabled={isSavingResources} className="min-w-32">
                  {isSavingResources ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Complete Setup
                </Button>
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen items-center justify-center p-6 text-slate-900 dark:text-slate-50">
      <section className="w-full max-w-3xl overflow-hidden rounded-lg border border-slate-200/70 bg-white/85 shadow-xl backdrop-blur dark:border-slate-700/70 dark:bg-slate-900/85">
        <div className="flex items-center gap-3 border-b border-slate-200 px-6 py-5 dark:border-slate-700">
          <div className="bg-primary/10 text-primary flex h-8 w-10 items-center justify-center rounded-lg">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900 dark:text-white">Storage setup</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              SQLite is enabled by default in the data volume.
            </p>
          </div>
        </div>

        <div className="space-y-5 p-6">
          <div className="flex items-start gap-3 rounded-lg bg-slate-100/70 p-4 dark:bg-slate-800/70">
            <Database className="mt-0.5 h-5 w-5 shrink-0 text-slate-600 dark:text-slate-300" />
            <div className="min-w-0 space-y-1">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">SQLite (default)</div>
              <div className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">{sqliteFile}</div>
            </div>
          </div>

          {dbError && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{dbError}</div>}

          <div className="flex items-center justify-between pt-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Database will be initialized automatically.
            </div>
            <Button onClick={handleDBSubmit} disabled={isSavingDB} className="min-w-32">
              {isSavingDB ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Continue
            </Button>
          </div>
        </div>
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
      className={`rounded-lg border p-4 text-left transition-colors ${
        active
          ? 'border-primary bg-primary/10 text-primary'
          : 'hover:border-primary/50 border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
      }`}
    >
      <Icon className="mb-3 h-5 w-5" />
      <div className="font-semibold">{title}</div>
      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{description}</div>
    </button>
  );
}
