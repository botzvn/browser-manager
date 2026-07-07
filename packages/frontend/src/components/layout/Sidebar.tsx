import { useEffect, useState } from "react";

import { useLocation } from "react-router-dom";
import { ChevronLeft, Code, FileText, Lock, Network, Users } from "lucide-react";

import { cn } from "@/lib/utils";
import { useUIStore } from "@/store/useUIStore";

import { BotzvnLogo } from "../icons";
import { registry } from "../../lib/registry";
import { MenuSection, type MenuItem } from "./MenuSection";
import { ProfileLimitDialog } from "../../features/profiles/components/ProfileLimitDialog";

const coreMenuItems = [
  { icon: FileText, label: "Profiles", path: "/" },
  { icon: Network, label: "Proxy", path: "/proxy" },
  { icon: Users, label: "Groups", path: "/groups" },
  { icon: Code, label: "API", path: "/developer" },
];

function getMenuSections() {
  const extensionItems: MenuItem[] = [];

  for (const item of registry.getMenuItems()) {
    const hasAccess = registry.hasPermission(item.permissions);
    const showAsTeaser = !hasAccess && (item.visibility === "teaser" || item.alwaysShow);
    const shouldShow = hasAccess || showAsTeaser;

    if (!shouldShow) {
      continue;
    }

    const badge = item.badge || (showAsTeaser ? "LOCK" : undefined);

    extensionItems.push({
      ...item,
      teaser: showAsTeaser,
      badge,
    });
  }

  const mainItems = [...coreMenuItems, ...extensionItems.filter((item) => !item.section || item.section === "main")];

  const sectionOrder = ["efficiency", "other"];
  const extraSections = [];

  for (const section of sectionOrder) {
    const items = extensionItems.filter((item) => item.section === section);

    if (items.length > 0) {
      extraSections.push({
        key: section,
        title: section,
        items,
      });
    }
  }

  const sections = [{ key: "main", title: undefined, items: mainItems as MenuItem[] }, ...extraSections];

  return sections;
}

export function Sidebar() {
  const [_, setTick] = useState(0);
  const [showLockModal, setShowLockModal] = useState(false);

  const toggleSidebar = useUIStore((s) => s.toggleSidebar);
  const isSidebarExpanded = useUIStore((s) => s.isSidebarExpanded);
  const isMobileSidebarOpen = useUIStore((s) => s.isMobileSidebarOpen);
  const toggleMobileSidebar = useUIStore((s) => s.toggleMobileSidebar);

  const location = useLocation();

  const brand = registry.getBrand();
  const title = brand?.title || "BOT";
  const BrandIcon = brand?.icon || BotzvnLogo;
  const titleAccent = brand?.titleAccent ?? "zVN";
  const subtitle = brand?.subtitle ?? "Browser Manager";

  useEffect(() => {
    const unsubscribe = registry.subscribe(() => setTick((t) => t + 1));
    return () => {
      unsubscribe();
    };
  }, []);

  return (
    <>
      {isMobileSidebarOpen && <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm transition-opacity md:hidden" onClick={toggleMobileSidebar} />}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex h-full flex-col bg-white/95 shadow-xl backdrop-blur-md transition-all duration-300 md:relative md:z-20 md:bg-white/80 md:shadow-[4px_0_24px_rgba(0,0,0,0.02)] dark:bg-slate-900/95 md:dark:bg-slate-800/80",
          isSidebarExpanded ? "w-[80%] md:w-54" : "w-[80%] md:w-18",
          isMobileSidebarOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0",
        )}
      >
        <div className={cn("z-10 flex h-16 items-center shadow-[0_2px_10px_-4px_rgba(0,0,0,0.1)]", isSidebarExpanded ? "px-4" : "px-4 md:justify-center md:px-0")}>
          <div
            className={cn(
              "text-primary dark:text-primary/80 flex w-full min-w-0 items-center transition-all duration-300",
              isSidebarExpanded ? "justify-center gap-3" : "justify-center gap-3 md:gap-0",
            )}
          >
            <div className="flex flex-shrink-0 items-center justify-center">
              <BrandIcon className="h-8 w-8 drop-shadow-sm" />
            </div>
            <div className={cn("flex min-w-0 flex-col justify-center overflow-hidden", !isSidebarExpanded && "md:hidden")}>
              <span className="truncate text-xl leading-none font-bold tracking-normal text-slate-900 dark:text-slate-50">
                {title}
                {titleAccent ? <span className="bg-gradient-to-r from-[#71B9FF] to-[#348DFE] bg-clip-text text-transparent">{titleAccent}</span> : null}
              </span>
              {subtitle ? (
                <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[9px] leading-none font-bold text-slate-500 uppercase dark:text-slate-400">
                  <span className="bg-primary/50 h-px w-4 shrink-0 rounded-full" />
                  <span className="truncate">{subtitle}</span>
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <button
          onClick={toggleSidebar}
          className="text-primary absolute top-1/2 -right-3 z-30 hidden h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0 bg-white shadow-[0_2px_8px_rgb(0,0,0,0.08)] transition-all hover:scale-110 hover:bg-slate-50 hover:shadow-[0_4px_12px_rgb(0,0,0,0.12)] md:flex dark:bg-slate-800 dark:hover:bg-slate-700"
        >
          <ChevronLeft className={cn("h-3.5 w-3.5 transition-transform duration-300", !isSidebarExpanded && "rotate-180")} />
        </button>

        <nav className="custom-scrollbar flex-1 space-y-6 overflow-y-auto px-3 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {getMenuSections().map((section) => (
            <MenuSection key={section.key} title={section.title} items={section.items} isExpanded={isSidebarExpanded} currentPath={location.pathname} onTeaserClick={() => setShowLockModal(true)} />
          ))}
        </nav>
      </aside>

      <ProfileLimitDialog open={showLockModal} onClose={() => setShowLockModal(false)} limitType="feature" />
    </>
  );
}
