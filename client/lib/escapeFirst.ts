import { canFocus } from "./opener.ts";

/**
 * Who answers Escape first. A popover, the fight's alerts and an opened toast
 * listen for it on the way down, before the control that has the focus hears
 * it, and close. A control with something of its own to take back, such as a
 * Remove that has asked, wears this while it does, and they leave the key to
 * it: the first Escape takes the question back, the next one closes.
 */
export const ESCAPE_FIRST = "data-escape-first";

/** Whether the key belongs to a control `inside` the one that asks, or anywhere. */
export function escapeIsTaken(target: unknown, inside?: Element): boolean {
  // By what it can do, since a test's target and one in another window are no Element of this page.
  const from = target as Partial<Pick<Element, "closest">> | null;
  const taker = typeof from?.closest === "function" ? from.closest(`[${ESCAPE_FIRST}]`) : null;
  return taker !== null && (inside === undefined || inside.contains(taker));
}

/**
 * Hands Back to a question that stands `inside`, as the Escape it answers to,
 * and says whether one took it. One Back answers one question, as one Escape
 * does, so what was typed around the question stays. One in a folded or
 * hidden part is out of sight, and a Back spent on it would seem to do nothing.
 */
export function backAnswersQuestion(inside: Element | null | undefined): boolean {
  const asks = [...(inside?.querySelectorAll(`[${ESCAPE_FIRST}]`) ?? [])].find(canFocus);
  return asks !== undefined && !asks.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}
