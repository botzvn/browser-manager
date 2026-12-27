import { useEffect, useState } from "react";

import { useTranslation } from "react-i18next";
import { Edit2, Globe, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResponsiveActionButton } from "@/components/ui/responsive-action";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { cn } from "../../lib/utils";
import { useProxyStore } from "./store";
import { Button } from "../../components/ui/button";
import { useUIStore } from "../../store/useUIStore";
import { PageCard, PageContent, PageLayout, PageToolbar } from "../../components/layout/PageLayout";

import type { ProxyData } from "@/lib/api";


export function ProxyPage() {
  const { t } = useTranslation("proxy");

  const setPageTitle = useUIStore((s) => s.setPageTitle);

  const { proxies, loadProxies, addProxies, editProxy, removeProxy, checkAll, isChecking } = useProxyStore();

  const [importText, setImportText] = useState("");

  const [importType, setImportType] = useState("HTTP");

  const [showImport, setShowImport] = useState(false);

  const [editHost, setEditHost] = useState("");

  const [editPort, setEditPort] = useState(8080);

  const [editType, setEditType] = useState("HTTP");

  const [editPassword, setEditPassword] = useState("");

  const [editUsername, setEditUsername] = useState("");

  const [editingProxy, setEditingProxy] = useState<ProxyData | null>(null);

  const handleOpenEdit = (proxy: ProxyData) => {
    setEditingProxy(proxy);
    setEditType(proxy.type);
    setEditHost(proxy.host);
    setEditPort(proxy.port);
    setEditUsername(proxy.username || "");
    setEditPassword(proxy.password || "");
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProxy || !editHost.trim() || !editPort) return;
    try {
      await editProxy(editingProxy.id, {
        host: editHost.trim(),
        password: editPassword.trim(),
        port: Number(editPort),
        type: editType,
        username: editUsername.trim(),
      });
      setEditingProxy(null);
    } catch (error) {
      console.error(error);
    }
  };

  const handleImport = async () => {
    if (!importText.trim()) return;

    const lines = importText.split("\n").filter((l) => l.trim().length > 0);

    const parsed = lines
      .map((line) => {
        const parts = line.split(":");
        return {
          host: parts[0]?.trim() || "",
          password: parts[3]?.trim() || "",
          port: parseInt(parts[1]?.trim() || "0", 10),
          status: "ACTIVE" as const,
          type: importType,
          username: parts[2]?.trim() || "",
        };
      })
      .filter((p) => p.host && p.port);

    if (parsed.length > 0) {
      await addProxies(parsed);
    }
    setImportText("");
    setShowImport(false);
  };

  useEffect(() => {
    loadProxies();
    setPageTitle(t("title", "Proxy Manager"));
    return () => setPageTitle("");
  }, [loadProxies, setPageTitle, t]);

  return (
    <PageLayout>
      <PageToolbar>
        <div className="text-sm font-medium text-slate-500">
          {t("description", {
            count: proxies.length,
            defaultValue: `Manage ${proxies.length} proxies for your profiles`,
          })}
        </div>
        <div className="relative flex items-center gap-1.5">
          <ResponsiveActionButton
            className="h-8 cursor-pointer rounded-lg border-0 bg-transparent px-3 text-xs font-medium text-slate-600 shadow-none hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 disabled:pointer-events-none dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            collapseAt="sm"
            disabled={isChecking || proxies.length === 0}
            icon={<RefreshCw className={cn("size-3.5", isChecking && "animate-spin")} />}
            label={t("proxy.checkAll", "Check All")}
            onClick={() => checkAll()}
            variant="ghost"
          />

          <ResponsiveActionButton
            className="h-8 shrink-0 cursor-pointer rounded-lg border-0 px-3.5 text-xs font-medium text-white"
            collapseAt="sm"
            icon={<Plus className="size-4" />}
            label={t("proxy.import", "Quick Import")}
            onClick={() => setShowImport(!showImport)}
          />

          {showImport && (
            <div className="shadow-border absolute top-full right-0 z-50 mt-2 w-80 rounded-2xl border-0 bg-white p-4 shadow-2xl dark:bg-slate-900">
              <h3 className="mb-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">{t("proxy.importTitle", "Bulk Import Proxies")}</h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">{t("proxy.importFormat", "Format: IP:PORT:USER:PASS (one per line)")}</p>

              <div className="mb-3 flex rounded-lg bg-slate-100/80 p-0.5 dark:bg-slate-800/80">
                <button
                  className={cn(
                    "h-7 flex-1 cursor-pointer rounded-md text-xs font-medium transition-all",
                    importType === "HTTP"
                      ? "bg-white font-semibold text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-100"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  )}
                  onClick={() => setImportType("HTTP")}
                  type="button"
                >
                  HTTP
                </button>
                <button
                  className={cn(
                    "h-7 flex-1 cursor-pointer rounded-md text-xs font-medium transition-all",
                    importType === "SOCKS5"
                      ? "bg-white font-semibold text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-100"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  )}
                  onClick={() => setImportType("SOCKS5")}
                  type="button"
                >
                  SOCKS5
                </button>
              </div>

              <textarea
                className="custom-scrollbar mb-3 h-32 w-full rounded-xl border-0 bg-slate-100/80 p-3 text-xs text-slate-700 placeholder:text-slate-400 shadow-none focus-visible:bg-slate-200/60 focus:outline-none dark:bg-slate-800/70 dark:text-slate-200 dark:placeholder:text-slate-500 dark:focus-visible:bg-slate-800"
                onChange={(e) => setImportText(e.target.value)}
                placeholder="192.168.1.1:8080:user:pass"
                value={importText}
              />
              <div className="flex justify-end gap-2">
                <Button
                  className="h-8 cursor-pointer rounded-lg border-0 bg-transparent px-3 text-xs text-slate-600 shadow-none hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  onClick={() => setShowImport(false)}
                  size="sm"
                  variant="ghost"
                >
                  {t("cancel", "Cancel")}
                </Button>
                <Button className="h-8 cursor-pointer rounded-lg border-0 px-3.5 text-xs font-medium text-white" onClick={handleImport} size="sm">
                  {t("save", "Save")}
                </Button>
              </div>
            </div>
          )}
        </div>
      </PageToolbar>

      <PageContent>
        {proxies.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white/50 px-8 py-20 text-center backdrop-blur-md dark:border-slate-700 dark:bg-slate-800/50">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-700">
              <ShieldCheck className="h-8 w-8 text-slate-400" />
            </div>
            <h3 className="mb-1 text-base font-semibold text-slate-700 dark:text-slate-300">{t("proxy.noProxiesTitle", "No Proxies Found")}</h3>
            <p className="mb-5 max-w-xs text-sm text-slate-500 dark:text-slate-400">{t("proxy.noProxiesDesc", "Add your HTTP or SOCKS5 proxies to securely isolate profile footprints.")}</p>
            <Button
              className="shadow-border hover:shadow-border-hover h-8 cursor-pointer gap-1.5 rounded-lg border-0 bg-white px-3.5 text-xs font-medium text-slate-700 transition-all hover:bg-slate-50 active:scale-[0.98] dark:bg-slate-800 dark:text-slate-300"
              onClick={() => setShowImport(true)}
              variant="outline"
            >
              <Plus className="size-4" />
              {t("proxy.import", "Quick Import")}
            </Button>
          </div>
        ) : (
          <PageCard>
            <div className="min-h-[300px] overflow-x-auto">
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="border-b border-slate-200/60 bg-slate-50/70 text-xs font-semibold tracking-wider text-slate-500 uppercase dark:border-slate-700 dark:bg-slate-900/50">
                  <tr>
                    <th className="px-5 py-3.5 first:pl-6 last:pr-6">{t("proxy.protocol", "Protocol")}</th>
                    <th className="px-5 py-3.5 first:pl-6 last:pr-6">Host:Port</th>
                    <th className="px-5 py-3.5 first:pl-6 last:pr-6">{t("proxy.auth", "Auth")}</th>
                    <th className="px-5 py-3.5 first:pl-6 last:pr-6">{t("proxy.geo", "GEO")}</th>
                    <th className="px-5 py-3.5 first:pl-6 last:pr-6">{t("proxy.status", "Status / Ping")}</th>
                    <th className="px-5 py-3.5 text-right first:pl-6 last:pr-6">{t("common.actions", "Actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100/80 dark:divide-slate-700/30">
                  {proxies.map((p) => (
                    <tr className="transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-700/30" key={p.id}>
                      <td className="border-b border-slate-100/80 px-5 py-3.5 first:pl-6 last:pr-6 dark:border-slate-700/30">
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider",
                            p.type.includes("SOCKS") ? "border-amber-200/60 bg-amber-100 text-amber-700" : "border-blue-200/60 bg-blue-100 text-blue-700",
                          )}
                        >
                          {p.type}
                        </span>
                      </td>
                      <td className="border-b border-slate-100/80 px-5 py-3.5 font-mono font-medium text-slate-700 first:pl-6 last:pr-6 dark:border-slate-700/30 dark:text-slate-300">
                        {p.host}:{p.port}
                      </td>
                      <td className="border-b border-slate-100/80 px-5 py-3.5 text-slate-500 first:pl-6 last:pr-6 dark:border-slate-700/30">
                        {p.username ? (
                          <span className="flex items-center gap-1.5 text-xs text-emerald-500">
                            <ShieldCheck className="h-3.5 w-3.5" /> {t("proxy.authenticated", "Yes")}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">{t("proxy.none", "None")}</span>
                        )}
                      </td>
                      <td className="border-b border-slate-100/80 px-5 py-3.5 first:pl-6 last:pr-6 dark:border-slate-700/30">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                          <Globe className="h-3.5 w-3.5 text-slate-400" />
                          {p.country_code ? p.country_code : "--"}
                        </div>
                      </td>
                      <td className="border-b border-slate-100/80 px-5 py-3.5 first:pl-6 last:pr-6 dark:border-slate-700/30">
                        <div className="flex items-center gap-2">
                          {p.latency === -1 ? (
                            <span className="flex items-center gap-1 text-xs font-medium text-sky-500">
                              <RefreshCw className="h-3 w-3 animate-spin" /> {t("proxy.checking", "Checking...")}
                            </span>
                          ) : p.status === "DEAD" ? (
                            <span className="flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-600">{t("proxy.dead", "DEAD")}</span>
                          ) : (
                            <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-600">
                              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                              {t("proxy.live", "LIVE")}
                              {p.latency && <span className="ml-1 font-normal text-slate-400">{p.latency}ms</span>}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="border-b border-slate-100/80 px-5 py-3.5 text-right first:pl-6 last:pr-6 dark:border-slate-700/30">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button className="h-8 w-8 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => handleOpenEdit(p)} size="icon" title={t("edit", "Edit")} variant="ghost">
                            <Edit2 className="h-4 w-4" />
                          </Button>
                          <Button
                            className="hover:text-destructive hover:bg-destructive/10 h-8 w-8 text-slate-400"
                            onClick={() => removeProxy(p.id)}
                            size="icon"
                            title={t("proxy.delete", "Delete Proxy")}
                            variant="ghost"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PageCard>
        )}
      </PageContent>

      {editingProxy && (
        <Dialog onOpenChange={(open) => !open && setEditingProxy(null)} open={!!editingProxy}>
          <DialogContent className="shadow-border rounded-2xl border-0 bg-white sm:max-w-[425px] dark:bg-slate-900">
            <DialogHeader>
              <DialogTitle>{t("editTitle", "Edit Proxy")}</DialogTitle>
            </DialogHeader>
            <form className="space-y-4 py-4" onSubmit={handleSaveEdit}>
              <div className="space-y-2">
                <Label htmlFor="edit-type">{t("protocol", "Protocol")}</Label>
                <Select onValueChange={(val) => setEditType(val || "HTTP")} value={editType}>
                  <SelectTrigger className="w-full" id="edit-type">
                    <SelectValue placeholder="Select protocol" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="HTTP">HTTP</SelectItem>
                    <SelectItem value="SOCKS5">SOCKS5</SelectItem>
                    <SelectItem value="SOCKS4">SOCKS4</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-[3fr_1fr] gap-3">
                <div className="space-y-2">
                  <Label htmlFor="edit-host">Host</Label>
                  <Input id="edit-host" onChange={(e) => setEditHost(e.target.value)} required value={editHost} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-port">Port</Label>
                  <Input id="edit-port" onChange={(e) => setEditPort(Number(e.target.value))} required type="number" value={editPort} />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-username">Username</Label>
                <Input id="edit-username" onChange={(e) => setEditUsername(e.target.value)} placeholder="Optional" value={editUsername} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-password">Password</Label>
                <Input id="edit-password" onChange={(e) => setEditPassword(e.target.value)} placeholder="Optional" type="password" value={editPassword} />
              </div>

              <DialogFooter className="pt-2">
                <Button
                  className="h-8 cursor-pointer rounded-lg border-0 bg-transparent px-3 text-xs text-slate-600 shadow-none hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  onClick={() => setEditingProxy(null)}
                  type="button"
                  variant="ghost"
                >
                  {t("cancel", "Cancel")}
                </Button>
                <Button className="h-8 cursor-pointer rounded-lg border-0 px-3.5 text-xs font-medium text-white" type="submit">
                  {t("save", "Save")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </PageLayout>
  );
}
