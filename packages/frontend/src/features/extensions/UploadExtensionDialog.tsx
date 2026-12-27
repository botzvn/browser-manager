import { useState } from "react";

import { Globe, Link, Loader2, X } from "lucide-react";

import * as api from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

import type { ExtensionData, ExtensionType } from "@/lib/api";

interface UploadExtensionDialogProps {
  onClose: () => void;
  onSuccess: (ext: ExtensionData) => void;
}

type InstallMode = "file" | "store";


export function UploadExtensionDialog({ onClose, onSuccess }: UploadExtensionDialogProps) {
  const [mode, setMode] = useState<InstallMode>("store");
  const [extensionType, setExtensionType] = useState<ExtensionType>("PERSONAL");
  const [error, setError] = useState("");

  // Custom URL state -> File Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Chrome Store state
  const [storeUrl, setStoreUrl] = useState("");
  const [installing, setInstalling] = useState(false);

  const handleCustomSubmit = async () => {
    if (!selectedFile) {
      setError("Please select a .zip or .crx extension file");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const ext = await api.uploadCustomExtension(selectedFile, name || undefined, extensionType);
      onSuccess(ext);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleStoreSubmit = async () => {
    if (!storeUrl.trim()) {
      setError("Please enter a Chrome Web Store URL");
      return;
    }

    // Basic URL validation
    if (!storeUrl.includes("chrome.google.com") && !storeUrl.includes("chromewebstore.google.com")) {
      setError("Please enter a valid Chrome Web Store URL");
      return;
    }

    setInstalling(true);
    setError("");
    try {
      const ext = await api.installFromStore(storeUrl.trim(), extensionType);
      onSuccess(ext);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setInstalling(false);
    }
  };

  const isSubmitting = uploading || installing;
  const canSubmit = mode === "file" ? selectedFile !== null : !!storeUrl.trim();

  const handleFileSelect = (file?: File) => {
    if (file) {
      if (file.name.endsWith(".zip") || file.name.endsWith(".crx")) {
        setSelectedFile(file);
        if (!name) setName(file.name.replace(/\.[^/.]+$/, ""));
        setError("");
      } else {
        setError("Please select a valid .zip or .crx extension file");
      }
    } else {
      setSelectedFile(null);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (mode !== "file") setMode("file");
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (mode !== "file") setMode("file");
    handleFileSelect(e.dataTransfer.files?.[0]);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className={`relative mx-4 w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl transition-all dark:bg-slate-800 ${isDragging ? "ring-primary scale-[1.02] ring-2" : ""}`}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-700">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Install Extension</h2>
          <Button variant="ghost" size="icon" onClick={onClose} className="h-8 w-8 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700">
            <X className="h-5 w-5" />
          </Button>
        </div>

        {/* Mode Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-700">
          <Button
            variant={mode === "store" ? "default" : "ghost"}
            onClick={() => {
              setMode("store");
              setError("");
            }}
            className={`h-11 flex-1 rounded-none rounded-tl-xl ${mode === "store" ? "border-primary bg-primary/5 dark:bg-primary/10 text-primary border-b-2 shadow-none" : "text-slate-500"}`}
          >
            <Globe className="mr-2 h-4 w-4" />
            Chrome Web Store
          </Button>
          <Button
            variant={mode === "file" ? "default" : "ghost"}
            onClick={() => {
              setMode("file");
              setError("");
            }}
            className={`h-11 flex-1 rounded-none rounded-tr-xl ${mode === "file" ? "border-primary bg-primary/5 dark:bg-primary/10 text-primary border-b-2 shadow-none" : "text-slate-500"}`}
          >
            <Link className="mr-2 h-4 w-4" />
            Upload File (Auto CDN)
          </Button>
        </div>

        {/* Content */}
        <div className="space-y-5 p-6">
          {mode === "store" ? (
            /* ─── Chrome Web Store Mode ─────────────────────────── */
            <div className="space-y-4">
              <div>
                <label className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-300">Chrome Web Store URL</label>
                <div className="relative">
                  <Link className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    type="url"
                    value={storeUrl}
                    onChange={(e) => {
                      setStoreUrl(e.target.value);
                      setError("");
                    }}
                    placeholder="https://chromewebstore.google.com/detail/extension-name/abcdef..."
                    className="w-full bg-white pl-10 dark:bg-slate-700"
                    autoFocus
                  />
                </div>
                <p className="mt-1.5 text-xs text-slate-400">Paste the extension URL from Chrome Web Store. The extension will be downloaded and installed automatically.</p>
              </div>

              {/* Preview box — show extracted ID */}
              {storeUrl &&
                (() => {
                  try {
                    const parts = new URL(storeUrl).pathname.split("/").filter(Boolean);
                    const id = parts.find((p) => /^[a-z]{32}$/.test(p));
                    if (id) {
                      return (
                        <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-900/20">
                          <Globe className="h-5 w-5 flex-shrink-0 text-emerald-500" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Extension ID detected</div>
                            <div className="truncate font-mono text-xs text-emerald-500">{id}</div>
                          </div>
                        </div>
                      );
                    }
                  } catch {
                    /* ignore */
                  }
                  return null;
                })()}
            </div>
          ) : (
            /* ─── Custom Storage Mode ──────────────────────────────── */
            <div className="space-y-4">
              <div>
                <label className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-300">Extension File (.zip or .crx)</label>
                <div
                  className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 transition-colors ${
                    isDragging ? "border-primary bg-primary/5" : "border-slate-300 bg-slate-50 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800/50 dark:hover:bg-slate-800"
                  }`}
                >
                  <Input type="file" accept=".zip,.crx" onChange={(e) => handleFileSelect(e.target.files?.[0])} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                  <div className="pointer-events-none flex flex-col items-center justify-center space-y-2">
                    {selectedFile ? (
                      <>
                        <div className="rounded-full bg-emerald-100 p-2 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-400">
                          <Link className="h-6 w-6" />
                        </div>
                        <span className="text-center text-sm font-medium break-all text-slate-800 dark:text-white">{selectedFile.name}</span>
                        <span className="text-xs text-slate-500">{(selectedFile.size / 1024 / 1024).toFixed(2)} MB • Click to re-select</span>
                      </>
                    ) : (
                      <>
                        <div className={`rounded-full p-3 transition-colors ${isDragging ? "bg-primary/20 text-primary" : "bg-slate-200 text-slate-400 dark:bg-slate-700"}`}>
                          <Link className="h-6 w-6" />
                        </div>
                        <span className="text-center text-sm text-slate-600 dark:text-slate-300">
                          <span className="text-primary font-medium">Click to upload</span> or drag and drop
                        </span>
                        <span className="text-xs text-slate-400">.zip or .crx extension files</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Name */}
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">Extension Name (Optional)</label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Will auto-detect if left blank" className="w-full bg-white dark:bg-slate-700" />
              </div>
            </div>
          )}

          {/* Extension Type — shared */}
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">Extension Type</label>
            <div className="flex gap-2">
              {(["PERSONAL", "SYSTEM", "TEAM"] as ExtensionType[]).map((t) => (
                <Button key={t} variant={extensionType === t ? "default" : "outline"} size="sm" onClick={() => setExtensionType(t)} className="px-4">
                  {t}
                </Button>
              ))}
            </div>
          </div>

          {/* Error */}
          {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-500 dark:bg-red-900/20">{error}</div>}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50/80 px-6 py-4 dark:border-slate-700 dark:bg-slate-800/80">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={mode === "file" ? handleCustomSubmit : handleStoreSubmit} disabled={isSubmitting || !canSubmit} className="flex min-w-[140px] items-center gap-2 px-5 py-2">
            {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === "store" ? <Globe className="h-4 w-4" /> : <Link className="h-4 w-4" />}
            {isSubmitting ? (mode === "store" ? "Installing..." : "Uploading to CDN...") : mode === "store" ? "Install from Store" : "Upload File"}
          </Button>
        </div>
      </div>
    </div>
  );
}
