import { useTranslation } from "react-i18next";
import { AlertCircle, Braces, CheckCircle, ClipboardPaste, Cookie, Copy, Trash2, XCircle } from "lucide-react";

import { copyToClipboard } from "@/lib/utils";

import { FormRow, SectionDivider } from "../FormLayoutUtils";

export interface CookieSectionProps {
  cookieText: string;
  setCookieText: (text: string) => void;
  cookieValidationError: string | null;
  setCookieValidationError: (err: string | null) => void;
  isEditing: boolean;
  originalCookieText: string;
  selectedCopyDomain: string | null;
  setSelectedCopyDomain: (domain: string | null) => void;
  copiedDomain: string | null;
  setCopiedDomain: (domain: string | null) => void;
  t: ReturnType<typeof useTranslation>["t"];
  profileId?: string;
}

export function CookieSection({
  cookieText,
  setCookieText,
  cookieValidationError,
  setCookieValidationError,
  isEditing,
  originalCookieText,
  selectedCopyDomain,
  setSelectedCopyDomain,
  copiedDomain,
  setCopiedDomain,
  t,
  profileId,
}: CookieSectionProps) {
  let count = 0;
  let domains: string[] = [];
  let parsedCookies: any[] = [];
  if (cookieText.trim()) {
    try {
      const p = JSON.parse(cookieText);
      if (Array.isArray(p)) {
        parsedCookies = p;
        count = p.length;
        domains = [...new Set(p.map((c: any) => c.domain || "").filter(Boolean))] as string[];
      }
    } catch {
      /* ignore */
    }
  }

  const handleCopyDomain = async (domain: string) => {
    const filtered = parsedCookies.filter((c: any) => c.domain === domain);
    await copyToClipboard(JSON.stringify(filtered, null, 2));
    setCopiedDomain(domain);
    setTimeout(() => setCopiedDomain(null), 2000);
  };

  return (
    <div id="section-cookie" className="space-y-4 py-8 sm:space-y-6 md:space-y-8">
      <SectionDivider label="Cookie" />

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          {isEditing && originalCookieText && (
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400 dark:text-slate-500">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400" />
              {t("editor.cookie.syncedFromBrowser", "Đã sync từ browser")}
            </div>
          )}

          {count > 0 && (
            <div className="flex items-center gap-1.5 rounded-full bg-green-50 px-3 py-1 text-sm font-medium text-green-600 dark:bg-green-950/30 dark:text-green-400">
              <CheckCircle className="h-4 w-4" />
              {count} {t("editor.cookie.cookiesLoaded", "cookie đã tải")}
            </div>
          )}

          {domains.map((d) => (
            <button
              key={d}
              type="button"
              title={t("editor.cookie.clickToCopyCookies", "Click để copy cookies của {{domain}}", {
                domain: d,
              })}
              onClick={() => setSelectedCopyDomain(selectedCopyDomain === d ? null : d)}
              className={`rounded-full px-2.5 py-1 font-mono text-xs transition-all ${
                selectedCopyDomain === d
                  ? "bg-primary/15 text-primary border-primary/30 border shadow-sm"
                  : "hover:bg-primary/10 hover:text-primary border border-transparent bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300"
              }`}
            >
              {d}
            </button>
          ))}

          {domains.length > 3 && !selectedCopyDomain && (
            <span className="text-xs text-slate-400">
              {domains.length} {t("editor.cookie.clickToCopyDomain", "domain — click để copy từng domain")}
            </span>
          )}
        </div>

        {selectedCopyDomain &&
          (() => {
            const domainCookies = parsedCookies.filter((c: any) => c.domain === selectedCopyDomain);
            return (
              <div className="border-border/50 animate-in fade-in slide-in-from-top-1 flex items-center justify-between gap-3 rounded-lg border bg-slate-50 px-3 py-2 text-sm duration-150 dark:bg-slate-800/60">
                <div className="flex min-w-0 items-center gap-2">
                  <Cookie className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="truncate font-mono text-xs text-slate-600 dark:text-slate-300">{selectedCopyDomain}</span>
                  <span className="shrink-0 text-xs text-slate-400">
                    {domainCookies.length} cookie{domainCookies.length !== 1 ? "s" : ""}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyDomain(selectedCopyDomain)}
                    className="bg-primary hover:bg-primary/90 flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-white transition-colors"
                  >
                    {copiedDomain === selectedCopyDomain ? (
                      <>
                        <CheckCircle className="h-3.5 w-3.5" /> {t("editor.cookie.copied", "Đã copy!")}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy JSON
                      </>
                    )}
                  </button>
                  <button type="button" onClick={() => setSelectedCopyDomain(null)} className="text-slate-400 transition-colors hover:text-slate-600 dark:hover:text-slate-200">
                    <XCircle className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })()}
      </div>

      <FormRow label={t("editor.cookie.cookieData", "Dữ liệu Cookie")}>
        <div className="space-y-3">
          <div className="relative">
            <textarea
              className={`shadow-border flex min-h-[200px] w-full resize-y rounded-lg bg-white p-3 pr-16 font-mono text-sm text-slate-600 transition-shadow placeholder:font-sans focus:outline-none dark:bg-slate-800 dark:text-slate-300 ${
                cookieValidationError ? "shadow-[0_4px_12px_rgba(239,68,68,0.08),inset_0_0_0_1.5px_rgb(239,68,68)]" : "focus:shadow-border-focus"
              }`}
              value={cookieText}
              onChange={(e) => {
                setCookieText(e.target.value);
                if (!e.target.value.trim()) {
                  setCookieValidationError(null);
                  return;
                }
                try {
                  const parsed = JSON.parse(e.target.value);
                  if (!Array.isArray(parsed)) {
                    setCookieValidationError(t("editor.cookie.invalidFormat", "Dữ liệu phải là một mảng JSON ([...])"));
                  } else {
                    setCookieValidationError(null);
                  }
                } catch (err: any) {
                  setCookieValidationError(
                    t("editor.cookie.invalidJsonError", "JSON không hợp lệ: {{error}}", {
                      error: err.message,
                    }),
                  );
                }
              }}
              placeholder={'[\n  {\n    "name": "session_id",\n    "value": "abc123",\n    "domain": ".example.com",\n    "path": "/",\n    "httpOnly": true,\n    "secure": true\n  }\n]'}
            />
            {/* Absolute action buttons inside textarea */}
            <div className="absolute top-2 right-2 flex items-center gap-1 opacity-70 transition-opacity focus-within:opacity-100 hover:opacity-100">
              {cookieText && (
                <button
                  type="button"
                  title="Format JSON"
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(cookieText);
                      setCookieText(JSON.stringify(parsed, null, 2));
                      setCookieValidationError(null);
                    } catch {
                      setCookieValidationError(t("editor.cookie.invalidJsonFormatShort", "JSON không hợp lệ — không thể format"));
                    }
                  }}
                  className="hover:bg-primary/10 hover:text-primary dark:hover:bg-primary/20 dark:hover:text-primary-foreground flex h-7 w-7 items-center justify-center rounded-md bg-slate-100/80 text-slate-500 backdrop-blur-sm transition-colors dark:bg-slate-700/50 dark:text-slate-400"
                >
                  <Braces className="h-3.5 w-3.5" />
                </button>
              )}
              {cookieText && (
                <button
                  type="button"
                  title={t("editor.cookie.clear", "Xóa")}
                  onClick={() => {
                    setCookieText("");
                    setCookieValidationError(null);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-100/80 text-slate-500 backdrop-blur-sm transition-colors hover:bg-red-100 hover:text-red-600 dark:bg-slate-700/50 dark:text-slate-400 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          {cookieValidationError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-500 dark:border-red-900/30 dark:bg-red-950/20">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{cookieValidationError}</span>
            </div>
          )}
          {isEditing && originalCookieText && cookieText !== originalCookieText && !cookieValidationError && (
            <div className="flex items-center justify-between gap-3 py-1 text-xs text-amber-600/80 dark:text-amber-400/70">
              <span className="flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {t("editor.cookie.overwriteWarning", "Cookie mới sẽ ghi đè dữ liệu đã sync từ browser sau khi lưu.")}
              </span>
              <button
                type="button"
                onClick={() => {
                  setCookieText(originalCookieText);
                  setCookieValidationError(null);
                }}
                className="shrink-0 whitespace-nowrap underline decoration-dotted underline-offset-2 transition-colors hover:text-amber-700 dark:hover:text-amber-300"
              >
                {t("editor.cookie.restoreSync", "Khôi phục cookie sync")}
              </button>
            </div>
          )}
          <div className="text-xs leading-relaxed text-slate-400">
            <span className="font-medium text-slate-500">{t("editor.cookie.format", "Định dạng:")}</span>{" "}
            {t("editor.cookie.formatDesc1", "Mảng JSON chứa các object cookie. Mỗi cookie cần có ít nhất")} <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">name</code>
            , <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">value</code>,{" "}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">domain</code>.{" "}
            {t("editor.cookie.formatDesc2", "Cookie được inject vào browser khi khởi động và tự động sync 2 chiều.")}
          </div>
        </div>
      </FormRow>
    </div>
  );
}
