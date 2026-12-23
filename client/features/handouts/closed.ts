import type { StoreApi } from "zustand/vanilla";
import { createStore } from "zustand/vanilla";
import type { Handout } from "#shared/model.ts";
import { scopeSlot } from "../../state/scope.ts";
import { decodeDismissed, encodeDismissed, keepShowing, seenOnLoad, showingKey } from "./handouts.ts";

/**
 * The handouts this device closed, shared by the popup and the Library
 * panel, which can open one again. Kept in localStorage per room and
 * member, so a reload, or an installed app opened again, does not pop up
 * a handout the player closed (features section 16).
 */
export type ClosedHandouts = {
  /** The storage key loaded, or null before the room knows who this is. */
  storageKey: string | null;
  /** Whether the list is kept in localStorage. A preview's is not, or the DM's next look would hide a handout that players still see. */
  stored: boolean;
  closed: ReadonlySet<string>;
  /** A handout opened again from the Library, shown before newer ones. */
  preferId: string | null;
  /**
   * The showing the player opened from the Library, while it is open. They
   * mean to press it next, so the popup takes a press at once, where one the
   * DM shows takes none at first (components/Dialog.tsx `rises`).
   */
  asked: string | null;
  /**
   * The handouts already showing when this page first had the room's view,
   * which do not pop up (handouts.ts seenOnLoad), or null until then. Kept
   * for this page load only.
   */
  seen: ReadonlySet<string> | null;
};

export const closedSlot = scopeSlot(() =>
  createStore<ClosedHandouts>(() => ({ storageKey: null, stored: true, closed: new Set<string>(), preferId: null, asked: null, seen: null })),
);

export function closedStorageKey(roomId: string, memberId: string): string {
  return `rvtt.handoutsClosed.${roomId}.${memberId}`;
}

/** Reads the list this device keeps for `storageKey`. With `stored` false, as in every preview, it starts empty and stays in memory. */
export function loadClosed(store: StoreApi<ClosedHandouts>, storageKey: string, stored = true): void {
  let raw: string | null = null;
  try {
    raw = stored ? localStorage.getItem(storageKey) : null;
  } catch {
    // Storage blocked: closing still works for this page load.
  }
  store.setState({ storageKey, stored, closed: decodeDismissed(raw), preferId: null, asked: null });
}

function save(store: StoreApi<ClosedHandouts>, closed: ReadonlySet<string>, preferId: string | null): void {
  const { storageKey, stored } = store.getState();
  store.setState({ closed, preferId });
  if (!storageKey || !stored) return;
  try {
    localStorage.setItem(storageKey, encodeDismissed(closed));
  } catch {
    // As above.
  }
}

export function closeHandout(store: StoreApi<ClosedHandouts>, key: string, handouts: Record<string, Handout | undefined>): void {
  save(store, keepShowing(new Set(store.getState().closed).add(key), handouts), null);
}

/** Pops a handout up again, in front of newer ones. */
export function openHandout(store: StoreApi<ClosedHandouts>, handout: Handout): void {
  const key = showingKey(handout);
  const { seen } = store.getState();
  // One that was showing when the page opened pops up too, once asked for.
  if (seen?.has(key)) store.setState({ seen: new Set([...seen].filter((k) => k !== key)) });
  const closed = new Set(store.getState().closed);
  closed.delete(key);
  store.setState({ asked: key });
  save(store, closed, handout.id);
}

/** The showing has left the popup, so it was asked for no longer. */
export function forgetAsked(store: StoreApi<ClosedHandouts>, key: string | null): void {
  if (key !== null && store.getState().asked === key) store.setState({ asked: null });
}

/**
 * Where this tab keeps the showing open in its popup: in sessionStorage,
 * which a reload of the same tab keeps and a new tab starts without.
 */
export function openStorageKey(roomId: string, memberId: string): string {
  return `rvtt.handoutOpen.${roomId}.${memberId}`;
}

/**
 * Counts every handout showing now as seen, once, when the page first has
 * the room's view, except the one this tab had open before it reloaded.
 * `openKey` is null where nothing is kept, as in "view as a player".
 */
export function markSeen(store: StoreApi<ClosedHandouts>, handouts: Record<string, Handout | undefined>, openKey: string | null): void {
  if (store.getState().seen) return;
  let open: string | null = null;
  try {
    open = openKey ? sessionStorage.getItem(openKey) : null;
  } catch {
    // Storage blocked: a reload pops up nothing that was showing.
  }
  store.setState({ seen: seenOnLoad(handouts, open) });
}

/** Keeps the showing open in this tab's popup, or forgets it once none is. */
export function rememberOpen(openKey: string | null, key: string | null): void {
  if (!openKey) return;
  try {
    if (key) sessionStorage.setItem(openKey, key);
    else sessionStorage.removeItem(openKey);
  } catch {
    // As above.
  }
}
