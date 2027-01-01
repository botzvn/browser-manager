const INSECURE_PLACEHOLDER_KEYS = new Set(['change_me_external_api_key', 'YOUR_API_KEY']);

export function isConfiguredExternalApiKey(key: string | undefined): key is string {
  const normalized = key?.trim();
  return Boolean(normalized && !INSECURE_PLACEHOLDER_KEYS.has(normalized));
}
