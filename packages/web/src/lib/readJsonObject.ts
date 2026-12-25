/** A saved JSON object, or {} when it is missing, damaged or something else. */
export function readJsonObject<T>(key: string): Record<string, T> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, T> : {};
  } catch {
    return {};
  }
}
