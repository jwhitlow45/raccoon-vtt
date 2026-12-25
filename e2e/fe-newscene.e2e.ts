import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type Route } from "playwright-core";
import sharp from "sharp";
import type { RoomState, Scene } from "#shared/model.ts";
import { ConsoleWatch, openPage, openSideTab, Shots, sideTabName, SocketWatch, startServer, waitFor, openNewScene, openSceneGroup, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";

/**
 * New scene's page (steps `fe10new-`), on the real server serving the
 * production build, for a DM in a new room, which starts new scenes on
 * Explore:
 *
 * - 1: at 1440 x 900, 390 x 844 and 320 x 568, at 100%, 130% and 200%, every
 *   Players see card and every Grid choice of each of the four kinds leaves
 *   every control of the form where it was, Create included, and a change of
 *   the way leaves the ways, Name, Grid, Players see and the foot. "Dungeon"
 *   stays in one piece in Kind of scene, and each form lines up.
 * - 1b: a second tap that lands where New scene, Cancel or Create stood does
 *   nothing. Back keeps the form as it is, and Cancel clears it.
 * - 1c: another tab, or a phone's sheet closed, keeps the name, the kind, the
 *   size and the picks, and Scenes opens on the page again. Empty, it opens on
 *   the list.
 * - 2: a search for "map" or "add a map" has New map image first, which picks
 *   Map image and puts focus on it, on an idle form and while a map uploads,
 *   whose upload goes on.
 * - 2b: a map on its way to the scene on screen goes on while New scene
 *   shows, opened by its button or by a search, and lands.
 * - 2c: a map that fails after the players came to its scene says why, under
 *   the button that asks before another one.
 * - 3: New map image in a phone's Setup menu, and in the Tools menu of a
 *   short window at 200%, opens New scene with Map image picked and focused,
 *   the phone's with the file picker in view.
 * - 4: the Dungeon kind makes a dungeon on squares, hex rows and hex columns,
 *   shown on that grid with the notice and Map builder on.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus ninety-six, one file after
 * another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 96;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-newscene-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1440, height: 900 };
const SIZES = [WIDE, { width: 390, height: 844 }, { width: 320, height: 568 }];
const SCALES = [1, 1.3, 2];
const KINDS = ["Battle mat", "Map image", "Builder", "Dungeon"] as const;
const GRIDS = ["Hex rows", "Hex columns", "Squares"] as const;
/** At the page's end the foot stands in the page, where its place need not be a whole pixel as a kept one's is. */
const FOOT_ROUNDS = 1;
const FOOT = /^(Cancel|Create|Upload and create|Generate a dungeon)/;
const MAP_UPLOAD = /\/api\/rooms\/[^/]+\/assets\?kind=map/;
const NEW_MAP_IMAGE = "action:scenes.new.map";

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = { roomId: "", roomName: `E2E new scene ${new Date().toISOString().slice(0, 19)}` };

type El = {
  getBoundingClientRect(): { top: number; height: number };
  querySelectorAll(selector: string): Iterable<El>;
  getAttribute(name: string): string | null;
  textContent: string | null;
};

const scenes = (): Scene[] => Object.values((dmSocket.state as RoomState).scenes);
const kindOf = (form: Locator): Locator => form.getByRole("radiogroup", { name: "Kind of scene", exact: true });
const kindRadio = (form: Locator, kind: string): Locator => kindOf(form).getByRole("radio", { name: kind, exact: true });

/** The room again at a size and an interface size. */
async function reopenAt(size: { width: number; height: number }, scale: number): Promise<void> {
  await dm.setViewportSize(size);
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

/** New scene's page in the Scenes panel beside the map or in its sheet, whichever this layout has. */
async function newSceneForm(): Promise<Locator> {
  if (await dm.getByRole("tablist", { name: "Panels" }).isVisible()) {
    await openSideTab(dm, "Scenes");
    return openNewScene(dm.getByRole("tabpanel", { name: sideTabName("Scenes") }));
  }
  const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]');
  if (!(await sheet.isVisible())) {
    await dm.locator('button[title="Panels"]').click();
    await dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Scenes( ?\d+ unread)?$/ }).click();
    await sheet.waitFor();
  }
  return openNewScene(sheet);
}

/** Where every control of the form stands, top and height, in page pixels: under Kind of scene, and the foot's on the screen. */
function places(form: Locator): Promise<{ words: string; top: number; height: number }[]> {
  return form.evaluate((node) => {
    const root = node as unknown as El;
    const [kinds] = root.querySelectorAll('[role="radiogroup"][aria-label="Kind of scene"]');
    const from = kinds!.getBoundingClientRect().top;
    const [foot] = root.querySelectorAll("[data-foot]");
    const stays = (node as unknown as { ownerDocument: { defaultView: { getComputedStyle(el: unknown): { position: string } } } }).ownerDocument.defaultView.getComputedStyle(foot).position === "sticky";
    const inFoot = new Set(stays ? foot!.querySelectorAll("button") : []);
    return [...root.querySelectorAll('label, button, input:not([type="radio"]):not([type="file"])')].flatMap((el) => {
      const box = el.getBoundingClientRect();
      if (box.height === 0) return [];
      // A foot that stays in view stands on the screen as the page scrolls under it.
      return [{ words: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40), top: inFoot.has(el) ? box.top : box.top - from, height: box.height }];
    });
  });
}

/** The places once they hold still, since the room's uploaded maps and the server's answer on moving maps draw a moment after the form. */
async function settled(form: Locator): Promise<Awaited<ReturnType<typeof places>>> {
  let last = "";
  return waitFor("the form to hold still", async () => {
    const now = await places(form);
    const same = JSON.stringify(now) === last;
    last = JSON.stringify(now);
    if (!same) await dm.waitForTimeout(300);
    return same ? now : null;
  });
}

/** Where what every way has stands: the rows under Kind of scene by their place on the page's sheet, the foot by its place on the screen. */
function sharedPlaces(form: Locator): Promise<Record<string, number>> {
  return form.evaluate((node) => {
    const root = node as unknown as El;
    const one = (selector: string) => [...root.querySelectorAll(selector)][0]!.getBoundingClientRect().top;
    const from = one('[role="radiogroup"][aria-label="Kind of scene"]');
    const win = (node as unknown as { ownerDocument: { defaultView: { getComputedStyle(el: unknown): { position: string } } } }).ownerDocument.defaultView;
    // Where too little of the page would be left over it, the foot ends the page.
    const stays = win.getComputedStyle([...root.querySelectorAll("[data-foot]")][0]).position === "sticky";
    const out: Record<string, number> = stays ? { foot: one("[data-foot]") } : {};
    for (const [what, selector] of [["Name", 'input[aria-label="Scene name"]'], ["Grid", 'input[value="hexRows"]'], ["Players see", '[role="radiogroup"]:has(input[value="reveal"])']] as const) {
      if ([...root.querySelectorAll(selector)].length > 0) out[what] = one(selector) - from;
    }
    return out;
  });
}

async function openSearch(): Promise<void> {
  const sheet = dm.locator("dialog[data-search-sheet]");
  if ((await sheet.count()) === 0) await dm.keyboard.press("ControlOrMeta+k");
  await sheet.waitFor();
}

/** Types `text` in the room search and waits for New map image to be its first row. */
async function firstIsNewMapImage(text: string): Promise<void> {
  await openSearch();
  await dm.locator("[data-search-field]").fill(text);
  let first: string | null = null;
  await waitFor(`"${text}" has New map image first`, async () => {
    first = await dm.locator("[data-search-row]").first().getAttribute("data-search-row", { timeout: 1_000 }).catch(() => null);
    return first === NEW_MAP_IMAGE || null;
  }, 8_000).catch(() => assert.fail(`"${text}" has ${first} first`));
}

/** Waits for Map image to be picked with focus on it, as the search leaves it, with its form shown. */
async function onMapImage(form: Locator): Promise<void> {
  const radio = kindRadio(form, "Map image");
  await waitFor("focus on Map image", async () => (await radio.evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === (el as unknown))) || null, 8_000);
  assert.equal(await radio.isChecked(), true, "Map image is picked");
  await form.getByRole("button", { name: "Paste an image" }).waitFor();
}

/** Whether Map builder is the tool in hand, by its own button or by Setup's where the bar folds it in. */
const builderOn = (): Promise<boolean> =>
  dm.locator('nav[aria-label="Tools"] button[data-active="true"]').evaluateAll((els) => els.some((el) => ((el as unknown as El).getAttribute("aria-label") ?? (el as unknown as El).textContent ?? "").includes("Map builder")));

describe("fe-newscene: New scene's page", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: WIDE });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    if (run.roomId && dmContext) {
      try {
        const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("fe10new-0. a DM in a new room", async () => {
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
    assert.equal(dmSocket.state!.meta.settings.newScenePlayers, "explore", "so a map image steps down, and says why");
  });

  test("fe10new-1. no Players see or Grid choice moves a control of the form, for any kind, size or interface size", async () => {
    const moved: string[] = [];
    const lines: string[] = [];
    for (const size of SIZES) {
      for (const scale of SCALES) {
        await reopenAt(size, scale);
        const form = await newSceneForm();
        const at = `${size.width}x${size.height}@${scale * 100}`;
        let shared: Awaited<ReturnType<typeof sharedPlaces>> | null = null;
        for (const kind of KINDS) {
          await kindRadio(form, kind).check();
          const see = form.getByRole("radiogroup", { name: "Players see", exact: true });
          const cards = await see.getByRole("radio").count();
          assert.equal(cards, 4, `${at} ${kind}: three choices and Like`);
          const start = await settled(form);
          // What every way has stands where it stood, and a way's own needs change in their own room.
          const now = await sharedPlaces(form);
          shared ??= now;
          for (const [what, top] of Object.entries(now)) if (Math.abs(top - shared[what]!) > (what === "foot" ? FOOT_ROUNDS : 0.25)) moved.push(`${at} ${kind}: ${what} by ${(top - shared[what]!).toFixed(2)} px`);
          assert.ok(start.some((c) => c.words.startsWith(kind === "Dungeon" ? "Generate a dungeon" : kind === "Map image" ? "Upload and create" : "Create")), `${at} ${kind}: ${start.map((c) => c.words).join(", ")}`);
          const hold = async (choice: string) => {
            const now = await places(form);
            assert.equal(now.length, start.length, `${at} ${kind}, ${choice}: a control came or went`);
            now.forEach((c, i) => {
              const by = Math.max(Math.abs(c.top - start[i]!.top), Math.abs(c.height - start[i]!.height));
              if (by > FOOT_ROUNDS || (by > 0.25 && !FOOT.test(c.words))) moved.push(`${at} ${kind}, ${choice}: ${c.words} by ${by.toFixed(2)} px`);
            });
          };
          for (let i = 0; i < cards; i++) {
            await see.getByRole("radio").nth(i).check();
            await hold(`card ${i + 1}`);
          }
          for (const grid of GRIDS) {
            await form.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: grid, exact: true }).check();
            await hold(grid);
            if (grid === "Hex columns") {
              const found = alignmentLines(await measureAlignment(form), `${at} ${kind}`);
              if (found.length > 0 || (scale === 1 && size.width !== 320)) await shots.take(dm, `fe10new-${size.width}-${scale * 100}-${kind.replace(" ", "-").toLowerCase()}`);
              lines.push(...found);
            }
          }
        }
        // One line box for the word, so "Dungeon" is never broken inside.
        const rows = await kindOf(form)
          .locator("label")
          .filter({ hasText: "Dungeon" })
          .evaluate((node) => {
            type Words = { nodeValue: string | null };
            const label = node as unknown as { ownerDocument: { createTreeWalker(n: unknown, what: number): { nextNode(): Words | null }; createRange(): { selectNodeContents(n: unknown): void; getClientRects(): Iterable<{ top: number; width: number }> } } };
            const range = label.ownerDocument.createRange();
            const words = label.ownerDocument.createTreeWalker(node, 4);
            for (let w = words.nextNode(); w; w = words.nextNode()) if (w.nodeValue?.includes("Dungeon")) range.selectNodeContents(w);
            return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
          });
        assert.equal(rows, 1, `${at}: Dungeon stands on one line`);
        // A file that makes the scene leaves the fields out, and the foot still stands where the last way had it.
        const foot = (await sharedPlaces(form)).foot;
        await form.getByRole("radio", { name: "VTT file", exact: true }).check();
        const after = (await sharedPlaces(form)).foot;
        if (foot !== undefined && after !== undefined && Math.abs(after - foot) > FOOT_ROUNDS) moved.push(`${at} VTT file: foot by ${(after - foot).toFixed(2)} px`);
        const found = alignmentLines(await measureAlignment(form), `${at} VTT file`);
        if (found.length > 0 || (scale === 1 && size.width !== 320)) await shots.take(dm, `fe10new-${size.width}-${scale * 100}-vtt-file`);
        lines.push(...found);
        await form.getByRole("button", { name: "Cancel", exact: true }).click();
      }
    }
    assert.deepEqual(moved, []);
    assert.deepEqual(lines, []);
  });

  test("fe10new-1b. a second tap where New scene, Cancel or Create stood does nothing, Back keeps the form, and Cancel clears it", async () => {
    const twice = async (at: Locator) => {
      const box = (await at.boundingBox())!;
      const point = [box.x + box.width / 2, box.y + box.height / 2] as const;
      await dm.mouse.click(...point);
      // Slow enough for the page to have changed, as a second tap finds it.
      await dm.waitForTimeout(120);
      await dm.mouse.click(...point);
    };
    for (const size of [WIDE, { width: 390, height: 844 }]) {
      const at = `${size.width} px`;
      await reopenAt(size, 1);
      let form = await newSceneForm();
      const add = dm.getByRole("button", { name: "New scene…", exact: true });
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
      await add.waitFor();
      const before = scenes().length;
      await add.scrollIntoViewIfNeeded();
      await twice(add);
      await form.waitFor();
      assert.equal(await kindRadio(form, "Battle mat").isChecked(), true, `${at}: opened as it is, whatever stood under the second tap`);
      assert.deepEqual([scenes().length, await dm.getByRole("dialog").filter({ visible: true }).count()], [before, size === WIDE ? 0 : 1], `${at}: nothing else opened`);

      await form.getByRole("textbox", { name: "Scene name" }).fill("Kept");
      await kindRadio(form, "Builder").check();
      await dm.getByRole("button", { name: "Back to Scenes", exact: true }).filter({ visible: true }).click();
      await add.waitFor();
      await waitFor("focus on New scene", async () => (await add.evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === (el as unknown))) || null, 2_000);
      await dm.waitForTimeout(600);
      form = await newSceneForm();
      assert.equal(await form.getByRole("textbox", { name: "Scene name" }).inputValue(), "Kept", `${at}: Back keeps the form`);
      assert.equal(await kindRadio(form, "Builder").isChecked(), true);

      const shown = dmSocket.you?.sceneId;
      await dm.waitForTimeout(600);
      await twice(form.getByRole("button", { name: "Cancel", exact: true }));
      await add.waitFor();
      await dm.waitForTimeout(300);
      assert.deepEqual([scenes().length, dmSocket.you?.sceneId, await form.count()], [before, shown, 0], `${at}: Cancel's second tap reached the list`);
      form = await newSceneForm();
      assert.equal(await form.getByRole("textbox", { name: "Scene name" }).inputValue(), "", `${at}: Cancel clears the form`);

      await dm.waitForTimeout(600);
      await twice(form.getByRole("button", { name: "Create", exact: true }));
      await waitFor("the new mat", () => scenes().length > before || null);
      await dm.waitForTimeout(500);
      assert.equal(scenes().length, before + 1, `${at}: one scene from two taps`);
      assert.equal(await dm.getByRole("alert").filter({ visible: true }).count(), 0, `${at}: no question about the players`);
    }
  });

  test("fe10new-1c. another tab, or the sheet closed, keeps what is filled in, and Scenes opens on it again", async () => {
    for (const size of [WIDE, { width: 390, height: 844 }]) {
      const at = `${size.width} px`;
      await reopenAt(size, 1);
      const away = async () => {
        await dm.waitForTimeout(600);
        if (size === WIDE) return openSideTab(dm, "Characters");
        await dm.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]').getByRole("button", { name: "Close Scenes", exact: true }).click();
        await dm.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]').waitFor({ state: "detached" });
      };
      const back = async () => {
        if (size === WIDE) return openSideTab(dm, "Scenes");
        await dm.locator('button[title="Panels"]').click();
        await dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Scenes( ?\d+ unread)?$/ }).click();
      };
      const form = await newSceneForm();
      const list = dm.getByRole("button", { name: "New scene…", exact: true });
      await kindRadio(form, "Builder").check();
      await away();
      await back();
      await list.waitFor();
      assert.equal(await form.count(), 0, `${at}: a kind picked and nothing filled in opens on the list`);

      await newSceneForm();
      await kindRadio(form, "Builder").check();
      await form.getByRole("textbox", { name: "Scene name" }).fill("Cave of the Owl");
      // Whatever grid the room starts its scenes on, the size is typed in squares.
      await form.getByRole("radio", { name: "Squares", exact: true }).check();
      await form.getByRole("textbox", { name: "Squares across", exact: true }).fill("12");
      await form.getByRole("radio", { name: "Hex rows", exact: true }).check();
      await away();
      await back();
      await form.waitFor();
      assert.equal(await form.getByRole("textbox", { name: "Scene name" }).inputValue(), "Cave of the Owl", `${at}: the name`);
      assert.equal(await kindRadio(form, "Builder").isChecked(), true, `${at}: the kind`);
      assert.equal(await form.getByRole("textbox", { name: "Across", exact: true }).inputValue(), "12", `${at}: the size`);
      assert.equal(await form.getByRole("radio", { name: "Hex rows", exact: true }).isChecked(), true, `${at}: the grid`);

      await dm.waitForTimeout(600);
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
      await list.waitFor();
      await away();
      await back();
      await list.waitFor();
      assert.equal(await form.count(), 0, `${at}: Cancel lets it go`);
    }
  });

  test("fe10new-2. a search for map or add a map picks Map image, on an idle form and while a map uploads, whose upload goes on", async () => {
    await reopenAt(WIDE, 1);
    await firstIsNewMapImage("map");
    await firstIsNewMapImage("add a map");
    await dm.keyboard.press("Enter");
    const form = await newSceneForm();
    await onMapImage(form);
    await shots.take(dm, "fe10new-search-map-image");

    const file = path.join(work, "cellar_12x9.png");
    await sharp({ create: { width: 12 * 70, height: 9 * 70, channels: 3, background: { r: 96, g: 90, b: 80 } } }).png().toFile(file);
    await form.locator('input[type="file"]').first().setInputFiles(file);
    const known = new Set(scenes().map((s) => s.id));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    let sent: Promise<void> = Promise.resolve();
    const hold = (route: Route) => {
      asked++;
      sent = gate.then(() => route.continue());
      return sent;
    };
    await dm.route(MAP_UPLOAD, hold);
    try {
      await form.getByRole("button", { name: "Upload and create" }).click();
      await waitFor("the upload under way", () => asked > 0 || null);
      await firstIsNewMapImage("add a map");
      await dm.keyboard.press("Enter");
      await onMapImage(form);
      assert.equal(await form.locator('button[aria-busy="true"]').count(), 1, "the form is still sending the map");
      await shots.take(dm, "fe10new-search-uploading");
    } finally {
      release();
      await sent;
      await dm.unroute(MAP_UPLOAD, hold);
    }
    const made = await waitFor("the uploaded map's scene", () => scenes().find((s) => !known.has(s.id)), 30_000);
    assert.equal(asked, 1, "one upload");
    assert.ok(made.map, "with its map");
    await waitFor("the DM on it", () => (dmSocket.you?.sceneId === made.id ? true : null), 30_000);
  });

  test("fe10new-2b. a map on its way to the scene on screen goes on while New scene shows, by its button or by a search, and lands", async () => {
    const sceneId = dmSocket.you!.sceneId!;
    const mapNow = () => scenes().find((s) => s.id === sceneId)?.map?.assetId;
    const was = mapNow();
    assert.ok(was, "the scene of the test before has its map");
    const file = path.join(work, "cellar-wet_12x9.png");
    await sharp({ create: { width: 12 * 70, height: 9 * 70, channels: 3, background: { r: 60, g: 90, b: 120 } } }).png().toFile(file);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    let failed = 0;
    let sent: Promise<void> = Promise.resolve();
    const hold = (route: Route) => {
      asked++;
      sent = gate.then(() => route.continue()).catch(() => void failed++);
      return sent;
    };
    await openSideTab(dm, "Scenes");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
    const group = await openSceneGroup(panel, "Map and grid");
    await dm.route(MAP_UPLOAD, hold);
    try {
      await group.getByRole("button", { name: "Replace map image", exact: true }).setInputFiles(file);
      await waitFor("the upload under way", () => asked > 0 || null);
      const form = await newSceneForm();
      assert.equal(await group.isVisible(), false, "New scene's form stands alone");
      await form.getByRole("textbox", { name: "Scene name" }).fill("Kept meanwhile");
      await dm.getByRole("button", { name: "Back to Scenes", exact: true }).filter({ visible: true }).click();
      await group.getByText("Uploading…", { exact: true }).filter({ visible: true }).first().waitFor();
      const heard = group.getByRole("status").filter({ hasText: "Uploading" });
      await heard.first().waitFor({ state: "attached" });
      assert.equal(await heard.count(), 1, "a screen reader hears the upload once, from its button");
      await firstIsNewMapImage("add a map");
      await dm.keyboard.press("Enter");
      await onMapImage(form);
      release();
      await waitFor("the new map on the scene", () => (mapNow() !== was ? true : null), 30_000);
      assert.deepEqual([asked, failed], [1, 0], "one upload, sent whole");
      assert.equal(await form.getByRole("textbox", { name: "Scene name" }).inputValue(), "Kept meanwhile", "and the form is as it was");
      await dm.waitForTimeout(600);
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
    } finally {
      release();
      await sent;
      await dm.unroute(MAP_UPLOAD, hold);
    }
  });

  test("fe10new-2c. a map that fails after the players came to its scene says why, under the button that asks before another one", async () => {
    const sceneId = dmSocket.you!.sceneId!;
    const { name } = scenes().find((s) => s.id === sceneId)!;
    const file = path.join(work, "cellar-dry_12x9.png");
    await sharp({ create: { width: 12 * 70, height: 9 * 70, channels: 3, background: { r: 150, g: 120, b: 60 } } }).png().toFile(file);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    const refuse = async (route: Route) => {
      asked++;
      await gate;
      await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: "unreadable" }) });
    };
    await openSideTab(dm, "Scenes");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
    const group = await openSceneGroup(panel, "Map and grid");
    // The browser logs the answer that this test gives the upload.
    dmConsole.allow.push(/status of 422 .*kind=map/);
    await dm.route(MAP_UPLOAD, refuse);
    try {
      await group.getByRole("button", { name: "Replace map image", exact: true }).setInputFiles(file);
      await waitFor("the upload under way", () => asked > 0 || null);
      await panel.getByRole("button", { name: `Move players to ${name}`, exact: true }).click();
      const anyway = panel.getByRole("button", { name: "Move anyway", exact: true });
      await waitFor("the players on it", async () => {
        if (dmSocket.state?.meta.playerSceneId === sceneId) return true;
        if (await anyway.isVisible()) await anyway.click();
        return null;
      });
      await group.getByText("The players are on this scene. They see the new image as soon as it uploads.", { exact: true }).waitFor();
      release();
      await group.getByRole("button", { name: "Replace map image…", exact: true }).waitFor();
      await group.getByText("That image could not be read. It may be damaged.", { exact: true }).waitFor();
      await shots.take(dm, "fe10new-map-failed-players-here");
      assert.equal(await group.getByRole("button", { name: "Choose the image", exact: true }).count(), 0, "another one waits for the question");
    } finally {
      release();
      await dm.unroute(MAP_UPLOAD, refuse);
    }
  });

  test("fe10new-3. New map image, in a phone's Setup menu and in the Tools menu of a short window, opens New scene with Map image picked and focused", async () => {
    const nav = dm.locator('nav[aria-label="Tools"]');
    for (const [size, scale, title] of [[{ width: 390, height: 844 }, 1, "Setup tools"], [{ width: 1440, height: 650 }, 2, "Tools"]] as const) {
      await reopenAt(size, scale);
      if (title === "Setup tools") await nav.getByRole("button", { name: /^Setup tools/ }).click();
      else {
        // Of the pair, the second button picks its tool, and opens Tools once that tool is in use.
        const second = nav.locator("button[data-active]").nth(1);
        if ((await second.getAttribute("data-active")) !== "true") await second.click();
        await second.click();
      }
      const menu = dm.getByRole("menu", { name: title, exact: true });
      await menu.waitFor();
      await shots.take(dm, `fe10new-menu-${title === "Tools" ? "tools" : "setup"}`);
      await menu.getByRole("menuitem", { name: "New map image", exact: true }).click();
      await menu.waitFor({ state: "detached" });
      const form = await newSceneForm();
      await onMapImage(form);
      await shots.take(dm, `fe10new-from-${title === "Tools" ? "tools" : "setup"}`);
      if (title === "Setup tools") {
        const picker = (await form.locator("label").filter({ hasText: "Choose a map image" }).boundingBox())!;
        const bar = (await nav.boundingBox())!;
        assert.ok(picker.y + picker.height <= bar.y, `the picker shows without a scroll: it ends at ${picker.y + picker.height}, the sheet at ${bar.y}`);
      }
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
    }
  });

  test("fe10new-4. the Dungeon kind makes a dungeon on squares, hex rows and hex columns, with the notice and Map builder on", async () => {
    for (const [grid, shape] of [["Squares", undefined], ["Hex rows", "hexRows"], ["Hex columns", "hexColumns"]] as const) {
      await reopenAt(WIDE, 1);
      const form = await newSceneForm();
      await kindRadio(form, "Dungeon").check();
      const name = `Crypt on ${grid.toLowerCase()}`;
      await form.getByRole("textbox", { name: "Scene name", exact: true }).fill(name);
      await form.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: grid, exact: true }).check();
      await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).click();
      const dialog = dm.getByRole("dialog", { name: "Generate a dungeon" });
      await dialog.getByRole("radio", { name: "Small", exact: true }).check();
      const known = new Set(scenes().map((s) => s.id));
      await dialog.getByRole("button", { name: "Make the scene", exact: true }).click({ timeout: 60_000 });
      await dialog.waitFor({ state: "detached", timeout: 60_000 });
      const made = await waitFor("the dungeon's scene", () => scenes().find((s) => !known.has(s.id)), 30_000);
      assert.deepEqual([made.name, made.gridShape], [name, shape]);
      await waitFor("the DM on it", () => (dmSocket.you?.sceneId === made.id ? true : null), 30_000);
      await waitFor("Map builder in hand", async () => (await builderOn()) || null);
      await dm.locator("[data-rvtt-arrival]").getByText(`Only you see ${name}.`, { exact: false }).first().waitFor();
      await shots.take(dm, `fe10new-dungeon-${shape ?? "squares"}`);
    }
  });

  test("fe10new-5. no console errors", () => {
    assert.deepEqual(dmConsole.errors, []);
  });
});
