import { useEffect, useRef } from "react";

import { Key, Layers } from "lucide-react";

import { useUIStore } from "@/store/useUIStore";
import { PageContent, PageLayout, PageToolbar } from "@/components/layout/PageLayout";

import { McpApiKeysSettings } from "./components/McpApiKeysSettings";
import { NativeRuntimeSettings } from "./components/NativeRuntimeSettings";

const NAV_ITEMS = [
  { id: "native-runtime", label: "Native Runtime", icon: Layers },
  { id: "mcp-api-keys", label: "Cấu hình API", icon: Key },
];


export function SettingsPage() {
  const setPageTitle = useUIStore((s) => s.setPageTitle);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPageTitle("Cài đặt");
    return () => setPageTitle("");
  }, [setPageTitle]);

  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <PageLayout>
      {/* ─── Toolbar ─── */}
      <PageToolbar>
        <div className="text-sm font-medium text-slate-500">Cấu hình API kết nối ngoài</div>
      </PageToolbar>

      <PageContent className="!flex !flex-row gap-6 !overflow-hidden !px-0 !pt-0">
        {/* ─── Left Nav ─── */}
        <aside className="custom-scrollbar w-52 shrink-0 overflow-y-auto py-2 pr-2">
          <nav className="space-y-0.5">
            {NAV_ITEMS.map(({ icon: Icon, id, label }) => (
              <button
                key={id}
                onClick={() => scrollTo(id)}
                className="hover:bg-primary/8 hover:text-primary dark:hover:text-primary/80 flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-600 transition-colors dark:text-slate-300"
              >
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </button>
            ))}
          </nav>
        </aside>

        {/* ─── Right Content ─── */}
        <div ref={contentRef} className="custom-scrollbar flex-1 space-y-6 overflow-y-auto py-2 pr-2 pb-6">
          <NativeRuntimeSettings />

          <McpApiKeysSettings />

          {/* Bottom spacer */}
          <div className="h-6" />
        </div>
      </PageContent>
    </PageLayout>
  );
}
