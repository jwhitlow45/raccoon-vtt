import { mousePans } from "../lib/gestures.ts";
import { scopeSlot } from "../state/scope.ts";

/**
 * The shared popover base's rules (docs/design/design-v1-tool-options.md 7.1),
 * as pure functions and one small store, so they are tested without a
 * page. components/Popover.tsx holds the component and the listeners that
 * feed them. Every non-modal popover and menu in the room follows them:
 * the tool options' popovers, Setup and Tools, and the side panel's More.
 * A consumer adds its own role, look, keys and contents, never rules.
 */

/** How a popover was opened: by a key on its anchor (focus goes in), or by a pointer (focus stays on the anchor). `from` is "last" for Up on a menu's anchor. */
export type OpenHow = { readonly by: "key" | "pointer"; readonly from: "first" | "last" };

/**
 * Where focus goes as a popover opens. Only a key open moves it inside:
 * Enter or Space on the anchor (a click with no pointer, `detail` 0), or
 * Down or Up on a menu's anchor. A pointer open puts it on the anchor
 * itself, never inside. Safari does not focus a pressed button by itself,
 * so the base does it, and every browser ends the same way: focus on the
 * anchor, ready for Escape, Tab or a key to go in.
 */
export function openFocus(how: OpenHow): "inside" | "anchor" {
  return how.by === "key" ? "inside" : "anchor";
}

/** Which way each navigation key goes in a menu. Right and Left do so in tiles alone, which stand in a grid. */
const INTO_MENU: Readonly<Record<string, { from: "first" | "last"; across?: true } | null>> = {
  ArrowDown: { from: "first" },
  ArrowUp: { from: "last" },
  ArrowRight: { from: "first", across: true },
  ArrowLeft: { from: "last", across: true },
  PageDown: null,
  PageUp: null,
};

/**
 * What a navigation key does to an open menu while focus stands on none of
 * its items: on its anchor, where a pointer opening leaves it, on its box
 * or on the page. "first" and "last" move focus into the menu, as Down and
 * Up on its anchor do. "kept" does nothing in the menu, and is the menu's
 * all the same: the room gives these keys to the map, so an arrow under a
 * roll's open menu moved the selected token in front of every player
 * (LP116-2). Null leaves the key alone. `across`: the menu is of tiles.
 */
export function keyIntoMenu(e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean }, across: boolean): "first" | "last" | "kept" | null {
  const way = INTO_MENU[e.key];
  if (way === undefined || e.altKey || e.ctrlKey || e.metaKey) return null;
  return way === null || (way.across && !across) ? "kept" : way.from;
}

/** Why a popover closed, which decides where focus goes (focusOnClose). */
export type CloseReason =
  /** A press on its anchor. */
  | "anchor"
  /** A press outside it and its anchor, on anything but the map: a mouse's or a pen's as it starts, a touch's as it lifts unless the browser took it for a scroll or a zoom. */
  | "press"
  /** A press on the map that ended as one pointer. */
  | "map"
  | "escape"
  /** Android's Back, or the browser's. */
  | "back"
  /** Tab out past its end, or at once in a menu: focus moves on as Tab from the anchor would. */
  | "tab"
  /** Shift+Tab out before its start, or at once in a menu. */
  | "shiftTab"
  /** A pick that closes it: a menu item, a choice. */
  | "pick"
  /** Focus moved to an element outside it and its anchor. */
  | "focus"
  /** Another popover in the room opened. */
  | "replaced"
  /** Its anchor left the page or its surface hid. */
  | "gone"
  /** Its consumer closed it for a change of state: a tool change, a sheet opening, a scene change. */
  | "state";

/**
 * Which closes the person made: a key, a press, a pick, focus moving on,
 * another popover opening. The others are its consumer's own (a change of
 * state) or its anchor leaving. Every reason is listed, so a new one must
 * say which it is.
 */
const BY_PERSON: Readonly<Record<CloseReason, boolean>> = {
  anchor: true,
  press: true,
  map: true,
  escape: true,
  back: true,
  tab: true,
  shiftTab: true,
  pick: true,
  focus: true,
  replaced: true,
  gone: false,
  state: false,
};

/**
 * Whether the person dismissed the popover. A consumer that opens one by
 * itself, as the spell results open while their field has focus and
 * text, keeps it closed after a dismissal until the person asks again,
 * or the same state would open it at once.
 */
export function dismissedBy(reason: CloseReason): boolean {
  return BY_PERSON[reason];
}

/** Where focus is as a popover closes, against it and its anchor. "page" is no element: the body, or nothing. */
export type FocusAt = "inside" | "anchor" | "page" | "outside";

/**
 * Where focus goes as a popover closes: on its anchor, or left where it
 * is (null). Escape, Shift+Tab and a pick put it on the anchor, from the
 * page too, since focus that fell to the page leaves a keyboard nowhere.
 * Any other close does so only while focus is inside or on the anchor.
 * Tab moves on, a press leaves focus where the press put it, and focus
 * that moved away stays where it went.
 */
export function focusOnClose(reason: CloseReason, at: FocusAt): "anchor" | null {
  if (reason === "tab" || reason === "focus" || reason === "press" || reason === "map" || reason === "replaced") return null;
  if (reason === "escape" || reason === "shiftTab" || reason === "pick") return at === "outside" ? null : "anchor";
  return at === "inside" || at === "anchor" ? "anchor" : null;
}

/** Whether focus arriving somewhere closes an open popover: only an element outside it and its anchor. Focus that falls to the page is not a move away. */
export function focusMoveCloses(to: FocusAt): boolean {
  return to === "outside";
}

/**
 * Whether Escape closes the open popover, and so is marked used. It does
 * from inside the popover, from its anchor, from the map and from the
 * page, but not under a modal dialog it is not in, and not from a text
 * field or a select outside it and its anchor, which keeps its own
 * Escape: a DM typing a journal page in the side panel keeps Escape
 * there, while Escape in the popover's own spell field, or in the field it
 * hangs from, closes it.
 */
export function escapeCloses(input: { textField: boolean; inside: boolean; modalOver: boolean }): boolean {
  if (input.modalOver) return false;
  return input.inside || !input.textField;
}

/**
 * What Tab does inside an open popover. "anchor": Shift+Tab leaves, so
 * the key is used, focus goes to the anchor and the popover closes.
 * "onward": Tab leaves, and the browser moves focus on as Tab from the
 * anchor would, since the popover stands right after its anchor in the
 * page. Null stays inside. In a menu both leave at once. In a dialog,
 * Tab leaves from its last stop and Shift+Tab from its first, or from the
 * box itself (index -1), which a press on its blank part focuses.
 */
export function tabOut(input: { kind: "dialog" | "menu"; shift: boolean; index: number; count: number }): "anchor" | "onward" | null {
  if (input.kind === "menu") return input.shift ? "anchor" : "onward";
  if (input.shift) return input.index <= 0 ? "anchor" : null;
  return input.count === 0 || input.index === input.count - 1 ? "onward" : null;
}

/**
 * Whether the popover a Tab left "onward" closes once the browser has
 * moved focus: only where focus is neither inside it nor on its anchor
 * (past the page's last control it lands nowhere, and nothing else closes
 * it), and only while that same opening is still open. The check waits a
 * task, and on a busy device that task can run after the popover closed
 * and opened again, a key on its anchor in between: the new opening is not
 * that Tab's to close.
 */
export function closesAfterTab(input: { sameOpening: boolean; at: FocusAt }): boolean {
  return input.sameOpening && input.at !== "inside" && input.at !== "anchor";
}

/** Which stop a key open focuses in a dialog popover: its chosen option, else its first control. -1 with none. */
export function openingStop(checked: readonly boolean[]): number {
  const chosen = checked.indexOf(true);
  return chosen !== -1 ? chosen : checked.length > 0 ? 0 : -1;
}

/**
 * Where focus goes when the focused control leaves an open popover (Fog's
 * Discard, a stamp's Done): the next control in the order the popover had
 * before it left, else the one before it, else null for the anchor.
 * Focus never falls to the page.
 */
export function focusAfterLeave<T>(before: readonly T[], left: T, alive: (control: T) => boolean): T | null {
  const at = before.indexOf(left);
  if (at === -1) return null;
  for (let i = at + 1; i < before.length; i++) if (alive(before[i]!)) return before[i]!;
  for (let i = at - 1; i >= 0; i--) if (alive(before[i]!)) return before[i]!;
  return null;
}

/** Konva's own element around the map's canvases (canvas/Stage.tsx). A press there is a press on the map, and the panes over it are chrome. */
const MAP_SURFACE = ".konvajs-content";

export function isMapTarget(target: unknown): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null;
  return typeof el?.closest === "function" && el.closest(MAP_SURFACE) != null;
}

/** Where a press lands against the open popover. */
export type PressWhere = "inside" | "anchor" | "map" | "elsewhere";

/**
 * A press on the map that began while a popover was open: the pointers
 * down in it, and whether it still closes the popover when they lift.
 * Null while no such press is under way.
 */
export type MapPress = { readonly pointers: readonly number[]; readonly close: boolean } | null;

export type PressEvent =
  /**
   * `pan` is a mouse press that moves the map whatever the tool: the right
   * or middle button, or the left with Space held. `touch` is a finger's,
   * and `primary` the first finger down (PointerEvent.isPrimary). `others`
   * is another finger of the same gesture that the outside touch rule
   * already follows (PopoverRoom fills it in).
   */
  | { readonly type: "down"; readonly pointerId: number; readonly where: PressWhere; readonly open: boolean; readonly pan: boolean; readonly touch?: boolean; readonly primary?: boolean; readonly others?: boolean }
  | { readonly type: "up" | "cancel"; readonly pointerId: number }
  | { readonly type: "wheel" };

export type PressStep = {
  state: MapPress;
  /** "now" closes the popover as the press starts. "end" closes it as the press ends as one pointer. */
  close: "now" | "end" | null;
  /** The map's tool does nothing with this event. */
  suppress: boolean;
};

/**
 * The map press rule (7.1, 7.4) over pointer events. A mouse's or a pen's
 * press outside the popover and its anchor, on anything but the map,
 * closes it at once and goes on to its target. A touch there is the
 * outside touch rule's (outsideTouchStep). A press on the map does
 * nothing but close it: the tool does nothing with it from its first
 * event, and the popover
 * closes only once the press ends as one pointer. A second touch before
 * the first lifts makes it a pinch or a two-finger pan, which leaves the
 * popover open for that whole gesture, also after one finger lifts first,
 * and so does a finger on the map beside one outside it, in either order.
 * A drag that pans the map whatever the tool (pan) and the wheel never
 * close it, and the map handles them as usual. A pointer cancelled by
 * the browser ends the press without closing. A first finger down starts
 * afresh, so a press whose end never reached the room is dropped.
 */
export function pressStep(state: MapPress, e: PressEvent): PressStep {
  if (e.type === "wheel") return { state, close: null, suppress: false };
  if (e.type === "down") {
    const fresh = e.touch === true && e.primary === true;
    const before = fresh ? null : state;
    if (before !== null) return { state: { pointers: [...before.pointers, e.pointerId], close: false }, close: null, suppress: true };
    if (!e.open || e.where === "inside" || e.where === "anchor") return { state: null, close: null, suppress: false };
    if (e.where === "elsewhere") return { state: null, close: e.touch ? null : "now", suppress: false };
    if (e.pan) return { state: null, close: null, suppress: false };
    return { state: { pointers: [e.pointerId], close: fresh || e.others !== true }, close: null, suppress: true };
  }
  if (state === null || !state.pointers.includes(e.pointerId)) return { state, close: null, suppress: state !== null };
  const pointers = state.pointers.filter((id) => id !== e.pointerId);
  if (pointers.length > 0) return { state: { pointers, close: state.close }, close: null, suppress: true };
  return { state: null, close: e.type === "up" && state.close ? "end" : null, suppress: true };
}

/**
 * A touch that began outside the open popover and its anchor, off the map:
 * the popover open as it began, the fingers down in it, and whether it
 * still closes that popover once they lift. Null while none is under way.
 */
export type OutsideTouch = { readonly key: string; readonly pointers: readonly number[]; readonly close: boolean } | null;

export type OutsideEvent =
  /** `key` is the open popover's, null with none open. `primary` and `others` as for the map press rule (PressEvent). */
  | { readonly type: "down"; readonly pointerId: number; readonly where: PressWhere; readonly touch: boolean; readonly key: string | null; readonly primary?: boolean; readonly others?: boolean }
  /** `taken` is a cancel of the browser's own, as it takes the touch for a scroll or a zoom. A swipe of the page's own cancels with an event of its own (lib/sheetSwipe.ts takePress), so it is not. */
  | { readonly type: "up" | "cancel"; readonly pointerId: number; readonly taken: boolean };

/**
 * The outside touch rule (FL-17). A finger set down outside the popover
 * and its anchor, off the map, may be the start of a scroll of the panel
 * under it, so the popover stays open while the finger is down. Lifted as
 * a tap, it closes the popover, before the tap's click reaches its
 * target. Taken by the browser for a scroll or a zoom, it leaves the
 * popover open, so a roll's menu stays on its button while the panel
 * scrolls (Popover closes it once its anchor scrolls out of view). A
 * second finger makes it a pinch, which leaves the popover open too, also
 * one on the map, in either order. A swipe of the page's own that takes
 * the touch, a sheet's or a page's back, ends it as a tap would. A first
 * finger down starts afresh, so a touch whose end never reached the room,
 * as a swipe may keep it, cannot keep outside touches from closing for
 * good. `close` is the key of the popover to close, which the caller
 * closes only if it is still the open one.
 */
export function outsideTouchStep(state: OutsideTouch, e: OutsideEvent): { state: OutsideTouch; close: string | null } {
  if (e.type === "down") {
    const fresh = e.touch && e.primary === true;
    const before = fresh ? null : state;
    if (before !== null) return { state: { ...before, pointers: [...before.pointers, e.pointerId], close: false }, close: null };
    return { state: e.touch && e.where === "elsewhere" && e.key !== null ? { key: e.key, pointers: [e.pointerId], close: fresh || e.others !== true } : null, close: null };
  }
  if (state === null || !state.pointers.includes(e.pointerId)) return { state, close: null };
  const pointers = state.pointers.filter((id) => id !== e.pointerId);
  const close = state.close && !(e.type === "cancel" && e.taken);
  if (pointers.length > 0) return { state: { ...state, pointers, close }, close: null };
  return { state: null, close: close ? state.key : null };
}

/** The one open popover as the room's listeners see it. */
export type PopoverEntry = {
  readonly key: string;
  /** Where a press target lands against this popover. */
  where(target: unknown): PressWhere;
  /** Closes it by the focus rule (focusOnClose), then releases it. */
  close(reason: CloseReason): void;
};

/**
 * The room's one open popover (7.1, "One open popover in the room"), and
 * the map press it is closing. Per Room page through the scope, since
 * "view as a player" draws a second room with popovers of its own.
 * Opening any popover closes the one that was open, whichever consumer
 * owns it: More closes a tool popover, and Setup closes More.
 */
export class PopoverRoom {
  #open: PopoverEntry | null = null;
  readonly #listeners = new Set<() => void>();
  #press: MapPress = null;
  #outside: OutsideTouch = null;
  /** The last pointer of a suppressed press lifted, and its event is still being dispatched to the map. */
  #ending = false;
  #detach: (() => void) | null = null;
  /** The map's own rule for a press that pans it, with its Space (canvas/Stage.tsx sets it while it is drawn). */
  mapPans: ((e: { pointerType: string; button: number }) => boolean) | null = null;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  current(): PopoverEntry | null {
    return this.#open;
  }

  /** Makes `entry` the open popover. The one open before closes, with focus left to the new one's opener. */
  open(entry: PopoverEntry): void {
    const before = this.#open;
    this.#open = entry;
    this.#notify();
    if (before && before.key !== entry.key) before.close("replaced");
  }

  /** Closes whichever popover is open, for a reason of the room's own: a scene change (13.3). */
  closeOpen(reason: CloseReason): void {
    this.#open?.close(reason);
  }

  /** Clears the open popover if it is still `key`'s. */
  release(key: string): void {
    if (this.#open?.key !== key) return;
    this.#open = null;
    this.#notify();
  }

  /** Whether a press pans the map whatever the tool, as the map decides. With no map, a mouse press with the middle or right button. */
  pans(e: { pointerType: string; button: number }): boolean {
    return this.mapPans ? this.mapPans(e) : mousePans(e, false);
  }

  /** Runs one pointer event through the map press rule. The caller closes the popover as the step says. */
  press(e: PressEvent): PressStep {
    if (e.type === "down" && this.#press === null) this.#ending = false;
    const step = pressStep(this.#press, e.type === "down" ? { ...e, others: this.#outside !== null } : e);
    // Only an end lifts a press's last pointer. A first finger that drops a press whose end was lost is no end.
    if (e.type !== "down" && this.#press !== null && step.state === null) this.#ending = true;
    this.#press = step.state;
    return step;
  }

  /** Runs one pointer event through the outside touch rule, and closes the popover it names if that is still the open one. */
  outsideTouch(e: OutsideEvent): void {
    const step = outsideTouchStep(this.#outside, e.type === "down" ? { ...e, others: this.#press !== null } : e);
    this.#outside = step.state;
    if (step.close !== null && this.#open?.key === step.close) this.#open.close("press");
  }

  /**
   * Whether the map's tool does nothing with the pointer event it is
   * handling now: from the first down of a press that began on the map
   * with a popover open until its last pointer's event has reached the
   * map (settle), whether or not the popover is still open.
   */
  suppressesTool(): boolean {
    return this.#press !== null || this.#ending;
  }

  /** The last pointer's event of a suppressed press has been dispatched. */
  settle(): void {
    this.#ending = false;
  }

  attached(): boolean {
    return this.#detach !== null;
  }

  /** Keeps the cleanup of the room's window listeners (Popover.tsx), which dispose runs. */
  attach(detach: () => void): void {
    this.#detach?.();
    this.#detach = detach;
  }

  dispose(): void {
    this.#detach?.();
    this.#detach = null;
    this.#press = null;
    this.#outside = null;
    this.#ending = false;
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

export const popoverSlot = scopeSlot(
  () => new PopoverRoom(),
  (room) => room.dispose(),
);
