import * as React from "react";

import { useTranslation } from "react-i18next";
import { Eye, Loader2, Pause, RefreshCw, Settings, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { handleApiError } from "@/lib/error-handler";
import { DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";

import { disposeRuntimeContext, drainRuntimeContext } from "../runtime.api";
import { openRuntimeContextViewer, rotateRuntimeContext } from "../runtime.api";

import type { RotatePolicy, RuntimeContext } from "../runtime.api";

interface Props {
  context: RuntimeContext;
  onUpdated?: () => void;
  onEdit?: () => void;
  onViewDetails?: () => void;
}


export function ContextActions({ context, onEdit, onUpdated, onViewDetails }: Props) {
  const { t } = useTranslation("profiles");
  const [loading, setLoading] = React.useState<"rotate" | "drain" | "dispose" | null>(null);

  const isActive = context.state === "active";
  const isDraining = context.state === "draining";
  const isTerminal = context.state === "disposed" || context.state.endsWith("_failed");

  if (isTerminal) return null;

  async function handleRotate(policy: RotatePolicy = "immediate") {
    setLoading("rotate");
    try {
      const rotated = await rotateRuntimeContext(context.id, { policy, interactionMode: context.interactionMode });
      if (context.interactionMode === "interactive") await openRuntimeContextViewer(rotated.id);
      onUpdated?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(null);
    }
  }

  async function handleDrain() {
    setLoading("drain");
    try {
      await drainRuntimeContext(context.id);
      onUpdated?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(null);
    }
  }

  async function handleDispose() {
    setLoading("dispose");
    try {
      try {
        const channel = new BroadcastChannel("botzvn-session-channel");
        channel.postMessage({ type: "close", contextId: context.id });
        channel.close();
      } catch {}
      await disposeRuntimeContext(context.id);
      onUpdated?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(null);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-7 w-7 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" disabled={loading !== null} id={`ctx-actions-${context.id}`}>
          <span className="sr-only">Context actions</span>
          <svg className="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
            <circle cx="8" cy="2" r="1.5" />
            <circle cx="8" cy="8" r="1.5" />
            <circle cx="8" cy="14" r="1.5" />
          </svg>
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-44">
        {isActive && (
          <>
            <DropdownMenuItem className="gap-2 text-xs" onClick={() => handleRotate("immediate")} id={`ctx-rotate-immediate-${context.id}`}>
              <RefreshCw className="h-3.5 w-3.5" />
              Rotate (immediate)
            </DropdownMenuItem>
            <DropdownMenuItem className="gap-2 text-xs" onClick={() => handleRotate("drain")} id={`ctx-rotate-drain-${context.id}`}>
              <RefreshCw className="h-3.5 w-3.5" />
              Rotate (drain)
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="gap-2 text-xs" onClick={handleDrain} id={`ctx-drain-${context.id}`}>
              <Pause className="h-3.5 w-3.5" />
              Drain
            </DropdownMenuItem>
          </>
        )}

        {/* Edit & Detail options */}
        {isActive && <DropdownMenuSeparator />}
        {onEdit && (
          <DropdownMenuItem className="gap-2 text-xs" onClick={onEdit} id={`ctx-edit-${context.id}`}>
            <Settings className="h-3.5 w-3.5" />
            {t("session.editSession", "Chỉnh sửa session")}
          </DropdownMenuItem>
        )}
        {onViewDetails && (
          <DropdownMenuItem className="gap-2 text-xs" onClick={onViewDetails} id={`ctx-view-details-${context.id}`}>
            <Eye className="h-3.5 w-3.5" />
            {t("session.viewDetails", "Xem chi tiết")}
          </DropdownMenuItem>
        )}

        {/* Always allow Dispose for non-terminal contexts (including stopped ones) */}
        {!isTerminal && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2 text-xs text-red-500 focus:bg-red-50 focus:text-red-600 dark:focus:bg-red-950/30"
              onClick={() => {
                if (window.confirm(t("session.confirmDisposeSession", "Xoá vĩnh viễn session này? Dữ liệu sẽ không thể khôi phục."))) {
                  handleDispose();
                }
              }}
              id={`ctx-dispose-${context.id}`}
            >
              {loading === "dispose" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              {t("session.disposeSession", "Xoá vĩnh viễn")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
