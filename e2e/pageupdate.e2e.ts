import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { buildApp } from "../server/app.ts";
import { loadConfig } from "../server/config.ts";
import { applySchema, watchPoolErrors } from "../server/db.ts";
import { builtPage } from "../server/http/static.ts";
import { closeServer, ShutdownFailed } from "../server/shutdown.ts";
import { assertCanvasAt, ConsoleWatch, OpSocket, openSideTab, pagePoint, refuseTakenPort, restingCamera, Shots, showCells, sideTabName, SocketWatch, waitFor } from "./harness.ts";
import { cookieOf, joinRoom } from "./helpers/room.ts";

/**
 * What an open page does as the server comes back with another build of the
 * client and the same op version (client/lib/buildReload.ts, steps `pu-`):
 * Dana's desk, Pat's phone and a table display stand in one room in the
 * middle of a fight, and the server restarts under them.
 *
 * The server runs in this process, not as harness.ts startServer's child,
 * since only so can it be given a build of its own to serve. Another build is
 * dist/ with every hashed file renamed, in the files that name it too. The
 * entry script alone would not do: the browser keeps the chunks that import
 * it for good, under names a real build would have changed with it.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and eight, one
 * file after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 108;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";
const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const ORIGIN = `http://localhost:${PORT}`;
const NOTE = "RaccoonVTT was updated. Reloading…";
/** Longer than the note shows before a reload (client/state/socket.ts BUILD_RELOAD_NOTE_MS), so a reload nothing held would have run. */
const PAST_THE_NOTE_MS = 2_500;

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-pageupdate-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);
/** The end of a hashed file's name, up to the mark a build of this file's own puts in place of the hash's first two characters. */
const HASHED = /-[\w-]{2}([\w-]{6}\.\w+)$/;
const FIRST = builtPage(DIST) ?? assert.fail("dist/ holds no build: run pnpm build first");

/** dist/ again with every hashed file under a name of its own, as long as the one it had, and its entry script's name. */
function anotherBuild(mark: string): { dist: string; script: string } {
  const dist = path.join(work, mark);
  const linked = ["game-icons", "starter"];
  cpSync(DIST, dist, { recursive: true, filter: (from) => !from.endsWith(".map") && !linked.includes(path.relative(DIST, from)) });
  for (const folder of linked) symlinkSync(path.join(DIST, folder), path.join(dist, folder));
  const assets = path.join(dist, "assets");
  // No new name is one of the build before, as where a hash starts with the mark: the browser keeps that file, which imports the build before, and would run two apps in one page.
  const before = readdirSync(assets).filter((f) => HASHED.test(f));
  const renamed = (f: string) => [mark, `_${mark[0]}`, `${mark[0]}_`].map((m) => f.replace(HASHED, `-${m}$1`)).find((name) => !before.includes(name)) ?? assert.fail(`no free name for ${f}`);
  const named = new Map(before.map((f) => [f, renamed(f)]));
  assert.equal(new Set(named.values()).size, named.size, "two files would share a name");
  for (const file of [path.join(dist, "index.html"), ...[...named.keys()].filter((f) => /\.(js|css)$/.test(f)).map((f) => path.join(assets, f))]) {
    const text = readFileSync(file, "utf8");
    writeFileSync(file, text.replace(/[\w.-]+-[\w-]{8}\.\w+/g, (name) => named.get(name) ?? name));
  }
  for (const [from, to] of named) renameSync(path.join(assets, from), path.join(assets, to));
  return { dist, script: named.get(FIRST)! };
}

let app: FastifyInstance | null = null;
let endPool: () => Promise<void> = async () => undefined;

/** Starts the server on `dist`, after a graceful stop of the one before, as a deploy does. */
async function serve(dist: string): Promise<void> {
  await stop();
  await refuseTakenPort(PORT);
  const config = loadConfig({
    NODE_ENV: "test",
    PORT: String(PORT),
    HOST: "127.0.0.1",
    PUBLIC_ORIGIN: ORIGIN,
    DATABASE_URL,
    ASSET_DIR: path.join(work, "asset-files"),
    ROOMS_PER_IP_PER_DAY: "1000",
    ROOMS_PER_DAY: "1000",
  });
  const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });
  watchPoolErrors(pool, (err, where) => console.error(`database connection failed (${where}): ${err.message}`));
  await applySchema(pool);
  // The op sockets make version 7 ids, as a page from before version 8 ids does (harness.ts startServer).
  await pool.query("insert into server_facts (one, ids_since, sealed_since) values (true, '2000-01-01T00:00:00Z', '9999-01-01T00:00:00Z') on conflict (one) do update set sealed_since = excluded.sealed_since");
  app = await buildApp({ config, pool, dist });
  endPool = () => pool.end();
  await app.listen({ port: PORT, host: "127.0.0.1" });
}

async function stop(): Promise<void> {
  const running = app;
  app = null;
  if (!running) return;
  try {
    await closeServer(running, endPool);
  } catch (err) {
    // A room's last snapshot can fail to be written on a loaded machine. Its changes are all stored by then, so the next server has the whole room. Any other loss is this file's to find.
    const late = err instanceof ShutdownFailed && err.failures.every((f) => f.step === "rooms" && f.rooms !== undefined && f.rooms.every((r) => r.why === "snapshot behind"));
    if (!late) throw err;
    console.error("The stop left a room's last snapshot behind");
  }
}

/** One open page: how often it loaded, whether it said it reloads, and what its console said. */
class Seat {
  loads = 0;
  readonly console: ConsoleWatch;
  readonly socket: SocketWatch;
  readonly context: BrowserContext;
  readonly page: Page;
  constructor(label: string, context: BrowserContext, page: Page) {
    this.context = context;
    this.page = page;
    this.console = new ConsoleWatch(label);
    this.console.expectSocketFailures = true;
    this.console.attach(page);
    this.socket = new SocketWatch(label);
    page.on("load", () => this.loads++);
  }
  /** The entry script the page was loaded with. */
  script(): Promise<string> {
    return this.page.evaluate(() => (globalThis as unknown as { document: { querySelector(s: string): { src: string } } }).document.querySelector('script[type="module"][src]').src.split("/").at(-1)!);
  }
  /** The toast itself, since the page's spoken line for a screen reader may hold the same words beside it. */
  noted(): Promise<number> {
    return this.page.locator("[data-toast]").filter({ hasText: NOTE }).count();
  }
  async open(url: string): Promise<void> {
    await this.page.goto(url);
    await this.ready();
  }
  async ready(): Promise<void> {
    await this.page.locator(".konvajs-content").first().waitFor();
  }
}

/** The page's animation frames while pu-5 holds them back. */
type HeldFrames = { rvttRouteUnitsPerFrame?: number; requestAnimationFrame(run: (at: number) => void): number; cancelAnimationFrame(handle: number): void; letFramesRun(): void };

let browser: Browser;
let dana: Seat;
let pat: Seat;
let tv: Seat;
const run = { roomId: "", name: `E2E page update ${new Date().toISOString().slice(0, 19)}`, password: "owlbear-lantern", sceneId: "", crypt: uuidv7(), cellar: uuidv7(), goblin: uuidv7(), goblinEntry: uuidv7(), thornEntry: uuidv7(), thorn: uuidv7() };
const headers = { Origin: ORIGIN, "content-type": "application/json" };

async function seat(label: string, options: Parameters<Browser["newContext"]>[0]): Promise<Seat> {
  const context = await browser.newContext(options);
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const made = new Seat(label, context, page);
  await made.socket.attach(context, page);
  return made;
}

async function ops(...list: Parameters<OpSocket["send"]>[0][]): Promise<void> {
  const cookie = await cookieOf(dana.context, ORIGIN);
  const socket = await OpSocket.open({ origin: ORIGIN, roomId: run.roomId, cookie });
  try {
    for (const op of list) await socket.send(op);
  } finally {
    socket.close();
  }
}

/** Starts the server on `dist` and waits until every page has a connection to it: a new socket that was told which client the server serves, then got the room. */
async function restart(dist: string, seats: readonly Seat[]): Promise<void> {
  await stop();
  // The server before has closed every socket by now, so a socket opened from here on is the next one's.
  const before = new Map(seats.map((s) => [s, s.socket.sockets]));
  await serve(dist);
  const page = `{"t":"page","script":"${builtPage(dist)}"`;
  for (const s of seats) {
    await waitFor(`${s.console.label} connected again`, () => {
      const since = s.socket.received.slice(s.socket.openedAt[before.get(s)!] ?? Infinity);
      const told = since.findIndex((f) => f.startsWith(page));
      return (told >= 0 && since.slice(told).some((f) => f.startsWith('{"t":"snapshot"'))) || null;
    }, 30_000);
  }
}

/** What a reload must not cost Dana: the scene, its floor, the turn, the open panel and the map's place. */
async function standing(s: Seat): Promise<{ sceneId: string | null; floor: string | null; turn: string | null; panel: string; camera: Awaited<ReturnType<typeof restingCamera>> }> {
  const camera = await restingCamera(s.page);
  const panel = await s.page.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-selected="true"]').first().innerText();
  const floor = await s.page.locator('[data-floors="button"]').filter({ visible: true }).first().getAttribute("aria-label");
  return { sceneId: s.socket.you?.sceneId ?? null, floor, turn: s.socket.state?.encounter?.activeEntryId ?? null, panel: panel.trim(), camera: { x: Math.round(camera.x), y: Math.round(camera.y), scale: Math.round(camera.scale * 100) / 100 } };
}

/** Dana goes to the lower floor of a scene of her own, the players' being another. */
async function goBelow(): Promise<void> {
  await openSideTab(dana.page, "Scenes");
  await dana.page.getByRole("tabpanel").getByRole("button", { name: /^Crypt/ }).first().click();
  await waitFor("Dana in the crypt", () => dana.socket.you?.sceneId === run.crypt || null);
  await dana.page.mouse.move(450, 450);
  await dana.page.keyboard.press("[");
}

/** Dana reads a creature's place close up, with the DM panel open. */
async function lookClose(): Promise<void> {
  await openSideTab(dana.page, "DM");
  await dana.page.getByRole("tabpanel", { name: sideTabName("DM") }).waitFor();
  await dana.page.keyboard.press("Escape");
  for (let i = 0; i < 3; i++) await dana.page.keyboard.press("+");
  await restingCamera(dana.page);
}

describe("raccoon-vtt a page of another build than the server's", { timeout: 300_000, concurrency: false }, () => {
  before(async () => {
    await serve(DIST);
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dana = await seat("dana", { viewport: { width: 1440, height: 900 } });
    pat = await seat("pat", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    tv = await seat("tv", { viewport: { width: 1920, height: 1080 } });

    const made = await dana.context.request.post(`${ORIGIN}/api/rooms`, { headers, data: { name: run.name, playerPassword: run.password, dmName: "Dana" } });
    assert.equal(made.status(), 201, await made.text());
    run.roomId = ((await made.json()) as { roomId: string }).roomId;
    await joinRoom(pat.context, { origin: ORIGIN, roomId: run.roomId, password: run.password, name: "Pat", color: "#4ea1ff" });

    for (const s of [dana, pat]) await s.open(`${ORIGIN}/r/${run.roomId}`);
    await waitFor("Dana's snapshot", () => dana.socket.state);
    run.sceneId = dana.socket.state!.meta.playerSceneId!;
    const code = await dana.context.request.post(`${ORIGIN}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: ORIGIN } });
    await tv.page.goto(`${ORIGIN}/display`);
    await tv.page.getByLabel("Code from the DM's screen").fill(((await code.json()) as { code: string }).code);
    await tv.page.getByRole("button", { name: "Connect" }).click();
    await tv.ready();

    const actor = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 2, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    const token = (id: string, name: string, x: number, disposition: string) => ({ t: "token.create", token: { id, sceneId: run.sceneId, kind: disposition === "ally" ? "npc" : "monster", name, x, y: 5, size: "medium", disposition, visibility: "all", actor: { inline: actor } } });
    await ops(
      token(run.goblin, "Goblin", 8, "hostile"),
      token(run.thorn, "Thorn", 6, "ally"),
      { t: "encounter.start", entries: [{ id: run.goblinEntry, tokenId: run.goblin, value: 20 }, { id: run.thornEntry, tokenId: run.thorn, value: 10 }] },
      // A fight starts on nobody's turn. The first Next begins the first one.
      { t: "encounter.next" },
      { t: "scene.create", scene: { id: run.crypt, name: "Crypt", bounds: { w: 30, h: 20 } } },
      { t: "scene.create", scene: { id: run.cellar, name: "Crypt", bounds: { w: 30, h: 20 } }, floor: { beside: run.crypt, side: "below", besideName: "Nave" } },
    );
    await waitFor("Goblin's turn", () => dana.socket.state?.encounter?.activeEntryId === run.goblinEntry || null);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") for (const s of [dana, pat, tv]) console.error(`[${s?.console.label}] errors`, s?.console.errors, "warnings", s?.console.warnings);
    if (run.roomId) await dana.context.request.delete(`${ORIGIN}/api/rooms/${run.roomId}`, { headers, data: { name: run.name } }).catch((err: unknown) => console.error(`Deleting room ${run.roomId} failed`, err));
    await browser?.close();
    await stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("pu-1. a restart on the same build, as after a change in the server alone, reloads no page", async () => {
    const seats = [dana, pat, tv];
    const loads = seats.map((s) => s.loads);
    await restart(DIST, seats);
    await dana.page.waitForTimeout(PAST_THE_NOTE_MS);
    assert.deepEqual(seats.map((s) => s.loads), loads);
    for (const s of seats) assert.equal(await s.noted(), 0, `${s.console.label} says it reloads`);
  });

  test("pu-2. a restart on another build at the same op version reloads every page once into the same room, and Dana's stands on the floor of her own scene with her panel, as a reload by hand leaves it", async () => {
    await goBelow();
    await lookClose();
    const before = await standing(dana);
    await dana.page.reload();
    await dana.ready();
    await waitFor("Dana's turn order after a reload by hand", () => dana.socket.state?.encounter?.activeEntryId === run.goblinEntry || null);
    const byHand = await standing(dana);
    await lookClose();

    const next = anotherBuild("2b");
    const seats = [dana, pat, tv];
    const loads = seats.map((s) => s.loads);
    await Promise.all([dana.page.locator("[data-toast]").filter({ hasText: NOTE }).waitFor({ timeout: 30_000 }), serve(next.dist)]);
    await shots.take(dana.page, "pu-2-note");
    for (const [i, s] of seats.entries()) await waitFor(`${s.console.label} to reload`, () => s.loads === loads[i]! + 1 || null, 30_000);
    for (const s of seats) {
      await s.ready();
      assert.equal(await s.script(), next.script);
    }
    const after = await standing(dana);
    assert.deepEqual(after, byHand);
    assert.deepEqual([after.sceneId, after.floor, after.turn, after.panel], [run.crypt, before.floor, before.turn, "DM"]);
    assert.deepEqual(await dana.page.locator("[data-toast]").allInnerTexts(), ["Only you see Crypt. Players are on Battle mat."]);
    assert.deepEqual(new Set(seats.map((s) => new URL(s.page.url()).pathname.replaceAll("-", "").split("/").at(-1))), new Set([run.roomId]));

    // The new page and the server agree now, over another restart too.
    await restart(next.dist, seats);
    await dana.page.waitForTimeout(PAST_THE_NOTE_MS);
    assert.deepEqual(seats.map((s) => s.loads), loads.map((n) => n + 1));
    await openSideTab(dana.page, "Scenes");
    await dana.page.getByRole("tabpanel").getByRole("button", { name: /^Battle mat/ }).first().click();
    await waitFor("Dana back on the players' scene", () => dana.socket.you?.sceneId === run.sceneId || null);
  });

  test("pu-3. a message half typed on Pat's phone holds the reload and says so, and sending it lets the page go, once", async () => {
    await pat.page.locator('[data-rvtt-action="panel:log"]').first().tap();
    const field = pat.page.locator('form input[enterkeyhint="send"]').filter({ visible: true });
    await field.fill("I duck behind the pill");
    const next = anotherBuild("3c");
    const loads = pat.loads;
    await restart(next.dist, [pat]);
    const waits = pat.page.getByText(/^RaccoonVTT was updated\. This page reloads once you .*\.$/).first();
    await waits.waitFor();
    await pat.page.waitForTimeout(PAST_THE_NOTE_MS);
    assert.equal(pat.loads, loads, "the page reloaded over the message");
    assert.equal(await field.inputValue(), "I duck behind the pill");
    assert.equal(await pat.noted(), 0, "a note promised a reload that waits");
    await shots.take(pat.page, "pu-3-waits");
    await field.fill("I duck behind the pillar");
    await field.press("Enter");
    await waitFor("Pat's page to reload", () => pat.loads === loads + 1 || null);
    await pat.ready();
    assert.equal(await pat.script(), next.script);
    await waitFor("Pat's message in the room", () => pat.socket.received.findLast((f) => f.startsWith('{"t":"snapshot"'))?.includes("I duck behind the pillar") || null);
    await pat.page.waitForTimeout(PAST_THE_NOTE_MS);
    assert.equal(pat.loads, loads + 1);
    for (const s of [dana, tv]) await waitFor(`${s.console.label} on the new build, held by nothing`, async () => (await s.script().catch(() => null)) === next.script || null, 30_000);
  });

  test("pu-4. a server set back to the build before reloads each page into it once, and one updated again reloads each once more, but none out of a drag", async () => {
    const seats = [dana, pat, tv];
    for (const s of seats) await s.ready();
    const loads = seats.map((s) => s.loads);
    await serve(DIST);
    for (const [i, s] of seats.entries()) await waitFor(`${s.console.label} to reload`, () => s.loads === loads[i]! + 1 || null, 30_000);
    for (const s of seats) {
      await s.ready();
      assert.equal(await s.script(), FIRST);
    }

    // Dana has the Goblin in hand as the update comes back.
    await showCells(dana.page, [{ x: 8, y: 5 }, { x: 8, y: 8 }]);
    const [from, to] = [await pagePoint(dana.page, { x: 8.5, y: 5.5 }), await pagePoint(dana.page, { x: 8.5, y: 8.5 })];
    await assertCanvasAt(dana.page, from);
    await dana.page.mouse.move(from.x, from.y);
    await dana.page.mouse.down();
    await dana.page.mouse.move(to.x, to.y, { steps: 12 });
    const again = path.join(work, "3c");
    const next = builtPage(again);
    await restart(again, [dana]);
    for (const [i, s] of seats.entries()) if (s !== dana) await waitFor(`${s.console.label} to reload again`, () => s.loads === loads[i]! + 2 || null, 30_000);
    await dana.page.waitForTimeout(PAST_THE_NOTE_MS);
    assert.deepEqual([dana.loads, await dana.noted()], [loads[0]! + 1, 0], "the page reloaded, or said so, with a token in hand");
    await shots.take(dana.page, "pu-4-drag");
    await dana.page.mouse.up();
    await waitFor("Dana's page to reload once the Goblin is down", () => dana.loads === loads[0]! + 2 || null);
    for (const s of seats) {
      await s.ready();
      assert.equal(await s.script(), next);
    }
    await waitFor("the Goblin where Dana put it", () => (dana.socket.state?.tokens[run.goblin]?.y === 8 && dana.socket.state.tokens[run.goblin]?.x === 8) || null);
    await dana.page.waitForTimeout(PAST_THE_NOTE_MS);
    assert.deepEqual(seats.map((s) => s.loads), loads.map((n) => n + 2));
    for (const s of seats) assert.equal(await s.noted(), 0);
  });

  test("pu-5. a drop still waiting for its route lands though the next drag is refused, and the page then reloads for the next update", async () => {
    const seats = [dana, pat, tv];
    const loads = seats.map((s) => s.loads);
    await showCells(dana.page, [{ x: 8, y: 8 }, { x: 8, y: 5 }, { x: 6, y: 5 }]);
    const [from, to, thorn] = [await pagePoint(dana.page, { x: 8.5, y: 8.5 }), await pagePoint(dana.page, { x: 8.5, y: 5.5 }), await pagePoint(dana.page, { x: 6.5, y: 5.5 })];
    const moves = () => dana.socket.sent.filter((f) => f.includes('"t":"token.move')).length;
    const before = moves();
    // A walk's search stops at one step a frame (features/movement/boardWork.ts), and no frame comes until this step lets them.
    await dana.page.evaluate(() => {
      const g = globalThis as unknown as HeldFrames;
      const held = new Map<number, (at: number) => void>();
      const real = [g.requestAnimationFrame, g.cancelAnimationFrame] as const;
      let last = 0;
      g.rvttRouteUnitsPerFrame = 1;
      g.requestAnimationFrame = (run) => (held.set(--last, run), last);
      g.cancelAnimationFrame = (handle) => void (held.delete(handle) || real[1].call(globalThis, handle));
      g.letFramesRun = () => {
        delete g.rvttRouteUnitsPerFrame;
        [g.requestAnimationFrame, g.cancelAnimationFrame] = real;
        for (const run of held.values()) real[0].call(globalThis, run);
      };
    });
    await dana.page.mouse.move(from.x, from.y);
    await dana.page.mouse.down();
    await dana.page.mouse.move(to.x, to.y, { steps: 12 });
    await dana.page.mouse.up();
    await dana.page.waitForTimeout(300);
    assert.equal(moves(), before, "the drop did not wait for its route, so nothing here is tested");
    // Space and a drag move the map, so the drag of the token under the press is refused before it starts.
    await dana.page.keyboard.down("Space");
    await dana.page.mouse.move(thorn.x, thorn.y);
    await dana.page.mouse.down();
    await dana.page.mouse.move(thorn.x + 40, thorn.y + 60, { steps: 6 });
    await dana.page.mouse.up();
    await dana.page.keyboard.up("Space");
    assert.equal(moves(), before);
    await dana.page.evaluate(() => (globalThis as unknown as HeldFrames).letFramesRun());
    await waitFor("the Goblin where Dana put it", () => (dana.socket.state?.tokens[run.goblin]?.y === 5 && dana.socket.state.tokens[run.goblin]?.x === 8) || null);
    assert.equal(moves(), before + 1);
    assert.deepEqual([dana.socket.state?.tokens[run.thorn]?.x, dana.socket.state?.tokens[run.thorn]?.y], [6, 5], "Thorn was dragged, so the second drag was not refused");
    await serve(DIST);
    for (const [i, s] of seats.entries()) await waitFor(`${s.console.label} to reload`, () => s.loads === loads[i]! + 1 || null, 30_000);
    for (const s of seats) await s.ready();
  });

  test("pu-6. no page logged an error", () => {
    for (const s of [dana, pat, tv]) assert.deepEqual(s.console.errors, [], s.console.label);
  });
});
