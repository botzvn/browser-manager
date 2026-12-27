import { config } from "../config.js";
import { logger as getLogger } from "../utils/logger.js";

const logger = getLogger("core");

export class RuntimeLeaseManager {
  private readonly _counts = new Map<string, number>();

  increment(hostId: string): void {
    const next = (this._counts.get(hostId) || 0) + 1;
    this._counts.set(hostId, next);
    logger.debug(`[LeaseManager] host=${hostId} contexts=${next}`);
  }

  decrement(hostId: string): void {
    const current = this._counts.get(hostId) || 0;
    const next = Math.max(0, current - 1);
    this._counts.set(hostId, next);
    logger.debug(`[LeaseManager] host=${hostId} contexts=${next}`);
  }

  hasCapacity(hostId: string, maxLimit = config.maxContextsPerHost): boolean {
    const current = this._counts.get(hostId) || 0;

    const limit = Number.isFinite(maxLimit) && maxLimit > 0 ? Math.min(maxLimit, config.maxContextsPerHost) : config.maxContextsPerHost;

    return current < limit;
  }

  getCount(hostId: string): number {
    return this._counts.get(hostId) || 0;
  }

  removeHost(hostId: string): void {
    this._counts.delete(hostId);
  }
}
