import React from "react";
import { useEffect, useState } from "react";

import { useTranslation } from "react-i18next";
import { Check, Edit2, Layers, Plus, Trash2, Users } from "lucide-react";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useUIStore } from "@/store/useUIStore";
import { PageCard, PageContent, PageLayout, PageToolbar } from "@/components/layout/PageLayout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { useGroupStore } from "./store";

import type { GroupData } from "@/lib/api";

const PRESET_COLORS = ["#64748b", "#ef4444", "#f97316", "#f59e0b", "#84cc16", "#22c55e", "#06b6d4", "#3b82f6", "#6366f1", "#8b5cf6", "#d946ef", "#f43f5e"];


export function GroupsPage() {
  const setPageTitle = useUIStore((s) => s.setPageTitle);

  const { t } = useTranslation("groups");

  const { groups, loadGroups, addGroup, editGroup, removeGroup, isLoading } = useGroupStore();

  const [isModalOpen, setIsModalOpen] = useState(false);

  const [editingGroup, setEditingGroup] = useState<GroupData | null>(null);

  // Form State
  const [name, setName] = useState("");

  const [description, setDescription] = useState("");

  const [color, setColor] = useState(PRESET_COLORS[0]);

  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleOpenModal = (group?: GroupData) => {
    if (group) {
      setEditingGroup(group);
      setName(group.name);
      setDescription(group.description || "");
      setColor(group.color || PRESET_COLORS[0]);
    } else {
      setEditingGroup(null);
      setName("");
      setDescription("");
      setColor(PRESET_COLORS[0]);
    }
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingGroup(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setIsSubmitting(true);
    try {
      if (editingGroup) {
        await editGroup(editingGroup.id, { name, description, color });
      } else {
        await addGroup({ name, description, color });
      }
      handleCloseModal();
    } catch (error) {
      console.error(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (group: GroupData) => {
    if (confirm(t("confirmDelete"))) {
      try {
        await removeGroup(group.id);
      } catch (error) {
        console.error(error);
      }
    }
  };

  useEffect(() => {
    loadGroups();
    setPageTitle(t("title") as string);
    return () => setPageTitle("");
  }, [loadGroups, setPageTitle, t]);

  return (
    <PageLayout>
      <PageToolbar>
        <div className="text-sm font-medium text-slate-500">{t("subtitle", "Organize your browser profiles into groups")}</div>
        <Button
          className="h-8 shrink-0 cursor-pointer rounded-lg border-0 px-3.5 text-xs font-medium text-white"
          onClick={() => handleOpenModal()}
        >
          <Plus className="h-4 w-4" />
          {t("create", "Create Group")}
        </Button>
      </PageToolbar>

      <PageContent>
        {isLoading && groups.length === 0 ? (
          <PageCard>
            <div className="flex flex-col items-center justify-center py-16 text-slate-400">
              <div className="border-t-primary mb-3 h-8 w-8 animate-spin rounded-full border-2 border-slate-200" />
              <p className="text-sm">{t("checking") || "Loading..."}</p>
            </div>
          </PageCard>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white/50 px-8 py-20 text-center backdrop-blur-md dark:border-slate-700 dark:bg-slate-800/50">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-700">
              <Layers className="h-8 w-8 text-slate-400" />
            </div>
            <h3 className="mb-1 text-base font-semibold text-slate-700 dark:text-slate-300">{t("noGroups")}</h3>
            <p className="mb-5 max-w-xs text-sm text-slate-500 dark:text-slate-400">{t("noGroupsHint", "Create a group to organize your browser profiles and manage them together.")}</p>
            <Button
              className="shadow-border hover:shadow-border-hover h-8 cursor-pointer gap-1.5 rounded-lg border-0 bg-white px-3.5 text-xs font-medium text-slate-700 transition-all hover:bg-slate-50 active:scale-[0.98] dark:bg-slate-800 dark:text-slate-300"
              onClick={() => handleOpenModal()}
              variant="outline"
            >
              <Plus className="mr-1 h-4 w-4" />
              {t("create")}
            </Button>
          </div>
        ) : (
          <PageCard>
            {/* Data table - card has p-0, table uses its own internal inset padding pl-6/pr-6 */}
            <Table>
              <TableHeader>
                <TableRow className="border-0 bg-slate-100/80 shadow-[0_1px_0_0_rgba(15,23,42,0.05)] hover:bg-slate-100/80 dark:bg-slate-800/70 dark:shadow-[0_1px_0_0_rgba(255,255,255,0.06)]">
                  <TableHead className="h-9 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("name")}</TableHead>
                  <TableHead className="h-9 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("description")}</TableHead>
                  <TableHead className="h-9 text-center text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("profileCount")}</TableHead>
                  <TableHead className="h-9 text-right text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.map((g) => (
                  <TableRow className="border-0 shadow-[0_1px_0_0_rgba(15,23,42,0.035)] transition-colors hover:bg-slate-50/80 dark:shadow-[0_1px_0_0_rgba(255,255,255,0.03)] dark:hover:bg-slate-800/50" key={g.id}>
                    {/* Name column - uses inherited pl-6 from TableCell first:pl-6 */}
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: g.color || PRESET_COLORS[0] }} />
                        <span className="font-semibold text-slate-800 dark:text-slate-100">{g.name}</span>
                      </div>
                    </TableCell>

                    {/* Description */}
                    <TableCell className="max-w-xs truncate text-sm text-slate-500 dark:text-slate-400">
                      {g.description || <span className="text-xs text-slate-300 italic dark:text-slate-600">—</span>}
                    </TableCell>

                    {/* Profile count */}
                    <TableCell className="text-center">
                      <Badge
                        className="inline-flex items-center gap-1 border-0 bg-slate-100/80 px-2.5 py-0.5 text-xs font-semibold text-slate-700 shadow-none dark:bg-slate-800/60 dark:text-slate-300"
                        variant="secondary"
                      >
                        <Users className="h-3 w-3" />
                        {g.profile_count ?? 0}
                      </Badge>
                    </TableCell>

                    {/* Actions - uses inherited pr-6 from TableCell last:pr-6 */}
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          className="hover:text-primary hover:bg-primary/10 h-8 w-8 cursor-pointer text-slate-400 transition-colors"
                          onClick={() => handleOpenModal(g)}
                          size="icon"
                          title={t("edit")}
                          variant="ghost"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          className="hover:text-destructive hover:bg-destructive/10 h-8 w-8 cursor-pointer text-slate-400 transition-colors"
                          onClick={() => handleDelete(g)}
                          size="icon"
                          title={t("delete")}
                          variant="ghost"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </PageCard>
        )}
      </PageContent>

      {/* Create / Edit Modal */}
      <Dialog onOpenChange={setIsModalOpen} open={isModalOpen}>
        <DialogContent className="shadow-border gap-0 overflow-hidden rounded-2xl border-0 bg-white p-0 shadow-2xl sm:max-w-md dark:bg-slate-900">
          <DialogHeader className="shrink-0 bg-white px-6 pt-5 pb-2 dark:bg-slate-900">
            <DialogTitle className="text-foreground text-base font-semibold tracking-tight">{editingGroup ? t("edit") : t("create")}</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmit}>
            <div className="space-y-4 bg-white px-6 py-3 dark:bg-slate-900">
              {/* Name */}
              <div className="space-y-1.5">
                <label className="text-foreground block text-xs font-medium">
                  {t("name")} <span className="text-destructive">*</span>
                </label>
                <Input
                  className="border-0 bg-slate-100/80 shadow-none focus-visible:bg-slate-100 focus-visible:ring-0 dark:bg-slate-800/60 dark:focus-visible:bg-slate-800"
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Project A"
                  required
                  value={name}
                />
              </div>

              {/* Description */}
              <div className="space-y-1.5">
                <label className="text-foreground block text-xs font-medium">
                  {t("description")}
                  <span className="ml-1 text-xs font-normal text-slate-400">(optional)</span>
                </label>
                <Input
                  className="border-0 bg-slate-100/80 shadow-none focus-visible:bg-slate-100 focus-visible:ring-0 dark:bg-slate-800/60 dark:focus-visible:bg-slate-800"
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short description..."
                  value={description}
                />
              </div>

              {/* Color picker */}
              <div className="space-y-1.5">
                <label className="text-foreground block text-xs font-medium">{t("color")}</label>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {PRESET_COLORS.map((c) => {
                    const isSelected = color === c;

                    return (
                      <button
                        aria-label={c}
                        className={cn(
                          "relative flex size-6 cursor-pointer items-center justify-center rounded-full border-0 shadow-none transition-transform hover:scale-110 focus:outline-none focus-visible:outline-none",
                          isSelected && "scale-105",
                        )}
                        key={c}
                        onClick={() => setColor(c)}
                        style={{ backgroundColor: c }}
                        title={c}
                        type="button"
                      >
                        {isSelected && <Check className="size-3.5 stroke-[2.5] text-white" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <DialogFooter className="shrink-0 bg-white px-6 pt-2 pb-5 dark:bg-slate-900">
              <Button
                className="cursor-pointer border-0 text-slate-600 shadow-none hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                onClick={handleCloseModal}
                size="sm"
                type="button"
                variant="ghost"
              >
                {t("cancel")}
              </Button>
              <Button className="cursor-pointer border-0 shadow-none" disabled={isSubmitting || !name.trim()} size="sm" type="submit">
                {isSubmitting ? (
                  <span className="flex items-center gap-2">
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                    {t("saving", "Saving...")}
                  </span>
                ) : (
                  t("save")
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageLayout>
  );
}
