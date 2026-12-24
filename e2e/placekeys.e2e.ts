import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { Token } from "#shared/model.ts";
import type { TokenInput } from "#shared/protocol.ts";
import { placedOnHex } from "#shared/rules/footprint.ts";
import { gridOfShape } from "#shared/rules/grid.ts";
import { hexAt, hexCenter, type HexGrid } from "#shared/rules/hex.ts";
import { cellName } from "../client/lib/cellWords.ts";
import { K } from "../client/lib/view.ts";
import { ConsoleWatch, mapCanvasBox, OpSocket, openSideTab, pagePoint, pickTool, pressOption, readCamera, reopenRoom, Shots, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { pressFast } from "./helpers/pace.ts";

/**
 * Placing things on the map by keys alone: the placement marker
 * (client/features/placing/). A DM presses T or Enter on a card's Place
 * button, moves the marker with the arrows and places with Enter, on hexes,
 * on squares and in the isometric view at every turn, on a raised floor and
 * past a wall. What Enter sends is what a click at the same spot sends, and
 * the ghosts stood where the tokens land.
 *
 * It also reads where focus and the words go after each step, that a mouse
 * or a finger never brings the marker, that the keys of the selected token
 * stand aside, that the options row places in the middle of the map a phone
 * leaves clear, and that a hidden monster placed so reaches neither a
 * player's page nor the table display.
 *
 * The starters in the Characters and Encounters panels and the journal have
 * a file of their own, and so do Escape and the doors.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 57. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 57;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";
/** Set before the app's first script: it installs the isometric view's test hook (relief/isoTest.ts) and offers nothing. */
const HOOK_FLAG = "globalThis.__rvttIsoTest = true;";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-placekeys-"));
const assetDir = path.join(work, "assets");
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
const tvSocket = new SocketWatch("display");
const consoles = { dm: new ConsoleWatch("dm"), pat: new ConsoleWatch("pat"), tv: new ConsoleWatch("display"), phone: new ConsoleWatch("phone") };

const BOUNDS = { w: 30, h: 20 };
/** The platform's cells, 10 ft up, over the scene's middle. */
const PLATFORM = Array.from({ length: 25 }, (_, i) => ({ x: 13 + (i % 5), y: 8 + Math.floor(i / 5) }));
const onPlatform = (c: { x: number; y: number }) => PLATFORM.some((p) => p.x === c.x && p.y === c.y);

const run = { roomId: "", roomName: `E2E place by keys ${new Date().toISOString().slice(0, 19)}`, password: "", sceneId: "", upper: uuidv7() };

type Point = { x: number; y: number };
type Focusable = { tagName: string; textContent: string | null; getAttribute(n: string): string | null; matches(s: string): boolean; blur?(): void };
type PageDoc = { activeElement: Focusable | null; body: unknown };

const MARKER = "[data-place-marker]";
const marker = (page: Page) => page.locator(MARKER);
const row = (page: Page) => page.getByRole("toolbar", { name: "Add token options" });

/** What has focus: its label, else its words, else its role. "page" when nothing has it. */
function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = (globalThis as unknown as { document: PageDoc }).document;
    const a = d.activeElement;
    if (!a || a === d.body) return "page";
    return a.getAttribute("aria-label") ?? (a.textContent?.trim() || a.getAttribute("role") || a.tagName);
  });
}

async function focusIs(page: Page, want: string, what: string): Promise<void> {
  let last = "";
  await waitFor(what, async () => ((last = await focused(page)) === want ? true : null), 5_000).catch(() => assert.fail(`${what}: focus is on "${last}", not "${want}"`));
}

async function said(page: Page): Promise<string> {
  return ((await page.locator("[data-rvtt-tool-status]").textContent()) ?? "").trim();
}

async function says(page: Page, want: string | RegExp): Promise<void> {
  let last = "";
  await waitFor(`the status to say ${want}`, async () => {
    last = await said(page);
    return (typeof want === "string" ? last === want : want.test(last)) ? true : null;
  }, 5_000).catch(() => assert.fail(`the status says "${last}", not ${want}`));
}

/** Waits until the marker shows with focus on it, and gives its name. */
async function markerFocused(page: Page): Promise<string> {
  await marker(page).waitFor();
  await waitFor("focus on the marker", () => page.evaluate((s) => ((globalThis as unknown as { document: PageDoc }).document.activeElement?.matches(s) ? true : null), MARKER), 5_000);
  return (await marker(page).getAttribute("aria-label")) ?? "";
}

/** The middle of each ghost, on the page. */
function ghostMiddles(page: Page): Promise<Point[]> {
  return page.locator("[data-place-ghost]").evaluateAll((els) =>
    els.map((el) => {
      const b = (el as unknown as { getBoundingClientRect(): { left: number; top: number; width: number; height: number } }).getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }),
  );
}

/** Where each ghost's middle lies on the map in Top-down, once the camera holds still. */
async function ghostsAt(page: Page): Promise<Point[]> {
  await pagePoint(page, BOUNDS, { x: 0, y: 0 });
  const box = await mapCanvasBox(page);
  const cam = (await readCamera(page))!;
  return (await ghostMiddles(page)).map((p) => ({ x: (p.x - box.x - cam.x) / cam.scale, y: (p.y - box.y - cam.y) / cam.scale }));
}

/** Where world points at heights of `z` cells show on the page in Isometric, through the board's own ground group (iso.e2e.ts isoPoint). */
function isoPoints(page: Page, points: readonly { x: number; y: number; z: number }[]): Promise<Point[]> {
  return page.evaluate(
    ([points, k]) => {
      type Node = { getChildren(): Node[]; getAbsoluteTransform(): { point(p: { x: number; y: number }): { x: number; y: number } } };
      type Stage = Node & { width(): number; listening(): boolean; scaleY(): number; getLayers(): Node[]; container(): { getBoundingClientRect(): { left: number; top: number } } };
      const stage = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva.stages.find((s) => s.width() > 0 && s.listening() && s.getLayers().length === 3);
      if (!stage) throw new Error("no isometric board on screen");
      const ground = stage.getLayers()[0]!.getChildren()[0]!.getChildren()[0]!;
      const box = stage.container().getBoundingClientRect();
      const transform = ground.getAbsoluteTransform();
      return points.map((p) => {
        const at = transform.point({ x: p.x, y: p.y });
        return { x: box.left + at.x, y: box.top + at.y - k * p.z * stage.scaleY() };
      });
    },
    [points, K] as const,
  );
}

const drawnMiddle = (c: Point) => ({ x: c.x + 0.5, y: c.y + 0.5, z: onPlatform(c) ? 2 : 0 });

/** The cell whose middle, at its own height, is drawn within 1.5 px of a page point on the isometric board, or null. */
async function isoCellAt(page: Page, p: Point): Promise<Point | null> {
  const cells = Array.from({ length: BOUNDS.w * BOUNDS.h }, (_, i) => ({ x: i % BOUNDS.w, y: Math.floor(i / BOUNDS.w) }));
  const at = await isoPoints(page, cells.map(drawnMiddle));
  const i = at.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1.5);
  return i < 0 ? null : cells[i]!;
}

/** The token.create inputs the DM's page sent since a frame count, without the ids each press makes. */
function creates(since: number): Omit<TokenInput, "id">[] {
  return dmSocket.sent.slice(since).flatMap((text) => {
    const msg = JSON.parse(text) as { t: string; op?: { t: string; token: TokenInput } };
    if (msg.t !== "op" || msg.op?.t !== "token.create") return [];
    const { id: _id, ...rest } = msg.op.token;
    return [rest];
  });
}
const opsSince = (since: number) => dmSocket.sent.slice(since).filter((text) => (JSON.parse(text) as { t: string }).t === "op");

const tokens = (): Token[] => Object.values(dmSocket.state?.tokens ?? {});

/** Runs a press that places, and waits for `count` tokens more. */
async function placing(count: number, press: () => Promise<void>): Promise<Token[]> {
  const before = new Set(tokens().map((t) => t.id));
  await press();
  return waitFor(`${count} tokens more`, () => {
    const added = tokens().filter((t) => !before.has(t.id));
    return added.length === count ? added : null;
  });
}

async function clearTokens(): Promise<void> {
  const ids = tokens().map((t) => t.id);
  if (ids.length > 0) await ops.send({ t: "token.deleteMany", tokenIds: ids });
  await waitFor("a scene with no tokens", () => tokens().length === 0 || null);
}

async function statueAt(x: number, y: number): Promise<string> {
  const id = uuidv7();
  const actor = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
  await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Statue", x, y, disposition: "hostile", actor: { inline: actor } } });
  await waitFor("the statue", () => dmSocket.state?.tokens[id]);
  return id;
}

/** A statue's token window. The server numbers a name placed before: "Statue 2". */
const STATUE = /^Statue( \d+)? actions$/;

/** Selects the statue at a cell with a tap, which opens its token window. */
async function tapStatue(x: number, y: number): Promise<void> {
  await tapCell(dm, BOUNDS, { x, y });
  await dm.getByRole("dialog", { name: STATUE }).waitFor();
}

/** Opens the room anew, and waits until it takes keys. */
async function reopened(page: Page): Promise<void> {
  await reopenRoom(page);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator('nav[aria-label="Tools"] button[data-active="true"]').first().waitFor();
  await page.locator(".konvajs-content").filter({ visible: true }).first().waitFor();
}

/** A key with focus off everything, so it reaches the room. */
async function keyOnMap(page: Page, key: string): Promise<void> {
  await page.evaluate(() => (globalThis as unknown as { document: PageDoc }).document.activeElement?.blur?.());
  await page.keyboard.press(key);
}

/** The Goblin Warrior's card in the Monsters tab with `count` to place, and its Place button. */
async function goblinCard(count: number, hidden = false): Promise<Locator> {
  await openSideTab(dm, "Monsters");
  const back = dm.getByRole("button", { name: "Back to Monsters" });
  if (await back.isVisible()) await back.click();
  await dm.getByRole("searchbox", { name: "Search monsters" }).fill("goblin warrior");
  await dm.getByRole("button", { name: /^Goblin Warrior/ }).first().click();
  const place = dm.getByRole("button", { name: count === 1 ? "Place on the map" : `Place ${count} on the map`, exact: true });
  if (count > 1) await pressFast(dm.getByRole("button", { name: "How many plus 1", exact: true }), count - 1);
  await place.waitFor();
  const box = dm.getByRole("checkbox", { name: /^Hidden from players/ });
  if ((await box.isChecked()) !== hidden) await box.click();
  return place;
}

async function join(context: BrowserContext, name: string, color: string): Promise<void> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
}

/** The DM's room on a phone of the size given, signed in as the DM's laptop is. */
async function dmPhone(width: number, height: number): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await dmContext.storageState() });
  const page = await context.newPage();
  consoles.phone.attach(page);
  await page.goto(`${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
  return { context, page };
}

/** Where the first ghost would be drawn on flat ground: a step off the platform also drops the ghost by the platform's height. */
async function flatGhost(page: Page): Promise<Point> {
  const [ghost] = await ghostMiddles(page);
  const cell = await isoCellAt(page, ghost!);
  assert.ok(cell, `the ghost lies on a cell's drawn middle: ${JSON.stringify(ghost)}`);
  return (await isoPoints(page, [{ ...drawnMiddle(cell), z: 0 }]))[0]!;
}

async function isoOn(turn: 0 | 1 | 2 | 3): Promise<void> {
  await waitFor("the test hook", () => dm.evaluate(() => ("__rvttIsoHook" in globalThis ? true : null)));
  await dm.evaluate((t) => {
    const hook = (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void; turn(t: number): void } }).__rvttIsoHook;
    hook.pick("isometric");
    hook.turn(t);
  }, turn);
  await waitFor(`the isometric board at turn ${turn}`, () => isoPoints(dm, [{ x: 0, y: 0, z: 0 }]).then(() => true, () => null));
  await dm.waitForTimeout(400);
}

/** The map's part between the top bar and the line over a phone's options row, on the page. */
async function clearMap(page: Page): Promise<{ left: number; right: number; top: number; bottom: number }> {
  const canvas = await mapCanvasBox(page);
  const bar = (await page.locator("header").first().boundingBox())!;
  const line = (await page.locator('[data-options-line="shown"]').boundingBox())!;
  return { left: canvas.x, right: canvas.x + canvas.width, top: bar.y + bar.height, bottom: line.y };
}

describe("raccoon-vtt: placing on the map by keys", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    patContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await dmContext.addInitScript(HOOK_FLAG);
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    tv = await tvContext.newPage();
    consoles.dm.attach(dm);
    consoles.pat.attach(pat);
    consoles.tv.attach(tv);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
    await tvSocket.attach(tvContext, tv);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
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

  test("pk-1. a room with Pat on a phone and a table display", async () => {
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
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    assert.deepEqual(dmSocket.state!.scenes[run.sceneId]!.bounds, BOUNDS);
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

    await openSideTab(dm, "DM");
    await dm.getByRole("button", { name: "Add a TV" }).click();
    const code = (await dm.locator('[aria-label^="Display code "]').textContent()) ?? "";
    await dm.getByRole("button", { name: "Done" }).click();
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await waitFor("the display's snapshot", () => tvSocket.state);

    await join(patContext, "Pat", "#30a46c");
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("Pat's snapshot", () => patSocket.state);
    await dm.bringToFront();
  });

  for (const [n, shape, name] of [[2, "hexRows", "hex rows"], [3, "hexColumns", "hex columns"]] as const) {
    test(`pk-${n}. on ${name} T, arrows and Enter place a blank monster on the hex they lead to`, async () => {
      const grid = gridOfShape(shape) as HexGrid;
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { gridShape: shape } });
      await waitFor(`${name} in the DM's copy`, () => dmSocket.state?.scenes[run.sceneId]?.gridShape === shape || null);
      await keyOnMap(dm, "t");
      assert.equal(await markerFocused(dm), "Placement marker for a blank monster");
      await says(dm, /^In the middle of the view, at /);
      const from = hexAt(grid, (await ghostsAt(dm))[0]!);
      await says(dm, `In the middle of the view, at ${cellName(from.col, from.row)}.`);
      await dm.keyboard.press("ArrowUp");
      await says(dm, `1 hex up from where it started, at ${cellName(from.col, from.row - 1)}.`);
      await dm.keyboard.press("ArrowDown");
      await says(dm, `Back where it started, at ${cellName(from.col, from.row)}.`);
      await dm.keyboard.press("ArrowRight");
      await dm.keyboard.press("ArrowRight");
      await says(dm, `2 hexes right from where it started, at ${cellName(from.col + 2, from.row)}.`);
      const ghost = (await ghostsAt(dm))[0]!;
      const to = { col: from.col + 2, row: from.row };
      const want = hexCenter(grid, to);
      assert.ok(Math.hypot(ghost.x - want.x, ghost.y - want.y) < 0.05, `the ghost stands on hex ${to.col},${to.row}: ${JSON.stringify([ghost, want])}`);
      await shots.take(dm, `placekeys-${shape}`);
      const [token] = await placing(1, () => dm.keyboard.press("Enter"));
      const anchor = placedOnHex(grid, { size: "medium", x: 0, y: 0 }, to);
      assert.ok(Math.abs(token!.x - anchor.x) < 1e-6 && Math.abs(token!.y - anchor.y) < 1e-6, `the token stands on that hex: ${JSON.stringify([token!.x, token!.y, anchor])}`);
      await says(dm, "Placed a blank monster.");
      await focusIs(dm, "Map", "focus after placing with no token window showing");
      await clearTokens();
    });
  }

  test("pk-4. three goblins from their card by keys: the ghosts stand round a standing monster as a click's tokens do, and Enter sends the click's own inputs", async () => {
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { gridShape: "squares" } });
    await waitFor("squares in the DM's copy", () => (dmSocket.state?.scenes[run.sceneId]?.gridShape ?? "squares") === "squares" || null);
    await reopened(dm);
    const place = await goblinCard(3);
    await place.focus();
    await dm.keyboard.press("Enter");
    assert.equal(await markerFocused(dm), "Placement marker for 3 × Goblin Warrior");
    await row(dm).getByText("Arrow keys move the marker. Enter places 3 × Goblin Warrior there.", { exact: true }).waitFor();
    assert.equal(await dm.locator("[data-place-ghost]").count(), 3);
    const described = await marker(dm).evaluate((el) => {
      const node = el as unknown as { getAttribute(n: string): string; ownerDocument: { getElementById(id: string): { textContent: string } | null } };
      return node.ownerDocument.getElementById(node.getAttribute("aria-describedby"))?.textContent;
    });
    assert.equal(described, "Arrow keys move it, and Shift with an arrow moves it 5 squares. Enter places, Escape stops placing.");
    await dm.keyboard.press("Shift+ArrowLeft");
    await says(dm, /^5 squares left from where it started, at /);
    const aim = (await ghostsAt(dm))[0]!;
    const cell = { x: Math.floor(aim.x), y: Math.floor(aim.y) };
    await says(dm, `5 squares left from where it started, at ${cellName(cell.x, cell.y)}.`);
    // A monster already stands where the first goblin would, so the three go round it.
    await statueAt(cell.x, cell.y);
    let ghosts: Point[] = [];
    await waitFor("the ghosts round it", async () => {
      ghosts = await ghostsAt(dm);
      return ghosts.length === 3 && ghosts.every((p) => Math.floor(p.x) !== cell.x || Math.floor(p.y) !== cell.y) ? true : null;
    });
    await dm.keyboard.press("ArrowRight");
    await dm.keyboard.press("ArrowLeft");
    const free = { x: Math.floor(ghosts[0]!.x), y: Math.floor(ghosts[0]!.y) };
    await says(dm, `5 squares left from where it started, at ${cellName(free.x, free.y)}, the nearest free square.`);
    await shots.take(dm, "placekeys-goblins-round");
    const since = dmSocket.sent.length;
    const placed = await placing(3, () => dm.keyboard.press("Enter"));
    const byKeys = creates(since);
    assert.equal(byKeys.length, 3);
    for (const t of placed) assert.ok(ghosts.some((g) => Math.hypot(g.x - t.x - 0.5, g.y - t.y - 0.5) < 0.05), `a ghost stood where the goblin at ${t.x},${t.y} is: ${JSON.stringify(ghosts)}`);
    await says(dm, "Placed 3 × Goblin Warrior.");
    await focusIs(dm, "Map", "focus after placing");
    assert.equal(await marker(dm).count(), 0);
    assert.equal(await row(dm).count(), 0, "the tool is Select again");

    await ops.send({ t: "token.deleteMany", tokenIds: placed.map((t) => t.id) });
    await waitFor("the statue alone", () => tokens().length === 1 || null);
    await (await goblinCard(3)).click();
    await row(dm).getByText("Click the map to place 3 × Goblin Warrior.", { exact: true }).waitFor();
    assert.equal(await marker(dm).count(), 0, "a click brings no marker");
    const p = await pagePoint(dm, BOUNDS, { x: cell.x + 0.5, y: cell.y + 0.5 });
    const clicked = dmSocket.sent.length;
    await placing(3, () => dm.mouse.click(p.x, p.y));
    assert.deepEqual(byKeys, creates(clicked), "the same inputs from a click there");
    await clearTokens();
  });

  test("pk-4b. a page's first marker, over a monster in the middle of the view, names the free square its ghost is on", async () => {
    await reopened(dm);
    await keyOnMap(dm, "t");
    await markerFocused(dm);
    const middle = (await ghostsAt(dm))[0]!;
    await dm.keyboard.press("Escape");
    await statueAt(Math.floor(middle.x), Math.floor(middle.y));
    await reopened(dm);
    await waitFor("the statue on the page opened again", () => tokens().length === 1 || null);
    await keyOnMap(dm, "t");
    await markerFocused(dm);
    const ghost = (await ghostsAt(dm))[0]!;
    assert.notDeepEqual([Math.floor(ghost.x), Math.floor(ghost.y)], [Math.floor(middle.x), Math.floor(middle.y)]);
    await says(dm, `In the middle of the view, at ${cellName(Math.floor(ghost.x), Math.floor(ghost.y))}, the nearest free square.`);
    await shots.take(dm, "placekeys-first-marker-taken");
    await dm.keyboard.press("Escape");
    await clearTokens();
  });

  test("pk-5. a held Enter places once, a held arrow keeps moving and sends nothing, and Cancel goes back to the card's button", async () => {
    const place = await goblinCard(1);
    await place.focus();
    await dm.keyboard.press("Enter");
    await markerFocused(dm);
    const since = dmSocket.sent.length;
    for (let i = 0; i < 4; i++) await dm.keyboard.down("ArrowRight");
    await dm.keyboard.up("ArrowRight");
    await says(dm, /^4 squares right from where it started, at [A-Z]+\d+\.$/);
    assert.deepEqual(opsSince(since), [], "moving the marker sends no op");
    await row(dm).getByRole("button", { name: "Cancel", exact: true }).focus();
    await dm.keyboard.press("Enter");
    await marker(dm).waitFor({ state: "detached" });
    await says(dm, "Stopped placing.");
    await focusIs(dm, "Place on the map", "focus after Cancel");
    assert.deepEqual(opsSince(since), []);

    await dm.keyboard.press("Enter");
    await markerFocused(dm);
    await placing(1, async () => {
      for (let i = 0; i < 5; i++) await dm.keyboard.down("Enter");
      await dm.keyboard.up("Enter");
    });
    await dm.waitForTimeout(400);
    assert.equal(tokens().length, 1, "one goblin");
    assert.equal(await marker(dm).count(), 0);
    await clearTokens();
  });

  test("pk-6. with a token's window showing as the placing starts, focus goes to the new token's window", async () => {
    await statueAt(5, 5);
    await tapStatue(5, 5);
    await keyOnMap(dm, "t");
    await markerFocused(dm);
    await placing(1, () => dm.keyboard.press("Enter"));
    const bar = dm.getByRole("dialog", { name: /actions$/ });
    await waitFor("the new token's window", async () => (STATUE.test((await bar.first().getAttribute("aria-label")) ?? "Statue actions") ? null : true));
    await focusIs(dm, (await bar.first().getAttribute("aria-label")) ?? "", "focus on the new token's window");
    await clearTokens();
  });

  test("pk-7. a click on Place brings no marker, the first arrow does, and the selected token's keys do nothing while it waits", async () => {
    await statueAt(5, 5);
    await tapStatue(5, 5);
    await (await goblinCard(1)).click();
    await row(dm).waitFor();
    assert.equal(await marker(dm).count(), 0);
    const since = dmSocket.sent.length;
    await keyOnMap(dm, "ArrowRight");
    await markerFocused(dm);
    await says(dm, /^In the middle of the view, at [A-Z]+\d+\.$/);
    for (const key of ["h", "l", "Delete", "PageUp", "7"]) await dm.keyboard.press(key);
    await dm.waitForTimeout(400);
    assert.deepEqual(opsSince(since), [], "no key changed the statue");
    assert.deepEqual(tokens().map((t) => [t.x, t.y, t.elevation ?? 0]), [[5, 5, 0]], "and the arrow moved the marker, not the statue");
    await placing(1, () => row(dm).getByRole("button", { name: "Place at the marker", exact: true }).click());
    await clearTokens();
  });

  test("pk-7b. a drag of the map takes focus from the marker, and the next arrow gives it back, so Enter places", async () => {
    await keyOnMap(dm, "t");
    await markerFocused(dm);
    const from = await pagePoint(dm, BOUNDS, { x: 4.5, y: 4.5 });
    await dm.mouse.move(from.x, from.y);
    await dm.mouse.down({ button: "right" });
    await dm.mouse.move(from.x + 40, from.y + 30, { steps: 5 });
    await dm.mouse.up({ button: "right" });
    await focusIs(dm, "page", "focus after the drag");
    await dm.keyboard.press("ArrowRight");
    await markerFocused(dm);
    await placing(1, () => dm.keyboard.press("Enter"));
    await clearTokens();
  });

  test("pk-8. on a floor 10 ft up, with a wall beside every square: the marker steps past the walls, says the height, and the token stands on the floor", async () => {
    await ops.send({ t: "build.height", sceneId: run.sceneId, cells: PLATFORM.map((c) => `${c.x},${c.y}`), height: 10 });
    await ops.send({ t: "build.edge", sceneId: run.sceneId, edges: PLATFORM.map((c) => ({ key: `${c.x},${c.y},w`, feature: { kind: "wall" as const } })) });
    await waitFor("the platform", () => Object.keys(dmSocket.state?.buildChunks ?? {}).length > 0 || null);
    await reopened(dm);
    await keyOnMap(dm, "t");
    await markerFocused(dm);
    const start = (await ghostsAt(dm))[0]!;
    const goal = { x: 14, y: 10 };
    // Up or down first, then from the platform's far side over its walls to the cell one in from its west edge.
    const dy = goal.y - Math.floor(start.y);
    for (let i = 0; i < Math.abs(dy); i++) await dm.keyboard.press(dy > 0 ? "ArrowDown" : "ArrowUp");
    const right = 17 - Math.floor(start.x);
    for (let i = 0; i < Math.abs(right); i++) await dm.keyboard.press(right > 0 ? "ArrowRight" : "ArrowLeft");
    for (let i = 0; i < 17 - goal.x; i++) await dm.keyboard.press("ArrowLeft");
    await says(dm, /it started, at O11\. On ground 10 ft up\.$/);
    const at = (await ghostsAt(dm))[0]!;
    assert.deepEqual([Math.floor(at.x), Math.floor(at.y)], [goal.x, goal.y]);
    await shots.take(dm, "placekeys-raised");
    const [token] = await placing(1, () => dm.keyboard.press("Enter"));
    assert.deepEqual([token!.x, token!.y, token!.elevation], [goal.x, goal.y, 10]);
    await clearTokens();
  });

  test("pk-9. in Isometric the arrows go by the screen at every turn, the ghost lies where the token lands, and a click there sends the same", async () => {
    for (const turn of [0, 1, 2, 3] as const) {
      await isoOn(turn);
      await keyOnMap(dm, "t");
      await markerFocused(dm);
      for (const [key, times] of [["ArrowUp", 1], ["ArrowRight", 6]] as const) {
        const before = await flatGhost(dm);
        await dm.keyboard.press(key);
        await dm.waitForTimeout(150);
        const then = await flatGhost(dm);
        assert.ok(key === "ArrowUp" ? then.y < before.y : then.x > before.x, `turn ${turn}: ${key} moved the ghost ${JSON.stringify([before, then])}`);
        for (let i = 1; i < times; i++) await dm.keyboard.press(key);
      }
      await dm.waitForTimeout(200);
      const [ghost] = await ghostMiddles(dm);
      const cell = await isoCellAt(dm, ghost!);
      assert.ok(cell, `turn ${turn}: the ghost lies on a cell's drawn middle: ${JSON.stringify(ghost)}`);
      if (turn === 0) await shots.take(dm, "placekeys-isometric");
      const since = dmSocket.sent.length;
      const [token] = await placing(1, () => dm.keyboard.press("Enter"));
      assert.deepEqual([token!.x, token!.y, token!.elevation ?? 0], [cell.x, cell.y, onPlatform(cell) ? 10 : 0], `turn ${turn}`);
      const byKeys = creates(since);
      await clearTokens();

      await pickTool(dm, "Add token");
      assert.equal(await marker(dm).count(), 0);
      await dm.waitForTimeout(400);
      const [p] = await isoPoints(dm, [drawnMiddle(cell)]);
      const clicked = dmSocket.sent.length;
      await placing(1, () => dm.mouse.click(p!.x, p!.y));
      assert.deepEqual(byKeys, creates(clicked), `turn ${turn}: the same inputs from a click there`);
      await clearTokens();
    }
  });

  test("pk-10. in Isometric the ghost climbs onto the platform, and a turn of the view counts the steps anew", async () => {
    await isoOn(0);
    await keyOnMap(dm, "t");
    await markerFocused(dm);
    // The platform stands over the scene's middle, so a few steps round the start reach its top.
    let up = false;
    for (const key of ["ArrowDown", "ArrowRight", "ArrowDown", "ArrowRight", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft"]) {
      await dm.keyboard.press(key);
      await dm.waitForTimeout(80);
      up = /On ground 10 ft up\./.test(await said(dm));
      if (up) break;
    }
    assert.ok(up, "the arrows reached the platform");
    await dm.waitForTimeout(200);
    const cell = await isoCellAt(dm, (await ghostMiddles(dm))[0]!);
    assert.ok(cell && onPlatform(cell), `the ghost lies on the platform's top: ${JSON.stringify(cell)}`);
    await shots.take(dm, "placekeys-isometric-raised");
    await dm.keyboard.press("e");
    await says(dm, "The view turned. Steps count from here.");
    await dm.keyboard.press("ArrowLeft");
    await says(dm, /^1 square left from where it started, at [A-Z]+\d+\./);
    await placing(1, () => row(dm).getByRole("button", { name: "Place at the marker", exact: true }).click());
    await clearTokens();
    await dm.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick("follow"));
  });

  test("pk-11. another floor ends the marker and says so, focus goes to the map, and Add token then places on that floor", async () => {
    await ops.send({ t: "scene.create", scene: { id: run.upper, name: "Yard", bounds: BOUNDS }, floor: { beside: run.sceneId, side: "above", besideName: "Ground", name: "Upper floor" } });
    await waitFor("the upper floor", () => dmSocket.state?.scenes[run.upper]);
    await reopened(dm);
    await (await goblinCard(3)).focus();
    await dm.keyboard.press("Enter");
    await markerFocused(dm);
    await dm.keyboard.press("]");
    await says(dm, "The marker stopped. Another map is showing, so pick what to place again.");
    await focusIs(dm, "Map", "focus after the floor changed");
    assert.equal(await marker(dm).count(), 0);
    await row(dm).waitFor();
    await dm.keyboard.press("ArrowUp");
    assert.equal(await markerFocused(dm), "Placement marker for a blank monster", "the goblins no longer wait");
    const [token] = await placing(1, () => dm.keyboard.press("Enter"));
    assert.equal(token!.sceneId, run.upper);
    await clearTokens();
    await keyOnMap(dm, "[");
  });

  test("pk-12. on a phone Add token shows no marker, and the row places in the middle of the map its bars leave clear", async () => {
    const { context, page } = await dmPhone(390, 844);
    try {
      await pickTool(page, "Add token");
      await row(page).waitFor();
      assert.equal(await marker(page).count(), 0);
      await pagePoint(page, BOUNDS, { x: 0, y: 0 });
      const canvas = await mapCanvasBox(page);
      const cam = (await readCamera(page))!;
      const clear = await clearMap(page);
      await shots.take(page, "placekeys-phone-row");
      const [token] = await placing(1, () => pressOption(page, "Add token", "Place in the middle"));
      const at = { x: canvas.x + cam.x + (token!.x + 0.5) * cam.scale, y: canvas.y + cam.y + (token!.y + 0.5) * cam.scale };
      const want = { x: (clear.left + clear.right) / 2, y: (clear.top + clear.bottom) / 2 };
      // To the cell its middle lies in, and the few px the bars' own edges take.
      assert.ok(Math.abs(at.x - want.x) <= cam.scale && Math.abs(at.y - want.y) <= cam.scale + 12, `placed at ${JSON.stringify(at)}, the clear map's middle is ${JSON.stringify(want)}, a cell ${cam.scale} px`);
      assert.equal(await marker(page).count(), 0);
      await clearTokens();
    } finally {
      await context.close();
    }
  });

  test("pk-13. at the closest zoom on a 320 px phone with a keyboard, the marker's ring fits the clear map with its aim in the middle", async () => {
    const { context, page } = await dmPhone(320, 568);
    try {
      await keyOnMap(page, "t");
      await markerFocused(page);
      for (let i = 0; i < 24; i++) await page.keyboard.press("+");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(400);
      const ring = (await marker(page).boundingBox())!;
      const clear = await clearMap(page);
      await shots.take(page, "placekeys-phone-closest");
      assert.ok(ring.x >= clear.left && ring.x + ring.width <= clear.right && ring.y >= clear.top && ring.y + ring.height <= clear.bottom, `inside the clear map: ${JSON.stringify({ ring, clear })}`);
      assert.ok(Math.abs(ring.x + ring.width / 2 - (clear.left + clear.right) / 2) < 2, "its aim in the middle");
    } finally {
      await context.close();
    }
  });

  test("pk-14. a hidden goblin placed by keys reaches neither Pat nor the display, and the preview of a player takes no marker", async () => {
    await dm.bringToFront();
    await reopened(dm);
    await (await goblinCard(1, true)).focus();
    await dm.keyboard.press("Enter");
    await markerFocused(dm);
    const from = { pat: patSocket.received.length, display: tvSocket.received.length };
    for (const key of ["ArrowUp", "ArrowUp", "ArrowLeft"]) await dm.keyboard.press(key);
    const [token] = await placing(1, () => dm.keyboard.press("Enter"));
    assert.equal(token!.visibility, "dm");
    // A token everyone sees, sent after it, shows that all before it has arrived.
    const statue = await statueAt(2, 2);
    for (const [socket, since] of [[patSocket, from.pat], [tvSocket, from.display]] as const) {
      await waitFor(`the statue on ${socket.label}`, () => socket.state?.tokens[statue]);
      const frames = socket.received.slice(since).join("\n");
      assert.ok(!frames.includes(token!.id) && !/goblin|marker|placing/i.test(frames), `${socket.label} received nothing of it`);
      assert.equal(socket.state?.tokens[token!.id], undefined);
    }

    await openSideTab(dm, "DM");
    await dm.getByRole("combobox", { name: "View as a player" }).selectOption({ label: "Pat" });
    await dm.getByRole("button", { name: "View", exact: true }).click();
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.locator(".konvajs-content").first().waitFor();
    const since = dmSocket.sent.length;
    for (const key of ["t", "ArrowRight"]) await keyOnMap(dm, key);
    await dm.waitForTimeout(400);
    assert.equal(await marker(dm).count(), 0);
    assert.deepEqual(opsSince(since), []);
    await dm.keyboard.press("Escape");
    await preview.waitFor({ state: "detached" });
    await clearTokens();
  });

  test("pk-15. no page logged an error", () => {
    for (const c of Object.values(consoles)) assert.deepEqual(c.errors, [], `${c.label}'s console`);
  });
});
