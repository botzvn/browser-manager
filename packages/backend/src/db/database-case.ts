const SNAKE_CASE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

type DatabaseRow = Record<string, unknown>;


export function databaseKeyToCamel(key: string): string {
  if (!SNAKE_CASE.test(key)) return key;
  return key.replace(/_([a-z0-9])/g, (_, character: string) => character.toUpperCase());
}


function isDatabaseRow(value: unknown): value is DatabaseRow {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
}


function camelizeRow(row: unknown): unknown {
  if (!isDatabaseRow(row)) return row;

  const result: DatabaseRow = {};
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
export function camelizeDatabaseResponse(result: unknown): unknown {
  if (Array.isArray(result)) return result.map(camelizeRow);
  if (!isDatabaseRow(result)) return result;
  if (Array.isArray(result.rows)) return { ...result, rows: result.rows.map(camelizeRow) };
  return camelizeRow(result);
}
