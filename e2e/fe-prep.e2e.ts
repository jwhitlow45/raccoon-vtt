import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { JournalPage } from "#shared/model.ts";
import { ConsoleWatch, openPage, OpSocket, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { focusedName, panelIn, PAST, PHONE, sweep, SWEEP, twice, WIDE } from "./helpers/panelSweep.ts";

/**
 * The panels a DM prepares from, Journal first (steps `fe11prep-`), on the
 * real server serving the production build. For each panel:
 *
 * - its list, its pages, its forms and its questions line up at 1440 x 900,
 *   390 x 844 and 320 x 568, at 100% and 130%, with every control 44 px or
 *   more
 * - the second tap of a double tap does nothing where one thing takes
 *   another's place
 * - focus stays with what it is on, or goes back to what opened a dialog
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and six, one
 * file after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 106;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-prep-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let context: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = { roomId: "", roomName: `E2E prep ${new Date().toISOString().slice(0, 19)}`, rumors: uuidv7(), map: uuidv7(), letter: uuidv7() };
const LONG = "What the ferryman of the old mill said at night";

const button = (at: Locator, name: string): Locator => at.getByRole("button", { name, exact: true });
const pageNow = (id: string): JournalPage | undefined => dmSocket.state!.journal[id];

/** A panel on a page opened anew at this size. */
async function reopenAt(panel: string, size: { width: number; height: number }, scale = 1): Promise<Locator> {
  await dm.setViewportSize({ width: size.width, height: size.height });
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  return panelIn(dm, panel);
}

/** Waits for the focus on the control with this name. */
async function focusIs(want: string | RegExp, when: string): Promise<void> {
  let last = "";
  await waitFor(`focus ${when}`, async () => {
    last = await focusedName(dm);
    return (typeof want === "string" ? last === want : want.test(last)) || null;
  }).catch(() => assert.fail(`focus ${when} is on ${JSON.stringify(last)}, not ${want}`));
}

/** Rows each as high as their own words, which the sweep of a list names. */
const ownHeights = (line: string): boolean => /: kind-height [\d.]+ px, /.test(line);
/** A choice over the whole line centers each word in its share, so with the last one picked no word starts at the edge. */
const sharedOut = (line: string): boolean => /\[radiogroup\] "[^"]+" words at [\d.]+ past its padding/.test(line);

describe("fe-prep: the panels a DM prepares from", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    context = await browser.newContext({ viewport: WIDE, reducedMotion: "reduce" });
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

  test("fe11prep-0. a room with three journal pages, two of them in a folder", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, "the DM link names the room");
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "journal.create", page: { id: run.rumors, title: "Rumors", access: "all", blocks: [{ id: "bridgeblock1", text: "The bridge is out." }, { id: "ferrymanblok", text: "The ferryman took the planks.", secret: true }] } });
    await ops.send({ t: "journal.create", page: { id: run.map, title: "Old map", folder: "Lore", access: "dm", blocks: [{ id: "fadedmapblok", text: "A faded map of the crypt." }] } });
    await ops.send({ t: "journal.create", page: { id: run.letter, title: LONG, folder: "Lore", access: "all", blocks: [] } });
    await waitFor("the pages", () => (pageNow(run.letter) ? true : null));
  });

  test("fe11prep-1. the journal's list, a page, its questions and its editor line up at every size", async () => {
    const lines: string[] = [];
    for (const { at, scale, ...size } of SWEEP) {
      const panel = await reopenAt("Journal", size, scale);
      const see = async (what: string, box: Locator) => {
        lines.push(...(await sweep(box, scale, `${at} ${what}`)).filter((line) => !ownHeights(line) && !sharedOut(line)));
        await shots.take(dm, `fe11prep-journal-${what}-${at}`);
      };
      await button(panel, "New page").waitFor();
      const folder = panel.getByRole("button", { name: /^Lore/ });
      if ((await folder.getAttribute("aria-expanded")) === "false") await folder.click();
      const list = button(panel, "New page").locator("xpath=ancestor::*[@data-column][last()]");
      await see("list", list);
      await panel.getByRole("button", { name: /^Rumors/ }).click();
      const page = panel.getByRole("article");
      await page.getByText("The bridge is out.").waitFor();
      await dm.waitForTimeout(PAST);
      await button(page, "Delete page…").click();
      await panel.getByRole("group", { name: "Delete Rumors?" }).waitFor();
      await see("page", page);
      await button(page, "Cancel").click();
      await button(page, "Edit").click();
      const editor = dm.getByRole("dialog", { name: "Edit Rumors" });
      await editor.getByLabel("Secret 2").waitFor();
      await see("editor", editor);
      await editor.getByLabel("Title").fill("Rumors at the ford");
      await editor.getByRole("radio", { name: "One player" }).click();
      await button(editor, "Add text").scrollIntoViewIfNeeded();
      await button(editor, "Cancel").click();
      await button(editor, "Discard").waitFor();
      await see("discard", editor);
      await dm.waitForTimeout(PAST);
      await button(editor, "Discard").click();
      await editor.waitFor({ state: "detached" });
    }
    assert.deepEqual(lines, []);
  });

  test("fe11prep-2. in the journal, the second tap of a double tap opens no editor, turns no secret back, moves and deletes nothing", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width} px`;
      const panel = await reopenAt("Journal", size);
      await twice(panel.getByRole("button", { name: /^Rumors/ }));
      const page = panel.getByRole("article");
      await page.waitFor();
      await dm.waitForTimeout(400);
      assert.equal(await dm.locator("dialog[open]").filter({ has: dm.getByLabel("Title") }).count(), 0, `${at}: a row's second tap opened the editor`);

      const revealed = () => pageNow(run.rumors)!.blocks[1]!.secret!.revealed;
      await twice(button(page, "Reveal"));
      await waitFor("the secret revealed", () => revealed() || null);
      await dm.waitForTimeout(500);
      assert.equal(revealed(), true, `${at}: two taps hid it again`);
      await dm.waitForTimeout(PAST);
      await twice(button(page, "Hide"));
      await waitFor("the secret hidden", () => !revealed() || null);
      await dm.waitForTimeout(500);
      assert.equal(revealed(), false, `${at}: two taps on Hide showed the secret to players`);

      await dm.waitForTimeout(PAST);
      await twice(button(page, "Delete page…"));
      await panel.getByRole("group", { name: "Delete Rumors?" }).waitFor();
      await dm.waitForTimeout(500);
      assert.ok(pageNow(run.rumors), `${at}: two taps deleted the page`);
      await button(page, "Cancel").click();
      await focusIs("Delete page…", "after Cancel");

      await button(page, "Edit").click();
      const editor = dm.getByRole("dialog", { name: "Edit Rumors" });
      const texts = () => editor.locator("textarea").evaluateAll((all) => all.map((t) => (t as unknown as { value: string }).value.split(" ")[1]));
      assert.deepEqual(await texts(), ["bridge", "ferryman"]);
      await twice(button(editor, "Move block 1 down"));
      await dm.waitForTimeout(500);
      assert.deepEqual(await texts(), ["ferryman", "bridge"], `${at}: two taps moved a block back, or another one`);
      await twice(button(editor, "Delete block 1"));
      await dm.waitForTimeout(300);
      assert.equal((await texts()).length, 2, `${at}: two taps deleted a block`);
      await dm.waitForTimeout(PAST);

      // Cancel and Keep editing stand on one spot, and so do Save and Discard.
      await twice(button(editor, "Cancel"));
      await button(editor, "Keep editing").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await button(editor, "Discard").count(), 1, `${at}: the question went with the second tap`);
      await dm.waitForTimeout(PAST);
      await twice(button(editor, "Keep editing"));
      await button(editor, "Save").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await button(editor, "Discard").count(), 0, `${at}: the second tap asked again`);
      await dm.waitForTimeout(PAST);
      await button(editor, "Cancel").click();
      await dm.waitForTimeout(PAST);
      await button(editor, "Discard").click();
      await editor.waitFor({ state: "detached" });
      await focusIs("Edit", "after the editor");
      assert.deepEqual(pageNow(run.rumors)!.blocks.map((b) => b.text.split(" ")[1]), ["bridge", "ferryman"]);
    }
  });

  test("fe11prep-3. in the journal's editor, keys on an arrow go with the block, and an arrow at the end of its way keeps the focus", async () => {
    const panel = await reopenAt("Journal", WIDE);
    await panel.getByRole("button", { name: /^Rumors/ }).click();
    await button(panel, "Edit").click();
    const editor = dm.getByRole("dialog", { name: "Edit Rumors" });
    await button(editor, "Move block 1 down").focus();
    await dm.keyboard.press("Enter");
    await focusIs("Move block 2 down", "after the way down");
    await dm.waitForTimeout(PAST);
    await dm.keyboard.press("Enter");
    await focusIs("Move block 2 down", "at the end of its way");
    // Two presses, the first of which asks, take a block away, and the next one's bin has the focus, then Add text.
    for (const after of ["Delete block 1", "Add text"]) {
      await button(editor, "Delete block 1").focus();
      await dm.waitForTimeout(PAST);
      await dm.keyboard.press("Enter");
      await dm.waitForTimeout(PAST);
      await dm.keyboard.press("Enter");
      await focusIs(after, "after a block is gone");
    }
    await dm.keyboard.press("Escape");
    await dm.waitForTimeout(PAST);
    await button(editor, "Discard").click();
    await editor.waitFor({ state: "detached" });
  });

  test("fe11prep-9. no console errors", () => {
    assert.deepEqual(dmConsole.errors, []);
  });
});
