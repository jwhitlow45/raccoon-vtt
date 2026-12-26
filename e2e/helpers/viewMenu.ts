import type { Locator, Page } from "playwright-core";

const barOf = (page: Page): Locator => page.locator("header[data-rvtt-topbar]").first();

/**
 * The view a board shows, "top-down" or "isometric 1", as the View button
 * names it, with the turn its icon shows: the flip of the diamond
 * (client/pages/RoomChrome.tsx ISO_FLIP). A phone's bar with no room for the
 * button marks the view on its status instead.
 */
export function shownView(page: Page): Promise<string> {
  // Whichever of the two stands, read at once: a bar that is still settling swaps them.
  return barOf(page)
    .locator('[data-view-shown], button[aria-label^="View: "]')
    .first()
    .evaluate((node) => {
      const el = node as unknown as { getAttribute(name: string): string | null; querySelector(s: string): { style: { transform: string } } };
      const marked = el.getAttribute("data-view-shown");
      if (marked !== null) return marked;
      const name = el.getAttribute("aria-label")!;
      const flip = el.querySelector("svg").style.transform;
      const turn = ["", "scaleY(-1)", "scale(-1, -1)", "scaleX(-1)"].indexOf(flip);
      return name === "View: Isometric" ? `isometric ${turn}` : name === "View: Top-down" ? `top-down${flip ? ` ${flip}` : ""}` : name;
    });
}

/**
 * Opens View as whoever is at the screen does: from its button in the top
 * bar, or on a phone whose bar has no room for the button, from the DM's or
 * the player's own chip, whose menu holds it then
 * (client/pages/topBarFit.ts viewFold).
 */
export async function openView(page: Page, press: (at: Locator) => Promise<void> = (at) => at.click()): Promise<void> {
  const bar = barOf(page);
  const button = bar.getByRole("button", { name: /^View: / });
  if ((await button.count()) > 0) return press(button);
  await press(bar.locator('[data-chip="dm"], [data-chip="you"]'));
  await press(page.locator('[data-chip-menu] [data-chip-item="view"]'));
}

/**
 * The floor a page shows, by its name on the bar's Floor button, or on a
 * phone whose bar has no room for the button, by the Floor row of the
 * chip's menu, which it opens and closes again.
 */
export async function shownFloor(page: Page): Promise<string> {
  const button = barOf(page).locator('[data-floors="button"]');
  if ((await button.count()) > 0) return /^Floor: (.+?)\./.exec((await button.getAttribute("aria-label")) ?? "")?.[1] ?? "";
  await barOf(page).locator('[data-chip="dm"], [data-chip="you"]').click();
  const menu = page.locator("[data-chip-menu]");
  const words = (await menu.locator('[data-chip-item="floor"]').textContent()) ?? "";
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  return words.replace(/^Floor\s*/, "");
}

/** Switches the scene's map to the phase with this name as a DM does, in the DM menu, which lists the phases at every width. A bar with room for it has a Phase list as well. */
export async function pickPhase(page: Page, name: string): Promise<void> {
  await barOf(page).locator('[data-chip="dm"]').click();
  const menu = page.locator("[data-chip-menu]");
  await menu.locator('[data-chip-item^="phase:"]').filter({ hasText: new RegExp(`^${name}$`) }).click();
  await menu.waitFor({ state: "detached" });
}
