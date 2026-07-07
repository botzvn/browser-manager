import { useCallback, useEffect, useRef, useState } from "react";

import { Loader2 } from "lucide-react";
import { useParams } from "react-router-dom";

import type { ProfileData } from "../types";
import { getProfile, startProfileViewer, stopProfileViewer } from "../api";
import { RemoteImeInput, type RemoteInputRfb } from "../components/RemoteImeInput";

type RfbInstance = RemoteInputRfb & {
  scaleViewport: boolean;
  resizeSession: boolean;
  showDotCursor: boolean;
  disconnect: () => void;
  addEventListener: (type: string, listener: (event?: unknown) => void) => void;
};

type ViewerState = "loading" | "connecting" | "starting x11vnc" | "connected" | "disconnected" | "failed";

export function ProfileViewerPage() {
  const { id } = useParams<{ id: string }>();

  const mountedRef = useRef(true);
  const connectAttemptRef = useRef(0);
  const isConnectingRef = useRef(false);
  const intentionalDisconnectRef = useRef(false);
  const targetRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<ViewerState>("loading");
  const rfbRef = useRef<RfbInstance | null>(null);
  const connectRfbRef = useRef<() => void>(() => {});
  const lastSyncedRemoteClipboardRef = useRef<string | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<ViewerState>("loading");
  const [profile, setProfile] = useState<ProfileData | null>(null);

  const updateState = useCallback((nextState: ViewerState) => {
    stateRef.current = nextState;
    if (mountedRef.current) setState(nextState);
  }, []);

  const publishViewerState = useCallback(
    (nextState: "opening" | "connected" | "disconnected") => {
      if (!id) return;
      const channel = new BroadcastChannel("botzvn-viewer-channel");
      channel.postMessage({ type: "viewer:status", profileId: id, state: nextState });
      channel.close();
    },
    [id],
  );

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
  }, []);

  const scheduleReconnect = useCallback(() => {
    clearReconnectTimer();
    if (!mountedRef.current || connectAttemptRef.current >= 5) return;
    const delay = Math.min(1000 * 2 ** connectAttemptRef.current, 10_000);
    connectAttemptRef.current += 1;
    reconnectTimeoutRef.current = setTimeout(() => {
      connectRfbRef.current();
    }, delay);
  }, [clearReconnectTimer]);

  const disconnectRfb = useCallback(
    (intentional = true) => {
      clearReconnectTimer();
      intentionalDisconnectRef.current = intentional;
      const current = rfbRef.current;
      rfbRef.current = null;
      isConnectingRef.current = false;
      if (current) {
        try {
          current.disconnect();
        } catch {}
      }
    },
    [clearReconnectTimer],
  );

  const connectRfb = useCallback(async () => {
    if (!id || !profile || !targetRef.current || !mountedRef.current) return;
    if (isConnectingRef.current || stateRef.current === "connected" || rfbRef.current) {
      return;
    }

    clearReconnectTimer();
    intentionalDisconnectRef.current = false;
    isConnectingRef.current = true;
    updateState("connecting");
    publishViewerState("opening");

    try {
      updateState("starting x11vnc");
      const viewer = await startProfileViewer(id);
      if (!mountedRef.current || !targetRef.current) return;

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const rfbPath = "/vendor/novnc/core/rfb.js";
      const { default: RFB } = await import(/* @vite-ignore */ rfbPath);
      if (!mountedRef.current || !targetRef.current) return;

      const rfb = new RFB(targetRef.current, `${protocol}//${window.location.host}${viewer.wsPath}`, { wsProtocols: ["binary"] }) as RfbInstance;
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.showDotCursor = true;

      rfb.addEventListener("connect", () => {
        if (!mountedRef.current || rfbRef.current !== rfb) return;
        isConnectingRef.current = false;
        connectAttemptRef.current = 0;
        updateState("connected");
        publishViewerState("connected");
      });

      rfb.addEventListener("disconnect", () => {
        if (rfbRef.current === rfb) rfbRef.current = null;
        isConnectingRef.current = false;
        if (!mountedRef.current || intentionalDisconnectRef.current) return;
        updateState("disconnected");
        publishViewerState("disconnected");
        scheduleReconnect();
      });

      rfbRef.current = rfb;
    } catch (err) {
      isConnectingRef.current = false;
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
      updateState("failed");
      publishViewerState("disconnected");
      scheduleReconnect();
    }
  }, [clearReconnectTimer, id, profile, publishViewerState, scheduleReconnect, updateState]);

  connectRfbRef.current = () => {
    void connectRfb();
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    document.title = profile ? profile.name : "Botzvn Browser Manager";
    return () => {
      document.title = "Botzvn Browser Manager";
    };
  }, [profile]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    getProfile(id)
      .then((data) => {
        if (!cancelled) setProfile(data);
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setError(err.message || "Failed to load profile");
          updateState("failed");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id, updateState]);

  useEffect(() => {
    if (!profile) return;
    void connectRfb();
    return () => {
      disconnectRfb(true);
      if (id) stopProfileViewer(id).catch(() => {});
    };
  }, [connectRfb, disconnectRfb, id, profile]);

  useEffect(() => {
    const reconnectIfNeeded = () => {
      if (document.visibilityState === "visible" && (stateRef.current === "disconnected" || stateRef.current === "failed")) {
        connectAttemptRef.current = 0;
        connectRfbRef.current();
      }
    };
    window.addEventListener("online", reconnectIfNeeded);
    document.addEventListener("visibilitychange", reconnectIfNeeded);
    return () => {
      window.removeEventListener("online", reconnectIfNeeded);
      document.removeEventListener("visibilitychange", reconnectIfNeeded);
    };
  }, []);

  useEffect(() => {
    if (!id) return;
    const channel = new BroadcastChannel("botzvn-viewer-channel");
    channel.onmessage = (event) => {
      const data = event.data;
      if (data?.type === "viewer:open-or-reconnect" && data.profileId === id && stateRef.current !== "connected" && !isConnectingRef.current) {
        connectAttemptRef.current = 0;
        connectRfbRef.current();
      }
    };
    publishViewerState("opening");
    return () => channel.close();
  }, [id, publishViewerState]);

  useEffect(() => {
    if (!id) return;
    const channel = new BroadcastChannel("botzvn-profile-channel");
    channel.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data.type === "ping") {
        channel.postMessage({ type: "pong", profileId: id });
      } else if (data.type === "close" && data.profileId === id) {
        window.close();
      } else if (data.type === "layout" && data.layoutData?.[id]) {
        const item = data.layoutData[id];
        window.resizeTo(item.width, item.height);
        window.moveTo(item.x, item.y);
        window.focus();
      } else if (data.type === "focus" && data.profileId === id) {
        window.focus();
      } else if (data.type === "focus-multiple" && Array.isArray(data.profileIds) && data.profileIds.includes(id)) {
        window.focus();
      }
    };
    channel.postMessage({ type: "pong", profileId: id });
    return () => channel.close();
  }, [id]);

  const handleRemoteClipboard = useCallback((text: string) => {
    if (lastSyncedRemoteClipboardRef.current === text) return;
    lastSyncedRemoteClipboardRef.current = text;
    navigator.clipboard?.writeText?.(text).catch(() => {});
  }, []);

  if (error && !profile) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-950 text-white">
        <div className="mb-2 font-semibold text-red-500">Lỗi</div>
        <div className="text-sm text-slate-400">{error}</div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-950 text-white">
        <Loader2 className="mb-2 h-8 w-8 animate-spin text-slate-400" />
        <div className="text-sm text-slate-400">Đang tải cấu hình profile...</div>
      </div>
    );
  }

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-black">
      {state !== "connected" && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/80 text-white backdrop-blur-sm">
          <Loader2 className="mb-3 h-8 w-8 animate-spin text-blue-500" />
          <div className="text-sm font-medium text-slate-200">{state === "starting x11vnc" ? "Đang khởi động trình xem..." : `Đang kết nối: ${state}...`}</div>
        </div>
      )}

      <div ref={targetRef} className="h-full w-full overflow-hidden bg-black [&_canvas]:h-full [&_canvas]:w-full [&_canvas]:outline-none [&>div]:h-full [&>div]:w-full" />
      {id && <RemoteImeInput enabled={state === "connected"} profileId={id} targetRef={targetRef} rfbRef={rfbRef} onRemoteClipboard={handleRemoteClipboard} />}
    </div>
  );
}
