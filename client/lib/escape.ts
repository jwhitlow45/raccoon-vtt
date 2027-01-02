import { useRef } from "react";
import { scopeSlot } from "../state/scope.ts";
import { isComposing } from "./composing.ts";
import { canFocus, focusThere, nearestHome, pageHome } from "./opener.ts";

/**
 * What Escape does in the room, nearest first (contract 1.4): a question
 * open in a panel ("step", openStep) is cancelled wherever focus is but in a
 * text field, before the sheet it stands in or anything else closes. A modal
 * dialog or a sheet over the whole screen closes itself, so nothing here
 * acts. A map pane's own field belongs to the pane, which closes on it.
 * With focus in no field, a phone's panel sheet closes first, and placing
 * goes on under it. A map pane closes next, by its own handler, and only
 * then does placing stop ("placing"). Any other text field in a layer that
 * is not modal takes the field step (row 8): Escape leaves the field for its
 * home, and a phone's sheet then closes on the next press. After those come
 * the token action bar, then a Multi-select group whose bar is
 * hidden, which Escape lets go of as Done does, then a selected token
 * whose bar is hidden, which it lets go of (state/selection.ts dismissal).
 * A field that is not for typing, such as a switch, is no field here
 * (`editing` is `isTextField`).
 */
export function escapeTarget(input: {
  /** A question waits for its answer, with no modal over it. */
  step?: boolean;
  dialogOpen: boolean;
  editing: boolean;
  sheetOpen: boolean;
  actionBar: boolean;
  group: boolean;
  token?: boolean;
  /** Focus is in a field of a map pane, whose own Escape closes the pane. */
  paneField?: boolean;
  /** A map pane is open, which takes Escape itself unless focus is in a field outside it. */
  pane?: boolean;
  /** Something waits for a tap on the map (features/tokens/placement.ts keysAside). */
  placing?: boolean;
}): "step" | "placing" | "field" | "sheet" | "actionBar" | "group" | "token" | null {
  if (input.step && !input.editing) return "step";
  if (input.dialogOpen || input.paneField) return null;
  if (input.sheetOpen && !input.editing) return "sheet";
  if (input.placing) return input.pane && !input.editing ? null : "placing";
  if (input.editing) return "field";
  if (input.actionBar) return "actionBar";
  if (input.group) return "group";
  if (input.token) return "token";
  return null;
}

/** A question open in a panel: what is drawn of it, and its Cancel. */
export type EscapeStep = { el: Element; cancel(): void };

/** The questions open in one Room, the newest last. */
export const escapeStepsSlot = scopeSlot(() => new Set<EscapeStep>());

/**
 * The question the next Escape is about: the newest one on show. One in a
 * sheet put away is out of sight, and one under a modal waits until that
 * closes, but the sheet it stands in itself is no modal over it.
 */
export function openStep(steps: Iterable<EscapeStep>, modals: Iterable<Pick<Element, "contains">>): EscapeStep | null {
  const over = [...modals];
  return [...steps].findLast((step) => canFocus(step.el) && over.every((modal) => modal.contains(step.el))) ?? null;
}

/** Where focus goes when Escape leaves `field`: its home, else the page home (contract 1.5). */
export function fieldHome(field: Element | null): HTMLElement | null {
  return nearestHome(field) ?? pageHome(field);
}

/** Leaves `field` for its home. Returns whether focus landed there. */
export function leaveField(field: Element | null): boolean {
  return focusThere(fieldHome(field));
}

/**
 * The Escape presses that room's own handler (pages/RoomChrome.tsx useEscape) used to let go of the
 * action bar or the selection. Room marks every Escape it takes as used, and a layer that listens
 * after it, as the stopped walk's note does, tells this one from a pop-up's or a pane's by this set.
 */
export const roomLetGo = new WeakSet<Event>();

/**
 * Uses up an Escape that took back a drag, and with it the repeats of a key
 * held down, which would go on to close what stands under the drag. The next
 * press is the room's again.
 */
export function spendEscape(press: Event, keys: Pick<EventTarget, "addEventListener" | "removeEventListener"> = window): void {
  press.preventDefault();
  // As an object: Node 24's EventTarget, which the tests run on, takes no listener off by `true` alone.
  const capture = { capture: true };
  const rest = (e: Event) => {
    const { key, repeat } = e as KeyboardEvent;
    if (key !== "Escape") return;
    if (e.type === "keyup" || !repeat) {
      keys.removeEventListener("keydown", rest, capture);
      keys.removeEventListener("keyup", rest, capture);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  keys.addEventListener("keydown", rest, capture);
  keys.addEventListener("keyup", rest, capture);
}

type EscapeKey = { key: string; defaultPrevented: boolean; nativeEvent: { isComposing: boolean; keyCode?: number } };

export type EscapeDiscard = {
  onFocus(): void;
  /** The user typed: what they type now is theirs to save, whatever an earlier Escape dropped. */
  onType(): void;
  /** Whether this press was the Escape that drops the edit. */
  onKeyDown(e: EscapeKey): boolean;
  /** Whether the blur now under way may save. Reads the mark once. */
  blurSaves(): boolean;
};

/** The mark itself, apart from React so a test can drive it. `restore` is read at each press. */
export function createEscapeDiscard(restore: () => () => void): EscapeDiscard {
  let discarding = false;
  return {
    onFocus() {
      discarding = false;
    },
    onType() {
      discarding = false;
    },
    onKeyDown(e) {
      if (e.key !== "Escape" || e.defaultPrevented || isComposing(e.nativeEvent)) return false;
      discarding = true;
      restore()();
      return true;
    },
    blurSaves() {
      const keep = !discarding;
      discarding = false;
      return keep;
    },
  };
}

/**
 * The discard mark of a field that saves when it loses focus (contract
 * 1.6). Escape puts the old value back and sets the mark, so the blur that
 * follows, from the room moving focus to the field's home or from a full
 * sheet closing around it, saves nothing. The field's own key handler runs
 * before either, which is what lets the mark be set in time. A later focus
 * or typing clears a mark whose blur never came. A composing Escape belongs
 * to the input method, and one already used, such as by an open toast, to
 * whatever took it: Room leaves focus in the field then, so neither drops
 * anything or sets the mark.
 */
export function useEscapeDiscard(restore: () => void): EscapeDiscard {
  const latest = useRef(restore);
  latest.current = restore;
  const mark = useRef<EscapeDiscard | null>(null);
  mark.current ??= createEscapeDiscard(() => latest.current);
  return mark.current;
}
