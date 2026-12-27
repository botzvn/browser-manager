const DEFAULT_RFB_MODULE_TIMEOUT_MS = 10_000;

type RfbModule<T> = {
  default: T;
};

type LoadViewerRfbOptions<T> = {
  importModule?: () => Promise<RfbModule<T>>;
  timeoutMs?: number;
};


export async function loadViewerRfb<T>(options: LoadViewerRfbOptions<T> = {}): Promise<T> {
  const importModule = options.importModule ?? (() => import("@novnc/novnc/lib/rfb.js") as Promise<RfbModule<T>>);
  const timeoutMs = options.timeoutMs ?? DEFAULT_RFB_MODULE_TIMEOUT_MS;

  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error("Không thể tải trình xem VNC trong thời gian cho phép. Vui lòng thử lại."));
    }, timeoutMs);
  });

  try {
    const module = await Promise.race([importModule(), timeout]);
    const defaultExport = module.default as T | { default?: T };
    const nestedDefault = (defaultExport as { default?: T }).default;
    const rfb = typeof defaultExport === "function" ? defaultExport : typeof nestedDefault === "function" ? nestedDefault : null;
    if (!rfb) {
      throw new Error("Mô-đun trình xem VNC không hợp lệ.");
    }
    return rfb;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
