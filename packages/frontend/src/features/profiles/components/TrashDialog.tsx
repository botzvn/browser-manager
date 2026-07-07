import { handleApiError } from "@/lib/error-handler";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Trash2, RotateCcw, Loader2 } from "lucide-react";

import { useTranslation } from "react-i18next";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAppStore } from "../store";
import { Checkbox } from "@/components/ui/checkbox";
import { getErrorMessage } from "@/lib/request";

export function TrashDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { trashProfiles, loadTrashProfiles, restoreProfiles, forceDeleteProfiles, isLoading } = useAppStore(
    useShallow((s) => ({
      trashProfiles: s.trashProfiles,
      loadTrashProfiles: s.loadTrashProfiles,
      restoreProfiles: s.restoreProfiles,
      forceDeleteProfiles: s.forceDeleteProfiles,
      isLoading: s.isLoading,
    })),
  );

  const { t } = useTranslation("profiles");

  const [selected, setSelected] = useState<string[]>([]);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      loadTrashProfiles();
      setSelected([]);
    }
  }, [open, loadTrashProfiles]);

  const handleRestore = async (ids: string[]) => {
    setLoadingAction("restore");
    try {
      await restoreProfiles(ids);
      setSelected(selected.filter((id) => !ids.includes(id)));
    } catch (err: any) {
      handleApiError(t("trash.restoreFailed", "Lỗi khôi phục: ") + getErrorMessage(err));
    }
    setLoadingAction(null);
  };

  const handleForceDelete = async (ids: string[]) => {
    if (!confirm(t("trash.confirmForceDelete", "Bạn có chắc chắn muốn xoá vĩnh viễn? Hành động này KHÔNG THỂ khôi phục!"))) return;
    setLoadingAction("delete");
    try {
      await forceDeleteProfiles(ids);
      setSelected(selected.filter((id) => !ids.includes(id)));
    } catch (err: any) {
      handleApiError(t("trash.deleteFailed", "Lỗi xoá: ") + getErrorMessage(err));
    }
    setLoadingAction(null);
  };

  const allSelected = trashProfiles.length > 0 && selected.length === trashProfiles.length;
  const toggleAll = () => {
    if (allSelected) setSelected([]);
    else setSelected(trashProfiles.map((p) => p.id));
  };

  const toggleOne = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-[700px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="h-5 w-5 text-red-500" />
            {t("trash.title", "Thùng rác")}
          </DialogTitle>
          <DialogDescription>{t("trash.description", "Các profile đã xoá nằm ở đây. Bạn có thể khôi phục hoặc xoá vĩnh viễn chúng.")}</DialogDescription>
        </DialogHeader>

        {selected.length > 0 && (
          <div className="bg-primary/5 border-primary/20 mt-2 flex items-center justify-between rounded-md border p-2 text-sm">
            <span className="px-2 font-medium">
              {selected.length} {t("trash.selected", "đã chọn")}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="h-8 text-blue-600 hover:bg-blue-50 hover:text-blue-700" onClick={() => handleRestore(selected)} disabled={loadingAction !== null}>
                {loadingAction === "restore" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1.5 h-4 w-4" />}
                {t("trash.restore", "Khôi phục")}
              </Button>
              <Button variant="outline" size="sm" className="h-8 text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => handleForceDelete(selected)} disabled={loadingAction !== null}>
                {loadingAction === "delete" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1.5 h-4 w-4" />}
                {t("trash.forceDelete", "Xoá vĩnh viễn")}
              </Button>
            </div>
          </div>
        )}

        <div className="mt-4 flex-1 overflow-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 border-b bg-slate-50 shadow-sm dark:bg-slate-800/50">
              <tr>
                <th className="w-10 p-3 text-center">
                  <Checkbox checked={allSelected} onCheckedChange={toggleAll} />
                </th>
                <th className="p-3 text-left text-xs font-medium tracking-wider text-slate-500 uppercase">{t("trash.profileName", "Tên Profile")}</th>
                <th className="p-3 text-left text-xs font-medium tracking-wider text-slate-500 uppercase">{t("trash.os", "Hệ Điều Hành")}</th>
                <th className="p-3 text-right text-xs font-medium tracking-wider text-slate-500 uppercase">{t("trash.actions", "Hành Động")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {isLoading && trashProfiles.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-slate-500">
                    <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin" />
                    {t("trash.loading", "Đang tải...")}
                  </td>
                </tr>
              ) : trashProfiles.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-slate-500">
                    <Trash2 className="mx-auto mb-2 h-8 w-8 opacity-20" />
                    {t("trash.empty", "Thùng rác trống")}
                  </td>
                </tr>
              ) : (
                trashProfiles.map((p) => (
                  <tr key={p.id} className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="p-3 text-center">
                      <Checkbox checked={selected.includes(p.id)} onCheckedChange={() => toggleOne(p.id)} />
                    </td>
                    <td className="p-3 font-medium text-slate-800 dark:text-slate-200">{p.name}</td>
                    <td className="p-3 text-slate-500 capitalize">{p.os}</td>
                    <td className="space-x-2 p-3 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-blue-600 hover:bg-blue-50 hover:text-blue-700"
                        title={t("trash.restore", "Khôi phục")}
                        onClick={() => handleRestore([p.id])}
                        disabled={loadingAction !== null}
                      >
                        <RotateCcw className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-red-600 hover:bg-red-50 hover:text-red-700"
                        title={t("trash.forceDelete", "Xoá vĩnh viễn")}
                        onClick={() => handleForceDelete([p.id])}
                        disabled={loadingAction !== null}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
