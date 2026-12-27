import * as React from "react";

import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { useUIStore } from "@/store/useUIStore";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export interface MenuItem {
  active?: boolean;
  alwaysShow?: boolean;
  badge?: string;
  countBadge?: number;
  icon: React.ElementType;
  id?: string;
  label: string;
  path?: string;
  permissions?: string[];
  section?: string;
  statusText?: string;
  teaser?: boolean;
  translateLabel?: boolean;
  visibility?: "hidden" | "teaser" | "visible";
  onClick?: () => void;
}

export interface MenuSectionProps {
  currentPath?: string;
  isExpanded: boolean;
  isFirstSection?: boolean;
  items: MenuItem[];
  title?: string;
  translateTitle?: boolean;
  onTeaserClick?: () => void;
}


export function MenuSection({
  currentPath,
  isExpanded,
  items,
  title,
  isFirstSection = false,
  translateTitle = true,
  onTeaserClick,
}: MenuSectionProps) {
  const { t } = useTranslation("sidebar");

  const isActive = (itemPath?: string) => {
    if (!itemPath || !currentPath) return false;
    if (itemPath === "/profiles" || itemPath === "/") {
      return (
        currentPath === "/profiles" ||
        currentPath === "/profile/create" ||
        currentPath.startsWith("/profile/edit/")
      );
    }
    return currentPath === itemPath || currentPath.startsWith(itemPath + "/");
  };

  const resolvedTitle = title
    ? translateTitle
      ? t(`sections.${title.toLowerCase()}`, title)
      : title
    : undefined;

  return (
    <div className="space-y-0.5">
      {!isFirstSection && (
        <div className="my-2.5 flex h-4 items-center gap-2 px-1">
          {isExpanded && resolvedTitle ? (
            <>
              <span className="shrink-0 text-[10px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
                {resolvedTitle}
              </span>
              <div className="flex-1 border-t border-slate-200/70 dark:border-slate-800/80" />
            </>
          ) : (
            <div className="w-8 border-t border-slate-200/70 dark:border-slate-800/80" />
          )}
        </div>
      )}
      <div className="space-y-0.5">
        {items.map((item, idx) => {
          const active = Boolean(isActive(item.path) || item.active);
          const translatedLabel = item.translateLabel === false ? item.label : t(`items.${item.label}`, item.label);
          const label = typeof translatedLabel === "string" ? translatedLabel : item.label;
          const Icon = item.icon;
          const itemKey = item.id || item.path || idx;

          const itemClassName = cn(
            "group flex h-9 cursor-pointer items-center rounded-md px-3 text-[13px] transition-all",
            isExpanded ? "w-full gap-2.5 text-left" : "relative w-10",
            active
              ? "bg-primary-gradient text-primary-foreground shadow-sm transition-shadow hover:shadow-[inset_0_0_0_100px_rgba(255,255,255,0.1)]"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
            item.teaser && !active && "opacity-50",
          );

          const innerContent = (
            <>
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0 transition-transform group-hover:scale-105",
                  active ? "text-primary-foreground/95" : "text-muted-foreground group-hover:text-foreground",
                )}
              />
              {isExpanded && <span className="truncate">{label}</span>}
              {isExpanded && item.statusText && <span className="ml-auto text-[10px] opacity-75">{item.statusText}</span>}
              {isExpanded && item.badge && (
                <span
                  className={cn(
                    "ml-auto shrink-0 rounded px-1 py-0.5 text-[8px] font-bold tracking-wide text-white",
                    item.teaser ? "bg-slate-400 dark:bg-slate-600" : "bg-orange-500",
                  )}
                >
                  {item.badge}
                </span>
              )}
              {typeof item.countBadge === "number" && item.countBadge > 0 && (
                <span
                  className={cn(
                    "rounded-full bg-amber-500 font-bold text-white shadow-2xs",
                    isExpanded
                      ? "py-0.2 ml-auto px-1.5 text-[10px]"
                      : "absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center px-1 text-[9px]",
                  )}
                >
                  {item.countBadge}
                </span>
              )}
            </>
          );

          const buttonContent = item.path ? (
            <Link
              className={itemClassName}
              key={itemKey}
              onClick={(e) => {
                if (item.teaser) {
                  e.preventDefault();
                  onTeaserClick?.();
                  return;
                }
                item.onClick?.();
                const store = useUIStore.getState();
                if (store.isMobileSidebarOpen) {
                  store.toggleMobileSidebar();
                }
              }}
              to={item.path}
            >
              {innerContent}
            </Link>
          ) : (
            <button
              className={itemClassName}
              key={itemKey}
              onClick={() => {
                if (item.teaser) {
                  onTeaserClick?.();
                  return;
                }
                item.onClick?.();
                const store = useUIStore.getState();
                if (store.isMobileSidebarOpen) {
                  store.toggleMobileSidebar();
                }
              }}
              type="button"
            >
              {innerContent}
            </button>
          );

          if (!isExpanded) {
            return (
              <Tooltip key={itemKey}>
                <TooltipTrigger asChild>{buttonContent}</TooltipTrigger>
                <TooltipContent side="right">
                  <p className="text-xs">
                    {label}
                    {item.teaser ? " - Lock" : ""}
                  </p>
                </TooltipContent>
              </Tooltip>
            );
          }

          return buttonContent;
        })}
      </div>
    </div>
  );
}
