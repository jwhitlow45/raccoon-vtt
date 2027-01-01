import { useMemo } from "react";
import type { StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import { ALREADY_APPLIED, ROLL_TOO_OLD, type LandingsView } from "#shared/landings.ts";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { HpChange } from "#shared/protocol.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import type { Labels } from "../../lib/labels.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { displayName } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import { sheetOpen, type LocalUi, type OpAnswer, type OpRefusal, type RoomActions, type RoomView, type ToastSend } from "../../state/types.ts";
import { useRoomActions, useRoomStore } from "../../state/view.ts";
import { reasonText } from "../resources/logic.ts";
import { hpOps, hpReach, hpTargets, sendHpEntry, unchangedWords, type HpAnswers, type HpTarget, type RoomCreatures } from "../tokens/groupHp.ts";
import type { HpFill } from "../tokens/hpDraft.ts";
import { parseHpInput } from "../tokens/hpInput.ts";
import type { HpChip } from "./options.ts";
import { landingsRoom, linesOn, rollHits, rollLine, type RollHit } from "./roomLandings.ts";
import { appliedAlready, appliedWords, applyTargets, chipKey, chipName, holderOf, nextFrom, onView, rollChip, rollOrigin, type ApplyTarget, type ChipOrder, type KeptChips } from "./targets.ts";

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

/** What the log cannot tell of applying one roll, and what its row last said, by the roll's key (targets.ts rollKey) for every surface that draws that roll's chips. */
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

/** A roll as a page knows it: its key here, and the batch its dice and its landings keep. */
export type RollRef = { key: string; batch: string | undefined };

export function chipRoll(chip: HpChip): RollRef {
  return { key: chipKey(chip), batch: chip.batch };
}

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
export function appliedTo(room: LandingsView | null, batch: string | undefined, roll: RollApplied): RollHit[] {
  const bare = (roll.taken ?? []).filter((holder) => linesOn(room, batch, holder).length === 0);
  return [...rollHits(room, batch), ...bare.map((holder) => ({ holder, ids: [] }))];
}

/** The same, as the page and its room stand now. */
export function appliedNow(env: Pick<ApplyEnv, "room" | "applies">, ref: RollRef): RollHit[] {
  return appliedTo(landingsRoom(env.room()), ref.batch, rollApplied(env.applies, ref.key));
}

/** Whether an answer about this creature never came, no press was told so since, and no line of the roll has come there either. */
function wasLost(room: LandingsView | null, batch: string | undefined, roll: RollApplied, holder: string): boolean {
  const then = roll.lost?.[holder];
  return then !== undefined && linesOn(room, batch, holder).every((id) => then.includes(id));
}

/** The creatures that keep their chips whatever the roll offers now: those it is applied to, and those it is on its way to. */
export function keptChips(roll: RollApplied, applied: readonly RollHit[]): KeptChips {
  return new Set([...(roll.busy !== null ? [roll.busy] : []), ...(roll.waits ?? []), ...applied.map((hit) => hit.holder)]);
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
  const token = Object.values(view.tokens).find((t) => holderOf(t) === holder);
  return token ? displayName(token, labels) : null;
}

/** The row's visible line: what an applied chip's press says, else a refusal or that another chip waits, else whom the roll is applied to, whichever four are on view. Empty for none. Only a refusal is an error. */
export function rowLine(roll: RollApplied, applied: readonly RollHit[], view: Pick<RoomState, "tokens">, labels: Labels): { text: string; error: boolean } {
  const name = applied.some((hit) => hit.holder === roll.again) && nameToday(roll.again!, view, labels);
  if (name) return { text: appliedAlready(name), error: false };
  if (roll.said !== null) return { text: roll.said, error: roll.said !== APPLY_BUSY };
  const names = applied.flatMap((hit) => nameToday(hit.holder, view, labels) ?? []);
  return { text: names.length > 0 ? appliedWords(names) : "", error: false };
}

/** What a page may say of each creature a control asks to apply the roll to. While one press is on its way to a creature no second one goes there, whatever else is known of it. */
export type Claim = { free: string[]; landed: string[]; going: string[]; lost: string[] };

/**
 * What an Apply's words told of the creatures it named: the roll's landings
 * there, and those it is applied to or was lost on with no landing to show.
 * The next Apply is the go-ahead for just these, and sends the landings
 * along, so the room holds it to what was said. `old` is a roll too old to
 * check, whose amount then goes out as a typed one.
 */
export type Told = { ids: readonly string[]; bare: readonly string[]; old?: true };
export const TOLD_NOTHING: Told = { ids: [], bare: [] };
export const TOLD_OLD: Told = { ...TOLD_NOTHING, old: true };

/** How each of these creatures stands for a press now, one that the last words told of counted as free. */
export function standing(env: Pick<ApplyEnv, "room" | "applies">, ref: RollRef, holders: readonly string[], told: Told = TOLD_NOTHING): Claim {
  const room = landingsRoom(env.room());
  const roll = rollApplied(env.applies, ref.key);
  const applied = new Map(appliedNow(env, ref).map((hit) => [hit.holder, hit.ids]));
  const out: Claim = { free: [], landed: [], going: [], lost: [] };
  for (const holder of new Set(holders)) {
    const ids = applied.get(holder);
    const untold = ids !== undefined && (ids.length > 0 ? !ids.every((id) => told.ids.includes(id)) : !told.bare.includes(holder));
    const kind = onItsWay(roll, holder) ? "going" : untold ? "landed" : wasLost(room, ref.batch, roll, holder) && !told.bare.includes(holder) ? "lost" : "free";
    out[kind].push(holder);
  }
  return out;
}

/** Up to two creatures by name, else how many. */
function whom(names: readonly string[]): string {
  return names.length > 2 ? `${names.length} of these creatures` : names.join(" and ");
}

/** What an Apply that sent nothing, or not to everyone, says of the creatures it left out, and what the next one may go ahead with. Null `told` where it may not. */
export type Ask = { words: string; told: Told | null };

/** An Apply's words on these creatures, a sentence for each kind, or null for none. `applied` is whom the roll is applied to now. */
export function askAbout(applied: readonly RollHit[], left: Omit<Claim, "free">, nameOf: (holder: string) => string): Ask | null {
  const named = (holders: readonly string[]) => whom(holders.map(nameOf));
  const said = [
    ...(left.landed.length > 0 ? [`Already applied to ${named(left.landed)}.`] : []),
    ...(left.going.length > 0 ? [`Already applying to ${named(left.going)}.`] : []),
    ...(left.lost.length > 0 ? [`This may have happened to ${named(left.lost)}. Check Chat.`] : []),
  ];
  if (said.length === 0) return null;
  const told = [...left.landed, ...left.lost];
  const idsOn = (holder: string) => applied.find((hit) => hit.holder === holder)?.ids ?? [];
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
export function onTheWay(env: Pick<ApplyEnv, "room" | "applies">, ref: RollRef, holders: readonly string[], as: "chip" | "entry" | "save"): (answerOf: (holder: string) => OpAnswer) => { taken: string[]; lost: string[] } {
  const roll = rollApplied(env.applies, ref.key);
  const then = Object.fromEntries(holders.map((holder) => [holder, linesOn(landingsRoom(env.room()), ref.batch, holder)]));
  // An entry's or a save's Apply is the next press after a chip that was turned away, so those words go. A refusal's stand until it lands.
  patchRoll(env.applies, ref.key, as === "chip" ? { ...NO_WORDS, busy: holders[0]! } : { ...(roll.said === APPLY_BUSY ? NO_WORDS : {}), waits: [...(roll.waits ?? []), ...holders] });
  return (answerOf) => {
    const room = landingsRoom(env.room());
    const now = rollApplied(env.applies, ref.key);
    const lost = holders.filter((holder) => answerOf(holder) === "unknown" && linesOn(room, ref.batch, holder).every((id) => then[holder]!.includes(id)));
    const taken = holders.filter((holder) => answerOf(holder) !== "refused" && !lost.includes(holder));
    const waits = now.waits?.filter((holder) => !holders.includes(holder));
    patchRoll(env.applies, ref.key, {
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

/** What became of one press: whom it was taken for, whom the room said the roll had hit already, whose answer was lost, and every refusal. */
type Heard = { taken: string[]; met: string[]; lost: string[]; refusals: OpRefusal[]; answers: HpAnswers };

/**
 * Sends a roll's change to creatures it is free to go to, one op each, and
 * tells `done` once every answer is in. Each op names the landings there
 * that the presser was told of. False, and nothing is on its way, where the
 * store queued none. Quiet, since `done` says why one was refused.
 */
function sendRoll(env: ApplyEnv, ref: RollRef, line: string, targets: readonly HpTarget[], change: HpChange, crit: boolean, as: "chip" | "entry", told: Told, done: (heard: Heard) => void): boolean {
  const on = new Map(rollHits(landingsRoom(env.room()), ref.batch).map((hit) => [hit.holder, hit.ids]));
  const holders = targets.map((t) => t.holder);
  const settle = onTheWay(env, ref, holders, as);
  const queued = sendHpEntry(env.actions, targets, change, crit, {
    roll: { line, landed: (holder) => told.ids.filter((id) => on.get(holder)?.includes(id)) },
    quiet: true,
    done: (answers) => {
      const met = holders.filter((holder) => answers.get(holder)!.refusal?.message === ALREADY_APPLIED);
      done({ ...settle((holder) => answers.get(holder)!.answer), met, refusals: refusalsOf(answers), answers });
    },
  });
  if (queued.length === 0) settle(() => "refused");
  return queued.length > 0;
}

function refusalsOf(answers: HpAnswers): OpRefusal[] {
  return [...answers.values()].flatMap(({ refusal }) => refusal ?? []);
}

/**
 * What one Apply of an entry came to, once every answer is in: whether any
 * creature took it, what it says of those left out, that it changed nobody
 * (groupHp.ts unchangedWords), and the refusals that nothing has said yet.
 * The entry has nothing to go ahead with where `ask.told` is null.
 */
export type EntryHeard = { taken: boolean; ask: Ask | null; unchanged: string | null; refusals: OpRefusal[] };

/** Reads the room as a press goes out, and returns what the entry says once it is answered, where the room took all of it and nobody is changed. */
function nobodyChanged(env: ApplyEnv, targets: readonly HpTarget[], change: HpChange): (answers: HpAnswers) => string | null {
  const before = env.room().confirmed;
  return (answers) => {
    const after = env.room().confirmed;
    if (!before || !after || ![...answers.values()].every(({ answer }) => answer === "taken")) return null;
    return unchangedWords(targets.filter((t) => answers.has(t.holder)), change, before as RoomCreatures, after as RoomCreatures);
  };
}

/** An HP entry's amount that no roll is linked to, sent as it stands. The store says why one was refused. False where it queues nothing. */
export function sendTypedEntry(env: ApplyEnv, targets: readonly HpTarget[], change: HpChange, crit: boolean, done: (heard: EntryHeard) => void): boolean {
  const unchanged = nobodyChanged(env, targets, change);
  return sendHpEntry(env.actions, targets, change, crit, { done: (answers) => done({ taken: [...answers.values()].some(({ answer }) => answer === "taken"), ask: null, unchanged: unchanged(answers), refusals: [] }) }).length > 0;
}

/**
 * An HP entry filled from a chip, sent as the entry sends any change, to
 * the creatures the roll is free to land on (standing). `told` is what the
 * last words told, when this Apply is the go-ahead for them. The creatures
 * it goes to are busy on every surface until every answer is in, and then
 * `done` hears what became of it. With nobody free it sends nothing and
 * returns what it says of them, and where the store queues nothing it is
 * unsent. A group entry sends one op per creature.
 */
export function sendFilledEntry(env: ApplyEnv, targets: readonly HpTarget[], change: HpChange, crit: boolean, chip: HpChip, told: Told | null, done: (heard: EntryHeard) => void): "sent" | "unsent" | Ask {
  const ref = chipRoll(chip);
  const line = rollLine(landingsRoom(env.room()), ref.batch);
  if (line === undefined) return { words: APPLY_OLD, told: TOLD_OLD };
  // Whom hpOps sends to, in its order: it skips what an entry leaves out and a second token of one holder.
  const all = hpReach(targets).filter((t) => hpOps([t], change, crit).length > 0);
  const nameOf = (holder: string) => all.find((t) => t.holder === holder)!.name;
  const claimed = standing(env, ref, all.map((t) => t.holder), told ?? undefined);
  if (claimed.free.length === 0) return askAbout(appliedNow(env, ref), claimed, nameOf) ?? "unsent";
  const unchanged = nobodyChanged(env, targets, change);
  const sent = sendRoll(env, ref, line, all.filter((t) => claimed.free.includes(t.holder)), change, crit, "entry", told ?? TOLD_NOTHING, ({ taken, met, lost, refusals, answers }) => {
    const old = refusals.some((r) => r.message === ROLL_TOO_OLD);
    const ask = askAbout(appliedNow(env, ref), { landed: [...claimed.landed, ...met], going: claimed.going, lost: [...claimed.lost, ...lost] }, nameOf);
    const others = refusals.filter((r) => r.message !== ALREADY_APPLIED && r.message !== ROLL_TOO_OLD);
    if (taken.length > 0) done({ taken: true, ask: ask && { words: `${ask.words} Sent to the others only.`, told: null }, unchanged: unchanged(answers), refusals: others });
    else done({ taken: false, ask: old ? { words: APPLY_OLD, told: TOLD_OLD } : ask, unchanged: null, refusals: others });
  });
  return sent ? "sent" : "unsent";
}

/** Says a creature's answer was lost, once, so the next press may send. Null where nothing was lost. */
function tellLost(env: ApplyEnv, ref: RollRef, to: ApplyTarget): string | null {
  const roll = rollApplied(env.applies, ref.key);
  if (!wasLost(landingsRoom(env.room()), ref.batch, roll, to.holder)) return null;
  const { [to.holder]: _told, ...lost } = roll.lost!;
  patchRoll(env.applies, ref.key, { again: undefined, said: lostWords(to.name), lost });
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
  const ref = chipRoll(chip);
  const { view, you } = env.room();
  const roll = rollApplied(env.applies, ref.key);
  const say = (words: string) => {
    patchRoll(env.applies, ref.key, { again: undefined, said: words });
    return words;
  };
  const already = () => appliedAlready((view && nameToday(to.holder, view, labelsOf({ view, you }))) ?? to.name);
  if (onItsWay(roll, to.holder)) return Promise.resolve(APPLY_BUSY);
  if (standing(env, ref, [to.holder]).landed.length > 0) return Promise.resolve(already());
  if (roll.busy !== null) return Promise.resolve(APPLY_BUSY);
  const lost = tellLost(env, ref, to);
  if (lost !== null) return Promise.resolve(lost);
  const token = view?.tokens[to.tokenId];
  if (!view || !you || !token) return Promise.resolve(APPLY_GONE);
  const line = rollLine(landingsRoom(env.room()), ref.batch);
  if (line === undefined) return Promise.resolve(say(ROLL_TOO_OLD));
  const parsed = parseHpInput(String(chip.amount), "damage", chip);
  if (!parsed.ok) return Promise.resolve(parsed.error);
  const targets = hpTargets([token], { role: you.role, memberId: you.memberId, characters: view.characters, playersApplyDamage: view.meta.settings.playersApplyDamage, labels: labelsOf({ view, you }) });
  if (hpOps(targets, parsed.change, chip.critical).length === 0) return Promise.resolve(say(APPLY_UNSENT));
  return new Promise((resolve) => {
    const sent = sendRoll(env, ref, line, targets, parsed.change, chip.critical, "chip", TOLD_NOTHING, ({ taken, met, lost: unknown, refusals }) => {
      if (taken.length > 0) return resolve(null);
      if (unknown.length > 0) return resolve(APPLY_UNKNOWN);
      if (met.length === 0) return resolve(say(reasonText(refusals[0])));
      // An Undo can come in the same message, and then the chip is free and the room's own words tell what the press met.
      if (standing(env, ref, met).landed.length > 0) patchRoll(env.applies, ref.key, { again: to.holder, said: null });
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
    const roll = rolls[chipKey(chip)] ?? NOTHING_YET;
    if (roll.busy !== null || roll.waits !== undefined) return false;
    const applied = new Set(appliedTo(room, chip.batch, roll).map((hit) => hit.holder));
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
  const ref = chipRoll(chip);
  const roll = rollApplied(env.applies, ref.key);
  if (justTurned(roll, at) || justPressed(roll, to.holder, at) || onItsWay(roll, to.holder)) return;
  patchRoll(env.applies, ref.key, { pressed: { holder: to.holder, at } });
  if (standing(env, ref, [to.holder]).landed.length > 0) return patchRoll(env.applies, ref.key, { again: to.holder, said: null });
  if (env.room().you?.role !== "dm") {
    if (tellLost(env, ref, to) !== null) return;
    patchRoll(env.applies, ref.key, NO_WORDS);
    return fill();
  }
  if (roll.busy !== null) return patchRoll(env.applies, ref.key, { again: undefined, said: APPLY_BUSY });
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
  const applied = new Set(appliedNow(env, chipRoll(chip)).map((hit) => hit.holder));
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
