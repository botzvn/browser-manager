import * as React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { cn } from "@/lib/utils";
import { useUIStore } from "@/store/useUIStore";

export interface MenuItem {
  icon: React.ElementType;
  label: string;
  path?: string;
  badge?: string;
  active?: boolean;
  section?: string;
  permissions?: string[];
  alwaysShow?: boolean;
  visibility?: "hidden" | "teaser" | "visible";
  teaser?: boolean;
}

interface MenuSectionProps {
  title?: string;
  items: MenuItem[];
  isExpanded: boolean;
  currentPath?: string;
  onTeaserClick: () => void;
}

export function MenuSection({ title, items, isExpanded, currentPath, onTeaserClick }: MenuSectionProps) {
  const { t } = useTranslation("sidebar");

  const isActive = (itemPath?: string) => {
    if (!itemPath || !currentPath) return false;
    if (itemPath === "/") {
      return currentPath === "/" || currentPath === "/profile/create" || currentPath.startsWith("/profile/edit/");
    }
    return currentPath === itemPath || currentPath.startsWith(itemPath + "/");
  };

  return (
    <div>
      {title && <h4 className={cn("mb-2 px-2 text-xs font-semibold tracking-wider text-slate-400 uppercase", !isExpanded && "md:hidden")}>{t(`sections.${title.toLowerCase()}`, title)}</h4>}
      <ul className="space-y-1">
        {items.map((item, idx) => {
          const active = isActive(item.path) || item.active;
          return (
            <li key={idx}>
              <Link
                to={item.path || "#"}
                onClick={(e) => {
                  if (item.teaser) {
                    e.preventDefault();
                    onTeaserClick();
                  } else if (!item.path) {
                    e.preventDefault();
                  }

                  if (!item.teaser && item.path) {
                    const store = useUIStore.getState();
                    if (store.isMobileSidebarOpen) {
                      store.toggleMobileSidebar();
                    }
                  }
                }}
                className={cn(
                  "group flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-200",
                  active
                    ? "bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary/80"
                    : "hover:text-primary dark:hover:text-primary/80 text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-700/50",
                  item.teaser && !active && "text-slate-500 dark:text-slate-400",
                  !isExpanded && "md:justify-center md:px-0",
                )}
                title={!isExpanded && typeof t(`items.${item.label}`, item.label) === "string" ? `${t(`items.${item.label}`, item.label)}${item.teaser ? " - Test" : ""}` : undefined}
              >
                <item.icon className={cn("h-5 w-5 flex-shrink-0 transition-transform group-hover:scale-110", active && "text-primary dark:text-primary/80")} />
                <div className={cn("flex flex-1 items-center justify-between", !isExpanded && "md:hidden")}>
                  <span>{typeof t(`items.${item.label}`, item.label) === "string" ? t(`items.${item.label}`, item.label) : item.label}</span>
                  {item.badge && (
                    <span className={cn("rounded-sm px-1.5 py-0.5 text-[10px] font-bold text-white", item.teaser ? "bg-slate-400 dark:bg-slate-600" : "bg-orange-500")}>{item.badge}</span>
                  )}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
