import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { StoreApi } from "zustand/vanilla";
import { ATTACK_TOO_OLD, CRITICAL_SPENT, criticalAttack, criticalSpent } from "#shared/criticals.ts";
import { keptD20 } from "#shared/dice/roll.ts";
import type { LogEntry, LogEvent, RoomState } from "#shared/model.ts";
import { serverNow } from "../../state/timing.ts";
import { useRoomView } from "../../state/view.ts";
import { creatureKey, cutLabel } from "./options.ts";
import { useOption, useOptionStore, type OptionState, type SentAttack } from "./optionState.ts";
import { acceptsRollMode } from "./rollMode.ts";
import type { PanelRoll } from "./useDicePanel.ts";
import { useReceipts, type ReceiptState } from "./useReceipt.ts";

/*
 * The Critical chip of a weapon's or spell's row (docs/design/design-v1-roll-options.md 4.2).
 * A natural 20 presses it until its damage is rolled. A creature with several
 * attacks often rolls them all before their damage, so a later attack of the
 * same turn leaves it. One of another turn takes it back: a 20 whose damage
 * was never rolled here would otherwise double the dice of a later hit.
 *
 * Which 20s there are and which damage spent one is in the log, where the
 * damage names its attack (shared/criticals.ts), so this person's other page
 * and a reload show the same. The page adds only what the log cannot say: an
 * attack or a damage on its way, and what the chip was tapped for.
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

/** A roll as the panel sends it: `rows` are the Attack buttons' rows it is of, and `from` is the tag of the roll it repeats. */
export type AttackSent = { tag: string; rolls: readonly Pick<PanelRoll, "creature" | "label" | "formula" | "type" | "critical" | "modeEligible">[]; rows?: readonly string[]; from?: string };

/** Whether a roll says that it is damage, whose d20 and cut label can read as the attack's (attacksWith). */
function isDamage(roll: AttackSent["rolls"][number]): boolean {
  return roll.modeEligible === false || roll.type !== undefined || roll.critical === true;
}

/**
 * Notes an attack as it is sent, before its answer, so a Damage tapped while
 * it is still out never takes the Critical of an earlier turn. Repeated, it
 * is of the rows the first one was of. One of rows unknown here is noted by
 * each creature and label.
 */
export function noteAttack(store: StoreApi<OptionState>, state: Pick<RoomState, "tokens" | "encounter">, sent: AttackSent, answer: (tag: string) => ReceiptState | null): void {
  store.setState((s) => {
    const repeated = s.attacks.filter((a) => a.tag === sent.from).map((a) => a.key);
    const named = () => sent.rolls.flatMap((r) => (r.creature && r.label !== undefined && !isDamage(r) && acceptsRollMode(r.formula) ? [namedAttackKey(creatureKey(state, r.creature), r.label)] : []));
    const keys = sent.rows ?? (repeated.length > 0 ? repeated : named());
    if (keys.length === 0) return s;
    // Only an attack that landed takes one back for good. One still out may yet be refused.
    const over = (a: SentAttack, i: number) => a.over || s.attacks.slice(i + 1).some((later) => later.key === a.key && movedOn(a, later) && answer(later.tag)?.state === "committed");
    const attack = { tag: sent.tag, turn: turnOf(state.encounter), at: Date.now() };
    return { attacks: [...s.attacks.map((a, i) => (over(a, i) && !a.over ? { ...a, over: true as const } : a)), ...keys.map((key) => ({ ...attack, key }))] };
  });
}

/** The log as its viewer holds it, and whose attacks count. */
export type LogSeen = {
  /** The confirmed log, as the room reads the same one when a damage names its attack. */
  log: readonly LogEntry[];
  tokens: RoomState["tokens"];
  me: string | null;
  /** Whether a fight has a turn now. */
  fight: boolean;
  /** How far the server's clock, which stamps the log, is ahead of this page's, and when this page opened by its own, in ms. */
  ahead: number;
  opened: number;
};

/** A row's weapon as the log names it, or null where another weapon of the creature has the same name there. */
export type NamedWeapon = { creature: string; name: string } | null;

/** An attack of a row with its line, which one still out has none of. */
export type RowAttack = SentAttack & { line?: LogEntry };

/**
 * Whether a line is an attack with this weapon, a shared one included. A
 * damage can be a d20 too, and on an older line a long name cut its label to
 * the attack's: its type, its critical rule or the attack it spent says it
 * is none.
 */
function attacksWith(data: Extract<LogEvent, { type: "dice" }>, weapon: NonNullable<NamedWeapon>, tokens: RoomState["tokens"]): boolean {
  const label = cutLabel(weapon.name);
  return data.spent === undefined && data.rolls.some((r) => r.label === label && r.type === undefined && r.crit === undefined && keptD20(r) !== null && creatureKey({ tokens }, r) === weapon.creature);
}

/**
 * A row's attacks, oldest first: those this page sent (`sent`) and, in the
 * log's order with them, those this person made on another page or before a
 * reload. Where the log does not say when such a one is over, it counts
 * only in the fight that goes on, or from a minute before this page opened,
 * or a 20 of last week would press the chip.
 */
export function rowAttacks(sent: readonly SentAttack[], row: { attack: string; weapon: NamedWeapon }, seen: LogSeen, answer: (tag: string) => ReceiptState | null): RowAttack[] {
  const { weapon } = row;
  const named = weapon && namedAttackKey(weapon.creature, weapon.name);
  const own = new Map(sent.filter((a) => a.key === row.attack || a.key === named).map((a) => [a.tag, a]));
  const here = new Set(sent.map((a) => a.tag));
  const logged: RowAttack[] = [];
  const turns: string[] = [];
  let ofThisFight = 0;
  for (const line of seen.log) {
    const { data } = line;
    if (data?.type === "encounter") {
      turns.length = 0;
      ofThisFight = logged.length;
    } else if (data?.type === "turn") {
      // A turn taken back goes with those after it, and the one before it goes on.
      if (!data.back) turns.push(`${data.round}|${data.entryId}`);
      else turns.length = Math.max(0, turns.findLastIndex((t) => t.endsWith(`|${data.entryId}`)));
    } else if (data?.type === "dice" && data.tag !== undefined && data.by === seen.me) {
      const mine = own.get(data.tag);
      if (mine) {
        own.delete(data.tag);
        logged.push({ ...mine, line });
      } else if (weapon && !here.has(data.tag) && attacksWith(data, weapon, seen.tokens)) {
        logged.push({ tag: data.tag, key: row.attack, turn: turns.at(-1) ?? null, at: Date.parse(line.at) - seen.ahead, line });
      }
    }
  }
  const counts = (a: RowAttack, i: number) => here.has(a.tag) || (seen.fight && i >= ofThisFight && a.turn !== null) || a.at >= seen.opened - OVER_MS;
  // This page's own that the log holds no more came before all it holds, and those without an answer after.
  const gone: RowAttack[] = [];
  const out: RowAttack[] = [];
  for (const a of own.values()) {
    const landed = a.over ? null : answer(a.tag);
    if (landed?.state === "committed") gone.push({ ...a, ...(landed.lines[0] ? { line: landed.lines[0] } : {}) });
    else (a.over ? gone : out).push(a);
  }
  return [...gone, ...logged.filter(counts), ...out];
}

/** Whether a damage sent for a critical hit ended it: on its way or rolled it did, and refused only where that hit is over. */
function ended(damage: ReceiptState | null): boolean {
  if (damage === null || damage.state === "unknown") return false;
  return damage.state !== "refused" || damage.message === CRITICAL_SPENT || damage.message === ATTACK_TOO_OLD;
}

/**
 * A row's critical hits whose damage is still to roll, oldest first, those
 * the chip let go here among them. A refused attack was never made, so it
 * takes nothing back. An attack of several creatures rolls its own damage, a
 * critical's too, so it presses none.
 */
export function criticalsWaiting(attacks: readonly RowAttack[], log: readonly LogEntry[], hits: OptionState["criticalHits"], answer: (tag: string) => ReceiptState | null): RowAttack[] {
  return attacks.filter((a, i) => {
    const batch = criticalAttack(a.line);
    if (batch === null || criticalSpent(log, batch)) return false;
    const damage = hits[a.tag]?.damage;
    if (damage !== undefined && ended(answer(damage))) return false;
    return !attacks.slice(i + 1).some((later) => movedOn(a, later) && answer(later.tag)?.state !== "refused");
  });
}

const NO_LOG: readonly LogEntry[] = [];
const NO_TOKENS: RoomState["tokens"] = {};

/**
 * A row's Critical. `press` is a tap on the chip: off, it lets every waiting
 * 20's go, so none presses it again. `rolled` is a damage of the row sent,
 * which ends the Critical pressed by hand and the oldest waiting 20's, so
 * two 20s before their damage each double one. `spends` is the line that
 * damage names: the 20's it ends, or, with the chip off, the one let go, so
 * that it is over on this person's other pages too. Refused, the damage
 * gives back what it took, unless the room says that the 20 is spent.
 */
export function useRowCritical(row: { key: string; attack: string; weapon: NamedWeapon }): { on: boolean; spends: string | undefined; press(on: boolean): void; rolled(tag: string): void } {
  const store = useOptionStore();
  const pressed = useOption((s) => s.critical[row.key]);
  const sent = useOption((s) => s.attacks);
  const hits = useOption((s) => s.criticalHits);
  // Read without a watch (useReceipt), since the chip shows no result: watched here, a roll again whose panel closed would lose its toast.
  const tracker = useReceipts();
  const answered = useSyncExternalStore(tracker.subscribe, tracker.version, tracker.version);
  const log = useRoomView((s) => (s.confirmed ?? s.view)?.log ?? NO_LOG);
  const tokens = useRoomView((s) => s.view?.tokens ?? NO_TOKENS);
  const me = useRoomView((s) => s.you?.memberId ?? null);
  const fight = useRoomView((s) => turnOf(s.view?.encounter ?? null) !== null);
  const serverOffset = useRoomView((s) => s.serverOffset);
  const { attack } = row;
  const { creature, name } = row.weapon ?? {};
  const { open, spent } = useMemo(() => {
    const answer = (tag: string) => tracker.state(tag);
    const weapon = creature === undefined || name === undefined ? null : { creature, name };
    const seen = { log, tokens, me, fight, ahead: serverNow({ serverOffset }) - Date.now(), opened: performance.timeOrigin };
    const attacks = rowAttacks(sent, { attack, weapon }, seen, answer);
    const isSpent = (a: RowAttack) => {
      const batch = criticalAttack(a.line);
      return batch !== null && criticalSpent(log, batch);
    };
    return { open: criticalsWaiting(attacks, log, hits, answer), spent: new Set(attacks.filter((a) => !a.over && isSpent(a)).map((a) => a.tag)) };
    // The answers are read from the tracker, and `answered` moves with each.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent, hits, tracker, answered, attack, creature, name, log, tokens, me, fight, serverOffset]);
  // The log drops old lines, a 20's and its damage's too, so this page keeps that its own 20 was spent, or it would light it again.
  useEffect(() => {
    if (sent.some((a) => !a.over && spent.has(a.tag))) store.setState((s) => ({ attacks: s.attacks.map((a) => (spent.has(a.tag) ? { ...a, over: true as const } : a)) }));
  }, [store, sent, spent]);
  const waiting = open.filter((a) => !hits[a.tag]?.letGo);
  const refused = typeof pressed === "string" ? tracker.state(pressed) : null;
  const byHand = pressed === true || (refused?.state === "refused" && refused.message !== CRITICAL_SPENT);
  const on = byHand || waiting.length > 0;
  const next = waiting[0] ?? open[0];
  return {
    on,
    // One the log holds no more is too old for the room to check, and its damage goes as one pressed by hand.
    spends: next?.line && log.includes(next.line) ? next.line.id : undefined,
    press: (to) =>
      store.setState((s) => {
        if (to) return { critical: { ...s.critical, [row.key]: true as const } };
        const { [row.key]: _was, ...critical } = s.critical;
        return { critical, criticalHits: { ...s.criticalHits, ...Object.fromEntries(waiting.map((a) => [a.tag, { ...s.criticalHits[a.tag], letGo: true as const }])) } };
      }),
    rolled: (tag) =>
      store.setState((s) => ({
        ...(on ? { critical: { ...s.critical, [row.key]: tag } } : {}),
        ...(next ? { criticalHits: { ...s.criticalHits, [next.tag]: { ...s.criticalHits[next.tag], damage: tag } } } : {}),
      })),
  };
}
