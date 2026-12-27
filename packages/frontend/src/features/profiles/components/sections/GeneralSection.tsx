import { useRef, useState } from 'react';

import { useTranslation } from 'react-i18next';
import { Apple, FileText, Lock, RefreshCw, Terminal } from 'lucide-react';

import { copyToClipboard } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

import { TagInput } from '../TagInput';
import { generateUA, osToUAKey } from '../../helpers';
import { FormRow, OsButton } from '../FormLayoutUtils';
import { UA_FULL_VERSIONS, UA_VERSIONS } from '../../constants';

import type { ProfileForm } from '../../types';

interface Group {
  color?: string;
  id: string;
  name: string;
}

export interface GeneralSectionProps {
  form: ProfileForm;
  groups: Group[];
  handleOSChange: (os: string) => void;
  updateField: <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => void;
}


export function GeneralSection({ form, groups, updateField, handleOSChange }: GeneralSectionProps) {
  const { t } = useTranslation('profiles');

  return (
    <div className="space-y-4 pb-8 sm:space-y-6 md:space-y-8" id="section-general">
      <FormRow label={t('editor.general.name')}>
        <div className="flex flex-col gap-2 sm:flex-row sm:gap-4">
          <div className="relative flex-1">
            <Input
              className="h-8 rounded-lg px-4 pr-16"
              onChange={(e) => updateField('name', e.target.value)}
              placeholder={t('editor.general.namePlaceholder')}
              value={form.name}
            />
            <div className="absolute top-1/2 right-3 -translate-y-1/2 text-xs text-slate-400">
              {form.name.length} / 100
            </div>
          </div>

          <div className="w-full min-w-[200px] sm:w-1/3">
            <Select
              onValueChange={(val) => updateField('group_id', val === 'uncategorized' ? undefined : (val as string))}
              value={form.group_id || 'uncategorized'}
            >
              <SelectTrigger className="h-8 w-full px-4 transition-all outline-none" size="lg">
                <SelectValue placeholder={t('editor.general.selectGroup')}>
                  {form.group_id && groups.length > 0
                    ? groups.find((g) => g.id === form.group_id)?.name || form.group_id
                    : form.group_id
                      ? 'Loading...'
                      : t('editor.general.uncategorized')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="uncategorized">{t('editor.general.uncategorized')}</SelectItem>
                {groups.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 flex-shrink-0 rounded-full"
                        style={{ backgroundColor: g.color || '#64748b' }}
                      />
                      <span>{g.name}</span>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </FormRow>

      <FormRow label={t('editor.general.os')} overflowVisible={true}>
        <OsSelectorField form={form} handleOSChange={handleOSChange} />
      </FormRow>

      <UserAgentField form={form} updateField={updateField} />

      <FormRow label={t('editor.general.tags', 'Tags')}>
        <TagInput onChange={(val) => updateField('tags', val)} value={form.tags || ''} />
      </FormRow>

      <FormRow label={t('editor.general.notes', 'Ghi chú')}>
        <div className="relative">
          <textarea
            className="shadow-border focus:shadow-border-focus flex min-h-[80px] w-full resize-y rounded-lg bg-white px-3 py-2 text-sm transition-shadow focus:outline-none dark:bg-slate-800"
            maxLength={1500}
            onChange={(e) => updateField('notes', e.target.value)}
            placeholder={t('editor.general.notesPlaceholder', 'Ghi chú về profile này...')}
            value={form.notes || ''}
          />
          <div className="absolute right-3 bottom-3 text-xs text-slate-400">{(form.notes || '').length} / 1500</div>
        </div>
      </FormRow>
    </div>
  );
}


function OsSelectorField({ form, handleOSChange }: { form: ProfileForm; handleOSChange: (os: string) => void }) {
  const { t } = useTranslation('profiles');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [toast, setToast] = useState<{ osLabel: string; visible: boolean }>({
    osLabel: '',
    visible: false,
  });

  const showProToast = (osLabel: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setToast({ visible: true, osLabel });
    timerRef.current = setTimeout(() => setToast({ visible: false, osLabel: '' }), 3500);
  };

  return (
    <div className="relative">
      <div className="-mt-2 flex flex-wrap items-center gap-2 pt-2">
        <OsButton
          active={form.os === 'linux'}
          icon={<Terminal className="h-4 w-4" />}
          label="Linux"
          onClick={() => handleOSChange('linux')}
        />
        <OsButton
          active={form.os === 'windows'}
          icon={
            <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801" />
            </svg>
          }
          label="Windows"
          onClick={() => handleOSChange('windows')}
        />
        <OsButton
          active={false}
          icon={<Apple className="h-4 w-4" />}
          label="Mac (M)"
          onClick={() => showProToast('macOS (Apple Silicon)')}
          proOnly
        />
        <OsButton
          active={false}
          icon={<Apple className="h-4 w-4" />}
          label="Mac (Intel)"
          onClick={() => showProToast('macOS (Intel)')}
          proOnly
        />
        <OsButton
          active={form.os === 'android'}
          icon={
            <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M6 18c0 .55.45 1 1 1h1v3.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V19h2v3.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V19h1c.55 0 1-.45 1-1V8H6v10zM3.5 8C2.67 8 2 8.67 2 9.5v7c0 .83.67 1.5 1.5 1.5S5 17.33 5 16.5v-7C5 8.67 4.33 8 3.5 8zm17 0c-.83 0-1.5.67-1.5 1.5v7c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5v-7c0-.83-.67-1.5-1.5-1.5zm-4.97-5.84l1.3-1.3c.2-.2.2-.51 0-.71-.2-.2-.51-.2-.71 0l-1.48 1.48A5.84 5.84 0 0012 1.5c-.96 0-1.86.23-2.66.63L7.86.65c-.2-.2-.51-.2-.71 0-.2.2-.2.51 0 .71l1.3 1.3C7.14 3.79 6.5 5.3 6.5 7h11c0-1.7-.64-3.21-1.97-4.84zM10 5H9V4h1v1zm5 0h-1V4h1v1z" />
            </svg>
          }
          label="Android"
          onClick={() => handleOSChange('android')}
        />
      </div>
      <div
        className={`overflow-hidden transition-all duration-300 ease-in-out ${toast.visible ? 'mt-2.5 max-h-16 opacity-100' : 'mt-0 max-h-0 opacity-0'}`}
      >
        <div className="flex items-center gap-2.5 rounded-lg border border-amber-200/60 bg-amber-50 px-3.5 py-2.5 dark:border-amber-700/30 dark:bg-amber-950/30">
          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-amber-400 to-orange-500">
            <Lock className="h-2.5 w-2.5 text-white" />
          </div>
          <p className="text-xs leading-snug text-amber-700 dark:text-amber-300">
            <span className="font-semibold">{toast.osLabel}</span>{' '}
            {t('editor.general.proOsPrefix', 'chỉ khả dụng khi dùng')}{' '}
            <span className="font-semibold text-orange-600 dark:text-orange-400">Docker Image Pro</span>{' '}
            {t('editor.general.proOsOr', 'hoặc')}{' '}
            <span className="font-semibold text-orange-600 dark:text-orange-400">Pro-Lite</span>.
          </p>
        </div>
      </div>
    </div>
  );
}


export function UserAgentField({
  form,
  updateField,
}: {
  form: ProfileForm;
  updateField: <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => void;
}) {
  const defaultUaVersion = UA_VERSIONS[0] || '149';
  const selectedUaVersion = form.ua_version ?? defaultUaVersion;

  return (
    <FormRow label="User-Agent">
      <div className="shadow-border focus-within:shadow-border-focus flex h-8 w-full items-center overflow-hidden rounded-lg bg-white transition-shadow dark:bg-slate-800">
        <Select
          onValueChange={(ver) => {
            if (!ver) return;

            const uaOs = osToUAKey(form.os || 'windows');
            const firstFull = UA_FULL_VERSIONS[ver]?.[0] ?? '';
            updateField('ua_version', ver);
            updateField('ua_full_version', firstFull);
            updateField('user_agent', generateUA(uaOs, ver));
          }}
          value={selectedUaVersion}
        >
          <SelectTrigger className="border-input h-8 w-20 rounded-none border-0 border-r bg-transparent px-2.5 text-xs font-medium text-slate-700 shadow-none focus:ring-0 dark:text-slate-200">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {UA_VERSIONS.map((v: string) => (
              <SelectItem key={v} value={v}>
                UA {v}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          onValueChange={(fv) => {
            if (fv) updateField('ua_full_version', fv);
          }}
          value={form.ua_full_version ?? UA_FULL_VERSIONS[selectedUaVersion]?.[0] ?? ''}
        >
          <SelectTrigger className="border-input h-8 w-32 rounded-none border-0 border-r bg-transparent px-2.5 text-xs font-medium text-slate-700 shadow-none focus:ring-0 dark:text-slate-200">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(UA_FULL_VERSIONS[selectedUaVersion] ?? []).map((fv: string) => (
              <SelectItem key={fv} value={fv}>
                {fv}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex h-full min-w-0 flex-1 items-center overflow-x-auto px-3">
          <span className="text-xs whitespace-nowrap text-slate-500 dark:text-slate-400">{form.user_agent}</span>
        </div>
        <div className="border-input flex shrink-0 items-center border-l">
          <Button
            className="border-input h-8 w-8 rounded-none border-r text-slate-400 transition-colors hover:bg-slate-50 hover:text-slate-600 dark:hover:bg-slate-700"
            onClick={() => copyToClipboard(form.user_agent || '')}
            size="icon"
            title="Copy UA"
            type="button"
            variant="ghost"
          >
            <FileText className="h-4 w-4" />
          </Button>
          <Button
            className="h-8 w-8 rounded-none text-blue-400 transition-colors hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-900/20"
            onClick={() => {
              const randomVer = UA_VERSIONS[Math.floor(Math.random() * UA_VERSIONS.length)];
              const uaOs = osToUAKey(form.os || 'windows');
              const firstFull = UA_FULL_VERSIONS[randomVer]?.[0] ?? '';
              updateField('ua_version', randomVer);
              updateField('ua_full_version', firstFull);
              updateField('user_agent', generateUA(uaOs, randomVer));
            }}
            size="icon"
            title="Random UA"
            type="button"
            variant="ghost"
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </FormRow>
  );
}
