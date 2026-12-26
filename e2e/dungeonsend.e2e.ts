import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page, type Worker } from "playwright-core";
import { versionChar } from "../client/features/dungeon/seed.ts";
import { createInitialState } from "../shared/initial.ts";
import type { Member, RoomState } from "../shared/model.ts";
import { clientOpSchema, type Op } from "../shared/protocol.ts";
import { applyOp } from "../shared/reducer.ts";
import { ConsoleWatch, openSideTab, Shots, sideTabName, SocketWatch, startServer, waitFor, openNewScene, type Server } from "./harness.ts";

/**
 * Make's send past the server's burst (dungeon generator phase 2, section
 * 6, D-261107-263, prefix DG2B), on the real server serving the production
 * build: the 140-op hand plan (client/features/dungeon/handPlans.ts
 * `handPlan140`, the 100-op plan with a hidden creature in each of its 40
 * rooms, docs/design/design-v1-dungeon-stock.md 5), its ops from the
 * server's dungeon fixture, which
 * ops.fixture.test.ts writes) stands in for the worker's answer, so the
 * dialog's own Make sends it, and the main thread is measured under
 * Chrome's 4x CPU slowdown. The dispatch task, where every op is
 * dispatched, and every task of the paced send after it (the server takes
 * 60 and answers the rest busy, and the store resends them after its
 * backoff) are held to the design's 100 ms, scaled by a reference task on a
 * slower machine (D-261102-771). A DM who hides the dialog offline and
 * opens the scene while all 140 wait is measured too (DG-MIDSEND-PERF):
 * the opening, which rebuilds the view over every waiting op and draws the
 * scene, is reported as the scene's first drawing is, and every task after
 * it is held to the limit. Over the budget, the remedy is a store-level
 * dispatch of many ops in one commit (D-261107-263), which the store's
 * `dispatchMany` is.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus seventy-seven. The other
 * environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 77;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-dungeonsend-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESKTOP = { width: 1280, height: 800 };
/** Two seeds of this generator's version, so a change of seed asks the worker again. */
const SEEDS = [`${versionChar()}K7Q-H2MX-A9F0-TW15`, `${versionChar()}G3N-ERAT-0R5E-ED00`];
/** Main-thread limit under the 4x slowdown (design section 10). */
const TASK_LIMIT_MS = 100;
/** The reference task's least time at 4x on the quiet computer the limit was set on (e2e/dungeon.e2e.ts, D-261102-771). */
const REFERENCE_QUIET_MS = 25;
/**
 * How much more than the quiet computer's time a slower machine's limit gives. A slower machine slows this test's
 * dispatch more than the reference task: on CI the dispatch task read 3.4 to 6.0 times the reference's least of five,
 * against 2.9 to 3.4 times on a quiet computer of the reference's 25 ms. At 2, all six CI reads (179 to 258 ms at a
 * least of 37 to 53) pass once the run's noise is 1.11 or more, and a quiet computer's read 1.13 to 1.30. Make
 * without `dispatchMany` (182 ms there, 2.2 times the dispatch) stays over the limit. Only what the machine adds over
 * the quiet computer's time is widened, so the quiet computer keeps the design's 100 ms but for the run's noise.
 */
const SLOWER_MACHINE = 2;
/**
 * The reference task's runs before each measure. Five left the least at the mercy of one quiet moment or one busy
 * one (37 and 53 ms on two attempts of one CI run), and gave no spread to read the run's noise from.
 */
const REFERENCE_RUNS = 15;

/**
 * The reference task's runs in this page now: the least is the machine's speed, and `noise` how much slower than
 * that one task runs here, the slowest run but one (about the 90th percentile, so a single stall does not set it)
 * over the least. A task measured once, as the dispatch is, is one draw of that noise.
 */
type Reference = { least: number; median: number; high: number; noise: number };

function taskLimit(ref: Reference): number {
  return Math.round(TASK_LIMIT_MS * (1 + Math.max(0, ref.least / REFERENCE_QUIET_MS - 1) * SLOWER_MACHINE) * ref.noise);
}

/** The limit and every number it came from, for the log line. */
function limitWords(ref: Reference): string {
  return `limit ${taskLimit(ref)} ms from the reference task's ${REFERENCE_RUNS} runs: ${ref.least.toFixed(1)} ms least, ${ref.median.toFixed(1)} median, ${ref.high.toFixed(1)} the slowest but one, noise ${ref.noise.toFixed(2)}`;
}

/** The reference task of e2e/dungeon.e2e.ts, REFERENCE_RUNS times: objects built, written as JSON and read back, and filed in a Map. */
async function reference(page: Page): Promise<Reference> {
  const runs: number[] = [];
  for (let k = 0; k < REFERENCE_RUNS; k++) {
    runs.push(await page.evaluate(() => {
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
  const sorted = runs.sort((a, b) => a - b);
  const least = sorted[0]!;
  const high = sorted[sorted.length - 2]!;
  return { least, median: sorted[sorted.length >> 1]!, high, noise: high / least };
}

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let dmCdp: CDPSession;
const dmSocket = new SocketWatch("dm");
const consoles = { dm: new ConsoleWatch("dm") };
const run = { roomId: "", roomName: `E2E dungeon send ${new Date().toISOString().slice(0, 19)}`, measured: [] as string[], seed: 0 };

type Hand = { name: string; ops: Op[]; plan: unknown; summary: { rooms: number } };
const HAND140 = (JSON.parse(readFileSync(new URL("../server/rooms/dungeon.fixture.json", import.meta.url), "utf8")) as { dungeons: Hand[] }).dungeons.find((d) => d.name === "hand140")!;
const OPS = HAND140.ops.length;

/**
 * The preview the worker answers with in place of the generator's: the
 * hand plan, its 140 ops and the scratch room they make, landed by the
 * shared reducer as the worker's scratch room lands them, as the worker
 * would post it. The page's worker is the production build's, so its
 * answers are rewritten in the worker itself.
 */
const PREVIEW = (() => {
  const dmMember: Member = { id: "scratch-dm", rev: 1, name: "DM", color: "#ffffff", kind: "dm", createdAt: "2026-01-01T00:00:00.000Z" };
  const fresh = createInitialState({ roomName: "Scratch", dm: dmMember, now: dmMember.createdAt });
  let room: RoomState = { ...fresh, meta: { ...fresh.meta, playerSceneId: null }, scenes: {}, playedScenes: {} };
  for (const [i, raw] of HAND140.ops.entries()) {
    const r = applyOp(room, clientOpSchema.parse(raw) as Op, { memberId: dmMember.id, role: "dm" }, { seq: i + 1, at: dmMember.createdAt });
    if (!r.ok) throw new Error(`${raw.t} refused: ${r.message}`);
    room = r.state;
  }
  // No room facts: the hand plan has no room panel, and with none the creature limit's claims are none (stock.ts stockClaims).
  return { ok: true, plan: HAND140.plan, ops: HAND140.ops, room, summary: HAND140.summary, facts: [] };
})();

/** Rewrites every preview the dungeon worker answers with into the hand plan's, its scene under the form's name, as the worker names it. */
async function handWorker(worker: Worker, name: string): Promise<void> {
  if (!/worker/i.test(worker.url())) return;
  const [create, ...rest] = PREVIEW.ops;
  const ops = [{ ...create, scene: { ...(create as Extract<Op, { t: "scene.create" }>).scene, name } }, ...rest];
  await worker.evaluate((text) => {
    const g = globalThis as unknown as { postMessage(m: unknown): void; __dg2bText?: string };
    const first = g.__dg2bText === undefined;
    g.__dg2bText = text;
    if (!first) return;
    const own = g.postMessage.bind(g);
    g.postMessage = (m: unknown) => own({ ...(m as object), preview: JSON.parse(g.__dg2bText!) as unknown });
  }, JSON.stringify({ ...PREVIEW, ops }));
}

async function scenesPanel(page: Page): Promise<Locator> {
  await openSideTab(page, "Scenes");
  return page.getByRole("tabpanel", { name: sideTabName("Scenes") });
}

function dialogOf(page: Page): Locator {
  return page.getByRole("dialog", { name: "Generate a dungeon" });
}

/** The foot's status line once it holds still. */
async function statusText(dialog: Locator): Promise<string> {
  const line = dialog.locator("footer [aria-live=polite]:not([aria-busy=true])");
  await line.waitFor({ timeout: 60_000 });
  let last = "";
  await waitFor("the status line to hold still", async () => {
    const now = (await line.innerText()).trim();
    const still = now === last && now !== "";
    last = now;
    return still ? now : null;
  }, 60_000);
  return last;
}

/** New scene's Dungeon form, then Generate a dungeon, with the hand plan's preview standing: a new seed asks the worker once its answers are rewritten. */
async function openHandDialog(name: string): Promise<Locator> {
  const form = await openNewScene(await scenesPanel(dm));
  await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
  await form.getByLabel("Scene name").fill(name);
  await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).click();
  const dialog = dialogOf(dm);
  await dialog.waitFor();
  await waitFor("the dungeon worker rewritten", () => (dm.workers().length > 0 ? true : null), 30_000);
  for (const w of dm.workers()) await handWorker(w, name);
  await dialog.getByRole("textbox", { name: "Seed", exact: true }).fill(SEEDS[run.seed++ % SEEDS.length]!);
  await waitFor("the hand plan's preview", async () => ((await statusText(dialog)).startsWith("40 rooms") ? true : null), 60_000);
  return dialog;
}

/** Starts keeping the page's long tasks (over 50 ms), each with its start, afresh, and the time the dialog leaves the page. */
function watchTasks(page: Page): Promise<void> {
  return page.evaluate(() => {
    type Observer = { observe(o: unknown): void; disconnect(): void };
    const g = globalThis as unknown as {
      __dgTasks: { start: number; duration: number }[];
      __dgObserver?: Observer;
      __dgClosedAt: number | null;
      __dgPressAt: number | null;
      PerformanceObserver: new (cb: (l: { getEntries(): { startTime: number; duration: number }[] }) => void) => Observer;
      MutationObserver: new (cb: () => void) => { observe(n: unknown, o: unknown): void; disconnect(): void };
      document: { body: unknown; querySelector(s: string): unknown };
      performance: { now(): number };
      addEventListener(t: string, f: () => void, o: unknown): void;
    };
    g.__dgObserver?.disconnect();
    g.__dgTasks = [];
    g.__dgClosedAt = null;
    g.__dgPressAt = null;
    g.__dgObserver = new g.PerformanceObserver((list) => {
      for (const e of list.getEntries()) g.__dgTasks.push({ start: e.startTime, duration: e.duration });
    });
    g.__dgObserver.observe({ type: "longtask", buffered: false });
    const gone = new g.MutationObserver(() => {
      if (g.document.querySelector('[role=dialog][aria-label="Generate a dungeon"]')) return;
      g.__dgClosedAt = g.performance.now();
      gone.disconnect();
    });
    gone.observe(g.document.body, { childList: true, subtree: true });
    g.addEventListener("click", () => (g.__dgPressAt ??= g.performance.now()), { capture: true, once: true });
  });
}

type Tasks = { tasks: { start: number; duration: number }[]; pressAt: number | null; closedAt: number | null };

function readTasks(page: Page): Promise<Tasks> {
  return page.evaluate(() => {
    const g = globalThis as unknown as { __dgTasks: { start: number; duration: number }[]; __dgPressAt: number | null; __dgClosedAt: number | null };
    return { tasks: g.__dgTasks, pressAt: g.__dgPressAt, closedAt: g.__dgClosedAt };
  });
}

/** Ops this page sent since `from`, and the busy retries it was answered with. */
function sentSince(from: number, receivedFrom: number): { ops: { op: { t: string; scene?: { id: string } }; g?: string; groupScope?: string; n: number }[]; busy: number } {
  const ops = dmSocket.sent
    .slice(from)
    .map((f) => JSON.parse(f) as { t: string })
    .filter((m) => m.t === "op") as never as { op: { t: string; scene?: { id: string } }; g?: string; groupScope?: string; n: number }[];
  const busy = dmSocket.received.slice(receivedFrom).filter((f) => f.includes('"t":"retry"') && f.includes('"busy"')).length;
  return { ops, busy };
}

/** What the server stored on the new scene, as the DM's socket holds it. */
function stored(sceneId: string): { stamps: number; lights: number; tokens: number; traps: number; pins: number; pages: number } {
  const s = dmSocket.state as RoomState | null;
  const on = <T extends { sceneId: string }>(r: Readonly<Record<string, T | undefined>> | undefined) => Object.values(r ?? {}).filter((x) => x?.sceneId === sceneId).length;
  return { stamps: on(s?.stamps), lights: on(s?.lights), tokens: on(s?.tokens), traps: on(s?.traps), pins: on(s?.pins), pages: Object.values(s?.journal ?? {}).filter((p) => p.folder === "Dungeon keys").length };
}

describe("dungeon send past the burst", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESKTOP });
    dm = await dmContext.newPage();
    dmCdp = await dmContext.newCDPSession(dm);
    // The check reads every string of every op, about 10 ms of the dispatch task under the slowdown.
    consoles.dm.attach(dm, { timed: true });
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    if (run.measured.length > 0) console.log(`DG2B measured:\n${run.measured.join("\n")}`);
    if (process.env.E2E_DEBUG === "1") console.error(server?.output().split("\n").slice(-40).join("\n"));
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

  test("DG2B-0. the DM's room on a desktop", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    await dm.locator(".konvajs-content").first().waitFor();
  });

  test("DG2B-1. a 140-op Make at 4x: one dispatch task and every task of the paced send under the limit, and every op lands", async () => {
    const dialog = await openHandDialog("Hundred");
    const sent = dmSocket.sent.length;
    const received = dmSocket.received.length;
    await dmCdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    let read: Tasks;
    let ref: Reference;
    let sendMs: number;
    try {
      ref = await reference(dm);
      await watchTasks(dm);
      const start = Date.now();
      await dialog.getByRole("button", { name: "Make the scene", exact: true }).click();
      await dialog.waitFor({ state: "detached", timeout: 120_000 });
      sendMs = Date.now() - start;
      read = await readTasks(dm);
    } finally {
      await dmCdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    }
    const limitMs = taskLimit(ref);
    assert.ok(read.pressAt !== null && read.closedAt !== null, "the press and the close reached the page");
    const press = read.tasks.find((t) => t.start <= read.pressAt! && read.pressAt! <= t.start + t.duration);
    const dispatchMs = Math.round(press?.duration ?? 0);
    // The paced send's tasks: every long task after the press's, up to the dialog closing, when the new scene opens and draws.
    const paced = read.tasks.filter((t) => t !== press && t.start > read.pressAt! && t.start < read.closedAt!).map((t) => Math.round(t.duration));
    const after = read.tasks.filter((t) => t.start >= read.closedAt!).map((t) => Math.round(t.duration));
    const { ops, busy } = sentSince(sent, received);
    run.measured.push(
      `140-op Make at 4x: the dispatch task ${dispatchMs} ms (${limitWords(ref)}), the paced send ${sendMs} ms from the press to complete with ${busy} busy answers and ${ops.length} op frames, its long tasks ${JSON.stringify(paced)}, the new scene's opening ${JSON.stringify(after)}`,
    );
    const first = ops.filter((f) => f.op.t !== undefined);
    assert.equal(first[0]?.op.t, "scene.create");
    const sceneId = first[0]!.op.scene!.id;
    assert.equal(new Set(first.map((f) => f.n)).size, OPS, "every op once, under its own number");
    assert.ok(first.every((f) => f.g === first[0]!.g && f.groupScope === "setup"), "one Setup group, resends included");
    assert.ok(busy > 0, "the send passed the burst");
    await waitFor("the DM on the new scene", () => (dmSocket.you?.sceneId === sceneId ? true : null), 30_000);
    await waitFor("every op stored", () => {
      const s = stored(sceneId);
      return s.stamps === 160 && s.lights === 40 && s.tokens === 42 && s.traps === 20 && s.pins === 40 && s.pages >= 1 ? true : null;
    }, 30_000);
    await shots.take(dm, "DG2B-1-hand140");
    assert.ok(dispatchMs <= limitMs, `the dispatch task took ${dispatchMs} ms at 4x, over the ${limitWords(ref)}`);
    for (const ms of paced) assert.ok(ms <= limitMs, `a task of the paced send took ${ms} ms at 4x, over ${limitMs} ms here: ${JSON.stringify(paced)}`);
  });

  test("DG2B-2. a DM who hides the dialog offline and opens the scene while 140 ops wait: the opening measured at 4x, and every task after it under the limit", async () => {
    await dm.reload();
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    const dialog = await openHandDialog("Hundred hidden");
    const sent = dmSocket.sent.length;
    const received = dmSocket.received.length;
    consoles.dm.expectSocketFailures = true;
    await dmContext.setOffline(true);
    let read: Tasks;
    let ref: Reference;
    let sendMs: number;
    let shownAt = 0;
    try {
      await dialog.getByRole("button", { name: "Make the scene", exact: true }).click();
      await dialog.getByText("Waiting for the server…").first().waitFor({ timeout: 15_000 });
      await dialog.getByRole("button", { name: "Hide", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      await dmCdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      ref = await reference(dm);
      await watchTasks(dm);
      // scene.create is predicted, so the panel lists the scene while all 140 wait in the queue.
      await (await scenesPanel(dm)).getByRole("button", { name: /^Hundred hidden/ }).first().click();
      const start = Date.now();
      await dmContext.setOffline(false);
      const sceneId = await waitFor("the DM on the scene", () => {
        const id = Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.name === "Hundred hidden")?.id;
        return id && dmSocket.you?.sceneId === id ? id : null;
      }, 60_000);
      shownAt = await dm.evaluate(() => (globalThis as unknown as { performance: { now(): number } }).performance.now());
      await waitFor("every op stored", () => {
        const s = stored(sceneId);
        return s.stamps === 160 && s.lights === 40 && s.tokens === 42 && s.traps === 20 && s.pins === 40 ? true : null;
      }, 120_000);
      sendMs = Date.now() - start;
      read = await readTasks(dm);
    } finally {
      await dmContext.setOffline(false);
      await dmCdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      consoles.dm.expectSocketFailures = false;
    }
    const limitMs = taskLimit(ref);
    const { ops, busy } = sentSince(sent, received);
    // Up to the DM seeing the scene, its opening: the view rebuilt over every waiting op and the scene's first drawing, the
    // app's cost of opening a scene this full, reported as e2e/dungeon.e2e.ts reports it. After, the answers' rebuilds alone.
    const opening = read.tasks.filter((t) => t.start < shownAt).map((t) => Math.round(t.duration));
    const answers = read.tasks.filter((t) => t.start >= shownAt).map((t) => Math.round(t.duration));
    run.measured.push(
      `Opening the scene with 140 ops waiting, at 4x: ${sendMs} ms from reconnecting to every op stored, ${busy} busy answers, ${ops.length} op frames, the opening's long tasks ${JSON.stringify(opening)}, the answers' after it ${JSON.stringify(answers)} (${limitWords(ref)})`,
    );
    assert.ok(new Set(ops.map((f) => f.g)).size === 1, "one group, sent on reconnect");
    await shots.take(dm, "DG2B-2-hidden");
    for (const ms of answers) assert.ok(ms <= limitMs, `a task after the scene opened took ${ms} ms at 4x, over ${limitMs} ms here: ${JSON.stringify(answers)}`);
  });

  test("DG2B-3. no page logged an error", () => {
    assert.deepEqual(consoles.dm.errors, []);
  });
});
