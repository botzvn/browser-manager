import { useEffect, useRef, useState } from "react";

import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Cookie, Fingerprint, Globe, Loader2, Puzzle, Settings, Sliders } from "lucide-react";

import { registry } from "@/lib/registry";
import { Button } from "@/components/ui/button";
import { useUIStore } from "@/store/useUIStore";
import { handleApiError } from "@/lib/error-handler";
import { getErrorMessage, request } from "@/lib/request";

import { UA_VERSIONS } from "../constants";
import { useProxyStore } from "../../proxy/store";
import { useGroupStore } from "../../groups/store";
import { useAppStore } from "../../profiles/store";
import { checkProxy, getProfile } from "../../profiles/api";
import { fetchSetupStatus } from "../../setup/api";
import { ProxySection } from "../components/sections/ProxySection";
import { CookieSection } from "../components/sections/CookieSection";
import { OverviewPanel } from "../components/sections/OverviewPanel";
import { ProfileLimitDialog } from "../components/ProfileLimitDialog";
import { GeneralSection } from "../components/sections/GeneralSection";
import { AdvancedSection } from "../components/sections/AdvancedSection";
import { FingerprintSection } from "../components/sections/FingerprintSection";
import { FormRow, SectionDivider, TabButton } from "../components/FormLayoutUtils";
import { ProfileExtensionsPicker as ExtensionsPicker } from "../../extensions/ProfileExtensionsPicker";
import type { ProfileForm, ProxyCheckResult, WebglOption, WebglOptionsResponse } from "../../profiles/types";
import { buildProfilePayload, buildRandomizedProfileIdentity, generateUA, getDefaultHardware, getDefaultProfileForm, mapProfileToForm, parseProxyPaste } from "../helpers";

type TabType = "general" | "proxy" | "platform" | "fingerprint" | "cookie" | "advanced" | "extensions";

const OFFLINE_WEBGL_OPTIONS: Record<string, WebglOption[]> = {
  macos: [
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (Apple)",
      unmaskedRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)",
      label: "Apple M1",
    },
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (Apple)",
      unmaskedRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
      label: "Apple M2",
    },
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (Apple)",
      unmaskedRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)",
      label: "Apple M3",
    },
  ],
  windows: [
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (NVIDIA)",
      unmaskedRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)",
      label: "NVIDIA GeForce RTX 4070",
    },
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (NVIDIA)",
      unmaskedRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
      label: "NVIDIA GeForce RTX 3060",
    },
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (Intel)",
      unmaskedRenderer: "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
      label: "Intel UHD Graphics 630",
    },
  ],
  linux: [
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (NVIDIA)",
      unmaskedRenderer: "ANGLE (NVIDIA, Vulkan 1.3.0 (NVIDIA GeForce RTX 3060), GLSL 4.60)",
      label: "NVIDIA GeForce RTX 3060",
    },
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (AMD)",
      unmaskedRenderer: "ANGLE (AMD, Vulkan 1.3.255 (AMD RADV NAVI22), GLSL 4.60)",
      label: "AMD RADV NAVI22",
    },
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (Intel)",
      unmaskedRenderer: "ANGLE (Intel, Vulkan 1.3.255 (Intel(R) UHD Graphics 620 (KBL GT2)), GLSL 4.60)",
      label: "Intel UHD Graphics 620",
    },
  ],
  android: [
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (Qualcomm)",
      unmaskedRenderer: "ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)",
      label: "Adreno 740",
    },
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (Qualcomm)",
      unmaskedRenderer: "ANGLE (Qualcomm, Adreno (TM) 730, OpenGL ES 3.2)",
      label: "Adreno 730",
    },
    {
      vendor: "WebKit",
      renderer: "WebKit WebGL",
      unmaskedVendor: "Google Inc. (ARM)",
      unmaskedRenderer: "ANGLE (ARM, Mali-G715 MC11, OpenGL ES 3.2)",
      label: "Mali-G715 MC11",
    },
  ],
};

function osToPlatform(os: string): string {
  if (os === "windows") return "windows";
  if (os === "mac" || os === "mac_apple_silicon") return "macos";
  if (os === "linux") return "linux";
  if (os === "android") return "android";
  return "windows";
}

export function ProfileEditor() {
  const navigate = useNavigate();
  const { t } = useTranslation("profiles");
  const { id: editingProfileId } = useParams<{ id: string }>();
  const { isLoggedIn: isUserLoggedIn } = registry.getAuthState();

  const { groups } = useGroupStore();
  const { proxies, addProxies } = useProxyStore();
  const setBreadcrumbs = useUIStore((s) => s.setBreadcrumbs);
  const { createProfile, updateProfile, loadProfiles } = useAppStore();

  const [isSaving, setIsSaving] = useState(false);
  const [cookieText, setCookieText] = useState("");
  const [proxyTab, setProxyTab] = useState("Custom");
  const [showLimitDialog, setShowLimitDialog] = useState(false);
  const [isCheckingProxy, setIsCheckingProxy] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>("general");
  const [webglError, setWebglError] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState<string | null>(null);
  const [selectedGpu, setSelectedGpu] = useState<WebglOption | null>(null);
  const [proxyCheck, setProxyCheck] = useState<ProxyCheckResult | null>(null);
  const [form, setForm] = useState<ProfileForm>(() => getDefaultProfileForm());
  const [storedUnmaskedRenderer, setStoredUnmaskedRenderer] = useState<string>("");
  const [selectedCopyDomain, setSelectedCopyDomain] = useState<string | null>(null);
  const [cookieValidationError, setCookieValidationError] = useState<string | null>(null);
  const [webglStatus, setWebglStatus] = useState<"loading" | "success" | "error">("loading");
  const [webglOptions, setWebglOptions] = useState<WebglOptionsResponse | null>(() => {
    return {
      options: OFFLINE_WEBGL_OPTIONS.windows,
      tier: "free",
      lockedCount: 0,
      totalCount: OFFLINE_WEBGL_OPTIONS.windows.length,
    };
  });

  const isManualScrolling = useRef(false);
  const originalCookieTextRef = useRef<string>("");
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isEditing = !!editingProfileId;

  useEffect(() => {
    useGroupStore.getState().loadGroups();
    useProxyStore.getState().loadProxies();
  }, []);

  useEffect(() => {
    if (editingProfileId) {
      getProfile(editingProfileId).then((profile) => {
        const mapped = mapProfileToForm(profile);
        setForm(mapped.form);
        setCookieText(mapped.cookieText);
        originalCookieTextRef.current = mapped.cookieText;
        setStoredUnmaskedRenderer(mapped.storedUnmaskedRenderer);
      });
    }
  }, [editingProfileId]);

  useEffect(() => {
    if (!editingProfileId) {
      fetchSetupStatus()
        .then((res) => {
          if (res.defaults) {
            setForm((prev) => ({
              ...prev,
              resource_saving_mode: (res.defaults?.resourceSavingMode || prev.resource_saving_mode) as any,
              rendering_strategy: (res.defaults?.renderingStrategy || prev.rendering_strategy) as any,
            }));
          }
        })
        .catch(() => { });
    }
  }, [editingProfileId]);

  useEffect(() => {
    const profileLabel = isEditing
      ? form.name
        ? `${t("editor.breadcrumbs.detailPrefix", "Detail: ")}${form.name}`
        : `${t("editor.breadcrumbs.detailShortPrefix", "Detail #")}${editingProfileId?.substring(0, 5)}...`
      : t("editor.breadcrumbs.newProfile", "Create new profile");
    setBreadcrumbs([{ label: t("common.home", "Home"), path: "/" }, { label: t("sidebar.items.Profiles", "Profiles"), path: "/" }, { label: profileLabel }]);
    return () => setBreadcrumbs([]);
  }, [isEditing, form.name, editingProfileId, setBreadcrumbs]);

  useEffect(() => {
    const platform = osToPlatform(form.os || "windows");
    const offlineList = OFFLINE_WEBGL_OPTIONS[platform] || OFFLINE_WEBGL_OPTIONS.windows;

    setWebglStatus("loading");
    setWebglError(null);

    const { isLoggedIn: isUserLoggedIn, tier } = registry.getAuthState();
    const hasPaidTier = tier && tier !== "free";

    setWebglOptions({
      options: offlineList,
      tier: (tier as any) || "free",
      lockedCount: hasPaidTier ? 0 : 3,
      totalCount: hasPaidTier ? offlineList.length : offlineList.length + 3,
    });

    let initialGpu: WebglOption | null = null;
    if (storedUnmaskedRenderer) {
      initialGpu = offlineList.find((o) => o.unmaskedRenderer === storedUnmaskedRenderer) || null;
      if (!initialGpu) {
        const matchLabel = storedUnmaskedRenderer.match(/ANGLE \((.+)\)/);
        const label = matchLabel ? matchLabel[1] : storedUnmaskedRenderer;
        initialGpu = {
          vendor: "WebKit",
          renderer: "WebKit WebGL",
          unmaskedVendor: "",
          unmaskedRenderer: storedUnmaskedRenderer,
          label,
        };
      }
    }
    setSelectedGpu(initialGpu ?? offlineList[0] ?? null);

    if (!hasPaidTier) {
      setWebglStatus("success");
      return;
    }

    request<WebglOptionsResponse>(`/profiles/webgl-options?platform=${platform}`)
      .then((resp: WebglOptionsResponse) => {
        setWebglOptions(resp);
        setWebglStatus("success");
        setWebglError(null);

        let initialGpu: WebglOption | null = null;
        if (storedUnmaskedRenderer) {
          initialGpu = resp.options.find((o) => o.unmaskedRenderer === storedUnmaskedRenderer) || null;
          if (!initialGpu) {
            const matchLabel = storedUnmaskedRenderer.match(/ANGLE \((.+)\)/);
            const label = matchLabel ? matchLabel[1] : storedUnmaskedRenderer;
            initialGpu = {
              vendor: "WebKit",
              renderer: "WebKit WebGL",
              unmaskedVendor: "",
              unmaskedRenderer: storedUnmaskedRenderer,
              label,
            };
          }
        }
        setSelectedGpu(initialGpu ?? resp.options[0] ?? null);

        if (resp.tier && resp.tier !== "free" && resp.totalCount > resp.options.length) {
          request<WebglOptionsResponse>(`/profiles/webgl-options?platform=${platform}&all=true`)
            .then((allResp: WebglOptionsResponse) => {
              setWebglOptions(allResp);
              if (storedUnmaskedRenderer) {
                const match = allResp.options.find((o) => o.unmaskedRenderer === storedUnmaskedRenderer);
                if (match) setSelectedGpu(match);
              }
            })
            .catch((err) => console.error("Failed to load all WebGL options", err));
        }
      })
      .catch((err) => {
        console.error("Failed to fetch WebGL options from worker:", err);
        setWebglStatus("error");
        setWebglError(err instanceof Error ? err.message : String(err));
      });
  }, [form.os, storedUnmaskedRenderer]);

  const updateField = <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleOSChange = (newOs: string) => {
    setForm((prev) => {
      const next = { ...prev, os: newOs };
      const hw = getDefaultHardware(newOs);
      next.hardware_concurrency = hw.concurrency;
      next.device_memory = hw.memory;
      next.user_agent = generateUA(newOs, prev.ua_version || UA_VERSIONS[0] || "149");
      return next;
    });
  };

  const handleCheckProxy = async () => {
    if (!form.proxy_host || !form.proxy_port) return;
    setIsCheckingProxy(true);
    setProxyCheck(null);
    try {
      const result = await checkProxy({
        type: form.proxy_type,
        host: form.proxy_host,
        port: form.proxy_port,
        username: form.proxy_username,
        password: form.proxy_password,
      });
      setProxyCheck(result);
      if (result.ok && form.fingerprint_options) {
        const fpOptions = { ...form.fingerprint_options };
        setForm((prev) => ({ ...prev, fingerprint_options: fpOptions }));
      }
    } catch {
      setProxyCheck({ ok: false, error: t("editor.proxy.cannotConnect", "Cannot connect") });
    } finally {
      setIsCheckingProxy(false);
    }
  };

  const handleClearProxy = (e: React.MouseEvent) => {
    e.preventDefault();
    updateField("proxy_type", "http");
    updateField("proxy_host", "");
    updateField("proxy_port", undefined);
    updateField("proxy_username", "");
    updateField("proxy_password", "");
    updateField("proxy_reset_url", "");
    setProxyCheck(null);
  };

  const handleProxyPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const parsed = parseProxyPaste(e.clipboardData.getData("text"), form.proxy_type || "http");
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
      const payload = buildProfilePayload({ form, cookieText, proxyCheck, selectedGpu });
      if (isEditing && editingProfileId) {
        await updateProfile(editingProfileId, payload);
      } else {
        await createProfile(payload);
      }

      if (form.proxy_host && form.proxy_port) {
        addProxies([
          {
            name: `${t("editor.proxy.autoSavedPrefix", "[Profile]")} ${form.name}`,
            type: form.proxy_type || "http",
            host: form.proxy_host,
            port: Number(form.proxy_port),
            username: form.proxy_username || "",
            password: form.proxy_password || "",
          },
        ]).catch((err) => console.error(`${t("editor.proxy.saveError", "Error saving proxy in background:")}`, err));
      }

      await loadProfiles();
      navigate("/");
    } catch (err: any) {
      console.error("Save failed:", err);
      const errorCode = err?.data?.error?.code || err?.data?.code || err?.code;
      if (errorCode === "ERR_0X20_21" || errorCode === "ERR_0X20_27") {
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
      ...buildRandomizedProfileIdentity(prev.os || "windows"),
    }));
    const opts = webglOptions?.options ?? [];
    if (opts.length > 0) {
      setSelectedGpu(opts[Math.floor(Math.random() * opts.length)]);
    }
  };

  const handleTabClick = (tabId: TabType) => {
    setActiveTab(tabId);
    isManualScrolling.current = true;
    if (scrollTimeout.current) clearTimeout(scrollTimeout.current);
    scrollTimeout.current = setTimeout(() => {
      isManualScrolling.current = false;
    }, 800);
    const el = document.getElementById(`section-${tabId}`);
    const container = scrollContainerRef.current;
    if (el && container) {
      container.scrollTo({ top: el.offsetTop - 32, behavior: "smooth" });
    }
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (isManualScrolling.current) return;
    const container = e.currentTarget;
    const scrollPosition = container.scrollTop + container.clientHeight / 3;
    const sections: TabType[] = ["general", "proxy", "platform", "fingerprint", "cookie", "extensions", "advanced"];
    let currentSection = sections[0];
    const isBottom = Math.abs(container.scrollHeight - container.clientHeight - container.scrollTop) < 2;
    for (let i = sections.length - 1; i >= 0; i--) {
      const el = document.getElementById(`section-${sections[i]}`);
      if (el && (isBottom || scrollPosition >= el.offsetTop)) {
        currentSection = sections[i];
        break;
      }
    }
    if (activeTab !== currentSection) setActiveTab(currentSection);
  };

  return (
    <>
      <div className="flex h-full flex-col pt-4">
        <div className="border-border/50 mx-2 mb-2 flex flex-1 flex-col overflow-hidden rounded-xl border bg-white/80 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-md md:mx-6 md:mb-6 dark:bg-slate-800/80">
          <div className="border-border/50 bg-background/40 no-scrollbar flex items-end overflow-x-auto border-b px-2 pt-2 whitespace-nowrap">
            <div className="flex items-center space-x-4 pb-2 md:space-x-6">
              <TabButton active={activeTab === "general"} onClick={() => handleTabClick("general")}>
                <span className="flex items-center gap-1.5">
                  <Settings className="h-3.5 w-3.5" />
                  {t("editor.tabs.general")}
                </span>
              </TabButton>
              <TabButton active={activeTab === "proxy"} onClick={() => handleTabClick("proxy")}>
                <span className="flex items-center gap-1.5">
                  <Globe className="h-3.5 w-3.5" />
                  {t("editor.tabs.proxy", "Proxy")}
                </span>
              </TabButton>
              <TabButton active={activeTab === "fingerprint"} onClick={() => handleTabClick("fingerprint")}>
                <span className="flex items-center gap-1.5">
                  <Fingerprint className="h-3.5 w-3.5" />
                  {t("editor.tabs.fingerprint")}
                </span>
              </TabButton>
              {isEditing && (
                <TabButton active={activeTab === "extensions"} onClick={() => handleTabClick("extensions")}>
                  <span className="flex items-center gap-1.5">
                    <Puzzle className="h-3.5 w-3.5" />
                    {t("editor.tabs.extensions")}
                  </span>
                </TabButton>
              )}
              <TabButton active={activeTab === "cookie"} onClick={() => handleTabClick("cookie")}>
                <span className="flex items-center gap-1.5">
                  <Cookie className="h-3.5 w-3.5" />
                  {t("editor.tabs.cookie", "Cookie")}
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
              <TabButton active={activeTab === "advanced"} onClick={() => handleTabClick("advanced")}>
                <span className="flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5" />
                  {t("editor.tabs.advanced")}
                </span>
              </TabButton>
            </div>
          </div>

          <div className="flex flex-1 overflow-hidden">
            <div className="custom-scrollbar relative flex-1 overflow-y-auto scroll-smooth bg-white/40 p-2 sm:p-4 md:p-8 dark:bg-slate-900/40" ref={scrollContainerRef} onScroll={handleScroll}>
              <GeneralSection form={form} groups={groups} updateField={updateField} handleOSChange={handleOSChange} />

              <ProxySection
                form={form}
                proxyTab={proxyTab}
                setProxyTab={setProxyTab}
                proxies={proxies}
                proxyCheck={proxyCheck}
                isCheckingProxy={isCheckingProxy}
                updateField={updateField}
                handleCheckProxy={handleCheckProxy}
                handleClearProxy={handleClearProxy}
                handleProxyPaste={handleProxyPaste}
              />

              <FingerprintSection
                form={form}
                setForm={setForm}
                proxyCheck={proxyCheck}
                webglOptions={webglOptions}
                selectedGpu={selectedGpu}
                setSelectedGpu={setSelectedGpu}
                webglStatus={webglStatus}
                webglError={webglError}
              />

              {isEditing && editingProfileId && (
                <div id="section-extensions" className="space-y-4 py-8 sm:space-y-6 md:space-y-8">
                  <SectionDivider label={t("editor.tabs.extensions", "Extensions")} />
                  <FormRow label={t("editor.extensions.title", "Chrome Extensions")}>
                    <div className="w-full">
                      <ExtensionsPicker profileId={editingProfileId} />
                    </div>
                  </FormRow>
                </div>
              )}

              <CookieSection
                cookieText={cookieText}
                setCookieText={setCookieText}
                cookieValidationError={cookieValidationError}
                setCookieValidationError={setCookieValidationError}
                isEditing={isEditing}
                originalCookieText={originalCookieTextRef.current}
                selectedCopyDomain={selectedCopyDomain}
                setSelectedCopyDomain={setSelectedCopyDomain}
                copiedDomain={copiedDomain}
                setCopiedDomain={setCopiedDomain}
                t={t}
                profileId={editingProfileId}
              />

              <AdvancedSection form={form} updateField={updateField} />
            </div>

            <OverviewPanel form={form} cookieText={cookieText} isEditing={isEditing} handleNewFingerprint={handleNewFingerprint} selectedGpu={selectedGpu} />
          </div>

          <div className="border-border/50 bg-background/60 flex items-center justify-end gap-4 border-t p-4 px-4 md:px-8">
            <Button
              className="bg-primary hover:bg-primary/90 text-primary-foreground w-32 px-8 font-medium shadow-md transition-all hover:shadow-lg"
              onClick={handleSave}
              disabled={isSaving || !form.name.trim()}
            >
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : isEditing ? t("editor.actions.save") : t("editor.actions.create")}
            </Button>
            <Button variant="ghost" className="px-6 font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200" onClick={() => navigate("/")}>
              {t("editor.actions.cancel")}
            </Button>
          </div>
        </div>
      </div>
      <ProfileLimitDialog open={showLimitDialog} limitType="create" onClose={() => setShowLimitDialog(false)} />
    </>
  );
}
