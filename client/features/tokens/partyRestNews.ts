import { useEffect, useRef } from "react";
import type { LogEntry } from "#shared/model.ts";
import { labelsOf } from "../../state/labels.ts";
import { useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { arrivals } from "../areas/reminders.ts";
import { useConfirmedSeq } from "../encounter/hooks.ts";
import { creatureName } from "../log/format.ts";

/** "Bree finished a Long Rest." or "3 characters finished a Long Rest.", as the DM who rested them and their players read it. */
export const restedText = (names: readonly string[]): string => `${names.length === 1 ? names[0]! : `${names.length} characters`} finished a Long Rest.`;

/** How soon after one line of a Long Rest the next one is still of the same rest. The party's goes as one op a character, which one page sends at once. */
export const REST_TOGETHER_MS = 1_000;

/**
 * What the lines of a moment tell a player of the party's Long Rest, or
 * null. No line says that the whole party rested: several characters who
 * finish at once did, and so did one beside the clock's own line of a Long
 * Rest. One character alone is that player's own doing or the DM's for that
 * sheet, which the log keeps. It reads the viewer's own copy of the lines,
 * so a creature they don't see resting is not counted.
 */
export function partyRestNews(lines: readonly LogEntry[], nameOf: (ref: { tokenId?: string; characterId?: string }) => string): string | null {
  const rested = new Map<string, string>();
  let clock = false;
  for (const { kind, data } of lines) {
    if (kind !== "event") continue;
    if (data?.type === "clock" && data.why === "longRest") clock = true;
    if (data?.type === "rest" && data.kind === "long") rested.set(data.characterId ?? data.tokenId ?? "", nameOf(data));
  }
  return rested.size > 1 || (rested.size === 1 && clock) ? restedText([...rested.values()]) : null;
}

/** Tells a player that the party finished a Long Rest, since their sheets change with no other word. `hidden` while the log is on screen, whose lines say it. */
export function usePartyRestNews(hidden: boolean): void {
  const log = useRoomView((s) => s.view?.log);
  const player = useRoomView((s) => s.you?.role === "player");
  const confirmedSeq = useConfirmedSeq();
  const ui = useRoomUi();
  const store = useRoomStore();
  const seen = useRef<Set<string> | null>(null);
  const held = useRef<{ lines: LogEntry[]; timer?: ReturnType<typeof setTimeout> }>({ lines: [] });
  const logShown = useRef(hidden);
  logShown.current = hidden;
  useEffect(() => {
    const now = held.current;
    return () => clearTimeout(now.timer);
  }, []);
  useEffect(() => {
    if (!log) return;
    const { seen: next, fresh } = arrivals(seen.current, log, confirmedSeq);
    seen.current = next;
    const lines = fresh.filter(({ data }) => (data?.type === "rest" && data.kind === "long") || (data?.type === "clock" && data.why === "longRest"));
    if (!player || lines.length === 0) return;
    held.current.lines.push(...lines);
    clearTimeout(held.current.timer);
    held.current.timer = setTimeout(() => {
      const told = held.current.lines.splice(0);
      const s = store.getState();
      if (!s.view || logShown.current) return;
      const names = { ...s.view, tokenLabels: labelsOf(s) };
      const text = partyRestNews(told, (ref) => creatureName(names, ref));
      if (text !== null) ui.notify(text, "info", undefined, undefined, true);
    }, REST_TOGETHER_MS);
  }, [log, confirmedSeq, player, ui, store]);
}
