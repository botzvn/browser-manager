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
  routeMiddleware: RouteMiddleware;
  runtimeManager: typeof defaultContext.runtimeManager;
}

export interface CreateAppOptions {
  cdpBridge?: typeof defaultContext.cdpBridge;
  clipboardBridge?: typeof defaultContext.clipboardBridge;
  errorHandler?: ErrorHandler;
  globalMiddleware?: RequestHandler[];
  notFoundHandler?: RequestHandler;
  routeMiddleware?: RouteMiddleware;
  routePlugins?: RoutePlugin[];
  runtimeManager?: typeof defaultContext.runtimeManager;
  sidecarHost?: SidecarHost;
  sidecarUpdater?: SidecarUpdater;
  vncBridge?: typeof defaultContext.vncBridge;
}

export interface CreatedApp {
  app: Express;
  cdpBridge: typeof defaultContext.cdpBridge;
  clipboardBridge: typeof defaultContext.clipboardBridge;
  runtimeManager: typeof defaultContext.runtimeManager;
  sidecarHost?: SidecarHost;
  sidecarUpdater?: SidecarUpdater;
  vncBridge: typeof defaultContext.vncBridge;
}

export interface RuntimeApp extends Express {
  cdpBridge: CreatedApp['cdpBridge'];
  clipboardBridge: CreatedApp['clipboardBridge'];
  runtimeManager: CreatedApp['runtimeManager'];
  sidecarHost?: SidecarHost;
  sidecarUpdater?: SidecarUpdater;
  vncBridge: CreatedApp['vncBridge'];
}
