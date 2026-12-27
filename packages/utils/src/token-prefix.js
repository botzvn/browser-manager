export const STATIC_LICENSE_TOKEN_PREFIX = "bzsk_v1_";


export function isStaticLicenseToken(token) {
  return typeof token === "string" && token.trim().startsWith(STATIC_LICENSE_TOKEN_PREFIX);
}


export function addStaticLicenseTokenPrefix(token) {
  const normalized = typeof token === "string" ? token.trim() : "";
  if (!normalized || isStaticLicenseToken(normalized)) return normalized;
  return `${STATIC_LICENSE_TOKEN_PREFIX}${normalized}`;
}


export function stripStaticLicenseTokenPrefix(token) {
  const normalized = typeof token === "string" ? token.trim() : "";
  return isStaticLicenseToken(normalized) ? normalized.slice(STATIC_LICENSE_TOKEN_PREFIX.length) : normalized;
}
