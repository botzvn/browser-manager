import * as React from "react";

import { Loader2, Shield } from "lucide-react";
import { useTranslation } from "react-i18next";

import { request } from "@/lib/request";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";

import { checkProxy } from "../api";
import { useProxyStore } from "../../proxy/store";
import { ProxySection } from "./sections/ProxySection";
import { UserAgentField } from "./sections/GeneralSection";
import { FingerprintSection } from "./sections/FingerprintSection";
import { buildProfilePayload, mapProfileToForm, parseProxyPaste } from "../helpers";

import type { RuntimeIdentityOverride } from "../runtime.api";
import type { ProfileData, ProfileForm, ProxyCheckResult, WebglOption, WebglOptionsResponse } from "../types";

type IdentityTab = "user-agent" | "fingerprint" | "proxy";
type InteractionMode = "automation" | "interactive";


function platformFor(os: string) {
  if (os === "mac" || os === "mac_apple_silicon") return "macos";
  if (os === "linux" || os === "android") return os;
  return "windows";
}


function currentGpu(profile: ProfileData): WebglOption | null {
  const webgl = (profile.fingerprint as any)?.webgl;
  const renderer = webgl?.unmaskedRenderer || webgl?.renderer;
  if (!renderer) return null;

  return {
    vendor: webgl?.vendor || "WebKit",
    renderer: webgl?.renderer || "WebKit WebGL",
    unmaskedVendor: webgl?.unmaskedVendor || "",
    unmaskedRenderer: renderer,
    label: renderer,
  };
}

interface Props {
  open: boolean;
  profile: ProfileData | null;
  mode: "create" | "rotate";
  onClose: () => void;
  onSave: (config: { override?: RuntimeIdentityOverride; interactionMode: InteractionMode }) => Promise<void>;
}


/**
 * Session-level identity editor. It deliberately reuses the profile fingerprint
 * and proxy controls, while omitting process-bound browser/extension settings.
 */
export function SessionIdentityDialog({ mode, onClose, onSave, open, profile }: Props) {
  const { t } = useTranslation("profiles");
  const { proxies } = useProxyStore();
  const [interactionMode, setInteractionMode] = React.useState<InteractionMode>("automation");
  const [form, setForm] = React.useState<ProfileForm | null>(null);
  const [initialForm, setInitialForm] = React.useState<ProfileForm | null>(null);
  const [proxyTab, setProxyTab] = React.useState("Custom");
  const [proxyCheck, setProxyCheck] = React.useState<ProxyCheckResult | null>(null);
  const [isCheckingProxy, setIsCheckingProxy] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [selectedGpu, setSelectedGpu] = React.useState<WebglOption | null>(null);
  const [webglOptions, setWebglOptions] = React.useState<WebglOptionsResponse | null>(null);
  const [webglStatus, setWebglStatus] = React.useState<"loading" | "success" | "error">("loading");
  const [webglError, setWebglError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !profile) return;
    const mapped = mapProfileToForm(profile);
    const gpu = currentGpu(profile);
    setForm(mapped.form);
    setInitialForm(mapped.form);
    setSelectedGpu(gpu);
    setInteractionMode("automation");
    setProxyCheck(null);
    useProxyStore.getState().loadProxies();

    setWebglStatus("loading");

    request<WebglOptionsResponse>(`/profiles/webgl-options?platform=${platformFor(profile.os)}&all=true`)
      .then((result) => {
        setWebglOptions(result);
        setSelectedGpu((current) => result.options.find((option) => option.unmaskedRenderer === current?.unmaskedRenderer) || current || result.options[0] || null);
        setWebglStatus("success");
        setWebglError(null);
      })
      .catch((error) => {
        setWebglOptions(gpu ? { options: [gpu], tier: "fallback", totalCount: 1 } : { options: [], tier: "fallback", totalCount: 0 });
        setWebglStatus("error");
        setWebglError(error instanceof Error ? error.message : String(error));
      });
  }, [open, profile?.id]);

  const updateField = <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => {
    setForm((previous) => (previous ? { ...previous, [key]: value } : previous));
  };

  async function handleCheckProxy() {
    if (!form?.proxy_host || !form.proxy_port) return;
    setIsCheckingProxy(true);
    setProxyCheck(null);
    try {
      setProxyCheck(
        await checkProxy({
          type: form.proxy_type,
          host: form.proxy_host,
          port: form.proxy_port,
          username: form.proxy_username,
          password: form.proxy_password,
        }),
      );
    } catch {
      setProxyCheck({ ok: false, error: "Không thể kết nối proxy" });
    } finally {
      setIsCheckingProxy(false);
    }
  }

  function handleClearProxy(event: React.MouseEvent) {
    event.preventDefault();
    if (!form) return;
    setForm({ ...form, proxy_type: "http", proxy_host: "", proxy_port: undefined, proxy_username: "", proxy_password: "" });
    setProxyCheck(null);
  }

  function handleProxyPaste(event: React.ClipboardEvent<HTMLInputElement>) {
    if (!form) return;
    const parsed = parseProxyPaste(event.clipboardData.getData("text"), form.proxy_type || "http");
    if (!parsed) return;
    event.preventDefault();

    setForm({
      ...form,
      proxy_host: parsed.host,
      proxy_port: parsed.port || form.proxy_port,
      proxy_username: parsed.username || form.proxy_username,
      proxy_password: parsed.password || form.proxy_password,
      proxy_type: parsed.proxy_type || form.proxy_type,
    });
  }

  async function handleSave() {
    if (!form) return;
    setIsSaving(true);
    try {
      const isModified = JSON.stringify(form) !== JSON.stringify(initialForm);
      if (!isModified) {
        await onSave({ interactionMode });
      } else {
        const payload = buildProfilePayload({ form, proxyCheck, selectedGpu });
        const proxy =
          form.proxy_host && form.proxy_port
            ? {
                type: form.proxy_type || "http",
                host: form.proxy_host,
                port: Number(form.proxy_port),
                username: form.proxy_username || "",
                password: form.proxy_password || "",
              }
            : undefined;

        const fingerprint = {
          ...(payload.fingerprint || {}),
          navigator: { ...((payload.fingerprint as any)?.navigator || {}), userAgent: form.user_agent },
        };

        await onSave({ override: { fingerprint, ...(proxy ? { proxy } : {}) }, interactionMode });
      }
      onClose();
    } finally {
      setIsSaving(false);
    }
  }

  if (!profile || !form) return null;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent className="flex h-[min(820px,90vh)] max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl" showCloseButton={false}>
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-800 dark:text-slate-100">
              <Shield className="h-4 w-4 text-emerald-500" /> {t("session.identityTitle", "Session identity")}
            </h2>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {t("session.close", "Đóng")}
          </Button>
        </header>

        {/* Tạm ẩn tuỳ chọn Interactive theo yêu cầu */}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-6">
          {/* Section 1: User-Agent */}
          <div className="space-y-4 py-4">
            <div className="px-1">
              <UserAgentField form={form} updateField={updateField} />
            </div>
          </div>

          {/* Section 2: Fingerprint */}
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

          {/* Section 3: Proxy */}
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
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-700">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isSaving}>
            {t("session.cancel", "Hủy")}
          </Button>
          <Button type="button" onClick={handleSave} disabled={isSaving}>
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {mode === "rotate" ? t("session.rotateSessionBtn", "Rotate session") : t("session.createSessionBtn", "Tạo session")}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
