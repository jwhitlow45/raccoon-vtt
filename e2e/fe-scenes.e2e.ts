import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import sharp from "sharp";
import type { Scene } from "#shared/model.ts";
import { uuidv7 } from "#shared/ids.ts";
import { PRESS_CHANGED } from "#shared/presses.ts";
import { askSceneDelete, ConsoleWatch, openPage, openSceneGroup, openSceneMenu, OpSocket, pickTool, sceneGroup, sceneGroupFold, Shots, SocketWatch, startServer, movePlayersLine, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { gridBox } from "./helpers/gridBox.ts";
import { HeldOps } from "./helpers/heldOps.ts";
import { focusedName, outOfSight, panelIn, PAST, PHONE, sweep, SWEEP, twice, WIDE } from "./helpers/panelSweep.ts";
import { removeTwice } from "./helpers/pressAgain.ts";
import { SCENE_GROUP_NAMES } from "./helpers/sceneGroups.ts";
import { cookieOf, createRoom, deleteRoom, joinRoom } from "./helpers/room.ts";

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
 * - np-7 to np-9: another DM was first. A scene that got a floor is not
 *   deleted, a move that changed nothing plays no sound, and a fight that
 *   was ended and replaced goes on.
 * - two-1 to two-3: two DMs on one map's phases, its images and its grid at
 *   once, with a player's page beside them.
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

let server: Server;
let browser: Browser;
let context: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = {
  roomId: "",
  password: "",
  roomName: `E2E scenes ${new Date().toISOString().slice(0, 19)}`,
  keep: uuidv7(),
  road: uuidv7(),
  crypt: uuidv7(),
  mill: uuidv7(),
  cave: uuidv7(),
};
/** Flagstones of `ppg` px in one tint. */
async function flagstones(cols: number, rows: number, ppg: number, tint: [number, number, number]): Promise<Buffer> {
  const [width, height] = [cols * ppg, rows * ppg];
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const [x, y] = [i % width, Math.floor(i / width)];
    const shade = x % ppg < 2 || y % ppg < 2 ? 0.2 : (Math.floor(x / ppg) + Math.floor(y / ppg)) % 2 === 0 ? 1 : 0.85;
    tint.forEach((c, at) => (pixels[i * 3 + at] = Math.round(c * shade)));
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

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
const panelOf = (): Promise<Locator> => panelIn(dm, "Scenes");

const button = (at: Locator, name: string): Locator => at.getByRole("button", { name, exact: true });

/** What the sweep of the list says of rows that are each as high as their own words, and of the line over Delete in a menu. */
const ownHeights = (line: string): boolean => /: kind-height [\d.]+ px, ul "/.test(line) || /: kind-gap [\d.]+ px, div\[menu\] /.test(line);

/** Shows the DM the Road, which a page that opens anew may not. */
async function onTheRoad(panel: Locator): Promise<void> {
  if (dmSocket.you?.sceneId !== run.road) await panel.locator(`[data-search-page="scene:${run.road}"]`).getByRole("button", { name: /^Road/ }).click();
  await waitFor("the DM on the Road", () => dmSocket.you?.sceneId === run.road || null);
}

/** Waits for the focus on the control with this name. */
async function focusIs(want: string | RegExp, when: string): Promise<void> {
  let last = "";
  await waitFor(`focus ${when}`, async () => {
    last = await focusedName(dm);
    return (typeof want === "string" ? last === want : want.test(last)) || null;
  }).catch(() => assert.fail(`focus ${when} is on ${JSON.stringify(last)}, not ${want}`));
}

describe("fe-scenes: the list of scenes and its pages", { timeout: 900_000 }, () => {
  before(async () => {
    // np-8 gives a scene a sound of its own, which a server without the switch refuses.
    process.env.ROOM_SOUND = "1";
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
    if (run.roomId && context) await deleteRoom(context, server.origin, run);
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("fe10scenes-0. a room with five scenes, two of them in a folder, the players on the Keep", async () => {
    const made = await createRoom(dm, { origin: server.origin, roomName: run.roomName, yourName: "Dana the DM" });
    run.roomId = made.roomId;
    run.password = made.password;
    await waitFor("the DM's snapshot", () => dmSocket.state);
    const cookie = await cookieOf(context, server.origin);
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

  test("fe10scenes-1. the list and what opens in it line up at every size, and a move changes nothing below the two rows it is between", async () => {
    const lines: string[] = [];
    for (const { scale, at, ...size } of SWEEP) {
      await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
      const panel = await reopenAt(size, scale);
      const list = panel.getByRole("heading", { name: "All scenes", exact: true }).locator("xpath=ancestor::*[@data-together][1]");
      await list.getByRole("listitem").first().waitFor();
      const see = async (what: string, box: Locator = list) => {
        lines.push(...(await sweep(box, scale, `${at} ${what}`)).filter((line) => !ownHeights(line)));
        await shots.take(dm, `fe10scenes-${what}-${at}`);
      };
      await see("list");
      const row = (id: string) => panel.locator(`[data-search-page="scene:${id}"]`);
      // Dots on a line of their own could be of the scene over them or of the one under them.
      const strays = async (what: string) => {
        for (const id of [run.keep, run.road, run.mill, run.cave]) {
          const item = row(id);
          const card = (await item.locator('[data-kind="goRow"]').boundingBox())!;
          for (const box of await item.locator("[data-beside] button").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as { x: number; y: number; height: number }))) {
            const middle = box.y + box.height / 2;
            if (box.x < card.x + card.width || middle < card.y || middle > card.y + card.height) lines.push(`${at} ${what}: a control stands beside no scene, at ${Math.round(middle)} px, the card from ${Math.round(card.y)} to ${Math.round(card.y + card.height)} px`);
          }
        }
      };
      await strays("list");
      const heights = async () => [(await row(run.keep).boundingBox())!.height, (await row(run.road).boundingBox())!.height];
      const was = await heights();
      const asks = panel.getByRole("group", { name: "Move players to Road?", exact: true });
      await (await movePlayersLine(dm, "Road")).click();
      await asks.waitFor();
      lines.push(...(await outOfSight(asks, `${at} move`)));
      await see("question");
      await dm.waitForTimeout(PAST);
      await button(panel, "Move anyway").click();
      await waitFor("the players on the Road", () => playersAt() === run.road || null);
      await row(run.road).getByText("Players here", { exact: true }).waitFor();
      assert.deepEqual(await heights(), was.toReversed(), `${at}: the row they left and the one they came to didn't trade heights, so the rows under both moved`);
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
      await strays("arrange");
      await dm.waitForTimeout(PAST);
      await button(panel, "Done").click();
      await dm.waitForTimeout(PAST);
      await see("menu", await openSceneMenu(dm, "Road"));
      await dm.keyboard.press("Escape");
    }
    assert.deepEqual(lines, []);
  });

  test("fe10scenes-2. the second tap of a double tap moves nobody, reorders nothing and answers no question", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width} px`;
      await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
      const panel = await reopenAt(size, 1);
      const shown = dmSocket.you?.sceneId;

      await twice(await movePlayersLine(dm, "Road"));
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
    await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
    for (const answer of ["Cancel", "Move anyway"]) {
      await button(panel, "More for Road").focus();
      await dm.keyboard.press("Enter");
      await dm.getByRole("menuitem", { name: "Move players here", exact: true }).focus();
      await dm.keyboard.press("Enter");
      await button(panel, answer).focus();
      await dm.waitForTimeout(PAST);
      await dm.keyboard.press("Enter");
      await focusIs("More for Road", `after ${answer}`);
    }
    await waitFor("the players on the Road", () => playersAt() === run.road || null);
    await focusIs("More for Road", "once the players are there");
    await dm.waitForTimeout(PAST);
    const rename = button(panel, "Rename folder Act two");
    await rename.focus();
    await dm.keyboard.press("Enter");
    await waitFor("focus in the name", async () => (await panel.getByRole("textbox", { name: "Folder name" }).evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === (el as unknown))) || null);
    await button(panel, "Cancel").focus();
    await dm.keyboard.press("Enter");
    await focusIs("Rename folder Act two", "after Cancel");
    await dm.keyboard.press("Enter");
    await panel.getByRole("textbox", { name: "Folder name" }).fill("Act one");
    await dm.waitForTimeout(PAST);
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
    assert.equal(await focusedName(dm), "Move Road up", "the arrow at the end of its way lost the focus");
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

  test("fe10scenes-3b. a scene goes to the folder picked, or to a new one, once Move is pressed, and a pick alone moves nothing", async () => {
    for (const [size, scale] of [[WIDE, 1], [{ width: 390, height: 844 }, 1], [{ width: 320, height: 568 }, 1.3]] as const) {
      const at = `${size.width}x${size.height}@${scale * 100}`;
      const panel = await reopenAt(size, scale);
      const folderDialog = async () => {
        await dm.waitForTimeout(PAST);
        await button(panel, "More for Road").click();
        await dm.getByRole("menuitem", { name: /^Move to folder…/ }).click();
        const dialog = dm.getByRole("dialog", { name: "Move Road to a folder" });
        await dialog.waitFor();
        await dm.waitForTimeout(PAST);
        return dialog;
      };
      const folder = () => sceneAt(run.road).folder;
      const from = folder();
      let dialog = await folderDialog();
      assert.equal(await dialog.getByRole("radio", { name: "No folder", exact: true }).isChecked(), from === undefined, `${at}: it starts on where the scene is`);
      await shots.take(dm, `fe10scenes-folder-${at}`);
      await dialog.getByRole("radio", { name: "Act one", exact: true }).check();
      await dm.waitForTimeout(300);
      assert.equal(folder(), from, `${at}: the pick alone moved it`);
      await button(dialog, "Move").click();
      await waitFor("the Road in Act one", () => folder() === "Act one" || null);
      await dialog.waitFor({ state: "detached" });

      dialog = await folderDialog();
      await dialog.getByRole("radio", { name: "New folder", exact: true }).check();
      await dialog.getByRole("textbox", { name: "New folder name" }).fill("Act nine");
      await shots.take(dm, `fe10scenes-folder-new-${at}`);
      await dm.keyboard.press("Enter");
      await waitFor("the Road in Act nine", () => folder() === "Act nine" || null);
      await ops.send({ t: "scene.update", sceneId: run.road, patch: { folder: null } });
      await waitFor("the Road out again", () => folder() === undefined || null);
    }
  });

  test("fe10scenes-3c. a scene that another DM deletes under its Duplicate or Move to folder window tells what was lost, and nothing where nothing was set up", async () => {
    const panel = await reopenAt(WIDE, 1);
    for (const [item, sets, said] of [
      [/^Duplicate…/, (dialog: Locator) => dialog.getByRole("checkbox", { name: "Fog", exact: true }).click(), "Not saved: your choices for a copy of Crypt. The scene was deleted."],
      [/^Move to folder…/, (dialog: Locator) => dialog.getByRole("radio", { name: "New folder", exact: true }).check(), "Not saved: the folder you picked for Crypt. The scene was deleted."],
      [/^Duplicate…/, async () => {}, null],
    ] as const) {
      const id = uuidv7();
      await ops.send({ t: "scene.create", scene: { id, name: "Crypt", bounds: { w: 12, h: 10 } } });
      await dm.waitForTimeout(PAST);
      await button(panel, "More for Crypt").click();
      await dm.getByRole("menuitem", { name: item }).click();
      const dialog = dm.locator("dialog[open]");
      await dialog.waitFor();
      await dm.waitForTimeout(PAST);
      await sets(dialog);
      await ops.send({ t: "scene.delete", sceneId: id });
      await dialog.waitFor({ state: "detached" });
      const toast = dm.locator("[data-toast]").filter({ hasText: /^Not saved: / });
      if (said === null) {
        await dm.waitForTimeout(500);
        assert.equal(await toast.count(), 0);
        continue;
      }
      await toast.filter({ hasText: said }).waitFor();
      await shots.take(dm, `fe10scenes-lost-${String(item).slice(2, 6).toLowerCase()}`);
      // A tap on its words puts it away.
      await dm.waitForTimeout(PAST);
      await toast.first().click();
      await toast.waitFor({ state: "detached" });
    }
  });

  test("fe10scenes-4. the settings end in a folded Export with no delete, and the three dots delete the scene on screen after a question", async () => {
    for (const [size, scale] of [[WIDE, 1], [PHONE, 1], [{ width: 320, height: 568 }, 1.3]] as const) {
      const at = `${size.width}x${size.height} ${scale * 100}%`;
      await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
      const panel = await reopenAt(size, scale);
      await panel.locator(`[data-search-page="scene:${run.mill}"]`).getByRole("button", { name: /^Mill/ }).click();
      await waitFor("the DM on the Mill", () => dmSocket.you?.sceneId === run.mill || null);
      const settings = sceneGroup(panel, "Export");
      assert.equal(await sceneGroupFold(panel, "Export").getAttribute("aria-expanded"), "false", at);
      assert.equal(await settings.evaluate((el) => (el as unknown as { nextElementSibling: unknown }).nextElementSibling === null), true, `${at}: Export is the last group`);
      assert.equal(await button(panel, "Delete scene…").count(), 0, at);
      assert.deepEqual(await sweep(settings, scale, at), []);

      const ask = await askSceneDelete(dm, "Mill");
      await shots.take(dm, `fe10scenes-delete-${size.width}x${size.height}`);
      await button(ask, "Cancel").click();
      await ask.waitFor({ state: "detached" });
      assert.ok(sceneAt(run.mill), at);
    }
    await button(await askSceneDelete(dm, "Mill"), "Delete scene").click();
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
    for (const { scale, at, ...size } of SWEEP) {
      const panel = await reopenAt(size, scale);
      await onTheRoad(panel);
      const names = SCENE_GROUP_NAMES.filter((name) => name !== "Scene sound");
      const see = async (what: string, box: Locator) => {
        await box.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "start" }));
        // Nobody can scroll the page itself, only the panel in it.
        await dm.evaluate(() => scrollTo(0, 0));
        lines.push(...(await sweep(box, scale, `${at} ${what}`)));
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
      const map = await openSceneGroup(panel, "Map image");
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

  /** Dana's second page, whose press waits at its socket while another DM's op reaches the room. */
  let late: HeldOps;
  const says = (words: string) => late.page.locator("[data-toast]").filter({ hasText: words });

  test("np-7. Delete scene as another DM adds a floor to it deletes nothing and says so, and the next question names both floors", async () => {
    late = await HeldOps.open(context, `${server.origin}/r/${run.roomId}`, dmConsole);
    const { page } = late;
    await panelIn(page, "Scenes");
    const [barn, loft] = [uuidv7(), uuidv7()];
    await ops.send({ t: "scene.create", scene: { id: barn, name: "Barn", bounds: { w: 20, h: 14 } } });
    const ask = await askSceneDelete(page, "Barn");
    late.hold("scene.delete", true);
    await ask.getByRole("button", { name: "Delete scene", exact: true }).click();
    await late.waits();
    await ops.send({ t: "scene.create", scene: { id: loft, name: "Barn", bounds: { w: 20, h: 14 } }, floor: { beside: barn, side: "above", besideName: "Threshing floor" } });
    late.letGo();
    await says(PRESS_CHANGED["scene.delete"]).waitFor();
    await shots.take(page, "np-7-floor-added");
    assert.ok(sceneAt(barn) && sceneAt(loft), "nothing was deleted");
    await page.waitForTimeout(PAST);
    const again = await askSceneDelete(page, "Barn");
    await again.getByText("Delete Barn and its 2 floors?").waitFor();
    await again.getByRole("button", { name: "Delete scene", exact: true }).click();
    await waitFor("the Barn gone", () => (sceneAt(barn) === undefined && sceneAt(loft) === undefined ? true : null));
  });

  test("np-8. a move that another DM was faster than says so or finds the players there, and brings the scene's sound in itself", async () => {
    const { page } = late;
    await ops.send({ t: "scene.update", sceneId: run.cave, patch: { sound: { music: null, loops: [] } } });
    await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
    /** Each move this page sent, and whether the scene's sound went in it. Nothing of a sound goes beside it. */
    const sounds = () => [late.ops("room.setPlayerScene").map((op) => op.sound !== undefined), late.ops("sound.scene").length];
    const moves = async () => {
      await page.waitForTimeout(PAST);
      await (await movePlayersLine(page, "Cave")).click();
      await page.waitForTimeout(PAST);
      await page.getByRole("button", { name: "Move anyway", exact: true }).click();
    };
    late.hold("room.setPlayerScene", true);
    await moves();
    await late.waits();
    await ops.send({ t: "view.blackout", blackout: true });
    late.letGo();
    await says(PRESS_CHANGED["room.setPlayerScene"]).waitFor();
    await shots.take(page, "np-8-move-too-late");
    await ops.send({ t: "view.blackout", blackout: false });
    assert.deepEqual([playersAt(), sounds()], [run.keep, [[true], 0]], "refused");

    late.hold("room.setPlayerScene", true);
    await moves();
    await late.waits();
    await ops.send({ t: "room.setPlayerScene", sceneId: run.cave });
    late.letGo();
    await page.waitForTimeout(500);
    assert.deepEqual([playersAt(), sounds()], [run.cave, [[true, true], 0]], "the other DM's move was first");

    await ops.send({ t: "room.setPlayerScene", sceneId: run.keep });
    await moves();
    await waitFor("the players in the Cave", () => (playersAt() === run.cave ? true : null));
    assert.deepEqual(sounds(), [[true, true, true], 0], "taken");
  });

  test("np-9. End the fight for one that another DM has ended and replaced leaves the new fight on and says so", async () => {
    const { page } = late;
    const fight = () => dmSocket.state?.encounter?.startSeq;
    await ops.send({ t: "encounter.start", entries: [] });
    const first = await waitFor("the fight", () => fight() ?? null);
    const panel = await panelIn(page, "Initiative");
    late.hold("encounter.end", true);
    await removeTwice(panel, "End the fight");
    await late.waits();
    await ops.send({ t: "encounter.end" });
    await ops.send({ t: "encounter.start", entries: [] });
    const next = await waitFor("the next fight", () => (fight() !== undefined && fight() !== first ? fight() : null));
    late.letGo();
    await says(PRESS_CHANGED["encounter.end"]).waitFor();
    await shots.take(page, "np-9-another-fight");
    assert.equal(fight(), next);
    await page.waitForTimeout(PAST);
    await removeTwice(panel, "End the fight");
    await waitFor("the fight over", () => (dmSocket.state?.encounter == null ? true : null));
    await page.close();
  });

  let player: BrowserContext;
  const playerSocket = new SocketWatch("player");
  const village = uuidv7();
  const [day, night, rain] = [uuidv7(), uuidv7(), uuidv7()];
  const villageNow = () => sceneAt(village);
  const phaseNames = () => villageNow().phases!.map((p) => p.name);
  const lateToast = (words: string) => late.page.locator("[data-toast]").filter({ hasText: words }).filter({ visible: true });
  /** The words of a refusal, which the room says with no "Not saved." before them and every page shows with it. */
  const ORDER_CHANGED = "Not saved. The order changed as you pressed.";

  test("two-1. two DMs change the phases of one map at once: a name and a light both stay, a removal that would switch the map to another phase does not go, and the players see none of it", async () => {
    const upload = async (cols: number, ppg: number, tint: [number, number, number]) => {
      const res = await context.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=map`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: await flagstones(cols, cols / 2, ppg, tint) });
      assert.ok(res.ok(), `the upload answered ${res.status()}`);
      const row = (await res.json()) as { id: string; width: number; height: number };
      return { assetId: row.id, widthPx: row.width, heightPx: row.height };
    };
    player = await browser.newContext({ viewport: PHONE });
    await joinRoom(player, { origin: server.origin, roomId: run.roomId, password: run.password, name: "Pat", color: "#e5484d" });
    const pat = await player.newPage();
    dmConsole.attach(pat);
    await playerSocket.attach(player, pat);
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    const image = await upload(20, 40, [150, 150, 130]);
    await ops.send({ t: "scene.create", scene: { id: village, name: "Village", bounds: { w: 20, h: 10 }, map: { ...image, cellPx: 40, originPx: { x: 0, y: 0 } }, fogEnabled: false } });
    // Night is half as wide as Day, of the same picture.
    const phases = [{ id: day, name: "Day", ...image }, { id: night, name: "Night", ...(await upload(20, 20, [70, 80, 140])) }, { id: rain, name: "Rain", ...(await upload(20, 30, [110, 120, 130])) }];
    await ops.send({ t: "scene.update", sceneId: village, patch: { phases } });
    await ops.send({ t: "room.setPlayerScene", sceneId: village });
    await waitFor("the player in the Village", () => playerSocket.state?.scenes[village]?.map?.assetId === image.assetId || null);
    late = await HeldOps.open(context, `${server.origin}/r/${run.roomId}`, dmConsole);
    const { page } = late;
    const panel = await panelIn(page, "Scenes");
    await panel.getByRole("button", { name: /^Village/ }).first().click();
    const group = await openSceneGroup(panel, "Map image");

    await group.getByRole("button", { name: "Edit Day", exact: true }).click();
    late.hold("scene.update", true);
    await group.getByRole("textbox", { name: "Phase name" }).fill("Dawn");
    await page.keyboard.press("Enter");
    await late.waits();
    await ops.send({ t: "scene.update", sceneId: village, patch: { phase: { id: night, set: { light: "dark" } } } });
    late.letGo();
    await waitFor("both changes", () => (villageNow().phases![0]!.name === "Dawn" && villageNow().phases![1]!.light === "dark") || null);
    assert.equal(await lateToast("Not saved").count(), 0, "nothing is said where both stay");

    late.hold("scene.update", true);
    await group.getByText("Removing it switches the map to Night.", { exact: true }).waitFor();
    await removeTwice(group, "Remove Dawn");
    await late.waits();
    await ops.send({ t: "scene.update", sceneId: village, patch: { phase: { swap: [night, rain] } } });
    late.letGo();
    await lateToast("The map would switch to another phase now.").waitFor();
    await shots.take(page, "two-1-removal-not-saved");
    assert.deepEqual(phaseNames(), ["Dawn", "Rain", "Night"]);
    await group.getByRole("button", { name: "Edit Dawn", exact: true }).click();
    await group.getByText("Removing it switches the map to Rain.", { exact: true }).waitFor();
    assert.equal(playerSocket.state?.scenes[village]?.map?.assetId, image.assetId, "the players' map stays");
    for (const words of ["Dawn", "phaseGrid", phases[1]!.assetId]) assert.equal(playerSocket.everSaw(words), false, `the player was sent ${words}`);
  });

  test("two-2. a new image goes to the phase it was picked for and a grid keeps the squares it was lined up with, though another DM shows another phase first", async () => {
    const { page } = late;
    const show = (phaseId: string) => ops.send({ t: "scene.setPhase", sceneId: village, phaseId });
    const panel = await panelIn(page, "Scenes");
    let group = await openSceneGroup(panel, "Map image");
    const file = path.join(work, "Village at dawn.png");
    writeFileSync(file, await flagstones(20, 10, 40, [190, 150, 120]));
    const was = villageNow().phases![0]!.assetId;
    late.hold("scene.setMap", true);
    await group.getByRole("button", { name: "Replace map image…", exact: true }).click();
    await group.getByRole("button", { name: "Choose the image", exact: true }).setInputFiles(file);
    await waitFor("the new image on its way", () => late.ops("scene.setMap").length > 0 || null, 30_000);
    await show(night);
    late.letGo();
    await lateToast("Dawn has its new image. The map still shows Night.").waitFor();
    await shots.take(page, "two-2-image-for-its-phase");
    const phases = villageNow().phases!;
    assert.deepEqual([villageNow().phaseId, phases.find((p) => p.id === day)!.assetId !== was], [night, true]);
    const landed = phases.find((p) => p.id === day)!.assetId;
    assert.equal(playerSocket.everSaw(landed), false, "the players were sent the image of a phase that does not show");

    // 16 squares across Night, which is 400 px wide, lined up as another DM shows Dawn at 800.
    group = await openSceneGroup(panel, "Grid");
    for (const [label, count] of [["Squares across the image", "16"], ["Squares down the image", "8"]] as const) {
      await group.getByLabel(label).fill(count);
      await page.keyboard.press("Enter");
    }
    late.hold("scene.setGrid", true);
    await group.getByRole("button", { name: "Apply", exact: true }).click();
    await late.waits();
    await show(day);
    late.letGo();
    const lined = await waitFor("the grid on the scene", () => (villageNow().bounds.w === 16 ? villageNow() : null));
    assert.deepEqual([lined.phaseId, lined.map!.widthPx, lined.map!.cellPx, lined.bounds], [day, 800, 50, { w: 16, h: 8 }]);
    await waitFor("the player's squares", () => playerSocket.state?.scenes[village]?.map?.cellPx === 50 || null);

    // A box not applied yet stands on the same squares as the map under it changes.
    await pickTool(page, "Line up grid");
    await page.getByRole("toolbar", { name: "Line up grid options" }).waitFor();
    const box = (await waitFor("the box", () => gridBox(page)))!;
    await show(night);
    await waitFor("Night on the DM's page", () => villageNow().map!.widthPx === 400 || null);
    await page.waitForTimeout(500);
    const now = (await gridBox(page))!;
    for (const key of ["x", "y", "size"] as const) assert.ok(Math.abs(now[key] - box[key]) < 1e-6, `the box went from ${JSON.stringify(box)} to ${JSON.stringify(now)}`);
    await shots.take(page, "two-2-box-on-another-phase");
    await pickTool(page, "Select");
  });

  test("two-3. the words of a phase's refusal measure aligned at every size", async () => {
    const { page } = late;
    const lines: string[] = [];
    for (const size of SWEEP) {
      await page.setViewportSize(size);
      await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), size.scale);
      await late.load(`${server.origin}/r/${run.roomId}`);
      const group = await openSceneGroup(await panelIn(page, "Scenes"), "Map image");
      const names = phaseNames();
      const edit = group.getByRole("button", { name: `Edit ${names[2]}`, exact: true });
      await edit.click();
      await page.waitForTimeout(PAST);
      late.hold("scene.update", true);
      await group.getByRole("button", { name: `Move ${names[2]} up`, exact: true }).click();
      await late.waits();
      const ids = villageNow().phases!.map((p) => p.id);
      await ops.send({ t: "scene.update", sceneId: village, patch: { phase: { swap: [ids[0]!, ids[1]!] } } });
      late.letGo();
      const toast = lateToast(ORDER_CHANGED).first();
      await toast.waitFor();
      await shots.take(page, `two-3-refused-${size.width}-${size.scale * 100}`);
      lines.push(...alignmentLines(await measureAlignment(toast), size.at));
    }
    assert.deepEqual(lines, []);
    await page.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await page.close();
    await player.close();
  });
});
