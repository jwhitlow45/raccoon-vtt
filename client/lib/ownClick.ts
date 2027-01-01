import { handClick } from "./handedClick.ts";

/**
 * A click counts for the control its press began on, and for no other.
 *
 * A row that fits itself to its room redraws as another device changes
 * what it says: a button comes in or goes, or its words grow. A browser
 * sends a finger's click to whatever stands under it once it has lifted,
 * so a tap on Place could press the Hidden or the Cancel that slid there.
 * Such a click goes back to the control the press began on, and to nothing
 * where that one is gone. Holding the row still instead would have to hold
 * every width in it too.
 *
 * A row that grew shorter meanwhile, or that left with its control, leaves the
 * click to what lies there now, such as the map, and never hears of it. So the
 * page is listened to until the press has clicked or another begins.
 *
 * A press that slid off its control on purpose clicks nothing, as ever,
 * and a click made by a key or a screen reader has no press to hear.
 *
 * iOS gives a tap in the gap beside a control to that control, though its
 * press begins on neither. Such a click counts where the control stood in
 * the same place as the finger went down, and not where it came or moved.
 */

const CONTROLS = "button, a[href], input, select, textarea, label, summary, [role=button], [role=slider]";

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
/** What a press began on, or beside every control, where all of them stood. */
type Press = { on: HTMLElement; box: Box } | { on: null; stood: Map<Element, Box> };

const controlAt = (target: EventTarget | null): HTMLElement | null => (target as Element | null)?.closest<HTMLElement>(CONTROLS) ?? null;
/** A checkbox and its own label are one control. */
const oneOf = (el: HTMLElement | null) => (el as Partial<HTMLLabelElement> | null)?.control ?? el;
const SIDES = ["left", "right", "top", "bottom"] as const;
const unmoved = (was: Box | undefined, now: Box) => was !== undefined && SIDES.every((side) => Math.abs(was[side] - now[side]) < 1);
const within = (box: Box, e: Pick<MouseEvent, "clientX" | "clientY">) => e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;

/** A click as React tells it. */
type Click = { nativeEvent: MouseEvent; preventDefault(): void; stopPropagation(): void };

/** What a row hears of its presses, both in the capture phase, before its controls do. */
export type OwnClick = {
  /** `row` is the element that hears it. */
  down(e: Pick<PointerEvent, "target" | "isPrimary" | "button">, row: Element): void;
  /** The press became a scroll or a drag of the browser's own, so no click of it comes. Another finger's leaves the first one's press. */
  cancel(e: Pick<PointerEvent, "isPrimary">): void;
  click(e: Click): void;
};

/** The click as its control's own. A select never opens for a click that a script made, so it is asked to. */
function giveBack(on: HTMLElement, e: MouseEvent): void {
  handClick(on, e);
  const select = on as Partial<HTMLSelectElement>;
  if (select.nodeName !== "SELECT" || select.disabled) return;
  // Safari on a phone opens it with the focus.
  on.focus({ preventScroll: true });
  try {
    select.showPicker?.();
  } catch {
    // A browser that takes this for no press of the person's leaves it with the focus, where the next tap opens it.
  }
}

export function ownClick(): OwnClick {
  let press: Press | null = null;
  let listening: AbortController | null = null;
  const forget = () => {
    press = null;
    listening?.abort();
    listening = null;
  };
  /** Takes the press's click where it lands beside the row and the popover it began in. */
  const listen = (on: HTMLElement, box: Box, row: Element) => {
    const page = row.ownerDocument?.defaultView;
    if (!page) return;
    listening = new AbortController();
    const how = { capture: true, signal: listening.signal };
    const heard = [row, on.closest("[popover]")];
    page.addEventListener("pointerdown", (e) => void (e.isPrimary && forget()), how);
    page.addEventListener(
      "click",
      (e) => {
        if (e.detail === 0 || heard.some((el) => el?.contains(e.target as Node))) return;
        forget();
        if (!within(box, e)) return;
        // Where the control is gone too: what lies there now came under the finger, and was not what it pressed.
        e.preventDefault();
        e.stopPropagation();
        if (on.isConnected) giveBack(on, e);
      },
      how,
    );
  };
  return {
    down(e, row) {
      if (!e.isPrimary || e.button !== 0) return;
      forget();
      const on = controlAt(e.target);
      if (on !== null) {
        const box = on.getBoundingClientRect();
        press = { on, box };
        listen(on, box, row);
      } else {
        // React also tells the row of presses in its popovers, which may stand elsewhere on the page.
        const controls = [row, (e.target as Element).closest("[popover]")].flatMap((el) => [...(el?.querySelectorAll(CONTROLS) ?? [])]);
        press = { on, stood: new Map(controls.map((el) => [el, el.getBoundingClientRect()])) };
      }
    },
    cancel(e) {
      if (e.isPrimary) forget();
    },
    click(event) {
      const e = event.nativeEvent;
      const began = press;
      forget();
      if (began === null || e.detail === 0) return;
      const now = controlAt(e.target);
      if (began.on === null ? now === null || unmoved(began.stood.get(now), now.getBoundingClientRect()) : oneOf(now) === oneOf(began.on)) return;
      event.preventDefault();
      event.stopPropagation();
      if (began.on === null || !began.on.isConnected || !within(began.box, e)) return;
      // The browser gave focus to what it clicked, where the next Enter would press it.
      if (now !== null && now === now.ownerDocument.activeElement) began.on.focus({ preventScroll: true });
      giveBack(began.on, e);
    },
  };
}
