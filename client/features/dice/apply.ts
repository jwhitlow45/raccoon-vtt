import { useMemo } from "react";
import type { StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import { ALREADY_APPLIED, hpHolder, ROLL_TOO_OLD, type LandingsView } from "#shared/landings.ts";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { HpChange } from "#shared/protocol.ts";
import { partsText, type PartAmount } from "#shared/rules/typedDamage.ts";
import { listWords } from "#shared/text.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import type { Labels } from "../../lib/labels.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { displayName } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import { type OpAnswer, type OpRefusal, type RoomActions, type RoomView, type ToastSend } from "../../state/types.ts";
import { sheetOpen, type LocalUi } from "../../state/panels.ts";
import { useRoomActions, useRoomStore } from "../../state/view.ts";
import { reasonText } from "../resources/logic.ts";
import { hpOps, hpReach, hpTargets, sendHpEntry, unchangedWords, type HpAnswers, type HpTarget, type RoomCreatures } from "../tokens/groupHp.ts";
import type { HpFill } from "../tokens/hpDraft.ts";
import { parseHpInput } from "../tokens/hpInput.ts";
import type { HpChip } from "./options.ts";
import { landingsRoom, linesOn, rollHits, rollLine, type RollHits } from "./roomLandings.ts";
import { appliedAlready, appliedWords, applyTargets, chipKey, chipName, nextFrom, onView, rollChip, rollOrigin, type ApplyTarget, type ChipOrder, type KeptChips } from "./targets.ts";

/*
 * What a damage roll's "Apply to" chips do (QOL audit Q2), apart from the
 * row that draws them (ApplyTo.tsx), so a toast's buttons apply the same
 * way. The DM's chips apply at once, since the DM has Undo: one `actor.hp`
 * with the roll's parts, busy until the answer, then the creature's chip
 * stays in its place with a check and lands nothing more, so one roll
 * never lands twice on it. A player's chips fill the target's HP entry
 * instead, its preview showing before Apply (D-261106-174).
 *
 * Whom a roll has hit is the log's to say (roomLandings.ts), and the room
 * refuses a second landing that the presser was not told of
 * (docs/design/design-v1-one-roll-once.md).
 */

/** What the log cannot tell of applying one roll, and what its row last said, by the roll's key (targets.ts chipKey) for every surface that draws that roll's chips. */
export type RollApplied = {
  /** The creature a chip's press is on its way to, one at a time. */
  busy: string | null;
  /** Those an HP entry's or a group save's Apply is on its way to. */
  waits?: readonly string[];
  /** Whom the presses of this page were taken for. It counts for one the roll left no line on (appliedTo). */
  taken?: readonly string[];
  /** Whose answer never came, until a press was told so or the log shows the hit (wasLost), with the roll's lines on each as it was pressed. */
  lost?: Readonly<Record<string, readonly string[]>>;
  said: string | null;
  /** The applied creature last pressed, for the row's words, until the next press or landing. */
  again?: string;
  /** When More creatures was last pressed, on the page's clock (Event.timeStamp). */
  turnedAt?: number;
  /** The row's chip last pressed and when, on the same clock, so the second half of a double tap is no press of its own. */
  pressed?: { holder: string; at: number };
} & ChipOrder;
export type Applies = { rolls: Readonly<Record<string, RollApplied>> };

/** Per Room page, so a turn card folded and shown again, and the Dice panel beside it, show one roll's chips alike. */
export const applySlot = scopeSlot(() => createStore<Applies>(() => ({ rolls: {} })));

export const NOTHING_YET: RollApplied = { busy: null, said: null };

/** Words for a change whose answer was lost with the connection, as a roll's are (Roller.tsx). */
export const APPLY_UNKNOWN = "This may have happened. Check Chat.";
/** A chip whose creature left the map between the draw and the tap. */
export const APPLY_GONE = "That creature is no longer on the map.";
/** A change the store would not queue. */
export const APPLY_UNSENT = "That could not be sent.";
/** A press while another chip of the same roll waits on its answer, in the row or on a toast. */
export const APPLY_BUSY = "Already applying this roll.";
/** What an entry and a group save say of a roll the room can no longer check. */
export const APPLY_OLD = "That roll is too old to check, so nothing changed.";

/** What applying needs, none of it a component's, so a toast's button, which outlives every surface, applies the same way. */
export type ApplyEnv = {
  room(): Pick<RoomView, "view" | "confirmed" | "you">;
  actions: Pick<RoomActions, "dispatch" | "newId">;
  applies: StoreApi<Applies>;
};

/** One roll's record, or an empty one. */
export function rollApplied(applies: StoreApi<Applies>, key: string): RollApplied {
  return applies.getState().rolls[key] ?? NOTHING_YET;
}

/** Changes what `next` names, drops what it sets to undefined, and keeps the rest, since each part of the record has its own writers. */
export function patchRoll(applies: StoreApi<Applies>, key: string, next: Partial<RollApplied>): void {
  applies.setState((s) => {
    const all = { ...(s.rolls[key] ?? NOTHING_YET), ...next };
    return { rolls: { ...s.rolls, [key]: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as RollApplied } };
  });
}

/** The row's own words go: the applied creature pressed, and a refusal. */
const NO_WORDS = { again: undefined, said: null };

/** Whether More creatures was pressed just before `at`, so a press now is the rest of that one, whichever chip it meets. */
function justTurned(roll: RollApplied, at: number): boolean {
  return roll.turnedAt !== undefined && at - roll.turnedAt < PRESS_AGAIN_MS;
}

/** Whether this creature's chip was pressed just before `at`. The answer can come between the two halves of a double tap, and the chip then stands there checked, or free again. */
function justPressed(roll: RollApplied, holder: string, at: number): boolean {
  return roll.pressed?.holder === holder && at - roll.pressed.at < PRESS_AGAIN_MS;
}

/** Whether the roll is on its way to this creature, from a chip, an HP entry or a group save. */
export function onItsWay(roll: RollApplied, holder: string): boolean {
  return roll.busy === holder || roll.waits?.includes(holder) === true;
}

/**
 * Whom a roll counts as applied to on this page: whom the log shows it on,
 * then whom a press of this page was taken for though the roll left no line
 * there, such as a creature that was dead already, or the second of two
 * tokens that are one. A line that an Undo took back is a line still, so
 * the creature is free again.
 */
export function appliedTo(room: LandingsView | null, key: string, roll: RollApplied): RollHits {
  const bare = (roll.taken ?? []).filter((holder) => linesOn(room, key, holder).length === 0);
  return new Map([...rollHits(room, key), ...bare.map((holder) => [holder, []] as const)]);
}

/** The same, as the page and its room stand now. */
export function appliedNow(env: Pick<ApplyEnv, "room" | "applies">, key: string): RollHits {
  return appliedTo(landingsRoom(env.room()), key, rollApplied(env.applies, key));
}

/** Whether an answer about this creature never came, no press was told so since, and no line of the roll has come there either. */
function wasLost(room: LandingsView | null, key: string, roll: RollApplied, holder: string): boolean {
  const then = roll.lost?.[holder];
  return then !== undefined && linesOn(room, key, holder).every((id) => then.includes(id));
}

/** The creatures that keep their chips whatever the roll offers now: those it is applied to, and those it is on its way to. */
export function keptChips(roll: RollApplied, applied: RollHits): KeptChips {
  return new Set([...(roll.busy !== null ? [roll.busy] : []), ...(roll.waits ?? []), ...applied.keys()]);
}

/** Keeps the order the chips were drawn in, for the next draw on any surface (targets.ts stableTargets). Writes only a change. */
export function keepOrder(applies: StoreApi<Applies>, key: string, order: readonly string[], from: string | undefined): void {
  const was = rollApplied(applies, key);
  const old = was.order ?? [];
  if (was.from === from && old.length === order.length && old.every((holder, i) => holder === order[i])) return;
  patchRoll(applies, key, { order, from });
}

/**
 * More creatures: the next four in the order, or the first four again, the
 * four now on view returned for their words. It applies nothing. Null, and
 * nothing changes, for a second press too soon after the first, so a
 * double tap never skips four, and while a chip on view is busy, so a
 * refusal never stands under other creatures than its own. `at` is the
 * press's time (Event.timeStamp).
 */
export function turnChips(applies: StoreApi<Applies>, key: string, targets: readonly ApplyTarget[], at: number): { shown: ApplyTarget[]; start: boolean } | null {
  const was = rollApplied(applies, key);
  if (justTurned(was, at)) return null;
  if (onView(targets, was.from).some((t) => onItsWay(was, t.holder))) return null;
  const from = nextFrom(targets, was.from);
  patchRoll(applies, key, { ...NO_WORDS, from, turnedAt: at });
  return { shown: onView(targets, from), start: from === undefined };
}

/** An applied creature's name as this device reads it today, by its token. None once no token of it is in view, as when a player loses sight of it. */
function nameToday(holder: string, view: Pick<RoomState, "tokens">, labels: Labels): string | null {
  const token = Object.values(view.tokens).find((t) => hpHolder(t) === holder);
  return token ? displayName(token, labels) : null;
}

/** The row's visible line: what an applied chip's press says, else a refusal or that another chip waits, else whom the roll is applied to, whichever four are on view. Empty for none. Only a refusal is an error. */
export function rowLine(roll: RollApplied, applied: RollHits, view: Pick<RoomState, "tokens">, labels: Labels): { text: string; error: boolean } {
  const name = roll.again !== undefined && applied.has(roll.again) && nameToday(roll.again, view, labels);
  if (name) return { text: appliedAlready(name), error: false };
  if (roll.said !== null) return { text: roll.said, error: roll.said !== APPLY_BUSY };
  const names = [...applied.keys()].flatMap((holder) => nameToday(holder, view, labels) ?? []);
  return { text: names.length > 0 ? appliedWords(names) : "", error: false };
}

/** What a page may say of each creature a control asks to apply the roll to. While one press is on its way to a creature no second one goes there, whatever else is known of it. */
export type Claim = { free: string[]; landed: string[]; going: string[]; lost: string[] };

/**
 * What an Apply's words told of the creatures it named: the roll's landings
 * there, and those it is applied to or was lost on with no landing to show.
 * The next Apply is the go-ahead for just these, and sends the landings
 * along, so the room holds it to what was said.
 */
export type Told = { ids: readonly string[]; bare: readonly string[] };
export const TOLD_NOTHING: Told = { ids: [], bare: [] };

/** How each of these creatures stands for a press now, one that the last words told of counted as free. */
export function standing(env: Pick<ApplyEnv, "room" | "applies">, key: string, holders: readonly string[], told: Told = TOLD_NOTHING): Claim {
  const room = landingsRoom(env.room());
  const roll = rollApplied(env.applies, key);
  const applied = appliedNow(env, key);
  const out: Claim = { free: [], landed: [], going: [], lost: [] };
  for (const holder of new Set(holders)) {
    const ids = applied.get(holder);
    const untold = ids !== undefined && (ids.length > 0 ? !ids.every((id) => told.ids.includes(id)) : !told.bare.includes(holder));
    const kind = onItsWay(roll, holder) ? "going" : untold ? "landed" : wasLost(room, key, roll, holder) && !told.bare.includes(holder) ? "lost" : "free";
    out[kind].push(holder);
  }
  return out;
}

/** Up to two creatures by name, else how many. */
function whom(names: readonly string[]): string {
  return names.length > 2 ? `${names.length} of these creatures` : names.join(" and ");
}

/** What an Apply that sent nothing, or not to everyone, says of the creatures it left out, and what the next one may go ahead with. Null `told` where it may not. `over`: nor may any later one, since the roll is too old to check, and `away` says so where the entry no longer stands for those creatures. */
export type Ask = { words: string; told: Told | null; over?: true; away?: string };

/** An Apply's words on these creatures, a sentence for each kind, or null for none. `applied` is whom the roll is applied to now. */
export function askAbout(applied: RollHits, left: Omit<Claim, "free">, nameOf: (holder: string) => string): Ask | null {
  const named = (holders: readonly string[]) => whom(holders.map(nameOf));
  const said = [
    ...(left.landed.length > 0 ? [`Already applied to ${named(left.landed)}.`] : []),
    ...(left.going.length > 0 ? [`Already applying to ${named(left.going)}.`] : []),
    ...(left.lost.length > 0 ? [`This may have happened to ${named(left.lost)}. Check Chat.`] : []),
  ];
  if (said.length === 0) return null;
  const told = [...left.landed, ...left.lost];
  const idsOn = (holder: string) => applied.get(holder) ?? [];
  const bare = [...left.lost, ...left.landed.filter((holder) => idsOn(holder).length === 0)];
  return { words: said.join(" "), told: told.length > 0 ? { ids: told.flatMap(idsOn), bare } : null };
}

/** What a chip or a toast's button says of a creature whose answer was lost, before a press that sends. */
export function lostWords(name: string): string {
  return `This may have happened to ${name}. Check Chat, then press again.`;
}

/**
 * Marks a press on its way to these creatures, for every surface, and
 * returns what takes its answers once all of them are in. Only then does
 * one write say what became of each. An answer that was lost is settled by
 * the log where that shows a line which was not there at the press.
 */
export function onTheWay(env: Pick<ApplyEnv, "room" | "applies">, key: string, holders: readonly string[], as: "chip" | "apply"): (answerOf: (holder: string) => OpAnswer) => { taken: string[]; lost: string[] } {
  const roll = rollApplied(env.applies, key);
  const then = Object.fromEntries(holders.map((holder) => [holder, linesOn(landingsRoom(env.room()), key, holder)]));
  // An entry's or a save's Apply is the next press after a chip that was turned away, so those words go. A refusal's stand until it lands.
  patchRoll(env.applies, key, as === "chip" ? { ...NO_WORDS, busy: holders[0]! } : { ...(roll.said === APPLY_BUSY ? NO_WORDS : {}), waits: [...(roll.waits ?? []), ...holders] });
  return (answerOf) => {
    const room = landingsRoom(env.room());
    const now = rollApplied(env.applies, key);
    const lost = holders.filter((holder) => answerOf(holder) === "unknown" && linesOn(room, key, holder).every((id) => then[holder]!.includes(id)));
    const taken = holders.filter((holder) => answerOf(holder) !== "refused" && !lost.includes(holder));
    const waits = now.waits?.filter((holder) => !holders.includes(holder));
    patchRoll(env.applies, key, {
      // A hit that lands takes the row's words with it, but for those of a press it turned away meanwhile: that one hit nobody, and the check on another chip does not say so.
      ...(taken.length > 0 && now.said !== APPLY_BUSY ? NO_WORDS : {}),
      ...(lost.length > 0 ? { again: undefined, said: APPLY_UNKNOWN } : {}),
      ...(as === "chip" ? { busy: null } : { waits: waits?.length ? waits : undefined }),
      ...(taken.length > 0 ? { taken: [...new Set([...(now.taken ?? []), ...taken])] } : {}),
      lost: Object.fromEntries([...Object.entries(now.lost ?? {}).filter(([holder]) => !taken.includes(holder)), ...lost.map((holder) => [holder, then[holder]!] as const)]),
    });
    return { taken, lost };
  };
}

/** What became of one press: whom it was taken for, whom the room said the roll had hit already, on whom it could no longer check it, whose answer was lost, and every other refusal. */
type Heard = { taken: string[]; met: string[]; old: string[]; lost: string[]; refusals: OpRefusal[]; answers: HpAnswers };

/**
 * Sends a roll's change to creatures it is free to go to, one op each, and
 * tells `done` once every answer is in. Each op names the landings there
 * that the presser was told of. False, and nothing is on its way, where the
 * store queued none. Quiet, since `done` says why one was refused.
 */
function sendRoll(env: ApplyEnv, key: string, line: string, targets: readonly HpTarget[], change: HpChange, crit: boolean, as: "chip" | "apply", told: Told, done: (heard: Heard) => void): boolean {
  const on = rollHits(landingsRoom(env.room()), key);
  const holders = targets.map((t) => t.holder);
  const settle = onTheWay(env, key, holders, as);
  const queued = sendHpEntry(env.actions, targets, change, crit, {
    roll: { line, landed: (holder) => told.ids.filter((id) => on.get(holder)?.includes(id)) },
    quiet: true,
    done: (answers) => {
      const refusedFor = (words: string) => holders.filter((holder) => answers.get(holder)!.refusal?.message === words);
      const refusals = [...answers.values()].flatMap(({ refusal }) => (refusal && refusal.message !== ALREADY_APPLIED && refusal.message !== ROLL_TOO_OLD ? [refusal] : []));
      done({ ...settle((holder) => answers.get(holder)!.answer), met: refusedFor(ALREADY_APPLIED), old: refusedFor(ROLL_TOO_OLD), refusals, answers });
    },
  });
  if (queued.length === 0) settle(() => "refused");
  return queued.length > 0;
}

/**
 * What one Apply of an entry came to, once every answer is in: whether any
 * creature took it, what it says of those left out, that it changed nobody
 * (groupHp.ts unchangedWords), and the refusals that nothing has said yet.
 * The entry has nothing to go ahead with where `ask.told` is null.
 */
export type EntryHeard = { taken: boolean; ask: Ask | null; unchanged: string | null; refusals: OpRefusal[] };

/** What an entry says where its change left everyone it went to as they were, by the room as it stands at the answers. */
function nobodyChanged(env: ApplyEnv, targets: readonly HpTarget[], change: HpChange, answers: HpAnswers): string | null {
  const room = env.room().confirmed as RoomCreatures | null;
  return room && unchangedWords(targets, change, answers, room);
}

/** An HP entry's amount that no roll is linked to, sent as it stands. The store says why one was refused. False where it queues nothing. */
export function sendTypedEntry(env: ApplyEnv, targets: readonly HpTarget[], change: HpChange, crit: boolean, done: (heard: EntryHeard) => void): boolean {
  const queued = sendHpEntry(env.actions, targets, change, crit, {
    done: (answers) => done({ taken: [...answers.values()].some(({ answer }) => answer === "taken"), ask: null, unchanged: nobodyChanged(env, targets, change, answers), refusals: [] }),
  });
  return queued.length > 0;
}

/**
 * An HP entry filled from a chip, sent as the entry sends any change, to
 * the creatures the roll is free to land on (standing). `told` is what the
 * last words told, when this Apply is the go-ahead for them. The creatures
 * it goes to are busy on every surface until every answer is in, and then
 * `done` hears what became of it. With nobody free it sends nothing and
 * returns what it says of them, and where the store queues nothing it is
 * unsent. A group entry sends one op per creature. A roll too old to check
 * goes to nobody, and no later press sends it: its words say how to type
 * the amount for those it left out.
 */
export function sendFilledEntry(env: ApplyEnv, targets: readonly HpTarget[], change: HpChange, crit: boolean, chip: HpChip, told: Told | null, done: (heard: EntryHeard) => void): "sent" | "unsent" | Ask {
  const key = chipKey(chip);
  const { all, nameOf } = reachedBy(targets, change, crit);
  const claimed = standing(env, key, all.map((t) => t.holder), told ?? undefined);
  const tooOld = (to: readonly string[], left: string | undefined): Ask => {
    const typed = `${typedAs(change, chip)}${crit && all.some((t) => t.atZero && to.includes(t.holder)) ? " and press Crit" : ""}`;
    const before = left ? `${left} ` : "";
    const away = `${before}${oldOn(to.map(nameOf), typed)}`;
    return { words: to.length === all.length ? `${before}${APPLY_OLD} To apply it, type ${typed}.` : away, away, told: null, over: true };
  };
  const line = rollLine(landingsRoom(env.room()), key);
  const ask = askAbout(appliedNow(env, key), claimed, nameOf);
  if (line === undefined) {
    const to = claimed.free.length > 0 ? claimed.free : [...claimed.landed, ...claimed.lost];
    return to.length > 0 ? tooOld(to, ask?.words) : (ask ?? "unsent");
  }
  if (claimed.free.length === 0) return ask ?? "unsent";
  const sent = sendRoll(env, key, line, all.filter((t) => claimed.free.includes(t.holder)), change, crit, "apply", told ?? TOLD_NOTHING, ({ taken, met, old, lost, refusals, answers }) => {
    const left = askAbout(appliedNow(env, key), { landed: [...claimed.landed, ...met], going: claimed.going, lost: [...claimed.lost, ...lost] }, nameOf);
    const others = taken.length > 0 && left ? { words: `${left.words} Sent to the others only.`, told: null } : left;
    // One hit can push the roll itself out of a full log, and the next one is then refused.
    done({ taken: taken.length > 0, ask: old.length > 0 ? tooOld(old, others?.words) : others, unchanged: taken.length > 0 ? nobodyChanged(env, targets, change, answers) : null, refusals });
  });
  return sent ? "sent" : "unsent";
}

/** A change as it is typed by hand: damage with its types, so that a resistance counts, and healing with a plus. */
function typedAs(change: HpChange, chip: HpChip): string {
  return change.kind === "damage" && change.parts ? typedParts(change.parts) : `${change.kind === "heal" ? "+" : ""}${chip.amount}`;
}

/**
 * Damage as it is typed by hand, with its types. An untyped part stands
 * last, since a type word behind it would take it along. Alone it would be
 * a final number that no resistance counts for, so a type that came to 0
 * stays in front of it.
 */
export function typedParts(parts: readonly PartAmount[]): string {
  const bare = parts.reduce((sum, { type, amount }) => sum + (type ? 0 : amount), 0);
  const typed = parts.filter(({ type }) => type);
  const dealt = typed.filter(({ amount }) => amount > 0);
  return partsText([...(dealt.length > 0 || bare === 0 ? dealt : typed.slice(0, 1)), ...(bare > 0 ? [{ amount: bare }] : [])]);
}

/** What is said of some of an entry's creatures, whose roll is too old to check: all by name, since they are to be picked apart from the others. */
function oldOn(names: readonly string[], amount: string): string {
  return `That roll is too old to check, so nothing changed for ${listWords(names)}. To apply it, select ${names.length === 1 ? names[0]! : "them"} alone and type ${amount}.`;
}

/** Whom hpOps sends a change to, in its order: it skips what an entry leaves out and a second token of one holder. */
function reachedBy(targets: readonly HpTarget[], change: HpChange, crit: boolean): { all: HpTarget[]; nameOf(holder: string): string } {
  const all = hpReach(targets).filter((t) => hpOps([t], change, crit).length > 0);
  return { all, nameOf: (holder) => all.find((t) => t.holder === holder)!.name };
}

/** Says a creature's answer was lost, once, so the next press may send. Null where nothing was lost. */
function tellLost(env: ApplyEnv, key: string, to: ApplyTarget): string | null {
  const roll = rollApplied(env.applies, key);
  if (!wasLost(landingsRoom(env.room()), key, roll, to.holder)) return null;
  const { [to.holder]: _told, ...lost } = roll.lost!;
  patchRoll(env.applies, key, { again: undefined, said: lostWords(to.name), lost });
  return lostWords(to.name);
}

/**
 * The DM's chip: the roll's damage to one creature at once, through the HP
 * entry's own path (groupHp.ts sendHpEntry), so its defenses count as in
 * the entry and a critical hit on a creature at 0 HP counts as the entry's
 * ticked Crit. Resolves null once the server took it, or the words of why
 * not. A press on a creature the roll is applied to, while it is on its way
 * there, or while another chip of the roll waits, sends nothing and says
 * so, so a toast's chip keeps its toast rather than closing it with nothing
 * applied. One whose last answer was lost says that first, and the press
 * after it sends. Where another device's hit was first, the room says so
 * and the chip is checked by the log.
 */
export function applyNow(env: ApplyEnv, chip: HpChip, to: ApplyTarget): Promise<string | null> {
  const key = chipKey(chip);
  const { view, you } = env.room();
  const roll = rollApplied(env.applies, key);
  const say = (words: string) => {
    patchRoll(env.applies, key, { again: undefined, said: words });
    return words;
  };
  const already = () => appliedAlready((view && nameToday(to.holder, view, labelsOf({ view, you }))) ?? to.name);
  if (onItsWay(roll, to.holder)) return Promise.resolve(APPLY_BUSY);
  if (standing(env, key, [to.holder]).landed.length > 0) return Promise.resolve(already());
  if (roll.busy !== null) return Promise.resolve(APPLY_BUSY);
  const lost = tellLost(env, key, to);
  if (lost !== null) return Promise.resolve(lost);
  const token = view?.tokens[to.tokenId];
  if (!view || !you || !token) return Promise.resolve(say(APPLY_GONE));
  const line = rollLine(landingsRoom(env.room()), key);
  if (line === undefined) return Promise.resolve(say(ROLL_TOO_OLD));
  const parsed = parseHpInput(String(chip.amount), "damage", chip);
  if (!parsed.ok) return Promise.resolve(say(parsed.error));
  const targets = hpTargets([token], { role: you.role, memberId: you.memberId, characters: view.characters, playersApplyDamage: view.meta.settings.playersApplyDamage, labels: labelsOf({ view, you }) });
  if (hpOps(targets, parsed.change, chip.critical).length === 0) return Promise.resolve(say(APPLY_UNSENT));
  return new Promise((resolve) => {
    const sent = sendRoll(env, key, line, targets, parsed.change, chip.critical, "chip", TOLD_NOTHING, ({ taken, met, old, lost: unknown, refusals }) => {
      if (taken.length > 0) return resolve(null);
      if (unknown.length > 0) return resolve(APPLY_UNKNOWN);
      if (old.length > 0) return resolve(say(ROLL_TOO_OLD));
      if (met.length === 0) return resolve(say(reasonText(refusals[0])));
      // An Undo can come in the same message, and then the chip is free and the room's own words tell what the press met.
      if (standing(env, key, met).landed.length > 0) patchRoll(env.applies, key, { again: to.holder, said: null });
      else say(ALREADY_APPLIED);
      resolve(already());
    });
    if (!sent) resolve(say(APPLY_UNSENT));
  });
}

/**
 * The rolled amounts an entry still offers for these creatures. A roll on
 * its way to anyone is left out until its answer, and so is one that is
 * applied to every creature the entry holds, whichever device did it and
 * whichever of its lines this one has in view.
 */
export function offeredChips(chips: readonly HpChip[], rolls: Applies["rolls"], room: LandingsView | null, targets: readonly HpTarget[]): HpChip[] {
  const reach = hpReach(targets);
  return chips.filter((chip) => {
    const key = chipKey(chip);
    const roll = rolls[key] ?? NOTHING_YET;
    if (roll.busy !== null || roll.waits !== undefined) return false;
    const applied = appliedTo(room, key, roll);
    return reach.length === 0 || !reach.every((t) => applied.has(t.holder));
  });
}

/**
 * A player's chip: select the creature alone, open its bar, and fill its
 * HP entry there (hpDraft.ts HpFill). On a phone the open sheet closes so
 * the bar shows, and the field takes no focus, so the keyboard stays down.
 */
export function fillEntry(ui: RoomUi, local: LocalUi, askFill: (fill: HpFill) => void, chip: HpChip, to: ApplyTarget): void {
  askFill({ tokenId: to.tokenId, chip, focus: !isCoarsePointer() });
  if (local.multi) ui.setMultiSelect(false);
  ui.tap(to.tokenId);
  if (sheetOpen(local)) ui.closeSheets();
}

/**
 * A press on a row's chip, by pointer or key. One the roll is applied to
 * only says so, for the DM and a player alike, and one on its way does
 * nothing, since it already shows it is busy. Any other applies at once for
 * the DM (applyNow), and for a player fills the HP entry (`fill`). While
 * another chip of the roll waits, the row says so until the next press, or
 * until a refusal of that chip has words of its own. One whose last answer
 * was lost says that first. A press just after one on the same chip is the
 * rest of it, whatever the answer between them was, and does nothing. So
 * does one just after More creatures, since the names changed under it. A
 * toast's button needs no guard against that: a toast has no More creatures,
 * so its names never change.
 * `at` is the press's time (Event.timeStamp).
 */
export function pressChip(env: ApplyEnv, chip: HpChip, to: ApplyTarget, fill: () => void, at: number): void {
  const key = chipKey(chip);
  const roll = rollApplied(env.applies, key);
  if (justTurned(roll, at) || justPressed(roll, to.holder, at) || onItsWay(roll, to.holder)) return;
  patchRoll(env.applies, key, { pressed: { holder: to.holder, at } });
  if (standing(env, key, [to.holder]).landed.length > 0) return patchRoll(env.applies, key, { again: to.holder, said: null });
  if (env.room().you?.role !== "dm") {
    if (tellLost(env, key, to) !== null) return;
    patchRoll(env.applies, key, NO_WORDS);
    return fill();
  }
  if (roll.busy !== null) return patchRoll(env.applies, key, { again: undefined, said: APPLY_BUSY });
  void applyNow(env, chip, to);
}

/** The env the room's hooks give, for a surface that applies. */
export function useApplyEnv(): ApplyEnv {
  const store = useRoomStore();
  const actions = useRoomActions();
  const applies = useScoped(applySlot);
  return useMemo(() => ({ room: () => store.getState(), actions, applies }), [store, actions, applies]);
}

/**
 * A toast's chips for someone else's damage roll on the DM's device, taken
 * when the toast comes: the same ranking as every other surface, each a
 * ToastSend that applies at once and keeps the toast until its answer.
 * None for a player, whose chips show only under their own rolls
 * (D-261106-119), or where the roll is no damage.
 */
export function toastChips(env: ApplyEnv, lines: readonly LogEntry[], at: { sceneId: string | null; selected: readonly string[] }): ToastSend[] {
  const { view, you } = env.room();
  const chip = rollChip(lines);
  if (!view || !you || you.role !== "dm" || !chip) return [];
  const applied = new Set(appliedNow(env, chipKey(chip)).keys());
  return applyTargets({ labels: labelsOf({ view, you }), view, you, sceneId: at.sceneId, origin: rollOrigin(lines), selected: at.selected, leave: applied }).map((to) => {
    // The second half of a double tap gets the first's answer, so the toast goes on saying it and nothing is sent.
    let last: { at: number; answer: Promise<string | null> } | null = null;
    const send = () => {
      const now = performance.now();
      if (last === null || now - last.at >= PRESS_AGAIN_MS) last = { at: now, answer: applyNow(env, chip, to) };
      return last.answer;
    };
    return { label: to.name, name: chipName(chip, to.name, true), send };
  });
}
