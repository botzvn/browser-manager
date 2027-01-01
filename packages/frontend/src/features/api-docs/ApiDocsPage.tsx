import { useEffect } from "react";

import { useUIStore } from "@/store/useUIStore";


export function ApiDocsPage() {
  const setPageTitle = useUIStore((state) => state.setPageTitle);

  useEffect(() => {
    setPageTitle("BotZVN Browser API v2.0.0");
    return () => setPageTitle("");
  }, [setPageTitle]);

  return (
    <div className="h-[calc(100vh-3.5rem)] min-h-0 w-full overflow-hidden bg-white dark:bg-slate-950">
      <iframe src="/api-docs" title="BotZVN Browser API Reference" className="block h-full w-full border-0" allow="clipboard-read; clipboard-write" />
    </div>
  );
}
