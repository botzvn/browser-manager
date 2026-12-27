import { useEffect, useState } from 'react';

import { AppRouter } from './router';
import { fetchSetupStatus } from '../features/setup/api';
import { DatabaseSetupPage } from '../features/setup/DatabaseSetupPage';
import { ServerConnectionError } from '../features/setup/ServerConnectionError';

import type { DatabaseSetupStatus } from '../features/setup/api';


export function App() {
  const [database, setDatabase] = useState<DatabaseSetupStatus | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);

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
    refreshSetup();
  }, []);

  if (setupError) {
    return <ServerConnectionError error={setupError} onRetry={refreshSetup} />;
  }

  if (!database) {
    return <div className="flex h-screen w-screen items-center justify-center text-sm text-slate-500">Loading...</div>;
  }

  if (!database.configured) {
    return <DatabaseSetupPage status={database} onConfigured={refreshSetup} />;
  }

  return <AppRouter />;
}

export default App;
