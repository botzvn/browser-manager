import * as React from 'react';

import { useNavigate } from 'react-router-dom';
import { Home, Menu, Moon, Sun } from 'lucide-react';

import { registry } from '@/lib/registry';
import { Button } from '@/components/ui/button';
import { useUIStore } from '@/store/useUIStore';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink } from '@/components/ui/breadcrumb';
import { BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';

import { LanguageSwitcher } from '../LanguageSwitcher';
import { UpdateStatusIndicator } from './UpdateStatusIndicator';
import { WorkerStatusIndicator } from './WorkerStatusIndicator';
import { SystemStorageIndicator } from './SystemStorageIndicator';


export function Header() {
  const navigate = useNavigate();
  const isDarkMode = useUIStore((s) => s.isDarkMode);
  const toggleDarkMode = useUIStore((s) => s.toggleDarkMode);
  const toggleMobileSidebar = useUIStore((s) => s.toggleMobileSidebar);
  const pageTitle = useUIStore((s) => s.pageTitle);
  const breadcrumbs = useUIStore((s) => s.breadcrumbs);

  const displayCrumbs = breadcrumbs && breadcrumbs.length > 0 ? breadcrumbs : pageTitle ? [{ label: pageTitle }] : [];

  return (
    <header className="z-10 !mr-0 flex h-14 !w-full shrink-0 items-center justify-between border-b border-slate-200/60 bg-white/90 px-2 !pr-2 backdrop-blur-md sm:px-4 sm:!pr-4 md:px-6 md:!pr-6 dark:border-slate-800/80 dark:bg-slate-900/95">
      <div className="flex items-center gap-2 md:gap-4">
        <button
          className="flex h-8 w-10 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 md:hidden dark:text-slate-400 dark:hover:bg-slate-700"
          onClick={toggleMobileSidebar}
          type="button"
        >
          <Menu className="h-5 w-5" />
        </button>
        {displayCrumbs.length > 0 && (
          <Breadcrumb className="hidden md:flex">
            <BreadcrumbList className="flex-nowrap">
              {displayCrumbs.map((crumb, index) => {
                const isLast = index === displayCrumbs.length - 1;

                const content =
                  crumb.label === 'Trang chủ' ? (
                    <Home className="h-4 w-4" />
                  ) : (
                    <span className="inline-block max-w-[150px] truncate align-bottom sm:max-w-[300px]">
                      {crumb.label}
                    </span>
                  );

                return (
                  <React.Fragment key={index}>
                    <BreadcrumbItem className="min-w-0">
                      {isLast ? (
                        <BreadcrumbPage className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                          {content}
                        </BreadcrumbPage>
                      ) : (
                        <BreadcrumbLink
                          className="cursor-pointer text-slate-500 transition-colors hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                          onClick={() => (crumb.onClick ? crumb.onClick() : crumb.path && navigate(crumb.path))}
                        >
                          {content}
                        </BreadcrumbLink>
                      )}
                    </BreadcrumbItem>
                    {!isLast && <BreadcrumbSeparator />}
                  </React.Fragment>
                );
              })}
            </BreadcrumbList>
          </Breadcrumb>
        )}
      </div>

      <div className="flex items-center gap-2">
        <WorkerStatusIndicator />
        <UpdateStatusIndicator />
        <SystemStorageIndicator />
        <div className="mx-1 h-5 w-px bg-slate-200/60 dark:bg-slate-800/80" />
        <LanguageSwitcher />
        <Button
          aria-label="Toggle dark mode"
          className="text-muted-foreground hover:bg-primary/5 hover:text-primary dark:hover:text-primary/80 h-8 w-8 rounded-full dark:hover:bg-slate-800/60"
          onClick={toggleDarkMode}
          size="icon"
          variant="ghost"
        >
          {isDarkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>
        {registry.renderSlot('header-user')}
      </div>
    </header>
  );
}
