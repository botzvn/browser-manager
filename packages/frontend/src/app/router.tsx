import { Navigate, Outlet, Route, Routes } from "react-router-dom";

import { Header } from "@/components/layout/Header";
import { Sidebar } from "@/components/layout/Sidebar";

import { registry } from "../lib/registry";
import { ProxyPage } from "../features/proxy/ProxyPage.page";
import { ApiDocsPage } from "../features/api-docs/ApiDocsPage";
import { GroupsPage } from "../features/groups/GroupsPage.page";
import { ProfilesPage } from "../features/profiles/pages/profiles";
import { ProfileEditor } from "../features/profiles/pages/profile-editor";
import { GoogleAuthCallbackPage } from "../features/auth/GoogleAuthCallbackPage";
import { ProfileViewerPage } from "../features/profiles/pages/ProfileViewerPage";

function MainLayout() {
  return (
    <div className="bg-brand-gradient flex h-screen w-screen overflow-hidden font-sans text-sm text-cyan-900 antialiased dark:text-cyan-50">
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
  const extensionRoutes = registry.getRoutes();
  const mainRoutes = extensionRoutes.filter((r: any) => r.layout !== "empty");
  const emptyRoutes = extensionRoutes.filter((r: any) => r.layout === "empty");

  const AuthWrapper = registry.getAuthWrapper();

  return (
    <Routes>
      <Route
        path="/"
        element={
          <AuthWrapper>
            <MainLayout />
          </AuthWrapper>
        }
      >
        <Route index element={<ProfilesPage />} />
        <Route path="profile/create" element={<ProfileEditor />} />
        <Route path="profile/edit/:id" element={<ProfileEditor />} />
        <Route path="proxy" element={<ProxyPage />} />
        <Route path="groups" element={<GroupsPage />} />
        <Route path="developer" element={<ApiDocsPage />} />

        {mainRoutes.map((route: any, idx: number) => (
          <Route key={`main-${idx}`} path={route.path} element={route.element} index={route.index}>
            {route.children?.map((child: any, childIdx: number) => (
              <Route key={`main-child-${childIdx}`} path={child.path} element={child.element} index={child.index} />
            ))}
          </Route>
        ))}
      </Route>

      <Route
        path="profile/view/:id"
        element={
          <AuthWrapper>
            <ProfileViewerPage />
          </AuthWrapper>
        }
      />

      <Route path="/auth" element={<GoogleAuthCallbackPage />} />

      {emptyRoutes.map((route: any, idx: number) => (
        <Route key={`empty-${idx}`} path={route.path} element={route.element} index={route.index}>
          {route.children?.map((child: any, childIdx: number) => (
            <Route key={`empty-child-${childIdx}`} path={child.path} element={child.element} index={child.index} />
          ))}
        </Route>
      ))}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
