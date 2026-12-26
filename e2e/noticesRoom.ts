import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { theme } from "../client/lib/theme.ts";
import { ConsoleWatch, multiSelect, openPage, openSceneGroup, OpSocket, pagePoint, pickTool, pressOption, Shots, showCells, sleep, SocketWatch, startServer, movePlayersLine, waitFor, type Server } from "./harness.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { addSound } from "./soundRoom.ts";

/**
 * The room the notices that last have on small phones, beside every bar
 * (client/pages/noticesFit.ts). On a phone held sideways one of them took
 * all of the map, and a tool's options lay over its buttons, so nobody
 * could put it away.
 *
 * Dana, the DM, and Pat, a player, go through each notice at each size,
 * with Select, with Draw and with Ping. A notice that shows stands between
 * the bars, clear of the tool's options, its buttons whole and on top, and
 * leaves half the map or takes one line. One that waits can't be pressed
 * and keeps its words, and only waits where it has to. "You are offline"
 * and "Thorn is dying" stand in one line where half the map would not be
 * left, while the others wait. One opened with More stays, and Less brings
 * the others back. With Ping out, a press on the map beside it pings the
 * other page.
 *
 * - nr-1: Dana's: players see only black, which is away with any tool and
 *   back after Select, the starting view, who has no token, and the lost
 *   connection over it.
 * - nr-2: Dana's again: a part that did not load, and an update that waits.
 * - nr-3: Pat's: the next step, a map that is black, another floor, Sound's
 *   ask, a dying character, beside an area's reading too, the lost
 *   connection over it, and OK by keyboard with a second one dying.
 * - nr-4: no page logged an error.
 *
 * fe-notices-room.e2e.ts and fe-notices-room-130.e2e.ts share the sizes
 * between them, each on E2E_PORT plus ninety-seven, one after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 97;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-notices-room-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

export type Size = { width: number; height: number; scale: number };
const nameOf = (s: Size) => `${s.width}x${s.height}-${Math.round(s.scale * 100)}`;
/** Longer than a map is black before anybody is told. */
const BLACK_WAIT = 4_500;
const BOUNDS = { w: 24, h: 16 };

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
const run = { roomId: "", roomName: `E2E notices room ${new Date().toISOString().slice(0, 19)}`, road: "", vault: uuidv7(), upper: uuidv7(), thorn: uuidv7(), dmId: "", patId: "", song: "", goblin: { x: 12, y: 13 } };

function actor(max: number) {
  return { hp: { cur: max, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

type Rect = { l: number; t: number; r: number; b: number };
type Drawn = { bars: { top: number; toolbar: number; options: number; row: number; hint: Rect | null }; notices: { words: string; box: Rect; waits: boolean; cut: boolean; buttons: { name: string; rect: Rect; over: string | null; seen: boolean }[] }[]; free: { x: number; y: number } | null };

/**
 * The bars and the notices as drawn, in screen px: the foot of the bars
 * above the map, the toolbar's top, the top of what the tool's options need
 * (their row, and their line where it holds a reading), the row's own top,
 * a plain hint's box,
 * and a spot of the map that nothing covers, the farthest from a notice.
 */
async function drawn(page: Page): Promise<Drawn> {
  const read = () =>
    page.evaluate(`(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
      const seen = (el) => { const s = getComputedStyle(el); return s.visibility !== "hidden" && el.getClientRects().length > 0; };
      const header = document.querySelector("header[data-rvtt-topbar]");
      const nav = document.querySelector('nav[aria-label="Tools"]');
      const stack = document.querySelector("[data-rvtt-lasting]");
      if (!header || !nav || !stack) return null;
      const row = [...document.querySelectorAll('[data-rvtt-arrangement="stacked"], [data-rvtt-arrangement="floating"]')].find((el) => el.getBoundingClientRect().height > 0);
      const line = document.querySelector('[data-options-line="shown"]');
      const reading = line && line.hasAttribute("data-options-reading") && seen(line);
      const notices = [...stack.children].flatMap((el) => (el.hasAttribute("data-rvtt-life-notices") ? [...el.children] : [el])).filter((el) => el.getBoundingClientRect().height > 0).map((el) => ({
        words: (el.textContent ?? "").replace(/\\s+/g, " ").trim(),
        box: rect(el),
        waits: el.hasAttribute("data-rvtt-notice-waits"),
        cut: [...el.querySelectorAll("*")].some((c) => getComputedStyle(c).webkitLineClamp !== "none" && c.scrollHeight > c.clientHeight + 1),
        // Where the words are whole without it, More is not drawn at all (components/Notice.tsx moreIfCut).
        buttons: [...el.querySelectorAll("button")].filter((b) => b.getClientRects().length > 0).map((b) => {
          const r = rect(b);
          // Its middle and its edges' middles, clear of the round corners.
          const [x, y] = [(r.l + r.r) / 2, (r.t + r.b) / 2];
          const at = [[x, y], [r.l + 2, y], [r.r - 2, y], [x, r.t + 2], [x, r.b - 2]].map(([x, y]) => document.elementFromPoint(x, y)).find((el) => !b.contains(el));
          return { name: b.getAttribute("aria-label") ?? (b.textContent ?? "").trim(), rect: r, over: at === undefined ? null : (at?.outerHTML ?? "nothing").slice(0, 80), seen: seen(b) };
        }),
      }));
      const top = rect(header).b;
      const toolbar = rect(nav).t;
      const options = Math.min(row ? rect(row).t : Infinity, reading ? rect(line).t : Infinity, toolbar);
      const shown = notices.filter((n) => !n.waits);
      let free = null;
      let best = -1;
      for (let y = top + 10; y < options - 10; y += 6) for (let x = 24; x < innerWidth - 24; x += 24) {
        if (document.elementFromPoint(x, y)?.tagName !== "CANVAS") continue;
        const far = Math.min(1000, ...shown.map((n) => Math.max(n.box.l - x, x - n.box.r, n.box.t - y, y - n.box.b)));
        if (far > best) { best = far; free = { x, y }; }
      }
      return { bars: { top, toolbar, options, row: Math.min(row ? rect(row).t : Infinity, toolbar), hint: line && !reading && seen(line) ? rect(line) : null }, notices, free };
    })()`) as Promise<Drawn | null>;
  let last = "";
  return waitFor("the notices to stand still", async () => {
    const now = await read();
    const same = now !== null && JSON.stringify(now) === last;
    last = JSON.stringify(now);
    if (!same) await sleep(150);
    return same ? now : null;
  });
}

const meets = (a: Rect, b: Rect) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
const box = (r: Rect) => `${r.l.toFixed(1)},${r.t.toFixed(1)} to ${r.r.toFixed(1)},${r.b.toFixed(1)}`;

const OFFLINE = /^(You are offline|Reconnecting)/;
/** What whoever goes on with a tool has to know. */
const URGENT = /^You are offline| is dying\./;

/** Every way the notices with these words, top to bottom, miss at a size. */
function misses(at: string, size: Size, seen: Drawn, want: readonly RegExp[]): string[] {
  const off: string[] = [];
  const { top, toolbar, options, row, hint } = seen.bars;
  const line = theme.touch + 2 * theme.space(1) + 2 * theme.line.border;
  // A line of the hint is not a reading, so the map under it counts as map.
  const waitsFor = options < toolbar && options - top - line * size.scale < (options - top) / 2 - 1;
  if (seen.notices.length !== want.length) off.push(`${at}: the notices are ${JSON.stringify(seen.notices.map((n) => n.words))}`);
  // The first that must be known shows alone there, if the bars and the row leave it a line.
  const urgent = waitsFor && row - top >= (line + 16) * size.scale - 1 ? seen.notices.findIndex((n) => URGENT.test(n.words)) : -1;
  let foot = top;
  for (const [i, n] of seen.notices.entries()) {
    const name = `${at}: "${n.words.slice(0, 40)}"`;
    if (want[i] && !want[i].test(n.words)) off.push(`${name} stands where ${want[i]} should`);
    if (n.waits) {
      if (options >= toolbar && i === 0) off.push(`${name} waits with no options out`);
      else if (i === urgent) off.push(`${name} waits, and nobody is told`);
      else if (!waitsFor && foot + 8 * size.scale + (n.box.b - n.box.t) < options - 8 * size.scale - 1) off.push(`${name} waits with room for it: ${n.box.b - n.box.t} px high, ${foot} to ${options}`);
      for (const b of n.buttons) if (b.seen) off.push(`${name}: "${b.name}" takes focus while it waits`);
      continue;
    }
    if (waitsFor && i !== urgent) off.push(`${name} shows with less than half the map left under one line, ${top} to ${options}`);
    if (waitsFor && n.box.b - n.box.t > line * size.scale + 1) off.push(`${name} takes more than a line, ${n.box.b - n.box.t} px`);
    if (n.box.t < foot - 0.5) off.push(`${name} starts at ${n.box.t}, over what ends at ${foot}`);
    if (n.box.b > options + 0.5) off.push(`${name} ends at ${n.box.b}, under the ${options < toolbar ? "options" : "toolbar"} at ${options}`);
    if (n.box.l < -0.5 || n.box.r > size.width + 0.5) off.push(`${name} leaves the screen: ${box(n.box)}`);
    if (hint && meets(n.box, hint)) off.push(`${name}, ${box(n.box)}, meets the tool's hint, ${box(hint)}`);
    if (n.cut && !n.buttons.some((b) => b.name === "More" || b.name === "Less")) off.push(`${name} is cut, and nothing shows the rest`);
    for (const b of n.buttons) {
      if (b.rect.r - b.rect.l < theme.touch - 0.5 || b.rect.b - b.rect.t < theme.touch - 0.5) off.push(`${name}: "${b.name}" is ${box(b.rect)}`);
      if (b.over !== null) off.push(`${name}: "${b.name}" at ${box(b.rect)} is cut or covered by ${b.over}`);
    }
    foot = n.box.b;
  }
  return off;
}

/** The last notice that shows, opened with More and cut again: it stays, ends over the options and the toolbar with Less in reach, and Less brings back what stood there. */
async function opened(page: Page, at: string, seen: Drawn): Promise<string[]> {
  const i = seen.notices.findLastIndex((n) => !n.waits && n.buttons.some((b) => b.name === "More"));
  const middle = (d: Drawn, name: string) => {
    const r = d.notices[i]?.buttons.find((b) => b.name === name)?.rect;
    return r && { x: (r.l + r.r) / 2, y: (r.t + r.b) / 2 };
  };
  const more = middle(seen, "More");
  if (!more) return [];
  // One that has just moved, as when the connection's notice goes, takes no press for a moment.
  await pressSettled();
  await page.touchscreen.tap(more.x, more.y);
  const now = await drawn(page);
  const n = now.notices[i];
  const name = `${at}, opened: "${n?.words.slice(0, 40)}"`;
  const less = middle(now, "Less");
  if (!n || n.waits || !less) return [`${name} is gone`];
  const off: string[] = [];
  if (n.box.t < now.bars.top - 0.5 || n.box.b > now.bars.options + 0.5) off.push(`${name}, ${box(n.box)}, leaves its room, ${now.bars.top} to ${now.bars.options}`);
  const over = n.buttons.find((b) => b.name === "Less")!.over;
  if (over !== null) off.push(`${name}: Less is cut or covered by ${over}`);
  await page.touchscreen.tap(less.x, less.y);
  const again = await drawn(page);
  const boxes = (d: Drawn) => d.notices.map((x) => `${x.waits ? "waits" : box(x.box)}`);
  if (JSON.stringify(boxes(again)) !== JSON.stringify(boxes(seen))) off.push(`${name}: after Less the notices are ${boxes(again).join(" and ")}, not ${boxes(seen).join(" and ")}`);
  return off;
}

/** The pings a page's socket heard from a member, from frame `since` on. */
const pings = (watch: SocketWatch, from: string, since: number) =>
  watch.received.slice(since).filter((raw) => {
    const f = JSON.parse(raw) as { t?: string; from?: string; e?: { k?: string } };
    return f.t === "eph" && f.e?.k === "ping" && f.from === from;
  }).length;

/** The notices with Select, Draw and Ping, and a ping beside them that the other page hears. */
async function through(page: Page, size: Size, what: string, want: readonly RegExp[], options: { press?: boolean } = {}): Promise<string[]> {
  const off: string[] = [];
  for (const tool of ["Select", "Draw", "Ping"]) {
    await pickTool(page, tool);
    const at = `${nameOf(size)} ${what}, ${tool}`;
    const seen = await drawn(page);
    off.push(...misses(at, size, seen, want));
    if (tool !== "Select") await shots.take(page, `nr-${what.replace(/\W+/g, "-")}-${tool.toLowerCase()}-${nameOf(size)}`);
    if (tool !== "Ping") off.push(...(await opened(page, at, seen)));
    if (tool !== "Ping" || options.press === false) continue;
    if (!seen.free) off.push(`${at}: no spot of the map is free`);
    else {
      const [mine, other] = page === dm ? [run.dmId, patSocket] : [run.patId, dmSocket];
      const since = other.received.length;
      await page.touchscreen.tap(seen.free.x, seen.free.y);
      const heard = await waitFor("the ping", () => pings(other, mine, since) || null, 3_000).catch(() => 0);
      if (heard === 0) off.push(`${at}: a press on the map at ${seen.free.x}, ${seen.free.y} pinged nothing`);
    }
  }
  await pickTool(page, "Select");
  return off;
}

async function at(page: Page, size: Size): Promise<void> {
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), String(size.scale));
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

async function openPanel(page: Page, title: string): Promise<Locator> {
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  await sheet.waitFor();
  return sheet;
}

async function closeSheets(page: Page): Promise<void> {
  const open = page.locator("dialog[data-rvtt-sheet][open]");
  while ((await open.count()) > 0) {
    const before = await open.count();
    await open.first().getByRole("button", { name: /^Close / }).first().click();
    await waitFor("a sheet closed", async () => (await open.count()) < before || null);
  }
}

/** The connection lost on a page, `meanwhile`, and back. */
async function offline(page: Page, watch: ConsoleWatch, meanwhile: () => Promise<void>): Promise<void> {
  watch.expectSocketFailures = true;
  await page.context().setOffline(true);
  try {
    await page.locator("[data-rvtt-lasting]").getByText(/^(You are offline|Reconnecting)/).first().waitFor({ state: "attached", timeout: 45_000 });
    await meanwhile();
  } finally {
    await page.context().setOffline(false);
  }
  await page.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
  watch.expectSocketFailures = false;
}

const lasting = (page: Page) => page.locator("[data-rvtt-lasting]");
const black = (on: boolean) => ops.send({ t: "scene.update", sceneId: run.road, patch: { fogEnabled: on } });

/** Pat picks a floor to look at, from the bar's Floor button or, where the bar folded it, from Menu. */
async function pickFloor(sceneId: string): Promise<void> {
  const onBar = pat.locator('header[data-rvtt-topbar] [data-floors="button"]').first();
  if (await onBar.isVisible()) await onBar.click();
  else {
    await openPanel(pat, "Menu");
    await pat.locator('[data-floors="menu-row"]').getByRole("button").first().click();
  }
  const menu = pat.locator('[data-floors="menu"]').first();
  await menu.waitFor();
  await menu.locator(`[data-floor-row="${sceneId}"]`).click();
  await menu.waitFor({ state: "detached" });
  await closeSheets(pat);
}

/** The whole room for a file, at its sizes. */
export function noticesAt(file: string, sizes: readonly Size[]): void {
  describe(`${file}: lasting notices leave the bars and half the map free on small phones`, { concurrency: false }, () => {
    before(async () => {
      process.env.ROOM_SOUND = "1";
      server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
      browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
      const phone = { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
      dmContext = await browser.newContext(phone);
      patContext = await browser.newContext(phone);
      // Dana hears nothing play, so the machine that runs this stays quiet.
      await dmContext.addInitScript(() => localStorage.setItem("rvtt.roomSound", "off"));
      dm = await dmContext.newPage();
      pat = await patContext.newPage();
      dmConsole.attach(dm);
      patConsole.attach(pat);
      await dmSocket.attach(dmContext, dm);
      await patSocket.attach(patContext, pat);

      await dm.goto(`${server.origin}/`);
      await dm.getByLabel("Room name").fill(run.roomName);
      await dm.getByLabel("Your name").fill("Dana the DM");
      const password = await dm.getByLabel("Player password").inputValue();
      await dm.getByRole("button", { name: "Create room" }).click();
      await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
      const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec((await dm.locator("code").first().textContent()) ?? "");
      assert.ok(match, "the DM link has a room code");
      run.roomId = match[1]!.replace("-", "");
      await dm.getByLabel("I saved my DM link").check();
      await dm.getByRole("button", { name: "Continue to the room" }).click();
      await waitFor("the DM's snapshot", () => dmSocket.state);
      run.road = dmSocket.state!.meta.playerSceneId!;
      run.dmId = dmSocket.you!.memberId;

      const headers = { Origin: server.origin, "content-type": "application/json" };
      const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
      assert.ok(joined.ok(), `joining answered ${joined.status()}`);
      const { ticket } = (await joined.json()) as { ticket: string };
      const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
      assert.ok(done.ok(), `completing the join answered ${done.status()}`);
      run.patId = ((await done.json()) as { member: { id: string } }).member.id;

      const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
      ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
      await ops.send({ t: "scene.update", sceneId: run.road, patch: { name: "Road", bounds: BOUNDS, fogEnabled: false } });
      await ops.send({ t: "scene.create", scene: { id: run.vault, name: "Vault", bounds: BOUNDS } });
      await ops.send({ t: "scene.create", scene: { id: run.upper, name: "Road", bounds: BOUNDS }, floor: { beside: run.road, side: "above", besideName: "Ground floor", name: "Upper floor" } });
      await ops.send({ t: "floor.open", sceneId: run.upper, open: true });
      await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor(9) } });
      await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.road, kind: "monster", name: "Goblin", ...run.goblin, size: "medium", disposition: "hostile", visibility: "dm", actor: { inline: actor(7) } } });
      run.song = await addSound({ context: dmContext, origin: server.origin, roomId: run.roomId, ops, id: uuidv7(), name: "Tavern", use: "music", ms: 60_000 });
      await openPage(pat, `${server.origin}/r/${run.roomId}`);
      await pat.getByRole("status", { name: "Connected" }).first().waitFor();
    });

    after(async () => {
      if (process.env.E2E_DEBUG === "1") console.error("errors", dmConsole.errors, patConsole.errors);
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

    test("nr-1. Dana's notices: players see only black, the starting view, who has no token, and the lost connection", async () => {
      const off: string[] = [];
      const told = dm.locator("[data-rvtt-black-map]");
      for (const size of sizes) {
        await at(dm, size);
        await black(true);
        await told.waitFor();
        off.push(...misses(`${nameOf(size)} black`, size, await drawn(dm), [/^Players can't see any of Road/]));
        await shots.take(dm, `nr-black-select-${nameOf(size)}`);
        for (const tool of ["Ping", "Draw"]) {
          await pickTool(dm, tool);
          await told.waitFor({ state: "detached" });
        }
        // Multi-select has options too, with Select out, so the notice comes and has to share the map with them.
        await showCells(dm, BOUNDS, [run.goblin]);
        await pickTool(dm, "Select");
        const cell = await pagePoint(dm, BOUNDS, { x: run.goblin.x + 0.5, y: run.goblin.y + 0.5 });
        await dm.touchscreen.tap(cell.x, cell.y);
        const bar = dm.getByRole("dialog", { name: / actions$/ }).first();
        await multiSelect(bar);
        await told.waitFor({ state: "attached" });
        off.push(...misses(`${nameOf(size)} black, Multi-select`, size, await drawn(dm), [/^Players can't see any of Road/]));
        await shots.take(dm, `nr-black-multi-select-${nameOf(size)}`);
        // On a short screen the token's bar covers Done.
        await dm.keyboard.press("Escape");
        await bar.waitFor({ state: "hidden" });
        await pressOption(dm, "Select", "Done");
        await pickTool(dm, "Draw");
        await told.waitFor({ state: "detached" });
        const put = Date.now();
        await pickTool(dm, "Select");
        await told.waitFor();
        assert.ok(Date.now() - put > 2_500, `${nameOf(size)}: it came back ${Date.now() - put} ms after the tool was put away`);
        await black(false);
        await told.waitFor({ state: "detached" });

        // Started with a tool out, it gives Select back, or it would wait behind the tool's options.
        await pickTool(dm, "Draw");
        const scenes = await openPanel(dm, "Scenes");
        await (await openSceneGroup(scenes, "Size and view")).getByRole("button", { name: "Save current view" }).tap();
        const framing = dm.getByRole("group", { name: "Starting view" });
        await framing.getByRole("button", { name: "Save view" }).waitFor();
        await dm.locator('nav[aria-label="Tools"] [aria-pressed="true"]').filter({ hasText: "Select" }).waitFor();
        await closeSheets(dm);
        off.push(...(await through(dm, size, "starting view", [/^Frame the map/])));
        await framing.getByRole("button", { name: "Cancel" }).tap();

        await ops.send({ t: "room.setPlayerScene", sceneId: run.vault });
        const list = await openPanel(dm, "Scenes");
        if (dmSocket.you?.sceneId !== run.road) await list.getByRole("button", { name: /^Road(?! \()/ }).first().tap();
        await waitFor("Dana on the Road", () => (dmSocket.you?.sceneId === run.road ? true : null));
        if ((await list.count()) === 0) await openPanel(dm, "Scenes");
        await pressSettled();
        await (await movePlayersLine(dm, "Road")).tap();
        const anyway = dm.getByRole("button", { name: "Move anyway", exact: true });
        await anyway.waitFor();
        // What has just come takes no press for a moment.
        await pressSettled();
        await anyway.tap();
        await dm.locator("[data-rvtt-arrival]").first().waitFor({ state: "attached" });
        await closeSheets(dm);
        const missing = /^Players are on Road\. Thorn has no token here\./;
        off.push(...(await through(dm, size, "arrival", [missing])));
        await offline(dm, dmConsole, async () => {
          off.push(...(await through(dm, size, "connection and arrival", [OFFLINE, missing], { press: false })));
        });
        await dm.locator("[data-rvtt-arrival]").getByRole("button", { name: "Not now", exact: true }).tap();
      }
      assert.deepEqual(off, []);
    });

    test("nr-2. Dana's notices of a part that did not load and of an update that waits", async () => {
      const off: string[] = [];
      const page = await dmContext.newPage();
      const update = { on: false, ws: null as WebSocketRoute | null };
      await page.routeWebSocket((url) => url.pathname === "/ws", (ws) => {
        update.ws = ws;
        const up = ws.connectToServer();
        ws.onMessage((m) => up.send(m));
        up.onMessage((m) => ws.send(update.on && String(m).startsWith('{"t":"build"') ? JSON.stringify({ t: "build", opVersion: 1_000_000 }) : m));
      });
      // The page then asks for the file's headers, to tell a dropped load from being offline or an update.
      await page.route(/\/DmDesk-[^/]*\.js$/, (route) => (route.request().method() === "HEAD" ? route.continue() : route.abort()));
      await page.goto(`${server.origin}/`);
      try {
        for (const size of sizes) {
          update.on = false;
          await at(page, size);
          const failed = /didn't load\. Reload to try again\./;
          await lasting(page).getByText(failed).first().waitFor({ state: "attached" });
          off.push(...(await through(page, size, "part that did not load", [failed], { press: false })));
          const chat = await openPanel(page, "Chat");
          await chat.getByRole("textbox", { name: "Message", exact: true }).fill("The owl sees you");
          await closeSheets(page);
          update.on = true;
          await update.ws!.close({ code: 1012 });
          const waits = /^RaccoonVTT was updated\. This page reloads once/;
          await lasting(page).getByText(waits).first().waitFor({ state: "attached" });
          off.push(...(await through(page, size, "part and update", [failed, waits], { press: false })));
        }
      } finally {
        await page.close();
      }
      assert.deepEqual(off, []);
    });

    test("nr-3. Pat's notices: the next step, a black map, another floor, Sound's ask, a dying character and the lost connection", async () => {
      const off: string[] = [];
      for (const size of sizes) {
        await pat.evaluate(() => localStorage.removeItem("rvtt.roomSound"));
        await at(pat, size);
        const next = pat.locator("[data-rvtt-next-step]");
        await next.waitFor();
        off.push(...(await through(pat, size, "next step", [/Thorn is not on the map yet\./])));

        const token = uuidv7();
        await ops.send({ t: "token.create", token: { id: token, sceneId: run.road, kind: "pc", name: "Thorn", x: 20, y: 12, size: "medium", disposition: "ally", visibility: "all", actor: { ref: run.thorn } } });
        await next.waitFor({ state: "detached" });
        await black(true);
        await sleep(BLACK_WAIT);
        off.push(...(await through(pat, size, "black", [/^You can't see any of this map yet\./], { press: false })));
        await black(false);
        await next.waitFor({ state: "detached" });

        await ops.send({ t: "music.play", run: uuidv7(), soundId: run.song, order: [run.song], repeat: "all", fade: 0 });
        const ask = /^The DM is playing sound for the room\./;
        await lasting(pat).getByText(ask).first().waitFor({ state: "attached" });
        off.push(...(await through(pat, size, "sound", [ask])));
        await lasting(pat).getByRole("button", { name: "Stay muted", exact: true }).tap();
        await lasting(pat).getByText(ask).first().waitFor({ state: "detached" });
        await ops.send({ t: "sound.stopAll" });

        // A reading in the tool's line, with the fall as Pat sizes up an area.
        await pickTool(pat, "Area");
        const spot = (await drawn(pat)).free;
        assert.ok(spot, `${nameOf(size)}: no spot of the map is free`);
        await pat.touchscreen.tap(spot.x, spot.y);
        const reading = pat.locator("[data-options-line][data-options-reading]");
        await reading.waitFor();
        const alone = await drawn(pat);
        await ops.send({ t: "actor.hp", target: { characterId: run.thorn }, change: { kind: "damage", amount: 9 } });
        const dying = /Thorn is dying\./;
        const life = pat.locator("[data-rvtt-life-notice]");
        await life.waitFor();
        const beside = await drawn(pat);
        const told = beside.notices.find((n) => dying.test(n.words));
        const where = `${nameOf(size)} dying, Area's reading`;
        if (!told || told.waits) off.push(`${where}: nobody is told`);
        else {
          if (told.box.b > beside.bars.options + 0.5) off.push(`${where}: it ends at ${told.box.b}, under the options at ${beside.bars.options}`);
          for (const b of told.buttons) if (b.over !== null) off.push(`${where}: "${b.name}" is cut or covered by ${b.over}`);
          // Over the reading only where a line does not fit above it.
          const line = told.box.b - told.box.t;
          if (beside.bars.options > alone.bars.options + 0.5 && alone.bars.options - alone.bars.top >= line + 16 * size.scale + 1) off.push(`${where}: it took the reading's place, with ${alone.bars.options - alone.bars.top} px over it`);
        }
        await shots.take(pat, `nr-dying-area-reading-${nameOf(size)}`);
        await pickTool(pat, "Select");
        await reading.waitFor({ state: "detached" });
        off.push(...(await through(pat, size, "dying", [dying])));
        await offline(pat, patConsole, async () => {
          off.push(...(await through(pat, size, "connection and dying", [OFFLINE, dying], { press: false })));
        });

        // A second one down, whose notice waits where the map is short, and OK on the first by keyboard.
        const moss = uuidv7();
        await ops.send({ t: "character.create", character: { id: moss, name: "Moss", size: "medium", ownerIds: [run.patId], actor: actor(9) } });
        await ops.send({ t: "actor.hp", target: { characterId: moss }, change: { kind: "damage", amount: 9 } });
        await pickTool(pat, "Draw");
        await waitFor("two notices", async () => (await life.count()) === 2 || null);
        const both = await drawn(pat);
        off.push(...misses(`${nameOf(size)} two dying, Draw`, size, both, [/ is dying\./, / is dying\./]));
        await pressSettled();
        await life.first().getByRole("button", { name: /^OK/ }).focus();
        await pat.keyboard.press("Enter");
        await waitFor("one notice", async () => (await life.count()) === 1 || null);
        const on = await pat.evaluate<string>(`(() => { const el = document.activeElement; return el.closest("[data-rvtt-life-notice]") ? "OK" : el.matches("[data-focus-page]") ? "the map" : el.tagName; })()`);
        const goes = both.notices[1]?.waits ? "the map" : "OK";
        if (on !== goes) off.push(`${nameOf(size)} two dying: after OK the focus is on ${on}, not ${goes}`);
        await pickTool(pat, "Select");
        await ops.send({ t: "character.delete", characterId: moss });
        await ops.send({ t: "actor.hp", target: { characterId: run.thorn }, change: { kind: "heal", amount: 9 } });
        await life.waitFor({ state: "detached" });

        await pickFloor(run.upper);
        await pat.locator('[data-floors="notice"]').waitFor();
        off.push(...(await through(pat, size, "floor", [/^Viewing Upper floor/], { press: false })));
        await pat.locator('[data-floors="notice"]').getByRole("button", { name: /^Back to / }).tap();
        await ops.send({ t: "token.delete", tokenId: token });
      }
      assert.deepEqual(off, []);
    });

    test("nr-4. no page logged an error", () => {
      assert.deepEqual([dmConsole.errors, patConsole.errors], [[], []]);
    });
  });
}
