import { useTranslation } from "react-i18next";
import { CheckCircle, Copy, Loader2, Trash2, XCircle } from "lucide-react";

import { copyToClipboard } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { ProfileForm, ProxyCheckResult } from "../../types";
import { FormRow, SectionDivider, SegmentedControl } from "../FormLayoutUtils";

interface StoredProxy {
  id: string;
  type: string;
  host: string;
  port: number;
  username?: string;
  password?: string;
  name?: string;
}

export interface ProxySectionProps {
  form: ProfileForm;
  proxyTab: string;
  setProxyTab: (tab: string) => void;
  proxies: StoredProxy[];
  proxyCheck: ProxyCheckResult | null;
  isCheckingProxy: boolean;
  updateField: <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => void;
  handleCheckProxy: () => void;
  handleClearProxy: (e: React.MouseEvent) => void;
  handleProxyPaste: (e: React.ClipboardEvent<HTMLInputElement>) => void;
}

export function ProxySection({ form, proxyTab, setProxyTab, proxies, proxyCheck, isCheckingProxy, updateField, handleCheckProxy, handleClearProxy, handleProxyPaste }: ProxySectionProps) {
  const { t } = useTranslation("profiles");

  return (
    <div id="section-proxy" className="space-y-4 py-8 sm:space-y-6 md:space-y-8">
      <SectionDivider label={t("editor.tabs.proxy", "Proxy")} />
      <FormRow label={t("editor.proxy.proxyType")}>
        <SegmentedControl
          options={[
            { value: "Custom", label: t("editor.fingerprint.custom", "Custom") },
            { value: "Proxy đã lưu", label: t("editor.proxy.savedProxy", "Saved Proxy") },
          ]}
          active={proxyTab}
          onChange={setProxyTab}
        />
      </FormRow>

      {proxyTab === "Proxy đã lưu" && (
        <FormRow label={t("editor.proxy.proxyStorage")}>
          <Select
            value={proxies.find((p) => p.host === form.proxy_host && p.port === form.proxy_port)?.id || undefined}
            onValueChange={(val) => {
              const found = proxies.find((p) => p.id === val);
              if (found) {
                updateField("proxy_type", found.type);
                updateField("proxy_host", found.host);
                updateField("proxy_port", found.port);
                updateField("proxy_username", found.username || "");
                updateField("proxy_password", found.password || "");
              }
            }}
          >
            <SelectTrigger size="lg" className="h-10 w-full px-4 transition-all outline-none">
              <SelectValue placeholder={t("editor.proxy.selectProxy")}>
                {(() => {
                  const p = proxies.find((p) => p.host === form.proxy_host && p.port === form.proxy_port);
                  return p ? `${p.host}:${p.port} ${p.name ? `— ${p.name}` : ""} [${p.type.toUpperCase()}]` : undefined;
                })()}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {proxies.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.host}:{p.port} {p.name ? `— ${p.name}` : ""} [{p.type.toUpperCase()}]
                </SelectItem>
              ))}
              {proxies.length === 0 && <div className="p-2 text-center text-sm text-slate-400">{t("editor.proxy.noProxies")}</div>}
            </SelectContent>
          </Select>
        </FormRow>
      )}

      <FormRow label={t("editor.proxy.protocol")}>
        <Select value={form.proxy_type || "http"} onValueChange={(val) => updateField("proxy_type", val || "http")}>
          <SelectTrigger size="lg" className="h-10 w-full px-4 uppercase transition-all outline-none">
            <SelectValue placeholder={t("editor.proxy.selectProtocol")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="http">HTTP</SelectItem>
            <SelectItem value="socks5">SOCKS5</SelectItem>
            <SelectItem value="https">HTTPS</SelectItem>
          </SelectContent>
        </Select>
      </FormRow>

      <FormRow label="Host:Port">
        <div className="shadow-border focus-within:shadow-border-focus flex h-9 w-full items-center overflow-hidden rounded-lg bg-white px-3 text-sm transition-shadow dark:bg-slate-800">
          <input
            type="text"
            value={form.proxy_host || ""}
            onChange={(e) => updateField("proxy_host", e.target.value)}
            onPaste={handleProxyPaste}
            placeholder={t("editor.proxy.hostPlaceholder", "Host")}
            className="h-full w-full min-w-0 flex-1 border-0 bg-transparent px-0 shadow-none outline-none focus:outline-none focus-visible:ring-0 focus-visible:outline-none"
          />
          <span className="px-2 text-slate-400">:</span>
          <input
            type="text"
            value={form.proxy_port || ""}
            onChange={(e) => updateField("proxy_port", parseInt(e.target.value) || undefined)}
            placeholder={t("editor.proxy.portPlaceholder", "Port")}
            className="h-full w-16 min-w-0 border-0 bg-transparent px-0 shadow-none outline-none focus:outline-none focus-visible:ring-0 focus-visible:outline-none"
          />
        </div>
      </FormRow>

      <FormRow label={t("editor.proxy.auth", "Auth")}>
        <div className="space-y-2">
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
            <div className="grid min-w-[200px] flex-1 grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-4">
              <Input
                autoComplete="new-password"
                value={form.proxy_username || ""}
                onChange={(e) => updateField("proxy_username", e.target.value)}
                placeholder={t("editor.proxy.proxyUsername", "Proxy Username")}
                className="h-9 w-full"
              />
              <Input
                type="password"
                autoComplete="new-password"
                value={form.proxy_password || ""}
                onChange={(e) => updateField("proxy_password", e.target.value)}
                placeholder={t("editor.proxy.proxyPassword", "Proxy Password")}
                className="h-9 w-full"
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                className="shadow-border h-9 shrink-0 border-0 text-slate-700 dark:text-slate-300"
                onClick={handleCheckProxy}
                disabled={isCheckingProxy || !form.proxy_host || !form.proxy_port}
              >
                {isCheckingProxy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("editor.proxy.check")}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                type="button"
                className="text-primary hover:bg-primary/10 h-9 w-9 shrink-0 rounded-lg border-0 shadow-none"
                title="Copy Proxy"
                onClick={() => {
                  const portPart = form.proxy_port ? `:${form.proxy_port}` : "";
                  const authPart = form.proxy_username ? `${form.proxy_username}:${form.proxy_password}@` : "";
                  copyToClipboard(`${form.proxy_type || "http"}://${authPart}${form.proxy_host || ""}${portPart}`);
                }}
              >
                <Copy className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                type="button"
                className="h-9 w-9 shrink-0 rounded-lg border-0 text-red-500 shadow-none hover:bg-red-50 disabled:bg-transparent dark:hover:bg-red-950/30"
                onClick={handleClearProxy}
                disabled={!form.proxy_host}
                title={t("editor.proxy.clearProxy")}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
          {proxyCheck && (
            <div className={`flex items-center gap-2 px-1 text-sm ${proxyCheck.ok ? "text-green-600" : "text-red-500"}`}>
              {proxyCheck.ok ? (
                <>
                  <CheckCircle className="h-4 w-4 shrink-0" />
                  <span>
                    {proxyCheck.ip} — {proxyCheck.city}, {proxyCheck.country} ({proxyCheck.org})
                  </span>
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4 shrink-0" />
                  <span>{proxyCheck.error || t("editor.proxy.connectionError")}</span>
                </>
              )}
            </div>
          )}
        </div>
      </FormRow>

      {/* <FormRow label={t('editor.proxy.resetUrl', 'Reset URL')}>
        <div className="relative w-full">
          <Input value={form.proxy_reset_url || ''} onChange={(e) => updateField('proxy_reset_url', e.target.value)} placeholder={t('editor.proxy.resetUrlPlaceholder')} className="pr-10" />
          <Button variant="ghost" size="icon" className="absolute right-1 top-1/2 -translate-y-1/2 h-8 w-8 text-primary hover:bg-primary/10">
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
      </FormRow> */}
    </div>
  );
}
