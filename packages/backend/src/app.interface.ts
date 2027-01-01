import type * as defaultContext from './context.js';
import type { SidecarHost } from './modules/sidecar/sidecar-host.js';
import type { SidecarUpdater } from './modules/sidecar/sidecar-updater.js';
import type { Express, NextFunction, Request, RequestHandler, Response, Router } from 'express';

export type RouteMiddleware = Partial<
  Record<'external' | 'groups' | 'profiles' | 'proxy' | 'runtime', RequestHandler[]>
>;

export interface RoutePlugin {
  overridesCore: boolean;
  path: string;
  router: Router;
}

export interface ErrorHandler {
  (error: unknown, request: Request, response: Response, next: NextFunction): unknown;
}

export interface CreateApiRouterDependencies {
  contextManager: typeof defaultContext.contextManager;
  hostManager: typeof defaultContext.hostManager;
  profilesRepository: typeof defaultContext.profilesRepository;
  routeMiddleware: RouteMiddleware;
  runtimeManager: typeof defaultContext.runtimeManager;
  scheduler: typeof defaultContext.scheduler;
  viewerCursorHub: typeof defaultContext.viewerCursorHub;
}

export interface CreateAppOptions {
  cdpBridge?: typeof defaultContext.cdpBridge;
  clipboardBridge?: typeof defaultContext.clipboardBridge;
  contextManager?: typeof defaultContext.contextManager;
  errorHandler?: ErrorHandler;
  globalMiddleware?: RequestHandler[];
  hostManager?: typeof defaultContext.hostManager;
  notFoundHandler?: RequestHandler;
  profilesRepository?: typeof defaultContext.profilesRepository;
  routeMiddleware?: RouteMiddleware;
  routePlugins?: RoutePlugin[];
  runtimeCdpRouter?: typeof defaultContext.runtimeCdpRouter;
  runtimeManager?: typeof defaultContext.runtimeManager;
  scheduler?: typeof defaultContext.scheduler;
  sidecarHost?: SidecarHost;
  sidecarUpdater?: SidecarUpdater;
  viewerCursorHub?: typeof defaultContext.viewerCursorHub;
  vncBridge?: typeof defaultContext.vncBridge;
}

export interface CreatedApp {
  app: Express;
  cdpBridge: typeof defaultContext.cdpBridge;
  clipboardBridge: typeof defaultContext.clipboardBridge;
  contextManager: typeof defaultContext.contextManager;
  hostManager: typeof defaultContext.hostManager;
  runtimeCdpRouter: typeof defaultContext.runtimeCdpRouter;
  runtimeManager: typeof defaultContext.runtimeManager;
  sidecarHost?: SidecarHost;
  sidecarUpdater?: SidecarUpdater;
  vncBridge: typeof defaultContext.vncBridge;
}

export interface RuntimeApp extends Express {
  cdpBridge: CreatedApp['cdpBridge'];
  clipboardBridge: CreatedApp['clipboardBridge'];
  runtimeCdpRouter: CreatedApp['runtimeCdpRouter'];
  runtimeManager: CreatedApp['runtimeManager'];
  sidecarHost?: SidecarHost;
  sidecarUpdater?: SidecarUpdater;
  vncBridge: CreatedApp['vncBridge'];
}
