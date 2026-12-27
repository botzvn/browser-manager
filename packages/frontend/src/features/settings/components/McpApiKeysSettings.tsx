import { useEffect, useState } from "react";

import { toast } from "sonner";
import { AlertTriangle, Check, Copy, Key, Plus, RefreshCw, Trash } from "lucide-react";

import { copyToClipboard } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Dialog, DialogContent, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { SettingsSection } from "./SettingsSection";
import { createMcpApiKey, getMcpApiKeys, revokeMcpApiKey, rotateMcpApiKey } from "../api/mcpApiKeys";

import type { McpApiKey } from "../api/mcpApiKeys";


export function McpApiKeysSettings() {
  const [keys, setKeys] = useState<McpApiKey[]>([]);
  const [loading, setLoading] = useState(false);

  // Create state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("90");

  // Show key state
  const [newKeyPlaintext, setNewKeyPlaintext] = useState<string | null>(null);
  const [newKeyExpiresAt, setNewKeyExpiresAt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    loadKeys();
  }, []);

  const loadKeys = async () => {
    try {
      setLoading(true);
      const res = await getMcpApiKeys();
      setKeys(res.keys);
    } catch (err: any) {
      console.error(err);
      toast.error(err?.response?.data?.error || "Failed to load keys");
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!newName.trim()) return toast.error("Name is required");
    try {
      setLoading(true);
      const payload: any = { name: newName };
      if (expiresInDays !== "never") {
        const date = new Date();
        date.setDate(date.getDate() + parseInt(expiresInDays));
        payload.expiresAt = date.toISOString();
      } else {
        const date = new Date();
        date.setFullYear(date.getFullYear() + 100);
        payload.expiresAt = date.toISOString();
      }

      const res = await createMcpApiKey(payload);
      setNewKeyPlaintext(res.plaintextKey || null);
      setNewKeyExpiresAt(res.key.expires_at || null);
      setNewName("");
      setExpiresInDays("90");
      setIsCreateOpen(false);
      await loadKeys();
    } catch (err: any) {
      console.error(err);
      toast.error(err?.response?.data?.error || "Failed to create key");
    } finally {
      setLoading(false);
    }
  };

  const handleRotate = async (id: string) => {
    if (!window.confirm("Are you sure you want to rotate this key? The old key will immediately stop working.")) return;
    try {
      setLoading(true);
      const res = await rotateMcpApiKey(id);
      setNewKeyPlaintext(res.plaintextKey || null);
      setNewKeyExpiresAt(res.key.expires_at || null);
      await loadKeys();
    } catch (err: any) {
      console.error(err);
      toast.error(err?.response?.data?.error || "Failed to rotate key");
    } finally {
      setLoading(false);
    }
  };

  const handleRevoke = async (id: string) => {
    if (!window.confirm("Are you sure you want to revoke this key? This action cannot be undone.")) return;
    try {
      setLoading(true);
      await revokeMcpApiKey(id);
      toast.success("Key revoked successfully");
      await loadKeys();
    } catch (err: any) {
      console.error(err);
      toast.error(err?.response?.data?.error || "Failed to revoke key");
    } finally {
      setLoading(false);
    }
  };

  const copyToClipboardHandler = async () => {
    if (!newKeyPlaintext) return;
    const success = await copyToClipboard(newKeyPlaintext);
    if (success) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error("Failed to copy key to clipboard");
    }
  };

  return (
    <SettingsSection
      id="mcp-api-keys"
      title="MCP API Access"
      description="Manage API keys for Model Context Protocol (MCP) clients like Cursor or local AI models."
      icon={<Key className="h-5 w-5 text-indigo-500" />}
    >
      <div className="p-6">
        <div className="mb-4 flex justify-end">
          <Button onClick={() => setIsCreateOpen(true)} size="sm">
            <Plus className="mr-2 h-4 w-4" />
            Create New Key
          </Button>
        </div>

        <div className="rounded-md border border-slate-200 dark:border-slate-800">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Prefix</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-muted-foreground py-6 text-center">
                    No API keys created yet.
                  </TableCell>
                </TableRow>
              ) : (
                keys.map((k) => {
                  const isRevoked = !!k.revoked_at;
                  const isExpired = k.expires_at && new Date(k.expires_at) < new Date();

                  let statusText = "Active";
                  let statusColor = "text-green-600 bg-green-100";

                  if (isRevoked) {
                    statusText = "Revoked";
                    statusColor = "text-red-600 bg-red-100";
                  } else if (isExpired) {
                    statusText = "Expired";
                    statusColor = "text-orange-600 bg-orange-100";
                  }

                  return (
                    <TableRow key={k.id}>
                      <TableCell className="font-medium">{k.name}</TableCell>
                      <TableCell className="font-mono text-xs">bzmcp_{k.key_prefix}_***</TableCell>
                      <TableCell>
                        <span className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${statusColor}`}>{statusText}</span>
                      </TableCell>
                      <TableCell className="text-sm text-slate-500">{new Date(k.created_at).toLocaleDateString()}</TableCell>
                      <TableCell className="text-sm text-slate-500">
                        {k.expires_at && new Date(k.expires_at).getFullYear() > 2100 ? "Never" : k.expires_at ? new Date(k.expires_at).toLocaleDateString() : "Never"}
                      </TableCell>
                      <TableCell className="space-x-2 text-right">
                        <Button variant="ghost" size="icon" title="Rotate key" disabled={isRevoked || loading} onClick={() => handleRotate(k.id)}>
                          <RefreshCw className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" title="Revoke key" className="text-red-600 hover:text-red-700" disabled={isRevoked || loading} onClick={() => handleRevoke(k.id)}>
                          <Trash className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Create Modal */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Create an API key</DialogTitle>
            <DialogDescription>API keys allow you to make API calls for your own account.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Name this key</label>
              <Input placeholder="E.g. Development" value={newName} onChange={(e) => setNewName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium">Expiration date</label>
                <div className="flex items-center gap-2">
                  <Switch checked={expiresInDays === "never"} onCheckedChange={(checked) => setExpiresInDays(checked ? "never" : "30")} />
                  <span className="text-sm font-medium">Never expires</span>
                </div>
              </div>
              <Select disabled={expiresInDays === "never"} value={expiresInDays} onValueChange={(val) => val && setExpiresInDays(val)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select expiration" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="7">7 days</SelectItem>
                  <SelectItem value="30">30 days</SelectItem>
                  <SelectItem value="90">90 days</SelectItem>
                  <SelectItem value="180">180 days</SelectItem>
                  <SelectItem value="365">1 year</SelectItem>
                </SelectContent>
              </Select>
              {expiresInDays !== "never" && (
                <p className="text-muted-foreground mt-1 text-xs">
                  The API key will expire on{" "}
                  <span className="font-bold">
                    {(() => {
                      const d = new Date();
                      d.setDate(d.getDate() + parseInt(expiresInDays));
                      return d.toLocaleDateString("en-GB").replace(/\//g, "-");
                    })()}
                  </span>
                </p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreate} disabled={loading || !newName.trim()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Show Token Modal */}
      <Dialog
        open={!!newKeyPlaintext}
        onOpenChange={(o) => {
          if (!o) {
            setNewKeyPlaintext(null);
            setNewKeyExpiresAt(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>API key created successfully</DialogTitle>
            <DialogDescription className="pt-2 text-slate-900 dark:text-slate-100">
              <strong>Save this API key somewhere safe.</strong> You will not be able to view it again once you close this modal.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-2">
            <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 p-1 pl-3 dark:border-slate-700 dark:bg-slate-900">
              <code className="mr-2 flex-1 overflow-hidden font-mono text-sm text-ellipsis">{newKeyPlaintext}</code>
              <Button variant="default" onClick={copyToClipboardHandler} className="shrink-0 bg-slate-800 text-white hover:bg-slate-700 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-slate-300">
                {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            {newKeyExpiresAt && <p className="text-muted-foreground mt-2 text-xs">Expires {new Date(newKeyExpiresAt).toLocaleDateString("en-GB").replace(/\//g, "/")}</p>}
          </div>

          <DialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={() => {
                setNewKeyPlaintext(null);
                setNewKeyExpiresAt(null);
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
