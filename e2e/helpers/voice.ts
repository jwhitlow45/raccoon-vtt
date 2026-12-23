import type { Locator } from "playwright-core";

/**
 * What `found` matches outside the page's spoken updates
 * (client/features/announce/Voice.tsx). While a dialog is open their
 * hidden regions stand in it, so a check of the dialog's own status or
 * words finds them too. Only for words that one of the two speaks: where
 * both would, that is a bug to fix in the app.
 */
export function pastVoice(found: Locator): Locator {
  return found.and(found.page().locator(":not([data-rvtt-voice], [data-rvtt-voice] *, [data-rvtt-alert-voice], [data-rvtt-alert-voice] *)"));
}
