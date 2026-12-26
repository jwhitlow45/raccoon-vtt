import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import sharp from "sharp";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState, Token } from "#shared/model.ts";
import { isCellFullyFogged } from "#shared/rules/fog.ts";
import { DEFAULT_SNAPSHOT_BUDGET } from "../server/rooms/budgets.ts";
import { ConsoleWatch, openPage, openSideTab, OpSocket, Shots, SocketWatch, startServer, tapCell, movePlayersLine, waitFor, openNewScene, openSceneMenu, type Server, newSceneFromVtt } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";

/**
 * From a scene just made to the party standing on it (D-261222-380 to 388),
 * for a DM on a phone with Ana's two characters, Thistle and Bree, on
 * another scene:
 *
 * - fe10arrival-1: a duplicate says only the DM sees it, Ana's page hears
 *   nothing of it, and Not now ends that for good.
 * - fe10arrival-2: Move players here waits busy with focus kept until its
 *   answer, then names who has no token and the companion left behind.
 * - fe10arrival-3: Place their tokens puts both down with one tap, and one
 *   Undo takes both back.
 * - fe10arrival-3b: on Explore, a tap beside a wall keeps both on that side
 *   of it, and Ana explores nothing past it.
 * - fe10arrival-4: Place here on a Party row places one.
 * - fe10arrival-5: a scene that warns asks in place, and a blackout stays.
 * - fe10arrival-6: a refused move says so in place, and as a toast once the
 *   notice is gone.
 * - fe10arrival-7: on a computer, a move from the Scenes list, then the
 *   placement by keys.
 * - fe10arrival-8: a Universal VTT import.
 * - fe10arrival-9: a Battle mat from New scene.
 * - fe10arrival-9b: one made while the connection is down opens once it is
 *   back.
 * - fe10arrival-10: the notice and the Party row line up at every size, and
 *   on a small phone held sideways the notice ends over the toolbar beside
 *   the Scenes sheet and without it, cut short and opened with More.
 * - fe10arrival-10b: on a small phone at 130%, over the Scenes sheet a
 *   duplicate leaves open, all its buttons are in view at once.
 * - fe-notices-2: in a phone's sheet at 200%, what the move asks shows from
 *   its first line.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 94. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 94;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-arrival-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const SMALL = { width: 320, height: 568 };
const BOUNDS = { w: 20, h: 14 };
const MAT = "Battle mat";

type Json = Record<string, unknown>;

/** A page's room socket through a route: while `held` is a list, what the server says waits in it, while `down` no socket opens, and `spoil` rewrites what the page sends. */
type Wire = { page: WebSocketRoute | null; upstream: WebSocketRoute | null; down: boolean; held: string[] | null; spoil: ((frame: Json) => Json) | null };

let server: Server;
let browser: Browser;
let deskContext: BrowserContext;
let phoneContext: BrowserContext;
let anaContext: BrowserContext;
let desk: Page;
let phone: Page;
let ana: Page;
let ops: OpSocket;
const deskSocket = new SocketWatch("desk");
const phoneSocket = new SocketWatch("phone");
const anaSocket = new SocketWatch("ana");
const consoles = { desk: new ConsoleWatch("desk"), phone: new ConsoleWatch("phone"), ana: new ConsoleWatch("ana") };
const wire: Wire = { page: null, upstream: null, down: false, held: null, spoil: null };

const run = {
  roomId: "",
  roomName: `E2E arrival ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  mat: "",
  thistle: uuidv7(),
  bree: uuidv7(),
};

type El = { getAttribute(n: string): string | null; textContent: string | null; querySelector(s: string): El | null };
type Doc = { activeElement: El | null; body: unknown };

function state(): RoomState {
  return deskSocket.state as RoomState;
}

function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

const notice = (page: Page) => page.locator("[data-rvtt-arrival]").filter({ visible: true });
const act = (page: Page, name: string) => notice(page).getByRole("button", { name, exact: true });
/** Waits until a tap on a spot where the notice just changed is no second half of a double tap (client/lib/pressAgain.ts). */
const past = (page: Page) => page.waitForTimeout(600);

/** The notice's words without its buttons. */
async function noticeSays(page: Page, want: string | RegExp): Promise<void> {
  let last = "";
  await waitFor(`the notice to say ${want}`, async () => {
    last = (await notice(page).count()) === 0 ? "" : ((await notice(page).locator("span[id]").first().textContent()) ?? "").replace(/\s+/g, " ").trim();
    return (typeof want === "string" ? last === want : want.test(last)) || null;
  }).catch(() => assert.fail(`the notice says ${JSON.stringify(last)}, not ${want}`));
}

async function noNotice(page: Page, when: string): Promise<void> {
  await waitFor(`no notice ${when}`, async () => (await notice(page).count()) === 0 || null);
}

/** Keeps what the room's voice says on a page from now on, for `heard`. */
async function listen(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Node = { textContent: string | null };
    const g = globalThis as unknown as { heard?: string[]; document: { body: Node; querySelectorAll(s: string): Iterable<Node> }; MutationObserver: new (run: () => void) => { observe(n: Node, o: object): void } };
    g.heard = [];
    new g.MutationObserver(() => {
      for (const el of g.document.querySelectorAll("[data-rvtt-voice]")) {
        const text = el.textContent?.trim() ?? "";
        if (text !== "" && g.heard!.at(-1) !== text) g.heard!.push(text);
      }
    }).observe(g.document.body, { childList: true, subtree: true, characterData: true });
  });
}

async function heard(page: Page, want: RegExp): Promise<void> {
  let all: string[] = [];
  await waitFor(`the voice to say ${want}`, async () => {
    all = await page.evaluate(() => (globalThis as unknown as { heard?: string[] }).heard ?? []);
    return all.some((text) => want.test(text)) || null;
  }, 5_000).catch(() => assert.fail(`the voice said ${JSON.stringify(all)}, not ${want}`));
}

/** Waits for focus on `want`, by its label, else the words it shows: it may keep the room of others, unseen. */
async function focusIs(page: Page, want: string, what: string): Promise<void> {
  let last = "";
  await waitFor(what, async () => {
    last = await page.evaluate(() => {
      const d = (globalThis as unknown as { document: Doc }).document;
      const a = d.activeElement;
      return !a || a === d.body ? "page" : (a.getAttribute("aria-label") ?? (a.querySelector("[data-words]") ?? a).textContent?.trim() ?? "");
    });
    return last === want || null;
  }, 5_000).catch(() => assert.fail(`${what}: focus is on ${JSON.stringify(last)}`));
}

/** A phone's panel, opened from the list of panels in place of whatever sheet shows. */
async function openSheet(title: string): Promise<Locator> {
  const sheet = phone.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  if (await sheet.isVisible()) return sheet;
  await closeSheet();
  await phone.locator('button[title="Panels"]').click();
  await phone.getByRole("list", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}( ?\\d+ unread)?$`) }).click();
  await sheet.waitFor();
  return sheet;
}

async function closeSheet(): Promise<void> {
  const close = phone.locator("dialog[data-rvtt-sheet]").getByRole("button", { name: /^Close / }).filter({ visible: true });
  if ((await close.count()) > 0) await close.first().click();
  await phone.locator("dialog[data-rvtt-sheet]").filter({ visible: true }).waitFor({ state: "detached" });
}

/** The Scenes panel of a page, as a phone's sheet or a computer's tab. */
async function scenesOf(page: Page): Promise<Locator> {
  if (page === phone) return openSheet("Scenes");
  await openSideTab(page, "Scenes");
  return page.getByRole("tabpanel", { name: /^Scenes/ });
}

/** When each snapshot of the DM's session came. */
const snapshots: number[] = [];

/** Keeps when a DM's page takes a snapshot, for `roomFor`. */
function countSnapshots(page: Page): void {
  page.on("websocket", (ws) => {
    ws.on("framereceived", ({ payload }) => {
      if ((JSON.parse(String(payload)) as Json).t === "snapshot") snapshots.push(Date.now());
    });
  });
}

/**
 * Waits until the DM's session has room for `loads` more snapshots. The
 * computer, the phone and the op socket share one session, every load and
 * scene switch takes one, and the server holds back any past 20 a minute
 * (server/rooms/budgets.ts), for longer than a step waits.
 */
async function roomFor(loads: number): Promise<void> {
  const { windowMs, sessionCount } = DEFAULT_SNAPSHOT_BUDGET;
  // One for the op socket's own.
  const most = sessionCount - loads - 1;
  const recent = snapshots.filter((at) => at > Date.now() - windowMs);
  if (recent.length <= most) return;
  const wait = recent[recent.length - most - 1]! + windowMs - Date.now() + 250;
  console.log(`the DM's pages wait ${Math.round(wait / 1000)} s for their session's snapshot budget`);
  await desk.waitForTimeout(wait);
}

/** Shows a DM's page a scene from its Scenes list. */
async function showScene(page: Page, name: string): Promise<void> {
  const panel = await scenesOf(page);
  await panel.getByRole("button", { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")}(?! \\()`) }).first().click();
  const id = sceneNamed(name)!;
  await waitFor(`${name} on the ${page === phone ? "phone" : "computer"}`, () => (page === phone ? phoneSocket : deskSocket).you?.sceneId === id || null);
}

const sceneNamed = (name: string) => Object.values(state().scenes).find((s) => s?.name === name)?.id;

/** A scene to copy, named `name`, which a move leaves without a question unless it has no fog. */
async function source(name: string, fogEnabled = true): Promise<void> {
  await ops.send({ t: "scene.create", scene: { id: uuidv7(), name, bounds: BOUNDS, fogEnabled } });
  await waitFor(name, () => sceneNamed(name) ?? null);
}

/** Duplicates a scene through its menu, and waits until the copy shows on that page. */
async function duplicate(page: Page, name: string): Promise<string> {
  await scenesOf(page);
  await (await openSceneMenu(page, name)).getByRole("menuitem", { name: /^Duplicate…/ }).click();
  await page.getByRole("dialog", { name: `Duplicate ${name}` }).getByRole("button", { name: "Duplicate", exact: true }).click();
  const id = await waitFor(`the copy of ${name}`, () => sceneNamed(`${name} (copy)`) ?? null, 30_000);
  await waitFor("the copy on screen", () => (page === phone ? phoneSocket : deskSocket).you?.sceneId === id || null, 30_000);
  return id;
}

/** Waits until the players are on a scene, and Ana's page holds it. */
const playersOn = (id: string) => waitFor("the players on the scene", () => (state().meta.playerSceneId === id && anaSocket.state?.scenes[id] ? true : null));

/** Brings the players and a DM's page back to the Battle mat, so each step starts alike. */
async function home(page: Page): Promise<void> {
  await ops.send({ t: "room.setPlayerScene", sceneId: run.mat });
  await playersOn(run.mat);
  // The Scenes list takes no press for a moment once the players have moved, since that moves its rows.
  await past(page);
  await showScene(page, MAT);
  if (page === phone) await closeSheet();
}

/** The party's tokens on a scene, as the page showing it holds them: a DM's page holds no other scene's. */
const standing = (socket: SocketWatch, sceneId: string): Token[] => Object.values(socket.state?.tokens ?? {}).filter((t) => t.sceneId === sceneId && "ref" in t.actor);

/** The moves of the players a page has sent. */
const moves = (socket: SocketWatch) => socket.sent.filter((text) => text.includes('"t":"room.setPlayerScene"')).length;

async function join(context: BrowserContext, name: string): Promise<void> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
}

/** Lets what the server said meanwhile through to the phone, in order. */
function release(): void {
  const frames = wire.held ?? [];
  wire.held = null;
  for (const text of frames) wire.page!.send(text);
}

/** A small Universal VTT file: an image and its grid, nothing more. */
async function writeUvtt(file: string): Promise<void> {
  const image = await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 120, g: 110, b: 90 } } }).png().toBuffer();
  writeFileSync(
    file,
    JSON.stringify({
      format: 0.3,
      resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 6, y: 4 }, pixels_per_grid: 50 },
      line_of_sight: [],
      objects_line_of_sight: [],
      portals: [],
      environment: { baked_lighting: true, ambient_light: "ffffffff" },
      lights: [],
      image: image.toString("base64"),
    }),
  );
}

describe("fe-arrival: from a new scene to the party on it", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    deskContext = await browser.newContext({ viewport: WIDE });
    anaContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    desk = await deskContext.newPage();
    ana = await anaContext.newPage();
    consoles.desk.attach(desk);
    consoles.ana.attach(ana);
    await deskSocket.attach(deskContext, desk);
    countSnapshots(desk);
    await anaSocket.attach(anaContext, ana);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    if (run.roomId && deskContext) {
      try {
        const res = await deskContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  beforeEach(() => roomFor(5));

  test("fe10arrival-0. a DM on a computer and a phone, and Ana, whose Thistle and Bree stand on the Battle mat with Thistle's Wolf", async () => {
    await desk.goto(`${server.origin}/`);
    await desk.getByLabel("Room name").fill(run.roomName);
    await desk.getByLabel("Your name").fill("Dana the DM");
    run.password = await desk.getByLabel("Player password").inputValue();
    await desk.getByRole("button", { name: "Create room" }).click();
    await desk.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await desk.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, "the DM link names the room");
    run.roomId = match[1]!.replace("-", "");
    await desk.getByLabel("I saved my DM link").check();
    await desk.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => deskSocket.state);
    run.mat = state().meta.playerSceneId!;
    const cookie = (await deskContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "scene.update", sceneId: run.mat, patch: { name: MAT, bounds: BOUNDS, fogEnabled: true } });

    await join(anaContext, "Ana");
    await ana.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("Ana's snapshot", () => anaSocket.state);
    const owner = Object.values(state().members).find((m) => m?.name === "Ana")!.id;
    for (const [id, name, x] of [[run.thistle, "Thistle", 4], [run.bree, "Bree", 6]] as const) {
      await ops.send({ t: "character.create", character: { id, name, size: "medium", ownerIds: [owner], actor: actor(20) } });
      await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.mat, kind: "pc", name, size: "medium", visibility: "all", disposition: "ally", actor: { ref: id }, x, y: 4 } });
    }
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.mat, kind: "npc", name: "Wolf", size: "medium", visibility: "all", disposition: "ally", companion: { of: run.thistle, turn: "shared" }, actor: { inline: actor(11) }, x: 4, y: 6 } });

    phoneContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await deskContext.storageState() });
    phone = await phoneContext.newPage();
    consoles.phone.attach(phone);
    await phoneSocket.attach(phoneContext, phone);
    countSnapshots(phone);
    await phone.routeWebSocket(/\/ws\?room=/, (ws) => {
      if (wire.down) return void ws.close({ code: 1012 });
      const upstream = ws.connectToServer();
      wire.page = ws;
      wire.upstream = upstream;
      ws.onMessage((m) => {
        const frame = JSON.parse(String(m)) as Json;
        upstream.send(JSON.stringify(wire.spoil && frame.t === "op" ? wire.spoil(frame) : frame));
      });
      upstream.onMessage((m) => {
        if (wire.held) wire.held.push(String(m));
        else ws.send(m);
      });
    });
    await phone.goto(`${server.origin}/r/${run.roomId}`);
    await phone.getByRole("status", { name: "Connected" }).first().waitFor();
    await phone.locator(".konvajs-content").first().waitFor();
    await listen(phone);
  });

  test("fe10arrival-1. a duplicate says that only the DM sees it, Ana's page hears nothing of it, and Not now ends that for good", async () => {
    await source("Crypt");
    const sent = moves(phoneSocket);
    const copy = await duplicate(phone, "Crypt");
    await noticeSays(phone, "Only you see Crypt (copy). Players are on Battle mat.");
    assert.deepEqual(await notice(phone).getByRole("button").allInnerTexts(), ["Not now", "Move players here"]);
    await heard(phone, /Only you see Crypt \(copy\)\. Players are on Battle mat\./);
    await shots.take(phone, "fe-arrival-made");
    await noNotice(desk, "on the DM's other device, which made nothing");
    assert.equal(await notice(ana).count(), 0);
    assert.equal(anaSocket.everSaw(copy), false, "a frame to Ana named the new scene");
    assert.equal(anaSocket.everSaw("Crypt"), false);

    await act(phone, "Not now").click();
    await noNotice(phone, "after Not now");
    await showScene(phone, MAT);
    await showScene(phone, "Crypt (copy)");
    await phone.waitForTimeout(500);
    assert.equal(await notice(phone).count(), 0, "the notice came back with the scene");
    assert.equal(moves(phoneSocket), sent, "Not now moved the players");
    await home(phone);
  });

  test("fe10arrival-2. Move players here waits busy with focus kept, then names who has no token and the Wolf left behind", async () => {
    await source("Cave");
    const sent = moves(phoneSocket);
    const copy = await duplicate(phone, "Cave");
    await noticeSays(phone, "Only you see Cave (copy). Players are on Battle mat.");
    wire.held = [];
    await act(phone, "Move players here").focus();
    await phone.keyboard.press("Enter");
    await waitFor("the button to say that it waits", async () => (await act(phone, "Move players here").getAttribute("aria-busy")) === "true" || null);
    await phone.keyboard.press("Enter");
    await focusIs(phone, "Move players here", "focus while the move is out");
    await noticeSays(phone, "Only you see Cave (copy). Players are on Battle mat.");
    await playersOn(copy);
    release();
    await noticeSays(phone, /^Players are on Cave \(copy\)\. (Thistle and Bree|Bree and Thistle) have no token here\. Thistle's companion Wolf stays on Battle mat\.$/);
    await focusIs(phone, "Place their tokens", "focus once the players are there");
    await heard(phone, /have no token here\. Thistle's companion Wolf stays on Battle mat\./);
    assert.equal(moves(phoneSocket), sent + 1, "one move, however often it was pressed");
    await shots.take(phone, "fe-arrival-moved");
  });

  test("fe10arrival-3. Place their tokens puts both on the map with one tap, and one Undo takes both back", async () => {
    const copy = sceneNamed("Cave (copy)")!;
    await act(phone, "Place their tokens").click();
    await noNotice(phone, "once the placing starts");
    assert.equal(await phone.locator("dialog[data-rvtt-sheet]").filter({ visible: true }).count(), 0, "a sheet covers the map");
    await phone.getByText(/^Tap the map to place (Thistle and Bree|Bree and Thistle)\.$/).first().waitFor();
    await shots.take(phone, "fe-arrival-placing");
    await tapCell(phone, BOUNDS, { x: 8, y: 7 });
    const placed = await waitFor("both on the map", () => {
      const both = standing(phoneSocket, copy);
      return both.length === 2 ? both : null;
    });
    assert.equal(new Set(placed.map((t) => `${t.x},${t.y}`)).size, 2, "each has a space of its own");
    assert.deepEqual(new Set(placed.map((t) => ("ref" in t.actor ? t.actor.ref : ""))), new Set([run.thistle, run.bree]));
    await phone.getByRole("button", { name: "Undo", exact: true }).first().click();
    await waitFor("neither on the map", () => standing(phoneSocket, copy).length === 0 || null);
  });

  test("fe10arrival-3b. a tap beside a wall on Explore keeps both on that side of it, and Ana explores nothing past it", async () => {
    const wallX = 10;
    const cellar = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: cellar, name: "Cellar", bounds: BOUNDS, fogEnabled: true, autoWalls: "off", vision: { on: true, light: "bright" } } });
    await ops.send({ t: "build.edge", sceneId: cellar, edges: Array.from({ length: BOUNDS.h }, (_, y) => ({ key: `${wallX},${y},w`, feature: { kind: "wall" } })) });
    await waitFor("Cellar", () => sceneNamed("Cellar") ?? null);
    const copy = await duplicate(phone, "Cellar");
    await act(phone, "Move players here").click();
    // Nobody there sees yet, so the move asks first.
    await past(phone);
    await act(phone, "Move players anyway").click();
    await playersOn(copy);
    await past(phone);
    await act(phone, "Place their tokens").click();
    await noNotice(phone, "once the placing starts");
    // The square right of the tapped one is the first the second character tries, and the wall stands between them.
    const tap = { x: wallX - 1, y: 7 };
    await tapCell(phone, BOUNDS, tap);
    const placed = await waitFor("both on the map", () => {
      const both = standing(phoneSocket, copy);
      return both.length === 2 ? both : null;
    });
    await shots.take(phone, "fe-arrival-beside-wall");
    const cells = Array.from({ length: BOUNDS.w * BOUNDS.h }, (_, k) => ({ x: k % BOUNDS.w, y: Math.floor(k / BOUNDS.w) }));
    const seen = () => cells.filter((cell) => !isCellFullyFogged(anaSocket.state!.fogTiles, copy, cell));
    await waitFor("Ana to see the tapped square and the room's far corner", () => {
      const now = seen();
      return (now.some((c) => c.x === tap.x && c.y === tap.y) && now.some((c) => c.x === 0 && c.y === 0)) || null;
    });
    assert.deepEqual(seen().filter((c) => c.x >= wallX), [], "Ana explored ground past the wall");
    assert.equal(new Set(placed.map((t) => `${t.x},${t.y}`)).size, 2, "each has a space of its own");
    assert.ok(placed.every((t) => t.x < wallX), JSON.stringify(placed.map((t) => [t.x, t.y])));
    // An undo takes the tokens and leaves what was explored, so the ground itself had to stay unseen.
    await phone.getByRole("button", { name: "Undo", exact: true }).first().click();
    await waitFor("neither on the map", () => standing(phoneSocket, copy).length === 0 || null);
    assert.deepEqual(seen().filter((c) => c.x >= wallX), []);
    // The next step goes on where the one before left the players and the phone.
    const cave = sceneNamed("Cave (copy)")!;
    await ops.send({ t: "room.setPlayerScene", sceneId: cave });
    await playersOn(cave);
    await showScene(phone, "Cave (copy)");
    await closeSheet();
  });

  test("fe10arrival-4. Place here under a Party row closes the sheet and places that character", async () => {
    const copy = sceneNamed("Cave (copy)")!;
    const party = await openSheet("Party");
    const place = party.getByRole("button", { name: "Place Thistle here", exact: true });
    await place.waitFor();
    assert.equal(await party.getByText("Not on this scene", { exact: true }).count(), 2);
    assert.equal(await party.getByRole("button", { name: /^Thistle: .*, not on this scene$/ }).isDisabled(), true, "the row itself stays off");
    await shots.take(phone, "fe-arrival-party-row");
    await place.click();
    await party.waitFor({ state: "detached" });
    await phone.getByText("Tap the map to place Thistle.").first().waitFor();
    await tapCell(phone, BOUNDS, { x: 8, y: 7 });
    await waitFor("Thistle on the map", () => (standing(phoneSocket, copy).length === 1 ? true : null));
    await openSheet("Party");
    await party.getByRole("button", { name: "Place Bree here", exact: true }).waitFor();
    assert.equal(await place.count(), 0, "Thistle stands there now");
    await home(phone);
  });

  test("fe10arrival-5. a scene with no fog asks in place, Cancel sends nothing, and a blackout stays on through the move", async () => {
    await source("Vault", false);
    await ops.send({ t: "view.blackout", blackout: true });
    const sent = moves(phoneSocket);
    const copy = await duplicate(phone, "Vault");
    const made = "Only you see Vault (copy). Players are on Battle mat. Players see black until you end the blackout.";
    await noticeSays(phone, made);
    await act(phone, "Move players here").click();
    await noticeSays(phone, "Fog is off here, so players will see the whole scene.");
    assert.deepEqual(await notice(phone).getByRole("button").allInnerTexts(), ["Cancel", "Move players anyway"]);
    await shots.take(phone, "fe-arrival-asks");
    await act(phone, "Cancel").click();
    await noticeSays(phone, made);
    assert.equal(moves(phoneSocket), sent, "the question sent nothing");
    // Its answer stands where the button was, so the second tap of a double tap lands on it.
    await past(phone);
    const spot = (await act(phone, "Move players here").boundingBox())!;
    for (const wait of [120, 400]) {
      await phone.touchscreen.tap(spot.x + spot.width / 2, spot.y + spot.height / 2);
      await phone.waitForTimeout(wait);
    }
    await noticeSays(phone, "Fog is off here, so players will see the whole scene.");
    assert.equal(moves(phoneSocket), sent, "a double tap answered its own question");
    await past(phone);
    await act(phone, "Move players anyway").click();
    await noticeSays(phone, /^Players are on Vault \(copy\)\. .* have no token here\. .* Players see black until you end the blackout\.$/);
    await waitFor("the players on the copy", () => state().meta.playerSceneId === copy || null);
    assert.equal(state().meta.view?.blackout, true, "the move ended the blackout");
    await act(phone, "Not now").click();
    await noNotice(phone, "after Not now");
    await ops.send({ t: "view.blackout", blackout: false });
    await home(phone);
  });

  test("fe10arrival-6. a refused move says so in place with its buttons back, and as a toast once the notice is gone", async () => {
    await source("Hall");
    await duplicate(phone, "Hall");
    await noticeSays(phone, "Only you see Hall (copy). Players are on Battle mat.");
    // A scene nobody has, so the server refuses the move.
    wire.spoil = (frame) => ((frame.op as Json).t === "room.setPlayerScene" ? { ...frame, op: { ...(frame.op as Json), sceneId: uuidv7() } } : frame);
    await act(phone, "Move players here").click();
    await noticeSays(phone, /^Players not moved\. .+ Only you see Hall \(copy\)\. Players are on Battle mat\.$/);
    await act(phone, "Move players here").waitFor();
    await heard(phone, /Players not moved\./);
    await shots.take(phone, "fe-arrival-refused");

    wire.held = [];
    await act(phone, "Move players here").click();
    await act(phone, "Not now").click();
    await noNotice(phone, "after Not now, with the move still out");
    await phone.waitForTimeout(500);
    release();
    await phone.locator("[data-toast], [data-toast-form]").filter({ hasText: /Players not moved\./ }).first().waitFor();
    assert.equal(await notice(phone).count(), 0);
    wire.spoil = null;
    assert.equal(state().meta.playerSceneId, run.mat);
    await home(phone);
  });

  test("fe10arrival-7. on a computer, a move from the Scenes list brings the same notice, and Enter places the party at the marker", async () => {
    await showScene(desk, "Hall (copy)");
    await noNotice(desk, "on a scene another device made");
    const copy = sceneNamed("Hall (copy)")!;
    const panel = await scenesOf(desk);
    await (await movePlayersLine(desk, "Hall (copy)")).click();
    await noticeSays(desk, /^Players are on Hall \(copy\)\. (Thistle and Bree|Bree and Thistle) have no token here\./);
    await noNotice(phone, "on the device that moved nobody");
    await act(desk, "Place their tokens").focus();
    await desk.keyboard.press("Enter");
    const marker = desk.getByRole("application", { name: /^Placement marker for (Thistle and Bree|Bree and Thistle)$/ });
    await marker.waitFor();
    assert.equal(await desk.locator("[data-place-ghost]").count(), 2, "a ghost for each");
    await waitFor("focus on the marker", () => marker.evaluate((el) => ((globalThis as unknown as { document: Doc }).document.activeElement as unknown) === (el as unknown)));
    await shots.take(desk, "fe-arrival-marker");
    await desk.keyboard.press("Enter");
    await waitFor("both on the map", () => (standing(deskSocket, copy).length === 2 ? true : null));
    await waitFor("the words", async () => /^Placed (Thistle and Bree|Bree and Thistle)\.$/.test(((await desk.locator("[data-rvtt-tool-status]").textContent()) ?? "").trim()) || null);
    await home(desk);
  });

  test("fe10arrival-8. a Universal VTT import ends with the notice", async () => {
    const file = path.join(work, "Small_hall.dd2vtt");
    await writeUvtt(file);
    await (await newSceneFromVtt(await scenesOf(desk))).setInputFiles(file);
    const dialog = desk.getByRole("dialog", { name: "Import a Universal VTT map" });
    await dialog.getByRole("button", { name: "Create scene", exact: true }).click();
    await dialog.waitFor({ state: "detached", timeout: 60_000 });
    await noticeSays(desk, /^Only you see Small hall\. Players are on Battle mat\.$/);
    await act(desk, "Not now").click();
    await home(desk);
  });

  test("fe10arrival-9. a Battle mat from New scene ends with the notice", async () => {
    const form = await openNewScene(await openSheet("Scenes"));
    await form.getByRole("radio", { name: "Battle mat", exact: true }).click();
    await form.getByRole("textbox", { name: "Scene name" }).fill("Clearing");
    await form.getByRole("button", { name: "Create", exact: true }).click();
    await noticeSays(phone, "Only you see Clearing. Players are on Battle mat.");
    await act(phone, "Not now").click();
    await home(phone);
  });

  test("fe10arrival-9b. a scene made while the connection is down opens once it is back, with the notice and no word of a deleted scene", async () => {
    const form = await openNewScene(await openSheet("Scenes"));
    await form.getByRole("radio", { name: "Battle mat", exact: true }).click();
    await form.getByRole("textbox", { name: "Scene name" }).fill("Made offline");
    wire.down = true;
    await wire.page!.close({ code: 1012 });
    await wire.upstream!.close();
    await phone.getByText(/^Reconnecting/).first().waitFor();
    await form.getByRole("button", { name: "Create", exact: true }).click();
    await phone.waitForTimeout(1_000);
    assert.equal(sceneNamed("Made offline"), undefined, "the server has the scene already");
    wire.down = false;
    const id = await waitFor("the scene on the server", () => sceneNamed("Made offline") ?? null, 30_000);
    await waitFor("the scene on the phone", () => phoneSocket.you?.sceneId === id || null, 30_000);
    await noticeSays(phone, "Only you see Made offline. Players are on Battle mat.");
    assert.equal(await phone.getByText(/could not be opened/).count(), 0);
    await shots.take(phone, "fe-arrival-made-offline");
    await act(phone, "Not now").click();
    await home(phone);
  });

  test("fe10arrival-10. the notice and the Party row line up upright, sideways and small, at 100% and 200%, with nothing past their sides, and beside a small phone's sideways sheet the notice ends over the toolbar", async () => {
    const lines: string[] = [];
    const measure = async (root: Locator, screen: string) => {
      lines.push(...alignmentLines(await measureAlignment(root), screen));
      const past = await root.evaluate((el) => {
        const e = el as unknown as { scrollWidth: number; clientWidth: number };
        return e.scrollWidth - e.clientWidth;
      });
      if (past > 1) lines.push(`${screen}: ${past} px past its side`);
    };
    /** The notice's words keep room for a readable part of them, and each button is whole inside the notice. */
    const readable = async (screen: string) => {
      const got = await notice(phone).evaluate((el) => {
        type Rect = { left: number; right: number; top: number; bottom: number };
        type Part = { textContent: string | null; parentElement: Part; clientWidth: number; clientHeight: number; getAttribute(name: string): string | null; getBoundingClientRect(): Rect; querySelector(s: string): Part; querySelectorAll(s: string): Iterable<Part> };
        const box = el as unknown as Part;
        const g = globalThis as unknown as { getComputedStyle(n: Part): { fontSize: string; lineHeight: string } };
        const words = box.querySelector("span[id]").parentElement;
        const outer = box.getBoundingClientRect();
        const cut = [...box.querySelectorAll("button")].filter((b) => {
          // Words without a box stand on the notice's edge, and the tap area round them reaches a little past it.
          const r = (b.getAttribute("data-hang") === null ? b : b.querySelector("[data-words]")).getBoundingClientRect();
          return r.left < outer.left || r.right > outer.right || r.top < outer.top || r.bottom > outer.bottom;
        });
        const type = g.getComputedStyle(words);
        const px = Number.parseFloat;
        return { em: words.clientWidth / px(type.fontSize), rows: Math.round(words.clientHeight / px(type.lineHeight)), cut: cut.map((b) => b.textContent) };
      });
      // "Only you see" on one line, and as much of the scene's name on the next.
      if (got.em < 6.4 || got.em * got.rows < 12.8) lines.push(`${screen}: ${got.rows} lines of ${got.em.toFixed(1)} em for its words`);
      if (got.cut.length > 0) lines.push(`${screen}: ${got.cut.join(", ")} out of the notice`);
    };
    /** The notice ends over the toolbar, and each of its buttons does once scrolled to, where a tap reaches it. */
    const overToolbar = async (screen: string) => {
      const foot = (await phone.getByRole("navigation", { name: "Tools" }).boundingBox())!.y;
      const box = (await notice(phone).boundingBox())!;
      if (box.y < 0 || box.y + box.height > foot + 1) lines.push(`${screen}: from ${Math.round(box.y)} to ${Math.round(box.y + box.height)}, the toolbar at ${Math.round(foot)}`);
      for (const button of await notice(phone).getByRole("button").all()) {
        await button.scrollIntoViewIfNeeded();
        const b = (await button.boundingBox())!;
        if (b.y < box.y || b.y + b.height > Math.min(foot, box.y + box.height) + 1) lines.push(`${screen}: ${await button.textContent()} from ${Math.round(b.y)} to ${Math.round(b.y + b.height)}, the toolbar at ${Math.round(foot)}`);
        else await button.click({ trial: true, timeout: 3_000 });
      }
    };
    /** How far the notice is scrolled. */
    const scrolled = () => notice(phone).evaluate((el) => (el as unknown as { firstElementChild: { scrollTop: number } }).firstElementChild.scrollTop);
    await source("Long gallery under the old north tower");
    for (const scale of [1, 2]) {
      await roomFor(7);
      await phone.setViewportSize(PHONE);
      await phone.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await openPage(phone, `${server.origin}/r/${run.roomId}`);
      await phone.getByRole("status", { name: "Connected" }).first().waitFor();
      await phone.locator(".konvajs-content").first().waitFor();
      await showScene(phone, "Crypt");
      const party = await openSheet("Party");
      await party.getByRole("button", { name: "Place Thistle here", exact: true }).scrollIntoViewIfNeeded();
      await measure(party.getByRole("listitem").filter({ hasText: "Not on this scene" }).first(), `a Party row at ${scale * 100}%`);
      await shots.take(phone, `fe-arrival-party-row-${scale * 100}`);
      await home(phone);
      const copy = await duplicate(phone, "Long gallery under the old north tower");
      await closeSheet();
      for (const size of [PHONE, SIDEWAYS, SMALL]) {
        await phone.setViewportSize(size);
        await notice(phone).waitFor();
        await phone.waitForTimeout(300);
        await measure(notice(phone), `the notice, ${size.width}x${size.height} at ${scale * 100}%`);
        await readable(`the notice, ${size.width}x${size.height} at ${scale * 100}%`);
        await shots.take(phone, `fe-arrival-notice-${size.width}-${scale * 100}`);
      }
      await phone.setViewportSize(PHONE);
      await act(phone, "Not now").click();
      await home(phone);
      await ops.send({ t: "scene.delete", sceneId: copy });
    }
    // Without fog the move asks first. A duplicate leaves the Scenes sheet open beside the map.
    await source("Long gallery over the old south cellar", false);
    for (const [size, scale] of [
      [{ width: 667, height: 375 }, 1.3],
      [{ width: 568, height: 320 }, 1],
    ] as const) {
      await roomFor(7);
      await phone.setViewportSize(size);
      await phone.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await openPage(phone, `${server.origin}/r/${run.roomId}`);
      await phone.getByRole("status", { name: "Connected" }).first().waitFor();
      await phone.locator(".konvajs-content").first().waitFor();
      const copy = await duplicate(phone, "Long gallery over the old south cellar");
      await notice(phone).waitFor();
      for (const sheet of ["beside the Scenes sheet", "without a sheet"]) {
        if (sheet === "without a sheet") await closeSheet();
        else assert.equal(await phone.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]').isVisible(), true, "the duplicate left the Scenes sheet open");
        const screen = `the notice, ${size.width}x${size.height} at ${scale * 100}% ${sheet}`;
        const shot = `fe-arrival-short-${size.width}-${sheet === "without a sheet" ? "alone" : "sheet"}`;
        await phone.waitForTimeout(300);
        await measure(notice(phone), screen);
        await readable(screen);
        await overToolbar(screen);
        await shots.take(phone, shot);
        await act(phone, "More").click();
        await shots.take(phone, `${shot}-more`);
        await overToolbar(`${screen}, opened`);
        await act(phone, "Move players here").click();
        await act(phone, "Cancel").waitFor();
        const from = await scrolled();
        if (from !== 0) lines.push(`${screen}: its question starts ${from} px above its top`);
        await shots.take(phone, `${shot}-asks`);
        await overToolbar(`${screen}, asking`);
        await act(phone, "Less").click();
        await readable(`${screen}, asking`);
        await overToolbar(`${screen}, asking, cut short`);
        await act(phone, "Cancel").click();
        await past(phone);
      }
      await act(phone, "Not now").click();
      await phone.setViewportSize(PHONE);
      await home(phone);
      await ops.send({ t: "scene.delete", sceneId: copy });
    }
    assert.deepEqual(lines, []);
  });

  test("fe10arrival-10b. on a small phone at 130%, over the open Scenes sheet, More, Move players here and Not now are all whole and in reach without a swipe, and so are the two answers once the move asks", async () => {
    await source("Crypt under the hill", false);
    await roomFor(7);
    await phone.setViewportSize(SMALL);
    await phone.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
    await openPage(phone, `${server.origin}/r/${run.roomId}`);
    await phone.getByRole("status", { name: "Connected" }).first().waitFor();
    await phone.locator(".konvajs-content").first().waitFor();
    const copy = await duplicate(phone, "Crypt under the hill");
    await notice(phone).waitFor();
    assert.equal(await phone.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]').isVisible(), true, "the duplicate left the Scenes sheet open");
    await phone.waitForTimeout(400);
    await shots.take(phone, "fe-arrival-320-130-sheet");
    const cut = () => notice(phone).evaluate((el) => {
      type Rect = { left: number; right: number; top: number; bottom: number };
      type Part = { textContent: string; dataset: Record<string, string | undefined>; getBoundingClientRect(): Rect; contains(n: unknown): boolean; querySelectorAll(s: string): Iterable<Part> };
      const g = globalThis as unknown as { document: { elementFromPoint(x: number, y: number): unknown } };
      const box = (el as unknown as Part).getBoundingClientRect();
      return [...(el as unknown as Part).querySelectorAll("button")].flatMap((b) => {
        // The tap area of words without a box reaches past them, over the notice's padding.
        const r = (b.dataset.kind === "leave" ? [...b.querySelectorAll("[data-words]")][0]! : b).getBoundingClientRect();
        const inside = r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom + 0.5;
        // Each corner, drawn in from the rounded edge, is the button's own: nothing cuts it or lies over it.
        const shown = [r.top + 6, r.bottom - 6].every((y) => [r.left + 8, r.right - 8].every((x) => b.contains(g.document.elementFromPoint(x, y))));
        return inside && shown ? [] : [`${b.textContent}: ${JSON.stringify(r)} in ${JSON.stringify(box)}`];
      });
    });
    assert.deepEqual(await cut(), []);
    assert.deepEqual(await notice(phone).getByRole("button").allInnerTexts(), ["More", "Not now", "Move here"]);
    // Its name begins with the words it shows, so voice control finds it by them, and goes on to who moves.
    await act(phone, "Move here. Move players here").click();
    await noticeSays(phone, "Fog is off here, so players will see the whole scene.");
    await shots.take(phone, "fe-arrival-320-130-sheet-asks");
    assert.deepEqual(await cut(), []);
    assert.deepEqual((await notice(phone).getByRole("button").allInnerTexts()).filter((words) => words !== "More"), ["Cancel", "Move now"], "the press shows that it was heard");
    await act(phone, "Move now. Move players anyway").waitFor();
    await past(phone);
    await act(phone, "Cancel").click();
    await past(phone);
    await act(phone, "Not now").click();
    await phone.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await phone.setViewportSize(PHONE);
    await openPage(phone, `${server.origin}/r/${run.roomId}`);
    await home(phone);
    await ops.send({ t: "scene.delete", sceneId: copy });
  });

  test("fe-notices-2. in an upright sheet at 390 x 844 at 200%, what the move asks shows from its first line, for all that a finger scrolled the notice down to its button (NOTICE-SLOT-SCROLL)", async () => {
    await source("Cellar under the mill, flooded to the knee", false);
    await roomFor(2);
    await phone.setViewportSize(PHONE);
    await phone.evaluate(() => localStorage.setItem("rvtt.uiScale", "2"));
    await openPage(phone, `${server.origin}/r/${run.roomId}`);
    await phone.getByRole("status", { name: "Connected" }).first().waitFor();
    const copy = await duplicate(phone, "Cellar under the mill, flooded to the knee");
    await openSheet("Party");
    const box = phone.locator("dialog[data-rvtt-sheet] [data-rvtt-modal-notices]");
    const move = act(phone, "Move players here");
    await move.evaluate((el) => (el as unknown as { scrollIntoView(o: unknown): void }).scrollIntoView({ block: "end" }));
    const scrolled = () => box.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
    assert.ok((await scrolled()) > 10, "the notice is too low for this step to show anything");
    await move.click();
    await noticeSays(phone, "Fog is off here, so players will see the whole scene.");
    await phone.waitForTimeout(200);
    const at = (await notice(phone).locator("span[id]").boundingBox())!;
    const seen = (await box.boundingBox())!;
    await shots.take(phone, "fe-notices-asks-in-sheet");
    assert.ok(at.y >= seen.y - 1 && at.y + 24 <= seen.y + seen.height, `the question starts at ${at.y}, the notices' box is ${seen.y} to ${seen.y + seen.height}`);
    await act(phone, "Cancel").click();
    await closeSheet();
    await phone.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await openPage(phone, `${server.origin}/r/${run.roomId}`);
    await phone.getByRole("status", { name: "Connected" }).first().waitFor();
    await home(phone);
    await ops.send({ t: "scene.delete", sceneId: copy });
  });

  test("fe10arrival-11. no console errors", () => {
    for (const c of Object.values(consoles)) assert.deepEqual(c.errors, [], c.label);
  });
});
