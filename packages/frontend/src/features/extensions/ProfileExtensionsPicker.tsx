import { useCallback, useEffect, useState } from "react";

import { Check, Puzzle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ExtensionData } from "@/lib/api";
import * as api from "@/lib/api";

interface ProfileExtensionsPickerProps {
  profileId: string;
  onChange?: (extensionIds: string[]) => void;
}

export function ProfileExtensionsPicker({ profileId, onChange }: ProfileExtensionsPickerProps) {
  const { t } = useTranslation("extensions");
  const [allExtensions, setAllExtensions] = useState<ExtensionData[]>([]);
  const [assignedIds, setAssignedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [all, assigned] = await Promise.all([api.getExtensions("ALL"), api.getProfileExtensions(profileId)]);
      setAllExtensions(all.filter((e) => e.is_active));
      setAssignedIds(new Set(assigned.map((e) => e.id)));
    } catch (err) {
      console.error("Failed to load extensions:", err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (extId: string) => {
    const newSet = new Set(assignedIds);
    if (newSet.has(extId)) {
      newSet.delete(extId);
    } else {
      newSet.add(extId);
    }
    setAssignedIds(newSet);

    const ids = Array.from(newSet);
    try {
      await api.setProfileExtensions(profileId, ids);
      onChange?.(ids);
    } catch (err) {
      console.error("Failed to update profile extensions:", err);
      setAssignedIds(assignedIds);
    }
  };

  if (loading) {
    return <div className="py-4 text-center text-sm text-slate-400">{t("profileEditor.extensions.loading", "Loading extensions...")}</div>;
  }

  if (loadError) {
    return <div className="py-4 text-center text-sm text-slate-400">{t("profileEditor.extensions.loadError", "Could not load extensions.")}</div>;
  }

  if (allExtensions.length === 0) {
    return <div className="py-4 text-center text-sm text-slate-400">{t("profileEditor.extensions.noExtensions", "No extensions available. Upload one from the Extensions page.")}</div>;
  }

  return (
    <div className="space-y-2">
      {/* <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
        {t("profileEditor.extensions.title", "Chrome Extensions")} (
        {t("profileEditor.extensions.selected", { count: assignedIds.size })})
      </label> */}
      <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-600 dark:bg-slate-800">
        {allExtensions.map((ext) => {
          const isSelected = assignedIds.has(ext.id);
          return (
            <button
              type="button"
              key={ext.id}
              onClick={() => toggle(ext.id)}
              className={`flex w-full cursor-pointer items-start gap-2 rounded-lg p-2 transition-colors ${
                isSelected ? "bg-primary/5 dark:bg-primary/10 border-primary/20 dark:border-primary/30 border" : "border border-transparent hover:bg-slate-50 dark:hover:bg-slate-700/50"
              }`}
            >
              {/* Icon */}
              {ext.icon_url ? (
                <img
                  src={api.getExtensionIconUrl(ext.id)}
                  alt=""
                  className="h-6 w-6 flex-shrink-0 rounded-lg object-cover"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = "none";
                  }}
                />
              ) : (
                <div className="bg-primary/10 dark:bg-primary/20 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-lg">
                  <Puzzle className="text-primary h-3 w-3" />
                </div>
              )}

              {/* Info */}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-slate-900 dark:text-white">{ext.name}</div>
                {ext.version && <div className="text-[10px] text-slate-400">v{ext.version}</div>}
              </div>

              {/* Checkbox */}
              <div
                className={`flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-lg transition-colors ${
                  isSelected ? "bg-primary text-primary-foreground" : "my-px border border-slate-300 dark:border-slate-600"
                }`}
              >
                {isSelected && <Check className="h-3 w-3" />}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
