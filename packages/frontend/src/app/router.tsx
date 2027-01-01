import { useEffect, useState } from 'react';

import { Navigate, Outlet, Route, Routes } from 'react-router-dom';

import { Header } from '@/components/layout/Header';
import { Sidebar } from '@/components/layout/Sidebar';

import { registry } from '../lib/registry';
import { ProxyPage } from '../features/proxy/ProxyPage.page';
import { WorkersPage } from '../features/workers/WorkersPage';
import { ApiDocsPage } from '../features/api-docs/ApiDocsPage';
import { GroupsPage } from '../features/groups/GroupsPage.page';
import { SettingsPage } from '../features/settings/SettingsPage';
import { ProfilesPage } from '../features/profiles/pages/profiles';
import { ProfileEditor } from '../features/profiles/pages/profile-editor';
import { GoogleAuthCallbackPage } from '../features/auth/GoogleAuthCallbackPage';
import { ProfileViewerPage } from '../features/profiles/pages/ProfileViewerPage';
import { ProfileSessionViewerPage } from '../features/profiles/pages/ProfileSessionViewerPage';


function MainLayout() {
  return (
    <div className="text-foreground flex h-screen w-screen overflow-hidden font-sans text-sm antialiased">
      <Sidebar />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Header />
        <main className="custom-scrollbar min-h-0 w-full min-w-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
          <Outlet />
        </main>
      </div>
    </div>
  );
}


export function AppRouter() {
  const [, setTick] = useState(0);

  useEffect(() => {
    const unsubscribe = registry.subscribe(() => setTick((t) => t + 1));

    return () => {
      unsubscribe();
    };
  }, []);

  const extensionRoutes = registry.getRoutes();
  const mainRoutes = extensionRoutes.filter((r: any) => r.layout !== 'empty');
  const emptyRoutes = extensionRoutes.filter((r: any) => r.layout === 'empty');

  const AuthWrapper = registry.getAuthWrapper();

  return (
    <Routes>
      <Route
        element={
          <AuthWrapper>
            <MainLayout />
          </AuthWrapper>
        }
        path="/"
      >
        <Route element={<Navigate replace to={registry.getDefaultPath()} />} index />
        <Route element={<ProfilesPage />} path="profiles" />
        <Route element={<ProfileEditor />} path="profile/create" />
        <Route element={<ProfileEditor />} path="profile/edit/:id" />
        <Route element={<ProxyPage />} path="proxy" />
        <Route element={<GroupsPage />} path="groups" />
        <Route element={<ApiDocsPage />} path="developer" />
        <Route element={<WorkersPage />} path="workers" />
        <Route element={<SettingsPage />} path="settings" />

        {mainRoutes.map((route: any, idx: number) => (
          <Route element={route.element} index={route.index} key={`main-${idx}`} path={route.path}>
            {route.children?.map((child: any, childIdx: number) => (
              <Route element={child.element} index={child.index} key={`main-child-${childIdx}`} path={child.path} />
            ))}
          </Route>
        ))}
      </Route>

      <Route
        element={
          <AuthWrapper>
            <ProfileViewerPage />
          </AuthWrapper>
        }
        path="profile/view/:id"
      />

      <Route
        element={
          <AuthWrapper>
            <ProfileSessionViewerPage />
          </AuthWrapper>
        }
        path="profile/session-view/:contextId"
      />

      <Route element={<GoogleAuthCallbackPage />} path="/auth" />

      {emptyRoutes.map((route: any, idx: number) => (
        <Route element={route.element} index={route.index} key={`empty-${idx}`} path={route.path}>
          {route.children?.map((child: any, childIdx: number) => (
            <Route element={child.element} index={child.index} key={`empty-child-${childIdx}`} path={child.path} />
          ))}
        </Route>
      ))}
      <Route element={<Navigate replace to="/" />} path="*" />
    </Routes>
  );
}
