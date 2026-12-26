import type { Locator, Page } from "playwright-core";
import { TURN_BOX } from "../harness.ts";

type Frames = { requestAnimationFrame(run: () => void): number };

/**
 * Opens the tracker, the side panel's tab from 900 layout px up, else the
 * sheet the turn strip's button opens, and answers once its rows stand. In a
 * sheet the list has no width to measure until the dialog is open. Its
 * observer reads it in the first frame after that, and a row whose name then
 * needs a line of its own is built anew (useWidth in
 * client/panels/TrackerPanel.tsx), so an element found in it before that
 * frame is gone after it. The second frame's callback runs once the first is
 * over.
 */
export async function openTracker(page: Page): Promise<Locator> {
  const tab = page.getByRole("tab", { name: "Initiative" }).first();
  if ((await tab.count()) > 0 && (await tab.isVisible())) await tab.click();
  else await page.getByRole("button", { name: /^Initiative, round/ }).first().click();
  await page.locator(TURN_BOX).first().waitFor();
  await page.evaluate(() => {
    const { requestAnimationFrame: frame } = globalThis as unknown as Frames;
    return new Promise<void>((done) => frame(() => frame(() => done())));
  });
  return page.locator("[data-round-section]").first();
}
