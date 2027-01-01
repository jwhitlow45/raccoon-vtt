import { flushSync } from "react-dom";
import { TAP_SLOP_PX } from "./gestures.ts";
import { inSight } from "./inSight.ts";
import { onControl, SAVED_VALUE_ATTR, type SwipeNode } from "./sheetSwipe.ts";

/**
 * Has the field being typed in save before something reads its form, for a
 * press that no control of the page hears, such as the browser's Back. Drawn
 * at once, as in leaveFieldFirst.
 */
export function leaveTypedField(): void {
  const field = document.activeElement as HTMLElement | null;
  if (field?.hasAttribute(SAVED_VALUE_ATTR)) flushSync(() => field.blur());
}

/**
 * Has a tap on a control save the field being typed in before the control
 * does its own work, all over the page. Some fields save as they lose the
 * focus, such as every number. Safari on an iPhone gives a tapped button no
 * focus, so the button read its form without the number that stood in it,
 * and the number was saved later, into whatever the form held by then.
 *
 * It holds for the page rather than for each form, so a button added later
 * is covered too. In every other browser a press has taken the focus before
 * it lifts, and nothing is left to do: here the button gets it then. Only a
 * tap counts: the map is moved with the middle mouse button or a finger while
 * the DM types. Nor does a click on what nobody sees: the app makes one on a
 * hidden link as a file it has waited for is there, and the person types on
 * meanwhile.
 */
export function leaveFieldFirst(host: EventTarget = window): void {
  let entered = false;
  /**
   * Where the press began, and what had the focus then. A drag over a field's words may end beside the field, and a
   * press may open a field of its own as it lifts, such as a pin's name on the map. Neither leaves that field.
   */
  let press: { on: EventTarget | null; focused: Element | null; x: number; y: number } | null = null;
  /** Whether the press may still be a tap: no drag, no menu and no second finger came of it. */
  let taps = false;
  host.addEventListener(
    "pointerdown",
    (event) => {
      const e = event as PointerEvent;
      taps = e.isPrimary && e.button === 0;
      if (e.isPrimary) press = { on: e.target, focused: document.activeElement, x: e.clientX, y: e.clientY };
    },
    true,
  );
  host.addEventListener(
    "pointermove",
    (event) => {
      const e = event as PointerEvent;
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX) taps = false;
    },
    true,
  );
  host.addEventListener("contextmenu", () => (taps = false), true);
  host.addEventListener(
    "pointercancel",
    () => {
      press = null;
      taps = false;
    },
    true,
  );
  const leave = (e: Event) => {
    const field = document.activeElement as HTMLElement | null;
    if (!field?.hasAttribute(SAVED_VALUE_ATTR) || (press && press.focused !== field)) return;
    const at = (press ?? { on: e.target }).on as Element | null;
    if (at === null || at === field || at.closest("label")?.control === field || !onControl(at as unknown as SwipeNode, [])) return;
    const pressed = at.closest<HTMLElement>("button, a, summary, label, input");
    // Drawn at once, so that what the tap does next is done by the one that knows the number.
    flushSync(() => {
      // The focus goes on to the button, as in every other browser, since what it does may hand the focus on. From a field
      // the browser would draw a ring round it. A label and an input take the focus by themselves.
      if (pressed && !pressed.matches("label, input")) pressed.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
      if (document.activeElement === field) field.blur();
    });
  };
  // At the window first, before the control that was tapped. As the press lifts, since by the click a radio or a tick box
  // has changed, and drawing it then would put it back before its form heard of it.
  host.addEventListener("mouseup", (e) => void (taps && leave(e)), true);
  // A screen reader's press may come as a click alone. So does Enter in a field, which sends its form by a click on the
  // form's button: the field has saved on that key, and may keep the focus.
  host.addEventListener("keydown", (e) => (entered = (e as KeyboardEvent).key === "Enter"), true);
  host.addEventListener("keyup", () => (entered = false), true);
  host.addEventListener(
    "click",
    (e) => {
      const on = e.target as Element | null;
      if (on && !inSight(on)) return;
      if (!entered && !on?.matches('[type="radio"], [type="checkbox"]')) leave(e);
      press = null;
    },
    true,
  );
}
