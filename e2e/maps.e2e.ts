import { pointerText } from "./helpers/pointerText.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page, type Response } from "playwright-core";
import sharp from "sharp";
import type { BuildChunk, RoomState, Scene, Stamp } from "#shared/model.ts";
import { drawMap } from "../client/features/grid/synthetic.ts";
import { uvttFile } from "../client/features/uvtt/synthetic.ts";
import { LEAVE_PLAYERS_ASK } from "#shared/limits.ts";
import { STARTER_STAMPS } from "#shared/starterStamps.ts";
import { retainedGrid, starterMapScene } from "../client/features/starter/mapScene.ts";
import { PALETTES } from "../client/lib/theme.ts";
import { ConsoleWatch, dragWorld, openSceneGroup, openSideTab, pickOption, pickTool, pressFit, pressOption, Shots, sideTabName, SocketWatch, startServer, tapCell, movePlayersLine, waitFor, type Server, newSceneFromVtt, leaveNewScene, openNewScene, openSceneMenu, askSceneDelete, sceneGroup, sceneGroupFold } from "./harness.ts";
import { PRESS_AGAIN_MS } from "../client/lib/pressAgain.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { undoSetup } from "./helpers/undoScope.ts";
import { pickPhase } from "./helpers/viewMenu.ts";
import { assetRow, chooseStarterWork, starterWork } from "./starterPick.ts";

/**
 * The v1 wave 3 run (docs/design/design-v1-maps-vision.md section 3): the real
 * server serving the production build, a DM on a desktop and a player on a
 * phone. The DM imports a Universal VTT file written here, switches its map
 * between two phases with the player watching, stamps the map, and
 * duplicates the scene. Every frame the player receives is kept, to check
 * that nothing meant for the DM alone (the other phase, lights, a DM-only
 * stamp, a stamp under fog, the copy) ever reaches it.
 *
 * It runs with `pnpm test:e2e`, after the smoke run, on its own port so the
 * two never share one. The environment variables are the smoke run's
 * (smoke.e2e.ts), and E2E_PORT plus one is this run's port.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 1;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

/**
 * The synthetic map: 10 by 8 squares of 50 px, its origin half a square
 * into the grid on both axes, so the scene also covers the partial square
 * before the image (11 by 9) and the image starts at world 0.5.
 */
const UVTT = { file: "Sunken_keep.dd2vtt", name: "Sunken keep", cols: 10, rows: 8, ppg: 50, origin: 0.5 };
const PHASE = { file: "Blazing_inferno.png", name: "Blazing inferno" };

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-maps-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let playerContext: BrowserContext;
let dm: Page;
let player: Page;
const dmSocket = new SocketWatch("dm");
const playerSocket = new SocketWatch("player");
const dmConsole = new ConsoleWatch("dm");
const playerConsole = new ConsoleWatch("player");

const run = {
  roomId: "",
  roomName: `E2E maps ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  sceneId: "",
  bounds: { w: 0, h: 0 },
  dayAssetId: "",
  fireAssetId: "",
  firePhaseId: "",
  lightId: "",
  stampId: "",
  hiddenStampId: "",
  copyId: "",
  dmLink: "",
};

/** Flagstones drawn here in one tint, so no art is downloaded and the two phases look different. */
async function makeImage(cols: number, rows: number, ppg: number, tint: [number, number, number]): Promise<Buffer> {
  const width = cols * ppg;
  const height = rows * ppg;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const grout = x % ppg < 2 || y % ppg < 2;
      const shade = (Math.floor(x / ppg) + Math.floor(y / ppg)) % 2 === 0 ? 1 : 0.85;
      for (let c = 0; c < 3; c++) pixels[i + c] = grout ? 30 : Math.round(tint[c]! * shade);
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

type P = { x: number; y: number };

/**
 * A Universal VTT file as Dungeondraft writes one (section 3.1's keys), in
 * file squares. A room along grid lines from (1, 1) to (9, 7), a door in its
 * north wall, a window in its south wall, one wall off the grid, and a light.
 * `lit` gives it a night's ambient light and lights of its own instead.
 */
async function writeUvtt(file: string, lit?: { ambient: string; lights: P[] }): Promise<void> {
  const image = await makeImage(UVTT.cols, UVTT.rows, UVTT.ppg, [150, 140, 120]);
  const portal = (a: P, b: P, closed: boolean) => ({
    position: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    bounds: [a, b],
    rotation: 0,
    closed,
    freestanding: false,
  });
  const content = {
    format: 0.3,
    resolution: { map_origin: { x: UVTT.origin, y: UVTT.origin }, map_size: { x: UVTT.cols, y: UVTT.rows }, pixels_per_grid: UVTT.ppg },
    line_of_sight: [
      [
        { x: 1, y: 1 },
        { x: 9, y: 1 },
        { x: 9, y: 7 },
        { x: 1, y: 7 },
        { x: 1, y: 1 },
      ],
      [
        { x: 2, y: 5 },
        { x: 4, y: 6 },
      ],
    ],
    objects_line_of_sight: [],
    portals: [portal({ x: 4, y: 1 }, { x: 5, y: 1 }, true), portal({ x: 6, y: 7 }, { x: 7, y: 7 }, false)],
    environment: { baked_lighting: true, ambient_light: lit?.ambient ?? "ffffffff" },
    lights: (lit?.lights ?? [{ x: 5.5, y: 4.5 }]).map((position) => ({ position, range: 4, intensity: 1, color: "ffeccd8b", shadows: true })),
    image: image.toString("base64"),
  };
  writeFileSync(file, JSON.stringify(content));
}

function sceneOf(state: RoomState | null, id: string): Scene | undefined {
  return state?.scenes[id];
}

function chunksOf(state: RoomState | null, sceneId: string): BuildChunk[] {
  return Object.values(state?.buildChunks ?? {}).filter((c): c is BuildChunk => !!c && c.sceneId === sceneId);
}

function stampsOf(state: RoomState | null, sceneId: string): Stamp[] {
  return Object.values(state?.stamps ?? {}).filter((s): s is Stamp => !!s && s.sceneId === sceneId);
}

/**
 * Line up grid's box as the map draws it (features/grid/GridLayer.tsx, the
 * rectangle with the faint yellow fill), in world squares, with the
 * camera of its stage and the canvas's size, or null while none is drawn.
 */
function gridBox(page: Page) {
  return page.evaluate(() => {
    type Node = { x(): number; y(): number; width(): number; fill(): unknown };
    type KStage = { x(): number; y(): number; scaleX(): number; width(): number; height(): number; find(selector: string): Node[] };
    const konva = (globalThis as unknown as { Konva?: { stages: KStage[] } }).Konva;
    for (const stage of konva?.stages ?? []) {
      const box = stage.find("Rect").find((r) => r.fill() === "rgba(247, 223, 0, 0.08)");
      if (box) return { x: box.x(), y: box.y(), size: box.width(), stageX: stage.x(), stageY: stage.y(), scale: stage.scaleX(), width: stage.width(), height: stage.height() };
    }
    return null;
  });
}

/** A scene's edges and free walls in a form two scenes can be compared by. */
function wallsOf(state: RoomState | null, sceneId: string): { edges: Record<string, unknown>; free: unknown[] } {
  const edges: Record<string, unknown> = {};
  const free: unknown[] = [];
  for (const chunk of chunksOf(state, sceneId)) {
    Object.assign(edges, chunk.edges);
    free.push(...(chunk.walls ?? []));
  }
  return { edges, free };
}

/** Waits for the page to fetch an asset's image, whichever variant its device draws. */
function imageLoaded(page: Page, assetId: string) {
  return page.waitForResponse((r) => new RegExp(`/api/assets/${assetId}/(full|mobile)$`).test(r.url()) && r.ok(), { timeout: 30_000 });
}

/** What the player's projection says about a scene it must not see the DM's side of. */
function assertNoDmFields(scene: Scene | undefined): void {
  assert.ok(scene, "the player has no scene");
  for (const key of ["phases", "phaseId", "phaseGrid", "folder", "thumb"] as const) assert.equal(key in scene, false, `the player received the scene's ${key}`);
}

describe("raccoon-vtt maps run", { timeout: 300_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    playerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    dm = await dmContext.newPage();
    player = await playerContext.newPage();
    dmConsole.attach(dm);
    playerConsole.attach(player);
    await dmSocket.attach(dmContext, dm);
    await playerSocket.attach(playerContext, player);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, playerConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("1. the DM creates a room and a player joins from a phone", async () => {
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
    run.dmLink = link;
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);

    // A new device is answered 403 by GET /me before it joins, which Chrome logs.
    playerConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByLabel("Player password").fill(run.password);
    await player.getByRole("button", { name: "Next" }).click();
    await player.getByLabel("Your name").fill("Pat");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await waitFor("the player's snapshot", () => playerSocket.state);
    playerConsole.allow = [];
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("2. the DM imports a Universal VTT file and gets its image, walls, doors and light", async () => {
    const file = path.join(work, UVTT.file);
    await writeUvtt(file);
    await openSideTab(dm, "Scenes");
    const picker = await newSceneFromVtt(dm);
    // LP23-B-IMPORT-1: the entry names every exporter the import reads, Arkenforge's outline doors included (FEATURES.md).
    await dm.getByText("A map from Dungeondraft, Dungeon Alchemist, Arkenforge or DungeonFog (.dd2vtt, .uvtt or .df2vtt), with its walls, doors and lights.", { exact: true }).waitFor();
    await picker.setInputFiles(file);
    const dialog = dm.getByRole("dialog", { name: "Import a Universal VTT map" });
    await dialog.getByText("11 × 9 squares, 500 × 400 pixels.").waitFor({ timeout: 30_000 });
    await dialog.getByText("27 walls (26 on the grid, 1 free), 1 door, 1 window, 1 light.").waitFor();
    assert.equal(await dialog.getByLabel("Scene name").inputValue(), UVTT.name);
    // A new room starts new scenes on Explore. This run reveals by hand, as an import under fog did before Players see.
    const playersSee = dialog.getByRole("radiogroup", { name: "Players see", exact: true });
    assert.equal(await playersSee.getByRole("radio", { name: "Explore", exact: true }).isChecked(), true);
    await playersSee.getByRole("radio", { name: "Reveal by hand", exact: true }).check();
    await shots.take(dm, "maps-uvtt-summary");

    // Kept here, since the browser's own list of what a page loaded ends at 250 entries, fewer than this page has by now.
    const images: string[] = [];
    const keep = (r: Response) => void (r.ok() && r.url().includes("/api/assets/") && images.push(new URL(r.url()).pathname));
    dm.on("response", keep);
    const sceneIds = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await dialog.getByRole("button", { name: "Create scene" }).click();
    await dialog.waitFor({ state: "detached", timeout: 60_000 });
    const scene = await waitFor("the imported scene", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s && !sceneIds.has(s.id)), 30_000);
    run.sceneId = scene.id;
    run.bounds = scene.bounds;
    assert.equal(scene.name, UVTT.name);
    assert.deepEqual(scene.bounds, { w: 11, h: 9 }, "the scene covers the partial square before the image");
    assert.equal(scene.autoWalls, "off", "an import brings its own walls");
    assert.equal(scene.gridFromFile, true, "and keeps a mark that its grid came with the file");
    assert.equal(scene.fogEnabled, true);
    assert.ok(scene.map, "the scene has no map image");
    run.dayAssetId = scene.map.assetId;
    assert.deepEqual({ w: scene.map.widthPx, h: scene.map.heightPx, cellPx: scene.map.cellPx }, { w: 500, h: 400, cellPx: UVTT.ppg });
    assert.deepEqual(scene.map.originPx, { x: -UVTT.origin * UVTT.ppg, y: -UVTT.origin * UVTT.ppg });

    await waitFor("the DM on the imported scene", () => dmSocket.you?.sceneId === run.sceneId || null, 30_000);
    const walls = await waitFor("the imported walls", () => {
      const w = wallsOf(dmSocket.state, run.sceneId);
      return Object.keys(w.edges).length === 28 && w.free.length === 1 ? w : null;
    });
    const kinds = Object.values(walls.edges).map((f) => (f as { kind: string }).kind);
    assert.equal(kinds.filter((k) => k === "wall").length, 26);
    assert.deepEqual(walls.edges["4,1,n"], { kind: "door", state: "closed", secret: false, discovered: false });
    assert.deepEqual(walls.edges["6,7,n"], { kind: "window" });
    // The north wall's east end lies on the scene's own grid line, not past it.
    assert.deepEqual(walls.edges["9,1,w"], { kind: "wall" });
    const free = walls.free[0] as { a: [number, number]; b: [number, number]; f: { kind: string } };
    assert.deepEqual([free.a, free.b, free.f.kind], [[2, 5], [4, 6], "wall"]);
    const lights = Object.values(dmSocket.state?.lights ?? {}).filter((l) => l?.sceneId === run.sceneId);
    assert.equal(lights.length, 1);
    run.lightId = lights[0]!.id;
    assert.deepEqual({ x: lights[0]!.x, y: lights[0]!.y, bright: lights[0]!.bright, dim: lights[0]!.dim }, { x: 5.5, y: 4.5, bright: 10, dim: 10 });

    // The image draws on the DM's map. Its row in the panel shows the map's own thumbnail meanwhile.
    const image = new RegExp(`^/api/assets/${run.dayAssetId}/(full|mobile)$`);
    await waitFor("the map image on the DM's page", () => images.some((url) => image.test(url)) || null);
    dm.off("response", keep);
    await shots.take(dm, "maps-uvtt-imported");
  });

  test("3. the grid settings offer no square counts for a grid that starts before the image", async () => {
    // Counting assumes squares from the image's corner, which would slide this map half a square under its walls.
    await (await openSceneGroup(dm.getByRole("tabpanel", { name: "Scenes" }), "Map and grid")).getByRole("button", { name: "Line up the grid" }).waitFor();
    assert.equal(await dm.getByLabel("Squares across the image").count(), 0);
    assert.equal(await dm.getByText("Those counts make squares that are not square", { exact: false }).count(), 0);
  });

  test("4. the player moves to the imported scene and gets its image, but none of its walls before a reveal, and never its light", async () => {
    const loaded = imageLoaded(player, run.dayAssetId);
    await (await movePlayersLine(dm, UVTT.name)).click();
    await waitFor("the player on the imported scene", () => playerSocket.state?.meta.playerSceneId === run.sceneId || null);
    await loaded;
    // A player holds the build only on ground they have seen (map discovery, decision 1), and this scene reveals by hand.
    assert.deepEqual(wallsOf(playerSocket.state, run.sceneId), { edges: {}, free: [] }, "walls under fog reached the player");
    assert.equal(playerSocket.everSaw('"4,1,n"'), false, "the door under fog reached the player");
    assert.equal(Object.keys(playerSocket.state?.lights ?? {}).length, 0);
    assert.equal(playerSocket.everSaw(run.lightId), false, "a light reached the player");
    assertNoDmFields(sceneOf(playerSocket.state, run.sceneId));
    await shots.take(player, "maps-player-imported-fogged");
  });

  test("5. a second map phase never reaches the player until it shows, and then only as the map", async () => {
    const file = path.join(work, PHASE.file);
    writeFileSync(file, await makeImage(UVTT.cols, UVTT.rows, UVTT.ppg, [220, 90, 40]));
    await (await openSceneGroup(dm.getByRole("tabpanel", { name: "Scenes" }), "Map and grid")).getByRole("button", { name: "Add a phase", exact: true }).setInputFiles(file);
    const scene = await waitFor("two phases", () => {
      const s = sceneOf(dmSocket.state, run.sceneId);
      return s?.phases?.length === 2 ? s : null;
    }, 30_000);
    const fire = scene.phases!.find((p) => p.name === PHASE.name);
    assert.ok(fire, `no phase named ${PHASE.name}`);
    run.fireAssetId = fire.assetId;
    run.firePhaseId = fire.id;
    assert.equal(scene.phases![0]!.name, "Day");
    assert.equal(scene.map?.assetId, run.dayAssetId, "adding a phase does not switch to it");

    // The player has nothing of it, and cannot fetch its image ahead of time.
    await dm.getByRole("radiogroup", { name: "Show a phase" }).waitFor();
    assert.equal(playerSocket.everSaw(run.fireAssetId), false, "the other phase's image reached the player");
    assert.equal(playerSocket.everSaw(PHASE.name), false, "the other phase's name reached the player");
    const early = await playerContext.request.get(`${server.origin}/api/assets/${run.fireAssetId}/mobile`);
    assert.equal(early.ok(), false, "the player could fetch a phase that is not showing");

    const loaded = imageLoaded(player, run.fireAssetId);
    await dm.getByRole("radiogroup", { name: "Show a phase" }).getByRole("radio", { name: PHASE.name, exact: true }).click();
    await waitFor("the player's map to switch", () => sceneOf(playerSocket.state, run.sceneId)?.map?.assetId === run.fireAssetId || null);
    await loaded;
    // The DM's socket hears the switch on its own, in no set order with the player's.
    const dmScene = await waitFor("the DM's phase to switch", () => {
      const s = sceneOf(dmSocket.state, run.sceneId);
      return s?.phaseId === run.firePhaseId ? s : null;
    });
    assert.equal(dmScene.map?.cellPx, UVTT.ppg, "the grid stays on the same cells");
    assertNoDmFields(sceneOf(playerSocket.state, run.sceneId));
    assert.equal(playerSocket.everSaw(PHASE.name), false, "a phase's name reached the player");
    assert.equal(playerSocket.everSaw("phaseGrid"), false);
    await shots.take(dm, "maps-phase-switched");
    await shots.take(player, "maps-player-phase-switched");

    // Back to day from the DM menu.
    await pickPhase(dm, "Day");
    await waitFor("the player's map back to day", () => sceneOf(playerSocket.state, run.sceneId)?.map?.assetId === run.dayAssetId || null);
    assert.equal(playerSocket.everSaw(PHASE.name), false);
  });

  test("6. a stamp reaches the player once its cell is revealed, and a DM-only one never does", async () => {
    await dm.getByRole("button", { name: "Map builder" }).click();
    await pickOption(dm, "Map builder", "Builder mode", "Stamp");
    await dm.getByRole("button", { name: /Choose a stamp/ }).click();
    const picker = dm.getByRole("dialog", { name: "Stamps" });
    await picker.getByLabel("Search stamps").fill("barrel");
    await picker.getByRole("button", { name: "Barrel", exact: true }).click();
    await picker.waitFor({ state: "detached" });
    await tapCell(dm, run.bounds, { x: 2, y: 2 });
    const stamp = await waitFor("the stamp in the DM's state", () => stampsOf(dmSocket.state, run.sceneId)[0]);
    run.stampId = stamp.id;
    assert.deepEqual({ x: stamp.x, y: stamp.y, art: stamp.art, visibility: stamp.visibility }, { x: 2.5, y: 2.5, art: { key: "barrel" }, visibility: "all" });
    // The scene starts fogged, so a stamp in fully fogged cells stays out of the player's data.
    // The DM's socket state holds only what the server sent, so the stamp is committed, and the player's frames went out with it.
    await dm.waitForTimeout(500);
    assert.equal(playerSocket.everSaw(run.stampId), false, "a stamp under fog reached the player");

    await dm.getByRole("button", { name: "Fog", exact: true }).click();
    await dragWorld(dm, run.bounds, { x: 1, y: 1 }, { x: 5, y: 5 });
    await dm.getByRole("button", { name: /^Reveal to players \(1\)$/ }).click();
    await waitFor("the stamp in the player's state", () => playerSocket.state?.stamps[run.stampId]);
    // The revealed cells bring the walls and the door beside them, as the DM has them, and nothing past them.
    const held = await waitFor("the door in the player's state", () => {
      const w = wallsOf(playerSocket.state, run.sceneId);
      return w.edges["4,1,n"] ? w : null;
    });
    const all = wallsOf(dmSocket.state, run.sceneId);
    for (const [key, value] of Object.entries(held.edges)) assert.deepEqual(value, all.edges[key], `the player's ${key} is not the DM's`);
    assert.equal(held.edges["6,7,n"], undefined, "the window past the revealed cells reached the player");
    assert.equal(held.edges["9,1,w"], undefined, "a wall past the revealed cells reached the player");
    // The fixture's one free wall, (2, 5) to (4, 6), lies in row 5 and meets the revealed cells only at a point, which holds no cell of it.
    assert.equal(held.free.length, 0, "a free wall past the revealed cells reached the player");
    await shots.take(player, "maps-player-stamp");

    // DM only takes it from the player, and its duplicate is DM only from the start.
    await dm.getByRole("button", { name: "Map builder" }).click();
    await pickOption(dm, "Map builder", "Builder mode", "Stamp");
    await tapCell(dm, run.bounds, { x: 2, y: 2 });
    await pressOption(dm, "Map builder", "DM only");
    await waitFor("the stamp to leave the player's state", () => (playerSocket.state?.stamps[run.stampId] ? null : true));
    await pressOption(dm, "Map builder", "Duplicate");
    const hidden = await waitFor("the duplicate", () => stampsOf(dmSocket.state, run.sceneId).find((s) => s.id !== run.stampId));
    run.hiddenStampId = hidden.id;
    assert.equal(hidden.visibility, "dm");
    await pressOption(dm, "Map builder", "Done");
    await dm.getByRole("button", { name: "Select", exact: true }).click();
    await dm.waitForTimeout(500);
    assert.equal(playerSocket.everSaw(run.hiddenStampId), false, "a DM-only stamp reached the player");
    assert.equal(Object.keys(playerSocket.state?.stamps ?? {}).length, 0);
    await shots.take(dm, "maps-dm-stamps");
  });

  test("7. the DM duplicates the scene, which the player never receives", async () => {
    const original = wallsOf(dmSocket.state, run.sceneId);
    const before = sceneOf(dmSocket.state, run.sceneId)!;
    await openSideTab(dm, "Scenes");
    await (await openSceneMenu(dm, UVTT.name)).getByRole("menuitem", { name: /^Duplicate…/ }).click();
    await dm.getByRole("button", { name: "Duplicate", exact: true }).click();
    const copy = await waitFor("the copy", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.name === `${UVTT.name} (copy)`), 30_000);
    run.copyId = copy.id;
    await waitFor("the DM on the copy", () => dmSocket.you?.sceneId === run.copyId || null, 30_000);
    assert.deepEqual(copy.map, before.map);
    assert.deepEqual(copy.phases, before.phases);
    assert.deepEqual(copy.phaseGrid, before.phaseGrid);
    assert.equal(copy.autoWalls, "off");
    const walls = await waitFor("the copy's walls", () => {
      const w = wallsOf(dmSocket.state, run.copyId);
      return Object.keys(w.edges).length > 0 ? w : null;
    });
    assert.deepEqual(walls, original, "the copy has the original's walls, doors and window");
    const lights = Object.values(dmSocket.state?.lights ?? {}).filter((l) => l?.sceneId === run.copyId);
    assert.equal(lights.length, 1);
    assert.notEqual(lights[0]!.id, run.lightId, "a copied light gets its own ID");
    const stamps = stampsOf(dmSocket.state, run.copyId);
    assert.equal(stamps.length, 2);
    assert.ok(stamps.every((s) => s.id !== run.stampId && s.id !== run.hiddenStampId), "copied stamps get their own IDs");
    await shots.take(dm, "maps-duplicated");

    // Leaving the changed original draws its thumbnail. Neither it nor the copy reaches the player.
    const thumb = await waitFor("the original's thumbnail", () => sceneOf(dmSocket.state, run.sceneId)?.thumb, 30_000);
    await dm.waitForTimeout(500);
    assert.equal(playerSocket.everSaw(run.copyId), false, "the copy reached the player");
    assert.equal(playerSocket.everSaw(thumb), false, "a thumbnail reached the player");
    assertNoDmFields(sceneOf(playerSocket.state, run.sceneId));
    assert.deepEqual(Object.keys(playerSocket.state?.scenes ?? {}), [run.sceneId]);
  });

  test("lp69-assets-1. a map image the server's rate limit refuses is asked for once more after its Retry-After, and a second refusal says to slow down, not to check the connection", async () => {
    const assetPath = /\/api\/assets\/[^/]+\/(full|mobile)$/;
    /** A new phone of the player's, whose image requests meet 429 `refusals` times each before the server answers. */
    const phoneMeeting = async (refusals: number) => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await playerContext.storageState() });
      const page = await context.newPage();
      const asked = new Map<string, number>();
      await page.route(assetPath, async (route) => {
        const url = route.request().url();
        const n = (asked.get(url) ?? 0) + 1;
        asked.set(url, n);
        if (n <= refusals) await route.fulfill({ status: 429, headers: { "retry-after": "1" }, json: { error: "rate_limited" } });
        else await route.continue();
      });
      return { context, page, asked };
    };

    // One refusal: the image comes on the second ask, and nothing says it failed.
    const once = await phoneMeeting(1);
    try {
      const drawn = once.page.waitForResponse((r) => assetPath.test(r.url()) && r.ok(), { timeout: 30_000 });
      await once.page.goto(`${server.origin}/r/${run.roomId}`);
      await drawn;
      await once.page.getByRole("status", { name: "Connected" }).first().waitFor();
      assert.ok(once.asked.size > 0, "the player's scene asked for an image");
      // Each image's own retry comes a second after its refusal, so the first answer is not the last.
      await waitFor("every refused image asked for once more", () => ([...once.asked.values()].every((n) => n >= 2) ? true : null), 15_000);
      await once.page.waitForTimeout(2_000);
      for (const [url, n] of once.asked) assert.equal(n, 2, `${url} asked once more, not more`);
      assert.equal(await once.page.getByText("did not load", { exact: false }).count(), 0, "no failure toast");
    } finally {
      await once.context.close();
    }

    // Two refusals: one retry and no loop, and the toast names the cause.
    const twice = await phoneMeeting(99);
    try {
      await twice.page.goto(`${server.origin}/r/${run.roomId}`);
      await twice.page.getByText("The server asked this device to slow down. Reload in a minute.", { exact: false }).first().waitFor({ timeout: 30_000 });
      await twice.page.waitForTimeout(3_000);
      assert.ok(twice.asked.size > 0);
      for (const [url, n] of twice.asked) assert.equal(n, 2, `${url} asked twice and no third time`);
      assert.equal(await twice.page.getByText("Check your connection", { exact: false }).count(), 0);
      await shots.take(twice.page, "lp69-assets-slow-down");
    } finally {
      await twice.context.close();
    }
  });

  test("gd-a. a drawn grid is found on upload, Use default and Undo setup take it back, Find the grid finds it again, a map without one keeps the guess, and a Universal VTT scene is only offered the box", async () => {
    // Both maps are drawn here by code (client/features/grid/synthetic.ts), never art: noise, and on one
    // of them 70 px squares whose lines cross at (20, 35). Neither name gives a size.
    const DRAWN = { cellPx: 70, originPx: { x: 20, y: 35 }, bounds: { w: 19, h: 13 } };
    // initialMap's first guess for a 1400 x 1000 image: about 30 squares on the long side.
    const GUESS = { cellPx: 47, originPx: { x: 0, y: 0 }, bounds: { w: 29, h: 21 } };
    const write = async (file: string, grid: boolean) => {
      const px = drawMap({ width: 1400, height: 1000, seed: grid ? 3 : 4, art: [{ kind: "noise", scale: 60, amp: 70 }], noise: 4, ...(grid ? { grid: { cellPx: 70, origin: { x: 20, y: 35 }, opacity: 0.5, width: 2 } } : {}) });
      await sharp(Buffer.from(px.data), { raw: { width: px.width, height: px.height, channels: 1 } }).png().toFile(file);
    };
    const upload = async (file: string) => {
      const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
      await openSideTab(dm, "Scenes");
      await (await openNewScene(dm)).getByRole("radio", { name: "Map image", exact: true }).click();
      await dm.getByRole("button", { name: "Choose a map image" }).setInputFiles(file);
      await dm.getByRole("button", { name: "Upload and create" }).click();
      const scene = await waitFor("the new map scene", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 30_000);
      await waitFor("the DM on it", () => dmSocket.you?.sceneId === scene.id || null);
      return scene.id;
    };
    /** Whether the scene's grid is `want`: the size to a twentieth of a pixel, the lines to half a pixel. */
    const gridIs = (id: string, want: { cellPx: number; originPx: { x: number; y: number }; bounds: { w: number; h: number } }) => {
      const scene = sceneOf(dmSocket.state, id);
      const map = scene?.map;
      return (
        !!map &&
        Math.abs(map.cellPx - want.cellPx) < 0.05 &&
        Math.abs(map.originPx.x - want.originPx.x) < 0.5 &&
        Math.abs(map.originPx.y - want.originPx.y) < 0.5 &&
        scene.bounds.w === want.bounds.w &&
        scene.bounds.h === want.bounds.h
      );
    };
    const gridOptions = dm.getByRole("toolbar", { name: "Line up grid options" });
    // The line's tone (docs/design/design-v1-design-pass.md 2.4 rule 5): the success green only for a grid that was applied, the warning tone for a search that failed.
    const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
    const lineTone = (words: string) =>
      gridOptions
        .locator("[data-options-line]")
        .filter({ hasText: words })
        .evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { color: string } }).getComputedStyle(el).color);
    const drawn = path.join(work, "Drawn keep.png");
    const plain = path.join(work, "Plain field.png");
    await write(drawn, true);
    await write(plain, false);

    // On upload: the found grid is on the scene, sized to its squares, and Line up grid says so.
    const keep = await upload(drawn);
    await waitFor("the found grid on the scene", () => gridIs(keep, DRAWN) || null, 15_000);
    await dm.getByText("Found a grid of 70 px squares.").first().waitFor();
    assert.equal(await lineTone("Found a grid of 70 px squares."), rgb(PALETTES.dark.success), "a grid applied is not in the success green");
    await shots.take(dm, "maps-gd-found-on-upload");

    // Use default puts the first guess back.
    await gridOptions.getByRole("button", { name: "Use default", exact: true }).click();
    await waitFor("the guess back", () => gridIs(keep, GUESS) || null);

    // Find the grid, on a scene whose grid is wrong, finds it again. Grid calibration is Setup, so Undo setup takes it back in one step.
    await gridOptions.getByRole("button", { name: "Find the grid", exact: true }).click();
    await waitFor("the found grid again", () => gridIs(keep, DRAWN) || null, 15_000);
    await dm.getByText("Found a grid of 70 px squares.").first().waitFor();
    await undoSetup(dm);
    await waitFor("one undo back to the guess", () => gridIs(keep, GUESS) || null);

    // A map without a grid keeps the guess, and Line up grid asks for a box as before. The Scenes
    // panel's Find the grid, in its Map and grid settings, answers in Line up grid too.
    const field = await upload(plain);
    await dm.getByText("Drag a box over 3 by 3 squares of the art").first().waitFor();
    assert.ok(gridIs(field, GUESS), "a map without a grid keeps the first guess");
    await openSideTab(dm, "Scenes");
    await (await openSceneGroup(dm.getByRole("tabpanel", { name: "Scenes" }), "Map and grid")).getByRole("button", { name: "Find the grid", exact: true }).click();
    await dm.getByText("No grid found.", { exact: false }).first().waitFor({ timeout: 15_000 });
    assert.equal(await lineTone("No grid found."), rgb(PALETTES.dark.warning), "a search that found nothing is not in the warning tone");
    assert.ok(gridIs(field, GUESS), "finding no grid changes nothing");
    await shots.take(dm, "maps-gd-no-grid");

    // On the scene from the Universal VTT file, Find the grid only places the box, however sure, and says
    // the scene came with its own grid. Its art's grout runs from the image's corner, half a square off the file's grid.
    const fileGrid = sceneOf(dmSocket.state, run.sceneId)!.map!;
    await openSideTab(dm, "Scenes");
    const scenes = dm.getByRole("tabpanel", { name: "Scenes" });
    await scenes.getByRole("button", { name: new RegExp(`^${UVTT.name}(?! \\(copy\\))`) }).click();
    await waitFor("the DM on the imported scene", () => dmSocket.you?.sceneId === run.sceneId || null, 30_000);
    await (await openSceneGroup(scenes, "Map and grid")).getByRole("button", { name: "Find the grid", exact: true }).click();
    await dm.getByText("This scene came with its own grid.", { exact: false }).first().waitFor({ timeout: 15_000 });
    assert.deepEqual(sceneOf(dmSocket.state, run.sceneId)?.map, fileGrid, "the file's grid stays");
    await shots.take(dm, "maps-gd-own-grid");
  });

  test("uip3-a. Line up grid's box starts on the image of the scene the DM switches to, in the middle of its view, never where the last scene's view was", async () => {
    // gd-a left Line up grid open on the Universal VTT scene, 10 by 8 squares. The drawn keep is 29 by 21, so
    // the middle of its view lies past the small scene's image, where a box placed by the old view would land.
    const keep = Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.name === "Drawn keep");
    assert.ok(keep?.map, "gd-a's drawn keep");
    const gridOptions = dm.getByRole("toolbar", { name: "Line up grid options" });
    const scenes = dm.getByRole("tabpanel", { name: "Scenes" });
    for (const [id, card] of [
      [keep.id, /^Drawn keep/],
      [run.sceneId, new RegExp(`^${UVTT.name}(?! \\(copy\\))`)],
    ] as const) {
      await openSideTab(dm, "Scenes");
      await scenes.getByRole("button", { name: card }).click();
      await waitFor("the DM on the scene", () => dmSocket.you?.sceneId === id || null, 30_000);
      await gridOptions.waitFor();
      const map = sceneOf(dmSocket.state, id)!.map!;
      const image = { left: -map.originPx.x / map.cellPx, top: -map.originPx.y / map.cellPx, right: (map.widthPx - map.originPx.x) / map.cellPx, bottom: (map.heightPx - map.originPx.y) / map.cellPx };
      const box = await waitFor("Line up grid's box on this scene's image and in view", async () => {
        const b = await gridBox(dm);
        if (!b) return null;
        const mid = { x: b.x + b.size / 2, y: b.y + b.size / 2 };
        const onImage = mid.x > image.left && mid.x < image.right && mid.y > image.top && mid.y < image.bottom;
        const screen = { x: b.stageX + mid.x * b.scale, y: b.stageY + mid.y * b.scale };
        const inView = screen.x > 0 && screen.x < b.width && screen.y > 0 && screen.y < b.height;
        return onImage && inView ? { ...b, mid } : null;
      }, 5_000).catch(async (err: unknown) => {
        throw new Error(`${(err as Error).message}: the box is ${JSON.stringify(await gridBox(dm))} on an image of ${JSON.stringify(image)}`);
      });
      assert.ok(box.size > 0);
    }
    await shots.take(dm, "maps-uip3-box-after-switch");
  });

  test("gridhide-a. Line up grid hides the scene's own grid lines while it is open, they come back as it closes, and nothing is sent", async () => {
    // uip3-a left Line up grid open on the Universal VTT scene, which keeps the app's Grid lines on.
    const gridOptions = dm.getByRole("toolbar", { name: "Line up grid options" });
    await gridOptions.waitFor();
    assert.equal(sceneOf(dmSocket.state, run.sceneId)?.grid.show, true, "the scene's Grid lines are on");
    /** The app's grid lines (MapLayer.tsx Grid) on every stage of the page, Top-down's and the isometric ground's alike. */
    const appLines = (page: Page) =>
      page.evaluate(() => {
        const konva = (globalThis as unknown as { Konva?: { stages: { find(selector: string): unknown[] }[] } }).Konva;
        return (konva?.stages ?? []).reduce((n, stage) => n + stage.find(".sceneGrid").length, 0);
      });
    const sentBefore = dmSocket.sent.length;
    assert.equal(await appLines(dm), 0, "the app's lines draw over the art while lining up");
    assert.ok(await gridBox(dm), "the tool's own box and lines draw");
    assert.ok((await appLines(player)) > 0, "the player's board lost its lines");
    await shots.take(dm, "gridhide-a-open-no-app-lines");

    await pickTool(dm, "Select");
    await gridOptions.waitFor({ state: "detached" });
    await waitFor("the scene's lines back once the tool closes", async () => (await appLines(dm)) > 0);
    await shots.take(dm, "gridhide-a-closed-lines-back");

    await pickTool(dm, "Line up grid");
    await gridOptions.waitFor();
    await waitFor("the lines gone again as the tool opens", async () => (await appLines(dm)) === 0);
    assert.ok((await appLines(player)) > 0, "the player's board lost its lines");
    // The lines are the DM's own board: no op went out, and the setting stands.
    assert.deepEqual(dmSocket.sent.slice(sentBefore).filter((frame) => JSON.parse(frame).t === "op"), [], "hiding the lines sent an op");
    assert.equal(sceneOf(dmSocket.state, run.sceneId)?.grid.show, true, "the scene's Grid lines setting changed");
  });

  test("LP24-B-FIND-1. new art of another shape on a scene with map phases is refused, and the grid found on it opens nothing", async () => {
    // The imported scene holds two phases (test 5) and its players (test 4). A drawn map of 70 px squares, 1400 by 1000,
    // is not its 500 by 400 map's shape, so the scene refuses it. Its sure grid must not land in Line up grid as an offer.
    const file = path.join(work, "Other shape.png");
    const px = drawMap({ width: 1400, height: 1000, seed: 5, art: [{ kind: "noise", scale: 60, amp: 70 }], noise: 4, grid: { cellPx: 70, origin: { x: 20, y: 35 }, opacity: 0.5, width: 2 } });
    await sharp(Buffer.from(px.data), { raw: { width: px.width, height: px.height, channels: 1 } }).png().toFile(file);
    await pickTool(dm, "Select");
    const gridOptions = dm.getByRole("toolbar", { name: "Line up grid options" });
    assert.equal(await gridOptions.count(), 0, "Line up grid closed before the replacement");
    await openSideTab(dm, "Scenes");
    const group = await openSceneGroup(dm.getByRole("tabpanel", { name: "Scenes" }), "Map and grid");
    await group.getByRole("button", { name: "Replace map image…", exact: true }).click();
    await group.getByRole("button", { name: "Choose the image", exact: true }).setInputFiles(file);
    await dm.locator("[data-toast]").filter({ hasText: "This image is not the same shape as the map, so the grid would not line up." }).first().waitFor({ timeout: 30_000 });
    // Line up grid would open in the same moment the scene refuses the art. A little more time makes sure it did not.
    await dm.waitForTimeout(500);
    const scene = sceneOf(dmSocket.state, run.sceneId);
    assert.equal(scene?.map?.assetId, run.dayAssetId, "the map stays");
    assert.equal(scene?.phases?.length, 2);
    assert.equal(await gridOptions.count(), 0, "Line up grid opened on a grid found on art the scene refused");
    assert.equal(sceneOf(playerSocket.state, run.sceneId)?.map?.assetId, run.dayAssetId, "the player's map stays");
    await shots.take(dm, "lp24b-find-1-refused-art");
    // The refusal's toast stands over the map's top for its 5 s, where the next steps tap.
    await dm.locator("[data-toast]").filter({ hasText: "This image is not the same shape as the map" }).first().waitFor({ state: "detached", timeout: 15_000 });
  });

  test("sa-a-2. new scene from a starter map: the map is copied in, and the scene starts on its measured grid in its grid color, with no alignment", async () => {
    // A paper map with a measured grid and its own grid color, the case the catalog's grid exists for.
    const found = starterWork("map", (w) => w.grid?.originPx !== undefined && w.gridColor !== undefined);
    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    // gd-a left Line up grid open, so the select tool first, to see that this scene never opens it.
    await dm.getByRole("button", { name: "Select", exact: true }).click();
    await dm.getByRole("toolbar", { name: "Line up grid options" }).waitFor({ state: "detached" });
    await openSideTab(dm, "Scenes");
    await (await openNewScene(dm)).getByRole("radio", { name: "Map image", exact: true }).click();
    await dm.getByRole("button", { name: "From starter packs" }).click();
    const dialog = dm.getByRole("dialog", { name: "Starter maps" });
    await chooseStarterWork(dialog, found, "browse", false);
    await shots.take(dm, "sa-a-2-starter-maps");
    await dialog.getByRole("button", { name: "Use", exact: true }).click();
    const scene = await waitFor("the starter map's scene", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 30_000);
    await waitFor("the DM on it", () => dmSocket.you?.sceneId === scene.id || null, 30_000);
    const map = scene.map!;
    assert.equal(scene.name, found.work.name);
    assert.ok(Math.abs(map.cellPx - found.work.grid!.cellPx * (map.widthPx / found.work.width)) < 0.01, `the scene's squares are ${map.cellPx} px`);
    assert.equal(scene.grid.color, found.work.gridColor!.toLowerCase());
    // The catalog's grid on this very file, as the server answered it from its own catalog.
    const grid = retainedGrid({ width: map.widthPx, sha256: found.work.sha256 }, found.work);
    const expected = starterMapScene({ id: scene.id, name: "", asset: { id: map.assetId, width: map.widthPx, height: map.heightPx }, work: found.work, grid }).scene;
    assert.deepEqual(map.originPx, expected.map?.originPx);
    assert.deepEqual(scene.bounds, expected.bounds);
    // On the map's own grid, so Line up grid never opens.
    await dm.waitForTimeout(500);
    assert.equal(await dm.getByRole("toolbar", { name: "Line up grid options" }).count(), 0, "a starter map with a grid opened grid alignment");
    const row = await assetRow(dmContext.request, server.origin, run.roomId, map.assetId);
    assert.equal(row?.kind, "map");
    assert.equal(row?.starter, found.work.key, "the row names the work it was copied from");
    assert.equal(row?.sha256, found.work.sha256, "and the file it holds, so a later scene can trust the catalog's grid for it");
    await shots.take(dm, "sa-a-2-starter-map-scene");
    // The notice that only the DM sees the scene stays over the map's top until it is answered, where the next step taps.
    await dm.locator("[data-rvtt-arrival]").getByRole("button", { name: "Not now", exact: true }).click();
    await dm.locator("[data-rvtt-arrival]").waitFor({ state: "detached" });
  });

  test("sa-a-4. a starter prop from the stamp picker's Starter tab is placed by its key, with nothing copied, and the outliner names it", async () => {
    const found = starterWork("stamp");
    const sceneId = dmSocket.you!.sceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    await pressFit(dm);
    const assetsBefore = ((await (await dmContext.request.get(`${server.origin}/api/rooms/${run.roomId}/assets`)).json()) as { assets: unknown[] }).assets.length;
    await dm.getByRole("button", { name: "Map builder" }).click();
    await pickOption(dm, "Map builder", "Builder mode", "Stamp");
    await dm.getByRole("button", { name: /Choose (a|another) stamp/ }).click();
    const picker = dm.getByRole("dialog", { name: "Stamps" });
    await picker.getByRole("tab", { name: "Starter", exact: true }).click();
    await chooseStarterWork(picker, found, "browse", false);
    await shots.take(dm, "sa-a-4-starter-stamps");
    await picker.getByRole("button", { name: "Use", exact: true }).click();
    await picker.waitFor({ state: "detached" });
    await tapCell(dm, bounds, { x: 2, y: 2 });
    const key = found.work.stamp!.key;
    const stamp = await waitFor("the starter stamp in the DM's state", () => stampsOf(dmSocket.state, sceneId).find((s) => "key" in s.art && s.art.key === key));
    assert.deepEqual({ w: stamp.w, h: stamp.h }, { w: found.work.stamp!.w, h: found.work.stamp!.h });
    const assetsAfter = ((await (await dmContext.request.get(`${server.origin}/api/rooms/${run.roomId}/assets`)).json()) as { assets: unknown[] }).assets.length;
    assert.equal(assetsAfter, assetsBefore, "placing a starter stamp copied an image into the room");
    await pressOption(dm, "Map builder", "Done");
    await dm.getByRole("button", { name: "Select", exact: true }).click();
    // The outliner names it as the catalog does, rather than by its key.
    const name = STARTER_STAMPS.find((s) => s.key === key)?.name ?? found.work.name;
    await openSideTab(dm, "Outliner");
    await dm.getByRole("tabpanel", { name: "Outliner" }).getByText(name, { exact: true }).first().waitFor();
    await shots.take(dm, "sa-a-4-starter-stamp-placed");
  });

  /** A battle mat made from the Scenes tab, which the DM's view then switches to. */
  async function makeMat(name: string): Promise<string> {
    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await openSideTab(dm, "Scenes");
    await (await openNewScene(dm)).getByRole("textbox", { name: "Scene name" }).fill(name);
    await dm.getByRole("button", { name: "Create", exact: true }).click();
    const made = await waitFor(`the scene ${name}`, () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.name === name && !known.has(s.id)));
    await waitFor("the DM on it", () => dmSocket.you?.sceneId === made.id || null);
    return made.id;
  }

  async function openMenu(name: string) {
    await openSideTab(dm, "Scenes");
    return openSceneMenu(dm, name);
  }

  test("sd-a. Delete in the scene menu asks first, for a scene off screen and for the one on screen, and only one of them moves the DM", async () => {
    const off = await makeMat("Del off");
    const keep = await makeMat("Del keep");
    const menu = await openMenu("Del off");
    await shots.take(dm, "sd-a-menu-rest");
    await dm.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    let ask = await askSceneDelete(dm, "Del off");
    await shots.take(dm, "sd-a-asks");
    await ask.getByRole("button", { name: "Cancel", exact: true }).click();
    await ask.waitFor({ state: "detached" });
    assert.ok(sceneOf(dmSocket.state, off), "Cancel keeps the scene");
    ask = await askSceneDelete(dm, "Del off");
    await ask.getByRole("button", { name: "Delete scene", exact: true }).click();
    await waitFor("the scene gone", () => (sceneOf(dmSocket.state, off) ? null : true));
    await ask.waitFor({ state: "detached" });
    assert.equal(dmSocket.you?.sceneId, keep, "deleting another scene moved the DM's view");
  });

  test("sd-b. Deleting the scene on screen switches the DM to another", async () => {
    const keep = Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.name === "Del keep")!.id;
    const shown = await makeMat("Del shown");
    await openSideTab(dm, "Scenes");
    const ask = await askSceneDelete(dm, "Del shown");
    await ask.getByRole("button", { name: "Delete scene", exact: true }).click();
    await waitFor("the scene gone", () => (sceneOf(dmSocket.state, shown) ? null : true));
    await waitFor("the DM on another scene", () => (dmSocket.you?.sceneId && dmSocket.you.sceneId !== shown ? true : null));
    await ask.waitFor({ state: "detached" });
    assert.ok(sceneOf(dmSocket.state, keep), "the other scene is still there");
  });

  test("sd-d. on a phone a double tap on Delete scene… opens the question and answers nothing", async () => {
    const phone = await makeMat("Del phone");
    const desktop = dm.viewportSize()!;
    await dm.setViewportSize({ width: 390, height: 844 });
    try {
      // The resize closes the menu but leaves the Scenes sheet open.
      const menu = await openSceneMenu(dm, "Del phone");
      const row = (await menu.getByRole("menuitem", { name: /^Delete scene…/ }).boundingBox())!;
      await shots.take(dm, "sd-d-phone-menu-rest");
      const point = [row.x + row.width / 2, row.y + row.height / 2] as const;
      await dm.mouse.click(...point);
      await dm.waitForTimeout(120);
      await dm.mouse.click(...point);
      const ask = dm.getByRole("dialog", { name: "Delete Del phone?", exact: true });
      await ask.waitFor();
      await shots.take(dm, "sd-d-phone-asks");
      await dm.waitForTimeout(PRESS_AGAIN_MS);
      assert.equal(await ask.isVisible(), true, "the second tap closed the question");
      assert.ok(sceneOf(dmSocket.state, phone), "the second tap deleted the scene");
      await dm.keyboard.press("Escape");
      await ask.waitFor({ state: "detached" });
    } finally {
      await dm.setViewportSize(desktop);
    }
  });

  test("lp9-a. the players' scene's Delete asks before it leaves them with no map, starting on the question, and Escape keeps the scene", async () => {
    // Deleting it sent them to the first scene in the list, which can be one the DM is preparing (LP9-PLAY-2). It now asks once.
    const players = sceneOf(dmSocket.state, dmSocket.state!.meta.playerSceneId!)!;
    const menu = await openMenu(players.name);
    try {
      await menu.getByRole("menuitem", { name: /^Delete scene…/ }).click();
      const ask = dm.getByRole("dialog", { name: `Delete ${players.name}?`, exact: true });
      await ask.getByText(LEAVE_PLAYERS_ASK, { exact: true }).waitFor();
      await waitFor("focus on the question", () => ask.evaluate((el) => el === el.ownerDocument.activeElement || null));
      await shots.take(dm, "lp9-a-players-scene-delete");
      await dm.keyboard.press("Escape");
      await ask.waitFor({ state: "detached" });
      assert.ok(sceneOf(dmSocket.state, players.id), "the players' scene is kept");
    } finally {
      await dm.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
    }
  });

  test("fl2-a. an imported map that brings its own lights starts dark under party vision, Keep it lit puts it back, and one undo takes the scene away", async () => {
    // D-261028-08. Three lights inside the map, and one past its edge that the import leaves out, under a night's ambient light.
    const file = path.join(work, "Lamplit_vault.dd2vtt");
    await writeUvtt(file, { ambient: "ff1a1a24", lights: [{ x: 2.5, y: 2.5 }, { x: 5.5, y: 4.5 }, { x: 7.5, y: 5.5 }, { x: 30, y: 30 }] });
    await openSideTab(dm, "Scenes");
    await (await newSceneFromVtt(dm)).setInputFiles(file);
    const dialog = dm.getByRole("dialog", { name: "Import a Universal VTT map" });
    const dark = "This map brings 3 lights. The scene starts dark with party vision on, so they light it for the party.";
    await dialog.getByText(dark, { exact: true }).waitFor({ timeout: 30_000 });
    await dialog.getByText("27 walls (26 on the grid, 1 free), 1 door, 1 window, 3 lights.").waitFor();
    const explore = dialog.getByRole("radiogroup", { name: "Players see", exact: true }).getByRole("radio", { name: "Explore", exact: true });
    const lightRadio = (name: string) => dialog.getByRole("radio", { name, exact: true });
    assert.equal(await explore.isChecked(), true);
    assert.equal(await lightRadio("Dark").isChecked(), true);
    await shots.take(dm, "fl2-a-lit-summary");

    // Keep it lit: Bright, and this room's default for new scenes, Explore, as an import started before. The same button offers the dark start again, focus and all.
    await dialog.getByRole("button", { name: "Keep it lit", exact: true }).click();
    await dialog.getByText("This map brings 3 lights. Start the scene dark with party vision on, and they light it for the party.", { exact: true }).waitFor();
    assert.equal(await lightRadio("Bright").isChecked(), true);
    assert.equal(await explore.isChecked(), true);
    const again = dialog.getByRole("button", { name: "Start it dark", exact: true });
    assert.equal(await again.evaluate((el) => el === el.ownerDocument.activeElement), true, "the lead's button lost its focus");
    await shots.take(dm, "fl2-a-kept-lit");
    await again.click();
    await dialog.getByText(dark, { exact: true }).waitFor();
    assert.equal(await lightRadio("Dark").isChecked(), true);

    const sceneIds = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await dialog.getByRole("button", { name: "Create scene" }).click();
    await dialog.waitFor({ state: "detached", timeout: 60_000 });
    const scene = await waitFor("the lamplit scene", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s && !sceneIds.has(s.id)), 30_000);
    assert.equal(scene.name, "Lamplit vault");
    assert.deepEqual(scene.vision, { on: true, light: "dark" });
    assert.equal(scene.fogEnabled, true);
    await waitFor("the DM on the lamplit scene", () => dmSocket.you?.sceneId === scene.id || null, 30_000);
    await waitFor("its three lights", () => Object.values(dmSocket.state?.lights ?? {}).filter((l) => l?.sceneId === scene.id).length === 3 || null);
    // Nothing more is said once the scene is made.
    assert.equal(await dm.getByText(/^This map brings/).count(), 0);

    // An import is one Setup gesture (docs/design/design-v1-undo-scope.md 3), taken back whole by one Undo setup.
    await undoSetup(dm);
    await waitFor("one undo taking the scene, its walls and its lights away", () => {
      const state = dmSocket.state;
      if (sceneOf(state, scene.id)) return null;
      if (Object.values(state?.lights ?? {}).some((l) => l?.sceneId === scene.id)) return null;
      return chunksOf(state, scene.id).length === 0 || null;
    });
  });

  test("fl2-b. the import's lead line measures aligned at every size", async () => {
    const file = path.join(work, "Lamplit_vault.dd2vtt");
    const storageState = await dmContext.storageState();
    const lines: string[] = [];
    const sizes = [
      { name: "1440x900", width: 1440, height: 900, touch: false },
      { name: "390x844", width: 390, height: 844, touch: true },
      { name: "320x568", width: 320, height: 568, touch: true },
    ];
    for (const size of sizes) {
      for (const scale of [1, 1.3]) {
        const screen = `${size.name}@${scale}`;
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, isMobile: size.touch, hasTouch: size.touch, storageState });
        const watch = new ConsoleWatch(`fl2-b ${screen}`);
        try {
          const page = await context.newPage();
          watch.attach(page);
          await page.goto(`${server.origin}/`);
          await page.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), scale);
          await page.goto(`${server.origin}/r/${run.roomId}`);
          await page.getByRole("status", { name: "Connected" }).first().waitFor();
          // The Scenes panel: a side tab on a computer, a sheet from the Panels button on a phone.
          const tabs = page.getByRole("tablist", { name: "Panels" });
          const onTabs = (await tabs.count()) > 0 && (await tabs.isVisible());
          if (onTabs) await openSideTab(page, "Scenes");
          else {
            await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
            await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Scenes/ }).click();
          }
          const panel = onTabs ? page.getByRole("tabpanel", { name: sideTabName("Scenes") }) : page.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]');
          await (await newSceneFromVtt(panel)).setInputFiles(file);
          const dialog = page.getByRole("dialog", { name: "Import a Universal VTT map" });
          const lead = dialog.getByText(/^This map brings 3 lights\./);
          await lead.waitFor({ timeout: 30_000 });
          await lead.scrollIntoViewIfNeeded();
          const found = alignmentLines(await measureAlignment(dialog), screen);
          await shots.take(page, `fl2-b-${screen}`);
          lines.push(...found);
        } finally {
          await context.close();
        }
        assert.deepEqual(watch.errors, [], `${screen} logged errors`);
      }
    }
    assert.deepEqual(lines, []);
  });

  test("fl2-c. the light row's reason shows only while the pick is the proposal, and a file chosen after a failure starts from its own proposal", async () => {
    const file = path.join(work, "Lamplit_vault.dd2vtt");
    const dark = "This map brings 3 lights. The scene starts dark with party vision on, so they light it for the party.";
    const why = "The map's own lights light it for the party.";
    await openSideTab(dm, "Scenes");
    await (await newSceneFromVtt(dm)).setInputFiles(file);
    const dialog = dm.getByRole("dialog", { name: "Import a Universal VTT map" });
    await dialog.getByText(dark, { exact: true }).waitFor({ timeout: 30_000 });
    await dialog.getByText(why, { exact: true }).waitFor();
    // FL-OPUS-02: kept lit, the row no longer says the map's lights light it.
    await dialog.getByRole("button", { name: "Keep it lit", exact: true }).click();
    await dialog.getByRole("button", { name: "Start it dark", exact: true }).waitFor();
    assert.equal(await dialog.getByRole("radio", { name: "Bright", exact: true }).isChecked(), true);
    assert.equal(await dialog.getByText(why, { exact: true }).count(), 0, "the light row still gives the proposal's reason");

    // FL-OPUS-01: the upload fails, and the same lamplit file chosen again starts dark, not on the pick made for the one that failed.
    const upload = /\/api\/rooms\/[0-9A-Z]{8}\/assets\?kind=map/;
    // Chrome logs the refused upload.
    dmConsole.allow = [/status of 413 /];
    await dm.route(upload, (route) => route.fulfill({ status: 413, json: { error: "too_large" } }));
    try {
      await dialog.getByRole("button", { name: "Create scene" }).click();
      await dialog.getByText("That image is too large. Maps can be up to 32 MB.", { exact: true }).waitFor({ timeout: 30_000 });
    } finally {
      await dm.unroute(upload);
      dmConsole.allow = [];
    }
    await dialog.getByRole("button", { name: "Choose another file", exact: true }).setInputFiles(file);
    await dialog.getByText(dark, { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await dialog.getByRole("radio", { name: "Dark", exact: true }).isChecked(), true);
    assert.equal(await dialog.getByRole("radiogroup", { name: "Players see", exact: true }).getByRole("radio", { name: "Explore", exact: true }).isChecked(), true);
    await dialog.getByText(why, { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
  });

  test("sd-c. the last scene's Delete row is disabled", async () => {
    // The players' scene cannot be deleted while they are on it, so they move to the DM's scene, which is left at the end.
    const kept = sceneOf(dmSocket.state, dmSocket.you!.sceneId!)!;
    if (dmSocket.state?.meta.playerSceneId !== kept.id) {
      await openSideTab(dm, "Scenes");
      await leaveNewScene(dm);
      await (await movePlayersLine(dm, kept.name)).click();
      // A scene with fog or lighting off asks first.
      await waitFor("the players on the DM's scene", async () => {
        if (dmSocket.state?.meta.playerSceneId === kept.id) return true;
        const anyway = dm.getByRole("button", { name: "Move anyway", exact: true });
        if (await anyway.isVisible()) await anyway.click();
        return null;
      });
    }
    for (let guard = 0; Object.keys(dmSocket.state?.scenes ?? {}).length > 1 && guard < 30; guard++) {
      const count = Object.keys(dmSocket.state?.scenes ?? {}).length;
      const target = Object.values(dmSocket.state?.scenes ?? {}).find((s) => s && s.id !== dmSocket.you?.sceneId)!;
      await openSideTab(dm, "Scenes");
      const ask = await askSceneDelete(dm, target.name);
      await ask.getByRole("button", { name: "Delete scene", exact: true }).click();
      await waitFor("a scene gone", () => (Object.keys(dmSocket.state?.scenes ?? {}).length < count ? true : null));
      await ask.waitFor({ state: "detached" });
      // The list takes no press for a moment after a row left it.
      await dm.waitForTimeout(PRESS_AGAIN_MS);
    }
    const [last] = Object.values(dmSocket.state?.scenes ?? {});
    const menu = await openMenu(last!.name);
    const row = menu.getByRole("menuitem", { name: /^Delete scene…/ });
    assert.equal(await row.getAttribute("aria-disabled"), "true");
    // The row shows a short reason, and a screen reader hears the whole one.
    await row.getByText("The last one", { exact: true }).waitFor();
    assert.equal(await menu.getByText("The last scene cannot be deleted.", { exact: true }).count(), 1);
    await shots.take(dm, "sd-c-last-scene");
    await dm.keyboard.press("Escape");
  });

  test("fu35b-1. new art of the old image's shape is searched: a sure grid that differs is only offered, the same lines say nothing, and the same file is not searched", async () => {
    // Three maps of one shape, 1400 by 1000, drawn here by code, never art: noise under 70 px squares, the
    // keep's and the hall's lines crossing at (45, 10) under different noise, the field's at (20, 35).
    const write = async (name: string, seed: number, origin: { x: number; y: number }) => {
      const file = path.join(work, name);
      const px = drawMap({ width: 1400, height: 1000, seed, art: [{ kind: "noise", scale: 60, amp: 70 }], noise: 4, grid: { cellPx: 70, origin, opacity: 0.5, width: 2 } });
      await sharp(Buffer.from(px.data), { raw: { width: px.width, height: px.height, channels: 1 } }).png().toFile(file);
      return file;
    };
    const field = await write("Shape field.png", 11, { x: 20, y: 35 });
    const keep = await write("Shape keep.png", 12, { x: 45, y: 10 });
    const hall = await write("Shape hall.png", 13, { x: 45, y: 10 });
    const gridOptions = dm.getByRole("toolbar", { name: "Line up grid options" });
    const MAP_UPLOAD = /\/api\/rooms\/[^/]+\/assets\?kind=map/;
    const gridOf = (id: string) => {
      const map = sceneOf(dmSocket.state, id)?.map;
      return map ? { assetId: map.assetId, cellPx: Math.round(map.cellPx * 100) / 100, x: Math.round(map.originPx.x), y: Math.round(map.originPx.y) } : null;
    };

    // A new scene from the field finds its lines. Use default then puts the first guess back, so the scene stands off them.
    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await openSideTab(dm, "Scenes");
    await (await openNewScene(dm)).getByRole("radio", { name: "Map image", exact: true }).click();
    await dm.getByRole("button", { name: "Choose a map image" }).setInputFiles(field);
    await dm.getByRole("button", { name: "Upload and create" }).click();
    const made = await waitFor("the new map scene", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 30_000);
    await dm.getByText("Found a grid of 70 px squares.").first().waitFor({ timeout: 15_000 });
    await gridOptions.getByRole("button", { name: "Use default", exact: true }).click();
    await waitFor("the first guess", () => gridOf(made.id)?.cellPx === 47 || null);
    const guess = gridOf(made.id)!;
    await dm.getByRole("button", { name: "Select", exact: true }).click();
    await gridOptions.waitFor({ state: "detached" });

    /** The scene's Map and grid settings, unfolded where they were left folded. */
    const mapGroup = async () => {
      const panel = dm.getByRole("tabpanel", { name: "Scenes" });
      const fold = sceneGroupFold(panel, "Map and grid");
      if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
      return sceneGroup(panel, "Map and grid");
    };
    /** Replaces the scene's image from its Map and grid settings, and waits for the row to be done with it. */
    const replace = async (file: string) => {
      await openSideTab(dm, "Scenes");
      const group = await mapGroup();
      const uploaded = dm.waitForResponse((r) => MAP_UPLOAD.test(r.url()) && r.request().method() === "PUT", { timeout: 30_000 });
      await group.getByRole("button", { name: "Replace map image", exact: true }).setInputFiles(file);
      await uploaded;
    };
    /** Waits out a replacement that should change nothing in Line up grid: its row back to its label, which comes back only after the search's wait, then a moment more. */
    const settledRow = async () => {
      const group = await mapGroup();
      await group.getByRole("button", { name: "Replace map image", exact: true }).waitFor({ timeout: 15_000 });
      await dm.waitForTimeout(500);
    };

    // The same file is the same art: its grid stays and nothing is searched, or the field's lines, off the scene's grid, would be offered.
    await replace(field);
    await settledRow();
    assert.equal(await gridOptions.count(), 0, "Line up grid opened for the same file");
    assert.deepEqual(gridOf(made.id), guess, "the grid stays");

    // The keep is other art of the same shape. It is searched, and its sure grid, not the scene's, is only offered.
    await replace(keep);
    await dm.getByText("These lines may be the map's grid: 70 px squares. Check the box, then Apply.").first().waitFor({ timeout: 15_000 });
    const offered = await waitFor("the keep on the scene", () => {
      const g = gridOf(made.id);
      return g && g.assetId !== guess.assetId ? g : null;
    });
    assert.deepEqual({ ...offered, assetId: guess.assetId }, guess, "the grid the scene stood on, not the one found");
    await shots.take(dm, "fu35b-1-same-shape-offered");
    await gridOptions.getByRole("button", { name: "Apply", exact: true }).click();
    await waitFor("the keep's lines applied", () => {
      const g = gridOf(made.id);
      return (g?.cellPx === 70 && g.x === 45 && g.y === 10) || null;
    });
    const applied = gridOf(made.id)!;
    await dm.getByRole("button", { name: "Select", exact: true }).click();
    await gridOptions.waitFor({ state: "detached" });

    // The hall's lines are where the scene's grid is now, so its search finds nothing to say.
    await replace(hall);
    await settledRow();
    assert.equal(await gridOptions.count(), 0, "Line up grid opened on the lines the scene stands on");
    const after = await waitFor("the hall on the scene", () => {
      const g = gridOf(made.id);
      return g && g.assetId !== applied.assetId ? g : null;
    });
    assert.deepEqual({ ...after, assetId: applied.assetId }, applied, "the grid stays");
  });

  test("fu37b-1. on a phone, new art of the old image's shape searched past the wait: the kept grid's lines say nothing, and a sure grid that differs is only offered", async () => {
    // Maps drawn here by code, never art: a 1400 by 1000 field of 70 px squares from (20, 35), then art of its shape three
    // times as large, past the 4096 px a phone decodes from the file, so a phone searches the server's copy after the upload.
    const write = async (name: string, seed: number, scale: number, origin: { x: number; y: number }) => {
      const file = path.join(work, name);
      const px = drawMap({ width: 1400 * scale, height: 1000 * scale, seed, art: [{ kind: "noise", scale: 60 * scale, amp: 70 }], noise: 4, grid: { cellPx: 70 * scale, origin, opacity: 0.5, width: 2 * scale } });
      await sharp(Buffer.from(px.data), { raw: { width: px.width, height: px.height, channels: 1 } }).jpeg({ quality: 85 }).toFile(file);
      return file;
    };
    const field = await write("Late field.jpg", 21, 1, { x: 20, y: 35 });
    // The kept grid three times as large is 210 px squares from (60, 105). The moved art's lines cross at (135, 30) instead.
    const same = await write("Late same.jpg", 22, 3, { x: 60, y: 105 });
    const moved = await write("Late moved.jpg", 23, 3, { x: 135, y: 30 });
    const gridOf = (id: string) => {
      const map = sceneOf(dmSocket.state, id)?.map;
      return map ? { assetId: map.assetId, cellPx: Math.round(map.cellPx * 100) / 100, x: Math.round(map.originPx.x), y: Math.round(map.originPx.y) } : null;
    };

    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await openSideTab(dm, "Scenes");
    await (await openNewScene(dm)).getByRole("radio", { name: "Map image", exact: true }).click();
    await dm.getByRole("button", { name: "Choose a map image" }).setInputFiles(field);
    await dm.getByRole("button", { name: "Upload and create" }).click();
    const made = await waitFor("the new map scene", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 30_000);
    await dm.getByText("Found a grid of 70 px squares.").first().waitFor({ timeout: 15_000 });
    await dm.getByRole("button", { name: "Select", exact: true }).click();
    const fieldGrid = gridOf(made.id)!;
    assert.deepEqual({ cellPx: fieldGrid.cellPx, x: fieldGrid.x, y: fieldGrid.y }, { cellPx: 70, x: 20, y: 35 });

    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await dmContext.storageState() });
    const watch = new ConsoleWatch("fu37b-1 phone");
    try {
      const phone = await context.newPage();
      watch.attach(phone);
      await phone.goto(`${server.origin}/r/${run.roomId}`);
      await phone.getByRole("status", { name: "Connected" }).first().waitFor();
      // The server's copy held 3 s, past the import's 2 s wait, as a phone's download and decode of a large map can take.
      let held = 0;
      await phone.route(/\/api\/assets\/[^/]+\/mobile$/, async (route) => {
        held++;
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        await route.continue();
      });
      const options = phone.getByRole("toolbar", { name: "Line up grid options" });
      const looking = options.getByText("Looking for a grid…");
      /** The new art drawn, its download held as the search's was, before a picture is taken. */
      const drawn = () => phone.getByText("Changing the map…").waitFor({ state: "detached", timeout: 30_000 });
      /** Replaces the scene's image from the Scenes sheet's Map and grid settings, as the DM's phone does. */
      const replace = async (file: string) => {
        await phone.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
        await phone.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Scenes/ }).click();
        const sheet = phone.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]');
        await sheet.waitFor();
        // Each device shows the scene picked on it, so the phone picks the field's from its row.
        const name = sheet.getByRole("textbox", { name: "Scene name" }).last();
        if ((await name.inputValue()) !== made.name) {
          await sheet.getByRole("button", { name: new RegExp(`^${made.name}(?![A-Za-z])`) }).first().click();
          await waitFor("the field's settings on the phone", async () => ((await name.inputValue()) === made.name ? true : null));
        }
        const fold = sceneGroupFold(sheet, "Map and grid");
        if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
        await sheet.getByRole("button", { name: "Replace map image", exact: true }).setInputFiles(file);
        await looking.waitFor({ timeout: 30_000 });
      };

      // Art on the kept grid's lines: its late find is no find, so Line up grid stops looking and says nothing.
      await replace(same);
      const kept = await waitFor("the same art on the scene", () => {
        const g = gridOf(made.id);
        return g && g.assetId !== fieldGrid.assetId ? g : null;
      });
      assert.deepEqual({ cellPx: kept.cellPx, x: kept.x, y: kept.y }, { cellPx: 210, x: 60, y: 105 }, "the field's grid kept, three times as large");
      await looking.waitFor({ state: "detached", timeout: 30_000 });
      assert.ok(held > 0, "the copy was held past the wait");
      assert.equal(await options.getByText(/^(These lines may be|Found a grid|No grid found)/).count(), 0, "Line up grid said something of the lines the scene stands on");
      assert.deepEqual(gridOf(made.id), kept, "the grid stays");
      await drawn();
      await shots.take(phone, "fu37b-1-late-same-lines");

      // Art whose sure grid differs: offered on the scene's kept grid, never applied.
      await replace(moved);
      await options.getByText("These lines may be the map's grid: 210 px squares. Check the box, then Apply.").waitFor({ timeout: 30_000 });
      const offered = await waitFor("the moved art on the scene", () => {
        const g = gridOf(made.id);
        return g && g.assetId !== kept.assetId ? g : null;
      });
      assert.deepEqual({ ...offered, assetId: kept.assetId }, kept, "the grid the scene stood on, not the one found");
      await drawn();
      await shots.take(phone, "fu37b-1-late-moved-offered");
    } finally {
      await context.close();
    }
    assert.deepEqual(watch.errors, [], "the phone logged errors");
    assert.deepEqual(watch.warnings, [], "the phone logged warnings");
  });

  test("FU38-B: a square-count name skips alignment only on squares, with both hex orientations using the guess", async () => {
    const file = path.join(work, "crypt_20x14.png");
    await sharp({ create: { width: 1400, height: 980, channels: 3, background: "#685443" } }).png().toFile(file);
    for (const [label, shape] of [["Hex rows", "hexRows"], ["Hex columns", "hexColumns"], ["Squares", undefined]] as const) {
      await pickTool(dm, "Select");
      await openSideTab(dm, "Scenes");
      const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
      await (await openNewScene(panel)).getByRole("radio", { name: "Map image", exact: true }).click();
      await panel.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: label, exact: true }).check();
      const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
      await panel.getByRole("button", { name: "Choose a map image" }).setInputFiles(file);
      await panel.getByRole("button", { name: "Upload and create" }).click();
      const scene = await waitFor(`FU38-B ${label} map`, () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 30_000);
      await waitFor("the DM on the named map", () => dmSocket.you?.sceneId === scene.id || null);
      assert.equal(scene.gridShape, shape);
      assert.equal(scene.map?.cellPx, shape ? 47 : 70);
      const grid = dm.getByRole("toolbar", { name: "Line up grid options" });
      if (shape) await grid.waitFor();
      else assert.equal(await grid.count(), 0, "the square name still supplies its scale");
    }
  });

  test("fu43fix3-1: other art named for twice the scale refits the scene's bounds, and bounds set by hand stay", async () => {
    // 1400 by 980 art named for 35 px squares is a 40 by 28 scene, then other art of that size named for 70 px squares is 20 by 14.
    const first = path.join(work, "yard_40x28.png");
    const second = path.join(work, "vault_20x14.png");
    const third = path.join(work, "keep_10x7.png");
    await sharp({ create: { width: 1400, height: 980, channels: 3, background: "#456843" } }).png().toFile(first);
    await sharp({ create: { width: 1400, height: 980, channels: 3, background: "#436468" } }).png().toFile(second);
    await sharp({ create: { width: 1400, height: 980, channels: 3, background: "#684364" } }).png().toFile(third);
    await pickTool(dm, "Select");
    await openSideTab(dm, "Scenes");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
    await (await openNewScene(panel)).getByRole("radio", { name: "Map image", exact: true }).click();
    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await panel.getByRole("button", { name: "Choose a map image" }).setInputFiles(first);
    await panel.getByRole("button", { name: "Upload and create" }).click();
    const scene = await waitFor("fu43fix3-1 map", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 30_000);
    await waitFor("the DM on the named map", () => dmSocket.you?.sceneId === scene.id || null);
    assert.equal(scene.map?.cellPx, 35);
    await waitFor("the first image's fit", () => { const b = sceneOf(dmSocket.state, scene.id)?.bounds; return b?.w === 40 && b.h === 28 ? b : null; });
    const group = await openSceneGroup(panel, "Map and grid");
    await group.getByRole("button", { name: "Replace map image", exact: true }).setInputFiles(second);
    await waitFor("the replacement's scale", () => sceneOf(dmSocket.state, scene.id)?.map?.cellPx === 70 || null, 30_000);
    const refit = await waitFor("the bounds refit to the new scale", () => { const b = sceneOf(dmSocket.state, scene.id)?.bounds; return b?.w === 20 && b.h === 14 ? b : null; });
    assert.deepEqual({ w: refit.w, h: refit.h }, { w: 20, h: 14 });
    // Bounds the DM set by hand stay when other art named for another scale restarts the grid.
    const across = (await openSceneGroup(panel, "Size and view")).getByLabel("Squares across");
    await across.fill("12");
    await across.blur();
    await waitFor("the hand-set width", () => sceneOf(dmSocket.state, scene.id)?.bounds.w === 12 || null);
    await (await openSceneGroup(panel, "Map and grid")).getByRole("button", { name: "Replace map image", exact: true }).setInputFiles(third);
    await waitFor("the third image's scale", () => sceneOf(dmSocket.state, scene.id)?.map?.cellPx === 140 || null, 30_000);
    await dm.waitForTimeout(500);
    assert.equal(sceneOf(dmSocket.state, scene.id)?.bounds.w, 12, "bounds the DM set by hand stay");
  });

  test("fu43fix5-1: bounds resized while a replacement uploads stay, and are not refit to the new art", async () => {
    const first = path.join(work, "lot_40x28.png");
    const second = path.join(work, "cellar_20x14.png");
    await sharp({ create: { width: 1400, height: 980, channels: 3, background: "#554368" } }).png().toFile(first);
    await sharp({ create: { width: 1400, height: 980, channels: 3, background: "#685543" } }).png().toFile(second);
    await pickTool(dm, "Select");
    await openSideTab(dm, "Scenes");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
    await (await openNewScene(panel)).getByRole("radio", { name: "Map image", exact: true }).click();
    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await panel.getByRole("button", { name: "Choose a map image" }).setInputFiles(first);
    await panel.getByRole("button", { name: "Upload and create" }).click();
    const scene = await waitFor("fu43fix5-1 map", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 30_000);
    await waitFor("the DM on the named map", () => dmSocket.you?.sceneId === scene.id || null);
    await waitFor("the first image's fit", () => { const b = sceneOf(dmSocket.state, scene.id)?.bounds; return b?.w === 40 && b.h === 28 ? b : null; });
    // The upload is held while the width changes, as another DM's edit would arrive during it.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const held = /\/api\/rooms\/[^/]+\/assets\?kind=map/;
    await dm.route(held, async (route) => {
      if (route.request().method() === "PUT") await gate;
      await route.continue();
    });
    try {
      await (await openSceneGroup(panel, "Map and grid")).getByRole("button", { name: "Replace map image", exact: true }).setInputFiles(second);
      const across = (await openSceneGroup(panel, "Size and view")).getByLabel("Squares across");
      await across.fill("12");
      await across.blur();
      await waitFor("the width set during the upload", () => sceneOf(dmSocket.state, scene.id)?.bounds.w === 12 || null);
    } finally {
      release();
    }
    await waitFor("the replacement's scale", () => sceneOf(dmSocket.state, scene.id)?.map?.cellPx === 70 || null, 30_000);
    await dm.unroute(held);
    await dm.waitForTimeout(500);
    assert.equal(sceneOf(dmSocket.state, scene.id)?.bounds.w, 12, "the width set during the upload stays");
  });

  test("fu43h-1: a name's counts read as hexes skip alignment on the scene's own orientation, and only there", async () => {
    // 20 x 14 hexes of 70 px: hex rows are 20.5 hexes wide, hex columns 20 hexes tall plus the half hex their odd columns stand out (D-261101-190).
    const art = [
      { file: "hexrows_20x14.png", width: 1435, height: 869, own: "hexRows" },
      { file: "hexcolumns_20x14.png", width: 1233, height: 1015, own: "hexColumns" },
    ] as const;
    for (const { file, width, height } of art) {
      await sharp({ create: { width, height, channels: 3, background: "#685443" } }).png().toFile(path.join(work, file));
    }
    for (const [label, shape] of [["Hex rows", "hexRows"], ["Hex columns", "hexColumns"]] as const) {
      for (const { file, own } of art) {
        await pickTool(dm, "Select");
        await openSideTab(dm, "Scenes");
        const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
        await (await openNewScene(panel)).getByRole("radio", { name: "Map image", exact: true }).click();
        await panel.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: label, exact: true }).check();
        await panel.getByText("sets the scale for 30 hexes across and 20 down", { exact: false }).waitFor();
        const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
        await panel.getByRole("button", { name: "Choose a map image" }).setInputFiles(path.join(work, file));
        await panel.getByRole("button", { name: "Upload and create" }).click();
        const scene = await waitFor(`fu43h-1 ${label} ${file}`, () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 30_000);
        await waitFor("the DM on the named map", () => dmSocket.you?.sceneId === scene.id || null);
        assert.equal(scene.gridShape, shape);
        const grid = dm.getByRole("toolbar", { name: "Line up grid options" });
        if (own === shape) {
          assert.ok(Math.abs((scene.map?.cellPx ?? 0) - 70) < 0.1, `${file} on ${label} takes the name's 70 px, got ${scene.map?.cellPx}`);
          assert.deepEqual(scene.map?.originPx, { x: 0, y: 0 });
          assert.equal(await grid.count(), 0, "the hex name supplies its scale, so Line up grid stays closed");
        } else {
          await grid.waitFor();
          assert.notEqual(Math.round(scene.map?.cellPx ?? 0), 70, `${file} on ${label} reads another orientation's counts, so the guess stands`);
        }
      }
    }
  });

  test("fu43h-2: a hex mat's first image named by its hex counts takes the scale and leaves Line up grid closed", async () => {
    const file = path.join(work, "hexrows_20x14.png");
    await pickTool(dm, "Select");
    await openSideTab(dm, "Scenes");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
    await openNewScene(panel);
    await panel.getByRole("radio", { name: "Battle mat", exact: true }).click();
    await panel.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: "Hex rows", exact: true }).check();
    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await panel.getByRole("button", { name: "Create", exact: true }).click();
    const scene = await waitFor("fu43h-2 hex mat", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s && !known.has(s.id)));
    await waitFor("the DM on the hex mat", () => dmSocket.you?.sceneId === scene.id || null);
    const group = await openSceneGroup(panel, "Map and grid");
    await group.getByRole("button", { name: "Add a map image", exact: true }).setInputFiles(file);
    const map = await waitFor("the hex mat's named image", () => sceneOf(dmSocket.state, scene.id)?.map, 30_000);
    assert.ok(Math.abs(map.cellPx - 70) < 0.1, `the name's 70 px, got ${map.cellPx}`);
    assert.equal(await dm.getByRole("toolbar", { name: "Line up grid options" }).count(), 0, "a name that fits the hexes leaves alignment closed");
  });

  test("FU38-B: a hex mat's first image opens alignment even when its name's hint equals the guessed scale", async () => {
    const file = path.join(work, "crypt_30x20.png");
    await sharp({ create: { width: 2100, height: 1400, channels: 3, background: "#594533" } }).png().toFile(file);
    await pickTool(dm, "Select");
    await openSideTab(dm, "Scenes");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
    await openNewScene(panel);
    await panel.getByRole("radio", { name: "Battle mat", exact: true }).click();
    await panel.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: "Hex rows", exact: true }).check();
    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await panel.getByRole("button", { name: "Create", exact: true }).click();
    const scene = await waitFor("FU38-B hex mat", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s && !known.has(s.id)));
    await waitFor("the DM on the hex mat", () => dmSocket.you?.sceneId === scene.id || null);
    const group = await openSceneGroup(panel, "Map and grid");
    await group.getByRole("button", { name: "Add a map image", exact: true }).setInputFiles(file);
    await dm.getByRole("toolbar", { name: "Line up grid options" }).waitFor({ timeout: 30_000 });
    const map = await waitFor("the hex mat's image", () => sceneOf(dmSocket.state, scene.id)?.map);
    assert.equal(map.cellPx, 70);
    assert.equal(sceneOf(dmSocket.state, scene.id)?.gridShape, "hexRows");
  });

  test("FU38-B: a successful Universal VTT retry restores the lights line and keeps explicit light choices", async () => {
    const file = path.join(work, "Retry_lights.dd2vtt");
    const image = await sharp({ create: { width: 1120, height: 490, channels: 3, background: "#685443" } }).png().toBuffer();
    const objects = Array.from({ length: 4001 }, (_, i) => {
      const x = (i % 100) * 1.5;
      const y = Math.floor(i / 100) * 1.5;
      return [{ x: x + 0.2, y: y + 0.2 }, { x: x + 0.7, y: y + 0.7 }];
    });
    const raw = uvttFile({ size: { x: 160, y: 70 }, ppg: 7, image: image.toString("base64"), objects, lights: [{ at: { x: 5, y: 5 }, range: 4 }] });
    writeFileSync(file, JSON.stringify({ ...raw, environment: { baked_lighting: false, ambient_light: "ff202020" } }));
    await openSideTab(dm, "Scenes");
    await (await newSceneFromVtt(dm)).setInputFiles(file);
    const dialog = dm.getByRole("dialog", { name: "Import a Universal VTT map", exact: true });
    try {
      await dialog.getByText(/more than a scene holds/).waitFor({ timeout: 30_000 });
      assert.equal(await dialog.getByText(/^This map brings/).count(), 0);
      const objectsBlock = dialog.getByRole("checkbox", { name: "Objects block sight and movement", exact: true });
      await objectsBlock.uncheck();
      await dialog.getByText(/^This map brings 1 light\./).waitFor();
      assert.equal(await dialog.getByRole("radio", { name: "Explore", exact: true }).isChecked(), true);
      assert.equal(await dialog.getByRole("radio", { name: "Dark", exact: true }).isChecked(), true);
      await dialog.getByRole("button", { name: "Keep it lit", exact: true }).click();
      await objectsBlock.check();
      await dialog.getByText(/more than a scene holds/).waitFor();
      await objectsBlock.uncheck();
      await dialog.getByRole("button", { name: "Start it dark", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("radio", { name: "Bright", exact: true }).isChecked(), true);
      assert.deepEqual(alignmentLines(await measureAlignment(dialog), "FU38-B retried import"), []);
    } finally {
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
    }
  });

  test("imgmem-1. an AVIF map, which the server does not read, is drawn again as a WebP before it uploads, at its own size, so it uploads", async () => {
    // A 1.2 megapixel AVIF, far under every pixel limit and the 8,192 px the server keeps: an AVIF is drawn again whatever its size.
    const file = path.join(work, "Small avif map.avif");
    await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 60, g: 90, b: 70 } } }).avif({ effort: 0 }).toFile(file);
    const sent: string[] = [];
    const onRequest = (r: { method(): string; url(): string; headers(): Record<string, string> }) => {
      if (r.method() === "PUT" && /\/assets\?kind=map/.test(r.url())) sent.push(r.headers()["content-type"] ?? "");
    };
    dm.on("request", onRequest);
    try {
      const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
      await openSideTab(dm, "Scenes");
      await (await openNewScene(dm)).getByRole("radio", { name: "Map image", exact: true }).click();
      await dm.getByRole("button", { name: "Choose a map image" }).setInputFiles(file);
      await dm.getByRole("button", { name: "Upload and create" }).click();
      const scene = await waitFor("the new map scene", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 60_000);
      assert.deepEqual([scene.map?.widthPx, scene.map?.heightPx], [1200, 900]);
      assert.deepEqual(sent, ["image/webp"]);
    } finally {
      dm.off("request", onRequest);
    }
  });

  test("imghard-1. a long map uploads: one within its format's longest side as it is, one past it drawn again as a WebP first", async () => {
    // An 8-bit PNG may be 65,535 px long and goes up as it is. A 16-bit one with alpha may be 20,480 px, so this one is drawn again at the 8,192 px the server keeps.
    const within = path.join(work, "Long map.png");
    await sharp({ create: { width: 30_000, height: 1_500, channels: 3, background: { r: 60, g: 90, b: 70 } } }).png().toFile(within);
    const past = path.join(work, "Long deep map.png");
    await sharp({ create: { width: 24_000, height: 1_000, channels: 4, background: { r: 60, g: 90, b: 70, alpha: 0.5 } } }).toColourspace("rgb16").png().toFile(past);
    const sent: string[] = [];
    const onRequest = (r: { method(): string; url(): string; headers(): Record<string, string> }) => {
      if (r.method() === "PUT" && /\/assets\?kind=map/.test(r.url())) sent.push(r.headers()["content-type"] ?? "");
    };
    dm.on("request", onRequest);
    try {
      const sizes: Array<[number | undefined, number | undefined]> = [];
      for (const file of [within, past]) {
        const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
        await openSideTab(dm, "Scenes");
        await (await openNewScene(dm)).getByRole("radio", { name: "Map image", exact: true }).click();
        await dm.getByRole("button", { name: "Choose a map image" }).setInputFiles(file);
        await dm.getByRole("button", { name: "Upload and create" }).click();
        const scene = await waitFor(`the new map scene from ${path.basename(file)}`, () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 120_000);
        sizes.push([scene.map?.widthPx, scene.map?.heightPx]);
      }
      assert.deepEqual(sent, ["image/png", "image/webp"]);
      // The server keeps both at 8,192 px.
      assert.deepEqual(sizes, [
        [8_192, 410],
        [8_192, 341],
      ]);
    } finally {
      dm.off("request", onRequest);
    }
  });

  test("encmem-1. a WebP map with transparency past what the server keeps is drawn down to it before it uploads, and an opaque one goes up as it is", async () => {
    // 6,200 by 6,200 is past the 37.7 megapixels the server keeps a transparent map at, so the picker draws it at 6,144 by 6,144.
    const transparent = path.join(work, "Cut-out map.webp");
    await sharp({ create: { width: 6200, height: 6200, channels: 4, background: { r: 60, g: 90, b: 70, alpha: 0.5 } } }).webp().toFile(transparent);
    const opaque = path.join(work, "Opaque map.webp");
    await sharp({ create: { width: 6200, height: 6200, channels: 3, background: { r: 60, g: 90, b: 70 } } }).webp().toFile(opaque);
    const { context, page, watch } = await ownDmPage("encmem-1 DM");
    try {
      assert.deepEqual(await uploadMaps(page, [transparent, opaque]), [
        [6144, 6144],
        [6200, 6200],
      ]);
      assert.deepEqual(await sentMaps(page), [
        { type: "image/webp", width: 6144, height: 6144 },
        { type: "image/webp", width: 6200, height: 6200 },
      ]);
      assert.deepEqual(watch.errors, [], "the DM page logged errors");
      assert.deepEqual(watch.warnings, [], "the DM page logged warnings");
    } finally {
      await context.close();
    }
  });

  test("encmem-2. where the browser encodes no WebP and the map's PNG is over the upload limit, a map drawn down for its transparency goes up as it was, never as a JPEG", async () => {
    const transparent = path.join(work, "Cut-out map, Safari.webp");
    await sharp({ create: { width: 6200, height: 6200, channels: 4, background: { r: 90, g: 60, b: 70, alpha: 0.5 } } }).webp().toFile(transparent);
    const { context, page, watch } = await ownDmPage("encmem-2 DM", () => {
      // As Safari: no WebP from a canvas, a PNG in its place, here over the upload limit as a detailed 37.7 megapixel map's PNG is.
      type Canvas = { toBlob(done: (blob: Blob | null) => void, type?: string, quality?: number): void };
      const canvas = (globalThis as unknown as { HTMLCanvasElement: { prototype: Canvas } }).HTMLCanvasElement.prototype;
      const toBlob = canvas.toBlob;
      canvas.toBlob = function (this: Canvas, done: (blob: Blob | null) => void, type?: string, quality?: number) {
        if (type !== "image/webp" && type !== "image/png") return toBlob.call(this, done, type, quality);
        toBlob.call(this, (png) => done(png && new Blob([png, new Uint8Array(33 * 1024 * 1024)], { type: "image/png" })), "image/png", quality);
      };
    });
    try {
      // The server draws it down itself, as it did before the picker did.
      assert.deepEqual(await uploadMaps(page, [transparent]), [[6144, 6144]]);
      assert.deepEqual(await sentMaps(page), [{ type: "image/webp", width: 6200, height: 6200 }]);
      assert.deepEqual(watch.errors, [], "the DM page logged errors");
      assert.deepEqual(watch.warnings, [], "the DM page logged warnings");
    } finally {
      await context.close();
    }
  });

  test("8. no page logged an error or a warning", () => {
    for (const c of [dmConsole, playerConsole]) {
      assert.deepEqual(c.errors, [], `${c.label} logged errors`);
      assert.deepEqual(c.warnings, [], `${c.label} logged warnings`);
    }
  });
});

/**
 * A DM page on a session of its own, signed in by the DM link, for a test that uploads maps: the run's DM session has
 * spent the 30 uploads an hour a session may make. Each map the page sends is kept for sentMaps, and `script` runs in the
 * page before the app does.
 */
async function ownDmPage(label: string, script?: () => void): Promise<{ context: BrowserContext; page: Page; watch: ConsoleWatch }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    type Init = { method?: string; body?: unknown };
    type Sent = { type: string; width: number; height: number };
    const page = globalThis as unknown as { fetch(input: unknown, init?: Init): Promise<unknown>; createImageBitmap(blob: Blob): Promise<{ width: number; height: number }>; mapUploads: Array<Promise<Sent>> };
    page.mapUploads = [];
    const send = page.fetch.bind(globalThis);
    page.fetch = (input: unknown, init?: Init) => {
      const body = init?.body;
      if (init?.method === "PUT" && /\/assets\?kind=map/.test(String(input)) && body instanceof Blob) page.mapUploads.push(page.createImageBitmap(body).then((b) => ({ type: body.type, width: b.width, height: b.height })));
      return send(input, init);
    };
  });
  if (script) await context.addInitScript(script);
  const watch = new ConsoleWatch(label);
  // Signing in by the DM link first asks who this is, which the server answers with these two.
  watch.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/, /status of 409 .*\/api\/rooms\/[0-9A-Z]{8}\/dm\)$/];
  const page = await context.newPage();
  watch.attach(page);
  await page.goto(run.dmLink);
  await page.getByRole("button", { name: /Dana the DM/ }).click();
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  return { context, page, watch };
}

/** Each map as the page sent it, read from the upload's own Blob, since Chrome gives a test no request body this large. */
function sentMaps(page: Page): Promise<Array<{ type: string; width: number; height: number }>> {
  return page.evaluate(() => Promise.all((globalThis as unknown as { mapUploads: Array<Promise<{ type: string; width: number; height: number }>> }).mapUploads));
}

/** Uploads each map file as a new Map image scene, one after another, and gives the size the server kept each at. */
async function uploadMaps(page: Page, files: string[]): Promise<Array<[number | undefined, number | undefined]>> {
  const sizes: Array<[number | undefined, number | undefined]> = [];
  for (const file of files) {
    const known = new Set(Object.keys(dmSocket.state?.scenes ?? {}));
    await openSideTab(page, "Scenes");
    await (await openNewScene(page)).getByRole("radio", { name: "Map image", exact: true }).click();
    await page.getByRole("button", { name: "Choose a map image" }).setInputFiles(file);
    await page.getByRole("button", { name: "Upload and create" }).click();
    const scene = await waitFor(`the new map scene from ${path.basename(file)}`, () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map && !known.has(s.id)), 120_000);
    sizes.push([scene.map?.widthPx, scene.map?.heightPx]);
  }
  return sizes;
}
