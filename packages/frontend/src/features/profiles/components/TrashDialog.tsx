import { useEffect, useMemo, useState } from "react";

import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Apple, Chrome, Loader2, Monitor, RotateCcw, Search, Trash2, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { handleApiError } from "@/lib/error-handler";
import { emptySystemTrash } from "@/features/setup/api";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { useAppStore } from "../store";


export function TrashDialog({ onOpenChange, open }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation("profiles");
  const [selected, setSelected] = useState<string[]>([]);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const { trashProfiles, loadTrashProfiles, restoreProfiles, forceDeleteProfiles, loadProfiles, isLoading } = useAppStore(
    useShallow((s) => ({
      trashProfiles: s.trashProfiles,
      loadTrashProfiles: s.loadTrashProfiles,
      restoreProfiles: s.restoreProfiles,
      forceDeleteProfiles: s.forceDeleteProfiles,
      loadProfiles: s.loadProfiles,
      isLoading: s.isLoading,
    })),
  );

  useEffect(() => {
    if (open) {
      loadTrashProfiles();
      setSelected([]);
      setSearch("");
    }
  }, [open, loadTrashProfiles]);

  const filteredProfiles = useMemo(() => {
    if (!search.trim()) return trashProfiles;
    const q = search.toLowerCase();
    return trashProfiles.filter((p) => p.name.toLowerCase().includes(q) || (p.tags && p.tags.toLowerCase().includes(q)));
  }, [trashProfiles, search]);

  const handleRestore = async (ids: string[]) => {
    setLoadingAction("restore");
    try {
      await restoreProfiles(ids);
      setSelected((prev) => prev.filter((id) => !ids.includes(id)));
      await loadProfiles();
      toast.success(t("trash.restoreSuccess", "Đã khôi phục profile thành công!"));
      window.dispatchEvent(new CustomEvent("botzvn:storage-updated"));
    } catch (err: any) {
      handleApiError(err, t("trash.restoreFailed", "Lỗi khôi phục: "));
    }
    setLoadingAction(null);
  };

  const handleForceDelete = async (ids: string[]) => {
    if (!confirm(t("trash.confirmForceDelete", "Bạn có chắc chắn muốn xoá vĩnh viễn? Hành động này KHÔNG THỂ khôi phục!"))) return;
    setLoadingAction("delete");
    try {
      await forceDeleteProfiles(ids);
      setSelected((prev) => prev.filter((id) => !ids.includes(id)));
      toast.success(t("trash.deleteSuccess", "Đã xóa vĩnh viễn profile và giải phóng dung lượng đĩa thành công!"));
      window.dispatchEvent(new CustomEvent("botzvn:storage-updated"));
    } catch (err: any) {
      handleApiError(err, t("trash.deleteFailed", "Lỗi xoá: "));
    }
    setLoadingAction(null);
  };

  const handleEmptyAll = async () => {
    if (!confirm(t("trash.confirmEmptyAll", "Bạn có chắc chắn muốn xóa vĩnh viễn TẤT CẢ profile trong thùng rác và dọn dẹp dung lượng đĩa?"))) return;
    setLoadingAction("empty_all");
    try {
      await emptySystemTrash();
      await loadTrashProfiles();
      setSelected([]);
      toast.success(t("trash.deleteSuccess", "Đã dọn sạch thùng rác và giải phóng dung lượng đĩa!"));
      window.dispatchEvent(new CustomEvent("botzvn:storage-updated"));
    } catch (err: any) {
      handleApiError(err, t("trash.deleteFailed", "Lỗi dọn thùng rác: "));
    }
    setLoadingAction(null);
  };

  const allFilteredSelected = filteredProfiles.length > 0 && selected.length === filteredProfiles.length;

  const toggleAll = () => {
    if (allFilteredSelected) {
      setSelected([]);
    } else {
      setSelected(filteredProfiles.map((p) => p.id));
    }
  };

  const toggleOne = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden p-6 sm:max-w-2xl" showCloseButton={false}>
        {/* Header */}
        <DialogHeader className="space-y-1 pb-1">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-500 shadow-xs dark:bg-red-950/40 dark:text-red-400">
                <Trash2 className="h-4.5 w-4.5" />
              </div>
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <DialogTitle className="text-sm font-semibold text-slate-800 dark:text-slate-100">{t("trash.title", "Thùng rác")}</DialogTitle>
                  {trashProfiles.length > 0 && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-normal text-slate-500 dark:bg-slate-800 dark:text-slate-400">{trashProfiles.length}</span>
                  )}
                </div>
                <DialogDescription className="text-xs text-slate-400 dark:text-slate-500">{t("trash.description", "Bạn có thể khôi phục hoặc xoá vĩnh viễn chúng.")}</DialogDescription>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {trashProfiles.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0 border-slate-200 bg-white px-2.5 text-xs font-normal text-red-600 shadow-xs hover:bg-red-50 hover:text-red-700 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/40"
                  onClick={handleEmptyAll}
                  disabled={loadingAction !== null}
                >
                  {loadingAction === "empty_all" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Trash2 className="mr-1.5 h-3.5 w-3.5" />}
                  {t("trash.emptyAll", "Dọn sạch tất cả")}
                </Button>
              )}

              <DialogClose
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    aria-label="Close"
                  />
                }
              >
                <X className="h-4 w-4" />
              </DialogClose>
            </div>
          </div>
        </DialogHeader>

        {/* Search & Bulk Bar */}
        {trashProfiles.length > 0 && (
          <div className="mt-2 flex flex-col gap-2">
            <div className="relative">
              <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <Input
                type="text"
                placeholder={t("list.searchPlaceholder", "Search profiles...")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="focus-visible:ring-primary h-8.5 w-full border-slate-200 bg-white pr-8 pl-8.5 text-xs font-normal text-slate-700 shadow-xs placeholder:text-slate-400 focus-visible:ring-1 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {selected.length > 0 && (
              <div className="border-primary/10 bg-primary/5 dark:bg-primary/10 flex items-center justify-between rounded-lg border p-1.5 px-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="bg-primary flex h-4.5 min-w-[18px] items-center justify-center rounded-full px-1 font-mono text-[10px] font-medium text-white shadow-xs">{selected.length}</span>
                  <span className="text-xs font-normal text-slate-700 dark:text-slate-200">
                    {selected.length} {t("trash.selected", "đã chọn")}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setSelected([])} className="hover:text-primary h-6 px-1.5 text-xs font-normal text-slate-400 dark:text-slate-400">
                    {t("list.clearSelection", "Bỏ chọn")}
                  </Button>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-2xs hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-800 dark:hover:bg-blue-950/40 dark:hover:text-blue-400"
                    onClick={() => handleRestore(selected)}
                    disabled={loadingAction !== null}
                  >
                    {loadingAction === "restore" ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3 text-slate-500" />}
                    {t("trash.restore", "Khôi phục")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-2xs hover:border-red-300 hover:bg-red-50/60 hover:text-red-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-red-900 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    onClick={() => handleForceDelete(selected)}
                    disabled={loadingAction !== null}
                  >
                    {loadingAction === "delete" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3 text-slate-500" />}
                    {t("trash.forceDelete", "Xoá vĩnh viễn")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Profile List Container */}
        <div className="mt-2 flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/50">
          {/* Header Row */}
          {filteredProfiles.length > 0 && (
            <div className="grid grid-cols-[40px_1fr_75px_70px] items-center gap-2 border-b border-slate-200/60 bg-slate-50/70 px-4 py-2 text-[11px] font-medium text-slate-400 select-none dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-500">
              <div className="flex items-center justify-center">
                <Checkbox
                  checked={allFilteredSelected}
                  onCheckedChange={toggleAll}
                  aria-label="Select all"
                  className="data-[state=checked]:bg-primary border-slate-300 bg-white shadow-xs dark:border-slate-600 dark:bg-slate-800"
                />
              </div>
              <div className="min-w-0 pl-1">{t("trash.profileName", "Tên Profile")}</div>
              <div className="text-center">{t("trash.os", "OS")}</div>
              <div className="pr-2 text-right">{t("trash.actions", "Hành Động")}</div>
            </div>
          )}

          {/* Scrollable list area */}
          <div className="custom-scrollbar max-h-[420px] flex-1 divide-y divide-slate-100/80 overflow-x-hidden overflow-y-auto dark:divide-slate-800/60">
            {isLoading && trashProfiles.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-slate-400">
                <Loader2 className="text-primary h-6 w-6 animate-spin" />
                <span className="text-xs">{t("trash.loading", "Đang tải...")}</span>
              </div>
            ) : trashProfiles.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-8 py-14 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-700">
                  <Trash2 className="h-6 w-6 text-slate-400" />
                </div>
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{t("trash.empty", "Thùng rác trống")}</p>
                <p className="mt-1 text-xs text-slate-400">{t("trash.noProfilesInTrash", "Không có profile nào trong thùng rác.")}</p>
              </div>
            ) : filteredProfiles.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">{t("list.noProfiles", "Không tìm thấy profile nào phù hợp.")}</div>
            ) : (
              filteredProfiles.map((p) => {
                const isSelected = selected.includes(p.id);
                return (
                  <div
                    key={p.id}
                    className={cn(
                      "group grid grid-cols-[40px_1fr_75px_70px] items-center gap-2 px-4 py-2 transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/50",
                      isSelected && "bg-blue-50/40 dark:bg-blue-950/20",
                    )}
                  >
                    {/* Col 1: Checkbox */}
                    <div className="flex items-center justify-center">
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggleOne(p.id)}
                        aria-label={`Select ${p.name}`}
                        className="data-[state=checked]:bg-primary border-slate-300 bg-white shadow-xs dark:border-slate-600 dark:bg-slate-800"
                      />
                    </div>

                    {/* Col 2: Profile Icon + Name + Tags */}
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/60 bg-slate-50 shadow-xs dark:border-slate-700 dark:bg-slate-800/80">
                        {p.os === "mac" ? <Apple className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" /> : <Monitor className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" />}
                        <div className="absolute -right-1 -bottom-1 flex items-center gap-0.5 rounded-full border border-slate-100 bg-white p-[1.5px] shadow-xs dark:border-slate-800 dark:bg-slate-900">
                          <Chrome className="h-2 w-2 text-blue-500" />
                        </div>
                      </div>

                      <div className="flex min-w-0 flex-1 flex-col justify-center">
                        <span className="truncate text-xs font-normal text-slate-700 dark:text-slate-200" title={p.name}>
                          {p.name}
                        </span>
                        {p.tags && <span className="truncate text-[10px] font-normal text-slate-400 dark:text-slate-500">{p.tags}</span>}
                      </div>
                    </div>

                    {/* Col 3: OS Badge */}
                    <div className="flex items-center justify-center">
                      <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-500 capitalize dark:bg-slate-800 dark:text-slate-400">
                        {p.os || "windows"}
                      </span>
                    </div>

                    {/* Col 4: Action Buttons (Always visible on the right) */}
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6.5 w-6.5 rounded-lg text-slate-400 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-950/40 dark:hover:text-blue-400"
                        title={t("trash.restore", "Khôi phục")}
                        onClick={() => handleRestore([p.id])}
                        disabled={loadingAction !== null}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6.5 w-6.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        title={t("trash.forceDelete", "Xoá vĩnh viễn")}
                        onClick={() => handleForceDelete([p.id])}
                        disabled={loadingAction !== null}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
