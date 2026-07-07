import { useEffect, useState } from "react";

import { registry } from "@/lib/registry";
import { AlertCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { StartupArgsInput } from "../StartupArgsInput";
import { FormRow, SectionDivider } from "../FormLayoutUtils";
import type { MemoryMode, ProfileForm, RenderingMode, RenderingStrategy, ResourceSavingMode } from "../../types";

export interface AdvancedSectionProps {
  form: ProfileForm;
  updateField: <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => void;
}

export function AdvancedSection({ form, updateField }: AdvancedSectionProps) {
  const { t } = useTranslation("profiles");
  const [, setTick] = useState(0);

  useEffect(() => {
    const unsubscribe = registry.subscribe(() => setTick((n) => n + 1));
    return () => {
      unsubscribe();
    };
  }, []);

  const disabled = !registry.hasPermission(["profiles:resource_saving"]);

  const resourceSaving = form.resource_saving_mode || "off";
  const renderingMode = form.rendering_mode || "inherit";
  const effectiveRendering = renderingMode === "inherit" ? resourceSaving : renderingMode;
  const renderingStrategy = form.rendering_strategy || "adaptive";
  const memoryMode = form.memory_mode || "inherit";
  const effectiveMemory = memoryMode === "inherit" ? resourceSaving : memoryMode;

  return (
    <div id="section-advanced" className="space-y-4 py-8 pb-32 sm:space-y-6 md:space-y-8">
      <SectionDivider
        label={
          <span className="flex items-center gap-2">
            <span>{t("editor.advanced.title", "Nâng cao")}</span>
            <span className="inline-flex items-center rounded bg-gradient-to-r from-amber-400 to-orange-500 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase shadow-sm">PRO</span>
          </span>
        }
      />

      <div className={disabled ? "pointer-events-none space-y-4 opacity-50 select-none sm:space-y-6 md:space-y-8" : "space-y-4 sm:space-y-6 md:space-y-8"}>
        <FormRow label={t("editor.advanced.resourceSavingMode", "Resource Saving Mode / Chế độ tiết kiệm tài nguyên")}>
          <div className="space-y-2">
            <Select
              value={form.resource_saving_mode || "off"}
              onValueChange={(value) => {
                updateField("resource_saving_mode", value as ResourceSavingMode);
                updateField("performance_mode", value as ResourceSavingMode);
              }}
            >
              <SelectTrigger size="lg" className="h-10 w-full px-4">
                <SelectValue>
                  {form.resource_saving_mode === "off" && t("editor.advanced.resourceSavingModes.off", "Off — Không giới hạn")}
                  {form.resource_saving_mode === "light" && t("editor.advanced.resourceSavingModes.light", "Light — Tiết kiệm nhẹ (~8 FPS)")}
                  {form.resource_saving_mode === "balanced" && t("editor.advanced.resourceSavingModes.balanced", "Balanced — Cân bằng (~4 FPS)")}
                  {form.resource_saving_mode === "maximum" && t("editor.advanced.resourceSavingModes.maximum", "Maximum — Tiết kiệm tối đa (~2 FPS)")}
                  {!form.resource_saving_mode && t("editor.advanced.resourceSavingModes.off", "Off — Không giới hạn")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="off">{t("editor.advanced.resourceSavingModes.off", "Off — Không giới hạn")}</SelectItem>
                <SelectItem value="light">{t("editor.advanced.resourceSavingModes.light", "Light — Tiết kiệm nhẹ (~8 FPS)")}</SelectItem>
                <SelectItem value="balanced">{t("editor.advanced.resourceSavingModes.balanced", "Balanced — Cân bằng (~4 FPS)")}</SelectItem>
                <SelectItem value="maximum">{t("editor.advanced.resourceSavingModes.maximum", "Maximum — Tiết kiệm tối đa (~2 FPS)")}</SelectItem>
              </SelectContent>
            </Select>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-400">
              {t("editor.advanced.resourceSavingModeDescription", "Reduces Chromium frame rendering and background work to save CPU. The mode is applied the next time this profile starts.")}
            </p>
          </div>
        </FormRow>

        <FormRow label={t("editor.advanced.renderingMode", "Rendering Mode")}>
          <Select value={form.rendering_mode || "inherit"} onValueChange={(value) => updateField("rendering_mode", value as RenderingMode)}>
            <SelectTrigger size="lg" className="h-10 w-full px-4">
              <SelectValue>
                {form.rendering_mode === "inherit" && t("editor.advanced.renderingModes.inherit", "Inherit from Resource Saving Mode")}
                {form.rendering_mode === "off" && t("editor.advanced.renderingModes.off", "Off — Mượt mà native (60+ FPS)")}
                {form.rendering_mode === "light" && t("editor.advanced.renderingModes.light", "Light — Tiết kiệm nhẹ")}
                {form.rendering_mode === "balanced" && t("editor.advanced.renderingModes.balanced", "Balanced — Cân bằng")}
                {form.rendering_mode === "maximum" && t("editor.advanced.renderingModes.maximum", "Maximum — Tiết kiệm tối đa")}
                {!form.rendering_mode && t("editor.advanced.renderingModes.inherit", "Inherit from Resource Saving Mode")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inherit">{t("editor.advanced.renderingModes.inherit", "Inherit from Resource Saving Mode")}</SelectItem>
              <SelectItem value="off">{t("editor.advanced.renderingModes.off", "Off — Mượt mà native (60+ FPS)")}</SelectItem>
              <SelectItem value="light">{t("editor.advanced.renderingModes.light", "Light — Tiết kiệm nhẹ")}</SelectItem>
              <SelectItem value="balanced">{t("editor.advanced.renderingModes.balanced", "Balanced — Cân bằng")}</SelectItem>
              <SelectItem value="maximum">{t("editor.advanced.renderingModes.maximum", "Maximum — Tiết kiệm tối đa")}</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>

        <FormRow label={t("editor.advanced.renderingStrategy", "Rendering Strategy")}>
          <Select value={form.rendering_strategy || "adaptive"} onValueChange={(value) => updateField("rendering_strategy", value as RenderingStrategy)}>
            <SelectTrigger size="lg" className="h-10 w-full px-4">
              <SelectValue>
                {form.rendering_strategy === "adaptive" && t("editor.advanced.renderingStrategies.adaptive", "Adaptive (Smooth interactions)")}
                {form.rendering_strategy === "fixed-frame-rate" && t("editor.advanced.renderingStrategies.fixedFrameRate", "Fixed Frame Rate (Legacy / Capped FPS)")}
                {!form.rendering_strategy && t("editor.advanced.renderingStrategies.adaptive", "Adaptive (Smooth interactions)")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="adaptive">{t("editor.advanced.renderingStrategies.adaptive", "Adaptive (Smooth interactions)")}</SelectItem>
              <SelectItem value="fixed-frame-rate">{t("editor.advanced.renderingStrategies.fixedFrameRate", "Fixed Frame Rate (Legacy / Capped FPS)")}</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>

        <FormRow label={t("editor.advanced.memoryMode", "Memory Mode")}>
          <Select value={form.memory_mode || "inherit"} onValueChange={(value) => updateField("memory_mode", value as MemoryMode)}>
            <SelectTrigger size="lg" className="h-10 w-full px-4">
              <SelectValue>
                {form.memory_mode === "inherit" && t("editor.advanced.memoryModes.inherit", "Inherit from Resource Saving Mode")}
                {form.memory_mode === "off" && t("editor.advanced.memoryModes.off", "Off — Mặc định")}
                {form.memory_mode === "light" && t("editor.advanced.memoryModes.light", "Light — Tiết kiệm nhẹ")}
                {form.memory_mode === "balanced" && t("editor.advanced.memoryModes.balanced", "Balanced — Cân bằng")}
                {form.memory_mode === "maximum" && t("editor.advanced.memoryModes.maximum", "Maximum — Tiết kiệm tối đa")}
                {!form.memory_mode && t("editor.advanced.memoryModes.inherit", "Inherit from Resource Saving Mode")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inherit">{t("editor.advanced.memoryModes.inherit", "Inherit from Resource Saving Mode")}</SelectItem>
              <SelectItem value="off">{t("editor.advanced.memoryModes.off", "Off — Mặc định")}</SelectItem>
              <SelectItem value="light">{t("editor.advanced.memoryModes.light", "Light — Tiết kiệm nhẹ")}</SelectItem>
              <SelectItem value="balanced">{t("editor.advanced.memoryModes.balanced", "Balanced — Cân bằng")}</SelectItem>
              <SelectItem value="maximum">{t("editor.advanced.memoryModes.maximum", "Maximum — Tiết kiệm tối đa")}</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>

        <FormRow label={t("editor.advanced.effectiveConfig", "Effective Configuration")}>
          <div className="w-full space-y-2 rounded-lg border border-slate-100 bg-slate-50/50 p-4 text-xs dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center justify-between text-slate-400">
              <span>{t("editor.advanced.effectiveRendering", "Dựng hình:")}</span>
              <span className="font-semibold text-slate-700 capitalize dark:text-slate-200">
                {effectiveRendering} ({renderingStrategy})
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>{t("editor.advanced.effectiveMemory", "Bộ nhớ / RAM:")}</span>
              <span className="font-semibold text-slate-700 capitalize dark:text-slate-200">{effectiveMemory}</span>
            </div>
            <div className="flex items-center gap-1.5 border-t border-slate-100 pt-2 text-[10px] font-medium text-amber-500 dark:border-slate-800">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{t("editor.advanced.restartNotice", "Thay đổi có hiệu lực sau khi Stop và Start lại profile.")}</span>
            </div>
          </div>
        </FormRow>

        <FormRow label={t("editor.advanced.startupParameters", "Startup Parameters")}>
          <div className="space-y-3">
            <StartupArgsInput value={form.startup_args || []} onChange={(val) => updateField("startup_args" as any, val)} />
            <div className="text-xs leading-relaxed text-slate-400">
              <span className="font-medium text-slate-500">{t("editor.advanced.chromiumFlags", "Chromium Flags:")}</span>{" "}
              {t("editor.advanced.chromiumFlagsDesc1", "Thêm các flag khởi động tùy chỉnh cho trình duyệt. Ví dụ:")}{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">--disable-gpu</code>,{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">--window-position=0,0</code>,{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">--mute-audio</code>. {t("editor.advanced.chromiumFlagsDesc2", "Mỗi flag trên một dòng hoặc nhấn")}{" "}
              <kbd className="rounded bg-slate-100 px-1 py-0.5 font-sans text-[11px] dark:bg-slate-700">Enter</kbd> {t("editor.advanced.chromiumFlagsDesc3", "để thêm.")}
            </div>
            {(form.startup_args || []).some((a: string) => ["--no-sandbox", "--disable-web-security", "--allow-running-insecure-content"].includes(a)) && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-sm text-amber-600 dark:border-amber-900/30 dark:bg-amber-950/20 dark:text-amber-400">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t("editor.advanced.securityWarning", "Một số flag đang dùng có thể giảm bảo mật hoặc bị website phát hiện. Kiểm tra lại trước khi sử dụng.")}</span>
              </div>
            )}
          </div>
        </FormRow>
      </div>
    </div>
  );
}
