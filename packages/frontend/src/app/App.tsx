import { useEffect, useState } from 'react';

import { Toaster } from '@/components/ui/sonner';

import { AppRouter } from './router';
import { registry } from '../lib/registry';
import { fetchSetupStatus } from '../features/setup/api';
import { DatabaseSetupPage } from '../features/setup/DatabaseSetupPage';
import { ServerConnectionError } from '../features/setup/ServerConnectionError';
import { doesActiveSidecarRequireAuth, getLastSidecarLoadError, loadActiveSidecarRemote } from '../lib/sidecar-remote';

import type { DatabaseSetupStatus, SetupStatusResponse } from '../features/setup/api';


export function App() {
  const [database, setDatabase] = useState<DatabaseSetupStatus | null>(null);
  const [worker, setWorker] = useState<SetupStatusResponse['worker'] | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [sidecarReady, setSidecarReady] = useState(false);
  const [sidecarLoadError, setSidecarLoadError] = useState<string | null>(null);
  const [, setRegistryTick] = useState(0);

  const refreshSetup = async () => {
    try {
      const response = await fetchSetupStatus();
      setDatabase(response.database);
      setWorker(response.worker ?? { configured: false, hasToken: false, source: 'none', workerUrl: '' });
      setSetupError(null);
    } catch (err: unknown) {
      setSetupError(err instanceof Error ? err.message : 'Cannot load setup status');
    }
  };

  useEffect(() => {
    const unsubscribe = registry.subscribe(() => setRegistryTick((t) => t + 1));

    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    void refreshSetup();
  }, []);

  useEffect(() => {
    if (!database?.configured || !worker?.configured) return;
    let active = true;

    void loadActiveSidecarRemote()
      .then((loaded) => {
        if (!active) return;
        if (!loaded && doesActiveSidecarRequireAuth()) {
          const detail = getLastSidecarLoadError();
          setSidecarLoadError(
            detail
              ? `Failed to load authentication module UI: ${detail}`
              : 'Failed to load authentication module UI. Please check the console and retry.',
          );
          return;
        }
        setSidecarLoadError(null);
        setSidecarReady(true);
      });

    return () => {
      active = false;
    };
  }, [database?.configured, worker?.configured]);

  if (setupError) {
    return <ServerConnectionError error={setupError} onRetry={refreshSetup} />;
  }

  if (!database || !worker) {
    return <div className="flex h-screen w-screen items-center justify-center text-sm text-slate-500">Loading...</div>;
  }

  if (!database.configured || !worker.configured) {
    return <DatabaseSetupPage status={database} worker={worker} onConfigured={refreshSetup} />;
  }

  if (sidecarLoadError) {
    return (
      <ServerConnectionError
        error={sidecarLoadError}
        onRetry={() => {
          setSidecarLoadError(null);
          setSidecarReady(false);
          void refreshSetup();
          window.location.reload();
        }}
      />
    );
  }

  if (!sidecarReady) {
    return <div className="flex h-screen w-screen items-center justify-center text-sm text-slate-500">Loading...</div>;
  }

  return (
    <>
      <AppRouter />
      {registry.renderSlot('global-overlay')}
      <Toaster />
    </>
  );
}

export default App;
