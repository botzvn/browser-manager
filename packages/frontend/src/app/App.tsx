import { useEffect, useState } from 'react';

import { Toaster } from '@/components/ui/sonner';

import { AppRouter } from './router';
import { registry } from '../lib/registry';
import { fetchSetupStatus } from '../features/setup/api';
import { loadActiveSidecarRemote } from '../lib/sidecar-remote';
import { DatabaseSetupPage } from '../features/setup/DatabaseSetupPage';
import { ServerConnectionError } from '../features/setup/ServerConnectionError';

import type { DatabaseSetupStatus } from '../features/setup/api';


export function App() {
  const [database, setDatabase] = useState<DatabaseSetupStatus | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [sidecarReady, setSidecarReady] = useState(false);
  const [, setRegistryTick] = useState(0);

  const refreshSetup = async () => {
    try {
      const response = await fetchSetupStatus();
      setDatabase(response.database);
      setSetupError(null);
    } catch (err: any) {
      setSetupError(err?.message || 'Cannot load setup status');
    }
  };

  useEffect(() => {
    const unsubscribe = registry.subscribe(() => setRegistryTick((t) => t + 1));

    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    refreshSetup();
  }, []);

  useEffect(() => {
    if (!database?.configured) return;
    let active = true;

    void loadActiveSidecarRemote().finally(() => {
      if (active) setSidecarReady(true);
    });

    return () => {
      active = false;
    };
  }, [database?.configured]);

  if (setupError) {
    return <ServerConnectionError error={setupError} onRetry={refreshSetup} />;
  }

  if (!database) {
    return <div className="flex h-screen w-screen items-center justify-center text-sm text-slate-500">Loading...</div>;
  }

  if (!database.configured) {
    return <DatabaseSetupPage status={database} onConfigured={refreshSetup} />;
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
