import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { blockOf, customMonster } from "#shared/testutil.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { pressKeyFast } from "./helpers/pace.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { brokenWords } from "./helpers/words.ts";
import { ConsoleWatch, OpSocket, openPage, openSideTab, sideTabName, Shots, SocketWatch, startServer, waitFor, wholeInReach, type Server } from "./harness.ts";

/**
 * The Encounters panel's saved encounter editor at every size: a room
 * monster's line, its "This room" tag and its "CR 2 · 450 XP each", and
 * a room monster with a long name, stay inside the panel at 1440 x 900,
 * 390 x 844 and 320 x 568, at 100% and 130%, and line up, and so does
 * each monster it offers to add. Nothing in the panel runs sideways past
 * its edge (ENC-LINE-320: at 320 x 568 at 130% the line ran past the
 * sheet, cutting its CR and Remove), even with its text fields drawn
 * twice as wide, as a platform with a wider font draws them.
 *
 * And what a press on Add one says back (encfb-1 to encfb-7): the row
 * holds still under the finger while its card goes in above it, on a
 * phone at 100% and 130%, at 200%, on a list too short to scroll and under
 * a held Enter, its detail leads with the count, the press that fills the
 * encounter says so and moves focus to the limit's line, and Save reads
 * "Saved" until something changed.
 *
 * And the same encounter saved from this DM's second device while its
 * editor is open (encfb-8), and an encounter left unsaved for another tab
 * or by a phone sheet's X, which comes back as it was (encfb-9, on the page
 * encfb-8 leaves).
 *
 * And the new controls (enck-1 to enck-4): Place on the map and Save keep
 * their boxes while the solid look passes from one to the other, a double
 * tap on either presses it once, a line's Remove asks and the double tap on
 * it takes no other line, Delete encounter stands in the header's dots, and
 * the parts that fold remember it on this device and never change the width
 * of what stands over them.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus twenty-seven, one file
 * after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 27;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-encounters-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let context: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = {
  roomId: "",
  roomName: `E2E encounters ${new Date().toISOString().slice(0, 19)}`,
  keeper: uuidv7(),
  warden: uuidv7(),
  encounter: uuidv7(),
  horde: uuidv7(),
  bridge: uuidv7(),
};

const SIZES = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 568 },
];
const SCALES = [1, 1.3];

/**
 * A line for each element under `root` that reaches past its left or right
 * edge, and for a root that scrolls sideways: the overflow the alignment
 * check does not see, since it measures where things line up, not whether
 * they fit. A sign with no box round it hangs over its line's edge by the
 * room of its tap area, so that the sign itself stands on the edge
 * (globals.css [data-hang]), and may do so in a line but never leave the
 * panel's pane.
 */
async function sidewaysLines(root: Locator, screen: string): Promise<string[]> {
  const lines = await root.evaluate((el) => {
    type Box = { left: number; right: number; width: number; height: number };
    type El = { tagName: string; getBoundingClientRect(): Box; querySelectorAll(s: string): ArrayLike<El>; getAttribute(n: string): string | null; textContent: string | null; scrollWidth: number; clientWidth: number; checkVisibility(o: { visibilityProperty: boolean }): boolean; matches(s: string): boolean; closest(s: string): unknown };
    const node = el as unknown as El;
    const edge = node.getBoundingClientRect();
    const out: string[] = [];
    const scrolls = node.matches("[data-pane-body], [role=tabpanel]");
    if (scrolls && node.scrollWidth > node.clientWidth + 1) out.push(`the panel scrolls sideways: ${node.scrollWidth} px of content in ${node.clientWidth}`);
    for (const child of Array.from(node.querySelectorAll("*"))) {
      const box = child.getBoundingClientRect();
      if (box.width < 1 || box.height < 1 || !child.checkVisibility({ visibilityProperty: true })) continue;
      // 44 px round a 20 px sign.
      const hangs = !scrolls && child.closest("[data-hang]") !== null ? (box.height * 12) / 44 : 0;
      if (box.left < edge.left - 0.5 || box.right > edge.right + hangs + 0.5) {
        const words = (child.getAttribute("aria-label") ?? child.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
        out.push(`${child.tagName.toLowerCase()} "${words}" runs from ${Math.round(box.left)} to ${Math.round(box.right)}, past the panel's ${Math.round(edge.left)} to ${Math.round(edge.right)}`);
      }
    }
    return out;
  });
  return lines.map((line) => `${screen}: ${line}`);
}

/** The Encounters panel on this layout, and the root it scrolls in. */
async function openEncounters(page: Page): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if (await tabs.isVisible()) {
    await openSideTab(page, "Encounters");
    return page.getByRole("tabpanel", { name: sideTabName("Encounters") });
  }
  return openSheet(page, "Encounters");
}

/** A panel opened from a phone's list of panels, as its sheet. */
async function openSheet(page: Page, name: string): Promise<Locator> {
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
  return page.locator(`dialog[data-rvtt-sheet][aria-label="${name}"]`);
}

/** The Encounters panel with its saved encounter "Crypt" opened. */
async function openCrypt(page: Page): Promise<Locator> {
  const panel = await openEncounters(page);
  await panel.getByRole("button", { name: /^Crypt/ }).first().click();
  await page.getByRole("button", { name: "Remove Crypt Keeper" }).waitFor();
  return panel;
}

/** A saved encounter's line: the nearest box round its Remove that holds its CR too. */
function lineOf(page: Page, name: string): Locator {
  return page.getByRole("button", { name: `Remove ${name}` }).locator("xpath=ancestor::div[contains(., 'CR ')][1]");
}

/** Opens a part of the editor that folds, where it is shut. */
async function unfold(panel: Locator, title: string): Promise<void> {
  const head = panel.getByRole("button", { name: new RegExp(`^${title}`) });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
}

/** The room at a size and an interface size. */
async function openRoom(page: Page, size: { width: number; height: number }, scale: number): Promise<void> {
  await openPage(page, `${server.origin}/`);
  // Only once the room is gone: a sheet the new size closes steps the history back, which can undo the step to Home.
  await page.setViewportSize(size);
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
}

function addRow(panel: Locator, name: string): Locator {
  return panel.getByRole("button", { name: `Add one ${name}`, exact: true });
}

/** A new encounter with `query` in its search, once its row for `name` shows. */
async function newEncounter(page: Page, query: string, name: string): Promise<Locator> {
  const panel = await openEncounters(page);
  await panel.getByRole("button", { name: "New encounter", exact: true }).click();
  await panel.getByRole("searchbox", { name: "Search monsters to add" }).fill(query);
  await addRow(panel, name).waitFor();
  return panel;
}

/** The status a press on Add one speaks through, once it says `words`. */
async function hears(panel: Locator, words: string): Promise<void> {
  await panel.getByRole("status").filter({ hasText: words }).waitFor({ state: "attached" });
}

/** Waits until the editor's Save says there is nothing to save. */
async function savedNow(panel: Locator): Promise<void> {
  const button = panel.getByRole("button", { name: /^Saved/ });
  await button.waitFor();
  assert.equal(await button.getAttribute("aria-disabled"), "true", "nothing is left to save");
}

async function topOf(el: Locator, what: string): Promise<number> {
  const box = await el.boundingBox();
  assert.ok(box, `${what} is drawn`);
  return box.y;
}

/** Presses Add one Goblin Warrior twice at the very same point, as a finger does, and checks that both presses reached it and it never moved. */
async function pressTwice(page: Page, panel: Locator, press: (x: number, y: number) => Promise<void>, screen: string): Promise<void> {
  const row = addRow(panel, "Goblin Warrior");
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  assert.ok(box, `${screen}: the row is drawn`);
  for (const n of [1, 2]) {
    await press(box.x + box.width / 2, box.y + box.height / 2);
    await hears(panel, `Goblin Warrior added. ${n} in this encounter.`);
    await row.filter({ hasText: `×${n} · CR 1/4 · 50 XP` }).waitFor();
    const moved = (await topOf(row, `${screen}: the row`)) - box.y;
    assert.ok(Math.abs(moved) < 1, `${screen}: press ${n} moved the row ${moved} px`);
  }
  assert.equal(await panel.getByRole("button", { name: /^Add one / }).filter({ hasText: "×" }).count(), 1, `${screen}: no other monster was added`);
}

/** Runs a step on a touch phone signed in as the DM, which must log no error. */
async function onPhone(step: (page: Page) => Promise<void>): Promise<void> {
  const phoneConsole = new ConsoleWatch("dm phone");
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await context.storageState() });
  try {
    const page = await phone.newPage();
    phoneConsole.attach(page);
    await step(page);
    assert.deepEqual(phoneConsole.errors, []);
  } finally {
    await phone.close();
  }
}

/** What has focus: its words, its tag, and whether it shows whole inside the pane that scrolls it. */
function focusNow(page: Page): Promise<{ words: string; tag: string; inPane: boolean }> {
  return page.evaluate(() => {
    type El = { tagName: string; textContent: string | null; closest(s: string): El | null; getBoundingClientRect(): { top: number; bottom: number } };
    const at = (globalThis as unknown as { document: { activeElement: El | null } }).document.activeElement;
    const pane = at?.closest("[data-pane-body]")?.getBoundingClientRect();
    const box = at?.getBoundingClientRect();
    return { words: at?.textContent?.trim() ?? "", tag: at?.tagName ?? "", inPane: pane !== undefined && box !== undefined && box.top >= pane.top - 1 && box.bottom <= pane.bottom + 1 };
  });
}

describe("raccoon-vtt: the Encounters panel's lines at every size", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    dm = await context.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(context, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
    ops?.close();
    if (run.roomId && context) {
      try {
        const res = await context.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("enc46-1. a DM's room with two monsters of its own, the Crypt Keeper and one with a long name, saved in the encounter Crypt", async () => {
    await openPage(dm, `${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "monster.create", monster: { id: run.keeper, ...blockOf(customMonster(run.keeper, { name: "Crypt Keeper" })) } });
    await ops.send({ t: "monster.create", monster: { id: run.warden, ...blockOf(customMonster(run.warden, { name: "Warden of the Drowned Ossuary Gate" })) } });
    await ops.send({ t: "savedEncounter.create", encounter: { id: run.encounter, name: "Crypt", monsters: [{ monsterId: run.keeper, count: 1 }, { monsterId: run.warden, count: 2 }] } });
    await ops.send({ t: "savedEncounter.create", encounter: { id: run.horde, name: "Horde", monsters: [{ srdId: "goblin-warrior", count: 49 }] } });
    await waitFor("the saved encounters", () => (dmSocket.state?.savedEncounters[run.encounter] && dmSocket.state.savedEncounters[run.horde]) || null);
  });

  test("enc46-2. each line, its tag and its CR and XP stay inside the panel and line up, at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%", async () => {
    const lines: string[] = [];
    for (const size of SIZES) {
      for (const scale of SCALES) {
        const screen = `${size.width}x${size.height}-${Math.round(scale * 100)}`;
        await dm.setViewportSize(size);
        await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await openPage(dm, `${server.origin}/r/${run.roomId}`);
        await dm.getByRole("status", { name: "Connected" }).first().waitFor();
        const panel = await openCrypt(dm);
        // The sheet's body scrolls, so its own box is the edge, and in the side panel the tab panel's.
        const body = (await panel.locator("[data-pane-body]").count()) > 0 ? panel.locator("[data-pane-body]").first() : panel;
        lines.push(...(await sidewaysLines(body, screen)));
        // Each monster it offers to add keeps its name, tag and CR inside its row, which a row cut by its sheet's edge alone would not show.
        for (const row of await panel.getByRole("button", { name: /^Add one / }).all()) lines.push(...(await sidewaysLines(row, `${screen} ${await row.getAttribute("aria-label")}`)));
        for (const name of ["Crypt Keeper", "Warden of the Drowned Ossuary Gate"]) {
          const line = lineOf(dm, name);
          await line.scrollIntoViewIfNeeded();
          lines.push(...(await sidewaysLines(line, `${screen} ${name}'s line`)));
          lines.push(...alignmentLines(await measureAlignment(line), `${screen} ${name}'s line`));
        }
        await shots.take(dm, `enc46-crypt-${screen}`);
      }
    }
    assert.deepEqual(lines, [], "the encounter's lines");
  });

  test("enc46-2c. a monster of one long word stays whole in its line at 440 x 932 at 130%, its number and Remove under it where they left it too little beside them (LPL-B4)", async () => {
    const [monster, encounter] = [uuidv7(), uuidv7()];
    await ops.send({ t: "monster.create", monster: { id: monster, ...blockOf(customMonster(monster, { name: "Doppelganger" })) } });
    await ops.send({ t: "savedEncounter.create", encounter: { id: encounter, name: "Two faces", monsters: [{ monsterId: monster, count: 2 }] } });
    try {
      await openRoom(dm, { width: 440, height: 932 }, 1.3);
      const panel = await openEncounters(dm);
      await panel.getByRole("button", { name: /^Two faces/ }).first().click();
      const line = lineOf(dm, "Doppelganger");
      await line.waitFor();
      assert.deepEqual(await brokenWords(line.getByText("Doppelganger", { exact: true }).first()), []);
      await shots.take(dm, "enc46-long-word-440x932-130");
    } finally {
      await ops.send({ t: "savedEncounter.delete", encounterId: encounter });
      await ops.send({ t: "monster.delete", monsterId: monster });
    }
  });

  /*
   * A field's own width is 20 characters of its font, and Chrome on Linux draws it about a third wider than on macOS: there the
   * name field's width alone held the editor past the sheet at 320 x 568 at 130%, which macOS never showed. Drawn at 40 characters
   * here, a field must still widen nothing, so the panel fits whatever font a platform gives its fields.
   */
  test("enc46-2b. at 320 x 568 at 130%, the editor's text fields drawn twice as wide, as a platform's wider font draws them, widen nothing past the panel", async () => {
    await dm.setViewportSize({ width: 320, height: 568 });
    await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
    await openPage(dm, `${server.origin}/r/${run.roomId}`);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    const panel = await openCrypt(dm);
    const fields = panel.locator('input[type="text"], input[type="search"]');
    assert.ok((await fields.count()) >= 2, "the name and search fields are there");
    await fields.evaluateAll((els) => els.forEach((el) => (el as unknown as { setAttribute(n: string, v: string): void }).setAttribute("size", "40")));
    const body = panel.locator("[data-pane-body]").first();
    const lines = await sidewaysLines(body, "320x568-130 with 40-character fields");
    await shots.take(dm, "enc46-wide-fields-320x568-130");
    assert.deepEqual(lines, [], "the editor with wide fields");
  });

  test("DSTOCK-E. Edit the party moves focus to its first stepper, and Use the room's characters gives it back to Edit the party (STOCK-O-01)", async () => {
    await dm.setViewportSize({ width: 1440, height: 900 });
    await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await openPage(dm, `${server.origin}/r/${run.roomId}`);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    const panel = await openCrypt(dm);
    const focused = () => dm.evaluate(() => {
      type El = { getAttribute(name: string): string | null; textContent: string | null };
      const at = (globalThis as unknown as { document: { activeElement: El | null } }).document.activeElement;
      return at?.getAttribute("aria-label") ?? at?.textContent?.trim() ?? "";
    });
    await unfold(panel, "Party");
    await panel.getByRole("button", { name: "Edit the party", exact: true }).click();
    await waitFor("focus on the party's first stepper", async () => ((await focused()).startsWith("Characters") ? true : null));
    await pressSettled();
    await panel.getByRole("button", { name: "Use the room's characters", exact: true }).click();
    await waitFor("focus back on Edit the party", async () => ((await focused()) === "Edit the party" ? true : null));
  });

  test("encfb-1. two taps at one point on a 390 x 844 phone both add a Goblin Warrior, whose row holds still, and the tap that adds the 50th creature opens no keyboard", async () => {
    await onPhone(async (page) => {
      await openRoom(page, { width: 390, height: 844 }, 1);
      const tap = (x: number, y: number) => page.touchscreen.tap(x, y);
      const panel = await newEncounter(page, "goblin", "Goblin Warrior");
      await pressTwice(page, panel, tap, "390x844-100");
      await shots.take(page, "encfb-phone-two-taps");

      await openRoom(page, { width: 390, height: 844 }, 1);
      const full = await openEncounters(page);
      await full.getByRole("button", { name: /^Horde/ }).click();
      await full.getByRole("searchbox", { name: "Search monsters to add" }).fill("goblin");
      const row = addRow(full, "Goblin Warrior");
      await row.waitFor();
      // The search field let go of the keyboard, as a finger that scrolls the list does.
      await full.getByRole("searchbox", { name: "Search monsters to add" }).blur();
      await row.scrollIntoViewIfNeeded();
      const box = await row.boundingBox();
      assert.ok(box, "the row is drawn");
      await pressSettled(); // The row came up beside the encounter just tapped.
      await tap(box.x + box.width / 2, box.y + box.height / 2);
      await hears(full, "Goblin Warrior added. 50 in this encounter. The encounter is full.");
      assert.ok(await row.isDisabled(), "a full encounter takes no more");
      const at = await focusNow(page);
      assert.ok(!["INPUT", "TEXTAREA", "SELECT"].includes(at.tag), `focus is in a field: ${JSON.stringify(at)}`);
    });
  });

  test("encfb-2. two clicks at one point hold the row still at 1440 x 900 at 200%, and in a side panel too tall for its list to scroll, until another search takes the room it needed back", async () => {
    const click = (x: number, y: number) => dm.mouse.click(x, y);
    await openRoom(dm, { width: 1440, height: 900 }, 2);
    await pressTwice(dm, await newEncounter(dm, "goblin", "Goblin Warrior"), click, "1440x900-200");
    await shots.take(dm, "encfb-1440x900-200");

    await openRoom(dm, { width: 1440, height: 1700 }, 1);
    const panel = await newEncounter(dm, "goblin warrior", "Goblin Warrior");
    const foot = () => panel.locator("[data-encounter-foot]").evaluate((el) => (el as unknown as { offsetHeight: number }).offsetHeight);
    assert.equal(await foot(), 0, "no room kept before a press");
    await pressTwice(dm, panel, click, "1440x1700-100");
    assert.ok((await foot()) > 0, "the list was too short to scroll, so the editor's foot made room");
    await shots.take(dm, "encfb-short-list");
    await panel.getByRole("searchbox", { name: "Search monsters to add" }).fill("goblin");
    await waitFor("the room at the foot gone", async () => ((await foot()) === 0 ? true : null));
  });

  test("encfb-3. at 320 x 568 at 130% a monster with a long name still shows how many of it the encounter holds, and each row lines up", async () => {
    await openRoom(dm, { width: 320, height: 568 }, 1.3);
    const panel = await openCrypt(dm);
    const lines: string[] = [];
    for (const [name, count] of [["Warden of the Drowned Ossuary Gate", "×2"], ["Crypt Keeper", "×1"]] as const) {
      const row = addRow(panel, name);
      await row.scrollIntoViewIfNeeded();
      const seen = await row.evaluate((el, words) => {
        type Box = { left: number; right: number };
        type Text = { textContent: string | null; firstChild: unknown; scrollWidth: number; clientWidth: number; getBoundingClientRect(): Box };
        const page = globalThis as unknown as { document: { createRange(): { setStart(n: unknown, at: number): void; setEnd(n: unknown, at: number): void; getBoundingClientRect(): Box } } };
        const detail = Array.from((el as unknown as { querySelectorAll(s: string): ArrayLike<Text> }).querySelectorAll("span")).filter((s) => s.textContent?.startsWith(words)).at(-1);
        if (!detail) return null;
        const range = page.document.createRange();
        range.setStart(detail.firstChild, 0);
        range.setEnd(detail.firstChild, words.length);
        return { count: range.getBoundingClientRect().right, edge: detail.getBoundingClientRect().right, cut: detail.scrollWidth > detail.clientWidth };
      }, count);
      assert.ok(seen, `${name}: its detail leads with ${count}`);
      // Cut short, the line ends in an ellipsis, about the width of its 13 px letters at 130%.
      assert.ok(seen.count + (seen.cut ? 17 : 0) <= seen.edge, `${name}: the count is cut: ${JSON.stringify(seen)}`);
      lines.push(...alignmentLines(await measureAlignment(row), `320x568-130 Add one ${name}`));
    }
    await shots.take(dm, "encfb-count-320x568-130");
    assert.deepEqual(lines, []);
  });

  test("encfb-4. Enter on a row far down the results adds the 50th creature, says the encounter is full, and moves focus to the limit's line, scrolled into view", async () => {
    await openRoom(dm, { width: 390, height: 844 }, 1);
    const panel = await openEncounters(dm);
    await panel.getByRole("button", { name: /^Horde/ }).click();
    await panel.getByRole("searchbox", { name: "Search monsters to add" }).fill("a");
    const rows = panel.getByRole("button", { name: /^Add one / });
    await waitFor("thirty results", async () => ((await rows.count()) === 30 ? true : null));
    const last = rows.nth(29);
    const name = ((await last.getAttribute("aria-label")) ?? "").replace("Add one ", "");
    await last.focus();
    await dm.keyboard.press("Enter");
    await hears(panel, `${name} added. 1 in this encounter. The encounter is full.`);
    await waitFor("focus on the limit's line", async () => ((await focusNow(dm)).words === "An encounter holds at most 50 creatures." ? true : null));
    assert.ok((await focusNow(dm)).inPane, "the line shows in the pane");
    await shots.take(dm, "encfb-full");
  });

  test("encfb-5. a new encounter saves with Save and reads Saved, and an edit offers Save again until it is saved", async () => {
    await openRoom(dm, { width: 1440, height: 900 }, 1);
    const panel = await newEncounter(dm, "wolf", "Wolf");
    const save = (name: string) => panel.getByRole("button", { name, exact: true });
    await panel.getByLabel("Encounter name").fill("Night watch");
    await save("Save").click();
    await savedNow(panel);
    await panel.getByRole("searchbox", { name: "Search monsters to add" }).fill("wolf");
    await addRow(panel, "Wolf").click();
    await save("Save").click();
    await savedNow(panel);
    await waitFor("the wolf saved", () => Object.values(dmSocket.state?.savedEncounters ?? {}).some((e) => e.name === "Night watch" && e.monsters.length === 1) || null);
  });

  test("encfb-6. on a 390 x 844 phone at 130% two taps at one point both add a Goblin Warrior, whose row holds still", async () => {
    await onPhone(async (page) => {
      await openRoom(page, { width: 390, height: 844 }, 1.3);
      await pressTwice(page, await newEncounter(page, "goblin", "Goblin Warrior"), (x, y) => page.touchscreen.tap(x, y), "390x844-130");
      await shots.take(page, "encfb-phone-130");
    });
  });

  test("encfb-7. a held Enter on a row adds one, each press after it one more with the row standing still, up to 50 creatures, and leaves focus on the limit's line", async () => {
    await openRoom(dm, { width: 1440, height: 900 }, 1);
    const panel = await newEncounter(dm, "goblin", "Goblin Warrior");
    const row = addRow(panel, "Goblin Warrior");
    await row.focus();
    const start = await topOf(row, "the row");
    const added = async (n: number) => {
      await hears(panel, `Goblin Warrior added. ${n} in this encounter.`);
      const moved = (await topOf(row, "the row")) - start;
      assert.ok(Math.abs(moved) < 1, `press ${n} moved the row ${moved} px`);
    };
    try {
      // A second down with no up between is the key's own repeat, and a held Enter is one press (client/lib/heldKey.ts).
      for (let n = 1; n <= 6; n++) await dm.keyboard.down("Enter");
    } finally {
      await dm.keyboard.up("Enter");
    }
    await added(1);
    for (let n = 2; n <= 6; n++) {
      await dm.keyboard.press("Enter");
      await added(n);
    }
    for (let n = 7; n <= 55; n++) await pressKeyFast(dm, "Enter");
    await hears(panel, "Goblin Warrior added. 50 in this encounter. The encounter is full.");
    await row.filter({ hasText: "×50 · CR 1/4 · 50 XP" }).waitFor();
    const at = await focusNow(dm);
    assert.deepEqual([at.words, at.inPane], ["An encounter holds at most 50 creatures.", true]);
  });

  test("encfb-8. an encounter saved on a second device while its editor is open: untouched it shows the new list and stays on Saved, a rename keeps that list, and a list changed on both names the ogre before the save takes it out and after", async () => {
    const goblins = { srdId: "goblin-warrior", count: 2 };
    const wolf = { srdId: "wolf", count: 1 };
    const ogre = { srdId: "ogre", count: 1 };
    const second = (monsters: object[]) => ops.send({ t: "savedEncounter.update", encounterId: run.bridge, patch: { monsters } });
    const saved = () => dmSocket.state?.savedEncounters[run.bridge];
    await ops.send({ t: "savedEncounter.create", encounter: { id: run.bridge, name: "Bridge", monsters: [goblins] } });
    await openRoom(dm, { width: 1440, height: 900 }, 1);
    const panel = await openEncounters(dm);
    await panel.getByRole("button", { name: /^Bridge/ }).first().click();
    const button = (name: string) => panel.getByRole("button", { name, exact: true });
    // Once in the notice and once in the region a screen reader hears.
    const tells = (words: string) => waitFor(`"${words}" shown and spoken`, async () => ((await panel.getByText(words).count()) === 2 && (await panel.getByText(words).first().isVisible()) && (await panel.getByRole("status").filter({ hasText: words }).count()) === 1) || null);
    await savedNow(panel);

    await second([goblins, wolf]);
    await button("Remove Wolf").waitFor();
    await savedNow(panel);
    assert.equal(await panel.getByText("This encounter has changed.").count(), 0);

    await panel.getByLabel("Encounter name").fill("Bridge at dusk");
    await second([goblins, wolf, ogre]);
    await button("Remove Ogre").waitFor();
    await tells("This encounter has changed. Saving keeps those changes and adds yours.");
    await button("Save").click();
    await waitFor("the name saved over the second device's list", () => (saved()?.name === "Bridge at dusk" && saved()?.monsters.length === 3) || null);
    await savedNow(panel);

    await button("Remove Ogre").click();
    await pressSettled();
    await button("Remove Ogre?").click();
    await second([goblins, ogre]);
    await tells("This encounter has changed. Saved but not in your list: Ogre ×1. Saving replaces that with yours.");
    await button("Remove Wolf").waitFor();
    await shots.take(dm, "encfb-changed-elsewhere");
    await button("Save").click();
    await tells("This encounter has changed. No longer in it: Ogre ×1.");
    await savedNow(panel);
    await waitFor("this list saved", () => saved()?.monsters.map((m) => ("srdId" in m ? m.srdId : "")).join() === "goblin-warrior,wolf" || null);
  });

  test("encfb-9. an unsaved encounter comes back as it was left after another tab at 1440 x 900, as the window narrows to 390 x 844 and after the sheet's X there, Back still asks, and Leave room asks too, with both its buttons in view at five sizes", async () => {
    // On the page the step before left: this file's loads already come near the 20 snapshots a minute the server gives one session.
    const back = dm.getByRole("button", { name: "Back to Encounters", exact: true });
    const discard = dm.getByRole("button", { name: "Discard changes?", exact: true });
    await openEncounters(dm);
    await back.click();
    const panel = await newEncounter(dm, "wolf", "Wolf");
    await panel.getByLabel("Encounter name").fill("Ford");
    await addRow(panel, "Wolf").click();
    await unfold(panel, "Placement");
    await panel.getByRole("switch", { name: "Hidden from players" }).click();
    const asLeft = async (root: Locator) => {
      await root.getByRole("button", { name: "Remove Wolf" }).waitFor();
      assert.equal(await root.getByLabel("Encounter name").inputValue(), "Ford");
      assert.equal(await root.getByRole("button", { name: "Save", exact: true }).getAttribute("aria-disabled"), null, "there is something to save");
      await unfold(root, "Placement");
      assert.equal(await root.getByRole("switch", { name: "Hidden from players" }).getAttribute("aria-checked"), "true", "monsters chosen hidden would go down in the open");
    };

    await openSideTab(dm, "Characters");
    await panel.waitFor({ state: "detached" });
    await openSideTab(dm, "Encounters");
    await asLeft(panel);

    await openSideTab(dm, "Menu");
    const menu = dm.getByRole("navigation", { name: "Room menu" });
    const leave = menu.getByRole("button", { name: /^Leave room/ });
    const asks = menu.getByRole("group", { name: /^Your encounter has changes/ });
    const words = asks.getByText("Your encounter has changes you haven't saved. Leave anyway? You lose the changes.", { exact: true });
    const inRoom = new URL(dm.url()).pathname;
    const focused = () => asks.evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === el);
    // A double tap, whose second tap finds the row again or whatever the question brought under the finger.
    const askedTwice = async (at: string) => {
      // Scrolled into view and standing still, as the sheet has just come up.
      await leave.click({ trial: true });
      const box = (await leave.boundingBox())!;
      const tap = [box.x + box.width / 2, box.y + box.height / 2] as const;
      await dm.mouse.dblclick(...tap);
      await words.waitFor();
      await pressSettled();
      assert.deepEqual([new URL(dm.url()).pathname, await words.count()], [inRoom, 1], `${at}: after a double tap on Leave room`);
      for (const label of ["Leave anyway", "Stay"]) await waitFor(`${at}: ${label} in view as the question opens`, async () => (await wholeInReach(asks.getByRole("button", { name: label, exact: true }))) || null);
      assert.ok(await words.evaluate((el) => el.contains(el.ownerDocument.elementFromPoint(el.getBoundingClientRect().left + 4, el.getBoundingClientRect().top + 4))), `${at}: the question's first line is out of view`);
      assert.ok(await leave.evaluate((el, [x, y]) => el.contains(el.ownerDocument.elementFromPoint(x, y)), tap), `${at}: something else came under the finger`);
      await asks.getByRole("button", { name: "Stay", exact: true }).focus();
      await leave.click();
      await waitFor(`${at}: focus back on the question`, async () => (await focused()) || null);
      assert.equal(new URL(dm.url()).pathname, inRoom, `${at}: a press on the row again left the room`);
      await shots.take(dm, `encfb-leave-room-asks-${at}`);
      // The second tap of a double tap on Stay opens none of the rows that come down to where it stood.
      const stay = (await asks.getByRole("button", { name: "Stay", exact: true }).boundingBox())!;
      await dm.mouse.dblclick(stay.x + stay.width / 2, stay.y + stay.height / 2);
      await asks.waitFor({ state: "detached" });
      await pressSettled();
      await leave.waitFor();
    };
    await askedTwice("1440");
    await dm.setViewportSize({ width: 1366, height: 657 });
    await askedTwice("1366");

    await dm.setViewportSize({ width: 390, height: 844 });
    await dm.locator('dialog[data-rvtt-sheet][aria-label="Menu"]').waitFor();
    await askedTwice("390");
    await dm.setViewportSize({ width: 320, height: 568 });
    await askedTwice("320");
    await dm.setViewportSize({ width: 844, height: 390 });
    await askedTwice("844");
    await dm.setViewportSize({ width: 1440, height: 900 });
    await openSideTab(dm, "Encounters");

    await dm.setViewportSize({ width: 390, height: 844 });
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Encounters"]');
    const shutAndOpen = async () => {
      await sheet.getByRole("button", { name: "Close Encounters", exact: true }).click();
      await sheet.waitFor({ state: "detached" });
      await openEncounters(dm);
    };
    await asLeft(sheet);
    await shutAndOpen();
    await asLeft(sheet);
    await shots.take(dm, "encfb-back-after-x");
    await back.click();
    await pressSettled();
    await discard.click();
    const horde = sheet.getByRole("button", { name: /^Horde/ });
    await horde.waitFor();
    await shutAndOpen();
    await horde.click();
    await sheet.getByLabel("Encounter name").fill("Horde at dawn");
    await shutAndOpen();
    await sheet.getByRole("button", { name: "Save", exact: true }).waitFor();
    assert.equal(await sheet.getByLabel("Encounter name").inputValue(), "Horde at dawn");
    await back.click();
    await pressSettled();
    await discard.click();
    await horde.waitFor();
    assert.equal(dmSocket.state?.savedEncounters[run.horde]?.name, "Horde", "nothing was saved by leaving");
  });

  test("encfb-10. on a phone, New character with a name typed and the Menu opened over it: Leave room asks, Stay stays, and the name is there on the way back", async () => {
    await dm.setViewportSize({ width: 390, height: 844 });
    // The step before leaves the Encounters sheet up.
    await dm.locator('dialog[data-rvtt-sheet][aria-label="Encounters"]').getByRole("button", { name: "Close Encounters", exact: true }).click();
    const characters = await openSheet(dm, "Characters");
    await characters.getByRole("button", { name: "New character", exact: true }).click();
    const name = characters.getByRole("textbox", { name: "Name", exact: true }).first();
    await name.fill("Wren");
    await characters.getByRole("button", { name: "Close Characters", exact: true }).click();
    await characters.waitFor({ state: "detached" });
    const menu = await openSheet(dm, "Menu");
    const inRoom = new URL(dm.url()).pathname;
    await menu.getByRole("button", { name: /^Leave room/ }).click();
    const asks = menu.getByRole("group", { name: /Leave anyway\?/ });
    await asks.getByText("You still have to create or cancel your new character. Leave anyway? You lose what you typed or picked.", { exact: true }).waitFor();
    await pressSettled();
    await shots.take(dm, "encfb-leave-room-asks-new-character");
    await asks.getByRole("button", { name: "Stay", exact: true }).click();
    await asks.waitFor({ state: "detached" });
    assert.equal(new URL(dm.url()).pathname, inRoom);
    await menu.getByRole("button", { name: "Close Menu", exact: true }).click();
    await menu.waitFor({ state: "detached" });
    await openSheet(dm, "Characters");
    assert.equal(await name.inputValue(), "Wren");
    await characters.getByRole("button", { name: "Cancel", exact: true }).click();
    await pressSettled();
    await characters.getByRole("button", { name: "Discard changes?", exact: true }).first().click();
    await name.waitFor({ state: "detached" });
    await characters.getByRole("button", { name: "Close Characters", exact: true }).click();
    await characters.waitFor({ state: "detached" });
  });


  test("enck-1. Place on the map and Save keep their boxes while a new encounter is named, saved and changed, and one of them at most stands solid, at every size", async () => {
    for (const scale of SCALES) {
      // At 100% on the page the last step leaves: the server gives a session 20 snapshots a minute, and this file's loads come near it.
      if (scale !== 1) await openRoom(dm, SIZES[0]!, scale);
      for (const size of SIZES) {
        const screen = `${size.width}x${size.height}-${Math.round(scale * 100)}`;
        await dm.setViewportSize(size);
        // The panel stays open as the window narrows, as a sheet, and widens again.
        const wide = size === SIZES[0];
        const panel = wide ? dm.getByRole("tabpanel", { name: sideTabName("Encounters") }) : dm.locator('dialog[data-rvtt-sheet][aria-label="Encounters"]');
        if (wide) {
          // The window has just widened, and which way opens the panel depends on the side panel standing there.
          await dm.getByRole("tablist", { name: "Panels" }).waitFor();
          await openEncounters(dm);
        }
        await panel.waitFor();
        await panel.getByRole("button", { name: "New encounter", exact: true }).click();
        const place = panel.getByRole("button", { name: "Place on the map", exact: true });
        const save = panel.getByRole("button", { name: /^Saved?$/ });
        /** Where the two stand and which is solid, the page scrolled to its end, where they are whole on every size. */
        const foot = async () => {
          await save.scrollIntoViewIfNeeded();
          const [p, s] = [await place.boundingBox(), await save.boundingBox()];
          assert.ok(p && s, `${screen}: both are drawn`);
          const solid = await Promise.all([place, save].map((b) => b.evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { backgroundColor: string } }).getComputedStyle(el).backgroundColor)));
          return { across: [p.x, p.width, s.x, s.width], down: s.y - p.y, height: [p.height, s.height], solid: solid.map((c) => c !== off).join() };
        };
        let off = "";
        const empty = await foot();
        off = await save.evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { backgroundColor: string } }).getComputedStyle(el).backgroundColor);
        assert.equal((await foot()).solid, "false,false", `${screen}: nothing to do yet`);
        const same = async (what: string, solid: string) => {
          const now = await foot();
          assert.deepEqual({ ...now, solid: "" }, { ...empty, solid: "" }, `${screen}: the two moved, ${what}`);
          assert.equal(now.solid, solid, `${screen}: which is solid, ${what}`);
        };
        await panel.getByRole("button", { name: "Add one Crypt Keeper", exact: true }).click();
        await panel.getByText("Name it to save it.").first().waitFor();
        await panel.getByLabel("Encounter name").fill(`Watch ${screen}`);
        await save.and(panel.getByRole("button", { name: "Save", exact: true })).waitFor();
        await same("with changes to save", "false,true");
        await save.click();
        await savedNow(panel);
        await same("saved", "true,false");
        await panel.getByRole("button", { name: "How many Crypt Keeper plus 1", exact: true }).click();
        await same("changed again", "false,true");
        await save.click();
        await savedNow(panel);
        await dm.getByRole("button", { name: "Back to Encounters", exact: true }).click();
      }
    }
  });

  test("enck-2. on a phone a double tap on Save saves one encounter, on a line's Remove it only asks, and the double tap that answers takes no second line", async () => {
    await onPhone(async (page) => {
      await openRoom(page, { width: 390, height: 844 }, 1);
      const panel = await newEncounter(page, "goblin", "Goblin Warrior");
      const button = (name: string) => panel.getByRole("button", { name, exact: true });
      const twice = async (control: Locator) => {
        await control.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        const box = await control.boundingBox();
        assert.ok(box, "the control is drawn");
        const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
        await page.touchscreen.tap(...at);
        await page.waitForTimeout(200);
        await page.touchscreen.tap(...at);
        await page.waitForTimeout(800);
      };
      await addRow(panel, "Goblin Warrior").tap();
      await panel.getByRole("searchbox", { name: "Search monsters to add" }).fill("wolf");
      await addRow(panel, "Wolf").tap();
      await panel.getByRole("searchbox", { name: "Search monsters to add" }).fill("ogre");
      await addRow(panel, "Ogre").tap();
      await panel.getByLabel("Encounter name").fill("Double");
      await panel.getByLabel("Encounter name").blur();
      await twice(button("Save"));
      await savedNow(panel);
      const saved = () => Object.values(dmSocket.state?.savedEncounters ?? {}).filter((e) => e.name === "Double");
      assert.equal(saved().length, 1, "saved once");

      const names = async () => (await panel.getByRole("button", { name: /^Remove / }).evaluateAll((els) => els.map((el) => (el as unknown as { getAttribute(n: string): string }).getAttribute("aria-label")))).join();
      const all = await names();
      const first = all.split(",")[0]!;
      await twice(button(first));
      assert.equal(await names(), all.replace(first, `${first}?`), "it asks, and nothing went");
      await twice(button(`${first}?`));
      assert.equal(await names(), all.split(",").slice(1).join(), "one line went, and the next one asks nothing");
      await twice(button("Save"));
      await savedNow(panel);
      assert.equal(saved().length, 1);
      assert.equal(saved()[0]!.monsters.length, 2);
    });
  });

  test("enck-3. the parts that fold start shut and say what they hold, stay as this device left them, and opening them changes the width of nothing over them", async () => {
    // The app's own browser hides scrollbars, and this is about the room one takes.
    const bars = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1", ignoreDefaultArgs: ["--hide-scrollbars"] });
    try {
      const desk = await bars.newContext({ viewport: { width: 1440, height: 760 }, storageState: { ...(await context.storageState()), origins: [] } });
      const page = await desk.newPage();
      await openPage(page, `${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      const panel = await openEncounters(page);
      await panel.getByRole("button", { name: "New encounter", exact: true }).click();
      const field = panel.getByLabel("Encounter name");
      const heads = panel.locator("button[aria-expanded]").filter({ hasText: /^(Placement|Party|XP budget)/ });
      const open = () => heads.evaluateAll((els) => els.map((el) => (el as unknown as { getAttribute(n: string): string }).getAttribute("aria-expanded")).join());
      assert.equal(await open(), "false,false,false");
      assert.match((await heads.nth(0).innerText()).replace(/\s+/g, " "), /^Placement Shown/);
      const scrolls = () => page.locator("[data-pane-body]").first().evaluate((el) => (el as unknown as { scrollHeight: number; clientHeight: number }).scrollHeight > (el as unknown as { clientHeight: number }).clientHeight);
      const before = await field.boundingBox();
      assert.equal(await scrolls(), false, "the page fits with all three shut");
      for (const i of [0, 1, 2]) await heads.nth(i).click();
      assert.equal(await open(), "true,true,true");
      assert.equal(await scrolls(), true, "the page scrolls with all three open");
      await field.scrollIntoViewIfNeeded();
      const after = await field.boundingBox();
      assert.deepEqual([after?.x, after?.width], [before?.x, before?.width], "the scrollbar took its room from the page");
      // Where a scrollbar lies over the page, as on a Mac, the widths prove nothing, so the rule itself is read too.
      const gutter = await page.locator("[data-pane-body]").first().evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { scrollbarGutter: string } }).getComputedStyle(el).scrollbarGutter);
      assert.equal(gutter, "stable", "the page keeps room for its scrollbar");
      await heads.nth(1).click();
      await openPage(page, `${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await openEncounters(page);
      await panel.getByRole("button", { name: "New encounter", exact: true }).click();
      assert.equal(await open(), "true,false,true", "as this device left them");
    } finally {
      await bars.close();
    }
  });

  test("enck-4. Delete encounter stands in the header's dots, for a saved encounter alone, asks first, and leaves the list with the focus on New encounter", async () => {
    await openRoom(dm, { width: 1440, height: 900 }, 1);
    const panel = await openEncounters(dm);
    const dots = dm.getByRole("button", { name: "More for this encounter", exact: true });
    await panel.getByRole("button", { name: "New encounter", exact: true }).click();
    await panel.getByLabel("Encounter name").waitFor();
    assert.equal(await dots.count(), 0, "nothing to delete yet");
    await dm.getByRole("button", { name: "Back to Encounters", exact: true }).click();
    await panel.getByRole("button", { name: /^Double/ }).click();
    await dots.click();
    await dm.getByRole("menuitem", { name: "Delete encounter", exact: true }).click();
    await shots.take(dm, "enck-4-delete-asks");
    const held = () => Object.values(dmSocket.state?.savedEncounters ?? {}).some((e) => e.name === "Double");
    assert.ok(held(), "the first press only asks");
    await pressSettled();
    await dm.getByRole("menuitem", { name: /^Delete encounter\?/ }).click();
    await waitFor("the encounter deleted", () => !held() || null);
    await waitFor("focus on New encounter", async () => ((await focusNow(dm)).words === "New encounter" ? true : null));
  });

  test("enc46-3. no console errors", () => {
    assert.deepEqual(dmConsole.errors, []);
  });
});
