import type { ProfileData } from "../types";
import { getReusableViewerWindow, type ViewerWindowRegistry } from "./RemoteViewerRegistry";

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
  getPopupDimensions(profile?: ProfileData) {
    const screen = (profile?.fingerprint as any)?.screen;
    const profileW = screen?.width || 1280;
    const profileH = screen?.height || 800;
    const maxW = Math.floor(window.screen.width * 0.82);
    const maxH = Math.floor(window.screen.height * 0.82);
    const scale = Math.min(maxW / profileW, maxH / profileH, 1);
    const popupW = Math.floor(profileW * scale);
    const popupH = Math.floor(profileH * scale);
    const left = Math.floor((window.screen.width - popupW) / 2);
    const top = Math.floor((window.screen.height - popupH) / 4);
    return { width: popupW, height: popupH, left, top };
  }

  /*
   * Opens a single VNC popup window synchronously.
   * Focuses the window if it is already open and requests a reconnect.
   */
  open(profileId: string, profile?: ProfileData): Window | null {
    const winName = `pv-${profileId}`;

    // Module aliases/chunks can evaluate this manager through different import paths.
    // The shared window registry is the source of truth across those instances.
    const viewerGlobal = globalThis as ViewerGlobal;
    let existingWin = getReusableViewerWindow(profileId, this.windows.get(profileId), viewerGlobal.openedProfileWindows);
    if (existingWin) this.windows.set(profileId, existingWin);

    // If the in-memory reference is stale or missing, try to reuse by window name.
    // window.open with a known name and no features string will return the existing
    // window without navigating it, if one with that name is already open.
    if (!existingWin || existingWin.closed) {
      try {
        const probedWin = window.open("", winName);
        // If the probed window has the expected URL (our viewer page), it is reusable.
        if (probedWin && !probedWin.closed) {
          const href = probedWin.location?.href ?? "";
          if (href.includes(`/profile/view/${profileId}`)) {
            existingWin = probedWin;
            this.windows.set(profileId, probedWin);
          } else {
            // The name was claimed by an unrelated window — close the probe and ignore it.
            probedWin.close();
            existingWin = null;
          }
        }
      } catch {
        // cross-origin probe will throw — ignore, fall through to opening a new popup.
        existingWin = null;
      }
    }

    if (existingWin && !existingWin.closed) {
      existingWin.focus();
      this.reconnect(profileId);
      return existingWin;
    }

    const { width, height, left, top } = this.getPopupDimensions(profile);

    try {
      const testWin = window.open(`/profile/view/${profileId}`, winName, `width=${width},height=${height},left=${left},top=${top}`);
      if (testWin) {
        this.windows.set(profileId, testWin);
        this.states.set(profileId, "opening");
        this.notifyListeners(profileId, "opening");

        const opened = viewerGlobal.openedProfileWindows || {};
        opened[profileId] = testWin;
        viewerGlobal.openedProfileWindows = opened;

        return testWin;
      }
    } catch (e) {
      console.error("Failed to open popup", e);
    }
    return null;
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
   * Creates popups synchronously within the click action stack, limits launch concurrency,
   * and triggers the final viewer reconnects on successful browser starts.
   */
  async startAndOpenMany(profiles: ProfileData[], startProfileFn: (id: string) => Promise<void>, concurrency = 3) {
    const results: Array<{
      id: string;
      name: string;
      status: "opened" | "already_open" | "failed" | "blocked";
      error?: string;
    }> = [];

    const profileWins = new Map<string, Window>();
    for (const p of profiles) {
      if (p.status === "running") {
        const win = this.open(p.id, p);
        if (win) {
          results.push({ id: p.id, name: p.name, status: "already_open" });
        } else {
          results.push({ id: p.id, name: p.name, status: "blocked" });
        }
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

    const chunks: ProfileData[][] = [];
    for (let i = 0; i < toStart.length; i += concurrency) {
      chunks.push(toStart.slice(i, i + concurrency));
    }

    for (const chunk of chunks) {
      await Promise.allSettled(
        chunk.map(async (p) => {
          try {
            await startProfileFn(p.id);
            results.push({ id: p.id, name: p.name, status: "opened" });
            this.reconnect(p.id);
          } catch (err: any) {
            console.error(`Failed to start profile ${p.id}:`, err);
            results.push({
              id: p.id,
              name: p.name,
              status: "failed",
              error: err.message || String(err),
            });
            const win = profileWins.get(p.id);
            if (win && !win.closed) {
              win.close();
            }
          }
        }),
      );
    }

    return results;
  }
}

const viewerGlobal = globalThis as ViewerGlobal;
export const remoteViewerManager = viewerGlobal.__botzvnRemoteViewerManager || (viewerGlobal.__botzvnRemoteViewerManager = new RemoteViewerManager());
