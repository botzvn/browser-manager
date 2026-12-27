import { useEffect, useRef, useState } from 'react';

import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Cookie, Fingerprint, Globe, Loader2, Puzzle, Settings, Sliders } from 'lucide-react';

import { registry } from '@/lib/registry';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useUIStore } from '@/store/useUIStore';
import { handleApiError } from '@/lib/error-handler';
import { getErrorMessage, request } from '@/lib/request';

import { UA_VERSIONS } from '../constants';
import { useProxyStore } from '../../proxy/store';
import { fetchSetupStatus } from '../../setup/api';
import { useAppStore } from '../../profiles/store';
import { useGroupStore } from '../../groups/store';
import { checkProxy, getProfile } from '../../profiles/api';
import { ProxySection } from '../components/sections/ProxySection';
import { CookieSection } from '../components/sections/CookieSection';
import { OverviewPanel } from '../components/sections/OverviewPanel';
import { ProfileLimitDialog } from '../components/ProfileLimitDialog';
import { GeneralSection } from '../components/sections/GeneralSection';
import { AdvancedSection } from '../components/sections/AdvancedSection';
import { FingerprintSection } from '../components/sections/FingerprintSection';
import { FormRow, SectionDivider, TabButton } from '../components/FormLayoutUtils';
import { buildProfilePayload, buildRandomizedProfileIdentity, generateUA } from '../helpers';
import { ProfileExtensionsPicker as ExtensionsPicker } from '../../extensions/ProfileExtensionsPicker';
import { getDefaultHardware, getDefaultProfileForm, mapProfileToForm, parseProxyPaste } from '../helpers';

import type { ProfileForm, ProxyCheckResult, WebglOption, WebglOptionsResponse } from '../../profiles/types';

type TabType = 'general' | 'proxy' | 'platform' | 'fingerprint' | 'cookie' | 'advanced' | 'extensions';

const OFFLINE_WEBGL_OPTIONS: Record<string, WebglOption[]> = {
  android: [
    {
      label: 'Adreno 740',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)',
      unmaskedVendor: 'Google Inc. (Qualcomm)',
      vendor: 'WebKit',
    },
    {
      label: 'Adreno 730',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (Qualcomm, Adreno (TM) 730, OpenGL ES 3.2)',
      unmaskedVendor: 'Google Inc. (Qualcomm)',
      vendor: 'WebKit',
    },
    {
      label: 'Mali-G715 MC11',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (ARM, Mali-G715 MC11, OpenGL ES 3.2)',
      unmaskedVendor: 'Google Inc. (ARM)',
      vendor: 'WebKit',
    },
  ],
  linux: [
    {
      label: 'NVIDIA GeForce RTX 3060',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (NVIDIA, Vulkan 1.3.0 (NVIDIA GeForce RTX 3060), GLSL 4.60)',
      unmaskedVendor: 'Google Inc. (NVIDIA)',
      vendor: 'WebKit',
    },
    {
      label: 'AMD RADV NAVI22',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (AMD, Vulkan 1.3.255 (AMD RADV NAVI22), GLSL 4.60)',
      unmaskedVendor: 'Google Inc. (AMD)',
      vendor: 'WebKit',
    },
    {
      label: 'Intel UHD Graphics 620',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (Intel, Vulkan 1.3.255 (Intel(R) UHD Graphics 620 (KBL GT2)), GLSL 4.60)',
      unmaskedVendor: 'Google Inc. (Intel)',
      vendor: 'WebKit',
    },
  ],
  macos: [
    {
      label: 'Apple M1',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)',
      unmaskedVendor: 'Google Inc. (Apple)',
      vendor: 'WebKit',
    },
    {
      label: 'Apple M2',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
      unmaskedVendor: 'Google Inc. (Apple)',
      vendor: 'WebKit',
    },
    {
      label: 'Apple M3',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)',
      unmaskedVendor: 'Google Inc. (Apple)',
      vendor: 'WebKit',
    },
  ],
  windows: [
    {
      label: 'NVIDIA GeForce RTX 4070',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      unmaskedVendor: 'Google Inc. (NVIDIA)',
      vendor: 'WebKit',
    },
    {
      label: 'NVIDIA GeForce RTX 3060',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      unmaskedVendor: 'Google Inc. (NVIDIA)',
      vendor: 'WebKit',
    },
    {
      label: 'Intel UHD Graphics 630',
      renderer: 'WebKit WebGL',
      unmaskedRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      unmaskedVendor: 'Google Inc. (Intel)',
      vendor: 'WebKit',
    },
  ],
};


function osToPlatform(os: string): string {
  if (os === 'windows') return 'windows';
  if (os === 'mac' || os === 'mac_apple_silicon') return 'macos';
  if (os === 'linux') return 'linux';
  if (os === 'android') return 'android';
  return 'windows';
}


export function ProfileEditor() {
  const navigate = useNavigate();

  const { t } = useTranslation('profiles');

  const { id: editingProfileId } = useParams<{ id: string }>();

  const { isLoggedIn: isUserLoggedIn } = registry.getAuthState();

  const { groups } = useGroupStore();

  const { proxies, addProxies } = useProxyStore();

  const setBreadcrumbs = useUIStore((s) => s.setBreadcrumbs);

  const { createProfile, updateProfile, loadProfiles } = useAppStore();

  const [isSaving, setIsSaving] = useState(false);

  const [cookieText, setCookieText] = useState('');
  const [workers, setWorkers] = useState<Array<{ id: string; status: string }>>([]);
  const [homeWorkerId, setHomeWorkerId] = useState('');

  const [proxyTab, setProxyTab] = useState('Custom');

  const [showLimitDialog, setShowLimitDialog] = useState(false);

  const [isCheckingProxy, setIsCheckingProxy] = useState(false);

  const [searchParams, setSearchParams] = useSearchParams();

  const tabParam = searchParams.get('tab') as TabType | null;

  const validTabs: TabType[] = ['general', 'proxy', 'platform', 'fingerprint', 'cookie', 'advanced', 'extensions'];

  const [activeTab, setActiveTab] = useState<TabType>(() =>
    tabParam && validTabs.includes(tabParam) ? tabParam : 'general',
  );

  const [webglError, setWebglError] = useState<string | null>(null);

  const [copiedDomain, setCopiedDomain] = useState<string | null>(null);

  const [selectedGpu, setSelectedGpu] = useState<WebglOption | null>(null);

  const [proxyCheck, setProxyCheck] = useState<ProxyCheckResult | null>(null);

  const [form, setForm] = useState<ProfileForm>(() => getDefaultProfileForm());

  const [storedUnmaskedRenderer, setStoredUnmaskedRenderer] = useState<string>('');

  const [selectedCopyDomain, setSelectedCopyDomain] = useState<string | null>(null);

  const [cookieValidationError, setCookieValidationError] = useState<string | null>(null);

  const [webglStatus, setWebglStatus] = useState<'loading' | 'success' | 'error'>('loading');

  const isManualScrolling = useRef(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const scrollTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isEditing = !!editingProfileId;

  const [webglOptions, setWebglOptions] = useState<WebglOptionsResponse | null>(() => {
    return {
      lockedCount: 0,
      options: OFFLINE_WEBGL_OPTIONS.windows,
      tier: 'free',
      totalCount: OFFLINE_WEBGL_OPTIONS.windows.length,
    };
  });

  const updateField = <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleOSChange = (newOs: string) => {
    setForm((prev) => {
      const next = { ...prev, os: newOs };
      const hw = getDefaultHardware(newOs);
      next.hardware_concurrency = hw.concurrency;
      next.device_memory = hw.memory;
      next.user_agent = generateUA(newOs, prev.ua_version || UA_VERSIONS[0] || '149');
      return next;
    });
  };

  const handleCheckProxy = async () => {
    if (!form.proxy_host || !form.proxy_port) return;

    setIsCheckingProxy(true);
    setProxyCheck(null);
    try {
      const result = await checkProxy({
        host: form.proxy_host,
        password: form.proxy_password,
        port: form.proxy_port,
        type: form.proxy_type,
        username: form.proxy_username,
      });

      setProxyCheck(result);
      if (result.ok && form.fingerprint_options) {
        const fpOptions = { ...form.fingerprint_options };
        setForm((prev) => ({ ...prev, fingerprint_options: fpOptions }));
      }
    } catch {
      setProxyCheck({ ok: false, error: t('editor.proxy.cannotConnect', 'Cannot connect') });
    } finally {
      setIsCheckingProxy(false);
    }
  };

  const handleClearProxy = (e: React.MouseEvent) => {
    e.preventDefault();
    updateField('proxy_type', 'http');
    updateField('proxy_host', '');
    updateField('proxy_port', undefined);
    updateField('proxy_username', '');
    updateField('proxy_password', '');
    updateField('proxy_reset_url', '');
    setProxyCheck(null);
  };

  const handleProxyPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const parsed = parseProxyPaste(e.clipboardData.getData('text'), form.proxy_type || 'http');
    if (!parsed) return;

    e.preventDefault();

    setForm((prev) => {
      const next = { ...prev, proxy_host: parsed.host };
      if (parsed.port) next.proxy_port = parsed.port;
      if (parsed.username) next.proxy_username = parsed.username;
      if (parsed.password) next.proxy_password = parsed.password;
      if (parsed.proxy_type) next.proxy_type = parsed.proxy_type;
      return next;
    });
  };

  const handleSave = async () => {
    if (!form.name.trim()) return;

    setIsSaving(true);
    try {
      const payload = buildProfilePayload({ form, proxyCheck, selectedGpu });
      let savedProfileId = editingProfileId;
      if (isEditing && editingProfileId) {
        await updateProfile(editingProfileId, payload);
      } else {
        const created = await createProfile(payload);
        savedProfileId = created?.id;
      }

      if (workers.length > 0 && savedProfileId) {
        await request(`/workers/profiles/${encodeURIComponent(savedProfileId)}/home-worker`, {
          body: JSON.stringify({ workerId: homeWorkerId || null }),
          method: 'POST',
        }).catch(() => {});
      }

      if (form.proxy_host && form.proxy_port) {
        addProxies([
          {
            host: form.proxy_host,
            name: `${t('editor.proxy.autoSavedPrefix', '[Profile]')} ${form.name}`,
            password: form.proxy_password || '',
            port: Number(form.proxy_port),
            type: form.proxy_type || 'http',
            username: form.proxy_username || '',
          },
        ]).catch((err) => console.error(`${t('editor.proxy.saveError', 'Error saving proxy in background:')}`, err));
      }

      await loadProfiles();
      navigate('/profiles');
    } catch (err: any) {
      console.error('Save failed:', err);
      const errorCode = err?.data?.error?.code || err?.data?.code || err?.code;
      if (errorCode === 'ERR_0X20_21' || errorCode === 'ERR_0X20_27') {
        setShowLimitDialog(true);
      } else {
        handleApiError(err);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleNewFingerprint = () => {
    setForm((prev) => ({
      ...prev,
      ...buildRandomizedProfileIdentity(prev.os || 'windows'),
    }));
    const opts = webglOptions?.options ?? [];
    if (opts.length > 0) {
      setSelectedGpu(opts[Math.floor(Math.random() * opts.length)]);
    }
  };

  const handleTabClick = (tabId: TabType) => {
    setActiveTab(tabId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (tabId === 'general') {
          next.delete('tab');
        } else {
          next.set('tab', tabId);
        }
        return next;
      },
      { replace: true },
    );
    isManualScrolling.current = true;
    if (scrollTimeout.current) clearTimeout(scrollTimeout.current);
    scrollTimeout.current = setTimeout(() => {
      isManualScrolling.current = false;
    }, 800);
    const el = document.getElementById(`section-${tabId}`);
    const container = scrollContainerRef.current;
    if (el && container) {
      container.scrollTo({ top: el.offsetTop - 32, behavior: 'smooth' });
    }
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (isManualScrolling.current) return;

    const container = e.currentTarget;
    const scrollPosition = container.scrollTop + container.clientHeight / 3;
    const sections: TabType[] = ['general', 'proxy', 'platform', 'fingerprint', 'cookie', 'extensions', 'advanced'];
    let currentSection = sections[0];
    const isBottom = Math.abs(container.scrollHeight - container.clientHeight - container.scrollTop) < 2;
    for (let i = sections.length - 1; i >= 0; i--) {
      const el = document.getElementById(`section-${sections[i]}`);
      if (el && (isBottom || scrollPosition >= el.offsetTop)) {
        currentSection = sections[i];
        break;
      }
    }
    if (activeTab !== currentSection) {
      setActiveTab(currentSection);

      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (currentSection === 'general') {
            next.delete('tab');
          } else {
            next.set('tab', currentSection);
          }
          return next;
        },
        { replace: true },
      );
    }
  };

  useEffect(() => {
    useGroupStore.getState().loadGroups();
    useProxyStore.getState().loadProxies();
    if (tabParam && validTabs.includes(tabParam) && tabParam !== 'general') {
      const timer = setTimeout(() => {
        handleTabClick(tabParam);
      }, 150);
      return () => clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    if (editingProfileId) {
      getProfile(editingProfileId).then((profile) => {
        const mapped = mapProfileToForm(profile);
        setForm(mapped.form);
        setCookieText('');
        setStoredUnmaskedRenderer(mapped.storedUnmaskedRenderer);
      });
    }
  }, [editingProfileId]);

  useEffect(() => {
    request<Array<{ id: string; status: string }>>('/workers')
      .then((list) => setWorkers(Array.isArray(list) ? list : []))
      .catch(() => setWorkers([]));

    if (editingProfileId) {
      request<Array<{ homeWorkerId: string | null; id: string }>>('/workers/profiles')
        .then((list) => {
          const matched = Array.isArray(list) ? list.find((item) => item.id === editingProfileId) : undefined;
          setHomeWorkerId(matched?.homeWorkerId ?? '');
        })
        .catch(() => {});
    }
  }, [editingProfileId]);

  useEffect(() => {
    if (!editingProfileId) {
      fetchSetupStatus()
        .then((res) => {
          if (res.defaults) {
            setForm((prev) => ({
              ...prev,
              memory_mode: (res.defaults?.memoryMode || prev.memory_mode) as any,
              rendering_strategy: (res.defaults?.renderingStrategy || prev.rendering_strategy) as any,
              resource_saving_mode: (res.defaults?.resourceSavingMode || prev.resource_saving_mode) as any,
              runtime_mode: (res.defaults?.runtimeMode || prev.runtime_mode) as any,
            }));
          }
        })
        .catch(() => {});
    }
  }, [editingProfileId]);

  useEffect(() => {
    const profileLabel = isEditing
      ? form.name
        ? `${t('editor.breadcrumbs.detailPrefix', 'Detail: ')}${form.name}`
        : `${t('editor.breadcrumbs.detailShortPrefix', 'Detail #')}${editingProfileId?.substring(0, 5)}...`
      : t('editor.breadcrumbs.newProfile', 'Create new profile');

    setBreadcrumbs([
      { label: t('common.home', 'Home'), path: '/' },
      { label: t('sidebar.items.Profiles', 'Profiles'), path: '/profiles' },
      { label: profileLabel },
    ]);

    return () => setBreadcrumbs([]);
  }, [isEditing, form.name, editingProfileId, setBreadcrumbs]);

  useEffect(() => {
    const platform = osToPlatform(form.os || 'windows');
    const offlineList = OFFLINE_WEBGL_OPTIONS[platform] || OFFLINE_WEBGL_OPTIONS.windows;

    setWebglStatus('loading');
    setWebglError(null);

    const { isLoggedIn: isUserLoggedIn, tier } = registry.getAuthState();
    const hasPaidTier = tier && tier !== 'free';

    setWebglOptions({
      lockedCount: hasPaidTier ? 0 : 3,
      options: offlineList,
      tier: (tier as any) || 'free',
      totalCount: hasPaidTier ? offlineList.length : offlineList.length + 3,
    });

    let initialGpu: WebglOption | null = null;
    if (storedUnmaskedRenderer) {
      initialGpu = offlineList.find((o) => o.unmaskedRenderer === storedUnmaskedRenderer) || null;
      if (!initialGpu) {
        const matchLabel = storedUnmaskedRenderer.match(/ANGLE \((.+)\)/);
        const label = matchLabel ? matchLabel[1] : storedUnmaskedRenderer;

        initialGpu = {
          label,
          renderer: 'WebKit WebGL',
          unmaskedRenderer: storedUnmaskedRenderer,
          unmaskedVendor: '',
          vendor: 'WebKit',
        };
      }
    }
    setSelectedGpu(initialGpu ?? offlineList[0] ?? null);

    if (!hasPaidTier) {
      setWebglStatus('success');

      return;
    }

    request<WebglOptionsResponse>(`/profiles/webgl-options?platform=${platform}&all=true`)
      .then((resp: WebglOptionsResponse) => {
        setWebglOptions(resp);
        setWebglStatus('success');
        setWebglError(null);

        let initialGpu: WebglOption | null = null;
        if (storedUnmaskedRenderer) {
          initialGpu = resp.options.find((o) => o.unmaskedRenderer === storedUnmaskedRenderer) || null;
          if (!initialGpu) {
            const matchLabel = storedUnmaskedRenderer.match(/ANGLE \((.+)\)/);
            const label = matchLabel ? matchLabel[1] : storedUnmaskedRenderer;

            initialGpu = {
              label,
              renderer: 'WebKit WebGL',
              unmaskedRenderer: storedUnmaskedRenderer,
              unmaskedVendor: '',
              vendor: 'WebKit',
            };
          }
        }
        setSelectedGpu(initialGpu ?? resp.options[0] ?? null);
      })
      .catch((err) => {
        console.error('Failed to fetch WebGL options from worker:', err);
        setWebglStatus('error');
        setWebglError(err instanceof Error ? err.message : String(err));
      });
  }, [form.os, storedUnmaskedRenderer]);

  return (
    <>
      <div className="flex h-full w-full flex-col overflow-hidden bg-white dark:bg-slate-900">
        <div className="border-border/60 no-scrollbar sticky top-0 z-10 flex h-11 shrink-0 items-stretch overflow-x-auto border-b bg-white px-6 whitespace-nowrap md:px-8 dark:bg-slate-900">
          <div className="flex h-full items-stretch space-x-4 md:space-x-6" role="tablist">
            <TabButton active={activeTab === 'general'} onClick={() => handleTabClick('general')}>
              <span className="flex items-center gap-1.5">
                <Settings className="h-3.5 w-3.5" />
                {t('editor.tabs.general')}
              </span>
            </TabButton>
            <TabButton active={activeTab === 'proxy'} onClick={() => handleTabClick('proxy')}>
              <span className="flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5" />
                {t('editor.tabs.proxy', 'Proxy')}
              </span>
            </TabButton>
            <TabButton active={activeTab === 'fingerprint'} onClick={() => handleTabClick('fingerprint')}>
              <span className="flex items-center gap-1.5">
                <Fingerprint className="h-3.5 w-3.5" />
                {t('editor.tabs.fingerprint')}
              </span>
            </TabButton>
            {isEditing && (
              <TabButton active={activeTab === 'extensions'} onClick={() => handleTabClick('extensions')}>
                <span className="flex items-center gap-1.5">
                  <Puzzle className="h-3.5 w-3.5" />
                  {t('editor.tabs.extensions')}
                </span>
              </TabButton>
            )}
            <TabButton active={activeTab === 'cookie'} onClick={() => handleTabClick('cookie')}>
              <span className="flex items-center gap-1.5">
                <Cookie className="h-3.5 w-3.5" />
                {t('editor.tabs.cookie', 'Cookie')}
                {cookieText.trim() &&
                  (() => {
                    try {
                      const c = JSON.parse(cookieText);

                      return Array.isArray(c) && c.length > 0 ? (
                        <span className="bg-primary/15 text-primary inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] leading-none font-bold">
                          {c.length}
                        </span>
                      ) : null;
                    } catch {
                      return null;
                    }
                  })()}
              </span>
            </TabButton>
            <TabButton active={activeTab === 'advanced'} onClick={() => handleTabClick('advanced')}>
              <span className="flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5" />
                {t('editor.tabs.advanced')}
              </span>
            </TabButton>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className="custom-scrollbar relative flex-1 overflow-y-auto scroll-smooth bg-white p-4 sm:p-6 md:p-8 lg:p-10 dark:bg-slate-900"
            onScroll={handleScroll}
            ref={scrollContainerRef}
          >
            <GeneralSection form={form} groups={groups} handleOSChange={handleOSChange} updateField={updateField} />

            {workers.length > 0 && (
              <div className="pb-4">
                <FormRow label={t('editor.general.homeWorker', 'Home Worker')}>
                  <Select
                    onValueChange={(value) => setHomeWorkerId(value === '__auto__' ? '' : value)}
                    value={homeWorkerId || '__auto__'}
                  >
                    <SelectTrigger className="h-8 w-full max-w-xs px-4 transition-all outline-none" size="lg">
                      <SelectValue placeholder={t('editor.general.homeWorkerAuto', 'Auto (pool)')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__auto__">{t('editor.general.homeWorkerAuto', 'Auto (pool)')}</SelectItem>
                      {workers.map((worker) => (
                        <SelectItem key={worker.id} value={worker.id}>
                          {worker.id} ({worker.status})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormRow>
              </div>
            )}

            <ProxySection
              form={form}
              handleCheckProxy={handleCheckProxy}
              handleClearProxy={handleClearProxy}
              handleProxyPaste={handleProxyPaste}
              isCheckingProxy={isCheckingProxy}
              proxies={proxies}
              proxyCheck={proxyCheck}
              proxyTab={proxyTab}
              setProxyTab={setProxyTab}
              updateField={updateField}
            />

            <FingerprintSection
              form={form}
              proxyCheck={proxyCheck}
              selectedGpu={selectedGpu}
              setForm={setForm}
              setSelectedGpu={setSelectedGpu}
              webglError={webglError}
              webglOptions={webglOptions}
              webglStatus={webglStatus}
            />

            {isEditing && editingProfileId && (
              <div className="space-y-4 py-8 sm:space-y-6 md:space-y-8" id="section-extensions">
                <SectionDivider label={t('editor.tabs.extensions', 'Extensions')} />
                <FormRow label={t('editor.extensions.title', 'Chrome Extensions')}>
                  <div className="w-full">
                    <ExtensionsPicker profileId={editingProfileId} />
                  </div>
                </FormRow>
              </div>
            )}

            <CookieSection
              cookieText={cookieText}
              cookieValidationError={cookieValidationError}
              copiedDomain={copiedDomain}
              profileId={editingProfileId}
              selectedCopyDomain={selectedCopyDomain}
              setCookieText={setCookieText}
              setCookieValidationError={setCookieValidationError}
              setCopiedDomain={setCopiedDomain}
              setSelectedCopyDomain={setSelectedCopyDomain}
              t={t}
            />

            <AdvancedSection form={form} updateField={updateField} />
          </div>

          <OverviewPanel
            cookieText={cookieText}
            form={form}
            handleNewFingerprint={handleNewFingerprint}
            isEditing={isEditing}
            selectedGpu={selectedGpu}
          />
        </div>

        <div className="border-border/60 flex shrink-0 items-center justify-end gap-3 border-t bg-white px-6 py-3.5 md:px-8 dark:bg-slate-900">
          <Button
            className="bg-primary hover:bg-primary/90 text-primary-foreground min-w-28 px-6 font-medium shadow-none transition-all"
            disabled={isSaving || !form.name.trim()}
            onClick={handleSave}
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isEditing ? (
              t('editor.actions.save')
            ) : (
              t('editor.actions.create')
            )}
          </Button>
          <Button
            className="px-5 font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            onClick={() => navigate('/profiles')}
            variant="ghost"
          >
            {t('editor.actions.cancel')}
          </Button>
        </div>
      </div>
      <ProfileLimitDialog limitType="create" onClose={() => setShowLimitDialog(false)} open={showLimitDialog} />
    </>
  );
}
