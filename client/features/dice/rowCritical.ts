import { useMemo, useSyncExternalStore } from "react";
import type { StoreApi } from "zustand/vanilla";
import type { DiceRoll, RoomState } from "#shared/model.ts";
import { rollsOf } from "./logic.ts";
import { creatureKey, critical, cutLabel } from "./options.ts";
import { useOption, useOptionStore, type OptionState, type SentAttack } from "./optionState.ts";
import { acceptsRollMode } from "./rollMode.ts";
import type { PanelRoll } from "./useDicePanel.ts";
import { useReceipts } from "./useReceipt.ts";

/*
 * The Critical chip of a weapon's or spell's row (docs/design/design-v1-roll-options.md 4.2).
 * A natural 20 presses it for its own attack alone, so it is read from the
 * row's newest attack and never kept as a press: kept, it stood until some
 * later Damage and doubled the dice of an attack that had missed.
 */

/** Where an attack that names no row is kept: a roll again from the newest line or Recent rolls, and a shared attack of several creatures. */
export function namedAttackKey(creature: string, name: string): string {
  return `named|${creature}|${cutLabel(name)}`;
}

/**
 * Notes an attack as it is sent, before its answer, so a Damage tapped while
 * it is still out never takes an earlier attack's Critical. `row` is the
 * Attack button's own row. Without it each roll of a creature is noted under
 * its label. Returns what takes the note back when the server refuses the
 * roll, since a refused attack was never made.
 */
export function noteAttack(store: StoreApi<OptionState>, state: Pick<RoomState, "tokens">, tag: string, rolls: readonly Pick<PanelRoll, "creature" | "label" | "formula">[], row?: string): () => void {
  const keys = row !== undefined ? [row] : rolls.flatMap((r) => (r.creature && r.label !== undefined && acceptsRollMode(r.formula) ? [namedAttackKey(creatureKey(state, r.creature), r.label)] : []));
  if (keys.length === 0) return () => undefined;
  const before = store.getState().attacks;
  const sent: SentAttack = { tag, n: Math.max(0, ...Object.values(before).map((a) => a.n)) + 1, alone: rolls.length === 1 };
  store.setState({ attacks: { ...before, ...Object.fromEntries(keys.map((key) => [key, sent])) } });
  return () =>
    store.setState((s) => {
      const attacks = { ...s.attacks };
      for (const key of keys) {
        if (attacks[key]?.tag !== tag) continue;
        const was = before[key];
        if (was) attacks[key] = was;
        else delete attacks[key];
      }
      return { attacks };
    });
}

/** A row's newest attack: its own Attack button's, or a later one sent under its name. */
export function newestAttack(attacks: OptionState["attacks"], row: string, named: string): SentAttack | null {
  const own = attacks[row] ?? null;
  const other = attacks[named] ?? null;
  return own && (!other || own.n > other.n) ? own : other;
}

/**
 * Whether a row's Critical is on. One pressed by hand stays until a Damage
 * takes it or a tap lets it go. Else the newest attack decides: a 20, until
 * its damage is rolled. An attack of several creatures rolls its own damage,
 * a critical's too, so it lets an earlier Critical go and presses none.
 */
export function criticalOn(mark: OptionState["critical"][string] | undefined, newest: SentAttack | null, rolls: readonly DiceRoll[]): boolean {
  if (mark === true) return true;
  return newest !== null && newest.alone && newest.tag !== mark && critical(rolls[0]);
}

/** A row's Critical and its setter. Let go, it is over for the newest attack too, so that attack's 20 never presses it again. */
export function useRowCritical(row: { key: string; attack: string; creature: string; name: string }): [boolean, (on: boolean) => void] {
  const store = useOptionStore();
  const mark = useOption((s) => s.critical[row.key]);
  const named = namedAttackKey(row.creature, row.name);
  const newest = useOption((s) => newestAttack(s.attacks, row.attack, named));
  // Read without a watch (useReceipt), since the chip shows no result: watched here, a roll again whose panel closed would lose its toast.
  const tracker = useReceipts();
  useSyncExternalStore(tracker.subscribe, tracker.version, tracker.version);
  const receipt = newest === null ? null : tracker.state(newest.tag);
  const on = criticalOn(mark, newest, receipt?.state === "committed" ? rollsOf(receipt.lines) : []);
  const set = useMemo(
    () => (next: boolean) =>
      store.setState((s) => {
        const { [row.key]: _was, ...critical } = s.critical;
        const over = newestAttack(s.attacks, row.attack, named)?.tag;
        return { critical: next ? { ...critical, [row.key]: true as const } : over !== undefined ? { ...critical, [row.key]: over } : critical };
      }),
    [store, row.key, row.attack, named],
  );
  return [on, set];
}
