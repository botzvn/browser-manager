import { z } from 'zod';

import { safeJson } from '../utils/common.js';


export function readString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return fallback;
  return String(value);
}


export function readNullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : readString(value);
}


export function readStringOrNumber(value: unknown): string | number | null {
  if (typeof value === 'number' || typeof value === 'string') return value;
  return value === null || value === undefined ? null : String(value);
}


export function databaseString(fallback = '') {
  return z.unknown().optional().transform((value) => readString(value, fallback));
}

export const databaseNullableString = z.unknown().optional().transform(readNullableString);
export const databaseStringOrNumber = z.unknown().optional().transform(readStringOrNumber);


export function databaseJson(createFallback: () => unknown) {
  return z.unknown().optional().transform((value) => safeJson(value, createFallback())).meta({ databaseEncoding: 'json' });
}


export function createDatabaseRowEncoder(schema: z.ZodObject<Record<string, z.ZodType>>) {
  const fields = Object.entries(schema.shape).map(([key, field]) => {
    let current = field;
    let metadata: Record<string, unknown> = current.meta() ?? {};
    while (current instanceof z.ZodPipe && current.in instanceof z.ZodType) {
      current = current.in;
      metadata = { ...current.meta(), ...metadata };
    }
    const column = typeof metadata.databaseColumn === 'string'
      ? metadata.databaseColumn
      : key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    return { column, key, json: metadata.databaseEncoding === 'json' };
  });

  return (values: Record<string, unknown>): Record<string, unknown> => {
    const row: Record<string, unknown> = {};
    for (const { column, key, json } of fields) {
      if (!Object.hasOwn(values, key)) continue;
      const value = values[key];
      if (value === undefined) continue;
      row[column] = json && value !== null ? JSON.stringify(value) : value;
    }
    return row;
  };
}
