import React from 'react';

import { useTranslation } from 'react-i18next';
import { Globe, Loader2, Search, Trash2, Upload, X, XCircle } from 'lucide-react';
import { AlertCircle, Braces, CheckCircle, Cookie, Copy, Download } from 'lucide-react';

import { copyToClipboard } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { FormRow, SectionDivider } from '../FormLayoutUtils';
import { getProfileCookies, setProfileCookies } from '../../api';

export interface CookieSectionProps {
  cookieText: string;
  setCookieText: (text: string) => void;
  cookieValidationError: string | null;
  setCookieValidationError: (err: string | null) => void;
  selectedCopyDomain: string | null;
  setSelectedCopyDomain: (domain: string | null) => void;
  copiedDomain: string | null;
  setCopiedDomain: (domain: string | null) => void;
  t: ReturnType<typeof useTranslation>['t'];
  profileId?: string;
}


export function CookieSection({
  cookieText,
  cookieValidationError,
  copiedDomain,
  profileId,
  selectedCopyDomain,
  t,
  setCookieText,
  setCookieValidationError,
  setCopiedDomain,
  setSelectedCopyDomain,
}: CookieSectionProps) {
  const [showDomainsModal, setShowDomainsModal] = React.useState(false);
  const [domainSearch, setDomainSearch] = React.useState('');
  const [cookieAction, setCookieAction] = React.useState<'get' | 'set' | null>(null);
  const [cookieActionResult, setCookieActionResult] = React.useState<{ error: boolean; message: string } | null>(null);

  let count = 0;
  let domains: string[] = [];
  let parsedCookies: any[] = [];
  if (cookieText.trim()) {
    try {
      const p = JSON.parse(cookieText);
      if (Array.isArray(p)) {
        parsedCookies = p;
        count = p.length;
        domains = [...new Set(p.map((c: any) => c.domain || '').filter(Boolean))] as string[];
      }
    } catch {
      /* ignore */
    }
  }

  const PREVIEW_COUNT = 4;
  const previewDomains = domains.slice(0, PREVIEW_COUNT);
  const extraCount = domains.length - PREVIEW_COUNT;

  const filteredDomains = domainSearch.trim()
    ? domains.filter((d) => d.toLowerCase().includes(domainSearch.toLowerCase()))
    : domains;

  const handleCopyDomain = async (domain: string) => {
    const filtered = parsedCookies.filter((c: any) => c.domain === domain);
    await copyToClipboard(JSON.stringify(filtered, null, 2));
    setCopiedDomain(domain);
    setTimeout(() => setCopiedDomain(null), 2000);
  };

  const handleGetCookies = async () => {
    if (!profileId) return;

    setCookieAction('get');
    setCookieActionResult(null);
    try {
      const cookies = await getProfileCookies(profileId);
      setCookieText(JSON.stringify(cookies, null, 2));
      setCookieValidationError(null);

      setCookieActionResult({
        error: false,
        message: t('editor.cookie.getSuccess', 'Đã đọc {{count}} cookie trực tiếp từ browser', {
          count: cookies.length,
        }),
      });
    } catch (error: any) {
      setCookieActionResult({
        error: true,
        message: error?.message || t('editor.cookie.getFailed', 'Không thể đọc cookie từ browser'),
      });
    } finally {
      setCookieAction(null);
    }
  };

  const handleSetCookies = async () => {
    if (!profileId) return;

    let cookies: unknown[];
    try {
      const parsed = cookieText.trim() ? JSON.parse(cookieText) : [];
      if (!Array.isArray(parsed))
        throw new Error(t('editor.cookie.invalidFormat', 'Dữ liệu phải là một mảng JSON ([...])'));

      cookies = parsed;
    } catch (error: any) {
      setCookieValidationError(error?.message || t('editor.cookie.invalidJsonFormatShort', 'JSON không hợp lệ'));

      return;
    }

    setCookieAction('set');
    setCookieActionResult(null);
    try {
      const result = await setProfileCookies(profileId, cookies);
      setCookieValidationError(null);

      setCookieActionResult({
        error: false,
        message: t('editor.cookie.setSuccess', 'Chromium đã lưu {{count}}/{{requestedCount}} cookie', {
          count: result.count,
          requestedCount: result.requestedCount,
        }),
      });
    } catch (error: any) {
      setCookieActionResult({
        error: true,
        message: error?.message || t('editor.cookie.setFailed', 'Không thể ghi cookie vào browser'),
      });
    } finally {
      setCookieAction(null);
    }
  };

  return (
    <div id="section-cookie" className="space-y-4 py-8 sm:space-y-6 md:space-y-8">
      <SectionDivider label="Cookie" />

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleGetCookies}
            disabled={!profileId || cookieAction !== null}
            className="border-border hover:bg-muted flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cookieAction === 'get' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {t('editor.cookie.getFromBrowser', 'Get cookies')}
          </button>
          <button
            type="button"
            onClick={handleSetCookies}
            disabled={!profileId || cookieAction !== null || Boolean(cookieValidationError)}
            className="bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cookieAction === 'set' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {t('editor.cookie.setInBrowser', 'Set cookies')}
          </button>
          {!profileId && (
            <span className="text-xs text-slate-400">
              {t('editor.cookie.saveBeforeLiveActions', 'Lưu profile trước khi Get/Set cookies')}
            </span>
          )}
        </div>
        {cookieActionResult && (
          <div
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${cookieActionResult.error ? 'border-red-200 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-400' : 'border-green-200 bg-green-50 text-green-700 dark:border-green-900/40 dark:bg-green-950/20 dark:text-green-400'}`}
          >
            {cookieActionResult.error ? (
              <AlertCircle className="h-3.5 w-3.5" />
            ) : (
              <CheckCircle className="h-3.5 w-3.5" />
            )}
            {cookieActionResult.message}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {previewDomains.map((d) => (
            <button
              key={d}
              type="button"
              title={t('editor.cookie.clickToCopyCookies', 'Click để copy cookies của {{domain}}', { domain: d })}
              onClick={() => setSelectedCopyDomain(selectedCopyDomain === d ? null : d)}
              className={`rounded-full px-2.5 py-1 font-mono text-xs transition-all ${
                selectedCopyDomain === d
                  ? 'bg-primary/15 text-primary border-primary/30 border shadow-sm'
                  : 'hover:bg-primary/10 hover:text-primary border border-transparent bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              }`}
            >
              {d}
            </button>
          ))}

          {extraCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setDomainSearch('');
                setShowDomainsModal(true);
              }}
              className="group hover:border-primary/40 hover:bg-primary/5 hover:text-primary dark:hover:border-primary/50 dark:hover:bg-primary/10 dark:hover:text-primary flex items-center gap-1.5 rounded-full border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-500 transition-all dark:border-slate-600 dark:bg-slate-800 dark:text-slate-400"
            >
              <Globe className="h-3 w-3 transition-transform group-hover:rotate-12" />+{extraCount} domain
            </button>
          )}
        </div>

        {/* Domains Modal */}
        {showDomainsModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowDomainsModal(false);
            }}
          >
            {/* Backdrop */}
            <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />

            {/* Modal */}
            <div className="relative z-10 flex max-h-[70vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/10 bg-white shadow-2xl dark:bg-slate-900">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <div className="bg-primary/10 flex h-8 w-8 items-center justify-center rounded-lg">
                    <Globe className="text-primary h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      {domains.length} {t('editor.cookie.domains', 'Domains')}
                    </p>
                    <p className="text-xs text-slate-400">
                      {t('editor.cookie.clickToCopyDomain', 'Click để copy JSON của từng domain')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDomainsModal(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Search */}
              <div className="px-4 py-3">
                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-3 z-10 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <Input
                    type="text"
                    autoFocus
                    value={domainSearch}
                    onChange={(e) => setDomainSearch(e.target.value)}
                    placeholder={t('editor.cookie.searchDomain', 'Search domain...')}
                    className="h-8.5 w-full rounded-lg pr-8 pl-8 text-xs text-slate-700 placeholder:text-slate-400 dark:text-slate-300"
                  />
                  {domainSearch && (
                    <button
                      type="button"
                      onClick={() => setDomainSearch('')}
                      className="absolute right-2.5 text-slate-400 hover:text-slate-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* Domain List */}
              <div className="flex-1 overflow-y-auto">
                {filteredDomains.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-10 text-slate-400">
                    <Search className="h-6 w-6 opacity-40" />
                    <p className="text-sm">{t('editor.cookie.noDomainFound', 'Không tìm thấy domain')}</p>
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-50 dark:divide-slate-800/60">
                    {filteredDomains.map((d) => {
                      const domainCookieCount = parsedCookies.filter((c: any) => c.domain === d).length;
                      const isCopied = copiedDomain === d;

                      return (
                        <li
                          key={d}
                          className="group flex items-center justify-between gap-3 px-5 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Cookie className="group-hover:text-primary/60 h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600" />
                            <span className="truncate font-mono text-xs text-slate-700 dark:text-slate-300">{d}</span>
                            <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-700 dark:text-slate-400">
                              {domainCookieCount}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopyDomain(d)}
                            className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
                              isCopied
                                ? 'bg-green-50 text-green-600 dark:bg-green-950/30 dark:text-green-400'
                                : 'hover:bg-primary/10 hover:text-primary dark:hover:bg-primary/20 dark:hover:text-primary bg-slate-100 text-slate-500 opacity-0 group-hover:opacity-100 dark:bg-slate-700 dark:text-slate-400'
                            }`}
                          >
                            {isCopied ? (
                              <>
                                <CheckCircle className="h-3 w-3" /> {t('editor.cookie.copied', 'Copied!')}
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" /> Copy
                              </>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        {selectedCopyDomain &&
          (() => {
            const domainCookies = parsedCookies.filter((c: any) => c.domain === selectedCopyDomain);

            return (
              <div className="border-border/50 animate-in fade-in slide-in-from-top-1 flex items-center justify-between gap-3 rounded-lg border bg-slate-50 px-3 py-2 text-sm duration-150 dark:bg-slate-800/60">
                <div className="flex min-w-0 items-center gap-2">
                  <Cookie className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="truncate font-mono text-xs text-slate-600 dark:text-slate-300">
                    {selectedCopyDomain}
                  </span>
                  <span className="shrink-0 text-xs text-slate-400">
                    {domainCookies.length} cookie{domainCookies.length !== 1 ? 's' : ''}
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
                        <CheckCircle className="h-3.5 w-3.5" /> {t('editor.cookie.copied', 'Đã copy!')}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy JSON
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCopyDomain(null)}
                    className="text-slate-400 transition-colors hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <XCircle className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })()}
      </div>

      <FormRow label={t('editor.cookie.cookieData', 'Cookie data')}>
        <div className="space-y-3">
          <div className="relative">
            <Textarea
              className={`min-h-[200px] w-full resize-y rounded-lg p-3 pr-16 font-mono text-sm text-slate-600 placeholder:font-sans dark:text-slate-300 ${
                cookieValidationError ? 'shadow-[0_4px_12px_rgba(239,68,68,0.08),inset_0_0_0_1.5px_rgb(239,68,68)]' : ''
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
                    setCookieValidationError(t('editor.cookie.invalidFormat', 'Data must be a JSON array ([...])'));
                  } else {
                    setCookieValidationError(null);
                  }
                } catch (err: any) {
                  setCookieValidationError(
                    t('editor.cookie.invalidJsonError', 'Invalid JSON: {{error}}', {
                      error: err.message,
                    }),
                  );
                }
              }}
              placeholder={
                '[\n  {\n    "name": "session_id",\n    "value": "abc123",\n    "domain": ".example.com",\n    "path": "/",\n    "httpOnly": true,\n    "secure": true\n  }\n]'
              }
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
                      setCookieValidationError(
                        t('editor.cookie.invalidJsonFormatShort', 'Invalid JSON — cannot format'),
                      );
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
                  title={t('editor.cookie.clear', 'Clear')}
                  onClick={() => {
                    setCookieText('');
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
          <div className="text-xs leading-relaxed text-slate-400">
            <span className="font-medium text-slate-500">{t('editor.cookie.format', 'Format:')}</span>{' '}
            {t('editor.cookie.formatDesc1', 'JSON array of cookie objects. Each cookie requires at least')}{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">name</code>,{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">value</code>,{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-700">domain</code>.{' '}
            {t(
              'editor.cookie.formatDesc2',
              "Get/Set operates directly on Chromium's persistent cookie store. Stopped profiles are mounted temporarily; saving a profile does not auto-sync cookies.",
            )}
          </div>
        </div>
      </FormRow>
    </div>
  );
}
