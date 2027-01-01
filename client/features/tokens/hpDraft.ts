import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { sceneGate } from "../../lib/scene.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import type { RoomView } from "../../state/types.ts";
import { useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { critSent } from "../../canvas/barButtons.ts";
import { sendFilledEntry, sendTypedEntry, type ApplyEnv, type Ask, type EntryHeard, type Told } from "../dice/apply.ts";
import type { HpChip } from "../dice/options.ts";
import { entryRefusal, groupAccess, hpReach, hpTargets, leftOut, type HpTarget } from "./groupHp.ts";
import { bareNumber, parseHpInput, typedMode, type HpMode } from "./hpInput.ts";

/**
 * What was typed into an HP entry and not applied: the number or math, the
 * way that is picked for a bare number (`mode`), and the critical hit box.
 * `chip` is the roll that filled the field and `chipMode` the way that roll
 * goes, damage where it is left out. `typed` is the text a pick of another
 * way took a sign or damage types out of, for the pick that comes back.
 */
export type HpDraft = { mode: HpMode; text: string; crit: boolean; typed?: string; chip?: HpChip; chipMode?: "damage" | "heal" };

/**
 * An HP entry as it is being filled in. `pickedFor` holds the creatures that
 * its way was picked for (pickTargets), as long as they are in the entry and
 * their HP takes it. `told` is what its last press said of creatures the roll
 * was not free to land on (dice/apply.ts standing): when, for which creatures
 * the entry then held (`key`), and what the words told of them, for which the
 * next press is a go-ahead (Told). Null `covers` leaves nothing to go ahead
 * with: the press sent to the others, or changed nobody (groupHp.ts
 * unchangedWords) or found the roll too old to check, and the entry is
 * clear, or the roll is still on its way.
 * `waits` is the last press while its answers are not in, for the creatures
 * the entry then held, until the entry moves on from it. Apply is busy until
 * then where it was of a rolled amount, which the room can refuse over a hit:
 * `held` is the entry as it was pressed, which comes back where nobody took
 * the amount and another press may send it.
 */
export type HpEntryState = HpDraft & { pickedFor: readonly string[]; error: string | null; told: { words: string; at: number; key: string; covers: Told | null } | null; waits: EntryPress | null };
export type EntryPress = { key: string; held: HpEntryState | null };

/** What an entry starts from, and what it leaves behind a blackout or an alert. A draft that doesn't say whom its way was picked for keeps it for its number alone. */
export type HpStart = HpDraft & { pickedFor?: readonly string[] };

/*
 * The entry's steps, plain functions of its state, so the entry
 * (HpSection.tsx) and the random test (dice/apply.random.test.ts) run the
 * same code. An amount a roll filled in stays linked to that roll until it
 * is edited, and only a linked amount that goes the roll's own way is
 * checked against what the roll already did. Apply empties the field, so the
 * next amount is never typed onto the last one. The words of the last press
 * go at every step but a tick of Crit, and a press still waiting is then no
 * longer this entry's: whom it left out is said in a toast (HpSection.tsx),
 * and that it changed nobody is not said.
 */
const QUIET = { error: null, told: null, waits: null } satisfies Partial<HpEntryState>;
const CLEAR: HpEntryState = { mode: "damage", pickedFor: [], text: "", crit: false, ...QUIET };

/** A new entry, or one with what was typed before a blackout or an alert. Its words do not come back, so the next press checks again. */
export function startEntry(kept?: HpStart): HpEntryState {
  return { ...CLEAR, ...kept, ...QUIET };
}

/** What the entry leaves behind a blackout or an alert: what was typed, whom its way was picked for, and the roll it came from. */
export function keptDraft(entry: HpEntryState): HpStart {
  return { mode: entry.mode, pickedFor: entry.pickedFor, text: entry.text, crit: entry.crit, ...(entry.typed !== undefined ? { typed: entry.typed } : {}), ...(entry.chip ? { chip: entry.chip, ...(entry.chipMode ? { chipMode: entry.chipMode } : {}) } : {}) };
}

/** The entry for these creatures now: words about other ones go for good, and the go-ahead with them, and a press on other ones is no longer its own. */
export function entryFor(entry: HpEntryState, key: string): HpEntryState {
  return (entry.told ?? entry.waits ?? { key }).key !== key ? { ...entry, told: null, waits: null } : entry;
}

/**
 * The creatures that a way counts for: those with HP that this viewer may
 * change that way. A pick is made for these and holds for these alone. One
 * that no change goes to would carry it on to a creature it wasn't made for.
 */
export function pickTargets(targets: readonly Pick<HpTarget, "holder" | "access" | "hpLess">[], way: HpMode): string[] {
  const takes = (access: HpTarget["access"]) => access === "all" || (access === "relative" && (way === "damage" || way === "heal"));
  return targets.filter((t) => !leftOut(t) && takes(t.access)).map((t) => t.holder);
}

/** Those of the pick's creatures that it still holds for, the same list where that is all of them. One that comes back later doesn't count again. */
function stillPicked(pickedFor: readonly string[], way: HpMode, targets: readonly HpTarget[]): readonly string[] {
  const now = pickTargets(targets, way);
  return pickedFor.every((holder) => now.includes(holder)) ? pickedFor : pickedFor.filter((holder) => now.includes(holder));
}

/**
 * The entry for the creatures it stands for now, and what this viewer may do
 * to them. A number that waits keeps its way whoever it is for. With nothing
 * typed the pick stays while one of the creatures it was made for does, since
 * whoever picked Heal and looks at the map doesn't see that somebody removed
 * another one. Else it is let go for good, so it never comes back under a
 * number typed for Damage, and so is a way that not all of them take.
 */
export function settlePick(entry: HpEntryState, targets: readonly HpTarget[]): HpEntryState {
  if (entry.mode === "damage") return entry;
  const pickedFor = stillPicked(entry.pickedFor, entry.mode, targets);
  if (entry.text.trim() === "" && (pickedFor.length === 0 || (groupAccess(targets) !== "all" && entry.mode !== "heal"))) return { ...entry, mode: "damage", pickedFor: [] };
  return pickedFor === entry.pickedFor ? entry : { ...entry, pickedFor };
}

/** Typing changes no pick. A sign shows its way while it stands in the field (entryWay), and the pick holds again once it is gone. */
export function editEntry(entry: HpEntryState, text: string): HpEntryState {
  return { ...entry, text, typed: undefined, chip: undefined, chipMode: undefined, ...QUIET };
}

/**
 * A tap on one of the ways. It wins over a sign in the field, which goes,
 * and the number stays. Back on the way that the typed text had by itself,
 * the text is there again as it was typed: `10 fire` sent as a bare 10 would
 * pass every resistance. The way that stands already changes nothing.
 */
export function pickWay(entry: HpEntryState, mode: HpMode, targets: readonly HpTarget[]): HpEntryState {
  if ((typedMode(entry.text) ?? entry.mode) === mode) return entry;
  const typed = entry.typed ?? entry.text;
  const text = typedMode(typed) === mode ? typed : bareNumber(typed);
  return { ...entry, mode, pickedFor: pickTargets(targets, mode), text, typed: text === typed ? undefined : typed, ...QUIET };
}

/**
 * The way that is picked. With nothing typed it is among those this viewer
 * has, with `relative` access damage and healing alone. Under a number it
 * stays what was picked, also where this viewer has it no more: then no way
 * is lit and Apply is off (entryRefusal), rather than a number typed to set
 * HP going out as damage.
 */
export function pickedWay(entry: Pick<HpDraft, "mode" | "text">, access: "all" | "relative"): HpMode {
  return access === "relative" && entry.mode !== "heal" && entry.text.trim() === "" ? "damage" : entry.mode;
}

/** What Apply and Enter do with the entry as it stands: what the typed text says, else the way that is picked. */
export function entryWay(entry: Pick<HpDraft, "mode" | "text">, access: "all" | "relative"): HpMode {
  return typedMode(entry.text) ?? pickedWay(entry, access);
}

/** The roll whose amount the entry sends as that roll's own damage or healing. Sent another way it is a number like any other, and the link holds for a pick that comes back. */
export function linkedChip(entry: Pick<HpDraft, "chip" | "chipMode">, way: HpMode): HpChip | undefined {
  return way === (entry.chipMode ?? "damage") ? entry.chip : undefined;
}

/** A press on one of the entry's own rolled amounts, which also picks its way: damage or healing by its roll. */
export function fillByUse(entry: HpEntryState, chip: HpChip, targets: readonly HpTarget[], mode: "damage" | "heal" = "damage"): HpEntryState {
  // A critical hit counts for damage alone, so this is when the critical box shows for it.
  const critical = chip.critical && targets.some((t) => t.atZero) && mode === "damage";
  // The previous chip's tick goes with it, so picking another chip never carries its critical hit over.
  return { ...entry, mode, pickedFor: pickTargets(targets, mode), text: String(chip.amount), typed: undefined, chip, chipMode: mode, crit: critical || (entry.crit && !entry.chip?.critical), ...QUIET };
}

/** A player's Apply to chip filling the entry (HpFill): always damage. */
export function fillByChip(entry: HpEntryState, chip: HpChip, targets: readonly HpTarget[]): HpEntryState {
  return { ...entry, mode: "damage", pickedFor: [], text: String(chip.amount), typed: undefined, chip, chipMode: "damage", crit: chip.critical && targets.some((t) => t.atZero), ...QUIET };
}

/** What an Apply needs. `key` names the entry's creatures (hpDraftKey), `at` is the press's time on the page's clock (Event.timeStamp), and `heard` is told once what became of a press that went out. */
export type EntryApply = { env: ApplyEnv; targets: readonly HpTarget[]; access: "all" | "relative"; key: string; at: number; heard(press: EntryPress, heard: EntryHeard): void };

/** An entry's words, of whom its press left out and that it changed nobody, and the go-ahead where they leave one. */
function toldBy(ask: Ask | null, unchanged: string | null, at: number, key: string): HpEntryState["told"] {
  const words = [ask && (ask.told ? `${ask.words} Press Apply again to send it anyway.` : ask.words), unchanged].filter((w) => w !== null).join(" ");
  return words === "" ? null : { words, at, key, covers: ask?.told ?? null };
}

/**
 * A press on Apply, or Enter in the field. It sends a typed amount as it
 * stands, and is done with it at once. One a roll filled in goes only to
 * creatures that roll is free to land on, and comes back where none of them
 * takes it (answerEntry). Where there are none the entry keeps everything and
 * says so, and the next press is a go-ahead for exactly what those words
 * told. Of a roll too old to check it keeps nothing, so the amount goes out
 * only as one typed by hand. A press just after such words is the press that
 * asked for them, and one before the answers are in does nothing, so a held
 * Enter never puts "Type a number." over them. A rolled amount sent as
 * something else, such as rolled damage healed, is a number like any other.
 * `applied` says the entry let go of what was typed, and the pick is back on
 * damage, healing too: a way left standing would turn the next hit into
 * healing. A press that queued nothing, as under "view as a player", is not
 * done: the entry keeps everything, any go-ahead included. One that left
 * everyone as they were says so beside those words, once the room has taken
 * it for all of them.
 */
export function applyEntry(now: HpEntryState, by: EntryApply): { state: HpEntryState; applied: boolean } {
  const entry = entryFor(now, by.key);
  if (entry.waits !== null || (entry.told !== null && by.at - entry.told.at < PRESS_AGAIN_MS)) return { state: entry, applied: false };
  const way = entryWay(entry, by.access);
  const chip = linkedChip(entry, way);
  const parsed = parseHpInput(entry.text, way, chip ?? null);
  const refused = entryRefusal(by.access, { kind: way }, hpReach(by.targets).length) ?? (parsed.ok ? null : parsed.error);
  if (!parsed.ok || refused !== null) return { state: { ...entry, ...QUIET, error: refused }, applied: false };
  const crit = critSent({ crit: entry.crit, atZero: by.targets.some((t) => t.atZero), mode: way, preview: parsed });
  const unsent = { state: { ...entry, error: null }, applied: false };
  if (!chip) {
    const press: EntryPress = { key: by.key, held: null };
    const sent = sendTypedEntry(by.env, by.targets, parsed.change, crit, (heard) => by.heard(press, heard));
    return sent ? { state: { ...CLEAR, waits: press }, applied: true } : unsent;
  }
  const press: EntryPress = { key: by.key, held: { ...entry, ...QUIET } };
  const sent = sendFilledEntry(by.env, by.targets, parsed.change, crit, chip, entry.told?.covers ?? null, (heard) => by.heard(press, heard));
  if (sent === "unsent") return unsent;
  if (sent === "sent") return { state: { ...CLEAR, waits: press }, applied: true };
  return { state: { ...(sent.over ? CLEAR : { ...entry, ...QUIET }), told: toldBy(sent, null, by.at, by.key) }, applied: sent.over === true };
}

/**
 * The entry once the answers of its press are in, with what they leave to
 * say: whom it left out, and that it changed nobody. A rolled amount that
 * nobody took is in the field again, unless its roll is too old to check. An
 * entry that moved on meanwhile, as by a number typed or a later press, stays
 * as it is.
 */
export function answerEntry(now: HpEntryState, press: EntryPress, { taken, ask, unchanged }: EntryHeard, at: number): HpEntryState {
  if (now.waits !== press) return now;
  return { ...(taken || ask?.over ? now : (press.held ?? now)), waits: null, told: toldBy(ask, unchanged, at, press.key) };
}

/**
 * HP typed and not applied, kept through a DM's blackout (LPD-PLAYER-7).
 * Behind a blackout a player's room shows only the pause screen, so the
 * token bar and the entry in it unmount, and the number was gone when the
 * game resumed. An entry leaves its draft here as it unmounts behind the
 * pause screen, and takes it back when it mounts again after, which can be
 * a moment after the pause screen goes, once the map is drawn. The bar's
 * entry also leaves its draft as the bar steps aside for an alert
 * (usePutBarAside). A draft nothing takes back goes with the next change of
 * selection, so it never turns up on a token picked later. An entry that
 * unmounts for any other reason leaves nothing, and starts empty next time,
 * as it always has.
 *
 * Per Room page (state/scope.ts), which outlives the pause screen: Room
 * draws that screen in place of the room rather than leaving the page.
 */
export const hpDraftSlot = scopeSlot(() => new Map<string, HpStart>());

/**
 * Where an HP entry stands: the token bar over the map, or a panel (the
 * Token and Characters panels and the tracker's group entry).
 */
export type HpPlace = "bar" | "panel";

/**
 * One draft per place and set of creatures. The token bar and the token's
 * panel can both be up for one creature, on a desktop with the Token tab
 * chosen or a phone with the Token sheet open over the folded bar, each
 * with its own typing. Sharing one draft let the panel's empty entry
 * overwrite what was typed into the bar behind the blackout, and the panel,
 * which mounts before the bar once the pause ends, took the draft first.
 */
export function hpDraftKey(place: HpPlace, targets: readonly Pick<HpTarget, "holder">[]): string {
  const holders = targets
    .map((t) => t.holder)
    .sort()
    .join("|");
  return `${place}:${holders}`;
}

/**
 * The way that is picked in the token bar's entry now, and for which
 * creatures. Null is Damage, which every entry starts on. A group of two that
 * loses one, a second creature that joins the first and a drag over the map
 * each mount the bar's entry afresh, and the pick stays through all of them.
 * It goes with the selection (useDropHpDraftsOnSelect). The panels keep one entry mounted for as long
 * as it stands for a creature, and never take the bar's pick.
 */
export type HpPick = { mode: HpMode; pickedFor: readonly string[] };
export const hpPickSlot = scopeSlot((): { now: HpPick | null } => ({ now: null }));

/** The bar's entries that stand now, each as what puts its draft on the shelf (useKeepHpDraft). */
const barEntriesSlot = scopeSlot(() => new Set<() => void>());

/**
 * Puts the token bar away for an alert that this viewer opens, such as the
 * card of a roll on a phone, which has room for one of the two. They mean to
 * come back to the bar after it, so what its entry holds waits there.
 */
export function usePutBarAside(): () => void {
  const ui = useRoomUi();
  const entries = useScoped(barEntriesSlot);
  return useCallback(() => {
    for (const leave of entries) leave();
    ui.showActions(false);
  }, [ui, entries]);
}

/** What an entry leaves as it unmounts: its draft for `key`, only behind a blackout (useKeepHpDraft). */
export function leaveHpDraft(drafts: Map<string, HpStart>, key: string, draft: HpStart, paused: boolean): void {
  if (paused) drafts.set(key, draft);
}

/** The draft an entry for `key` starts from, if one was left, which it then takes off the shelf (useKeptHpDraft). */
export function takeHpDraft(drafts: Map<string, HpStart>, key: string): HpStart | undefined {
  const draft = drafts.get(key);
  drafts.delete(key);
  return draft;
}

/** Whether this viewer is behind a blackout now, by the rule the room's gate follows (lib/scene.ts sceneGate). */
export function behindBlackout(s: Pick<RoomView, "view" | "sceneId" | "you">): boolean {
  return sceneGate({ view: s.view, sceneId: s.sceneId, role: s.you?.role ?? "player" }).kind === "blackout";
}

/**
 * What an entry for `key` starts from: the draft it left behind the pause
 * screen or an alert, which it takes off the shelf once mounted, or else the pick alone
 * that stood in the bar (hpPickSlot). In the bar the pick says whom a
 * draft's way is for too, since a creature can go and come back while the
 * draft lies there, and the pick alone hears of it. A panel has no pick
 * outside its entry, so its draft says it by itself. What the entry then
 * stands for settles either one (settlePick).
 */
export function useKeptHpDraft(key: string): HpStart | undefined {
  const drafts = useScoped(hpDraftSlot);
  const pick = useScoped(hpPickSlot);
  // Read in render and taken once mounted, since the development double render calls the initializer twice.
  const [kept] = useState((): HpStart | undefined => {
    const draft = drafts.get(key);
    if (!key.startsWith("bar:")) return draft;
    const stood = pick.now;
    if (draft === undefined) return stood === null ? undefined : { ...stood, text: "", crit: false };
    return { ...draft, pickedFor: stood?.mode === draft.mode ? stood.pickedFor : [] };
  });
  useEffect(() => {
    takeHpDraft(drafts, key);
  }, [drafts, key]);
  return kept;
}

/**
 * Leaves `draft` behind for `key` when the entry unmounts behind a
 * blackout. The blackout is already in the state by then: it is what made
 * Room draw the pause screen in the room's place. An alert says it before
 * it puts the bar away (usePutBarAside).
 */
export function useKeepHpDraft(key: string, draft: HpStart): void {
  const store = useRoomStore();
  const drafts = useScoped(hpDraftSlot);
  const entries = useScoped(barEntriesSlot);
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(() => {
    if (!key.startsWith("bar:")) return;
    const leave = () => void drafts.set(key, latest.current);
    entries.add(leave);
    return () => void entries.delete(leave);
  }, [drafts, entries, key]);
  useEffect(
    () => () => {
      leaveHpDraft(drafts, key, latest.current, behindBlackout(store.getState()));
    },
    [store, drafts, key],
  );
}

/**
 * Has the bar's next entry start from this one's pick (hpPickSlot). An amount
 * a roll filled in picks its way by itself, and the pick goes with it. A way
 * that waits under a number for creatures that don't take it is this
 * entry's alone.
 */
export function useStandingPick(place: HpPlace, targets: readonly HpTarget[], entry: HpEntryState): void {
  const pick = useScoped(hpPickSlot);
  const { mode, pickedFor } = entry;
  const stands = !entry.chip && settlePick({ ...entry, text: "" }, targets).mode !== "damage";
  // Before paint, so an entry that takes this one's place in the next render finds it.
  useLayoutEffect(() => {
    if (place === "bar") pick.now = stands ? { mode, pickedFor } : null;
  }, [pick, place, stands, mode, pickedFor]);
}

/**
 * A player's Apply to chip asking a token's bar to fill its HP entry
 * (QOL audit Q2, D-261106-117): the roll's amount as damage with its
 * parts, as the entry's Use fills it, so its preview shows and nothing is
 * sent until Apply, since a player has no Undo (D-261106-174). The chip
 * selects the token, which opens its bar, and the bar's entry for that
 * token alone takes the fill, now or as it mounts. `focus` puts the caret
 * in the field, on a computer: a phone keeps its keyboard down.
 */
export type HpFill = { tokenId: string; chip: HpChip; focus: boolean };

export const hpFillSlot = scopeSlot(() => createStore<{ fill: HpFill | null }>(() => ({ fill: null })));

/** A fill to ask for, which the next selection of any other token drops (useDropHpDraftsOnSelect). */
export function useAskHpFill(): (fill: HpFill) => void {
  const fills = useScoped(hpFillSlot);
  return useCallback((fill: HpFill) => fills.setState({ fill }), [fills]);
}

/** The fill waiting for this token's bar entry, and how the entry takes it off the shelf. Null `tokenId` waits for none. */
export function useHpFill(tokenId: string | null): { fill: HpFill | null; take(fill: HpFill): void } {
  const fills = useScoped(hpFillSlot);
  const fill = useStore(fills, (s) => (tokenId !== null && s.fill?.tokenId === tokenId ? s.fill : null));
  const take = useCallback((taken: HpFill) => fills.setState((s) => (s.fill === taken ? { fill: null } : s)), [fills]);
  return { fill, take };
}

/** Whether a fill still waits for the selection: only while that token alone is selected. */
export function fillWaits(fill: HpFill, selected: readonly string[]): boolean {
  return selected.length === 1 && selected[0] === fill.tokenId;
}

/** The bar's pick for what is selected now, null once none of the creatures it was made for is selected and takes it. */
function pickNow(pick: HpPick, { view, you, local }: Pick<RoomView, "view" | "you" | "local">): HpPick | null {
  const targets = hpTargets(local.selectedIds.flatMap((id) => view?.tokens[id] ?? []), {
    role: you?.role ?? "player",
    memberId: you?.memberId,
    characters: view?.characters ?? {},
    playersApplyDamage: view?.meta.settings.playersApplyDamage ?? false,
    labels: new Map(),
  });
  const pickedFor = stillPicked(pick.pickedFor, pick.mode, targets);
  return pickedFor.length === 0 ? null : pickedFor === pick.pickedFor ? pick : { ...pick, pickedFor };
}

/**
 * Room's part: a new selection drops every draft left, whose entry never came
 * back for it, and a fill for a token no longer selected alone. A tap that
 * selects the same creatures again brings their bar back, and its draft waits
 * for that.
 *
 * The bar's pick goes with its last creature and with the tool. Whoever comes
 * back from another tool starts on Damage, as on another creature, and a
 * draft that waited for the bar is gone too. The pick is
 * read at each change of the room and not as something draws, since no entry
 * may stand while the viewer loses the creature and gets it back. A player's
 * copy holds no creatures behind a blackout, so the pick waits for what it
 * holds after.
 */
export function useDropHpDraftsOnSelect(): void {
  const store = useRoomStore();
  const drafts = useScoped(hpDraftSlot);
  const fills = useScoped(hpFillSlot);
  const pick = useScoped(hpPickSlot);
  const selected = useRoomView((s) => [...s.local.selectedIds].sort().join("|"));
  useEffect(() => {
    drafts.clear();
    fills.setState((s) => (s.fill && !fillWaits(s.fill, store.getState().local.selectedIds) ? { fill: null } : s));
  }, [store, drafts, fills, selected]);
  useEffect(
    () =>
      store.subscribe((s, was) => {
        if (s.local.tool !== was.local.tool) for (const key of drafts.keys()) if (key.startsWith("bar:")) drafts.delete(key);
        // Nearly always null, and then a change of the room costs nothing more.
        if (pick.now === null) return;
        if (s.local.tool !== was.local.tool) pick.now = null;
        else if ((s.view !== was.view || s.you !== was.you || s.local.selectedIds !== was.local.selectedIds) && !behindBlackout(s)) pick.now = pickNow(pick.now, s);
      }),
    [store, drafts, pick],
  );
}
