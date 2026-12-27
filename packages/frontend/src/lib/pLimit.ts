/**
 * Concurrency pool — worker pool pattern.
 *
 * Spawns `concurrency` independent workers. Each worker pulls the next
 * task from a shared queue the moment it finishes, with zero wait time.
 *
 * Compared to the old batch model (slice → allSettled → repeat):
 *   Old: slot2 finishes in 5s but waits for slot1 (30s) before the next task starts.
 *   New: slot2 picks up the next task immediately after 5s.
 *
 * No artificial delay needed — the backend withAllocationLock mutex serialises
 * display allocation atomically, so concurrent starts no longer collide.
 */
export async function runConcurrent<T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<PromiseSettledResult<T>[]> {
  const limit = Math.max(1, Math.floor(concurrency));
  const results: PromiseSettledResult<T>[] = new Array(tasks.length);
  let cursor = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      try {
        results[idx] = { status: "fulfilled", value: await tasks[idx]() };
      } catch (reason) {
        results[idx] = { status: "rejected", reason };
      }
    }
  }

  // Spawn min(concurrency, tasks.length) workers — all run in parallel.
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));

  return results;
}

// ---------------------------------------------------------------------------
// Adaptive concurrency — auto-sizes based on server CPU count.
// Fetches /setup/system-info once and caches the result in memory.
// Falls back to FALLBACK_CONCURRENCY if the request fails.
// ---------------------------------------------------------------------------

/** Used only when /setup/system-info is unreachable. */
const FALLBACK_CONCURRENCY = 2;

let _cachedConcurrency: number | null = null;


/**
 * Returns the recommended launch concurrency based on the server's CPU count.
 *
 * Rule: `max(1, cores)`  — no artificial cap.
 * The backend withAllocationLock mutex serialises display allocation so there
 * is no race condition regardless of how many concurrent starts are issued.
 * The CPU count is the natural governor: a 1-core server gets 1, a 4-core gets 4, etc.
 *
 * Examples:
 *   1 core  → 1
 *   2 cores → 2
 *   4 cores → 4
 *   8 cores → 8
 *
 * Result is cached after the first successful fetch so subsequent calls
 * are synchronous-equivalent (single in-flight request, then pure memory).
 */
export async function getAdaptiveConcurrency(): Promise<number> {
  if (_cachedConcurrency !== null) return _cachedConcurrency;

  try {
    const { fetchSystemInfo } = await import("@/features/setup/api");
    const info = await fetchSystemInfo();
    _cachedConcurrency = Math.max(1, info.cores);
  } catch {
    _cachedConcurrency = FALLBACK_CONCURRENCY;
  }

  return _cachedConcurrency;
}


/** Clears the cached concurrency value (useful in tests or after server restart). */
export function clearConcurrencyCache() {
  _cachedConcurrency = null;
}
