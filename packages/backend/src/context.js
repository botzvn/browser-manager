import { databaseManager } from "./database.js";
import { VncWsBridge } from "./proxy/ws-bridge.js";
import { CdpWsBridge } from "./proxy/cdp-proxy.js";
import { ClipboardWsBridge } from "./proxy/clipboard-ws-bridge.js";
import { GroupsRepository } from "./modules/groups/groups.repository.js";
import { ProxiesRepository } from "./modules/proxy/proxies.repository.js";
import { SettingsRepository } from "./modules/settings/settings.repository.js";
import { ProfileRuntimeManager } from "./runtime/profile-runtime-manager.js";
import { ProfilesRepository } from "./modules/profiles/profiles.repository.js";
import { logger as getLogger } from "./utils/logger.js";

const logger = getLogger("core");

export const runtimeManager = new ProfileRuntimeManager();
export const vncBridge = new VncWsBridge(runtimeManager);
export const cdpBridge = new CdpWsBridge(runtimeManager);
export const clipboardBridge = new ClipboardWsBridge(runtimeManager);

export let profilesRepository;
export let groupsRepository;
export let proxiesRepository;
export let settingsRepository;

export async function initContext() {
  await databaseManager.init();
  profilesRepository = new ProfilesRepository(databaseManager);
  groupsRepository = new GroupsRepository(databaseManager);
  proxiesRepository = new ProxiesRepository(databaseManager);
  settingsRepository = new SettingsRepository(databaseManager);
  await settingsRepository.load();
  await runtimeManager.reconcile().catch((err) => {
    logger.error("[initContext] Reconciliation error:", err);
  });
}

/**
 * Session context resolver — overridable by extension bootstrap.
 * Core default: guest mode with no profile limits.
 */
export let resolveSessionContext = (_req) => ({
  limits: { maxProfiles: null },
  profileNamespace: "guest",
});

/**
 * Activity logger — overridable by extension bootstrap.
 * Core default: no-op.
 */
export let logProfileActivity = async (_opts) => {};

export function setExtendedPlugins({ resolveSessionContext: rsc, logProfileActivity: lpa } = {}) {
  if (rsc) resolveSessionContext = rsc;
  if (lpa) logProfileActivity = lpa;
}
