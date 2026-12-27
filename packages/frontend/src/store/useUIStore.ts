import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type CanvasMode = 'hand' | 'select';

interface UIState {
  // Sidebar / Theme
  isSidebarExpanded: boolean;
  toggleSidebar: () => void;
  isMobileSidebarOpen: boolean;
  toggleMobileSidebar: () => void;
  isDarkMode: boolean;
  toggleDarkMode: () => void;

  // Automation layout UI
  showLogsPanel: boolean;
  showVariablesPanel: boolean;
  showVariablesDialog: boolean;
  toggleLogsPanel: () => void;
  toggleVariablesPanel: () => void;
  toggleVariablesDialog: () => void;

  // Canvas interaction mode
  canvasMode: CanvasMode;
  setCanvasMode: (mode: CanvasMode) => void;

  // Page Header
  pageTitle: string;
  setPageTitle: (title: string) => void;
  breadcrumbs: { label: string; path?: string; onClick?: () => void }[];
  setBreadcrumbs: (breadcrumbs: { label: string; path?: string; onClick?: () => void }[]) => void;
  // Settings
  autoOpenViewer: boolean;
  setAutoOpenViewer: (autoOpen: boolean) => void;
  experimentalMode: boolean;
  setExperimentalMode: (enabled: boolean) => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      // Sidebar / Theme
      isSidebarExpanded: true,
      toggleSidebar: () => set((state) => ({ isSidebarExpanded: !state.isSidebarExpanded })),
      isMobileSidebarOpen: false,
      toggleMobileSidebar: () => set((state) => ({ isMobileSidebarOpen: !state.isMobileSidebarOpen })),
      isDarkMode: false,
      toggleDarkMode: () => {
        set((state) => {
          const newMode = !state.isDarkMode;
          if (newMode) {
            document.documentElement.classList.add('dark');
          } else {
            document.documentElement.classList.remove('dark');
          }
          return { isDarkMode: newMode };
        });
      },

      // Automation layout UI
      showLogsPanel: false,
      showVariablesPanel: false,
      showVariablesDialog: false,
      toggleLogsPanel: () => set((s) => ({ showLogsPanel: !s.showLogsPanel })),
      toggleVariablesPanel: () => set((s) => ({ showVariablesPanel: !s.showVariablesPanel })),
      toggleVariablesDialog: () => set((s) => ({ showVariablesDialog: !s.showVariablesDialog })),

      // Canvas mode — not persisted, always starts in hand mode
      canvasMode: 'hand' as CanvasMode,
      setCanvasMode: (mode) => set({ canvasMode: mode }),

      // Page Header
      pageTitle: '',
      setPageTitle: (title: string) => set({ pageTitle: title, breadcrumbs: [] }),
      breadcrumbs: [],
      setBreadcrumbs: (breadcrumbs: { label: string; path?: string; onClick?: () => void }[]) =>
        set({ breadcrumbs, pageTitle: '' }),

      // Settings
      autoOpenViewer: true,
      setAutoOpenViewer: (autoOpenViewer) => set({ autoOpenViewer }),
      experimentalMode: false,
      setExperimentalMode: (experimentalMode) => set({ experimentalMode }),
    }),
    {
      name: 'botzvn-ui-storage', // unique name for localStorage keys
      partialize: (state) => ({
        autoOpenViewer: state.autoOpenViewer,
        experimentalMode: state.experimentalMode,
        isDarkMode: state.isDarkMode,
        isSidebarExpanded: state.isSidebarExpanded,
      }), // persist theme, sidebar, and settings
    },
  ),
);
