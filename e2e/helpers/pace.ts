import type { Browser, BrowserContext, ElementHandle, Keyboard, Locator, Page } from "playwright-core";
import { PRESS_AGAIN_MS } from "../../client/lib/pressAgain.ts";

/**
 * Keeps a test's presses as far apart as a person's. A script presses what
 * has just come up under its last press a few ms later, which the page
 * takes for the second half of a double tap and refuses
 * (client/lib/doubleTap.ts). So a control's press near the one before, or
 * its Enter or Space soon after another, waits out the rest of the half
 * second, and so does another press of the same button, which may have grown
 * past the first's reach as it asked "Tap again to delete"
 * (client/components/useAnswers.ts). So do `page.keyboard.press` and the
 * first `page.keyboard.down` of a key that is held. Any other key between
 * counts as it does on the page: the press after a digit, Tab or Escape is
 * meant, and goes at once. A field that a script fills had no key.
 *
 * That would hide a quick press the page should have taken, so a step on
 * what people press quickly, a stepper or a die, uses `pressFast` or
 * `pressKeyFast`. One that means a double tap uses `pressKeyFast` or
 * presses the page itself (`page.touchscreen`, `page.mouse`), which this
 * leaves alone too.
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

/** A paced keyboard's own press. */
const pressOf = new WeakMap<Keyboard, Keyboard["press"]>();

/** Presses a key at once, however soon after the last press. */
export async function pressKeyFast(page: Page, key: string): Promise<void> {
  const { keyboard } = page;
  await (pressOf.get(keyboard) ?? keyboard.press.bind(keyboard))(key);
}

type Spot = { x: number; y: number };
/** None once a key came after it that neither presses nor only goes with another. */
type LastPress = (Spot & { ago: number; byKey: boolean }) | null;
type Pressed = Locator | ElementHandle;

const paced = new WeakSet<object>();

/** Paces what presses a control, for every locator or every element handle. */
function paceControls(one: Pressed): void {
  const all = Object.getPrototypeOf(one) as Record<string, (this: Pressed, ...args: unknown[]) => Promise<void>>;
  if (paced.has(all)) return;
  paced.add(all);
  for (const name of ["tap", "click", "dblclick", "check", "uncheck", "setChecked", "press"]) {
    const original = all[name]!;
    all[name] = async function (...args) {
      const page = "page" in this ? this.page() : (await this.ownerFrame())?.page();
      if (page && name === "press") await keyWaitsItsTurn(page, args[0] as string);
      else if (page) await waitItsTurn(page, this, (args[0] as { position?: Spot } | undefined)?.position);
      await original.apply(this, args);
    };
  }
}

function paceLocators(page: Page): void {
  const body = page.locator("body");
  const locators = Object.getPrototypeOf(body) as Pick<Locator, "elementHandle">;
  if (paced.has(locators)) return;
  paceControls(body);
  // The library gives no element handle away before a test asks for one.
  const { elementHandle } = locators;
  locators.elementHandle = async function (this: Locator, ...args: Parameters<Locator["elementHandle"]>) {
    const handle = await elementHandle.apply(this, args);
    if (handle) paceControls(handle);
    return handle;
  } as Locator["elementHandle"];
}

/** Has a page note its presses. In words, since the page has none of this file's names. */
const NOTES_PRESSES = `(() => {
  const note = (e) => { window.e2eLastPress = { x: e.clientX ?? 0, y: e.clientY ?? 0, at: performance.now(), byKey: e.type === "keydown", button: e.target.closest?.("button") ?? null }; };
  // The page counts from when a press is let go, which on a busy computer comes a good while after it.
  const letGo = () => {
    if (window.e2eLastPress) window.e2eLastPress.at = performance.now();
  };
  window.addEventListener("pointerdown", note, true);
  window.addEventListener("pointerup", letGo, true);
  window.addEventListener("keyup", (e) => (e.key === "Enter" || e.key === " ") && letGo(), true);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") note(e);
    else if (!e.repeat && !["Shift", "Control", "Alt", "Meta"].includes(e.key)) window.e2eLastPress = null;
  }, true);
})()`;

const noting = new WeakSet<Page>();

/** Paces the presses in every page a browser opens, also one a step opens for itself and watches with nothing. */
export function paceBrowser(browser: Browser): void {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...options) => {
    const context = await newContext(...options);
    await paceContext(context);
    return context;
  };
}

/** Paces the presses in every page of a context, from each one's next load. */
export async function paceContext(context: BrowserContext): Promise<void> {
  await context.addInitScript(NOTES_PRESSES);
  const pace = (page: Page) => {
    noting.add(page);
    void pacePresses(page);
  };
  context.on("page", pace);
  context.pages().forEach(pace);
}

/** Paces every page's locators and this page's keyboard from here on, and has this page note its presses from its next load. */
export async function pacePresses(page: Page): Promise<void> {
  paceLocators(page);
  const { keyboard } = page;
  if (!pressOf.has(keyboard)) {
    const [press, down, up] = [keyboard.press.bind(keyboard), keyboard.down.bind(keyboard), keyboard.up.bind(keyboard)];
    pressOf.set(keyboard, press);
    const held = new Set<string>();
    keyboard.press = async (key, options) => {
      await keyWaitsItsTurn(page, key);
      await press(key, options);
    };
    keyboard.down = async (key) => {
      // Down again with no up between is the key's own repeat.
      if (!held.has(key)) await keyWaitsItsTurn(page, key);
      held.add(key);
      await down(key);
    };
    keyboard.up = async (key) => {
      held.delete(key);
      await up(key);
    };
  }
  if (noting.has(page)) return;
  noting.add(page);
  await page.addInitScript(NOTES_PRESSES);
}

/** The page's last press, where the next one may come too soon after it. A page that is going somewhere else has none to keep apart from. */
async function pressJustNow(page: Page): Promise<LastPress> {
  const last = await page.evaluate<LastPress>("window.e2eLastPress ? { ...window.e2eLastPress, button: undefined, ago: performance.now() - window.e2eLastPress.at } : null").catch(() => null);
  return last !== null && last.ago < APART_MS ? last : null;
}

/** Waits before Enter or Space, held with other keys or not. */
async function keyWaitsItsTurn(page: Page, key: string): Promise<void> {
  if (!/(^|\+)(Enter|Space| )$/.test(key)) return;
  const last = await pressJustNow(page);
  if (last !== null) await page.waitForTimeout(APART_MS - last.ago);
}

/** Whether the page's last press was of the button that this is or stands in. Runs in the page. */
function isLastPressed(el: unknown): boolean {
  return (globalThis as unknown as { e2eLastPress: { button: { contains(el: unknown): boolean } | null } | null }).e2eLastPress?.button?.contains(el) === true;
}

/** Waits before a press by a finger or mouse at `position` in the control, else at its middle. */
async function waitItsTurn(page: Page, control: Pressed, position?: Spot): Promise<void> {
  const last = await pressJustNow(page);
  if (last === null) return;
  const again = await (control as Locator).evaluate(isLastPressed, undefined, { timeout: APART_MS }).catch(() => false);
  if (again) return page.waitForTimeout(APART_MS - last.ago);
  if (last.byKey) return;
  // Where the press will land, once it has scrolled there as a press does. One that never comes up fails in the press itself, which says so.
  await control.scrollIntoViewIfNeeded({ timeout: APART_MS }).catch(() => undefined);
  const box = await control.boundingBox({ timeout: APART_MS }).catch(() => null);
  const at = position ?? (box && { x: box.width / 2, y: box.height / 2 });
  if (box && at && Math.hypot(box.x + at.x - last.x, box.y + at.y - last.y) > NEAR_PX) return;
  await page.waitForTimeout(APART_MS - last.ago);
}
