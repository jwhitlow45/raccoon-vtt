import { useMemo } from "react";
import type { StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { HpChange } from "#shared/protocol.ts";
import { isCoarsePointer } from "../../lib/device.ts";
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

/** A creature the roll landed on: its name then, and the token it was pressed at, for its name today (nameToday). */
export type Landed = { holder: string; name: string; tokenId?: string };

/** What became of applying one roll, kept by the roll's key (targets.ts rollKey) for every surface that draws that roll's chips. */
export type RollApplied = {
  applied: readonly Landed[];
  busy: string | null;
  said: string | null;
  /** The applied creature last pressed, for the row's words, until the next press or landing. */
  again?: string;
  /** When More creatures was last pressed, on the page's clock (Event.timeStamp). */
  turnedAt?: number;
} & ChipOrder;
export type Applies = { rolls: Readonly<Record<string, RollApplied>> };

/** Per Room page, so a turn card folded and shown again, and the Dice panel beside it, show one roll's chips alike. */
export const applySlot = scopeSlot(() => createStore<Applies>(() => ({ rolls: {} })));

export const NOTHING_YET: RollApplied = { applied: [], busy: null, said: null };

/** Words for a change whose answer was lost with the connection, as a roll's are (Roller.tsx). */
export const APPLY_UNKNOWN = "This may have happened. Check the log.";
/** A chip whose creature left the map between the draw and the tap. */
export const APPLY_GONE = "That creature is no longer on the map.";
/** A change the store would not queue. */
export const APPLY_UNSENT = "That could not be sent.";
/** A press while another chip of the same roll waits on its answer, as a toast's chip can be beside the Dice panel's. */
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
function setRoll(applies: StoreApi<Applies>, key: string, next: Partial<RollApplied>): void {
  applies.setState((s) => {
    const all = { ...(s.rolls[key] ?? NOTHING_YET), ...next };
    return { rolls: { ...s.rolls, [key]: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as RollApplied } };
  });
}

/** The row's own words go: the applied creature pressed, and a refusal. */
const NO_WORDS = { again: undefined, said: null };

/** Two presses closer than this are one: a double tap never counts as a second press. */
export const PRESS_AGAIN_MS = 400;

/** The creatures that keep their chips whatever the roll offers now: those it landed on, and the one on its way. */
export function keptChips(roll: RollApplied): KeptChips {
  const kept = new Map<string, string | undefined>();
  if (roll.busy !== null) kept.set(roll.busy, undefined);
  for (const a of roll.applied) kept.set(a.holder, a.tokenId);
  return kept;
}

/** Keeps the order the chips were drawn in, for the next draw on any surface (targets.ts stableTargets). Writes only a change. */
export function keepOrder(applies: StoreApi<Applies>, key: string, order: readonly string[], from: string | undefined): void {
  const was = rollApplied(applies, key);
  const old = was.order ?? [];
  if (was.from === from && old.length === order.length && old.every((holder, i) => holder === order[i])) return;
  setRoll(applies, key, { order, from });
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
  if (was.turnedAt !== undefined && at - was.turnedAt < PRESS_AGAIN_MS) return null;
  if (onView(targets, was.from).some((t) => t.holder === was.busy)) return null;
  const from = nextFrom(targets, was.from);
  setRoll(applies, key, { ...NO_WORDS, from, turnedAt: at });
  return { shown: onView(targets, from), start: from === undefined };
}

/** An applied creature's name as this device reads it today, by its token. The name it was applied under stands once no token of it is in view. */
export function nameToday(landed: Landed, view: Pick<RoomState, "tokens">, labels: Labels): string {
  const token = (landed.tokenId !== undefined ? view.tokens[landed.tokenId] : undefined) ?? Object.values(view.tokens).find((t) => holderOf(t) === landed.holder);
  return token ? displayName(token, labels) : landed.name;
}

/** The row's visible line: what an applied chip's press says, else a refusal, else whom the roll landed on, whichever four are on view. Empty for none. */
export function rowLine(roll: RollApplied, view: Pick<RoomState, "tokens">, labels: Labels): { text: string; error: boolean } {
  const pressed = roll.again !== undefined ? roll.applied.find((a) => a.holder === roll.again) : undefined;
  if (pressed) return { text: appliedAlready(nameToday(pressed, view, labels)), error: false };
  if (roll.said !== null) return { text: roll.said, error: true };
  return { text: roll.applied.length > 0 ? appliedWords(roll.applied.map((a) => nameToday(a, view, labels))) : "", error: false };
}

/**
 * A roll applied through an HP entry's filled amount, which a player's chip
 * asks for: the creatures it went to join the roll's applied ones, so the
 * chip gets its check and the row says "Applied to Thorn." as it does after
 * the DM's chip (LP32-POLISH g). It counts once the server takes the
 * entry (sendFilledEntry).
 */
export function recordApplied(applies: StoreApi<Applies>, key: string, to: readonly Landed[]): void {
  const was = rollApplied(applies, key);
  const fresh: Landed[] = [];
  for (const t of to) {
    if (was.applied.some((a) => a.holder === t.holder) || fresh.some((a) => a.holder === t.holder)) continue;
    fresh.push(t);
  }
  if (fresh.length === 0) return;
  setRoll(applies, key, { ...NO_WORDS, applied: [...was.applied, ...fresh] });
}

/**
 * An HP entry filled from a chip, sent as the entry sends any change. The
 * chip gets its check and its roll names the creatures only once the
 * server answers, as the DM's chip waits for its answer (applyNow): sent
 * at once, a refused entry left the row saying "Applied to Goblin 2."
 * A group entry sends one op per holder, so each answer is kept with its
 * holder. The roll names exactly the holders whose op was taken, and a
 * refused holder stays available. The entry's Use goes once every op has answered
 * and at least one was taken. A refusal still says why in the entry's own
 * toast.
 */
export function sendFilledEntry(env: Pick<ApplyEnv, "actions" | "applies" | "markApplied">, targets: readonly HpTarget[], change: HpChange, crit: boolean, chip: HpChip): void {
  // The holders hpOps sends to, in its order: it skips access "none" and a second token of one holder.
  const sentTo: Landed[] = [];
  for (const t of targets) {
    if (sentTo.some((s) => s.holder === t.holder) || hpOps([t], change, crit).length === 0) continue;
    sentTo.push({ holder: t.holder, name: t.name, ...("tokenId" in t.target ? { tokenId: t.target.tokenId } : {}) });
  }
  const answers = new Map<string, OpAnswer>();
  let done = false;
  const finish = () => {
    if (done || answers.size < sentTo.length) return;
    done = true;
    const taken = sentTo.filter((s) => answers.get(s.holder) === "taken");
    if (taken.length === 0) return;
    env.markApplied(chip.lineIds);
    recordApplied(env.applies, chipKey(chip), taken);
  };
  let next = 0;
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
      if (n === null && to) answers.set(to.holder, "refused");
      return n;
    },
  };
  // The roll the chip filled from, so the HP line can say where it came from. An edited amount drops the chip first (HpSection).
  sendHpEntry(actions, targets, change, crit, undefined, chip.lineIds[0]);
  finish();
}

/**
 * The DM's chip: the roll's damage to one creature at once, through the HP
 * entry's own path (groupHp.ts sendHpEntry), so its defenses count as in
 * the entry and a critical hit on a creature at 0 HP counts as the entry's
 * ticked Crit. Resolves null once the server took it, or the words of why
 * not. A press on a creature it already landed on does nothing and
 * resolves null, as taken. A press while another chip of the roll waits
 * sends nothing and says so, so a toast's chip keeps its toast rather
 * than closing it with nothing applied.
 */
export function applyNow(env: ApplyEnv, chip: HpChip, to: ApplyTarget): Promise<string | null> {
  const key = chipKey(chip);
  const was = rollApplied(env.applies, key);
  if (was.applied.some((a) => a.holder === to.holder)) return Promise.resolve(null);
  if (was.busy !== null) return Promise.resolve(APPLY_BUSY);
  const { view, you } = env.room();
  const token = view?.tokens[to.tokenId];
  if (!view || !you || !token) return Promise.resolve(APPLY_GONE);
  const parsed = parseHpInput(String(chip.amount), "damage", chip);
  if (!parsed.ok) return Promise.resolve(parsed.error);
  const targets = hpTargets([token], { role: you.role, memberId: you.memberId, characters: view.characters, playersApplyDamage: view.meta.settings.playersApplyDamage, labels: labelsOf({ view, you }) });
  setRoll(env.applies, key, { ...NO_WORDS, busy: to.holder });
  return new Promise((resolve) => {
    let settled = false;
    const done = (words: string | null) => {
      if (settled) return;
      settled = true;
      const { applied } = rollApplied(env.applies, key);
      setRoll(env.applies, key, { ...NO_WORDS, busy: null, said: words, applied: words === null ? [...applied, { holder: to.holder, name: to.name, tokenId: to.tokenId }] : applied });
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
 * says so, for the DM and a player alike, and one on its way does nothing.
 * Any other applies at once for the DM (applyNow), and for a player fills
 * the HP entry (`fill`).
 */
export function pressChip(env: ApplyEnv, chip: HpChip, to: ApplyTarget, fill: () => void): void {
  const key = chipKey(chip);
  const roll = rollApplied(env.applies, key);
  if (roll.busy === to.holder) return;
  if (roll.applied.some((a) => a.holder === to.holder)) return setRoll(env.applies, key, { again: to.holder, said: null });
  if (env.room().you?.role !== "dm") {
    setRoll(env.applies, key, NO_WORDS);
    return fill();
  }
  // A second tap while one waits is refused by the busy state, never sent.
  if (roll.busy === null) void applyNow(env, chip, to);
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
  return applyTargets({ labels: labelsOf({ view, you }), view, you, sceneId: at.sceneId, origin: rollOrigin(lines), selected: at.selected, leave: applied }).map((to) => ({
    label: to.name,
    name: chipName(chip, to.name, true),
    send: () => applyNow(env, chip, to),
  }));
}
