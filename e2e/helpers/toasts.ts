import type { Page } from "playwright-core";
import { waitFor } from "../harness.ts";
import { pressSettled } from "./pressAgain.ts";

/** More toasts than any step leaves standing, with room for a tap that came too soon. */
const MOST_TAPS = 12;

/**
 * Taps away the toasts on a page, or only those that hold `words`, of which
 * none may be left. Each goes by a tap on its own words, which come before
 * any button it has, so no action is ever pressed. Without `words` a toast
 * no tap closes is left standing.
 *
 * The toasts under one that goes move up, and take no press for half a
 * second (client/lib/pressAgain.ts), so each tap waits for the last.
 */
export async function dismissToasts(page: Page, words?: string | RegExp): Promise<void> {
  const all = page.locator("[data-toast]").filter({ visible: true });
  const toasts = words === undefined ? all : all.filter({ hasText: words });
  for (let i = 0; i < MOST_TAPS && (await toasts.count()) > 0; i++) {
    if (i > 0) await pressSettled();
    await toasts
      .first()
      .locator("xpath=descendant-or-self::button[1]")
      .click({ timeout: 1_000 })
      .catch(() => undefined);
  }
  if (words !== undefined) await waitFor(`no toast saying ${String(words)}`, async () => ((await toasts.count()) === 0 ? true : null));
}
