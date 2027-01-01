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
 * Whether a panel's open sheet may keep Escape from the preview. Chrome
 * counts any open `<dialog>` as the next thing Escape closes, the last one
 * opened first, then leaves one that is not modal as it is, so the preview
 * before it is never asked. That is a sheet of the previewed page, or the
 * DM's own where the side panel turned into one under the preview. One that
 * was open first keeps nothing, but counts too, so the preview may hear a key
 * here that the browser would have handed it after the page: it first leaves
 * the key to what takes it there, such as the TV's menu (PlayerPreview.tsx).
 * A modal one in the page takes the key itself.
 */
export function sheetHoldsEscape(preview: Element): boolean {
  return preview.querySelector('[aria-modal="true"]') === null && [...document.querySelectorAll<HTMLDialogElement>('dialog[data-rvtt-sheet]:not([aria-modal="true"])')].some((sheet) => sheet.open);
}

/** Where a key was pressed. The page's body is where focus falls as a TV button goes, and the dialog has it from the start. */
export function keyPlace(target: EventTarget | null, page: Element | null, preview: Element | null): KeyPlace {
  if (target === document.body || target === preview) return "nowhere";
  return page !== null && target instanceof Node && page.contains(target) ? "page" : "elsewhere";
}
