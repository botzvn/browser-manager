const SNAKE_CASE_KEY = /^_?[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const camelizedObjects = new WeakSet<object>();

interface ApiResponse {
  json(body?: unknown): ApiResponse;
  send(body: string): ApiResponse;
  type(contentType: string): ApiResponse;
}

type ApiNextFunction = (error?: unknown) => void;


export function toCamelCaseKey(key: string): string {
  const normalized = key.startsWith("_") ? key.slice(1) : key;
  if (!key.startsWith("_") && !SNAKE_CASE_KEY.test(key)) return key;
  return normalized.replace(/_([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}


export function camelizeApiValue(value: unknown): unknown {
  if (!value || typeof value !== "object" || value instanceof Date || Buffer.isBuffer(value)) return value;
  if (camelizedObjects.has(value)) return value;

  if (Array.isArray(value)) {
    const mapped = value.map(camelizeApiValue);
    camelizedObjects.add(mapped);
    return mapped;
  }

  const mapped = Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [toCamelCaseKey(key), camelizeApiValue(entry)]),
  );

  camelizedObjects.add(mapped);
  return mapped;
}


/** Ensures every JSON API response uses camelCase, including plugin routes. */
export function camelCaseJsonMiddleware(_request: unknown, response: ApiResponse, next: ApiNextFunction): void {
  const sendJson = response.json.bind(response);
  response.json = (body?: unknown) => sendJson(camelizeApiValue(body));
  next();
}


/** Sends a schema-owned JSON contract without rewriting data keys or references. */
export function sendContractJson(response: ApiResponse, body: unknown): ApiResponse {
  return response.type("application/json").send(JSON.stringify(body));
}
