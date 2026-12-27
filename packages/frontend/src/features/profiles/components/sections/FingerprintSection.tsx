import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle, Loader2, RefreshCw } from 'lucide-react';

import { registry } from '@/lib/registry';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

import { DisabledToggleRow, FormRow, SectionDivider, SegmentedControl } from '../FormLayoutUtils';

import type { ProfileForm, ProxyCheckResult, WebglOption, WebglOptionsResponse } from '../../types';

export interface FingerprintSectionProps {
  form: ProfileForm;
  proxyCheck: ProxyCheckResult | null;
  selectedGpu: WebglOption | null;
  setForm: React.Dispatch<React.SetStateAction<ProfileForm>>;
  webglError?: string | null;
  webglOptions: WebglOptionsResponse | null;
  webglStatus?: 'loading' | 'success' | 'error';
  setSelectedGpu: (gpu: WebglOption | null) => void;
}


export function FingerprintSection({
  form,
  proxyCheck,
  selectedGpu,
  webglError,
  webglOptions,
  webglStatus,
  setForm,
  setSelectedGpu,
}: FingerprintSectionProps) {
  const { t } = useTranslation('profiles');

  const updateFp = (key: string, val: unknown) => {
    setForm((prev) => ({
      ...prev,
      fingerprint_options: { ...prev.fingerprint_options!, [key]: val },
    }));
  };

  return (
    <div className="space-y-4 py-8 sm:space-y-6 md:space-y-8" id="section-fingerprint">
      <SectionDivider label={t('editor.fingerprint.title')} />

      <FormRow label={t('editor.fingerprint.webglMetadata', 'WebGL')}>
        <div className="w-full space-y-1.5">
          <div className="relative flex min-w-0 items-center gap-2">
            <Select
              onValueChange={(val) => {
                const found = webglOptions?.options.find((o) => o.unmaskedRenderer === val);
                if (found) setSelectedGpu(found);
              }}
              value={selectedGpu ? selectedGpu.unmaskedRenderer : ''}
            >
              <SelectTrigger className="shadow-border focus:shadow-border-focus h-9 w-full min-w-0 flex-1 overflow-hidden border-0 bg-white font-medium dark:bg-slate-800">
                <span className="flex w-full min-w-0 items-center justify-between gap-1.5 text-left">
                  <span className="block min-w-0 truncate">
                    {selectedGpu
                      ? selectedGpu.label || selectedGpu.unmaskedRenderer
                      : t('editor.fingerprint.selectGpu', 'Select GPU...')}
                  </span>
                  {webglStatus === 'error' && (
                    <span title={t('editor.fingerprint.webglStatusErrorTitle', 'Lỗi dịch vụ WebGL')}>
                      <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" />
                    </span>
                  )}
                  {webglStatus === 'loading' && <Loader2 className="text-primary h-3.5 w-3.5 shrink-0 animate-spin" />}
                </span>
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {webglOptions === null ? (
                  <SelectItem value="">{t('editor.fingerprint.loading', 'Loading...')}</SelectItem>
                ) : (
                  <>
                    {webglOptions.options.map((opt) => (
                      <SelectItem key={opt.unmaskedRenderer} value={opt.unmaskedRenderer}>
                        <span className="block max-w-sm truncate">{opt.label || opt.unmaskedRenderer}</span>
                      </SelectItem>
                    ))}
                    {(webglStatus === 'loading' || webglStatus === 'error' || webglStatus === 'success') && (
                      <div className="border-border/50 mt-1 border-t px-3 py-2 text-xs select-none">
                        {webglStatus === 'loading' && (
                          <div className="flex items-center gap-1.5 text-slate-400">
                            <Loader2 className="text-primary h-3 w-3 animate-spin" />
                            <span>{t('editor.fingerprint.webglStatusLoading', 'Đang tải thêm GPU trực tuyến...')}</span>
                          </div>
                        )}
                        {webglStatus === 'error' && (
                          <div className="flex flex-col gap-0.5 text-amber-600 dark:text-amber-400">
                            <div className="flex items-center gap-1.5 font-semibold">
                              <AlertCircle className="h-3.5 w-3.5 text-amber-500" />
                              <span>{t('editor.fingerprint.webglStatusErrorTitle', 'Lỗi dịch vụ WebGL')}</span>
                            </div>
                            <span className="pl-5 text-[10px] leading-normal opacity-90">
                              {t(
                                'editor.fingerprint.webglStatusError',
                                'Không thể tải thêm cấu hình GPU, vui lòng kiểm tra lại kết nối đến máy chủ.',
                              )}
                            </span>
                            {webglError && <span className="pl-5 font-mono text-[9px] opacity-75">{webglError}</span>}
                          </div>
                        )}
                        {webglStatus === 'success' && webglOptions && (
                          <>
                            {registry.renderSlot('fingerprint.webgl-status-footer', {
                              webglOptions,
                            }) ?? (
                              <div className="text-primary flex items-center gap-1.5">
                                <CheckCircle className="text-primary h-3 w-3" />
                                <span className="font-medium">
                                  {t('editor.fingerprint.webglStatusExhausted', 'Đã tải toàn bộ {{totalCount}} GPU.', {
                                    totalCount: webglOptions.totalCount,
                                  })}
                                </span>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </>
                )}
              </SelectContent>
            </Select>
            <Button
              className="text-primary hover:bg-primary/10 h-8 w-8 shrink-0"
              onClick={() => {
                const opts = webglOptions?.options ?? [];
                if (opts.length > 0) setSelectedGpu(opts[Math.floor(Math.random() * opts.length)]);
              }}
              size="icon"
              title="Random GPU"
              type="button"
              variant="ghost"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </FormRow>

      <FormRow label="WebRTC">
        <div className="space-y-3">
          <SegmentedControl
            active={form.fingerprint_options?.webrtc || 'Default'}
            onChange={(val) => updateFp('webrtc', val)}
            options={['Default', 'Off', 'Real', 'Disable UDP', 'Altered', 'Manual']}
          />
          {form.fingerprint_options?.webrtc === 'Manual' && (
            <Input
              className="w-full bg-white dark:bg-slate-800"
              onChange={(e) => updateFp('webrtc_ip', e.target.value)}
              placeholder={t('editor.fingerprint.spoofIP')}
              value={form.fingerprint_options.webrtc_ip || ''}
            />
          )}
        </div>
      </FormRow>

      <FormRow label={t('editor.fingerprint.timezone')}>
        <div className="space-y-2">
          <SegmentedControl
            active={form.fingerprint_options?.timezone || 'based_on_ip'}
            onChange={(val) => updateFp('timezone', val)}
            options={[
              { value: 'based_on_ip', label: t('editor.fingerprint.basedOnIP', 'Based on IP') },
              { value: 'real', label: t('editor.fingerprint.real', 'Real') },
              { value: 'custom', label: t('editor.fingerprint.custom', 'Custom') },
            ]}
          />
          {form.fingerprint_options?.timezone === 'based_on_ip' && proxyCheck?.timezone && (
            <div className="flex items-center gap-1.5 text-sm font-medium text-green-600">
              <CheckCircle className="h-4 w-4" /> {t('editor.fingerprint.gotFromProxy')}: {proxyCheck.timezone}
            </div>
          )}
        </div>
      </FormRow>

      <FormRow label={t('editor.fingerprint.location')}>
        <div className="space-y-4">
          <SegmentedControl
            active={form.fingerprint_options?.location || 'based_on_ip'}
            onChange={(val) => updateFp('location', val)}
            options={[
              { value: 'based_on_ip', label: t('editor.fingerprint.basedOnIP', 'Based on IP') },
              { value: 'custom', label: t('editor.fingerprint.custom', 'Custom') },
              { value: 'block', label: 'Block' },
            ]}
          />
          <div className="mt-2 flex gap-6">
            <label className="flex items-center gap-2 text-sm">
              <input className="accent-primary" defaultChecked name="locAction" type="radio" />{' '}
              {t('editor.fingerprint.askEveryTime', 'Ask every time')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input className="accent-primary" name="locAction" type="radio" />{' '}
              {t('editor.fingerprint.alwaysAllow', 'Always allow')}
            </label>
          </div>
          {form.fingerprint_options?.location === 'based_on_ip' && proxyCheck?.latitude && (
            <div className="flex items-center gap-1.5 text-sm font-medium text-green-600">
              <CheckCircle className="h-4 w-4" /> {t('editor.fingerprint.gotFromProxy')}: {proxyCheck.latitude},{' '}
              {proxyCheck.longitude}
            </div>
          )}
        </div>
      </FormRow>

      <FormRow label={t('editor.fingerprint.language')}>
        <div className="space-y-2">
          <SegmentedControl
            active={form.fingerprint_options?.language || 'based_on_ip'}
            onChange={(val) => updateFp('language', val)}
            options={[
              { value: 'based_on_ip', label: t('editor.fingerprint.basedOnIP', 'Based on IP') },
              { value: 'real', label: t('editor.fingerprint.real', 'Real') },
              { value: 'custom', label: t('editor.fingerprint.custom', 'Custom') },
            ]}
          />
          {form.fingerprint_options?.language === 'custom' && (
            <Input
              className="h-8 w-full bg-white dark:bg-slate-800"
              onChange={(e) => updateFp('custom_language', e.target.value)}
              placeholder={t('editor.fingerprint.languagePlaceholder', 'e.g. vi-VN, vi, en-US, en')}
              type="text"
              value={form.fingerprint_options?.custom_language || ''}
            />
          )}
          {form.fingerprint_options?.language === 'based_on_ip' && proxyCheck?.languages && (
            <div className="flex items-center gap-1.5 text-sm font-medium text-green-600">
              <CheckCircle className="h-4 w-4" /> {t('editor.fingerprint.gotFromProxy')}: {proxyCheck.languages}
            </div>
          )}
        </div>
      </FormRow>

      <FormRow label={t('editor.fingerprint.displayLanguage')}>
        <div className="space-y-2">
          <SegmentedControl
            active={form.fingerprint_options?.display_language || 'based_on_language'}
            onChange={(val) => updateFp('display_language', val)}
            options={[
              {
                label: t('editor.fingerprint.basedOnLanguage', 'Based on language'),
                value: 'based_on_language',
              },
              { value: 'real', label: t('editor.fingerprint.real', 'Real') },
              { value: 'custom', label: t('editor.fingerprint.custom', 'Custom') },
            ]}
          />
          {form.fingerprint_options?.display_language === 'custom' && (
            <Input
              className="h-8 w-full bg-white dark:bg-slate-800"
              onChange={(e) => updateFp('custom_display_language', e.target.value)}
              placeholder={t('editor.fingerprint.displayLanguagePlaceholder', 'e.g. en')}
              type="text"
              value={form.fingerprint_options?.custom_display_language || ''}
            />
          )}
        </div>
      </FormRow>

      <FormRow label={t('editor.fingerprint.resolution')}>
        <div className="space-y-3">
          <SegmentedControl
            active={form.fingerprint_options?.resolution || 'auto_fit'}
            onChange={(val) => updateFp('resolution', val)}
            options={[
              { value: 'default', label: t('editor.fingerprint.default', 'Default') },
              { value: 'auto_fit', label: t('editor.fingerprint.autoFit', 'Auto fit screen') },
              { value: 'custom', label: t('editor.fingerprint.custom', 'Custom') },
            ]}
          />
          {(form.fingerprint_options?.resolution || 'auto_fit') === 'default' ? (
            <div className="mt-2 rounded-md bg-slate-50 p-2 text-sm text-slate-500 italic dark:bg-slate-800/50">
              {t('editor.fingerprint.resolutionDefaultDesc')}
            </div>
          ) : (form.fingerprint_options?.resolution || 'auto_fit') === 'auto_fit' ? (
            <div className="mt-2 rounded-md bg-slate-50 p-2 text-sm text-slate-500 italic dark:bg-slate-800/50">
              {t('editor.fingerprint.resolutionAutoDesc')}
            </div>
          ) : (
            <Input
              className="h-9 w-full max-w-sm bg-white dark:bg-slate-800"
              onChange={(e) => updateFp('custom_resolution', e.target.value)}
              placeholder={t('editor.fingerprint.resolutionPlaceholder', 'e.g. 1920x1080')}
              type="text"
              value={form.fingerprint_options?.custom_resolution || ''}
            />
          )}
        </div>
      </FormRow>

      <FormRow label={t('editor.fingerprint.fonts')}>
        <div className="space-y-3">
          <SegmentedControl
            active={form.fingerprint_options?.fonts || 'default'}
            onChange={(val) => updateFp('fonts', val)}
            options={[
              { value: 'default', label: t('editor.fingerprint.default', 'Default') },
              { value: 'custom', label: t('editor.fingerprint.custom', 'Custom') },
            ]}
          />
          {form.fingerprint_options?.fonts === 'custom' && (
            <textarea
              className="shadow-border focus:shadow-border-focus w-full rounded-lg bg-white px-3 py-2 text-sm transition-shadow focus:outline-none dark:bg-slate-800"
              onChange={(e) => updateFp('custom_fonts', e.target.value)}
              placeholder={t(
                'editor.fingerprint.fontsPlaceholder',
                'e.g. Arial, Helvetica, Verdana, Georgia, Times New Roman',
              )}
              rows={2}
              value={form.fingerprint_options?.custom_fonts || ''}
            />
          )}
        </div>
      </FormRow>

      <FormRow label={t('editor.fingerprint.hardwareSpecs')}>
        <div className="flex flex-col gap-4 md:flex-row">
          <div className="flex-1 space-y-1">
            <div className="text-xs font-medium text-slate-500">{t('editor.fingerprint.cpuCores')}</div>
            <Select
              onValueChange={(v) => setForm((prev) => ({ ...prev, hardware_concurrency: Number(v) }))}
              value={form.hardware_concurrency?.toString()}
            >
              <SelectTrigger className="shadow-border focus:shadow-border-focus h-9 w-full border-0 bg-white font-medium dark:bg-slate-800">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[4, 6, 8, 10, 12, 16].map((cores) => (
                  <SelectItem key={cores} value={cores.toString()}>
                    {cores} Cores
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex-1 space-y-1">
            <div className="text-xs font-medium text-slate-500">{t('editor.fingerprint.ramCapacity')}</div>
            <Select
              onValueChange={(v) => setForm((prev) => ({ ...prev, device_memory: Number(v) }))}
              value={form.device_memory?.toString()}
            >
              <SelectTrigger className="shadow-border focus:shadow-border-focus h-9 w-full border-0 bg-white font-medium dark:bg-slate-800">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[2, 4, 8, 16, 32].map((ram) => (
                  <SelectItem key={ram} value={ram.toString()}>
                    {ram} GB
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </FormRow>

      <FormRow
        label={
          <span className="flex flex-col items-start gap-1 md:items-end">
            {t('editor.fingerprint.hardware', 'Hardware')}
            <span className="inline-flex items-center rounded bg-gradient-to-r from-amber-400 to-orange-500 px-2 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase shadow-sm">
              PRO
            </span>
          </span>
        }
      >
        <div className="pointer-events-none grid grid-cols-2 gap-x-8 gap-y-2 opacity-50 select-none">
          <DisabledToggleRow
            label="Canvas"
            tooltip={t(
              'editor.fingerprint.proFeatureTooltip',
              'This feature is only available on Pro or ProLite versions.',
            )}
          />
          <DisabledToggleRow
            label="Avatar WebGL"
            tooltip={t(
              'editor.fingerprint.proFeatureTooltip',
              'This feature is only available on Pro or ProLite versions.',
            )}
          />
          <DisabledToggleRow
            label="AudioContext"
            tooltip={t(
              'editor.fingerprint.proFeatureTooltip',
              'This feature is only available on Pro or ProLite versions.',
            )}
          />
          <DisabledToggleRow
            label={t('editor.fingerprint.mediaDevices', 'Media Devices [Auto]')}
            tooltip={t(
              'editor.fingerprint.proFeatureTooltip',
              'This feature is only available on Pro or ProLite versions.',
            )}
          />
          <DisabledToggleRow
            label="Client Rects"
            tooltip={t(
              'editor.fingerprint.proFeatureTooltip',
              'This feature is only available on Pro or ProLite versions.',
            )}
          />
          <DisabledToggleRow
            label="SpeechVoices"
            tooltip={t(
              'editor.fingerprint.proFeatureTooltip',
              'This feature is only available on Pro or ProLite versions.',
            )}
          />
          <DisabledToggleRow
            label="Network Info"
            tooltip={t(
              'editor.fingerprint.proFeatureTooltip',
              'This feature is only available on Pro or ProLite versions.',
            )}
          />
        </div>
      </FormRow>

      {/* {selectedGpu && (
        <div className="grid grid-cols-[128px_1fr] gap-x-6 gap-y-2">
          <div className="text-sm text-slate-500 font-medium self-center text-right">Vendor</div>
          <div className="text-sm text-slate-700 dark:text-slate-300 font-mono bg-white dark:bg-slate-800 px-3 py-2 rounded-lg shadow-border truncate">
            {selectedGpu.vendor}
          </div>
          <div className="text-sm text-slate-500 font-medium self-center text-right">Renderer</div>
          <div className="text-sm text-slate-700 dark:text-slate-300 font-mono bg-white dark:bg-slate-800 px-3 py-2 rounded-lg shadow-border truncate">
            {selectedGpu.renderer}
          </div>
          <div className="text-sm text-slate-500 font-medium self-center text-right">Unmasked Vendor</div>
          <div className="text-sm text-slate-700 dark:text-slate-300 font-mono bg-white dark:bg-slate-800 px-3 py-2 rounded-lg shadow-border truncate">
            {selectedGpu.unmaskedVendor}
          </div>
          <div className="text-sm text-slate-500 font-medium self-center text-right">Unmasked Renderer</div>
          <div className="text-sm text-slate-700 dark:text-slate-300 font-mono bg-white dark:bg-slate-800 px-3 py-2 rounded-lg shadow-border break-all">
            {selectedGpu.unmaskedRenderer}
          </div>
        </div>
      )} */}
    </div>
  );
}
