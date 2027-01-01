import { flushSync } from "react-dom";
import { SAVED_VALUE_ATTR } from "./sheetSwipe.ts";

/**
 * Has a tap save the field being typed in before it does its own work, all
 * over the page. Some fields save as they lose the focus, such as every
 * number. Safari on an iPhone gives a tapped button no focus, so the button
 * read its form without the number that stood in it, and the number was
 * saved later, into whatever the form held by then.
 *
 * It holds for the page rather than for each form, so a button added later
 * is covered too. In every other browser a press has taken the focus before
 * it lifts, and nothing is left to do.
 */
export function leaveFieldFirst(host: EventTarget = window): void {
  let entered = false;
  /**
   * Where the press began, and what had the focus then. A drag over a field's words may end beside the field, and a
   * press may open a field of its own as it lifts, such as a pin's name on the map. Neither leaves that field.
   */
  let press: { on: EventTarget | null; focused: Element | null } | null = null;
  host.addEventListener("pointerdown", (e) => (press = { on: e.target, focused: document.activeElement }), true);
  host.addEventListener("pointercancel", () => (press = null), true);
  const leave = (e: Event) => {
    const field = document.activeElement as HTMLElement | null;
    if (!field?.hasAttribute(SAVED_VALUE_ATTR) || (press && press.focused !== field)) return;
    const at = (press ?? { on: e.target }).on as Element | null;
    if (at === field || at?.closest?.("label")?.control === field) return;
    // Drawn at once, so that what the tap does next is done by the one that knows the number.
    flushSync(() => field.blur());
  };
  // At the window first, before the control that was tapped. As the press lifts, since by the click a radio or a tick box
  // has changed, and drawing it then would put it back before its form heard of it.
  host.addEventListener("mouseup", leave, true);
  // A screen reader's press may come as a click alone. So does Enter in a field, which sends its form by a click on the
  // form's button: the field has saved on that key, and may keep the focus.
  host.addEventListener("keydown", (e) => (entered = (e as KeyboardEvent).key === "Enter"), true);
  host.addEventListener("keyup", () => (entered = false), true);
  host.addEventListener(
    "click",
    (e) => {
      if (!entered && !(e.target as Element | null)?.matches?.('[type="radio"], [type="checkbox"]')) leave(e);
      press = null;
    },
    true,
  );
}
