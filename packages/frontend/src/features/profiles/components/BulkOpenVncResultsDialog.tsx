import { useTranslation } from "react-i18next";
import { Check, CheckCircle, Eye, ShieldAlert, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Dialog, DialogContent, DialogDescription } from "@/components/ui/dialog";

interface ResultsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  results: Array<{
    id: string;
    name: string;
    status: "opened" | "already_open" | "failed" | "blocked";
    error?: string;
  }>;
}


/*
 * BulkOpenVncResultsDialog displays the outcome of VNC opening operations.
 * Renders counts of successful, failed, already running, and browser-blocked popups.
 */
export function BulkOpenVncResultsDialog({ onOpenChange, open, results }: ResultsDialogProps) {
  const { t } = useTranslation("profiles");

  const openedCount = results.filter((r) => r.status === "opened").length;
  const alreadyOpenCount = results.filter((r) => r.status === "already_open").length;
  const failedCount = results.filter((r) => r.status === "failed").length;
  const blockedCount = results.filter((r) => r.status === "blocked").length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-slate-800 dark:text-slate-200">{t("bulkOpenVnc.title", "Browser Open Results")}</DialogTitle>
          <DialogDescription className="text-slate-500 dark:text-slate-400">{t("bulkOpenVnc.description", "Startup status and browser popup report for selected profiles.")}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-4 gap-2.5 py-4">
          <div className="flex flex-col items-center rounded-xl bg-emerald-50/50 p-2.5 text-center dark:bg-emerald-500/10">
            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">{t("bulkOpenVnc.opened", "Opened")}</span>
            <span className="text-lg font-bold text-emerald-700 dark:text-emerald-300">{openedCount}</span>
          </div>
          <div className="flex flex-col items-center rounded-xl bg-blue-50/50 p-2.5 text-center dark:bg-blue-500/10">
            <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">{t("bulkOpenVnc.active", "Active")}</span>
            <span className="text-lg font-bold text-blue-700 dark:text-blue-300">{alreadyOpenCount}</span>
          </div>
          <div className="flex flex-col items-center rounded-xl bg-rose-50/50 p-2.5 text-center dark:bg-rose-500/10">
            <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">{t("bulkOpenVnc.failed", "Failed")}</span>
            <span className="text-lg font-bold text-rose-700 dark:text-rose-300">{failedCount}</span>
          </div>
          <div className="flex flex-col items-center rounded-xl bg-amber-50/50 p-2.5 text-center dark:bg-amber-500/10">
            <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">{t("bulkOpenVnc.blocked", "Blocked")}</span>
            <span className="text-lg font-bold text-amber-700 dark:text-amber-300">{blockedCount}</span>
          </div>
        </div>

        <div className="max-h-[260px] overflow-y-auto rounded-xl border border-slate-100 bg-slate-50/30 p-1.5 dark:border-slate-800 dark:bg-slate-900/30">
          {results.length === 0 ? (
            <div className="py-6 text-center text-sm text-slate-400">{t("bulkOpenVnc.noResults", "No data")}</div>
          ) : (
            <div className="divide-y divide-slate-100/50 dark:divide-slate-800/50">
              {results.map((item) => (
                <div key={item.id} className="flex items-center justify-between px-3 py-2 text-sm">
                  <span className="max-w-[200px] truncate font-semibold text-slate-700 dark:text-slate-300">{item.name}</span>
                  <div className="flex items-center gap-1.5">
                    {item.status === "opened" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                        <Check className="h-3 w-3" />
                        {t("bulkOpenVnc.status.opened", "Opened")}
                      </span>
                    )}
                    {item.status === "already_open" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-600 dark:bg-blue-500/10 dark:text-blue-400">
                        <Eye className="h-3 w-3" />
                        {t("bulkOpenVnc.status.alreadyOpen", "Running")}
                      </span>
                    )}
                    {item.status === "failed" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-600 dark:bg-rose-500/10 dark:text-rose-400" title={item.error}>
                        <XCircle className="h-3 w-3" />
                        {t("bulkOpenVnc.status.failed", "Error")}
                      </span>
                    )}
                    {item.status === "blocked" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
                        <ShieldAlert className="h-3 w-3" />
                        {t("bulkOpenVnc.status.blocked", "Popup blocked")}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} className="w-full sm:w-auto">
            {t("bulkOpenVnc.close", "Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
