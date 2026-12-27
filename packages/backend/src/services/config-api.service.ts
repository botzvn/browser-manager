import { config } from "../config.js";
import { logger as getLogger } from "../utils/logger.js";

const logger = getLogger("core");

interface ConfigApiParams {
  all?: boolean;
  platform?: string;
}

interface ConfigCacheEntry {
  data: unknown;
  expireAt: number;
}


export class ConfigApiService {
  declare _cache: Map<string, ConfigCacheEntry>;
  declare _ongoingFetches: Map<string, Promise<unknown>>;
  declare MAX_CACHE_ENTRIES: number;
  declare STALE_RETENTION_MS: number;
  declare TTL_MS: number;

  constructor() {
    this._cache = new Map();
    this._ongoingFetches = new Map();
    this.MAX_CACHE_ENTRIES = 128;
    this.STALE_RETENTION_MS = 30 * 60 * 1000;
    this.TTL_MS = 5 * 60 * 1000;
  }

  _pruneCache(now = Date.now()): void {
    for (const [key, entry] of this._cache.entries()) {
      if (now >= entry.expireAt + this.STALE_RETENTION_MS && !this._ongoingFetches.has(key)) {
        this._cache.delete(key);
      }
    }

    while (this._cache.size > this.MAX_CACHE_ENTRIES) {
      const oldestKey = this._cache.keys().next().value;
      if (oldestKey === undefined) break;
      this._cache.delete(oldestKey);
    }
  }

  /**
   * Returns stale data immediately while refreshing expired entries in the background.
   */
  async fetchOption(type: string, params: ConfigApiParams = {}, token: string | null = null): Promise<unknown> {
    const cacheKey = `${type}_${params.platform || ""}_${params.all ? "all" : ""}_${token || "anon"}`;
    const now = Date.now();
    this._pruneCache(now);
    const cached = this._cache.get(cacheKey);

    if (cached) {
      this._cache.delete(cacheKey);
      this._cache.set(cacheKey, cached);
    }

    const isExpired = !cached || now >= cached.expireAt;

    if (isExpired && !this._ongoingFetches.has(cacheKey)) {
      const fetchPromise = this._doFetch(cacheKey, type, params, token)
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          logger.warn(`[config-api.service] Background fetch failed for ${type}: ${message}`);
        })
        .finally(() => {
          this._ongoingFetches.delete(cacheKey);
        });

      this._ongoingFetches.set(cacheKey, fetchPromise);
    }

    if (cached) return cached.data;

    await this._ongoingFetches.get(cacheKey);

    const newCached = this._cache.get(cacheKey);
    if (newCached) return newCached.data;

    throw new Error(`Failed to load ${type} from config service`);
  }


  async _doFetch(cacheKey: string, type: string, params: ConfigApiParams, token: string | null): Promise<unknown> {
    if (!config.configApiUrl) throw new Error("CONFIG_API_URL not configured");

    const targetUrl = new URL(`/${type}`, config.configApiUrl);
    if (params.platform) targetUrl.searchParams.set("platform", params.platform);
    if (params.all) targetUrl.searchParams.set("all", "true");

    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    const response = await fetch(targetUrl.toString(), {
      headers,
      signal: AbortSignal.timeout(3000),
    });

    if (!response.ok) throw new Error(`config-api returned status ${response.status}`);

    const data: unknown = await response.json();
    const now = Date.now();

    this._cache.delete(cacheKey);

    this._cache.set(cacheKey, {
      data,
      expireAt: now + this.TTL_MS,
    });

    this._pruneCache(now);

    return data;
  }
}
