import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useUiScale } from "../features/device/settings.ts";
import { isComposing } from "./composing.ts";
import { escapeIsTaken } from "./escapeFirst.ts";
import { focusThere, openerNow, openerOf, pageHome, rememberLayerOpener, useLayerOpener } from "./opener.ts";
import { scopeSlot, useScopedIfAny } from "../state/scope.ts";

/**
 * Where the room's spoken updates go (fresh-eyes announce A9, D-261222-173).
 * A modal makes the room inert, and a live region there is not heard, so
 * the room's and the alert's voices speak from inside the innermost open
 * modal. Each of the three modal primitives below registers its root while
 * it holds the room inert. The order is the stacking order: a new root goes
 * on top, and the dialogs raiseModalsAbove reopens over a sheet that turned
 * modal go back above it (`raise`). The topmost root that is open and not
 * inert wins. Registration follows the primitive's own lifetime, never a
 * `close` event, which raiseModalsAbove's reopening fires too.
 */
export type SpeechRoots = {
  add(root: HTMLElement): () => void;
  /** Puts these roots back on top, in this order, as raiseModalsAbove reopens them. */
  raise(roots: readonly Element[]): void;
  top(): HTMLElement | null;
  subscribe(fn: () => void): () => void;
};

export function speechRoots(): SpeechRoots {
  let roots: HTMLElement[] = [];
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const fn of listeners) fn();
  };
  return {
    add(root) {
      roots = [...roots.filter((r) => r !== root), root];
      tell();
      return () => {
        if (!roots.includes(root)) return;
        roots = roots.filter((r) => r !== root);
        tell();
      };
    },
    raise(raised) {
      const moved = roots.filter((r) => raised.includes(r));
      if (moved.length === 0) return;
      moved.sort((a, b) => raised.indexOf(a) - raised.indexOf(b));
      roots = [...roots.filter((r) => !moved.includes(r)), ...moved];
      tell();
    },
    top() {
      for (let i = roots.length - 1; i >= 0; i--) {
        const root = roots[i]!;
        if (!root.isConnected) continue;
        // A dialog that is closed, such as a sheet hidden, speaks for nothing. Other roots have no `open`.
        if ((root as { open?: unknown }).open === false) continue;
        if (root.closest("[inert]") !== null) continue;
        return root;
      }
      return null;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/** One registry per Room page, so "view as a player" keeps its own and never takes the DM's voices (D-261222-029). */
export const speechRootsSlot = scopeSlot(speechRoots);

/**
 * A `<dialog>` opened with showModal(), for anything that declares itself
 * modal over the room. The browser then makes everything behind it inert,
 * so neither Tab nor a screen reader reaches the room's controls, which
 * `aria-modal` alone only promises. The monster filters sheet, the image
 * picker's Modal, the handout popup, "view as a player", the scene menu's
 * sheets, the stamp sheets and the stamp picker use it.
 *
 * What the hook adds to showModal():
 * - Escape asks the owner to close instead of closing the element itself,
 *   so the owner's state decides, and could keep a dialog with unsaved work
 *   open.
 * - Tab and Shift+Tab wrap inside the dialog. Past the last control the
 *   browser would otherwise move focus out to its own toolbar.
 * - Closing gives focus back to the control that opened it, which the
 *   browser cannot do itself while that control is still inert.
 *
 * The dialog element keeps `aria-modal="true"` too: the room's Escape
 * handlers look for that attribute to leave their own sheets alone while a
 * dialog is open (useEscape in pages/RoomChrome.tsx, and the label pane in
 * features/builder/LabelPane.tsx). Give it `tabIndex={-1}`, since it takes
 * the first focus so a screen reader starts at its label, unless a field
 * inside has autoFocus.
 *
 * The dialog takes this device's interface size (features/device/layout.ts)
 * with the rest of the chrome. A dialog that holds its own pointer math, a
 * zoomable image or a whole Room page, passes `zoom: false`, since a zoomed
 * box would put its pointer and its pixels in different units. `zoom`
 * multiplies viewport units too, so a card inside sizes itself by shares
 * of the dialog, which covers the screen, never by `vw` or `dvh`.
 */
export function useModalDialog(
  dialog: RefObject<HTMLDialogElement | null>,
  options: {
    onClose(): void;
    /** Where focus returns on close. By default, whatever had focus when the dialog opened. */
    returnFocus?: RefObject<HTMLElement | null>;
    /** False keeps the dialog at 100% whatever the interface size. */
    zoom?: boolean;
    /**
     * Holds an element while the owner refuses every close, as Generate a
     * dungeon does while a floor's create waits for its answer
     * (docs/design/design-v1-floors.md phase 3, 3.7). A close the browser
     * makes itself then opens the dialog again at once, with focus on that
     * element. Without it a native close asks the owner to close, as Escape
     * does.
     */
    keepOpen?: RefObject<HTMLElement | null>;
    /** The dialog holds a whole Room, as "view as a player" does. That has voices of its own (D-261222-029), and its panels' questions are its own to answer. */
    holdsRoom?: true;
  },
): void {
  const latest = useRef(options);
  latest.current = options;
  const speech = useScopedIfAny(speechRootsSlot);
  const speaks = options.holdsRoom !== true;
  // Read during the first render, before React commits the dialog: a field inside it with autoFocus takes focus in the commit (openingFocus). A press counts where it did not focus, as in Safari (lib/opener.ts).
  const [beforeCommit] = useState(() => openerNow()?.el ?? null);
  const opening = useRef<OpeningFocus<HTMLElement> | null>(null);
  const deviceScale = useUiScale();
  const scale = options.zoom === false ? 1 : deviceScale;
  // A layout effect, so the dialog is modal before the first paint and never shows as a plain element.
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const now = focusedElement();
    opening.current = openingFocus(opening.current, now === document.body ? beforeCommit : now, (node) => el.contains(node), beforeCommit);
    const { opener, first } = opening.current;
    // For a layer opened from inside this dialog that outlives it, such as the panel a search result lands on (lib/opener.ts openerChain).
    rememberLayerOpener(el, opener && !el.contains(opener) ? openerOf(document.body, opener) : null);
    if (!el.open) el.showModal();
    (first ?? el).focus({ preventScroll: true });
    const onCancel = (e: Event) => {
      if (!isOwnCancel(e, el)) return;
      e.preventDefault();
      latest.current.onClose();
    };
    /** Where the focus last was in the dialog, as the browser moves it out while it closes one. */
    let inside: HTMLElement | null = null;
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement) inside = e.target;
    };
    // Chrome closes without a cancel event when Escape repeats with no tap or click in between.
    // A close event left over from an earlier cleanup, such as React's development double mount, finds the dialog open again and is ignored.
    const onNativeClose = () => {
      if (nativeClose(el, latest.current.keepOpen?.current ?? null, latest.current.onClose) !== "closed") return;
      // An owner that asks about changes first, or answers no to that, has kept a dialog that is out of sight by now.
      setTimeout(() => {
        if (!el.isConnected || el.open) return;
        el.showModal();
        (inside?.isConnected ? inside : el).focus({ preventScroll: true });
      });
    };
    const onKey = (e: KeyboardEvent) => {
      containTab(el, e);
      // One Escape answers one question: a control inside that has asked something since hears the key after this and takes its own back.
      if (e.key !== "Escape" || e.defaultPrevented || isComposing(e) || latest.current.holdsRoom || escapeIsTaken(e.target, el)) return;
      // Answered here, as Chrome would close the dialog by itself at the second Escape in a row, with no `cancel` to say no to.
      if (el.querySelector("[data-asks]") === null) return;
      e.preventDefault();
      latest.current.onClose();
    };
    el.addEventListener("cancel", onCancel);
    el.addEventListener("close", onNativeClose);
    el.addEventListener("keydown", onKey);
    el.addEventListener("focusin", onFocus);
    const unspeak = speaks ? speech?.add(el) : undefined;
    return () => {
      unspeak?.();
      el.removeEventListener("cancel", onCancel);
      el.removeEventListener("close", onNativeClose);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("focusin", onFocus);
      // Closed before focus moves: the control to focus is inert while the dialog is modal.
      if (el.open) el.close();
      // A caller that read what had focus as it opened, as the shortcut sheet and the search do, may hold the page itself, which is no place to go back to.
      const asked = latest.current.returnFocus?.current ?? null;
      const target = asked !== document.body && asked !== null ? asked : opener;
      if (!target?.isConnected) {
        // The opener is gone, or there was none: focus goes to the page home, never the body (contract 1.2), once the commit that closes the dialog is done.
        queueMicrotask(() => {
          const now = document.activeElement;
          if (now === null || now === document.body) focusThere(pageHome());
        });
        return;
      }
      target.focus({ preventScroll: true });
      /*
       * An opener disabled while its dialog is open, such as the file
       * picker that starts a map import, is enabled again in the commit
       * that unmounts the dialog, but after this cleanup runs. Its focus()
       * did nothing and focus fell to the page. Once the commit is done it
       * can take focus, unless something else took it meanwhile.
       */
      if (document.activeElement === target) return;
      queueMicrotask(() => {
        const lost = () => document.activeElement === null || document.activeElement === document.body;
        if (target.isConnected && lost()) target.focus({ preventScroll: true });
        // One that is hidden or still off by now takes none.
        if (lost()) focusThere(pageHome());
      });
    };
  }, [dialog, beforeCommit, speech, speaks]);

  // Through the DOM rather than the dialog's own style, so every dialog takes it without passing it along.
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.style.setProperty("zoom", scale === 1 ? "" : String(scale));
    el.style.setProperty("--rvtt-ui", scale === 1 ? "" : String(scale));
    el.toggleAttribute("data-rvtt-small-ui", scale < 1);
  }, [dialog, scale]);
}

/** Whether the browser asks this dialog to close. A file field in it sends a `cancel` too, which bubbles, when the device's picker is put away with nothing picked. */
function isOwnCancel(e: Event, el: HTMLDialogElement): boolean {
  return e.target === el;
}

/**
 * What a `close` event the hook did not ask for does. One that finds the
 * dialog open again is left over from an earlier cleanup and does nothing.
 * While the owner keeps the dialog open (`keepOpen`), the dialog opens
 * again at once with focus on the held element, so a busy dialog never
 * disappears with its work still running. Otherwise the owner is asked to
 * close, as Escape asks.
 */
export function nativeClose(el: Pick<DialogLike, "open" | "showModal">, keep: { focus(options?: FocusOptions): void } | null, onClose: () => void): "ignored" | "reopened" | "closed" {
  if (el.open) return "ignored";
  if (keep) {
    el.showModal();
    keep.focus({ preventScroll: true });
    return "reopened";
  }
  onClose();
  return "closed";
}

/** How a sheet's `<dialog>` stands: closed (hidden, or not yet open), open beside the map with show(), or modal with showModal(). */
export type SheetDialogState = "closed" | "shown" | "modal";
export type SheetDialogStep = "close" | "show" | "showModal";

/**
 * What takes a sheet's `<dialog>` from how it stands to how its sheet asks
 * (docs/design/design-v1-layout-hierarchy.md 4.2): show() or showModal() to open,
 * close() to hide, and close() then the other open for a change of mode,
 * since a dialog cannot change between modal and not while open.
 */
export function sheetDialogSteps(now: SheetDialogState, want: { shown: boolean; modal: boolean }): SheetDialogStep[] {
  const next: SheetDialogState = !want.shown ? "closed" : want.modal ? "modal" : "shown";
  if (next === now) return [];
  if (next === "closed") return ["close"];
  const open: SheetDialogStep = next === "modal" ? "showModal" : "show";
  return now === "closed" ? [open] : ["close", open];
}

/**
 * Where focus goes once a sheet's dialog has taken its steps. The browser
 * runs its own focusing steps on show(), showModal() and close(), which no
 * sheet asked for, so the hook puts focus where the sheet's rules say:
 * - Opened, beside the map: back where it was, so a turn strip's tap that
 *   opens Initiative leaves focus on the strip. A request Room makes after
 *   (the sheet's title, for a panel picked from the list) still wins.
 *   Opened modal: where the browser put it, inside, since outside is inert.
 * - Switched between modes: the element inside the sheet that had it.
 * - Closed with focus inside: on `hide`, the element that stands for the
 *   sheet (Panels), else lost to the page, as when a sheet unmounted, for
 *   Room's own decision after a sheet closes. Focus elsewhere stays there.
 * - Made modal with focus outside it or on the page, for a sheet that names
 *   a `title` to land on: its title. The browser's own pick is the dialog's
 *   first control, which for a sheet swiped up to fill the screen is its
 *   Back (docs/design/design-v1-sheet-swipe.md 4.7).
 * Null leaves focus where the browser put it, and "page" blurs it.
 */
export function sheetFocusAfter(input: { steps: readonly SheetDialogStep[]; before: "inside" | "outside" | "page"; hiding: boolean; title?: boolean }): "before" | "page" | "hide" | "title" | null {
  const { steps, before } = input;
  if (steps.length === 0) return null;
  const last = steps[steps.length - 1];
  if (input.title && last === "showModal" && before !== "inside") return "title";
  if (last === "close") {
    if (before === "outside") return "before";
    return input.hiding ? "hide" : "page";
  }
  if (steps.length === 2) return before === "inside" ? "before" : last === "showModal" ? null : before === "outside" ? "before" : "page";
  if (last === "showModal") return null;
  return before === "page" ? "page" : "before";
}

/** The parts of a `<dialog>` a sheet's steps use, so they run in tests without a DOM. */
export type DialogLike = {
  open: boolean;
  show(): void;
  showModal(): void;
  close(): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
};

/**
 * Counts the closes the hook asked for. The browser fires `close` a task
 * after close(), so each close event heard is the hook's own while any is
 * owed, and otherwise the viewer's: a repeated Escape that closed the
 * modal with no cancel event.
 */
export function closeLedger(): { mark(): void; heard(): "own" | "viewer" } {
  let owed = 0;
  return {
    mark() {
      owed++;
    },
    heard() {
      if (owed === 0) return "viewer";
      owed--;
      return "own";
    },
  };
}

/**
 * Takes the steps on the dialog. `aria-modal` is set only once showModal()
 * has run and removed before every close(), so a closed or plain sheet is
 * never taken for a modal by the room's readers of one.
 */
export function applySheetDialogSteps(el: DialogLike, steps: readonly SheetDialogStep[], ledger: { mark(): void }): void {
  for (const step of steps) {
    if (step === "close") {
      el.removeAttribute("aria-modal");
      if (!el.open) continue;
      ledger.mark();
      el.close();
    } else if (step === "show") el.show();
    else {
      el.showModal();
      el.setAttribute("aria-modal", "true");
    }
  }
}

/**
 * Puts modal dialogs that were open back above a sheet that has just been
 * made modal. showModal() stacks the sheet over every dialog already in the
 * top layer, so a sheet that turns modal with a dialog of its own open, as
 * the Token sheet does when a phone's turn strip takes the band and a
 * keyboard shrinks the screen, covered that dialog's Name and Add
 * (TOKEN-SHEET-BAND-DIALOG). Each is closed and opened again in the order
 * given, the order they opened in, so the stack reads as it did. The close
 * event that follows finds the dialog open again, which useModalDialog
 * ignores. Focus goes back to the control that had it. A dialog the sheet
 * stands inside stays under it: "Viewing as Pat" holds the previewed room,
 * and raised over its own Panels sheet it covered every tile.
 */
export function raiseModalsAbove(dialogs: readonly { contains(node: Node | null): boolean; close(): void; showModal(): void }[], sheet: HTMLElement, active: HTMLElement | null): void {
  for (const d of dialogs) {
    if (d.contains(sheet)) continue;
    const held = active !== null && d.contains(active) ? active : null;
    d.close();
    d.showModal();
    held?.focus({ preventScroll: true });
  }
}

/** Whether raiseModalsAbove gives focus back to `active`: it stands in one of the dialogs it raises. */
export function raisedHolds(dialogs: readonly { contains(node: Node | null): boolean }[], sheet: HTMLElement, active: HTMLElement | null): boolean {
  return active !== null && dialogs.some((d) => !d.contains(sheet) && d.contains(active));
}

/*
 * How many sheets are taking their dialog steps right now. The steps move
 * focus synchronously, the browser's focusing steps and then the hook's
 * own placing, and neither is the viewer moving it.
 */
let stepping = 0;

/** Whether a focus event comes from a sheet's dialog steps, for a reader that tracks where the viewer put focus (Room's dock). */
export function sheetStepping(): boolean {
  return stepping > 0;
}

/**
 * A panel sheet as one `<dialog>` kept mounted from the moment its panel
 * opens until it closes (docs/design/design-v1-layout-hierarchy.md 4.2), so no
 * change of mode, no Hide and no rotation remounts the panel, and its
 * draft, scroll and subpage stay. `shown` false closes it with its content
 * kept. `modal` opens it with showModal() and `aria-modal="true"`, which
 * the room's readers of an open modal see only while it shows, so after
 * Hide the map's shortcuts and Escape work again at once.
 *
 * While modal it takes useModalDialog's Tab wrapping and its Escape, which
 * asks `onCancel`. Chrome can close a modal dialog with no cancel event
 * when Escape repeats with no tap between: a close this hook did not ask
 * for is the viewer closing the sheet, so it drops the marker and calls
 * `onCancel` too. A sheet whose form asks first is still shown after it, and
 * opens again with the question in it. `hideFocus` is where focus goes when
 * the sheet hides with focus inside it, as Hide does. Unmounting closes the
 * dialog first, so whatever decides focus after a sheet closes finds nothing
 * inert.
 */
export function useSheetDialog(
  dialog: RefObject<HTMLDialogElement | null>,
  options: {
    shown: boolean;
    modal: boolean;
    onCancel(): void;
    hideFocus?: RefObject<HTMLElement | null>;
    /** Where focus goes when the sheet turns modal with focus outside it or on the page (sheetFocusAfter "title"). */
    modalFocus?: RefObject<HTMLElement | null>;
  },
): void {
  const latest = useRef(options);
  latest.current = options;
  useLayerOpener(dialog);
  const [ledger] = useState(closeLedger);
  const state = useRef<SheetDialogState>("closed");
  const speech = useScopedIfAny(speechRootsSlot);
  // While the sheet is modal it holds the room inert, so the room's voices speak from it.
  const unspeak = useRef<(() => void) | null>(null);
  /*
   * What had focus inside the sheet when the effects were last cleaned up
   * with the sheet still mounted. React's development StrictMode cleans up
   * and runs a new component's effects again at once, which closes and
   * opens the dialog: focus goes back to that element, never to where the
   * browser's focusing steps put it.
   */
  const held = useRef<HTMLElement | null>(null);
  const { shown, modal } = options;
  // Counts the closes the browser made by itself, so the steps run again after each and find the dialog closed.
  const [closes, setCloses] = useState(0);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const steps = sheetDialogSteps(state.current, { shown, modal });
    if (steps.length === 0) return;
    const active = focusedElement();
    const before = active === null || active === document.body ? "page" : el.contains(active) ? "inside" : "outside";
    const focus = sheetFocusAfter({ steps, before, hiding: !shown, title: latest.current.modalFocus !== undefined });
    const keep = held.current;
    held.current = null;
    // Every open modal that is not a sheet stands above this one, whatever order the sheet took its modal step in.
    const above = steps[steps.length - 1] === "showModal" ? Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open][aria-modal="true"]:not([data-rvtt-sheet])')) : [];
    /*
     * Focus that will go back to the element that had it never left, as
     * far as the page can tell: the browser's moves on the way are not
     * heard, so a field does not save or drop its draft on a blur the
     * viewer never made, as a change of mode would otherwise make it. A
     * field in a dialog above the sheet makes the same round trip as the
     * dialog is raised, and a number half typed in it must not be selected
     * for the next digit to replace (numberEntry.ts).
     */
    const returns = focus === "before" || raisedHolds(above, el, active);
    const roundTrip = returns && keep === null && active !== null && canTakeFocus(active);
    const hear = roundTrip ? deafToFocus() : null;
    stepping++;
    try {
      applySheetDialogSteps(el, steps, ledger);
      const wasModal = state.current === "modal";
      state.current = !shown ? "closed" : modal ? "modal" : "shown";
      if (state.current === "modal" && (!wasModal || steps.includes("showModal"))) {
        unspeak.current?.();
        unspeak.current = speech?.add(el) ?? null;
      } else if (state.current !== "modal") {
        unspeak.current?.();
        unspeak.current = null;
      }
      raiseModalsAbove(above, el, active);
      speech?.raise(above.filter((d) => !d.contains(el)));
      if (shown && keep?.isConnected && el.contains(keep)) {
        keep.focus({ preventScroll: true });
        return;
      }
      if (focus === "before") {
        if (active?.isConnected) active.focus({ preventScroll: true });
        // What had it may be gone or hidden by this same render, such as a token bar folded under the sheet. Focus then goes to the page, as before sheets were dialogs, for the room to place.
        if (focusedElement() !== active) focusedElement()?.blur();
      } else if (focus === "hide") {
        const target = latest.current.hideFocus?.current;
        if (target?.isConnected) target.focus({ preventScroll: true });
        else focusedElement()?.blur();
      } else if (focus === "page") focusedElement()?.blur();
      else if (focus === "title" && !returns) latest.current.modalFocus?.current?.focus({ preventScroll: true });
    } finally {
      stepping--;
      hear?.();
    }
  }, [dialog, shown, modal, closes, ledger, speech]);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const onCancel = (e: Event) => {
      if (!isOwnCancel(e, el)) return;
      e.preventDefault();
      latest.current.onCancel();
    };
    const onNativeClose = () => {
      if (ledger.heard() === "own" || el.open) return;
      state.current = "closed";
      unspeak.current?.();
      unspeak.current = null;
      el.removeAttribute("aria-modal");
      latest.current.onCancel();
      setCloses((n) => n + 1);
    };
    const onKey = (e: KeyboardEvent) => {
      if (state.current === "modal") containTab(el, e);
    };
    el.addEventListener("cancel", onCancel);
    el.addEventListener("close", onNativeClose);
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("cancel", onCancel);
      el.removeEventListener("close", onNativeClose);
      el.removeEventListener("keydown", onKey);
      // The sheet closes for good: closed before it leaves the page, and focus that was inside is lost to the page, as when a sheet unmounted, for Room to place.
      const active = focusedElement();
      const inside = active !== null && el.contains(active);
      applySheetDialogSteps(el, ["close"], ledger);
      state.current = "closed";
      unspeak.current?.();
      unspeak.current = null;
      held.current = inside ? active : null;
      if (inside) focusedElement()?.blur();
    };
  }, [dialog, ledger]);
}

/**
 * Keeps Tab and Shift+Tab inside `root`: from its last control to its
 * first, and back. useModalDialog's `<dialog>` does it, and so does a modal
 * layer that cannot be one, such as the fight's alerts opened over the
 * screen, whose cards must stay mounted (InitiativeStrip.tsx FightAlerts).
 */
export function containTab(root: HTMLElement, e: KeyboardEvent): void {
  if (e.key !== "Tab") return;
  const stops = tabStops(focusableIn(root), radioOf);
  const next = wrapFocusIndex(stops.length, stopIndex(stops, document.activeElement as HTMLElement | null, radioOf), e.shiftKey);
  if (next === null) return;
  e.preventDefault();
  stops[next]?.focus();
}

/**
 * Everything on the page but `root` made inert, as showModal() makes it
 * for a `<dialog>`: the siblings of `root` and of each of its ancestors up
 * to the body, so nothing behind takes focus, a tap or a screen reader's
 * attention. It keeps doing so until undone: something that arrives
 * meanwhile beside one of them, such as a player's roll card portaled to
 * the body above the fight's alerts opened over the screen, is made inert
 * as it arrives, as the browser does for a modal dialog's top layer.
 * Returns the undo, which leaves alone what was inert already.
 */
export function inertOutside(root: HTMLElement, speech?: SpeechRoots | null): () => void {
  const unspeak = speech?.add(root);
  const made: Element[] = [];
  const parents: HTMLElement[] = [];
  const stillOut = (sibling: Element, node: Element) => {
    if (sibling === node || sibling.contains(root) || sibling.hasAttribute("inert")) return;
    sibling.setAttribute("inert", "");
    made.push(sibling);
  };
  for (let node: HTMLElement | null = root; node && node !== document.body; node = node.parentElement) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    parents.push(parent);
    for (const sibling of Array.from(parent.children)) stillOut(sibling, node);
  }
  const arrivals = new MutationObserver((records) => {
    for (const record of records) {
      for (const added of record.addedNodes) if (added instanceof Element) stillOut(added, root);
    }
  });
  for (const parent of parents) arrivals.observe(parent, { childList: true });
  return () => {
    unspeak?.();
    arrivals.disconnect();
    for (const el of made) el.removeAttribute("inert");
  };
}

/** Whether focus put on `el` now would land: it is on the page, drawn and not inert. One that this render hid, such as a field in a folded token bar, would not. */
function canTakeFocus(el: HTMLElement): boolean {
  return el.isConnected && el.getClientRects().length > 0 && el.closest("[inert]") === null;
}

const FOCUS_EVENTS = ["focus", "blur", "focusin", "focusout"] as const;

/**
 * Stops every focus event before the page's own listeners hear it, React's
 * included, until the returned function runs. Window's capture comes first
 * on every event's path.
 */
function deafToFocus(): () => void {
  const swallow = (e: Event) => e.stopImmediatePropagation();
  for (const type of FOCUS_EVENTS) window.addEventListener(type, swallow, true);
  return () => {
    for (const type of FOCUS_EVENTS) window.removeEventListener(type, swallow, true);
  };
}

function focusedElement(): HTMLElement | null {
  return typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

export type OpeningFocus<T> = { opener: T | null; first: T | null };

/**
 * Who had focus before the dialog opened, and what inside it takes the
 * first focus. React focuses a field marked autoFocus (a new journal
 * page's title, the pasted stat block) while it commits the dialog, which
 * is before this hook's layout effect runs. Read there, the opener was that
 * field, gone once the dialog closed, so focus fell to the page, and the
 * dialog then took focus from the field. So when focus is already inside,
 * the field keeps it and the opener is what had focus before the commit.
 *
 * It is read once per dialog (`saved` holds the first reading). React's
 * StrictMode runs the effect a second time in development, after a
 * cleanup that gave focus back to the opener. Read again there, focus was
 * outside, and the dialog took it from the field in development only.
 */
export function openingFocus<T>(saved: OpeningFocus<T> | null, active: T | null, inDialog: (el: T) => boolean, beforeCommit: T | null): OpeningFocus<T> {
  if (saved) return saved.first === null || inDialog(saved.first) ? saved : { opener: saved.opener, first: null };
  if (active !== null && inDialog(active)) return { opener: beforeCommit, first: active };
  return { opener: active, first: null };
}

/** What Tab may visit, and the arrow keys' stops along a row. */
export const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The controls Tab visits inside the dialog, in order, without those hidden in a folded section. */
function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

/** A native radio's group, read for tabStops. */
function radioOf(el: HTMLElement): RadioMark | null {
  return el instanceof HTMLInputElement && el.type === "radio" && el.name ? { name: el.name, checked: el.checked } : null;
}

export type RadioMark = { name: string; checked: boolean };

/**
 * The places Tab stops in the dialog, in order. A group of native radios
 * (one name, as ChooseOne and Swatches render) is one stop, as the
 * browser makes it: its checked radio, or its first when none is checked.
 * Counted radio by radio, a group last in a dialog with no footer took
 * Shift+Tab from the first control to its last radio whatever was
 * checked, and Tab from a checked radio that was not the group's last
 * left the dialog for the browser's toolbar.
 */
export function tabStops<T>(controls: readonly T[], radio: (control: T) => RadioMark | null): T[] {
  const stops = new Map<string, T>();
  for (const control of controls) {
    const mark = radio(control);
    if (!mark) continue;
    const current = stops.get(mark.name);
    // The first option holds the group's place until a checked one turns up.
    if (current === undefined || (mark.checked && !radio(current)?.checked)) stops.set(mark.name, control);
  }
  return controls.filter((control) => {
    const mark = radio(control);
    return !mark || stops.get(mark.name) === control;
  });
}

/** Where the focused control sits among the stops. A radio that is not its group's stop counts as that stop. -1 when focus is elsewhere, such as on the dialog itself. */
export function stopIndex<T>(stops: readonly T[], active: T | null, radio: (control: T) => RadioMark | null): number {
  if (active === null) return -1;
  const at = stops.indexOf(active);
  if (at !== -1) return at;
  const mark = radio(active);
  return mark ? stops.findIndex((stop) => radio(stop)?.name === mark.name) : -1;
}

/**
 * Where Tab goes when it would leave the dialog: from the last control to
 * the first, and with Shift from the first (or from the dialog itself,
 * which has focus when it opens) to the last. Null leaves Tab to the
 * browser, which moves between the controls in between.
 */
export function wrapFocusIndex(count: number, active: number, shift: boolean): number | null {
  if (count === 0) return null;
  if (shift) return active <= 0 ? count - 1 : null;
  return active === -1 || active === count - 1 ? 0 : null;
}
