import { useEffect, useRef, useState } from "react";

import { Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ProfileData } from "../../profiles/types";
import { startProfileViewer, stopProfileViewer } from "../../profiles/api";

type RfbInstance = {
  scaleViewport: boolean;
  resizeSession: boolean;
  showDotCursor: boolean;
  disconnect: () => void;
  addEventListener: (type: string, listener: () => void) => void;
};

export function ProfileViewerDialog({ profile, onClose }: { profile: ProfileData | null; onClose: () => void }) {
  const targetRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<RfbInstance | null>(null);
  const [state, setState] = useState("connecting");

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!profile || !targetRef.current) return;
    const currentProfile = profile;
    let cancelled = false;
    setState("connecting");

    async function connect() {
      try {
        setState("starting x11vnc");
        const viewer = await startProfileViewer(currentProfile.id);
        if (cancelled || !targetRef.current) return;

        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        const rfbPath = "/vendor/novnc/core/rfb.js";
        const { default: RFB } = await import(/* @vite-ignore */ rfbPath);
        if (cancelled || !targetRef.current) return;

        const rfb = new RFB(targetRef.current, `${protocol}//${window.location.host}${viewer.wsPath}`, {
          wsProtocols: ["binary"],
        }) as RfbInstance;
        rfb.scaleViewport = true;
        rfb.resizeSession = false;
        rfb.showDotCursor = true;
        rfb.addEventListener("connect", () => setState("connected"));
        rfb.addEventListener("disconnect", () => setState("disconnected"));
        rfbRef.current = rfb;
      } catch (err: any) {
        setState(err.message || "viewer failed");
      }
    }

    connect();

    return () => {
      cancelled = true;
      if (rfbRef.current) {
        try {
          rfbRef.current.disconnect();
        } catch { }
        rfbRef.current = null;
      }
      stopProfileViewer(currentProfile.id).catch(() => { });
    };
  }, [profile]);

  if (!profile) return null;

  const screenWidth = (profile as any).screen?.width || (profile.fingerprint as any)?.screen?.width || 1280;
  const screenHeight = (profile as any).screen?.height || (profile.fingerprint as any)?.screen?.height || 800;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          height: `min(${screenHeight + 40}px, 92vh)`,
          width: "auto",
          aspectRatio: `${screenWidth} / ${screenHeight + 40}`,
        }}
        className="relative flex max-w-[96vw] flex-col overflow-hidden rounded-xl border border-slate-700 bg-black shadow-2xl"
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-slate-700/60 bg-slate-900/90 px-3">
          <div className="min-w-0">
            <span className="truncate text-sm font-semibold text-white">{profile.name}</span>
            {state !== "connected" && <span className="ml-2 text-xs text-slate-400">{state}</span>}
          </div>
          <Button variant="ghost" size="icon" className="h-7 w-7 text-slate-400 hover:bg-slate-800 hover:text-white" onClick={onClose}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>

        {state !== "connected" && (
          <div className="absolute inset-0 top-10 z-10 flex flex-col items-center justify-center bg-slate-950/90">
            <Loader2 className="mb-3 h-7 w-7 animate-spin text-blue-500" />
            <div className="text-sm font-medium text-slate-300">{state === "starting x11vnc" ? "Đang khởi động trình duyệt..." : `${state}...`}</div>
          </div>
        )}

        <div ref={targetRef} className="flex-1 overflow-hidden bg-black [&_canvas]:h-full [&_canvas]:w-full [&_canvas]:outline-none [&>div]:h-full [&>div]:w-full" />
      </div>
    </div>
  );
}
