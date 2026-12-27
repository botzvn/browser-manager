export interface PresenceEntry {
  browserProfileId: string;
  focused: boolean;
  foregroundActive: boolean;
  occurredAt: string;
  sessionId: string;
  tabId: string;
  userId: string;
  visible: boolean;
}


export interface PresenceOptions {
  staleMs?: number;
}


export interface PresenceSnapshot {
  items: PresenceEntry[];
  summary: PresenceSummary;
}


export interface PresenceSummary {
  activeOnSiteCount: number;
  concurrentSessionDetected: boolean;
  distinctBrowserCount: number;
  distinctSessionCount: number;
  foregroundActiveCount: number;
  totalClients: number;
}
