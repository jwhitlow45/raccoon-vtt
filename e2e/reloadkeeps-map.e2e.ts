import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, mapCanvasBox, openSideTab, OpSocket, pressFit, Shots, sleep, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { openGroup } from "./helpers/groups.ts";
import { opensAnew } from "./helpers/opensAnew.ts";
import { outlinerRow } from "./helpers/outliner.ts";
import { cookieOf, createRoom, creature, deleteRoom, joinRoom } from "./helpers/room.ts";
import { shownFloor } from "./helpers/viewMenu.ts";

/**
 * Where the map is on a page that reloads (docs/design/design-v1-reload-keeps.md
 * 2.1, steps `rk-4`): it comes back where a hand or the app had it, and the
 * table display and the players get what the DM had moved to by hand and
 * nothing of what the app had shown the DM alone.
 *
 * Dana's desk, Pat's phone with Thorn of the party, and a TV that follows
 * the DM stand on a large map of two floors. A creature the players cannot
 * see stands on each, far from the party.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and thirteen, one
 * file after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 113;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TV = { width: 1280, height: 720 };

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-reloadkeeps-map-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let tvContext: BrowserContext;
let dm: Page;
let pat: Page;
let tv: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const tvSocket = new SocketWatch("tv");
const consoles = [new ConsoleWatch("dm"), new ConsoleWatch("pat"), new ConsoleWatch("tv")];

const run = {
  roomId: "",
  roomName: `E2E reload keeps the map ${new Date().toISOString().slice(0, 19)}`,
  ground: uuidv7(),
  upper: uuidv7(),
  /** A small floor over the other two, which are of one size. */
  attic: uuidv7(),
  thorn: uuidv7(),
  /** On the ground floor, where no player sees it. */
  lurker: uuidv7(),
  /** The same upstairs. */
  ghost: uuidv7(),
};
/** In the open, where a window counted as a cover would move the first view that centers him. */
const THORN = { x: 28, y: 20 };
const LURKER = { x: 50, y: 6 };
const GHOST = { x: 48, y: 33 };

/** A map as its canvas draws it: the camera, the canvas and the ground in its middle, in either view. */
type Map = { x: number; y: number; scale: number; width: number; height: number };

function mapOf(page: Page): Promise<Map | null> {
  return page.evaluate(() => {
    type Stage = { x(): number; y(): number; scaleX(): number; width(): number; height(): number; visible(): boolean; container(): { isConnected: boolean; checkVisibility(o?: object): boolean } };
    const { stages } = (globalThis as unknown as { Konva?: { stages: Stage[] } }).Konva ?? { stages: [] };
    const s = stages.filter((one) => one.width() > 0 && one.visible() && one.container().isConnected && one.container().checkVisibility({ visibilityProperty: true })).at(-1);
    return s ? { x: s.x(), y: s.y(), scale: s.scaleX(), width: s.width(), height: s.height() } : null;
  });
}

/** The map once it has held still for a while. */
async function resting(page: Page, ms = 400): Promise<Map> {
  let last = "";
  let still = 0;
  return waitFor("a map at rest", async () => {
    await sleep(100);
    const now = await mapOf(page);
    const text = JSON.stringify(now);
    still = text === last ? still + 1 : 0;
    last = text;
    return now && still >= ms / 100 ? now : null;
  });
}

const middle = (m: Map) => ({ x: (m.width / 2 - m.x) / m.scale, y: (m.height / 2 - m.y) / m.scale, zoom: m.scale });

/** That two maps of one canvas size stand alike, to a tenth of a pixel. */
function alike(a: Map, b: Map, what: string, by = 0.1): void {
  const off = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height), 100 * Math.abs(a.scale - b.scale));
  assert.ok(off <= by, `${what}: ${JSON.stringify({ ...a, at: middle(a) })}, not ${JSON.stringify({ ...b, at: middle(b) })}`);
}

/** That a map stands over a spot, to a tenth of a square. */
function over(m: Map, at: { x: number; y: number }, what: string, by = 0.1): void {
  const { x, y } = middle(m);
  assert.ok(Math.hypot(x - at.x, y - at.y) <= by, `${what}: ${x.toFixed(2)},${y.toFixed(2)}, not ${at.x},${at.y}`);
}

type Eph = { k?: string; x: number; y: number; zoom?: number; w?: number };

/** What of the DM's map has come to a page from its `from`th frame on. */
function views(socket: SocketWatch, from: number): Eph[] {
  return socket.received.slice(from).flatMap((text) => {
    if (!text.includes('"k":"view"') && !text.includes('"k":"focus"')) return [];
    const frame = JSON.parse(text) as { t?: string; e?: Eph };
    return frame.t === "eph" && frame.e ? [frame.e] : [];
  });
}

async function ready(page: Page): Promise<Map> {
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  // Longer than the second in which an opening still follows its bars (sceneCamera.ts SETTLE_MS).
  return resting(page, 1_300);
}

/** Reloads the DM's page, as an update does, and gives its map. */
async function again(page: Page = dm): Promise<Map> {
  await page.reload();
  return ready(page);
}

/** Has the display connect after the DM's page, and gives its map once the DM's view has come. */
async function tvAgain(): Promise<Map> {
  await tv.reload();
  await waitFor("the display on the map", () => mapOf(tv));
  return resting(tv);
}

/** Drags the DM's map until `at` is in the middle of its canvas, at a zoom of about `px` a square, by hand alone. */
async function handTo(at: { x: number; y: number }, px = 48): Promise<Map> {
  const box = await mapCanvasBox(dm, { visible: true });
  // Left of the middle, clear of the cards and the token's window.
  const free = { x: box.x + box.width * 0.42, y: box.y + box.height * 0.5 };
  for (let i = 0; i < 40; i++) {
    const { scale } = (await mapOf(dm))!;
    if (Math.abs(Math.log(scale / px)) < 0.08) break;
    await dm.mouse.move(free.x, free.y);
    await dm.mouse.wheel(0, scale < px ? -60 : 60);
    await sleep(40);
  }
  for (let i = 0; i < 12; i++) {
    const m = await resting(dm);
    const to = { x: (middle(m).x - at.x) * m.scale, y: (middle(m).y - at.y) * m.scale };
    if (Math.hypot(to.x, to.y) < 2) return m;
    const step = Math.min(1, 300 / Math.hypot(to.x, to.y));
    await dm.mouse.move(free.x, free.y);
    await dm.mouse.down({ button: "middle" });
    await dm.mouse.move(free.x + to.x * step, free.y + to.y * step, { steps: 4 });
    await dm.mouse.up({ button: "middle" });
  }
  throw new Error(`the map never came to ${at.x},${at.y}: ${JSON.stringify(middle((await mapOf(dm))!))}`);
}

/** Presses a creature's row in the Outliner, which brings the DM's own map to it. */
async function rowOf(name: RegExp): Promise<Map> {
  await openSideTab(dm, "Outliner");
  await outlinerRow(dm.locator('section[aria-label="Outliner"], [role="tabpanel"]').first(), name).click();
  await sleep(300);
  return resting(dm);
}

/** Lets go of what is selected, and with it of its window. */
async function letGo(page = dm): Promise<void> {
  const close = page.locator('[role="dialog"][data-bar-mode]').getByRole("button", { name: "Close", exact: true });
  if ((await close.count()) > 0) await close.first().click();
}

/** Taps a creature on the DM's map, which opens its window. */
async function tapOn(m: Map, at: { x: number; y: number }): Promise<void> {
  const box = await mapCanvasBox(dm);
  await dm.mouse.click(box.x + m.x + (at.x + 0.5) * m.scale, box.y + m.y + (at.y + 0.5) * m.scale);
  await dm.locator('[role="dialog"][data-bar-mode]').waitFor();
}
const tapThorn = (m: Map) => tapOn(m, THORN);

/** Opens the Journal in a phone's sheet on the DM's page. */
async function openJournal(): Promise<void> {
  await dm.locator('nav[aria-label="Tools"] button[title="Panels"]').click();
  await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: "Journal", exact: true }).click();
  await dm.locator("dialog[data-rvtt-sheet][open]").waitFor();
}

/** Steps the DM's page to another floor by its key. */
async function step(key: "]" | "[", floor: string): Promise<void> {
  await dm.keyboard.press(key);
  await waitFor(floor, async () => (await shownFloor(dm)) === floor || null);
}

/** The DM's page as a new tab opens the room, in Top-down. */
async function dmAnew(size = DESK): Promise<Map> {
  await dm.setViewportSize(size);
  await dm.evaluate((key) => localStorage.removeItem(key), `rvtt.view.${run.roomId}`);
  await opensAnew(dm);
  return again();
}

describe("where the map is on a page that reloads", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    tvContext = await browser.newContext({ viewport: TV });
    await tvContext.addInitScript(() => localStorage.setItem("rvtt.display.mode", "follow"));
    [dm, pat, tv] = [await dmContext.newPage(), await patContext.newPage(), await tvContext.newPage()];
    for (const [i, page] of [dm, pat, tv].entries()) consoles[i]!.attach(page);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
    await tvSocket.attach(tvContext, tv);

    const made = await createRoom(dm, { origin: server.origin, roomName: run.roomName, yourName: "Dana the DM" });
    run.roomId = made.roomId;
    await waitFor("the DM's snapshot", () => dmSocket.state);
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(dmContext, server.origin) });
    const patId = await joinRoom(patContext, { origin: server.origin, roomId: run.roomId, password: made.password, name: "Pat", color: "#30a46c" });
    const bounds = { w: 60, h: 40 };
    await ops.send({ t: "scene.create", scene: { id: run.ground, name: "Keep", bounds } });
    await ops.send({ t: "scene.create", scene: { id: run.upper, name: "Keep", bounds }, floor: { beside: run.ground, side: "above", besideName: "Hall" } });
    await ops.send({ t: "scene.update", sceneId: run.upper, patch: { floor: { name: "Loft" } } });
    await ops.send({ t: "scene.create", scene: { id: run.attic, name: "Keep", bounds }, floor: { beside: run.upper, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: run.attic, patch: { floor: { name: "Attic" }, bounds: { w: 20, h: 15 } } });
    await waitFor("the small Attic", () => dmSocket.state?.scenes[run.attic]?.bounds.w === 20 || null);
    await ops.send({ t: "room.setPlayerScene", sceneId: run.ground });
    const token = (id: string, name: string, at: { x: number; y: number }, extra: object) => ops.send({ t: "token.create", token: { id, name, size: "medium", ...at, actor: { inline: creature(12) }, ...extra } as never });
    await token(run.thorn, "Thorn", THORN, { sceneId: run.ground, kind: "pc", visibility: "all", disposition: "ally", ownerIds: [patId] });
    await token(run.lurker, "Lurker", LURKER, { sceneId: run.ground, kind: "monster", visibility: "dm", disposition: "hostile" });
    await token(run.ghost, "Ghost", GHOST, { sceneId: run.upper, kind: "monster", visibility: "dm", disposition: "hostile" });

    // The DM's page on the players' scene, sharing its view with the display.
    await dm.evaluate((key) => localStorage.setItem(key, "on"), `rvtt.showView.${run.roomId}`);
    await dmAnew();
    await openSideTab(dm, "DM");
    await openGroup(dm, "Table display");
    await dm.getByRole("button", { name: "Add a TV" }).click();
    const code = (await dm.locator('[aria-label^="Display code "]').textContent()) ?? "";
    await dm.getByRole("button", { name: "Done" }).click();
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await waitFor("the display's snapshot", () => tvSocket.state);
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await ready(pat);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of consoles) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    if (run.roomId && dmContext) await deleteRoom(dmContext, server.origin, run);
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("rk-4a. a map a hand had moved comes back there, and the display stays on it, whichever of the two connects last", async () => {
    await dmAnew();
    const was = await handTo({ x: 37, y: 24 });
    const shown = await resting(tv);
    over(shown, { x: 37, y: 24 }, "the display follows");
    for (let i = 0; i < 2; i++) {
      alike(await again(), was, `the DM's map after reload ${i + 1}`);
      alike(await resting(tv), shown, "the display, which was there first");
    }
    const from = tvSocket.received.length;
    alike(await tvAgain(), shown, "the display that came after the DM's page");
    assert.ok(views(tvSocket, from).length > 0, "the display was sent the view");
    // From floor to floor it is the same place, as on an open page.
    for (const [key, floor] of [["]", "Loft"], ["[", "Hall"]] as const) {
      await dm.keyboard.press(key);
      await waitFor(floor, async () => (await shownFloor(dm)) === floor || null);
      alike(await resting(dm), was, `on ${floor}`);
    }
  });

  test("rk-4b. a map that a row brought to a creature the players cannot see comes back there, and the display stays at the DM's own view", async () => {
    await dmAnew();
    await handTo({ x: 37, y: 24 });
    const shown = await resting(tv);
    const was = await rowOf(/^Lurker/);
    const m = middle(was);
    assert.ok(Math.hypot(m.x - LURKER.x, m.y - LURKER.y) < 8, `the DM's map came to the creature: ${JSON.stringify(m)}`);
    alike(await resting(tv), shown, "the display before");
    const from = tvSocket.received.length;
    alike(await again(), was, "the DM's map");
    await dm.locator('[role="dialog"][data-bar-mode]').waitFor();
    alike(await resting(tv), shown, "the display, which was there first");
    alike(await tvAgain(), shown, "the display that came after the DM's page");
    alike(await again(), was, "the DM's map, a second time");
    alike(await resting(tv), shown, "the display after that");
    for (const v of views(tvSocket, from)) assert.ok(Math.hypot(v.x - 37, v.y - 24) < 0.1, `nothing else went out: ${JSON.stringify(v)}`);
    await letGo();
  });

  test("rk-4c. Fit the map comes back as such: it follows a new window, and the display shows all of the floor", async () => {
    await dmAnew();
    await pressFit(dm);
    const was = await resting(dm);
    const shown = await resting(tv);
    alike(await again(), was, "the DM's map");
    alike(await tvAgain(), shown, "the display");
    await tapThorn(was);
    alike(await again(), was, "with Thorn's window over it");
    await dm.locator('[role="dialog"][data-bar-mode]').waitFor();
    await letGo();
    await rowOf(/^Lurker/);
    await letGo();
    alike(await tvAgain(), shown, "the display, with the DM's map at a creature");
    await dmAnew();
    await pressFit(dm);
    await again();
    await dm.setViewportSize({ width: 1100, height: 800 });
    const small = await resting(dm);
    await pressFit(dm);
    alike(await resting(dm), small, "in a new window it is the fit that a press gives");
  });

  test("rk-4c2. a Fit pressed beside a token's window comes back beside it, one lent to a window comes back lent and is whole again as that closes, and one carried to a smaller floor comes back around the squares it showed", async () => {
    const opened = await dmAnew();
    await tapThorn(opened);
    await pressFit(dm);
    const beside = await resting(dm);
    alike(await again(), beside, "pressed beside Thorn's window");
    alike(await again(), beside, "a second time");
    await letGo();
    alike(await resting(dm), beside, "and it stays there as the window closes");
    await pressFit(dm);
    const whole = await resting(dm);
    assert.ok(whole.scale > beside.scale + 1, "without the window it is larger");
    // The Lurker stands where its window opens, so the map makes way.
    await tapOn(whole, LURKER);
    const lent = await resting(dm);
    assert.ok(whole.x - lent.x > 20, `the map was lent: ${whole.x} to ${lent.x}`);
    const shown = await resting(tv);
    alike(await again(), lent, "lent to the Lurker's window");
    alike(await resting(tv), shown, "the display");
    await letGo();
    alike(await resting(dm), whole, "whole again as the window closes");
    await step("]", "Loft");
    await step("]", "Attic");
    alike(await resting(dm), whole, "carried to the Attic");
    alike(await again(), whole, "on the Attic");
    await step("[", "Loft");
    await step("[", "Hall");
    alike(await resting(dm), whole, "and down again");
    alike(await resting(tv), shown, "which is still all of the floor for the display");
  });

  test("rk-4d. a page that was taken up or down to a creature for the DM alone comes back on that floor, and the display is sent nothing", async () => {
    await dmAnew();
    await handTo({ x: 37, y: 24 });
    let shown = await resting(tv);
    const check = async (floor: string) => {
      assert.equal(await shownFloor(dm), floor);
      const was = await resting(dm);
      alike(await resting(tv), shown, "the display before");
      const from = tvSocket.received.length;
      alike(await again(), was, `the DM's map on ${floor}`);
      assert.equal(await shownFloor(dm), floor);
      await sleep(600);
      assert.deepEqual(views(tvSocket, from), [], "nothing went out");
      alike(await resting(tv), shown, "the display");
    };
    await rowOf(/^Ghost/);
    await check("Loft");
    await letGo();
    // The party goes upstairs and the DM along, so a creature on the scene's main floor is the one down there alone.
    await ops.send({ t: "token.update", tokenId: run.thorn, patch: { sceneId: run.upper } });
    try {
      await dmAnew();
      if ((await shownFloor(dm)) !== "Loft") await dm.keyboard.press("]");
      await waitFor("Loft", async () => (await shownFloor(dm)) === "Loft" || null);
      await handTo({ x: 20, y: 14 });
      shown = await resting(tv);
      over(shown, { x: 20, y: 14 }, "the display upstairs");
      await rowOf(/^Lurker/);
      await check("Hall");
      await letGo();
    } finally {
      await ops.send({ t: "token.update", tokenId: run.thorn, patch: { sceneId: run.ground } });
    }
  });

  test("rk-4e. turned around a creature high over the ground, a map comes back where the others have it, and its next drag moves them by the hand's own squares", async () => {
    const places: { x: number; y: number }[] = [];
    const asides: number[] = [];
    for (const elevation of [0, 60]) {
      await ops.send({ t: "token.update", tokenId: run.lurker, patch: { elevation } });
      await dmAnew();
      await dm.keyboard.press("i");
      await rowOf(/^Lurker/);
      // The DM's own drag from there, with the creature in sight.
      const box = await mapCanvasBox(dm, { visible: true });
      const pull = async (dx: number, dy: number) => {
        const at = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.6 };
        await dm.mouse.move(at.x, at.y);
        await dm.mouse.down({ button: "middle" });
        await dm.mouse.move(at.x + dx, at.y + dy, { steps: 5 });
        await dm.mouse.up({ button: "middle" });
        await resting(dm);
      };
      await pull(40, 20);
      const aside = await resting(dm);
      await dm.keyboard.press("e");
      const turned = await resting(dm);
      assert.ok(Math.hypot(turned.x - aside.x, turned.y - aside.y) > 1, "the map turned");
      await sleep(300);
      const before = views(tvSocket, 0).at(-1)!;
      const from = tvSocket.received.length;
      const back = await again();
      asides.push(Math.hypot(back.x - turned.x, back.y - turned.y));
      const sent = views(tvSocket, from).at(-1);
      assert.ok(sent, "the display was sent the view");
      assert.ok(Math.hypot(sent.x - before.x, sent.y - before.y) < 0.01, `and it is the one it had: ${JSON.stringify([before, sent])}`);
      await pull(-30, 25);
      const next = views(tvSocket, from).at(-1)!;
      places.push({ x: next.x - sent.x, y: next.y - sent.y });
      await letGo();
    }
    await ops.send({ t: "token.update", tokenId: run.lurker, patch: { elevation: 0 } });
    assert.ok(asides[1]! > 20, `the high creature had the map aside: ${asides}`);
    const [flat, high] = places as [{ x: number; y: number }, { x: number; y: number }];
    assert.ok(Math.hypot(flat.x - high.x, flat.y - high.y) < 0.05, `the drag told of the height: ${JSON.stringify(places)}`);
  });

  test("rk-4f. with Follow me on an update that reloads every page leaves each map where it was, and a player's page that reloads alone comes to the DM's view", async () => {
    await dmAnew();
    await handTo({ x: 37, y: 24 });
    await openSideTab(dm, "DM");
    await dm.getByRole("switch", { name: /^Follow me/ }).click();
    try {
      await waitFor("Follow me on", () => dmSocket.state?.meta.view.follow || null);
      await sleep(500);
      const [dms, pats, shown] = [await resting(dm), await resting(pat), await resting(tv)];
      const from = patSocket.received.length;
      await Promise.all([dm.reload(), pat.reload(), tv.reload()]);
      alike(await ready(dm), dms, "the DM's map");
      alike(await ready(pat), pats, "Pat's map");
      alike(await resting(tv), shown, "the display");
      assert.ok(views(patSocket, from).length <= 1, `no more than the room's own last one: ${JSON.stringify(views(patSocket, from))}`);
      // Pat looks elsewhere, and the DM's page reloads alone.
      await pat.getByRole("button", { name: "Find my token" }).tap();
      await letGo(pat);
      const own = await resting(pat);
      await again();
      alike(await resting(pat), own, "Pat's map, with the DM's page gone and back");
      await rowOf(/^Lurker/);
      await again();
      alike(await resting(pat), own, "and with that page at a creature");
      alike(await again(pat), pats, "Pat's own page, which hears where the DM took the others");
    } finally {
      await ops.send({ t: "view.follow", follow: false });
      await letGo();
    }
    await pat.getByRole("button", { name: "Find my token" }).tap();
    await letGo(pat);
    const own = await resting(pat);
    alike(await again(pat), own, "a place the app brought Pat to, with Follow me off");
  });

  test("rk-4f2. with Follow me on, a zoom that went to a display alone is still its zoom after the DM's page reloads", async () => {
    await ops.send({ t: "view.follow", follow: true });
    try {
      const opened = await dmAnew();
      const box = await mapCanvasBox(dm);
      await dm.mouse.move(box.x + 540, box.y + 450);
      await dm.mouse.wheel(0, -200);
      const zoomed = await resting(dm);
      assert.ok(zoomed.scale > opened.scale + 5, "the DM zoomed");
      const shown = await tvAgain();
      alike(await again(), zoomed, "the DM's map");
      alike(await resting(tv), shown, "the display");
    } finally {
      await ops.send({ t: "view.follow", follow: false });
    }
  });

  test("rk-4g. a map nobody has moved opens on its first view, and neither a token's window nor a phone's sheet that comes back moves it, and a zoom alone comes back and tells nobody", async () => {
    const opened = await dmAnew();
    const shown = await resting(tv);
    await tapThorn(opened);
    alike(await again(), opened, "with Thorn's window over it");
    await dm.locator('[role="dialog"][data-bar-mode]').waitFor();
    await shots.take(dm, "rk-4g-window-back-1440");
    alike(await resting(tv), shown, "the display");
    await letGo();
    await dm.keyboard.press("]");
    await waitFor("Loft", async () => (await shownFloor(dm)) === "Loft" || null);
    alike(await again(), opened, "on the floor above, with the squares it showed below");
    await dm.keyboard.press("[");
    await waitFor("Hall", async () => (await shownFloor(dm)) === "Hall" || null);
    await dmAnew();
    const box = await mapCanvasBox(dm);
    await dm.mouse.move(box.x + 300, box.y + 400);
    await dm.mouse.wheel(0, -200);
    const zoomed = await resting(dm);
    assert.notEqual(zoomed.scale, opened.scale);
    const shownNow = await resting(tv);
    alike(await again(), zoomed, "a zoom alone");
    const { scale } = await resting(tv);
    assert.ok(Math.abs(Math.log(scale / shownNow.scale)) < 0.6, "the display did not leave the party");

    const phone = await dmAnew(PHONE);
    const onTv = await resting(tv);
    await openJournal();
    alike(await again(), phone, "under the sheet");
    await dm.locator("dialog[data-rvtt-sheet][open]").waitFor();
    await shots.take(dm, "rk-4g-sheet-back-390");
    alike(await resting(tv), onTv, "the display, which hears nothing of the sheet");
    await pressFit(dm);
    const above = await resting(dm);
    alike(await again(), above, "Fit the map pressed above the sheet");
    await shots.take(dm, "rk-4g-fit-above-sheet-390");
    await dm.getByRole("button", { name: /^Close Journal/ }).first().click();
    await pressFit(dm);
    const under = await resting(dm);
    assert.ok(under.y > above.y + 50, `without the sheet it stands lower: ${under.y}, not ${above.y}`);
  });

  test("rk-4g2. a display is sent an untouched map without the DM's sheet, whenever it connects, on an open page and on one that came back, and a second display moves the first nowhere", async () => {
    await dmAnew(PHONE);
    const shown = await resting(tv);
    await openJournal();
    alike(await tvAgain(), shown, "on an open page, connecting under the sheet");
    // In the second in which the page comes back.
    await Promise.all([dm.reload(), tv.reload()]);
    await ready(dm);
    alike(await resting(tv), shown, "both at once");
    await again();
    alike(await resting(tv), shown, "the display that was there first");
    // That second is over, and a press ends it too.
    await sleep(1_500);
    const second = await tvContext.newPage();
    try {
      const from = tvSocket.received.length;
      await second.goto(tv.url());
      await waitFor("the second display on the map", () => mapOf(second));
      await waitFor("the view sent again", () => views(tvSocket, from).length > 0 || null);
      alike(await resting(second), shown, "a second display that connects later");
      alike(await resting(tv), shown, "the first, which had followed already");
    } finally {
      await second.close();
    }
    alike(await tvAgain(), shown, "the first, connecting again later");
  });

  test("rk-4h. in a window of another size the same ground is in the middle at the same zoom, in Isometric too", async () => {
    await dmAnew();
    await handTo({ x: 37, y: 24 });
    await dm.setViewportSize(PHONE);
    const phone = await again();
    over(phone, { x: 37, y: 24 }, "on a phone");
    await dm.setViewportSize(DESK);
    await dm.keyboard.press("i");
    const iso = await resting(dm);
    alike(await again(), iso, "in Isometric");
    await dm.keyboard.press("i");
  });

  test("rk-4i. no page logged an error", () => {
    for (const c of consoles) assert.deepEqual(c.errors, [], c.label);
  });
});
