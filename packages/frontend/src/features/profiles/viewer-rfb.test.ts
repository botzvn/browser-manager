import { describe, expect, it, vi } from "vitest";

import { loadViewerRfb } from "./viewer-rfb";

describe("loadViewerRfb", () => {
  it("returns the RFB constructor when the module resolves", async () => {
    class FakeRfb {}

    await expect(
      loadViewerRfb({
        timeoutMs: 50,
        importModule: async () => ({ default: FakeRfb }),
      }),
    ).resolves.toBe(FakeRfb);
  });

  it("unwraps the CommonJS default export used by noVNC 1.5", async () => {
    class FakeRfb {}

    await expect(
      loadViewerRfb({
        timeoutMs: 50,
        importModule: async () => ({ default: { default: FakeRfb } }),
      }),
    ).resolves.toBe(FakeRfb);
  });

  it("rejects a module load that never settles", async () => {
    vi.useFakeTimers();

    try {
      const loading = loadViewerRfb({
        timeoutMs: 10_000,
        importModule: () => new Promise<{ default: unknown }>(() => {}),
      });

      const assertion = expect(loading).rejects.toThrow("Không thể tải trình xem VNC trong thời gian cho phép");

      await vi.advanceTimersByTimeAsync(10_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a module without an RFB constructor", async () => {
    await expect(
      loadViewerRfb({
        timeoutMs: 50,
        importModule: async () => ({ default: {} }),
      }),
    ).rejects.toThrow("Mô-đun trình xem VNC không hợp lệ");
  });
});
