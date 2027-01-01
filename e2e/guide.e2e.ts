import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { STARTS } from "../client/features/guide/docs.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { ConsoleWatch, Shots, startServer, type Server } from "./harness.ts";

/**
 * The DM guide's page at /docs/dm-guide (client/pages/DmGuide.tsx), signed
 * out, on a computer and a phone. A module test checks the guide's links
 * and images (client/features/guide/guide.test.ts). What only a browser
 * shows is here: the server answers the path with the app, and a reload
 * of a link to a section lands on that section, although the page draws
 * after the browser looked for it. The guide's look
 * (docs/design/design-v1-guide-look.md) too: the outline beside the text on a
 * computer, which marks the section being read, the Contents sheet on a
 * phone, and the numbers, steps, keys and callouts the page draws.
 *
 * The DM quick start and the player guide (client/pages/StartGuide.tsx) are
 * checked here for their look and length. e2e/fe-start.e2e.ts follows them.
 *
 * It runs with `pnpm test:e2e` on its own port: E2E_PORT plus twenty-three.
 * It creates no room.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 23;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-guide-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;

/** The page's globals these checks read. The e2e files compile without the DOM's types, so each evaluate casts to this. */
type Win = {
  document: {
    getElementById(id: string): { getBoundingClientRect(): { top: number }; scrollIntoView(): void } | null;
    documentElement: { scrollWidth: number };
    activeElement: { id: string; tagName: string; textContent: string | null } | null;
    querySelector(selector: string): { textContent: string | null } | null;
  };
  innerWidth: number;
  location: { hash: string };
};
type Img = { complete: boolean; naturalWidth: number };

/** The row an outline marks as the place being read, by its text ("2.5Initiative"), once it reads `text`. */
async function waitForMarked(page: Page, within: string, text: string): Promise<void> {
  await page
    .waitForFunction(
      ([within, text]) => (globalThis as unknown as Win).document.querySelector(`${within} [aria-current="location"]`)?.textContent === text,
      [within, text] as const,
      { timeout: 5_000 },
    )
    .catch(async () => {
      const marked = await page.evaluate((within) => (globalThis as unknown as Win).document.querySelector(`${within} [aria-current="location"]`)?.textContent ?? null, within);
      assert.fail(`the outline marks ${marked}, not ${text}`);
    });
}

const OUTLINE = 'nav[aria-label="Guide outline"]';

/** What has focus, as its tag and then its id or else its text ("H3 initiative", "BUTTON Contents"). */
function focusedName(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const el = (globalThis as unknown as Win).document.activeElement;
    return el ? `${el.tagName} ${el.id || el.textContent}` : null;
  });
}

/** The outline an element draws, as computed. */
function outlineOf(locator: Locator): Promise<{ style: string; width: string }> {
  return locator.evaluate((el) => {
    const s = (globalThis as unknown as { getComputedStyle(el: unknown): { outlineStyle: string; outlineWidth: string } }).getComputedStyle(el);
    return { style: s.outlineStyle, width: s.outlineWidth };
  });
}

/** Where the heading sits in the window: just under its top when the page has scrolled to it. */
async function headingTop(page: Page, id: string): Promise<number> {
  const top = await page.evaluate((id) => (globalThis as unknown as Win).document.getElementById(id)?.getBoundingClientRect().top ?? null, id);
  assert.notEqual(top, null, `#${id} is on the page`);
  return top!;
}

describe("raccoon-vtt DM guide page", { timeout: 90_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
  });

  after(async () => {
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  for (const device of [
    { name: "computer", options: { viewport: { width: 1280, height: 800 } }, section: "areas", marked: "2.8Areas" },
    { name: "phone", options: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, section: "the-group-save", marked: "2.9The group save" },
  ]) {
    test(`on a ${device.name}, a link to a section opens there, and so does a reload`, async () => {
      const context = await browser.newContext(device.options);
      const page = await context.newPage();
      const watch = new ConsoleWatch(device.name);
      watch.attach(page);
      try {
        const res = await page.goto(`${server.origin}/docs/dm-guide#${device.section}`);
        assert.equal(res?.status(), 200);
        await page.locator(`#${device.section}`).waitFor();
        assert.equal(await page.title(), "RaccoonVTT · DM guide");
        const top = await headingTop(page, device.section);
        assert.ok(top >= 0 && top < 60, `#${device.section} at ${top}`);
        await shots.take(page, `guide-${device.name}-${device.section}`);

        await page.reload();
        await page.locator(`#${device.section}`).waitFor();
        // The browser may restore the old scroll after the page draws, so the check waits for the screen to settle.
        await page.waitForTimeout(500);
        const again = await headingTop(page, device.section);
        assert.ok(again >= 0 && again < 60, `after a reload, #${device.section} at ${again}`);

        if (device.name === "computer") {
          // guidelook-a: the outline beside the text marks the section, and its Contents link goes to the contents, where a section's link jumps and keeps the section in the address.
          await waitForMarked(page, OUTLINE, device.marked);
          await page.locator(OUTLINE).getByRole("link", { name: "Contents", exact: true }).click();
          const contents = await headingTop(page, "contents");
          assert.ok(contents >= 0 && contents < 60, `#contents at ${contents}`);
          await page.getByRole("navigation", { name: "Contents", exact: true }).locator('a[href="#initiative"]').click();
          await waitForMarked(page, OUTLINE, "2.5Initiative");
        } else {
          // guidelook-b: on a phone the Contents button opens the outline as a sheet, marked where the reader is, and a row closes it and lands on its heading.
          assert.equal(await page.locator(OUTLINE).count(), 0, "no outline beside the text on a phone");
          const button = page.getByRole("button", { name: "Contents", exact: true });
          const box = await button.boundingBox();
          assert.ok(box && box.height >= 44, `the Contents button is ${box?.height} px tall`);
          await button.click();
          const sheet = page.getByRole("dialog", { name: "Contents" });
          await sheet.waitFor();
          await waitForMarked(page, `dialog ${OUTLINE}`, device.marked);
          const heights = await sheet.locator(`${OUTLINE} a`).evaluateAll((rows) => rows.map((r) => (r as unknown as { getBoundingClientRect(): { height: number } }).getBoundingClientRect().height));
          assert.ok(heights.length > 30 && heights.every((h) => h >= 44), `the sheet's rows: ${Math.min(...heights)} px at the least`);
          await shots.take(page, "guidelook-b-phone-sheet");
          await sheet.locator('a[href="#initiative"]').click();
          await sheet.waitFor({ state: "detached" });
          assert.equal(await page.evaluate(() => (globalThis as unknown as Win).document.activeElement?.id), "initiative", "focus lands on the heading");
        }
        assert.equal(await page.evaluate(() => (globalThis as unknown as Win).location.hash), "#initiative");
        const initiative = await headingTop(page, "initiative");
        assert.ok(initiative >= 0 && initiative < 60, `#initiative at ${initiative}`);
        if (device.name === "phone") {
          // The sheet's jump is an entry in the history, as a link's is, so Back returns to where the reader was.
          await page.goBack();
          await page.waitForFunction((hash) => (globalThis as unknown as Win).location.hash === hash, `#${device.section}`);

          // guidelook-d: a sheet dismissed after an earlier pick, by Escape or by its close button, gives focus back to the Contents button, not to that pick's heading.
          const button = page.getByRole("button", { name: "Contents", exact: true });
          const sheet = page.getByRole("dialog", { name: "Contents" });
          for (const dismiss of ["Escape", "close button"]) {
            await button.click();
            await sheet.waitFor();
            if (dismiss === "Escape") await page.keyboard.press("Escape");
            else await sheet.getByRole("button", { name: /^Close/ }).click();
            await sheet.waitFor({ state: "detached" });
            const focused = await page.evaluate(() => {
              const el = (globalThis as unknown as Win).document.activeElement;
              return el ? `${el.tagName} ${el.textContent}` : null;
            });
            assert.equal(focused, "BUTTON Contents", `after ${dismiss}`);
          }
        }

        assert.equal(await page.evaluate(() => (globalThis as unknown as Win).document.documentElement.scrollWidth - (globalThis as unknown as Win).innerWidth), 0, "no sideways scroll");
        assert.deepEqual(watch.errors, []);
      } finally {
        await context.close();
      }
    });
  }

  test("fr-a: after a tap, focus the page moves draws no ring, and a key press brings the rings back", async () => {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    /*
     * The page acts as iOS Safari does, or Chrome would draw no ring here
     * even without the rules this checks. iOS judges most focus the page
     * moves itself as keyboard focus, where Chrome judges it by the input
     * before, a tap here, so the page's focus() asks for keyboard focus.
     * And iOS gives a tapped button no focus, so a closing sheet's opener
     * takes it from the page's focus(), not from the dialog's own return.
     */
    await phone.addInitScript(() => {
      type El = { closest?(selector: string): unknown };
      const g = globalThis as unknown as {
        HTMLElement: { prototype: { focus(options?: object): void } };
        document: { addEventListener(type: string, listener: (e: { target: El | null; preventDefault(): void }) => void, capture: boolean): void };
      };
      const focus = g.HTMLElement.prototype.focus;
      g.HTMLElement.prototype.focus = function (this: unknown, options?: object) {
        focus.call(this, { ...options, focusVisible: true });
      };
      g.document.addEventListener(
        "mousedown",
        (e) => {
          if (e.target?.closest?.("button")) e.preventDefault();
        },
        true,
      );
    });
    const page = await phone.newPage();
    const watch = new ConsoleWatch("fr-a");
    watch.attach(page);
    try {
      await page.goto(`${server.origin}/docs/dm-guide`);
      const button = page.getByRole("button", { name: "Contents", exact: true });
      const sheet = page.getByRole("dialog", { name: "Contents" });
      await button.tap();
      await sheet.waitFor();
      await sheet.locator('a[href="#initiative"]').tap();
      await sheet.waitFor({ state: "detached" });
      assert.equal(await focusedName(page), "H3 initiative");
      assert.equal((await outlineOf(page.locator("#initiative"))).style, "none", "the heading a pick lands on draws no box");

      await button.tap();
      await sheet.waitFor();
      await sheet.getByRole("button", { name: /^Close/ }).tap();
      await sheet.waitFor({ state: "detached" });
      assert.equal(await focusedName(page), "BUTTON Contents");
      assert.equal((await outlineOf(button)).style, "none", "the opener focus goes back to draws no ring after a tap");
      await shots.take(page, "fr-a-phone-after-taps");

      // The Contents button is the page's last control, so Shift+Tab goes on to the one before it.
      await page.keyboard.press("Shift+Tab");
      const name = await focusedName(page);
      assert.match(name ?? "", /^(A|BUTTON) /, `Shift+Tab lands on a control, not ${name}`);
      assert.deepEqual(await outlineOf(page.locator(":focus")), { style: "solid", width: "2px" }, `the ring on ${name}`);

      // After a tap, a select box follows the other controls, as iOS keeps focus on one once its picker closes. A text
      // field keeps its focus look, which shows where typing goes.
      await page.evaluate(() => {
        type Made = { id: string; type?: string; append(...nodes: unknown[]): void };
        const doc = (globalThis as unknown as { document: { createElement(tag: string): Made; body: Made } }).document;
        const select = doc.createElement("select");
        select.id = "fr-select";
        const option = doc.createElement("option");
        select.append(option);
        const field = doc.createElement("input");
        field.id = "fr-field";
        field.type = "text";
        doc.body.append(select, field);
      });
      await page.locator("#initiative").tap();
      for (const [id, style] of [
        ["fr-select", "none"],
        ["fr-field", "solid"],
      ] as const) {
        await page.locator(`#${id}`).evaluate((el) => (el as unknown as { focus(): void }).focus());
        assert.equal((await outlineOf(page.locator(`#${id}`))).style, style, `${id} after a tap`);
      }
      await page.keyboard.press("Shift+Tab");
      assert.deepEqual(await outlineOf(page.locator("#fr-select")), { style: "solid", width: "2px" }, "a key press brings the select's ring back");
      assert.deepEqual(watch.errors, []);
    } finally {
      await phone.close();
    }

    const computer = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const desk = await computer.newPage();
    try {
      await desk.goto(`${server.origin}/docs/dm-guide`);
      await desk.locator(OUTLINE).getByRole("link", { name: "Contents", exact: true }).click();
      await desk.waitForFunction(() => (globalThis as unknown as Win).location.hash === "#contents");
      await desk.keyboard.press("Tab");
      const name = await focusedName(desk);
      assert.match(name ?? "", /^(A|BUTTON) /, `Tab lands on a control, not ${name}`);
      assert.deepEqual(await outlineOf(desk.locator(":focus")), { style: "solid", width: "2px" }, `the ring on ${name}`);
    } finally {
      await computer.close();
    }
  });

  test("guidelook-c: the page numbers the parts and sections, and draws steps, keys, callouts and examples", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const watch = new ConsoleWatch("guidelook-c");
    watch.attach(page);
    try {
      await page.goto(`${server.origin}/docs/dm-guide`);
      const contents = page.getByRole("navigation", { name: "Contents", exact: true });
      await contents.waitFor();

      // The contents: a card per part in order, its sections numbered within it.
      const parts = await contents.locator(":scope > ol > li > a").evaluateAll((links) => links.map((a) => (a as unknown as { getAttribute(n: string): string | null }).getAttribute("href")));
      assert.deepEqual(parts, ["#making-maps", "#running-fights", "#deeper-tools", "#scenarios", "#reference"]);
      assert.equal(await contents.locator('a[href="#initiative"]').textContent(), "2.5Initiative");
      await shots.take(page, "guidelook-c-contents");

      // The numbers are for the eye: each heading's name is its own words.
      const part = page.getByRole("heading", { level: 2, name: "Running fights", exact: true });
      assert.equal(await part.getAttribute("id"), "running-fights");
      assert.equal(await part.textContent(), "Part 2Running fights");
      const section = page.getByRole("heading", { level: 3, name: "Initiative", exact: true });
      assert.equal(await section.textContent(), "2.5Initiative");
      const example = page.getByRole("heading", { level: 3, name: "A forest road ambush", exact: true });
      assert.equal(await example.textContent(), "Example 4.1A forest road ambush");

      // guidelook-e: the headings nest as the page reads. The opening sections stand beside the parts, and their subsections sit under them.
      const level = (n: number, name: string) => page.getByRole("heading", { level: n, name, exact: true }).count();
      for (const name of ["Contents", "Where things are", "Quick start", "Use what helps your table", "Making maps", "Reference"]) assert.equal(await level(2, name), 1, `${name} is a level 2 heading`);
      assert.equal(await level(3, "Before the session"), 1, "a subsection of the Quick start is level 3");
      assert.equal(await level(3, "Lining up the grid"), 1, "a part's section is level 3");
      assert.equal(await level(4, "Running turns"), 1, "a section's subsection is level 4");

      // Steps keep their list role, keys are keycaps, and the guide's asides are callouts with their label.
      assert.ok((await page.locator('article ol[role="list"]').count()) >= 10, "the procedures are steps");
      assert.ok((await page.locator("article kbd", { hasText: /^N$/ }).count()) >= 1, "the Next key is a keycap");
      const notes = page.getByRole("note");
      const labels = await notes.evaluateAll((els) => els.map((el) => (el as unknown as { firstElementChild: { textContent: string | null } | null }).firstElementChild?.textContent ?? ""));
      assert.ok(labels.includes("Tip") && labels.includes("Note"), `callouts: ${labels.join(", ")}`);
      await notes.first().scrollIntoViewIfNeeded();
      await shots.take(page, "guidelook-c-callout");

      // Reading on moves the outline's mark, and the part being read opens in it.
      await page.evaluate(() => (globalThis as unknown as Win).document.getElementById("dice")?.scrollIntoView());
      await waitForMarked(page, OUTLINE, "2.6Dice");
      assert.ok(await page.locator(OUTLINE).locator('a[href="#the-group-save"]').isVisible(), "Running fights is open in the outline");
      assert.equal(await page.locator(OUTLINE).locator('a[href="#fog"]').count(), 0, "Making maps is folded");
      await page.evaluate(() => (globalThis as unknown as Win).document.getElementById("a-forest-road-ambush")?.scrollIntoView());
      await waitForMarked(page, OUTLINE, "4.1A forest road ambush");
      await shots.take(page, "guidelook-c-example");
      assert.deepEqual(watch.errors, []);
    } finally {
      await context.close();
    }
  });

  test("the guide's screenshots are files of the build", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.goto(`${server.origin}/docs/dm-guide#initiative`);
      const image = page.locator('img[src*="/assets/initiative-"]').first();
      await image.scrollIntoViewIfNeeded();
      await page.waitForFunction((el) => (el as unknown as Img).complete && (el as unknown as Img).naturalWidth > 0, await image.elementHandle());
      assert.equal(await image.evaluate((el) => (el as unknown as Img).naturalWidth), 1280);
    } finally {
      await context.close();
    }
  });

  const SHORT = [
    { ...STARTS.dm, steps: ["The room", "The map", "The monsters", "The players", "The fight"], section: "the-fight" },
    { ...STARTS.player, steps: [], section: "your-turn" },
  ];

  for (const doc of SHORT) {
    test(`guide-start-a: the ${doc.title} is a few screens in one column, without the guide's contents, and its steps are numbered for the eye`, async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const watch = new ConsoleWatch("guide-start-a");
      watch.attach(page);
      try {
        await page.goto(`${server.origin}${doc.path}`);
        await page.getByRole("heading", { level: 1, name: doc.title, exact: true }).waitFor();
        assert.equal(await page.title(), `RaccoonVTT · ${doc.title}`);
        const sections = page.getByRole("heading", { level: 2 });
        assert.deepEqual((await sections.allTextContents()).filter((text) => /^\d/.test(text)), doc.steps.map((name, i) => `${i + 1}${name}`));
        for (const name of doc.steps) assert.equal(await page.getByRole("heading", { level: 2, name, exact: true }).count(), 1, `${name} is named without its number`);
        assert.equal(await page.getByRole("button", { name: "Contents" }).count(), 0);
        assert.equal(await page.locator(OUTLINE).count(), 0);

        // A page somebody reads before a game: 5.5 screens of a phone at the most, of which the text takes 4.5 and its pictures the rest.
        const tall = () => page.evaluate(() => (globalThis as unknown as { document: { documentElement: { scrollHeight: number } } }).document.documentElement.scrollHeight);
        const whole = await tall();
        assert.ok(whole <= 5.5 * 844, `${whole} px, ${(whole / 844).toFixed(2)} screens`);
        // Without the pictures the page is its text alone, with no space left round them.
        const showFigures = (shown: boolean) => page.locator("figure").evaluateAll((figures, on) => figures.forEach((f) => ((f as unknown as { hidden: boolean }).hidden = !on)), shown);
        await showFigures(false);
        const text = await tall();
        assert.ok(text < whole, "the page has pictures");
        assert.ok(text <= 4.5 * 844, `the text is ${text} px, ${(text / 844).toFixed(2)} screens`);
        await showFigures(true);

        for (const [width, height] of [[390, 844], [320, 568], [195, 422], [720, 450], [1440, 900]] as const) {
          await page.setViewportSize({ width, height });
          assert.equal(await page.evaluate(() => (globalThis as unknown as Win).document.documentElement.scrollWidth - (globalThis as unknown as Win).innerWidth), 0, `no sideways scroll at ${width}x${height}`);
        }
        await page.emulateMedia({ colorScheme: "light" });
        await shots.take(page, `guide-start-a-${doc.path.split("/").pop()}-light`);

        // A link to a section lands on it, though the page draws after the browser looked for it.
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`${server.origin}/docs`);
        await page.goto(`${server.origin}${doc.path}#${doc.section}`);
        await page.locator(`#${doc.section}`).waitFor();
        const top = await headingTop(page, doc.section);
        assert.ok(top >= 0 && top < 60, `#${doc.section} at ${top}`);
        assert.deepEqual(watch.errors, []);
      } finally {
        await context.close();
      }
    });
  }

  test("guide-start-b: a key stays on the line of the bracket that opens before it, at every width", async () => {
    const context = await browser.newContext({ viewport: { width: 440, height: 844 } });
    const page = await context.newPage();
    try {
      await page.goto(`${server.origin}/docs/dm-quick-start`);
      await page.locator("article kbd").first().waitFor();
      for (let width = 440; width >= 280; width -= 8) {
        await page.setViewportSize({ width, height: 844 });
        const apart = await page.evaluate(() => {
          type Rect = { bottom: number; top: number };
          type Node = { textContent: string | null; nodeType: number; getBoundingClientRect(): Rect };
          const g = globalThis as unknown as { document: { querySelectorAll(s: string): Iterable<Node & { previousSibling: Node | null; getClientRects(): ArrayLike<Rect> }>; createRange(): { setStart(n: Node, at: number): void; setEnd(n: Node, at: number): void; getBoundingClientRect(): Rect } } };
          const out: string[] = [];
          for (const key of g.document.querySelectorAll("article :not(kbd) > kbd")) {
            const before = key.previousSibling;
            const text = before?.textContent ?? "";
            if (before?.nodeType !== 3 || !text.endsWith("(")) continue;
            const range = g.document.createRange();
            range.setStart(before, text.length - 1);
            range.setEnd(before, text.length);
            if (range.getBoundingClientRect().bottom < key.getClientRects()[0]!.top) out.push(`(${key.textContent}`);
          }
          return out;
        });
        assert.deepEqual(apart, [], `at ${width} px`);
      }
    } finally {
      await context.close();
    }
  });

  test("guide-start-c: the Docs page lists the three, and a link from one to another stays in its tab, where Back returns to it", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const watch = new ConsoleWatch("guide-start-c");
    watch.attach(page);
    try {
      await page.goto(`${server.origin}/docs`);
      const cards = page.locator("main li a");
      await cards.first().waitFor();
      assert.deepEqual(await cards.evaluateAll((links) => links.map((a) => (a as unknown as { getAttribute(n: string): string | null }).getAttribute("href"))), ["/docs/dm-quick-start", "/docs/player-guide", "/docs/dm-guide"]);
      await shots.take(page, "guide-start-c-docs");
      await cards.first().tap();
      const title = page.getByRole("heading", { level: 1, name: "DM quick start", exact: true });
      await title.waitFor();
      await page.waitForFunction(() => (globalThis as unknown as Win).document.activeElement?.tagName === "H1");

      const grid = page.getByRole("link", { name: "Lining up the grid", exact: true });
      await grid.tap();
      await page.locator("#lining-up-the-grid").waitFor();
      const top = await headingTop(page, "lining-up-the-grid");
      assert.ok(top >= 0 && top < 60, `#lining-up-the-grid at ${top}`);
      assert.equal(context.pages().length, 1, "the link stays in its tab");
      // The browser keeps the page it left whole, with the place in it. Playwright turns that off, so here Back draws the page anew.
      await page.goBack();
      await title.waitFor();
      assert.deepEqual(watch.errors, []);
    } finally {
      await context.close();
    }
  });

  for (const device of [
    { name: "computer", options: { viewport: { width: 1440, height: 900 } } },
    { name: "phone", options: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  ]) {
    test(`fe1-a: on a ${device.name}, a picture still on its way shows the loading line in its frame, and only on screen`, async () => {
      const context = await browser.newContext(device.options);
      const page = await context.newPage();
      // Every picture is held, as a slow connection holds them, until the test lets the first one through.
      let release: () => void = () => undefined;
      const released = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/assets/*.webp", async (route) => {
        if (!route.request().url().includes("/assets/home-create-")) return;
        await released;
        await route.continue();
      });
      try {
        await page.goto(`${server.origin}/docs/dm-guide#quick-start`);
        const figure = page.locator("figure").filter({ has: page.locator('img[src*="/assets/home-create-"]') });
        const line = figure.getByText("Loading the picture…", { exact: true });
        await line.waitFor();
        // The line's words sit in the middle of the frame the reader sees.
        const frame = (await figure.locator(":scope > div").boundingBox())!;
        const box = (await line.boundingBox())!;
        assert.ok(Math.abs(frame.y + frame.height / 2 - (box.y + box.height / 2)) <= 1, `the line's middle is ${box.y + box.height / 2}, the frame's ${frame.y + frame.height / 2}`);
        await shots.take(page, `fe1-a-${device.name}-loading`);
        // Pictures off screen have not started, so they draw no line.
        const lines = await page.getByText("Loading the picture…", { exact: true }).count();
        const onScreen = await page.evaluate(() => {
          const g = globalThis as unknown as { innerHeight: number; document: { querySelectorAll(s: string): ArrayLike<{ getBoundingClientRect(): { top: number; bottom: number } }> } };
          return Array.from(g.document.querySelectorAll("figure")).filter((f) => f.getBoundingClientRect().bottom > 0 && f.getBoundingClientRect().top < g.innerHeight).length;
        });
        assert.ok(lines >= 1 && lines <= onScreen, `${lines} loading lines with ${onScreen} figures on screen`);

        release();
        const image = figure.locator("img");
        await page.waitForFunction((el) => (el as unknown as Img).complete && (el as unknown as Img).naturalWidth > 0, await image.elementHandle());
        await line.waitFor({ state: "detached" });
        assert.equal(await image.isVisible(), true);
      } finally {
        await context.close();
      }
    });
  }

  test("fe1-c: the loading and failure lines are aligned in their frames at every size", async () => {
    const lines: string[] = [];
    // 1440 x 900 at 200% is a 720 x 450 window drawn at twice the pixels. One page per state, as the guide's quick start has one picture.
    const sizes = [
      { width: 1440, height: 900, scale: 1 },
      { width: 390, height: 844, scale: 1, touch: true },
      { width: 320, height: 568, scale: 1, touch: true },
      { width: 720, height: 450, scale: 2 },
    ];
    for (const size of sizes) {
      for (const ui of ["1", "1.3"]) {
        for (const [state, words] of [
          ["loading", "Loading the picture…"],
          ["failed", "This picture did not load. Reload the page to try again."],
        ] as const) {
          const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, ...(size.touch ? { isMobile: true, hasTouch: true } : {}) });
          await context.addInitScript((ui) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", ui), ui);
          const page = await context.newPage();
          // Held, the picture stays on its way.
          await page.route("**/assets/home-create-*.webp", (route) => (state === "failed" ? route.abort("failed") : undefined));
          try {
            await page.goto(`${server.origin}/docs/dm-guide#quick-start`);
            const figure = page.locator("figure").filter({ has: page.locator('img[src*="/assets/home-create-"]') });
            const line = figure.getByText(words, { exact: true });
            await line.waitFor();
            const at = `${state} ${size.width}x${size.height}@${size.scale} ui ${ui}`;
            lines.push(...alignmentLines(await measureAlignment(figure), at));
            // The helper measures controls and rows, not a line laid over a frame, so the middle is measured here: the spinner and words as one, or the failure's words.
            const frame = (await figure.locator(":scope > div").boundingBox())!;
            const box = (await (state === "loading" ? line.locator("xpath=..") : line).evaluate((el) => {
              // A turning spinner's box grows and shifts with its angle, so it is measured at rest.
              const spinner = (el as unknown as { querySelector(s: string): { style: { animation: string } } | null }).querySelector("svg");
              if (spinner) spinner.style.animation = "none";
              const range = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): { x: number; y: number; width: number; height: number } } } }).document.createRange();
              range.selectNodeContents(el);
              const r = range.getBoundingClientRect();
              return { x: r.x, y: r.y, width: r.width, height: r.height };
            }))!;
            const dx = box.x + box.width / 2 - (frame.x + frame.width / 2);
            const dy = box.y + box.height / 2 - (frame.y + frame.height / 2);
            if (Math.abs(dx) > 1 || Math.abs(dy) > 1) lines.push(`${at}: the line is ${dx.toFixed(1)} px across and ${dy.toFixed(1)} px down from the frame's middle`);
            if (ui === "1.3" && size.width === 320) await shots.take(page, `fe1-c-320-ui130-${state}`);
          } finally {
            await context.close();
          }
        }
      }
    }
    assert.deepEqual(lines, [], lines.join("\n"));
  });

  test("fe1-b: a picture that fails says so in its frame, which keeps its size", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await page.route("**/assets/home-create-*.webp", (route) => route.abort("failed"));
    try {
      await page.goto(`${server.origin}/docs/dm-guide#quick-start`);
      const figure = page.locator("figure").filter({ has: page.locator('img[src*="/assets/home-create-"]') });
      const failed = figure.getByText("This picture did not load. Reload the page to try again.", { exact: true });
      await failed.waitFor();
      assert.equal(await figure.getByText("Loading the picture…").count(), 0);
      // The broken image's own icon and alt text are cleared from sight, not from a screen reader, and its box still holds the page in place.
      const image = figure.locator("img");
      assert.equal(await image.evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { opacity: string } }).getComputedStyle(el).opacity), "0");
      assert.equal(await page.getByRole("img", { name: "The Home page's form for a new room: Room name, Your name and the suggested Player password." }).count(), 1);
      const size = (await image.boundingBox())!;
      assert.ok(size.height > 150, `the failed picture's box is ${size.height} px tall`);
      await shots.take(page, "fe1-b-phone-failed");
    } finally {
      await context.close();
    }
  });

  test("docs-b: on a phone the Docs page and the guide are as wide as the screen, and the arrow of the bar's last button ends where the line under the bar does", async () => {
    // Not a touch screen's page: there the browser widens the window to what sticks out, which hides it.
    for (const width of [390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage();
      try {
        for (const path of ["/docs", "/docs/dm-guide"]) {
          await page.goto(`${server.origin}${path}`);
          const home = page.getByRole("button", { name: "Home", exact: true });
          await home.waitFor();
          const over = await page.evaluate(() => (globalThis as unknown as Win).document.documentElement.scrollWidth - (globalThis as unknown as Win).innerWidth);
          assert.equal(over, 0, `${path} at ${width}: ${over} px wider than the screen`);
          const [arrow, bar] = [(await home.locator("svg path").first().boundingBox())!, (await page.locator('img[src="/icon.svg"]').first().locator("xpath=..").boundingBox())!];
          const off = arrow.x + arrow.width - (bar.x + bar.width);
          assert.ok(Math.abs(off) <= 1.5, `${path} at ${width}: Home's arrow ends ${off.toFixed(1)} px off the bar's end`);
        }
        await shots.take(page, `docs-b-${width}`);
      } finally {
        await context.close();
      }
    }
  });

  test("docs-a: Home links to the Docs page, which links the DM guide, and a reload of /docs stays", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const watch = new ConsoleWatch("docs-a");
    watch.attach(page);
    try {
      await page.goto(server.origin);
      const docs = page.getByRole("button", { name: "Docs", exact: true });
      await docs.waitFor();
      const box = await docs.boundingBox();
      assert.ok(box && box.height >= 44, `Docs button is ${box?.height} px tall`);
      await docs.click();
      await page.getByRole("heading", { name: "Docs", exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/docs");
      assert.equal(await page.title(), "RaccoonVTT · Docs");
      await shots.take(page, "docs-phone");

      // A hard reload and the trailing-slash form are answered with the app.
      for (const path of ["/docs", "/docs/"]) {
        const res = await page.goto(`${server.origin}${path}`);
        assert.equal(res?.status(), 200);
        await page.getByRole("heading", { name: "Docs", exact: true }).waitFor();
      }

      await page.getByRole("link", { name: /DM guide/ }).click();
      await page.locator("#contents").waitFor();
      assert.equal(new URL(page.url()).pathname, "/docs/dm-guide");
      await page.getByRole("button", { name: "All docs", exact: true }).click();
      await page.getByRole("heading", { name: "Docs", exact: true }).waitFor();
      await page.getByRole("button", { name: "Home", exact: true }).click();
      await page.getByRole("button", { name: "Join" }).waitFor();
      assert.equal(await page.evaluate(() => (globalThis as unknown as Win).document.documentElement.scrollWidth - (globalThis as unknown as Win).innerWidth), 0, "no sideways scroll");
      assert.deepEqual(watch.errors, []);
    } finally {
      await context.close();
    }
  });
});
