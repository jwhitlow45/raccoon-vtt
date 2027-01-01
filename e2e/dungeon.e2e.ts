import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { versionChar } from "../client/features/dungeon/seed.ts";
import { GENERATOR_VERSION } from "../client/features/dungeon/settings.ts";
import { CHUNK_CELLS, type BuildChunk, type FreeWall, type RoomState } from "../shared/model.ts";
import { placedOnHex } from "../shared/rules/footprint.ts";
import { hexAt, type HexGrid } from "../shared/rules/hex.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { pressScene, pressSettled, removeTwice } from "./helpers/pressAgain.ts";
import { undoSetup } from "./helpers/undoScope.ts";
import { mapCanvasBox, ConsoleWatch, leaveNewScene, openSideTab, OpSocket, pagePoint, pickTool, readCamera, Shots, sideTabName, SocketWatch, startServer, waitFor, wholeInReach, openNewScene, type Server } from "./harness.ts";

/**
 * The dungeon generator end to end (docs/design/design-v1-dungeon-generator.md
 * 14, prefix DG), on the real server serving the production build: the DM
 * on a desktop and Pat on a phone. New scene's Dungeon kind offers Generate
 * a dungeon, on squares and hexes. The dialog draws a fixed seed's
 * preview with its status line, reads a bad seed and another version's,
 * rerolls, and drops a late preview when closed. Make sends every op in
 * one Setup group, the scene opens framed on its entrance with no starting
 * view stored, one Undo setup takes it back and Redo setup brings it back,
 * a generated door opens from the map, and Pat on Explore gets only what
 * the party saw. Make's main-thread time is measured under Chrome's 4x CPU
 * slowdown, with a DM who hides the dialog and opens the scene mid-send.
 * Phase 3 (DG3) makes a hex dungeon and edits rooms in the dialog.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus forty-three. The other
 * environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 43;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-dungeon-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
/** A seed of this generator's version, so its dungeon is the same on every run. */
const SEED = `${versionChar()}K7Q-H2MX-A9F0-TW15`;
/** Two dungeons of the first choices, one with a secret room, which the foot counts in words of its own: on a phone they take a second line. */
const NO_SECRET_ROOM = `${versionChar()}PN1-E67Q-7HQT-CDXZ`;
const SECRET_ROOM = `${versionChar()}RCY-RYG9-D34H-ZRFN`;
/** DG3: a hex Medium on the default choices whose Secret doors at Many keeps secret doors. */
const HEX_SEED = `${versionChar()}SD0-BPEJ-DMYA-EJ6R`;
const HEX: HexGrid = { shape: "hex", orient: "rows" };
/** The same seed as a DM might type it: lower case, spaces, O for 0 and L for 1. */
const SEED_TYPED = `${versionChar().toLowerCase()}k7q h2mx a9fo twl5`;
/** The words for a seed that does not read, its example a seed of this version. */
const SEED_BAD = `A seed is 16 letters and digits, like ${versionChar()}K7Q-H2MX-A9F3-TWQ5.`;
/** A seed whose version character is not this generator's. */
const OTHER_VERSION = `${versionChar(GENERATOR_VERSION + 1)}K7Q-H2MX-A9F3-TWQ5`;
/** Main-thread limits under the 4x slowdown (design section 8). */
const TASK_LIMIT_MS = 100;

/**
 * The reference task's time at 4x on a quiet computer of the kind the 100 ms
 * limit was set on (23 to 24 ms), where Make's dispatch task reads under
 * 70 ms. A slower machine, such as a CI runner with two shared CPUs, stretches
 * both alike, so the limit grows with the reference task there and never
 * shrinks below 100 ms. A fixed limit failed on the runner (106 and 118 ms),
 * and none at all would let any regression through.
 */
const REFERENCE_QUIET_MS = 25;

/**
 * Room for one draw on a shared machine. The reference is the least of five
 * runs, but Make runs once: on the CI runners it took 3.1 to 5.4 times the
 * reference, on both sides of a limit of 4 times.
 */
const ONE_DRAW = 1.5;

/** The design's limit, scaled by how much slower this machine runs the reference task than the quiet one. The room for one draw grows in with it, so the quiet computer keeps 100 ms. */
function taskLimit(referenceMs: number): number {
  const slower = Math.max(1, referenceMs / REFERENCE_QUIET_MS);
  return Math.round(TASK_LIMIT_MS * slower * Math.min(ONE_DRAW, slower));
}

/**
 * A fixed piece of main-thread work shaped like Make's dispatch (objects
 * built, written as JSON and read back, and filed in a Map), timed in the
 * page as one task. The least of five, since a busy machine only ever adds.
 */
async function referenceTaskMs(page: Page): Promise<number> {
  let least = Infinity;
  for (let k = 0; k < 5; k++) {
    least = Math.min(least, await page.evaluate(() => {
      const perf = (globalThis as unknown as { performance: { now(): number } }).performance;
      const start = perf.now();
      const cells: { id: string; x: number; y: number; terrain: Record<string, number> }[] = [];
      for (let i = 0; i < 20_000; i++) cells.push({ id: `c${i}`, x: i % 97, y: (i * 7) % 89, terrain: { [`t${i % 13}`]: i } });
      const back = JSON.parse(JSON.stringify(cells)) as typeof cells;
      const byId = new Map<string, (typeof cells)[number]>();
      for (const c of back) byId.set(c.id, c);
      if (byId.size !== cells.length) throw new Error("the reference task lost a cell");
      return perf.now() - start;
    }));
  }
  return least;
}

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let pat: Page;
let dmCdp: CDPSession;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const consoles = { dm: new ConsoleWatch("dm"), pat: new ConsoleWatch("pat") };

const run = {
  roomId: "",
  roomName: `E2E dungeon ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  firstSceneId: "",
  patId: "",
  thornChar: uuidv7(),
  thorn: uuidv7(),
  sceneId: "",
  hexSceneId: "",
  hexThorn: uuidv7(),
  /** What each measure found, for the report. */
  measured: [] as string[],
};

function state(socket: SocketWatch): RoomState | null {
  return socket.state;
}

async function join(context: BrowserContext, name: string, color: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

async function scenesPanel(page: Page): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if ((await tabs.count()) > 0 && (await tabs.isVisible())) {
    await openSideTab(page, "Scenes");
    return page.getByRole("tabpanel", { name: sideTabName("Scenes") });
  }
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]');
  if ((await sheet.count()) > 0 && (await sheet.isVisible())) return sheet;
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Scenes/ }).click();
  await sheet.waitFor();
  return sheet;
}

/** New scene's form, opened first where it is folded, as a phone folds it once the room has a scene (docs/design/design-v1-panel-groups.md 6.2). */
function newSceneForm(panel: Locator): Promise<Locator> {
  return openNewScene(panel);
}

function dialogOf(page: Page): Locator {
  return page.getByRole("dialog", { name: "Generate a dungeon" });
}

/** The status line at the dialog's foot once a preview stands, read when it holds still. It keeps the old dungeon's counts, busy, while the next one draws. */
async function statusText(dialog: Locator, timeout = 30_000): Promise<string> {
  const line = dialog.locator("footer [aria-live=polite]:not([aria-busy=true])");
  await line.waitFor({ timeout });
  let last = "";
  await waitFor("the status line to hold still", async () => {
    const now = (await line.innerText()).trim();
    const still = now === last && now !== "";
    last = now;
    return still ? now : null;
  });
  return last;
}

async function previewImg(dialog: Locator): Promise<Locator> {
  const img = dialog.getByRole("img", { name: /^Preview of the dungeon: \d+ rooms?(, \d+ secret doors?)?(, \d+ lit rooms?)?(, \d+ monsters?)?, entrance on the (west|north|east|south) side\.$/ });
  await img.waitFor({ timeout: 30_000 });
  return img;
}

/** New scene's Dungeon form, then Generate a dungeon, once its preview has drawn. */
async function openDialog(page: Page): Promise<Locator> {
  const form = await newSceneForm(await scenesPanel(page));
  await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
  await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).click();
  const dialog = dialogOf(page);
  await previewImg(dialog);
  return dialog;
}

/** A named mark under one of the dialog's sliders. */
function mark(dialog: Locator, slider: string, name: string): Locator {
  return dialog.getByRole("radiogroup", { name: `${slider} marks`, exact: true }).getByRole("radio", { name, exact: true });
}

async function seedField(dialog: Locator): Promise<Locator> {
  return dialog.getByRole("textbox", { name: "Seed", exact: true });
}

/**
 * Holds or fails the page's canvas encoding, which the preview's picture
 * waits on after the worker has answered: "hold" queues each encode until
 * `releaseEncodes`, "fail" answers it with no image, "pass" lets it run.
 * The dialog sends nothing while open, so no other picture is drawn then.
 */
async function encodes(page: Page, mode: "hold" | "fail" | "pass"): Promise<void> {
  await page.evaluate((m) => {
    type Cb = (blob: Blob | null) => void;
    type Proto = { toBlob(this: unknown, cb: Cb, ...rest: unknown[]): void };
    const g = globalThis as unknown as { __dgEncode?: { mode: string; held: (() => void)[] }; HTMLCanvasElement: { prototype: Proto } };
    if (!g.__dgEncode) {
      const gate = { mode: "pass", held: [] as (() => void)[] };
      g.__dgEncode = gate;
      const proto = g.HTMLCanvasElement.prototype;
      const own = proto.toBlob;
      proto.toBlob = function (this: unknown, cb: Cb, ...rest: unknown[]) {
        if (gate.mode === "fail") return void cb(null);
        if (gate.mode === "hold") return void gate.held.push(() => own.call(this, cb, ...rest));
        own.call(this, cb, ...rest);
      };
    }
    g.__dgEncode.mode = m;
  }, mode);
}

/** How many encodes wait on the hold, each one a picture whose answer is in. */
function heldEncodes(page: Page): Promise<number> {
  return page.evaluate(() => (globalThis as unknown as { __dgEncode?: { held: unknown[] } }).__dgEncode?.held.length ?? 0);
}

/** Lets every held encode run, and later ones pass. */
async function releaseEncodes(page: Page): Promise<void> {
  await page.evaluate(() => {
    const gate = (globalThis as unknown as { __dgEncode?: { mode: string; held: (() => void)[] } }).__dgEncode;
    if (!gate) return;
    gate.mode = "pass";
    for (const run of gate.held.splice(0)) run();
  });
}

/** The ops this page sent since `from`, as the frames carry them. */
function opsSent(socket: SocketWatch, from: number): { op: { t: string; scene?: { id: string; defaultView?: unknown } }; g?: string; groupScope?: string }[] {
  return socket.sent
    .slice(from)
    .map((f) => JSON.parse(f) as { t: string })
    .filter((m): m is { t: "op"; op: { t: string }; g?: string; groupScope?: string } => m.t === "op") as never;
}

/**
 * Presses Make under Chrome's 4x CPU slowdown and waits for the dialog to
 * close. `dispatchMs` is the task the press ran in, where every op is
 * dispatched (0 when it was no long task). `makeMs` is the main thread's
 * task time from the press to the dialog closing (CDP's TaskDuration), the
 * answers and the new scene's first drawing included, and `tasks` every
 * long task (over 50 ms) in that span. `limitMs` is the dispatch task's
 * limit on this machine, from the reference task timed just before.
 */
async function makeMeasured(dialog: Locator): Promise<{ makeMs: number; dispatchMs: number; tasks: number[]; limitMs: number; referenceMs: number }> {
  await dmCdp.send("Performance.enable");
  await dmCdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  try {
    const referenceMs = await referenceTaskMs(dm);
    await watchLongTasks(dm);
    await dm.evaluate(() => {
      const g = globalThis as unknown as { __dgPressAt: number | null; addEventListener(t: string, f: () => void, o: unknown): void; performance: { now(): number } };
      g.__dgPressAt = null;
      g.addEventListener("click", () => (g.__dgPressAt ??= g.performance.now()), { capture: true, once: true });
    });
    const taskSeconds = (m: { metrics: { name: string; value: number }[] }) => m.metrics.find((x) => x.name === "TaskDuration")?.value ?? 0;
    const before = taskSeconds(await dmCdp.send("Performance.getMetrics"));
    await dialog.getByRole("button", { name: "Make the scene", exact: true }).click();
    await dialog.waitFor({ state: "detached", timeout: 60_000 });
    const after = taskSeconds(await dmCdp.send("Performance.getMetrics"));
    const read = await dm.evaluate(() => {
      const g = globalThis as unknown as { __dgTasks: { start: number; duration: number }[]; __dgPressAt: number | null };
      return { tasks: g.__dgTasks, pressAt: g.__dgPressAt };
    });
    assert.ok(read.pressAt !== null, "the press reached the page");
    const press = read.tasks.find((t) => read.pressAt !== null && t.start <= read.pressAt && read.pressAt <= t.start + t.duration);
    return { makeMs: Math.round((after - before) * 1000), dispatchMs: Math.round(press?.duration ?? 0), tasks: read.tasks.map((t) => Math.round(t.duration)), limitMs: taskLimit(referenceMs), referenceMs: Math.round(referenceMs) };
  } finally {
    await dmCdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  }
}

/** Whether the map's canvas is what a tap at `p` and a little round it would reach. */
function canvasOnTop(page: Page, p: { x: number; y: number }): Promise<boolean> {
  return page.evaluate((at) => {
    type El = { closest(s: string): El | null };
    const doc = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): El | null } }).document;
    return [[0, 0], [-12, 0], [12, 0], [0, -12], [0, 12]].every(([dx, dy]) => doc.elementFromPoint(at.x + dx!, at.y + dy!)?.closest(".konvajs-content") != null);
  }, p);
}

/** Starts keeping the page's long tasks (over 50 ms), each with its start, in `__dgTasks`, afresh. */
function watchLongTasks(page: Page): Promise<void> {
  return page.evaluate(() => {
    type Observer = { observe(o: unknown): void; disconnect(): void };
    const g = globalThis as unknown as { __dgTasks: { start: number; duration: number }[]; __dgObserver?: Observer; PerformanceObserver: new (cb: (l: { getEntries(): { startTime: number; duration: number }[] }) => void) => Observer };
    g.__dgObserver?.disconnect();
    g.__dgTasks = [];
    g.__dgObserver = new g.PerformanceObserver((list) => {
      for (const e of list.getEntries()) g.__dgTasks.push({ start: e.startTime, duration: e.duration });
    });
    g.__dgObserver.observe({ type: "longtask", buffered: false });
  });
}

function sceneChunks(s: RoomState | null, sceneId: string): BuildChunk[] {
  return Object.values(s?.buildChunks ?? {}).filter((c): c is BuildChunk => !!c && c.sceneId === sceneId);
}

function freeWalls(s: RoomState | null, sceneId: string): FreeWall[] {
  return sceneChunks(s, sceneId).flatMap((c) => c.walls ?? []);
}

function paintedCells(s: RoomState | null, sceneId: string): number {
  let n = 0;
  for (const c of sceneChunks(s, sceneId)) n += Object.keys(c.cells).length;
  return n;
}

describe("dungeon generator", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESKTOP });
    patContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await dmContext.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.origin });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    dmCdp = await dmContext.newCDPSession(dm);
    consoles.dm.attach(dm);
    consoles.pat.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
  });

  after(async () => {
    if (run.measured.length > 0) console.log(`DG measured:\n${run.measured.join("\n")}`);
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

  test("DG-0. the DM's room on a desktop, and Pat with Thorn on a phone", async () => {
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
    await waitFor("the DM's snapshot", () => state(dmSocket));
    run.firstSceneId = state(dmSocket)!.meta.playerSceneId!;
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    run.patId = await join(patContext, "Pat", "#30a46c");
    await ops.send({ t: "character.create", character: { id: run.thornChar, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: { hp: { cur: 20, max: 20, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" } } });
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("Pat's snapshot", () => state(patSocket));
    await dm.locator(".konvajs-content").first().waitFor();
  });

  test("DG-1. Builder only makes an empty scene, Dungeon has Generate a dungeon on whatever the grid (DG3) and no size of its own, and on squares it opens the dialog with focus on Theme", async () => {
    const form = await newSceneForm(await scenesPanel(dm));
    const button = form.getByRole("button", { name: "Generate a dungeon…", exact: true });
    const create = form.getByRole("button", { name: "Create", exact: true });
    await form.getByRole("radio", { name: "Builder", exact: true }).check();
    await create.waitFor();
    assert.equal(await button.count(), 0, "Builder makes an empty scene alone");
    await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
    await button.waitFor();
    assert.equal(await create.count(), 0, "one main button");
    assert.equal(await form.getByRole("textbox", { name: "Squares across", exact: true }).count(), 0, "the size is the dialog's");
    await form.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: "Hex rows", exact: true }).check();
    assert.equal(await button.isDisabled(), false, "DG3: on on hexes");
    await form.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: "Squares", exact: true }).check();
    assert.equal(await button.isDisabled(), false);
    await form.getByLabel("Scene name").fill("Crypt of the north road");
    await button.click();
    const dialog = dialogOf(dm);
    await dialog.waitFor();
    await previewImg(dialog);
    const focused = await dm.evaluate(() => {
      const a = (globalThis as unknown as { document: { activeElement: { type?: string; value?: string } | null } }).document.activeElement;
      return { type: a?.type ?? null, value: a?.value ?? null };
    });
    assert.deepEqual(focused, { type: "radio", value: "dungeon" }, "focus opens on Theme");
    // DGOPTS: Party level says what it changes.
    const band = dialog.getByRole("radiogroup", { name: "Party level", exact: true });
    const helpId = await band.getAttribute("aria-describedby");
    assert.ok(helpId, "Party level has its help");
    assert.equal(await dialog.locator(`[id="${helpId}"]`).textContent(), "How strong the traps are: their save DCs, damage and pit depths follow the SRD for a party of these levels.");
  });

  test("DG-2. a fixed seed draws the same dungeon each time, read case-blind with O as 0 and L as 1, a bad seed keeps the old preview with Make off, and another version's says so", async () => {
    const dialog = dialogOf(dm);
    const seed = await seedField(dialog);
    const make = dialog.getByRole("button", { name: "Make the scene", exact: true });
    await seed.fill(SEED);
    const first = await statusText(dialog);
    // Phase 2's line (words.ts statusLine): secret rooms and secret doors counted where the plan has them.
    assert.match(first, /^\d+ rooms( \(\d+ secret\))?, (no doors|\d+ doors?( \((\d+ locked, \d+ secret|\d+ locked|\d+ secret)\))?), (no traps|\d+ traps?)\.$/);
    const name = await (await previewImg(dialog)).getAttribute("alt");
    await dialog.getByRole("button", { name: "Reroll", exact: true }).click();
    await waitFor("a new seed", async () => ((await seed.inputValue()) !== SEED ? true : null));
    assert.match(await seed.inputValue(), /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    await statusText(dialog);
    await seed.fill(SEED_TYPED);
    await waitFor("the typed seed's status", async () => ((await statusText(dialog)) === first ? true : null));
    assert.equal(await (await previewImg(dialog)).getAttribute("alt"), name, "the same dungeon from the typed seed");
    await shots.take(dm, "DG-2-fixed-seed");

    await seed.fill(SEED.slice(0, 9));
    await dialog.getByText(SEED_BAD, { exact: true }).waitFor();
    assert.equal(await make.isDisabled(), true, "Make is off for a bad seed");
    assert.equal(await (await previewImg(dialog)).getAttribute("alt"), name, "the old preview stays");
    await shots.take(dm, "DG-2-bad-seed");

    await seed.fill(OTHER_VERSION);
    await dialog.getByText("This seed is from another version of the generator, so it makes a different dungeon now.", { exact: true }).waitFor();
    await statusText(dialog);
    await seed.fill(SEED);
    assert.equal(await statusText(dialog), first);
    assert.equal(await make.isDisabled(), false);

    // DG-R1-09: Copy seed copies the seed as read, in its usual form, not the text as typed.
    await seed.fill(SEED_TYPED);
    await waitFor("the typed seed's status", async () => ((await statusText(dialog)) === first ? true : null));
    await dialog.getByRole("button", { name: "Copy seed", exact: true }).click();
    const copied = await waitFor("the copied seed", () => dm.evaluate(() => (globalThis as unknown as { navigator: { clipboard: { readText(): Promise<string> } } }).navigator.clipboard.readText()).then((t) => (t ? t : null)));
    assert.equal(copied, SEED);
    await seed.fill(SEED);
    await statusText(dialog);
  });

  test("DGFIX-1. Make waits for the picture: answered previews still drawing keep Make off with Drawing the dungeon on, a newer answer mid-drawing too, and a picture that fails says so", async () => {
    const dialog = dialogOf(dm);
    const make = dialog.getByRole("button", { name: "Make the scene", exact: true });
    const reroll = dialog.getByRole("button", { name: "Reroll", exact: true });
    const drawing = dialog.getByText("Drawing the dungeon…", { exact: true });
    const status = dialog.locator("footer [aria-live=polite]");
    const counts = await statusText(dialog);
    const was = await (await previewImg(dialog)).getAttribute("alt");
    await encodes(dm, "hold");
    try {
      await reroll.click();
      await waitFor("the first answer's picture held", async () => ((await heldEncodes(dm)) >= 1 ? true : null));
      await drawing.waitFor();
      // DG2-OP-07: the pill holds its words and spinner vertically centered. Its side padding is not asserted: the words sit 1 to 2 px off center sideways, in markup this lane did not change.
      const off = await drawing.evaluate((el: unknown) => {
        type R = { top: number; bottom: number; left: number; right: number };
        type E = { parentElement: E | null; querySelector(s: string): E | null; getBoundingClientRect(): R };
        const g = globalThis as unknown as { getComputedStyle(e: unknown): { position: string }; document: { createRange(): { selectNodeContents(e: unknown): void; getBoundingClientRect(): R } } };
        let pill = el as E | null;
        while (pill && g.getComputedStyle(pill).position !== "absolute") pill = pill.parentElement;
        const spinner = pill?.querySelector("svg");
        if (!pill || !spinner) return null;
        const range = g.document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const spin = spinner.getBoundingClientRect();
        const box = pill.getBoundingClientRect();
        const mid = (r: R) => (r.top + r.bottom) / 2;
        return { textY: Math.abs(mid(text) - mid(box)), spinY: Math.abs(mid(spin) - mid(box)), x: Math.abs(spin.left - box.left - (box.right - (el as E).getBoundingClientRect().right)) };
      });
      assert.ok(off && off.textY <= 1 && off.spinY <= 1, `DG2-OP-07 pill centering ${JSON.stringify(off)}`);
      assert.equal(await make.isDisabled(), true, "answered, its picture not in: Make off");
      assert.deepEqual([(await status.innerText()).trim(), await status.getAttribute("aria-busy")], [counts, "true"], "the counts of the dungeon still shown, busy, never of one not shown");
      assert.equal(await (await previewImg(dialog)).getAttribute("alt"), was, "the old picture stays while the new one draws");
      // A newer answer arrives while the first is still drawing.
      await reroll.click();
      await waitFor("the newer answer's picture held", async () => ((await heldEncodes(dm)) >= 2 ? true : null));
      assert.equal(await make.isDisabled(), true, "a newer answer mid-drawing: Make still off");
      assert.equal(await drawing.isVisible(), true, "and still drawing");
      await shots.take(dm, "DGFIX-1-drawing-held");
    } finally {
      await releaseEncodes(dm);
    }
    await statusText(dialog);
    await waitFor("Make on once the newest picture shows", async () => ((await make.isDisabled()) ? null : true));
    assert.equal(await drawing.count(), 0, "the indicator goes once the picture is in");

    await encodes(dm, "fail");
    try {
      await reroll.click();
      await dialog.getByText("This device could not draw the preview, so Make is off. Reroll or change a choice to try again.", { exact: true }).waitFor();
      assert.equal(await make.isDisabled(), true, "a failed picture: Make off");
      assert.equal(await dialog.getByRole("img", { name: /^Preview of the dungeon/ }).count(), 0, "no older picture stands for it");
      assert.equal(await status.count(), 0, "nor its counts");
      assert.equal(await drawing.count(), 0, "nothing still drawing");
      await shots.take(dm, "DGFIX-1-picture-failed");
    } finally {
      await encodes(dm, "pass");
    }
    await reroll.click();
    await statusText(dialog);
    await waitFor("Make back on", async () => ((await make.isDisabled()) ? null : true));
  });

  test("DG-3. quick choice changes then Cancel while drawing send nothing, and the dialog opens again on the same choices with a new seed", async () => {
    const dialog = dialogOf(dm);
    const sent = dmSocket.sent.length;
    const scenes = Object.keys(state(dmSocket)!.scenes).length;
    await dialog.getByRole("radio", { name: "Crypt", exact: true }).check();
    await dialog.getByRole("radio", { name: "Small", exact: true }).check();
    await dialog.getByRole("radio", { name: "Wide", exact: true }).check();
    // DGOPTS: Page Up jumps Heights to its next mark, a tap on a Traps mark sets it, the arrows step between, and each reads in words.
    const heights = dialog.getByRole("slider", { name: "Heights", exact: true });
    const traps = dialog.getByRole("slider", { name: "Traps", exact: true });
    await heights.focus();
    await heights.press("PageUp");
    assert.equal(await heights.inputValue(), "50", "Page Up from Some to Many");
    assert.equal(await heights.getAttribute("aria-valuetext"), "About 3 rooms of 6 off flat ground");
    await mark(dialog, "Traps", "Many").click();
    assert.equal(await traps.inputValue(), "6");
    assert.equal(await mark(dialog, "Traps", "Many").isChecked(), true);
    assert.equal(await traps.getAttribute("aria-valuetext"), "About 3 traps");
    await traps.press("ArrowLeft");
    assert.equal(await traps.getAttribute("aria-valuetext"), "About 2 traps");
    assert.equal(await mark(dialog, "Traps", "Many").isChecked(), false, "between marks");
    await traps.press("End");
    await shots.take(dm, "DGOPTS-sliders");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await dm.waitForTimeout(1_000);
    assert.equal(opsSent(dmSocket, sent).length, 0, "nothing sent before Make");
    assert.equal(Object.keys(state(dmSocket)!.scenes).length, scenes);
    assert.deepEqual(consoles.dm.errors, [], "a late preview after closing logged nothing");

    const form = await newSceneForm(await scenesPanel(dm));
    await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).click();
    await dialog.waitFor();
    assert.equal(await dialog.getByRole("radio", { name: "Crypt", exact: true }).isChecked(), true, "remembered theme");
    assert.equal(await dialog.getByRole("radio", { name: "Small", exact: true }).isChecked(), true, "remembered size");
    assert.notEqual((await (await seedField(dialog)).inputValue()).replace(/-/g, ""), SEED.replace(/-/g, ""), "never a remembered seed");
    const stored = await dm.evaluate((id) => (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem(`rvtt.dungeon.${id}`), run.roomId);
    assert.ok(stored && !/seed/i.test(stored), `stored choices: ${stored}`);
    assert.equal(await dialog.getByRole("slider", { name: "Heights", exact: true }).inputValue(), "50", "remembered Heights");
    assert.equal(await dialog.getByRole("slider", { name: "Traps", exact: true }).inputValue(), "6", "remembered Traps");
    // Back to the defaults this run measures.
    await mark(dialog, "Heights", "Some").click();
    await mark(dialog, "Traps", "Few").click();
    await dialog.getByRole("radio", { name: "Dungeon", exact: true }).check();
    await dialog.getByRole("radio", { name: "Medium", exact: true }).check();
    await dialog.getByRole("radio", { name: "Narrow", exact: true }).check();
  });

  test("DG2C-1. the new rows: five themes, Dead ends, Secret doors held on Cave and back, Lit rooms with its light line, Dressing and DM key", async () => {
    const dialog = dialogOf(dm);
    for (const theme of ["Dungeon", "Crypt", "Cave", "Mine", "Sewer"]) assert.equal(await dialog.getByRole("radio", { name: theme, exact: true }).count(), 1, theme);
    const deadEnds = dialog.getByRole("switch", { name: "Dead ends", exact: true });
    assert.equal(await deadEnds.getAttribute("aria-checked"), "true", "Dead ends start on");
    assert.equal(await dialog.getByRole("switch", { name: "DM key", exact: true }).getAttribute("aria-checked"), "true", "DM key starts on");
    assert.equal(await dialog.getByRole("radiogroup", { name: "Dressing", exact: true }).getByRole("radio", { name: "Some", exact: true }).isVisible(), true, "Dressing");

    // Secret doors: a mark sets it, Cave holds it at None with its line, and the DM's pick comes back with the next theme.
    const secrets = dialog.getByRole("slider", { name: "Secret doors", exact: true });
    await mark(dialog, "Secret doors", "Many").click();
    assert.equal(await secrets.inputValue(), "4");
    await dialog.getByRole("radio", { name: "Cave", exact: true }).check();
    assert.equal(await secrets.isDisabled(), true, "held on Cave");
    assert.equal(await secrets.inputValue(), "0");
    assert.equal(await secrets.getAttribute("aria-valuetext"), "No secret doors");
    await dialog.getByText("Caves have no doors, so none are secret.", { exact: true }).waitFor();
    await statusText(dialog);
    await shots.take(dm, "DG2C-1-cave-secrets-held");
    await dialog.getByRole("radio", { name: "Mine", exact: true }).check();
    assert.equal(await secrets.isDisabled(), false, "free again off Cave");
    assert.equal(await secrets.inputValue(), "4", "the DM's pick came back");
    await mark(dialog, "Secret doors", "Few").click();

    // Lit rooms: Page Up jumps to the next mark, and its words and help follow the theme.
    const lit = dialog.getByRole("slider", { name: "Lit rooms", exact: true });
    assert.equal(await lit.inputValue(), "25");
    await lit.focus();
    await lit.press("PageUp");
    assert.equal(await lit.inputValue(), "50");
    assert.match((await lit.getAttribute("aria-valuetext")) ?? "", /^About \d+ of \d+ rooms lit$/);
    await dialog.getByText("Each lit room has a lantern that lights it as a hooded lantern does.", { exact: true }).waitFor();
    await mark(dialog, "Lit rooms", "Few").click();

    // The light line swaps in place with focus on the button, and a Lit rooms change keeps the tap.
    await dialog.getByText("The scene starts dark with party vision on, so its lights light it for the party.", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Keep it lit", exact: true }).click();
    const startDark = dialog.getByRole("button", { name: "Start it dark", exact: true });
    await startDark.waitFor();
    await dialog.getByText("Start the scene dark with party vision on, so its lights light it for the party.", { exact: true }).waitFor();
    assert.equal(await startDark.evaluate((el) => el === el.ownerDocument.activeElement), true, "focus stays on the button");
    await mark(dialog, "Lit rooms", "Half").click();
    await startDark.waitFor();
    await mark(dialog, "Lit rooms", "None").click();
    assert.equal(await dialog.getByRole("button", { name: /^(Keep it lit|Start it dark)$/ }).count(), 0, "no lights, no light line");
    await mark(dialog, "Lit rooms", "Few").click();
    await startDark.waitFor();
    await statusText(dialog);
    await shots.take(dm, "DG2C-1-lit-rooms");
  });

  test("DG2C-2. Look closer opens the DM view in the viewer, zooms with the + key, and closing returns focus to its button", async () => {
    const dialog = dialogOf(dm);
    await statusText(dialog);
    const look = dialog.getByRole("button", { name: "Look closer", exact: true });
    assert.equal(await look.isEnabled(), true);
    await look.click();
    const picture = dm.getByRole("img", { name: /, the DM view$/ });
    await picture.waitFor({ timeout: 30_000 });
    const viewer = dm.getByRole("dialog").filter({ has: picture });
    await viewer.getByText("The DM view: secret doors, traps and room numbers show only here.", { exact: true }).waitFor();
    const before = await picture.boundingBox();
    await dm.keyboard.press("+");
    await waitFor("the picture grown", async () => (((await picture.boundingBox())?.width ?? 0) > (before?.width ?? 0) ? true : null), 5_000);
    await shots.take(dm, "DG2C-2-look-closer");
    await dm.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    assert.equal(await look.evaluate((el) => el === el.ownerDocument.activeElement), true, "focus is back on Look closer");
    assert.equal(await dialog.count(), 1, "the dialog stays");
  });

  test("DG-4. Make sends every op in one Setup group, its dispatch task within its limit at the 4x slowdown, and the scene opens framed on its entrance with no starting view", async () => {
    const dialog = dialogOf(dm);
    await (await seedField(dialog)).fill(SEED);
    await statusText(dialog);
    // DG2C-1 left Keep it lit tapped: the scene starts as the form says, which later cases rely on.
    const sent = dmSocket.sent.length;
    const known = new Set(Object.keys(state(dmSocket)!.scenes));
    const { makeMs, dispatchMs, tasks, limitMs, referenceMs } = await makeMeasured(dialog);
    run.measured.push(`Make at 4x, default choices: the dispatch task ${dispatchMs} ms (limit ${limitMs} ms, the reference task ${referenceMs} ms), ${makeMs} ms of main-thread tasks from the press to the dialog closing (the answers and the new scene's first drawing included), long tasks ${JSON.stringify(tasks)}`);

    const frames = opsSent(dmSocket, sent);
    assert.ok(frames.length >= 2 && frames.length <= 100, `${frames.length} ops`);
    assert.equal(frames[0]!.op.t, "scene.create", "the scene first");
    assert.equal(new Set(frames.map((f) => f.g)).size, 1, "one group");
    assert.ok(frames.every((f) => f.g && f.groupScope === "setup"), "a Setup group");
    assert.ok(frames.every((f) => ["scene.create", "build.paint", "build.edge", "build.height", "build.stairs", "build.stamps", "build.lights", "token.create", "trap.create", "journal.create", "pin.put"].includes(f.op.t)), frames.map((f) => f.op.t).join(", "));
    assert.equal(frames[0]!.op.scene?.defaultView, undefined, "no starting view sent");
    run.sceneId = frames[0]!.op.scene!.id;
    assert.ok(!known.has(run.sceneId), "a fresh scene id");

    await waitFor("the DM on the new scene", () => (dmSocket.you?.sceneId === run.sceneId ? true : null), 30_000);
    const scene = await waitFor("the new scene stored", () => state(dmSocket)?.scenes[run.sceneId]);
    assert.equal(scene.defaultView, undefined, "no starting view stored");
    assert.equal(scene.name, "Crypt of the north road");
    await waitFor("the build on the DM's page", () => (paintedCells(state(dmSocket), run.sceneId) > 0 ? true : null));
    // Framed on the entrance: zoomed well past a fit of the whole scene, and centered inside it.
    const cam = await waitFor("the camera", () => readCamera(dm));
    const box = await mapCanvasBox(dm);
    const whole = Math.min(box.width / scene.bounds.w, box.height / scene.bounds.h);
    assert.ok(cam.scale > whole * 1.5, `zoom ${cam.scale} against a whole fit of ${whole}`);
    const center = { x: (box.width / 2 - cam.x) / cam.scale, y: (box.height / 2 - cam.y) / cam.scale };
    assert.ok(center.x > 0 && center.y > 0 && center.x < scene.bounds.w && center.y < scene.bounds.h, `center ${JSON.stringify(center)}`);
    await shots.take(dm, "DG-4-framed-entrance");
    assert.ok(dispatchMs <= limitMs, `Make's dispatch task took ${dispatchMs} ms at 4x, over ${limitMs} ms here (the reference task ${referenceMs} ms)`);
  });

  test("DG-5. one Undo setup takes the whole dungeon back, and Redo setup brings it back", async () => {
    await undoSetup(dm);
    await waitFor("the dungeon gone", () => (state(dmSocket)?.scenes[run.sceneId] ? null : true), 30_000);
    const { setupHistory } = await import("./helpers/undoScope.ts");
    const { sheet } = await setupHistory(dm);
    const redo = sheet.getByRole("button", { name: "Redo setup", exact: true });
    await redo.click();
    await sheet.locator("[data-history-result]").filter({ hasText: /^Redid setup: / }).waitFor();
    await dm.keyboard.press("Escape");
    await waitFor("the dungeon back", () => state(dmSocket)?.scenes[run.sceneId], 30_000);
  });

  test("DG-6. a generated door opens from the map", async () => {
    await scenesPanel(dm).then((panel) => panel.getByRole("button", { name: /^Crypt of the north road/ }).first().click());
    await waitFor("the DM on the dungeon", () => (dmSocket.you?.sceneId === run.sceneId && paintedCells(state(dmSocket), run.sceneId) > 0 ? true : null), 30_000);
    await dm.keyboard.press("Escape");
    await pickTool(dm, "Select");
    // A closed door the map shows clear of the bars and panes over it, so the tap lands on the canvas.
    const scene = state(dmSocket)!.scenes[run.sceneId]!;
    let door: { key: string; at: { x: number; y: number } } | null = null;
    for (const chunk of sceneChunks(state(dmSocket), run.sceneId)) {
      for (const [key, f] of Object.entries(chunk.edges)) {
        if (door || f.kind !== "door" || f.state !== "closed") continue;
        const [x, y, side] = key.split(",") as [string, string, string];
        const mid = side === "n" ? { x: Number(x) + 0.5, y: Number(y) } : { x: Number(x), y: Number(y) + 0.5 };
        const at = await pagePoint(dm, scene.bounds, mid);
        if (await canvasOnTop(dm, at)) door = { key, at };
      }
    }
    assert.ok(door, "a closed door of the dungeon on screen");
    await dm.mouse.click(door.at.x, door.at.y);
    const pill = dm.getByRole("group", { name: "Closed door" });
    await pill.getByRole("button", { name: "Open", exact: true }).click();
    await waitFor("the door open", () => {
      for (const c of sceneChunks(state(dmSocket), run.sceneId)) if (c.edges[door!.key]?.kind === "door" && (c.edges[door!.key] as { state?: string }).state === "open") return true;
      return null;
    });
    await shots.take(dm, "DG-6-door-open");
  });

  test("DG-7. Pat on Explore sees no starting view, no unseen room, no trap, and locked doors as closed", async () => {
    const before = state(patSocket);
    assert.equal(before?.scenes[run.sceneId], undefined, "nothing of the new scene while it is not the players' scene");
    // Thorn at the foot of the entrance's stairs: the stub's stair at the map's edge.
    const stairs: { x: number; y: number }[] = [];
    const scene = state(dmSocket)!.scenes[run.sceneId]!;
    for (const c of sceneChunks(state(dmSocket), run.sceneId)) {
      const up = c.up;
      if (!up) continue;
      for (let i = 0; i < up.length; i++) {
        if (up[i] === ".") continue;
        const x = c.cx * CHUNK_CELLS + (i % CHUNK_CELLS);
        const y = c.cy * CHUNK_CELLS + Math.floor(i / CHUNK_CELLS);
        if (x === 0 || y === 0 || x === scene.bounds.w - 1 || y === scene.bounds.h - 1) stairs.push({ x, y });
      }
    }
    assert.ok(stairs.length > 0, "the entrance stub's stairs at the map edge");
    await ops.send({ t: "token.create", token: { id: run.thorn, sceneId: run.sceneId, kind: "pc", name: "Thorn", size: "medium", visibility: "all", x: stairs[0]!.x, y: stairs[0]!.y, disposition: "ally", actor: { ref: run.thornChar } } });
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    const seen = await waitFor("the dungeon in Pat's copy", () => state(patSocket)?.scenes[run.sceneId], 30_000);
    assert.equal(seen.defaultView, undefined, "no starting view");
    await waitFor("Thorn's ground in Pat's copy", () => (paintedCells(state(patSocket), run.sceneId) > 0 ? true : null), 30_000);
    const theirs = paintedCells(state(patSocket), run.sceneId);
    const ours = paintedCells(state(dmSocket), run.sceneId);
    assert.ok(theirs < ours, `Pat holds ${theirs} of ${ours} painted squares`);
    assert.deepEqual(Object.values(state(patSocket)?.traps ?? {}).filter((t) => t?.sceneId === run.sceneId), [], "no unfound trap");
    for (const c of sceneChunks(state(patSocket), run.sceneId)) {
      for (const f of Object.values(c.edges)) if (f.kind === "door") assert.notEqual((f as { state?: string }).state, "locked", "a locked door reads closed");
    }
    assert.ok(!patSocket.everSaw(SEED.slice(0, 4)) && !patSocket.everSaw(SEED.replace(/-/g, "").slice(4, 12)), "the seed never reaches a player");
    await shots.take(pat, "DG-7-pat-explore");
    await ops.send({ t: "room.setPlayerScene", sceneId: run.firstSceneId });
  });

  test("DG-8. a DM who hides the dialog offline and opens the new scene mid-send: measured at 4x, and the dungeon lands", async () => {
    await dm.reload();
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    const form = await newSceneForm(await scenesPanel(dm));
    await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
    await form.getByLabel("Scene name").fill("Second dungeon");
    await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).click();
    const dialog = dialogOf(dm);
    // Custom, so Across and Down show and are checked held with Rooms.
    await dialog.getByRole("radio", { name: "Custom", exact: true }).check();
    await (await seedField(dialog)).fill(SEED);
    await statusText(dialog);
    const sent = dmSocket.sent.length;
    consoles.dm.expectSocketFailures = true;
    await dmContext.setOffline(true);
    try {
      await dialog.getByRole("button", { name: "Make the scene", exact: true }).click();
      await dialog.getByText("Waiting for the server…").first().waitFor({ timeout: 15_000 });
      await shots.take(dm, "DG-8-waiting");
      // DG-R1-02, DGBUILD-ASTRA-3: every choice is held while the send waits, the number fields too, so none draws a preview the queued ops are not.
      for (const name of ["Across", "Down", "Rooms", "Seed"]) assert.equal(await dialog.getByRole("textbox", { name, exact: true }).isDisabled(), true, `${name} held`);
      for (const name of ["Crypt", "Small", "Dense", "Winding", "Wide"]) assert.equal(await dialog.getByRole("radio", { name, exact: true }).first().isDisabled(), true, `${name} held`);
      assert.equal(await dialog.getByRole("switch", { name: "Extra ways around" }).isDisabled(), true, "Extra ways around held");
      for (const name of ["Heights", "Traps"]) {
        assert.equal(await dialog.getByRole("slider", { name, exact: true }).isDisabled(), true, `${name} held`);
        assert.equal(await mark(dialog, name, name === "Heights" ? "Most" : "Many").isDisabled(), true, `${name}'s marks held`);
      }
      assert.equal(await dialog.getByRole("button", { name: "Reroll", exact: true }).isDisabled(), true, "Reroll held");
      assert.equal(await dialog.getByRole("button", { name: "Copy seed", exact: true }).isDisabled(), false, "Copy seed stays");
      await dialog.getByRole("button", { name: "Hide", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      // DG-R1-10: a dungeon is on its way, so New scene starts over and a second Make makes no second scene.
      const name = (await newSceneForm(await scenesPanel(dm))).getByLabel("Scene name");
      assert.ok((await name.count()) === 0 || (await name.inputValue()) === "", "the form starts over once a hidden Make is sent");
      await dmCdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await watchLongTasks(dm);
      // scene.create is predicted, so the panel lists the scene while its build waits in the queue.
      const panel = await scenesPanel(dm);
      await leaveNewScene(panel);
      await pressScene(panel.getByRole("button", { name: /^Second dungeon/ }).first());
      await dmContext.setOffline(false);
      await waitFor("the second dungeon on the DM's page", () => {
        const id = Object.values(state(dmSocket)?.scenes ?? {}).find((s) => s?.name === "Second dungeon")?.id;
        return id && dmSocket.you?.sceneId === id && paintedCells(state(dmSocket), id) > 0 ? id : null;
      }, 60_000);
    } finally {
      await dmContext.setOffline(false);
      await dmCdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      consoles.dm.expectSocketFailures = false;
    }
    const tasks = await dm.evaluate(() => (globalThis as unknown as { __dgTasks?: { duration: number }[] }).__dgTasks?.map((t) => Math.round(t.duration)) ?? []);
    run.measured.push(`Opening the scene mid-send at 4x: long tasks ${JSON.stringify(tasks)}`);
    const frames = opsSent(dmSocket, sent);
    assert.ok(frames.length >= 2 && new Set(frames.map((f) => f.g)).size === 1, "one group, sent on reconnect");
  });

  test("DG-8b. the largest choices: Make's one dispatch task stays within its limit at 4x, and its main-thread time is measured", async () => {
    const form = await newSceneForm(await scenesPanel(dm));
    await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
    await form.getByLabel("Scene name").fill("Largest dungeon");
    await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).click();
    const dialog = dialogOf(dm);
    const was = await statusText(dialog);
    await dialog.getByRole("radio", { name: "Custom", exact: true }).check();
    for (const [name, value] of [["Across", "100"], ["Down", "100"], ["Rooms", "40"]] as const) {
      const field = dialog.getByRole("textbox", { name, exact: true });
      await field.fill(value);
      await field.press("Enter");
    }
    for (const name of ["Dense", "Winding", "Wide"]) await dialog.getByRole("radio", { name, exact: true }).first().check();
    // The sliders' tops: the most rooms off flat ground and the most traps.
    await mark(dialog, "Heights", "Most").click();
    await mark(dialog, "Traps", "Many").click();
    await (await seedField(dialog)).fill(SEED);
    const status = await waitFor("the largest dungeon's status", async () => {
      const now = await statusText(dialog, 60_000);
      return now !== was ? now : null;
    }, 60_000);
    const { makeMs, dispatchMs, tasks, limitMs, referenceMs } = await makeMeasured(dialog);
    run.measured.push(`Make at 4x, the largest choices (${status}): the dispatch task ${dispatchMs} ms (limit ${limitMs} ms, the reference task ${referenceMs} ms), ${makeMs} ms of main-thread tasks from the press to the dialog closing (the answers and the new scene's first drawing included), long tasks ${JSON.stringify(tasks)} (the dispatch task is held to the design's ${TASK_LIMIT_MS} ms, scaled by the reference task on a slower machine, with room for one draw there. The span to the dialog closing also holds the new scene's first drawing, so it is reported, not held to the 300 ms of Make's own work)`);
    assert.ok(dispatchMs <= limitMs, `Make's dispatch task took ${dispatchMs} ms at 4x, over ${limitMs} ms here (the reference task ${referenceMs} ms)`);
    await shots.take(dm, "DG-8b-largest");
  });

  test("DG-9. the dialog within 1 px at the desktop and the phone", async () => {
    // Only a DM opens the dialog, so the phone is a second page of the DM's, loaded at a phone's width.
    const phone = await dmContext.newPage();
    const lines: string[] = [];
    try {
      await phone.setViewportSize(PHONE);
      await phone.goto(dm.url());
      await phone.getByRole("status", { name: "Connected" }).first().waitFor();
      for (const [label, page] of [["desktop", dm], ["phone", phone]] as const) {
        const dialog = await openDialog(page);
        lines.push(...alignmentLines(await measureAlignment(dialog), `DG-9 dialog, ${label}`));
        await shots.take(page, `DG-9-${label}`);
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await dialog.waitFor({ state: "detached" });
      }
    } finally {
      await phone.close();
    }
    assert.deepEqual(lines, []);
  });

  test("dmfix2-1. on a phone a dungeon drawing leaves the preview, Reroll and the foot where they stand, the foot counting the dungeon still shown until the next picture lands", async () => {
    const phone = await dmContext.newPage();
    try {
      await phone.setViewportSize(PHONE);
      await phone.goto(dm.url());
      await phone.getByRole("status", { name: "Connected" }).first().waitFor();
      // The two seeds are dungeons of the first choices, and the tests before this one left others.
      await phone.evaluate(() => {
        for (const key of Object.keys(localStorage)) if (key.startsWith("rvtt.dungeon.")) localStorage.removeItem(key);
      });
      const dialog = await openDialog(phone);
      await statusText(dialog);
      const seed = await seedField(dialog);
      const seeded = async (value: string, secret: boolean) => {
        await seed.fill(value);
        return waitFor("the seed's own counts", async () => {
          const line = await statusText(dialog);
          return line.includes("rooms (1 secret)") === secret ? line : null;
        });
      };
      const counts = await seeded(NO_SECRET_ROOM, false);
      const reroll = dialog.getByRole("button", { name: "Reroll", exact: true });
      const picture = dialog.getByRole("img", { name: /^Preview of the dungeon/ });
      const where = async () => ({ reroll: await reroll.boundingBox(), picture: await picture.boundingBox(), foot: await dialog.locator("footer").boundingBox() });
      const before = await where();
      await encodes(phone, "hold");
      try {
        await reroll.click();
        await waitFor("the answer's picture held", async () => ((await heldEncodes(phone)) >= 1 ? true : null));
        await dialog.getByText("Drawing the dungeon…", { exact: true }).waitFor();
        await shots.take(phone, "dmfix2-1-drawing");
        // The preview's height follows the body's, so a foot that loses its status line grows it and moves Reroll under the finger.
        assert.deepEqual(await where(), before, "drawing: Reroll, the picture and the foot hold still");
        const line = dialog.locator("footer [aria-live=polite]");
        assert.deepEqual([(await line.innerText()).trim(), await line.getAttribute("aria-busy")], [counts, "true"], "the foot counts the dungeon still shown, busy");
        assert.deepEqual(alignmentLines(await measureAlignment(dialog.locator("footer")), "dmfix2-1 foot while drawing"), []);
      } finally {
        await releaseEncodes(phone);
      }
      await statusText(dialog);
      await shots.take(phone, "dmfix2-1-drawn");
      assert.deepEqual(await where(), before, "the picture in: all three where they stood");
      await seeded(SECRET_ROOM, true);
      assert.deepEqual(await where(), before, "a dungeon with a secret room says more, and the foot has the room for it from the start");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
    } finally {
      await phone.close();
    }
  });

  test("DGOPTS-1. the Heights and Traps sliders whole within 1 px at 1440 x 900, 390 x 844 and 320 x 568 at 130%, dark and light: the marks on one row at every size, no word cut", async () => {
    const page = await dmContext.newPage();
    const lines: string[] = [];
    try {
      for (const [label, size, scale] of [["computer", { width: 1440, height: 900 }, 1], ["phone", PHONE, 1], ["smallest", { width: 320, height: 568 }, 1.3]] as const) {
        for (const scheme of ["dark", "light"] as const) {
          await page.setViewportSize(size);
          if (!page.url().startsWith(server.origin)) await page.goto(server.origin);
          await page.evaluate((kv) => {
            for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
          }, { "rvtt.uiScale": String(scale), "rvtt.theme": scheme });
          await page.goto(dm.url());
          await page.getByRole("status", { name: "Connected" }).first().waitFor();
          const dialog = await openDialog(page);
          const at = `${label} ${scheme}`;
          for (const name of ["Heights", "Traps"]) {
            const slider = dialog.getByRole("slider", { name, exact: true });
            await slider.scrollIntoViewIfNeeded();
            const box = slider.locator("xpath=..");
            lines.push(...alignmentLines(await measureAlignment(box), `DGOPTS-1 ${name}, ${at}`));
            const read = await box.evaluate((el) => {
              type E = { getBoundingClientRect(): { top: number; left: number; right: number }; scrollWidth: number; clientWidth: number; textContent: string | null };
              const root = el as unknown as E & { querySelectorAll(s: string): ArrayLike<E> };
              const marks = Array.from(root.querySelectorAll(".rvtt-choice"));
              const words = Array.from(root.querySelectorAll("span, label, p"));
              const edge = root.getBoundingClientRect();
              const tops = marks.map((m) => Math.round(m.getBoundingClientRect().top));
              return {
                count: marks.length,
                tops: [...new Set(tops)],
                narrowest: Math.min(...marks.map((m) => Math.round((m.getBoundingClientRect() as unknown as { width: number }).width))),
                cut: [...marks, ...words].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
                outside: [...marks, ...words].filter((e) => e.getBoundingClientRect().right > edge.right + 1 || e.getBoundingClientRect().left < edge.left - 1).map((e) => e.textContent),
              };
            });
            // One row, on which every mark keeps its 44 px.
            if (read.count < 4 || read.tops.length !== 1) lines.push(`DGOPTS-1 ${name}, ${at}: ${read.count} marks stand on ${read.tops.length} rows`);
            if (read.narrowest < 44) lines.push(`DGOPTS-1 ${name}, ${at}: a mark ${read.narrowest} px wide`);
            if (read.cut.length > 0) lines.push(`DGOPTS-1 ${name}, ${at}: cut ${JSON.stringify(read.cut)}`);
            if (read.outside.length > 0) lines.push(`DGOPTS-1 ${name}, ${at}: past the edge ${JSON.stringify(read.outside)}`);
          }
          // The sliders whole in the shot, their names clear of the preview that stays at the top on a phone.
          await dialog.getByRole("slider", { name: "Heights", exact: true }).evaluate((el) => (el as unknown as { scrollIntoView(o: unknown): void }).scrollIntoView({ block: "center" }));
          await shots.take(page, `DGOPTS-1-form-${label}-${scheme}`);
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
          await dialog.waitFor({ state: "detached" });
        }
      }
    } finally {
      // The size and theme are this device's, so the other pages of the run open as they did.
      await page.evaluate(() => {
        localStorage.removeItem("rvtt.uiScale");
        localStorage.removeItem("rvtt.theme");
      });
      await page.close();
    }
    assert.deepEqual(lines, []);
  });

  test("pe1-1. on a computer the dialog is xl and the preview fills its column, the choices keeping a side panel's width from a body of 736 px and splitting evenly below it, at 100% and 130%, within 1 px (docs/design/design-v1-polish-pass.md 3.4)", async () => {
    // The design's measured table, in layout px: the card, the preview's side and the choices' width, either side of the 802 px window where the choices reach 360.
    const WANT = [
      { scale: 1, width: 1440, height: 900, card: 1040, preview: 601, choices: 389 },
      { scale: 1, width: 1280, height: 720, card: 1040, preview: 529, choices: 461 },
      { scale: 1, width: 806, height: 900, card: 774, preview: 364, choices: 360 },
      { scale: 1, width: 794, height: 900, card: 762, preview: 356, choices: 356 },
      { scale: 1.3, width: 1440, height: 900, card: 1040, preview: 502, choices: 488 },
      { scale: 1.3, width: 1048, height: 900, card: 774, preview: 365, choices: 360 },
      { scale: 1.3, width: 1032, height: 900, card: 762, preview: 356, choices: 356 },
    ] as const;
    type Layout = { card: number; preview: number; previewHeight: number; choices: number };
    /** The card, the preview and the choices beside it, in layout px: the dialog is zoomed by the interface size. */
    const layoutOf = (dialog: Locator): Promise<Layout | null> =>
      dialog.evaluate((d) => {
        type El = { parentElement: El | null; children: ArrayLike<El>; currentCSSZoom?: number; querySelector(s: string): El | null; getBoundingClientRect(): { width: number; height: number } };
        const css = (e: El) => (globalThis as unknown as { getComputedStyle(e: El): { position: string } }).getComputedStyle(e);
        const el = d as unknown as El;
        const card = el.querySelector("section");
        const img = el.querySelector('img[alt^="Preview of the dungeon"]');
        // The picture sits in a box of its own size, inside the preview's box (Preview.tsx).
        const preview = img?.parentElement?.parentElement ?? null;
        let column: El | null = preview;
        while (column && css(column).position !== "absolute") column = column.parentElement;
        const choices = column?.parentElement ? (Array.from(column.parentElement.children).find((c) => c !== column && css(c).position === "static") ?? null) : null;
        if (!card || !preview || !choices) return null;
        const zoom = card.currentCSSZoom ?? 1;
        return { card: card.getBoundingClientRect().width / zoom, preview: preview.getBoundingClientRect().width / zoom, previewHeight: preview.getBoundingClientRect().height / zoom, choices: choices.getBoundingClientRect().width / zoom };
      });
    const near = (got: Layout | null, want: (typeof WANT)[number]) => got !== null && [got.card - want.card, got.preview - want.preview, got.previewHeight - want.preview, got.choices - want.choices].every((d) => Math.abs(d) <= 1);
    const page = await dmContext.newPage();
    const lines: string[] = [];
    try {
      for (const scale of [1, 1.3]) {
        await page.setViewportSize({ width: 1440, height: 900 });
        if (!page.url().startsWith(server.origin)) await page.goto(server.origin);
        await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), String(scale));
        await page.goto(dm.url());
        await page.getByRole("status", { name: "Connected" }).first().waitFor();
        for (const want of WANT.filter((w) => w.scale === scale)) {
          const at = `${want.width} x ${want.height} at ${scale * 100}%`;
          // Opened at each size: under 900 px of layout the Scenes panel moves from the side panel into a sheet, and the dialog with it.
          await page.setViewportSize({ width: want.width, height: want.height });
          const sidePanel = want.width / scale >= 900;
          await waitFor(`the side panel ${sidePanel ? "shown" : "put away"} at ${at}`, async () => ((await page.getByRole("tablist", { name: "Panels" }).isVisible()) === sidePanel ? true : null), 5_000);
          const dialog = await openDialog(page);
          // The body is measured as it lays out, so the preview follows it a frame or two later.
          const got = await waitFor(`the dialog laid out at ${at}`, async () => {
            const g = await layoutOf(dialog);
            return near(g, want) ? g : null;
          }, 3_000).catch(() => layoutOf(dialog));
          if (!near(got, want)) lines.push(`pe1-1 ${at}: ${JSON.stringify(got)}, wanted card ${want.card}, a ${want.preview} px square and choices ${want.choices}`);
          lines.push(...alignmentLines(await measureAlignment(dialog), `pe1-1 dialog, ${at}`));
          await shots.take(page, `pe1-1-dialog-${want.width}x${want.height}-${scale * 100}`);
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
          await dialog.waitFor({ state: "detached" });
        }
      }
    } finally {
      await page.evaluate(() => localStorage.removeItem("rvtt.uiScale")).catch(() => {});
      await page.close();
    }
    assert.deepEqual(lines, []);
  });

  test("FU49-1. the pinned error block and the foot within 1 px at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%", async () => {
    // A picture the device cannot draw is the error line that is easy to raise here, and it pins in the same block as a no-fit one.
    const page = await dmContext.newPage();
    const lines: string[] = [];
    const shotDir = process.env.DG_ALIGN_SHOTS;
    try {
      for (const scale of [1, 1.3]) {
        for (const size of [{ width: 1440, height: 900 }, PHONE, { width: 320, height: 568 }]) {
          await page.setViewportSize(size);
          if (!page.url().startsWith(server.origin)) await page.goto(server.origin);
          await page.evaluate((v) => localStorage.setItem("rvtt.uiScale", v), String(scale));
          await page.goto(dm.url());
          await page.getByRole("status", { name: "Connected" }).first().waitFor();
          const dialog = await openDialog(page);
          await statusText(dialog);
          await encodes(page, "fail");
          await dialog.getByRole("button", { name: "Reroll", exact: true }).click();
          await dialog.getByText("This device could not draw the preview, so Make is off. Reroll or change a choice to try again.", { exact: true }).waitFor();
          const at = `${size.width} x ${size.height} at ${scale * 100}%`;
          // The pinned block and the foot. The whole dialog also holds Reroll in the preview's corner, which sits off a short preview's middle by design and reads 40 px off at 320 x 568 and 130% on main too.
          const off = [
            ...alignmentLines(await measureAlignment(dialog.getByRole("alert").first().locator("xpath=..")), `FU49-1 pinned errors, ${at}`),
            ...alignmentLines(await measureAlignment(dialog.locator("footer")), `FU49-1 foot, ${at}`),
          ];
          run.measured.push(`FU49-1 ${at}: ${off.length === 0 ? "all within 1 px" : off.join(" | ")}`);
          lines.push(...off);
          if (shotDir) await page.screenshot({ path: path.join(shotDir, `error-${size.width}x${size.height}-${scale * 100}.png`) });
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
          await dialog.waitFor({ state: "detached" });
        }
      }
    } finally {
      await page.evaluate(() => localStorage.removeItem("rvtt.uiScale")).catch(() => {});
      await page.close();
    }
    assert.deepEqual(lines, []);
  });

  test("FU52-1. the whole dialog, with the picture drawn and with it failed, within 1 px at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%", async () => {
    const page = await dmContext.newPage();
    const lines: string[] = [];
    try {
      for (const scale of [1, 1.3]) {
        for (const size of [{ width: 1440, height: 900 }, PHONE, { width: 320, height: 568 }]) {
          await page.setViewportSize(size);
          if (!page.url().startsWith(server.origin)) await page.goto(server.origin);
          await page.evaluate((v) => localStorage.setItem("rvtt.uiScale", v), String(scale));
          await page.goto(dm.url());
          await page.getByRole("status", { name: "Connected" }).first().waitFor();
          const dialog = await openDialog(page);
          await statusText(dialog);
          const at = `${size.width} x ${size.height} at ${scale * 100}%`;
          const off = alignmentLines(await measureAlignment(dialog), `FU52-1 dialog, ${at}`);
          await encodes(page, "fail");
          await dialog.getByRole("button", { name: "Reroll", exact: true }).click();
          await dialog.getByText("This device could not draw the preview, so Make is off. Reroll or change a choice to try again.", { exact: true }).waitFor();
          off.push(...alignmentLines(await measureAlignment(dialog), `FU52-1 dialog with the picture failed, ${at}`));
          run.measured.push(`FU52-1 ${at}: ${off.length === 0 ? "all within 1 px" : off.join(" | ")}`);
          lines.push(...off);
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
          await dialog.waitFor({ state: "detached" });
        }
      }
    } finally {
      await page.evaluate(() => localStorage.removeItem("rvtt.uiScale")).catch(() => {});
      await page.close();
    }
    assert.deepEqual(lines, []);
  });

  test("LP37FIX-3. on a phone nothing scrolled under the pinned preview shows above it, at 390 x 844 and 320 x 568, 100% and 130%", async () => {
    const page = await dmContext.newPage();
    const off: string[] = [];
    try {
      for (const scale of [1, 1.3]) {
        for (const size of [PHONE, { width: 320, height: 568 }]) {
          await page.setViewportSize(size);
          if (!page.url().startsWith(server.origin)) await page.goto(server.origin);
          await page.evaluate((v) => localStorage.setItem("rvtt.uiScale", v), String(scale));
          await page.goto(dm.url());
          await page.getByRole("status", { name: "Connected" }).first().waitFor();
          const dialog = await openDialog(page);
          await statusText(dialog);
          const at = `${size.width} x ${size.height} at ${scale * 100}%`;
          // The strip between the body's top and the preview pinned under its top padding, with the first Theme tile scrolled up under it so its top border falls in the strip.
          const strip = await (await previewImg(dialog)).evaluate(async (img) => {
            type Box = { parentElement: Box | null; firstElementChild: Box | null; scrollTop: number; clientTop: number; clientLeft: number; clientWidth: number; querySelector(s: string): Box | null; getBoundingClientRect(): { top: number; left: number } };
            const style = (el: Box) => (globalThis as unknown as { getComputedStyle(e: Box): { position: string; overflowY: string } }).getComputedStyle(el);
            const frame = () => new Promise((resolve) => (globalThis as unknown as { requestAnimationFrame(f: () => void): void }).requestAnimationFrame(() => resolve(null)));
            let pin: Box | null = img as unknown as Box;
            while (pin && style(pin).position !== "sticky") pin = pin.parentElement;
            let body = pin?.parentElement ?? null;
            while (body && style(body).overflowY !== "auto") body = body.parentElement;
            const tile = body?.querySelector('[data-choice="theme"] input')?.parentElement ?? null;
            const preview = pin?.firstElementChild ?? null;
            if (!pin || !body || !tile || !preview) return null;
            body.scrollTop = 200;
            await frame();
            const top = body.getBoundingClientRect().top + body.clientTop;
            const bottom = preview.getBoundingClientRect().top;
            body.scrollTop += tile.getBoundingClientRect().top - (top + bottom) / 2;
            await frame();
            const left = body.getBoundingClientRect().left + body.clientLeft;
            return { x: left, y: top, width: body.clientWidth, height: preview.getBoundingClientRect().top - top, tile: tile.getBoundingClientRect().top - top };
          });
          assert.ok(strip && strip.height > 8, `the strip above the pinned preview at ${at}: ${JSON.stringify(strip)}`);
          const spread = async () => {
            const png = await page.screenshot({ clip: { x: strip.x, y: strip.y + 1, width: strip.width, height: strip.height - 2 } });
            const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
            let most = 0;
            for (let i = 0; i < info.width * info.height * 3; i++) most = Math.max(most, Math.abs(data[i]! - data[i % 3]!));
            return most;
          };
          const covered = await spread();
          if (covered > 8) off.push(`${at}: the strip above the preview shows what scrolls under it, colors ${covered} apart`);
          // Not vacuous: pinned at the body's padding without the cover, as before, the tile's border shows in the strip.
          await (await previewImg(dialog)).evaluate((img) => {
            type Box = { parentElement: Box | null; style: { top: string; borderTop: string; marginTop: string } };
            let pin: Box | null = img as unknown as Box;
            while (pin && (globalThis as unknown as { getComputedStyle(e: Box): { position: string } }).getComputedStyle(pin).position !== "sticky") pin = pin.parentElement;
            if (pin) Object.assign(pin.style, { top: "0px", borderTop: "none", marginTop: "0px" });
          });
          assert.ok((await spread()) > 8, `the tile shows in the strip without the cover at ${at}`);
          if (size.width === 320 && scale === 1.3) await shots.take(page, "lp37fix-3-dialog-strip-uncovered-320-130");
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
          await dialog.waitFor({ state: "detached" });
        }
      }
    } finally {
      await page.evaluate(() => localStorage.removeItem("rvtt.uiScale")).catch(() => {});
      await page.close();
    }
    assert.deepEqual(off, []);
  });

  /*
   * DG3 (dungeon generator phase 3, sections 2, 4 and 7): a hex dungeon
   * made on Explore, a hidden secret leaf reaching Pat as a plain wall,
   * and the room panel on a computer and a phone with an edit, the edits
   * line and Bring them back.
   */
  test("DG3-1. on hex rows the dialog speaks of hexes, and Make lands wall lines with no painted ground", async () => {
    const form = await newSceneForm(await scenesPanel(dm));
    await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
    await form.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: "Hex rows", exact: true }).check();
    await form.getByLabel("Scene name").fill("Hex crypt");
    // The defaults, as HEX_SEED was picked on, not the choices the cases before left remembered.
    await dm.evaluate((key) => localStorage.removeItem(key), `rvtt.dungeon.${run.roomId}`);
    await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).click();
    const dialog = dialogOf(dm);
    await previewImg(dialog);
    await dialog.getByText("On hexes rooms are drawn with wall lines: no painted floors, and rubble and water are difficult ground.", { exact: true }).waitFor();
    await dialog.getByText(/^\d+ by \d+ ft: \d+ hexes across and \d+ rows down$/).waitFor();
    await (await seedField(dialog)).fill(HEX_SEED);
    await mark(dialog, "Secret doors", "Many").click();
    // No lights, so the scene starts lit as the form says and Thorn sees by it (Lit rooms runs last, so the walls stay HEX_SEED's).
    await mark(dialog, "Lit rooms", "None").click();
    const status = await statusText(dialog);
    assert.match(status, /secret\)/, `a secret door in ${status}`);
    await shots.take(dm, "DG3-1-hex-dialog");
    const sent = dmSocket.sent.length;
    await dialog.getByRole("button", { name: "Make the scene", exact: true }).click();
    await dialog.waitFor({ state: "detached", timeout: 60_000 });
    const frames = opsSent(dmSocket, sent);
    const kinds = new Set(frames.map((f) => f.op.t));
    assert.ok(kinds.has("build.walls"), [...kinds].join(", "));
    assert.ok(!kinds.has("build.paint") && !kinds.has("build.edge"), "no painted ground or grid edges on hexes");
    run.hexSceneId = frames[0]!.op.scene!.id;
    const scene = await waitFor("the hex scene stored", () => state(dmSocket)?.scenes[run.hexSceneId]);
    assert.equal(scene.gridShape, "hexRows");
    await waitFor("the walls on the DM's page", () => (freeWalls(state(dmSocket), run.hexSceneId).length > 0 ? true : null), 30_000);
    assert.equal(paintedCells(state(dmSocket), run.hexSceneId), 0);
    await waitFor("the DM on the hex scene", () => (dmSocket.you?.sceneId === run.hexSceneId ? true : null), 30_000);
    await dm.keyboard.press("Escape");
    await shots.take(dm, "DG3-1-hex-dungeon");
  });

  test("DG3-2. Pat on Explore beside a hidden secret leaf gets a plain wall on its side, as every other side", async () => {
    const walls = freeWalls(state(dmSocket), run.hexSceneId);
    const leaf = walls.find((w) => w.f.kind === "door" && (w.f as { secret?: boolean }).secret === true && (w.f as { discovered?: boolean }).discovered !== true);
    assert.ok(leaf, "a hidden secret leaf");
    // Thorn stands on a hex beside the leaf's side, a third of a hex off its middle.
    const mid = { x: (leaf.a[0] + leaf.b[0]) / 2, y: (leaf.a[1] + leaf.b[1]) / 2 };
    const len = Math.hypot(leaf.b[0] - leaf.a[0], leaf.b[1] - leaf.a[1]);
    const n = { x: -(leaf.b[1] - leaf.a[1]) / len, y: (leaf.b[0] - leaf.a[0]) / len };
    const beside = hexAt(HEX, { x: mid.x + n.x * 0.3, y: mid.y + n.y * 0.3 });
    await ops.send({ t: "token.create", token: { id: run.hexThorn, sceneId: run.hexSceneId, kind: "pc", name: "Thorn", size: "medium", visibility: "all", ...placedOnHex(HEX, { size: "medium", x: 0, y: 0 }, beside), disposition: "ally", actor: { ref: run.thornChar } } });
    await ops.send({ t: "room.setPlayerScene", sceneId: run.hexSceneId });
    // Pat's copy holds each wall as its own piece, its ends a hair past the lattice: the leaf's side is a plain wall there, never a door.
    const near = (p: [number, number], q: [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01;
    const onSide = (w: FreeWall) => (near(w.a, leaf.a) && near(w.b, leaf.b)) || (near(w.a, leaf.b) && near(w.b, leaf.a));
    const shown = await waitFor("the leaf's side in Pat's copy", () => freeWalls(state(patSocket), run.hexSceneId).find(onSide), 30_000);
    assert.deepEqual(shown.f, { kind: "wall" }, "a plain wall on the leaf's side");
    assert.equal(freeWalls(state(patSocket), run.hexSceneId).filter(onSide).length, 1, "one piece on the side, as every other side");
    for (const w of freeWalls(state(patSocket), run.hexSceneId)) {
      if (w.f.kind === "door") assert.notEqual((w.f as { secret?: boolean }).secret, true, "no hidden leaf reaches Pat as a door");
    }
    assert.ok(!patSocket.everSaw(HEX_SEED.replace(/-/g, "").slice(4, 12)), "the seed never reaches a player");
    await shots.take(pat, "DG3-2-pat-hex");
    await ops.send({ t: "room.setPlayerScene", sceneId: run.firstSceneId });
  });

  test("DG3-3. on a computer Edit rooms opens room 1's panel in the choices' place, an edit holds, a change drops it, and Bring them back restores it", async () => {
    const form = await newSceneForm(await scenesPanel(dm));
    await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
    await form.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: "Squares", exact: true }).check();
    const dialog = await openDialog(dm);
    await (await seedField(dialog)).fill(SEED);
    await statusText(dialog);
    const edit = dialog.getByRole("switch", { name: "Edit rooms", exact: true });
    await edit.click();
    assert.equal(await edit.getAttribute("aria-checked"), "true");
    const room1 = dialog.getByRole("region", { name: "Room 1", exact: true });
    await room1.waitFor();
    assert.equal(await dialog.getByRole("radiogroup", { name: "Theme", exact: true }).count(), 0, "the panel takes the choices' place");
    assert.equal(await dm.evaluate(() => (globalThis as unknown as { document: { activeElement: { textContent: string | null } | null } }).document.activeElement?.textContent ?? null), "Room 1", "focus on the panel's heading");
    await dialog.getByRole("img", { name: / Room 1 selected\.$/ }).waitFor();
    assert.equal(await room1.getByRole("radio", { name: "Raised 5 ft", exact: true }).isDisabled(), true, "the entrance stays flat");
    // A click on room 2's number opens its panel.
    const two = dialog.locator("svg text").filter({ hasText: /^2$/ });
    const box = (await two.boundingBox())!;
    await dm.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const room2 = dialog.getByRole("region", { name: "Room 2", exact: true });
    await room2.waitFor();
    const lines = alignmentLines(await measureAlignment(room2), "DG3-3 room panel, desktop");
    // The edit flips the room's light, whichever way the plan left it.
    await room2.getByRole("switch", { name: "Lit", exact: true }).click();
    await statusText(dialog);
    await shots.take(dm, "DG3-3-room-panel-desktop");
    await room2.getByRole("button", { name: "Done", exact: true }).click();
    await waitFor("focus back on Edit rooms", async () => ((await edit.evaluate((b) => b === (b as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement)) ? true : null));
    const edited = dialog.getByText("Edited: 1 room. The seed alone makes this dungeon without your edits.", { exact: true });
    await edited.waitFor();
    // A choice change drops the edits, and Bring them back restores the choices and the edits.
    await dialog.getByRole("radiogroup", { name: "Density", exact: true }).getByRole("radio", { name: "Dense", exact: true }).check();
    const dropped = dialog.getByText("Room edits dropped.", { exact: true });
    await dropped.waitFor();
    assert.equal(await edited.count(), 0);
    // Rerolled twice from the foot of the choices, the line and its way back are still there and in sight.
    await (await seedField(dialog)).scrollIntoViewIfNeeded();
    for (let i = 0; i < 2; i++) {
      await pressSettled();
      await dialog.getByRole("button", { name: "Reroll", exact: true }).click();
      await statusText(dialog);
    }
    assert.ok(await wholeInReach(dialog.getByRole("button", { name: "Bring them back", exact: true })));
    lines.push(...alignmentLines(await measureAlignment(dialog.locator("[data-edits-dropped]")), "DG3-3 the dropped edits' line"));
    await shots.take(dm, "DG3-3-edits-dropped-desktop");
    // Cancel asks over them too, since they go with the dialog.
    await pressSettled();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.getByText("Throw away your changes?", { exact: true }).waitFor();
    await pressSettled();
    await dialog.getByRole("button", { name: "Keep editing", exact: true }).click();
    await pressSettled();
    await dialog.getByRole("button", { name: "Bring them back", exact: true }).click();
    await edited.waitFor();
    assert.equal(await dialog.getByRole("radiogroup", { name: "Density", exact: true }).getByRole("radio", { name: "Normal", exact: true }).isChecked(), true, "the choices before the change");
    // Cancel over an edited room asks, and Keep editing has it all as it was.
    await pressSettled();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.getByText("Throw away your changes?", { exact: true }).waitFor();
    lines.push(...alignmentLines(await measureAlignment(dialog.locator("footer")), "DG3-3 the question in the foot"));
    await shots.take(dm, "DG3-3-cancel-asks-desktop");
    await pressSettled();
    await dialog.getByRole("button", { name: "Keep editing", exact: true }).click();
    await edited.waitFor();
    await pressSettled();
    await removeTwice(dialog, "Drop edits");
    await edited.waitFor({ state: "detached" });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(lines, []);
  });

  test("DG3-4. on a phone the room panel stands under the preview, within 1 px", async () => {
    const phone = await dmContext.newPage();
    let lines: string[] = [];
    try {
      await phone.setViewportSize(PHONE);
      await phone.goto(dm.url());
      await phone.getByRole("status", { name: "Connected" }).first().waitFor();
      const dialog = await openDialog(phone);
      await statusText(dialog);
      await dialog.getByRole("switch", { name: "Edit rooms", exact: true }).click();
      const panel = dialog.getByRole("region", { name: "Room 1", exact: true });
      await panel.waitFor();
      const img = (await dialog.getByRole("img", { name: /^Preview of the dungeon/ }).boundingBox())!;
      const head = (await panel.boundingBox())!;
      assert.ok(head.y >= img.y + img.height - 1, "the panel under the preview");
      lines = alignmentLines(await measureAlignment(dialog), "DG3-4 room panel, phone");
      await shots.take(phone, "DG3-4-room-panel-phone");
      // Edited and rerolled, the way back stands over the foot whatever the scroll, on the smallest phone too.
      await panel.getByRole("switch", { name: "Lit", exact: true }).click();
      await statusText(dialog);
      await panel.getByRole("button", { name: "Done", exact: true }).click();
      await phone.setViewportSize({ width: 320, height: 568 });
      await pressSettled();
      await dialog.getByRole("button", { name: "Reroll", exact: true }).click();
      await statusText(dialog);
      const dropped = dialog.locator("[data-edits-dropped]");
      await dropped.waitFor();
      assert.ok(await wholeInReach(dropped.getByRole("button", { name: "Bring them back", exact: true })));
      lines.push(...alignmentLines(await measureAlignment(dropped), "DG3-4 the dropped edits' line, phone"));
      // Nothing of the choices shows between it and the dialog's foot.
      const pinned = (await dropped.locator("xpath=..").boundingBox())!;
      const foot = (await dialog.locator("footer").boundingBox())!;
      assert.ok(Math.abs(pinned.y + pinned.height - foot.y) <= 1.5, `the pinned line ends at ${pinned.y + pinned.height}, and the foot starts at ${foot.y}`);
      await shots.take(phone, "DG3-4-edits-dropped-phone");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    } finally {
      await phone.close();
    }
    assert.deepEqual(lines, []);
  });

  /*
   * DSTOCK (docs/design/design-v1-dungeon-stock.md 1, 3 and 8): Thorn has no
   * level, so Monsters is held at None with the party under it. Edited to a
   * level, Half stocks rooms, the band follows the party, the foot counts
   * the creatures, the entrance starts Off, and Make lands them hidden:
   * Pat gets none of them, and Undo setup takes them back with the rest.
   */
  test("DSTOCK-1. Monsters is held without a leveled party, an edited party stocks rooms at Half, and Make lands every creature hidden from Pat", async () => {
    const form = await newSceneForm(await scenesPanel(dm));
    await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
    await form.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: "Squares", exact: true }).check();
    const dialog = await openDialog(dm);
    await (await seedField(dialog)).fill(SEED);
    await statusText(dialog);
    const monsters = dialog.getByRole("slider", { name: "Monsters", exact: true });
    await monsters.scrollIntoViewIfNeeded();
    assert.equal(await monsters.isDisabled(), true, "held at None: Thorn has no level");
    await dialog.getByText("Give the party a level to stock rooms: set one on a character's card, or edit the party below.", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Edit the party", exact: true }).click();
    assert.equal(await monsters.isDisabled(), false, "a party with a level gives Monsters back");
    // STOCK-O-01: at None the edited party keeps its rows, focus on its first stepper, and closing it gives focus back to Edit the party.
    const focused = () => dm.evaluate(() => {
      type El = { getAttribute(name: string): string | null; textContent: string | null };
      const at = (globalThis as unknown as { document: { activeElement: El | null } }).document.activeElement;
      return at?.getAttribute("aria-label") ?? at?.textContent?.trim() ?? "";
    });
    await waitFor("focus on the party's first stepper", async () => ((await focused()).startsWith("Characters") ? true : null));
    await pressSettled();
    await dialog.getByRole("button", { name: "Use the room's characters", exact: true }).click();
    await waitFor("focus back on Edit the party", async () => ((await focused()) === "Edit the party" ? true : null));
    await pressSettled();
    await dialog.getByRole("button", { name: "Edit the party", exact: true }).click();
    await mark(dialog, "Monsters", "Half").click();
    await dialog.getByText(/^Moderate: [\d,]+ XP a room for 1 character at level 1\.$/).waitFor();
    await dialog.getByText("Set from the party: levels 1 to 4.", { exact: true }).waitFor();
    const status = await waitFor("the foot to count the monsters", async () => {
      const line = await statusText(dialog);
      return /\d+ monsters? in \d+ rooms?\.$|no monsters\.$/.test(line) ? line : null;
    }, 30_000);
    const counted = Number(/(\d+) monsters? in/.exec(status)?.[1] ?? 0);
    assert.ok(counted > 0, `a stocked dungeon: ${status}`);
    await shots.take(dm, "DSTOCK-1-monsters-choice");
    const lines = alignmentLines(await measureAlignment(dialog), "DSTOCK-1 stocked dialog, desktop");
    // The entrance is never in the share, so its Monsters row starts Off.
    await dialog.getByRole("switch", { name: "Edit rooms", exact: true }).click();
    const room1 = dialog.getByRole("region", { name: "Room 1", exact: true });
    await room1.waitFor();
    assert.equal(await room1.getByRole("switch", { name: "Monsters", exact: true }).getAttribute("aria-checked"), "false", "the entrance starts Off");
    await shots.take(dm, "DSTOCK-1-stocked-preview");
    await room1.getByRole("button", { name: "Done", exact: true }).click();
    const sent = dmSocket.sent.length;
    await dialog.getByRole("button", { name: "Make the scene", exact: true }).click();
    await dialog.waitFor({ state: "detached", timeout: 60_000 });
    const frames = opsSent(dmSocket, sent) as unknown as { op: { t: string; scene?: { id: string }; token?: { kind: string; visibility: string; actor: { inline?: { srdId?: string } } } } }[];
    const creatures = frames.flatMap((f) => (f.op.t === "token.create" && f.op.token?.kind === "monster" ? [f.op.token] : []));
    assert.equal(creatures.length, counted, "Make sends the creatures the foot counted");
    assert.ok(creatures.every((t) => t.visibility === "dm"), "every creature hidden from players");
    assert.ok(frames.length <= 140, `${frames.length} ops`);
    const sceneId = frames[0]!.op.scene!.id;
    await waitFor("the creatures stored", () => (Object.values(state(dmSocket)?.tokens ?? {}).filter((t) => t?.sceneId === sceneId && t.kind === "monster").length === counted ? true : null), 30_000);
    assert.deepEqual(Object.values(state(patSocket)?.tokens ?? {}).filter((t) => t?.sceneId === sceneId), [], "Pat holds no token of the new scene");
    for (const id of new Set(creatures.map((t) => t.actor.inline?.srdId ?? ""))) assert.ok(id === "" || !patSocket.everSaw(`"${id}"`), `Pat never saw ${id}`);
    await undoSetup(dm);
    await waitFor("the dungeon and its creatures gone", () => (state(dmSocket)?.scenes[sceneId] || Object.values(state(dmSocket)?.tokens ?? {}).some((t) => t?.sceneId === sceneId) ? null : true), 30_000);
    assert.deepEqual(lines, []);
  });

  /*
   * STOCK-O-06: with Thorn at a level, Use the room's characters at None
   * hides the Party row the button was in, so focus moves to Monsters.
   */
  test("DSTOCK-2. Use the room's characters at None hides the Party row and gives focus to Monsters", async () => {
    await ops.send({ t: "character.update", characterId: run.thornChar, patch: { level: 3 } });
    await waitFor("Thorn at level 3", () => (state(dmSocket)?.characters[run.thornChar]?.level === 3 ? true : null));
    try {
      const dialog = await openDialog(dm);
      await mark(dialog, "Monsters", "Half").click();
      await dialog.getByRole("button", { name: "Edit the party", exact: true }).click();
      await mark(dialog, "Monsters", "None").click();
      await pressSettled();
      await dialog.getByRole("button", { name: "Use the room's characters", exact: true }).click();
      await dialog.getByRole("button", { name: "Edit the party", exact: true }).waitFor({ state: "detached" });
      const onMonsters = () =>
        dm.evaluate(() => {
          type El = { getAttribute(name: string): string | null; closest(selector: string): unknown };
          const at = (globalThis as unknown as { document: { activeElement: El | null } }).document.activeElement;
          return at?.getAttribute("type") === "range" && at.closest('[data-choice="monsters"]') !== null ? true : null;
        });
      await waitFor("focus on the Monsters slider", onMonsters);
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
    } finally {
      await ops.send({ t: "character.update", characterId: run.thornChar, patch: { level: null } });
    }
  });

  /*
   * DMFIX-1: past what fits, the rows' words count the rooms the dungeon on
   * screen has, as the foot does, not the Rooms asked. Medium asked for its
   * cap of 27 fits fewer, as its fit line says.
   */
  test("DMFIX-1. with fewer rooms fitting than asked, Monsters, Heights and Lit rooms count the rooms the foot counts", async () => {
    await ops.send({ t: "character.update", characterId: run.thornChar, patch: { level: 3 } });
    await waitFor("Thorn at level 3", () => (state(dmSocket)?.characters[run.thornChar]?.level === 3 ? true : null));
    try {
      const form = await newSceneForm(await scenesPanel(dm));
      await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
      await form.getByRole("radiogroup", { name: "Grid", exact: true }).getByRole("radio", { name: "Squares", exact: true }).check();
      const dialog = await openDialog(dm);
      await dialog.getByRole("radio", { name: "Medium", exact: true }).check();
      const rooms = dialog.getByRole("textbox", { name: "Rooms", exact: true });
      const was = await rooms.inputValue();
      await rooms.fill("27");
      await rooms.press("Enter");
      await mark(dialog, "Heights", "Some").click();
      await mark(dialog, "Lit rooms", "Few").click();
      await (await seedField(dialog)).fill(SEED);
      await mark(dialog, "Monsters", "Half").click();
      const fit = dialog.getByText(/^Fit \d+ of 27 rooms\./);
      // The foot and the fit line of one dungeon: the stocked one Rooms 27 drew.
      const made = await waitFor("the stocked dungeon's foot and fit line", async () => {
        const line = await statusText(dialog);
        const n = /^(\d+) rooms?\b/.exec(line)?.[1];
        if (!n || !/monsters? in \d+ rooms?\.$/.test(line) || (await fit.count()) === 0) return null;
        return (await fit.innerText()).startsWith(`Fit ${n} of 27 rooms.`) ? Number(n) : null;
      }, 30_000);
      assert.ok(made < 27, `fewer fit than asked: ${made}`);
      const words = async (name: string) => (await dialog.getByRole("slider", { name, exact: true }).getAttribute("aria-valuetext")) ?? "";
      assert.match(await words("Monsters"), new RegExp(`^About \\d+ rooms? of ${made} gets? monsters$`));
      assert.match(await words("Heights"), new RegExp(`^About \\d+ rooms? of ${made} off flat ground$`));
      assert.match(await words("Lit rooms"), new RegExp(`^About \\d+ of ${made} rooms lit$`));
      assert.equal(await rooms.inputValue(), "27", "Rooms keeps the count asked");
      await shots.take(dm, "DMFIX-1-made-count");
      // Back to the choices the file found, so a step after this one opens on them.
      await rooms.fill(was);
      await rooms.press("Enter");
      await mark(dialog, "Monsters", "None").click();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
    } finally {
      await ops.send({ t: "character.update", characterId: run.thornChar, patch: { level: null } });
    }
  });

  test("DG-10. no page logged an error", () => {
    assert.deepEqual(consoles.dm.errors, []);
    assert.deepEqual(consoles.pat.errors, []);
  });
});
