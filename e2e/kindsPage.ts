import assert from "node:assert/strict";
import { after, before, beforeEach, describe } from "node:test";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { ConsoleWatch, Shots } from "./harness.ts";
import { startKit, type Kit } from "./helpers/kitServer.ts";

/**
 * The page that shows every control by kind in every state
 * (client/dev/Kinds.tsx, `/dev/kit?page=kinds`), for the two files that
 * measure it, so the CI shards can run them side by side: kinds.e2e.ts, how
 * the controls look and stand, and kinds-taps.e2e.ts, what they do under a
 * finger and the keys.
 *
 * It is served by Vite's dev server as kit.e2e.ts is, and needs no server
 * and no database.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 1;
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";
export const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

/** A phone, the narrowest one and a desk, each at the interface sizes people pick. */
export const SCREENS = [
  { width: 1280, scale: 1 },
  { width: 390, scale: 1 },
  { width: 320, scale: 1 },
  { width: 390, scale: 1.3 },
  { width: 320, scale: 1.3 },
  { width: 390, scale: 2 },
  { width: 320, scale: 2 },
] as const;

export type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };

/* The few DOM shapes the page side reads: the e2e programs build without the DOM's types. */
export type Style = { visibility: string; position: string; textOverflow: string; justifyContent: string; outlineStyle: string; outlineWidth: string; transitionDuration: string; animationName: string };
export type El = {
  tagName: string;
  textContent: string | null;
  firstChild: El | null;
  dataset: Record<string, string | undefined>;
  scrollWidth: number;
  clientWidth: number;
  scrollTop: number;
  closest(selector: string): El | null;
  getAttribute(name: string): string | null;
  contains(other: unknown): boolean;
  getBoundingClientRect(): Rect;
  querySelectorAll(selector: string): ArrayLike<El> & Iterable<El>;
};
export type Dom = {
  document: { documentElement: El; activeElement: El | null; querySelectorAll(selector: string): Iterable<El>; createRange(): { setStart(n: unknown, at: number): void; setEnd(n: unknown, at: number): void; getClientRects(): Iterable<Rect> } };
  getComputedStyle(el: El): Style;
};

export let vite: Kit;
export let browser: Browser;
/** The page the steps read, which `open` and `turnTo` may change. */
export let page: Page;
export const consoleWatch = new ConsoleWatch("kinds");

/** Takes another page for the steps that follow. */
export function turnTo(on: Page): void {
  page = on;
}

export const open = async (width: number, scale = 1, query = "", on = page) => {
  page = on;
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${vite.origin}/dev/kit?page=kinds&scale=${scale}${query}`);
  await page.locator("[data-kinds]").waitFor();
  await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready.then(() => undefined));
};
export const figure = (sample: string, state: string): Locator => page.locator(`[data-sample="${sample}"] figure[data-state="${state}"]`);
/** How far what a box holds reaches past its own height. */
export const past = (l: Locator) => l.evaluate((el) => (el as unknown as { scrollHeight: number }).scrollHeight - (el as unknown as { clientHeight: number }).clientHeight);
/** Where a control stands on the page, wherever the page is scrolled to. */
export const box = async (l: Locator) => {
  const b = await l.boundingBox();
  assert.ok(b, "drawn");
  return { ...b, y: b.y + (await page.evaluate(() => (globalThis as unknown as { scrollY: number }).scrollY)) };
};
export const hasFocus = (l: Locator) => l.evaluate((el) => (globalThis as unknown as Dom).document.activeElement === (el as unknown));
/** Where a control's words stand, without the tap area around them, on the page as `box` reads it. */
export const letters = (l: Locator): Promise<Rect> =>
  l.evaluate((el) => {
    const dom = globalThis as unknown as Dom & { scrollY: number };
    const words = [...(el as unknown as El).querySelectorAll("[data-words]")].find((w) => dom.getComputedStyle(w).visibility !== "hidden")!;
    const { left, right, top, bottom, width, height } = words.getBoundingClientRect();
    return { left, right, top: top + dom.scrollY, bottom: bottom + dom.scrollY, width, height };
  });
/** Reads until it is so, for what follows a tap by a frame or two. */
export const comesTo = async (read: () => Promise<unknown>, want: unknown, what: string) => {
  let last: unknown;
  for (let i = 0; i < 40; i++) {
    last = await read();
    if (last === want) return;
    await page.waitForTimeout(50);
  }
  assert.equal(last, want, what);
};

/** One file's steps on the page, with a browser and a dev server of its own. */
export function kindsFile(title: string, steps: () => void): void {
  describe(title, { timeout: 600_000 }, () => {
    before(async () => {
      vite = await startKit(PORT);
      browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
      page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true })).newPage();
      consoleWatch.attach(page);
    });

    beforeEach(() => {
      consoleWatch.errors.length = 0;
    });

    after(async () => {
      if (process.env.E2E_DEBUG === "1") console.error(consoleWatch.errors, vite?.output().split("\n").slice(-40).join("\n"));
      await browser?.close();
      await vite?.stop();
    });

    steps();
  });
}
