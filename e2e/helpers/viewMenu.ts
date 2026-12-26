import type { Locator, Page } from "playwright-core";

/**
 * Opens View as whoever is at the screen does: from its button in the top
 * bar, or on a phone whose bar has no room for the button, from the DM's or
 * the player's own chip, whose menu holds it then
 * (client/pages/topBarFit.ts viewFold).
 */
export async function openView(page: Page, press: (at: Locator) => Promise<void> = (at) => at.click()): Promise<void> {
  const bar = page.locator("header[data-rvtt-topbar]").first();
  const button = bar.getByRole("button", { name: /^View: / });
  if ((await button.count()) > 0) return press(button);
  await press(bar.locator('[data-chip="dm"], [data-chip="you"]'));
  await press(page.locator('[data-chip-menu] [data-chip-item="view"]'));
}
