import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { Scene } from "#shared/model.ts";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, openPage, openSceneMenu, openSideTab, OpSocket, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";

/**
 * The Scenes panel's list and the pages under it (steps `fe10scenes-`), on
 * the real server serving the production build:
 *
 * - 1: the list with a folder, the question before a move, Reorder, the
 *   folder's rename and a scene's menu line up at 1440 x 900, 390 x 844 and
 *   320 x 568, at 100% and 130%, with every control 44 px or more, and a
 *   move of the players changes no row's height.
 * - 2: the second tap of a double tap never answers the question it opened,
 *   never moves the players twice, and never moves a second scene.
 * - 3: focus comes back to what opened a dialog or a form, and an arrow that
 *   can go no further keeps it.
 * - 4: Delete at the end of the settings asks under itself, and its second
 *   tap deletes nothing.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and three, one
 * file after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 103;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-scenes-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SIZES = [WIDE, PHONE, { width: 320, height: 568 }];
/** The longest a double tap's second tap is told apart (client/lib/pressAgain.ts), and a little more. */
const PAST = 600;

let server: Server;
let browser: Browser;
let context: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = {
  roomId: "",
  roomName: `E2E scenes ${new Date().toISOString().slice(0, 19)}`,
  keep: uuidv7(),
  road: uuidv7(),
  crypt: uuidv7(),
  mill: uuidv7(),
  cave: uuidv7(),
};
const LONG = "The sunken crypt under the old mill road";

const sceneAt = (id: string): Scene => dmSocket.state!.scenes[id]!;
const playersAt = (): string | null | undefined => dmSocket.state!.meta.playerSceneId;
/** The scenes in the list's order. */
const order = (): string[] =>
  Object.values(dmSocket.state!.scenes)
    .sort((a, b) => a!.order - b!.order)
    .map((s) => s!.name);

async function reopenAt(size: { width: number; height: number }, scale: number): Promise<Locator> {
  await dm.setViewportSize(size);
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  return panelOf();
}

/** The Scenes panel beside the map or in its sheet, whichever this layout has. */
async function panelOf(): Promise<Locator> {
  if (await dm.getByRole("tablist", { name: "Panels" }).isVisible()) {
    await openSideTab(dm, "Scenes");
    return dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
  }
  const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]');
  if (!(await sheet.isVisible())) {
    await dm.locator('button[title="Panels"]').click();
    await dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Scenes( ?\d+ unread)?$/ }).click();
    await sheet.waitFor();
  }
  return sheet;
}

const button = (at: Locator, name: string): Locator => at.getByRole("button", { name, exact: true });

/** Two taps on one spot, the second late enough to find what the first one put there. */
async function twice(at: Locator): Promise<void> {
  await at.scrollIntoViewIfNeeded();
  const box = (await at.boundingBox())!;
  const point = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await dm.mouse.click(...point);
  await dm.waitForTimeout(120);
  await dm.mouse.click(...point);
}

const focusedName = (): Promise<string> =>
  dm.evaluate(() => {
    const el = (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null; textContent: string | null } } }).document.activeElement;
    return el.getAttribute("aria-label") ?? el.textContent ?? "";
  });

/** Every control under 44 px either way, in the panel's own px. */
function small(at: Locator, scale: number): Promise<string[]> {
  return at.evaluate(
    (node, by) => {
      type El = { getBoundingClientRect(): { width: number; height: number }; textContent: string | null; getAttribute(n: string): string | null; querySelectorAll(s: string): Iterable<El> };
      return [...(node as unknown as El).querySelectorAll('button, input:not([type="radio"]):not([type="checkbox"]):not([type="file"]), [role="menuitem"]')].flatMap((el) => {
        const box = el.getBoundingClientRect();
        if (box.height === 0 || (box.width >= 44 * by - 0.5 && box.height >= 44 * by - 0.5)) return [];
        return [`${el.getAttribute("aria-label") ?? el.textContent} is ${box.width.toFixed(1)} x ${box.height.toFixed(1)}`];
      });
    },
    scale,
  );
}

describe("fe-scenes: the list of scenes and its pages", { timeout: 900_000 }, () => {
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

  test("fe10scenes-0. a room with five scenes, two of them in a folder, the players on the Keep", async () => {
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
    // Without fog each asks before the players go there.
    for (const [id, name] of [[run.keep, "Keep"], [run.road, "Road"], [run.crypt, LONG], [run.mill, "Mill"], [run.cave, "Cave"]] as const) {
      await ops.send({ t: "scene.create", scene: { id, name, bounds: { w: 20, h: 14 }, fogEnabled: false } });
    }
    for (const id of [run.mill, run.cave]) await ops.send({ t: "scene.update", sceneId: id, patch: { folder: "Act two" } });
    await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
    await waitFor("the room", () => (playersAt() === run.keep && sceneAt(run.cave)?.folder === "Act two" ? true : null));
  });

  test("fe10scenes-1. the list and what opens in it line up at every size, and a move changes no row's height", async () => {
    const lines: string[] = [];
    for (const size of SIZES) {
      for (const scale of [1, 1.3]) {
        const at = `${size.width}x${size.height}@${scale * 100}`;
        await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
        const panel = await reopenAt(size, scale);
        const list = panel.locator("section").filter({ has: dm.getByRole("heading", { name: "All scenes", exact: true }) }).first();
        const see = async (what: string, box: Locator = list) => {
          lines.push(...alignmentLines(await measureAlignment(box), `${at} ${what}`), ...(await small(box, scale)).map((l) => `${at} ${what}: ${l}`));
          await shots.take(dm, `fe10scenes-${what}-${at}`);
        };
        await see("list");
        const row = (id: string) => panel.locator(`[data-search-page="scene:${id}"]`);
        const heights = async () => [(await row(run.keep).boundingBox())!.height, (await row(run.road).boundingBox())!.height];
        const was = await heights();
        await button(panel, "Move players to Road").click();
        await button(panel, "Move anyway").waitFor();
        await see("question");
        await dm.waitForTimeout(PAST);
        await button(panel, "Move anyway").click();
        await waitFor("the players on the Road", () => playersAt() === run.road || null);
        await row(run.road).getByText("Players here", { exact: true }).waitFor();
        assert.deepEqual(await heights(), was, `${at}: a row grew or shrank with the players`);
        await dm.waitForTimeout(PAST);

        await button(panel, "Rename folder Act two").click();
        await panel.getByRole("textbox", { name: "Folder name" }).waitFor();
        await panel.getByRole("button", { name: "Save", exact: true }).scrollIntoViewIfNeeded();
        await see("rename");
        await dm.waitForTimeout(PAST);
        await button(panel, "Cancel").click();
        await dm.waitForTimeout(PAST);
        await button(panel, "Reorder").click();
        await button(panel, "Move Road up").waitFor();
        await see("arrange");
        await dm.waitForTimeout(PAST);
        await button(panel, "Done").click();
        await dm.waitForTimeout(PAST);
        await see("menu", await openSceneMenu(dm, "Road"));
        await dm.keyboard.press("Escape");
      }
    }
    assert.deepEqual(lines, []);
  });

  test("fe10scenes-2. the second tap of a double tap moves nobody, reorders nothing and answers no question", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width} px`;
      await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
      const panel = await reopenAt(size, 1);
      const shown = dmSocket.you?.sceneId;

      await twice(button(panel, "Move players to Road"));
      await button(panel, "Move anyway").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(playersAt(), run.keep, `${at}: two taps moved the players past the question`);

      await twice(button(panel, "Move anyway"));
      await waitFor("the players on the Road", () => playersAt() === run.road || null);
      await dm.waitForTimeout(500);
      assert.deepEqual([playersAt(), dmSocket.you?.sceneId, await button(panel, "Move anyway").count()], [run.road, shown, 0], `${at}: the second tap reached what came up under the question`);

      await dm.waitForTimeout(PAST);
      await twice(button(panel, "Reorder"));
      await button(panel, "Done").waitFor();
      const from = order();
      await dm.waitForTimeout(PAST);
      await twice(button(panel, "Move Keep down"));
      await waitFor("the Keep one place down", () => order()[1] === "Keep" || null);
      await dm.waitForTimeout(500);
      assert.deepEqual(order(), [from[1], from[0], ...from.slice(2)], `${at}: two taps moved more than the Keep one place`);
      await dm.waitForTimeout(PAST);
      await button(panel, "Move Keep up").click();
      await waitFor("the Keep first again", () => order()[0] === "Keep" || null);
      await dm.waitForTimeout(PAST);
      await twice(button(panel, "Done"));
      await button(panel, "Reorder").waitFor();
      assert.equal(await button(panel, "Done").count(), 0);

      await dm.waitForTimeout(PAST);
      await twice(button(panel, "Rename folder Act two"));
      const name = panel.getByRole("textbox", { name: "Folder name" });
      await name.fill("Act three");
      await dm.waitForTimeout(PAST);
      await twice(button(panel, "Save"));
      await waitFor("the new name", () => sceneAt(run.mill).folder === "Act three" || null);
      await dm.waitForTimeout(300);
      assert.deepEqual([await name.count(), dmSocket.you?.sceneId, sceneAt(run.cave).folder], [0, shown, "Act three"], `${at}: Save's second tap opened something`);
      for (const id of [run.mill, run.cave]) await ops.send({ t: "scene.update", sceneId: id, patch: { folder: "Act two" } });
      await button(panel, "Rename folder Act two").waitFor();
    }
  });

  test("fe10scenes-3. focus goes back to what opened a dialog or a form, and stays on an arrow at the end of its way", async () => {
    const panel = await reopenAt(WIDE, 1);
    for (const item of [/^Duplicate…/, /^Move to folder…/]) {
      await button(panel, "More for Road").focus();
      await dm.keyboard.press("Enter");
      await dm.getByRole("menuitem", { name: item }).focus();
      await dm.keyboard.press("Enter");
      await dm.locator("dialog[open]").waitFor();
      await dm.keyboard.press("Escape");
      await waitFor("focus on the scene's three dots", async () => (await focusedName()) === "More for Road" || null);
    }
    const rename = button(panel, "Rename folder Act two");
    await rename.focus();
    await dm.keyboard.press("Enter");
    await waitFor("focus in the name", async () => (await panel.getByRole("textbox", { name: "Folder name" }).evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === (el as unknown))) || null);
    await button(panel, "Cancel").focus();
    await dm.keyboard.press("Enter");
    await waitFor("focus on the rename after Cancel", async () => (await focusedName()) === "Rename folder Act two" || null);
    await dm.keyboard.press("Enter");
    await panel.getByRole("textbox", { name: "Folder name" }).fill("Act one");
    await dm.keyboard.press("Enter");
    await waitFor("focus on the renamed folder's rename", async () => (await focusedName()) === "Rename folder Act one" || null);

    await button(panel, "Reorder").click();
    await button(panel, "Move Road up").focus();
    await dm.keyboard.press("Enter");
    await waitFor("the Road first", () => order()[0] === "Road" || null);
    assert.equal(await focusedName(), "Move Road up", "the arrow at the end of its way lost the focus");
    await button(panel, "Move Road down").focus();
    await dm.keyboard.press("Enter");
    await waitFor("the Keep first again", () => order()[0] === "Keep" || null);
    await button(panel, "Done").click();
  });

  test("fe10scenes-4. Delete at the end of the settings asks under itself, and a double tap deletes nothing", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width}x${size.height}`;
      await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
      const panel = await reopenAt(size, 1);
      await panel.locator(`[data-search-page="scene:${run.mill}"]`).getByRole("button", { name: /^Mill/ }).click();
      await waitFor("the DM on the Mill", () => dmSocket.you?.sceneId === run.mill || null);
      const ask = button(panel, "Delete scene…");
      await dm.waitForTimeout(PAST);
      await twice(ask);
      const step = panel.getByRole("group", { name: /^Delete Mill\?/ });
      await step.waitFor();
      await dm.waitForTimeout(300);
      assert.ok(sceneAt(run.mill), `${at}: two taps deleted the scene`);
      const last = step.locator("xpath=../..");
      assert.deepEqual([...alignmentLines(await measureAlignment(last), at), ...(await small(last, 1))], []);
      await shots.take(dm, `fe10scenes-delete-${at}`);
      await button(step, "Cancel").click();
      await step.waitFor({ state: "detached" });
      await waitFor("focus on Delete", async () => /^Delete scene/.test(await focusedName()) || null);
    }
    const panel = await panelOf();
    await button(panel, "Delete scene…").click();
    await dm.waitForTimeout(PAST);
    await button(panel, "Delete scene").click();
    await waitFor("the Mill gone", () => (dmSocket.state!.scenes[run.mill] ? null : true));
    await waitFor("the DM on another scene", () => (dmSocket.you?.sceneId && dmSocket.you.sceneId !== run.mill) || null);
    assert.equal(playersAt(), run.keep);
  });
});
