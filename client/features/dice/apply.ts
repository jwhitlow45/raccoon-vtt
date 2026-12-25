import { useMemo } from "react";
import type { StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { HpChange } from "#shared/protocol.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { sheetOpen, type LocalUi, type OpAnswer, type RoomActions, type ToastSend, type You } from "../../state/types.ts";
import type { RoomUi } from "../../state/store.ts";
import { useRoomActions, useRoomStore } from "../../state/view.ts";
import { reasonText } from "../resources/logic.ts";
import { hpOps, hpTargets, sendHpEntry, type HpTarget } from "../tokens/groupHp.ts";
import type { HpFill } from "../tokens/hpDraft.ts";
import { parseHpInput } from "../tokens/hpInput.ts";
import { useMarkChipApplied } from "./hpChips.ts";
import type { HpChip } from "./options.ts";
import { appliedAlready, appliedWords, applyTargets, chipKey, chipName, holderOf, nextFrom, onView, rollChip, rollOrigin, type ApplyTarget, type ChipOrder, type KeptChips } from "./targets.ts";
import { labelsOf } from "../../state/labels.ts";
import type { Labels } from "../../lib/labels.ts";
import { displayName } from "../../lib/scene.ts";

/*
 * What a damage roll's "Apply to" chips do (QOL audit Q2), apart from the
 * row that draws them (ApplyTo.tsx), so a toast's buttons apply the same
 * way. The DM's chips apply at once, since the DM has Undo: one `actor.hp`
 * with the roll's parts, busy until the answer, then the creature's chip
 * stays in its place with a check and lands nothing more, so one roll
 * never lands twice on it. A player's chips fill the target's HP entry
 * instead, its preview showing before Apply (D-261106-174).
 */

/**
 * A creature the roll landed on: its name then, and the token it was
 * pressed at, for its name today (nameToday). `by` is the group save's plan
 * that landed it, so an Undo of that outcome takes back this landing and no
 * other. A creature can have one of each.
 */
export type Landed = { holder: string; name: string; tokenId?: string; by?: string };

/** A creature whose answer never came, and the group save's plan that asked, where one did. */
export type Lost = { holder: string; by?: string };

/** One outcome a group save sent with a roll (groupSave/landings.ts): the save's own id, the roll's key, whom it damages and what became of it. */
export type SaveLanding = { id: string; key: string; to: readonly Landed[]; phase: "waits" | "landed" | "undone" | "lost" };

/** What became of applying one roll, kept by the roll's key (targets.ts rollKey) for every surface that draws that roll's chips. */
export type RollApplied = {
  applied: readonly Landed[];
  busy: string | null;
  /** The creatures an HP entry's or a group save's Apply is on its way to, one for each Apply that waits. */
  waits?: readonly string[];
  /** The creatures whose answer never came, until a press was told so. */
  lost?: readonly Lost[];
  /** How many times the roll landed on each creature or its answer was lost, so an Apply's words are never taken for a later landing or loss (Told). */
  news?: Readonly<Record<string, number>>;
  /** When each creature's lost answer was last said, on the page's clock (Event.timeStamp). */
  told?: Readonly<Record<string, number>>;
  said: string | null;
  /** The applied creature last pressed, for the row's words, until the next press or landing. */
  again?: string;
  /** When More creatures was last pressed, on the page's clock (Event.timeStamp). */
  turnedAt?: number;
  /** The row's chip last pressed and when, on the same clock, so the second half of a double tap is no press of its own. */
  pressed?: { holder: string; at: number };
} & ChipOrder;
export type Applies = {
  rolls: Readonly<Record<string, RollApplied>>;
  /** The group saves' outcomes, by plan. */
  outcomes?: Readonly<Record<string, SaveLanding>>;
};

/** Per Room page, so a turn card folded and shown again, and the Dice panel beside it, show one roll's chips alike. */
export const applySlot = scopeSlot(() => createStore<Applies>(() => ({ rolls: {} })));

export const NOTHING_YET: RollApplied = { applied: [], busy: null, said: null };

/** Words for a change whose answer was lost with the connection, as a roll's are (Roller.tsx). */
export const APPLY_UNKNOWN = "This may have happened. Check the log.";
/** A chip whose creature left the map between the draw and the tap. */
export const APPLY_GONE = "That creature is no longer on the map.";
/** A change the store would not queue. */
export const APPLY_UNSENT = "That could not be sent.";
/** A press while another chip of the same roll waits on its answer, in the row or on a toast. */
export const APPLY_BUSY = "Already applying this roll.";

/** What applying needs, none of it a component's, so a toast's button, which outlives every surface, applies the same way. */
export type ApplyEnv = {
  room(): { view: RoomState | null; you: You | null };
  actions: Pick<RoomActions, "dispatch" | "newId">;
  applies: StoreApi<Applies>;
  markApplied(lineIds: readonly string[]): void;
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
export const NO_WORDS = { again: undefined, said: null };

/**
 * What a hit that lands does to the row's words. They go, but for those of
 * a press it turned away meanwhile, which stand until the next press: that
 * press hit nobody, and the check on another chip does not say so.
 */
export function wordsOnLanding(roll: RollApplied): Partial<RollApplied> {
  return roll.said === APPLY_BUSY ? {} : NO_WORDS;
}

/** Whether More creatures was pressed just before `at`, so a press now is the rest of that one, whichever chip it meets. */
function justTurned(roll: RollApplied, at: number): boolean {
  return roll.turnedAt !== undefined && at - roll.turnedAt < PRESS_AGAIN_MS;
}

/** Whether this creature's chip was pressed just before `at`. The answer can come between the two halves of a double tap, and the chip then stands there checked, or free again. */
function justPressed(roll: RollApplied, holder: string, at: number): boolean {
  return roll.pressed?.holder === holder && at - roll.pressed.at < PRESS_AGAIN_MS;
}

/** Whether the roll landed on this creature, whichever control sent it. An Undo does not change that. */
export function hasLanded(roll: RollApplied, holder: string): boolean {
  return roll.applied.some((a) => a.holder === holder);
}

/** Whether the roll is on its way to this creature, from a chip, an HP entry or a group save. */
export function onItsWay(roll: RollApplied, holder: string): boolean {
  return roll.busy === holder || roll.waits?.includes(holder) === true;
}

/** Whether an answer about this creature never came, and no press was told so since. */
function wasLost(roll: RollApplied, holder: string): boolean {
  return roll.lost?.some((l) => l.holder === holder) === true;
}

/** The creatures that keep their chips whatever the roll offers now: those it landed on, and those it is on its way to. */
export function keptChips(roll: RollApplied): KeptChips {
  const kept = new Map<string, string | undefined>();
  if (roll.busy !== null) kept.set(roll.busy, undefined);
  for (const holder of roll.waits ?? []) kept.set(holder, undefined);
  for (const a of roll.applied) kept.set(a.holder, a.tokenId);
  return kept;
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

/** An applied creature's name as this device reads it today, by its token. The name it was applied under stands once no token of it is in view. */
export function nameToday(landed: Landed, view: Pick<RoomState, "tokens">, labels: Labels): string {
  const token = (landed.tokenId !== undefined ? view.tokens[landed.tokenId] : undefined) ?? Object.values(view.tokens).find((t) => holderOf(t) === landed.holder);
  return token ? displayName(token, labels) : landed.name;
}

/** The row's visible line: what an applied chip's press says, else a refusal or that another chip waits, else whom the roll landed on, whichever four are on view. Empty for none. Only a refusal is an error. */
export function rowLine(roll: RollApplied, view: Pick<RoomState, "tokens">, labels: Labels): { text: string; error: boolean } {
  const pressed = roll.again !== undefined ? roll.applied.find((a) => a.holder === roll.again) : undefined;
  if (pressed) return { text: appliedAlready(nameToday(pressed, view, labels)), error: false };
  if (roll.said !== null) return { text: roll.said, error: roll.said !== APPLY_BUSY };
  const once = roll.applied.filter((a, i) => roll.applied.findIndex((b) => b.holder === a.holder) === i);
  return { text: once.length > 0 ? appliedWords(once.map((a) => nameToday(a, view, labels))) : "", error: false };
}

/** What the roll's record says of each creature a control asks to apply the roll to. `landed` wins over the rest. */
export type Claim = { free: string[]; landed: string[]; going: string[]; lost: string[] };

/**
 * What an Apply's words said of each creature it kept back, as the record
 * stood then: its state, and how many landings and losses had come. The
 * next Apply is a go-ahead for a creature only while that still holds
 * (holds), so it never sends past a landing or a lost answer that no words
 * told of.
 */
export type Told = Readonly<Record<string, { kind: keyof Claim; news: number }>>;

function stateOf(roll: RollApplied, holder: string): Told[string] {
  const kind = hasLanded(roll, holder) ? "landed" : onItsWay(roll, holder) ? "going" : wasLost(roll, holder) ? "lost" : "free";
  return { kind, news: roll.news?.[holder] ?? 0 };
}

/** What words said now say of these creatures, for the Apply after them. */
export function toldOf(roll: RollApplied, holders: readonly string[]): Told {
  return Object.fromEntries(holders.map((holder) => [holder, stateOf(roll, holder)]));
}

/** Whether a creature stands as the words said: in the same state with nothing new, or landed on by the change they said was on its way. */
function holds(told: Told[string], now: Told[string]): boolean {
  if (told.kind === "going" && now.kind === "landed") return now.news === told.news + 1;
  return now.kind === told.kind && now.news === told.news;
}

/** The count of landings and losses with one more for each of these creatures. */
export function heardOf(roll: RollApplied, holders: readonly string[]): RollApplied["news"] {
  return holders.length === 0 ? roll.news : { ...roll.news, ...Object.fromEntries(holders.map((holder) => [holder, (roll.news?.[holder] ?? 0) + 1])) };
}

/** What the record says of these creatures now, taking none of them. One that stands as the last words said (`told`) counts as free. */
export function standing(roll: RollApplied, holders: readonly string[], told: Told = {}): Claim {
  const out: Claim = { free: [], landed: [], going: [], lost: [] };
  for (const holder of new Set(holders)) {
    const now = stateOf(roll, holder);
    const was = told[holder];
    out[was && holds(was, now) ? "free" : now.kind].push(holder);
  }
  return out;
}

/**
 * The one check that keeps a roll to one landing per creature
 * (docs/design/design-v1-roll-clarity.md C8), for every control that
 * applies it. It says who is free, and in the same step takes them, for a
 * chip, for an entry's Apply or for a group save's, so two controls pressed
 * before the first answer never both send. `told` is what the last Apply's
 * words said, and a creature that still stands so counts as free. The
 * caller sends to the free ones and gives them back once every answer is
 * in. A group save sends one outcome for everyone, so it takes all of them
 * or none.
 */
export function claim(applies: StoreApi<Applies>, key: string, holders: readonly string[], as: "chip" | "entry" | "save", told?: Told): Claim {
  const roll = rollApplied(applies, key);
  const out = standing(roll, holders, told);
  if (out.free.length === 0 || (as === "save" && out.landed.length + out.going.length + out.lost.length > 0)) return out;
  // An entry's or a save's Apply is the next press after a chip that was turned away, so those words go. A refusal's stand until it lands.
  patchRoll(applies, key, as === "chip" ? { ...NO_WORDS, busy: out.free[0]! } : { ...(roll.said === APPLY_BUSY ? NO_WORDS : {}), waits: [...(roll.waits ?? []), ...out.free] });
  return out;
}

/** The list without one of each of `gone`, since two Applies can wait on one creature. */
export function without(list: readonly string[] | undefined, gone: readonly string[]): readonly string[] | undefined {
  const left = [...(list ?? [])];
  for (const holder of gone) {
    const at = left.indexOf(holder);
    if (at >= 0) left.splice(at, 1);
  }
  return left.length > 0 ? left : undefined;
}

/** `was` with every creature in `to` that no chip or entry landed on yet. A group save's landing on one stands beside it, since an Undo can take that back. */
function landings(was: readonly Landed[], to: readonly Landed[]): readonly Landed[] {
  const all = [...was];
  for (const t of to) if (!all.some((a) => a.holder === t.holder && a.by === undefined)) all.push(t);
  return all;
}

/** Up to two creatures by name, else how many. */
function whom(names: readonly string[]): string {
  return names.length > 2 ? `${names.length} of these creatures` : names.join(" and ");
}

/** What an Apply says of the creatures it sent nothing to, a sentence for each kind. */
export function claimWords(kept: Pick<Claim, "landed" | "going" | "lost">, nameOf: (holder: string) => string): string[] {
  const named = (holders: readonly string[]) => whom(holders.map(nameOf));
  const said: string[] = [];
  if (kept.landed.length > 0) said.push(`Already applied to ${named(kept.landed)}.`);
  if (kept.going.length > 0) said.push(`Already applying to ${named(kept.going)}.`);
  if (kept.lost.length > 0) said.push(`This may have happened to ${named(kept.lost)}. Check the log.`);
  return said;
}

/** What a chip or a toast's button says of a creature whose answer was lost, before a press that sends. */
export function lostWords(name: string): string {
  return `This may have happened to ${name}. Check the log, then press again.`;
}

/** What one Apply of a filled entry did: the creatures whose ops were queued, what it says of those it left out, and the words that say so, null where nothing it tried to send was queued. */
export type FilledSend = { sent: string[]; kept: Told; words: string | null };

/**
 * An HP entry filled from a chip, sent as the entry sends any change, to
 * the creatures the roll is free to land on (claim). `told` is what the
 * last words said, when this Apply is the go-ahead for them. The
 * creatures it goes to are busy on every surface until every answer is in,
 * and only then does one write say what became of each: one that was taken
 * gets its check, a refused one is free again, and one whose answer was
 * lost says so. Sent and counted at once, a refused entry left the row
 * saying "Applied to Goblin 2." A group entry sends one op per creature.
 * The entry's Use goes once at least one was taken. A refusal still says
 * why in the entry's own toast.
 */
export function sendFilledEntry(env: Pick<ApplyEnv, "actions" | "applies" | "markApplied">, targets: readonly HpTarget[], change: HpChange, crit: boolean, chip: HpChip, told?: Told): FilledSend {
  const key = chipKey(chip);
  // The holders hpOps sends to, in its order: it skips access "none" and a second token of one holder.
  const all: Landed[] = [];
  for (const t of targets) {
    if (all.some((s) => s.holder === t.holder) || hpOps([t], change, crit).length === 0) continue;
    all.push({ holder: t.holder, name: t.name, ...("tokenId" in t.target ? { tokenId: t.target.tokenId } : {}) });
  }
  const claimed = claim(env.applies, key, all.map((t) => t.holder), "entry", told);
  const { free } = claimed;
  const said = claimWords(claimed, (holder) => all.find((t) => t.holder === holder)!.name);
  const result: FilledSend = {
    sent: free,
    kept: toldOf(rollApplied(env.applies, key), [...claimed.landed, ...claimed.going, ...claimed.lost]),
    words: said.length === 0 ? null : [...said, free.length > 0 ? "Sent to the others only." : "Press Apply again to send it anyway."].join(" "),
  };
  if (free.length === 0) return result;
  const sentTo = all.filter((t) => free.includes(t.holder));
  const answers = new Map<string, OpAnswer>();
  let done = false;
  const finish = () => {
    if (done || answers.size < sentTo.length) return;
    done = true;
    const got = (answer: OpAnswer) => sentTo.filter((s) => answers.get(s.holder) === answer);
    const taken = got("taken");
    const unknown = got("unknown").map((s) => s.holder);
    const roll = rollApplied(env.applies, key);
    if (taken.length > 0) env.markApplied(chip.lineIds);
    patchRoll(env.applies, key, {
      ...(taken.length > 0 ? wordsOnLanding(roll) : {}),
      ...(unknown.length > 0 ? { again: undefined, said: APPLY_UNKNOWN } : {}),
      waits: without(roll.waits, free),
      lost: lostNow(roll, unknown, taken.map((t) => t.holder)),
      news: heardOf(roll, [...unknown, ...taken.map((t) => t.holder)]),
      applied: landings(roll.applied, taken),
    });
  };
  let next = 0;
  const queued: string[] = [];
  const actions: Pick<RoomActions, "dispatch" | "newId"> = {
    newId: () => env.actions.newId(),
    dispatch: (op, opts) => {
      const to = sentTo[next++];
      const n = env.actions.dispatch(op, {
        ...opts,
        onAnswer: (answer) => {
          if (!to || answers.has(to.holder)) return;
          answers.set(to.holder, answer);
          finish();
        },
      });
      // An op the store would not queue never answers, so it counts as refused.
      if (to) {
        if (n === null) answers.set(to.holder, "refused");
        else queued.push(to.holder);
      }
      return n;
    },
  };
  // The roll the chip filled from, so the HP line can say where it came from. An edited amount drops the chip first (hpDraft.ts editEntry).
  sendHpEntry(
    actions,
    targets.filter((t) => free.includes(t.holder)),
    change,
    crit,
    undefined,
    chip.lineIds[0],
  );
  finish();
  return { ...result, sent: queued, words: queued.length > 0 ? result.words : null };
}

/** Who is lost once these answers are in: the unknown join, and the taken leave. One a group save lost too is lost twice, since that save's answer or its Undo settles only its own. */
function lostNow(roll: RollApplied, unknown: readonly string[], settled: readonly string[]): readonly Lost[] | undefined {
  const joining = unknown.filter((holder) => !roll.lost?.some((l) => l.holder === holder && l.by === undefined)).map((holder) => ({ holder }));
  const lost = [...(roll.lost ?? []), ...joining].filter((l) => !settled.includes(l.holder));
  return lost.length > 0 ? lost : undefined;
}

/** Whether a creature's lost words were said on this roll just before `at`, so a press now is the same press, on a chip or a toast's button alike. */
function justTold(roll: RollApplied, holder: string, at: number): boolean {
  const told = roll.told?.[holder];
  return told !== undefined && at - told < PRESS_AGAIN_MS;
}

/** Says a creature's answer was lost, once, so the next press may send. Null where nothing was lost. */
function tellLost(applies: StoreApi<Applies>, key: string, to: ApplyTarget, at: number): string | null {
  const roll = rollApplied(applies, key);
  if (!wasLost(roll, to.holder)) return null;
  const words = lostWords(to.name);
  patchRoll(applies, key, { again: undefined, said: words, lost: lostNow(roll, [], [to.holder]), told: { ...roll.told, [to.holder]: at } });
  return words;
}

/**
 * The DM's chip: the roll's damage to one creature at once, through the HP
 * entry's own path (groupHp.ts sendHpEntry), so its defenses count as in
 * the entry and a critical hit on a creature at 0 HP counts as the entry's
 * ticked Crit. Resolves null once the server took it, or the words of why
 * not. A press on a creature it already landed on, while the roll is on its
 * way to that creature, or while another chip of the roll waits, sends
 * nothing and says so, so a toast's chip keeps its toast rather than
 * closing it with nothing applied. One whose last answer was lost says that first, and
 * the press after it sends (`at`, on the page's clock, tells a double tap
 * from a second press).
 */
export function applyNow(env: ApplyEnv, chip: HpChip, to: ApplyTarget, at: number = performance.now()): Promise<string | null> {
  const key = chipKey(chip);
  const was = rollApplied(env.applies, key);
  const { view, you } = env.room();
  const landed = was.applied.find((a) => a.holder === to.holder);
  if (landed) return Promise.resolve(appliedAlready(view ? nameToday(landed, view, labelsOf({ view, you })) : landed.name));
  if (was.busy !== null || onItsWay(was, to.holder)) return Promise.resolve(APPLY_BUSY);
  if (justTold(was, to.holder, at)) return Promise.resolve(lostWords(to.name));
  const told = tellLost(env.applies, key, to, at);
  if (told !== null) return Promise.resolve(told);
  const token = view?.tokens[to.tokenId];
  if (!view || !you || !token) return Promise.resolve(APPLY_GONE);
  const parsed = parseHpInput(String(chip.amount), "damage", chip);
  if (!parsed.ok) return Promise.resolve(parsed.error);
  const targets = hpTargets([token], { role: you.role, memberId: you.memberId, characters: view.characters, playersApplyDamage: view.meta.settings.playersApplyDamage, labels: labelsOf({ view, you }) });
  if (claim(env.applies, key, [to.holder], "chip").free.length === 0) return Promise.resolve(APPLY_BUSY);
  return new Promise((resolve) => {
    let settled = false;
    const done = (words: string | null) => {
      if (settled) return;
      settled = true;
      const roll = rollApplied(env.applies, key);
      patchRoll(env.applies, key, {
        ...(words === null ? wordsOnLanding(roll) : { again: undefined, said: words }),
        busy: null,
        lost: lostNow(roll, words === APPLY_UNKNOWN ? [to.holder] : [], words === null ? [to.holder] : []),
        news: heardOf(roll, words === null || words === APPLY_UNKNOWN ? [to.holder] : []),
        applied: words === null ? landings(roll.applied, [{ holder: to.holder, name: to.name, tokenId: to.tokenId }]) : roll.applied,
      });
      // As Use does: the HP entry's chip for this roll goes too.
      if (words === null) env.markApplied(chip.lineIds);
      resolve(words);
    };
    const sent = sendHpEntry(
      env.actions,
      targets,
      parsed.change,
      chip.critical,
      {
        quiet: true,
        onAnswer: (answer, refusal) => done(answer === "taken" ? null : answer === "refused" ? reasonText(refusal) : APPLY_UNKNOWN),
      },
      chip.lineIds[0],
    );
    if (sent.length === 0) done(APPLY_UNSENT);
  });
}

/**
 * The rolled amounts an entry still offers for these creatures. A roll on
 * its way to anyone is left out until its answer, and so is one that
 * already landed on every creature the entry holds, whichever of its lines
 * this device has in view.
 */
export function offeredChips(chips: readonly HpChip[], rolls: Applies["rolls"], targets: readonly HpTarget[]): HpChip[] {
  const reach = targets.filter((t) => t.access !== "none");
  return chips.filter((chip) => {
    const roll = rolls[chipKey(chip)];
    if (!roll) return true;
    if (roll.busy !== null || roll.waits !== undefined) return false;
    return reach.length === 0 || !reach.every((t) => hasLanded(roll, t.holder));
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
 * A press on a row's chip, by pointer or key. One the roll landed on only
 * says so, for the DM and a player alike, and one on its way does nothing,
 * since it already shows it is busy. Any other applies at once for the DM
 * (applyNow), and for a player fills the HP entry (`fill`). While another
 * chip of the roll waits, the row says so until the next press, or until a
 * refusal of that chip has words of its own. One whose last answer was lost
 * says that first. A press just after one on the same chip is the rest of
 * it, whatever the answer between them was, and does nothing. So does one
 * just after More creatures, since the names changed under it. A toast's
 * button needs no guard against that: a toast has no More creatures, so its
 * names never change.
 * `at` is the press's time (Event.timeStamp).
 */
export function pressChip(env: ApplyEnv, chip: HpChip, to: ApplyTarget, fill: () => void, at: number): void {
  const key = chipKey(chip);
  const roll = rollApplied(env.applies, key);
  if (justTurned(roll, at) || justPressed(roll, to.holder, at) || onItsWay(roll, to.holder)) return;
  patchRoll(env.applies, key, { pressed: { holder: to.holder, at } });
  if (hasLanded(roll, to.holder)) return patchRoll(env.applies, key, { again: to.holder, said: null });
  if (env.room().you?.role !== "dm") {
    if (justTold(roll, to.holder, at) || tellLost(env.applies, key, to, at) !== null) return;
    patchRoll(env.applies, key, NO_WORDS);
    return fill();
  }
  if (roll.busy !== null) return patchRoll(env.applies, key, { again: undefined, said: APPLY_BUSY });
  void applyNow(env, chip, to, at);
}

/** The env the room's hooks give, for a surface that applies. */
export function useApplyEnv(): ApplyEnv {
  const store = useRoomStore();
  const actions = useRoomActions();
  const applies = useScoped(applySlot);
  const markApplied = useMarkChipApplied();
  return useMemo(() => ({ room: () => store.getState(), actions, applies, markApplied }), [store, actions, applies, markApplied]);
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
  const applied = new Set(rollApplied(env.applies, chipKey(chip)).applied.map((a) => a.holder));
  return applyTargets({ labels: labelsOf({ view, you }), view, you, sceneId: at.sceneId, origin: rollOrigin(lines), selected: at.selected, leave: applied }).map((to) => {
    // The second half of a double tap gets the first's answer, so the toast goes on saying it and nothing is sent.
    let last: { at: number; answer: Promise<string | null> } | null = null;
    const send = () => {
      const now = performance.now();
      if (last === null || now - last.at >= PRESS_AGAIN_MS) last = { at: now, answer: applyNow(env, chip, to, now) };
      return last.answer;
    };
    return { label: to.name, name: chipName(chip, to.name, true), send };
  });
}
