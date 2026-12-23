import type { Page } from "playwright-core";

/**
 * Dismisses the notice that tells a player what to do next, for a test
 * about something else whose player has no token here, or one outside the
 * fight. The notice stands over the top of the map, so it would take the
 * place of the map a test measures or taps there. It waits for the notice,
 * which comes back after a reload.
 */
export async function dismissNextStep(page: Page): Promise<void> {
  const notice = page.locator("[data-rvtt-next-step]");
  await notice.getByRole("button", { name: "Dismiss", exact: true }).click();
  await notice.waitFor({ state: "detached" });
}
