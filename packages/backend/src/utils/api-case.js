const SNAKE_CASE_KEY = /^_?[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

export function toCamelCaseKey(key) {
  const normalized = key.startsWith("_") ? key.slice(1) : key;
  if (!key.startsWith("_") && !SNAKE_CASE_KEY.test(key)) return key;
  return normalized.replace(/_([a-z0-9])/g, (_, char) => char.toUpperCase());
}

export function camelizeApiValue(value) {
  if (Array.isArray(value)) return value.map(camelizeApiValue);
  if (!value || typeof value !== "object" || value instanceof Date || Buffer.isBuffer(value)) {
    return value;
  }

  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [toCamelCaseKey(key), camelizeApiValue(entry)]));
}

/** Ensures every JSON API response uses camelCase, including plugin routes. */
export function camelCaseJsonMiddleware(_req, res, next) {
  const sendJson = res.json.bind(res);
  res.json = (body) => sendJson(camelizeApiValue(body));
  next();
}
