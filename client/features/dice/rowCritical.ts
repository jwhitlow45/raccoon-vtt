import { useMemo, useSyncExternalStore } from "react";
import type { StoreApi } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { rollsOf } from "./logic.ts";
import { creatureKey, critical, cutLabel } from "./options.ts";
import { useOption, useOptionStore, type OptionState, type SentAttack } from "./optionState.ts";
import { acceptsRollMode } from "./rollMode.ts";
import type { PanelRoll } from "./useDicePanel.ts";
import { useReceipts, type ReceiptState } from "./useReceipt.ts";

/*
 * The Critical chip of a weapon's or spell's row (docs/design/design-v1-roll-options.md 4.2).
 * A natural 20 presses it until its damage is rolled. A creature with several
 * attacks often rolls them all before their damage, so a later attack of the
 * same turn leaves it. One of another turn takes it back: a 20 whose damage
 * was never rolled here would otherwise double the dice of a later hit. So
 * it is worked out from the attacks sent, and only a press by hand is kept
 * as one.
 */

/** Out of a fight nothing says when an attack is over, so this long after it one is. */
const OVER_MS = 60_000;

/** The row of a creature's Attack button. */
export function attackRow(creature: string, roll: string): string {
  return `${creature}|${roll}|attack`;
}

/** Where an attack whose row this page does not know is kept, such as one from Recent rolls after a reload. */
export function namedAttackKey(creature: string, name: string): string {
  return `named|${creature}|${cutLabel(name)}`;
}

/**
 * The turn an attack is made in, or null out of a fight. It is the row and
 * its round, not combat/logic.ts's turnKey, which Previous and Next make
 * anew for the same turn. A player's fight leaves out a hidden creature's
 * row, so that turn has its round alone.
 */
function turnOf(encounter: RoomState["encounter"]): string | null {
  if (!encounter || (encounter.activeEntryId === null && !encounter.started)) return null;
  return `${encounter.round}|${encounter.activeEntryId ?? ""}`;
}

/** Whether the play has moved on from `attack` by the time of `later`, so its damage is not coming any more. */
function movedOn(attack: SentAttack, later: SentAttack): boolean {
  if (attack.turn !== null && later.turn !== null) return attack.turn !== later.turn;
  return later.at - attack.at > OVER_MS;
}

/** An attack as the panel sends it: `rows` are the Attack buttons' rows it is of, and `from` is the tag of the roll it repeats. */
export type AttackSent = { tag: string; rolls: readonly Pick<PanelRoll, "creature" | "label" | "formula">[]; rows?: readonly string[]; from?: string };

/**
 * Notes an attack as it is sent, before its answer, so a Damage tapped while
 * it is still out never takes the Critical of an earlier turn. Repeated, it
 * is of the rows the first one was of. One of rows unknown here is noted by
 * each creature and label.
 */
export function noteAttack(store: StoreApi<OptionState>, state: Pick<RoomState, "tokens" | "encounter">, sent: AttackSent, answer: (tag: string) => ReceiptState | null): void {
  store.setState((s) => {
    const repeated = s.attacks.filter((a) => a.tag === sent.from).map((a) => a.key);
    const named = () => sent.rolls.flatMap((r) => (r.creature && r.label !== undefined && acceptsRollMode(r.formula) ? [namedAttackKey(creatureKey(state, r.creature), r.label)] : []));
    const keys = sent.rows ?? (repeated.length > 0 ? repeated : named());
    if (keys.length === 0) return s;
    // Only an attack that landed takes one back for good. One still out may yet be refused.
    const over = (a: SentAttack, i: number) => a.over || s.attacks.slice(i + 1).some((later) => later.key === a.key && movedOn(a, later) && answer(later.tag)?.state === "committed");
    const attack = { tag: sent.tag, alone: sent.rolls.length === 1, turn: turnOf(state.encounter), at: Date.now() };
    return { attacks: [...s.attacks.map((a, i) => (over(a, i) && !a.over ? { ...a, over: true as const } : a)), ...keys.map((key) => ({ ...attack, key }))] };
  });
}

/**
 * A row's attacks whose Critical still waits for its damage, oldest first:
 * those of its Attack button and, unless another row of the creature has
 * its name, those known by the name alone (`named`). A refused attack
 * was never made, so it takes nothing back. An attack of several creatures
 * rolls its own damage, a critical's too, so it presses none.
 */
export function criticalsWaiting(attacks: readonly SentAttack[], row: string, named: string | null, answer: (tag: string) => ReceiptState | null): SentAttack[] {
  const mine = attacks.filter((a) => a.key === row || a.key === named);
  return mine.filter((a, i) => {
    if (!a.alone || a.over || mine.slice(i + 1).some((later) => movedOn(a, later) && answer(later.tag)?.state !== "refused")) return false;
    const landed = answer(a.tag);
    return landed?.state === "committed" && critical(rollsOf(landed.lines)[0]);
  });
}

/**
 * A row's Critical. `press` is a tap on the chip: off, it lets every waiting
 * 20's go, so none presses it again. `take` is a damage rolled with it: one
 * pressed by hand and the oldest waiting 20's are over, and two 20s before
 * their damage each double one.
 */
export function useRowCritical(row: { key: string; attack: string; named: string | null }): { on: boolean; press(on: boolean): void; take(): void } {
  const store = useOptionStore();
  const byHand = useOption((s) => s.critical[row.key] === true);
  const attacks = useOption((s) => s.attacks);
  // Read without a watch (useReceipt), since the chip shows no result: watched here, a roll again whose panel closed would lose its toast.
  const tracker = useReceipts();
  useSyncExternalStore(tracker.subscribe, tracker.version, tracker.version);
  const actions = useMemo(() => {
    const waiting = (from: readonly SentAttack[]) => criticalsWaiting(from, row.attack, row.named, (tag) => tracker.state(tag));
    const letGo = (count?: number) =>
      store.setState((s) => {
        const { [row.key]: _was, ...critical } = s.critical;
        const over = new Set(waiting(s.attacks).slice(0, count));
        return { critical, attacks: s.attacks.map((a) => (over.has(a) ? { ...a, over: true as const } : a)) };
      });
    return {
      waiting,
      press: (on: boolean) => (on ? store.setState((s) => ({ critical: { ...s.critical, [row.key]: true as const } })) : letGo()),
      take: () => letGo(1),
    };
  }, [store, tracker, row.key, row.attack, row.named]);
  return { on: byHand || actions.waiting(attacks).length > 0, press: actions.press, take: actions.take };
}
