import type { KeyPlace } from "./logic.ts";

/*
 * What the page around "View as the TV" says of a key (logic.ts
 * previewKey, docs/design/design-v1-audience-previews.md 8). The TV's page
 * listens on the window, as on a TV, but here it shares the window with
 * the preview's banner and with dialogs of the DM's own.
 */

/** Every dialog open now, modal or not. One of these that turns modal later, as a panel's sheet does when a tablet turns, was under the preview from the start. */
export function openDialogs(): ReadonlySet<Element> {
  return new Set(typeof document === "undefined" ? [] : document.querySelectorAll('dialog[open], [aria-modal="true"]'));
}

/** Whether a modal of the DM's own stands over the preview: the X-card, or the question about what players remember. `under` were open before it. */
export function dialogAbove(preview: Element | null, under: ReadonlySet<Element>): boolean {
  // A panel's sheet is never over the preview, even one opened since (lib/modalDialog.ts raiseModalsAbove).
  return [...document.querySelectorAll('[aria-modal="true"]:not([data-rvtt-sheet])')].some((d) => d !== preview && !under.has(d) && preview?.contains(d) !== true);
}

/**
 * Whether a panel's sheet open in the previewed page keeps Escape from the
 * preview. Chrome counts any open `<dialog>` as the next thing Escape
 * closes, then leaves one that is not modal as it is, so the preview under
 * it is never asked. A modal one in the page takes the key itself.
 */
export function sheetHoldsEscape(preview: Element): boolean {
  return preview.querySelector('[aria-modal="true"]') === null && [...preview.querySelectorAll<HTMLDialogElement>("dialog[data-rvtt-sheet]")].some((sheet) => sheet.open);
}

/** Where a key was pressed. The page's body is where focus falls as a TV button goes, and the dialog has it from the start. */
export function keyPlace(target: EventTarget | null, page: Element | null, preview: Element | null): KeyPlace {
  if (target === document.body || target === preview) return "nowhere";
  return page !== null && target instanceof Node && page.contains(target) ? "page" : "elsewhere";
}
