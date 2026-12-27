import { useEffect, useState } from 'react';

import { AlertCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { registry } from '@/lib/registry';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useUIStore } from '@/store/useUIStore';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

import { getBlockedUrlOptions } from '../../api';
import { StartupArgsInput } from '../StartupArgsInput';
import { FormRow, SectionDivider } from '../FormLayoutUtils';

import type { RuntimeMode, RuntimeScaleMode, TimerThrottlingMode } from '../../types';
import type { ProfileForm, RenderingMode, RenderingStrategy, ResourceSavingMode } from '../../types';
import type { ConcurrencyPreset, MediaSavingMode, MemoryMode, NativeDisplayStrategy } from '../../types';

export interface AdvancedSectionProps {
  form: ProfileForm;
  updateField: <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => void;
}


export function AdvancedSection({ form, updateField }: AdvancedSectionProps) {
  const { t } = useTranslation('profiles');
  const experimentalMode = useUIStore((s) => s.experimentalMode);

  const [, setTick] = useState(0);
  const [defaultBlockedUrls, setDefaultBlockedUrls] = useState<string[]>([]);
  const [loadingDefaults, setLoadingDefaults] = useState(false);

  const hasExperimentalPermission = registry.hasPermission(['settings:experimental', 'features:experimental']);
  const showExperimental = hasExperimentalPermission && experimentalMode;
  const disabled = !registry.hasPermission(['profiles:resource_saving']);

  const resourceSaving = form.resource_saving_mode || 'off';
  const mediaSavingMode = (form.media_saving_mode || 'off') as MediaSavingMode;
  const renderingMode = form.rendering_mode || 'inherit';
  const effectiveRendering = renderingMode === 'inherit' ? resourceSaving : renderingMode;
  const renderingStrategy = form.rendering_strategy || 'adaptive';
  const memoryMode = form.memory_mode || 'off';
  const effectiveMemory = memoryMode === 'inherit' ? resourceSaving : memoryMode;
  const runtimeScaleMode = form.runtime_scale_mode || 'off';
  const runtimeMode = (form.runtime_mode ?? 'dedicated_process') as RuntimeMode;
  const nativeDisplayStrategy = (form.native_display_strategy ?? 'isolated_slots') as NativeDisplayStrategy;
  const concurrencyPreset = form.concurrency_config?.preset ?? 'inherit';

  const parsedRuntimeScale = Number(form.runtime_scale);
  const runtimeScale = Number.isFinite(parsedRuntimeScale) ? parsedRuntimeScale : 0.5;
  const timerThrottlingMode = (form.timer_throttling_mode || 'off') as TimerThrottlingMode;
  const fingerprintScreen = (form.fingerprint as any)?.screen || {};
  const logicalWidth = Number(fingerprintScreen.width || 1366);
  const logicalHeight = Number(fingerprintScreen.height || 768);

  const effectiveScale =
    runtimeScaleMode === 'half' ? 0.5 : runtimeScaleMode === 'custom' ? Math.min(1, Math.max(0.25, runtimeScale)) : 1;
  const physicalWidth = Math.max(320, Math.min(logicalWidth, Math.round(logicalWidth * effectiveScale)));
  const physicalHeight = Math.max(240, Math.min(logicalHeight, Math.round(logicalHeight * effectiveScale)));

  useEffect(() => {
    const unsubscribe = registry.subscribe(() => setTick((n) => n + 1));
    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (
      mediaSavingMode === 'block-media-default' ||
      mediaSavingMode === 'block-media-extend' ||
      mediaSavingMode === 'block-media'
    ) {
      setLoadingDefaults(true);
      getBlockedUrlOptions()
        .then((res) => {
          if (res && Array.isArray(res.patterns)) {
            setDefaultBlockedUrls(res.patterns);
          }
        })
        .catch((err) => {
          console.error('Failed to load default blocked URLs', err);
        })
        .finally(() => {
          setLoadingDefaults(false);
        });
    }
  }, [mediaSavingMode]);

  return (
    <div id="section-advanced" className="space-y-4 py-8 pb-32 sm:space-y-6 md:space-y-8">
      <SectionDivider
        label={
          <span className="flex items-center gap-2">
            <span>{t('editor.advanced.title', 'Nâng cao')}</span>
            <span className="inline-flex items-center rounded bg-gradient-to-r from-amber-400 to-orange-500 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase shadow-sm">
              PRO
            </span>
          </span>
        }
      />

      <div
        className={
          disabled
            ? 'pointer-events-none space-y-4 opacity-50 select-none sm:space-y-6 md:space-y-8'
            : 'space-y-4 sm:space-y-6 md:space-y-8'
        }
      >
        {/* ── Runtime Mode ────────────────────────────────────────────────────── */}
        <FormRow label={t('editor.advanced.runtimeMode', 'Cách chạy')} overflowVisible>
          <div className="space-y-2">
            <Select value={runtimeMode} onValueChange={(value) => updateField('runtime_mode', value as RuntimeMode)}>
              <SelectTrigger id="runtime-mode-select" className="h-8 w-full">
                <SelectValue>
                  {runtimeMode === 'native_context' ? '🛡️ Chia sẻ trình duyệt' : '⚙️ Trình duyệt riêng'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start" className="min-w-[min(24rem,calc(100vw-2rem))]">
                <SelectItem value="dedicated_process">⚙️ Trình duyệt riêng</SelectItem>
                <SelectItem value="native_context">🛡️ Chia sẻ trình duyệt</SelectItem>
              </SelectContent>
            </Select>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {runtimeMode === 'native_context'
                ? 'Profile có thể tạo nhiều session trong cùng browser process. Mỗi session có persistent storage riêng và không đọc dữ liệu của session khác.'
                : 'Profile dùng Chromium process riêng. Phù hợp khi cần extension, debug hoặc giao diện hoàn toàn cách ly.'}
            </p>
          </div>
        </FormRow>

        {runtimeMode === 'native_context' && showExperimental && (
          <FormRow label={t('editor.advanced.nativeDisplayStrategy', 'Native Display Strategy')} overflowVisible>
            <div className="space-y-2">
              <Select
                value={nativeDisplayStrategy}
                onValueChange={(value) => updateField('native_display_strategy', value as NativeDisplayStrategy)}
              >
                <SelectTrigger id="native-display-strategy-select" className="h-8 w-full">
                  <SelectValue>
                    {nativeDisplayStrategy === 'virtual_monitors'
                      ? '🖥️ Virtual Monitors — Thử nghiệm'
                      : '▦ Isolated Slots — Ổn định'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start" className="min-w-[min(28rem,calc(100vw-2rem))]">
                  <SelectItem value="isolated_slots">▦ Isolated Slots — Ổn định</SelectItem>
                  <SelectItem value="virtual_monitors">🖥️ Virtual Monitors — Thử nghiệm</SelectItem>
                </SelectContent>
              </Select>
              <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {nativeDisplayStrategy === 'virtual_monitors'
                  ? 'Mỗi Interactive session nằm trên một RandR monitor thật trong cùng desktop. Maximize, fullscreen và popup tự nhiên hơn; cần restart profile để áp dụng.'
                  : 'Chia framebuffer thành các vùng cố định và chỉ stream đúng vùng của session. Ít fingerprint surface và ổn định hơn.'}
              </p>
            </div>
          </FormRow>
        )}

        {runtimeMode === 'native_context' && (
          <FormRow label={t('editor.advanced.concurrencyPreset', 'Agent Concurrency Preset')} overflowVisible>
            <div className="space-y-2">
              <Select
                onValueChange={(value) =>
                  updateField('concurrency_config', value === 'inherit' ? null : { preset: value as ConcurrencyPreset })
                }
                value={concurrencyPreset}
              >
                <SelectTrigger id="concurrency-preset-select" className="h-8 w-full">
                  <SelectValue>
                    {concurrencyPreset === 'inherit' &&
                      t('editor.advanced.concurrencyPresets.inherit', 'Inherit global default — Single Window')}
                    {concurrencyPreset === 'single_window' &&
                      t('editor.advanced.concurrencyPresets.singleWindow', 'Single Window')}
                    {concurrencyPreset === 'multi_tab_single_window' &&
                      t('editor.advanced.concurrencyPresets.multiTabSingleWindow', 'Multi-tab, Single Window')}
                    {concurrencyPreset === 'multi_window_multi_slot' &&
                      t('editor.advanced.concurrencyPresets.multiWindowMultiSlot', 'Multi-window, Multi-slot')}
                    {concurrencyPreset === 'multi_window_single_slot' &&
                      t('editor.advanced.concurrencyPresets.multiWindowSingleSlot', 'Multi-window, Single-slot')}
                    {concurrencyPreset === 'multi_context_multi_slot' &&
                      t('editor.advanced.concurrencyPresets.multiContextMultiSlot', 'Multi-context, Multi-slot')}
                    {concurrencyPreset === 'multi_context_single_slot' &&
                      t('editor.advanced.concurrencyPresets.multiContextSingleSlot', 'Multi-context, Single-slot')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start" className="min-w-[min(28rem,calc(100vw-2rem))]">
                  <SelectItem value="inherit">
                    {t('editor.advanced.concurrencyPresets.inherit', 'Inherit global default — Single Window')}
                  </SelectItem>
                  <SelectItem value="single_window">
                    {t('editor.advanced.concurrencyPresets.singleWindow', 'Single Window')}
                  </SelectItem>
                  <SelectItem value="multi_tab_single_window">
                    {t('editor.advanced.concurrencyPresets.multiTabSingleWindow', 'Multi-tab, Single Window')}
                  </SelectItem>
                  <SelectItem value="multi_window_multi_slot">
                    {t('editor.advanced.concurrencyPresets.multiWindowMultiSlot', 'Multi-window, Multi-slot')}
                  </SelectItem>
                  <SelectItem value="multi_window_single_slot">
                    {t('editor.advanced.concurrencyPresets.multiWindowSingleSlot', 'Multi-window, Single-slot')}
                  </SelectItem>
                  <SelectItem value="multi_context_multi_slot">
                    {t('editor.advanced.concurrencyPresets.multiContextMultiSlot', 'Multi-context, Multi-slot')}
                  </SelectItem>
                  <SelectItem value="multi_context_single_slot">
                    {t('editor.advanced.concurrencyPresets.multiContextSingleSlot', 'Multi-context, Single-slot')}
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {t(
                  'editor.advanced.concurrencyPresetDescription',
                  'Controls how concurrent agent sessions share browser contexts, windows, and display slots. Use Inherit to follow the global default.',
                )}
              </p>
            </div>
          </FormRow>
        )}

        {/* ── Resource Saving Mode ────────────────────────────────────────────── */}
        <FormRow label={t('editor.advanced.resourceSavingMode', 'Resource Saving Mode / Chế độ tiết kiệm tài nguyên')}>
          <div className="space-y-2">
            <Select
              value={form.resource_saving_mode || 'off'}
              onValueChange={(value) => {
                updateField('resource_saving_mode', value as ResourceSavingMode);
                updateField('performance_mode', value as ResourceSavingMode);
              }}
            >
              <SelectTrigger className="h-8 w-full">
                <SelectValue>
                  {form.resource_saving_mode === 'off' &&
                    t('editor.advanced.resourceSavingModes.off', 'Off — Không giới hạn')}
                  {form.resource_saving_mode === 'light' &&
                    t('editor.advanced.resourceSavingModes.light', 'Light — Tiết kiệm nhẹ (~8 FPS)')}
                  {form.resource_saving_mode === 'balanced' &&
                    t('editor.advanced.resourceSavingModes.balanced', 'Balanced — Cân bằng (~4 FPS)')}
                  {form.resource_saving_mode === 'maximum' &&
                    t('editor.advanced.resourceSavingModes.maximum', 'Maximum — Tiết kiệm tối đa (~2 FPS)')}
                  {!form.resource_saving_mode && t('editor.advanced.resourceSavingModes.off', 'Off — Không giới hạn')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="off">
                  {t('editor.advanced.resourceSavingModes.off', 'Off — Không giới hạn')}
                </SelectItem>
                <SelectItem value="light">
                  {t('editor.advanced.resourceSavingModes.light', 'Light — Tiết kiệm nhẹ (~8 FPS)')}
                </SelectItem>
                <SelectItem value="balanced">
                  {t('editor.advanced.resourceSavingModes.balanced', 'Balanced — Cân bằng (~4 FPS)')}
                </SelectItem>
                <SelectItem value="maximum">
                  {t('editor.advanced.resourceSavingModes.maximum', 'Maximum — Tiết kiệm tối đa (~2 FPS)')}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {t(
                'editor.advanced.resourceSavingModeDescription',
                'Reduces Chromium frame rendering and background work to save CPU. The mode is applied the next time this profile starts.',
              )}
            </p>
          </div>
        </FormRow>

        <FormRow label={t('editor.advanced.mediaSavingMode', 'Media Saving Mode')}>
          <div className="space-y-2">
            <Select
              value={mediaSavingMode}
              onValueChange={(value) => updateField('media_saving_mode', value as MediaSavingMode)}
            >
              <SelectTrigger className="h-8 w-full">
                <SelectValue>
                  {mediaSavingMode === 'off' && t('editor.advanced.mediaSavingModes.off', 'Off — No action')}
                  {mediaSavingMode === 'block-autoplay' &&
                    t('editor.advanced.mediaSavingModes.blockAutoplay', 'Block Autoplay — Disable automatic playback')}
                  {(mediaSavingMode === 'block-media' || mediaSavingMode === 'block-media-extend') &&
                    t('editor.advanced.mediaSavingModes.blockMediaExtend', 'Block Media (Extend) — Default + Custom')}
                  {mediaSavingMode === 'block-media-default' &&
                    t(
                      'editor.advanced.mediaSavingModes.blockMediaDefault',
                      'Block Media (Default) — Standard patterns',
                    )}
                  {mediaSavingMode === 'block-media-custom' &&
                    t('editor.advanced.mediaSavingModes.blockMediaCustom', 'Block Media (Custom) — Your patterns only')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="off">{t('editor.advanced.mediaSavingModes.off', 'Off — No action')}</SelectItem>
                <SelectItem value="block-autoplay">
                  {t('editor.advanced.mediaSavingModes.blockAutoplay', 'Block Autoplay — Disable automatic playback')}
                </SelectItem>
                <SelectItem value="block-media-default">
                  {t('editor.advanced.mediaSavingModes.blockMediaDefault', 'Block Media (Default) — Standard patterns')}
                </SelectItem>
                <SelectItem value="block-media-custom">
                  {t('editor.advanced.mediaSavingModes.blockMediaCustom', 'Block Media (Custom) — Your patterns only')}
                </SelectItem>
                <SelectItem value="block-media-extend">
                  {t('editor.advanced.mediaSavingModes.blockMediaExtend', 'Block Media (Extend) — Default + Custom')}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {mediaSavingMode === 'off' &&
                t('editor.advanced.mediaSavingModeDesc.off', 'No restrictions on media. Normal browser behavior.')}
              {mediaSavingMode === 'block-autoplay' &&
                t(
                  'editor.advanced.mediaSavingModeDesc.blockAutoplay',
                  'Blocks media autoplay policy. Media will only play on direct user clicks.',
                )}
              {(mediaSavingMode === 'block-media' || mediaSavingMode === 'block-media-extend') &&
                t(
                  'editor.advanced.mediaSavingModeDesc.blockMediaExtend',
                  'Blocks standard CDN patterns and your custom list. Voice messages and chats are not affected.',
                )}
              {mediaSavingMode === 'block-media-default' &&
                t(
                  'editor.advanced.mediaSavingModeDesc.blockMediaDefault',
                  'Blocks standard video CDN patterns (Facebook, TikTok, YouTube, Instagram). Voice messages and chats are not affected.',
                )}
              {mediaSavingMode === 'block-media-custom' &&
                t(
                  'editor.advanced.mediaSavingModeDesc.blockMediaCustom',
                  'Only blocks URLs from your custom list below. No default patterns applied.',
                )}
            </p>
          </div>
        </FormRow>

        {(mediaSavingMode === 'block-media-default' ||
          mediaSavingMode === 'block-media-custom' ||
          mediaSavingMode === 'block-media-extend' ||
          mediaSavingMode === 'block-media') && (
          <FormRow label={t('editor.advanced.blockedUrls', 'Blocked URLs')}>
            <div className="space-y-3">
              {/* Default patterns */}
              {(mediaSavingMode === 'block-media-default' ||
                ((mediaSavingMode === 'block-media-extend' || mediaSavingMode === 'block-media') &&
                  (loadingDefaults || defaultBlockedUrls.length > 0))) && (
                <div className="rounded-lg border border-slate-100 bg-slate-50/50 p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                  {loadingDefaults ? (
                    <span className="text-[11px] text-slate-400">{t('editor.advanced.loading', 'Loading...')}</span>
                  ) : defaultBlockedUrls.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {defaultBlockedUrls.map((pattern) => (
                        <code
                          key={pattern}
                          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                        >
                          {pattern}
                        </code>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      {t('editor.advanced.defaultBlockedUrlsEmpty', 'No default patterns available.')}
                    </span>
                  )}
                </div>
              )}

              {/* Custom patterns textarea */}
              {(mediaSavingMode === 'block-media-custom' ||
                mediaSavingMode === 'block-media-extend' ||
                mediaSavingMode === 'block-media') && (
                <div className="space-y-1.5">
                  <Textarea
                    className="min-h-[100px] font-mono text-xs leading-normal"
                    placeholder={'*video*.example.com/*\n*.cdn.example.net/video/*'}
                    value={(form.blocked_urls || []).join('\n')}
                    onChange={(e) => {
                      const lines = e.target.value
                        .split('\n')
                        .map((line) => line.trim())
                        .filter(Boolean);

                      updateField('blocked_urls', lines);
                    }}
                  />
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <p>{t('editor.advanced.customBlockedUrlsDesc', 'One URL pattern per line. Use * as wildcard.')}</p>
                    {(mediaSavingMode === 'block-media-extend' || mediaSavingMode === 'block-media') &&
                      !loadingDefaults &&
                      defaultBlockedUrls.length === 0 && (
                        <span className="text-orange-400/80">
                          {t('editor.advanced.defaultBlockedUrlsEmpty', 'No default patterns available.')}
                        </span>
                      )}
                  </div>
                </div>
              )}
            </div>
          </FormRow>
        )}

        <FormRow label={t('editor.advanced.renderingMode', 'Chế độ dựng hình (Rendering Mode)')}>
          <div className="space-y-2">
            <Select
              value={form.rendering_mode || 'inherit'}
              onValueChange={(value) => updateField('rendering_mode', value as RenderingMode)}
            >
              <SelectTrigger className="h-8 w-full">
                <SelectValue>
                  {form.rendering_mode === 'inherit' &&
                    t('editor.advanced.renderingModes.inherit', 'Kế thừa từ Chế độ tiết kiệm tài nguyên')}
                  {form.rendering_mode === 'off' && t('editor.advanced.renderingModes.off', 'Tắt — Mượt mà mặc định')}
                  {form.rendering_mode === 'light' &&
                    t('editor.advanced.renderingModes.light', 'Light — Tiết kiệm nhẹ (giảm nhẹ độ mượt)')}
                  {form.rendering_mode === 'balanced' &&
                    t('editor.advanced.renderingModes.balanced', 'Balanced — Tiết kiệm trung bình')}
                  {form.rendering_mode === 'maximum' &&
                    t('editor.advanced.renderingModes.maximum', 'Maximum — Tiết kiệm tối đa (chậm hơn)')}
                  {!form.rendering_mode &&
                    t('editor.advanced.renderingModes.inherit', 'Kế thừa từ Chế độ tiết kiệm tài nguyên')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="inherit">
                  {t('editor.advanced.renderingModes.inherit', 'Kế thừa từ Chế độ tiết kiệm tài nguyên')}
                </SelectItem>
                <SelectItem value="off">{t('editor.advanced.renderingModes.off', 'Tắt — Mượt mà mặc định')}</SelectItem>
                <SelectItem value="light">
                  {t('editor.advanced.renderingModes.light', 'Light — Tiết kiệm nhẹ (giảm nhẹ độ mượt)')}
                </SelectItem>
                <SelectItem value="balanced">
                  {t('editor.advanced.renderingModes.balanced', 'Balanced — Tiết kiệm trung bình')}
                </SelectItem>
                <SelectItem value="maximum">
                  {t('editor.advanced.renderingModes.maximum', 'Maximum — Tiết kiệm tối đa (chậm hơn)')}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {t(
                'editor.advanced.renderingModeDesc',
                'Giảm tiêu thụ tài nguyên phần cứng sẽ làm giảm độ mượt hiển thị của trang web.',
              )}
            </p>
          </div>
        </FormRow>

        {effectiveRendering !== 'off' && (
          <FormRow label={t('editor.advanced.renderingStrategy', 'Chiến lược dựng hình (Rendering Strategy)')}>
            <div className="space-y-2">
              <Select
                value={form.rendering_strategy || 'adaptive'}
                onValueChange={(value) => updateField('rendering_strategy', value as RenderingStrategy)}
              >
                <SelectTrigger className="h-8 w-full">
                  <SelectValue>
                    {form.rendering_strategy === 'adaptive' &&
                      t('editor.advanced.renderingStrategies.adaptive', 'Adaptive — Tự động mượt khi thao tác')}
                    {form.rendering_strategy === 'fixed-frame-rate' &&
                      t(
                        'editor.advanced.renderingStrategies.fixedFrameRate',
                        'Fixed — Giới hạn liên tục để tiết kiệm tài nguyên',
                      )}
                    {!form.rendering_strategy &&
                      t('editor.advanced.renderingStrategies.adaptive', 'Adaptive — Tự động mượt khi thao tác')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="adaptive">
                    {t('editor.advanced.renderingStrategies.adaptive', 'Adaptive — Tự động mượt khi thao tác')}
                  </SelectItem>
                  <SelectItem value="fixed-frame-rate">
                    {t(
                      'editor.advanced.renderingStrategies.fixedFrameRate',
                      'Fixed — Giới hạn liên tục để tiết kiệm tài nguyên',
                    )}
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {t(
                  'editor.advanced.renderingStrategyDesc',
                  "Nên dùng chế độ 'Adaptive' để giữ độ mượt của trang khi bạn rê chuột hoặc cuộn trang web.",
                )}
              </p>
            </div>
          </FormRow>
        )}

        {showExperimental && (
          <FormRow label={t('editor.advanced.runtimeScaleMode', 'Runtime Scale Mode')}>
            <div className="space-y-3">
              <Select
                value={runtimeScaleMode}
                onValueChange={(value) => updateField('runtime_scale_mode', value as RuntimeScaleMode)}
              >
                <SelectTrigger className="h-8 w-full">
                  <SelectValue>
                    {runtimeScaleMode === 'off' &&
                      t('editor.advanced.runtimeScaleModes.off', 'Off — Native physical size')}
                    {runtimeScaleMode === 'half' &&
                      t('editor.advanced.runtimeScaleModes.half', 'Half — 50% physical render')}
                    {runtimeScaleMode === 'custom' && t('editor.advanced.runtimeScaleModes.custom', 'Custom scale')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">
                    {t('editor.advanced.runtimeScaleModes.off', 'Off — Native physical size')}
                  </SelectItem>
                  <SelectItem value="half">
                    {t('editor.advanced.runtimeScaleModes.half', 'Half — 50% physical render')}
                  </SelectItem>
                  <SelectItem value="custom">
                    {t('editor.advanced.runtimeScaleModes.custom', 'Custom scale')}
                  </SelectItem>
                </SelectContent>
              </Select>
              {runtimeScaleMode === 'custom' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-4 gap-2">
                    {[0.25, 0.35, 0.5, 0.75].map((scale) => (
                      <Button
                        key={scale}
                        type="button"
                        variant={Math.abs(runtimeScale - scale) < 0.001 ? 'default' : 'outline'}
                        size="sm"
                        onClick={() => updateField('runtime_scale', scale)}
                      >
                        {Math.round(scale * 100)}%
                      </Button>
                    ))}
                  </div>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0.25}
                    max={1}
                    step={0.01}
                    value={String(runtimeScale)}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      if (Number.isFinite(next)) updateField('runtime_scale', Math.min(1, Math.max(0.25, next)));
                    }}
                    className="h-8"
                  />
                </div>
              )}
              <p className="max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {t(
                  'editor.advanced.runtimeScaleDescription',
                  'Keeps fingerprint screen logical size while rendering the Xvfb display at a smaller physical size.',
                )}
              </p>
            </div>
          </FormRow>
        )}

        <FormRow label={t('editor.advanced.effectiveConfig', 'Effective Configuration')}>
          <div className="w-full space-y-2 rounded-lg border border-0 bg-slate-100/80 p-4 text-xs dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center justify-between text-slate-400">
              <span>{t('editor.advanced.effectiveRendering', 'Dựng hình:')}</span>
              <span className="font-semibold text-slate-700 capitalize dark:text-slate-200">
                {effectiveRendering === 'off' ? 'Off' : `${effectiveRendering} (${renderingStrategy})`}
              </span>
            </div>
            {(showExperimental || runtimeScaleMode !== 'off') && (
              <div className="flex items-center justify-between text-slate-400">
                <span>{t('editor.advanced.effectiveRuntimeScale', 'Runtime scale:')}</span>
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {runtimeScaleMode === 'off'
                    ? 'off'
                    : `${logicalWidth}x${logicalHeight} -> ${physicalWidth}x${physicalHeight}`}
                </span>
              </div>
            )}
            <div className="flex items-center gap-1.5 border-t border-slate-100 pt-2 text-[10px] font-medium text-amber-500 dark:border-slate-800">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {t('editor.advanced.restartNotice', 'Thay đổi có hiệu lực sau khi Stop và Start lại profile.')}
              </span>
            </div>
          </div>
        </FormRow>

        <FormRow label={t('editor.advanced.startupParameters', 'Startup Parameters')}>
          <div className="space-y-3">
            <StartupArgsInput
              value={form.startup_args || []}
              onChange={(val) => updateField('startup_args' as any, val)}
            />
            <div className="text-xs leading-relaxed text-slate-400">
              <span className="font-medium text-slate-500">
                {t('editor.advanced.chromiumFlags', 'Chromium Flags:')}
              </span>{' '}
              {t('editor.advanced.chromiumFlagsDesc1', 'Thêm các flag khởi động tùy chỉnh cho trình duyệt. Ví dụ:')}{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">--disable-gpu</code>,{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">
                --window-position=0,0
              </code>
              , <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">--mute-audio</code>.{' '}
              {t('editor.advanced.chromiumFlagsDesc2', 'Mỗi flag trên một dòng hoặc nhấn')}{' '}
              <kbd className="rounded bg-slate-100 px-1 py-0.5 font-sans text-[11px] dark:bg-slate-700">Enter</kbd>{' '}
              {t('editor.advanced.chromiumFlagsDesc3', 'để thêm.')}
            </div>
            {(form.startup_args || []).some((a: string) =>
              ['--no-sandbox', '--disable-web-security', '--allow-running-insecure-content'].includes(a),
            ) && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-sm text-amber-600 dark:border-amber-900/30 dark:bg-amber-950/20 dark:text-amber-400">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {t(
                    'editor.advanced.securityWarning',
                    'Một số flag đang dùng có thể giảm bảo mật hoặc bị website phát hiện. Kiểm tra lại trước khi sử dụng.',
                  )}
                </span>
              </div>
            )}
          </div>
        </FormRow>
      </div>
    </div>
  );
}
