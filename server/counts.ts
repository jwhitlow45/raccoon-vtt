/** Adds to a count kept per key, and drops the key once its count is back at 0, so a map of them holds only what is in use. */
export function bump(map: Map<string, number>, key: string, delta: number): void {
  const next = (map.get(key) ?? 0) + delta;
  if (next <= 0) map.delete(key);
  else map.set(key, next);
}
