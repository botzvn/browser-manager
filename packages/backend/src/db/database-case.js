const SNAKE_CASE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

export function databaseKeyToCamel(key) {
  if (!SNAKE_CASE.test(key)) return key;
  return key.replace(/_([a-z0-9])/g, (_, char) => char.toUpperCase());
}

function camelizeRow(row) {
  if (!row || typeof row !== "object" || Array.isArray(row) || row instanceof Date) return row;
  const result = {};
  for (const [key, value] of Object.entries(row)) {
    result[databaseKeyToCamel(key)] = value;
  }
  return new Proxy(result, {
    get(target, property, receiver) {
      if (typeof property === "string" && !(property in target)) {
        const camelKey = databaseKeyToCamel(property);
        if (camelKey in target) return target[camelKey];
      }
      return Reflect.get(target, property, receiver);
    },
    has(target, property) {
      if (typeof property === "string" && databaseKeyToCamel(property) in target) return true;
      return Reflect.has(target, property);
    },
  });
}

/**
 * Knex result hook. Only database column names are converted; JSON/JSONB column
 * payloads are intentionally left untouched because they have their own schema.
 */
export function camelizeDatabaseResponse(result) {
  if (Array.isArray(result)) return result.map(camelizeRow);
  if (!result || typeof result !== "object") return result;
  if (Array.isArray(result.rows)) return { ...result, rows: result.rows.map(camelizeRow) };
  return camelizeRow(result);
}
