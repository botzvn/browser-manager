import { getAdaptiveConcurrency, runConcurrent } from "@/lib/pLimit";

import { getReusableViewerWindow } from "./RemoteViewerRegistry";

import type { ProfileData } from "../types";
import type { ViewerWindowRegistry } from "./RemoteViewerRegistry";


/*
 * Returns true when running in a mobile browser.
 * Popups with size/position features are blocked on mobile — use new tab instead.
 */
function isMobile(): boolean {
  return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

type ViewerGlobal = typeof globalThis & {
  __botzvnRemoteViewerManager?: RemoteViewerManager;
  openedProfileWindows?: ViewerWindowRegistry;
};

/*
 * RemoteViewerManager manages frontend popup windows for VNC viewer sessions.
 * Coordinates window sizing, window opening in user click handlers, focus states,
 * and BroadcastChannel messages.
 */
class RemoteViewerManager {
  private windows = new Map<string, Window>();
  private states = new Map<string, "opening" | "connected" | "disconnected" | "closed">();
  private channel: BroadcastChannel;
  private listeners = new Set<(profileId: string, state: string) => void>();

  constructor() {
    this.channel = new BroadcastChannel("botzvn-viewer-channel");

    this.channel.onmessage = (event) => {
      const data = event.data;
      if (data && data.type === "viewer:status") {
        this.states.set(data.profileId, data.state);
        this.notifyListeners(data.profileId, data.state);
      }
    };
  }

  /*
   * Registers a state listener callback that receives update triggers on viewer status changes.
   */
  addListener(fn: (profileId: string, state: string) => void) {
    this.listeners.add(fn);
  }

  /*
   * Removes a previously registered state listener callback.
   */
  removeListener(fn: (profileId: string, state: string) => void) {
    this.listeners.delete(fn);
  }

  private notifyListeners(profileId: string, state: string) {
    this.listeners.forEach((fn) => fn(profileId, state));
  }

  /*
   * Calculates the viewport size and screen placement coordinates for a profile window popup.
   */
  getPopupDimensions(
    profile?: ProfileData,
    options?: {
      headerHeight?: number;
      slot?: { height?: number; width?: number } | null;
    },
  ) {
    const fingerprint = (profile?.fingerprint as any) || {};
    const screen = fingerprint?.screen;
    const os = String(profile?.os || fingerprint?.os || "").toLowerCase();
    const isMobileProfile =
      os.includes("android") || os.includes("ios") || Boolean(fingerprint?.mobile_emulation?.enabled);
    const defaultWidth = isMobileProfile ? 412 : 1280;
    const defaultHeight = isMobileProfile ? 915 : 800;
    const profileW = Number(options?.slot?.width) || Number(screen?.width) || defaultWidth;
    const profileH = Number(options?.slot?.height) || Number(screen?.height) || defaultHeight;
    const headerHeight = Math.max(0, Math.trunc(Number(options?.headerHeight) || 0));
    const maxW = Math.floor(window.screen.width * 0.82);
    const maxH = Math.floor(window.screen.height * 0.82);
    const availableCanvasH = Math.max(240, maxH - headerHeight);
    const scale = Math.min(maxW / profileW, availableCanvasH / profileH, 1);
    const popupW = Math.floor(profileW * scale);
    const popupH = Math.floor(profileH * scale) + headerHeight;
    const left = Math.floor((window.screen.width - popupW) / 2);
    const top = Math.floor((window.screen.height - popupH) / 4);
    return { width: popupW, height: popupH, left, top };
  }

  /*
   * Opens a viewer window for a profile.
   *
   * Desktop: opens a sized/positioned popup with a stable name so the same window
   * can be reused on subsequent calls (focus + reconnect instead of duplicate tab).
   *
   * Mobile: named popups are either blocked or land on about:blank. Instead we
   * open a plain new tab (_blank, no features string) which browsers always allow
   * from a user-gesture context. Window reuse via registry still works if the
   * reference is live in the same session.
   */
  open(profileId: string, profile?: ProfileData): Window | null {
    const viewerGlobal = globalThis as ViewerGlobal;
    const mobile = isMobile();

    // ── Reuse check (both platforms) ────────────────────────────────────────
    let existingWin = getReusableViewerWindow(profileId, this.windows.get(profileId), viewerGlobal.openedProfileWindows);
    if (existingWin) this.windows.set(profileId, existingWin);

    if (existingWin && !existingWin.closed) {
      existingWin.focus();
      this.reconnect(profileId);
      return existingWin;
    }

    // ── Open new window ──────────────────────────────────────────────────────
    // Pass profile name as a query param so the viewer page can set document.title
    // without needing to fetch the full profile object (which contains sensitive data).
    const nameParam = profile?.name ? `?name=${encodeURIComponent(profile.name)}` : "";
    const url = `/profile/view/${profileId}${nameParam}`;
    let newWin: Window | null = null;

    try {
      if (mobile) {
        // New tab — no features string, no name. Always allowed from user gesture.
        newWin = window.open(url, "_blank");
      } else {
        const winName = `pv-${profileId}`;
        const { width, height, left, top } = this.getPopupDimensions(profile);
        newWin = window.open(url, winName, `width=${width},height=${height},left=${left},top=${top}`);
      }
    } catch (e) {
      console.error("Failed to open viewer window", e);
    }

    if (newWin) {
      this.windows.set(profileId, newWin);
      this.states.set(profileId, "opening");
      this.notifyListeners(profileId, "opening");

      const opened = viewerGlobal.openedProfileWindows || {};
      opened[profileId] = newWin;
      viewerGlobal.openedProfileWindows = opened;
    }

    return newWin;
  }

  /*
   * Closes the VNC popup window of a profile and broadcasts a close command.
   */
  close(profileId: string) {
    const viewerGlobal = globalThis as ViewerGlobal;
    const win = getReusableViewerWindow(profileId, this.windows.get(profileId), viewerGlobal.openedProfileWindows);
    if (win && !win.closed) {
      win.close();
    }
    this.windows.delete(profileId);
    if (viewerGlobal.openedProfileWindows) delete viewerGlobal.openedProfileWindows[profileId];
    this.states.set(profileId, "closed");
    this.notifyListeners(profileId, "closed");

    const profileChannel = new BroadcastChannel("botzvn-profile-channel");
    profileChannel.postMessage({ type: "close", profileId });
    profileChannel.close();

    const sessionChannel = new BroadcastChannel("botzvn-session-channel");
    sessionChannel.postMessage({ type: "close", profileId });
    sessionChannel.close();
  }

  /*
   * Focuses the popup window of a profile and triggers VNC reconnection request.
   */
  focus(profileId: string) {
    const viewerGlobal = globalThis as ViewerGlobal;
    const win = getReusableViewerWindow(profileId, this.windows.get(profileId), viewerGlobal.openedProfileWindows);
    if (win && !win.closed) {
      this.windows.set(profileId, win);
      win.focus();
    }
    this.reconnect(profileId);
  }

  /*
   * Sends a reconnect command across the viewer BroadcastChannel to the popup window.
   */
  reconnect(profileId: string) {
    this.channel.postMessage({ type: "viewer:open-or-reconnect", profileId });
  }

  /*
   * Opens multiple popups in bulk for running profiles.
   */
  openMany(profiles: ProfileData[]) {
    const results = [];
    for (const p of profiles) {
      const win = this.open(p.id, p);

      results.push({
        id: p.id,
        name: p.name,
        status: win ? ("opened" as const) : ("blocked" as const),
      });
    }
    return results;
  }

  /*
   * Performs bulk starts and popup openings.
   * Concurrency is auto-sized from the server's CPU count (max 2) via getAdaptiveConcurrency.
   * A 500ms pause between batches prevents server CPU spikes.
   * onProgress is called after each profile finishes (for progress UI).
   */
  async startAndOpenMany(profiles: ProfileData[], startProfileFn: (id: string) => Promise<void>, onProgress?: (done: number, total: number) => void) {
    const profileWins = new Map<string, Window>();

    const results: Array<{
      id: string;
      name: string;
      status: "opened" | "already_open" | "failed" | "blocked";
      error?: string;
    }> = [];

    for (const p of profiles) {
      if (p.status === "running") {
        const win = this.open(p.id, p);
        results.push({ id: p.id, name: p.name, status: win ? "already_open" : "blocked" });
      } else {
        const win = this.open(p.id, p);
        if (win) {
          profileWins.set(p.id, win);
        } else {
          results.push({ id: p.id, name: p.name, status: "blocked" });
        }
      }
    }

    const toStart = profiles.filter((p) => p.status !== "running" && !results.some((r) => r.id === p.id));
    const concurrency = await getAdaptiveConcurrency();
    let done = results.length;
    const total = profiles.length;

    const tasks = toStart.map((p) => async () => {
      try {
        await startProfileFn(p.id);
        results.push({ id: p.id, name: p.name, status: "opened" });
        this.reconnect(p.id);
      } catch (err: any) {
        console.error(`Failed to start profile ${p.id}:`, err);
        results.push({ id: p.id, name: p.name, status: "failed", error: err.message || String(err) });
        const win = profileWins.get(p.id);
        if (win && !win.closed) win.close();
      } finally {
        done += 1;
        onProgress?.(done, total);
      }
    });

    await runConcurrent(tasks, concurrency);

    return results;
  }
}

const viewerGlobal = globalThis as ViewerGlobal;
export const remoteViewerManager = viewerGlobal.__botzvnRemoteViewerManager || (viewerGlobal.__botzvnRemoteViewerManager = new RemoteViewerManager());
