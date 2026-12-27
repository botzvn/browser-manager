import type { RawProxyInput, SafeProxy } from '../mcp.interface.js';


export function presentProxy(proxy?: RawProxyInput | null): SafeProxy | null {
  if (!proxy) return null;

  return {
    countryCode: proxy.country_code || proxy.countryCode || undefined,
    host: proxy.host,
    id: proxy.id,
    latency: proxy.latency || undefined,
    name: proxy.name,
    password: proxy.password ? '[REDACTED]' : undefined,
    port: proxy.port,
    status: proxy.status,
    type: proxy.type,
    username: proxy.username ? '[REDACTED]' : undefined,
  };
}


export function presentProxyList(proxies?: RawProxyInput[] | null): (SafeProxy | null)[] {
  if (!Array.isArray(proxies)) return [];
  return proxies.map(presentProxy);
}
