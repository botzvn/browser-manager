import { useCallback, useEffect, useRef, useState } from "react";

import { useParams } from "react-router-dom";
import { AlertCircle, Loader2 } from "lucide-react";

import { ApiError } from "@/lib/request";

import { loadViewerRfb } from "../viewer-rfb";
import { RemoteImeInput } from "../components/RemoteImeInput";
import { getRuntimeContext, openRuntimeContextViewer } from "../runtime.api";

import type { RuntimeContext } from "../runtime.api";
import type { RemoteInputRfb } from "../components/RemoteImeInput";

declare const __BACKEND_DIRECT_URL__: string | undefined;
const BACKEND_DIRECT =
  typeof __BACKEND_DIRECT_URL__ !== "undefined" && __BACKEND_DIRECT_URL__
    ? __BACKEND_DIRECT_URL__
    : `${window.location.protocol}//${window.location.host}`;

type RfbInstance = RemoteInputRfb & {
  background: string;
  scaleViewport: boolean;
  resizeSession: boolean;
  showDotCursor: boolean;
  disconnect: () => void;
  addEventListener: (type: string, listener: () => void) => void;
};

type RfbConstructor = new (target: HTMLDivElement, url: string, options: { wsProtocols: string[] }) => RfbInstance;


/** Native Chrome window streamed from this context's isolated X11 display slot. */
export function ProfileSessionViewerPage() {
  const { contextId } = useParams<{ contextId: string }>();
  const targetRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<RfbInstance | null>(null);
  const [context, setContext] = useState<RuntimeContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function connect() {
      if (!contextId || !targetRef.current) return;
      try {
        const current = await getRuntimeContext(contextId);
        if (cancelled) return;
        setContext(current);
        if (current.state !== "active") throw new Error(`Session is not active (state=${current.state}).`);

        const opened = await openRuntimeContextViewer(contextId);
        if (cancelled || !targetRef.current) return;
        setContext(opened);
        if (opened.viewer.transport !== "native_vnc" || !opened.viewer.wsPath) {
          throw new Error("Session does not have a native display slot available.");
        }

        const RFB = await loadViewerRfb<RfbConstructor>();
        if (cancelled || !targetRef.current) return;

        const wsHost = BACKEND_DIRECT.replace(/^http/, "ws");
        const rfb = new RFB(targetRef.current, `${wsHost}${opened.viewer.wsPath}`, { wsProtocols: ["binary"] }) as RfbInstance;
        rfb.background = "#000000";
        rfb.scaleViewport = true;
        rfb.resizeSession = false;
        rfb.showDotCursor = true;

        rfb.addEventListener("connect", () => {
          if (!cancelled) {
            setConnected(true);
            setError(null);
          }
        });

        rfb.addEventListener("disconnect", () => {
          if (!cancelled) {
            setConnected(false);
            setError((prev) => prev || "Disconnected from VNC display server. Stop and restart the profile if settings were recently changed.");
          }
        });

        rfbRef.current = rfb;
      } catch (connectError: any) {
        if (!cancelled) {
          const rawMsg = connectError instanceof ApiError ? connectError.message : connectError instanceof Error ? connectError.message : String(connectError);
          const errorCode = connectError?.data?.error?.code || connectError?.code;
          if (errorCode === "HOST_NOT_FOUND" || errorCode === "CONTEXT_NOT_ACTIVE" || /Host not found/i.test(rawMsg)) {
            setError("Profile is not running or its host has not started. Return to Profiles and start the profile before opening this session.");
          } else if (errorCode === "INTERACTIVE_SLOT_LIMIT" || /display-slot limit/i.test(rawMsg)) {
            setError("Reached the maximum of 4 interactive viewer slots on this host. Close another session viewer and try again.");
          } else if (errorCode === "DISPLAY_SLOT_OUT_OF_BOUNDS" || errorCode === "DISPLAY_SLOT_HOST_RESTART_REQUIRED" || /out of host framebuffer bounds/i.test(rawMsg)) {
            setError("Host framebuffer was not initialized for all 4 display slots. Stop and start the profile once, then reopen this session.");
          } else {
            setError(rawMsg);
          }
        }
      }
    }

    void connect();

    return () => {
      cancelled = true;
      try {
        rfbRef.current?.disconnect();
      } catch {}
      rfbRef.current = null;
    };
  }, [contextId]);

  useEffect(() => {
    if (!contextId) return;
    const sessionChannel = new BroadcastChannel("botzvn-session-channel");
    const profileChannel = new BroadcastChannel("botzvn-profile-channel");

    const handleMessage = (source: string, event: MessageEvent) => {
      const data = event.data;
      console.log(`[DEBUG ProfileSessionViewerPage from ${source}] Received:`, data, "target contextId:", contextId, "current context:", context);
      if (!data) return;
      if (
        data.type === "close" &&
        (data.contextId === contextId || (context?.profileId && data.profileId === context.profileId) || (!data.contextId && data.profileId && context?.profileId === data.profileId))
      ) {
        console.log("[DEBUG ProfileSessionViewerPage] Calling window.close() for contextId:", contextId);
        window.close();
      }
    };

    sessionChannel.onmessage = (e) => handleMessage("botzvn-session-channel", e);
    profileChannel.onmessage = (e) => handleMessage("botzvn-profile-channel", e);

    return () => {
      sessionChannel.close();
      profileChannel.close();
    };
  }, [contextId, context?.profileId]);

  const lastSyncedRemoteClipboardRef = useRef<string | null>(null);

  const handleRemoteClipboard = useCallback((text: string) => {
    if (lastSyncedRemoteClipboardRef.current === text) return;
    lastSyncedRemoteClipboardRef.current = text;
    navigator.clipboard?.writeText?.(text).catch(() => {});
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col bg-slate-950 text-white">
      <main className="relative min-h-0 flex-1 overflow-hidden bg-black">
        <div ref={targetRef} className="h-full w-full overflow-hidden bg-black [&_canvas]:!mt-0 [&_canvas]:!mb-auto [&_canvas]:h-full [&_canvas]:w-full [&_canvas]:outline-none [&>div]:h-full [&>div]:w-full" />
        {!connected && !error && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-slate-400">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            Opening native session display...
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-rose-300">
            <AlertCircle className="h-6 w-6 text-rose-400" />
            <p className="max-w-md text-sm">{error}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-2 rounded-md bg-slate-800 px-4 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 active:bg-slate-600"
            >
              Retry
            </button>
          </div>
        )}
        <RemoteImeInput
          enabled={connected}
          profileId={context?.profileId || null}
          contextId={contextId}
          targetRef={targetRef}
          rfbRef={rfbRef}
          onRemoteClipboard={handleRemoteClipboard}
        />
      </main>
    </div>
  );
}
