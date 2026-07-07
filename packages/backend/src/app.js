import express, { Router } from "express";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { apiReference } from "@scalar/express-api-reference";

import { developerDocs, openApiSpec } from "./docs/openapi.js";
import { logger as getLogger } from "./utils/logger.js";
import setupRoutes from "./modules/setup/setup.routes.js";
import proxyRoutes from "./modules/proxy/proxy.routes.js";
import groupRoutes from "./modules/groups/groups.routes.js";
import { requireDatabase } from "./middleware/db.middleware.js";
import { camelCaseJsonMiddleware } from "./utils/api-case.js";
import { createExternalApiRoutes } from "./modules/external/externalApi.routes.js";
import { createProfileRoutes } from "./modules/profiles/profiles.routes.js";
import { cdpBridge as defaultCdpBridge, clipboardBridge as defaultClipboardBridge, runtimeManager as defaultRuntimeManager, vncBridge as defaultVncBridge } from "./context.js";

const logger = getLogger("core");

export function createApp(options = {}) {
  const {
    globalMiddleware = [],
    routePlugins = [],
    routeMiddleware = {},
    runtimeManager = defaultRuntimeManager,
    vncBridge = defaultVncBridge,
    cdpBridge = defaultCdpBridge,
    clipboardBridge = defaultClipboardBridge,
  } = options;
  const app = express();

  const scalarDocs = apiReference({
    url: "/api/v1/openapi.json",
    title: "BotZVN Browser API",
    theme: "default",
    layout: "modern",
    showDeveloperTools: "never",
    hideClientButton: true,
    mcp: { disabled: true },
    agent: { disabled: true },
    hideDarkModeToggle: true,
  });

  const scalarDocsRouter = Router();
  scalarDocsRouter.use((_req, res, next) => {
    // Scalar loads its browser bundle from jsDelivr. Keep this exception scoped to
    // the documentation page and allow only same-origin embedding by /developer.
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' ws: wss:; frame-ancestors 'self'",
    );
    next();
  });
  scalarDocsRouter.use(scalarDocs);

  const docsJsonRouter = Router();
  docsJsonRouter.get("/", (_req, res) => res.json(developerDocs));
  const openApiJsonRouter = Router();
  openApiJsonRouter.get("/", (_req, res) => res.json(openApiSpec));

  const require = createRequire(import.meta.url);
  const mainFilePath = require.resolve("@novnc/novnc");
  const novncPath = mainFilePath.slice(0, mainFilePath.lastIndexOf("@novnc/novnc") + "@novnc/novnc".length);

  app.use(express.json({ limit: "2mb" }));
  app.use(camelCaseJsonMiddleware);
  app.use("/vendor/novnc", express.static(novncPath));
  app.use(express.static(path.resolve("public")));

  for (const mw of globalMiddleware) {
    app.use(mw);
  }

  for (const ext of routePlugins.filter((e) => e.overridesCore)) {
    app.use(ext.path, ext.router);
  }

  const apiRouter = express.Router();

  apiRouter.use("/", setupRoutes);

  const profileMws = [requireDatabase, ...(routeMiddleware.profiles || [])];
  const profileRoutes = createProfileRoutes({ runtimeManager });
  apiRouter.use("/profiles", ...profileMws, profileRoutes);

  const proxyMws = [requireDatabase, ...(routeMiddleware.proxy || [])];
  apiRouter.use("/proxy", ...proxyMws, proxyRoutes);

  const groupMws = [requireDatabase, ...(routeMiddleware.groups || [])];
  apiRouter.use("/groups", ...groupMws, groupRoutes);

  app.use("/api/v1", apiRouter);

  const externalMws = [requireDatabase, ...(routeMiddleware.external || [])];
  app.use("/open-api/v1", ...externalMws, createExternalApiRoutes({ runtimeManager }));

  app.use("/api/v1/docs", docsJsonRouter);
  app.use("/api/v1/openapi.json", openApiJsonRouter);
  app.use("/api-docs", scalarDocsRouter);

  for (const ext of routePlugins.filter((e) => !e.overridesCore)) {
    app.use(ext.path, ext.router);
  }

  if (options.notFoundHandler) {
    app.use(options.notFoundHandler);
  } else {
    app.use((req, res, next) => {
      if (req.originalUrl.startsWith("/api/v1/") || req.originalUrl.startsWith("/open-api/v1/")) {
        res.status(404).json({ error: "Route not found" });
      } else {
        const indexPath = path.resolve("public/index.html");
        if (fs.existsSync(indexPath)) {
          res.sendFile(indexPath);
        } else {
          res.status(404).json({ error: "Route not found" });
        }
      }
    });
  }

  if (options.errorHandler) {
    app.use(options.errorHandler);
  } else {
    // eslint-disable-next-line no-unused-vars
    app.use((error, req, res, next) => {
      const isAppError = error?.name === "AppError" || error?.constructor?.name === "AppError";
      const status = isAppError ? error.status : error.status || error.statusCode || 500;
      let errorMessage = "Internal server error";

      if (isAppError) {
        errorMessage = error.message;
      } else if (status < 500) {
        errorMessage = error.message || "Request failed";
      }

      if (status >= 500) logger.error(error);

      res.status(status).json({
        error: {
          code: error.code || "INTERNAL_ERROR",
          message: errorMessage,
        },
      });
    });
  }

  return { app, runtimeManager, vncBridge, cdpBridge, clipboardBridge };
}
