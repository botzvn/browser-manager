export function safeJson(value: unknown, fallback: unknown): unknown {
  if (value && typeof value === "object") return value;

  try {
    return JSON.parse(String(value)) || fallback;
  } catch {
    return fallback;
  }
}


export function setIfPresent(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) target[key] = value;
}


export function isObject(item: unknown): item is Record<string, unknown> {
  return item !== null && typeof item === "object" && !Array.isArray(item);
}


export function mergeDeep(target: unknown, source: unknown): Record<string, unknown> {
  const output: Record<string, unknown> = Object.assign({}, target);
  if (!isObject(target) || !isObject(source)) return output;

  for (const key of Object.keys(source)) {
    const sourceValue = source[key];
    if (isObject(sourceValue)) {
      if (!(key in target)) output[key] = sourceValue;
      else output[key] = mergeDeep(target[key], sourceValue);
    } else {
      output[key] = sourceValue;
    }
  }

  return output;
}
