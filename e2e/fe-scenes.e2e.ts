import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { Scene } from "#shared/model.ts";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, openPage, openSceneGroup, openSceneMenu, openSideTab, OpSocket, sceneGroup, sceneGroupFold, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { SCENE_GROUP_NAMES } from "./helpers/sceneGroups.ts";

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
 * - 5: the settings, folded and open, and a floor's page line up at the same
 *   sizes.
 * - 6: the second tap of a double tap does nothing where a floor's page and
 *   the list of floors take each other's place, where a move to the bottom
 *   takes the height away, and where a question opens.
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

/** What the sweep of the list says of rows that are each as high as their own words, of the tag that stands in a line as high as the button it takes turns with, and of the line over Delete in a menu. */
const ownHeights = (line: string): boolean => /: kind-height [\d.]+ px, ul "/.test(line) || /: center .* \+ span "Players here" \(/.test(line) || /: kind-gap [\d.]+ px, div\[menu\] /.test(line);

/** Shows the DM the Road, which a page that opens anew may not. */
async function onTheRoad(panel: Locator): Promise<void> {
  if (dmSocket.you?.sceneId !== run.road) await panel.locator(`[data-search-page="scene:${run.road}"]`).getByRole("button", { name: /^Road/ }).click();
  await waitFor("the DM on the Road", () => dmSocket.you?.sceneId === run.road || null);
}

const focusedName = (): Promise<string> =>
  dm.evaluate(() => {
    const el = (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null; textContent: string | null } } }).document.activeElement;
    return el.getAttribute("aria-label") ?? el.textContent ?? "";
  });

/** Waits for the focus on the control with this name. */
async function focusIs(want: string | RegExp, when: string): Promise<void> {
  let last = "";
  await waitFor(`focus ${when}`, async () => {
    last = await focusedName();
    return (typeof want === "string" ? last === want : want.test(last)) || null;
  }).catch(() => assert.fail(`focus ${when} is on ${JSON.stringify(last)}, not ${want}`));
}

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
    const socket = () => OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    ops = await socket();
    // Without fog each asks before the players go there.
    for (const [id, name] of [[run.keep, "Keep"], [run.road, "Road"], [run.crypt, LONG], [run.mill, "Mill"], [run.cave, "Cave"]] as const) {
      await ops.send({ t: "scene.create", scene: { id, name, bounds: { w: 20, h: 14 }, fogEnabled: false } });
    }
    for (const id of [run.mill, run.cave]) await ops.send({ t: "scene.update", sceneId: id, patch: { folder: "Act two" } });
    const first = playersAt()!;
    await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
    await ops.send({ t: "scene.delete", sceneId: first });
    // It stood on that scene, and takes no more after it.
    ops.close();
    ops = await socket();
    await waitFor("the room", () => (playersAt() === run.keep && !dmSocket.state!.scenes[first] && sceneAt(run.cave)?.folder === "Act two" ? true : null));
  });

  test("fe10scenes-1. the list and what opens in it line up at every size, and a move changes no row's height", async () => {
    const lines: string[] = [];
    for (const size of SIZES) {
      for (const scale of [1, 1.3]) {
        const at = `${size.width}x${size.height}@${scale * 100}`;
        await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
        const panel = await reopenAt(size, scale);
        const list = panel.locator("section").filter({ has: dm.getByRole("heading", { name: "All scenes", exact: true }) }).first();
        await list.getByRole("listitem").first().waitFor();
        const see = async (what: string, box: Locator = list) => {
          lines.push(...alignmentLines(await measureAlignment(box), `${at} ${what}`).filter((line) => !ownHeights(line)), ...(await small(box, scale)).map((l) => `${at} ${what}: ${l}`));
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
      await focusIs("More for Road", "after the dialog");
    }
    const rename = button(panel, "Rename folder Act two");
    await rename.focus();
    await dm.keyboard.press("Enter");
    await waitFor("focus in the name", async () => (await panel.getByRole("textbox", { name: "Folder name" }).evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === (el as unknown))) || null);
    await button(panel, "Cancel").focus();
    await dm.keyboard.press("Enter");
    await focusIs("Rename folder Act two", "after Cancel");
    await dm.keyboard.press("Enter");
    await panel.getByRole("textbox", { name: "Folder name" }).fill("Act one");
    await dm.keyboard.press("Enter");
    await focusIs("Rename folder Act one", "after the new name");

    await button(panel, "Reorder").click();
    // The list takes no press for a moment after its rows moved, unless the person went there by keys, which a script's focus isn't.
    const arrow = async (name: string) => {
      await dm.waitForTimeout(PAST);
      await button(panel, name).focus();
      await dm.keyboard.press("Enter");
    };
    await arrow("Move Road up");
    await waitFor("the Road first", () => order()[0] === "Road" || null);
    assert.equal(await focusedName(), "Move Road up", "the arrow at the end of its way lost the focus");
    await arrow("Move Road down");
    await waitFor("the Keep first again", () => order()[0] === "Keep" || null);
    await focusIs("Move Road down", "after the way down, in the row that moved");
    await arrow("Move Keep down");
    await waitFor("the Road first", () => order()[0] === "Road" || null);
    await focusIs("Move Keep down", "after the way down from the top");
    await arrow("Move Keep up");
    await waitFor("the Keep first again", () => order()[0] === "Keep" || null);
    await focusIs("Move Keep up", "after the way up");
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
      await focusIs(/^Delete scene/, "after Cancel");
    }
    const panel = await panelOf();
    await button(panel, "Delete scene…").click();
    await dm.waitForTimeout(PAST);
    await button(panel, "Delete scene").click();
    await waitFor("the Mill gone", () => (dmSocket.state!.scenes[run.mill] ? null : true));
    await waitFor("the DM on another scene", () => (dmSocket.you?.sceneId && dmSocket.you.sceneId !== run.mill) || null);
    assert.equal(playersAt(), run.keep);
  });

  /** The floors of the Road, the lowest first. */
  const floors = (): string[] =>
    Object.values(dmSocket.state!.scenes)
      .filter((s) => s!.name === "Road")
      .sort((a, b) => (a!.floor?.level ?? 0) - (b!.floor?.level ?? 0))
      .map((s) => s!.floor?.name ?? "");

  test("fe10scenes-5. the settings, folded and open, and a floor's page line up at every size", async () => {
    await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
    for (const side of ["above", "below"] as const) await ops.send({ t: "scene.create", scene: { id: uuidv7(), name: "Road", bounds: { w: 20, h: 14 } }, floor: { beside: run.road, side } });
    await waitFor("three floors", () => floors().length === 3 || null);
    const lines: string[] = [];
    for (const size of SIZES) {
      for (const scale of [1, 1.3]) {
        const at = `${size.width}x${size.height}@${scale * 100}`;
        const panel = await reopenAt(size, scale);
        await onTheRoad(panel);
        const names = SCENE_GROUP_NAMES.filter((name) => name !== "Scene sound");
        const see = async (what: string, box: Locator) => {
          await box.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "start" }));
          // Nobody can scroll the page itself, only the panel in it.
          await dm.evaluate(() => (globalThis as unknown as { scrollTo(x: number, y: number): void }).scrollTo(0, 0));
          lines.push(...alignmentLines(await measureAlignment(box), `${at} ${what}`), ...(await small(box, scale)).map((l) => `${at} ${what}: ${l}`));
          await shots.take(dm, `fe10scenes-${what}-${at}`);
        };
        for (const name of names) if ((await sceneGroupFold(panel, name).getAttribute("aria-expanded")) === "true") await sceneGroupFold(panel, name).click();
        await see("settings-folded", sceneGroup(panel, "Floors").locator("xpath=../.."));
        for (const name of names) {
          const group = await openSceneGroup(panel, name);
          await see(`settings-${name.toLowerCase().replaceAll(" ", "-")}`, group);
        }
        const group = sceneGroup(panel, "Floors");
        await dm.waitForTimeout(PAST);
        await group.getByRole("listitem").getByRole("button").first().click();
        await button(group, "Back to Floors").waitFor();
        await see("floor", group);
        await dm.waitForTimeout(PAST);
        await button(group, "Back to Floors").click();
        await group.getByRole("listitem").first().waitFor();
        await dm.evaluate(() => localStorage.removeItem("rvtt.sceneSettingsFolds"));
      }
    }
    assert.deepEqual(lines, []);
  });

  test("fe10scenes-6. the second tap of a double tap on a floor or a map image's question reaches nothing", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width} px`;
      const panel = await reopenAt(size, 1);
      await onTheRoad(panel);
      const group = await openSceneGroup(panel, "Floors");
      const back = button(group, "Back to Floors");
      const stack = floors();
      const open = () => Object.keys(dmSocket.state!.openFloors ?? {}).length;
      const shown = open();

      await dm.waitForTimeout(PAST);
      await twice(group.getByRole("listitem").getByRole("button").first());
      await back.waitFor();
      await dm.waitForTimeout(500);
      assert.deepEqual([floors(), open(), await back.count()], [stack, shown, 1], `${at}: a floor's second tap reached its page`);

      await twice(back);
      await group.getByRole("listitem").first().waitFor();
      await dm.waitForTimeout(500);
      assert.equal(await back.count(), 0, `${at}: Back's second tap opened a floor`);
      await focusIs(/Open its page/, "after Back to Floors");

      // The middle floor goes to the bottom, where it has no height.
      await dm.waitForTimeout(PAST);
      await group.getByRole("listitem").getByRole("button").nth(1).click();
      await dm.waitForTimeout(PAST);
      await twice(button(group, "Move down"));
      await waitFor("the middle floor at the bottom", () => floors()[0] === stack[1] || null);
      await dm.waitForTimeout(500);
      assert.deepEqual([floors(), dmSocket.you?.sceneId, await group.getByRole("group", { name: /^Remove/ }).count()], [[stack[1], stack[0], stack[2]], run.road, 0], `${at}: Move down's second tap reached what came up`);
      await dm.waitForTimeout(PAST);
      await button(group, "Move up").click();
      await waitFor("the floors as they were", () => floors()[0] === stack[0] || null);

      // Leave the floor the players cannot lose: the top one may go.
      await dm.waitForTimeout(PAST);
      await back.click();
      await dm.waitForTimeout(PAST);
      await group.getByRole("listitem").getByRole("button").first().click();
      await dm.waitForTimeout(PAST);
      await twice(button(group, "Remove floor…"));
      await group.getByRole("group", { name: /^Remove / }).waitFor();
      await dm.waitForTimeout(300);
      assert.equal(floors().length, 3, `${at}: two taps removed a floor`);
      await button(group, "Cancel").click();

      // The players' scene asks before its map image: the question stays, and nothing of it is pressed.
      await ops.send({ t: "room.setPlayerScene", sceneId: run.road });
      const map = await openSceneGroup(panel, "Map and grid");
      const ask = button(map, "Add a map image…");
      await ask.waitFor();
      await dm.waitForTimeout(PAST);
      await twice(ask);
      await map.getByText(/^The players are on this scene\./).waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await map.getByRole("checkbox", { name: /^Start it under fog/ }).isChecked(), true, `${at}: the second tap changed the fog choice`);
      await button(map, "Cancel").click();
      await focusIs(/^Add a map image/, "after Cancel");
      await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
    }
  });
});
