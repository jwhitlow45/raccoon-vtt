import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { LogEvent } from "#shared/model.ts";
import { ConsoleWatch, diceFoldsOpen, OpSocket, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";

/**
 * The room, the browsers and the readings that dice.e2e.ts and
 * dice-header.e2e.ts share. Each file starts its own server and makes its
 * own room, so either runs alone and the CI shards (scripts/e2e-shard.ts)
 * can run them side by side. One file held both before, at about eight
 * minutes on a laptop.
 *
 * The server, the browsers and the op socket are live bindings: a file
 * reads them once its `before` has run openBrowsers, and the op socket once
 * makeThorn has.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 20;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-dice-"));
const assetDir = path.join(work, "assets");
export const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

/** WebGL drawn in software, so the dice throw on a CI runner, which has no GPU. */
export const WEBGL_ARGS = ["--enable-unsafe-swiftshader", "--use-angle=swiftshader-webgl"];

export let server: Server;
export let browser: Browser;
export let dmContext: BrowserContext;
export let playerContext: BrowserContext;
export let dm: Page;
export let player: Page;
export const dmSocket = new SocketWatch("dm");
export const playerSocket = new SocketWatch("player");
export const dmConsole = new ConsoleWatch("dm");
export const playerConsole = new ConsoleWatch("player");

export const PHONE = { width: 375, height: 667 };

export const run = { roomId: "", roomName: `E2E dice ${new Date().toISOString().slice(0, 19)}`, password: "", patId: "", dmId: "", thornId: uuidv7() };
export let ops: OpSocket | undefined;

export const THORN_ACTOR = { hp: { cur: 44, max: 44, temp: 0 }, life: "alive", ac: 18, speeds: { walk: 30 }, initBonus: 0, passivePerception: 13, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };

/** Level 5, so +3 proficiency: Longsword +6 to hit, and a spell save DC of 14 from Charisma 16. */
export const THORN_STATS = {
  abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 },
  saves: ["wis", "cha"],
  skills: {},
  spellAbility: "cha",
  adjust: {},
  defenses: {},
  rolls: [
    {
      id: "r-longsword",
      name: "Longsword",
      kind: "weapon",
      ability: "str",
      attack: { prof: true, bonus: 0 },
      dice: [
        { formula: "1d8", type: "slashing", mod: true },
        { formula: "2d8", type: "radiant", optional: true, name: "Divine Smite" },
      ],
    },
    { id: "r-flame", name: "Sacred Flame", kind: "spell", ability: "spell", level: 0, save: { ability: "dex" }, dice: [{ formula: "1d8", type: "radiant", grows: true }] },
    { id: "r-hold", name: "Hold Person", kind: "spell", ability: "spell", level: 2, save: { ability: "wis" }, dice: [] },
  ],
};

export type DiceLine = Extract<LogEvent, { type: "dice" }>;

const toldLines = new WeakMap<SocketWatch, Map<string, DiceLine>>();

/**
 * The dice lines a page was told of, oldest first. It remembers those a full
 * log has dropped since (shared/logRings.ts MAX_LOG), which this long a run
 * reaches, so one line more is always one more here.
 */
export function diceLines(watch: SocketWatch): { id: string; data: DiceLine }[] {
  const told = toldLines.get(watch) ?? new Map<string, DiceLine>();
  toldLines.set(watch, told);
  for (const e of watch.state?.log ?? []) if (e.data?.type === "dice") told.set(e.id, e.data);
  return [...told].map(([id, data]) => ({ id, data }));
}

/** Opens the Dice panel on a phone: the Panels button, then Dice, tapped, or clicked on a computer's page made narrow. */
export async function openDicePhone(page: Page, how: "tap" | "click" = "tap"): Promise<void> {
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
  if (await sheet.isVisible()) return;
  const press = (target: Locator) => (how === "tap" ? target.tap() : target.click());
  await press(page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }));
  await press(page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Dice/ }));
  await sheet.waitFor();
}

export function field(page: Page | Locator) {
  return page.getByLabel("Dice formula", { exact: true });
}

/** Types a roll and sends it with Enter, then waits for this page's newest dice line to be a new one. */
export async function rollWithEnter(page: Page, watch: SocketWatch, text: string): Promise<DiceLine> {
  const before = diceLines(watch).length;
  await field(page).fill(text);
  await field(page).press("Enter");
  const line = await waitFor(`the line of ${text}`, () => {
    const lines = diceLines(watch);
    return lines.length > before ? lines.at(-1)!.data : null;
  });
  return line;
}

/** Runs code in the page and hands back what it returns. */
export function js<T>(page: Page, body: string): Promise<T> {
  return page.evaluate(`(() => { ${body} })()`) as Promise<T>;
}

/**
 * Whether this browser can draw the dice, with the stage's own demand of a
 * context that is not a slow fallback. A step that needs the dice fails
 * without them when CI is set, as CI launches with WEBGL_ARGS, and skips
 * on a machine that cannot.
 */
export async function needsWebGL(page: Page, t: TestContext): Promise<boolean> {
  const ok = await js<boolean>(page, `return document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true }) !== null;`);
  if (ok) return true;
  assert.ok(!process.env.CI, "no WebGL2 on the CI runner, so the dice cannot be tested");
  t.skip("this browser has no WebGL2 to draw the dice");
  return false;
}

/** What `watchThrow` saw, in the page's milliseconds. */
export type Watched = { canvasAt: number | null; totalAtCanvas: boolean | null; totalAt: number | null; downAt: number | null; newRowAt: number | null };

/**
 * Watches the page from now on, at every change to its DOM: when the
 * stage's canvas first shows and whether the header line held a total
 * then, when the header line shows a total again after the tap cleared it,
 * when the last pointer went down, and when a Recent rolls row first
 * appears that was not there before.
 */
export function watchThrow(page: Page): Promise<void> {
  return js(
    page,
    `
    const rows = () => [...document.querySelectorAll("[data-roll-row]")].map((r) => r.getAttribute("data-roll-row"));
    const known = new Set(rows());
    const w = { canvasAt: null, totalAtCanvas: null, totalAt: null, downAt: null, newRowAt: null, cleared: false };
    globalThis.__raWatch?.stop();
    const total = () => document.querySelector('[data-dice-last] [data-dice-open]') !== null;
    const look = () => {
      const now = performance.now();
      const t = total();
      if (!t) w.cleared = true;
      if (w.canvasAt === null && [...document.querySelectorAll("[data-dice-stage]")].some((c) => c.style.display === "block")) {
        w.canvasAt = now;
        w.totalAtCanvas = t;
      }
      if (w.cleared && t && w.totalAt === null) w.totalAt = now;
      if (w.newRowAt === null && rows().some((r) => !known.has(r))) w.newRowAt = now;
    };
    const observer = new MutationObserver(look);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const down = () => { w.downAt = performance.now(); };
    document.addEventListener("pointerdown", down, true);
    globalThis.__raWatch = { w, stop: () => { observer.disconnect(); document.removeEventListener("pointerdown", down, true); } };
    `,
  );
}

export function watched(page: Page): Promise<Watched> {
  return js<Watched>(page, `return globalThis.__raWatch.w;`);
}

/** Waits until `watchThrow` has seen what `ready` asks for, and hands back all it saw. */
export function seen(page: Page, what: string, ready: (w: Watched) => boolean): Promise<Watched> {
  return waitFor(what, async () => {
    const w = await watched(page);
    return ready(w) ? w : null;
  });
}

/** The stage's canvas as its test hook reads it: whether it shows, its frames drawn, the faces it landed on, and its sizes. */
export type StageHook = { shown: boolean; frames: string | null; landed: string | null; width: number; cssWidth: number; zoom: number; ratio: number };

export function stageHook(page: Page): Promise<StageHook | null> {
  return js<StageHook | null>(
    page,
    `
    const c = document.querySelector("[data-dice-stage]");
    if (!c) return null;
    return { shown: c.style.display === "block", frames: c.dataset.frames ?? null, landed: c.dataset.landed ?? null, width: c.width, cssWidth: parseFloat(c.style.width) || 0, zoom: c.currentCSSZoom ?? 1, ratio: Math.min(devicePixelRatio || 1, 2) };
    `,
  );
}

/**
 * The face the stage's die landed on, once it has drawn its landing frame.
 * The result shows on a 1 s timer and the stage reads its landing on the
 * first animation frame past 1 s, which a slow frame can bring well after
 * the total (TRH1-FLAKE), so a read at the total can find nothing yet.
 */
export function landedFace(page: Page): Promise<string> {
  return waitFor("the die's landing frame", async () => (await stageHook(page))?.landed ?? null, 3_000);
}

/**
 * Waits out a throw: its total in the header line, and the dice and their
 * scrim gone, so the header line is measured or pictured as it stays.
 */
export async function settled(page: Page): Promise<void> {
  await waitFor("the throw to end", () =>
    js<boolean>(
      page,
      `
      const lines = [...document.querySelectorAll("[data-dice-last]")];
      const landed = lines.every((l) => l.querySelector("[data-dice-open]") !== null);
      const gone = [...document.querySelectorAll("[data-dice-tray]")].every((t) => t.childElementCount === 1) && [...document.querySelectorAll("[data-dice-stage]")].every((c) => c.style.display !== "block");
      return (landed && gone) || null;
      `,
    ),
  );
}

/**
 * Waits for the dice on a room just opened. Their chunk loads in the
 * background and warms up in a quiet moment, and a roll before then shows
 * its total at once, so this rolls a d20 until one throws.
 */
export async function diceReady(page: Page, socket: SocketWatch): Promise<void> {
  await waitFor(
    "the dice ready",
    async () => {
      await watchThrow(page);
      await rollWithEnter(page, socket, "1d20 warm-up");
      const w = await seen(page, "the warm-up's total", (w) => w.totalAt !== null);
      await settled(page);
      if (w.canvasAt !== null) return true;
      await page.waitForTimeout(500);
      return null;
    },
    30_000,
  );
}

/** How far the nearest scroller around `selector` scrolls sideways: 0 when it never does. */
export function sideways(page: Page, selector: string): Promise<number> {
  return js<number>(
    page,
    `
    let el = document.querySelector(${JSON.stringify(selector)});
    while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
    return el ? el.scrollWidth - el.clientWidth : -1;
    `,
  );
}

/** The roll header of the panel around `scope`, or in it. */
export function headerOf(scope: Locator): Locator {
  return scope.locator("xpath=ancestor-or-self::*[@data-block-header-host][1]//*[@data-block-header] | .//*[@data-block-header]");
}

export async function closeAll(page: Page): Promise<void> {
  // The formula field keeps Escape for itself, so focus leaves it first.
  await js(page, "document.activeElement?.blur();");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await page.locator("dialog[data-rvtt-sheet][open]").first().waitFor({ state: "hidden", timeout: 1_500 }).catch(() => undefined);
}

/** The server, the DM's computer and Pat's phone. */
export async function openBrowsers(): Promise<void> {
  server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
  browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1", args: WEBGL_ARGS });
  dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  playerContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  for (const context of [dmContext, playerContext]) await diceFoldsOpen(context);
  dm = await dmContext.newPage();
  player = await playerContext.newPage();
  dmConsole.attach(dm);
  playerConsole.attach(player);
  await dmSocket.attach(dmContext, dm);
  await playerSocket.attach(playerContext, player);
}

/** Deletes the room and closes everything openBrowsers opened. */
export async function closeDiceRoom(): Promise<void> {
  if (process.env.E2E_DEBUG === "1") {
    for (const c of [dmConsole, playerConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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
}

/** The DM makes the room on the computer and Pat joins it on the phone. */
export async function createDiceRoom(): Promise<void> {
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
  run.dmId = dmSocket.you!.memberId;

  playerConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
  await player.goto(`${server.origin}/r/${run.roomId}`);
  await player.getByLabel("Player password").fill(run.password);
  await player.getByRole("button", { name: "Next" }).tap();
  await player.getByLabel("Your name").fill("Pat");
  await player.getByRole("button", { name: "Join", exact: true }).tap();
  await waitFor("the player's snapshot", () => playerSocket.state);
  playerConsole.allow = [];
  await player.getByRole("status", { name: "Connected" }).first().waitFor();
  run.patId = playerSocket.you!.memberId;
}

/** Pat's Thorn, level 5 with a stat block, by the DM's op socket. */
export async function makeThorn(): Promise<void> {
  const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
  await ops.send({ t: "character.create", character: { id: run.thornId, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: THORN_ACTOR, level: 5, stats: THORN_STATS } });
  await waitFor("Thorn on Pat's phone", () => playerSocket.state?.characters[run.thornId]?.stats ?? null);
}
