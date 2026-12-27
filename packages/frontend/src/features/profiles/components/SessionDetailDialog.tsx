import * as React from "react";

import { Check, Copy, XIcon } from "lucide-react";

import { copyToClipboard } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
import { BlurBaseDialog } from "@/components/BaseDialog";

import type { RuntimeContext } from "../runtime.api";

interface Props {
  open: boolean;
  context: RuntimeContext | null;
  onClose: () => void;
}


export function SessionDetailDialog({ context, onClose, open }: Props) {
  const [copiedField, setCopiedField] = React.useState<string | null>(null);

  if (!context) return null;

  const handleCopy = async (field: string, text: string) => {
    const success = await copyToClipboard(text);
    if (success) {
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    }
  };

  const formatTime = (timeStr: string | null) => {
    if (!timeStr) return "--";
    try {
      return new Date(timeStr).toLocaleString();
    } catch {
      return timeStr;
    }
  };

  const DetailRow = ({ copyableText, fieldId, label, value }: { label: string; value: string; copyableText?: string; fieldId?: string }) => (
    <div className="flex flex-col gap-1 border-b border-slate-100 py-2.5 last:border-0 dark:border-slate-800/50">
      <span className="text-[10px] font-bold tracking-wider text-slate-400 uppercase dark:text-slate-500">{label}</span>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs break-all text-slate-800 dark:text-slate-200">{value}</span>
        {copyableText && (
          <Button variant="ghost" size="icon" className="h-6 w-6 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" onClick={() => handleCopy(fieldId || label, copyableText)}>
            {copiedField === (fieldId || label) ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <BlurBaseDialog open={open} onClose={onClose} variant="primary" showCloseButton={true}>
      <div className="space-y-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">Chi tiết Session</h3>
          <p className="text-xs text-slate-400">Thông tin cấu hình và lịch sử hoạt động của session</p>
        </div>

        <div className="rounded-lg border border-slate-200/60 bg-slate-50/50 p-3 dark:border-slate-800 dark:bg-slate-900/30">
          <DetailRow label="Session ID" value={context.id} copyableText={context.id} fieldId="id" />
          <DetailRow label="Trạng thái" value={context.state.toUpperCase()} />
          <DetailRow label="Chế độ lưu trữ" value={context.storageMode === "persistent" ? "Bền vững (Persistent)" : "Tạm thời (Ephemeral)"} />
          <DetailRow label="Chế độ tương tác" value={context.interactionMode === "interactive" ? "Interactive" : "Automation"} />
          <DetailRow
            label="Fingerprint"
            value={context.fingerprintDigest ? `fp:${context.fingerprintDigest}` : "Mặc định (Không có cấu hình đè)"}
            copyableText={context.fingerprintDigest || undefined}
            fieldId="fingerprint"
          />
          <DetailRow label="Proxy" value={context.proxyDigest ? `px:${context.proxyDigest}` : "Mặc định (Dùng proxy của Profile)"} copyableText={context.proxyDigest || undefined} fieldId="proxy" />
          {context.displaySlot && <DetailRow label="Display Slot" value={`Slot ${context.displaySlot.index + 1} (${context.displaySlot.width}x${context.displaySlot.height})`} />}
        </div>

        <div>
          <span className="text-[10px] font-bold tracking-wider text-slate-400 uppercase dark:text-slate-500">Mốc thời gian</span>
          <div className="mt-1.5 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg border border-slate-100 bg-slate-50/20 p-2.5 dark:border-slate-800/40 dark:bg-slate-900/10">
              <span className="mb-0.5 block text-[10px] text-slate-400">Khởi tạo</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">{formatTime(context.createdAt)}</span>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/20 p-2.5 dark:border-slate-800/40 dark:bg-slate-900/10">
              <span className="mb-0.5 block text-[10px] text-slate-400">Kích hoạt</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">{formatTime(context.activatedAt)}</span>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/20 p-2.5 dark:border-slate-800/40 dark:bg-slate-900/10">
              <span className="mb-0.5 block text-[10px] text-slate-400">Tạm dừng</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">{formatTime(context.stoppedAt)}</span>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/20 p-2.5 dark:border-slate-800/40 dark:bg-slate-900/10">
              <span className="mb-0.5 block text-[10px] text-slate-400">Huỷ (Dispose)</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">{formatTime(context.disposedAt)}</span>
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <DialogClose
            render={
              <Button className="h-8 rounded-lg border-0 bg-slate-100 px-4 text-xs font-semibold text-slate-800 shadow-none hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
                Đóng
              </Button>
            }
          />
        </div>
      </div>
    </BlurBaseDialog>
  );
}
