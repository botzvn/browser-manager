import React from "react";

import { ArrowLeft } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  showBack?: boolean;
}


export function PageHeader({ children, className, description, icon, showBack, title }: PageHeaderProps) {
  const location = useLocation();
  const navigate = useNavigate();

  const shouldShowBack = showBack !== undefined ? showBack : location.pathname !== "/";

  return (
    <div className={cn("sticky top-0 z-10 flex shrink-0 items-center justify-between border-0 bg-white/60 px-6 py-4 shadow-xs backdrop-blur-sm dark:bg-slate-900/40", className)}>
      <div className="flex items-center gap-3">
        {shouldShowBack && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate("/")}
            className="-ml-2 h-8 w-8 rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
        )}
        {icon && <span className="bg-primary/10 text-primary inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg shadow-sm">{icon}</span>}
        <div className="flex flex-col">
          <h1 className="text-lg leading-tight font-bold text-slate-900 dark:text-white">{title}</h1>
          {description && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{description}</p>}
        </div>
      </div>

      {children && <div className="flex items-center gap-2">{children}</div>}
    </div>
  );
}
