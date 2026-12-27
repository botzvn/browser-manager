import * as React from "react";

import { Shield } from "lucide-react";

import type { ContextState } from "../runtime.api";

interface Props {
  state: ContextState;
  nativeFingerprint?: boolean;
  className?: string;
}

const STATE_CONFIG: Record<ContextState, { label: string; color: string; dot: string }> = {
  active: { label: "Active", color: "text-emerald-400", dot: "bg-emerald-400" },
  disposed: { label: "Disposed", color: "text-slate-500", dot: "bg-slate-500" },
  draining: { label: "Draining", color: "text-amber-400", dot: "bg-amber-400 animate-pulse" },
  native_create_failed: { label: "Create Failed", color: "text-red-400", dot: "bg-red-400" },
  native_creating: { label: "Creating", color: "text-blue-400", dot: "bg-blue-400 animate-pulse" },
  requested: { label: "Requested", color: "text-slate-400", dot: "bg-slate-400" },
  stopped: { label: "Stopped", color: "text-slate-500", dot: "bg-slate-400" },
  validating: { label: "Validating", color: "text-blue-400", dot: "bg-blue-400" },
  validation_failed: { label: "Failed", color: "text-red-400", dot: "bg-red-400" },
};


export function RuntimeContextStatusBadge({ className, nativeFingerprint, state }: Props) {
  const cfg = STATE_CONFIG[state] ?? STATE_CONFIG.disposed;
  const showNativeBadge = nativeFingerprint && state === "active";

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${cfg.color} ${className ?? ""}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}
