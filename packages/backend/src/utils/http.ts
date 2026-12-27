import type { NextFunction, Request, RequestHandler, Response } from 'express';


export async function waitForHttpJson<T = unknown>(url: string, timeoutMs = 10000): Promise<T> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()) as T;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw lastError || new Error(`Timed out waiting for ${url}`);
}


export function asyncHandler<Req = Request, Res = Response>(
  fn: (req: Req, res: Res, next: NextFunction) => unknown,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as unknown as Req, res as unknown as Res, next)).catch(next);
  };
}
