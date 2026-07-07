import { useEffect, useState } from "react";

import { useTranslation } from "react-i18next";
import { Edit2, Globe, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";

import type { ProxyData } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DialogTitle } from "@/components/ui/dialog";
import { SelectValue } from "@/components/ui/select";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/dialog";

import { cn } from "../../lib/utils";
import { useProxyStore } from "./store";
import { Button } from "../../components/ui/button";
import { useUIStore } from "../../store/useUIStore";
import { PageCard, PageContent, PageLayout, PageToolbar } from "../../components/layout/PageLayout";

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
        type: editType,
        host: editHost.trim(),
        port: Number(editPort),
        username: editUsername.trim(),
        password: editPassword.trim(),
      });
      setEditingProxy(null);
    } catch (error) {
      console.error(error);
    }
  };

  useEffect(() => {
    loadProxies();
    setPageTitle(t("title", "Proxy Manager"));
    return () => setPageTitle("");
  }, [loadProxies, setPageTitle, t]);

  const handleImport = async () => {
    if (!importText.trim()) return;

    const lines = importText.split("\n").filter((l) => l.trim().length > 0);
    const parsed = lines
      .map((line) => {
        const parts = line.split(":");
        return {
          type: importType,
          host: parts[0]?.trim() || "",
          port: parseInt(parts[1]?.trim() || "0", 10),
          username: parts[2]?.trim() || "",
          password: parts[3]?.trim() || "",
          status: "ACTIVE" as const,
        };
      })
      .filter((p) => p.host && p.port);

    if (parsed.length > 0) {
      await addProxies(parsed);
    }
    setImportText("");
    setShowImport(false);
  };

  return (
    <PageLayout>
      <PageToolbar>
        <div className="text-sm font-medium text-slate-500">
          {t("description", {
            count: proxies.length,
            defaultValue: `Manage ${proxies.length} proxies for your profiles`,
          })}
        </div>
        <div className="relative flex items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => checkAll()}
            disabled={isChecking || proxies.length === 0}
            className="shadow-border flex h-9 cursor-pointer items-center gap-1.5 border-0 px-3 text-slate-500"
          >
            <RefreshCw className={cn("h-4 w-4", isChecking && "animate-spin")} />
            {t("proxy.checkAll", "Check All")}
          </Button>

          <Button onClick={() => setShowImport(!showImport)} className="bg-primary shadow-border flex h-9 cursor-pointer items-center gap-2 border-0 px-4">
            <Plus className="h-4 w-4 text-white" />
            <span className="text-white">{t("proxy.import", "Quick Import")}</span>
          </Button>

          {showImport && (
            <div className="absolute top-full right-0 z-50 mt-2 w-80 rounded-xl border border-slate-100 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-800">
              <h3 className="mb-2 text-sm font-semibold">{t("proxy.importTitle", "Bulk Import Proxies")}</h3>
              <p className="mb-3 text-xs text-slate-500">{t("proxy.importFormat", "Format: IP:PORT:USER:PASS (one per line)")}</p>

              <div className="mb-3 flex gap-2">
                <Button variant={importType === "HTTP" ? "default" : "outline"} onClick={() => setImportType("HTTP")} className="h-8 flex-1 px-2 text-xs">
                  HTTP
                </Button>
                <Button variant={importType === "SOCKS5" ? "default" : "outline"} onClick={() => setImportType("SOCKS5")} className="h-8 flex-1 px-2 text-xs">
                  SOCKS5
                </Button>
              </div>

              <textarea
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="192.168.1.1:8080:user:pass"
                className="custom-scrollbar shadow-border focus:shadow-border-focus mb-3 h-32 w-full rounded-lg border border-transparent bg-slate-50 px-3 py-2 text-xs focus:outline-none dark:bg-slate-900"
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowImport(false)}
                  className="shadow-border border-0 bg-white/60 text-slate-600 transition-shadow dark:bg-slate-800/60 dark:text-slate-300"
                >
                  {t("cancel", "Cancel")}
                </Button>
                <Button size="sm" onClick={handleImport} className="bg-primary shadow-border border-0 text-white">
                  {t("save", "Save")}
                </Button>
              </div>
            </div>
          )}
        </div>
      </PageToolbar>

      <PageContent>
        {proxies.length === 0 ? (
          <PageCard>
            <div className="flex flex-col items-center justify-center px-8 py-16 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-700">
                <ShieldCheck className="h-8 w-8 text-slate-400" />
              </div>
              <h3 className="mb-1 text-base font-semibold text-slate-700 dark:text-slate-300">{t("proxy.noProxiesTitle", "No Proxies Found")}</h3>
              <p className="mb-5 max-w-xs text-sm text-slate-500 dark:text-slate-400">{t("proxy.noProxiesDesc", "Add your HTTP or SOCKS5 proxies to securely isolate profile footprints.")}</p>
              <Button variant="outline" onClick={() => setShowImport(true)} className="hover:border-primary/40 hover:bg-primary/5 border-slate-200 shadow-sm transition-all">
                <Plus className="mr-2 h-4 w-4" />
                {t("proxy.import", "Quick Import")}
              </Button>
            </div>
          </PageCard>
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
                    <tr key={p.id} className="transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-700/30">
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
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => handleOpenEdit(p)} title={t("edit", "Edit")}>
                            <Edit2 className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="hover:text-destructive hover:bg-destructive/10 h-8 w-8 text-slate-400"
                            onClick={() => removeProxy(p.id)}
                            title={t("proxy.delete", "Delete Proxy")}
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
        <Dialog open={!!editingProxy} onOpenChange={(open) => !open && setEditingProxy(null)}>
          <DialogContent className="sm:max-w-[425px]">
            <DialogHeader>
              <DialogTitle>{t("editTitle", "Edit Proxy")}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSaveEdit} className="space-y-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="edit-type">{t("protocol", "Protocol")}</Label>
                <Select value={editType} onValueChange={(val) => setEditType(val || "HTTP")}>
                  <SelectTrigger id="edit-type" className="w-full">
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
                  <Input id="edit-host" value={editHost} onChange={(e) => setEditHost(e.target.value)} required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-port">Port</Label>
                  <Input id="edit-port" type="number" value={editPort} onChange={(e) => setEditPort(Number(e.target.value))} required />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-username">Username</Label>
                <Input id="edit-username" value={editUsername} onChange={(e) => setEditUsername(e.target.value)} placeholder="Optional" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-password">Password</Label>
                <Input id="edit-password" type="password" value={editPassword} onChange={(e) => setEditPassword(e.target.value)} placeholder="Optional" />
              </div>

              <DialogFooter className="pt-2">
                <Button type="button" variant="outline" onClick={() => setEditingProxy(null)}>
                  {t("cancel", "Cancel")}
                </Button>
                <Button type="submit">{t("save", "Save")}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </PageLayout>
  );
}
