import assert from "node:assert/strict";
import type { Locator } from "playwright-core";

type El = {
  scrollWidth: number;
  clientWidth: number;
  textContent: string | null;
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): ArrayLike<unknown>;
};

/**
 * Nothing in the scope runs out of its box sideways: the scope and every
 * box in it fits its content to its width. A box built to scroll or clip
 * sideways, such as a stat block's ability table, which scrolls inside its
 * own frame, is left out, and so is text kept for screen readers alone. A
 * quiet control's words stand on the edge and its box reaches past it by its
 * own padding, a negative margin, so a box around one may be wider by that
 * much. The scope itself may not.
 */
export async function noSideScroll(scope: Locator, label: string): Promise<void> {
  const wide = await scope.evaluate((root) => {
    type Styled = El & { ownerDocument: { defaultView: { getComputedStyle(e: unknown): { overflowX: string; marginRight: string } } } };
    const all = [root as unknown as Styled, ...(Array.from((root as unknown as El).querySelectorAll("*")) as Styled[])];
    const past = (el: Styled) => (el === (root as unknown) ? 0 : Math.max(0, ...(Array.from(el.querySelectorAll("[data-kind], [data-kind] *")) as Styled[]).map((k) => -parseFloat(k.ownerDocument.defaultView.getComputedStyle(k).marginRight) || 0)));
    return all
      .filter((el) => el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1 && el.scrollWidth > el.clientWidth + past(el) + 1)
      .filter((el) => el === (root as unknown) || el.ownerDocument.defaultView.getComputedStyle(el).overflowX === "visible")
      .map((el) => `${el.getAttribute("data-unit") ?? el.getAttribute("aria-label") ?? (el.textContent ?? "").slice(0, 30)}: ${el.scrollWidth} > ${el.clientWidth}`);
  });
  assert.deepEqual(wide, [], `${label}: content wider than its box`);
}
