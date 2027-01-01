import { useEffect, useState } from 'react';

import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, Code, FileText, Network, Server, Settings, Users } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useUIStore } from '@/store/useUIStore';

import { BotzvnLogo } from '../icons';
import { MenuSection } from './MenuSection';
import { registry } from '../../lib/registry';
import { ProfileLimitDialog } from '../../features/profiles/components/ProfileLimitDialog';

import type { MenuItem } from './MenuSection';

const coreMenuItems = [
  { icon: FileText, label: 'Profiles', path: '/profiles' },
  { icon: Network, label: 'Proxy', path: '/proxy' },
  { icon: Users, label: 'Groups', path: '/groups' },
  { icon: Code, label: 'API', path: '/developer' },
  { icon: Server, label: 'Workers', path: '/workers', alwaysShow: true },
  { icon: Settings, label: 'Settings', path: '/settings', alwaysShow: true },
];


function getMenuSections() {
  const extensionItems: MenuItem[] = [];

  for (const item of registry.getMenuItems()) {
    const hasAccess = registry.hasPermission(item.permissions);
    const showAsTeaser = !hasAccess && (item.visibility === 'teaser' || item.alwaysShow);
    const shouldShow = hasAccess || showAsTeaser;

    if (!shouldShow) {
      continue;
    }

    const badge = item.badge || (showAsTeaser ? 'LOCK' : undefined);

    extensionItems.push({
      ...item,
      badge,
      teaser: showAsTeaser,
    });
  }

  const agentItems = extensionItems.filter((item) => item.section === 'agents');
  const mainItems = [...coreMenuItems, ...extensionItems.filter((item) => !item.section || item.section === 'main')];

  const sectionOrder = ['efficiency', 'other'];
  const extraSections = [];

  for (const section of sectionOrder) {
    const items = extensionItems.filter((item) => item.section === section);

    if (items.length > 0) {
      extraSections.push({
        items,
        key: section,
        title: section,
      });
    }
  }

  const sections: { items: MenuItem[]; key: string; title?: string }[] = [];

  if (agentItems.length > 0) {
    sections.push({
      items: agentItems as MenuItem[],
      key: 'agents',
      title: 'agents',
    });

    sections.push({
      items: mainItems as MenuItem[],
      key: 'main',
      title: 'browser',
    });
  } else {
    sections.push({
      items: mainItems as MenuItem[],
      key: 'main',
      title: undefined,
    });
  }

  sections.push(...extraSections);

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

  const navigate = useNavigate();

  const { t } = useTranslation();

  const brand = registry.getBrand();

  const title = brand?.title || 'BOT';

  const BrandIcon = brand?.icon || BotzvnLogo;

  const titleAccent = brand?.titleAccent ?? 'zVN';

  const subtitle = brand?.subtitle ?? 'Agent Manager';

  const handleLogoClick = () => {
    if (isMobileSidebarOpen) {
      toggleMobileSidebar();
    }
    navigate(registry.getDefaultPath());
  };

  useEffect(() => {
    const unsubscribe = registry.subscribe(() => setTick((t) => t + 1));
    return () => {
      unsubscribe();
    };
  }, []);

  return (
    <>
      {isMobileSidebarOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm transition-opacity md:hidden"
          onClick={toggleMobileSidebar}
        />
      )}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex h-full flex-col border-r border-slate-200/60 bg-white/95 shadow-xl backdrop-blur-md transition-all duration-300 md:relative md:z-20 md:bg-white/90 md:shadow-[4px_0_24px_rgba(0,0,0,0.01)] dark:border-slate-800/80 dark:bg-slate-900/95',
          isSidebarExpanded ? 'w-[80%] md:w-54' : 'w-[80%] md:w-18',
          isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
        )}
      >
        <div
          className="z-10 flex h-14 shrink-0 cursor-pointer items-center gap-3 border-b border-slate-200/60 px-5 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.05)] transition-all duration-300 hover:opacity-85 dark:border-slate-800/80"
          onClick={handleLogoClick}
          role="button"
          tabIndex={0}
          title={t('common.home', 'Home')}
        >
          <div className="flex flex-shrink-0 items-center justify-center">
            <BrandIcon className="h-8 w-8 drop-shadow-sm" />
          </div>
          {isSidebarExpanded && (
            <div className="flex min-w-0 flex-col justify-center overflow-hidden">
              <span className="truncate text-xl leading-none font-bold tracking-normal text-slate-900 dark:text-slate-50">
                {title}
                {titleAccent ? (
                  <span className="from-gradient-end to-primary bg-gradient-to-r bg-clip-text text-transparent">
                    {titleAccent}
                  </span>
                ) : null}
              </span>
              {subtitle ? (
                <span className="mt-1.5 flex min-w-0 items-center gap-1 text-[8px] leading-none font-extrabold tracking-wider text-slate-400 uppercase dark:text-slate-500">
                  <span className="h-px w-3 shrink-0 rounded-full bg-slate-200 dark:bg-slate-800" />
                  <span className="truncate">{subtitle}</span>
                </span>
              ) : null}
            </div>
          )}
        </div>

        <div
          className="group absolute top-0 right-[-6px] bottom-0 z-30 hidden w-3 cursor-pointer items-center justify-center md:flex"
          onClick={toggleSidebar}
        >
          {/* Vertical highlight line on hover (1px width) */}
          <div className="absolute top-0 bottom-0 left-[6px] w-[1px] bg-transparent transition-colors duration-200 group-hover:bg-slate-300/60 dark:group-hover:bg-slate-700/60" />

          {/* Collapsible toggle indicator */}
          <div className="absolute top-1/2 left-[5px] z-40 flex h-8 w-3.5 -translate-y-1/2 items-center justify-center rounded-r-md border border-l-0 border-slate-200 bg-white text-slate-500 opacity-0 shadow-[2px_2px_6px_rgba(0,0,0,0.06)] transition-all duration-200 group-hover:opacity-100 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700">
            <ChevronLeft
              className={cn('h-3 w-3 transition-transform duration-300', !isSidebarExpanded && 'rotate-180')}
            />
          </div>
        </div>

        <nav className="custom-scrollbar flex-1 space-y-1 overflow-y-auto px-4 py-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {getMenuSections().map((section, idx) => (
            <MenuSection
              currentPath={location.pathname}
              isExpanded={isSidebarExpanded}
              isFirstSection={idx === 0}
              items={section.items}
              key={section.key}
              onTeaserClick={() => setShowLockModal(true)}
              title={section.title}
            />
          ))}
        </nav>
      </aside>

      <ProfileLimitDialog limitType="feature" onClose={() => setShowLockModal(false)} open={showLockModal} />
    </>
  );
}
