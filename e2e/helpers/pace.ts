import type { Locator, Page } from "playwright-core";
import { PRESS_AGAIN_MS } from "../../client/lib/pressAgain.ts";

/**
 * Keeps a test's presses as far apart as a person's. A script presses what
 * has just come up under its last press a few ms later, which the page
 * takes for the second half of a double tap and refuses
 * (client/lib/doubleTap.ts). So a locator's press near the one before, or
 * its Enter or Space soon after another, waits out the rest of the half
 * second. That would hide a quick press the page should have taken, so a
 * step on what people press quickly, a stepper or a die, uses `pressFast`.
 * One that means a double tap presses the page itself
 * (`page.touchscreen`, `page.mouse`, `page.keyboard`), which this leaves
 * alone too.
 */

/** Within a finger's reach of the last press, for a mouse too. */
const NEAR_PX = 44;

/** Past the half second, with room for the time the next press takes to reach the page. */
const APART_MS = PRESS_AGAIN_MS + 50;

/** From one quick press to the next. */
const FAST_MS = 120;

/** Presses a control several times as quickly as a person can, by finger where the page has one. Every press must count. */
export async function pressFast(control: Locator, times: number): Promise<void> {
  const page = control.page();
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  if (!box) throw new Error("A control pressed quickly is not on screen.");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const byFinger = await page.evaluate<boolean>("navigator.maxTouchPoints > 0");
  for (let i = 0; i < times; i++) {
    if (i > 0) await page.waitForTimeout(FAST_MS);
    await (byFinger ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  }
}

type Spot = { x: number; y: number };
type LastPress = (Spot & { ago: number; byKey: boolean }) | null;
type Paced = { tap: unknown; click: unknown; dblclick: unknown; check: unknown; uncheck: unknown; setChecked: unknown; press: unknown };

const paced = new WeakSet<object>();

/** Paces every page's locators from here on, and has this page note its presses from its next load. */
export async function pacePresses(page: Page): Promise<void> {
  const locators = Object.getPrototypeOf(page.locator("body")) as Paced;
  if (!paced.has(locators)) {
    paced.add(locators);
    for (const name of ["tap", "click", "dblclick", "check", "uncheck", "setChecked", "press"] as const) {
      const original = locators[name] as (this: Locator, ...args: unknown[]) => Promise<void>;
      locators[name] = async function (this: Locator, ...args: unknown[]): Promise<void> {
        if (name === "press") await waitItsTurn(this, args[0] as string);
        else await waitItsTurn(this, null, (args[0] as { position?: Spot } | undefined)?.position);
        await original.apply(this, args);
      };
    }
  }
  // In words, since the page has none of this file's names.
  await page.addInitScript(`(() => {
    const note = (e) => { window.e2eLastPress = { x: e.clientX ?? 0, y: e.clientY ?? 0, at: performance.now(), byKey: e.type === "keydown" }; };
    window.addEventListener("pointerdown", note, true);
    window.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") note(e); }, true);
  })()`);
}

/** Waits before a press by `key`, or by a finger or mouse at `position` in the control, else at its middle. */
async function waitItsTurn(locator: Locator, key: string | null, position?: Spot): Promise<void> {
  if (key !== null && key !== "Enter" && key !== "Space" && key !== " ") return;
  const page = locator.page();
  // A page that is going somewhere else has no last press to keep apart from.
  const last = await page.evaluate<LastPress>("window.e2eLastPress ? { ...window.e2eLastPress, ago: performance.now() - window.e2eLastPress.at } : null").catch(() => null);
  if (last === null || last.ago >= APART_MS || (key === null && last.byKey)) return;
  if (key === null) {
    // Where the press will land, once it has scrolled there as a press does. One that never comes up fails in the press itself, which says so.
    await locator.scrollIntoViewIfNeeded({ timeout: APART_MS }).catch(() => undefined);
    const box = await locator.boundingBox({ timeout: APART_MS }).catch(() => null);
    const at = position ?? (box && { x: box.width / 2, y: box.height / 2 });
    if (box && at && Math.hypot(box.x + at.x - last.x, box.y + at.y - last.y) > NEAR_PX) return;
  }
  await page.waitForTimeout(APART_MS - last.ago);
}
