import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Edit2, Layers, Plus, Trash2, Users } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useGroupStore } from "./store";
import { PageLayout, PageToolbar, PageContent, PageCard } from "@/components/layout/PageLayout";
import type { GroupData } from "@/lib/api";
import { useUIStore } from "@/store/useUIStore";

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

  useEffect(() => {
    loadGroups();
    setPageTitle(t("title") as string);
    return () => setPageTitle("");
  }, [loadGroups, setPageTitle, t]);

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

  return (
    <PageLayout>
      <PageToolbar>
        <div className="text-sm font-medium text-slate-500">{t("subtitle", "Organize your browser profiles into groups")}</div>
        <Button onClick={() => handleOpenModal()} className="shadow-border flex h-9 cursor-pointer items-center gap-2 border-0 px-4">
          <Plus className="mr-1 h-4 w-4" />
          {t("create", "Create Group")}
        </Button>
      </PageToolbar>

      <PageContent>
        <PageCard>
          {isLoading && groups.length === 0 ? (
            /* Loading state */
            <div className="flex flex-col items-center justify-center py-16 text-slate-400">
              <div className="border-t-primary mb-3 h-8 w-8 animate-spin rounded-full border-2 border-slate-200" />
              <p className="text-sm">{t("checking") || "Loading..."}</p>
            </div>
          ) : groups.length === 0 ? (
            /* Empty state */
            <div className="flex flex-col items-center justify-center px-8 py-16 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-700">
                <Layers className="h-8 w-8 text-slate-400" />
              </div>
              <h3 className="mb-1 text-base font-semibold text-slate-700 dark:text-slate-300">{t("noGroups")}</h3>
              <p className="mb-5 max-w-xs text-sm text-slate-500 dark:text-slate-400">{t("noGroupsHint", "Create a group to organize your browser profiles and manage them together.")}</p>
              <Button variant="outline" onClick={() => handleOpenModal()} className="hover:border-primary/40 hover:bg-primary/5 border-slate-200 shadow-sm transition-all">
                <Plus className="mr-2 h-4 w-4" />
                {t("create")}
              </Button>
            </div>
          ) : (
            /* Data table - card has p-0, table uses its own internal inset padding pl-6/pr-6 */
            <Table>
              <TableHeader>
                <TableRow className="border-b border-slate-200/60 bg-slate-50/70 hover:bg-slate-50/70 dark:border-slate-700/50 dark:bg-slate-800/60">
                  <TableHead className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("name")}</TableHead>
                  <TableHead className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("description")}</TableHead>
                  <TableHead className="text-center text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("profileCount")}</TableHead>
                  <TableHead className="text-right text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">{t("actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.map((g) => (
                  <TableRow key={g.id} className="border-b border-slate-100/80 transition-colors hover:bg-slate-50/60 dark:border-slate-700/30 dark:hover:bg-slate-700/30">
                    {/* Name column - uses inherited pl-6 from TableCell first:pl-6 */}
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="h-3 w-3 flex-shrink-0 rounded-full shadow-sm ring-[1.5px] ring-white dark:ring-slate-700" style={{ backgroundColor: g.color || PRESET_COLORS[0] }} />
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
                        variant="secondary"
                        className="inline-flex items-center gap-1 border border-slate-200/60 bg-slate-100/80 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:border-slate-600/40 dark:bg-slate-700 dark:text-slate-300"
                      >
                        <Users className="h-3 w-3" />
                        {g.profile_count ?? 0}
                      </Badge>
                    </TableCell>

                    {/* Actions - uses inherited pr-6 from TableCell last:pr-6 */}
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleOpenModal(g)}
                          className="hover:text-primary hover:bg-primary/10 h-8 w-8 cursor-pointer text-slate-400 transition-colors"
                          title={t("edit")}
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDelete(g)}
                          className="hover:text-destructive hover:bg-destructive/10 h-8 w-8 cursor-pointer text-slate-400 transition-colors"
                          title={t("delete")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </PageCard>
      </PageContent>

      {/* Create / Edit Modal */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="gap-0 overflow-hidden rounded-xl border border-slate-200/80 bg-white/95 p-0 shadow-lg backdrop-blur-md sm:max-w-md dark:border-slate-700/50 dark:bg-slate-800/95">
          <DialogHeader className="border-b border-slate-100 px-6 py-5 dark:border-slate-700">
            <DialogTitle className="text-lg font-semibold text-slate-900 dark:text-white">{editingGroup ? t("edit") : t("create")}</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmit}>
            <div className="space-y-5 px-6 py-5">
              {/* Name */}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  {t("name")} <span className="text-destructive">*</span>
                </label>
                <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Project A" className="focus-visible:ring-primary/20 border-slate-200 dark:border-slate-600" />
              </div>

              {/* Description */}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  {t("description")}
                  <span className="ml-1 text-xs font-normal text-slate-400">(optional)</span>
                </label>
                <Input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short description..."
                  className="focus-visible:ring-primary/20 border-slate-200 dark:border-slate-600"
                />
              </div>

              {/* Color picker */}
              <div>
                <label className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-300">{t("color")}</label>
                <div className="flex flex-wrap gap-2">
                  {PRESET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      title={c}
                      className={`focus-visible:ring-primary h-7 w-7 cursor-pointer rounded-full transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                        color === c ? "scale-125 ring-2 ring-offset-2 ring-offset-white dark:ring-offset-slate-800" : "opacity-75 hover:scale-110 hover:opacity-100"
                      }`}
                      style={color === c ? ({ backgroundColor: c, "--tw-ring-color": c } as React.CSSProperties) : { backgroundColor: c }}
                    />
                  ))}
                </div>
                {/* Selected color preview */}
                <div className="mt-3 flex items-center gap-2">
                  <div className="h-4 w-4 rounded-full shadow-sm" style={{ backgroundColor: color }} />
                  <span className="font-mono text-xs text-slate-500">{color}</span>
                </div>
              </div>
            </div>

            <DialogFooter className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/50 px-6 py-4 dark:border-slate-700/50 dark:bg-slate-800/30">
              <Button
                type="button"
                onClick={handleCloseModal}
                className="cursor-pointer border-0 bg-slate-100 text-slate-700 shadow-sm transition-colors hover:bg-slate-200 dark:bg-slate-700/50 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={isSubmitting || !name.trim()} className="cursor-pointer shadow-sm">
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
