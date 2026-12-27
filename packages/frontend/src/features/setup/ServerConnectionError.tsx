import { useCallback, useEffect, useState } from 'react';

import { useTranslation } from 'react-i18next';
import { RefreshCw, ServerOff } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export type ServerConnectionErrorProps = {
  error: string;
  onRetry: () => void | Promise<void>;
  autoRetrySeconds?: number;
};


export function ServerConnectionError({ error, autoRetrySeconds = 5, onRetry }: ServerConnectionErrorProps) {
  const { t } = useTranslation();
  const [isRetrying, setIsRetrying] = useState(false);
  const [countdown, setCountdown] = useState(autoRetrySeconds);

  const handleRetry = useCallback(async () => {
    if (isRetrying) return;

    setIsRetrying(true);
    try {
      await onRetry();
    } finally {
      setIsRetrying(false);
      setCountdown(autoRetrySeconds);
    }
  }, [isRetrying, onRetry, autoRetrySeconds]);

  useEffect(() => {
    if (isRetrying) return;

    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          void handleRetry();
          return autoRetrySeconds;
        }

        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [handleRetry, isRetrying, autoRetrySeconds]);

  return (
    <div className="flex min-h-screen w-screen items-center justify-center p-4 text-slate-900 dark:text-slate-50">
      <div className="relative w-full max-w-[360px] overflow-hidden rounded-2xl bg-white/90 p-7 shadow-2xl backdrop-blur-xl sm:p-8 dark:bg-slate-900/90">
        {/* Subtle ambient atmospheric glows */}
        <div className="bg-destructive/10 pointer-events-none absolute -top-10 -right-10 h-36 w-36 rounded-full blur-3xl" />
        <div className="bg-primary/5 pointer-events-none absolute -bottom-10 -left-10 h-36 w-36 rounded-full blur-3xl" />

        <div className="relative flex flex-col items-center text-center">
          {/* Red icon container using project token bg-destructive/10 text-destructive */}
          <div className="bg-destructive/10 text-destructive mb-5 flex h-14 w-14 items-center justify-center rounded-2xl shadow-xs">
            <ServerOff className="h-7 w-7" />
          </div>

          {/* Heading & clean description with calibrated spacing */}
          <div className="mb-6">
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              {t('errors.connection_failed_title', { defaultValue: 'Cannot Connect to Server' })}
            </h2>
            <p className="mt-2 max-w-[280px] text-xs leading-relaxed text-slate-500 dark:text-slate-400">{error}</p>
          </div>

          {/* Canonical Button using project bg-primary-gradient & auto-retry with balanced rhythm */}
          <div className="w-full space-y-4">
            <Button
              type="button"
              onClick={() => void handleRetry()}
              disabled={isRetrying}
              className="h-8 w-full font-medium"
            >
              <RefreshCw className={cn('mr-2 h-4 w-4', isRetrying && 'animate-spin')} />
              {isRetrying
                ? t('common.retrying', { defaultValue: 'Connecting...' })
                : t('common.retry_now', { defaultValue: 'Retry Now' })}
            </Button>

            <div className="flex items-center justify-center gap-2 text-xs text-slate-400 dark:text-slate-500">
              <span className="relative flex h-1.5 w-1.5">
                <span className="bg-primary absolute inline-flex h-full w-full animate-ping rounded-full opacity-75" />
                <span className="bg-primary relative inline-flex h-1.5 w-1.5 rounded-full" />
              </span>
              <span>
                {t('common.auto_retry_in', {
                  defaultValue: `Auto-retrying in ${countdown}s...`,
                  seconds: countdown,
                })}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
