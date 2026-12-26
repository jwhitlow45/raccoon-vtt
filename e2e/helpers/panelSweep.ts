import type { Locator, Page } from "playwright-core";
import { openSideTab, sideTabName } from "../harness.ts";
import { alignmentLines, measureAlignment } from "./alignment.ts";
import { PRESS_SETTLED_MS } from "./pressAgain.ts";

/** The longest a double tap's second tap is told apart, and a little more. */
export const PAST = PRESS_SETTLED_MS + 50;

export const WIDE = { width: 1440, height: 900 };
export const PHONE = { width: 390, height: 844 };
/** The screens a panel is measured on, each at 100% and 130%. */
export const SWEEP: readonly { width: number; height: number; scale: number; at: string }[] = [WIDE, PHONE, { width: 320, height: 568 }].flatMap((size) => [1, 1.3].map((scale) => ({ ...size, scale, at: `${size.width}x${size.height}@${scale * 100}` })));

/** A panel by its title, beside the map or in its sheet, whichever this layout has. */
export async function panelIn(page: Page, title: string): Promise<Locator> {
  if (await page.getByRole("tablist", { name: "Panels" }).isVisible()) {
    await openSideTab(page, title);
    return page.getByRole("tabpanel", { name: sideTabName(title) });
  }
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  if (!(await sheet.isVisible())) {
    await page.locator('button[title="Panels"]').click();
    await page.getByRole("list", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}( ?\\d+ unread)?$`) }).click();
    await sheet.waitFor();
  }
  return sheet;
}

/** Two taps on one spot, the second late enough to find what the first one put there. */
export async function twice(at: Locator): Promise<void> {
  await at.scrollIntoViewIfNeeded();
  const box = (await at.boundingBox())!;
  const point = [box.x + box.width / 2, box.y + box.height / 2] as const;
  const page = at.page();
  await page.mouse.click(...point);
  await page.waitForTimeout(120);
  await page.mouse.click(...point);
}

/** Taps `opener` and says so where the red button of the question that opens under it is not clear of the tapped place, 8 px off it as components/questionUnder.ts keeps it. */
export async function asksClear(opener: Locator, question: Locator, at: string): Promise<string[]> {
  await opener.scrollIntoViewIfNeeded();
  const spot = (await opener.boundingBox())!;
  await opener.page().mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await question.waitFor();
  const red = (await question.getByRole("button").last().boundingBox())!;
  const off = 8 - 0.5;
  // The mouse pressed by hand, so the next press waits out the half second here.
  await opener.page().waitForTimeout(PAST);
  const clear = red.y + red.height + off <= spot.y || red.y >= spot.y + spot.height + off || red.x + red.width <= spot.x || red.x >= spot.x + spot.width;
  return clear ? [] : [`${at}: the red button at ${red.y.toFixed(1)} to ${(red.y + red.height).toFixed(1)} is not clear of the tapped ${spot.y.toFixed(1)} to ${(spot.y + spot.height).toFixed(1)}`];
}

/** Says so where a question that has just opened has its last button, the one that does it, below its panel's foot or behind its header. */
export async function outOfSight(question: Locator, at: string): Promise<string[]> {
  const cut = await question.getByRole("button").last().evaluate((el) => {
    type El = { getBoundingClientRect(): { top: number; bottom: number }; parentElement: El | null; scrollHeight: number; clientHeight: number };
    const button = el as unknown as El;
    let pane = button.parentElement;
    while (pane && pane.scrollHeight <= pane.clientHeight + 1) pane = pane.parentElement;
    if (!pane) return 0;
    const [b, p] = [button.getBoundingClientRect(), pane.getBoundingClientRect()];
    return Math.max(p.top - b.top, b.bottom - p.bottom);
  });
  // A scroll lands on whole pixels of the screen, up to one off at a larger interface size.
  return cut > 1 ? [`${at}: the question's button is ${cut.toFixed(1)} px out of sight`] : [];
}

/** The words of what has the focus, as it shows them: it may keep the room of others, unseen. */
export function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    type El = { getAttribute(n: string): string | null; textContent: string | null; querySelector(s: string): El | null };
    const el = (globalThis as unknown as { document: { activeElement: El } }).document.activeElement;
    return el.getAttribute("aria-label") ?? (el.querySelector("[data-words]") ?? el).textContent ?? "";
  });
}

/** Every control under 44 px either way, in the panel's own px. */
export function small(at: Locator, scale: number): Promise<string[]> {
  return at.evaluate(
    (node, by) => {
      type El = { getBoundingClientRect(): { width: number; height: number }; textContent: string | null; getAttribute(n: string): string | null; closest(s: string): El | null; querySelectorAll(s: string): Iterable<El> };
      return [...(node as unknown as El).querySelectorAll('button, input:not([type="radio"]):not([type="checkbox"]):not([type="file"]), [role="menuitem"]')].flatMap((el) => {
        // A field in its label, as a number with its unit beside it, is pressed anywhere on the label.
        const box = (el.closest("label") ?? el).getBoundingClientRect();
        if (box.height === 0 || (box.width >= 44 * by - 0.5 && box.height >= 44 * by - 0.5)) return [];
        return [`${el.getAttribute("aria-label") ?? el.textContent} is ${box.width.toFixed(1)} x ${box.height.toFixed(1)}`];
      });
    },
    scale,
  );
}

/** What the alignment sweep and the measure of the controls say of a box, each line with `what` before it. */
export async function sweep(box: Locator, scale: number, what: string): Promise<string[]> {
  return [...alignmentLines(await measureAlignment(box), what), ...(await small(box, scale)).map((line) => `${what}: ${line}`)];
}
