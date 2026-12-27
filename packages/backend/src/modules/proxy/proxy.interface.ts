export interface ProxyRow {
  countryCode?: string | null;
  createdAt?: string;
  host: string;
  id: string;
  latency?: unknown;
  name: string;
  password?: string | null;
  port: unknown;
  status: string;
  type: string;
  username?: string | null;
}

export interface ProxyInput {
  countryCode?: string | null;
  host: string;
  id?: string;
  latency?: number | null;
  name?: string;
  password?: string | null;
  port: number | string;
  status?: string;
  type?: string;
  username?: string | null;
}

export interface ProxyUpdateInput {
  countryCode?: string | null;
  host?: string;
  latency?: number | null;
  name?: string;
  password?: string | null;
  port?: number | string;
  status?: string;
  type?: string;
  username?: string | null;
}

export interface ProxyRecord {
  countryCode?: string | undefined;
  createdAt?: string | undefined;
  host: string;
  id: string;
  latency?: number | undefined;
  name: string;
  password?: string | undefined;
  port: number;
  status: string;
  type: string;
  username?: string | undefined;
}

export interface ProxyRequest {
  body: Record<string, unknown>;
  params: Record<string, string>;
}

export interface ProxyResponse {
  json(body: unknown): ProxyResponse;
  status(code: number): ProxyResponse;
}

export interface ProxyCheckParams {
  host?: string | undefined;
  password?: string | undefined;
  port?: number | string | undefined;
  type?: string | undefined;
  username?: string | undefined;
}

export interface GeoResponse {
  city?: string;
  country?: string;
  country_code?: string;
  ip?: string;
  latitude?: unknown;
  longitude?: unknown;
  organization_name?: string;
  timezone?: string;
}

export interface ProxyCheckResult {
  city?: string | undefined;
  country?: string | undefined;
  ip?: string | undefined;
  lat?: unknown;
  lon?: unknown;
  ok: true;
  org?: string | undefined;
  timezone?: string | undefined;
}

export interface ProxyCheckStatusResult {
  countryCode?: string | undefined;
  error?: string | undefined;
  id: string;
  latency?: number;
  status: 'ACTIVE' | 'DEAD';
}
