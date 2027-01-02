import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { DEFAULT_SNAPSHOT_BUDGET } from "../server/rooms/budgets.ts";
import { ConsoleWatch, dragCells, dragWorld, mapCanvasBox, openPage, openSideTab, OpSocket, pagePoint, pickOption, pickTool, pressOption, restingCamera, Shots, sideTabName, SocketWatch, startServer, tapCell, waitFor, wholeInReach, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { cookieOf, createRoom, creature, deleteRoom, joinRoom } from "./helpers/room.ts";

/**
 * The tool in hand over a reload, and what is begun on the map as an update
 * comes (docs/design/design-v1-reload-keeps.md 3 and 5), on the real server
 * serving the production build. Dana prepares Crypt at a desk, and Pat
 * plays on a phone.
 * - rk-8: a tool comes back with its choices, on squares and on hexes. Live, Found, Share and Look here start off. Choices that cannot be read, and Pin and Add token, come back as Select, and so does a stamp whose image was deleted. A player whose drawing was turned off comes back with the eraser.
 * - rk-9: each thing begun on the map holds the update's reload with a notice that says how to end it, and its end, or another tool, lets the page go. With no scene open nothing holds. The notice with the longest of these endings is in line and its button in reach at three windows and two interface sizes.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 114, one file after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 114;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";
/** Longer than the note shows before a reload (client/state/socket.ts BUILD_RELOAD_NOTE_MS), so a reload nothing held would have run. */
const PAST_THE_NOTE_MS = 2_500;

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-reloadkeeps-tools-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const LEAST = { width: 320, height: 568 };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

const run = { roomId: "", roomName: `E2E reload keeps tools ${new Date().toISOString().slice(0, 19)}`, sceneId: "", glade: uuidv7(), patId: "", thorn: uuidv7(), lore: uuidv7(), needle: uuidv7() };

/** Dana's page told that the server serves another build of the client, under a name of its own each time. */
const update = { builds: 0, script: null as string | null, wires: [] as WebSocketRoute[], loads: 0 };
/** Whether Dana's page is told of a room with no scene, as a backup or an undone setup can leave one. */
let noScene = false;

const optionsOf = (page: Page, tool: string) => page.getByRole("toolbar", { name: `${tool} options` });
const notice = () => dm.locator("[data-rvtt-lasting]").getByText(/^RaccoonVTT was updated\. This page reloads once/).first();

/** When each snapshot came to Dana's page. */
const snapshots: number[] = [];

/**
 * Waits until `more` of Dana's loads and looks at another scene fit her
 * session's snapshot budget, 20 a minute. Past it the server holds the next
 * one back for up to half a minute, which the steps would take for a slow
 * page.
 */
async function underSnapshotBudget(more: number): Promise<void> {
  const { windowMs, sessionCount } = DEFAULT_SNAPSHOT_BUDGET;
  // The page that made the room and the op socket had one each.
  const most = sessionCount - 2;
  for (;;) {
    const live = snapshots.filter((at) => at > Date.now() - windowMs - 2_000);
    if (live.length + more <= most) return;
    await dm.waitForTimeout(Math.max(100, live[live.length + more - most - 1]! + windowMs + 2_000 - Date.now()));
  }
}

async function here(page: Page): Promise<void> {
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

async function reload(page: Page): Promise<void> {
  if (page === dm) await underSnapshotBudget(1);
  await page.reload();
  await here(page);
}

async function inHand(page: Page, tool: string): Promise<void> {
  await page.locator('nav[aria-label="Tools"]').getByRole("button", { name: tool, exact: true, pressed: true }).first().waitFor();
}

/** What a tool's row shows of a choice, as its chip or as the one picked of several, in the row or behind ⋯. */
async function choiceIn(page: Page, tool: string, group: string): Promise<string> {
  const bar = optionsOf(page, tool);
  const read = async (within: Locator): Promise<string | null> => {
    const chip = within.getByRole("button", { name: new RegExp(`^${group}: `) });
    if ((await chip.count()) > 0) return (await chip.first().getAttribute("aria-label"))!.slice(group.length + 2);
    const picked = within.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { checked: true });
    if ((await picked.count()) === 0) return null;
    return (await picked.first().evaluate((el) => el.getAttribute("aria-label") ?? el.closest("label")?.textContent ?? el.textContent ?? "")).split(",")[0]!.trim();
  };
  const row = bar.locator("[data-options-row]");
  await row.waitFor();
  const inRow = await read(row);
  if (inRow !== null) return inRow;
  return behindMore(page, tool, async (more) => (await read(more)) ?? assert.fail(`${tool} shows no ${group}`));
}

async function behindMore<T>(page: Page, tool: string, read: (more: Locator) => Promise<T>): Promise<T> {
  await optionsOf(page, tool).getByRole("button", { name: "More options" }).click();
  const more = page.getByRole("dialog", { name: `More ${tool} options` });
  await more.waitFor();
  const found = await read(more);
  await page.keyboard.press("Escape");
  await more.waitFor({ state: "detached" });
  return found;
}

/** Whether a switch among a tool's options is on. */
async function isOn(page: Page, tool: string, name: string): Promise<boolean> {
  const row = optionsOf(page, tool).locator("[data-options-row]");
  await row.waitFor();
  const own = row.getByRole("switch", { name, exact: true });
  const on = async (one: Locator) => (await one.getAttribute("aria-checked")) === "true";
  if ((await own.count()) > 0) return on(own.first());
  return behindMore(page, tool, (more) => on(more.getByRole("switch", { name, exact: true })));
}

const scenes = { squares: () => run.sceneId, hexRows: () => run.glade };

/** Dana looks at Crypt, which is squares, or at Glade, which is hexes. */
async function show(shape: keyof typeof scenes): Promise<void> {
  const id = scenes[shape]();
  if (dmSocket.you?.sceneId === id) return;
  await underSnapshotBudget(1);
  const list = await panel("Scenes");
  await list.getByRole("button", { name: new RegExp(`^${id === run.glade ? "Glade" : "Crypt"}(?![A-Za-z])`) }).first().click();
  await waitFor(`Dana on ${shape}`, () => dmSocket.you?.sceneId === id || null);
}

/** An update comes while Dana's page is connected, and its next connection hears of it. */
async function updated(): Promise<void> {
  // Of that connection, and of the page that comes back.
  await underSnapshotBudget(2);
  update.script = `index-e2e${String(++update.builds).padStart(5, "0")}.js`;
  // Both ends, as a server that stops: one left open toward the server counts as another page of Dana's.
  for (const wire of update.wires.splice(0)) await wire.close({ code: 1012 });
}

async function panel(title: string): Promise<Locator> {
  await openSideTab(dm, title);
  return dm.getByRole("tabpanel", { name: sideTabName(title) });
}

describe("reloadkeeps-tools: the tool in hand and the work on the map over a reload", { concurrency: false, timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const first = await dmContext.newPage();
    const made = await createRoom(first, { origin: server.origin, roomName: run.roomName, yourName: "Dana the DM" });
    run.roomId = made.roomId;
    run.patId = await joinRoom(patContext, { origin: server.origin, roomId: run.roomId, password: made.password, name: "Pat", color: "#30a46c" });
    await first.close();
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(dmContext, server.origin) });

    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    dmConsole.expectSocketFailures = true;
    dm.on("load", () => update.loads++);
    dm.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => String(payload).startsWith('{"t":"snapshot"') && snapshots.push(Date.now())));
    await dmSocket.attach(dmContext, dm);
    await dm.routeWebSocket(/\/ws\?room=/, (ws) => {
      const up = ws.connectToServer();
      update.wires = [ws, up];
      ws.onMessage((m) => up.send(m));
      up.onMessage((m) => {
        const text = String(m);
        if (update.script !== null && text.startsWith('{"t":"page"')) return ws.send(JSON.stringify({ t: "page", script: update.script }));
        if (!noScene || !text.startsWith('{"t":"snapshot"')) return ws.send(m);
        const told = JSON.parse(text) as { state: { scenes: object; meta: object }; you: object };
        ws.send(JSON.stringify({ ...told, state: { ...told.state, scenes: {}, meta: { ...told.state.meta, playerSceneId: null } }, you: { ...told.you, sceneId: null } }));
      });
    });
    // A record another build wrote, as the page that opens finds it.
    await dm.addInitScript(() => {
      const spoil = sessionStorage.getItem("e2e.spoil");
      const key = Object.keys(sessionStorage).find((k) => k.startsWith("rvtt.place."));
      if (spoil === null || key === undefined) return;
      sessionStorage.removeItem("e2e.spoil");
      sessionStorage.setItem(key, sessionStorage.getItem(key)!.replace(...(JSON.parse(spoil) as [string, string])));
    });
    await openPage(dm, `${server.origin}/r/${run.roomId}`);
    await waitFor("Dana's snapshot", () => dmSocket.state);
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Crypt", bounds: { w: 30, h: 20 }, fogEnabled: true } });
    await ops.send({ t: "scene.create", scene: { id: run.glade, name: "Glade", bounds: { w: 30, h: 20 }, gridShape: "hexRows", fogEnabled: true } });
    await ops.send({ t: "build.rect", sceneId: run.sceneId, terrain: "stone", x: 2, y: 2, w: 7, h: 7 });
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: creature(30) } } as never);
    await ops.send({ t: "journal.create", page: { id: run.lore, title: "Lore", access: "dm", blocks: [{ id: "lore00000001", text: "The crypt is old." }] } });
    await ops.send({ t: "trap.create", trap: { id: run.needle, sceneId: run.sceneId, name: "Needle", found: false, zone: { cells: [{ x: 4, y: 12, w: 1, h: 1 }] }, rig: { on: ["enter"], who: "any", floor: false, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", actions: [], find: [], notice: false } } } as never);
    await here(dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error("errors", dmConsole.errors, patConsole.errors, server?.output().split("\n").slice(-20).join("\n"));
    ops?.close();
    if (run.roomId && dmContext) await deleteRoom(dmContext, server.origin, run);
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  for (const shape of ["squares", "hexRows"] as const) {
    test(`rk-8. Fog and the Map builder come back with their choices on ${shape}, Live as Draft and a secret door as Hidden`, async () => {
      await show(shape);
      await pickTool(dm, "Fog");
      await pickOption(dm, "Fog", "Add or remove fog", "Add fog");
      await pickOption(dm, "Fog", "Shape", "Brush");
      await pickOption(dm, "Fog", "Brush width", "20 ft");
      await pickOption(dm, "Fog", "When players see edits", "Live");
      await reload(dm);
      await inHand(dm, "Fog");
      assert.deepEqual([await choiceIn(dm, "Fog", "Add or remove fog"), await choiceIn(dm, "Fog", "Shape"), await choiceIn(dm, "Fog", "Brush width"), await choiceIn(dm, "Fog", "When players see edits")], ["Add fog", "Brush", "20 ft", "Draft"]);
      await shots.take(dm, `rk-8-fog-${shape}`);
      const sceneId = scenes[shape]();
      const tiles = JSON.stringify(dmSocket.state!.fogTiles);
      await dragCells(dm, { x: 14, y: 12 }, { x: 18, y: 12 });
      const draft = await waitFor("the stroke in the draft", () => dmSocket.state?.fogDrafts[sceneId]?.ops.at(-1));
      assert.equal(draft.mode, "hide");
      assert.equal(JSON.stringify(dmSocket.state!.fogTiles), tiles, "the players' fog changed");
      await ops.send({ t: "fog.discard", sceneId });

      await pickTool(dm, "Map builder");
      await pickOption(dm, "Map builder", "Builder mode", "Walls and doors");
      await pickOption(dm, "Map builder", "Edge", "Secret door");
      await pickOption(dm, "Map builder", "Secret door", "Found");
      if (shape === "hexRows") await pressOption(dm, "Map builder", "Snap to hex corners");
      await reload(dm);
      await inHand(dm, "Map builder");
      assert.deepEqual([await choiceIn(dm, "Map builder", "Builder mode"), await choiceIn(dm, "Map builder", "Edge"), await choiceIn(dm, "Map builder", "Secret door")], ["Walls and doors", "Secret door", "Hidden"]);
      if (shape === "hexRows") assert.equal(await isOn(dm, "Map builder", "Snap to hex corners"), false);
    });
  }

  test("rk-8. a stamp comes back by its name, and Draw with DM only", async () => {
    await show("squares");
    await pickTool(dm, "Map builder");
    await pickOption(dm, "Map builder", "Builder mode", "Stamp");
    await pressOption(dm, "Map builder", "Choose a stamp to place");
    await dm.getByRole("dialog", { name: "Stamps" }).getByRole("button", { name: "Campfire", exact: true }).click();
    await reload(dm);
    await inHand(dm, "Map builder");
    await optionsOf(dm, "Map builder").getByRole("button", { name: /Campfire/ }).first().waitFor();
    const stored = await dm.evaluate(() => Object.entries(sessionStorage).find(([k]) => k.startsWith("rvtt.place."))![1]);
    assert.match(stored, /"key":"campfire"/);
    assert.doesNotMatch(stored, /Campfire|Crypt|Thorn|Lore|Needle/, "the record holds a name");
    await shots.take(dm, "rk-8-stamp");

    await pickTool(dm, "Draw");
    await pickOption(dm, "Draw", "Drawing tool", "Arrow");
    await pressOption(dm, "Draw", "DM only");
    await reload(dm);
    await inHand(dm, "Draw");
    assert.deepEqual([await choiceIn(dm, "Draw", "Drawing tool"), await isOn(dm, "Draw", "DM only")], ["Arrow", true]);
  });

  test("rk-8. Look here and a ruler's Share start off, Pin and Add token come back as Select, and so does a tool whose choices cannot be read", async () => {
    for (const [tool, option] of [["Ping", "Look here"], ["Ruler", "Shared"]] as const) {
      await pickTool(dm, tool);
      await pressOption(dm, tool, option);
      assert.equal(await isOn(dm, tool, option), true);
      await reload(dm);
      await inHand(dm, tool);
      assert.equal(await isOn(dm, tool, option), false, `${option} came back on`);
    }
    for (const tool of ["Pin", "Add token"]) {
      await pickTool(dm, tool);
      await reload(dm);
      await inHand(dm, "Select");
    }
    await pickTool(dm, "Draw");
    await pickOption(dm, "Draw", "Drawing tool", "Arrow");
    await dm.evaluate(() => sessionStorage.setItem("e2e.spoil", JSON.stringify(['"mode":"arrow"', '"mode":"spiral"'])));
    await reload(dm);
    await inHand(dm, "Select");
    await pickTool(dm, "Draw");
    assert.equal(await choiceIn(dm, "Draw", "Drawing tool"), "Pen");
    await pickTool(dm, "Select");
  });

  test("rk-8. Pat's phone comes back with the area's shape, and nobody's area on the map", async () => {
    const pat = await patContext.newPage();
    patConsole.attach(pat);
    await patSocket.attach(patContext, pat);
    await openPage(pat, `${server.origin}/r/${run.roomId}`);
    await here(pat);
    await pickTool(pat, "Area");
    await pickOption(pat, "Area", "Shape", "Line");
    await reload(pat);
    await inHand(pat, "Area");
    assert.match(await choiceIn(pat, "Area", "Shape"), /^Line/);
    await shots.take(pat, "rk-8-phone");
    await pat.close();
  });

  test("rk-8. one of the room's images comes back as the stamp to place while the room has it, and gives Select once it is deleted", async () => {
    await show("squares");
    const headers = { Origin: server.origin };
    const base = `${server.origin}/api/rooms/${run.roomId}/assets`;
    const made = await dmContext.request.put(`${base}?kind=token`, { headers: { ...headers, "content-type": "image/webp" }, data: readFileSync(new URL("../public/stamps/chest.webp", import.meta.url)) });
    assert.ok(made.ok(), await made.text());
    const { id } = (await made.json()) as { id: string };
    await pickTool(dm, "Map builder");
    await pickOption(dm, "Map builder", "Builder mode", "Stamp");
    await optionsOf(dm, "Map builder").getByRole("button", { name: /stamp to place$|Choose another stamp$/ }).first().click();
    await dm.getByRole("dialog", { name: "Stamps" }).getByRole("button", { name: "Room image", exact: true }).click();
    const chosen = optionsOf(dm, "Map builder").getByRole("button", { name: /^Placing Room image/ }).first();
    await chosen.waitFor();
    await reload(dm);
    await inHand(dm, "Map builder");
    await chosen.waitFor();

    const gone = await dmContext.request.post(`${base}/delete`, { headers, data: { ids: [id] } });
    assert.ok(gone.ok(), await gone.text());
    await reload(dm);
    await inHand(dm, "Select");
    await pickTool(dm, "Map builder");
    await optionsOf(dm, "Map builder").getByRole("button", { name: "Choose a stamp to place" }).first().waitFor();
    await pickTool(dm, "Select");
  });

  test("rk-8. a player whose drawing was turned off comes back with the eraser for their own drawing, and nothing says that it was turned off now", async () => {
    const pat = await patContext.newPage();
    patConsole.attach(pat);
    await ops.send({ t: "room.update", settings: { playersDraw: "all" } });
    await openPage(pat, `${server.origin}/r/${run.roomId}`);
    await here(pat);
    await pickTool(pat, "Draw");
    await pickOption(pat, "Draw", "Drawing tool", "Line");
    const canvas = await mapCanvasBox(pat);
    const [x, y] = [canvas.x + canvas.width / 2, canvas.y + canvas.height / 2];
    await pat.mouse.move(x - 40, y);
    await pat.mouse.down();
    await pat.mouse.move(x + 40, y, { steps: 6 });
    await pat.mouse.up();
    await waitFor("Pat's line", () => Object.values(dmSocket.state?.drawings ?? {}).some((d) => d?.ownerId === run.patId) || null);
    const turnedOff = pat.getByText("The DM turned off drawing for you.").first();
    await ops.send({ t: "room.update", settings: { playersDraw: "none" } });
    await turnedOff.waitFor();
    // Taken away, Draw gives Select, and the eraser is there for what Pat drew.
    await pickTool(pat, "Draw");
    const eraser = optionsOf(pat, "Draw").getByRole("button", { name: "Clear mine" }).first();
    await eraser.waitFor();
    await turnedOff.waitFor({ state: "detached" });
    await reload(pat);
    await inHand(pat, "Draw");
    await eraser.waitFor();
    await pat.waitForTimeout(1_000);
    await inHand(pat, "Draw");
    assert.equal(await turnedOff.count(), 0, "the page says that it was turned off as it comes back");
    await shots.take(pat, "rk-8-eraser");
    await ops.send({ t: "room.update", settings: { playersDraw: "all" } });
    await pat.close();
  });

  const press = (tool: string, name: string) => () => pressOption(dm, tool, name);
  const corners = async () => {
    for (const cell of [{ x: 13, y: 4 }, { x: 18, y: 4 }, { x: 18, y: 9 }]) await tapCell(dm, cell);
  };
  /** Each ending of the design's 4.2, and how Dana ends it here: by its button, or by another tool. */
  const begun: readonly { what: string; until: string; begin(): Promise<void>; end(): Promise<void> }[] = [
    {
      what: "an area aimed",
      until: "place or cancel your area",
      async begin() {
        await pickTool(dm, "Area");
        await pickOption(dm, "Area", "Shape", "Cone");
        await dragCells(dm, { x: 13, y: 5 }, { x: 18, y: 5 });
      },
      end: press("Area", "Place"),
    },
    {
      what: "a trap's area aimed",
      until: "save or cancel the trap's area",
      async begin() {
        await pickTool(dm, "Trap");
        await tapCell(dm, { x: 4, y: 12 });
        const pane = dm.getByRole("dialog", { name: "Edit trap" });
        await pane.waitFor();
        const targets = pane.getByRole("button", { name: /^Targets/ }).first();
        if ((await targets.getAttribute("aria-expanded")) !== "true") await targets.click();
        await pane.getByRole("radiogroup", { name: "Targets" }).getByRole("radio", { name: "Everyone in an area" }).click();
        await pane.getByRole("button", { name: "Place the area", exact: true }).click();
        await optionsOf(dm, "Area").waitFor();
        await tapCell(dm, { x: 14, y: 12 });
      },
      end: press("Area", "Cancel"),
    },
    {
      what: "a room's corners",
      until: "close or cancel your room",
      async begin() {
        await pickTool(dm, "Map builder");
        await pickOption(dm, "Map builder", "Builder mode", "Shape room");
        await corners();
      },
      end: press("Map builder", "Cancel"),
    },
    {
      what: "a wall line's points",
      until: "finish or cancel your wall line",
      async begin() {
        await show("hexRows");
        await pickTool(dm, "Map builder");
        await pickOption(dm, "Map builder", "Builder mode", "Walls and doors");
        await pickOption(dm, "Map builder", "Edge", "Wall");
        await corners();
      },
      end: press("Map builder", "Done"),
    },
    {
      what: "Add a wing's pane",
      until: "add your wing or close its pane",
      async begin() {
        await show("squares");
        await pickTool(dm, "Map builder");
        await pickOption(dm, "Map builder", "Builder mode", "Add a wing");
        await dragWorld(dm, { x: 12.5, y: 2.5 }, { x: 27.5, y: 17.5 });
        // The room's east wall.
        const wall = await pagePoint(dm, { x: 9, y: 5.5 });
        await dm.mouse.click(wall.x, wall.y);
        await pressOption(dm, "Map builder", "Generate a wing");
        await dm.getByRole("button", { name: "Add the wing" }).waitFor();
      },
      end: () => dm.locator("[data-wing-pane]").getByRole("button", { name: "Close", exact: true }).click(),
    },
    {
      what: "a fog shape's corners",
      until: "close your fog shape or undo its corners",
      async begin() {
        await pickTool(dm, "Fog");
        await pickOption(dm, "Fog", "Shape", "Polygon");
        await corners();
      },
      end: press("Fog", "Close shape"),
    },
    {
      what: "a drawn shape's corners",
      until: "finish or cancel your shape",
      async begin() {
        await pickTool(dm, "Draw");
        await pickOption(dm, "Draw", "Drawing tool", "Shape");
        await corners();
      },
      end: () => pickTool(dm, "Select"),
    },
    {
      what: "a character that waits for its tap",
      until: "place or cancel your token",
      async begin() {
        const characters = await panel("Characters");
        await characters.getByRole("button", { name: /^Thorn/ }).first().click();
        await characters.getByRole("button", { name: /^Place a token/ }).first().click();
        await optionsOf(dm, "Add token").waitFor();
      },
      end: press("Add token", "Cancel"),
    },
    {
      what: "a journal page's pin that waits for its tap",
      until: "place or cancel your pin",
      async begin() {
        const journal = await panel("Journal");
        await journal.getByRole("button", { name: /^Lore/ }).first().click();
        await journal.getByRole("button", { name: "Pin to the map", exact: true }).click();
        await optionsOf(dm, "Pin").waitFor();
      },
      end: () => dm.keyboard.press("Escape"),
    },
  ];

  for (const { what, until, begin, end } of begun) {
    test(`rk-9. ${what} holds the update's reload until it is done`, async () => {
      await begin();
      const { loads } = update;
      await updated();
      await notice().waitFor();
      assert.equal(await notice().innerText(), `RaccoonVTT was updated. This page reloads once you ${until}.`);
      await dm.waitForTimeout(PAST_THE_NOTE_MS);
      assert.equal(update.loads, loads, "the page reloaded over it");
      await shots.take(dm, `rk-9-${until.replaceAll(" ", "-").replaceAll("'", "")}`);
      await end();
      await waitFor("the page to reload", () => update.loads === loads + 1 || null, 20_000);
      update.script = null;
      await here(dm);
      await notice().waitFor({ state: "detached" });
    });
  }

  test("rk-9. a row tucked away, and one under a phone's sheet, is there again to end the work", async () => {
    await pickTool(dm, "Draw");
    await pickOption(dm, "Draw", "Drawing tool", "Shape");
    await corners();
    const finish = optionsOf(dm, "Draw").getByRole("button", { name: "Finish", exact: true });
    await dm.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Draw", exact: true }).first().click();
    await finish.waitFor({ state: "hidden" });
    const { loads } = update;
    await updated();
    await notice().waitFor();
    await finish.waitFor();

    await dm.setViewportSize(PHONE);
    await restingCamera(dm);
    const sheet = dm.locator("dialog[data-rvtt-sheet][open]");
    // The panel beside the map comes along as a sheet, or Panels brings it back, or Panels lists them all.
    if (!(await sheet.isVisible())) {
      await dm.locator('button[title="Panels"]').click();
      const dice = dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Dice/ });
      await sheet.or(dice).first().waitFor();
      if (await dice.isVisible()) await dice.click();
    }
    await sheet.getByText(/^RaccoonVTT was updated\. This page reloads once you finish or cancel your shape\.$/).waitFor();
    await finish.waitFor({ state: "hidden" });
    await sheet.getByRole("button", { name: /^Close/ }).first().click();
    await finish.click();
    await waitFor("the page to reload", () => update.loads === loads + 1 || null, 20_000);
    update.script = null;
    await here(dm);
    await dm.setViewportSize(DESK);
  });

  test("rk-9. the notice with Fog's ending is in line, and Reload now in reach, at three windows and two interface sizes", async () => {
    const lines: string[] = [];
    for (const scale of [1, 1.3]) {
      await dm.setViewportSize(DESK);
      await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reload(dm);
      await pickTool(dm, "Fog");
      await pickOption(dm, "Fog", "Shape", "Polygon");
      await tapCell(dm, { x: 14, y: 9 });
      await updated();
      await notice().waitFor();
      for (const size of [DESK, PHONE, LEAST]) {
        const at = `${size.width}x${size.height} at ${scale * 100}%`;
        await dm.setViewportSize(size);
        await restingCamera(dm);
        // The Journal's page of the step before may come along as a sheet, which takes the notice from the map.
        const sheet = dm.locator("dialog[data-rvtt-sheet][open]");
        if (await sheet.isVisible()) await sheet.getByRole("button", { name: /^Close/ }).first().click();
        await sheet.waitFor({ state: "detached" });
        const box = dm.locator("[data-rvtt-lasting]");
        await shots.take(dm, `rk-9-fog-${size.width}-${scale * 100}`);
        lines.push(...alignmentLines(await measureAlignment(box), `the notice at ${at}`));
        if (!(await wholeInReach(box.getByRole("button", { name: "Reload now", exact: true }).first()))) lines.push(`Reload now is cut or covered at ${at}`);
      }
      update.script = null;
    }
    assert.deepEqual(lines, []);
  });

  test("rk-9. with no scene open a character that waits for its tap holds nothing, and Cancel lets go of it", async () => {
    await dm.setViewportSize(DESK);
    await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await underSnapshotBudget(1);
    noScene = true;
    await dm.reload();
    await dm.getByText("Create a scene to get started.", { exact: true }).waitFor();
    const characters = await panel("Characters");
    const place = characters.getByRole("button", { name: /^Place a token/ }).first();
    // Thorn's page may have come back open from the step before.
    const thorn = characters.getByRole("button", { name: /^Thorn/ }).first();
    await place.or(thorn).first().waitFor();
    if (!(await place.isVisible())) await thorn.click();
    const wait = async () => {
      await place.click();
      await optionsOf(dm, "Add token").getByRole("button", { name: "Cancel", exact: true }).waitFor();
    };
    await wait();
    await pressOption(dm, "Add token", "Cancel");
    await inHand(dm, "Select");
    await wait();
    const { loads } = update;
    await updated();
    await waitFor("the page to reload", () => update.loads === loads + 1 || null, 20_000);
    update.script = null;
    await dm.getByText("Create a scene to get started.", { exact: true }).waitFor();
    noScene = false;
  });

  test("no page logged an error", () => {
    assert.deepEqual([dmConsole.errors, patConsole.errors], [[], []]);
  });
});
