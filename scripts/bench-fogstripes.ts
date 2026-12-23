/**
 * The bench of the stripes over the DM's hidden ground
 * (client/canvas/FogStripes.tsx): what they add to a frame on a phone. It
 * follows bench-weather.ts: the real server on the production build, a
 * page of 390 by 844 at 3x, and Chrome with its CPU slowed 4 times.
 *
 * One room, one scene of the largest size, 200 by 200 squares, all hidden
 * but one small room, with 40 creatures around it. A finger pans the map
 * and drags a creature in Top-down, and pans in Isometric, each with the
 * stripes and with their node hidden through the page's Konva, in turns
 * (with, without, without, with), so a busy spell on the machine falls on
 * both alike.
 *
 * Chrome's cap of 60 frames a second is off, since it hides any cost under
 * 16.7 ms, and the run first proves that on an empty page. Only frames in
 * which the board drew count: without the cap the page also runs hundreds
 * of empty ones between two moves of the finger.
 *
 * Gate: with the CPU slowed, each gesture's median and 95th percentile
 * frame at most 2 ms over the same without stripes. It exits 1 when one
 * fails. A slowed CPU does not slow the GPU, so the same rows with the CPU
 * at full speed print beside them, as information.
 *
 * It needs `pnpm build` first and a Postgres in DATABASE_URL. It makes its
 * room and deletes it at the end. Run it alone, since other work on the
 * machine skews every number, and see the load it prints:
 *
 *   DATABASE_URL=postgres://... BENCH_PORT=7593 node scripts/bench-fogstripes.ts --out fogstripes.json
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium, type CDPSession, type Page } from "playwright-core";
import { OpSocket, sleep, SocketWatch, startServer, Touches, waitFor } from "../e2e/harness.ts";
import { uuidv7 } from "../shared/ids.ts";
import { p95 } from "./bench-weather.ts";

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const CPU_SLOWDOWN = 4;
const BOUNDS = { w: 200, h: 200 };
const HOOK_FLAG = "globalThis.__rvttIsoTest = true;";
/** With, without, without, with: each half of a round has one of both. */
const TURNS = [true, false, false, true] as const;

/** What the stripes may add to a frame. */
export const FRAME_BUDGET_MS = 2;
/** An empty page's median frame at most, with the cap off. A capped one is 16.7 ms, or 8.3 on a 120 Hz screen. */
export const UNCAPPED_MS = 4;
/** Fewer frames than this say nothing of a 95th percentile. */
export const LEAST_FRAMES = 100;

export type Gesture = "Top-down pan" | "Top-down drag" | "Isometric pan";
/** One gesture's frames in ms, a list a turn. */
export type Row = { gesture: Gesture; slowed: boolean; withStripes: readonly (readonly number[])[]; without: readonly (readonly number[])[] };

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** What the stripes add to a row's median and 95th percentile frame, in ms. */
export function added(row: Row): { median: number; p95: number } {
  const [on, off] = [row.withStripes.flat(), row.without.flat()];
  return { median: median(on) - median(off), p95: p95(on) - p95(off) };
}

/** The gate's failures over a run's rows, in words. */
export function gateFailures(rows: readonly Row[]): string[] {
  const out: string[] = [];
  for (const row of rows.filter((r) => r.slowed)) {
    const least = Math.min(row.withStripes.flat().length, row.without.flat().length);
    if (least < LEAST_FRAMES) out.push(`${row.gesture}: only ${least} frames drawn`);
    const over = added(row);
    for (const measure of ["median", "p95"] as const) if (over[measure] > FRAME_BUDGET_MS) out.push(`${row.gesture}: ${measure} ${over[measure].toFixed(2)} ms over none`);
  }
  return out;
}

type KonvaNode = { attrs: Record<string, unknown>; visible(on?: boolean): boolean; name(): string; getAbsolutePosition(): { x: number; y: number }; on(event: string, fn: () => void): void; off(event: string): void };
type KonvaStage = { visible(): boolean; width(): number; draw(): void; getLayers(): KonvaNode[]; find(f: (n: KonvaNode) => boolean): KonvaNode[]; container(): { getBoundingClientRect(): { left: number; top: number } } };
type Dot = { style: { cssText: string; transform: string }; textContent: string; remove(): void };
type BenchPage = { Konva: { stages: KonvaStage[] }; document: { body: { appendChild(el: Dot): Dot }; createElement(tag: string): Dot }; requestAnimationFrame(cb: () => void): number; __drew: boolean; __gaps: number[]; __recording: boolean };

/** Shows or hides the stripes on every stage, and says how many nodes there were. */
function showStripes(page: Page, on: boolean): Promise<number> {
  return page.evaluate((show) => {
    let found = 0;
    for (const stage of (globalThis as unknown as BenchPage).Konva.stages) {
      for (const node of stage.find((n) => n.attrs.stripesVersion !== undefined)) {
        node.visible(show);
        found++;
      }
      if (stage.width() > 0) stage.draw();
    }
    return found;
  }, on);
}

/**
 * Records how long each frame in which any layer drew took, until the
 * returned call stops it and gives them. A dot moves on every frame:
 * Chrome falls back to 60 a second for a frame that changes nothing, cap
 * or no cap, and the wait for that one would count to the frame before it.
 */
async function recordDrawn(page: Page): Promise<() => Promise<number[]>> {
  await page.evaluate(() => {
    const g = globalThis as unknown as BenchPage;
    g.__gaps = [];
    g.__drew = false;
    g.__recording = true;
    for (const stage of g.Konva.stages) for (const layer of stage.getLayers()) layer.on("draw.bench", () => (g.__drew = true));
    const dot = g.document.body.appendChild(g.document.createElement("div"));
    dot.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;background:#fff;pointer-events:none;will-change:transform";
    let last = performance.now();
    let n = 0;
    const step = () => {
      const now = performance.now();
      if (g.__drew) g.__gaps.push(now - last);
      g.__drew = false;
      last = now;
      dot.style.transform = `translateX(${++n % 2}px)`;
      if (g.__recording) g.requestAnimationFrame(step);
      else dot.remove();
    };
    g.requestAnimationFrame(step);
  });
  return () =>
    page.evaluate(() => {
      const g = globalThis as unknown as BenchPage;
      g.__recording = false;
      for (const stage of g.Konva.stages) for (const layer of stage.getLayers()) layer.off("draw.bench");
      return g.__gaps;
    });
}

/** The median frame of a page with nothing on it but a moving dot. */
function emptyFrame(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const g = globalThis as unknown as BenchPage;
        const dot = g.document.body.appendChild(g.document.createElement("div"));
        dot.textContent = ".";
        const gaps: number[] = [];
        let last = performance.now();
        const step = () => {
          const now = performance.now();
          gaps.push(now - last);
          last = now;
          dot.style.transform = `translateX(${gaps.length}px)`;
          if (gaps.length < 200) g.requestAnimationFrame(step);
          else resolve(gaps.sort((a, b) => a - b)[100]!);
        };
        g.requestAnimationFrame(step);
      }),
  );
}

/** Where the creature nearest the middle of the screen stands on the page. */
function tokenAt(page: Page): Promise<{ x: number; y: number } | null> {
  return page.evaluate(() => {
    const near = (p: { x: number; y: number }) => Math.hypot(p.x - 195, p.y - 422);
    let best: { x: number; y: number } | null = null;
    for (const stage of (globalThis as unknown as BenchPage).Konva.stages) {
      if (!stage.visible() || stage.width() === 0) continue;
      const box = stage.container().getBoundingClientRect();
      for (const node of stage.find((n) => n.name() === "token")) {
        const at = node.getAbsolutePosition();
        const p = { x: box.left + at.x, y: box.top + at.y };
        if (!best || near(p) < near(best)) best = p;
      }
    }
    return best;
  });
}

/** One finger panning the map down and right, then back, each move sent as soon as the page has taken the last. */
async function pan(page: Page, cdp: CDPSession): Promise<void> {
  const touches = new Touches(cdp);
  const from = { x: 120, y: 300 };
  const to = { x: 280, y: 520 };
  for (const [a, b] of [[from, to], [to, from]] as const) {
    await touches.start([a], 120);
    for (let i = 1; i <= 40; i++) await touches.move([{ x: a.x + ((b.x - a.x) * i) / 40, y: a.y + ((b.y - a.y) * i) / 40 }], 8);
    // Held before it lifts, so no fling carries the map away between turns.
    await touches.move([b], 150);
    await touches.end([], 16);
  }
}

/** A finger dragging a creature away and back to its own square. */
async function drag(page: Page, cdp: CDPSession): Promise<void> {
  const from = await tokenAt(page);
  if (!from) throw new Error("No creature on screen to drag");
  const touches = new Touches(cdp);
  await touches.start([from]);
  for (let i = 1; i <= 40; i++) await touches.move([{ x: from.x + i * 2, y: from.y + i }], 8);
  const away = await tokenAt(page);
  if (away && Math.hypot(away.x - from.x, away.y - from.y) < 1) throw new Error("The finger did not take the creature along");
  for (let i = 39; i >= 0; i--) await touches.move([{ x: from.x + i * 2, y: from.y + i }], 8);
  await touches.end([], 16);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { out: { type: "string" }, rounds: { type: "string" }, only: { type: "string" } } });
  // `--only "Isometric pan"` measures that gesture alone.
  const wanted = (gesture: Gesture) => !values.only || values.only === gesture;
  const rounds = Number(values.rounds ?? 4);
  const port = Number(process.env.BENCH_PORT ?? 7593);
  const databaseUrl = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
  const work = mkdtempSync(path.join(tmpdir(), "raccoon-bench-fogstripes-"));
  const server = await startServer({ port, assetDir: path.join(work, "assets"), databaseUrl });
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-frame-rate-limit", "--disable-gpu-vsync"] });
  const rows: Row[] = [];
  let roomId = "";
  let roomName = "";
  let ops: OpSocket | null = null;
  const context = await browser.newContext(PHONE);
  try {
    await context.addInitScript(HOOK_FLAG);
    const page = await context.newPage();
    const empty = await emptyFrame(page);
    console.log(`empty page: ${empty.toFixed(2)} ms a frame, load ${loadavg()[0]!.toFixed(1)}`);
    if (empty > UNCAPPED_MS) throw new Error(`Chrome still caps its frames: an empty page takes ${empty.toFixed(1)} ms a frame`);
    const watch = new SocketWatch("bench");
    await watch.attach(context, page);
    roomName = `Bench fog stripes ${new Date().toISOString().slice(0, 19)}`;
    await page.goto(`${server.origin}/`);
    await page.getByLabel("Room name").fill(roomName);
    await page.getByLabel("Your name").fill("Bench DM");
    await page.getByRole("button", { name: "Create room" }).click();
    await page.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await page.locator("code").first().textContent()) ?? "";
    roomId = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link)![1]!.replace("-", "");
    await page.getByLabel("I saved my DM link").check();
    await page.getByRole("button", { name: "Continue to the room" }).click();
    await page.locator(".konvajs-content").first().waitFor({ state: "attached" });
    const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId, cookie });
    const sceneId = await waitFor("the scene", () => watch.state?.meta.playerSceneId ?? null);
    await ops.send({ t: "scene.update", sceneId, patch: { bounds: BOUNDS, fogEnabled: true, defaultView: { x: 100, y: 100, zoom: 23 } } });
    await ops.send({ t: "fog.reset", sceneId, to: "hidden" });
    await ops.send({ t: "fog.live", sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 98, y: 98, w: 4, h: 4 } }] });
    const actor = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    for (let i = 0; i < 40; i++) {
      await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind: "monster", name: `Goblin ${i + 1}`, size: "medium", x: 93 + (i % 8) * 2, y: 90 + Math.floor(i / 8) * 5, disposition: "hostile", visibility: "all", actor: { inline: actor } } });
    }
    await page.reload();
    await page.locator(".konvajs-content").first().waitFor({ state: "attached" });
    await waitFor("the test hook", () => page.evaluate(() => ("__rvttIsoHook" in globalThis ? true : null)));
    await sleep(1500);
    const cdp = await context.newCDPSession(page);

    /** One gesture in turns with and without stripes, at one CPU speed. */
    const measure = async (gesture: Gesture, slowed: boolean, act: (page: Page, cdp: CDPSession) => Promise<void>) => {
      if (!wanted(gesture)) return;
      const frames = { withStripes: [] as number[][], without: [] as number[][] };
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowed ? CPU_SLOWDOWN : 1 });
      try {
        // Once unmeasured, so what the first gesture loads and compiles falls on neither.
        await act(page, cdp);
        for (let r = 0; r < rounds; r++) {
          for (const on of TURNS) {
            if ((await showStripes(page, on)) === 0) throw new Error("No stripes on the board to compare with");
            await sleep(200);
            const stop = await recordDrawn(page);
            await act(page, cdp);
            (on ? frames.withStripes : frames.without).push(await stop());
          }
        }
      } finally {
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        await showStripes(page, true);
      }
      const row: Row = { gesture, slowed, ...frames };
      rows.push(row);
      const say = (turns: readonly (readonly number[])[]) => `${median(turns.flat()).toFixed(2)} / ${p95(turns.flat()).toFixed(2)} (${turns.flat().length})`;
      const over = added(row);
      console.log(`${gesture.padEnd(14)} ${slowed ? `CPU / ${CPU_SLOWDOWN}` : "full CPU"}  with ${say(frames.withStripes)}  without ${say(frames.without)}  adds ${over.median.toFixed(2)} / ${over.p95.toFixed(2)} ms  load ${loadavg()[0]!.toFixed(1)}`);
      // A busy spell on the machine shows as turns next to each other that stand out on both sides.
      const each = (turns: readonly (readonly number[])[]) => turns.map((t) => p95(t).toFixed(1)).join(" ");
      console.log(`${" ".repeat(15)}each turn's 95th percentile  with ${each(frames.withStripes)}  without ${each(frames.without)}`);
    };

    const pick = async (view: "topDown" | "isometric") => {
      await page.evaluate((v) => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick(v), view);
      await sleep(1500);
      // Hiding the node must change the picture, or the two turns measure the same board.
      const shot = () => page.screenshot();
      await showStripes(page, false);
      const bare = await shot();
      await showStripes(page, true);
      if (bare.equals(await shot())) throw new Error(`Hiding the stripes changed nothing on screen in ${view}`);
    };
    console.log("median / 95th percentile frame in ms (frames)");
    await pick("topDown");
    for (const slowed of [true, false]) {
      await measure("Top-down pan", slowed, pan);
      await measure("Top-down drag", slowed, drag);
    }
    await pick("isometric");
    for (const slowed of [true, false]) await measure("Isometric pan", slowed, pan);
  } finally {
    ops?.close();
    if (roomId) await context.request.delete(`${server.origin}/api/rooms/${roomId}`, { headers: { Origin: server.origin }, data: { name: roomName } }).catch(() => undefined);
    await context.close();
    await browser.close();
    await server.stop();
    rmSync(work, { recursive: true, force: true });
  }
  if (values.out) writeFileSync(values.out, `${JSON.stringify(rows, null, 2)}\n`);
  const failures = gateFailures(rows);
  for (const f of failures) console.error(`over budget: ${f}`);
  if (failures.length > 0) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
