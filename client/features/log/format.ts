import type { LogEntry } from "#shared/model.ts";

/** How log entries read on this device. */
export * from "#shared/logText.ts";

/** One row of the Log: its line, and how many secret rolls in a row it stands for, 1 for every other line. */
export type LogRow = { entry: LogEntry; times: number };

/**
 * The Log's rows, with one member's secret rolls in a row as one of them,
 * at the last one's time (docs/design/design-v1-roll-clarity.md P3). Only bare lines join, the
 * ones this viewer holds without their dice, so the count says nothing a
 * line for each would not. Any other row between them ends the run, and so
 * does each id in `seams`, the first line under a page that Show older or
 * Show newer brought, so a page never changes a row the reader already had.
 */
export function secretRuns(lines: readonly LogEntry[], seams: readonly string[] = []): LogRow[] {
  const rows: LogRow[] = [];
  const cuts = new Set(seams);
  for (const entry of lines) {
    const last = rows.at(-1);
    const by = secretBy(entry);
    if (last && by !== null && !cuts.has(entry.id) && secretBy(last.entry) === by) rows[rows.length - 1] = { entry, times: last.times + 1 };
    else rows.push({ entry, times: 1 });
  }
  return rows;
}

/** Who rolled a bare secret line, or null for any other line. */
function secretBy(entry: LogEntry): string | null {
  return entry.kind === "event" && entry.data?.type === "dice" && entry.data.rolls.length === 0 ? entry.data.by : null;
}
