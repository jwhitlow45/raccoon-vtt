/** The parts of an element that tell it, so it is tested without a DOM. */
export type Sighted = { checkVisibility?: () => boolean; getClientRects(): { readonly length: number } };

/**
 * Whether an element shows on screen. The side panel, a split's second
 * pane, a phone's panel sheet, a folded group and the page under another one
 * stay mounted while hidden. A closed sheet hides through a CSS rule with
 * no `[hidden]` to find, so where `checkVisibility` is missing (Safari
 * before 17.4) the element's boxes tell.
 */
export function inSight(el: Sighted): boolean {
  return typeof el.checkVisibility === "function" ? el.checkVisibility() : el.getClientRects().length > 0;
}
