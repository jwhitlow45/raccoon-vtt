import { useMemo, useSyncExternalStore } from "react";
import type { StoreApi } from "zustand/vanilla";
import { keptD20 } from "#shared/dice/roll.ts";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { serverNow } from "../../state/timing.ts";
import { useRoomView } from "../../state/view.ts";
import { rollsOf } from "./logic.ts";
import { creatureKey, critical, cutLabel, loggedRowTag } from "./options.ts";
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
 * as one. What this page did not send itself, on this person's other device
 * or before a reload, it reads back from the log.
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

/** What a row's attacks and damage are known by in the log: its creature's key, its name, and the names of the creature's other rows with damage. */
export type LoggedRow = { creature: string; name: string; others: readonly string[] };

/** The log as this page has it, and whose lines count. */
export type LogSeen = {
  log: readonly LogEntry[];
  tokens: RoomState["tokens"];
  me: string;
  /** Whether a fight has a turn now. */
  fight: boolean;
  /** How far the server's clock, which stamps the log, is ahead of this page's, and when this page opened by its own, in ms. */
  ahead: number;
  opened: number;
};

/**
 * A row's attacks in the order the log has them, this page's own (`sent`)
 * with those it did not send, and the lines of the latter. A damage of the
 * row that this page did not send ends the 20s before it: a critical one
 * the oldest, as `take` does, and a plain one all of them, since whoever
 * rolled it had let them go. An attack of a fight that is over, or of none,
 * counts only from a minute before this page opened, or one of last week
 * would press the chip. This page's own that the log no longer holds are
 * over, as the damage that ended them may have gone from it too.
 */
export function withLogged(sent: readonly SentAttack[], keys: { attack: string; named: string | null }, row: LoggedRow, seen: LogSeen, answer: (tag: string) => ReceiptState | null): { attacks: SentAttack[]; lines: ReadonlyMap<string, LogEntry[]> } {
  const own = new Map(sent.filter((a) => a.key === keys.attack || a.key === keys.named).map((a) => [a.tag, a]));
  const attacks: SentAttack[] = [];
  const lines = new Map<string, LogEntry[]>();
  // The places in `attacks` of the 20s that still wait, oldest first.
  let waiting: number[] = [];
  let turns: string[] = [];
  let ofThisFight = 0;
  const made = (attack: SentAttack, twenty: boolean) => {
    waiting = waiting.filter((i) => !movedOn(attacks[i]!, attack));
    if (twenty && attack.alone && !attack.over) waiting.push(attacks.length);
    attacks.push(attack);
  };
  for (const line of seen.log) {
    const { data } = line;
    if (line.kind !== "event" || !data) continue;
    if (data.type === "encounter") {
      turns = [];
      ofThisFight = attacks.length;
    } else if (data.type === "turn") {
      // A turn taken back goes with those after it, and the one before it goes on.
      if (!data.back) turns.push(`${data.round}|${data.entryId}`);
      else turns = turns.slice(0, Math.max(0, turns.findLastIndex((t) => t.endsWith(`|${data.entryId}`))));
    } else if (data.type === "dice" && data.tag !== undefined) {
      const mine = own.get(data.tag);
      if (mine) {
        own.delete(mine.tag);
        made(mine, critical(data.rolls[0]));
        continue;
      }
      if (data.by !== seen.me || answer(data.tag) !== null) continue;
      const rolls = data.rolls.filter((r) => creatureKey(seen, r) === row.creature);
      const first = rolls[0];
      if (!first) continue;
      if (rolls.some((r) => r.label === cutLabel(row.name) && !r.save && !r.initiative && keptD20(r) !== null)) {
        lines.set(data.tag, [line]);
        made({ tag: data.tag, key: keys.attack, alone: data.rolls.length === 1 && (data.part ?? 0) === 0, turn: turns.at(-1) ?? null, at: Date.parse(line.at) - seen.ahead }, critical(first));
        continue;
      }
      const creature = first.tokenId !== undefined ? { tokenId: first.tokenId } : { characterId: first.characterId! };
      if (loggedRowTag([line], { by: seen.me, creature, name: row.name, others: row.others, kind: "damage", after: 0 }) === null) continue;
      const ended = first.crit !== undefined ? 1 : waiting.length;
      for (const i of waiting.splice(0, ended)) attacks[i] = { ...attacks[i]!, over: true };
    }
  }
  const counts = (a: SentAttack, i: number) => !lines.has(a.tag) || (seen.fight && i >= ofThisFight && a.turn !== null) || a.at >= seen.opened - OVER_MS;
  return {
    attacks: [...attacks.map((a, i) => (counts(a, i) ? a : { ...a, over: true as const })), ...[...own.values()].filter((a) => answer(a.tag)?.state !== "committed")],
    lines,
  };
}

/**
 * A row's Critical. `press` is a tap on the chip: off, it lets every waiting
 * 20's go, so none presses it again. `take` is a damage rolled with it: one
 * pressed by hand and the oldest waiting 20's are over, and two 20s before
 * their damage each double one.
 */
export function useRowCritical(row: { key: string; attack: string; named: string | null; logged?: LoggedRow | null }): { on: boolean; press(on: boolean): void; take(): void } {
  const store = useOptionStore();
  const byHand = useOption((s) => s.critical[row.key] === true);
  const attacks = useOption((s) => s.attacks);
  // Read without a watch (useReceipt), since the chip shows no result: watched here, a roll again whose panel closed would lose its toast.
  const tracker = useReceipts();
  const answered = useSyncExternalStore(tracker.subscribe, tracker.version, tracker.version);
  const log = useRoomView((s) => s.view?.log);
  const tokens = useRoomView((s) => s.view?.tokens);
  const me = useRoomView((s) => s.you?.memberId);
  const fight = useRoomView((s) => turnOf(s.view?.encounter ?? null) !== null);
  const serverOffset = useRoomView((s) => s.serverOffset);
  const { creature, name } = row.logged ?? {};
  const others = row.logged?.others.join("\n");
  const actions = useMemo(() => {
    const waiting = (from: readonly SentAttack[]) => {
      const answer = (tag: string) => tracker.state(tag);
      if (creature === undefined || name === undefined || !log || !tokens || me === undefined) return criticalsWaiting(from, row.attack, row.named, answer);
      const seen: LogSeen = { log, tokens, me, fight, ahead: serverNow({ serverOffset }) - Date.now(), opened: performance.timeOrigin };
      const all = withLogged(from, { attack: row.attack, named: row.named }, { creature, name, others: others ? others.split("\n") : [] }, seen, answer);
      return criticalsWaiting(all.attacks, row.attack, row.named, (tag) => {
        const lines = all.lines.get(tag);
        return lines ? { state: "committed", lines } : answer(tag);
      });
    };
    const letGo = (count?: number) =>
      store.setState((s) => {
        const { [row.key]: _was, ...critical } = s.critical;
        const over = new Map(waiting(s.attacks).slice(0, count).map((a) => [a.tag, { ...a, over: true as const }]));
        const here = new Set(s.attacks.map((a) => a.tag));
        // One read from the log is kept from here on. First, so it is never a later attack than any of this page's.
        return { critical, attacks: [...[...over.values()].filter((a) => !here.has(a.tag)), ...s.attacks.map((a) => (over.get(a.tag)?.key === a.key ? over.get(a.tag)! : a))] };
      });
    return {
      waiting,
      press: (on: boolean) => (on ? store.setState((s) => ({ critical: { ...s.critical, [row.key]: true as const } })) : letGo()),
      take: () => letGo(1),
    };
  }, [store, tracker, row.key, row.attack, row.named, creature, name, others, log, tokens, me, fight, serverOffset]);
  const waits = useMemo(() => actions.waiting(attacks).length > 0, [actions, attacks, answered]);
  return { on: byHand || waits, press: actions.press, take: actions.take };
}
