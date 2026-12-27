/**
 * Feature Gate — UI/API Version Compatibility
 *
 * Mỗi permission từ server có thể yêu cầu UI version tối thiểu.
 * Nếu UI_VERSION < minUiVersion, permission đó bị loại bỏ khỏi effective permissions.
 *
 * Điều này đảm bảo user đang dùng UI cũ không thấy tính năng chưa được UI cũ hỗ trợ,
 * tránh lỗi runtime khi server nâng cấp.
 */

declare const __UI_VERSION__: string;

/** Version của UI bundle hiện tại — được inject bởi Vite tại build time. */
export const UI_VERSION: string = (() => {
  try {
    return __UI_VERSION__;
  } catch {
    return "0.0.0";
  }
})();

export interface FeatureGate {
  /**
   * UI version tối thiểu để permission này có hiệu lực.
   * Nếu UI_VERSION < minUiVersion → permission bị loại bỏ.
   */
  minUiVersion: string;
}

export type FeatureGateMap = Record<string, FeatureGate>;

/**
 * DEFAULT_GATES là safety net khi server cũ không trả featureGates.
 * Đây là bản map cứng định nghĩa các permission nào cần UI version tối thiểu.
 *
 * Khi server MỚI trả featureGates, server's gates sẽ được ưu tiên (merge/override).
 * Khi server CŨ không có featureGates, DEFAULT_GATES đảm bảo UI cũ vẫn an toàn.
 *
 * Quy tắc:
 * - Nếu một feature UI v1 ĐÃ hỗ trợ sẵn → set "0.0.0" hoặc không cần thêm vào đây
 * - Nếu một feature CẦN UI mới → set version UI đầu tiên có feature đó
 */
export const DEFAULT_GATES: FeatureGateMap = {
  "cloud-storage:view": { minUiVersion: "2.0.0" },
  "marketplace:view": { minUiVersion: "2.0.0" },
  "phonefarm:view": { minUiVersion: "2.0.0" },
  "recordings:view": { minUiVersion: "2.0.0" },
  "settings:view": { minUiVersion: "2.0.0" },
};


/**
 * So sánh semver đơn giản (chỉ hỗ trợ MAJOR.MINOR.PATCH).
 * Returns: -1 nếu a < b, 0 nếu a === b, 1 nếu a > b
 */
export function compareVersion(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/[^0-9.]/g, "")
      .split(".")
      .map(Number);

  const [aMajor = 0, aMinor = 0, aPatch = 0] = parse(a);
  const [bMajor = 0, bMinor = 0, bPatch = 0] = parse(b);

  if (aMajor !== bMajor) return aMajor > bMajor ? 1 : -1;
  if (aMinor !== bMinor) return aMinor > bMinor ? 1 : -1;
  if (aPatch !== bPatch) return aPatch > bPatch ? 1 : -1;
  return 0;
}


/**
 * Lọc danh sách permissions theo feature gates và UI version hiện tại.
 *
 * @param permissions — Permissions từ server (sau khi đã qua auth logic)
 * @param serverGates — featureGates từ server response (có thể undefined nếu server cũ)
 * @param uiVersion — UI version hiện tại (default = UI_VERSION)
 * @returns Danh sách permissions thực sự có hiệu lực với UI này
 */
export function applyFeatureGates(permissions: string[], serverGates?: FeatureGateMap | null, uiVersion: string = UI_VERSION): string[] {
  const effectiveGates: FeatureGateMap = { ...DEFAULT_GATES, ...(serverGates || {}) };

  return permissions.filter((permission) => {
    const gate = effectiveGates[permission];
    if (!gate) return true;
    return compareVersion(uiVersion, gate.minUiVersion) >= 0;
  });
}


/**
 * Kiểm tra xem một permission cụ thể có vượt qua feature gate không.
 */
export function isPermissionAllowed(permission: string, serverGates?: FeatureGateMap | null, uiVersion: string = UI_VERSION): boolean {
  const effectiveGates: FeatureGateMap = { ...DEFAULT_GATES, ...(serverGates || {}) };
  const gate = effectiveGates[permission];
  if (!gate) return true;
  return compareVersion(uiVersion, gate.minUiVersion) >= 0;
}
