import type { WorkerHealthResult } from './workers.interface.js';

export const EXPECTED_WORKER_SERVICE = '@botzvn/browser-runtime';


export function validateWorkerUrl(rawUrl: string): { ok: true; url: string } | { error: string; ok: false } {
  const trimmed = rawUrl.trim().replace(/\/+$/u, '');
  if (!trimmed) {
    return { ok: false, error: 'Worker URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Worker URL must be a valid http:// or https:// URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Worker URL must use http:// or https://.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host.startsWith('169.254.') || host === 'metadata.google.internal') {
    return { ok: false, error: 'Worker URL points to a disallowed metadata address.' };
  }

  return { ok: true, url: trimmed };
}


export async function probeBrowserWorker(workerUrl: string, workerToken = ''): Promise<WorkerHealthResult> {
  const check = validateWorkerUrl(workerUrl);
  if (!check.ok) {
    return { error: check.error, healthOk: false, ok: false, readyOk: false, workerUrl: workerUrl.trim() };
  }

  const targetUrl = check.url;
  const headers: Record<string, string> = {};
  if (workerToken.trim()) {
    headers.Authorization = `Bearer ${workerToken.trim()}`;
  }

  try {
    const healthRes = await fetch(`${targetUrl}/health`, { signal: AbortSignal.timeout(4_000) });
    if (!healthRes.ok) {
      return {
        error: `Health check returned HTTP ${healthRes.status}. Verify this URL points to a botzvn/browser-worker instance.`,
        healthOk: false,
        ok: false,
        readyOk: false,
        workerUrl: targetUrl,
      };
    }

    const healthBody = (await healthRes.json().catch(() => null)) as Record<string, unknown> | null;
    const service = typeof healthBody?.service === 'string' ? healthBody.service : undefined;
    if (service !== EXPECTED_WORKER_SERVICE) {
      return {
        error: `Endpoint did not identify as ${EXPECTED_WORKER_SERVICE} (received: ${service || 'unknown'}).`,
        healthOk: false,
        ok: false,
        readyOk: false,
        service,
        workerUrl: targetUrl,
      };
    }

    const readyRes = await fetch(`${targetUrl}/ready`, { headers, signal: AbortSignal.timeout(4_000) });
    if (!readyRes.ok) {
      const body = (await readyRes.json().catch(() => ({}))) as Record<string, unknown>;

      const message =
        readyRes.status === 401
          ? 'Invalid or missing Bearer token.'
          : typeof body.reason === 'string'
            ? body.reason
            : `Readiness check returned HTTP ${readyRes.status}.`;

      return { error: message, healthOk: true, ok: false, readyOk: false, service, workerUrl: targetUrl };
    }

    return { healthOk: true, ok: true, readyOk: true, service, workerUrl: targetUrl };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
      healthOk: false,
      ok: false,
      readyOk: false,
      workerUrl: targetUrl,
    };
  }
}
