import type { LogEntry } from "#shared/model.ts";
import { compareLogIds } from "#shared/keys.ts";
import { concentrationPrompt, endsConcentration, type ConcentrationPrompt } from "./logic.ts";

/*
 * What a tab goes on with after a reload: the concentration checks it still
 * showed. The Log alone can't say which are answered, since Passed leaves no
 * line in it, so a check another device or an earlier visit saw is history
 * here too. Kept in sessionStorage, which a reload of the same tab keeps
 * and a new tab starts without.
 */

/** The newest line of the Log the tab has read, and the lines whose checks it still shows. */
export type KeptChecks = { read: string; open: string[] };

export function checksKey(roomId: string, memberId: string): string {
  return `rvtt.checks.${roomId}.${memberId}`;
}

/**
 * The checks a page shows as it opens: those the tab had open, and any from
 * the lines it has not read, however long it was away. Not one whose
 * concentration a later line ends, though the creature may concentrate on
 * something new by now: Failed would end that instead.
 */
export function checksAgain(log: readonly LogEntry[], kept: KeptChecks | null): ConcentrationPrompt[] {
  if (!kept) return [];
  return log.flatMap((entry) => {
    const prompt = kept.open.includes(entry.id) || compareLogIds(entry.id, kept.read) > 0 ? concentrationPrompt(entry) : null;
    return prompt && !log.some((later) => compareLogIds(later.id, entry.id) > 0 && endsConcentration(later, prompt.about)) ? prompt : [];
  });
}

/** `key` is null where nothing is kept, as in "view as a player". */
export function loadChecks(key: string | null): KeptChecks | null {
  try {
    const raw: unknown = key ? JSON.parse(sessionStorage.getItem(key) ?? "null") : null;
    if (typeof raw !== "object" || raw === null) return null;
    const { read, open } = raw as Partial<Record<keyof KeptChecks, unknown>>;
    return typeof read === "string" && Array.isArray(open) ? { read, open: open.filter((id) => typeof id === "string") } : null;
  } catch {
    // Storage blocked, or a value this page can't read: the checks wait in the Log.
    return null;
  }
}

export function keepChecks(key: string | null, kept: KeptChecks): void {
  if (!key) return;
  try {
    sessionStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // As above.
  }
}
