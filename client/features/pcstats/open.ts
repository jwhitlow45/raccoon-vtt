import { createStore, type StoreApi } from "zustand/vanilla";
import type { Character } from "#shared/model.ts";
import { MAX_PC_ROLLS } from "#shared/protocol.ts";
import type { HandBack } from "../../lib/handBack.ts";
import { openerNow } from "../../lib/opener.ts";
import { scopeSlot, useRoomScope, type RoomScope } from "../../state/scope.ts";
import type { RoomView } from "../../state/types.ts";
import { newRoll, type PcDraft } from "./draft.ts";

/**
 * The player character stat block editors open on this page
 * (docs/design/design-v1-pc-stats.md 7.2), held apart from whatever opened them,
 * as the companion block editors are (monsters/openEditors.ts): a token
 * panel that shows another token, a card that folds, or the character
 * leaving the viewer's view never takes a draft with it. PcStatsHost
 * draws them.
 */

type OpenPcStats = { list: readonly { characterId: string; key: number; start?: PcStatsStart; back?: HandBack }[]; next: number };

/** Where a stat block editor starts, for one opened to fill one part in: on a weapon it just added. */
export type PcStatsStart = "weapon";

/** `fallback` finds the control to focus as the editor closes, once a Save took away the one that opened it (lib/handBack.ts). */
export type PcStatsOptions = { start?: PcStatsStart; fallback?: HandBack["fallback"] };

/** Per page (state/scope.ts): a "view as a player" preview has its own room, and its own editors. */
export const openPcStatsSlot = scopeSlot(() => createStore<OpenPcStats>(() => ({ list: [], next: 1 })));

/** Opens a character's stat block editor over the room, for the DM and the character's players. One per character: a second press leaves the open one, whatever its `start`. */
export function openPcStats(scope: RoomScope, characterId: string, options: PcStatsOptions = {}): void {
  const store = scope.get(openPcStatsSlot);
  if (store.getState().list.some((e) => e.characterId === characterId)) return;
  const { start, fallback } = options;
  const entry = { characterId, ...(start ? { start } : null), ...(fallback ? { back: { opener: openerNow()?.el ?? null, fallback } } : null) };
  store.setState((s) => ({ list: [...s.list, { ...entry, key: s.next }], next: s.next + 1 }));
}

/**
 * The character an editor opens on. A Save of its block still on its way
 * shows on this page already, and its new rolls can yet take other ids, as
 * when someone else's equal ones land first (draft.ts mergeRolls). An editor
 * opened on them could not remove one, so it waits for the answer: null. So
 * it does for a Save of the sync record alone, since an editor's own record
 * is merged from the one it opened on, which has to be one the room had
 * (pcSync.ts recordOver).
 * With no connection no answer comes, so it opens on the room's own copy,
 * without that Save (`unsent`).
 */
export function openingOn(s: Pick<RoomView, "view" | "confirmed" | "pending" | "connection">, characterId: string): { character: Pick<Character, "stats" | "level" | "ddbSync"> | undefined; unsent: boolean } | null {
  const waits = s.pending.some(({ op }) => op.t === "character.update" && op.characterId === characterId && (op.patch.stats !== undefined || op.patch.ddbSync !== undefined));
  if (!waits) return { character: s.view?.characters[characterId], unsent: false };
  return s.connection === "open" ? null : { character: s.confirmed?.characters[characterId], unsent: true };
}

/**
 * The draft an editor starts from and the roll open in it: the block as it
 * is, or with `start` a new weapon after it, as Add a weapon adds one. None
 * is added for a character with no block yet, since saving it would save six
 * scores of 10 nobody gave, or past the most rolls a block holds.
 */
export function startDraft(opened: { draft: PcDraft; had: boolean }, start: PcStatsStart | undefined, newId: () => string): { draft: PcDraft; openRoll: string | null } {
  const { draft, had } = opened;
  if (start !== "weapon" || !had || draft.stats.rolls.length >= MAX_PC_ROLLS) return { draft, openRoll: null };
  const roll = newRoll("weapon", newId());
  return { draft: { ...draft, stats: { ...draft.stats, rolls: [...draft.stats.rolls, roll] } }, openRoll: roll.id };
}

export function closePcStats(store: StoreApi<OpenPcStats>, key: number): void {
  store.setState((s) => ({ list: s.list.filter((e) => e.key !== key) }));
}

/** `openPcStats(characterId)` for a component (docs/design/design-v1-pc-stats.md 5), with this page's scope. */
export function useOpenPcStats(): (characterId: string, options?: PcStatsOptions) => void {
  const scope = useRoomScope();
  return (characterId, options) => openPcStats(scope, characterId, options);
}

/**
 * The re-sync dialogs open on this page (docs/design/design-v1-resync.md 1.2),
 * held apart from the Stat block group that opened them, as the editors
 * are, so a panel that shows another token never takes a review with it.
 */
export const openResyncSlot = scopeSlot(() => createStore<OpenPcStats>(() => ({ list: [], next: 1 })));

/** Opens a character's re-sync dialog, one per character: a second press leaves the open one. */
export function openResync(scope: RoomScope, characterId: string): void {
  const store = scope.get(openResyncSlot);
  if (store.getState().list.some((e) => e.characterId === characterId)) return;
  store.setState((s) => ({ list: [...s.list, { characterId, key: s.next }], next: s.next + 1 }));
}

/** `openResync(characterId)` for a component, with this page's scope. */
export function useOpenResync(): (characterId: string) => void {
  const scope = useRoomScope();
  return (characterId) => openResync(scope, characterId);
}
