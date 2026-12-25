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
 * A press that slid off its control on purpose clicks nothing, as ever,
 * and a click made by a key or a screen reader has no press to hear.
 */

const CONTROLS = "button, a[href], input, select, textarea, label, summary, [role=button], [role=slider]";

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
type Press = { control: HTMLElement | null; box: Box | null };

const controlAt = (target: EventTarget | null): HTMLElement | null => (target as Element | null)?.closest<HTMLElement>(CONTROLS) ?? null;
const within = (box: Box, e: Pick<MouseEvent, "clientX" | "clientY">) => e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;

/** A click as React tells it. */
type Click = { nativeEvent: MouseEvent; preventDefault(): void; stopPropagation(): void };

/** What a row hears of its presses, both in the capture phase, before its controls do. */
export type OwnClick = {
  down(e: Pick<PointerEvent, "target" | "isPrimary" | "button">): void;
  click(e: Click): void;
};

export function ownClick(): OwnClick {
  let press: Press | null = null;
  return {
    down(e) {
      if (!e.isPrimary || e.button !== 0) return;
      const control = controlAt(e.target);
      press = { control, box: control?.getBoundingClientRect() ?? null };
    },
    click(event) {
      const e = event.nativeEvent;
      const began = press;
      press = null;
      if (began === null || e.detail === 0) return;
      const now = controlAt(e.target);
      if (now === began.control) return;
      event.preventDefault();
      event.stopPropagation();
      const { control, box } = began;
      if (control === null || box === null || !control.isConnected || !within(box, e)) return;
      // The browser gave focus to what it clicked, where the next Enter would press it.
      if (now !== null && now === now.ownerDocument.activeElement) control.focus({ preventScroll: true });
      control.dispatchEvent(new MouseEvent("click", e));
    },
  };
}
