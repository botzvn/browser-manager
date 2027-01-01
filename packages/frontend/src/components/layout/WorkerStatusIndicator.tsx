import * as React from 'react';

import { useNavigate } from 'react-router-dom';
import { Server, TriangleAlert } from 'lucide-react';

import { fetchWorkerConfig } from '@/features/setup/api';


export function WorkerStatusIndicator() {
  const navigate = useNavigate();
  const [configured, setConfigured] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    let active = true;

    const refresh = () => {
      fetchWorkerConfig()
        .then((res) => {
          if (active) setConfigured(res.configured);
        })
        .catch(() => {
          if (active) setConfigured(null);
        });
    };

    refresh();
    const onChanged = () => refresh();
    window.addEventListener('botzvn:worker-config-changed', onChanged);

    return () => {
      active = false;
      window.removeEventListener('botzvn:worker-config-changed', onChanged);
    };
  }, []);

  if (configured === null) return null;

  const openWorkers = () => {
    navigate('/workers');
  };

  if (!configured) {
    return (
      <button
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-amber-100/90 px-3 text-xs font-medium text-amber-800 transition-colors outline-none hover:bg-amber-200/80 focus-visible:ring-2 focus-visible:ring-slate-300 dark:bg-amber-900/40 dark:text-amber-300 dark:hover:bg-amber-900/60 dark:focus-visible:ring-slate-600"
        onClick={openWorkers}
        title="Open Workers to configure a Browser Worker"
        type="button"
      >
        <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">Worker not configured</span>
      </button>
    );
  }

  return (
    <button
      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-slate-100/90 px-3 text-xs font-medium text-slate-600 transition-colors outline-none hover:bg-slate-200/70 focus-visible:ring-2 focus-visible:ring-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700/70 dark:focus-visible:ring-slate-600"
      onClick={openWorkers}
      title="Manage Browser Workers"
      type="button"
    >
      <Server className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
      <span className="hidden sm:inline">Worker</span>
    </button>
  );
}
