import { useCallback, useEffect, useRef, useState } from "react";

import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router-dom";
import { AlertCircle, Loader2, MousePointer2, Play } from "lucide-react";

import { ApiError } from "@/lib/request";

import { loadViewerRfb } from "../viewer-rfb";
import { RemoteImeInput } from "../components/RemoteImeInput";
import { isProfileNotRunningError, ViewerPhase } from "../viewer-lifecycle";
import { isNonRetryableViewerError, isProfileAlreadyRunningError } from "../viewer-lifecycle";
import { setProfileViewerCursorEnabled, startProfile, startProfileViewer, stopProfileViewer } from "../api";

import type { ViewerState } from "../viewer-lifecycle";
import type { RemoteImeInputHandle, RemoteInputRfb } from "../components/RemoteImeInput";

// __BACKEND_DIRECT_URL__ is injected by Vite at build/dev time (vite.pro.config.ts).
// Falls back to the current origin so the viewer page still works in non-pro builds.
declare const __BACKEND_DIRECT_URL__: string | undefined;
const BACKEND_DIRECT = (typeof __BACKEND_DIRECT_URL__ !== "undefined" && __BACKEND_DIRECT_URL__)
  ? __BACKEND_DIRECT_URL__
  : `${window.location.protocol}//${window.location.host}`;

type RfbInstance = RemoteInputRfb & {
  /** noVNC's internal GestureHandler — detach on mobile to prevent double-processing touch events. */
  _gestures?: { detach: () => void };
  resizeSession: boolean;
  scaleViewport: boolean;
  showDotCursor: boolean;
  addEventListener: (type: string, listener: (event?: unknown) => void) => void;
  disconnect: () => void;
};

type RfbConstructor = new (target: HTMLDivElement, url: string, options: { wsProtocols: string[] }) => RfbInstance;

type ViewerCursor = {
  action?: "move" | "down" | "up" | "wheel";
  button?: string;
  clickCount?: number;
  offsetX?: number;
  offsetY?: number;
  targetId?: string;
  updatedAt?: number;
  viewportHeight?: number;
  viewportWidth?: number;
  visible: boolean;
  windowHeight?: number;
  windowWidth?: number;
  x: number;
  y: number;
};


export function ProfileViewerPage() {
  const { t } = useTranslation(["common"]);
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  // Profile name is passed as a URL query param by RemoteViewerManager to avoid
  // fetching the full profile object (which includes sensitive fingerprint data).
  const profileNameFromUrl = searchParams.get("name") || null;
  const contextIdFromUrl = searchParams.get("contextId") || null;

  const mountedRef = useRef(true);
  const connectAttemptRef = useRef(0);
  const isConnectingRef = useRef(false);
  const intentionalDisconnectRef = useRef(false);
  const targetRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<ViewerState>(ViewerPhase.CONNECTING_VIEWER);
  const rfbRef = useRef<RfbInstance | null>(null);
  const remoteInputRef = useRef<RemoteImeInputHandle | null>(null);
  const connectRfbRef = useRef<() => void>(() => {});
  const lastSyncedRemoteClipboardRef = useRef<string | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const profileNotRunningRef = useRef(false);

  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState<ViewerCursor | null>(null);
  const [cursorEnabled, setCursorEnabled] = useState(false);
  const [isCursorPressing, setIsCursorPressing] = useState(false);
  const [isTogglingCursor, setIsTogglingCursor] = useState(false);
  const [, setCanvasLayoutTick] = useState(0);
  const [state, setState] = useState<ViewerState>(ViewerPhase.CONNECTING_VIEWER);
  const [isStartingProfile, setIsStartingProfile] = useState(false);
  const [runtimeContextId, setRuntimeContextId] = useState<string | null>(null);

  const cursorOverlayRef = useRef<HTMLDivElement | null>(null);
  const cursorLatestMetaRef = useRef<ViewerCursor | null>(null);
  const cursorRenderVpRef = useRef<{ x: number; y: number } | null>(null);
  const cursorAnimFrameRef = useRef<number | null>(null);
  const cursorAnimStateRef = useRef<{ pendingClick: boolean; targetX: number; targetY: number } | null>(null);
  const cursorPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cursorArcSignRef = useRef(1);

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
    if (!mountedRef.current || profileNotRunningRef.current || connectAttemptRef.current >= 5) return;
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
      remoteInputRef.current?.releaseKeys();
      rfbRef.current = null;
      isConnectingRef.current = false;
      if (current) {
        try {
          current.disconnect();
        } catch {
          // Ignore disconnect errors during cleanup
        }
      }
    },
    [clearReconnectTimer],
  );

  const handleStartProfile = useCallback(async () => {
    if (!id || isStartingProfile) return;

    setIsStartingProfile(true);
    setError(null);
    updateState(ViewerPhase.STARTING_PROFILE);
    try {
      await startProfile(id);
      profileNotRunningRef.current = false;
      connectAttemptRef.current = 0;
      connectRfbRef.current();
    } catch (err) {
      const alreadyRunning = err instanceof ApiError && isProfileAlreadyRunningError(err);
      if (alreadyRunning) {
        // A concurrent Browser Agent start won the race. It is a successful
        // outcome for this viewer: attach to that existing runtime.
        profileNotRunningRef.current = false;
        connectAttemptRef.current = 0;
        connectRfbRef.current();
        return;
      }
      profileNotRunningRef.current = true;
      setError(err instanceof Error ? err.message : "Không thể khởi động profile. Vui lòng thử lại.");
      updateState(ViewerPhase.FAILED);
    } finally {
      setIsStartingProfile(false);
    }
  }, [id, isStartingProfile, updateState]);

  const connectRfb = useCallback(async () => {
    if (!id || !targetRef.current || !mountedRef.current || profileNotRunningRef.current) return;
    if (isConnectingRef.current || stateRef.current === ViewerPhase.CONNECTED || rfbRef.current) {
      return;
    }

    // Set flag SYNCHRONOUSLY to prevent concurrent invocations from racing
    // (e.g. mount effect + BroadcastChannel message arriving in the same tick)
    isConnectingRef.current = true;
    clearReconnectTimer();
    intentionalDisconnectRef.current = false;
    updateState(ViewerPhase.CONNECTING_VIEWER);
    publishViewerState("opening");

    try {
      updateState(ViewerPhase.STARTING_VNC);
      const viewer = await startProfileViewer(id, contextIdFromUrl);
      setRuntimeContextId(viewer.runtimeContextId);
      if (!mountedRef.current || !targetRef.current) return;

      const RFB = await loadViewerRfb<RfbConstructor>();
      if (!mountedRef.current || !targetRef.current) return;

      // Connect noVNC WebSocket directly to the backend, bypassing the Vite
      // proxy at localhost:5173. This frees an HTTP/1.1 socket slot on the
      // main app origin, preventing concurrent API requests from being queued.
      const wsHost = BACKEND_DIRECT.replace(/^http/, "ws");
      const rfb = new RFB(targetRef.current, `${wsHost}${viewer.wsPath}`, { wsProtocols: ["binary"] }) as RfbInstance;
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.showDotCursor = true;

      rfb.addEventListener("connect", () => {
        if (!mountedRef.current || rfbRef.current !== rfb) return;
        isConnectingRef.current = false;
        connectAttemptRef.current = 0;
        setError(null);
        updateState(ViewerPhase.CONNECTED);
        publishViewerState("connected");

        if (/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
          rfb._gestures?.detach();
        }
      });

      rfb.addEventListener("disconnect", () => {
        if (rfbRef.current === rfb) rfbRef.current = null;
        isConnectingRef.current = false;
        if (!mountedRef.current || intentionalDisconnectRef.current) return;
        updateState(ViewerPhase.DISCONNECTED);
        publishViewerState("disconnected");
        scheduleReconnect();
      });

      rfbRef.current = rfb;
    } catch (err) {
      isConnectingRef.current = false;
      if (!mountedRef.current) return;

      const profileNotRunning = err instanceof ApiError && isProfileNotRunningError(err);
      if (profileNotRunning) {
        // If backend returns PROFILE_NOT_RUNNING (e.g. fallback), auto-trigger profile start
        clearReconnectTimer();
        profileNotRunningRef.current = false;
        void handleStartProfile();
        return;
      }

      const isNonRetryable = err instanceof ApiError && isNonRetryableViewerError(err);
      let errorMsg = err instanceof Error ? err.message : String(err);
      if (err instanceof ApiError) {
        const errErrorObj = typeof err.data?.error === "object" && err.data.error !== null
          ? (err.data.error as { publicMessage?: string })
          : null;

        const publicMsg = errErrorObj?.publicMessage || (err as { publicMessage?: string }).publicMessage;
        if (err.code === "THREAD_LIMIT_REACHED" || err.code === "ERR_0X20_27") {
          errorMsg = t(
            "common:errors.ERR_0X20_27",
            "Concurrent browser limit reached. Stop a running profile or upgrade your license to run more in parallel.",
          );
        } else if (err.code === "OS_NOT_LINUX") {
          errorMsg = "Môi trường không phải Linux. Vui lòng chạy hệ thống qua Docker.";
        } else if (err.code === "CONFIG_NOT_FOUND") {
          errorMsg = "Không tìm thấy file cấu hình BOTZVN browser.";
        } else if (err.code === "NO_DISPLAY_AVAILABLE") {
          errorMsg = "Không thể cấp phát màn hình ảo. Vui lòng thử lại sau.";
        } else if (err.code === "VNC_START_FAILED" || err.code === "CONTEXT_VNC_START_FAILED") {
          errorMsg = "Không thể kết nối trình xem VNC. Vui lòng thử lại.";
        } else if (publicMsg) {
          errorMsg = publicMsg;
        }
      }

      setError(errorMsg);
      updateState(ViewerPhase.FAILED);
      publishViewerState("disconnected");
      if (isNonRetryable) {
        clearReconnectTimer();
        return;
      }
      scheduleReconnect();
    }
  }, [clearReconnectTimer, contextIdFromUrl, handleStartProfile, id, publishViewerState, scheduleReconnect, t, updateState]);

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
    document.title = profileNameFromUrl || "Botzvn Browser Manager";
    return () => {
      document.title = "Botzvn Browser Manager";
    };
  }, [profileNameFromUrl]);

  // Initiate connection immediately on mount — no profile fetch needed.
  useEffect(() => {
    if (!id) return;
    void connectRfb();
    return () => {
      disconnectRfb(true);
      if (id) stopProfileViewer(id).catch(() => {});
    };
  }, [connectRfb, disconnectRfb, id]);

  useEffect(() => {
    const reconnectIfNeeded = () => {
      if (!profileNotRunningRef.current && document.visibilityState === "visible" && (stateRef.current === ViewerPhase.DISCONNECTED || stateRef.current === ViewerPhase.FAILED)) {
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
      if (data?.type === "viewer:open-or-reconnect" && data.profileId === id && stateRef.current !== ViewerPhase.CONNECTED && !isConnectingRef.current) {
        // connectRfb already handles the PROFILE_NOT_RUNNING (409) case gracefully,
        // so no need for a pre-check /status call here.
        profileNotRunningRef.current = false;
        setError(null);
        connectAttemptRef.current = 0;
        connectRfbRef.current();
      }
    };
    publishViewerState("opening");
    return () => channel.close();
  }, [id, publishViewerState]);

  const cancelCursorAnimation = useCallback(() => {
    if (cursorAnimFrameRef.current !== null) {
      cancelAnimationFrame(cursorAnimFrameRef.current);
      cursorAnimFrameRef.current = null;
    }
    cursorAnimStateRef.current = null;
  }, []);

  const triggerCursorPressPulse = useCallback((durationMs = 240) => {
    if (cursorPressTimerRef.current !== null) {
      clearTimeout(cursorPressTimerRef.current);
    }
    setIsCursorPressing(true);
    cursorPressTimerRef.current = setTimeout(() => {
      cursorPressTimerRef.current = null;
      if (mountedRef.current) setIsCursorPressing(false);
    }, durationMs);
  }, []);

  const getCursorDisplayPosition = useCallback(
    (c: ViewerCursor | null, overrideVp?: { x: number; y: number } | null) => {
      if (!c || !c.visible || !cursorEnabled) return null;
      const vx = overrideVp ? overrideVp.x : c.x;
      const vy = overrideVp ? overrideVp.y : c.y;
      const canvas = targetRef.current?.querySelector("canvas");
      if (!canvas) {
        return { x: vx, y: vy };
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return { x: vx, y: vy };
      }

      const vpW = c.viewportWidth && c.viewportWidth > 0 ? c.viewportWidth : canvas.width || 1280;
      const vpH = c.viewportHeight && c.viewportHeight > 0 ? c.viewportHeight : canvas.height || 800;
      const fallbackWinW = canvas.width > 0 && vpW > 0 ? vpW : canvas.width || vpW;
      const winW = c.windowWidth && c.windowWidth > 0 ? c.windowWidth : fallbackWinW;

      const fallbackWinH =
        canvas.width > 0 && canvas.height > 0 && vpW > 0
          ? Math.max(vpH, Math.round((canvas.height / canvas.width) * vpW))
          : Math.max(vpH, canvas.height || vpH);

      const winH = c.windowHeight && c.windowHeight > 0 ? c.windowHeight : fallbackWinH;

      const offsetX =
        c.offsetX !== undefined && Number.isFinite(c.offsetX)
          ? c.offsetX
          : Math.max(0, Math.round((winW - vpW) / 2));

      const winX = Math.min(winW, Math.max(0, offsetX + vx));

      const offsetY =
        c.offsetY !== undefined && Number.isFinite(c.offsetY)
          ? c.offsetY
          : Math.max(0, winH - vpH - offsetX);

      const winY = Math.min(winH, Math.max(0, offsetY + vy));

      return {
        x: rect.left + (winX / winW) * rect.width,
        y: rect.top + (winY / winH) * rect.height,
      };
    },
    [cursorEnabled],
  );

  const syncCursorOverlayDom = useCallback(
    (meta: ViewerCursor | null, vp: { x: number; y: number } | null) => {
      const el = cursorOverlayRef.current;
      if (!el || !meta || !vp) return;
      const pos = getCursorDisplayPosition(meta, vp);
      if (!pos) return;
      el.style.left = `${pos.x}px`;
      el.style.top = `${pos.y}px`;
    },
    [getCursorDisplayPosition],
  );

  useEffect(() => {
    if (!runtimeContextId) return;
    // Connect cursor SSE directly to backend to avoid occupying a socket slot
    // in the Vite proxy pool at localhost:5173.
    const cursorUrl = `${BACKEND_DIRECT}/api/v1/runtime-contexts/${encodeURIComponent(runtimeContextId)}/viewer-cursor`;
    const source = new EventSource(cursorUrl);

    const onConfig = (event: Event) => {
      const message = event as MessageEvent<string>;
      try {
        const next = JSON.parse(message.data) as { enabled?: boolean };
        const enabled = Boolean(next.enabled);
        setCursorEnabled(enabled);
        if (!enabled) {
          cancelCursorAnimation();
          cursorLatestMetaRef.current = null;
          cursorRenderVpRef.current = null;
          setCursor(null);
        }
      } catch {
        // Ignore malformed SSE config payload
      }
    };

    const onCursor = (event: Event) => {
      const message = event as MessageEvent<string>;
      try {
        const next = JSON.parse(message.data) as ViewerCursor;
        if (!next.visible || !Number.isFinite(next.x) || !Number.isFinite(next.y)) {
          cancelCursorAnimation();
          cursorLatestMetaRef.current = null;
          cursorRenderVpRef.current = null;
          setCursor(null);
          return;
        }

        cursorLatestMetaRef.current = next;
        setCursor(next);

        const activeAnim = cursorAnimStateRef.current;
        if (activeAnim && Math.hypot(activeAnim.targetX - next.x, activeAnim.targetY - next.y) <= 12) {
          if (next.action === "down") {
            activeAnim.pendingClick = true;
          }
          return;
        }

        const startVp = cursorRenderVpRef.current ?? {
          x: (next.viewportWidth && next.viewportWidth > 0 ? next.viewportWidth : 1280) * 0.5,
          y: (next.viewportHeight && next.viewportHeight > 0 ? next.viewportHeight : 800) * 0.45,
        };

        const dx = next.x - startVp.x;
        const dy = next.y - startVp.y;
        const dist = Math.hypot(dx, dy);

        if (dist <= 12) {
          cancelCursorAnimation();
          const finalVp = { x: next.x, y: next.y };
          cursorRenderVpRef.current = finalVp;
          syncCursorOverlayDom(next, finalVp);
          if (next.action === "down") {
            triggerCursorPressPulse(240);
          }
          return;
        }

        cancelCursorAnimation();
        const durationMs = Math.min(440, Math.max(190, Math.round(150 + Math.sqrt(dist) * 11)));
        const nx = -dy / dist;
        const ny = dx / dist;
        cursorArcSignRef.current *= -1;
        const arcOffset = Math.min(46, Math.max(8, dist * 0.14)) * cursorArcSignRef.current;
        const endVp = { x: next.x, y: next.y };

        const cp1 = {
          x: startVp.x + dx * 0.28 + nx * arcOffset,
          y: startVp.y + dy * 0.28 + ny * arcOffset,
        };

        const cp2 = {
          x: startVp.x + dx * 0.72 + nx * (arcOffset * 0.45),
          y: startVp.y + dy * 0.72 + ny * (arcOffset * 0.45),
        };

        const animState = {
          pendingClick: next.action === "down",
          targetX: next.x,
          targetY: next.y,
        };

        cursorAnimStateRef.current = animState;
        const startTime = performance.now();

        const step = (now: number) => {
          const rawT = Math.min(1, Math.max(0, (now - startTime) / durationMs));
          const t = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - (-2 * rawT + 2) ** 3 / 2;
          const u = 1 - t;
          const vx = u * u * u * startVp.x + 3 * u * u * t * cp1.x + 3 * u * t * t * cp2.x + t * t * t * endVp.x;
          const vy = u * u * u * startVp.y + 3 * u * u * t * cp1.y + 3 * u * t * t * cp2.y + t * t * t * endVp.y;
          const curVp = { x: vx, y: vy };
          cursorRenderVpRef.current = curVp;
          syncCursorOverlayDom(cursorLatestMetaRef.current, curVp);

          if (rawT < 1) {
            cursorAnimFrameRef.current = requestAnimationFrame(step);
          } else {
            cursorAnimFrameRef.current = null;
            cursorAnimStateRef.current = null;
            if (animState.pendingClick) {
              triggerCursorPressPulse(240);
            }
          }
        };

        cursorAnimFrameRef.current = requestAnimationFrame(step);
      } catch {
        // Ignore malformed SSE cursor payload
      }
    };
    source.addEventListener("config", onConfig);
    source.addEventListener("cursor", onCursor);

    return () => {
      source.close();
      cancelCursorAnimation();
      if (cursorPressTimerRef.current !== null) {
        clearTimeout(cursorPressTimerRef.current);
        cursorPressTimerRef.current = null;
      }
      cursorLatestMetaRef.current = null;
      cursorRenderVpRef.current = null;
      setCursor(null);
    };
  }, [cancelCursorAnimation, runtimeContextId, syncCursorOverlayDom, triggerCursorPressPulse]);

  const handleToggleCursor = useCallback(async () => {
    if (!runtimeContextId || isTogglingCursor) return;
    const nextEnabled = !cursorEnabled;
    setIsTogglingCursor(true);
    setCursorEnabled(nextEnabled);
    if (!nextEnabled) {
      cancelCursorAnimation();
      cursorLatestMetaRef.current = null;
      cursorRenderVpRef.current = null;
      setCursor(null);
    }
    try {
      const res = await setProfileViewerCursorEnabled(runtimeContextId, nextEnabled);
      const confirmed = Boolean(res.enabled);
      setCursorEnabled(confirmed);
      if (!confirmed) {
        cancelCursorAnimation();
        cursorLatestMetaRef.current = null;
        cursorRenderVpRef.current = null;
        setCursor(null);
      }
    } catch {
      setCursorEnabled(!nextEnabled);
    } finally {
      setIsTogglingCursor(false);
    }
  }, [cancelCursorAnimation, cursorEnabled, isTogglingCursor, runtimeContextId]);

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
        window.moveTo(item.x, item.y);
        window.resizeTo(item.width, item.height);
        window.moveTo(item.x, item.y);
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

  useEffect(() => {
    const onResize = () => setCanvasLayoutTick((tick) => tick + 1);
    window.addEventListener("resize", onResize);
    const container = targetRef.current;
    let observer: ResizeObserver | null = null;
    if (container && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(onResize);
      observer.observe(container);
    }
    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, []);

  if (error && state !== ViewerPhase.CONNECTED && state !== ViewerPhase.CONNECTING_VIEWER && state !== ViewerPhase.STARTING_VNC) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-950 text-white">
        <div className="mb-2 font-semibold text-red-500">Lỗi</div>
        <div className="text-sm text-slate-400">{error}</div>
      </div>
    );
  }

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-black">
      {state !== ViewerPhase.CONNECTED && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/80 text-white backdrop-blur-sm">
          {state === ViewerPhase.STOPPED && profileNotRunningRef.current ? (
            <div className="flex max-w-sm flex-col items-center px-6 text-center">
              <AlertCircle className="mb-3 h-9 w-9 text-amber-400" />
              <h1 className="text-base font-semibold text-white">Profile chưa chạy</h1>
              <p className="mt-1.5 text-sm leading-6 text-slate-300">Khởi động profile để mở trình xem và kết nối lại tự động.</p>
              {error && error !== "Profile chưa chạy. Hãy start profile trước khi mở viewer." && <p className="mt-2 text-xs text-rose-300">{error}</p>}
              <button
                className="mt-5 inline-flex h-9 items-center gap-2 rounded-md bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-70"
                disabled={isStartingProfile}
                onClick={() => void handleStartProfile()}
                type="button"
              >
                {isStartingProfile ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {isStartingProfile ? "Đang khởi động…" : "Khởi động profile"}
              </button>
            </div>
          ) : (
            <>
              <Loader2 className="mb-3 h-8 w-8 animate-spin text-blue-500" />
              <div className="text-sm font-medium text-slate-200">{state === ViewerPhase.STARTING_VNC ? "Đang khởi động trình xem..." : `Đang kết nối: ${state}...`}</div>
            </>
          )}
        </div>
      )}

      {state === ViewerPhase.CONNECTED && runtimeContextId && (
        <div className="fixed top-2 right-3 z-40 flex items-center">
          <button
            className="shadow-border inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-slate-900/85 px-2.5 text-xs font-medium text-slate-200 backdrop-blur-md transition-all outline-none hover:bg-slate-900 hover:text-white hover:shadow-border-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
            disabled={isTogglingCursor}
            onClick={() => void handleToggleCursor()}
            title="Hiển thị vị trí chuột tự động trên lớp phủ trình xem (không chèn phần tử vào DOM trang đích)"
            type="button"
          >
            <MousePointer2 className="size-3.5 shrink-0 text-slate-300" />
            <span>Con trỏ AI: {cursorEnabled ? "Bật" : "Tắt"}</span>
            <span
              className={`size-2 shrink-0 rounded-full ${
                cursorEnabled ? "bg-emerald-400" : "bg-slate-500"
              }`}
            />
          </button>
        </div>
      )}

      <div className="h-full w-full overflow-hidden bg-black [&_canvas]:h-full [&_canvas]:w-full [&_canvas]:outline-none [&>div]:h-full [&>div]:w-full" ref={targetRef} />
      {cursorEnabled && cursor && (() => {
        const pos = getCursorDisplayPosition(cursor, cursorRenderVpRef.current);
        if (!pos) return null;
        const isPressing = isCursorPressing || cursor.action === "down";

        return (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-40 will-change-[left,top]"
            ref={cursorOverlayRef}
            style={{ left: pos.x, top: pos.y }}
          >
            {isPressing && (
              <span className="absolute -top-3 -left-3 size-6 animate-ping rounded-full bg-emerald-400/50" />
            )}
            <span
              className={`absolute -top-1.5 -left-1.5 size-3 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(15,23,42,0.9)] transition-transform duration-100 ${
                isPressing ? "scale-90 bg-emerald-500" : "scale-100 bg-slate-900"
              }`}
            />
            <svg
              className={`relative top-0.5 left-0.5 size-5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)] transition-transform duration-100 ${
                isPressing ? "scale-90" : "scale-100"
              }`}
              fill="none"
              viewBox="0 0 24 24"
            >
              <path
                d="M4 3L11.5 20L14.2 13.2L21 10.5L4 3Z"
                fill={isPressing ? "#10b981" : "#0f172a"}
                stroke="#ffffff"
                strokeLinejoin="round"
                strokeWidth="1.75"
              />
            </svg>
          </div>
        );
      })()}
      {id && (
        <RemoteImeInput
          contextId={runtimeContextId ?? undefined}
          enabled={state === ViewerPhase.CONNECTED}
          onRemoteClipboard={handleRemoteClipboard}
          profileId={id}
          ref={remoteInputRef}
          rfbRef={rfbRef}
          targetRef={targetRef}
        />
      )}
    </div>
  );
}
