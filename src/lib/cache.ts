// Last result of each read, kept for the session so switching projects or tabs
// paints the previous data at once while a fresh read runs (stale-while-revalidate).
// ponytail: unbounded Map, one entry per project/view/compare pair; add LRU if it grows.
const mem = new Map<string, unknown>();

export const cached = <T>(key: string): T | undefined => mem.get(key) as T | undefined;

export function remember<T>(key: string, value: T): T {
  mem.set(key, value);
  return value;
}
