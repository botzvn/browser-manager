import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

import * as defaultContext from './context.js';
import { AppError, getErrorMessage } from './errors.js';
import { logger as getLogger } from './utils/logger.js';
import proxyRoutes from './modules/proxy/proxy.routes.js';
import setupRoutes from './modules/setup/setup.routes.js';
import groupRoutes from './modules/groups/groups.routes.js';
import { camelCaseJsonMiddleware } from './utils/api-case.js';
import { createMcpRouter } from './modules/mcp/mcp.routes.js';
import { developerDocs, openApiSpec } from './docs/openapi.js';
import { requireDatabase } from './middleware/db.middleware.js';
import { createMcpApiKeyRouter } from './modules/mcp/mcpApiKey.routes.js';
import { createRuntimeRoutes } from './modules/runtime/runtime.routes.js';
import { createSidecarRoutes } from './modules/sidecar/sidecar.routes.js';
import { createProfileRoutes } from './modules/profiles/profiles.routes.js';
import { createExternalApiRoutes } from './modules/external/externalApi.routes.js';
import { createWorkerBrowserInvoker } from './modules/mcp/worker-browser-invoker.js';

import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import type { CreateApiRouterDependencies, CreateAppOptions, CreatedApp, ErrorHandler } from './app.interface.js';

const logger = getLogger('core');


function createScalarDocsRouter(): Router {
  const router = express.Router();
  let scalarMiddleware: RequestHandler | null = null;

  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' ws: wss:; frame-ancestors 'self'",
    );
    next();
  });

  router.use(async (req: Request, res: Response, next: NextFunction) => {
    if (!scalarMiddleware) {
      const { apiReference } = await import('@scalar/express-api-reference');
      scalarMiddleware = apiReference({
        hideClientButton: true,
        hideDarkModeToggle: true,
        layout: 'modern',
        showDeveloperTools: 'never',
        theme: 'default',
        title: 'BotZVN Browser API',
        url: '/api/v1/openapi.json',
        agent: { disabled: true },
        mcp: { disabled: true },
      } as unknown as Parameters<typeof apiReference>[0]) as RequestHandler;
    }
    scalarMiddleware(req, res, next);
  });

  return router;
}


function createDocsJsonRouter(): Router {
  const router = express.Router();

  router.get('/', (_req: Request, res: Response) => {
    res.json(developerDocs);
  });

  return router;
}


function createOpenApiJsonRouter(): Router {
  const router = express.Router();

  router.get('/', (_req: Request, res: Response) => {
    res.json(openApiSpec);
  });

  return router;
}


function createApiRouter(dependencies: CreateApiRouterDependencies): Router {
  const { contextManager, hostManager, profilesRepository } = dependencies;
  const { routeMiddleware, runtimeManager, scheduler, viewerCursorHub } = dependencies;

  const apiRouter = express.Router();

  apiRouter.use('/', setupRoutes);

  const profileMws = [requireDatabase, ...(routeMiddleware.profiles || [])];
  const profileRoutes = createProfileRoutes({ runtimeManager });
  apiRouter.use('/profiles', ...profileMws, profileRoutes);

  const proxyMws = [requireDatabase, ...(routeMiddleware.proxy || [])];
  apiRouter.use('/proxy', ...proxyMws, proxyRoutes);

  const groupMws = [requireDatabase, ...(routeMiddleware.groups || [])];
  apiRouter.use('/groups', ...groupMws, groupRoutes);

  // Runtime hosts/contexts act on profiles, so they need the same access
  // context as profile routes before resolving a profile ID.
  const runtimeMws = [requireDatabase, ...(routeMiddleware.profiles || []), ...(routeMiddleware.runtime || [])];

  const runtimeRoutes = createRuntimeRoutes({
    contextManager,
    hostManager,
    runtimeManager,
    scheduler,
    viewerCursorHub,
    getProfileById: async (id, req) => {
      const accessContext = req?.profileAccessContext ?? {
        includeGuestProfiles: false,
        mode: 'guest',
        permissions: new Set(),
        userId: null,
      };
      return profilesRepository.get(accessContext, id);
    },
  });

  apiRouter.use('/', ...runtimeMws, runtimeRoutes);

  return apiRouter;
}


function createDefaultNotFoundHandler(): RequestHandler {
  return (req: Request, res: Response, _next: NextFunction) => {
    const isApiRoute = req.originalUrl.startsWith('/api/v1/') || req.originalUrl.startsWith('/open-api/v1/');
    if (isApiRoute) {
      res.status(404).json({ error: 'Route not found' });

      return;
    }

    const indexPath = path.resolve('public/index.html');
    if (fs.existsSync(indexPath)) {
      res.sendFile(indexPath);

      return;
    }

    res.status(404).json({ error: 'Route not found' });
  };
}


function createDefaultErrorHandler(): ErrorHandler {
  return (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) {
      if (error.status >= 500) logger.error(error);

      res.status(error.status).json({
        error: {
          code: error.code,
          message: error.message,
        },
      });

      return;
    }

    const errorRecord = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {};
    const rawStatus = errorRecord.status ?? errorRecord.statusCode;
    const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : 500;
    const code = typeof errorRecord.code === 'string' ? errorRecord.code : 'INTERNAL_ERROR';
    const errorMessage = status < 500 ? getErrorMessage(error) : 'Internal server error';

    if (status >= 500) logger.error(error);

    res.status(status).json({
      error: {
        code,
        message: errorMessage,
      },
    });
  };
}


export function createApp(options: CreateAppOptions = {}): CreatedApp {
  const { errorHandler, notFoundHandler } = options;
  const { cdpBridge = defaultContext.cdpBridge, clipboardBridge = defaultContext.clipboardBridge } = options;
  const { contextManager = defaultContext.contextManager, globalMiddleware = [] } = options;
  const { hostManager = defaultContext.hostManager, profilesRepository = defaultContext.profilesRepository } = options;
  const { routeMiddleware = {}, routePlugins = [], runtimeCdpRouter = defaultContext.runtimeCdpRouter } = options;
  const { sidecarHost, sidecarUpdater } = options;
  const { runtimeManager = defaultContext.runtimeManager, scheduler = defaultContext.scheduler } = options;
  const { viewerCursorHub = defaultContext.viewerCursorHub, vncBridge = defaultContext.vncBridge } = options;

  const app = express();

  if (sidecarHost) {
    // Proxy matching sidecar prefixes before body-parsing so binary/large payloads stream cleanly over UDS.
    app.use(sidecarHost.createProxyMiddleware());
  }

  app.use(express.json({ limit: '2mb' }));
  app.use(camelCaseJsonMiddleware);
  app.use(express.static(path.resolve('public')));

  for (const middleware of globalMiddleware) {
    app.use(middleware);
  }

  for (const plugin of routePlugins.filter((entry) => entry.overridesCore)) {
    app.use(plugin.path, plugin.router);
  }

  const apiRouter = createApiRouter({
    contextManager,
    hostManager,
    profilesRepository,
    routeMiddleware,
    runtimeManager,
    scheduler,
    viewerCursorHub,
  });

  if (sidecarHost) {
    app.use('/api/v1', createSidecarRoutes(sidecarHost, sidecarUpdater));
  }

  app.use('/api/v1', apiRouter);

  const externalMws = [requireDatabase, ...(routeMiddleware.external || [])];
  app.use('/open-api/v1', ...externalMws, createExternalApiRoutes({ runtimeManager }));

  app.use('/api/v1/docs', createDocsJsonRouter());
  app.use('/api/v1/openapi.json', createOpenApiJsonRouter());
  app.use('/api-docs', createScalarDocsRouter());

  for (const plugin of routePlugins.filter((entry) => !entry.overridesCore)) {
    app.use(plugin.path, plugin.router);
  }

  const workerUrl = process.env.BOTZVN_WORKER_URL?.trim();
  const workerToken = process.env.BOTZVN_WORKER_TOKEN?.trim() || '';

  const hasPluginMcpKeys = routePlugins.some((entry) => entry.path === '/api/v1/mcp');
  const hasPluginMcp = routePlugins.some((entry) => entry.path === '/mcp' || entry.path.startsWith('/mcp/'));

  if (!hasPluginMcpKeys) {
    app.use('/api/v1/mcp', requireDatabase, createMcpApiKeyRouter());
  }

  if (!hasPluginMcp) {
    app.use(
      '/mcp',
      createMcpRouter({
        invokeBrowserTool: workerUrl
          ? createWorkerBrowserInvoker({
              resolveWorker: async () => ({ id: 'default', token: workerToken, url: workerUrl }),
            })
          : undefined,
      }),
    );
  }

  app.use(notFoundHandler ?? createDefaultNotFoundHandler());
  app.use(errorHandler ?? createDefaultErrorHandler());

  return {
    app,
    cdpBridge,
    clipboardBridge,
    contextManager,
    hostManager,
    runtimeCdpRouter,
    runtimeManager,
    ...(sidecarHost ? { sidecarHost } : {}),
    ...(sidecarUpdater ? { sidecarUpdater } : {}),
    vncBridge,
  };
}
