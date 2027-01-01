/**
 * Keeps a finger's every move on `el` the page's own, for an element that
 * reads them itself and has `touch-action: none`, as the map and a grip do.
 * Gives what takes it off again.
 *
 * The style alone keeps the browser from scrolling. Chrome still makes a
 * fling of a finger that lifts while it moves, and the next tap within about
 * half a second only stops that fling: its press reaches the page and its
 * click never does, on whatever button it lands. So Reveal did nothing right
 * after a quick drag over the fog. A browser makes no fling of a move the
 * page has prevented. A move that began on a button over `el` stays the
 * browser's, which may take a prevented one for no tap when a finger trembles.
 * Not so on a button that is a grip itself, which has the style too. A menu
 * that stands open in `el`, as the split bar's does, scrolls under the finger.
 */
export function ownMoves(el: EventTarget): () => void {
  const own = (e: Event) => {
    const target = e.target as Element | null;
    const menu = target?.closest?.("[data-rvtt-popover]");
    if (menu && menu !== el && (el as Partial<Node>).contains?.(menu)) return;
    const on = target?.closest?.<HTMLElement>("button, a");
    if (e.cancelable && (!on || on.style?.touchAction === "none")) e.preventDefault();
  };
  // Not passive, or the browser takes no notice of the prevented move.
  const options = { passive: false };
  el.addEventListener("touchmove", own, options);
  return () => el.removeEventListener("touchmove", own);
}

/** `ownMoves` as the ref of an element that has it for as long as it is drawn. */
export const ownMovesRef = (el: HTMLElement | null): (() => void) | undefined => (el ? ownMoves(el) : undefined);
