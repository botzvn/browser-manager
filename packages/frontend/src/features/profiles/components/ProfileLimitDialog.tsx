import * as React from "react";

import { useTranslation } from "react-i18next";
import { ArrowRight, Bot, Crown, Loader2, Package, Sparkles, Users, Zap } from "lucide-react";

import { registry } from "@/lib/registry";
import { GoogleIcon } from "@/components/icons";
import { AUTH_API_BASE, request } from "@/lib/request";
import { BlurBaseDialog } from "@/components/BaseDialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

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
        <div className="from-primary/10 to-primary/10 text-primary dark:from-primary/25 dark:to-primary/10 mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br shadow-sm">
          <Bot className="h-7 w-7" />
        </div>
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


function OpensourceLimitView({ onClose, limitType = "create" }: { onClose: () => void; limitType?: "create" | "run" | "feature" }) {
  const { t } = useTranslation("profiles");

  const features = [
    { icon: Users, label: t("limit.opensource.features.moreProfiles", "More profiles") },
    { icon: Zap, label: t("limit.opensource.features.moreConcurrent", "More concurrent runs") },
    { icon: Sparkles, label: t("limit.opensource.features.advancedFeatures", "Advanced browser features") },
  ];

  return (
    <>
      <div className="mb-5 flex flex-col items-center text-center">
        <div className="from-primary/10 to-primary/10 text-primary dark:from-primary/25 dark:to-primary/10 mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br shadow-sm">
          <Bot className="h-7 w-7" />
        </div>
        <DialogHeader className="mb-4">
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

      <div className="mb-5 space-y-2">
        {features.map(({ icon: Icon, label }) => (
          <div key={label} className="flex items-center gap-3 rounded-lg border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/60">
            <div className="from-primary/20 to-primary/5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gradient-to-br">
              <Icon className="text-primary h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
          </div>
        ))}
      </div>

      <div className="space-y-6">
        <div className="border-primary/20 bg-primary/5 text-primary dark:border-primary/30 dark:bg-primary/10 flex flex-col items-center gap-2 rounded-lg border p-3 text-center text-sm">
          <span>{t("limit.opensource.instruction", "To unlock all features, please use Docker image:")}</span>
          <code className="bg-primary/10 text-primary rounded px-3 py-1 font-mono font-semibold">botzvn/browser-aio</code>
        </div>

        <div className="flex flex-row gap-3">
          <a
            href="https://botzvn.github.io/browser/"
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({
              className: "bg-primary text-primary-foreground h-11 flex-1 font-semibold hover:opacity-90",
            })}
          >
            {t("limit.actions.getNow", "Get Now")}
          </a>

          <Button type="button" variant="outline" className="h-11 flex-1" onClick={onClose}>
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
