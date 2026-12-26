import { useEffect, useRef, useSyncExternalStore } from "react";
import { hitOf, keptD20 } from "#shared/dice/roll.ts";
import { compareLogIds } from "#shared/keys.ts";
import { critSums, labelText, rollToastText } from "#shared/logText.ts";
import type { LogEntry } from "#shared/model.ts";
import { useRollToastsOn } from "../device/settings.ts";
import { useLogNames } from "../log/names.ts";
import type { ToastDie } from "../../state/types.ts";
import { useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { rollsOf, rollVerdict, type DiceLine } from "./logic.ts";
import { useReceipts, type ReceiptState } from "./useReceipt.ts";
import { toastChips, useApplyEnv } from "./apply.ts";

/**
 * Rolls as toasts (docs/design/design-v1-dice.md 8.5 and 8.7): someone else's
 * roll that arrives with its numbers after the page's first snapshot, one
 * toast per batch, while the Dice panel is not on screen or the roll has
 * creatures to apply it to, and this device shows others' rolls. A bare secret line shows none, nor does a request's
 * answer, which the DM's live card shows. And this device's own roll whose
 * surface closed before its answer, which nobody would see otherwise.
 */
const EMPTY_LOG: LogEntry[] = [];

/** Someone else's new dice lines with their numbers, grouped one batch to a toast, oldest first, as their log entries. */
export function othersRollLines(fresh: readonly LogEntry[], me: string): LogEntry[][] {
  const groups = new Map<string, LogEntry[]>();
  for (const entry of fresh) {
    const data = entry.data;
    if (entry.kind !== "event" || data?.type !== "dice" || data.by === me || data.rolls.length === 0) continue;
    const key = data.batch === undefined ? entry.id : `${data.by}|${data.batch}`;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return [...groups.values()];
}

/** Someone else's new dice lines with their numbers, grouped one batch to a toast, oldest first. */
export function othersRolls(fresh: readonly LogEntry[], me: string): DiceLine[][] {
  return othersRollLines(fresh, me).map(linesOf);
}

function linesOf(entries: readonly LogEntry[]): DiceLine[] {
  return entries.flatMap((e) => (e.data?.type === "dice" ? [e.data] : []));
}

/**
 * The die a toast of one D20 Test leads with (docs/design/design-v1-roll-animation.md 4):
 * an attack, a save, a check or initiative, read by its deciding d20. It
 * rings for a natural 20, or a critical hit against an AC, and is outlined
 * for a natural 1. Null for any other toast: damage, several rolls, or a
 * roll with no deciding d20.
 */
export function toastDie(lines: readonly DiceLine[]): ToastDie | null {
  const line = lines.length === 1 ? lines[0] : undefined;
  const roll = line?.rolls.length === 1 ? line.rolls[0] : undefined;
  const d20 = roll ? keptD20(roll) : null;
  if (!line || !roll || !d20) return null;
  const critical = line.ac !== undefined && hitOf(roll, line.ac) === "critical";
  return { face: d20.face, ring: d20.face === 20 || critical, fumble: d20.face === 1, verdict: rollVerdict(roll, line) };
}

/** How long a batch that toasted is remembered, so its later parts make no second toast. */
export const BATCH_REMEMBERED_MS = 10_000;

/**
 * The groups still to toast: one toast a batch, across frames too. A
 * group's batches usually land in one frame, but a resend or a busy server
 * can split them, and each later part would toast again. A batch is
 * remembered from its first part, and each later part keeps it remembered,
 * however its parts came. `seen` is the hook's own memory, `now` the clock.
 */
export function unseenGroups(groups: DiceLine[][], seen: Map<string, number>, now: number): DiceLine[][] {
  for (const [key, at] of seen) if (now - at > BATCH_REMEMBERED_MS) seen.delete(key);
  return groups.filter((lines) => {
    const first = lines[0];
    if (first?.batch === undefined) return true;
    const key = `${first.by}|${first.batch}`;
    const known = seen.has(key);
    seen.set(key, now);
    return !known;
  });
}

/** This device's own roll nobody saw land: its total, its refusal, or that it may have happened. */
export function ownResultText(state: Exclude<ReceiptState, { state: "sending" | "checking" }>): string {
  if (state.state === "refused") return state.text || state.message;
  if (state.state === "unknown") return "A roll may have happened. Check Chat.";
  const rolls = rollsOf(state.lines);
  const first = rolls[0];
  if (!first) return "Rolled. Its result is no longer in the log.";
  if (rolls.length > 1) return `Rolled ${rolls.length} times.`;
  return `Rolled ${first.total.toLocaleString("en-US")}${critSums([first])}${first.label ? `: ${labelText(first.label)}` : ""}.`;
}

/** Whether someone else's roll toasts. The Dice panel on screen shows it in Recent rolls, where nothing applies it, so a damage roll with its Apply to chips toasts over the panel too. */
export function rollToasts(diceShown: boolean, chips: readonly unknown[]): boolean {
  return !diceShown || chips.length > 0;
}

export function useRollToasts(diceShown: boolean): void {
  const on = useRollToastsOn();
  // The lines the server holds, never this device's own on their way: those borrow ids another's roll may come in under, which a reader past them would then skip. A view as a player has no other log than its own.
  const log = useRoomView((s) => (s.confirmed ?? s.view)?.log ?? EMPTY_LOG);
  const loaded = useRoomView((s) => s.view !== null);
  const me = useRoomView((s) => s.you?.memberId ?? "");
  const names = useLogNames();
  const ui = useRoomUi();
  const room = useRoomStore();
  // A damage roll's toast on the DM's device carries its Apply to chips (QOL audit Q2, ApplyTo.tsx toastChips).
  const env = useApplyEnv();
  /** The newest entry already read. Undefined until the first snapshot, whose lines are history, not news. */
  const read = useRef<string | null | undefined>(undefined);
  /** Batches already toasted, or shown while the panel was on screen, by when they were last heard of. */
  const batches = useRef(new Map<string, number>());

  useEffect(() => {
    if (!loaded) return;
    const latest = log.at(-1)?.id ?? null;
    if (read.current === undefined) {
      read.current = latest;
      return;
    }
    const since = read.current;
    const fresh = since === null ? log : log.filter((e) => compareLogIds(e.id, since) > 0);
    // Never back: a roll leaves a player's copy while its creature is hidden, and comes back under its old id, which is no news.
    if (fresh.length > 0) read.current = latest;
    // Remembered even when not toasted, so a later part of a group seen in the panel stays quiet once it closes.
    const entries = othersRollLines(fresh, me);
    const groups = entries.map(linesOf);
    const unseen = new Set(unseenGroups(groups, batches.current, Date.now()));
    if (!on) return;
    const at = room.getState();
    groups.forEach((lines, i) => {
      if (!unseen.has(lines)) return;
      const chips = toastChips(env, entries[i]!, { sceneId: at.sceneId, selected: at.local.selectedIds });
      if (!rollToasts(diceShown, chips)) return;
      ui.notify(rollToastText(lines, names), "info", toastDie(lines) ?? undefined, chips.length > 0 ? { label: "Apply to", buttons: chips } : undefined, true);
    });
  }, [loaded, log, on, diceShown, me, names, ui, room, env]);

  const tracker = useReceipts();
  const version = useSyncExternalStore(tracker.subscribe, tracker.version);
  useEffect(() => {
    // Only a roll the server took is in the log: a refusal or an unknown answer is not.
    for (const { state, quiet } of tracker.unannounced()) ui.notify(ownResultText(state), state.state === "refused" ? "error" : "info", undefined, undefined, state.state === "committed", quiet);
  }, [tracker, version, ui]);
}

/**
 * useRollToasts as a part of its own, drawn first in the Room page: the
 * hook reads the log, the tokens and the names, which most ops change, and
 * the page itself and all it holds would draw again with each.
 */
export function RollToasts(props: { diceShown: boolean }): null {
  useRollToasts(props.diceShown);
  return null;
}
