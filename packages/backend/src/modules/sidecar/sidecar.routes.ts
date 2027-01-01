import fs from 'node:fs';
import express from 'express';

import { resolveSafeUiAssetPath } from './sidecar-manifest.js';

import type { SidecarHost } from './sidecar-host.js';
import type { SidecarUpdater } from './sidecar-updater.js';
import type { ReleaseManifestEntry } from './sidecar.types.js';
import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';

const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  css: 'text/css; charset=utf-8',
  html: 'text/html; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  png: 'image/png',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
});


export function createSidecarRoutes(
  sidecarHost: SidecarHost,
  sidecarUpdater?: SidecarUpdater,
  authMiddleware?: RequestHandler,
): Router {
  const router = express.Router();
  const protectedModulesRouter = express.Router();
  if (authMiddleware) {
    protectedModulesRouter.use(authMiddleware);
  }

  router.get('/modules', (_req: Request, res: Response) => {
    res.json(sidecarHost.getInfo());
  });

  if (sidecarUpdater) {
    protectedModulesRouter.get('/update/status', (_req: Request, res: Response) => {
      res.json(sidecarUpdater.getStatus());
    });

    protectedModulesRouter.post('/update/check', async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = (req.body ?? {}) as { manifestUrl?: string };
        const status = await sidecarUpdater.check(body.manifestUrl);
        res.json(status);
      } catch (error) {
        next(error);
      }
    });

    protectedModulesRouter.post('/update/start', async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = (req.body ?? {}) as { entry?: ReleaseManifestEntry };
        if (!body.entry && !sidecarUpdater.getStatus().available) {
          res.status(400).json({
            error: {
              code: 'NO_UPDATE_AVAILABLE',
              message: 'No update available. Run a check first or pass a release entry.',
            },
          });

          return;
        }

        const startPromise = sidecarUpdater.start(body.entry);
        // Return immediately with downloading status so the UI can poll progress without blocking HTTP.
        void startPromise.catch(() => {});
        res.status(202).json(sidecarUpdater.getStatus());
      } catch (error) {
        next(error);
      }
    });

    protectedModulesRouter.post('/update/cancel', (_req: Request, res: Response) => {
      res.json(sidecarUpdater.cancel());
    });

    protectedModulesRouter.post('/update/activate', async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const status = await sidecarUpdater.activate();
        res.json(status);
      } catch (error) {
        next(error);
      }
    });
  }

  protectedModulesRouter.post('/activate', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const info = await sidecarHost.activateInstalled();
      res.json(info);
    } catch (error) {
      if (error instanceof Error && error.message.includes('No installed Pro module')) {
        res.status(404).json({
          error: {
            code: 'MODULE_NOT_INSTALLED',
            message: error.message,
          },
        });

        return;
      }
      next(error);
    }
  });

  protectedModulesRouter.post('/reload', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const info = await sidecarHost.reload();
      res.json(info);
    } catch (error) {
      next(error);
    }
  });

  protectedModulesRouter.delete('/active', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const query = (req.query ?? {}) as Record<string, unknown>;
      const queryFlag = query.removeBundle;
      const bodyFlag =
        req.body && typeof req.body === 'object' ? (req.body as { removeBundle?: unknown }).removeBundle : undefined;
      const removeBundle: boolean = queryFlag === '1' || queryFlag === 'true' || bodyFlag === true;

      if (removeBundle && sidecarUpdater) {
        sidecarUpdater.cancel();
      }

      const info = await sidecarHost.deactivate({ removeBundle });
      const removedVariantCount = removeBundle && sidecarUpdater ? sidecarUpdater.clearDownloadedBundles() : 0;

      res.json({
        ...info,
        removedBundle: removeBundle,
        removedVariantCount,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/modules/active/ui/*', (req: Request, res: Response) => {
    const uiDir = sidecarHost.getUiDir();
    if (!uiDir) {
      res.status(404).json({ error: 'No module UI is installed.' });

      return;
    }

    const wildcard = (req.params as Record<string, string>)[0] || '';
    const assetPath = resolveSafeUiAssetPath(uiDir, wildcard);
    if (!assetPath || !fs.existsSync(assetPath) || !fs.statSync(assetPath).isFile()) {
      res.status(404).json({ error: 'Module UI asset not found.' });

      return;
    }

    const ext = assetPath.split('.').pop()?.toLowerCase() || '';
    const contentType = CONTENT_TYPES[ext];
    if (contentType) {
      res.setHeader('Content-Type', contentType);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(assetPath);
  });

  router.use('/modules', protectedModulesRouter);

  return router;
}
