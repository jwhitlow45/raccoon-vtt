/** What the bench scripts reckon from a run's times. */

/** A row's median and largest time. */
export type Ms = { median: number; max: number };

/** The median and largest of a run's times, which hold at least one. */
export function stats(times: readonly number[]): Ms {
  const sorted = [...times].sort((a, b) => a - b);
  return { median: sorted[Math.floor(sorted.length / 2)]!, max: sorted[sorted.length - 1]! };
}

/** The value a share `q` of the way up the sorted values, and 0 when there are none: 0.5 is the median. */
export function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
}
