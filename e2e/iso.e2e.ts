import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { uuidv7 } from "#shared/ids.ts";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import sharp from "sharp";
import { mapCanvasBox, ConsoleWatch, openSceneGroup, openSideTab, OpSocket, pagePoint, pickOption, pickTool, readCamera, reopenRoom, Shots, sideTabName, SocketWatch, startServer, waitFor, wholeInReach, type Server } from "./harness.ts";
import { previewAs } from "./helpers/groups.ts";
import { alignmentLines, LIMIT_PX, measureAlignment } from "./helpers/alignment.ts";
import { pressScene, pressSettled } from "./helpers/pressAgain.ts";
import { openView, shownView } from "./helpers/viewMenu.ts";
import { boardSizes } from "../client/lib/boardScale.ts";
import { boardTheme } from "../client/lib/theme.ts";
import { isometric, toView, toWorld, type Turn, type ViewPoint } from "../client/lib/view.ts";
import type { Op } from "../shared/protocol.ts";
import { placedOnHex } from "../shared/rules/footprint.ts";
import { standsInScene } from "../shared/rules/sceneEdge.ts";
import { cornerAt, hexCenter, hexCorners, hexInScene, hexNeighbors, type Hex, type HexGrid } from "../shared/rules/hex.ts";
import { TRAP_ICON_PATH } from "../client/features/traps/icon.ts";

/**
 * The isometric view's choice (docs/design/design-v1-isometric-view.md 7 and
 * 8): the View button and its menu, a scene's Suggested view, the keys I, Q and
 * E, and the table display's rows. A DM on a computer, Pat on a phone and a TV.
 *
 * Every page offers Isometric (client/features/view/store.ts isoReady).
 * The DM's and Pat's pages also carry the test flag, which installs the
 * hook the input cases pick and turn with (client/canvas/relief/isoTest.ts).
 * A plain browser checks that the choice is there without it.
 *
 * The ISOA steps are areas standing as their real shapes
 * (docs/design/design-v1-iso-area-shapes.md 8), read through the
 * hook's layout of the board (relief/isoTest.ts): which areas stand, the
 * order their bands and the standees draw in, and the rings at bases.
 *
 * It runs with `pnpm test:e2e` on its own port: E2E_PORT plus five, as
 * size.e2e.ts does, since the runs never overlap. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 5;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-iso-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

/** Set before the app's first script, as only a test or the bench sets it: it installs the test hook (relief/isoTest.ts) and offers nothing. */
const HOOK_FLAG = "globalThis.__rvttIsoTest = true;";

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
const consoles = { dm: new ConsoleWatch("dm"), pat: new ConsoleWatch("pat"), tv: new ConsoleWatch("tv"), phone: new ConsoleWatch("phone"), keys: new ConsoleWatch("keys") };

const run = {
  roomId: "",
  roomName: `E2E iso ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  sceneId: "",
  secondId: uuidv7(),
};

async function join(context: BrowserContext, name: string, color: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

const viewButton = (page: Page) => page.getByRole("button", { name: /^View: / });
const viewMenu = (page: Page) => page.getByRole("dialog", { name: "View" });

/** The status dot and chips share a middle, but keep their own heights. */
async function checkBlackoutBar(bar: Locator, scale: number, at: string): Promise<void> {
  const row = bar.locator(":scope > div").first();
  const box = await row.boundingBox();
  assert.ok(box, `${at}: no top-bar row`);
  assert.ok(Math.abs(box.height - 52 * scale) <= LIMIT_PX, `${at}: the top-bar row changed height`);
  const middle = box.y + box.height / 2;
  const middles: number[] = [];
  const parts = row.locator(":scope > *");
  for (const part of await parts.all()) {
    const b = await part.boundingBox();
    if (!b || b.width === 0 || b.height === 0) continue;
    middles.push(b.y + b.height / 2);
    assert.ok(Math.abs(b.y + b.height / 2 - middle) <= LIMIT_PX, `${at}: a top-bar part is off the row's middle`);
  }
  // Players see black, or where the bar is short the crossed eye standing as the DM chip (docs/design/design-v1-qol.md 4, C2).
  const blackout = bar.locator('[data-chip="blackout"], [data-chip="dm"][data-chip-form="eye"]');
  assert.equal(await blackout.count(), 1, `${at}: one blackout chip`);
  const groups: [Locator, number, string][] = [
    [bar.getByRole("status", { name: "Connected", exact: true }), 10, "connection dot"],
    // A chip is a 44 px tall target, counted with the buttons, around its 28 px pill (design-v1-qol.md 4, The chips' look).
    [bar.locator("[data-chip] > span"), 28, "chip"],
    [bar.getByRole("button"), 44, "button"],
  ];
  for (const [members, height, name] of groups) {
    assert.ok(await members.count(), `${at}: no ${name}`);
    const heights: number[] = [];
    for (const member of await members.all()) {
      const b = await member.boundingBox();
      assert.ok(b, `${at}: no ${name} box`);
      heights.push(b.height);
      middles.push(b.y + b.height / 2);
      assert.ok(Math.abs(b.height - height * scale) <= LIMIT_PX, `${at}: ${name} height ${b.height} instead of ${height * scale}`);
      assert.ok(Math.abs(b.y + b.height / 2 - middle) <= LIMIT_PX, `${at}: ${name} is off the row's middle`);
    }
    assert.ok(Math.max(...heights) - Math.min(...heights) <= LIMIT_PX, `${at}: ${name} heights differ`);
  }
  assert.ok(Math.max(...middles) - Math.min(...middles) <= LIMIT_PX, `${at}: top-bar parts do not share one middle`);
  // Measure each part's contents without treating the painted 10 px dot as a 28 px chip.
  assert.deepEqual(alignmentLines(await measureAlignment(parts), at), []);
}

/** What this browser keeps for the room under `key`, parsed. */
async function stored(page: Page, key: string): Promise<unknown> {
  const raw = await page.evaluate((k) => (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem(k), key);
  return raw === null ? null : JSON.parse(raw);
}

async function untilShown(page: Page, want: string): Promise<void> {
  let seen = "";
  try {
    await waitFor(`the board in ${want}`, async () => ((seen = await shownView(page)) === want ? true : null));
  } catch (err) {
    throw new Error(`${(err as Error).message}: showed ${seen}`);
  }
}

/** The words the elements an element's aria-describedby names hold. */
function description(el: Locator): Promise<string> {
  return el.evaluate((node) => {
    const el = node as unknown as { getAttribute(name: string): string | null; ownerDocument: { getElementById(id: string): { textContent: string | null } | null } };
    return (el.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .map((id: string) => el.ownerDocument.getElementById(id)?.textContent ?? "")
      .join(" ");
  });
}

/**
 * Where the popover's turn row and its whole menu end. The popover keeps
 * the size it opened with (components/Popover.tsx), so a pick that moves
 * either leaves an empty band or pushes the reason under "Scroll for more"
 * (ISO5-OPUS-9).
 */
async function menuFoot(menu: Locator): Promise<{ turns: number; body: number }> {
  const bottom = async (el: Locator) => {
    const b = await el.boundingBox();
    assert.ok(b, "drawn");
    return b.y + b.height;
  };
  return { turns: await bottom(menu.getByRole("button", { name: "Turn right", exact: true })), body: await bottom(menu.locator("[data-view-menu]")) };
}

async function sameFoot(menu: Locator, before: { turns: number; body: number }, what: string): Promise<void> {
  const after = await menuFoot(menu);
  assert.ok(Math.abs(after.turns - before.turns) <= 1, `${what}: the turn row ended at ${before.turns}, now ${after.turns}`);
  assert.ok(Math.abs(after.body - before.body) <= 1, `${what}: the menu ended at ${before.body}, now ${after.body}`);
  assert.equal(await menu.getByText("Scroll for more").count(), 0, `${what}: the popover says Scroll for more`);
  const [scroll, client] = await menu.evaluate((el) => [(el as unknown as { scrollHeight: number }).scrollHeight, (el as unknown as { clientHeight: number }).clientHeight]);
  assert.ok(scroll <= client + 1, `${what}: the popover scrolls, ${scroll} past ${client}`);
}

/** Pairs a display page with the room by a code from the DM. */
async function pairDisplay(page: Page): Promise<void> {
  const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
  assert.equal(res.status(), 201, await res.text());
  await page.goto(`${server.origin}/display`);
  await page.getByLabel("Code from the DM's screen").fill(((await res.json()) as { code: string }).code);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.locator(".konvajs-content").first().waitFor();
}

/** Keys go to the page, not to a tab or button that kept focus. */
async function blur(page: Page): Promise<void> {
  await page.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur?(): void } | null } }).document.activeElement?.blur?.());
}

/** The polite status's region outside the menu, once it says `words`. */
async function said(page: Page, words: string): Promise<void> {
  await page.locator("[data-rvtt-view-status]").filter({ hasText: words }).first().waitFor({ state: "attached" });
}

async function openMenu(page: Page, touch: boolean): Promise<Locator> {
  await openView(page, touch ? (at) => at.tap() : undefined);
  const menu = viewMenu(page);
  await menu.waitFor();
  await onCheckedRadio(page, menu);
  return menu;
}

/**
 * Any open of the menu, a tap and a click too, puts focus on the checked
 * radio, and after a pointer draws no ring (design 8, D-261026-12).
 */
async function onCheckedRadio(page: Page, menu: Locator): Promise<void> {
  const checked = menu.locator("input[type=radio]:checked");
  await waitFor("focus on the checked radio", () => checked.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement || null));
  const ring = await checked.evaluate((el) => {
    const label = (el as unknown as { parentElement: unknown }).parentElement;
    return (globalThis as unknown as { getComputedStyle(e: unknown): { outlineStyle: string } }).getComputedStyle(label).outlineStyle;
  });
  assert.equal(ring, "none", "no ring after a pointer");
}

async function closeMenu(page: Page, touch: boolean): Promise<void> {
  const menu = viewMenu(page);
  if (touch) await menu.getByRole("button", { name: /^Close/ }).tap();
  else await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
}

async function suggest(view: "Top-down" | "Isometric"): Promise<void> {
  await openSideTab(dm, "Scenes");
  const group = (await openSceneGroup(dm.getByRole("tabpanel", { name: "Scenes" }), "Size and view")).getByRole("radiogroup", { name: "Suggested view" });
  await group.getByRole("radio", { name: view }).check();
}

/** A plain map image of one color, uploaded as the DM, placed at 25 px a cell. */
async function uploadMap(rgb: [number, number, number]) {
  const data = await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
  const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=map`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
  assert.ok(res.ok(), `the upload answered ${res.status()}`);
  const row = (await res.json()) as { id: string; width: number; height: number };
  return { assetId: row.id, widthPx: row.width, heightPx: row.height, cellPx: 25, originPx: { x: 0, y: 0 } };
}

/** The scale of the board on screen, in pixels a cell. */
function boardScale(page: Page): Promise<number> {
  return page.evaluate(() => {
    const konva = (globalThis as unknown as { Konva: { stages: { width(): number; scaleX(): number }[] } }).Konva;
    return Math.max(...konva.stages.filter((st) => st.width() > 0).map((st) => st.scaleX()));
  });
}

/**
 * What the visible isometric board draws, read from Konva's own nodes on the
 * ground stage, which never listens, and on the main stage's drag layer and
 * overlay. A ring's line is a Shape dashed 8 by 5 (measure/ringScene.ts), an
 * aura's shading a Shape filled in its color, and a pill a Label with its
 * words. `clipped` counts the aura's shadings under a
 * group with a clip, as one moving over fog draws. `ringColors` holds each
 * ring's line color, set by its creature's disposition.
 */
type IsoMarks = {
  ground: { rings: number; aura: number; texts: string[] };
  drag: { rings: number; ringColors: string[]; texts: string[]; uprightTexts: string[]; circles: number };
  overlay: { rings: number; ringColors: string[]; aura: number; clipped: number; texts: string[] };
};

function isoMarks(page: Page, auraColor: string): Promise<IsoMarks | null> {
  return page.evaluate((color) => {
    type Node = {
      dash?: () => number[] | undefined;
      fill?: () => string | undefined;
      stroke?: () => string | undefined;
      text?: () => string;
      clipFunc?: () => unknown;
      getParent(): Node | null;
      getAbsoluteTransform(): { decompose(): { rotation: number; scaleX: number; scaleY: number } };
      find(selector: string): Node[];
    };
    type Stage = { width(): number; visible(): boolean; listening(): boolean; getLayers(): Node[]; find(s: string): Node[] };
    const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
    const shown = konva.stages.filter((s) => s.width() > 0 && s.visible());
    const ground = shown.find((s) => !s.listening());
    const main = shown.find((s) => s.listening());
    if (!ground || !main) return null;
    const layers = main.getLayers();
    const drag = layers[1]!;
    const overlay = layers[2]!;
    const ringLines = (n: { find(s: string): Node[] }) => n.find("Shape").filter((x) => JSON.stringify(x.dash?.()) === "[8,5]");
    const rings = (n: { find(s: string): Node[] }) => ringLines(n).length;
    const ringColors = (n: { find(s: string): Node[] }) => ringLines(n).map((x) => x.stroke?.() ?? "");
    const auras = (n: { find(s: string): Node[] }) => n.find("Shape").filter((x) => x.fill?.() === color);
    const texts = (n: { find(s: string): Node[] }) => n.find("Text").map((t) => t.text?.() ?? "");
    const clippedBy = (x: Node) => {
      for (let p = x.getParent(); p; p = p.getParent()) if (p.clipFunc?.()) return true;
      return false;
    };
    const upright = (t: Node) => {
      const d = t.getAbsoluteTransform().decompose();
      return Math.abs(d.rotation % 360) < 0.01 && Math.abs(d.scaleX - d.scaleY) < 1e-6 * Math.abs(d.scaleX);
    };
    return {
      ground: { rings: rings(ground), aura: auras(ground).length, texts: texts(ground) },
      drag: { rings: rings(drag), ringColors: ringColors(drag), texts: texts(drag), uprightTexts: drag.find("Text").filter(upright).map((t) => t.text?.() ?? ""), circles: drag.find("Circle").length },
      overlay: { rings: rings(overlay), ringColors: ringColors(overlay), aura: auras(overlay).length, clipped: auras(overlay).filter(clippedBy).length, texts: overlay.find("Text").filter(upright).map((t) => t.text?.() ?? "") },
    };
  }, auraColor);
}

/**
 * A drag's dashed reach rings (movement/MoveLayer.tsx ReachRings) on the
 * visible main stage, each by its creature's id with the page box it covers.
 */
function reachRings(page: Page): Promise<{ id: string; x: number; y: number; width: number; height: number }[]> {
  return page.evaluate(() => {
    type Node = { name(): string; isVisible(): boolean; getClientRect(): { x: number; y: number; width: number; height: number } };
    type Stage = { width(): number; visible(): boolean; listening(): boolean; find(s: string): Node[]; container(): { getBoundingClientRect(): { left: number; top: number } } };
    const main = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
    if (!main) return [];
    const c = main.container().getBoundingClientRect();
    return main
      .find(".reach-ring")
      .filter((n) => n.isVisible())
      .map((n) => {
        const r = n.getClientRect();
        return { id: n.name().split(" ").find((part) => part.startsWith("reach-") && part !== "reach-ring")!.slice("reach-".length), x: c.left + r.x, y: c.top + r.y, width: r.width, height: r.height };
      });
  });
}

/** Whether a frame a page received ends another member's drag of `tokenId`, at its drop or by its cancel. */
function endsDrag(frame: string, tokenId: string): boolean {
  try {
    const msg = JSON.parse(frame) as { t?: string; e?: { k?: string; tokenId?: string } };
    return msg.t === "eph" && (msg.e?.k === "dragEnd" || msg.e?.k === "dragCancel") && msg.e.tokenId === tokenId;
  } catch {
    return false;
  }
}

/** The isometric main stage's camera and the page point of its corner. */
async function isoCamera(page: Page): Promise<{ x: number; y: number; scale: number; left: number; top: number }> {
  const cam = await page.evaluate(() => {
    const konva = (globalThis as unknown as { Konva: { stages: { width(): number; visible(): boolean; listening(): boolean; x(): number; y(): number; scaleX(): number; container(): { getBoundingClientRect(): { left: number; top: number } } }[] } }).Konva;
    const main = konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
    if (!main) return null;
    const r = main.container().getBoundingClientRect();
    return { x: main.x(), y: main.y(), scale: main.scaleX(), left: r.left, top: r.top };
  });
  assert.ok(cam, "the isometric board shows");
  return cam;
}

/** FU39-C: the middle the bars leave clear, in the same view units as the area centers. */
async function clearMiddle(page: Page): Promise<{ x: number; y: number }> {
  const cam = await isoCamera(page);
  const canvas = await page.evaluate(() => {
    type Stage = { width(): number; height(): number; visible(): boolean; listening(): boolean };
    const main = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
    if (!main) throw new Error("no isometric board on screen");
    return { width: main.width(), height: main.height() };
  });
  const bar = await page.locator("[data-rvtt-topbar]").boundingBox();
  const tools = await page.getByRole("navigation", { name: "Tools", exact: true }).boundingBox();
  assert.ok(bar && tools, "the bars over the board show");
  const top = Math.max(cam.top, bar.y + bar.height);
  let bottom = Math.min(cam.top + canvas.height, tools.y);
  for (const options of await page.getByRole("toolbar", { name: / options$/ }).all()) {
    const box = await options.boundingBox();
    if (box) bottom = Math.min(bottom, box.y);
    // The options' reading line can stand above its own row, outside that row's box.
    for (const line of await options.locator('[data-options-line="shown"]').all()) {
      const lineBox = await line.boundingBox();
      if (lineBox) bottom = Math.min(bottom, lineBox.y);
    }
  }
  assert.ok(bottom > top, "the bars leave some of the canvas clear");
  return { x: (canvas.width / 2 - cam.x) / cam.scale, y: ((top + bottom) / 2 - cam.top - cam.y) / cam.scale };
}

/** Where a token's standee shows on the page: the middle of its node's box on screen. */
async function standeeAt(page: Page, tokenId: string): Promise<{ x: number; y: number }> {
  const at = await page.evaluate((id) => {
    const konva = (globalThis as unknown as { Konva: { stages: { width(): number; visible(): boolean; listening(): boolean; findOne(s: string): { getClientRect(): { x: number; y: number; width: number; height: number } } | undefined; container(): { getBoundingClientRect(): { left: number; top: number } } }[] } }).Konva;
    const main = konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
    const node = main?.findOne(`#${id}`);
    if (!main || !node) return null;
    const r = node.getClientRect();
    const c = main.container().getBoundingClientRect();
    return { x: c.left + r.x + r.width / 2, y: c.top + r.y + r.height / 2 };
  }, tokenId);
  assert.ok(at, `${tokenId} stands on the board`);
  return at;
}


// ---------------------------------------------------------------- raised hexes

/** The map's stripes, one cell wide down the scene, so a pixel names the world column it came from. */
const STRIPES: readonly [number, number, number][] = [
  [200, 60, 60],
  [60, 170, 70],
  [60, 90, 200],
  [210, 190, 60],
  [160, 70, 180],
  [60, 180, 190],
];

/** A map of STRIPES at 25 px a cell over the scene, uploaded as the DM. */
async function uploadStripes(bounds: { w: number; h: number }) {
  const cellPx = 25;
  const width = bounds.w * cellPx;
  const height = bounds.h * cellPx;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(STRIPES[Math.floor(x / cellPx) % 6]!, (y * width + x) * 3);
  const data = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=map`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
  assert.ok(res.ok(), `the upload answered ${res.status()}`);
  const row = (await res.json()) as { id: string; width: number; height: number };
  return { assetId: row.id, widthPx: row.width, heightPx: row.height, cellPx, originPx: { x: 0, y: 0 } };
}

/** A page point's view point on the isometric board. */
async function viewOf(page: Page, p: { x: number; y: number }): Promise<ViewPoint> {
  const cam = await isoCamera(page);
  return { x: (p.x - cam.left - cam.x) / cam.scale, y: (p.y - cam.top - cam.y) / cam.scale } as ViewPoint;
}

/** The page's color at a point, the average of the 3 by 3 device pixels round it. */
async function pixelAt(page: Page, p: { x: number; y: number }): Promise<number[]> {
  const png = await page.screenshot({ clip: { x: p.x - 1, y: p.y - 1, width: 3, height: 3 } });
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  const n = info.width * info.height;
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) sum[c]! += data[i * 3 + c]!;
  return sum.map((v) => v / n);
}

// ---------------------------------------------------------------- areas standing as their real shapes

/** The cavern: fog on and all of it revealed to Pat, Pat's Thorn in his Spirit Guardians, a bat in a 20 ft sphere 10 ft up, and a goblin under a cone aimed 40 degrees up. */
const cavern = { sceneId: "", thorn: uuidv7(), bat: uuidv7(), archer: uuidv7(), goblin: uuidv7(), sphere: uuidv7(), guardians: uuidv7(), cone: uuidv7(), secret: uuidv7(), field: "" };
const SPHERE = "#3fa7ff";
const GUARDIANS = "#8e4ec6";
const CONE = "#f38400";

/** A generated dungeon with secret doors, from the server's fixture (client/features/dungeon/ops.fixture.test.ts), for DG2M-ISO. */
const SECRETS_DUNGEON = (JSON.parse(readFileSync(new URL("../server/rooms/dungeon.fixture.json", import.meta.url), "utf8")) as { dungeons: { name: string; sceneId: string; rooms: { x: number; y: number; w: number; h: number }[]; ops: Op[] }[] }).dungeons.find((d) => d.name === "secrets")!;

/** An upright piece of wall, door or window as the test hook gives it (relief/isoTest.ts BoardLayout walls). */
type StandingWall = { id: string; kind: string; ax: number; ay: number; bx: number; by: number; auto: boolean; framed: boolean; base: number; rise: number };

/** The upright pieces on a grid edge's line that cover its middle, read in the page so a whole dungeon's walls never cross the wire. */
function wallsOn(page: Page, edge: string): Promise<StandingWall[] | null> {
  return page.evaluate((key) => {
    const layout = (globalThis as unknown as { __rvttIsoHook?: { layout?(): { walls?: StandingWall[] } | null } }).__rvttIsoHook?.layout?.();
    if (!layout?.walls) return null;
    const [x, y, side] = key.split(",");
    const mx = Number(x) + (side === "n" ? 0.5 : 0);
    const my = Number(y) + (side === "w" ? 0.5 : 0);
    const on = (w: StandingWall) =>
      side === "w" ? w.ax === mx && w.bx === mx && Math.min(w.ay, w.by) <= my && Math.max(w.ay, w.by) >= my : w.ay === my && w.by === my && Math.min(w.ax, w.bx) <= mx && Math.max(w.ax, w.bx) >= mx;
    return layout.walls.filter(on);
  }, edge);
}

/** The board's depth list as the test hook gives it (relief/isoTest.ts BoardLayout). */
type BoardLayout = {
  order: ({ kind: "standee"; id: string } | { kind: "band"; area: string; band: number })[];
  standing: string[];
  waiting: boolean;
  rings: Record<string, string[]>;
  steps: { x: number; y: number; d: string; lo: number; hi: number }[];
  leaves: { door: string; ax: number; ay: number; bx: number; by: number; base: number }[];
};

function boardLayout(page: Page): Promise<BoardLayout | null> {
  return page.evaluate(() => (globalThis as unknown as { __rvttIsoHook?: { layout?(): unknown } }).__rvttIsoHook?.layout?.() ?? null) as Promise<BoardLayout | null>;
}

async function layoutWhen(page: Page, what: string, ok: (l: BoardLayout) => boolean, timeoutMs = 15_000): Promise<BoardLayout> {
  let last: BoardLayout | null = null;
  try {
    return await waitFor(what, async () => ((last = await boardLayout(page)) && ok(last) ? last : null), timeoutMs);
  } catch (err) {
    throw new Error(`${(err as Error).message}: ${JSON.stringify(last)}`);
  }
}

/** Whether a standee draws between an area's bands: some of them before it and some after. */
function between(l: BoardLayout, area: string, id: string): boolean {
  const at = l.order.findIndex((e) => e.kind === "standee" && e.id === id);
  const bands = l.order.map((e, i) => (e.kind === "band" && e.area === area ? i : -1)).filter((i) => i >= 0);
  return at >= 0 && bands.some((i) => i < at) && bands.some((i) => i > at);
}

/** The middles on the page of a standee's own ring and of the caught rings round it (TokenNode.tsx CaughtRing). */
function ringMiddles(page: Page, tokenId: string): Promise<{ own: { x: number; y: number } | null; caught: { x: number; y: number }[] }> {
  return page.evaluate((id) => {
    type Node = { getClientRect(): { x: number; y: number; width: number; height: number }; find(s: string): Node[] };
    type Stage = { width(): number; visible(): boolean; listening(): boolean; findOne(s: string): Node | undefined };
    const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
    const main = konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
    const node = main?.findOne(`#${id}`);
    const mid = (n: Node) => {
      const r = n.getClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    };
    const own = node?.find(".standeeRing")[0];
    return { own: own ? mid(own) : null, caught: (node?.find(".caughtRing") ?? []).map(mid) };
  }, tokenId);
}

/** The areas' volumes in the drag layer, each as the place among the layer's children of the part holding it, and the place of the group local drags move standees into. */
function dragVolumes(page: Page): Promise<{ volumes: number[]; dragGround: number }> {
  return page.evaluate(() => {
    type Node = { getParent(): Node | null; name(): string; getChildren(): Node[]; find(s: string): Node[]; zIndex(): number };
    type Stage = { width(): number; visible(): boolean; listening(): boolean; getLayers(): Node[] };
    const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
    const main = konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
    const drag = main?.getLayers()[1];
    if (!drag) return { volumes: [], dragGround: -1 };
    const top = (n: Node) => {
      let at = n;
      while (at.getParent() && at.getParent() !== drag) at = at.getParent()!;
      return at.zIndex();
    };
    const ground = drag.find(".dragGround")[0];
    return { volumes: drag.find(".areaVolume").map(top), dragGround: ground ? top(ground) : -1 };
  });
}

/** The caught rings Top-down's way, a stroked round rectangle in an area's color, on the isometric ground stage. */
function groundRings(page: Page, color: string): Promise<number> {
  return page.evaluate((c) => {
    type Node = { stroke?: () => string | undefined; cornerRadius?: () => unknown };
    type Stage = { width(): number; visible(): boolean; listening(): boolean; find(s: string): Node[] };
    const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
    const ground = konva.stages.find((s) => s.width() > 0 && s.visible() && !s.listening());
    return ground ? ground.find("Rect").filter((r) => r.stroke?.() === c).length : -1;
  }, color);
}

/** The moving marks' room: a fogged hall with a goblin that wears an aura and a ring, and Pat's Bree with a ring of her own. */
const hall = { sceneId: "", patId: "", goblin: uuidv7(), bree: uuidv7() };
const AURA = "#e5484d";

// ---------------------------------------------------------------- input

const BREE = uuidv7();
const GRUM = uuidv7();
const FRONT = uuidv7();
const BEHIND = uuidv7();
/** View units a cell of height lifts (client/lib/view.ts K). */
const K = 0.8660254037844386;

function tokenOp(id: string, extra: Record<string, unknown>) {
  const actor = { hp: { cur: 30, max: 30, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
  return { t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", actor: { inline: actor }, ...extra } };
}

/**
 * The first scene as the input cases want it: fog on and all revealed, moves
 * not stopped by ledges, a 10 ft platform over cells 8 to 11 by 4 to 7, and
 * every page reopened at 40 px a cell around it.
 */
async function setUpSteps(): Promise<void> {
  const cells: string[] = [];
  for (let y = 4; y < 8; y++) for (let x = 8; x < 12; x++) cells.push(`${x},${y}`);
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: true, blockMovement: false, defaultView: { x: 8, y: 6, zoom: 40 } } });
  await ops.send({ t: "build.height", sceneId: run.sceneId, cells, height: 10 });
  await ops.send({ t: "fog.live", sceneId: run.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 20, h: 16 } }] });
  await reopenRoom(pat);
  await reopenRoom(dm);
}

/** Picks Isometric at a turn on a page, as the View menu does (relief/isoTest.ts), and waits for its board. */
async function isoOn(page: Page, turn: 0 | 1 | 2 | 3): Promise<void> {
  // A page just opened sets the hook once its board mounts.
  await waitFor("the test hook", () => page.evaluate(() => ("__rvttIsoHook" in globalThis ? true : null)));
  await page.evaluate((t) => {
    const hook = (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void; turn(t: number): void } }).__rvttIsoHook;
    hook.pick("isometric");
    hook.turn(t);
  }, turn);
  await untilShown(page, `isometric ${turn}`);
}

/** Where a world point at a height of `z` cells shows on the page, through the isometric board's relief (relief/IsoBoard.tsx). */
function isoPoint(page: Page, p: { x: number; y: number }, z: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([p, z, k]) => {
      type Node = { getChildren(): Node[]; getAbsoluteTransform(): { point(p: { x: number; y: number }): { x: number; y: number } } };
      type Stage = Node & { width(): number; listening(): boolean; scaleY(): number; getLayers(): Node[]; container(): { getBoundingClientRect(): { left: number; top: number } } };
      const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
      // The isometric main stage: on screen, and listening, which its ground stage never does.
      const stage = konva.stages.find((s) => s.width() > 0 && s.listening() && s.getLayers().length === 3);
      if (!stage) throw new Error("no isometric board on screen");
      const ground = stage.getLayers()[0]!.getChildren()[0]!.getChildren()[0]!;
      const at = ground.getAbsoluteTransform().point(p);
      const box = stage.container().getBoundingClientRect();
      return { x: box.left + at.x, y: box.top + at.y - k * z * stage.scaleY() };
    },
    [p, z, K] as const,
  );
}

/** Where a world point shows on the page in Top-down. */
function flatPoint(page: Page, p: { x: number; y: number }): Promise<{ x: number; y: number }> {
  return page.evaluate((p) => {
    type Stage = { width(): number; x(): number; y(): number; scaleX(): number; container(): { getBoundingClientRect(): { left: number; top: number } } };
    const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
    const stage = konva.stages.find((s) => s.width() > 0);
    if (!stage) throw new Error("no board on screen");
    const box = stage.container().getBoundingClientRect();
    return { x: box.left + stage.x() + p.x * stage.scaleX(), y: box.top + stage.y() + p.y * stage.scaleX() };
  }, p);
}

/** The name of a token node's parent on the isometric main stage: the drag layer's ground group while a local drag moves it. */
function parentOf(page: Page, id: string): Promise<string> {
  return page.evaluate((tokenId) => {
    type Node = { getParent(): Node | null; name(): string };
    type Stage = { width(): number; listening(): boolean; getLayers(): unknown[]; findOne(s: string): Node | undefined };
    const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
    const stage = konva.stages.find((s) => s.width() > 0 && s.listening() && s.getLayers().length === 3);
    return stage?.findOne(`#${tokenId}`)?.getParent()?.name() ?? "none";
  }, id);
}

/** A one-finger drag from one page point to another, in steps a frame apart, and the dragged node's parent mid-drag and after. */
async function touchDrag(page: Page, cdp: import("playwright-core").CDPSession, from: { x: number; y: number }, to: { x: number; y: number }, id: string): Promise<{ during: string; after: string }> {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y, id: 0 }] });
  await page.waitForTimeout(50);
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 0 }] });
    await page.waitForTimeout(20);
  }
  const during = await parentOf(page, id);
  await page.waitForTimeout(200);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(300);
  return { during, after: await parentOf(page, id) };
}

/** The texts the map shows on any of its stages, visible ones only. */
function boardTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Node = { text(): string; isVisible(): boolean };
    const konva = (globalThis as unknown as { Konva: { stages: { find(selector: string): Node[] }[] } }).Konva;
    return konva.stages.flatMap((st) => st.find("Text")).filter((t) => t.isVisible()).map((t) => t.text());
  });
}

/** A box on the page, in px. */
type PageBox = { x0: number; y0: number; x1: number; y1: number };
type PagePt = { x: number; y: number };

/**
 * What the board shows of a crowded floor (ISOLAB), read off every stage:
 * each pill's tag, pointer included, by its words; each trap badge's disc,
 * the circle drawn just before the wolf trap's path; and each creature's
 * figure apart from its name, its art's box and the ring at its base.
 */
function crowdOnScreen(page: Page, tokenIds: readonly string[], icon: string): Promise<{ pills: { text: string; box: PageBox }[]; badges: PageBox[]; figures: { art: PageBox; rings: PageBox[] }[] }> {
  return page.evaluate(([ids, icon]) => {
    type Rect = { x: number; y: number; width: number; height: number };
    type N = { id(): string; name(): string; getClassName(): string; isVisible(): boolean; getAttr(k: string): unknown; getParent(): { getChildren(): N[] } | null; getTag?(): N | undefined; getText?(): { text(): string } | undefined; find(f: string | ((n: N) => boolean)): N[]; getClientRect(o?: object): Rect };
    const stages = (globalThis as unknown as { Konva: { stages: (N & { width(): number; visible(): boolean })[] } }).Konva.stages.filter((s) => s.width() > 0 && s.visible());
    const box = (r: Rect) => ({ x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height });
    const seen = new Set<string>();
    const once = (key: string) => (seen.has(key) ? false : (seen.add(key), true));
    const pills: { text: string; box: PageBox }[] = [];
    const badges: PageBox[] = [];
    const figures: { art: PageBox; rings: PageBox[] }[] = [];
    for (const st of stages) {
      for (const label of st.find("Label")) {
        if (!label.isVisible()) continue;
        const r = (label.getTag?.() ?? label).getClientRect({ skipStroke: true, skipShadow: true });
        const text = (label.getText?.()?.text() ?? "").replace(/\n/g, " ");
        if (r.width > 0 && once(`${text}|${Math.round(r.x)},${Math.round(r.y)}`)) pills.push({ text, box: box(r) });
      }
      for (const path of st.find((n) => n.getClassName() === "Path" && n.getAttr("data") === icon && n.isVisible())) {
        const kids = path.getParent()?.getChildren() ?? [];
        const r = (kids[kids.indexOf(path) - 1] ?? path).getClientRect({ skipShadow: true });
        if (once(`badge ${Math.round(r.x)},${Math.round(r.y)}`)) badges.push(box(r));
      }
      for (const id of ids) for (const n of st.find((n) => n.id() === id)) {
        const shapes = n.find((c) => c.isVisible() && ["Image", "Circle", "Ellipse", "Rect", "Path", "Shape"].includes(c.getClassName()));
        const art = shapes.filter((c) => c.name() !== "standeeRing").map((c) => c.getClientRect({ skipShadow: true })).filter((r) => r.width > 0);
        if (art.length === 0) continue;
        const x0 = Math.min(...art.map((r) => r.x));
        const y0 = Math.min(...art.map((r) => r.y));
        figures.push({ art: { x0, y0, x1: Math.max(...art.map((r) => r.x + r.width)), y1: Math.max(...art.map((r) => r.y + r.height)) }, rings: shapes.filter((c) => c.name() === "standeeRing").map((c) => box(c.getClientRect({ skipShadow: true }))) });
      }
    }
    return { pills, badges, figures };
  }, [tokenIds, icon] as const);
}

/** World cells on the page through the ground plane, by way of a floor link's drawn outline (LinkLayer.tsx), which lies on it. */
function groundOnScreen(page: Page, linkId: string, points: readonly PagePt[]): Promise<PagePt[]> {
  return page.evaluate(([link, pts]) => {
    type N = { getClassName(): string; getAttr(k: string): unknown; getChildren?(): N[]; find(f: (n: N) => boolean): N[]; getAbsoluteTransform(): { point(p: PagePt): PagePt } };
    const stages = (globalThis as unknown as { Konva: { stages: (N & { width(): number })[] } }).Konva.stages.filter((s) => s.width() > 0);
    for (const st of stages) for (const g of st.find((n) => n.getAttr("data-floor-link") === link)) {
      const rim = (g.getChildren?.() ?? []).find((c) => c.getClassName() === "Shape");
      if (rim) return pts.map((p) => rim.getAbsoluteTransform().point(p));
    }
    throw new Error(`no outline for ${link}`);
  }, [linkId, points] as const);
}

/** The convex hull of points, which a pill covers by more than a pixel where no axis separates them (a diamond's box would count its empty corners). */
function hullOf(points: readonly PagePt[]): PagePt[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: PagePt, a: PagePt, b: PagePt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: PagePt[]) => {
    const out: PagePt[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half(pts.reverse())];
}

function coversHull(b: PageBox, hull: readonly PagePt[]): boolean {
  const rect = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }, ...hull.map((p, i) => ({ x: p.y - hull[(i + 1) % hull.length]!.y, y: hull[(i + 1) % hull.length]!.x - p.x }))];
  return axes.every((a) => {
    const on = (pts: readonly PagePt[]) => pts.map((p) => p.x * a.x + p.y * a.y);
    const [r, h] = [on(rect), on(hull)];
    return Math.min(Math.max(...r), Math.max(...h)) - Math.max(Math.min(...r), Math.min(...h)) > LIMIT_PX * Math.hypot(a.x, a.y);
  });
}

const boxesMeet = (a: PageBox, b: PageBox) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > LIMIT_PX && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > LIMIT_PX;

/**
 * Whether a box meets a creature's base ring by more than a pixel. Konva's
 * client rect of the ring is the box round its square turned a quarter and
 * squashed, its stroke included, so the ellipse to the stroke's outer edge
 * is that box over the square root of 2. A name keeps `margin` px more off
 * it: a Large or bigger creature's ring counts with room round its stroke,
 * while a smaller one's stroke may be touched (LP54-ISO-2).
 */
function meetsRing(b: PageBox, ring: PageBox, margin = 2): boolean {
  const cx = (ring.x0 + ring.x1) / 2;
  const cy = (ring.y0 + ring.y1) / 2;
  const a = (ring.x1 - ring.x0) / (2 * Math.SQRT2) + margin;
  const h = (ring.y1 - ring.y0) / (2 * Math.SQRT2) + margin;
  const s = { x0: b.x0 + LIMIT_PX, y0: b.y0 + LIMIT_PX, x1: b.x1 - LIMIT_PX, y1: b.y1 - LIMIT_PX };
  const px = Math.max(s.x0, Math.min(cx, s.x1));
  const py = Math.max(s.y0, Math.min(cy, s.y1));
  return s.x1 > s.x0 && s.y1 > s.y0 && ((px - cx) / a) ** 2 + ((py - cy) / h) ** 2 < 1;
}

/**
 * The trap a badge belongs to, of the traps' `zones`: the one it stands in, or the nearest.
 * On hexes a badge sits on its hex's corner, just outside the hex's own
 * outline on the screen.
 */
function nearestZone(c: PagePt, zones: readonly { owner: string; hull: readonly PagePt[] }[]): string | undefined {
  const reach = (hull: readonly PagePt[]) => {
    if (isInside(c, hull)) return 0;
    return Math.min(...hull.map((a, i) => {
      const b = hull[(i + 1) % hull.length]!;
      const len = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / len));
      return Math.hypot(c.x - a.x - t * (b.x - a.x), c.y - a.y - t * (b.y - a.y));
    }));
  };
  let best: { owner: string; d: number } | undefined;
  for (const z of zones) {
    const d = reach(z.hull);
    if (!best || d < best.d) best = { owner: z.owner, d };
  }
  return best?.owner;
}

function isInside(c: PagePt, hull: readonly PagePt[]): boolean {
  const signs = hull.map((a, i) => {
    const b = hull[(i + 1) % hull.length]!;
    return Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  });
  return signs.every((k) => k >= 0) || signs.every((k) => k <= 0);
}

// CI's e2e shard runs this file past 300 s, so it gets 600 s until the file is split.
describe("raccoon-vtt isometric view: the choice", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    patContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    for (const c of [dmContext, patContext]) await c.addInitScript(HOOK_FLAG);
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    consoles.dm.attach(dm);
    consoles.pat.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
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

  test("ISO-1. the DM's room with a second scene, Pat on a phone, and a page without the test flag that offers the choice all the same", async () => {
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
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "scene.create", scene: { id: run.secondId, name: "The crypt", bounds: { w: 20, h: 14 }, fogEnabled: false } });
    await join(patContext, "Pat", "#30a46c");
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("Pat's snapshot", () => patSocket.state);
    await pat.locator(".konvajs-content").first().waitFor();
    await dm.locator(".konvajs-content").first().waitFor();

    // The same DM in a browser no test flagged, as every device is: the choice is there, with no flag (the integration commit).
    const plainContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: await dmContext.storageState() });
    try {
      const plain = await plainContext.newPage();
      const plainConsole = new ConsoleWatch("plain");
      plainConsole.attach(plain);
      await plain.goto(`${server.origin}/r/${run.roomId}`);
      await plain.getByRole("button", { name: "Fit the map to the screen" }).waitFor();
      assert.equal(await plain.evaluate(() => "__rvttIsoTest" in globalThis), false, "no flag on this page");
      await viewButton(plain).waitFor();
      assert.equal(await plain.evaluate(() => "__rvttIsoHook" in globalThis), false, "nor the test hook");
      await openSideTab(plain, "Scenes");
      await (await openSceneGroup(plain.getByRole("tabpanel", { name: "Scenes" }), "Size and view")).getByRole("radiogroup", { name: "Suggested view" }).waitFor();
      await blur(plain);
      await plain.keyboard.press("?");
      const sheet = plain.getByRole("dialog", { name: /shortcuts/i });
      await sheet.waitFor();
      await sheet.getByText("Switch between top-down and isometric", { exact: true }).waitFor();
      await plain.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });

      // FU39-B: the blackout reminder folds into the DM chip's place before it can crowd the map controls.
      await ops.send({ t: "view.blackout", blackout: true });
      try {
        for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
          for (const scale of [1, 1.3]) {
            await plain.setViewportSize(size);
            await plain.evaluate((n) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(n)), scale);
            await reopenRoom(plain);
            const bar = plain.locator("[data-rvtt-topbar]");
            const full = bar.locator('[data-chip="blackout"]');
            const compact = bar.locator('[data-chip="dm"][data-chip-form="eye"]');
            await full.or(compact).waitFor();
            if (size.width === 320 && scale === 1.3) {
              await compact.waitFor();
              await waitFor("the View button folded into the menu", async () => ((await viewButton(plain).count()) === 0 ? true : null));
            }
            // Redo goes into the DM menu as the bar's last step (D-261225-565).
            for (const name of ["Undo", ...(size.width === 320 && scale === 1.3 ? [] : ["Redo"]), "Fit the map to the screen"]) {
              const button = bar.getByRole("button", { name, exact: true });
              await waitFor(`FU39-B: ${name} in reach at ${size.width}/${scale}`, async () => (await wholeInReach(button)) || null);
            }
            await checkBlackoutBar(bar, scale, `FU39-B blackout ${size.width}/${scale}`);
            await shots.take(plain, `fu39-b-blackout-${size.width}-${Math.round(scale * 100)}`);
          }
        }
      } finally {
        await ops.send({ t: "view.blackout", blackout: false });
      }
      assert.deepEqual(plainConsole.errors, []);
    } finally {
      await plainContext.close();
    }
  });

  test("ISO-2. Pat's page follows the scene: Top-down, then Isometric as soon as the DM suggests it, then Top-down again", async () => {
    await untilShown(pat, "top-down");
    let menu = await openMenu(pat, true);
    await menu.getByRole("radio", { name: "Follow the scene", checked: true }).waitFor();
    await menu.getByText("This scene suggests Top-down.").waitFor();
    assert.equal(await menu.getByRole("button", { name: "Turn right", exact: true }).count(), 0, "no turns in Top-down");
    await shots.take(pat, "iso-pat-menu-top-down");
    await closeMenu(pat, true);

    await suggest("Isometric");
    await untilShown(pat, "isometric 0");
    await said(pat, "Isometric view.");
    menu = await openMenu(pat, true);
    await menu.getByRole("radio", { name: "Follow the scene", checked: true }).waitFor();
    await menu.getByText("This scene suggests Isometric.").waitFor();
    await shots.take(pat, "iso-pat-menu-isometric");
    await closeMenu(pat, true);
    assert.deepEqual(await stored(pat, `rvtt.view.${run.roomId}`), null, "following stores nothing");

    await suggest("Top-down");
    await untilShown(pat, "top-down");
    await said(pat, "Top-down view.");
  });

  test("ISO-3. a turn holds per scene, survives a reload, and never stops Pat following the scene", async () => {
    await suggest("Isometric");
    await untilShown(pat, "isometric 0");
    let menu = await openMenu(pat, true);
    await menu.getByRole("button", { name: "Turn right", exact: true }).tap();
    await menu.locator("[data-rvtt-view-status]").filter({ hasText: "Turned right. The map's top edge faces down and to the right." }).waitFor({ state: "attached" });
    await closeMenu(pat, true);
    await untilShown(pat, "isometric 1");
    assert.deepEqual(await stored(pat, `rvtt.view.${run.roomId}`), { v: 1, turns: [[run.sceneId, 1]] }, "a turn alone is no pick");

    await reopenRoom(pat);
    await untilShown(pat, "isometric 1");
    menu = await openMenu(pat, true);
    await menu.getByRole("radio", { name: "Follow the scene", checked: true }).waitFor();
    await closeMenu(pat, true);

    // The crypt suggests Isometric too, and has a turn of its own.
    await ops.send({ t: "scene.update", sceneId: run.secondId, patch: { suggestedView: "isometric" } });
    await ops.send({ t: "room.setPlayerScene", sceneId: run.secondId });
    await untilShown(pat, "isometric 0");
    menu = await openMenu(pat, true);
    await menu.getByRole("button", { name: "Turn left", exact: true }).tap();
    await closeMenu(pat, true);
    await untilShown(pat, "isometric 3");
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    await untilShown(pat, "isometric 1");
    assert.deepEqual(await stored(pat, `rvtt.view.${run.roomId}`), {
      v: 1,
      turns: [
        [run.sceneId, 1],
        [run.secondId, 3],
      ],
    });

    await suggest("Top-down");
    await untilShown(pat, "top-down");
  });

  test("ISO-4. Pat's pick holds for the whole room, every scene, across a reload, until Follow the scene again", async () => {
    await suggest("Isometric");
    await untilShown(pat, "isometric 1");
    let menu = await openMenu(pat, true);
    await menu.getByRole("radio", { name: "Top-down" }).check();
    await closeMenu(pat, true);
    await untilShown(pat, "top-down");
    await ops.send({ t: "room.setPlayerScene", sceneId: run.secondId });
    await waitFor("Pat on the crypt", () => (patSocket.state?.meta.playerSceneId === run.secondId ? true : null));
    await pat.waitForTimeout(300);
    await untilShown(pat, "top-down");
    await reopenRoom(pat);
    await untilShown(pat, "top-down");
    assert.equal((await stored(pat, `rvtt.view.${run.roomId}`) as { pick?: string }).pick, "topDown");

    menu = await openMenu(pat, true);
    await menu.getByRole("radio", { name: "Follow the scene" }).check();
    await menu.locator("[data-rvtt-view-status]").filter({ hasText: "Following the scene: isometric." }).waitFor({ state: "attached" });
    await closeMenu(pat, true);
    await untilShown(pat, "isometric 3");
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    await untilShown(pat, "isometric 1");
    await suggest("Top-down");
    await untilShown(pat, "top-down");
  });

  test("ISO-5. the DM's keys: I and E, the builder showing Top-down with its line, Isometric back with Select, and Q in Top-down saying why", async () => {
    await dm.bringToFront();
    await untilShown(dm, "top-down");
    await blur(dm);
    await dm.keyboard.press("i");
    await untilShown(dm, "isometric 0");
    await said(dm, "Isometric view.");
    await dm.keyboard.press("e");
    await untilShown(dm, "isometric 1");
    await said(dm, "Turned right. The map's top edge faces down and to the right.");

    await dm.keyboard.press("b");
    await untilShown(dm, "top-down");
    await said(dm, "The map builder works top-down. Isometric comes back when you switch tools.");
    const menu = await openMenu(dm, false);
    await menu.getByRole("radio", { name: "Isometric", checked: true }).waitFor();
    await menu.getByText("The map builder works top-down. Isometric comes back when you switch tools.").waitFor();
    // The popover keeps its turns, disabled, with the tool's line as their reason (D-261026-12).
    assert.ok(await menu.getByRole("button", { name: "Turn right", exact: true }).isDisabled(), "no turns while the builder shows Top-down");
    assert.ok((await description(menu.getByRole("button", { name: "Turn right", exact: true }))).includes("The map builder works top-down."), "the tool's line says why");
    await shots.take(dm, "iso-dm-menu-builder");
    // A pick of Top-down swaps the tool's line for the plain reason in the place the panel holds for the taller.
    const opened = await menuFoot(menu);
    await menu.getByRole("radio", { name: "Top-down", exact: true }).check();
    await menu.getByText("Turning works in Isometric.").waitFor();
    await sameFoot(menu, opened, "the builder's line, Top-down picked");
    await menu.getByRole("radio", { name: "Isometric", exact: true }).check();
    await menu.getByText("The map builder works top-down. Isometric comes back when you switch tools.").waitFor();
    await sameFoot(menu, opened, "the builder's line, Isometric picked again");
    await closeMenu(dm, false);
    await dm.keyboard.press("e");
    await dm.locator("[data-toast]").filter({ hasText: "The map builder works top-down. Isometric comes back when you switch tools." }).first().waitFor();
    await dm.keyboard.press("v");
    await untilShown(dm, "isometric 1");
    await said(dm, "Isometric view.");

    await dm.keyboard.press("q");
    await untilShown(dm, "isometric 0");
    await dm.keyboard.press("i");
    await untilShown(dm, "top-down");
    await dm.keyboard.press("q");
    await dm.locator("[data-toast]").filter({ hasText: "Turning needs the isometric view." }).first().waitFor();
    assert.deepEqual(await stored(dm, `rvtt.view.${run.roomId}`), { v: 1, pick: "topDown", turns: [[run.sceneId, 0]] });

    // A Top-down pick keeps Top-down after the builder, so the menu promises no Isometric back (ISO5-ASTRA-03).
    await dm.keyboard.press("b");
    const flat = await openMenu(dm, false);
    await flat.getByRole("radio", { name: "Top-down", checked: true }).waitFor();
    // Its place in the popover is held, unseen and unread (ISO5-OPUS-9).
    assert.equal(await flat.getByText(/Isometric comes back/).filter({ visible: true }).count(), 0, "no promise of Isometric");
    assert.ok(!(await description(flat.getByRole("button", { name: "Turn right", exact: true }))).includes("Isometric comes back"), "nor one read with the turns");
    await closeMenu(dm, false);
    // And in the sheet a phone's layout opens.
    // Each resize waits for the room's layout to follow, or the View button pressed next is the other layout's, gone a moment later with what it opened.
    const sidePanels = dm.getByRole("tablist", { name: "Panels" });
    await dm.setViewportSize({ width: 390, height: 844 });
    try {
      await sidePanels.waitFor({ state: "hidden" });
      const sheet = await openMenu(dm, false);
      assert.equal(await sheet.getAttribute("aria-modal"), "true", "the phone's sheet, not the popover");
      await sheet.getByRole("radio", { name: "Top-down", checked: true }).waitFor();
      assert.equal(await sheet.getByText(/Isometric comes back/).count(), 0, "no promise of Isometric in the sheet");
      await closeMenu(dm, false);
    } finally {
      await dm.setViewportSize({ width: 1280, height: 800 });
      await sidePanels.waitFor();
    }
    await dm.keyboard.press("v");
  });

  test("ISO-6. the View button by keyboard: focus on the checked radio, the arrows choose, Tab reaches the turns, Escape goes back to the button", async () => {
    await viewButton(dm).focus();
    await dm.keyboard.press("Enter");
    const menu = viewMenu(dm);
    await menu.waitFor();
    await waitFor("focus on Top-down", () => dm.evaluate(() => (globalThis as unknown as { document: { activeElement: { value?: string } | null } }).document.activeElement?.value === "topDown" || null));
    // In Top-down the turns are there, disabled, and say why: the panel has no empty band (D-261026-12).
    const left = menu.getByRole("button", { name: "Turn left", exact: true });
    assert.ok(await left.isDisabled(), "Turn left is disabled in Top-down");
    await menu.getByText("Turning works in Isometric.").waitFor();
    assert.ok((await description(left)).includes("Turning works in Isometric."), "its reason is its description");
    await shots.take(dm, "iso-dm-menu-top-down");
    const opened = await menuFoot(menu);
    await dm.keyboard.press("ArrowDown");
    await untilShown(dm, "isometric 0");
    await waitFor("Turn left enabled", async () => ((await left.isEnabled()) ? true : null));
    assert.ok(!(await menu.getByText("Turning works in Isometric.").isVisible()), "no reason shows once they turn");
    assert.ok(!(await description(left)).includes("Turning works in Isometric."), "nor describes them");
    // The popover keeps the size it opened with, and the turns' place, so they show without a scroll.
    for (const name of ["Turn left", "Turn right"]) assert.ok(await wholeInReach(menu.getByRole("button", { name, exact: true })), `${name} shows whole`);
    await sameFoot(menu, opened, "opened in Top-down, Isometric picked");
    // Named by their words, with what turns in the description (D-261026-11).
    for (const [name, says] of [
      ["Turn left", "Turn the map left"],
      ["Turn right", "Turn the map right"],
    ] as const) {
      assert.ok((await description(menu.getByRole("button", { name, exact: true }))).includes(says), `${name}'s description`);
    }
    await dm.keyboard.press("Tab");
    await waitFor("focus on Turn left", () => menu.getByRole("button", { name: "Turn left", exact: true }).evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement || null));
    await dm.keyboard.press("Enter");
    await untilShown(dm, "isometric 3");
    await shots.take(dm, "iso-dm-menu-isometric");
    await dm.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    await waitFor("focus back on the View button", () => viewButton(dm).evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement || null));

    // Opened in Isometric, a pick of Top-down shows the reason whole in the same panel, with nothing to scroll.
    const again = await openMenu(dm, false);
    const fromIsometric = await menuFoot(again);
    await again.getByRole("radio", { name: "Top-down", exact: true }).check();
    await untilShown(dm, "top-down");
    const reason = again.getByText("Turning works in Isometric.");
    await reason.waitFor();
    assert.ok(await wholeInReach(reason), "the reason shows whole");
    await sameFoot(again, fromIsometric, "opened in Isometric, Top-down picked");
    await shots.take(dm, "iso-dm-menu-isometric-then-top-down");
    await again.getByRole("radio", { name: "Isometric", exact: true }).check();
    await untilShown(dm, "isometric 3");
    await closeMenu(dm, false);

    await dm.keyboard.press("?");
    const sheet = dm.getByRole("dialog", { name: /shortcuts/i });
    await sheet.waitFor();
    for (const words of ["Switch between top-down and isometric", "Turn the isometric view left", "Turn the isometric view right"]) await sheet.getByText(words, { exact: true }).waitFor();
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
  });

  test("ISO-7. View as a player keeps a view of its own: a pick and a turn there leave the DM's pick, turns and storage as they were", async () => {
    const key = `rvtt.view.${run.roomId}`;
    const before = await stored(dm, key);
    const shownBefore = await shownView(dm);
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.waitFor();
    const button = preview.getByRole("button", { name: /^View: / });
    await waitFor("the preview's View button", async () => ((await button.getAttribute("aria-label")) === "View: Top-down" ? true : null));
    await button.click();
    const menu = preview.getByRole("dialog", { name: "View" });
    await menu.waitFor();
    await menu.getByRole("radio", { name: "Follow the scene", checked: true }).waitFor();
    await menu.getByRole("radio", { name: "Isometric" }).check();
    await waitFor("the preview in Isometric", async () => ((await button.getAttribute("aria-label")) === "View: Isometric" ? true : null));
    await menu.getByRole("button", { name: "Turn right", exact: true }).click();
    await menu.locator("[data-rvtt-view-status]").filter({ hasText: "Turned right." }).waitFor({ state: "attached" });
    // Its anchor closes it, as Escape would leave the preview too.
    await button.click();
    await menu.waitFor({ state: "detached" });
    assert.deepEqual(await stored(dm, key), before, "the DM's stored view is untouched");
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
    assert.equal(await shownView(dm), shownBefore, "the DM's board shows what it showed");
    assert.deepEqual(await stored(dm, key), before, "and nothing was saved after");
  });

  test("ISO-8. the table display picks its own view, apart from a member's pick in the same browser, and its rows sit within 1 px at each size", async () => {
    tvContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    tv = await tvContext.newPage();
    consoles.tv.attach(tv);
    // A member's pick in this browser, which the display must not read.
    await tv.goto(`${server.origin}/`);
    await tv.evaluate((k) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem(k, '{"v":1,"pick":"isometric","turns":{}}'), `rvtt.view.${run.roomId}`);
    await pairDisplay(tv);

    const openTvMenu = async () => {
      const size = tv.viewportSize()!;
      await tv.mouse.click(size.width / 2, size.height / 2);
      const menu = tv.getByRole("menu", { name: "Table display" });
      await menu.waitFor();
      return menu;
    };
    let menu = await openTvMenu();
    const view = menu.getByRole("group", { name: "View" });
    await view.getByRole("menuitemradio", { name: "Follow the scene", checked: true }).waitFor();
    await menu.getByText("This scene suggests Top-down.").waitFor();
    assert.equal(await menu.getByRole("menuitem", { name: "Turn right", exact: true }).count(), 0, "the display follows its Top-down scene");
    await view.getByRole("menuitemradio", { name: "Isometric" }).click();
    await menu.getByRole("menuitem", { name: "Turn right", exact: true }).click();
    await shots.take(tv, "iso-display-menu");
    assert.deepEqual(await stored(tv, `rvtt.displayView.${run.roomId}`), { v: 1, pick: "isometric", turns: [[run.sceneId, 1]] });
    assert.deepEqual(await stored(tv, `rvtt.view.${run.roomId}`), { v: 1, pick: "isometric", turns: {} }, "the member's pick untouched, as this test wrote it");
    await view.getByRole("menuitemradio", { name: "Top-down" }).click();
    assert.equal((await stored(tv, `rvtt.view.${run.roomId}`) as { pick: string }).pick, "isometric", "the display's Top-down is its own");

    await tv.reload();
    await tv.locator(".konvajs-content").filter({ visible: true }).first().waitFor();
    menu = await openTvMenu();
    await menu.getByRole("group", { name: "View" }).getByRole("menuitemradio", { name: "Top-down", checked: true }).waitFor();
    await menu.getByRole("group", { name: "View" }).getByRole("menuitemradio", { name: "Isometric" }).click();

    const lines: string[] = [];
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      for (const scale of [1, 1.3]) {
        await tv.setViewportSize(size);
        await tv.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.displayUiScale", String(s)), scale);
        await tv.reload();
        await tv.locator(".konvajs-content").filter({ visible: true }).first().waitFor();
        menu = await openTvMenu();
        await menu.getByRole("menuitem", { name: "Turn left", exact: true }).waitFor();
        const at = `display ${size.width}x${size.height}${scale === 1 ? "" : "-130"}`;
        const found = alignmentLines(await measureAlignment(menu.getByRole("group", { name: "View" })), at);
        // "Top-down" on one line, never broken at its hyphen (ISO5-OPUS-5).
        for (const n of await menu.locator("[data-view-name]").evaluateAll((els) => els.map((el) => (el as unknown as { getClientRects(): { length: number } }).getClientRects().length))) {
          if (n !== 1) found.push(`${at}: the view's name in the help drawn over ${n} lines`);
        }
        lines.push(...found);
        if (found.length > 0) await shots.take(tv, `iso-display-${size.width}-${Math.round(scale * 100)}`);
        const box = await menu.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= size.width + 0.5 && box.y >= 0 && box.y + box.height <= size.height + 0.5, `${at}: the menu runs off the screen: ${JSON.stringify(box)}`);
        // Its last control still takes a tap, scrolled to where the menu is taller than the screen.
        const leave = menu.getByRole("menuitem", { name: "Leave" });
        await leave.scrollIntoViewIfNeeded();
        assert.ok(await wholeInReach(leave), `${at}: Leave is out of reach`);
        const frame = await menu.boundingBox();
        const last = await leave.boundingBox();
        assert.ok(frame && last && last.y + last.height <= frame.y + frame.height + 0.5, `${at}: Leave spills past the menu's frame: ${JSON.stringify([frame, last])}`);
        // A menu held to the screen stands as far from the top as from the foot (ISO5-OPUS-3).
        if (frame && (await menu.evaluate((el) => (el as unknown as { scrollHeight: number; clientHeight: number }).scrollHeight > (el as unknown as { clientHeight: number }).clientHeight + 1))) {
          const top = frame.y;
          const foot = size.height - frame.y - frame.height;
          assert.ok(Math.abs(top - foot) <= 1, `${at}: the menu stands ${top} px from the top and ${foot} px from the foot`);
        }
      }
    }
    assert.deepEqual(lines, [], "the display's View rows");
  });

  test("ISO-9. on a narrow phone the room's menu holds View, and a widening that gives the bar its View button back closes the sheet for good", async () => {
    // As alignment-settings.e2e.ts's iso5-a finds it: the DM at 320 x 568 and 130% folds the View button into the menu (D-261026-12).
    const phoneContext = await browser.newContext({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await dmContext.storageState() });
    try {
      const phone = await phoneContext.newPage();
      consoles.phone.attach(phone);
      await phone.goto(`${server.origin}/r/${run.roomId}`);
      await phone.evaluate(() => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", "1.3"));
      await reopenRoom(phone);
      await phone.getByRole("button", { name: "Fit the map to the screen" }).waitFor();
      const folded = async () => ((await viewButton(phone).count()) === 0 ? true : null);
      await waitFor("the View button folded into the menu", folded);
      await phone.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
      await phone.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
      const roomMenu = phone.locator('dialog[data-rvtt-sheet][aria-label="Menu"]');
      const row = roomMenu.getByRole("button", { name: /^View/ });
      // The menu's panel loads as it opens.
      await row.waitFor();
      await row.click();
      const sheet = viewMenu(phone);
      await sheet.waitFor();
      await onCheckedRadio(phone, sheet);
      await shots.take(phone, "iso-dm-320-130-view-sheet-from-menu");

      // A folding phone held open: on a narrower one the DM's View makes way for the room's name beside Chat's button (D-261225-564).
      await phone.setViewportSize({ width: 600, height: 956 });
      await viewButton(phone).waitFor();
      await sheet.waitFor({ state: "detached" });
      // Focus, which was in the sheet, goes to the menu's title, never to the page under the menu (ISO5-FOCUS-UNFOLD).
      const menuTitle = roomMenu.getByRole("heading", { name: "Menu", exact: true });
      await waitFor("focus on the menu's title", () => menuTitle.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement || null));
      await phone.setViewportSize({ width: 320, height: 568 });
      await waitFor("the View button folded again", folded);
      await row.waitFor();
      // Long enough for a sheet that would open unasked to open.
      await phone.waitForTimeout(500);
      assert.equal(await sheet.count(), 0, "the View sheet stays closed (ISO5-ASTRA-04)");
      await row.click();
      await sheet.waitFor();
      await closeMenu(phone, true);
    } finally {
      await phoneContext.close();
    }
  });

  test("ISO-10. a map changed while Isometric is hidden: back in Isometric, a cell raised meanwhile draws, with no error (ISO2-OPUS-11)", async () => {
    await dm.bringToFront();
    // Counts the map bitmaps the page makes and frees, so the test knows the first is freed before it goes back.
    await dm.evaluate(() => {
      const g = globalThis as unknown as { createImageBitmap: (...a: unknown[]) => Promise<{ close(): void }>; __isoMaps?: { made: number; freed: number } };
      const maps = (g.__isoMaps = { made: 0, freed: 0 });
      const make = g.createImageBitmap.bind(g);
      g.createImageBitmap = async (...a: unknown[]) => {
        const bitmap = await make(...a);
        maps.made++;
        const close = bitmap.close.bind(bitmap);
        bitmap.close = () => {
          maps.freed++;
          close();
        };
        return bitmap;
      };
    });
    const maps = () => dm.evaluate(() => (globalThis as unknown as { __isoMaps: { made: number; freed: number } }).__isoMaps);
    const first = await uploadMap([150, 140, 120]);
    const second = await uploadMap([70, 110, 90]);
    const shownIs = (kind: string) => waitFor(`the board in ${kind}`, async () => ((await shownView(dm)).startsWith(kind) ? true : null));
    // I goes to the other view, as a DM's key does.
    const show = async (kind: "isometric" | "top-down") => {
      if (!(await shownView(dm)).startsWith(kind)) {
        await blur(dm);
        await dm.keyboard.press("i");
      }
      await shownIs(kind);
    };

    // Isometric with the first map: the board reads its tints from that bitmap.
    await ops.send({ t: "scene.setMap", sceneId: run.sceneId, map: first });
    await show("isometric");
    await waitFor("the first map decoded", async () => ((await maps()).made >= 1 ? true : null));
    await dm.waitForTimeout(500);
    // A height stands at this zoom (lib/view.ts STAND_MIN_PX), or no side is read.
    assert.ok((await boardScale(dm)) >= 12, "the DM's board is zoomed in far enough for heights to stand");

    // Top-down, then the second map: once it settles the first bitmap is freed, while Isometric's tree is hidden.
    await show("top-down");
    await ops.send({ t: "scene.setMap", sceneId: run.sceneId, map: second });
    await waitFor("the second map decoded and the first freed", async () => {
      const m = await maps();
      return m.made >= 2 && m.freed >= 1 ? true : null;
    });
    // A cell raised meanwhile, with no terrain and inside the map, so its sides read a tint no one has read yet.
    await ops.send({ t: "build.height", sceneId: run.sceneId, cells: ["3,3"], height: 10 });
    await dm.waitForTimeout(300);

    await show("isometric");
    await dm.waitForTimeout(500);
    await dm.locator(".konvajs-content").filter({ visible: true }).first().waitFor();
    assert.deepEqual(consoles.dm.errors, [], "the board drew without an error");
    await shots.take(dm, "iso-dm-map-swapped-while-hidden");

    // The room as it was, for the tests after.
    await ops.send({ t: "build.height", sceneId: run.sceneId, cells: ["3,3"], height: 0 });
    await ops.send({ t: "scene.setMap", sceneId: run.sceneId, map: null });
    await show("top-down");
  });

  test("ISO-11. a map removed while Pat's Isometric shows is never read again: a raised cell revealed after shows the neutral side, and the bitmap is freed (ISO2-ASTRA-10)", async () => {
    const vault = uuidv7();
    const raised = "2,2";
    await ops.send({ t: "scene.create", scene: { id: vault, name: "The vault", bounds: { w: 8, h: 6 }, fogEnabled: true } });
    await ops.send({ t: "scene.update", sceneId: vault, patch: { suggestedView: "isometric" } });
    await ops.send({ t: "build.height", sceneId: vault, cells: [raised], height: 10 });
    // Everything revealed but the raised cell, so no side of it has been read.
    await ops.send({
      t: "fog.live",
      sceneId: vault,
      ops: [
        { id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 8, h: 6 } },
        { id: uuidv7(), mode: "hide", shape: { kind: "cells", cells: [raised] } },
      ],
    });
    // Pat's page counts the map bitmaps it makes and frees, and, once watching, every draw of one.
    await pat.evaluate(() => {
      const g = globalThis as unknown as {
        createImageBitmap: (...a: unknown[]) => Promise<{ close(): void }>;
        CanvasRenderingContext2D: { prototype: { drawImage(...a: unknown[]): void } };
        __isoGone?: { made: number; freed: number; watching: boolean; drawn: number };
      };
      const gone = (g.__isoGone = { made: 0, freed: 0, watching: false, drawn: 0 });
      const bitmaps = new Set<unknown>();
      const make = g.createImageBitmap.bind(g);
      g.createImageBitmap = async (...a: unknown[]) => {
        const bitmap = await make(...a);
        gone.made++;
        bitmaps.add(bitmap);
        const close = bitmap.close.bind(bitmap);
        bitmap.close = () => {
          gone.freed++;
          close();
        };
        return bitmap;
      };
      const draw = g.CanvasRenderingContext2D.prototype.drawImage;
      g.CanvasRenderingContext2D.prototype.drawImage = function (this: unknown, ...a: unknown[]) {
        if (gone.watching && bitmaps.has(a[0])) gone.drawn++;
        return draw.apply(this, a);
      };
    });
    const gone = () => pat.evaluate(() => (globalThis as unknown as { __isoGone: { made: number; freed: number; drawn: number } }).__isoGone);
    await ops.send({ t: "scene.setMap", sceneId: vault, map: await uploadMap([150, 140, 120]) });
    await ops.send({ t: "room.setPlayerScene", sceneId: vault });
    await waitFor("Pat on the vault", () => (patSocket.state?.meta.playerSceneId === vault ? true : null));
    await waitFor("Pat's board in Isometric", async () => ((await shownView(pat)).startsWith("isometric") ? true : null));
    await waitFor("the vault's map decoded", async () => ((await gone()).made >= 1 ? true : null));
    await pat.waitForTimeout(500);
    assert.ok((await boardScale(pat)) >= 24, "Pat's board is zoomed in far enough for heights to stand, even in low power");

    await ops.send({ t: "scene.setMap", sceneId: vault, map: null });
    await waitFor("the map gone from Pat's room", () => (patSocket.state?.scenes[vault] && !patSocket.state.scenes[vault]!.map ? true : null));
    // Past the frame that stopped drawing it.
    await pat.waitForTimeout(500);
    await pat.evaluate(() => void ((globalThis as unknown as { __isoGone: { watching: boolean } }).__isoGone.watching = true));
    await ops.send({ t: "fog.live", sceneId: vault, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "cells", cells: [raised] } }] });
    await pat.waitForTimeout(800);
    assert.equal((await gone()).drawn, 0, "nothing drew or read the removed map's image");
    await waitFor("the removed map's bitmap freed, not held until the next map", async () => {
      const g = await gone();
      return g.freed >= g.made ? true : null;
    });
    assert.deepEqual(consoles.pat.errors, [], "Pat's board drew without an error");
    await shots.take(pat, "iso-pat-map-removed-cell-revealed");

    // The room as it was, for the tests after.
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    await waitFor("Pat back on the first scene", () => (patSocket.state?.meta.playerSceneId === run.sceneId ? true : null));
  });

  test("ISO-30. Pat in Isometric on a fogged scene: a goblin the DM drags carries its range ring and its aura as moving marks, the aura clipped to Pat's revealed ground, and both lie on the ground again after the drop", async () => {
    hall.sceneId = uuidv7();
    const dmId = dmSocket.you!.memberId;
    hall.patId = patSocket.you!.memberId;
    await ops.send({ t: "scene.create", scene: { id: hall.sceneId, name: "The hall", bounds: { w: 16, h: 12 }, fogEnabled: true } });
    await ops.send({ t: "scene.update", sceneId: hall.sceneId, patch: { suggestedView: "isometric" } });
    // Revealed: columns 0 to 9. The goblin's aura reaches the fog past column 10.
    await ops.send({ t: "fog.live", sceneId: hall.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 10, h: 12 } }] });
    const actor = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 0, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    await ops.send({ t: "token.create", token: { id: hall.goblin, sceneId: hall.sceneId, kind: "monster", name: "Goblin", size: "medium", x: 6, y: 5, disposition: "hostile", visibility: "all", rangeRings: [15], actor: { inline: actor } } });
    await ops.send({ t: "token.create", token: { id: hall.bree, sceneId: hall.sceneId, kind: "monster", name: "Bree", size: "medium", x: 2, y: 8, disposition: "ally", visibility: "all", ownerIds: [hall.patId], rangeRings: [10], actor: { inline: actor } } });
    await ops.send({
      t: "template.create",
      template: { id: uuidv7(), sceneId: hall.sceneId, shape: "emanation", size: 15, origin: { x: 6.5, y: 5.5, z: 0 }, yaw: 0, attachedTo: hall.goblin, includeOrigin: false, color: AURA, ownerId: dmId, visibility: "all" },
    });
    await ops.send({ t: "room.setPlayerScene", sceneId: hall.sceneId });
    await waitFor("Pat on the hall", () => (patSocket.state?.meta.playerSceneId === hall.sceneId ? true : null));
    await waitFor("Pat's board in Isometric", async () => ((await shownView(pat)).startsWith("isometric") ? true : null));
    // The DM drags in Top-down, as any DM may while a player shows Isometric.
    await dm.bringToFront();
    await openSideTab(dm, "Scenes");
    await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^The hall/ }).first());
    await waitFor("the goblin on the DM's board", () =>
      dm.evaluate((id) => !!(globalThis as unknown as { Konva: { stages: { width(): number; findOne(s: string): unknown }[] } }).Konva.stages.find((s) => s.width() > 0 && s.findOne(`#${id}`)) || null, hall.goblin),
    );
    if (!(await shownView(dm)).startsWith("top-down")) {
      await blur(dm);
      await dm.keyboard.press("i");
    }
    await waitFor("the DM's board in Top-down", async () => ((await shownView(dm)).startsWith("top-down") ? true : null));

    let still: IsoMarks | null = null;
    await waitFor("the goblin's ring and aura on Pat's ground stage", async () => {
      still = await isoMarks(pat, AURA);
      return still && still.ground.rings >= 2 && still.ground.aura >= 1 ? true : null;
    });
    assert.equal(still!.overlay.aura, 0, "no aura moves before a drag");
    assert.ok(still!.overlay.texts.includes("15 ft"), "the ring's label stands on the overlay, above the fog as in Top-down");

    // Down on the goblin and part of the way to a new cell, held there.
    let dropSeen = 0;
    const from = await pagePoint(dm, { w: 16, h: 12 }, { x: 6.5, y: 5.5 });
    const to = await pagePoint(dm, { w: 16, h: 12 }, { x: 7.5, y: 6.5 });
    await dm.mouse.move(from.x, from.y);
    await dm.mouse.down();
    await dm.mouse.move(from.x + (to.x - from.x) * 0.2, from.y + (to.y - from.y) * 0.2, { steps: 3 });
    await dm.mouse.move(to.x, to.y, { steps: 10 });
    try {
      let moving: IsoMarks | null = null;
      await waitFor("the goblin's ring and aura moving on Pat's overlay", async () => {
        moving = await isoMarks(pat, AURA);
        return moving && moving.overlay.rings >= 1 && moving.overlay.aura >= 1 ? true : null;
      });
      // Only Bree's ring is left on the ground: the goblin's is the drag's.
      assert.equal(moving!.ground.aura, 0, "the aura left the ground stage");
      assert.equal(moving!.overlay.clipped, moving!.overlay.aura, "the aura shows only through Pat's revealed sub-cells");
      assert.ok(moving!.overlay.texts.includes("15 ft"), "the moving ring's label stands");
      await shots.take(pat, "iso-pat-goblin-dragged-ring-aura");
    } finally {
      dropSeen = patSocket.received.length;
      await dm.mouse.up();
    }
    // The drop's end frame can reach Pat after the ev that moves the goblin, and its preview then holds the drop point a
    // moment (client/state/ephemeral.ts DRAG_END_HOLD_MS), so a clear overlay before that frame is the gap between the two.
    await waitFor("the DM's drop at Pat", () => (patSocket.received.slice(dropSeen).some((f) => endsDrag(f, hall.goblin)) ? true : null));
    await waitFor("the goblin's ring and aura back on Pat's ground stage", async () => {
      const after = await isoMarks(pat, AURA);
      return after && after.ground.aura >= 1 && after.overlay.aura === 0 && after.overlay.rings === 0 ? true : null;
    });
  });

  test("ISO-31. Pat drags Bree in Isometric: her ring moves with her standee in the drag layer, under it, and lies on the ground stage after the drop", async () => {
    await pat.bringToFront();
    const at = await standeeAt(pat, hall.bree);
    await pat.mouse.move(at.x, at.y);
    await pat.mouse.down();
    await pat.mouse.move(at.x + 20, at.y, { steps: 3 });
    await pat.mouse.move(at.x + 70, at.y + 10, { steps: 10 });
    try {
      // This device's own drag moves its marks with the standee, so its frames redraw the drag layer alone.
      const m = await waitFor("Bree's ring moving in Pat's drag layer", async () => {
        const marks = await isoMarks(pat, AURA);
        return marks && marks.drag.rings >= 1 && marks.drag.uprightTexts.includes("10 ft") ? marks : null;
      });
      // Bree's ring by its color, as the drag layer draws it: the overlay draws other members' drags, which are not Pat's.
      const breeRing = m.drag.ringColors[0];
      assert.deepEqual(m.overlay.ringColors.filter((c) => c === breeRing), [], `nothing of Pat's own drag moves on the overlay (its rings ${JSON.stringify(m.overlay.ringColors)}, Bree's ${breeRing})`);
      assert.equal(await parentOf(pat, hall.bree), "dragGround", "her standee moved into the drag layer over the ring");
      // FU39-B: neither wheel nor keyboard zoom changes the grip's geometry mid-drag.
      const gripCamera = await isoCamera(pat);
      await pat.mouse.wheel(0, -120);
      await pat.keyboard.press("+");
      await pat.waitForTimeout(100);
      assert.deepEqual(await isoCamera(pat), gripCamera, "FU39-B: zoom moved the camera during the drag");
      await shots.take(pat, "iso-pat-bree-dragged-ring");
    } finally {
      await pat.mouse.up();
    }
    await waitFor("Bree's ring back on the ground stage", async () => {
      const m = await isoMarks(pat, AURA);
      return m && m.overlay.rings === 0 && m.drag.rings === 0 && m.ground.rings >= 2 ? true : null;
    });
    assert.notEqual(await parentOf(pat, hall.bree), "dragGround", "her standee back among the relief's");
    // FU43B-WIRING-GAPS: the same wheel and key zoom the board once nothing is dragged, so the mid-drag check above is not a handler that never zooms.
    const idleCamera = await isoCamera(pat);
    await pat.mouse.wheel(0, -120);
    const wheeled = await waitFor("the wheel zooming the idle board", async () => {
      const now = await isoCamera(pat);
      return JSON.stringify(now) !== JSON.stringify(idleCamera) ? now : null;
    });
    await pat.keyboard.press("+");
    await waitFor("the plus key zooming the idle board", async () => (JSON.stringify(await isoCamera(pat)) !== JSON.stringify(wheeled) ? true : null));
  });

  test("ISO-31b. on Bree's turn Pat's drag in Isometric away from the goblin beside her reads Leaves 5 ft of Goblin, and its ring lies on the ground at the goblin's feet (docs/design/design-v1-opportunity-attacks.md 1)", async () => {
    const was = { bree: { ...patSocket.state!.tokens[hall.bree]! }, goblin: { ...dmSocket.state!.tokens[hall.goblin]! } };
    const entry = uuidv7();
    await ops.send({ t: "token.update", tokenId: hall.bree, patch: { x: 4, y: 6 } });
    await ops.send({ t: "token.update", tokenId: hall.goblin, patch: { x: 3, y: 6 } });
    await ops.send({ t: "encounter.start", entries: [{ id: entry, tokenId: hall.bree, value: 12 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("Bree's turn on Pat's phone", () => (patSocket.state?.encounter?.activeEntryId === entry && patSocket.state.tokens[hall.goblin]?.x === 3 ? true : null));
    await pat.bringToFront();
    try {
      await waitFor("Bree's standee beside the goblin's", async () => {
        const [b, g] = [await standeeAt(pat, hall.bree), await standeeAt(pat, hall.goblin)];
        return Math.hypot(b.x - g.x, b.y - g.y) > 4 ? true : null;
      });
      const bree = await standeeAt(pat, hall.bree);
      const goblin = await standeeAt(pat, hall.goblin);
      // Straight on from the goblin through Bree on screen is straight on in the world too, as the view is a flat projection of the ground.
      const len = Math.hypot(bree.x - goblin.x, bree.y - goblin.y);
      const step = (3 * (await boardScale(pat))) / len;
      const to = { x: bree.x + (bree.x - goblin.x) * step, y: bree.y + (bree.y - goblin.y) * step };
      await pat.mouse.move(bree.x, bree.y);
      await pat.mouse.down();
      await pat.mouse.move(bree.x + (to.x - bree.x) * 0.1, bree.y + (to.y - bree.y) * 0.1, { steps: 3 });
      await pat.mouse.move(to.x, to.y, { steps: 12 });
      try {
        const label = await waitFor("Pat's leaves line", async () => {
          const m = await isoMarks(pat, AURA);
          return [...(m?.drag.texts ?? []), ...(m?.overlay.texts ?? [])].find((t) => t.includes("\nLeaves ")) ?? null;
        }, 5_000);
        assert.match(label, /\nLeaves 5 ft of Goblin$/);
        const rings = await reachRings(pat);
        assert.deepEqual(rings.map((r) => r.id), [hall.goblin]);
        const ring = rings[0]!;
        const feet = await standeeAt(pat, hall.goblin);
        // The goblin's standee rises from the ring: the ring's middle under the standee's, not round its head.
        assert.ok(Math.abs(ring.x + ring.width / 2 - feet.x) < ring.width / 2, `the ring at ${ring.x + ring.width / 2}, the goblin at ${feet.x}`);
        assert.ok(ring.y + ring.height / 2 > feet.y, `the ring's middle ${ring.y + ring.height / 2} above the standee's ${feet.y}`);
        await shots.take(pat, "iso-pat-drag-leaves-goblin");
      } finally {
        // Back onto her own square before the drop, so the walk stays where the later steps expect her.
        await pat.mouse.move(bree.x, bree.y, { steps: 8 });
        await pat.mouse.up();
      }
      await waitFor("the ring gone with the drag", async () => ((await reachRings(pat)).length === 0 ? true : null));
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "token.update", tokenId: hall.bree, patch: { x: was.bree.x, y: was.bree.y } });
      await ops.send({ t: "token.update", tokenId: hall.goblin, patch: { x: was.goblin.x, y: was.goblin.y } });
      await waitFor("Bree and the goblin back", () => (patSocket.state?.tokens[hall.bree]?.x === was.bree.x && patSocket.state.tokens[hall.goblin]?.x === was.goblin.x ? true : null));
    }
  });

  test("ISO-32. Pat measures in Isometric: the ruler's line and its distance draw in the drag layer, the distance standing upright", async () => {
    await pickTool(pat, "Ruler");
    const cam = await isoCamera(pat);
    // Empty ground near the scene's middle, between the two creatures.
    const a = { x: cam.left + cam.x + 0 * cam.scale, y: cam.top + cam.y + 5 * cam.scale };
    const b = { x: a.x + 3 * cam.scale, y: a.y + 1 * cam.scale };
    await pat.mouse.move(a.x, a.y);
    await pat.mouse.down();
    await pat.mouse.move(b.x, b.y, { steps: 12 });
    try {
      let m: IsoMarks | null = null;
      await waitFor("the ruler's distance in Pat's drag layer", async () => {
        m = await isoMarks(pat, AURA);
        return m && m.drag.texts.some((t) => / ft$/.test(t)) ? true : null;
      });
      assert.ok(m!.drag.uprightTexts.some((t) => / ft$/.test(t)), "the distance stands upright, not turned into the ground");
      assert.ok(!m!.ground.texts.some((t) => / ft$/.test(t)), "nothing of the ruler draws on the ground stage");
      await shots.take(pat, "iso-pat-ruler");
    } finally {
      await pat.mouse.up();
    }
    await pickTool(pat, "Select");
  });

  test("ISO-33. Pat holds to ping in Isometric: the DM gets the ground point the press means, and Pat's drag layer draws the ping", async () => {
    const cam = await isoCamera(pat);
    const turn = Number((await shownView(pat)).split(" ")[1]) as Turn;
    // Empty, flat ground: what the press means is the ground under it at 0.
    const screen = { x: cam.x + 1 * cam.scale, y: cam.y + 6 * cam.scale };
    const want = toWorld(isometric(turn), { x: (screen.x - cam.x) / cam.scale, y: (screen.y - cam.y) / cam.scale } as ViewPoint);
    const seen = dmSocket.received.length;
    await pat.mouse.move(cam.left + screen.x, cam.top + screen.y);
    await pat.mouse.down();
    await pat.waitForTimeout(800);
    await pat.mouse.up();
    const ping = await waitFor("the DM's ping from Pat", () => {
      for (const f of dmSocket.received.slice(seen)) {
        const msg = JSON.parse(f) as { t?: string; from?: string; e?: { k?: string; x?: number; y?: number } };
        if (msg.t === "eph" && msg.e?.k === "ping" && msg.from === hall.patId) return { x: msg.e.x!, y: msg.e.y! };
      }
      return null;
    });
    assert.ok(Math.abs(ping.x - want.x) < 0.05 && Math.abs(ping.y - want.y) < 0.05, `pinged at ${ping.x}, ${ping.y}, the press meant ${want.x}, ${want.y}`);
    await waitFor("the ping's rings in Pat's drag layer", async () => {
      const m = await isoMarks(pat, AURA);
      return m && m.drag.circles >= 2 ? true : null;
    });
    await shots.take(pat, "iso-pat-ping");
    // The room as it was, for the tests after.
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    await waitFor("Pat back on the first scene", () => (patSocket.state?.meta.playerSceneId === run.sceneId ? true : null));
  });

  // ---------------------------------------------------------------- input (docs/design/design-v1-isometric-view.md 6)

  test("ISO-40. Pat drags in Isometric: up a revealed platform to its top at 10 ft, and a Large across a ledge stays under the finger, each moving in the drag layer", async () => {
    const patId = patSocket.you!.memberId;
    await setUpSteps();
    await ops.send(tokenOp(BREE, { kind: "npc", name: "Bree", x: 3, y: 5, ownerIds: [patId], disposition: "ally" }));
    await ops.send(tokenOp(GRUM, { kind: "npc", name: "Grum", size: "large", x: 9, y: 10, ownerIds: [patId], disposition: "ally" }));
    await waitFor("Bree and Grum on Pat's page", () => (patSocket.state?.tokens[BREE] && patSocket.state.tokens[GRUM] ? true : null));
    await isoOn(pat, 0);
    await pat.waitForTimeout(400);
    assert.ok((await boardScale(pat)) >= 24, "heights stand at Pat's zoom");

    const cdp = await patContext.newCDPSession(pat);
    try {
      // The ring's middle to the platform's top cell (9, 5), 10 ft up.
      const layers = await touchDrag(pat, cdp, await isoPoint(pat, { x: 3.5, y: 5.5 }, 0), await isoPoint(pat, { x: 9.5, y: 5.5 }, 2), BREE);
      assert.equal(layers.during, "dragGround", "mid-drag the standee draws in the drag layer");
      assert.notEqual(layers.after, "dragGround", "after the drop it is back among the relief's pieces");
      await waitFor("Bree on the platform", () => {
        const t = dmSocket.state?.tokens[BREE];
        return t && t.x === 9 && t.y === 5 && t.elevation === 10 ? true : null;
      });
      await shots.take(pat, "iso-40-pat-walker-on-platform");

      // Grum's ring to just short of the ledge at x = 8: half its footprint on the 10 ft side.
      await touchDrag(pat, cdp, await isoPoint(pat, { x: 10, y: 11 }, 0), await isoPoint(pat, { x: 7.9, y: 6 }, 2), GRUM);
      await waitFor("Grum across the ledge at 10 ft", () => {
        const t = dmSocket.state?.tokens[GRUM];
        return t && t.x === 7 && t.y === 5 && t.elevation === 10 ? true : null;
      });
      await shots.take(pat, "iso-40-pat-large-across-ledge");
    } finally {
      await cdp.detach();
    }
  });

  test("ISO-41. a tap again on the DM's standee picks the one behind it, front to back and round again", async () => {
    await dm.bringToFront();
    await ops.send(tokenOp(FRONT, { kind: "monster", name: "Front", x: 13, y: 9, disposition: "hostile" }));
    await ops.send(tokenOp(BEHIND, { kind: "monster", name: "Behind", x: 12, y: 8, disposition: "hostile" }));
    await waitFor("both on the DM's page", () => (dmSocket.state?.tokens[FRONT] && dmSocket.state.tokens[BEHIND] ? true : null));
    await isoOn(dm, 0);
    await blur(dm);
    await dm.keyboard.press("Escape");
    await dm.waitForTimeout(400);
    // At turn 0 the front one's art rises over the ring of the one behind: a press there hits both.
    // The map may slide as a card opens, so that the creature stays clear of it, and the spot is read before each press.
    const pressBoth = async () => {
      const both = await isoPoint(dm, { x: 12.5 + 0.1, y: 8.5 + 0.1 }, 0);
      await dm.mouse.click(both.x, both.y);
    };
    const bar = (name: string) => dm.getByRole("dialog", { name: `${name} actions` });
    await pressBoth();
    await bar("Front").waitFor();
    // The other half of a double click counts for the creature just picked, so it takes none behind it.
    await pressSettled();
    await dm.keyboard.press("Escape");
    await bar("Front").waitFor({ state: "hidden" });
    await pressSettled();
    const twice = await isoPoint(dm, { x: 12.5 + 0.1, y: 8.5 + 0.1 }, 0);
    const cdp = await dm.context().newCDPSession(dm);
    const first = Date.now() / 1000;
    for (const at of [first, first + 0.2]) {
      await dm.waitForTimeout(Math.max(0, at * 1000 - Date.now()));
      for (const [type, held] of [["mousePressed", 0], ["mouseReleased", 0.05]] as const) await cdp.send("Input.dispatchMouseEvent", { type, x: twice.x, y: twice.y, button: "left", clickCount: 1, timestamp: at + held });
    }
    await cdp.detach();
    await dm.waitForTimeout(400);
    assert.ok(await bar("Front").isVisible(), "a double click keeps the front one picked");
    await pressSettled();
    await pressBoth();
    await bar("Behind").waitFor();
    await shots.take(dm, "iso-41-dm-tap-again-behind");
    await pressSettled();
    await pressBoth();
    await bar("Front").waitFor();
    await dm.keyboard.press("Escape");
  });

  test("ISO-42. Pat's arrow keys move Bree by the screen at each turn: Up is north, west, south, then east", async () => {
    await pat.bringToFront();
    // Down off the platform onto open ground near the middle, in view at every turn, and Grum out of the way, so no art stands over Bree's.
    await pat.keyboard.press("Escape");
    await ops.send({ t: "token.move", tokenId: GRUM, x: 17, y: 13, elevation: 0 });
    await ops.send({ t: "token.move", tokenId: BREE, x: 6, y: 9, elevation: 0 });
    await waitFor("Bree on open ground", () => (patSocket.state?.tokens[BREE]?.x === 6 && patSocket.state.tokens[BREE]!.elevation === 0 ? true : null));
    const expected = [
      { dx: 0, dy: -1 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 1, dy: 0 },
    ];
    for (const [turn, step] of expected.entries()) {
      await isoOn(pat, turn as 0 | 1 | 2 | 3);
      await pat.waitForTimeout(200);
      const at = await isoPoint(pat, { x: patSocket.state!.tokens[BREE]!.x + 0.5, y: patSocket.state!.tokens[BREE]!.y + 0.5 }, 0);
      await pat.touchscreen.tap(at.x, at.y - 10);
      await shots.take(pat, `iso-42-pat-turn-${turn}-tapped`);
      await pat.getByRole("dialog", { name: "Bree actions" }).waitFor({ timeout: 5000 });
      const before = { ...dmSocket.state!.tokens[BREE]! };
      await blur(pat);
      await pat.keyboard.press("ArrowUp");
      await waitFor(`turn ${turn}: Bree moved`, () => {
        const t = dmSocket.state?.tokens[BREE];
        return t && (t.x !== before.x || t.y !== before.y) ? t : null;
      });
      const t = dmSocket.state!.tokens[BREE]!;
      assert.deepEqual({ dx: t.x - before.x, dy: t.y - before.y }, step, `turn ${turn}`);
      await pat.keyboard.press("Escape");
    }
  });

  test("ISO-43. the DM's builder shows Top-down centered on the selected token and comes back to Isometric with it in place", async () => {
    await dm.bringToFront();
    await isoOn(dm, 1);
    await dm.waitForTimeout(300);
    const at = await isoPoint(dm, { x: 13.5, y: 9.5 }, 0);
    await dm.mouse.click(at.x, at.y - 8);
    await dm.getByRole("dialog", { name: "Front actions" }).waitFor();
    const ring = await isoPoint(dm, { x: 13.5, y: 9.5 }, 0);
    await blur(dm);
    await dm.keyboard.press("b");
    await untilShown(dm, "top-down");
    await dm.waitForTimeout(300);
    const flat = await flatPoint(dm, { x: 13.5, y: 9.5 });
    assert.ok(Math.hypot(flat.x - ring.x, flat.y - ring.y) <= 1, `the builder's Top-down keeps the token where it was: ${JSON.stringify([ring, flat])}`);
    await shots.take(dm, "iso-43-dm-builder-top-down");
    await dm.keyboard.press("v");
    await untilShown(dm, "isometric 1");
    await dm.waitForTimeout(300);
    const back = await isoPoint(dm, { x: 13.5, y: 9.5 }, 0);
    assert.ok(Math.hypot(back.x - ring.x, back.y - ring.y) <= 1, `back in Isometric it stands where it was: ${JSON.stringify([ring, back])}`);
    await dm.keyboard.press("Escape");
  });

  test("ISO-44. a label on the platform tapped with Select in Isometric opens its pane by the label as drawn", async () => {
    await dm.bringToFront();
    const labelId = uuidv7();
    await ops.send({ t: "build.label", sceneId: run.sceneId, labelId, label: { x: 10.5, y: 6.5, text: "Altar", size: 1 } });
    await waitFor("the label on the DM's page", () => (dmSocket.state?.labels[labelId] ? true : null));
    await isoOn(dm, 0);
    await dm.waitForTimeout(300);
    // The text stands on its anchor on the 10 ft top: its middle is half a text height above it.
    const foot = await isoPoint(dm, { x: 10.5, y: 6.5 }, 2);
    const scale = await boardScale(dm);
    await dm.mouse.click(foot.x, foot.y - 0.5 * scale);
    const pane = dm.getByRole("dialog", { name: "Edit label" });
    await pane.waitFor();
    const box = await pane.boundingBox();
    assert.ok(box && box.x <= foot.x + 1 && box.x + box.width >= foot.x - 1, `the pane stands by the label: ${JSON.stringify([box, foot])}`);
    await shots.take(dm, "iso-44-dm-label-pane");
    await dm.keyboard.press("Escape");
    await ops.send({ t: "build.label", sceneId: run.sceneId, labelId, label: null });
  });

  test("ISO-45. a held ruler keeps Pat's view through a new suggestion, which follows once the finger lifts", async () => {
    await pat.bringToFront();
    await pat.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick("follow"));
    await suggest("Isometric");
    await waitFor("Pat following into Isometric", async () => ((await shownView(pat)).startsWith("isometric") ? true : null));
    const following = await shownView(pat);
    await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Ruler/ }).tap();
    const cdp = await patContext.newCDPSession(pat);
    try {
      // The board's middle, on screen at any turn.
      const board = await mapCanvasBox(pat, { visible: true });
      assert.ok(board, "the board on screen");
      const from = { x: board.x + board.width / 2, y: board.y + board.height / 2 };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...from, id: 0 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + 40, y: from.y + 10, id: 0 }] });
      await suggest("Top-down");
      await pat.waitForTimeout(600);
      assert.equal(await shownView(pat), following, "the view waits for the finger");
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await untilShown(pat, "top-down");
    } finally {
      await cdp.detach();
    }
    await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Select/ }).tap();
    await suggest("Top-down");
  });

  test("ISO-46. in Isometric the names of a crowd lay out in view space: none lies on another creature's standee", async () => {
    await dm.bringToFront();
    const crowd = [[15, 10], [16, 11], [17, 12], [15, 12], [17, 10], [16, 13], [18, 11], [14, 11], [16, 9]].map(([x, y], i) => ({ id: uuidv7(), x: x!, y: y!, name: `Kob${i + 1}` }));
    // Grum stands clear of the crowd, so only the crowd decides where its names go, and the DM's camera comes back to the scene's starting view.
    await ops.send({ t: "token.move", tokenId: GRUM, x: 2, y: 2, elevation: 0 });
    for (const k of crowd) await ops.send(tokenOp(k.id, { kind: "monster", name: k.name, x: k.x, y: k.y, disposition: "hostile" }));
    await waitFor("the crowd on the DM's page", () => (crowd.every((k) => dmSocket.state?.tokens[k.id]) ? true : null));
    await reopenRoom(dm);
    await isoOn(dm, 0);
    await dm.waitForTimeout(400);
    await shots.take(dm, "iso-46-dm-crowd-names");
    const seen = await dm.evaluate((ids) => {
      type Rect = { x: number; y: number; width: number; height: number };
      type Node = { getClientRect(): Rect; text?: () => string; className: string; isVisible(): boolean; find(s: string): Node[] };
      type Stage = { width(): number; visible(): boolean; listening(): boolean; getLayers(): { find(s: string): Node[] }[]; findOne(s: string): Node | undefined };
      const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
      const main = konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
      if (!main) return null;
      // A standee as it draws: the union of the shapes it shows, its art, ring and outlines (the node's own box also holds its invisible press area).
      const drawn = (node: Node | undefined): Rect | null => {
        const rects = (node?.find("Shape") ?? []).filter((c) => c.isVisible()).map((c) => c.getClientRect());
        if (rects.length === 0) return null;
        const x0 = Math.min(...rects.map((r) => r.x));
        const y0 = Math.min(...rects.map((r) => r.y));
        return { x: x0, y: y0, width: Math.max(...rects.map((r) => r.x + r.width)) - x0, height: Math.max(...rects.map((r) => r.y + r.height)) - y0 };
      };
      const bodies = ids.map((k) => ({ ...k, rect: drawn(main.findOne(`#${k.id}`)) }));
      // Each name as the overlay draws it: a Text node with the creature's name.
      const names = main.getLayers()[2]!.find("Text").filter((t) => t.isVisible() && ids.some((k) => t.text?.() === k.name)).map((t) => ({ name: t.text!(), rect: t.getClientRect() }));
      return { bodies, names };
    }, crowd);
    assert.ok(seen, "the isometric board shows");
    assert.ok(seen.names.length >= 3, `some names show: ${seen.names.map((n) => n.name).join(", ")}`);
    const meet = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
    for (const n of seen.names) {
      for (const b of seen.bodies) {
        if (b.name === n.name || !b.rect) continue;
        assert.ok(!meet(n.rect, b.rect), `${n.name}'s name ${JSON.stringify(n.rect)} lies on ${b.name}'s standee ${JSON.stringify(b.rect)}`);
      }
    }
    for (const k of crowd) await ops.send({ t: "token.delete", tokenId: k.id });
  });

  test("FU40-B ISO34-LABELS: area and trap names clear a raised token's drawn name at every turn", async () => {
    const raised = uuidv7();
    await ops.send(tokenOp(raised, { kind: "monster", name: "Raised", x: 10, y: 10, elevation: 20, disposition: "hostile" }));
    const readNames = async () => dm.evaluate(() => {
      type Rect = { x: number; y: number; width: number; height: number };
      type Text = { text(): string; isVisible(): boolean; getClientRect(): Rect; getParent(): { getClientRect(): Rect; getClassName(): string } };
      type Stage = { width(): number; listening(): boolean; x(): number; y(): number; scaleX(): number; getLayers(): { find(s: string): Text[] }[] };
      const main = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva.stages.find((s) => s.width() > 0 && s.listening());
      if (!main) return null;
      const names = main.getLayers()[2]?.find("Text").filter((n) => n.isVisible() && ["Raised", "Area name", "Wire trap"].includes(n.text())).map((n) => ({ name: n.text(), box: n.getParent().getClassName() === "Label" ? n.getParent().getClientRect() : n.getClientRect() }));
      return { names: names ?? [], x: main.x(), y: main.y(), scale: main.scaleX() };
    });
    try {
      for (const turn of [0, 1, 2, 3] as const) {
        await isoOn(dm, turn);
        const before = await waitFor("the raised token's name", async () => {
          const seen = await readNames();
          return seen?.names.some((n) => n.name === "Raised") ? seen : null;
        });
        const box = before.names.find((n) => n.name === "Raised")!.box;
        const point = toWorld(isometric(turn), { x: (box.x + box.width / 2 - before.x) / before.scale, y: (box.y + box.height - before.y) / before.scale } as ViewPoint);
        const areaId = uuidv7();
        const trapId = uuidv7();
        let areaCreated = false;
        let trapCreated = false;
        try {
          await ops.send({ t: "template.create", template: { id: areaId, sceneId: run.sceneId, shape: "sphere", size: 5, origin: { x: point.x, y: point.y + 1, z: 0 }, yaw: 0, includeOrigin: true, color: "#ff8800", ownerId: dmSocket.you!.memberId, visibility: "all", label: "Area name" } });
          areaCreated = true;
          const x = Math.round(point.x);
          const y = Math.round(point.y);
          await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Wire trap", zone: { wire: { a: [x - 1, y], b: [x + 1, y] } }, rig: { on: [], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false } } });
          trapCreated = true;
          await waitFor("all three placed names", async () => {
            const value = await readNames();
            return value?.names.length === 3 ? value : null;
          });
          await dm.evaluate(() => new Promise<void>((resolve) => {
            const w = globalThis as unknown as { requestAnimationFrame(cb: () => void): void };
            w.requestAnimationFrame(() => w.requestAnimationFrame(resolve));
          }));
          const seen = (await readNames())!;
          const tokenName = seen.names.find((n) => n.name === "Raised")!.box;
          for (const name of seen.names.filter((n) => n.name !== "Raised")) {
            const a = name.box;
            const b = tokenName;
            assert.ok(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1, `turn ${turn}: ${name.name} ${JSON.stringify(a)} overlaps the raised name ${JSON.stringify(b)} at ${seen.scale} px per cell`);
          }
          await shots.take(dm, `fu40-b-iso-labels-turn-${turn}`);
        } finally {
          // Only remove acknowledged creations, so cleanup cannot hide a refused setup op.
          try {
            if (trapCreated) await ops.send({ t: "trap.delete", trapId });
          } finally {
            if (areaCreated) await ops.send({ t: "template.delete", templateId: areaId });
          }
          await waitFor("the temporary names removed", async () => (await readNames())?.names.length === 1);
        }
      }
    } finally {
      await ops.send({ t: "token.delete", tokenId: raised });
    }
  });

  test("ISOLAB-1. a crowded 8 x 6 floor on squares, hex rows and hex columns, four traps, a hole and stairs and three creatures, one Large, on phones of 375 x 667 and 320 x 568 and a desk at 100% and 130%, at every turn: no name covers another pill, another trap's squares or badge, a floor link's squares or a creature, each cut short or hidden instead (LP52-ISO-NAMES-PHONE, LP54-ISO-1, LP54-ISO-2)", async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(HOOK_FLAG);
    const page = await context.newPage();
    consoles.keys.attach(page);
    const watch = new SocketWatch("isolab");
    await watch.attach(context, page);
    const rooms: { id: string; name: string }[] = [];
    let crowdOps: OpSocket | null = null;
    const found: string[] = [];
    try {
      for (const shape of ["squares", "hexRows", "hexColumns"] as const) {
        const room = { id: "", name: `E2E isolab ${shape} ${Date.now()}` };
        await page.setViewportSize({ width: 1440, height: 900 });
        // The last room's snapshot goes, so the next one read is this room's.
        watch.state = null;
        await page.goto(`${server.origin}/`);
        await page.getByLabel("Room name").fill(room.name);
        await page.getByLabel("Your name").fill("Dana the DM");
        await page.getByRole("button", { name: "Create room" }).click();
        await page.getByRole("heading", { name: "Save your DM link" }).waitFor();
        const link = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec((await page.locator("code").first().textContent()) ?? "");
        assert.ok(link, "the DM link shows");
        room.id = link[1]!.replace("-", "");
        rooms.push(room);
        await page.getByLabel("I saved my DM link").check();
        await page.getByRole("button", { name: "Continue to the room" }).click();
        await page.locator(".konvajs-content").first().waitFor();
        const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
        crowdOps?.close();
        crowdOps = await OpSocket.open({ origin: server.origin, roomId: room.id, cookie });
        const nave = (await waitFor("the room's snapshot", () => watch.state)).meta.playerSceneId!;
        const [belfry, under] = [uuidv7(), uuidv7()];
        const bounds = { w: 8, h: 6 };
        const hex: HexGrid | null = shape === "squares" ? null : { shape: "hex", orient: shape === "hexRows" ? "rows" : "columns" };
        const gridShape = shape === "squares" ? {} : { gridShape: shape };
        await crowdOps.send({ t: "scene.update", sceneId: nave, patch: { name: "Nave", bounds, fogEnabled: false, ...gridShape } });
        await crowdOps.send({ t: "scene.create", scene: { id: belfry, name: "Nave", bounds }, floor: { beside: nave, side: "above", besideName: "Nave", name: "Belfry" } });
        await crowdOps.send({ t: "scene.create", scene: { id: under, name: "Nave", bounds }, floor: { beside: nave, side: "below", name: "Undercroft" } });
        // The live play 52 floor: a hole and stairs, a trap with a long name in the far corner (one hex in on hexes, whose odd rows or columns stop short) and one in the near, a pit beside the hole and a snare under the stairs.
        const hole = { id: uuidv7(), rect: { x: 1, y: 2, w: 2, h: 1 } };
        const stairs = { id: uuidv7(), rect: { x: 5, y: 1, w: 2, h: 2 } };
        await crowdOps.send({ t: "floorLink.put", link: { id: hole.id, pairId: uuidv7(), sceneId: nave, to: under, rect: hole.rect, kind: "opening" } });
        await crowdOps.send({ t: "floorLink.put", link: { id: stairs.id, pairId: uuidv7(), sceneId: nave, to: belfry, rect: stairs.rect, kind: "stairs" } });
        const traps: [string, { x: number; y: number; w: number; h: number }][] = [["Hidden Pit", { x: 3, y: 2, w: 2, h: 1 }], ["Corner Dart Trap Of Long Name", { x: hex ? 6 : 7, y: 5, w: 1, h: 1 }], ["Edge snare", { x: 0, y: 0, w: 1, h: 1 }], ["Tripwire", { x: 4, y: 4, w: 1, h: 1 }]];
        const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false };
        for (const [name, cell] of traps) await crowdOps.send({ t: "trap.create", trap: { id: uuidv7(), sceneId: nave, name, zone: { cells: [cell] }, rig } } as Op);
        // A Large brute by the tripwire and the far corner, whose ring reaches past its squares (LP54-ISO-2). On hexes the bat and the brute
        // stand on their hexes, as a drop puts them, and the rat where a squares map turned to hexes left it, drawn off its hex (LP54-ISO-1).
        const creatures = [{ id: uuidv7(), name: "Rat", x: 2, y: 4, size: "medium", snap: false }, { id: uuidv7(), name: "Bat", x: 6, y: 3, size: "medium", snap: true }, { id: uuidv7(), name: "Brute", x: 5, y: 4, size: "large", snap: true }];
        for (const c of creatures) {
          const at = hex && c.snap ? placedOnHex(hex, { size: c.size as "medium" | "large", x: 0, y: 0 }, { col: c.x, row: c.y }) : { x: c.x, y: c.y };
          await crowdOps.send(tokenOp(c.id, { sceneId: nave, kind: "monster", name: c.name, ...at, size: c.size, disposition: "hostile" }) as Op);
        }
        // What a trap's or an end's cells cover on the ground: its squares' corners, or each of its hexes' corners.
        const corners = (r: { x: number; y: number; w: number; h: number }) => {
          if (!hex) return [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
          const out: PagePt[] = [];
          for (let col = r.x; col < r.x + r.w; col++) for (let row = r.y; row < r.y + r.h; row++) out.push(...hexCorners(hex, { col, row }).map((k) => cornerAt(hex, k)));
          return out;
        };
        const trapOf = (text: string) => traps.find(([n]) => {
          const head = text.replace(/…$/, "");
          return head.length >= 4 && n.startsWith(head);
        })?.[0];
        const linkOf = (text: string) => (/^(Down to|\d+ ft down)/.test(text) ? "hole" : /^Up to/.test(text) ? "stairs" : undefined);
        let shownAll = 0;
        for (const [width, height] of [[375, 667], [320, 568], [1440, 900]] as const) {
          for (const scale of [1, 1.3]) {
            await page.setViewportSize({ width, height });
            await page.evaluate((k) => localStorage.setItem("rvtt.uiScale", String(k)), scale);
            await page.reload();
            await page.getByRole("status", { name: "Connected" }).first().waitFor();
            await waitFor("the test hook", () => page.evaluate(() => ("__rvttIsoHook" in globalThis ? true : null)));
            for (const turn of [0, 1, 2, 3] as const) {
              // By the hook, since a phone keeps the View button in the room's menu.
              await page.evaluate((t) => {
                const hook = (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void; turn(t: number): void } }).__rvttIsoHook;
                hook.pick("isometric");
                hook.turn(t);
              }, turn);
              const at = `${shape}, ${width} x ${height} at ${scale * 100}%, turn ${turn}`;
              // The layers place their pills over a few renders, each reading what the one before published, so read once two looks agree.
              let last = "";
              const seen = await waitFor(`${at}: the pills at rest`, async () => {
                await page.waitForTimeout(250);
                const now = await crowdOnScreen(page, creatures.map((c) => c.id), TRAP_ICON_PATH);
                const key = JSON.stringify(now);
                if (key === last && now.figures.length === creatures.length) return now;
                last = key;
                return null;
              });
              const zones = [
                ...await Promise.all(traps.map(async ([name, r]) => ({ owner: name, hull: hullOf(await groundOnScreen(page, hole.id, corners(r))) }))),
                { owner: "hole", hull: hullOf(await groundOnScreen(page, hole.id, corners(hole.rect))) },
                { owner: "stairs", hull: hullOf(await groundOnScreen(page, hole.id, corners(stairs.rect))) },
              ];
              const crowd = seen.pills.filter((p) => trapOf(p.text) !== undefined || linkOf(p.text) !== undefined);
              const covers: string[] = [];
              crowd.forEach((p, i) => {
                const owner = trapOf(p.text) ?? linkOf(p.text)!;
                for (const q of crowd.slice(i + 1)) if (boxesMeet(p.box, q.box)) covers.push(`"${p.text}" on "${q.text}"`);
                for (const z of zones) if (z.owner !== owner && coversHull(p.box, z.hull)) covers.push(`"${p.text}" on ${z.owner}'s squares`);
                for (const b of seen.badges) {
                  const mine = nearestZone({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, zones.slice(0, traps.length)) === owner;
                  if (!mine && boxesMeet(p.box, b)) covers.push(`"${p.text}" on a badge`);
                }
                seen.figures.forEach((f, k) => {
                  const margin = creatures[k]!.size === "large" ? 2 : 0;
                  if (boxesMeet(p.box, f.art) || f.rings.some((r) => meetsRing(p.box, r, margin))) covers.push(`"${p.text}" on ${creatures[k]!.name}`);
                });
              });
              // Every look is read before the test fails, so one run names every cover.
              if (covers.length > 0) found.push(`${at}: ${covers.join(", ")} (${crowd.map((p) => p.text).join(", ")})`);
              if (crowd.length === 0) found.push(`${at}: no name shows`);
              // The squares floor was laid out so a desk has room for every name. Hexes lie closer and can leave one without a clear spot.
              if (shape === "squares" && width === 1440 && scale === 1 && crowd.length !== 7) found.push(`${at}: a desk at 100% has room for every name, but shows ${crowd.map((p) => p.text).join(", ")}`);
              shownAll += crowd.length;
              if (width === 375 && scale === 1) await shots.take(page, `isolab-1-${shape}-375-turn-${turn}`);
            }
          }
        }
        // Six sizes, four turns, seven pills each at most.
        if (shownAll <= 24 * 7 * 0.6) found.push(`${shape}: most names show, but ${shownAll} of ${24 * 7} do`);
        await page.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      }
      assert.deepEqual(found, [], "every look's names clear");
    } finally {
      crowdOps?.close();
      for (const room of rooms) await context.request.delete(`${server.origin}/api/rooms/${room.id}`, { headers: { Origin: server.origin }, data: { name: room.name } }).catch(() => null);
      await context.close();
    }
  });

  test("ISO-47. a creature lying flat for Pat on a seen 10 ft top takes a press where its picture lies, up on the top", async () => {
    await pat.bringToFront();
    const lurker = uuidv7();
    // A Large on the platform's corner, one sub-cell of its footprint hidden from the players: it lies flat for Pat.
    await ops.send(tokenOp(lurker, { kind: "monster", name: "Lurker", x: 10, y: 4, size: "large", disposition: "hostile" }));
    await ops.send({ t: "fog.live", sceneId: run.sceneId, ops: [{ id: uuidv7(), mode: "hide", shape: { kind: "rect", x: 11.75, y: 5.75, w: 0.25, h: 0.25 } }] });
    await waitFor("the lurker on Pat's page", () => (patSocket.state?.tokens[lurker] ? true : null));
    await isoOn(pat, 0);
    await pat.waitForTimeout(400);
    const hitAt = async (z: number) => {
      const at = await isoPoint(pat, { x: 10.5, y: 4.5 }, z);
      return pat.evaluate(([at, id]) => {
        type Node = { id(): string; getParent(): Node | null };
        type Stage = { width(): number; listening(): boolean; getLayers(): unknown[]; container(): { getBoundingClientRect(): { left: number; top: number } }; getIntersection(p: { x: number; y: number }): Node | null };
        const konva = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
        const stage = konva.stages.find((s) => s.width() > 0 && s.listening() && s.getLayers().length === 3);
        if (!stage) return false;
        const box = stage.container().getBoundingClientRect();
        for (let n = stage.getIntersection({ x: at.x - box.left, y: at.y - box.top }); n; n = n.getParent()) if (n.id() === id) return true;
        return false;
      }, [at, lurker] as const);
    };
    assert.equal(await hitAt(2), true, "a press on the picture up on the 10 ft top takes the lurker");
    assert.equal(await hitAt(0), false, "where it would lie at 0 takes nothing of it");
    await shots.take(pat, "iso-47-pat-flat-lurker-on-top");
    await ops.send({ t: "token.delete", tokenId: lurker });
    await ops.send({ t: "fog.live", sceneId: run.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 11.75, y: 5.75, w: 0.25, h: 0.25 } }] });
  });

  test("ISO-50. a key someone gave another shortcut before Q was Turn left's stays theirs: the sheet shows Turn left with no key, and its Reset takes Q back (D-261026-12)", async () => {
    const keysContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: await dmContext.storageState() });
    try {
      const page = await keysContext.newPage();
      consoles.keys.attach(page);
      await page.goto(`${server.origin}/r/${run.roomId}`);
      // As a device that moved Fit the map to Q before Q was a default.
      await page.evaluate(() => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.keys", JSON.stringify({ v: 1, keys: { fit: "q" } })));
      const sheet = page.getByRole("dialog", { name: /shortcuts/i });
      const keyOf = (does: string) => sheet.getByRole("row").filter({ has: page.getByText(does, { exact: true }) }).locator("th");
      const openSheet = async () => {
        await page.getByRole("button", { name: "Fit the map to the screen" }).waitFor();
        await blur(page);
        await page.keyboard.press("?");
        await sheet.waitFor();
      };
      // The row with no key, its words beside a 44 px Change, within 1 px at each size.
      const lines: string[] = [];
      for (const at of [
        { width: 1440, height: 900, scale: 1 },
        { width: 1440, height: 900, scale: 1.3 },
        { width: 390, height: 844, scale: 1 },
        { width: 390, height: 844, scale: 1.3 },
        { width: 320, height: 568, scale: 1 },
        { width: 320, height: 568, scale: 1.3 },
      ]) {
        const name = `${at.width}x${at.height}${at.scale === 1 ? "" : "-130"}`;
        await page.setViewportSize({ width: at.width, height: at.height });
        await page.evaluate((scale) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(scale)), at.scale);
        await reopenRoom(page);
        await openSheet();
        const row = keyOf("Turn the isometric view left").locator("xpath=..");
        await row.scrollIntoViewIfNeeded();
        assert.equal((await keyOf("Turn the isometric view left").textContent())?.trim(), "No key", name);
        assert.equal((await keyOf("Fit the map").textContent())?.trim(), "Q", `${name}: the device's own key stays`);
        lines.push(...alignmentLines(await measureAlignment(row), `${name} no key`));
        await shots.take(page, `iso-sheet-turn-left-no-key-${name}`);
        await page.keyboard.press("Escape");
        await sheet.waitFor({ state: "detached" });
      }
      assert.deepEqual(lines, [], "the row with no key");
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.evaluate(() => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", "1"));
      await reopenRoom(page);
      await openSheet();
      await sheet.getByRole("button", { name: "Reset the key for Turn left", exact: true }).click();
      await sheet.getByRole("status").filter({ hasText: "Turn left is back to Q, and Fit the map is now 0." }).waitFor({ state: "attached" });
      assert.equal((await keyOf("Turn the isometric view left").textContent())?.trim(), "Q");
      assert.equal((await keyOf("Fit the map").textContent())?.trim(), "0");
      const kept = await page.evaluate(() => (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem("rvtt.keys"));
      assert.deepEqual(kept === null ? {} : (JSON.parse(kept) as { keys: unknown }).keys, {}, "nothing left changed");
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });
    } finally {
      await keysContext.close();
    }
  });

  test("ISOA-1. a 20 ft sphere 10 ft up stands as a sphere on Pat's phone and the DM's screen, a bat inside it drawn between its far and near bands at turns 0 and 2, its ring round its feet within 1 px", async () => {
    cavern.sceneId = uuidv7();
    const dmId = dmSocket.you!.memberId;
    const patId = patSocket.you!.memberId;
    await ops.send({ t: "scene.create", scene: { id: cavern.sceneId, name: "The cavern", bounds: { w: 24, h: 20 }, fogEnabled: true } });
    await ops.send({ t: "scene.update", sceneId: cavern.sceneId, patch: { suggestedView: "isometric", defaultView: { x: 12, y: 9, zoom: 40 } } });
    await ops.send({ t: "fog.live", sceneId: cavern.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 24, h: 20 } }] });
    const actor = { hp: { cur: 9, max: 9, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30, fly: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    const make = (id: string, name: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
      ops.send({ t: "token.create", token: { id, sceneId: cavern.sceneId, kind: "monster", name, size: "medium", x, y, disposition: "hostile", visibility: "all", actor: { inline: actor }, ...extra } });
    await make(cavern.thorn, "Thorn", 6, 10, { kind: "npc", disposition: "ally", ownerIds: [patId] });
    await make(cavern.bat, "Bat", 12, 8, { elevation: 10 });
    await make(cavern.archer, "Archer", 10, 14);
    await make(cavern.goblin, "Goblin", 15, 14, { size: "small" });
    const area = (id: string, color: string, t: Record<string, unknown>) => ops.send({ t: "template.create", template: { id, sceneId: cavern.sceneId, yaw: 0, includeOrigin: true, color, ownerId: dmId, visibility: "all", ...t } });
    await area(cavern.sphere, SPHERE, { shape: "sphere", size: 20, origin: { x: 12.5, y: 8.5, z: 10 } });
    await area(cavern.guardians, GUARDIANS, { shape: "emanation", size: 15, origin: { x: 6.5, y: 10.5, z: 0 }, attachedTo: cavern.thorn, includeOrigin: false });
    await area(cavern.cone, CONE, { shape: "cone", size: 30, origin: { x: 11, y: 14.5, z: 3 }, pitch: 40, casterId: cavern.archer, includeOrigin: false });
    await ops.send({ t: "room.setPlayerScene", sceneId: cavern.sceneId });
    await waitFor("Pat on the cavern", () => (patSocket.state?.meta.playerSceneId === cavern.sceneId ? true : null));
    await dm.bringToFront();
    await openSideTab(dm, "Scenes");
    await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^The cavern/ }).first());
    await waitFor("the bat on the DM's board", () =>
      dm.evaluate((id) => !!(globalThis as unknown as { Konva: { stages: { width(): number; findOne(s: string): unknown }[] } }).Konva.stages.find((s) => s.width() > 0 && s.findOne(`#${id}`)) || null, cavern.bat),
    );
    for (const [page, who] of [
      [pat, "pat"],
      [dm, "dm"],
    ] as const) {
      await page.bringToFront();
      for (const turn of [0, 2] as const) {
        await isoOn(page, turn);
        const l = await layoutWhen(page, `${who}'s sphere at turn ${turn}`, (x) => x.standing.includes(cavern.sphere) && x.standing.includes(cavern.guardians) && between(x, cavern.sphere, cavern.bat));
        assert.ok(l.rings[cavern.bat]?.includes(SPHERE), `${who} turn ${turn}: the bat's ring at its base`);
        const rings = await waitFor(`${who}'s bat ring`, async () => {
          const r = await ringMiddles(page, cavern.bat);
          return r.own && r.caught.length > 0 ? r : null;
        });
        for (const c of rings.caught) assert.ok(Math.abs(c.x - rings.own!.x) <= 1 && Math.abs(c.y - rings.own!.y) <= 1, `${who} turn ${turn}: the caught ring's middle ${JSON.stringify(c)} against the standee's ${JSON.stringify(rings.own)}`);
        await shots.take(page, `isoa-${who}-sphere-bat-turn${turn}`);
      }
    }
  });

  test("ISOA-2. Thorn's Spirit Guardians stand whole round him, and he wears no ring of his own aura", async () => {
    for (const page of [pat, dm]) {
      const l = await layoutWhen(page, "the guardians standing", (x) => x.standing.includes(cavern.guardians));
      assert.ok(!(l.rings[cavern.thorn] ?? []).includes(GUARDIANS), "no ring on the caster");
    }
  });

  test("ISOA-3. a 30 ft cone aimed 40 degrees up from the archer stands over the goblin under its far half, which it does not catch, at turns 0 and 1", async () => {
    await dm.bringToFront();
    for (const turn of [0, 1] as const) {
      await isoOn(dm, turn);
      const l = await layoutWhen(dm, `the cone at turn ${turn}`, (x) => x.standing.includes(cavern.cone));
      assert.equal(l.rings[cavern.goblin], undefined, "the goblin is not caught");
      await shots.take(dm, `isoa-dm-cone-up-turn${turn}`);
    }
    await isoOn(dm, 0);
  });

  test("ISOA-4. below 12 px a cell every area lies flat, the bat's ring on the ground stage", async () => {
    await pat.bringToFront();
    await ops.send({ t: "scene.update", sceneId: cavern.sceneId, patch: { defaultView: { x: 12, y: 9, zoom: 10 } } });
    await reopenRoom(pat);
    await isoOn(pat, 0);
    await layoutWhen(pat, "nothing standing", (x) => x.standing.length === 0 && Object.keys(x.rings).length === 0);
    await waitFor("the bat's ring on the ground", async () => ((await groundRings(pat, SPHERE)) >= 1 ? true : null));
    await ops.send({ t: "scene.update", sceneId: cavern.sceneId, patch: { defaultView: { x: 12, y: 9, zoom: 40 } } });
    await reopenRoom(pat);
    await isoOn(pat, 0);
    await layoutWhen(pat, "the sphere standing again", (x) => x.standing.includes(cavern.sphere));
    assert.equal(await groundRings(pat, SPHERE), 0, "the bat's ring left the ground for its base");
  });

  test("ISOA-5. a sphere aimed with the Area tool stands coarse and whole in the drag layer while the mouse moves, then in the depth list once it rests", async () => {
    await dm.bringToFront();
    try {
      await pickTool(dm, "Area");
      await pickOption(dm, "Area", "Shape", "Sphere");
      const at = await isoPoint(dm, { x: 18.5, y: 4.5 }, 0);
      await dm.mouse.click(at.x, at.y);
      await layoutWhen(dm, "the draft standing at rest", (x) => x.order.some((e) => e.kind === "band" && e.area === "draft"));
      await dm.mouse.move(at.x, at.y);
      await dm.mouse.down();
      let seen = false;
      for (let i = 1; i <= 12 && !seen; i++) {
        await dm.mouse.move(at.x + i * 4, at.y + i * 2);
        const v = await dragVolumes(dm);
        const l = await boardLayout(dm);
        if (v.volumes.length > 0 && !l?.order.some((e) => e.kind === "band" && e.area === "draft")) seen = true;
      }
      assert.ok(seen, "while it moves it stands in the drag layer, not the depth list");
      await shots.take(dm, "isoa-dm-sphere-aimed-moving");
      await layoutWhen(dm, "at rest, in the depth list", (x) => x.order.some((e) => e.kind === "band" && e.area === "draft"));
      assert.equal((await dragVolumes(dm)).volumes.length, 0, "and no longer in the drag layer");
    } finally {
      // An early assertion must not leave Area active for the token-drag case.
      await dm.mouse.up();
      await dm.keyboard.press("Escape");
      await pickTool(dm, "Select");
    }
    await layoutWhen(dm, "the draft gone", (x) => !x.order.some((e) => e.kind === "band" && e.area === "draft"));
  });

  test("ISOA-6. Thorn dragged here wears his aura in two passes: its bands behind him under his standee, the rest over it", async () => {
    await dm.bringToFront();
    const from = await standeeAt(dm, cavern.thorn);
    await dm.mouse.move(from.x, from.y);
    await dm.mouse.down();
    await dm.mouse.move(from.x + 10, from.y + 4, { steps: 3 });
    await dm.mouse.move(from.x + 50, from.y + 20, { steps: 10 });
    try {
      const v = await waitFor("the aura's volume in the drag layer, around the dragged standee", async () => {
        const got = await dragVolumes(dm);
        return got.dragGround >= 0 && got.volumes.some((z) => z < got.dragGround) && got.volumes.some((z) => z > got.dragGround) ? got : null;
      });
      assert.ok(v.volumes.length >= 2);
      await shots.take(dm, "isoa-dm-thorn-dragged-aura");
    } finally {
      await dm.mouse.move(from.x, from.y, { steps: 5 });
      await dm.mouse.up();
    }
    await waitFor("the aura back in the depth list", async () => ((await dragVolumes(dm)).volumes.length === 0 ? true : null));
    await layoutWhen(dm, "the guardians standing again", (x) => x.standing.includes(cavern.guardians));
  });

  test("ISOA-7. a DM-only area stands on the DM's screen, dimmed and dashed, and Pat never gets it", async () => {
    await ops.send({ t: "template.create", template: { id: cavern.secret, sceneId: cavern.sceneId, shape: "cube", size: 10, origin: { x: 18, y: 13, z: 0 }, yaw: 0, includeOrigin: true, color: SPHERE, ownerId: dmSocket.you!.memberId, visibility: "dm" } });
    await layoutWhen(dm, "the DM's secret cube", (x) => x.standing.includes(cavern.secret));
    await waitFor("the DM's snapshot holds it", () => (dmSocket.state?.templates[cavern.secret] ? true : null));
    await pat.bringToFront();
    await layoutWhen(pat, "Pat's board as before", (x) => x.standing.includes(cavern.sphere));
    assert.equal(patSocket.state?.templates[cavern.secret], undefined, "Pat's device never received it");
    assert.ok(!(await boardLayout(pat))!.standing.includes(cavern.secret));
    await ops.send({ t: "template.delete", templateId: cavern.secret });
  });

  test("ISOA-8. security: one sub-cell fogged under the sphere's plan lays it flat on Pat's phone, the bat's ring back on the ground under the fog, and the DM's still stands", async () => {
    await pat.bringToFront();
    // A sub-cell inside the sphere's plan, clear of the bat.
    await ops.send({ t: "fog.live", sceneId: cavern.sceneId, ops: [{ id: uuidv7(), mode: "hide", shape: { kind: "rect", x: 14.25, y: 9.25, w: 0.25, h: 0.25 } }] });
    await layoutWhen(pat, "Pat's sphere flat", (x) => !x.standing.includes(cavern.sphere) && x.standing.includes(cavern.guardians));
    assert.equal((await boardLayout(pat))!.rings[cavern.bat], undefined);
    await waitFor("the bat's ring on Pat's ground", async () => ((await groundRings(pat, SPHERE)) >= 1 ? true : null));
    await shots.take(pat, "isoa-pat-sphere-touching-fog-flat");
    await layoutWhen(dm, "the DM's sphere standing", (x) => x.standing.includes(cavern.sphere));
  });

  test("ISOA-9. security: View as Pat reads Pat's fog, so the DM's preview lies the sphere flat while the DM's own board stands it", async () => {
    await dm.bringToFront();
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.waitFor();
    try {
      const button = preview.getByRole("button", { name: /^View: / });
      await waitFor("the preview's View button", async () => ((await button.getAttribute("aria-label")) ?? "").startsWith("View: "));
      if ((await button.getAttribute("aria-label")) !== "View: Isometric") {
        await button.click();
        const menu = preview.getByRole("dialog", { name: "View" });
        await menu.getByRole("radio", { name: "Isometric" }).check();
        await button.click();
        await menu.waitFor({ state: "detached" });
      }
      // The hook reads the board on top: the preview's.
      await layoutWhen(dm, "the preview's sphere flat", (x) => !x.standing.includes(cavern.sphere) && x.standing.includes(cavern.guardians));
      await shots.take(dm, "isoa-dm-view-as-pat-sphere-flat");
    } finally {
      await preview.getByRole("button", { name: "Exit", exact: true }).click();
      await preview.waitFor({ state: "detached" });
    }
    await layoutWhen(dm, "the DM's own board standing it", (x) => x.standing.includes(cavern.sphere));
    await ops.send({ t: "fog.live", sceneId: cavern.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 14.25, y: 9.25, w: 0.25, h: 0.25 } }] });
    await layoutWhen(pat, "Pat's sphere standing again", (x) => x.standing.includes(cavern.sphere));
  });

  test("ISOA-10. sixty areas in view: the nearest to the middle the bars leave clear stand first, and \"Building area shapes…\" shows while any waits, clear of the bar and within 1 px", async () => {
    cavern.field = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: cavern.field, name: "The field", bounds: { w: 80, h: 80 }, fogEnabled: false } });
    await ops.send({ t: "scene.update", sceneId: cavern.field, patch: { defaultView: { x: 40, y: 40, zoom: 12 } } });
    const dmId = dmSocket.you!.memberId;
    const ids: { id: string; x: number; y: number }[] = [];
    for (let i = 0; i < 60; i++) {
      const x = 12 + (i % 8) * 8;
      const y = 14 + Math.floor(i / 8) * 7;
      const id = uuidv7();
      // Wholly above ground, so clipping cannot move a built sphere's middle and change its rank.
      ids.push({ id, x: (x - y) / Math.SQRT2, y: (x + y) / (2 * Math.SQRT2) - K * 6 });
      await ops.send({ t: "template.create", template: { id, sceneId: cavern.field, shape: "sphere", size: 20, origin: { x, y, z: 30 }, yaw: 0, includeOrigin: true, color: SPHERE, ownerId: dmId, visibility: "all" } });
    }
    await dm.bringToFront();
    await openSideTab(dm, "Scenes");
    await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^The field/ }).first());
    await isoOn(dm, 0);
    // Slowed as a phone is, and reopened, so the areas build from nothing while the test watches.
    const cdp = await dmContext.newCDPSession(dm);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 8 });
    try {
      await reopenRoom(dm);
      // A reload opens the players' scene again.
      await openSideTab(dm, "Scenes");
      await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^The field/ }).first());
      await isoOn(dm, 0);
      // The field's areas only: until the field's board lays out, the cavern's may still be the last layout.
      const fieldIds = new Set(ids.map((a) => a.id));
      const first = await layoutWhen(dm, "the first area standing", (x) => x.standing.length > 0 && x.standing.every((id) => fieldIds.has(id)), 30_000);
      const mid = await clearMiddle(dm);
      const nearest = [...ids].sort((a, b) => Math.hypot(a.x - mid.x, a.y - mid.y) - Math.hypot(b.x - mid.x, b.y - mid.y));
      const ranks = first.standing.map((id) => nearest.findIndex((a) => a.id === id)).sort((a, b) => a - b);
      assert.ok(first.standing.length < ids.length, `every area stood in the first frame (${ids.length})`);
      assert.deepEqual(ranks, Array.from({ length: first.standing.length }, (_, i) => i), "FU39-C: the first N areas stand nearest the clear middle (ISOA2-OPUS-4)");
      const status = dm.getByRole("status").filter({ hasText: "Building area shapes…" });
      await status.waitFor({ timeout: 30_000 });
      const lines = alignmentLines(await measureAlignment(status), "building");
      assert.deepEqual(lines, []);
      const box = await status.boundingBox();
      const bar = await dm.getByRole("button", { name: /^View: / }).boundingBox();
      assert.ok(box && bar && box.y >= bar.y + bar.height - 1, "below the bar");
      await shots.take(dm, "isoa-dm-building-area-shapes");
    } finally {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await cdp.detach();
    }
    await layoutWhen(dm, "every area standing", (x) => !x.waiting && x.standing.length >= 40, 60_000);
    await dm.getByRole("status").filter({ hasText: "Building area shapes…" }).waitFor({ state: "detached" });
    await openSideTab(dm, "Scenes");
    await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^The cavern/ }).first());
  });

  test("HXREL-1. raised hexes stand in Isometric on hex rows and hex columns: a terrace, a stair, a wall on its ground, a connected pit showing each floor's own pixels with one shade, an area at a ledge, fogged hexes flat and remembered ground past a scout's darkvision, every turn, phone and desktop at 100% and 130%", async () => {
    await ops.endFight();
    const dmId = dmSocket.you!.memberId;
    const bounds = { w: 16, h: 16 };
    const map = await uploadStripes(bounds);
    for (const shape of ["hexRows", "hexColumns"] as const) {
      const G: HexGrid = { shape: "hex", orient: shape === "hexRows" ? "rows" : "columns" };
      // Written for hex rows. Hex columns take the mirror, so every key and point swaps its axes.
      const key = (col: number, row: number) => (shape === "hexRows" ? `${col},${row}` : `${row},${col}`);
      const hex = (col: number, row: number): Hex => (shape === "hexRows" ? { col, row } : { col: row, row: col });
      const sceneId = uuidv7();
      const goblin = uuidv7();
      const ogre = uuidv7();
      const area = uuidv7();
      await ops.send({ t: "scene.create", scene: { id: sceneId, name: `HXREL ${shape}`, bounds, fogEnabled: true, gridShape: shape } });
      await ops.send({ t: "scene.setMap", sceneId, map });
      await ops.send({ t: "scene.update", sceneId, patch: { blockMovement: false, defaultView: { x: 8, y: 8, zoom: 40 } } });
      // A terrace: a ring at 10 ft round a 20 ft hex, and a row of alternating 5 ft and 0 ft hexes that shows their sides.
      const terrace = hexNeighbors(G, hex(4, 4)).map((h) => `${h.col},${h.row}`);
      await ops.send({ t: "build.height", sceneId, cells: terrace, height: 10 });
      await ops.send({ t: "build.height", sceneId, cells: [key(4, 4)], height: 20 });
      await ops.send({ t: "build.height", sceneId, cells: [2, 4, 6].map((c) => key(c, 1)), height: 5 });
      // A stair up the terrace's near side.
      await ops.send({ t: "build.height", sceneId, cells: [key(4, 7)], height: 5 });
      await ops.send({ t: "build.stairs", sceneId, cells: [key(4, 7)], up: "a" });
      // A connected pit: six by five hexes at -10 ft, one of them at -5 ft.
      const pit: string[] = [];
      for (let row = 6; row <= 10; row++) for (let col = 9; col <= 14; col++) pit.push(key(col, row));
      await ops.send({ t: "build.height", sceneId, cells: pit, height: -10 });
      await ops.send({ t: "build.height", sceneId, cells: [key(13, 7)], height: -5 });
      // A wall along the side between the 20 ft hex and its east neighbor, so it stands on 20 ft.
      const corners = hexCorners(G, hex(4, 4)).map((c) => cornerAt(G, c));
      await ops.send({ t: "build.walls", sceneId, put: [{ id: "hxrelwall001", a: [corners[1]!.x, corners[1]!.y], b: [corners[2]!.x, corners[2]!.y], f: { kind: "wall" } }] });
      // A goblin on the terrace, an ogre across its ledge, and a 10 ft sphere at the ledge.
      const at = (h: Hex) => hexCenter(G, h);
      await ops.send(tokenOp(goblin, { sceneId, kind: "monster", name: "Goblin", ...placedOnHex(G, { size: "medium", x: 0, y: 0 }, hex(5, 4)), elevation: 10, disposition: "hostile" }));
      await ops.send(tokenOp(ogre, { sceneId, kind: "monster", name: "Ogre", size: "large", ...placedOnHex(G, { size: "large", x: 0, y: 0 }, hex(3, 6)), elevation: 0, disposition: "hostile" }));
      await ops.send({ t: "template.create", template: { id: area, sceneId, shape: "sphere", size: 10, origin: { ...at(hex(6, 5)), z: 5 }, yaw: 0, includeOrigin: true, color: SPHERE, ownerId: dmId, visibility: "all" } });
      // Pat sees all but a strip on the right, where the hexes lie flat under the fog.
      await ops.send({ t: "fog.live", sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: shape === "hexRows" ? { kind: "rect", x: 0, y: 0, w: 15, h: 16 } : { kind: "rect", x: 0, y: 0, w: 16, h: 15 } }] });
      await ops.send({ t: "room.setPlayerScene", sceneId });
      await waitFor(`Pat on ${shape}`, () => (patSocket.state?.meta.playerSceneId === sceneId ? true : null));
      await reopenRoom(pat);
      await dm.bringToFront();
      await openSideTab(dm, "Scenes");
      await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: new RegExp(`^HXREL ${shape}`) }).first());

      // The pixel case, on Pat's phone at turn 0: a floor far in the pit shows through a nearer hex's opening in its own color, darkened once.
      await pat.bringToFront();
      await isoOn(pat, 0);
      await pat.waitForTimeout(800);
      const view = isometric(0);
      for (const [col, row] of [
        [9, 6],
        [10, 6],
      ] as const) {
        const floor = at(hex(col, row));
        const shown = await isoPoint(pat, floor, -2);
        const v = await viewOf(pat, shown);
        const opening = toWorld(view, v, 0);
        assert.notEqual(Math.floor(opening.x) % 6, Math.floor(floor.x) % 6, `${shape}: the opening's own ground is another stripe`);
        const px = await pixelAt(pat, shown);
        const want = STRIPES[Math.floor(floor.x) % 6]!.map((c) => c * 0.6);
        assert.ok(
          px.every((c, i) => Math.abs(c - want[i]!) <= 14),
          `${shape} floor ${col},${row}: ${px} where its own stripe, shaded once, is ${want.map(Math.round)}`,
        );
      }

      // Night, and Pat's scout who sees 30 ft in the dark. It looks over the hollow from its rim, then climbs to the goblin's terrace,
      // where Pat's board stands the goblin (seen from the ground beside the terrace, it lay flat). Past its sight there, the hollow
      // Pat saw stays, remembered, for the shots below.
      const scout = uuidv7();
      const scoutOp = tokenOp(scout, { sceneId, kind: "npc", name: "Scout", ...placedOnHex(G, { size: "medium", x: 0, y: 0 }, hex(12, 4)), ownerIds: [patSocket.you!.memberId], disposition: "ally" });
      scoutOp.token.actor.inline.senses = "Darkvision 30 ft.";
      await ops.send(scoutOp);
      await ops.send({ t: "scene.update", sceneId, patch: { vision: { on: true, light: "dark" } } });
      await waitFor(`the hollow explored on ${shape}`, () => (Object.keys(dmSocket.state?.exploredTiles ?? {}).some((k) => k.startsWith(`${sceneId}:`)) ? true : null));
      const perch = hexNeighbors(G, hex(5, 4))
        .filter((h) => terrace.includes(`${h.col},${h.row}`))
        .sort((a, b) => at(b).x + at(b).y - (at(a).x + at(a).y))[0]!;
      await ops.send({ t: "token.move", tokenId: scout, ...placedOnHex(G, { size: "medium", x: 0, y: 0 }, perch), elevation: 10 });
      await waitFor(`the goblin in Pat's copy by the scout's sight on ${shape}`, () => (patSocket.state?.tokens[goblin] ? true : null));

      for (const scale of [1, 1.3]) {
        for (const [page, who, size] of [
          [pat, "pat", { width: 390, height: 844 }],
          [dm, "dm", { width: 1440, height: 900 }],
        ] as const) {
          await page.bringToFront();
          await page.setViewportSize(size);
          await page.evaluate((v) => localStorage.setItem("rvtt.uiScale", String(v)), scale);
          await reopenRoom(page);
          if (page === dm) {
            await openSideTab(dm, "Scenes");
            await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: new RegExp(`^HXREL ${shape}`) }).first());
          }
          for (const turn of [0, 1, 2, 3] as const) {
            await isoOn(page, turn);
            const l = await layoutWhen(page, `${who}'s board at turn ${turn}`, (x) => x.order.some((e) => e.kind === "standee" && e.id === goblin) && !x.waiting);
            // At night Pat sees the sphere only where the scout does, so the DM's board is the one to say it stands.
            if (page === dm) assert.ok(l.standing.includes(area), `${shape} turn ${turn}: the sphere stands at the ledge`);
            await shots.take(page, `hxrel-${shape}-${who}-${size.width}x${size.height}-${Math.round(scale * 100)}-turn${turn}`);
          }
        }
      }
      for (const page of [pat, dm]) {
        await page.evaluate(() => localStorage.removeItem("rvtt.uiScale"));
      }
      await pat.setViewportSize({ width: 390, height: 844 });
      await dm.setViewportSize({ width: 1280, height: 800 });
      if (shape === "hexRows") {
        // The DM guide's picture of it, on a computer's 1280 by 800 window (client/features/guide/guide.ts).
        await reopenRoom(dm);
        await openSideTab(dm, "Scenes");
        await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^HXREL hexRows/ }).first());
        await isoOn(dm, 0);
        await layoutWhen(dm, "the DM's board for the guide", (x) => x.order.some((e) => e.kind === "standee" && e.id === goblin) && !x.waiting);
        await shots.take(dm, "hxrel-guide-hexRows-dm-1280x800");
      }
    }
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    await reopenRoom(pat);
    await reopenRoom(dm);
    assert.deepEqual(consoles.dm.errors, [], "the DM's board drew without an error");
    assert.deepEqual(consoles.pat.errors, [], "Pat's board drew without an error");
  });

  test("HXPERF2-1. a pan keeps the relief's picture: by touch, Space with the left button and the middle button, on hex rows, hex columns and squares at a pixel ratio of 2 and hex rows at 1.5, across cull steps, over deep ground by the screen's top, through a height edit, a fog reveal and a turn, equal to a whole repaint while the gesture holds, with a height readout on its cell at 100% and 130%", async () => {
    await ops.endFight();
    const bounds = { w: 30, h: 30 };
    const map = await uploadStripes(bounds);
    const patState = await patContext.storageState();
    const dmState = await dmContext.storageState();
    const phone15 = await browser.newContext({ storageState: patState, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
    const mouse2 = await browser.newContext({ storageState: dmState, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    for (const c of [phone15, mouse2]) await c.addInitScript(HOOK_FLAG);
    const pat15 = await phone15.newPage();
    const dmMouse = await mouse2.newPage();
    consoles.phone.attach(pat15);
    consoles.keys.attach(dmMouse);
    await pat15.goto(pat.url());
    await dmMouse.goto(dm.url());
    type Kept = { whole: number; scrolls: number; toned: number; why: Record<string, number>; probe: string; boardCommits: number; mapCommits: number };
    const kept = (page: Page) => page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { kept(): Kept | null } }).__rvttIsoHook.kept());
    // The board's own cull box (relief/cull.ts), imported at run time to keep the canvas code's browser types out of the server tools' compilation, as scripts/bench-iso.ts does.
    const { CULL_STEP_PX, cullOf } = (await import(new URL("../client/canvas/relief/cull.ts", import.meta.url).href)) as {
      CULL_STEP_PX: number;
      cullOf(cam: { x: number; y: number; scale: number }, size: { width: number; height: number }): { key: string };
    };
    /** The isometric main stage's size in CSS px, the size the board culls by. */
    const stageSize = (page: Page) =>
      page.evaluate(() => {
        const konva = (globalThis as unknown as { Konva: { stages: { width(): number; height(): number; visible(): boolean; listening(): boolean }[] } }).Konva;
        const main = konva.stages.find((st) => st.width() > 0 && st.visible() && st.listening())!;
        return { width: main.width(), height: main.height() };
      });
    const nextFrames = (page: Page, n: number) =>
      page.evaluate(
        (k) =>
          new Promise<void>((r) => {
            const raf = (globalThis as unknown as { requestAnimationFrame(f: () => void): number }).requestAnimationFrame;
            let i = 0;
            const f = () => (++i >= k ? r() : void raf(f));
            raf(f);
          }),
        n,
      );
    /**
     * The relief canvas as kept, then after a whole repaint at the same
     * camera: their largest difference in any channel. `whole` is the
     * kept picture's count of whole repaints when its scrolls ended, which
     * must hold until the read, so the picture read is the scrolled one.
     */
    /** The relief canvas right after its last whole repaint, and the stage's camera then: the reference a move's raster noise is read against. */
    type Reference = { png: string; cam: { x: number; y: number } };
    const compare = async (page: Page, what: string, whole: number, ref: Reference) => {
      await nextFrames(page, 4);
      const before = await kept(page);
      assert.equal(before!.whole, whole, `${what}: no whole repaint between the scrolls and the read`);
      const a = await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pixels(): string | null } }).__rvttIsoHook.pixels());
      await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { repaint(): void } }).__rvttIsoHook.repaint());
      await nextFrames(page, 3);
      const b = await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pixels(): string | null } }).__rvttIsoHook.pixels());
      const cam = await isoCamera(page);
      const after = await kept(page);
      assert.ok(a && b, `${what}: the relief canvas reads back`);
      assert.ok(after!.whole > before!.whole, `${what}: the hook's repaint drew whole`);
      const decode = async (url: string) => (await sharp(Buffer.from(url.split(",")[1]!, "base64")).raw().toBuffer({ resolveWithObject: true }));
      const [x, y, z] = await Promise.all([decode(a), decode(b), decode(ref.png)]);
      assert.equal(x.info.width, y.info.width);
      let worst = 0;
      let over = 0;
      const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      const ch = x.info.channels;
      const w = x.info.width;
      const h = x.info.height;
      const off = new Uint8Array(w * h);
      /*
       * A color weighed by its pixel's alpha, as it shows over the page. The
       * read back is not premultiplied, so a pixel all but clear at the
       * relief's outer edge swings its whole color with one coverage step:
       * on a software canvas one pixel read 20,118,118 at alpha 13 kept and
       * clear after a whole repaint, 118/255 apart for 13/255 on screen.
       */
      const shown = (data: Buffer, i: number) => {
        const c = i % ch;
        return ch < 4 || c === 3 ? data[i]! : Math.round((data[i]! * data[i - c + 3]!) / 255);
      };
      for (let i = 0; i < x.data.length; i++) {
        const d = Math.abs(shown(x.data, i) - shown(y.data, i));
        worst = Math.max(worst, d);
        if (d <= 2) continue;
        over++;
        const px = Math.floor(i / ch);
        off[px] = 1;
        const [cx, cy] = [px % w, Math.floor(px / w)];
        box.x0 = Math.min(box.x0, cx);
        box.y0 = Math.min(box.y0, cy);
        box.x1 = Math.max(box.x1, cx);
        box.y1 = Math.max(box.y1, cy);
      }
      // The most pixels past 2/255 in any 9 by 9 window: antialiased edges hold at most about 32 where several meet, a stale patch all 81.
      let densest = 0;
      // And in any one pixel column or row: antialiased edges hold at most about 3% of one, a stale seam a pixel wide most of it (review HXPERF2B-OPUS-07).
      const cols = new Uint32Array(w);
      const rows = new Uint32Array(h);
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          if (!off[py * w + px]) continue;
          cols[px]!++;
          rows[py]!++;
          let n = 0;
          for (let j = Math.max(0, py - 4); j <= Math.min(h - 1, py + 4); j++) for (let i = Math.max(0, px - 4); i <= Math.min(w - 1, px + 4); i++) n += off[j * w + i]!;
          densest = Math.max(densest, n);
        }
      }
      if (worst > 2 && SHOT_DIR !== "0") {
        mkdirSync(SHOT_DIR, { recursive: true });
        const name = what.replace(/[^a-z0-9]+/gi, "-");
        await sharp(x.data, { raw: x.info }).png().toFile(path.join(SHOT_DIR, `hxperf2-${name}-kept.png`));
        await sharp(y.data, { raw: y.info }).png().toFile(path.join(SHOT_DIR, `hxperf2-${name}-whole.png`));
      }
      const line = Math.max(Math.max(...cols) / h, Math.max(...rows) / w);
      /*
       * The raster's own noise over this move: the whole repaint now against
       * the whole repaint the kept picture started from, moved by the camera
       * since, over the part both cover, scaled to the canvas. A copy by whole
       * device pixels is exact, but a fresh draw is not: Chrome's stroker
       * and its clip at the canvas's edge put long lines and outlines on a
       * few other pixels after a move, more the farther it is (docs/design/
       * design-v1-relief-pan.md 11.4: on the software canvas a whole repaint
       * after a 128 px move differed from the one before it, moved, on 2,983
       * channel values, and the kept picture on 3,029).
       */
      const ratio = w / (await stageSize(page)).width;
      const sx = Math.round((cam.x - ref.cam.x) * ratio);
      const sy = Math.round((cam.y - ref.cam.y) * ratio);
      let noise = 0;
      let shared = 0;
      for (let py = Math.max(0, sy); py < Math.min(h, h + sy); py++) {
        for (let px = Math.max(0, sx); px < Math.min(w, w + sx); px++) {
          shared++;
          const i = (py * w + px) * ch;
          const j = ((py - sy) * w + (px - sx)) * ch;
          for (let c = 0; c < ch; c++) if (Math.abs(shown(y.data, i + c) - shown(z.data, j + c)) > 2) noise++;
        }
      }
      const noiseAll = shared > 0 ? (noise * w * h) / shared : 0;
      maxDiffs.push(`${what}: ${worst}/255 at most, ${over} channel values past 2/255 against the raster's own ${Math.round(noiseAll)} over a move of ${sx}, ${sy}, at most ${densest} pixels in a 9 by 9 window, ${(100 * line).toFixed(1)}% of a column or row`);
      /*
       * A raster is not exactly the same after a move by whole device
       * pixels: a coordinate rounds a little differently, and where an edge
       * lies on the boundary of a supersample, its pixel's coverage moves by
       * a sixteenth or more (16/255). Linux's software canvas does this on
       * about a thousand edge pixels of a scroll, everywhere the picture
       * was copied, not only in its strips (CI run 41171858955: 944 pixels,
       * 31/255 at most, 22 at most in a 9 by 9 window), the Mac's GPU on a
       * few. The Mac's software canvas gave the same numbers on that case,
       * and with the pan stopping short, over every case here at most 6,777
       * channel values of 5.3 million (1.3 in a thousand), 36/255, and 32
       * in a window where several edges meet. The Mac's GPU, where the
       * software canvas matched exactly, drew one top's edge a pixel wider
       * in the kept picture than in a whole repaint, 67/255 apart where the
       * edge's two sides lie 110/255 apart. So values may differ past 2/255
       * as many as the raster's own noise allows (below), by 128/255 at
       * most, and at most 48 pixels in a window: a stale patch the size of
       * a window fills it, and a strip left clear differs in alpha by 255.
       * A seam a pixel wide fills neither a window nor the count, so no
       * column or row may differ in a quarter of its pixels. The software
       * canvas reached 3.4%.
       */
      /*
       * The count is held to the raster's own noise over the same move,
       * measured in this run on this canvas (D-261127-585), in place of a
       * fixed share that held only while a cull step repainted whole every
       * 128 px. The kept picture is a mosaic of strips drawn at cameras
       * along the way, each clipped to its strip, and an edge cut by a clip
       * lands on other pixels as one cut by the canvas's edge does, so it
       * differs from a whole repaint by a multiple of one move's noise.
       * Both limits are 1.5 times the largest legitimate value in five full
       * runs of this file on each canvas, the Mac's GPU and Chrome's
       * software canvas (--disable-gpu, as on CI), 32 compares a run, 320
       * in all (D-261127-164). KEPT_NOISE_FACTOR: the most past its noise
       * was 5.15 times it, on the software canvas (hex columns, a pan at
       * turn 1, moving out: 9,680 against 1,879). On the GPU no compare
       * passed 323 values, inside KEPT_NOISE_MARGIN alone, which covers a
       * move too short for its noise to show. KEPT_MOST caps it all, since
       * a repaint whole after the move also redraws what depends on where
       * a cell stands on the screen (the tones by the screen's top, 5.3),
       * and over deep ground that alone read 5% of the canvas as noise: the
       * most any compare differed was 0.28% of the canvas's values, on the
       * software canvas (squares, a height edit mid-pan, moving back:
       * 14,743). A picture a device pixel off differs on every edge, and a
       * stale patch fills its 9 by 9 windows.
       */
      const bound = Math.min(KEPT_NOISE_FACTOR * noiseAll + KEPT_NOISE_MARGIN * x.data.length, KEPT_MOST * x.data.length);
      assert.ok(over <= bound && worst <= 128 && densest <= 48 && line <= 0.25, `${what}: the kept picture differs from a whole repaint by ${worst}/255 in a channel, in ${over} channel values (at most ${Math.round(bound)}: the raster's own ${Math.round(noiseAll)} over a move of ${sx}, ${sy} device px) within ${JSON.stringify(box)} of ${w}x${h}, at most ${densest} pixels in a 9 by 9 window, ${(100 * line).toFixed(1)}% of a column or row`);
    };
    const maxDiffs: string[] = [];
    /** How far past the raster's own noise over a move the kept picture may differ from a whole repaint: see `compare`. */
    const KEPT_NOISE_FACTOR = 7.7;
    const KEPT_NOISE_MARGIN = 2e-4;
    const KEPT_MOST = 4.2e-3;
    /**
     * A pan of 30 small moves one way and back, each in a frame of its own,
     * with `midway` between the halves. At the end of each half, the
     * gesture still held, it moves on in runs of three until a run scrolls
     * with no whole repaint, and compares the picture with a whole repaint
     * then: a stale strip or tone shows before the pan turns back over it,
     * ends, or crosses a cull step that repaints whole (review
     * HXPERF2B-ASTRA-07). Each run gets `check` with the counts before and
     * after it. Returns the moves made.
     */
    const pan = async (page: Page, how: "touch" | "space" | "middle", what: string, opts: { midway?: () => Promise<void>; check?: (before: Kept, after: Kept) => void; cross?: boolean } = {}) => {
      // On open map left of the middle, clear of the bars: the isometric stage's own box, not the hidden Top-down one's.
      const board = await isoCamera(page);
      const start = { x: board.left + 120, y: board.top + 360 };
      const cdp = how === "touch" ? await page.context().newCDPSession(page) : null;
      const at = (i: number) => ({ x: start.x + i * 5, y: start.y + i * 3 });
      const press = async (p: { x: number; y: number }) => {
        if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...p, id: 0 }] });
        else {
          if (how === "space") await page.keyboard.down("Space");
          await page.mouse.move(p.x, p.y);
          await page.mouse.down({ button: how === "middle" ? "middle" : "left" });
        }
      };
      const lift = async () => {
        if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        else {
          await page.mouse.up({ button: how === "middle" ? "middle" : "left" });
          if (how === "space") await page.keyboard.up("Space");
        }
      };
      /*
       * The first leg moves the stage 150 px right, and the view's top-left
       * crosses its next cull step to the left within it only when that step
       * lies closer (cull.ts). A gesture of its own first brings the step to
       * 40 px away, so the pan crosses one at the board's step, wherever the
       * camera opened.
       */
      const crossing = opts.cross ? await (async () => {
        const toStep = async () => {
          const cam = await isoCamera(page);
          return (((-cam.x) % CULL_STEP_PX) + CULL_STEP_PX) % CULL_STEP_PX;
        };
        const nudge = (await toStep()) - 40;
        if (nudge > 0) {
          await press(start);
          for (let x = 5; x < nudge + 5; x += 5) {
            const p = { x: start.x + Math.min(x, nudge), y: start.y };
            if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...p, id: 0 }] });
            else await page.mouse.move(p.x, p.y);
            await nextFrames(page, 1);
          }
          await lift();
          await nextFrames(page, 6);
        }
        const left = await toStep();
        assert.ok(left < 100, `${what}: the nudge left the next cull step ${left} px away`);
        return { key: cullOf(await isoCamera(page), await stageSize(page)).key, commits: (await kept(page))!.boardCommits };
      })() : null;
      // The reference starts at a whole repaint here, and moves to each whole repaint the pan, its midway step or a compare makes.
      let ref: Reference & { whole: number } = { png: "", cam: { x: 0, y: 0 }, whole: -1 };
      const follow = async () => {
        if ((await kept(page))!.whole === ref.whole) return;
        // A repaint of its own at the camera now, read with that camera and no input between, so the picture and its camera agree.
        await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { repaint(): void } }).__rvttIsoHook.repaint());
        await nextFrames(page, 2);
        const png = await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pixels(): string | null } }).__rvttIsoHook.pixels());
        assert.ok(png, `${what}: the relief canvas reads back`);
        ref = { png, cam: await isoCamera(page), whole: (await kept(page))!.whole };
      };
      await follow();
      await press(start);
      let i = 0;
      let moves = 0;
      const move = async (k: number) => {
        i = k;
        moves++;
        const p = at(k);
        if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...p, id: 0 }] });
        else await page.mouse.move(p.x, p.y);
        await nextFrames(page, 1);
        await follow();
      };
      const held = async (half: string, dir: 1 | -1) => {
        const why: Record<string, number> = {};
        for (let run = 0; run < 6; run++) {
          const before = (await kept(page))!;
          for (let j = 0; j < 3; j++) await move(i + dir);
          await nextFrames(page, 2);
          const after = (await kept(page))!;
          for (const [k, v] of Object.entries(after.why)) why[k] = (why[k] ?? 0) + v - (before.why[k] ?? 0);
          if (after.whole !== before.whole || after.scrolls - before.scrolls < 3) continue;
          opts.check?.(before, after);
          await compare(page, `${what}, ${half}`, after.whole, ref);
          // The compare's own repaint is a whole repaint at the camera now.
          await follow();
          return;
        }
        assert.fail(`${what}, ${half}: no three moves in a row scrolled without a whole repaint, its repaints ${JSON.stringify(why)}`);
      };
      for (let k = 1; k <= 30; k++) await move(k);
      await held("moving out", 1);
      if (crossing) {
        // Still held: the view's cull key moved on, and the board rendered for it, the cull step's own render, before the gesture ended.
        assert.notEqual(cullOf(await isoCamera(page), await stageSize(page)).key, crossing.key, `${what}: the pan crossed a ${CULL_STEP_PX} px cull step`);
        assert.ok((await kept(page))!.boardCommits > crossing.commits, `${what}: the board laid out again at the cull step, while the gesture held`);
      }
      if (opts.midway) {
        const before = (await kept(page))!.whole;
        await opts.midway();
        // The step repaints whole, so the reference below holds what it changed: a picture that missed it would leave the reference before it, and the change would count as the raster's noise.
        assert.ok((await kept(page))!.whole > before, `${what}: the step mid-pan repainted the relief whole`);
        await follow();
      }
      for (let k = i - 1; k >= 10; k--) await move(k);
      await held("moving back", -1);
      await lift();
      await cdp?.detach();
      return moves;
    };

    for (const shape of ["hexRows", "hexColumns", "squares"] as const) {
      const sceneId = uuidv7();
      const walker = uuidv7();
      await ops.send({ t: "scene.create", scene: { id: sceneId, name: `HXPERF2 ${shape}`, bounds, fogEnabled: true, ...(shape === "squares" ? {} : { gridShape: shape }) } });
      await ops.send({ t: "scene.setMap", sceneId, map });
      // Opens with a band of pits across the top of the screen, and the rest raised 5 to 15 ft in alternation.
      await ops.send({ t: "scene.update", sceneId, patch: { blockMovement: false, defaultView: { x: 12, y: 9, zoom: 40 } } });
      const raised: Record<number, string[]> = { 5: [], 10: [], 15: [], [-10]: [] };
      const inScene = (x: number, y: number) => shape === "squares" || hexInScene({ shape: "hex", orient: shape === "hexRows" ? "rows" : "columns" }, bounds, { col: x, row: y });
      for (let y = 0; y < bounds.h; y++) for (let x = 0; x < bounds.w; x++) if (inScene(x, y)) raised[y >= 3 && y <= 5 ? -10 : [5, 10, 15][(x + 2 * y) % 3]!]!.push(`${x},${y}`);
      for (const [height, cells] of Object.entries(raised)) await ops.send({ t: "build.height", sceneId, cells, height: Number(height) });
      await ops.send(tokenOp(walker, { sceneId, kind: "npc", name: "Walker", size: "medium", x: 13, y: 12, disposition: "ally", ownerIds: [patSocket.you!.memberId] }));
      await ops.send({ t: "fog.live", sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 22, h: 30 } }] });
      await ops.send({ t: "room.setPlayerScene", sceneId });
      await waitFor(`Pat on ${shape}`, () => (patSocket.state?.meta.playerSceneId === sceneId ? true : null));

      const pages: [Page, string, "touch" | "space" | "middle"][] = [[pat, "Pat's phone at 2", "touch"]];
      if (shape === "hexRows") pages.push([pat15, "Pat's phone at 1.5", "touch"], [dmMouse, "the DM's page at 2, Space", "space"], [dmMouse, "the DM's page at 2, middle button", "middle"]);
      for (const [page, who, how] of pages) {
        await page.bringToFront();
        // The middle button pans the DM's page the Space case opened, on the same scene.
        if (how !== "middle") await reopenRoom(page);
        if (page === dmMouse && how !== "middle") {
          // The scene is picked in the Scenes panel on a wide window, then the window narrows to the phone's size again.
          await dmMouse.setViewportSize({ width: 1280, height: 800 });
          await openSideTab(dmMouse, "Scenes");
          await pressScene(dmMouse.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: new RegExp(`^HXPERF2 ${shape}`) }).first());
          // Hidden before the window narrows, where it would show as a sheet over the map.
          const hide = dmMouse.getByRole("button", { name: "Hide panels" });
          if (await hide.isVisible()) await hide.click();
          await dmMouse.setViewportSize({ width: 390, height: 844 });
          await nextFrames(dmMouse, 20);
        }
        await isoOn(page, 0);
        await nextFrames(page, 6);
        const before = await kept(page);
        assert.equal(before!.probe, "ok", `${who}: the self-copy probe passed`);
        const moves = await pan(page, how, `${shape}, ${who}, across cull steps`, { cross: true });
        const after = await kept(page);
        // The two compares' forced repaints are whole draws of their own, not the pan's.
        const scrolls = after!.scrolls - before!.scrolls;
        const commits = after!.boardCommits - before!.boardCommits;
        assert.ok(scrolls >= moves / 2, `${shape}, ${who}: ${scrolls} of ${moves} moves scrolled`);
        assert.ok(commits <= 20, `${shape}, ${who}: the board rendered ${commits} times in ${moves} moves, once a cull step and once at the end`);
      }

      // Mid-pan on Pat's phone: a height edit from the DM's socket, then a fog reveal, then a turn, each repainting whole and the pan scrolling again after.
      await pat.bringToFront();
      await pan(pat, "touch", `${shape}, a height edit mid-pan`, {
        midway: async () => {
          // Cells in view at this camera on all three grids, so a kept picture that missed the edit shows it (a probe of the earlier 14,13 and 15,13 found them all but hidden on hex rows and squares).
          await ops.send({ t: "build.height", sceneId, cells: ["10,13", "14,17"], height: 20 });
          await nextFrames(pat, 4);
        },
      });
      await pan(pat, "touch", `${shape}, a fog reveal mid-pan`, {
        midway: async () => {
          await ops.send({ t: "fog.live", sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 22, y: 0, w: 4, h: 30 } }] });
          await nextFrames(pat, 6);
        },
      });
      const unturned = (await kept(pat))!.whole;
      await pat.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { turn(t: number): void } }).__rvttIsoHook.turn(1));
      await nextFrames(pat, 6);
      assert.ok((await kept(pat))!.whole > unturned, `${shape}: the turn repainted the relief whole`);
      await pan(pat, "touch", `${shape}, a pan at turn 1`);
      await pat.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { turn(t: number): void } }).__rvttIsoHook.turn(0));

      if (shape === "hexRows") {
        // A height readout hung on its cell (heights/ReadoutHost.tsx) on the DM's computer, through a pan across a cull step, at 100% and 130%: it moves with the camera the canvas last drew, read from the hook in the same evaluation, never a Konva node.
        for (const scale of [1, 1.3]) {
          await dm.bringToFront();
          await dm.evaluate((v) => localStorage.setItem("rvtt.uiScale", String(v)), scale);
          await reopenRoom(dm);
          await openSideTab(dm, "Scenes");
          await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^HXPERF2 hexRows/ }).first());
          await isoOn(dm, 0);
          await nextFrames(dm, 6);
          const board = await isoCamera(dm);
          await dm.mouse.click(board.left + 360, board.top + 260);
          await dm.locator("[data-rvtt-height-pill]").first().waitFor();
          const read = () =>
            dm.evaluate(() => {
              const hook = (globalThis as unknown as { __rvttIsoHook: { drawn(): { x: number; y: number } | null } }).__rvttIsoHook;
              const doc = (globalThis as unknown as { document: { querySelector(s: string): { getBoundingClientRect(): { x: number; y: number } } | null } }).document;
              const r = doc.querySelector("[data-rvtt-height-pill]")?.getBoundingClientRect();
              return { drawn: hook.drawn(), pill: r ? { x: r.x, y: r.y } : null };
            });
          const rest = await read();
          const start = { x: board.left + 300, y: board.top + 420 };
          await dm.keyboard.down("Space");
          await dm.mouse.move(start.x, start.y);
          await dm.mouse.down();
          let worst = 0;
          const before = await kept(dm);
          for (let i = 1; i <= 16; i++) {
            await dm.mouse.move(start.x + i * 9, start.y + i * 4);
            await nextFrames(dm, 2);
            const now = await read();
            assert.ok(now.drawn && rest.drawn && now.pill && rest.pill, "the readout and the drawn camera read");
            worst = Math.max(worst, Math.abs(now.pill.x - rest.pill.x - (now.drawn.x - rest.drawn.x)), Math.abs(now.pill.y - rest.pill.y - (now.drawn.y - rest.drawn.y)));
          }
          const after = await kept(dm);
          await dm.mouse.up();
          await dm.keyboard.up("Space");
          assert.ok(after!.scrolls > before!.scrolls, "the pan scrolled");
          assert.ok(after!.boardCommits - before!.boardCommits <= 4, `the board rendered ${after!.boardCommits - before!.boardCommits} times in 16 moves`);
          assert.ok(worst <= 1, `at ${scale * 100}%, the readout strayed ${worst.toFixed(2)} px from its cell through the pan`);
          await dm.keyboard.press("Escape");
        }
        await dm.evaluate(() => localStorage.removeItem("rvtt.uiScale"));
        await reopenRoom(dm);
      }
    }

    /*
     * Deep ground by the screen's top, on Pat's phone: a 60 by 60 square
     * scene sunk 50 ft wherever x + y is under 106, opened at (40, 40) at
     * 40 px, so the pit's near rim crosses the screen about 550 px down. A
     * floor seen in the screen's top 346 px (50 ft lifted at 40 px) copies
     * ground from above the ground canvas, so it takes the face tone, and
     * one seen across that line gains or loses the ground as the camera
     * moves: what a scroll's repair redraws (5.3). The rim must lie below
     * the line for that floor to show. At 100 ft the toned boxes would
     * cover more than half the canvas, and every move would repaint whole.
     * The striped map makes a stale tone show.
     */
    {
      const deep = { w: 60, h: 60 };
      const sceneId = uuidv7();
      await ops.send({ t: "scene.create", scene: { id: sceneId, name: "HXPERF2 deep", bounds: deep, fogEnabled: false } });
      await ops.send({ t: "scene.setMap", sceneId, map: await uploadStripes(deep) });
      await ops.send({ t: "scene.update", sceneId, patch: { blockMovement: false, defaultView: { x: 40, y: 40, zoom: 40 } } });
      const sunk: string[] = [];
      for (let y = 0; y < deep.h; y++) for (let x = 0; x < deep.w; x++) if (x + y < 106) sunk.push(`${x},${y}`);
      // An op holds at most 2,000 cells.
      for (let k = 0; k < sunk.length; k += 2000) await ops.send({ t: "build.height", sceneId, cells: sunk.slice(k, k + 2000), height: -50 });
      await ops.send({ t: "room.setPlayerScene", sceneId });
      await waitFor("Pat on the deep scene", () => (patSocket.state?.meta.playerSceneId === sceneId ? true : null));
      await pat.bringToFront();
      await reopenRoom(pat);
      await isoOn(pat, 0);
      await nextFrames(pat, 6);
      await pan(pat, "touch", "deep ground by the screen's top", {
        check: (before, after) => assert.ok(after.toned > before.toned, `deep ground: the scrolls carried ${after.toned - before.toned} toned boxes`),
      });
    }
    console.log(`HXPERF2 kept against whole: ${maxDiffs.join("; ")}`);
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    await reopenRoom(pat);
    await phone15.close();
    await mouse2.close();
    assert.deepEqual(consoles.phone.errors, [], "Pat's 1.5 phone drew without an error");
    assert.deepEqual(consoles.keys.errors, [], "the DM's mouse page drew without an error");
  });

  test("HXPERF2-2. the height readout on its cell through a pinch at 100% and 130%, a pin label kept in view at the screen's edge through a pan, and no pill of the hidden isometric tree rendered by a Top-down pan", async () => {
    const sceneId = uuidv7();
    const pinId = uuidv7();
    const bounds = { w: 30, h: 30 };
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "HXPERF2 chrome", bounds, fogEnabled: false, gridShape: "hexRows" } });
    await ops.send({ t: "scene.update", sceneId, patch: { blockMovement: false, defaultView: { x: 12, y: 12, zoom: 40 } } });
    const raised: Record<number, string[]> = { 5: [], 10: [], 15: [] };
    for (let y = 0; y < bounds.h; y++) for (let x = 0; x < bounds.w; x++) if (hexInScene({ shape: "hex", orient: "rows" }, bounds, { col: x, row: y })) raised[[5, 10, 15][(x + 2 * y) % 3]!]!.push(`${x},${y}`);
    for (const [height, cells] of Object.entries(raised)) await ops.send({ t: "build.height", sceneId, cells, height: Number(height) });
    await ops.send({ t: "pin.put", pin: { id: pinId, sceneId, x: 6.5, y: 12.5, color: "#f7df00", label: "Edge pin", visibility: "all" } });
    const dmState = await dmContext.storageState();
    const touch = await browser.newContext({ storageState: dmState, viewport: { width: 1280, height: 800 }, hasTouch: true });
    await touch.addInitScript(HOOK_FLAG);
    const page = await touch.newPage();
    consoles.keys.attach(page);
    const hook = <T,>(fn: string, arg?: unknown) => page.evaluate(([f, a]) => (globalThis as unknown as { __rvttIsoHook: Record<string, (a?: unknown) => unknown> }).__rvttIsoHook[f]!(a) as T, [fn, arg] as const);
    const frames = (n: number) =>
      page.evaluate(
        (k) =>
          new Promise<void>((r) => {
            const raf = (globalThis as unknown as { requestAnimationFrame(f: () => void): number }).requestAnimationFrame;
            let i = 0;
            const f = () => (++i >= k ? r() : void raf(f));
            raf(f);
          }),
        n,
      );
    const open = async (scale: number) => {
      await page.goto(dm.url());
      await page.evaluate((v) => localStorage.setItem("rvtt.uiScale", String(v)), scale);
      await reopenRoom(page);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      // Panels hidden by the open before come back through the tool bar's Panels button.
      const panels = page.getByRole("button", { name: "Panels", exact: true });
      if (!(await page.getByRole("tablist", { name: "Panels" }).isVisible()) && (await panels.isVisible())) await panels.click();
      await openSideTab(page, "Scenes");
      await pressScene(page.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^HXPERF2 chrome/ }).first());
      const hide = page.getByRole("button", { name: "Hide panels" });
      if (await hide.isVisible()) await hide.click();
      await isoOn(page, 0);
      await frames(6);
    };
    /** A pan by Space with the left button: `moves` moves of (dx, dy) px, each sampled after two frames. */
    const spacePan = async <T,>(from: { x: number; y: number }, moves: number, dx: number, dy: number, sample: () => Promise<T>): Promise<T[]> => {
      const out: T[] = [];
      await page.keyboard.down("Space");
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let i = 1; i <= moves; i++) {
        await page.mouse.move(from.x + i * dx, from.y + i * dy);
        await frames(2);
        out.push(await sample());
      }
      await page.mouse.up();
      await page.keyboard.up("Space");
      return out;
    };
    type Counts = { pillCommits: number; boardCommits: number };

    // The hidden tree: a pan in Isometric renders the pills' board view, so the count is live. Back in Top-down the same pan renders none of it (review HXPERF2B-ASTRA-01).
    await open(1);
    const board = await isoCamera(page);
    const from = { x: board.left + 500, y: board.top + 420 };
    const a = (await hook<Counts>("kept"))!;
    await spacePan(from, 8, 9, 4, async () => null);
    const b = (await hook<Counts>("kept"))!;
    assert.ok(b.pillCommits > a.pillCommits, `a pan in Isometric rendered the pills' board view ${b.pillCommits - a.pillCommits} times`);
    await hook("pick", "topDown");
    await untilShown(page, "top-down");
    await frames(10);
    const c = (await hook<Counts>("kept"))!;
    await spacePan(from, 8, 9, 4, async () => null);
    await frames(4);
    const d = (await hook<Counts>("kept"))!;
    assert.equal(d.pillCommits - c.pillCommits, 0, "a Top-down pan rendered the hidden isometric tree's pills");

    // The pin's label at the screen's edge (design 5.8): while its pin is still on the screen but a label centered on it would cross the edge, the label slides and stays on the screen. Past that it follows its pin off, its pointer kept on it (measure/pillPlace.ts slideAlong).
    await isoOn(page, 0);
    await frames(6);
    const pinAt = async () => {
      const label = await page.evaluate(() => {
        type Node = { text?(): string; getClientRect(): { x: number; y: number; width: number; height: number }; getStage(): { container(): { getBoundingClientRect(): { left: number; top: number } } } | null; isVisible(): boolean };
        const konva = (globalThis as unknown as { Konva: { stages: { width(): number; visible(): boolean; find(s: string): Node[] }[] } }).Konva;
        for (const st of konva.stages.filter((s) => s.width() > 0 && s.visible())) {
          const t = st.find("Text").find((n) => n.text?.() === "Edge pin" && n.isVisible());
          if (!t) continue;
          const r = t.getClientRect();
          const box = t.getStage()!.container().getBoundingClientRect();
          return { x: r.x + box.left, w: r.width };
        }
        return null;
      });
      // The pin's hex stands 5 ft up, a cell.
      const tip = await isoPoint(page, { x: 6.5, y: 12.5 }, 1);
      return { label, tip };
    };
    // Back from Top-down, the pills mount again once the isometric tree shows.
    await waitFor("the pin's label shows", async () => ((await pinAt()).label ? true : null));
    const startPin = await pinAt();
    const left = (await isoCamera(page)).left;
    const samples = await spacePan({ x: board.left + 900, y: board.top + 400 }, 90, -8, 0, pinAt);
    // Its pointer keeps a corner (6 px) inside the body, which keeps 4 px inside the screen: the label can stay whole while its pin stands 10 px in.
    const edge = samples.filter((p) => p.label && p.tip.x >= left + 10 && p.tip.x - p.label.w / 2 < left);
    assert.ok(edge.length >= 2, `the pin stood by the screen's left edge in ${edge.length} moves, from ${startPin.tip.x.toFixed(0)} to ${samples.at(-1)!.tip.x.toFixed(0)}`);
    for (const p of edge) assert.ok(p.label!.x >= left - 1, `the label lies at ${p.label!.x.toFixed(1)}, past the screen's left edge at ${left}, with its pin on the screen at ${p.tip.x.toFixed(1)}`);

    // The readout through a pinch, at each interface size: it stands on its cell under the camera the canvas last drew.
    for (const scale of [1, 1.3]) {
      await open(scale);
      const at = await isoCamera(page);
      const cdp = await touch.newCDPSession(page);
      const mid = { x: at.left + 640, y: at.top + 380 };
      /*
       * The readout's cell, known: a 15 ft hex, whose top no neighbor hides,
       * the one whose top's middle lies nearest a point about 90 px up and
       * left of the pinch's middle. A fixed-center pinch moves the camera's
       * translation linearly in the scale, so a readout frozen in place
       * would fit any line fitted from its own samples. Its expected place
       * comes from the cell, its height and the drawn camera instead, and
       * only the pill's offset from its anchor is read, at the first sample
       * (review HXPERF2B-ASTRA-05).
       */
      const grid: HexGrid = { shape: "hex", orient: "rows" };
      const view = isometric(0);
      const lift = 3;
      const topOf = (cell: Hex) => toView(view, hexCenter(grid, cell), lift);
      const cam0 = (await hook<{ x: number; y: number; scale: number } | null>("drawn"))!;
      const target = { x: mid.x - 70, y: mid.y - 60 };
      let cell: Hex | null = null;
      let best = Infinity;
      for (let row = 0; row < bounds.h; row++) {
        for (let col = 0; col < bounds.w; col++) {
          if ((col + 2 * row) % 3 !== 2 || !hexInScene(grid, bounds, { col, row })) continue;
          const v = topOf({ col, row });
          const d = Math.hypot(at.left + cam0.x + cam0.scale * v.x - target.x, at.top + cam0.y + cam0.scale * v.y - target.y);
          if (d < best) [best, cell] = [d, { col, row }];
        }
      }
      assert.ok(cell && best < 40, `a 15 ft hex's top lies near the point picked: ${best.toFixed(1)} px`);
      const top = topOf(cell);
      const anchorAt = (cam: { x: number; y: number; scale: number }) => ({ x: at.left + cam.x + cam.scale * top.x, y: at.top + cam.y + cam.scale * top.y });
      const tapAt = anchorAt(cam0);
      assert.ok(Math.hypot(tapAt.x - mid.x, tapAt.y - mid.y) > 60, "the cell lies well off the pinch's middle, so the pinch moves it");
      await page.touchscreen.tap(tapAt.x, tapAt.y);
      await page.locator("[data-rvtt-height-pill]").first().waitFor();
      assert.match((await page.locator("[data-rvtt-height-pill]").first().textContent()) ?? "", /15 ft/, `the readout reads the tapped hex ${cell.col},${cell.row}`);
      const read = () =>
        page.evaluate(() => {
          const h = (globalThis as unknown as { __rvttIsoHook: { drawn(): { x: number; y: number; scale: number } | null } }).__rvttIsoHook;
          const doc = (globalThis as unknown as { document: { querySelector(s: string): { getBoundingClientRect(): { x: number; y: number; width: number; height: number } } | null } }).document;
          const r = doc.querySelector("[data-rvtt-height-pill]")?.getBoundingClientRect();
          return { drawn: h.drawn(), pill: r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null };
        });
      const points = (spread: number) => [
        { x: mid.x - spread, y: mid.y, id: 0 },
        { x: mid.x + spread, y: mid.y, id: 1 },
      ];
      const got = [await read()];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(60) });
      await frames(2);
      for (let i = 1; i <= 10; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(60 + i * 6) });
        await frames(2);
        got.push(await read());
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await frames(4);
      got.push(await read());
      await cdp.detach();
      const ok = got.filter((g): g is { drawn: { x: number; y: number; scale: number }; pill: { x: number; y: number; w: number; h: number } } => !!g.drawn && !!g.pill);
      assert.equal(ok.length, got.length, "the readout and the drawn camera read at every sample");
      const s0 = ok[0]!.drawn.scale;
      const s1 = ok.at(-1)!.drawn.scale;
      assert.ok(s1 > s0 * 1.2, `the pinch zoomed from ${s0} to ${s1}`);
      const first = ok[0]!;
      const anchor0 = anchorAt(first.drawn);
      // The pill hangs on its anchor: the anchor lies across its body and within its pointer's reach of it.
      assert.ok(anchor0.x >= first.pill.x && anchor0.x <= first.pill.x + first.pill.w && anchor0.y >= first.pill.y - 12 && anchor0.y <= first.pill.y + first.pill.h + 12, `the readout hangs on its cell: anchor ${JSON.stringify(anchor0)}, pill ${JSON.stringify(first.pill)}`);
      let worst = 0;
      let travel = 0;
      for (const g of ok) {
        const anchor = anchorAt(g.drawn);
        travel = Math.max(travel, Math.hypot(anchor.x - anchor0.x, anchor.y - anchor0.y));
        worst = Math.max(worst, Math.abs(g.pill.x - anchor.x - (first.pill.x - anchor0.x)), Math.abs(g.pill.y - anchor.y - (first.pill.y - anchor0.y)));
      }
      assert.ok(travel > 10, `the pinch moved the cell ${travel.toFixed(1)} px on the screen`);
      assert.ok(worst <= 1, `at ${scale * 100}%, the readout strayed ${worst.toFixed(2)} px from its cell through the pinch`);
      await page.keyboard.press("Escape");
    }
    await page.evaluate(() => localStorage.removeItem("rvtt.uiScale"));
    await touch.close();
  });

  test("SO-ISO. a token placed between squares stands where it is drawn in Isometric, its dashed outline lies on the ground under the box the rules count it in, and an Alt-drag of a standee places it", async () => {
    const sceneId = uuidv7();
    const marker = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "Snap off", bounds: { w: 16, h: 14 }, fogEnabled: false } });
    await ops.send({ t: "scene.update", sceneId, patch: { defaultView: { x: 8, y: 7, zoom: 40 } } });
    const actor = { hp: { cur: 9, max: 9, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    await ops.send({ t: "token.create", token: { id: marker, sceneId, kind: "monster", name: "Marker", size: "medium", x: 8, y: 7, disposition: "hostile", visibility: "all", actor: { inline: actor } } });
    await dm.bringToFront();
    await openSideTab(dm, "Scenes");
    await pressScene(dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^Snap off/ }).first());
    await waitFor("the marker on the DM's board", () =>
      dm.evaluate((id) => !!(globalThis as unknown as { Konva: { stages: { width(): number; findOne(s: string): unknown }[] } }).Konva.stages.find((s) => s.width() > 0 && s.findOne(`#${id}`)) || null, marker),
    );
    await isoOn(dm, 0);
    const home = await standeeAt(dm, marker);
    // Placed 3/8 square east and 1/8 south of its box: the standee moves by what the ground's projection moves that point.
    const ground = await isoPoint(dm, { x: 8.5, y: 7.5 }, 0);
    const moved = await isoPoint(dm, { x: 8.5 + 3 / 8, y: 7.5 + 1 / 8 }, 0);
    await ops.send({ t: "token.update", tokenId: marker, patch: { drawnAt: { x: 8 + 3 / 8, y: 7 + 1 / 8 } } });
    const now = await waitFor("the standee drawn off its box", async () => {
      const at = await standeeAt(dm, marker);
      return Math.abs(at.x - home.x) > 1 || Math.abs(at.y - home.y) > 1 ? at : null;
    });
    await waitFor("the standee still", async () => {
      const a = await standeeAt(dm, marker);
      await dm.waitForTimeout(150);
      const b = await standeeAt(dm, marker);
      return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 ? true : null;
    });
    const settled = await standeeAt(dm, marker);
    assert.ok(Math.abs(settled.x - home.x - (moved.x - ground.x)) <= 1.5 && Math.abs(settled.y - home.y - (moved.y - ground.y)) <= 1.5, `the standee moved ${JSON.stringify({ x: settled.x - home.x, y: settled.y - home.y })} for ${JSON.stringify({ x: moved.x - ground.x, y: moved.y - ground.y })}`);
    assert.ok(now);
    // Selected, its box shows as a dashed outline on the ground: its middle is the middle of the box the rules count it in.
    await dm.mouse.click(settled.x, settled.y);
    await dm.getByRole("dialog", { name: "Marker actions, placed between squares", exact: true }).waitFor();
    const outline = await waitFor("the outline on the ground", () =>
      dm.evaluate(() => {
        type N = { find(s: string): N[]; isVisible(): boolean; getClientRect(o?: { skipStroke?: boolean }): { x: number; y: number; width: number; height: number } };
        const konva = (globalThis as unknown as { Konva: { stages: (N & { width(): number; listening(): boolean; container(): { getBoundingClientRect(): { left: number; top: number } } })[] } }).Konva;
        for (const stage of konva.stages) {
          if (stage.width() <= 0 || !stage.listening()) continue;
          const found = stage.find(".rulesOutline").filter((n) => n.isVisible());
          if (found.length === 0) continue;
          const box = stage.container().getBoundingClientRect();
          const r = found[0]!.getClientRect({ skipStroke: true });
          return { x: box.left + r.x + r.width / 2, y: box.top + r.y + r.height / 2 };
        }
        return null;
      }),
    );
    const boxMiddle = await isoPoint(dm, { x: 8.5, y: 7.5 }, 0);
    assert.ok(Math.abs(outline.x - boxMiddle.x) <= 2 && Math.abs(outline.y - boxMiddle.y) <= 2, `the outline's middle ${JSON.stringify(outline)} against the rules box's ${JSON.stringify(boxMiddle)}`);
    await shots.take(dm, "so-iso-placed-outline");
    await dm.getByRole("dialog", { name: /actions/ }).getByRole("button", { name: "Close", exact: true }).click();
    // An Alt-drag of the standee two squares along the ground places it: its box is a square under the release, and the nudge is whole eighths.
    const from = await standeeAt(dm, marker);
    // The pointer moves as the ring's middle does on the ground: from the drawn middle (8 3/8 + 1/2, 7 1/8 + 1/2) to a quarter off the middle of the box at (11, 7), up and to the right.
    const startMid = await isoPoint(dm, { x: 8 + 3 / 8 + 0.5, y: 7 + 1 / 8 + 0.5 }, 0);
    const endMid = await isoPoint(dm, { x: 11.75, y: 7.25 }, 0);
    const aim = { x: from.x + endMid.x - startMid.x, y: from.y + endMid.y - startMid.y };
    await dm.keyboard.down("Alt");
    try {
      await dm.mouse.move(from.x, from.y);
      await dm.mouse.down();
      await dm.mouse.move(from.x + (aim.x - from.x) * 0.1, from.y + (aim.y - from.y) * 0.1, { steps: 3 });
      await dm.mouse.move(aim.x, aim.y, { steps: 12 });
      await dm.mouse.up();
    } finally {
      await dm.keyboard.up("Alt");
    }
    const placed = await waitFor("the marker placed by the Alt-drag", () => {
      const t = dmSocket.state?.tokens[marker];
      return t && t.nudge && t.x !== 8 ? t : null;
    });
    assert.equal(Number.isInteger(placed.x) && Number.isInteger(placed.y), true, "a square's spot");
    assert.ok(Math.abs(placed.nudge!.x) <= 3 && Math.abs(placed.nudge!.y) <= 3, "within 3/8");
    assert.deepEqual([placed.x, placed.y, placed.nudge], [11, 7, { x: 2, y: -2 }], "the box under the release, drawn a quarter square off");
  });

  test("ISOD-1. stairs climb in steps in Isometric: a raised run and a sunk run as the generator lays them carry their spans, a tread's top and its riser show apart, a creature stands on its tread, and below 24 px a cell they lie plain again", async () => {
    await ops.endFight();
    const sceneId = uuidv7();
    const climber = uuidv7();
    const cells = (x0: number, y0: number, x1: number, y1: number) => {
      const out: string[] = [];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push(`${x},${y}`);
      return out;
    };
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "ISOD steps", bounds: { w: 20, h: 16 }, fogEnabled: false } });
    await ops.send({ t: "scene.update", sceneId, patch: { blockMovement: false, defaultView: { x: 8.5, y: 8, zoom: 48 } } });
    await ops.send({ t: "build.paint", sceneId, terrain: "stone", cells: cells(0, 0, 20, 16) });
    // A 10 ft platform reached from the south by stairs at 0 and 5 ft, and a room sunk 10 ft reached from the east by stairs at -5 and 0 ft, as the generator lays runs.
    await ops.send({ t: "build.height", sceneId, cells: cells(8, 2, 12, 6), height: 10 });
    await ops.send({ t: "build.height", sceneId, cells: ["9,6"], height: 5 });
    await ops.send({ t: "build.stairs", sceneId, cells: ["9,7", "9,6"], up: "n" });
    await ops.send({ t: "build.height", sceneId, cells: cells(2, 10, 6, 14), height: -10 });
    await ops.send({ t: "build.height", sceneId, cells: ["6,11"], height: -5 });
    await ops.send({ t: "build.stairs", sceneId, cells: ["6,11", "7,11"], up: "e" });
    // Its board, not the last scene's while this one still loads: a turn set before then goes to the last scene, and this one opens at the turn it last had.
    const openSteps = async () => {
      await openSideTab(dm, "Scenes");
      const row = dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^ISOD steps/ }).first();
      await pressScene(row);
      await waitFor("ISOD: the steps scene shown", async () => ((await row.textContent())?.includes("you are here") ? true : null));
    };
    await dm.bringToFront();
    await openSteps();
    await isoOn(dm, 0);
    // The layout's stepping stairs, by the test hook (relief/isoTest.ts), each span in cells of height.
    const steps = await layoutWhen(dm, "ISOD: the runs step", (l) => l.steps.length === 4);
    assert.deepEqual(steps.steps, [
      { x: 9, y: 6, d: "n", lo: 1, hi: 2 },
      { x: 9, y: 7, d: "n", lo: 0, hi: 1 },
      { x: 6, y: 11, d: "e", lo: -2, hi: -1 },
      { x: 7, y: 11, d: "e", lo: -1, hi: 0 },
    ]);
    await dm.waitForTimeout(600);
    // At turn 0 the raised run climbs away: the upper stair's middle tread at 7 ft, and the riser above it from 7 to 8 ft, face the viewer.
    const tread = await pixelAt(dm, await isoPoint(dm, { x: 9.5, y: 6.5 }, 1.4));
    const riser = await pixelAt(dm, await isoPoint(dm, { x: 9.5, y: 6.4 }, 1.5));
    const shade = (c: number[]) => (c[0]! + c[1]! + c[2]!) / 3;
    assert.ok(Math.abs(shade(tread) - shade(riser)) > 6, `ISOD: a tread's top ${tread.map(Math.round)} and its riser ${riser.map(Math.round)} show apart`);
    await shots.take(dm, "isod-1-runs-turn0");
    // A creature on the sunk run's 0 ft stair stands on its middle tread, at -3 ft, below its stored 0.
    await ops.send(tokenOp(climber, { sceneId, kind: "monster", name: "Climber", x: 7, y: 11, elevation: 0, disposition: "hostile" }));
    const ring = await waitFor("ISOD: the climber's ring", async () => (await ringMiddles(dm, climber)).own);
    const onTread = await isoPoint(dm, { x: 7.5, y: 11.5 }, -0.6);
    assert.ok(Math.abs(ring.x - onTread.x) <= 2 && Math.abs(ring.y - onTread.y) <= 2, `ISOD: its ring ${JSON.stringify(ring)} on the tread at ${JSON.stringify(onTread)}`);
    await isoOn(dm, 2);
    await layoutWhen(dm, "ISOD: the runs step at turn 2", (l) => l.steps.length === 4);
    await dm.waitForTimeout(400);
    await shots.take(dm, "isod-1-runs-turn2");
    // Below 24 px a cell the detail goes: the stairs are plain columns and pits again, and the climber stands on its stored 0 ft.
    await ops.send({ t: "scene.update", sceneId, patch: { defaultView: { x: 8.5, y: 8, zoom: 20 } } });
    await reopenRoom(dm);
    // A reload opens the players' scene again, so the scene opens anew at its starting view, at turn 2 as it was left.
    await openSteps();
    await isoOn(dm, 0);
    await layoutWhen(dm, "ISOD: no steps at 20 px", (l) => l.steps.length === 0 && l.order.some((e) => e.kind === "standee" && e.id === climber));
    const flatRing = await waitFor("ISOD: the climber's ring at 20 px", async () => (await ringMiddles(dm, climber)).own);
    const onStored = await isoPoint(dm, { x: 7.5, y: 11.5 }, 0);
    assert.ok(Math.abs(flatRing.x - onStored.x) <= 2 && Math.abs(flatRing.y - onStored.y) <= 2, `ISOD: its ring ${JSON.stringify(flatRing)} at its stored ground ${JSON.stringify(onStored)}`);
    await ops.send({ t: "token.delete", tokenId: climber });
  });

  test("ISOD-2. doors stand in frames, and an open door's leaf stands upright on its hinge: wood above the hinge, no flat leaf or arc on the ground under it, a tap on the leaf opens the door's pill over the frame, and its Close closes the door", async () => {
    await ops.endFight();
    const sceneId = uuidv7();
    const cells: string[] = [];
    for (let y = 0; y < 10; y++) for (let x = 0; x < 12; x++) cells.push(`${x},${y}`);
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "ISOD doors", bounds: { w: 12, h: 10 }, fogEnabled: false } });
    await ops.send({ t: "scene.update", sceneId, patch: { defaultView: { x: 5.5, y: 4.5, zoom: 48 } } });
    await ops.send({ t: "build.paint", sceneId, terrain: "stone", cells });
    // A wall along y = 4 with a door at x 5 and a window at x 7. Floor lies on both sides, so the open leaf swings south, its hinge at 5.15, 4.
    const closedDoor = { kind: "door", state: "closed", secret: false, discovered: false } as const;
    const edges = [2, 3, 4, 5, 6, 7, 8, 9].map((x) => ({ key: `${x},4,n`, feature: x === 5 ? closedDoor : x === 7 ? { kind: "window" as const } : { kind: "wall" as const } }));
    await ops.send({ t: "build.edge", sceneId, edges });
    const doorState = () => (Object.values(dmSocket.state?.buildChunks ?? {}).find((c) => c?.sceneId === sceneId)?.edges["5,4,n"] as { state?: string } | undefined)?.state;
    await dm.bringToFront();
    await openSideTab(dm, "Scenes");
    const row = dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^ISOD doors/ }).first();
    await pressScene(row);
    // Its board, not the last scene's while this one still loads.
    await waitFor("ISOD: the doors scene shown", async () => ((await row.textContent())?.includes("you are here") ? true : null));
    await isoOn(dm, 0);
    await layoutWhen(dm, "ISOD: no leaf while the door is closed", (l) => l.leaves.length === 0);
    await dm.waitForTimeout(600);
    const shade = (c: number[]) => (c[0]! + c[1]! + c[2]!) / 3;
    const warmth = (c: number[]) => c[0]! - c[2]!;
    // Above the hinge, on the leaf once it stands.
    const onLeaf = await isoPoint(dm, { x: 5.19, y: 4.35 }, 0.3);
    // Points along Top-down's arc on the ground, each clear on screen of where the leaf and the posts stand, so a change there is the arc's alone.
    type Pt = { x: number; y: number };
    // A box's outline on screen, the hull of its eight corners, so a point beside a slanted slab is not counted as under it.
    const hullOf = async (x0: number, y0: number, x1: number, y1: number, z: number): Promise<Pt[]> => {
      const pts = await Promise.all([x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [0, z].map((h) => isoPoint(dm, { x, y }, h)))));
      pts.sort((a, b) => a.x - b.x || a.y - b.y);
      const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
      const half = (list: Pt[]) => {
        const out: Pt[] = [];
        for (const p of list) {
          while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
          out.push(p);
        }
        return out.slice(0, -1);
      };
      return [...half(pts), ...half([...pts].reverse())];
    };
    const near = (p: Pt, hull: Pt[]) => {
      let inside = true;
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i]!;
        const b = hull[(i + 1) % hull.length]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        // Signed distance from the edge, positive inside for a hull wound this way.
        const d = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
        if (d < -4) inside = false;
      }
      return inside;
    };
    const standing = [await hullOf(5.15, 4, 5.23, 4.7, 0.5), await hullOf(4.9, 3.9, 5.15, 4.1, 0.5), await hullOf(5.85, 3.9, 6.1, 4.1, 0.5)];
    const arc: Pt[] = [];
    for (let deg = 4; deg <= 86; deg += 3) {
      const p = await isoPoint(dm, { x: 5.15 + 0.7 * Math.cos((deg * Math.PI) / 180), y: 4 + 0.7 * Math.sin((deg * Math.PI) / 180) }, 0);
      if (!standing.some((h) => near(p, h))) arc.push(p);
    }
    assert.ok(arc.length >= 6, `ISOD: ${arc.length} points along the arc clear of the frame and leaf`);
    const arcPixels = async () => Promise.all(arc.map(async (p) => (await sharp(await dm.screenshot({ clip: { x: p.x - 3, y: p.y - 3, width: 7, height: 7 } })).removeAlpha().raw().toBuffer())));
    const changed = (a: Buffer[], b: Buffer[]) => {
      let n = 0;
      a.forEach((buf, k) => {
        for (let i = 0; i + 2 < buf.length; i += 3) if (Math.max(...[0, 1, 2].map((c) => Math.abs(buf[i + c]! - b[k]![i + c]!))) > 24) n++;
      });
      return n;
    };
    const closedLeaf = await pixelAt(dm, onLeaf);
    const closedArc = await arcPixels();
    await shots.take(dm, "isod-2-door-closed-turn0");

    await ops.send({ t: "door.set", sceneId, door: { edge: "5,4,n" }, state: "open" });
    const open = await layoutWhen(dm, "ISOD: the open door's leaf stands", (l) => l.leaves.length === 1);
    const leaf = open.leaves[0]!;
    assert.deepEqual([leaf.door, leaf.ax, leaf.ay, leaf.bx, Math.round(leaf.by * 1e6) / 1e6, leaf.base], ["e5,4n", 5.15, 4, 5.15, 4.7, 0]);
    await dm.waitForTimeout(600);
    const openLeaf = await pixelAt(dm, onLeaf);
    assert.ok(warmth(openLeaf) > warmth(closedLeaf) + 15, `ISOD: wood above the hinge ${openLeaf.map(Math.round)}, the floor there before ${closedLeaf.map(Math.round)}`);
    const arcChanged = changed(await arcPixels(), closedArc);
    assert.ok(arcChanged <= 2, `ISOD: no flat arc beside the standing leaf: ${arcChanged} pixels along it changed`);
    await shots.take(dm, "isod-2-door-open-turn0");

    // A tap on the leaf opens the door's pill, hung over the frame's top, the door left as it was.
    await dm.mouse.click(onLeaf.x, onLeaf.y);
    const pill = dm.getByRole("group", { name: "Open door" });
    await pill.waitFor();
    assert.equal(doorState(), "open", "ISOD: the tap only opened the pill");
    const box = (await pill.boundingBox())!;
    const top = await isoPoint(dm, { x: 5.5, y: 4 }, 0.5);
    const line = await isoPoint(dm, { x: 5.5, y: 4 }, 0);
    assert.ok(Math.abs(box.x + box.width / 2 - top.x) <= 2, `ISOD: the pill ${JSON.stringify(box)} over the frame at ${JSON.stringify(top)}`);
    // Its card stands 14 px and its shadow's reach above the anchor, so hung over the line instead its foot would reach the frame's top.
    assert.ok(box.y + box.height <= top.y - 10 && box.y + box.height >= top.y - 30, `ISOD: the pill's foot ${box.y + box.height} just above the frame's top ${top.y}, not its line ${line.y}`);
    assert.deepEqual(alignmentLines(await measureAlignment(pill), "ISOD: the open door's pill"), []);
    await shots.take(dm, "isod-2-door-open-pill");
    await pill.getByRole("button", { name: "Close" }).click();
    await waitFor("ISOD: the door closed", () => (doorState() === "closed" ? true : null));
    await layoutWhen(dm, "ISOD: the leaf gone once the door is closed", (l) => l.leaves.length === 0);
    await isoOn(dm, 2);
    await dm.waitForTimeout(400);
    await shots.take(dm, "isod-2-door-closed-turn2");
  });

  test("ISOD-3. a long wall's slabs and a long raised side show no line where one square meets the next, a side keeps its line where its foot changes, and below 24 px a cell the wall's planes show theirs again", async () => {
    await ops.endFight();
    const sceneId = uuidv7();
    const cells = (x0: number, y0: number, x1: number, y1: number) => {
      const out: string[] = [];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push(`${x},${y}`);
      return out;
    };
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "ISOD walls", bounds: { w: 12, h: 10 }, fogEnabled: false } });
    await ops.send({ t: "scene.update", sceneId, patch: { defaultView: { x: 5.5, y: 5.5, zoom: 48 } } });
    await ops.send({ t: "build.paint", sceneId, terrain: "stone", cells: cells(0, 0, 12, 10) });
    // A wall along y = 3 from x 2 to 10, a 10 ft row of squares along y = 6, and a 5 ft step before its east half, so the row's south side's foot changes at x 6.
    await ops.send({ t: "build.edge", sceneId, edges: [2, 3, 4, 5, 6, 7, 8, 9].map((x) => ({ key: `${x},3,n`, feature: { kind: "wall" as const } })) });
    await ops.send({ t: "build.height", sceneId, cells: cells(2, 6, 9, 7), height: 10 });
    await ops.send({ t: "build.height", sceneId, cells: cells(6, 7, 9, 8), height: 5 });
    const open = async () => {
      await dm.bringToFront();
      await openSideTab(dm, "Scenes");
      const row = dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^ISOD walls/ }).first();
      await pressScene(row);
      await waitFor("ISOD: the walls scene shown", async () => ((await row.textContent())?.includes("you are here") ? true : null));
      await isoOn(dm, 0);
      // The layout lists standees and bands only, and this scene has none: the board settles.
      await dm.waitForTimeout(1200);
    };
    /**
     * How much darker the screen's columns at a face's upright through the
     * ground point `p` are than the columns a few pixels either side, each
     * column's shade averaged up the face from `z0` to `z1`: a stroked line
     * there makes a dip, and the texture's stones average out.
     */
    const dip = async (p: { x: number; y: number }, z0: number, z1: number) => {
      const top = await isoPoint(dm, p, z1);
      const foot = await isoPoint(dm, p, z0);
      const png = await dm.screenshot({ clip: { x: Math.round(top.x) - 6, y: Math.ceil(top.y), width: 13, height: Math.max(3, Math.floor(foot.y) - Math.ceil(top.y)) } });
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const cols: number[] = [];
      for (let c = 0; c < info.width; c++) {
        let sum = 0;
        for (let r = 0; r < info.height; r++) for (let k = 0; k < 3; k++) sum += data[(r * info.width + c) * 3 + k]!;
        cols.push(sum / (3 * info.height));
      }
      const k = info.width / 13;
      const mid = Math.floor(info.width / 2);
      const center = Math.min(...cols.slice(Math.floor(mid - 1.5 * k), Math.ceil(mid + 1.5 * k) + 1));
      const outer = [...cols.slice(0, Math.round(3 * k)), ...cols.slice(info.width - Math.round(3 * k))];
      return outer.reduce((a, b) => a + b, 0) / outer.length - center;
    };
    await open();
    // The wall's south side faces the viewer at turn 0, its slab's face 0.07 of a cell south of its line.
    const wallJoint = await dip({ x: 5, y: 3.07 }, 0.1, 0.4);
    const sideJoint = await dip({ x: 4, y: 7 }, 1.2, 1.8);
    const footChange = await dip({ x: 6, y: 7 }, 1.2, 1.8);
    const dips = `wall joint ${wallJoint.toFixed(1)}, side joint ${sideJoint.toFixed(1)}, foot change ${footChange.toFixed(1)}`;
    assert.ok(footChange >= 12, `ISOD: the side keeps its line where its foot changes: ${dips}`);
    assert.ok(sideJoint <= footChange / 3, `ISOD: no line between two squares of the raised side: ${dips}`);
    assert.ok(wallJoint <= footChange / 3, `ISOD: no line between two slabs of the wall: ${dips}`);
    await shots.take(dm, "isod-3-walls-turn0");
    await isoOn(dm, 2);
    await dm.waitForTimeout(400);
    await shots.take(dm, "isod-3-walls-turn2");
    // Below 24 px a cell the wall stands as planes, each piece outlined: the check sees that line.
    await ops.send({ t: "scene.update", sceneId, patch: { defaultView: { x: 5.5, y: 5.5, zoom: 20 } } });
    await reopenRoom(dm);
    await open();
    const planeJoint = await dip({ x: 5, y: 3 }, 0.1, 0.4);
    assert.ok(planeJoint >= 12, `ISOD: below 24 px the wall's planes keep their line: ${planeJoint.toFixed(1)} (${dips})`);
  });

  test("DG2M-ISO. a generated secret door stands on Pat's board as the automatic wall it reads as, level with the room's walls, then from the higher ground once the DM raises its room, not at all with only the raised side held, and on the DM's as the hidden door it is, which stands as a wall until found", async () => {
    await ops.endFight();
    const d = SECRETS_DUNGEON;
    const sceneId = uuidv7();
    const door = d.ops.flatMap((op) => (op.t === "build.edge" ? op.edges : [])).find((e) => e.feature?.kind === "door" && e.feature.secret)!.key;
    const [dx, dy, side] = door.split(",") as [string, string, "n" | "w"];
    const [x, y] = [Number(dx), Number(dy)];
    const squares = side === "w" ? [`${x - 1},${y}`, `${x},${y}`] : [`${x},${y - 1}`, `${x},${y}`];
    const at = (key: string) => key.split(",").map(Number) as [number, number];
    const inRoom = (key: string, r: { x: number; y: number; w: number; h: number }) => at(key)[0] >= r.x && at(key)[0] < r.x + r.w && at(key)[1] >= r.y && at(key)[1] < r.y + r.h;
    const room = d.rooms.find((r) => squares.some((k) => inRoom(k, r)))!;
    const inside = squares.find((k) => inRoom(k, room))!;
    const outside = squares.find((k) => k !== inside)!;
    // The generated map alone, on a scene of its own: its build ops under the scene's id.
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "DG2M secret door", bounds: { w: 50, h: 50 }, fogEnabled: true } });
    for (const op of d.ops) if (op.t === "build.paint" || op.t === "build.edge" || op.t === "build.height" || op.t === "build.stairs") await ops.send({ ...op, sceneId } as Op);
    await ops.send({ t: "scene.update", sceneId, patch: { suggestedView: "isometric", defaultView: { x: x + 0.5, y: y + 0.5, zoom: 48 } } });
    await ops.send({ t: "fog.live", sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: x - 3, y: y - 3, w: 7, h: 7 } }] });
    await ops.send({ t: "room.setPlayerScene", sceneId });
    await waitFor("DG2M: Pat on the dungeon", () => (patSocket.state?.meta.playerSceneId === sceneId ? true : null));
    await waitFor("DG2M: Pat's board in Isometric", async () => ((await shownView(pat)).startsWith("isometric") ? true : null));
    await isoOn(pat, 0);
    // Pat's copy holds the door as an automatic wall bit, never as a door or a drawn wall.
    const chunk = () => Object.values(patSocket.state?.buildChunks ?? {}).find((c) => c?.sceneId === sceneId && c.cx === Math.floor(x / 16) && c.cy === Math.floor(y / 16));
    await waitFor("DG2M: Pat holds the door's chunk", () => chunk() ?? null);
    assert.equal(chunk()!.edges[door], undefined, "DG2M: no edge feature reaches Pat for the hidden door");
    const standing = async (what: string, ok: (w: StandingWall[]) => boolean) => {
      let last: StandingWall[] | null = null;
      try {
        return await waitFor(what, async () => ((last = await wallsOn(pat, door)) && ok(last) ? last : null), 15_000);
      } catch (err) {
        throw new Error(`${(err as Error).message}: ${JSON.stringify(last)}`);
      }
    };
    const flat = await standing("DG2M: the door stands as the room's automatic wall", (w) => w.length === 1);
    assert.deepEqual([flat[0]!.kind, flat[0]!.auto, flat[0]!.framed, flat[0]!.base, flat[0]!.rise], ["wall", true, false, 0, 0.5], "DG2M: an automatic wall, half a square tall on flat ground, with no frame");
    await shots.take(pat, "dg2m-iso-1-secret-door-flat");
    // The DM raises the door's room 10 ft: with both squares held, the piece stands on the higher ground as a drawn wall would (D-261107-260).
    const roomCells: string[] = [];
    for (let ry = room.y; ry < room.y + room.h; ry++) for (let rx = room.x; rx < room.x + room.w; rx++) roomCells.push(`${rx},${ry}`);
    await ops.send({ t: "build.height", sceneId, cells: roomCells, height: 10 });
    const raised = await standing("DG2M: the door stands on the raised room's ground", (w) => w.length === 1 && w[0]!.base === 2);
    assert.deepEqual([raised[0]!.auto, raised[0]!.framed, raised[0]!.rise], [true, false, 0.5], "DG2M: half a square above the 10 ft room");
    await shots.take(pat, "dg2m-iso-2-secret-door-raised");
    // With only the raised side held, the room's own side is the wall, as beside rock: nothing stands on the door's line.
    const [ox, oy] = at(outside);
    await ops.send({ t: "fog.live", sceneId, ops: [{ id: uuidv7(), mode: "hide", shape: { kind: "rect", x: ox, y: oy, w: 1, h: 1 } }] });
    await standing("DG2M: nothing stands with the corridor square unheld", (w) => w.length === 0);
    await shots.take(pat, "dg2m-iso-3-secret-door-near-only");
    // The DM's copy holds the door itself, which stands as a wall while hidden, not an automatic one.
    await dm.bringToFront();
    await openSideTab(dm, "Scenes");
    const row = dm.getByRole("tabpanel", { name: "Scenes" }).getByRole("button", { name: /^DG2M secret door/ }).first();
    await pressScene(row);
    await waitFor("DG2M: the DM's board on the dungeon", async () => ((await row.textContent())?.includes("you are here") ? true : null));
    await isoOn(dm, 0);
    let dmWalls: StandingWall[] | null = null;
    await waitFor("DG2M: the DM's hidden door stands as a wall", async () => ((dmWalls = await wallsOn(dm, door)) && dmWalls.length === 1 && !dmWalls[0]!.auto && dmWalls[0]!.base === 2 ? true : null), 15_000).catch((err: Error) => {
      throw new Error(`${err.message}: ${JSON.stringify(dmWalls)}`);
    });
    await shots.take(dm, "dg2m-iso-4-secret-door-dm");
  });

  test("DROPMAP-1. a token dropped far past the map's edge lands inside it, by Pat's finger in Isometric and Top-down, by a mouse on hex columns, and a changed page cannot send it there", async () => {
    const patId = patSocket.you!.memberId;
    const before = patSocket.state!.meta.playerSceneId!;
    const squares = { id: uuidv7(), bounds: { w: 12, h: 8 }, bree: uuidv7() };
    const hexes = { id: uuidv7(), bounds: { w: 14, h: 9 }, grum: uuidv7() };
    const hexGrid: HexGrid = { shape: "hex", orient: "columns" };
    await ops.send({ t: "scene.create", scene: { id: squares.id, name: "The ledge", bounds: squares.bounds, fogEnabled: false } });
    await ops.send({ t: "scene.create", scene: { id: hexes.id, name: "The hex ledge", bounds: hexes.bounds, fogEnabled: false, gridShape: "hexColumns" } });
    const grumAt = placedOnHex(hexGrid, { size: "medium", x: 0, y: 0 }, { col: 6, row: 4 });
    await ops.send(tokenOp(squares.bree, { sceneId: squares.id, kind: "npc", name: "Bree", x: 6, y: 4, ownerIds: [patId], disposition: "ally" }));
    await ops.send(tokenOp(hexes.grum, { sceneId: hexes.id, kind: "npc", name: "Grum", x: grumAt.x, y: grumAt.y, ownerIds: [patId], disposition: "ally" }));
    const topDown = async () => {
      await pat.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick("topDown"));
      await untilShown(pat, "top-down");
    };
    const goTo = async (id: string) => {
      await ops.send({ t: "room.setPlayerScene", sceneId: id });
      await waitFor("Pat on the scene", () => (patSocket.state?.meta.playerSceneId === id ? true : null));
      await pat.waitForTimeout(500);
    };
    // Pat's own copy, which the server answers: the DM's page holds the scene it shows.
    const standsAt = (id: string) => patSocket.state?.tokens[id];
    const settled = (id: string, moved: () => boolean) => waitFor("the move taken", () => (moved() ? standsAt(id) : null));
    const viewport = pat.viewportSize()!;
    const onScreen = (p: { x: number; y: number }) => p.x > 4 && p.y > 4 && p.x < viewport.width - 4 && p.y < viewport.height - 4;
    const cdp = await patContext.newCDPSession(pat);
    let patOps: OpSocket | null = null;
    try {
      // Isometric, by touch: down past the map's near corner, as far as the screen holds.
      await goTo(squares.id);
      await isoOn(pat, 0);
      const from = await isoPoint(pat, { x: 6.5, y: 4.5 }, 0);
      let target: { x: number; y: number } | null = null;
      let y = 12.5;
      for (; y > squares.bounds.h + 0.6 && !target; y -= 1) {
        const p = await isoPoint(pat, { x: 6.5, y }, 0);
        if (onScreen(p)) target = p;
      }
      assert.ok(target, "a point past the map's edge shows on the phone's screen");
      await touchDrag(pat, cdp, from, target, squares.bree);
      const dropped = await settled(squares.bree, () => standsAt(squares.bree)?.y !== 4);
      assert.ok(dropped!.y <= squares.bounds.h - 1 && dropped!.y >= 0 && dropped!.x >= 0 && dropped!.x <= squares.bounds.w - 1, `Isometric touch: Bree lands inside, on ${dropped!.x}, ${dropped!.y}`);
      assert.equal(dropped!.y, squares.bounds.h - 1, "on the edge it was dragged past");
      await shots.take(pat, "dropmap-1-iso-touch");

      // Top-down, by touch: up past the top edge.
      await topDown();
      const bree = await pagePoint(pat, squares.bounds, { x: dropped!.x + 0.5, y: dropped!.y + 0.5 });
      const above = await pagePoint(pat, squares.bounds, { x: dropped!.x + 0.5, y: -2.5 });
      assert.ok(onScreen(above), "a point above the map shows on the phone's screen");
      await touchDrag(pat, cdp, bree, above, squares.bree);
      const up = await settled(squares.bree, () => standsAt(squares.bree)?.y === 0);
      assert.ok(up!.x >= 0 && up!.x <= squares.bounds.w - 1, `Top-down touch: Bree on ${up!.x}, ${up!.y}`);
      await shots.take(pat, "dropmap-1-top-down-touch");

      // A group by mouse keeps its shape against the top edge, and its label reads the 25 ft it lands by, not the 40 ft of the spot under the pointer.
      const fenn = uuidv7();
      const dara = uuidv7();
      await ops.send(tokenOp(fenn, { sceneId: squares.id, kind: "npc", name: "Fenn", x: 3, y: 5, ownerIds: [patId], disposition: "ally" }));
      await ops.send(tokenOp(dara, { sceneId: squares.id, kind: "npc", name: "Dara", x: 5, y: 5, ownerIds: [patId], disposition: "ally" }));
      await waitFor("Fenn and Dara on Pat's page", () => (patSocket.state?.tokens[fenn] && patSocket.state.tokens[dara] ? true : null));
      await pat.waitForTimeout(300);
      const fennAt = await pagePoint(pat, squares.bounds, { x: 3.5, y: 5.5 });
      const daraAt = await pagePoint(pat, squares.bounds, { x: 5.5, y: 5.5 });
      const groupTo = await pagePoint(pat, squares.bounds, { x: 3.5, y: -2.5 });
      await pat.mouse.click(fennAt.x, fennAt.y);
      await pat.keyboard.down("Shift");
      await pat.mouse.click(daraAt.x, daraAt.y);
      await pat.keyboard.up("Shift");
      await pat.mouse.move(fennAt.x, fennAt.y);
      await pat.mouse.down();
      await pat.mouse.move(fennAt.x, (fennAt.y + groupTo.y) / 2, { steps: 6 });
      await pat.mouse.move(groupTo.x, groupTo.y, { steps: 6 });
      try {
        await waitFor("the group's label reading what it lands by", async () => ((await boardTexts(pat)).some((t) => /^25 ft/.test(t)) ? true : null));
      } finally {
        await pat.mouse.up();
      }
      await waitFor("the group on the top row, in its shape", () => {
        const f = standsAt(fenn);
        const d = standsAt(dara);
        return f && d && f.y === 0 && d.y === 0 && f.x === 3 && d.x === 5 ? true : null;
      });
      await shots.take(pat, "dropmap-1-group-mouse");

      // Hex columns, Top-down, by mouse: far above the top row, where row -10 was.
      await goTo(hexes.id);
      await topDown();
      const grum = await pagePoint(pat, hexes.bounds, hexCenter(hexGrid, { col: 6, row: 4 }));
      const top = { x: grum.x, y: 6 };
      await pat.mouse.move(grum.x, grum.y);
      await pat.mouse.down();
      await pat.mouse.move(grum.x, (grum.y + top.y) / 2, { steps: 6 });
      await pat.mouse.move(top.x, top.y, { steps: 6 });
      await pat.mouse.up();
      const grumNow = await settled(hexes.grum, () => standsAt(hexes.grum)?.y !== grumAt.y);
      assert.equal(standsInScene(hexGrid, hexes.bounds, { size: "medium", x: grumNow!.x, y: grumNow!.y }), true, `hex mouse: Grum on ${grumNow!.x}, ${grumNow!.y} stands on the scene`);
      assert.ok(grumNow!.y < 2, "at the top of the scene");
      await shots.take(pat, "dropmap-1-hex-mouse");

      // A changed page: Pat's own socket sends the move the board never would, and the server refuses it.
      const cookie = (await patContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
      patOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
      await assert.rejects(patOps.send({ t: "token.move", tokenId: hexes.grum, x: grumAt.x, y: -10 }), /a move ends inside the map/);
      await goTo(squares.id);
      await assert.rejects(patOps.send({ t: "token.move", tokenId: squares.bree, x: -3, y: 4 }), /a move ends inside the map/);
      await ops.send({ t: "scene.update", sceneId: squares.id, patch: { blockMovement: true } });
      await assert.rejects(patOps.send({ t: "token.move", tokenId: squares.bree, x: 6, y: 40 }), /a move ends inside the map/);
      // A move that ends on the map is taken, with the walls stopping moves or not.
      await patOps.send({ t: "token.move", tokenId: squares.bree, x: 5, y: 3 });
      await waitFor("Bree's move inside the map taken", () => (standsAt(squares.bree)?.x === 5 && standsAt(squares.bree)?.y === 3 ? true : null));
    } finally {
      patOps?.close();
      await cdp.detach();
      await goTo(before);
      await pat.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pick(p: string | null): void } }).__rvttIsoHook.pick("follow"));
    }
  });

  test("UIPOLISH-ISO-1. a 14 x 9 hex map fitted in Top-down is fitted in Isometric too on a 390 x 844 phone at 100% and 130%, and a camera the viewer moved keeps its zoom across the switch", async () => {
    const sceneId = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "UIPOLISH hex fit", bounds: { w: 14, h: 9 }, gridShape: "hexRows" } });
    await ops.send({ t: "room.setPlayerScene", sceneId });
    await waitFor("Pat on the 14 x 9 scene", () => (patSocket.state?.meta.playerSceneId === sceneId ? true : null));
    const state = await patContext.storageState();
    const phone = await browser.newContext({ storageState: state, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const mouse = await browser.newContext({ storageState: state, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    for (const c of [phone, mouse]) await c.addInitScript(HOOK_FLAG);
    type Cam = { x: number; y: number; scale: number };
    const open = async (page: Page, scale: number) => {
      await page.goto(pat.url());
      await page.evaluate((z) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(z)), scale);
      await reopenRoom(page);
      await page.getByRole("button", { name: "Fit the map to the screen" }).waitFor();
      await waitFor("the test hook", () => page.evaluate(() => ("__rvttIsoHook" in globalThis ? true : null)));
      await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick("topDown"));
      await untilShown(page, "top-down");
      await page.getByRole("button", { name: "Fit the map to the screen" }).click();
    };
    const toIso = async (page: Page): Promise<Cam> => {
      await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick("isometric"));
      await untilShown(page, "isometric 0");
      return (await waitFor("the drawn camera", () => page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { drawn(): Cam | null } }).__rvttIsoHook.drawn()))) as Cam;
    };
    try {
      const fitScales: number[] = [];
      for (const scale of [1, 1.3]) {
        const page = await phone.newPage();
        consoles.phone.attach(page);
        await open(page, scale);
        await shots.take(page, `uipolish-iso-fit-before-${scale}`);
        const topDownBefore = await readCamera(page);
        await toIso(page);
        await page.waitForTimeout(300);
        const settled = (await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { drawn(): Cam | null } }).__rvttIsoHook.drawn())) as Cam;
        const box = await mapCanvasBox(page, { visible: true });
        const iso = isometric(0);
        const corners = [[0, 0], [14, 0], [0, 9], [14, 9]].map(([x, y]) => toView(iso, { x: x!, y: y! }));
        const screen = corners.map((c) => ({ x: settled.x + c.x * settled.scale, y: settled.y + c.y * settled.scale }));
        // The fit clears the top bar and the toolbar, so the corners belong in the rect between them, not only in the canvas.
        // A selector that stops matching must fail here, not loosen the check to the canvas.
        const bars = await page.evaluate(() => {
          const doc = (globalThis as unknown as { document: { querySelector(s: string): { getBoundingClientRect(): { top: number; bottom: number } } | null } }).document;
          const top = doc.querySelector("[data-rvtt-topbar]");
          const tools = doc.querySelector('nav[aria-label="Tools"]');
          if (!top || !tools) throw new Error(`the bar rect check found ${top ? "" : "no [data-rvtt-topbar]"}${top || tools ? "" : " and "}${tools ? "" : 'no nav[aria-label="Tools"]'}`);
          return { top: top.getBoundingClientRect().bottom, bottom: tools.getBoundingClientRect().top };
        });
        const cleared = { top: Math.max(0, bars.top - box.y), bottom: Math.min(box.height, bars.bottom - box.y) };
        assert.ok(cleared.bottom > cleared.top, `${scale}: the bars leave the map room (${JSON.stringify(cleared)})`);
        for (const c of screen) {
          assert.ok(c.x >= 0 && c.x <= box.width, `${scale}: a corner at x ${c.x.toFixed(1)} lies inside the ${box.width} px canvas`);
          // Half a pixel for the fit's rounding.
          assert.ok(c.y >= cleared.top - 0.5 && c.y <= cleared.bottom + 0.5, `${scale}: a corner at y ${c.y.toFixed(1)} lies between the bars, ${cleared.top.toFixed(1)} to ${cleared.bottom.toFixed(1)}`);
        }
        fitScales.push(settled.scale);
        await shots.take(page, `uipolish-iso-fit-after-${scale}`);
        // Back to Top-down the map still at its Isometric fit is fitted again, so the canvas reads as it did before the round trip (LP52-ISO-BACK).
        await page.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick("topDown"));
        await untilShown(page, "top-down");
        await page.waitForTimeout(300);
        const topDownAfter = await readCamera(page);
        assert.ok(topDownBefore && topDownAfter, `${scale}: the Top-down camera reads`);
        for (const key of ["x", "y", "scale"] as const) assert.ok(Math.abs(topDownAfter[key] - topDownBefore[key]) < 0.5, `${scale}: Isometric back to Top-down refits the map to its Top-down fit (${key} ${topDownAfter[key].toFixed(2)} against ${topDownBefore[key].toFixed(2)})`);
        await page.close();
      }
      // A camera the viewer zoomed in is held: its zoom stays what the zoom left it, wider than the fit's.
      const page = await mouse.newPage();
      consoles.keys.attach(page);
      await open(page, 1);
      const canvas = await mapCanvasBox(page, { visible: true });
      await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
      await page.mouse.wheel(0, -300);
      await page.waitForTimeout(400);
      const held = await toIso(page);
      assert.ok(held.scale > fitScales[0]! * 1.3, `a zoomed camera keeps its zoom (${held.scale.toFixed(1)} against the fit's ${fitScales[0]!.toFixed(1)})`);
      await page.close();
    } finally {
      await phone.close();
      await mouse.close();
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId }).catch(() => {});
    }
  });

  test("TVBOARD-ISO-1. in Isometric an enemy's upright picture wears a second ring and its base keeps one, and an enemy standing as a 3D model wears it on its base, clear of the first ring at the front too", async () => {
    const sceneId = uuidv7();
    const before = patSocket.state!.meta.playerSceneId!;
    const figure = Array.from({ length: 8 }, (_, f) => `<rect x="${(f % 4) * 512 + 206}" y="${Math.floor(f / 4) * 512 + 110}" width="100" height="310" rx="30" fill="#8090a0"/>`).join("");
    const sheet = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024">${figure}</svg>`)).png().toBuffer();
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=model`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: sheet });
    assert.ok(res.ok(), `the model's upload answered ${res.status()}`);
    const model = { assetId: ((await res.json()) as { id: string }).id, side: 1.4, anchorY: 0.85, boxes: Array.from({ length: 8 }, () => [40, 21, 60, 83]) };
    const image = { icon: "lorc/behold", color: "#3a5a40", model };
    const ids = { goblin: uuidv7(), knight: uuidv7(), bree: uuidv7(), squire: uuidv7() };
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "Rings", bounds: { w: 6, h: 5 }, fogEnabled: false } });
    await ops.send(tokenOp(ids.goblin, { sceneId, kind: "monster", name: "Goblin", x: 1, y: 1, disposition: "hostile" }));
    await ops.send(tokenOp(ids.knight, { sceneId, kind: "monster", name: "Knight", x: 4, y: 1, disposition: "hostile", image }));
    await ops.send(tokenOp(ids.bree, { sceneId, kind: "npc", name: "Bree", x: 1, y: 3, disposition: "ally" }));
    await ops.send(tokenOp(ids.squire, { sceneId, kind: "npc", name: "Squire", x: 4, y: 3, disposition: "ally", image }));
    await ops.send({ t: "room.setPlayerScene", sceneId });
    type Ring = { x: number; y: number; scale: number };
    /** A token's second rings on Pat's board, each by its middle on the page and its px a cell, and whether a model stands on it. */
    const secondRings = (id: string) =>
      pat.evaluate((tokenId) => {
        type Node = { getAbsoluteTransform(): { getMatrix(): number[] }; find(s: string): Node[] };
        type Stage = { width(): number; scaleX(): number; visible(): boolean; listening(): boolean; findOne(s: string): Node | undefined; container(): { getBoundingClientRect(): { left: number; top: number } } };
        const main = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
        const node = main?.findOne(`#${tokenId}`);
        if (!main || !node) return null;
        const { left, top } = main.container().getBoundingClientRect();
        const rings = node.find(".hostileRing").map((n) => {
          const m = n.getAbsoluteTransform().getMatrix();
          return { x: left + m[4]!, y: top + m[5]!, scale: main.scaleX() };
        });
        return { rings, models: node.find(".standeeModel").length };
      }, id);
    const hostile = [1, 3, 5].map((i) => Number.parseInt(boardTheme.color.hostile.slice(i, i + 2), 16));
    const isHostile = (c: number[]) => c.every((v, i) => Math.abs(v - hostile[i]!) < 45);
    const isBlack = (c: number[]) => Math.max(...c) < 60;
    /** The first ring, the black between and the second ring, going in along `dir` from `radius` cells out, each from one device pixel, since the black is under 2 px wide. */
    const across = async (ring: Ring, dir: { x: number; y: number }, radius: number, what: string) => {
      const { data, info } = await sharp(await pat.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const ratio = info.width / pat.viewportSize()!.width;
      const px = boardSizes(ring.scale).ringPx;
      const at = (widths: number) => {
        const from = radius * ring.scale - widths * px;
        const i = (Math.floor((ring.y + dir.y * from) * ratio) * info.width + Math.floor((ring.x + dir.x * from) * ratio)) * 3;
        return [data[i]!, data[i + 1]!, data[i + 2]!];
      };
      const [first, between, second] = [at(0), at(1.125), at(1.75)];
      assert.ok(isHostile(first!) && isBlack(between!) && isHostile(second!), `${what}: first ring ${first}, between ${between}, second ring ${second}`);
    };
    try {
      await waitFor("Pat on the rings", () => (patSocket.state?.meta.playerSceneId === sceneId ? true : null));
      await isoOn(pat, 0);
      await pat.getByRole("button", { name: "Fit the map to the screen" }).click();
      await waitFor("the models standing", async () => ((await secondRings(ids.knight))?.models === 1 && (await secondRings(ids.squire))?.models === 1 ? true : null));
      await pat.waitForTimeout(500);
      await shots.take(pat, "tvboard-iso-rings");
      for (const id of [ids.bree, ids.squire]) assert.deepEqual((await secondRings(id))!.rings, [], "an ally wears one ring");
      const goblin = (await secondRings(ids.goblin))!;
      assert.equal(goblin.rings.length, 1, "the goblin's disc doubles and its base does not");
      await across(goblin.rings[0]!, { x: -1, y: 0 }, 0.5, "the goblin's disc");
      await across(goblin.rings[0]!, { x: 0, y: -1 }, 0.5, "the goblin's disc at its top");
      const knight = (await secondRings(ids.knight))!;
      assert.equal(knight.rings.length, 1);
      await across(knight.rings[0]!, { x: -1, y: 0 }, 0.5, "the knight's base at its side");
      await across(knight.rings[0]!, { x: 0, y: 1 }, 0.25, "the knight's base at its front");
    } finally {
      await ops.send({ t: "room.setPlayerScene", sceneId: before }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId }).catch(() => {});
    }
  });

  test("ISO-12. no page logged an error", () => {
    for (const c of Object.values(consoles)) assert.deepEqual(c.errors, [], `${c.label}'s page`);
  });
});
