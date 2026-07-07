import os from "node:os";
import { Router } from "express";

import { config } from "../../config.js";
import { asyncHandler } from "../../utils/http.js";
import { databaseManager } from "../../database.js";
import { profilesRepository, runtimeManager, settingsRepository } from "../../context.js";

const router = Router();

router.get(
  "/status",
  asyncHandler(async (req, res) => {
    const profilesTotal = databaseManager.db && profilesRepository ? await profilesRepository.count() : 0;
    res.json({
      ok: true,
      runningCount: runtimeManager.running.size,
      profilesTotal,
      botzvnPath: config.botzvnPath,
      database: databaseManager.publicSetup(),
    });
  }),
);

router.get(
  "/setup/status",
  asyncHandler(async (req, res) => {
    let defaultResourceSavingMode = "light";
    let defaultRenderingStrategy = "adaptive";
    if (settingsRepository) {
      try {
        const rsModeSetting = await settingsRepository.get("default_resource_saving_mode");
        if (rsModeSetting) defaultResourceSavingMode = rsModeSetting;
        const rsStratSetting = await settingsRepository.get("default_rendering_strategy");
        if (rsStratSetting) defaultRenderingStrategy = rsStratSetting;
      } catch (err) {
        // Ignore settings query error
      }
    }
    res.json({
      ok: true,
      database: databaseManager.publicSetup(),
      defaults: {
        resourceSavingMode: defaultResourceSavingMode,
        renderingStrategy: defaultRenderingStrategy,
      },
    });
  }),
);

router.post(
  "/setup/configure",
  asyncHandler(async (req, res) => {
    const result = await databaseManager.configure(req.body || {});
    res.json(result);
  }),
);

router.get(
  "/setup/system-info",
  asyncHandler(async (req, res) => {
    const cores = os.cpus().length;
    const memoryGB = Math.round(os.totalmem() / (1024 * 1024 * 1024));

    let recommendedResourceMode = "maximum";
    let recommendedRenderingStrategy = "fixed-frame-rate";

    if (cores >= 2 && memoryGB >= 4) {
      recommendedRenderingStrategy = "adaptive";
      if (cores >= 8 && memoryGB >= 16) {
        recommendedResourceMode = "off";
      } else if (cores >= 4 && memoryGB >= 8) {
        recommendedResourceMode = "light";
      } else {
        recommendedResourceMode = "balanced";
      }
    }

    res.json({
      ok: true,
      cores,
      memoryGB,
      platform: os.platform(),
      arch: os.arch(),
      recommendedResourceMode,
      recommendedRenderingStrategy,
    });
  }),
);

router.post(
  "/setup/settings",
  asyncHandler(async (req, res) => {
    const { resourceSavingMode, renderingStrategy } = req.body;
    if (settingsRepository) {
      if (resourceSavingMode) {
        await settingsRepository.set("default_resource_saving_mode", resourceSavingMode);
      }
      if (renderingStrategy) {
        await settingsRepository.set("default_rendering_strategy", renderingStrategy);
      }
    }
    res.json({ ok: true });
  }),
);

export default router;
