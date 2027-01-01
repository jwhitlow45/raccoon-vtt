import { useEffect, useRef, useState } from "react";
import { scopeSlot, useScopedIfAny } from "../state/scope.ts";

/**
 * Android's Back gesture, and the browser's Back button, close what floats
 * over the room (a phone's panel sheet or token action bar, a handout)
 * before they leave the room. Phones teach that habit, and leaving the
 * room by accident drops a player out of the game.
 *
 * Whatever floats registers here while it is open. While anything is open,
 * one history entry for the same URL sits on top of the room's own, marked
 * in its state. Back pops it, and the overlay opened last closes, or an open
 * dialog before a part of the room that came up under it (BackLayer). If more
 * stay open, a new entry goes on top. Something that stays open when Back
 * asks it to close, such as a sheet that says "Discard changes?" first,
 * keeps its place in that order, so the next Back is its answer. Closing
 * the last one some other way (its close button) takes the entry off again
 * with history.back(), so Forward and Back keep meaning what they did. The
 * router sees no change at all: the URL never changes.
 */

const MARK = "rvttOverlay";

export type HistoryLike = {
  readonly state: unknown;
  pushState(data: unknown, unused: string): void;
  replaceState(data: unknown, unused: string): void;
  back(): void;
};

/** Whether a history entry is the one this module put on top of the page. */
export function isOverlayEntry(state: unknown): boolean {
  return typeof state === "object" && state !== null && (state as Record<string, unknown>)[MARK] === true;
}

/** An entry's state with this module's mark taken off, and the page's own state kept. */
export function withoutMark(state: unknown): unknown {
  if (!isOverlayEntry(state)) return state;
  const { [MARK]: _mark, ...rest } = state as Record<string, unknown>;
  return Object.keys(rest).length === 0 ? null : rest;
}

/** The Navigation API's view of the session history, where the browser has it. */
type NavigationLike = {
  currentEntry: { index: number; url: string | null } | null;
  entries(): { url: string | null; key: string }[];
  traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> };
};

/** Goes to one entry of the history, and rejects where the browser goes nowhere. */
export type EntryStep = () => Promise<unknown>;

/**
 * The step onto the entry behind the current one, where that is this same
 * page (its URL), read from the Navigation API. Null where the browser lacks
 * it or the entry behind is another page, since history alone cannot see it.
 *
 * It names the entry it goes to and does not count from where the page
 * stands, as history.back() does. A reload that starts just as an entry is
 * pushed can leave the page believing it stands on that entry while the
 * browser stands on the one before (Chrome 158, by its reload button or
 * F5). One back from there leaves the room, and the named entry is refused.
 */
export function stepToSamePage(navigation: NavigationLike | undefined): EntryStep | null {
  const current = navigation?.currentEntry;
  if (!navigation || !current || current.url === null || current.index < 1) return null;
  const behind = navigation.entries()[current.index - 1];
  if (behind?.url !== current.url) return null;
  return () => {
    const went = navigation.traverseTo(behind.key);
    return Promise.all([went.committed, went.finished]);
  };
}

/**
 * Where something stands. A "dialog" is modal, over the whole room. What is
 * part of the "room" stands under every open dialog, even one it came up
 * after: narrowing the window turns the side panel into a sheet, and a
 * player's roll card comes when the DM asks. A "preview" covers the room it
 * was opened from and holds a whole room of its own, whose parts stand over
 * it. Left out, it stands over what was open before it, as a popover does,
 * in the room or in a dialog.
 */
export type BackLayer = "room" | "dialog" | "preview";

/** Which room something stands in, by identity: a preview's page is another one than the page it covers. */
const roomSlot = scopeSlot((): object => ({}));

/** Something open. `asked` from the Back that asked it to close until it unregisters or stays. */
type Entry = { close(): void; asked: boolean; layer: BackLayer | undefined; room: object | null };

/** Unregisters something open, once it closed. */
export type BackRegistration = {
  (): void;
  /** For something still open after a Back asked it to close: it has its place in the order again, under whatever opened over it since. Once unregistered, it does nothing. */
  stay(): void;
};

export class BackCloser {
  readonly #history: HistoryLike;
  readonly #open: Entry[] = [];
  /** Our entry is in the history, above the page's own. */
  #pushed = false;
  /** We stepped off our entry and the popstate of that has not arrived yet. */
  #leaving = false;

  /**
   * `stepBehind` gives the step onto the entry behind the current one when
   * that is this same page, as far as the browser can show
   * (`stepToSamePage`). Null when it cannot tell.
   */
  constructor(history: HistoryLike, stepBehind: () => EntryStep | null = () => null) {
    this.#history = history;
    // A page reloaded with a sheet open still has the sheet's entry on top,
    // though nothing is open after the reload. Left there, the first Back
    // would only step off it and seem to do nothing, so it goes now, but
    // only onto an entry shown to be this page. A sheet's entry pushed just
    // as a reload began can land on the room's own entry instead (Chrome,
    // seen after a phone's resize), and stepping back from there leaves the
    // room. Where the entry behind is another page, or the browser cannot
    // show it or refuses to go there, the mark is taken off this entry in
    // place, and the room stays. Without the Navigation API (older Safari
    // and Firefox) that costs one more Back after a reload with a sheet
    // open: it lands on the room's own entry, and only the next leaves. A
    // reload never loses the room there, since nothing steps.
    if (!isOverlayEntry(history.state)) return;
    const unmark = () => {
      if (isOverlayEntry(history.state)) history.replaceState(withoutMark(history.state), "");
    };
    const step = stepBehind();
    if (!step) {
      unmark();
      return;
    }
    this.#leaving = true;
    step().catch(() => {
      // The viewer's own Back can take the step's place, and its popstate has then settled everything.
      if (!this.#leaving) return;
      this.#leaving = false;
      unmark();
      this.#sync();
    });
  }

  /** Registers something open. Returns the function that unregisters it once it closed. */
  open(close: () => void, layer?: BackLayer, room: object | null = null): BackRegistration {
    const entry: Entry = { close, asked: false, layer, room };
    const over = layer === "room" ? this.#open.findIndex((other) => other.layer === "dialog" || (other.layer === "preview" && other.room === room)) : -1;
    this.#open.splice(over === -1 ? this.#open.length : over, 0, entry);
    this.#sync();
    const unregister = () => {
      const i = this.#open.indexOf(entry);
      if (i === -1) return;
      this.#open.splice(i, 1);
      this.#sync();
    };
    const stay = () => {
      entry.asked = false;
      this.#sync();
    };
    return Object.assign(unregister, { stay });
  }

  /** Call on every popstate. */
  popped(state: unknown): void {
    if (this.#leaving) {
      this.#leaving = false;
      this.#sync();
      return;
    }
    if (!this.#pushed || isOverlayEntry(state)) return;
    this.#pushed = false;
    // The overlay on top is closed and passed over now, not when its
    // owner gets round to unregistering it (after a render), so whatever is
    // still open under it gets a new entry at once and the next Back closes
    // that too. An owner that shows something else in its place, such as the
    // next handout, registers that anew, and one that stayed open takes its
    // place again (useBackClose).
    const top = this.#open.findLast((entry) => !entry.asked);
    if (top) {
      top.asked = true;
      top.close();
    }
    this.#sync();
  }

  #sync(): void {
    if (this.#leaving) return;
    const want = this.#open.some((entry) => !entry.asked);
    if (want && !this.#pushed) {
      const prev = this.#history.state;
      // Forward goes back onto an entry that a Back stepped off. What opens there takes that entry as its own: with a second on top, a Back would only step from one to the other and close nothing.
      if (!isOverlayEntry(prev)) this.#history.pushState({ ...(typeof prev === "object" && prev !== null ? prev : {}), [MARK]: true }, "");
      this.#pushed = true;
    } else if (!want && this.#pushed) {
      this.#pushed = false;
      // Only our own entry is taken off. When the page moved on (a link to
      // Home pushed past it), Back from there must not be undone here.
      if (!isOverlayEntry(this.#history.state)) return;
      this.#leaving = true;
      this.#history.back();
    }
  }
}

let shared: BackCloser | null = null;

function closer(): BackCloser {
  if (!shared) {
    const instance = new BackCloser(window.history, () => stepToSamePage((window as unknown as { navigation?: NavigationLike }).navigation));
    window.addEventListener("popstate", (e) => instance.popped(e.state));
    shared = instance;
  }
  return shared;
}

/**
 * While `open` is set, Back calls `close` instead of leaving the page.
 *
 * `open` may name what is shown, such as a handout's key. Something new
 * shown in the same place is then registered anew: the Back that closed
 * the last one used up its history entry, and without a new one the next
 * Back would leave the room with the next handout still on screen.
 *
 * `close` may leave it open: to ask before typed changes go, or while an
 * answer is on its way. It then keeps its place in the Back order, with no
 * word from its owner, so no Back is ever spent on what lies under it.
 *
 * `layer` is where it stands, the same each time it renders.
 */
export function useBackClose(open: boolean | string | null, close: () => void, layer?: BackLayer): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  const registered = useRef<BackRegistration | null>(null);
  const room = useScopedIfAny(roomSlot);
  // Counts the Backs that asked it to close, so a render follows each and shows whether it did.
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    // Made when the room first shows, not when something first opens, so
    // an entry left by a reload is gone before the first Back.
    const backCloser = closer();
    if (!open) return;
    registered.current = backCloser.open(() => {
      closeRef.current();
      setAsked((n) => n + 1);
    }, layer, room);
    return registered.current;
  }, [open, layer, room]);
  // Still open after that render, it takes its place again. This effect comes after the one above, whose cleanup has by then unregistered whatever did close, and that never comes back. React renders a Back's changes before the browser reports the next Back.
  useEffect(() => {
    if (asked > 0) registered.current?.stay();
  }, [asked]);
}
