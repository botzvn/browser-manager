import { useEffect, useState } from "react";

import { DatabaseSetupPage } from "../features/setup/DatabaseSetupPage";
import { fetchSetupStatus, type DatabaseSetupStatus } from "../features/setup/api";

import { AppRouter } from "./router";

export function App() {
  const [database, setDatabase] = useState<DatabaseSetupStatus | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);

  const refreshSetup = async () => {
    try {
      const response = await fetchSetupStatus();
      setDatabase(response.database);
      setSetupError(null);
    } catch (err: any) {
      setSetupError(err?.message || "Cannot load setup status");
    }
  };

  useEffect(() => {
    refreshSetup();
  }, []);

  if (setupError) {
    return (
      <div className="bg-brand-gradient flex h-screen w-screen items-center justify-center text-sm text-red-700">
        <div className="rounded-lg border border-red-100 bg-white px-4 py-3 shadow">{setupError}</div>
      </div>
    );
  }

  if (!database) {
    return <div className="bg-brand-gradient flex h-screen w-screen items-center justify-center text-sm text-slate-500">Loading...</div>;
  }

  if (!database.configured) {
    return <DatabaseSetupPage status={database} onConfigured={refreshSetup} />;
  }

  return <AppRouter />;
}

export default App;
