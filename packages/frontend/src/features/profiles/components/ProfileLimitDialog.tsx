import * as React from "react";

import { useTranslation } from "react-i18next";
import { ArrowRight, CheckCircle2, Crown, Download, Loader2, RefreshCw, Sparkles, Users, Zap } from "lucide-react";

import { registry } from "@/lib/registry";
import { BotzvnLogo, GoogleIcon } from "@/components/icons";
import { AUTH_API_BASE, request } from "@/lib/request";
import { BlurBaseDialog } from "@/components/BaseDialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import type { ModuleUpdateStatus } from "@/components/layout/UpdateStatusIndicator";

interface ProfileLimitDialogProps {
  open: boolean;
  onClose: () => void;
  limitType?: "create" | "run" | "feature";
}

const UPGRADE_URL = "https://botzvn.github.io/browser";


const getProFeatures = (t: any, limitType: "create" | "run" | "feature") => {
  if (limitType === "run") {
    return [
      { icon: Zap, label: t("limit.opensource.features.moreConcurrent", "More concurrent runs") },
      {
        icon: Sparkles,
        label: t("limit.features.hardwareOptimization", "Hardware resource optimization"),
      },
      { icon: Crown, label: t("limit.features.fullPro", "Advanced browser features") },
    ];
  }
  if (limitType === "feature") {
    return [
      { icon: Crown, label: t("limit.features.fullPro", "Advanced browser features") },
      { icon: Users, label: t("limit.opensource.features.moreProfiles", "More profiles") },
      { icon: Zap, label: t("limit.opensource.features.moreConcurrent", "More concurrent runs") },
    ];
  }

  return [
    { icon: Users, label: t("limit.opensource.features.moreProfiles", "More profiles") },
    { icon: Zap, label: t("limit.features.highPerformance", "Higher performance") },
    { icon: Sparkles, label: t("limit.features.exclusivePro", "Advanced browser features") },
  ];
};


function LoginView({ onClose, limitType = "create" }: { onClose: () => void; limitType?: "create" | "run" | "feature" }) {
  const { t } = useTranslation("profiles");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  const handleGoogleLogin = async () => {
    try {
      setLoading(true);
      setError("");

      const callerOrigin = encodeURIComponent(window.location.origin);
      const nonce = Math.random().toString(36).substring(2);
      const popupUrl = `${AUTH_API_BASE}/auth/google-popup?origin=${callerOrigin}&nonce=${nonce}`;

      const width = 500;
      const height = 600;
      const left = window.screen.width / 2 - width / 2;
      const top = window.screen.height / 2 - height / 2;
      const popup = window.open(popupUrl, "Google Auth", `width=${width},height=${height},left=${left},top=${top}`);

      if (!popup) {
        throw new Error("Popup blocked by browser. Please allow popups to login.");
      }

      let messageReceived = false;
      const authGatewayOrigin = new URL(AUTH_API_BASE).origin;

      const handleMessage = async (event: MessageEvent) => {
        if (event.origin !== authGatewayOrigin) return;
        if (event.data?.type !== "GOOGLE_AUTH_TOKEN") return;

        messageReceived = true;
        window.removeEventListener("message", handleMessage);

        try {
          await request<{ success: boolean }>("/auth/google", {
            method: "POST",
            body: JSON.stringify({ credential: event.data.idToken }),
          });

          window.location.reload();
        } catch (err: unknown) {
          setError(err instanceof Error ? err.message : "Google login failed");
          setLoading(false);
        }
      };

      window.addEventListener("message", handleMessage);

      const checkClosed = setInterval(() => {
        if (popup.closed) {
          clearInterval(checkClosed);
          if (!messageReceived) {
            window.removeEventListener("message", handleMessage);
            setLoading(false);
          }
        }
      }, 500);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Google login failed");
      setLoading(false);
    }
  };

  return (
    <>
      <div className="mb-5 flex flex-col items-center text-center">
        <BotzvnLogo className="mx-auto mb-4 h-12 w-auto" />
        <DialogHeader className="mb-4">
          <DialogTitle className="text-center text-xl">{t("limit.login.title", "Login Required")}</DialogTitle>
          <DialogDescription className="mt-1.5 text-center text-sm leading-relaxed text-slate-500">
            {limitType === "run"
              ? t("limit.login.descRun", "Log in to run more profiles concurrently today.")
              : limitType === "feature"
                ? t("limit.login.descFeature", "Please log in to use this feature.")
                : t("limit.login.descCreate", "Log in to unlock more profiles today.")}
          </DialogDescription>
        </DialogHeader>
      </div>

      <div className="space-y-6">
        {error && <div className="rounded-lg border border-red-100 bg-red-50 p-3 text-center text-sm text-red-600 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-400">{error}</div>}

        <div className="flex flex-col gap-3">
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
            onClick={handleGoogleLogin}
            disabled={loading}
          >
            {loading ? <Loader2 className="mr-3 h-5 w-5 animate-spin" /> : <GoogleIcon className="mr-3 h-5 w-5" />}
            {loading ? t("limit.actions.processing", "Processing...") : t("limit.actions.google", "Continue with Google")}
          </Button>

          <Button type="button" variant="ghost" className="w-full text-slate-500" onClick={onClose}>
            {t("limit.actions.later", "Maybe later")}
          </Button>
        </div>
      </div>
    </>
  );
}


interface InstalledModuleSummary {
  id?: string;
  variant?: string;
  version?: string;
}

interface ModulesRegistryResponse {
  active?: { id?: string; variant?: string; version?: string } | null;
  installed?: InstalledModuleSummary | null;
}

function OpensourceLimitView({ onClose, limitType = "create" }: { onClose: () => void; limitType?: "create" | "run" | "feature" }) {
  const { t } = useTranslation("profiles");
  const [status, setStatus] = React.useState<ModuleUpdateStatus | null>(null);
  const [installedModule, setInstalledModule] = React.useState<InstalledModuleSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const checkedRef = React.useRef(false);
  const autoActivateRef = React.useRef(false);

  const features = [
    { icon: Users, label: t("limit.opensource.features.moreProfiles", "More profiles") },
    { icon: Zap, label: t("limit.opensource.features.moreConcurrent", "More concurrent runs") },
    { icon: Sparkles, label: t("limit.opensource.features.advancedFeatures", "Advanced browser features") },
  ];

  const loadUpdateStatus = React.useCallback(async (autoCheck = false) => {
    try {
      const [modulesRes, statusRes] = await Promise.all([
        fetch("/api/v1/modules", { credentials: "include" }).catch(() => null),
        fetch("/api/v1/modules/update/status", { credentials: "include" }).catch(() => null),
      ]);

      let installed: InstalledModuleSummary | null = null;
      if (modulesRes?.ok) {
        const modulesData = (await modulesRes.json()) as ModulesRegistryResponse;
        installed = !modulesData.active && modulesData.installed ? modulesData.installed : null;
        setInstalledModule(installed);
      }

      if (!statusRes?.ok) {
        setStatus(null);
        return;
      }

      const data = (await statusRes.json()) as ModuleUpdateStatus;
      setStatus(data);

      if (
        autoCheck &&
        !installed &&
        !checkedRef.current &&
        data.manifestConfigured &&
        data.phase === "idle" &&
        !data.available
      ) {
        checkedRef.current = true;

        const checkRes = await fetch("/api/v1/modules/update/check", {
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });

        if (checkRes.ok) {
          setStatus((await checkRes.json()) as ModuleUpdateStatus);
        }
      }
    } catch {
      setError(t("limit.opensource.checkFailed", "Could not check Pro module status."));
    } finally {
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void loadUpdateStatus(true);
  }, [loadUpdateStatus]);

  React.useEffect(() => {
    const active = status && ["applying", "checking", "downloading", "extracting", "verifying"].includes(status.phase);
    if (!active) return;

    const timer = window.setInterval(() => {
      void loadUpdateStatus(false);
    }, 1500);

    return () => window.clearInterval(timer);
  }, [loadUpdateStatus, status]);

  const handleActivateInstalled = React.useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/modules/activate", {
        credentials: "include",
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as { error?: { message?: string } | string } | null;
      if (!res.ok) {
        const msg =
          typeof payload?.error === "string"
            ? payload.error
            : payload?.error?.message || t("limit.opensource.activateFailed", "Failed to activate Pro module.");
        setError(msg);
        return;
      }
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("limit.opensource.activateFailed", "Failed to activate Pro module."));
    } finally {
      setBusy(false);
    }
  }, [t]);

  const handleActivate = React.useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/modules/update/activate", {
        credentials: "include",
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as ModuleUpdateStatus | null;
      if (payload) setStatus(payload);
      if (!res.ok || payload?.phase === "error" || payload?.phase === "rolled_back") {
        setError(payload?.error || t("limit.opensource.activateFailed", "Failed to activate Pro module."));
        return;
      }
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("limit.opensource.activateFailed", "Failed to activate Pro module."));
    } finally {
      setBusy(false);
    }
  }, [t]);

  const handleInstall = async () => {
    autoActivateRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/modules/update/start", {
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as (ModuleUpdateStatus & { error?: { message?: string } | string }) | null;
      if (!res.ok) {
        autoActivateRef.current = false;
        const msg =
          typeof payload?.error === "string"
            ? payload.error
            : payload?.error?.message || t("limit.opensource.downloadFailed", "Failed to start Pro module download.");
        throw new Error(msg);
      }
      if (payload) setStatus(payload);
    } catch (err) {
      autoActivateRef.current = false;
      setError(err instanceof Error ? err.message : t("limit.opensource.downloadFailed", "Failed to start Pro module download."));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckAndInstall = async () => {
    setBusy(true);
    setError(null);
    try {
      const checkRes = await fetch("/api/v1/modules/update/check", {
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const checked = (await checkRes.json().catch(() => null)) as (ModuleUpdateStatus & { error?: { message?: string } | string }) | null;
      if (!checkRes.ok) {
        const msg =
          typeof checked?.error === "string"
            ? checked.error
            : checked?.error?.message || t("limit.opensource.checkFailed", "Could not check Pro module status.");
        setError(msg);
        return;
      }

      if (checked) setStatus(checked);
      if (checked?.phase === "ready") {
        await handleActivate();
        return;
      }
      if (checked?.available) {
        await handleInstall();
        return;
      }

      setError(t("limit.opensource.noReleaseFound", "No compatible Pro AOT module release was found for this platform. Check Settings → Modules or install manually."));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("limit.opensource.checkFailed", "Could not check Pro module status."));
    } finally {
      setBusy(false);
    }
  };

  React.useEffect(() => {
    if (status?.phase === "ready" && autoActivateRef.current && !busy) {
      autoActivateRef.current = false;
      void handleActivate();
    }
  }, [busy, handleActivate, status?.phase]);

  const isBusyPhase = Boolean(status && ["applying", "checking", "downloading", "extracting", "verifying"].includes(status.phase));
  const isReady = status?.phase === "ready";
  const hasInstalled = Boolean(installedModule);
  const hasAvailable = Boolean(status?.available);
  const isErrorPhase = status?.phase === "error" || status?.phase === "rolled_back";
  const effectiveError = error || (isErrorPhase ? status?.error : null);

  return (
    <>
      <div className="mb-5 flex flex-col items-center text-center">
        <BotzvnLogo className="mx-auto mb-4 h-12 w-auto" />
        <DialogHeader className="mb-2">
          <DialogTitle className="text-center text-xl">{t("limit.opensource.title", "Limit Reached")}</DialogTitle>
          <DialogDescription className="mt-1.5 text-center text-sm leading-relaxed text-slate-500">
            {limitType === "run"
              ? t("limit.opensource.descRun", "Concurrent profile limit reached.")
              : limitType === "feature"
                ? t("limit.opensource.descFeature", "Feature limit reached in standalone mode.")
                : t("limit.opensource.descCreate", "Profile creation limit reached.")}
          </DialogDescription>
        </DialogHeader>
      </div>

      <div className="mb-5 flex flex-col gap-2">
        {features.map(({ icon: Icon, label }) => (
          <div key={label} className="flex items-center gap-3 rounded-xl bg-slate-100/70 px-3.5 py-2.5 dark:bg-slate-800/60">
            <div className="bg-primary/10 text-primary flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
              <Icon className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-4">
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl bg-slate-100/70 px-3.5 py-3 text-xs text-slate-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {t("limit.opensource.checkingModule", "Checking Pro AOT module availability...")}
          </div>
        ) : isReady ? (
          <div className="flex items-center gap-2.5 rounded-xl bg-emerald-50 px-3.5 py-3 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              {t("limit.opensource.readyToActivate", "Pro AOT module is downloaded and ready. Activate to sign in with Google and unlock limits.")}
            </span>
          </div>
        ) : hasInstalled ? (
          <div className="flex flex-col items-center gap-1 rounded-xl bg-emerald-50 px-3.5 py-3 text-center text-xs text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <span className="font-medium">
              {t("limit.opensource.installedInactive", "Pro AOT module is installed but currently disabled. Activate it to sign in and unlock limits.")}
            </span>
            {installedModule?.version && (
              <span className="font-mono opacity-80">
                {installedModule.variant || "pro-automation"} v{installedModule.version}
              </span>
            )}
          </div>
        ) : isBusyPhase ? (
          <div className="flex flex-col gap-2 rounded-xl bg-slate-100/70 px-3.5 py-3 dark:bg-slate-800/60">
            <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
              <span className="flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {status?.phase === "downloading"
                  ? t("limit.opensource.downloading", "Downloading Pro AOT module...")
                  : status?.phase === "verifying"
                    ? t("limit.opensource.verifying", "Verifying module checksum...")
                    : t("limit.opensource.preparing", "Preparing Pro AOT module...")}
              </span>
              {status?.phase === "downloading" && <span>{status.progress}%</span>}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
              <div
                className="bg-primary h-full rounded-full transition-all duration-300"
                style={{ width: `${status?.phase === "downloading" ? status.progress : 100}%` }}
              />
            </div>
          </div>
        ) : hasAvailable ? (
          <div className="bg-primary/5 text-primary flex flex-col gap-1 rounded-xl px-3.5 py-3 text-center text-xs">
            <span className="font-medium">
              {t("limit.opensource.moduleAvailable", "Install Pro AOT module to sign in with Google and unlock concurrent limits.")}
            </span>
            <span className="font-mono opacity-80">
              {status?.variant} v{status?.available?.version}
            </span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1 rounded-xl bg-slate-100/70 px-3.5 py-3 text-center text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            <span>
              {t("limit.opensource.installPrompt", "Install and activate the Pro AOT module to sign in with Google and unlock concurrent limits.")}
            </span>
          </div>
        )}

        {effectiveError && (
          <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-center text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
            {effectiveError}
          </div>
        )}

        <div className="flex flex-row gap-3">
          {isReady ? (
            <Button type="button" className="bg-primary-gradient h-11 flex-1 font-semibold text-white" onClick={() => void handleActivate()} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
              {t("limit.opensource.activateNow", "Activate & Reload")}
            </Button>
          ) : hasInstalled ? (
            <Button
              type="button"
              className="bg-primary-gradient h-11 flex-1 font-semibold text-white"
              onClick={() => void handleActivateInstalled()}
              disabled={busy}
            >
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
              {t("limit.opensource.activateModule", "Activate Pro Module")}
            </Button>
          ) : hasAvailable ? (
            <Button
              type="button"
              className="bg-primary-gradient h-11 flex-1 font-semibold text-white"
              onClick={() => void handleInstall()}
              disabled={busy || isBusyPhase}
            >
              {busy || isBusyPhase ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : isErrorPhase ? (
                <RefreshCw className="mr-2 h-4 w-4" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              {isErrorPhase
                ? t("limit.opensource.retryInstall", "Retry Install")
                : t("limit.opensource.installModule", "Install Pro Module")}
            </Button>
          ) : (
            <Button
              type="button"
              className="bg-primary-gradient h-11 flex-1 font-semibold text-white"
              onClick={() => void handleCheckAndInstall()}
              disabled={busy || isBusyPhase}
            >
              {busy || isBusyPhase ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              {t("limit.opensource.installModule", "Install Pro Module")}
            </Button>
          )}

          <Button type="button" variant="ghost" className="h-11 flex-1" onClick={onClose}>
            {t("common.close", "Close")}
          </Button>
        </div>
      </div>
    </>
  );
}


function UpgradeView({ onClose, limitType = "create" }: { onClose: () => void; limitType?: "create" | "run" | "feature" }) {
  const { t } = useTranslation("profiles");

  const title =
    limitType === "run"
      ? t("limit.upgrade.titleRun", "Upgrade to run more profiles")
      : limitType === "feature"
        ? t("limit.upgrade.titleFeature", "Upgrade to Pro package")
        : t("limit.upgrade.titleCreate", "Upgrade to create more profiles");

  const description =
    limitType === "run"
      ? t("limit.upgrade.descRun", "Current package has reached the concurrent execution limit. Upgrade to Pro to run more profiles concurrently, or stop some running profiles.")
      : limitType === "feature"
        ? t("limit.upgrade.descFeature", "This feature is restricted in your current package. Upgrade to Pro or Enterprise to unlock all premium features.")
        : t("limit.upgrade.descCreate", "Current package has reached the limit. Upgrade to Pro to create unlimited profiles and unlock all features.");

  const features = getProFeatures(t, limitType);

  return (
    <>
      <div className="mb-5 flex flex-col items-center text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500/10 to-amber-500/5 text-amber-500 shadow-sm dark:from-amber-500/15 dark:to-amber-500/5 dark:text-amber-400">
          <Crown className="h-7 w-7" />
        </div>
        <DialogHeader className="mb-4">
          <DialogTitle className="text-center text-xl">{title}</DialogTitle>
          <DialogDescription className="mt-1.5 text-center text-sm leading-relaxed text-slate-500">{description}</DialogDescription>
        </DialogHeader>
      </div>

      <div className="mb-5 space-y-2">
        {features.map(({ icon: Icon, label }) => (
          <div key={label} className="flex items-center gap-3 rounded-lg border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/60">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-amber-400/20 to-orange-500/20">
              <Icon className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            </div>
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        <a
          href={UPGRADE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({
            className: "h-11 w-full bg-gradient-to-r from-amber-500 to-orange-500 font-semibold text-white shadow-md shadow-amber-500/20 hover:opacity-90",
          })}
        >
          <Crown className="mr-1.5 h-3.5 w-3.5" />
          {t("limit.actions.upgradeNow", "Upgrade Pro package now")}
          <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
        </a>

        <Button type="button" variant="ghost" className="w-full text-slate-500" onClick={onClose}>
          {t("limit.actions.later", "Maybe later")}
        </Button>
      </div>
    </>
  );
}


export function ProfileLimitDialog({ onClose, open, limitType = "create" }: ProfileLimitDialogProps) {
  const { isLoggedIn, tier } = registry.getAuthState();

  const isOpensource = !isLoggedIn && tier === "opensource";

  return (
    <BlurBaseDialog open={open} onClose={onClose} variant={isLoggedIn ? "amber" : "primary"}>
      {isOpensource ? (
        <OpensourceLimitView onClose={onClose} limitType={limitType} />
      ) : isLoggedIn ? (
        <UpgradeView onClose={onClose} limitType={limitType} />
      ) : (
        <LoginView onClose={onClose} limitType={limitType} />
      )}
    </BlurBaseDialog>
  );
}
