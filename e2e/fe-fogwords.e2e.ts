import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import sharp from "sharp";
import { uuidv7 } from "#shared/ids.ts";
import { ratio } from "./helpers/contrast.ts";
import { pointerText } from "./helpers/pointerText.ts";
import { assertCanvasAt, ConsoleWatch, openPage, openSideTab, OpSocket, pickOption, pickTool, Shots, SocketWatch, sideTabName, sleep, startServer, waitFor, type Server } from "./harness.ts";

/**
 * The DM's fog, told apart and put in words (fresh-eyes batch 10, FE-35).
 *
 * Thin stripes lie over the ground players don't have, on the DM's board
 * alone. The page's pixels are read with the stripes and with their node
 * hidden: they repeat every 14 CSS px at every zoom, change nothing between
 * them or on shown ground, stay off a visible creature, move with the
 * ground in a pan that works nothing out again (ffw-1 to ffw-3), and
 * follow a reveal, its hiding and the Line up grid tool (ffw-4). A player's
 * page, the TV and a preview hold no stripes, only opaque fog (ffw-5), and
 * Isometric and hexes have them too (ffw-6).
 *
 * The Fog tool's line says what players get before what a drag does, whole
 * on a 320 px phone at 130%, and with no connection says when edits go out
 * (ffw-7). A press that changes their fog at once says what they have now
 * until the next gesture (ffw-8).
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus eighty-six. The other
 * environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 86;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const COMPUTER = { width: 1440, height: 900 };
const BOUNDS = { w: 24, h: 18 };
/** The west half is shown, so the fog's edge is the scene's middle, which `place` puts on a whole pixel at the board's middle. */
const SHOWN = { x: 0, y: 0, w: 12, h: 18 };
/** The pixels read, about the board's middle, in CSS px. It fits inside the scene at 23 px a square. */
const WINDOW = { width: 360, height: 300 };
/** CSS px from one stripe to the next along a row. */
const SPACING = 14;
/** Device pixels to a CSS px, on every computer page here. */
const RATIO = 2;
/**
 * How far a stripe's edge pixels may stray from one row to another, of 255.
 * Chrome without a graphics card shades the same edge up to 9 apart on
 * different rows. A row one pixel out of place is 32 or more apart somewhere.
 */
const EDGE_SHADE = 12;
/** theme.color.fog, as a player sees it: opaque. */
const FOG: Rgb = [13, 13, 18];
/** The page's hook that picks the view (client/canvas/relief/isoTest.ts), and receipts that stay until something takes them away. */
const HOOKS = "globalThis.__rvttIsoTest = true; globalThis.rvttSaidMs = 600000;";

type Rgb = [number, number, number];
type Pixels = { data: Buffer; width: number; height: number };

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fogwords-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const consoles = { dm: new ConsoleWatch("dm"), pat: new ConsoleWatch("pat"), tv: new ConsoleWatch("tv"), phone: new ConsoleWatch("phone") };
const run = { roomId: "", roomName: `E2E fog words ${new Date().toISOString().slice(0, 19)}`, password: "", black: uuidv7(), creatures: uuidv7(), hexes: uuidv7() };

// ------------------------------------------------------------ the board

type Node = { getAttr(name: string): unknown; visible(on?: boolean): boolean };
type Stage = {
  width(): number;
  height(): number;
  visible(): boolean;
  find(f: (n: Node) => boolean): Node[];
  position(p: { x: number; y: number }): void;
  scale(p: { x: number; y: number }): void;
  draw(): void;
  container(): { getBoundingClientRect(): { left: number; top: number }; closest(selector: string): unknown };
};
type BoardPage = { Konva: { stages: Stage[] } };

/**
 * Puts the Top-down board at `zoom` with the scene's middle at its own,
 * moved by `by`, on whole pixels, and gives that middle on the page. Set
 * straight on Konva's stage, as a pinch or a wheel leaves it. `bare` checks
 * that nothing else on the page lies over the window read. The TV's clear
 * sheet, which takes its presses, does.
 */
async function place(page: Page, zoom: number, by = { x: 0, y: 0 }, bare = true): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(
    ([scale, w, h, dx, dy]) => {
      const stage = (globalThis as unknown as BoardPage).Konva.stages.find((s) => s.visible() && s.width() > 0 && !s.container().closest("dialog"));
      if (!stage) throw new Error("no board on screen");
      const mid = { x: Math.round(stage.width() / 2), y: Math.round(stage.height() / 2) };
      stage.scale({ x: scale, y: scale });
      stage.position({ x: Math.round(mid.x - (w / 2) * scale) + dx, y: Math.round(mid.y - (h / 2) * scale) + dy });
      stage.draw();
      const box = stage.container().getBoundingClientRect();
      return { x: box.left + mid.x, y: box.top + mid.y };
    },
    [zoom, BOUNDS.w, BOUNDS.h, by.x, by.y] as const,
  );
  if (bare) for (const x of [-1, 1]) for (const y of [-1, 1]) await assertCanvasAt(page, { x: at.x + (x * WINDOW.width) / 2, y: at.y + (y * WINDOW.height) / 2 });
  return at;
}

/** How many stripes nodes the page's boards hold, those in a dialog (a preview) or those outside one. */
function stripes(page: Page, where: "board" | "dialog" = "board"): Promise<number> {
  return page.evaluate((inDialog) => {
    const stages = (globalThis as unknown as BoardPage).Konva.stages.filter((s) => (s.container().closest("dialog") !== null) === inDialog);
    return stages.reduce((n, s) => n + s.find((k) => k.getAttr("stripesVersion") !== undefined).length, 0);
  }, where === "dialog");
}

function showStripes(page: Page, on: boolean): Promise<void> {
  return page.evaluate((show) => {
    for (const s of (globalThis as unknown as BoardPage).Konva.stages) {
      for (const n of s.find((k) => k.getAttr("stripesVersion") !== undefined)) n.visible(show);
      if (s.width() > 0) s.draw();
    }
  }, on);
}

/** The page's pixels in WINDOW about `at`, in device pixels. */
async function grab(page: Page, at: { x: number; y: number }): Promise<Pixels> {
  const png = await page.screenshot({ clip: { x: at.x - WINDOW.width / 2, y: at.y - WINDOW.height / 2, ...WINDOW }, scale: "device" });
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** The window with the stripes, and with their node hidden. */
async function both(page: Page, at: { x: number; y: number }): Promise<{ on: Pixels; off: Pixels }> {
  const on = await grab(page, at);
  await showStripes(page, false);
  const off = await grab(page, at);
  await showStripes(page, true);
  return { on, off };
}

function pixel(p: Pixels, x: number, y: number): Rgb {
  const i = (y * p.width + x) * 4;
  return [p.data[i]!, p.data[i + 1]!, p.data[i + 2]!];
}

const apart = (a: Rgb, b: Rgb) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/** How many of a box's pixels differ between two windows, as a share. The box is in CSS px from the window's middle. */
function changed(a: Pixels, b: Pixels, box: { x: number; y: number; w: number; h: number }): number {
  let n = 0;
  const x0 = Math.round((box.x + WINDOW.width / 2) * RATIO);
  const y0 = Math.round((box.y + WINDOW.height / 2) * RATIO);
  const [w, h] = [Math.round(box.w * RATIO), Math.round(box.h * RATIO)];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (apart(pixel(a, x, y), pixel(b, x, y)) > 0) n++;
  return n / (w * h);
}

/** The window's halves about the fog's edge. */
const WEST = { x: -WINDOW.width / 2, y: -WINDOW.height / 2, w: WINDOW.width / 2, h: WINDOW.height };
const EAST = { x: 0, y: -WINDOW.height / 2, w: WINDOW.width / 2, h: WINDOW.height };

/** Puts the players and the DM on a scene, and waits for its fog on the DM's board. */
async function goTo(sceneId: string): Promise<void> {
  await ops.send({ t: "room.setPlayerScene", sceneId });
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await boardReady(dm);
}

async function boardReady(page: Page): Promise<void> {
  await page.locator(".konvajs-content").first().waitFor();
  await waitFor("the board with its fog", () =>
    page.evaluate(() => (globalThis as unknown as Partial<BoardPage>).Konva?.stages.some((s) => s.width() > 0 && s.find((n) => n.getAttr("fogVersion") !== undefined).length > 0) || null),
  );
  // The first fit follows the bars, which settle once measured.
  await sleep(500);
}

// ------------------------------------------------------------ the line

const line = (page: Page) => page.locator('[data-options-line="shown"]').first();

async function says(page: Page, words: string, ms = 8_000): Promise<void> {
  let last = "";
  await waitFor(`the line "${words}"`, async () => ((last = (await line(page).textContent()) ?? "") === words ? true : null), ms).catch(() => assert.equal(last, words));
}

/** Every state's words, the first sentence and what follows it, as features/fog/Options.tsx `fogLine` writes them. */
const GESTURE = "Drag a rectangle.";
const WORDS: readonly { first: string; then: string; receipt?: true }[] = [
  ...["Edits stay in your draft.", "Players don't see your draft.", "Players see each edit now.", "Players keep what's in sight.", "Players aren't on this map.", "Players can't see this floor yet.", "Players on this floor see it.", "Players see black for now."].map((first) => ({ first, then: GESTURE })),
  { first: "No connection.", then: `Edits go out once you're back online. ${GESTURE}` },
  ...["Map cleared.", "Map fogged.", "Draft applied."].flatMap((first) => ["Players aren't on this map.", "Players can't see this floor yet.", "Players on this floor see it.", "Players see black for now."].map((then) => ({ first, then, receipt: true as const }))),
  { first: "Draft applied.", then: "Players keep what's in sight.", receipt: true },
  ...["Players see the whole map.", "Players see none of this map.", "Players have your changes."].map((first) => ({ first, then: "", receipt: true as const })),
];

/**
 * How far the first `whole` letters of `words` would reach past what shows
 * of them on the page's line, in px, the ellipsis taken off where the line
 * is cut. The words stand in the line's own text for the measure alone.
 */
function cutBy(page: Page, words: string, whole: number): Promise<number> {
  return line(page).evaluate(
    (el, [text, n]) => {
      type Rect = { left: number; right: number; width: number };
      type Span = { scrollWidth: number; clientWidth: number; firstChild: { data: string }; getBoundingClientRect(): Rect };
      type Doc = { createRange(): { setStart(n: unknown, i: number): void; setEnd(n: unknown, i: number): void; getBoundingClientRect(): Rect }; createElement(t: "canvas"): { getContext(k: "2d"): { font: string; measureText(s: string): { width: number } } } };
      const g = globalThis as unknown as { document: Doc; getComputedStyle(e: unknown): { font: string } };
      const span = (el as unknown as { querySelector(s: string): Span }).querySelector("span");
      const own = span.firstChild.data;
      span.firstChild.data = text;
      try {
        const range = g.document.createRange();
        range.setStart(span.firstChild, 0);
        range.setEnd(span.firstChild, n);
        const box = span.getBoundingClientRect();
        const ink = g.document.createElement("canvas").getContext("2d");
        ink.font = g.getComputedStyle(span).font;
        const dots = span.scrollWidth > span.clientWidth ? (ink.measureText("…").width * box.width) / span.clientWidth : 0;
        return range.getBoundingClientRect().right - (box.right - dots);
      } finally {
        span.firstChild.data = own;
      }
    },
    [words, whole] as const,
  );
}

/** Presses Fog all or Reveal all, in the row or behind ⋯, and once more where it asks. */
async function confirm(label: "Fog all" | "Reveal all"): Promise<void> {
  const bar = dm.getByRole("toolbar", { name: "Fog options" });
  let scope: Locator = bar.locator("[data-options-row]");
  const own = scope.getByRole("button", { name: label, exact: true });
  const more = bar.getByRole("button", { name: "More options" });
  // The row draws once it has measured its room, with the button or with ⋯.
  await own.or(more).first().waitFor();
  if ((await own.count()) === 0) {
    await more.click();
    scope = dm.getByRole("dialog", { name: "More Fog options" });
  }
  await scope.getByRole("button", { name: label, exact: true }).click();
  await scope.getByRole("button", { name: await pointerText(scope, `Tap again: ${label.toLowerCase()}`) }).click();
}

describe("raccoon-vtt: the DM's fog, striped and in words", { timeout: 420_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: COMPUTER, deviceScaleFactor: RATIO });
    // What a pan must not do again: write the mask, or make the stripes' tile.
    await dmContext.addInitScript(`${HOOKS}
      globalThis.fogWork = 0;
      const proto = CanvasRenderingContext2D.prototype;
      for (const name of ["putImageData", "createPattern"]) {
        const own = proto[name];
        proto[name] = function (...args) { globalThis.fogWork++; return own.apply(this, args); };
      }`);
    dm = await dmContext.newPage();
    consoles.dm.attach(dm);
    await dmSocket.attach(dmContext, dm);
    patContext = await browser.newContext({ viewport: COMPUTER, deviceScaleFactor: RATIO });
    await patContext.addInitScript(HOOKS);
  });

  after(async () => {
    ops?.close();
    if (run.roomId && dmContext) {
      try {
        await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("ffw-0. a room with a black scene, one with creatures and one of hexes, each half revealed", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    const { ticket } = (await joined.json()) as { ticket: string };
    await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });

    // No grid lines, so on the black scene a stripe is all there is to tell two pixels of hidden ground apart.
    const base = { bounds: BOUNDS, background: "#000000", grid: { show: false, color: "#ffffff", opacity: 0.2, lineWidth: 1 }, fogEnabled: true };
    await ops.send({ t: "scene.create", scene: { ...base, id: run.black, name: "Black" } });
    await ops.send({ t: "scene.create", scene: { ...base, id: run.creatures, name: "Creatures" } });
    await ops.send({ t: "scene.create", scene: { ...base, id: run.hexes, name: "Hexes", gridShape: "hexRows" } });
    for (const sceneId of [run.black, run.creatures, run.hexes]) await ops.send({ t: "fog.live", sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", ...SHOWN } }] });
    const actor = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    // Two large creatures on hidden ground, inside the window at 46 px a square: the guard players could see, the lurker the DM hid.
    for (const [name, y, visibility] of [["Guard", 6, "all"], ["Lurker", 9, "dm"]] as const) {
      await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.creatures, kind: "monster", name, size: "large", x: 13, y, disposition: "neutral", visibility, actor: { inline: actor } } });
    }
  });

  test("ffw-1. on the DM's board the stripes stand 14 px apart at every zoom, lean down to the right, read at 2:1 on black, and change nothing else", async () => {
    await goTo(run.black);
    for (const zoom of [23, 46, 92]) {
      const { on, off } = await both(dm, await place(dm, zoom));
      assert.equal(changed(on, off, WEST), 0, `${zoom}: shown ground, the soft edge with it, is today's to the pixel`);
      const share = changed(on, off, EAST);
      assert.ok(share > 0.08 && share < 0.35, `${zoom}: stripes cover ${(share * 100).toFixed(1)}% of hidden ground, and the rest is today's to the pixel`);
      const step = SPACING * RATIO;
      // Each row is the first one moved right by a pixel a row. Held to the first and not to the one above, small steps can't add up to another slope.
      const first = on.width / 2;
      for (let y = 1; y < on.height; y++) {
        for (let x = first; x < on.width; x++) {
          const above = first + ((((x - first - y) % step) + step) % step);
          assert.ok(apart(pixel(on, x, y), pixel(on, above, 0)) <= EDGE_SHADE, `${zoom}: a stripe runs down to the right at ${x},${y}`);
        }
      }
      let brightest: Rgb = [0, 0, 0];
      for (let y = 0; y < on.height - 1; y += 7) {
        for (let x = first; x < on.width - step; x++) {
          const at = pixel(on, x, y);
          assert.ok(apart(at, pixel(on, x + step, y)) <= 1, `${zoom}: the row repeats after ${SPACING} px at ${x},${y}`);
          if (at[0] > brightest[0]) brightest = at;
        }
        const row = Array.from({ length: step }, (_, i) => pixel(on, on.width / 2 + i, y)[0]);
        assert.ok(Math.max(...row) - Math.min(...row) > 30, `${zoom}: each ${SPACING} px of row ${y} holds a stripe`);
      }
      const ground = pixel(off, on.width - 10, 10);
      const over = ratio({ r: brightest[0], g: brightest[1], b: brightest[2], a: 1 }, { r: ground[0], g: ground[1], b: ground[2], a: 1 });
      assert.ok(over >= 2, `${zoom}: ${over.toFixed(2)}:1 on black`);
      await shots.take(dm, `ffw-1-black-${zoom}`);
    }
  });

  test("ffw-2. a pan takes the stripes along with the ground, and works out neither the mask nor the tile again", async () => {
    const still = await grab(dm, await place(dm, 46));
    const work0 = await dm.evaluate(() => (globalThis as unknown as { fogWork: number }).fogWork);
    const by = { x: 5, y: 3 };
    const moved = await grab(dm, await place(dm, 46, by));
    for (let y = 0; y < still.height - by.y * RATIO; y += 5) {
      for (let x = still.width / 2; x < still.width - by.x * RATIO; x += 3) assert.ok(apart(pixel(still, x, y), pixel(moved, x + by.x * RATIO, y + by.y * RATIO)) <= 1, `the pixel at ${x},${y} went along`);
    }
    for (let i = 0; i < 20; i++) await place(dm, 46, { x: i * 3, y: -i });
    assert.equal(await dm.evaluate(() => (globalThis as unknown as { fogWork: number }).fogWork), work0, "nothing was worked out in 20 more frames of a pan");
  });

  test("ffw-3. no stripe crosses a creature players could see, and they show faintly through one the DM hid", async () => {
    await goTo(run.creatures);
    const { on, off } = await both(dm, await place(dm, 46));
    // Each large creature is a disc of 2 squares. The box is well inside its rim, clear of its badge and of the name above it.
    const art = (y: number) => ({ x: (14 - BOUNDS.w / 2) * 46 - 14, y: (y + 1 - BOUNDS.h / 2) * 46 - 30, w: 34, h: 30 });
    assert.equal(changed(on, off, art(6)), 0, "the guard's art is today's to the pixel");
    assert.ok(changed(on, off, art(9)) > 0.05, "the lurker's lets the stripes through");
    assert.ok(changed(on, off, { x: 142, y: -90, w: 36, h: 60 }) > 0.05, "the ground beside them is striped");
    await shots.take(dm, "ffw-3-creatures");
  });

  test("ffw-4. a reveal takes the stripes away at once and hiding brings them back, and Line up grid shows none", async () => {
    await goTo(run.black);
    const patch = { x: 14, y: 8, w: 2, h: 2 };
    const box = { x: (patch.x + 0.5 - BOUNDS.w / 2) * 46, y: (patch.y + 0.5 - BOUNDS.h / 2) * 46, w: 46, h: 46 };
    const striped = async () => {
      const { on, off } = await both(dm, await place(dm, 46));
      return changed(on, off, box) > 0.05;
    };
    assert.equal(await striped(), true);
    for (const mode of ["reveal", "hide"] as const) {
      await ops.send({ t: "fog.live", sceneId: run.black, ops: [{ id: uuidv7(), mode, shape: { kind: "rect", ...patch } }] });
      await waitFor(`the stripes after a ${mode}`, async () => ((await striped()) === (mode === "hide") ? true : null));
    }
    await pickTool(dm, "Line up grid");
    await waitFor("no stripes while the grid is lined up", async () => ((await stripes(dm)) === 0 ? true : null));
    await pickTool(dm, "Select");
    await waitFor("the stripes again", async () => ((await stripes(dm)) === 1 ? true : null));
  });

  test("ffw-5. a player's page, the TV and the DM's preview hold no stripes, and their hidden ground is opaque fog", async () => {
    await goTo(run.black);
    const tvContext = await browser.newContext({ viewport: COMPUTER, deviceScaleFactor: RATIO, storageState: await dmContext.storageState() });
    try {
      const pat = await patContext.newPage();
      consoles.pat.attach(pat);
      await pat.goto(`${server.origin}/r/${run.roomId}`);
      await boardReady(pat);
      const tv = await tvContext.newPage();
      consoles.tv.attach(tv);
      const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
      assert.equal(res.status(), 201, await res.text());
      const { code } = (await res.json()) as { code: string };
      await tv.goto(`${server.origin}/display`);
      await tv.getByLabel("Code from the DM's screen").fill(code);
      await tv.getByRole("button", { name: "Connect" }).click();
      await boardReady(tv);
      for (const [who, page] of [["player", pat], ["tv", tv]] as const) {
        assert.equal(await stripes(page), 0, `${who}: no node that could draw stripes`);
        const seen = await grab(page, await place(page, 46, { x: 0, y: 0 }, who !== "tv"));
        for (let y = 0; y < seen.height; y++) for (let x = seen.width / 2; x < seen.width; x++) assert.ok(apart(pixel(seen, x, y), FOG) <= 1, `${who}: opaque fog at ${x},${y}, not ${pixel(seen, x, y).join(" ")}`);
        await shots.take(page, `ffw-5-${who}`);
      }

      await openSideTab(dm, "DM");
      const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
      await panel.getByRole("combobox", { name: "View as a player" }).selectOption({ label: "Pat" });
      await panel.getByRole("button", { name: "View", exact: true }).click();
      const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
      await preview.waitFor();
      await preview.locator(".konvajs-content").first().waitFor();
      await sleep(1_000);
      assert.equal(await stripes(dm, "dialog"), 0, "the preview: no node that could draw stripes");
      assert.equal(await stripes(dm), 1, "while the DM's own board keeps its one");
      await shots.take(dm, "ffw-5-preview");
      await preview.getByRole("button", { name: "Exit", exact: true }).click();
      await preview.waitFor({ state: "detached" });
    } finally {
      await tvContext.close();
    }
  });

  test("ffw-6. hexes and Isometric have the stripes too", async () => {
    await goTo(run.hexes);
    const { on, off } = await both(dm, await place(dm, 46));
    // The rectangle's edge runs along whole hexes here, so ground a hex away from it is read.
    assert.equal(changed(on, off, { ...WEST, w: WEST.w - 60 }), 0, "shown hexes are today's to the pixel");
    assert.ok(changed(on, off, { ...EAST, x: 60, w: EAST.w - 60 }) > 0.08, "hidden hexes are striped");
    await shots.take(dm, "ffw-6-hexes");

    await goTo(run.black);
    await waitFor("the test hook", () => dm.evaluate(() => ("__rvttIsoHook" in globalThis ? true : null)));
    const pick = (view: "topDown" | "isometric") => dm.evaluate((v) => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick(v), view);
    await pick("isometric");
    try {
      await sleep(1_500);
      const box = await waitFor("the board", () => dm.locator(".konvajs-content").filter({ visible: true }).first().boundingBox());
      const mid = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
      const iso = await both(dm, mid);
      const share = changed(iso.on, iso.off, { x: -WINDOW.width / 2, y: -WINDOW.height / 2, w: WINDOW.width, h: WINDOW.height });
      // Half the scene is hidden, whichever way the board is turned.
      assert.ok(share > 0.03 && share < 0.3, `stripes on ${(share * 100).toFixed(1)}% of the window`);
      await shots.take(dm, "ffw-6-isometric");
    } finally {
      await pick("topDown");
    }
  });

  test("ffw-7. the Fog line says what players get first, whole at 390 and 320 px and at 100% and 130% in every state", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await dmContext.storageState() });
    await context.addInitScript(HOOKS);
    const phone = await context.newPage();
    consoles.phone.attach(phone);
    try {
      await ops.send({ t: "room.setPlayerScene", sceneId: run.black });
      const cut: string[] = [];
      for (const width of [390, 320]) {
        for (const scale of [1, 1.3]) {
          const at = `${width} px at ${scale * 100}%`;
          await phone.setViewportSize({ width, height: 844 });
          await openPage(phone, `${server.origin}/r/${run.roomId}`);
          await phone.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
          await phone.reload();
          await boardReady(phone);
          await pickTool(phone, "Fog");
          await says(phone, `Edits stay in your draft. ${GESTURE}`);
          for (const { first, then, receipt } of WORDS) {
            const words = then ? `${first} ${then}` : first;
            // At 100% a receipt that says why shows both of its sentences.
            const whole = receipt && scale === 1 ? words : first;
            const over = await cutBy(phone, words, whole.length);
            if (over > 0.5) cut.push(`${at}: "${whole}" of "${words}" is cut by ${over.toFixed(1)} px`);
          }
          await shots.take(phone, `ffw-7-draft-${width}-${scale * 100}`);
        }
      }
      assert.deepEqual(cut, []);

      await ops.send({ t: "fog.draft", sceneId: run.black, add: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 14, y: 2, w: 2, h: 2 } }] });
      await says(phone, `Players don't see your draft. ${GESTURE}`);
      await ops.send({ t: "fog.discard", sceneId: run.black });
      await says(phone, `Edits stay in your draft. ${GESTURE}`);
      await pickOption(phone, "Fog", "When players see edits", "Live");
      await says(phone, `Players see each edit now. ${GESTURE}`);
      await ops.send({ t: "view.blackout", blackout: true });
      await says(phone, `Players see black for now. ${GESTURE}`);
      await ops.send({ t: "room.setPlayerScene", sceneId: run.creatures });
      await says(phone, `Players aren't on this map. ${GESTURE}`);

      await ops.send({ t: "room.setPlayerScene", sceneId: run.black });
      await ops.send({ t: "view.blackout", blackout: false });
      await says(phone, `Players see each edit now. ${GESTURE}`);
      consoles.phone.expectSocketFailures = true;
      await context.setOffline(true);
      await says(phone, `No connection. Edits go out once you're back online. ${GESTURE}`, 30_000);
      await context.setOffline(false);
      await says(phone, `Players see each edit now. ${GESTURE}`, 30_000);
    } finally {
      await ops.send({ t: "view.blackout", blackout: false });
      await context.close();
    }
  });

  test("ffw-8. Fog all, Reveal all and the draft's Reveal say what players have now, or why they don't see it, until the next press on the map", async () => {
    await goTo(run.black);
    await pickTool(dm, "Fog");
    const draft = `Edits stay in your draft. ${GESTURE}`;
    await says(dm, draft);
    await confirm("Fog all");
    await says(dm, "Players see none of this map.");
    await confirm("Reveal all");
    await says(dm, "Players see the whole map.");
    await shots.take(dm, "ffw-8-reveal-all");
    await ops.send({ t: "view.blackout", blackout: true });
    await says(dm, "Map cleared. Players see black for now.");
    await ops.send({ t: "view.blackout", blackout: false });
    await says(dm, "Players see the whole map.");
    // The fog changed since, so the words would no longer be so.
    await ops.send({ t: "fog.live", sceneId: run.black, ops: [{ id: uuidv7(), mode: "hide", shape: { kind: "rect", x: 12, y: 0, w: 12, h: 18 } }] });
    await says(dm, draft);
    await ops.send({ t: "fog.draft", sceneId: run.black, add: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 14, y: 2, w: 2, h: 2 } }] });
    await says(dm, `Players don't see your draft. ${GESTURE}`);
    await dm.getByRole("toolbar", { name: "Fog options" }).getByRole("button", { name: /^Reveal (to players )?\(1\)/ }).click();
    await says(dm, "Players have your changes.");

    await ops.send({ t: "room.setPlayerScene", sceneId: run.creatures });
    await confirm("Fog all");
    await says(dm, "Map fogged. Players aren't on this map.");
    const at = await place(dm, 46);
    await dm.mouse.move(at.x, at.y);
    await dm.mouse.down();
    try {
      await says(dm, draft);
    } finally {
      await dm.mouse.up();
    }
  });

  test("ffw-9. no console errors", () => {
    for (const watch of Object.values(consoles)) assert.deepEqual(watch.errors, [], watch.label);
  });
});
