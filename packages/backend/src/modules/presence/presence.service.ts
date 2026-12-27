import type { PresenceEntry, PresenceOptions, PresenceSnapshot, PresenceSummary } from './presence.interface.js';

const presenceStore = new Map<string, PresenceEntry>();


export function upsertPresence(entry: PresenceEntry): void {
  const key = `${entry.userId}::${entry.sessionId}::${entry.tabId}`;
  presenceStore.set(key, { ...entry });
}


export function listActivePresenceByUser(
  userId: string,
  { staleMs = 60_000 }: PresenceOptions = {},
): PresenceEntry[] {
  const cutoff = Date.now() - staleMs;
  const results: PresenceEntry[] = [];

  for (const entry of presenceStore.values()) {
    if (entry.userId !== userId) continue;
    if (new Date(entry.occurredAt).getTime() < cutoff) continue;

    results.push(entry);
  }

  return results;
}


export function buildPresenceSummary(items: PresenceEntry[]): PresenceSummary {
  const browsers = new Set<string>();
  const sessions = new Set<string>();
  let activeOnSiteCount = 0;
  let foregroundActiveCount = 0;

  for (const item of items) {
    browsers.add(item.browserProfileId);
    sessions.add(item.sessionId);

    if (item.visible || item.focused || item.foregroundActive) activeOnSiteCount++;
    if (item.foregroundActive) foregroundActiveCount++;
  }

  return {
    activeOnSiteCount,
    foregroundActiveCount,
    concurrentSessionDetected: sessions.size > 1,
    distinctBrowserCount: browsers.size,
    distinctSessionCount: sessions.size,
    totalClients: items.length,
  };
}


export function getPresenceSnapshotForUser(
  userId: string,
  { staleMs = 60_000 }: PresenceOptions = {},
): PresenceSnapshot {
  const items = listActivePresenceByUser(userId, { staleMs });

  return {
    items,
    summary: buildPresenceSummary(items),
  };
}


export function __resetPresenceStore(): void {
  presenceStore.clear();
}
