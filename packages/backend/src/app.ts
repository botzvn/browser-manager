import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

import { config } from './config.js';
import * as defaultContext from './context.js';
import { AppError, getErrorMessage } from './errors.js';
import { logger as getLogger } from './utils/logger.js';
import proxyRoutes from './modules/proxy/proxy.routes.js';
import setupRoutes from './modules/setup/setup.routes.js';
import groupRoutes from './modules/groups/groups.routes.js';
import { camelCaseJsonMiddleware } from './utils/api-case.js';
import { createMcpRouter } from './modules/mcp/mcp.routes.js';
import { createSessionMiddleware } from './middleware/auth.js';
import { developerDocs, openApiSpec } from './docs/openapi.js';
import { requireDatabase } from './middleware/db.middleware.js';
import { createWorkerRoutes } from './modules/workers/workers.routes.js';
import { createMcpApiKeyRouter } from './modules/mcp/mcpApiKey.routes.js';
import { createSidecarRoutes } from './modules/sidecar/sidecar.routes.js';
import { createProfileRoutes } from './modules/profiles/profiles.routes.js';
import { createExternalApiRoutes } from './modules/external/externalApi.routes.js';
import { createWorkerBrowserInvoker } from './modules/mcp/worker-browser-invoker.js';
import { createRuntimeProxyRoutes } from './modules/runtime-proxy/runtime-proxy.routes.js';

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
  const { routeMiddleware, runtimeManager } = dependencies;
  const apiRouter = express.Router();

  apiRouter.use('/', setupRoutes);

  const profileMws = [requireDatabase, ...(routeMiddleware.profiles || [])];
  const profileRoutes = createProfileRoutes({ runtimeManager });
  apiRouter.use('/profiles', ...profileMws, profileRoutes);

  const proxyMws = [requireDatabase, ...(routeMiddleware.proxy || [])];
  apiRouter.use('/proxy', ...proxyMws, proxyRoutes);

  const groupMws = [requireDatabase, ...(routeMiddleware.groups || [])];
  apiRouter.use('/groups', ...groupMws, groupRoutes);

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
  const { globalMiddleware = [], routeMiddleware = {}, routePlugins = [] } = options;
  const { sidecarHost, sidecarUpdater } = options;
  const { runtimeManager = defaultContext.runtimeManager, vncBridge = defaultContext.vncBridge } = options;

  const app = express();

  if (sidecarHost) {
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

  const sessionMiddleware = createSessionMiddleware({ sidecarHost });

  const mergedRouteMiddleware = {
    ...routeMiddleware,
    groups: [sessionMiddleware, ...(routeMiddleware.groups || [])],
    profiles: [sessionMiddleware, ...(routeMiddleware.profiles || [])],
    proxy: [sessionMiddleware, ...(routeMiddleware.proxy || [])],
  };

  const apiRouter = createApiRouter({
    routeMiddleware: mergedRouteMiddleware,
    runtimeManager,
  });

  if (sidecarHost) {
    app.use('/api/v1', createSidecarRoutes(sidecarHost, sidecarUpdater, sessionMiddleware));
  }

  if (defaultContext.workersRepository) {
    app.use(
      '/api/v1',
      requireDatabase,
      createWorkerRoutes({
        authMiddleware: sessionMiddleware,
        runtimeManager,
        sidecarHost,
        workersRepository: defaultContext.workersRepository,
        resolvePolicy: async () => {
          if (!sidecarHost?.isReady()) {
            return { maxWorkers: 1, poolActive: false };
          }
          const active = sidecarHost.activeManifest;
          const hasPool = Boolean(active?.enabledFeatures?.includes('worker-pool'));
          if (!hasPool) {
            return { maxWorkers: 1, poolActive: false };
          }
          try {
            const policy = await sidecarHost.requestInternalJson<{ maxWorkers?: number; poolActive?: boolean }>(
              'POST',
              '/api/v1/worker-pool/internal/policy',
              {},
            );

            return {
              maxWorkers: Math.max(1, Math.trunc(policy?.maxWorkers ?? 1)),
              poolActive: Boolean(policy?.poolActive ?? true),
            };
          } catch {
            return { maxWorkers: 1, poolActive: true };
          }
        },
      }),
    );
  }

  app.use(
    '/api/v1',
    createRuntimeProxyRoutes({
      authMiddleware: sessionMiddleware,
      profilesRepository: defaultContext.profilesRepository,
      runtimeManager,
      workersRepository: defaultContext.workersRepository,
    }),
  );

  app.use('/api/v1', apiRouter);

  const externalMws = [requireDatabase, ...(routeMiddleware.external || [])];
  app.use('/open-api/v1', ...externalMws, createExternalApiRoutes({ runtimeManager }));

  app.use('/api/v1/docs', createDocsJsonRouter());
  app.use('/api/v1/openapi.json', createOpenApiJsonRouter());
  app.use('/api-docs', createScalarDocsRouter());

  for (const plugin of routePlugins.filter((entry) => !entry.overridesCore)) {
    app.use(plugin.path, plugin.router);
  }

  const hasPluginMcpKeys = routePlugins.some((entry) => entry.path === '/api/v1/mcp');
  const hasPluginMcp = routePlugins.some((entry) => entry.path === '/mcp' || entry.path.startsWith('/mcp/'));

  if (!hasPluginMcpKeys) {
    app.use('/api/v1/mcp', requireDatabase, createMcpApiKeyRouter({ authMiddleware: sessionMiddleware }));
  }

  if (!hasPluginMcp) {
    app.use(
      '/mcp',
      createMcpRouter({
        invokeBrowserTool: createWorkerBrowserInvoker({
          resolveWorker: async () => {
            if (defaultContext.workersRepository) {
              const worker = await defaultContext.workersRepository.getDefaultWithSecret();
              if (worker) {
                return { id: worker.id, token: worker.token, url: worker.url };
              }
            }
            if (config.workerUrl) {
              return { id: 'default', token: config.workerToken, url: config.workerUrl };
            }

            return null;
          },
        }),
      }),
    );
  }

  app.use(notFoundHandler ?? createDefaultNotFoundHandler());
  app.use(errorHandler ?? createDefaultErrorHandler());

  return {
    app,
    cdpBridge,
    clipboardBridge,
    runtimeManager,
    ...(sidecarHost ? { sidecarHost } : {}),
    ...(sidecarUpdater ? { sidecarUpdater } : {}),
    vncBridge,
  };
}
