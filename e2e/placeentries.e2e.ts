import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { uuidv7 } from "#shared/ids.ts";
import { LIMITS } from "#shared/limits.ts";
import { blockOf, customMonster } from "#shared/testutil.ts";
import { cellName } from "../client/lib/cellWords.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { ConsoleWatch, mapCanvasBox, OpSocket, openPage, openSideTab, pickTool, pressFit, readCamera, Shots, sideTabName, SocketWatch, startServer, tapCell, touchSwipe, untilTapsClick, waitFor, type Server } from "./harness.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * The ways into placing something by keys (fresh-eyes batch 3), each from
 * the panel that starts it, with real key presses:
 *
 * - A character: Create and place, Place a token, Cancel, a screen
 *   reader's click, and a character deleted on another device before Enter.
 * - An encounter: Place on the map and its middle button, which ends a
 *   placement that waits, on a wide and a narrow layout, 20 creatures at
 *   200%, and an encounter whose monsters were all deleted meanwhile.
 * - A pin: from a journal page and with the plain Pin tool, a held Enter,
 *   and the scene's pin limit.
 * - The middle of the map above an open sheet, for an encounter and for a
 *   companion the DM adds, and the middle between the bars where the whole
 *   fitted map lies behind the sheet, for an encounter and a player's token.
 * - A player's token with the middle of the view black, and on a black map.
 * - The Pin tool's row with its new button lines up at every size.
 *
 * The marker's own keys, its edges and its shapes are placekeys.e2e.ts's.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 58. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 58;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-placeentries-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let pat: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");
const phoneConsole = new ConsoleWatch("phone");

const run = {
  roomId: "",
  password: "",
  roomName: `E2E place entries ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 30, h: 20 },
  thorn: uuidv7(),
  wren: uuidv7(),
  goblin: uuidv7(),
  ambush: uuidv7(),
  horde: uuidv7(),
  lore: uuidv7(),
};

function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

/** The page-side shape the steps read, as e2e code has no DOM types. */
type Doc = { activeElement: { innerText: string; getAttribute(n: string): string | null } | null; body: unknown };

/** What has focus: its label, else its words, or "body" when nothing has it. The words on screen alone: a button that changes its words holds unseen copies of the others. */
async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = (globalThis as unknown as { document: Doc }).document;
    const a = d.activeElement;
    if (!a || a === d.body) return "body";
    return a.getAttribute("aria-label") ?? a.innerText.trim();
  });
}

/** Waits for focus on `want`, since a placement hands it on once its change is drawn. */
async function focusIs(page: Page, want: string | RegExp, what: string): Promise<void> {
  let last = "";
  await waitFor(what, async () => {
    last = await focused(page);
    return typeof want === "string" ? last === want : want.test(last) ? true : null;
  }, 5_000).catch(() => assert.fail(`${what}: focus is on ${JSON.stringify(last)}`));
}

function marker(page: Page, what: string): Locator {
  return page.getByRole("application", { name: `Placement marker for ${what}`, exact: true });
}

/** The marker for `what`, once it shows with focus on it. */
async function markerWithFocus(page: Page, what: string): Promise<Locator> {
  const m = marker(page, what);
  await m.waitFor();
  await focusIs(page, `Placement marker for ${what}`, "focus on the marker");
  return m;
}

async function noMarker(page: Page, what: string): Promise<void> {
  assert.equal(await page.locator("[data-place-marker]").count(), 0, what);
}

/** Presses a button by keys alone: focus on it, then Enter. */
async function pressByKeys(button: Locator): Promise<void> {
  await button.focus();
  await button.page().keyboard.press("Enter");
}

/** What the tools' own status said last. */
async function toolSaid(page: Page, text: string | RegExp): Promise<void> {
  await page.locator("[data-rvtt-tool-status]").first().getByText(text, { exact: true }).waitFor({ state: "attached" });
}

/** The cell under the marker's middle, which is where one creature's token goes. */
async function cellUnder(page: Page, m: Locator): Promise<{ x: number; y: number }> {
  const box = await m.boundingBox();
  const canvas = await mapCanvasBox(page);
  const cam = await readCamera(page);
  assert.ok(box && cam, "a marker and a camera");
  return { x: Math.floor((box.x + box.width / 2 - canvas.x - cam.x) / cam.scale), y: Math.floor((box.y + box.height / 2 - canvas.y - cam.y) / cam.scale) };
}

function tokensNamed(name: string | RegExp) {
  return Object.values(dmSocket.state?.tokens ?? {}).filter((t) => t && (typeof name === "string" ? t.name === name : name.test(t.name)));
}

const pins = () => Object.values(dmSocket.state?.pins ?? {});

/** Removes every token and pin, so each step counts its own. */
async function clearMap(): Promise<void> {
  for (const t of Object.values(dmSocket.state?.tokens ?? {})) if (t) await ops.send({ t: "token.delete", tokenId: t.id });
  for (const p of pins()) await ops.send({ t: "pin.remove", pinId: p.id });
  await waitFor("an empty map", () => (Object.keys(dmSocket.state?.tokens ?? {}).length === 0 && pins().length === 0) || null);
}

/** Opens the room again at a size and an interface size, on the Select tool. */
async function reopenAt(page: Page, size: { width: number; height: number }, scale = 1): Promise<void> {
  await page.setViewportSize(size);
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** A panel, as a tab beside the map or as a sheet, whichever this layout has. */
async function openPanel(page: Page, title: string): Promise<Locator> {
  if (await page.getByRole("tablist", { name: "Panels" }).isVisible()) {
    await openSideTab(page, title);
    return page.getByRole("tabpanel", { name: sideTabName(title) });
  }
  await page.locator('button[title="Panels"]').click();
  await page.getByRole("list", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}( ?\\d+ unread)?$`) }).click();
  return page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
}

/** Leaves the item an earlier step left open in a panel, for its list. */
async function toList(page: Page, title: string): Promise<void> {
  const back = page.getByRole("button", { name: `Back to ${title}`, exact: true });
  if (await back.isVisible()) await back.click();
}

async function openEncounter(page: Page, name: string): Promise<Locator> {
  const panel = await openPanel(page, "Encounters");
  await toList(page, "Encounters");
  await panel.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  // The second way to place it is in a part that folds, which this device keeps open once it was opened.
  const placement = panel.getByRole("button", { name: /^Placement/ });
  if ((await placement.getAttribute("aria-expanded")) !== "true") await placement.click();
  await panel.getByRole("button", { name: "Place in the middle of the view", exact: true }).waitFor();
  return panel;
}

const onTheMap = (panel: Locator) => panel.getByRole("button", { name: "Place on the map", exact: true });
const inTheMiddle = (panel: Locator) => panel.getByRole("button", { name: "Place in the middle of the view", exact: true });

async function openCharacter(page: Page, name: string): Promise<Locator> {
  const panel = await openPanel(page, "Characters");
  await toList(page, "Characters");
  await panel.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  return panel;
}

async function selectInUse(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Select", exact: true, pressed: true }).first().waitFor();
}

/** Zooms in by keys until a cell is `px` wide, so the scene runs under every bar and sheet. */
async function zoomPast(page: Page, px: number): Promise<void> {
  for (let i = 0; i < 12 && (await readCamera(page))!.scale < px; i++) {
    await page.keyboard.press("+");
    await page.waitForTimeout(100);
  }
}

/**
 * The part of the map an open sheet leaves clear, under the top bar and
 * above the sheet, the part between the bars, which shows once the sheet
 * has closed, and where a world point stands on the page. Read before the
 * press that closes the sheet.
 */
async function clearAbove(page: Page, sheet: Locator) {
  const canvas = await mapCanvasBox(page);
  const cam = await readCamera(page);
  const over = await sheet.boundingBox();
  const bar = await page.locator("[data-rvtt-topbar]").first().boundingBox();
  const tools = await page.locator('nav[aria-label="Tools"]').first().boundingBox();
  assert.ok(cam && over && bar && tools, "a camera, a sheet and both bars");
  const top = bar.y + bar.height;
  assert.ok(over.y - top > cam.scale, `the sheet at ${over.y} leaves some map under the bar at ${top}`);
  return { top, bottom: over.y, toolbar: tools.y, scale: cam.scale, y: (worldY: number) => canvas.y + cam.y + worldY * cam.scale };
}

/** A sheet over a fitted map, with no part of the scene in the clear above it: the token stands in the middle between the bars. */
function assertBetweenTheBars(where: Awaited<ReturnType<typeof clearAbove>>, token: { y: number }, what: string): void {
  assert.ok(where.y(0) > (where.top + where.bottom) / 2, `the scene, from ${Math.round(where.y(0))}, starts under the middle of the clear map`);
  const y = where.y(token.y + 0.5);
  const middle = (where.top + where.toolbar) / 2;
  assert.ok(Math.abs(y - middle) <= 2 * where.scale, `${what} stands at ${Math.round(y)}, more than two cells from the middle between the bars, ${Math.round(middle)}`);
}

/** A token of one cell whose middle stands within a cell of the clear map's middle. */
function assertInTheClear(where: Awaited<ReturnType<typeof clearAbove>>, token: { y: number }, what: string): void {
  const y = where.y(token.y + 0.5);
  const middle = (where.top + where.bottom) / 2;
  assert.ok(y > where.top && y < where.bottom, `${what} stands at ${Math.round(y)}, outside the clear map's ${Math.round(where.top)} to ${Math.round(where.bottom)}`);
  assert.ok(Math.abs(y - middle) <= where.scale + 1, `${what} stands at ${Math.round(y)}, more than a cell from the clear map's middle ${Math.round(middle)}`);
}

describe("raccoon-vtt: the ways into placing by keys", { timeout: 900_000 }, () => {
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
      for (const c of [dmConsole, patConsole, phoneConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("fe3n-1. a DM's room with Thorn, Wren, a goblin, two encounters and a journal page", async () => {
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
    run.bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    for (const [id, name] of [[run.thorn, "Thorn"], [run.wren, "Wren"]] as const) {
      await ops.send({ t: "character.create", character: { id, name, size: "medium", ownerIds: [], actor: actor(30), level: 3, party: true } });
    }
    await ops.send({ t: "monster.create", monster: { id: run.goblin, ...blockOf(customMonster(run.goblin, { name: "Cave Goblin", size: "small" })) } });
    await ops.send({ t: "savedEncounter.create", encounter: { id: run.ambush, name: "Goblin ambush", monsters: [{ monsterId: run.goblin, count: 2 }] } });
    await ops.send({ t: "savedEncounter.create", encounter: { id: run.horde, name: "Horde", monsters: [{ monsterId: run.goblin, count: 20 }] } });
    await ops.send({ t: "journal.create", page: { id: run.lore, title: "Lore", access: "all", blocks: [{ id: randomUUID().replace(/-/g, "").slice(0, 12), text: "The citadel fell." }] } });
    await reopenAt(dm, WIDE);
  });

  test("fe3n-2. Create and place by keys puts a new character's token at the marker, with focus on the map and its line said", async () => {
    const panel = await openPanel(dm, "Characters");
    await panel.getByRole("button", { name: "New character…" }).click();
    await panel.getByLabel("Name", { exact: true }).fill("Mira");
    await pressByKeys(panel.getByRole("button", { name: "Create and place", exact: true }));
    const m = await markerWithFocus(dm, "Mira");
    await dm.keyboard.press("ArrowRight");
    await dm.keyboard.press("ArrowRight");
    await toolSaid(dm, /^2 squares right from where it started, at /);
    const cell = await cellUnder(dm, m);
    await toolSaid(dm, `2 squares right from where it started, at ${cellName(cell.x, cell.y)}.`);
    await shots.take(dm, "placeentries-create-marker");
    await dm.keyboard.press("Enter");
    const mira = await waitFor("Mira's token", () => tokensNamed("Mira")[0]);
    assert.deepEqual({ x: mira.x, y: mira.y }, cell);
    await toolSaid(dm, "Placed Mira.");
    await selectInUse(dm);
    await focusIs(dm, "Map", "focus after placing with no token window showing");
    await noMarker(dm, "the marker went with the placement");
  });

  test("fe3n-3. Place a token by keys, then Cancel by keys, places nothing and gives focus back to Place a token", async () => {
    await clearMap();
    const panel = await openCharacter(dm, "Thorn");
    const place = panel.getByRole("button", { name: "Place a token", exact: true });
    await pressByKeys(place);
    await markerWithFocus(dm, "Thorn");
    await pressByKeys(dm.getByRole("button", { name: "Cancel", exact: true }));
    await focusIs(dm, "Place a token", "focus after Cancel");
    await selectInUse(dm);
    await noMarker(dm, "the marker went with Cancel");
    assert.equal(tokensNamed("Thorn").length, 0);
    // A mouse starts the same placing with no marker, and its first arrow brings one.
    await place.click();
    await dm.getByText("Click the map to place Thorn.").first().waitFor();
    await noMarker(dm, "a mouse click brings no marker");
    await dm.keyboard.press("ArrowDown");
    await markerWithFocus(dm, "Thorn");
    await dm.keyboard.press("Enter");
    await waitFor("Thorn's token", () => tokensNamed("Thorn")[0]);
  });

  test("fe3n-3b. a screen reader's click on Place a token, with no key pressed on this page yet, brings the marker", async () => {
    await clearMap();
    await reopenAt(dm, WIDE);
    const panel = await openPanel(dm, "Characters");
    const place = panel.getByRole("button", { name: "Place a token", exact: true });
    if (!(await place.isVisible())) await panel.getByRole("button", { name: /^Thorn/ }).first().click();
    await place.waitFor();
    // A click no pointer made, whose detail is 0, as a screen reader sends it.
    await place.evaluate((el) => (el as unknown as { click(): void }).click());
    await markerWithFocus(dm, "Thorn");
    await pressByKeys(dm.getByRole("button", { name: "Cancel", exact: true }));
    await noMarker(dm, "the marker went with Cancel");
  });

  test("fe3n-4. Place on the map by keys draws the encounter's creatures, Enter places them, and one undo takes them all back", async () => {
    await clearMap();
    const panel = await openEncounter(dm, "Goblin ambush");
    await pressByKeys(onTheMap(panel));
    await markerWithFocus(dm, "Goblin ambush");
    assert.equal(await dm.locator("[data-place-ghost]").count(), 2, "a ghost for each creature");
    await dm.keyboard.press("Enter");
    await waitFor("both goblins", () => tokensNamed(/^Cave Goblin/).length === 2 || null);
    await toolSaid(dm, "Placed Goblin ambush.");
    await focusIs(dm, "Map", "focus after placing");
    await dm.keyboard.press("Control+z");
    await waitFor("one undo to take both back", () => tokensNamed(/^Cave Goblin/).length === 0 || null);
  });

  test("fe3n-5. Place in the middle of the view after Place on the map places the encounter once, and leaves Select on with focus on the button", async () => {
    await clearMap();
    const panel = await openEncounter(dm, "Goblin ambush");
    await onTheMap(panel).click();
    await dm.getByText("Click the map to place Goblin ambush.").first().waitFor();
    await pressByKeys(inTheMiddle(panel));
    await waitFor("both goblins", () => tokensNamed(/^Cave Goblin/).length === 2 || null);
    await selectInUse(dm);
    await focusIs(dm, "Place in the middle of the view", "focus stays on the button beside the map");
    // The tap that Place on the map waited for used to place the encounter a second time.
    await tapCell(dm, run.bounds, { x: 1, y: 1 });
    await dm.waitForTimeout(500);
    assert.equal(tokensNamed(/^Cave Goblin/).length, 2, "a later tap places nothing");
  });

  test("fe3n-6. on a phone's layout the middle button closes its sheet, places on the map in view, above where the sheet stood where the scene shows there, and focus goes to the map", async () => {
    await clearMap();
    await reopenAt(dm, PHONE);
    await pressFit(dm);
    const panel = await openEncounter(dm, "Goblin ambush");
    const where = await clearAbove(dm, panel);
    await pressByKeys(inTheMiddle(panel));
    await waitFor("both goblins", () => tokensNamed(/^Cave Goblin/).length === 2 || null);
    await panel.waitFor({ state: "hidden" });
    await focusIs(dm, "Map", "focus once the sheet has closed");
    // The whole fitted map lay behind the sheet.
    assertBetweenTheBars(where, tokensNamed(/^Cave Goblin/)[0]!, "the first goblin");
    await shots.take(dm, "placeentries-phone-fitted");

    await clearMap();
    await zoomPast(dm, 40);
    const again = await openEncounter(dm, "Goblin ambush");
    const above = await clearAbove(dm, again);
    await pressByKeys(inTheMiddle(again));
    await waitFor("both goblins again", () => tokensNamed(/^Cave Goblin/).length === 2 || null);
    assertInTheClear(above, tokensNamed(/^Cave Goblin/)[0]!, "the first goblin");
  });

  test("fe3n-7. an encounter of 20 at 200%, zoomed in past what fits, rings the aim cell inside the clear map and places all 20", async () => {
    await clearMap();
    await reopenAt(dm, WIDE, 2);
    await zoomPast(dm, 160);
    const panel = await openEncounter(dm, "Horde");
    await pressByKeys(onTheMap(panel));
    const m = await markerWithFocus(dm, "Horde");
    assert.equal(await dm.locator("[data-place-ghost]").count(), 20);
    const scale = (await readCamera(dm))!.scale;
    const ring = (await m.boundingBox())!;
    assert.ok(ring.width <= 2 * scale && ring.height <= 2 * scale, `the ring is ${Math.round(ring.width)} x ${Math.round(ring.height)}, one cell is ${Math.round(scale)}`);
    assert.ok(ring.x >= 0 && ring.y >= 0 && ring.x + ring.width <= WIDE.width && ring.y + ring.height <= WIDE.height, "the ring is on the screen");
    await shots.take(dm, "placeentries-horde-200");
    await dm.keyboard.press("Enter");
    await waitFor("20 goblins", () => tokensNamed(/^Cave Goblin/).length === 20 || null);
  });

  test("fe3n-8. Pin to the map by keys pins the page at the marker, and the pane opens with focus in its label", async () => {
    await clearMap();
    await reopenAt(dm, WIDE);
    const panel = await openPanel(dm, "Journal");
    await panel.getByRole("button", { name: /^Lore/ }).first().click();
    await pressByKeys(panel.getByRole("button", { name: "Pin to the map", exact: true }));
    await markerWithFocus(dm, "the pin for Lore");
    await dm.getByText("Arrow keys move the marker. Enter places the pin for Lore there.").first().waitFor();
    await dm.keyboard.press("ArrowUp");
    await dm.keyboard.press("Enter");
    const pin = await waitFor("the pin", () => pins()[0]);
    assert.equal(pin.pageId, run.lore);
    await toolSaid(dm, "Placed the pin for Lore.");
    await focusIs(dm, "Pin label", "focus in the new pin's pane");
    await dm.getByRole("button", { name: "Close without saving" }).click();
  });

  test("fe3n-9. M then a held Enter places one plain pin, whose pane stays open", async () => {
    await clearMap();
    await pickTool(dm, "Select");
    await dm.keyboard.press("m");
    await markerWithFocus(dm, "a pin");
    await dm.keyboard.press("ArrowLeft");
    // Every press after the first is a repeat, as a held key sends them.
    for (let i = 0; i < 7; i++) await dm.keyboard.down("Enter");
    await dm.keyboard.up("Enter");
    await waitFor("the pin", () => pins()[0]);
    await focusIs(dm, "Pin label", "focus in the new pin's pane");
    await dm.waitForTimeout(400);
    assert.equal(pins().length, 1, "one pin");
    assert.equal(await dm.getByRole("dialog", { name: "Edit pin" }).isVisible(), true, "the press that placed it is not Done");
    // A press of its own is.
    await dm.keyboard.type("Old shrine");
    await dm.keyboard.press("Enter");
    await waitFor("the label", () => pins()[0]?.label === "Old shrine" || null);
    await dm.getByRole("dialog", { name: "Edit pin" }).waitFor({ state: "hidden" });
  });

  test("fe3n-9a. Escape on the plain Pin tool's marker takes it away and keeps the tool, and M brings it back", async () => {
    await pickTool(dm, "Select");
    await dm.keyboard.press("m");
    await markerWithFocus(dm, "a pin");
    await dm.keyboard.press("Escape");
    await marker(dm, "a pin").waitFor({ state: "detached" });
    await dm.getByRole("button", { name: "Pin", exact: true, pressed: true }).first().waitFor();
    await dm.keyboard.press("m");
    await markerWithFocus(dm, "a pin");
    await dm.keyboard.press("Enter");
    await waitFor("a second pin", () => pins().length === 2 || null);
    await dm.getByRole("button", { name: "Close without saving" }).click();
    const second = pins().find((p) => p.label !== "Old shrine")!;
    await ops.send({ t: "pin.remove", pinId: second.id });
    await waitFor("one pin again", () => pins().length === 1 || null);
  });

  test("fe3n-9b. Pin to the map from a pin's own open pane, which the Outliner opened, still brings the marker, and Cancel stops it", async () => {
    await openPage(dm, `${server.origin}/r/${run.roomId}`);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    const outliner = await openPanel(dm, "Outliner");
    await outliner.getByRole("treeitem", { name: /^Old shrine/ }).first().click();
    await dm.getByRole("dialog", { name: "Edit pin" }).waitFor();
    const journal = await openPanel(dm, "Journal");
    const toMap = journal.getByRole("button", { name: "Pin to the map", exact: true });
    if (!(await toMap.isVisible())) await journal.getByRole("button", { name: /^Lore/ }).first().click();
    await pressByKeys(toMap);
    await markerWithFocus(dm, "the pin for Lore");
    await pressByKeys(dm.getByRole("button", { name: "Cancel", exact: true }));
    await selectInUse(dm);
    await noMarker(dm, "the marker went with Cancel");
    assert.equal(pins().length, 1, "nothing new was pinned");
  });

  test("fe3n-10. with a token selected and the Pin tool on but no marker, H still hides the token", async () => {
    await clearMap();
    await reopenAt(dm, WIDE);
    const id = uuidv7();
    await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Ogre", x: 5, y: 5, disposition: "hostile", actor: { inline: actor(30) } } });
    await waitFor("the ogre", () => dmSocket.state?.tokens[id]);
    await pickTool(dm, "Select");
    await tapCell(dm, run.bounds, { x: 5, y: 5 });
    await pickTool(dm, "Pin");
    await noMarker(dm, "a click on Pin brings no marker");
    await dm.keyboard.press("h");
    await waitFor("the ogre hidden", () => dmSocket.state?.tokens[id]?.visibility !== "all" || null);
    await pickTool(dm, "Select");
  });

  test("fe3n-11. the Pin tool's row, with a page waiting and without, lines up at every size", async () => {
    const lines: string[] = [];
    const screens = [WIDE, PHONE, { width: 320, height: 568 }].flatMap((size) => [1, 1.3].map((scale) => ({ size, scale })));
    for (const { size, scale } of [...screens, { size: WIDE, scale: 2 }]) {
      const at = `${size.width}x${size.height}-${Math.round(scale * 100)}`;
      await reopenAt(dm, size, scale);
      const row = dm.locator('[role="toolbar"][data-rvtt-arrangement]');
      await pickTool(dm, "Pin");
      await row.first().waitFor();
      lines.push(...alignmentLines(await measureAlignment(row), `pin row ${at}`));
      await shots.take(dm, `placeentries-pin-row-${at}`);
      const panel = await openPanel(dm, "Journal");
      if (!(await panel.getByRole("button", { name: "Pin to the map", exact: true }).isVisible())) await panel.getByRole("button", { name: /^Lore/ }).first().click();
      await panel.getByRole("button", { name: "Pin to the map", exact: true }).click();
      await row.getByRole("button", { name: "Cancel", exact: true }).waitFor();
      lines.push(...alignmentLines(await measureAlignment(row), `pin row for a page ${at}`));
      await shots.take(dm, `placeentries-pin-page-row-${at}`);
      await row.getByRole("button", { name: "Cancel", exact: true }).click();
    }
    assert.deepEqual(lines, []);
  });

  test("fe3n-12. a companion the DM adds from a phone's sheet goes in the middle of the map above it", async () => {
    await clearMap();
    await reopenAt(dm, PHONE);
    await zoomPast(dm, 40);
    const panel = await openCharacter(dm, "Wren");
    await openGroup(panel, "Companions");
    await panel.getByRole("button", { name: "Add a companion", exact: true }).click();
    await panel.getByText("Goes in the middle of your view.").waitFor();
    await panel.getByRole("textbox", { name: "Name", exact: true }).fill("Owl");
    await panel.getByRole("textbox", { name: "HP", exact: true }).fill("1");
    const where = await clearAbove(dm, panel);
    await panel.getByRole("button", { name: "Add and place", exact: true }).click();
    const owl = await waitFor("the owl", () => tokensNamed("Owl")[0]);
    assertInTheClear(where, owl, "the owl");
  });

  test("fe3n-13. a player's Place my token on a phone whose fitted map lies behind the sheet goes in the middle between the bars", async () => {
    await clearMap();
    patContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#4cc9f0" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    const patId = ((await done.json()) as { member: { id: string } }).member.id;
    await ops.send({ t: "character.update", characterId: run.wren, patch: { ownerIds: [patId] } });
    pat = await patContext.newPage();
    patConsole.attach(pat);
    await patSocket.attach(patContext, pat);
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await pat.getByRole("status", { name: "Connected" }).first().waitFor();
    await pat.locator(".konvajs-content").first().waitFor();
    await pressFit(pat);
    // Pat's one character opens by itself.
    const panel = await openPanel(pat, "Characters");
    const place = panel.getByRole("button", { name: "Place my token", exact: true });
    await place.waitFor();
    const where = await clearAbove(pat, panel);
    await place.tap();
    const wren = await waitFor("Wren's token", () => tokensNamed("Wren")[0]);
    assertBetweenTheBars(where, wren, "Wren");
    await shots.take(pat, "placeentries-player-token");
  });

  test("pw-4. with the middle of the view black, a player's Place my token goes on the nearest ground that shows and brings the map there, and a black map has words in place of the button", async () => {
    await clearMap();
    const fogOn = async (on: boolean) => {
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: on ? { fogEnabled: true, vision: { on: true, light: "bright" } } : { fogEnabled: false, vision: { on: false, light: "bright" } } });
      await waitFor(`fog ${on ? "on" : "off"} at Pat's`, () => patSocket.state?.scenes[run.sceneId]?.fogEnabled === on || null);
    };
    try {
      await fogOn(true);
      await reopenAt(pat, PHONE);
      let panel = await openPanel(pat, "Characters");
      const place = panel.getByRole("button", { name: "Place my token", exact: true });
      await panel.getByText("You can't see any of this map yet. The DM puts Wren on it.", { exact: true }).waitFor();
      assert.equal(await place.count(), 0, "a black map offers no button that could only refuse");

      await ops.send({ t: "fog.live", sceneId: run.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 1, y: 1, w: 2, h: 1 } }] });
      await waitFor("the corner at Pat's", () => Object.keys(patSocket.state?.fogTiles ?? {}).length > 0 || null);
      await reopenAt(pat, PHONE);
      await pressFit(pat);
      await zoomPast(pat, 60);
      const shown = async (at: { x: number; y: number }) => {
        const canvas = await mapCanvasBox(pat);
        const cam = (await readCamera(pat))!;
        const [x, y] = [cam.x + (at.x + 0.5) * cam.scale, cam.y + (at.y + 0.5) * cam.scale];
        return x > 0 && y > 0 && x < canvas.width && y < canvas.height;
      };
      // A first look and Fit both frame ground that shows, so Pat drags it off the screen.
      const cdp = await patContext.newCDPSession(pat);
      const { width, height } = PHONE;
      for (let i = 0; i < 4 && (await shown({ x: 2, y: 1 })); i++) await touchSwipe(cdp, { x: width * 0.9, y: height * 0.7 }, { x: width * 0.3, y: height * 0.3 }, { steps: 12 });
      assert.equal(await shown({ x: 2, y: 1 }), false, "the ground that shows is out of view");
      panel = await openPanel(pat, "Characters");
      await place.waitFor();
      // Chrome's own fling from the drag would swallow the next tap, as on GitHub's slower machines.
      await untilTapsClick(pat, panel.getByRole("heading", { name: "Wren", exact: true, level: 2 }));
      await place.tap();
      const wren = await waitFor("Wren's token", () => tokensNamed("Wren")[0]);
      assert.deepEqual([wren.x, wren.y], [2, 1], "the nearest square that shows");
      await waitFor("the map at Wren", async () => (await shown(wren)) || null);
      await shots.take(pat, "placeentries-player-token-dark");
    } finally {
      await fogOn(false);
    }
  });

  test("fe3n-14. a character deleted on another device first places nothing, says why, and the marker stays", async () => {
    await clearMap();
    await reopenAt(dm, WIDE);
    const panel = await openCharacter(dm, "Thorn");
    await pressByKeys(panel.getByRole("button", { name: "Place a token", exact: true }));
    const m = await markerWithFocus(dm, "Thorn");
    await ops.send({ t: "character.delete", characterId: run.thorn });
    await waitFor("Thorn gone", () => dmSocket.state?.characters[run.thorn] === undefined || null);
    await focusIs(dm, "Placement marker for Thorn", "focus still on the marker");
    await dm.keyboard.press("Enter");
    await dm.getByText("Thorn was deleted, so nothing was placed.").first().waitFor({ state: "attached" });
    assert.equal(await m.isVisible(), true, "placing goes on");
    assert.equal(tokensNamed("Thorn").length, 0);
    await dm.getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("fe3n-15. an encounter whose monsters were all deleted on another device first places nothing, says why, and the marker stays", async () => {
    const panel = await openEncounter(dm, "Goblin ambush");
    await pressByKeys(onTheMap(panel));
    const m = await markerWithFocus(dm, "Goblin ambush");
    await ops.send({ t: "monster.delete", monsterId: run.goblin });
    await waitFor("the goblin gone", () => dmSocket.state?.monsters[run.goblin] === undefined || null);
    await dm.keyboard.press("Enter");
    await dm.getByText("Goblin ambush has no monsters left, so nothing was placed.").first().waitFor({ state: "attached" });
    assert.equal(await m.isVisible(), true, "placing goes on");
    assert.equal(tokensNamed(/^Cave Goblin/).length, 0);
    await dm.getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("fe3n-16. at the scene's pin limit Enter on the marker says the limit and never Placed", async () => {
    await clearMap();
    for (let i = 0; i < LIMITS.pinsPerScene; i++) {
      await ops.send({ t: "pin.put", pin: { id: uuidv7(), sceneId: run.sceneId, x: 1 + (i % 20), y: 1 + Math.floor(i / 20), color: "#f7df00", visibility: "dm" } });
    }
    await waitFor("a full scene", () => pins().length === LIMITS.pinsPerScene || null);
    await pickTool(dm, "Select");
    await dm.keyboard.press("m");
    const m = await markerWithFocus(dm, "a pin");
    await dm.keyboard.press("Enter");
    await dm.getByText(`A scene holds at most ${LIMITS.pinsPerScene} pins.`).first().waitFor({ state: "attached" });
    assert.equal(await dm.locator("[data-rvtt-tool-status]").first().getByText(/^Placed/).count(), 0);
    assert.equal(await m.isVisible(), true, "placing goes on");
    assert.equal(pins().length, LIMITS.pinsPerScene);
  });

  test("fe3n-16a. a tap on a phone's options row does what the button under the finger said as it went down, though another device changes the row before the lift", async () => {
    await clearMap();
    const korvath = uuidv7();
    await ops.send({ t: "character.create", character: { id: korvath, name: "Korvath", size: "medium", ownerIds: [], actor: actor(30), level: 3, party: true } });
    const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, hasTouch: true, isMobile: true, storageState: await dmContext.storageState() });
    try {
      const page = await context.newPage();
      phoneConsole.attach(page);
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      const cdp = await context.newCDPSession(page);
      const row = page.getByRole("toolbar", { name: "Add token options" });
      const place = row.getByRole("button", { name: "Place in the middle", exact: true });
      const hidden = row.locator("[data-options-line]").getByText("to place Korvath, hidden.");
      // The row before the press, the finger's place on the button, and what the row says once the other device has changed it.
      for (const [party, part] of [[true, 0.15], [false, 0.85]] as const) {
        const says = party ? "in the party, then out of it" : "out of the party, then in it";
        await ops.send({ t: "character.update", characterId: korvath, patch: { party } });
        await (await openCharacter(page, "Korvath")).getByRole("button", { name: "Place a token", exact: true }).tap();
        await place.waitFor();
        await hidden.waitFor({ state: party ? "detached" : "visible" });
        const box = (await place.boundingBox())!;
        const at = { x: box.x + box.width * part, y: box.y + box.height / 2 };
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at, id: 1 }] });
        await ops.send({ t: "character.update", characterId: korvath, patch: { party: !party } });
        await hidden.waitFor({ state: party ? "visible" : "detached" });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        const token = await waitFor(`one token of a character ${says}`, () => tokensNamed("Korvath")[0], 5_000);
        assert.equal(token.visibility, "dm", says);
        await selectInUse(page);
        await clearMap();
      }
    } finally {
      await context.close();
    }
  });

  test("fe3n-17. no console errors", () => {
    assert.deepEqual([...dmConsole.errors, ...patConsole.errors, ...phoneConsole.errors], []);
  });
});
