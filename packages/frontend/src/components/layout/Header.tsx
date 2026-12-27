import * as React from 'react';

import { Home, Menu } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { useUIStore } from '@/store/useUIStore';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink } from '@/components/ui/breadcrumb';
import { BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';

import { LanguageSwitcher } from '../LanguageSwitcher';
import { SystemStorageIndicator } from './SystemStorageIndicator';


export function Header() {
  const navigate = useNavigate();
  const pageTitle = useUIStore((s) => s.pageTitle);
  const breadcrumbs = useUIStore((s) => s.breadcrumbs);

  const displayCrumbs = breadcrumbs && breadcrumbs.length > 0 ? breadcrumbs : pageTitle ? [{ label: pageTitle }] : [];

  return (
    <header className="z-10 !mr-0 flex h-14 !w-full shrink-0 items-center justify-between bg-white/60 px-4 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.1)] backdrop-blur-md md:px-6 dark:bg-slate-800/60">
      <div className="flex items-center gap-2 md:gap-4">
        <button
          className="flex h-8 w-10 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 md:hidden dark:text-slate-400 dark:hover:bg-slate-700"
          onClick={useUIStore((s) => s.toggleMobileSidebar)}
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
        <SystemStorageIndicator />
        <LanguageSwitcher />
      </div>
    </header>
  );
}
