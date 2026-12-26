import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import { FORMULA_ERRORS } from "#shared/dice/formula.ts";
import { keptD20 } from "#shared/dice/roll.ts";
import type { DiceRoll, LogEvent } from "#shared/model.ts";
import { namedId, barControl, ConsoleWatch, diceFoldsOpen, OpSocket, openSideTab, pressFit, reopenRoom, Shots, sideTabName, sleep, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { nextRoll, nextRollOf } from "./helpers/nextRoll.ts";
import { alignmentLines, containmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup, previewAs, foldLine, foldPart, openStatBlock } from "./helpers/groups.ts";
import { dismissNextStep } from "./helpers/nextStep.ts";
import { PRESS_AGAIN_MS } from "../client/lib/pressAgain.ts";
import { chipsReady, pressSettled } from "./helpers/pressAgain.ts";

/**
 * Dice on the server (docs/design/design-v1-dice.md 13), on the real server serving
 * the production build: a player rolls 2d6+3 on a phone and the DM's
 * computer shows the same dice, as a toast while its Dice panel is closed,
 * a DM's free formula starts in the open and, hidden with one tap, reads
 * "rolled in secret" for the player, a roll
 * survives a reload, Enter and Up in the field, Advantage taken by one tap
 * and pressed again before it lands, at 375 x 667 at 100% and 130% the
 * sticky line, the field and the choices in view, Dice in the bottom
 * one of two panels, rolling there and counting as on screen, and a roll
 * of 100 dice keeping the sticky line to one line on a phone, and Roll
 * waiting in the DM's view as a player. Then Pat's Thorn with a stat block
 * (docs/design/design-v1-dice-ui.md): a weapon row's controls on one line at
 * 390 px, a result in the header line and never in its row, a save
 * spell's DC in its row, the header line inside its column at 100% and
 * 130%, and an answer's line with no Again. Last, the two faults the
 * project owner met on an iPhone: a roll option's words run past its
 * button (the Aboleth's group save), and the header line cut through a
 * die (a long critical damage with three riders), each at 390 x 844 at
 * 100% and 130%, and the header line at 320 x 568 at 130% as well.
 *
 * Then the roll animation (docs/design/design-v1-roll-animation.md 10), its steps
 * labeled `ra-`: Pat's own roll throws dice that land on the result, and
 * reduced motion, no WebGL, Low power, the switch, a tap during a throw,
 * the tracker's Roll, a secret roll, the DM's toast of Pat's attack, a
 * small phone and a roll still in the air as its sheet closes, by a tap or
 * by Escape, each do as the design says. The browser draws WebGL in
 * software (SwiftShader), as CI has no GPU, and the steps that measure the
 * header line do so once the dice have gone.
 *
 * Last, the roll header on the token screen
 * (docs/design/design-v1-token-roll-header.md 8), its steps labeled `trh-`:
 * a stat block roll puts the Dice panel's line at the top of a character's
 * page or a token's panel with nothing moving, and throws its dice from the
 * box in that panel's own tray, at 390 x 844, in a phone sheet that grows,
 * at 320 x 568 at 130% and on a computer. Then the Dice panel beside it,
 * taps, another token and Hide during a throw, a second roll, a fold, a
 * close and another page, reduced motion and the fallbacks, a keyboard pick
 * and Tab under the line, and an unknown result's words in the line's row.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus twenty, one file after
 * another as the others. The other environment variables are the smoke
 * run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 20;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-dice-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { width: 375, height: 667 };

/** The dice land this long after the answer (client/features/dice/throw/store.ts). */
const LAND_MS = 1000;

/** WebGL drawn in software, so the dice throw on a CI runner, which has no GPU. */
const WEBGL_ARGS = ["--enable-unsafe-swiftshader", "--use-angle=swiftshader-webgl"];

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

const run = { roomId: "", roomName: `E2E dice ${new Date().toISOString().slice(0, 19)}`, password: "", patId: "", dmId: "", thornId: uuidv7() };
let ops: OpSocket | undefined;

const THORN_ACTOR = { hp: { cur: 44, max: 44, temp: 0 }, life: "alive", ac: 18, speeds: { walk: 30 }, initBonus: 0, passivePerception: 13, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };

/** Level 5, so +3 proficiency: Longsword +6 to hit, and a spell save DC of 14 from Charisma 16. */
const THORN_STATS = {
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

type DiceLine = Extract<LogEvent, { type: "dice" }>;

const toldLines = new WeakMap<SocketWatch, Map<string, DiceLine>>();

/**
 * The dice lines a page was told of, oldest first. It remembers those a full
 * log has dropped since (shared/logRings.ts MAX_LOG), which this long a run
 * reaches, so one line more is always one more here.
 */
function diceLines(watch: SocketWatch): { id: string; data: DiceLine }[] {
  const told = toldLines.get(watch) ?? new Map<string, DiceLine>();
  toldLines.set(watch, told);
  for (const e of watch.state?.log ?? []) if (e.data?.type === "dice") told.set(e.id, e.data);
  return [...told].map(([id, data]) => ({ id, data }));
}

/** Opens the Dice panel on a phone: the Panels button, then Dice, tapped, or clicked on a computer's page made narrow. */
async function openDicePhone(page: Page, how: "tap" | "click" = "tap"): Promise<void> {
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
  if (await sheet.isVisible()) return;
  const press = (target: Locator) => (how === "tap" ? target.tap() : target.click());
  await press(page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }));
  await press(page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Dice/ }));
  await sheet.waitFor();
}

function field(page: Page | Locator) {
  return page.getByLabel("Dice formula", { exact: true });
}

/** Types a roll and sends it with Enter, then waits for this page's newest dice line to be a new one. */
async function rollWithEnter(page: Page, watch: SocketWatch, text: string): Promise<DiceLine> {
  const before = diceLines(watch).length;
  await field(page).fill(text);
  await field(page).press("Enter");
  const line = await waitFor(`the line of ${text}`, () => {
    const lines = diceLines(watch);
    return lines.length > before ? lines.at(-1)!.data : null;
  });
  return line;
}

/** Flame Tongue's long name and three riders: a critical hit with all three makes the longest header line a weapon can. */
const LONG_WEAPON = {
  id: "r-dawn",
  name: "Flame Tongue Greatsword of the Burning Dawn",
  kind: "weapon",
  ability: "str",
  attack: { prof: true, bonus: 1 },
  dice: [
    { formula: "2d6", type: "slashing", mod: true },
    { formula: "2d6", type: "fire", optional: true, name: "Flame Tongue" },
    { formula: "2d8", type: "radiant", optional: true, name: "Divine Smite" },
    { formula: "1d6", type: "force", optional: true, name: "Hunter's Mark" },
  ],
};

/**
 * What runs past its box in the roll options: a button whose words are
 * wider than it, a part of a button outside it, or a button outside the
 * options' column. Empty when nothing does.
 */
function overflowing(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    type Box = { left: number; right: number; width: number };
    type El = { getBoundingClientRect(): Box; scrollWidth: number; clientWidth: number; querySelectorAll(s: string): ArrayLike<El>; getAttribute(n: string): string | null; textContent: string | null };
    // The empty room in a sign's picture hangs past the padding on purpose (components/kinds/signs.ts atTheEnd), and is no word.
    const hang = (button: El) => {
      const sign = Array.from(button.querySelectorAll("svg")).at(-1);
      return sign ? Math.max(0, -parseFloat((globalThis as unknown as { getComputedStyle(el: El): { marginInlineEnd: string } }).getComputedStyle(sign).marginInlineEnd) || 0) : 0;
    };
    const column = (root as unknown as El).getBoundingClientRect();
    const out: string[] = [];
    for (const button of Array.from((root as unknown as El).querySelectorAll("button"))) {
      const box = button.getBoundingClientRect();
      if (box.width === 0) continue;
      const name = button.getAttribute("aria-label") ?? button.textContent ?? "";
      if (button.scrollWidth > button.clientWidth + 1 + hang(button)) out.push(`${name}: its words are ${button.scrollWidth} px in ${button.clientWidth}`);
      if (box.left < column.left - 1 || box.right > column.right + 1) out.push(`${name}: outside the column`);
      for (const part of Array.from(button.querySelectorAll("span"))) {
        const r = part.getBoundingClientRect();
        if (r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1)) out.push(`${name}: "${part.textContent}" outside its button`);
      }
    }
    return out;
  });
}

/**
 * The header line's faults. Each piece of words or die is judged by every
 * box above it that clips: it shows whole, or it is gone whole, never cut
 * through. Words may also end in their own "…" (the label). A die gone
 * needs a whole "+N" for it while the label shows, as the label goes
 * before it (Roller.tsx ResultRest), and each of `keep` must show whole.
 * Empty when it holds.
 */
function headerFaults(line: Locator, keep: string[]): Promise<string[]> {
  return line.evaluate((root, keep) => {
    type Box = { left: number; right: number; top: number; bottom: number; width: number };
    type El = {
      getBoundingClientRect(): Box;
      scrollWidth: number;
      clientWidth: number;
      parentElement: El | null;
      childNodes: ArrayLike<{ nodeType: number; textContent: string | null }>;
      textContent: string | null;
      closest(s: string): El | null;
      matches(s: string): boolean;
      querySelectorAll(s: string): ArrayLike<El>;
      ownerDocument: { defaultView: { getComputedStyle(e: El): { overflowX: string; textOverflow: string } } };
    };
    const r = root as unknown as El;
    const style = (el: El) => el.ownerDocument.defaultView.getComputedStyle(el);
    const seen = (el: El): "whole" | "gone" | "cut" => {
      const b = el.getBoundingClientRect();
      let whole = true;
      for (let p = el.parentElement; p && p !== r.parentElement; p = p.parentElement) {
        if (style(p).overflowX === "visible") continue;
        const c = p.getBoundingClientRect();
        if (b.right <= c.left + 0.5 || b.left >= c.right - 0.5 || b.bottom <= c.top + 0.5 || b.top >= c.bottom - 0.5) return "gone";
        if (b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5) whole = false;
      }
      return whole ? "whole" : "cut";
    };
    const out: string[] = [];
    const shown = new Set<string>();
    let gone = 0;
    let label = false;
    for (const el of Array.from(r.querySelectorAll("*"))) {
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim();
      // A screen reader's words, drawn 1 px square, are not on the line.
      if (own === "" || el.closest('[role="status"]') || el.getBoundingClientRect().width < 2) continue;
      const words = (el.textContent ?? "").trim();
      const v = seen(el);
      if (v === "cut") out.push(`"${words}" is cut through`);
      if (v === "whole" && el.scrollWidth > el.clientWidth + 1 && style(el).textOverflow !== "ellipsis") out.push(`"${words}" runs past its own box`);
      if (v === "whole") shown.add(words);
      if (v === "whole" && style(el).textOverflow === "ellipsis") label = true;
      if (v === "gone" && el.matches("[data-face]")) gone++;
    }
    if (gone > 0 && label && !shown.has(`+${gone}`)) out.push(`${gone} dice are gone with no whole "+${gone}"`);
    for (const words of keep) if (!shown.has(words)) out.push(`"${words}" does not show whole`);
    return out;
  }, keep);
}

/** Thorn's roll options in the phone's Dice sheet. */
function thornRolls(page: Page): Locator {
  return page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]').getByRole("region", { name: "Rolls for Thorn" });
}

/** A named roll's row, from one of its controls: the header line, then the controls line. */
function namedRow(control: Locator): Locator {
  return control.locator("xpath=ancestor::*[@data-named-roll][1]");
}

/** Whether a box lies whole inside the window. */
async function inView(page: Page, selector: string): Promise<boolean> {
  const box = await page.locator(selector).first().boundingBox();
  const viewport = page.viewportSize();
  return box !== null && viewport !== null && box.y >= 0 && box.x >= 0 && box.y + box.height <= viewport.height && box.x + box.width <= viewport.width;
}

/** Runs code in the page and hands back what it returns. */
function js<T>(page: Page, body: string): Promise<T> {
  return page.evaluate(`(() => { ${body} })()`) as Promise<T>;
}

/** Rolls with Enter, as `rollWithEnter`, and hands back the new line with its log id. */
async function rollLine(page: Page, watch: SocketWatch, text: string): Promise<{ id: string; data: DiceLine }> {
  const before = diceLines(watch).length;
  await field(page).fill(text);
  await field(page).press("Enter");
  return waitFor(`the line of ${text}`, () => diceLines(watch).slice(before).at(-1) ?? null);
}

/**
 * Whether this browser can draw the dice, with the stage's own demand of a
 * context that is not a slow fallback. A step that needs the dice fails
 * without them when CI is set, as CI launches with WEBGL_ARGS, and skips
 * on a machine that cannot.
 */
async function needsWebGL(page: Page, t: TestContext): Promise<boolean> {
  const ok = await js<boolean>(page, `return document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true }) !== null;`);
  if (ok) return true;
  assert.ok(!process.env.CI, "no WebGL2 on the CI runner, so the dice cannot be tested");
  t.skip("this browser has no WebGL2 to draw the dice");
  return false;
}

/** What `watchThrow` saw, in the page's milliseconds. */
type Watched = { canvasAt: number | null; totalAtCanvas: boolean | null; totalAt: number | null; downAt: number | null; newRowAt: number | null };

/**
 * Watches the page from now on, at every change to its DOM: when the
 * stage's canvas first shows and whether the header line held a total
 * then, when the header line shows a total again after the tap cleared it,
 * when the last pointer went down, and when a Recent rolls row first
 * appears that was not there before.
 */
function watchThrow(page: Page): Promise<void> {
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

function watched(page: Page): Promise<Watched> {
  return js<Watched>(page, `return globalThis.__raWatch.w;`);
}

/** Waits until `watchThrow` has seen what `ready` asks for, and hands back all it saw. */
function seen(page: Page, what: string, ready: (w: Watched) => boolean): Promise<Watched> {
  return waitFor(what, async () => {
    const w = await watched(page);
    return ready(w) ? w : null;
  });
}

/** The stage's canvas as its test hook reads it: whether it shows, its frames drawn, the faces it landed on, and its sizes. */
type StageHook = { shown: boolean; frames: string | null; landed: string | null; width: number; cssWidth: number; zoom: number; ratio: number };

function stageHook(page: Page): Promise<StageHook | null> {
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
function landedFace(page: Page): Promise<string> {
  return waitFor("the die's landing frame", async () => (await stageHook(page))?.landed ?? null, 3_000);
}

/**
 * Waits out a throw: its total in the header line, and the dice and their
 * scrim gone, so the header line is measured or pictured as it stays.
 */
async function settled(page: Page): Promise<void> {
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
async function diceReady(page: Page, socket: SocketWatch): Promise<void> {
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
function sideways(page: Page, selector: string): Promise<number> {
  return js<number>(
    page,
    `
    let el = document.querySelector(${JSON.stringify(selector)});
    while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
    return el ? el.scrollWidth - el.clientWidth : -1;
    `,
  );
}

/** A roll's one-roll menu (docs/design/design-v1-roll-mode-menu.md 3.3), by its source's name. */
function rollMenu(page: Page, name: RegExp): Locator {
  return page.getByRole("menu", { name });
}

/**
 * Brings `button` to its scroller's middle and focuses it, once the scroll
 * has settled, so no scroll moves the source under its menu (3.3).
 */
async function focusStill(button: Locator): Promise<void> {
  await button.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "center" }));
  let last = "";
  await waitFor("the scroll to settle", async () => {
    await sleep(120);
    const box = JSON.stringify(await button.boundingBox());
    const still = box === last;
    last = box;
    return still || null;
  });
  await button.evaluate((el) => (el as unknown as { focus(o: object): void }).focus({ preventScroll: true }));
}

/** Opens `button`'s one-roll menu by its ContextMenu key and picks `pick`, then hands back the dice line that lands. */
async function menuRoll(page: Page, watch: SocketWatch, button: Locator, menu: RegExp, pick: string): Promise<DiceLine> {
  const before = diceLines(watch).length;
  await focusStill(button);
  await page.keyboard.press("ContextMenu");
  await rollMenu(page, menu).getByRole("menuitem", { name: pick }).click();
  return waitFor(`the line of ${pick}`, () => diceLines(watch).slice(before).at(-1)?.data ?? null);
}

async function setPanelModes(page: Page, want: { adv: boolean; secret: boolean }): Promise<void> {
  const { adv, secret } = nextRoll(page);
  const now = await nextRollOf(page);
  if (now.adv !== want.adv) await adv.click();
  if (now.secret !== want.secret) await secret.click();
  await waitFor("the panel's modes", async () => {
    const m = await nextRollOf(page);
    return m.adv === want.adv && m.secret === want.secret ? true : null;
  });
}

/** What the sticky line's result says beside its total: the mode the server rolled, and Secret (rollMode.ts effectiveRollMode). */
async function resultWords(page: Page): Promise<string | null> {
  const result = page.locator('[data-dice-last] [data-dice-open]').filter({ visible: true });
  await result.waitFor();
  return result.getAttribute("aria-description");
}

/**
 * Apply to chips under a damage roll (docs/design/design-v1-qol.md 3, Q2), its steps
 * labeled `qe-`: Thorn's token with a hidden Lurker beside him and two
 * goblins farther along his row, and a second DM computer whose socket is
 * routed, so an apply can wait on the wire or reach the server spoiled.
 */
const qe = {
  thorn: uuidv7(),
  lurker: uuidv7(),
  goblinA: uuidv7(),
  goblinB: uuidv7(),
  row: 0,
  context: null as BrowserContext | null,
  desk: null as Page | null,
  wire: null as Wire | null,
  console: new ConsoleWatch("dm-desk"),
};

/**
 * A page's room socket run through a route: every frame it sends is kept
 * in `sent`, one that matches `hold` waits in `held` until released, and
 * `spoil` rewrites the frames it is given, so the server refuses them.
 */
type Wire = { hold: RegExp | null; held: string[]; sent: string[]; spoil: ((frame: string) => string) | null; up: WebSocketRoute | null };

async function routedSocket(page: Page): Promise<Wire> {
  const wire: Wire = { hold: null, held: [], sent: [], spoil: null, up: null };
  await page.routeWebSocket(/\/ws\?room=/, (ws) => {
    const upstream = ws.connectToServer();
    wire.up = upstream;
    ws.onMessage((m) => {
      const text = typeof m === "string" ? m : m.toString("utf8");
      wire.sent.push(text);
      if (wire.hold?.test(text)) wire.held.push(text);
      else upstream.send(wire.spoil ? wire.spoil(text) : text);
    });
    upstream.onMessage((m) => ws.send(m));
  });
  return wire;
}

/** Sends what waited, and holds nothing more. */
function release(wire: Wire): void {
  wire.hold = null;
  for (const m of wire.held.splice(0)) wire.up!.send(m);
}

/** How many ops of type `t` a page has sent, from its route or its watch. */
function sentOps(frames: readonly string[], t: string): number {
  return frames.filter((m) => m.includes(`"t":"${t}"`)).length;
}

/** The names on a row of Apply to chips, in order. */
async function chipNames(row: Locator): Promise<string[]> {
  return (await row.getByRole("group", { name: "Apply to" }).getByRole("button").allInnerTexts()).map((t) => t.trim());
}

function hpOf(tokenId: string): number {
  const t = dmSocket.state!.tokens[tokenId]!;
  return "inline" in t.actor ? t.actor.inline.hp.cur : dmSocket.state!.characters[t.actor.ref]!.actor.hp.cur;
}

function qeDesk(): { page: Page; wire: Wire } {
  assert.ok(qe.desk && qe.wire, "qe-1 opened no routed DM computer");
  return { page: qe.desk, wire: qe.wire };
}

/** Pat's Longsword damage from his Dice sheet, and the new line's total. */
async function patDamage(): Promise<number> {
  await openDicePhone(player);
  const count = diceLines(playerSocket).length;
  // A natural 20 on an earlier Attack names the damage a Critical Hit.
  await thornRolls(player).getByRole("button", { name: /^Damage, Longsword/ }).tap();
  const line = await waitFor("Pat's Longsword damage", () => diceLines(playerSocket).slice(count).find((l) => l.data.by === run.patId && l.data.rolls.length > 0)?.data ?? null);
  return line.rolls.reduce((n, r) => n + r.total, 0);
}

/**
 * The roll header on the token screen (docs/design/design-v1-token-roll-header.md 8),
 * its steps labeled `trh-`: the panel's room, a monster of its own with
 * nothing but its six abilities, so its panel is short, and a second
 * character for Pat.
 */
const trh = {
  vexId: uuidv7(),
  sprite: { monster: uuidv7(), token: uuidv7(), at: { x: 12, y: 2 } },
  bramble: { token: uuidv7(), at: { x: 15, y: 2 } },
};

/** A room monster with a stat block and no lines under its six abilities, so its token's panel is short. */
const SPRITE_BLOCK = {
  size: "small", type: "Fey", alignment: "Neutral", ac: 12, initiative: 0, hp: { average: 7, formula: "2d6" }, speed: "30 ft.",
  abilities: { str: { score: 8, save: -1 }, dex: { score: 14, save: 2 }, con: { score: 10, save: 0 }, int: { score: 10, save: 0 }, wis: { score: 10, save: 0 }, cha: { score: 10, save: 0 } },
  skills: "", vulnerabilities: "", resistances: "", immunities: "", gear: "", senses: "", passivePerception: 10, languages: "", cr: "0", xp: 10,
  traits: [], actions: [], bonusActions: [], reactions: [], legendaryActions: [],
};

/** The token panel's groups folded and its stat block open, for the DM's own creatures (client/features/tokens/panelFolds.ts). */
const SHORT_PANEL = JSON.stringify({ statBlock: true, uses: false, notes: false, position: false, image: false, stats: false, settings: false });

/** What `watchHeader` saw from its start, in the page's milliseconds and screen px. */
type HeaderWatched = {
  /** When the host first held a header line. */
  lineAt: number | null;
  /** When a dice canvas first showed, where it hung ("own" for this host's tray), and whether the header showed a total then. */
  canvasAt: number | null;
  canvasIn: string | null;
  totalAtCanvas: boolean | null;
  /** When that canvas stopped showing. */
  canvasGoneAt: number | null;
  /** When the header showed a total after a moment without one. */
  totalAt: number | null;
  /** How far the watched box's top strayed from where it stood at the start, at every frame and change. */
  maxDrift: number;
  /** Whether the host set its scroller's `overflow-anchor` to `none` and took it off again. */
  anchorOff: boolean;
  /** Whether a scrim or ring showed in this host's tray, and in any other. */
  ownDecor: boolean;
  foreignDecor: boolean;
  top0: number;
  scrollTop0: number;
};

/**
 * Watches the host of `box`, the ability box a roll goes from, at every
 * frame and every change to the page's DOM, until the next watch: the
 * header line, the dice and where they hang, the box's place, and the
 * scroller's inline `overflow-anchor`.
 */
async function watchHeader(box: Locator): Promise<void> {
  // A tap scrolls to a box out of view, and that is no move of the header's.
  await box.scrollIntoViewIfNeeded();
  await box.evaluate((el) => {
    (globalThis as unknown as { __trhBox: unknown }).__trhBox = el;
  });
  await js(
    box.page(),
    `
    const box = globalThis.__trhBox;
    globalThis.__trh?.stop();
    const scroller = box.closest("[data-pane-body]");
    const host = box.closest("[data-block-header-host]");
    const w = { lineAt: null, canvasAt: null, canvasIn: null, totalAtCanvas: null, canvasGoneAt: null, totalAt: null, maxDrift: 0, anchorOff: false, ownDecor: false, foreignDecor: false, top0: box.getBoundingClientRect().top, scrollTop0: scroller.scrollTop, cleared: false };
    const total = () => /^\\d/.test((host.querySelector("[data-block-header-row]")?.textContent ?? "").trim());
    const look = () => {
      const now = performance.now();
      if (box.isConnected) w.maxDrift = Math.max(w.maxDrift, Math.abs(box.getBoundingClientRect().top - w.top0));
      if (w.lineAt === null && host.querySelector("[data-block-header]")) w.lineAt = now;
      const t = total();
      if (!t) w.cleared = true;
      const stage = [...document.querySelectorAll("[data-dice-stage]")].find((c) => c.style.display === "block");
      if (stage && w.canvasAt === null) {
        w.canvasAt = now;
        w.totalAtCanvas = t;
        w.canvasIn = host.contains(stage) ? "own" : stage.closest("[data-block-header]") ? "another header" : stage.closest("[data-dice-last]") ? "dice" : "elsewhere";
      }
      if (!stage && w.canvasAt !== null && w.canvasGoneAt === null) w.canvasGoneAt = now;
      for (const tray of document.querySelectorAll("[data-dice-tray]")) {
        if (tray.childElementCount < 2) continue;
        if (host.contains(tray)) w.ownDecor = true;
        else w.foreignDecor = true;
      }
      if (w.cleared && t && w.totalAt === null) w.totalAt = now;
    };
    const observer = new MutationObserver((records) => {
      for (const r of records) if (r.target === scroller && r.attributeName === "style" && /overflow-anchor: none/.test(r.oldValue ?? "")) w.anchorOff = true;
      look();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true, attributeOldValue: true });
    let frame = 0;
    const tick = () => {
      look();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    globalThis.__trh = { w, stop: () => { observer.disconnect(); cancelAnimationFrame(frame); } };
    `,
  );
}

function headerWatched(page: Page): Promise<HeaderWatched> {
  return js<HeaderWatched>(page, `return globalThis.__trh.w;`);
}

/** Waits until `watchHeader` has seen what `ready` asks for, and hands back all it saw. */
function headerSeen(page: Page, what: string, ready: (w: HeaderWatched) => boolean, timeoutMs = 15_000): Promise<HeaderWatched> {
  return waitFor(
    what,
    async () => {
      const w = await headerWatched(page);
      return ready(w) ? w : null;
    },
    timeoutMs,
  );
}

/** The dice in the air: a canvas showing and the header with no total yet. */
const midThrow = (w: HeaderWatched) => w.canvasAt !== null && w.totalAt === null;

/** What a live region said, and whose region it was: a roll header's, the Dice panel's line, the toasts' or another. */
type Heard = { region: "header" | "dice" | "toast" | "other"; text: string };

/**
 * Records, from now on, every new text in the page's live regions (polite,
 * status and alert), as a screen reader would hear them, until the next
 * call. A region that empties and fills again with the same words counts
 * twice.
 */
function listenLive(page: Page): Promise<void> {
  return js(
    page,
    `
    globalThis.__live?.stop();
    const heard = [];
    const last = new Map();
    const regionOf = (el) => (el.closest("[data-rvtt-toast-status]") ? "toast" : el.closest("[data-block-header]") ? "header" : el.closest("[data-dice-last]") ? "dice" : "other");
    const look = () => {
      for (const el of document.querySelectorAll('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"]')) {
        const text = (el.textContent ?? "").trim();
        if (text === (last.get(el) ?? "")) continue;
        last.set(el, text);
        if (text !== "") heard.push({ region: regionOf(el), text });
      }
    };
    look();
    heard.length = 0;
    const observer = new MutationObserver(look);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    globalThis.__live = { heard, stop: () => observer.disconnect() };
    `,
  );
}

/** What the live regions said since `listenLive` that names `label`. */
async function heardOf(page: Page, label: RegExp): Promise<Heard[]> {
  return (await js<Heard[]>(page, "return globalThis.__live.heard;")).filter((h) => label.test(h.text));
}

/** The roll header of the panel around `scope`, or in it. */
function headerOf(scope: Locator): Locator {
  return scope.locator("xpath=ancestor-or-self::*[@data-block-header-host][1]//*[@data-block-header] | .//*[@data-block-header]");
}

/** An ability's box in the first rolling grid in `scope`, such as "Dexterity". */
function abilityBox(scope: Locator, ability: string): Locator {
  return scope.locator("[data-ability-grid]").first().getByRole("button", { name: new RegExp(`^${ability} `) });
}

/** A menu that slid over its box ignores a press for 350 ms after it opens (Menu.tsx, D-261101-313), so a step that taps its row waits past that. */
const MENU_SETTLE_MS = 400;

/** A tap on an ability's box and on a row of its list, as a finger picks. */
async function pickRow(page: Page, scope: Locator, ability: string, row: RegExp, how: "tap" | "click" = "tap"): Promise<void> {
  const box = abilityBox(scope, ability);
  const item = page.getByRole("menu", { name: `${ability} rolls` }).getByRole("menuitem", { name: row });
  if (how === "tap") {
    await box.tap();
    await sleep(MENU_SETTLE_MS);
    await item.tap();
  } else {
    await box.click();
    await sleep(MENU_SETTLE_MS);
    await item.click();
  }
}

/**
 * Warms the dice through the Dice panel, as `diceReady` does, and leaves
 * it: a stat block's first roll is the step's own, and it throws only
 * once the renderer is warm. The renderer stays warm while any rolling
 * surface is mounted, and for 30 s after the last goes.
 */
async function warmDice(page: Page, socket: SocketWatch): Promise<void> {
  if ((page.viewportSize()?.width ?? 0) < 900) {
    await closeAll(page);
    await openDicePhone(page);
    await diceReady(page, socket);
    await closeAll(page);
  } else {
    await openSideTab(page, "Dice");
    await diceReady(page, socket);
  }
}

async function closeAll(page: Page): Promise<void> {
  // The formula field keeps Escape for itself, so focus leaves it first.
  await js(page, "document.activeElement?.blur();");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await page.locator("dialog[data-rvtt-sheet][open]").first().waitFor({ state: "hidden", timeout: 1_500 }).catch(() => undefined);
}

/** Pat's Characters sheet on a phone, at a character's page with its stat block open. */
async function characterPage(page: Page, id: string, name: string): Promise<Locator> {
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Characters"]');
  if (!(await sheet.isVisible())) {
    await closeAll(page);
    await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Characters/ }).tap();
    await sheet.waitFor();
  }
  const heading = sheet.locator("[data-creature-heading]").filter({ hasText: name });
  const opener = sheet.locator(`[data-opener="character:${id}"]`);
  await sheet.locator("[data-creature-heading]").or(opener).first().waitFor();
  if (!(await heading.isVisible())) {
    if (!(await opener.isVisible())) await sheet.getByRole("button", { name: "Back to Characters", exact: true }).tap();
    await opener.tap();
  }
  await heading.waitFor();
  await openStatBlock(sheet);
  return sheet;
}

/** The DM's token panel for a token, from its cell, with the stat block open. */
async function tokenPanel(page: Page, name: string, at: { x: number; y: number }, escapeFirst = true): Promise<Locator> {
  if (escapeFirst) await page.keyboard.press("Escape");
  const sceneId = dmSocket.state!.meta.playerSceneId!;
  await tapCell(page, dmSocket.state!.scenes[sceneId]!.bounds, at);
  const bar = page.getByRole("dialog", { name: `${name} actions` });
  await bar.waitFor();
  await (await barControl(bar, "Details")).click();
  const panel = page.getByRole("tabpanel", { name: "Token", exact: true }).or(page.getByRole("region", { name: "Token", exact: true })).or(page.locator('dialog[data-rvtt-sheet][aria-label="Token"]'));
  await panel.getByRole("heading", { name }).first().waitFor();
  await openStatBlock(panel.first());
  return panel.first();
}

/** A scroller's place and size, and its scroll, around `inside`. */
function scrollerOf(inside: Locator): Promise<{ top: number; bottom: number; scrollTop: number; scrollHeight: number; clientHeight: number; anchor: string; spacer: number }> {
  return inside.evaluate((el) => {
    type S = { getBoundingClientRect(): { top: number; bottom: number }; scrollTop: number; scrollHeight: number; clientHeight: number; querySelector(s: string): { offsetHeight: number } | null };
    const e = el as unknown as { closest(s: string): S | null; ownerDocument: { defaultView: { getComputedStyle(e: S): { overflowAnchor: string } } } };
    const s = e.closest("[data-pane-body]")!;
    const r = s.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, scrollTop: s.scrollTop, scrollHeight: s.scrollHeight, clientHeight: s.clientHeight, anchor: e.ownerDocument.defaultView.getComputedStyle(s).overflowAnchor, spacer: s.querySelector("[data-block-header-spacer]")?.offsetHeight ?? 0 };
  });
}

/** Scrolls the scroller around `el` by `by` layout px. */
function scrollPane(el: Locator, by: number): Promise<void> {
  return el.evaluate((node, by) => {
    (node as unknown as { closest(q: string): { scrollTop: number } }).closest("[data-pane-body]").scrollTop += by;
  }, by);
}

/** Brings `el`'s top to its scroller's top, so a header line put in would cover it. */
async function toPaneTop(el: Locator): Promise<void> {
  const [box, pane] = await Promise.all([el.boundingBox(), scrollerOf(el)]);
  const zoom = await el.evaluate((n) => (n as unknown as { currentCSSZoom?: number }).currentCSSZoom ?? 1);
  await scrollPane(el, (box!.y - pane.top) / zoom);
  await sleep(150);
}

/** The header's plain words: their lines, and the row's height, in layout px. */
function headerWords(header: Locator): Promise<{ lines: number; row: number; text: string }> {
  return header.evaluate((el) => {
    type E = { offsetHeight: number; textContent: string | null; querySelector(s: string): E | null };
    const h = el as unknown as E & { ownerDocument: { defaultView: { getComputedStyle(e: E): { lineHeight: string } } } };
    const words = h.querySelector("[data-block-header-row] span[title]")!;
    const line = Number.parseFloat(h.ownerDocument.defaultView.getComputedStyle(words).lineHeight);
    return { lines: Math.round(words.offsetHeight / line), row: h.querySelector("[data-block-header-row]")!.offsetHeight, text: words.textContent ?? "" };
  });
}

describe("raccoon-vtt dice", { timeout: 600_000 }, () => {
  before(async () => {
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
  });

  after(async () => {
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
  });

  test("1. the DM makes a room on a computer and a player joins on a phone", async () => {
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
  });

  test("2. Pat rolls 2d6+3 on the phone, the DM reads the same dice, and its toast comes while the DM's Dice panel is closed", async () => {
    await openDicePhone(player);
    await field(player).fill("2d6+3 fire");
    await player.getByText("2d6+3, fire: 5 to 15").waitFor();
    await shots.take(player, "dice-reading");
    const mine = await rollWithEnter(player, playerSocket, "2d6+3 fire");
    assert.equal(mine.by, run.patId);
    assert.equal(mine.rolls[0]?.label, "fire");
    assert.equal(mine.rolls[0]?.faces.length, 2);
    const theirs = await waitFor("the DM's line", () => diceLines(dmSocket).find((l) => l.data.tag === mine.tag)?.data ?? null);
    assert.deepEqual(theirs.rolls[0]?.faces, mine.rolls[0]?.faces);
    assert.equal(theirs.rolls[0]?.total, mine.rolls[0]?.total);
    assert.equal(theirs.rolls[0]?.type, "fire", "a player's typed roll carries the damage type its words name");
    const total = mine.rolls[0]!.total;
    await dm.locator("[data-toast]").getByText(`Pat rolled ${total} for fire.`).waitFor();
    await shots.take(dm, "dice-toast-on-dm");
    const sticky = player.locator("[data-dice-last]");
    await sticky.getByText(String(total), { exact: true }).waitFor();
    await shots.take(player, "dice-rolled-phone");
    await openSideTab(dm, "Dice");
    await dm.getByRole("tabpanel", { name: sideTabName("Dice") }).getByText("fire", { exact: true }).first().waitFor();
    // The tab names the panel, and nothing inside it is a second region called Dice (LP7-CHROME-2).
    assert.equal(await dm.getByRole("region", { name: "Dice" }).count(), 0, "a region named Dice inside the Dice tab");
    await shots.take(dm, "dice-panel-dm");
  });

  test("3. a DM's free formula starts in the open, one tap hides it, and Pat reads only that the DM rolled in secret", async () => {
    const { secret } = nextRoll(dm);
    // Only a DM's roll for a monster starts secret (docs/design/design-v1-dice.md 17).
    assert.equal(await secret.isChecked(), false, "a DM's free formula starts in the open");
    await secret.click();
    assert.equal(await secret.isChecked(), true);
    const line = await rollWithEnter(dm, dmSocket, "1d20+4 Perception");
    assert.equal(line.to, "dm");
    const bare = await waitFor("the bare line on Pat's phone", () => diceLines(playerSocket).find((l) => l.data.by === run.dmId)?.data ?? null);
    assert.deepEqual(bare, { type: "dice", by: run.dmId, to: "dm", rolls: [] });
    assert.ok(!playerSocket.everSaw("Perception"), "the secret roll's label never reached the phone");
    await player.getByText("Dana the DM rolled in secret.").filter({ visible: true }).first().waitFor();
    assert.equal(await secret.isChecked(), false, "and the choice is back to its start for the next roll");
    await shots.take(player, "dice-secret-for-player");
  });

  test("4. Enter rolls the field, Up and Down walk this device's formulas, and a roll survives a reload", async () => {
    const line = await rollWithEnter(player, playerSocket, "1d8+2");
    assert.equal(line.rolls[0]?.formula, "1d8+2");
    await field(player).fill("3d4");
    await field(player).press("ArrowUp");
    assert.equal(await field(player).inputValue(), "1d8+2");
    await field(player).press("ArrowUp");
    assert.equal(await field(player).inputValue(), "2d6+3 fire");
    await field(player).press("ArrowDown");
    await field(player).press("ArrowDown");
    assert.equal(await field(player).inputValue(), "3d4", "back to what was being typed");
    await field(player).fill("");
    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await openDicePhone(player);
    // The sheet's own region names the panel, once (LP7-CHROME-2).
    assert.equal(await player.getByRole("region", { name: "Dice" }).count(), 1, "the phone's Dice sheet holds a second region of its name");
    const recent = player.getByRole("region", { name: "Dice" }).locator("[data-roll-row]");
    await waitFor("Recent rolls after the reload", async () => (await recent.count()) >= 3 || null);
    await field(player).press("ArrowUp");
    assert.equal(await field(player).inputValue(), "1d8+2", "the history is this device's");
    await field(player).fill("");
  });

  test("5. Advantage goes with the one roll that took it, and a press made before that roll lands stays for the next", async () => {
    const { adv } = nextRoll(player);
    await adv.tap();
    assert.equal(await adv.isChecked(), true);
    const before = diceLines(playerSocket).length;
    await field(player).fill("1d20+5 Stealth");
    await field(player).press("Enter");
    // Taken at the tap: the chip is back to its start at once, then pressed again before the roll lands.
    assert.equal(await adv.isChecked(), false);
    await adv.tap();
    const first = await waitFor("the first roll", () => diceLines(playerSocket).slice(before)[0]?.data ?? null);
    assert.equal(first.rolls[0]?.mode, "adv");
    assert.equal(await adv.isChecked(), true, "a late answer never clears a newer choice");
    const second = await rollWithEnter(player, playerSocket, "1d20+5 Stealth");
    assert.equal(second.rolls[0]?.mode, "adv");
    const third = await rollWithEnter(player, playerSocket, "1d20+5 Stealth");
    assert.equal(third.rolls[0]?.mode, undefined);
    assert.equal((third.rolls[0] as DiceRoll).faces.length, 1);
  });

  test("6. at 375 x 667, at 100% and 130%, the sticky line, the field, Roll, the quick dice with the d20 first and the Next roll group's Adv, Dis and Secret are in view", async () => {
    for (const scale of [1, 1.3]) {
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      // Pat has no token here, so the next step would stand in the sheet and take a row of the room measured below.
      await dismissNextStep(player);
      await openDicePhone(player);
      await rollWithEnter(player, playerSocket, "1d20+3");
      await settled(player);
      const modes = '[role="group"][aria-label="For the next roll"]';
      const secret = `${modes} button[aria-label="Secret, Only the DM sees it"]`;
      const sheetView = await player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-pane-body]').boundingBox();
      assert.ok(sheetView, "the Dice sheet's body");
      for (const selector of ["[data-dice-last]", 'input[aria-label="Dice formula"]', 'button:has-text("Roll")', '[aria-label="Quick dice"]', 'button[aria-label="Add a d20"]', `${modes} input[aria-label="Adv, Advantage"]`, `${modes} input[aria-label="Dis, Disadvantage"]`, secret]) {
        assert.ok(await inView(player, selector), `${selector} in view at ${Math.round(scale * 100)}%`);
        // Inside the sheet's first screen too, where nothing covers it. At 130% the row has no room for Secret beside the pair, so it wraps under them, one short scroll down (docs/design/design-v1-dice-pass.md 4).
        if (scale !== 1 && selector === secret) continue;
        const box = (await player.locator(selector).first().boundingBox())!;
        assert.ok(box.y >= sheetView.y - 1 && box.y + box.height <= sheetView.y + sheetView.height + 1, `${selector} inside the sheet's view at ${Math.round(scale * 100)}%: ${box.y}-${box.y + box.height} in ${sheetView.y}-${sheetView.y + sheetView.height}`);
      }
      const pair = (await player.locator(`${modes} input[aria-label="Adv, Advantage"]`).boundingBox())!;
      const own = (await player.locator(secret).boundingBox())!;
      const row = (await player.locator(modes).boundingBox())!;
      if (scale === 1) assert.ok(Math.abs(own.y - pair.y) <= 1, "at 100% Secret shares the pair's line");
      else assert.ok(own.y >= pair.y + pair.height && own.x >= row.x - 1 && own.x + own.width <= row.x + row.width + 1, `at 130% Secret stands whole under the pair: ${JSON.stringify({ own, row })}`);
      await shots.take(player, `dice-phone-${Math.round(scale * 100)}`);
    }
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("fe15-dice. with a result showing in the resting Dice sheet, the d20 row is whole at 320 x 568 at 130%, and Adv and Dis with it at 390 x 844 at 200% and 320 x 568 at 100%", async () => {
    const modes = '[role="group"][aria-label="For the next roll"]';
    const pair = [`${modes} input[aria-label="Adv, Advantage"]`, `${modes} input[aria-label="Dis, Disadvantage"]`];
    try {
      for (const { width, height, scale, whole } of [
        { width: 320, height: 568, scale: 1.3, whole: [] },
        // 200% comes down to 150% on this phone.
        { width: 390, height: 844, scale: 2, whole: pair },
        { width: 320, height: 568, scale: 1, whole: pair },
      ]) {
        const where = `${width} x ${height} at ${Math.round(scale * 100)}%`;
        await player.setViewportSize({ width, height });
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await player.goto(`${server.origin}/r/${run.roomId}`);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        // The next step's row would take its room from the sheet's body, as in step 6.
        await dismissNextStep(player);
        await openDicePhone(player);
        await rollWithEnter(player, playerSocket, "1d20+3");
        await settled(player);
        await shots.take(player, `fe15-dice-${width}-${Math.round(scale * 100)}`);
        const body = await player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-pane-body]').boundingBox();
        assert.ok(body, `${where}: the Dice sheet's body`);
        for (const selector of ['button[aria-label="Add a d20"]', ...whole]) {
          const box = (await player.locator(selector).first().boundingBox())!;
          assert.ok(box.y >= body.y - 1 && box.y + box.height <= body.y + body.height + 1, `${selector} at ${where}: ${box.y}-${box.y + box.height} in ${body.y}-${body.y + body.height}`);
        }
      }
    } finally {
      await player.setViewportSize({ width: 375, height: 667 });
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
    }
  });

  test("7. with two panels, Dice rolls in the bottom pane, and Pat's roll makes no toast while Dice shows there", async () => {
    // The bottom pane counts as on screen (docs/design/design-v1-split-panel.md 3, docs/design/design-v1-dice.md 8.5).
    await openSideTab(dm, "Initiative");
    await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
    await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
    const bar = dm.locator("[data-pane-bar]");
    await bar.getByRole("button", { name: / below$/ }).click();
    await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName("Dice") }).click();
    const below = dm.getByRole("group", { name: "Dice below", exact: true });
    await below.waitFor();
    const mine = await rollWithEnter(dm, dmSocket, "1d20+2 Below");
    await below.locator("[data-dice-last]").getByText(String(mine.rolls[0]!.total), { exact: true }).waitFor();
    await shots.take(dm, "dice-bottom-pane");

    await openDicePhone(player);
    const quiet = await rollWithEnter(player, playerSocket, "1d6 Quiet");
    await waitFor("the DM's line", () => diceLines(dmSocket).find((l) => l.data.tag === quiet.tag) ?? null);
    await below.getByText("Quiet", { exact: true }).first().waitFor();
    await dm.waitForTimeout(1_000);
    assert.equal(await dm.locator("[data-toast]").getByText(`Pat rolled ${quiet.rolls[0]!.total} for Quiet.`).count(), 0, "no toast while Dice shows below");

    // With the split closed and Initiative on top, Dice is off screen again, so the next roll toasts.
    await bar.getByRole("button", { name: "Close Dice", exact: true }).click();
    await bar.waitFor({ state: "detached" });
    const loud = await rollWithEnter(player, playerSocket, "1d6 Loud");
    await dm.locator("[data-toast]").getByText(`Pat rolled ${loud.rolls[0]!.total} for Loud.`).waitFor();
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("8. a roll of 100 dice with a long label keeps the sticky line to one line with Again in reach, and the panel never scrolls sideways (LP7-DICE-1)", async () => {
    await openDicePhone(player);
    await rollWithEnter(player, playerSocket, `100d1000 ${"z".repeat(60)}`);
    await settled(player);
    const sticky = player.locator("[data-dice-last]");
    await sticky.getByRole("button", { name: "Again" }).waitFor();
    const fit = await sticky.evaluate((el) => {
      type Box = { getBoundingClientRect(): { height: number }; parentElement: Box | null; scrollWidth: number; clientWidth: number; currentCSSZoom?: number };
      const g = globalThis as unknown as { getComputedStyle(el: Box): { overflowY: string; getPropertyValue(name: string): string } };
      const line = el as unknown as Box;
      let scroller = line.parentElement;
      while (scroller && g.getComputedStyle(scroller).overflowY !== "auto") scroller = scroller.parentElement;
      return { height: line.getBoundingClientRect().height, padTop: parseFloat(g.getComputedStyle(line).getPropertyValue("--pane-pad-top")) || 0, zoom: line.currentCSSZoom ?? 1, sideways: scroller ? scroller.scrollWidth - scroller.clientWidth : -1 };
    });
    // One line: the pane's top padding, Again's 44 px touch target and the line's 1 px rule, and 3 px for rounding. A second line of words would add 20 px more (review LP2L3-OPUS-03).
    const oneLine = (fit.padTop + 44 + 1) * fit.zoom + 3;
    assert.ok(fit.padTop > 0, "the pane's top padding was read");
    assert.ok(fit.height <= oneLine, `the sticky line is ${fit.height} px tall, over one line's ${oneLine}`);
    assert.equal(fit.sideways, 0, "the Dice sheet scrolls sideways");
    assert.ok(await inView(player, '[data-dice-last] button:has-text("Again")'), "Again is on screen");
    // Again is a whole touch target, as every button is (docs/design/design-v1-look-pass-2.md D37).
    const again = (await sticky.getByRole("button", { name: "Again" }).boundingBox())!;
    assert.ok(again.height >= 44, `Again is ${again.height} px tall`);
    await shots.take(player, "dice-hundred-dice-sticky");
  });

  test("9. a tap on the sticky line opens its roll in Recent rolls with the row's head in sight below the line (LP7-DICE-5)", async () => {
    const sticky = player.locator("[data-dice-last]");
    await sticky.locator("[data-dice-open]").tap();
    const row = player.getByRole("region", { name: "Dice" }).locator("[data-roll-row]").first();
    // The row of 100 dice is taller than the sheet, so it scrolls to its head.
    await waitFor("the row's head below the sticky line", async () => {
      const line = await sticky.boundingBox();
      const head = await row.boundingBox();
      return line && head && head.y >= line.y + line.height - 1 && head.y < line.y + line.height + 40 ? true : null;
    });
    await shots.take(player, "dice-sticky-opens-row");
  });

  test("dp-9b. a tap on the sticky line opens a folded Recent rolls for the page with the row in view, writing nothing, and again after Pat folds it once more", async () => {
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    const sticky = player.locator("[data-dice-last]");
    const fold = sheet.locator("[data-dice-recent] [data-kind=openLine]");
    const stored = () => player.evaluate(() => (JSON.parse(localStorage.getItem("rvtt.diceFolds") ?? "{}") as Record<string, boolean>).recent);
    for (const round of [1, 2]) {
      await fold.scrollIntoViewIfNeeded();
      await fold.tap();
      await waitFor(`Recent rolls folded (${round})`, async () => ((await fold.getAttribute("aria-expanded")) === "false" ? true : null));
      assert.equal(await sheet.locator("[data-roll-row]").count(), 0, "folded, no row is drawn");
      assert.equal(await stored(), false, "Pat's own fold is stored");
      await sheet.locator("[data-pane-body]").evaluate((el) => (el.scrollTop = 0));
      await sticky.locator("[data-dice-open]").tap();
      await waitFor(`Recent rolls open again (${round})`, async () => ((await fold.getAttribute("aria-expanded")) === "true" ? true : null));
      const row = sheet.locator("[data-roll-row]").first();
      // Its head under the sticky line and in sight, or the whole row in view where it fits.
      await waitFor(`the row in view (${round})`, async () => {
        const line = await sticky.boundingBox();
        const head = await row.boundingBox();
        const body = await sheet.locator("[data-pane-body]").boundingBox();
        if (!line || !head || !body) return null;
        const under = head.y >= line.y + line.height - 1;
        const shows = head.y + head.height <= body.y + body.height + 1 || head.y < line.y + line.height + 40;
        return under && shows ? true : null;
      });
      assert.equal(await stored(), false, "the app's opening writes nothing");
      await shots.take(player, `dp-dice-sticky-opens-folded-${round}`);
    }
  });

  test("10. viewing as Pat, Roll waits and says a preview sends no rolls, as the options do, not that it needs a connection (LP7-DICE-7)", async () => {
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.getByRole("dialog", { name: "Viewing as Pat" });
    await preview.waitFor();
    // At 1280 px the preview's row holds Token, Initiative and Dice once it has measured itself. Until then Dice sits in More, so wait for its tab.
    const diceTab = preview.getByRole("tablist", { name: "Panels" }).getByRole("tab", { name: sideTabName("Dice") });
    await diceTab.waitFor();
    await diceTab.click();
    await preview.getByRole("tabpanel", { name: sideTabName("Dice") }).waitFor();
    const before = diceLines(dmSocket).length;
    await field(preview).fill("1d20 Preview");
    const roll = preview.getByRole("button", { name: "Roll", exact: true });
    assert.equal(await roll.isDisabled(), true, "Roll waits in a preview");
    await preview.getByText("Rolls are not sent from a preview.", { exact: true }).first().waitFor();
    await field(preview).press("Enter");
    await dm.waitForTimeout(500);
    assert.equal(diceLines(dmSocket).length, before, "nothing rolled");
    await shots.take(dm, "dice-preview-waits");
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
  });

  test("11. Pat's Thorn with a stat block: at 390 x 844 the Longsword row's Attack and Damage share one line under its numbers, and what changes the damage, Critical and its rider, the next", async () => {
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.thornId, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: THORN_ACTOR, level: 5, stats: THORN_STATS } });
    await waitFor("Thorn on Pat's phone", () => playerSocket.state?.characters[run.thornId]?.stats ?? null);
    await player.setViewportSize({ width: 390, height: 844 });
    await openDicePhone(player);
    const rolls = thornRolls(player);
    const attack = rolls.getByRole("button", { name: /^Attack, Longsword$/ });
    await attack.scrollIntoViewIfNeeded();
    // By their middles, since a chip and a button may differ in height on one line.
    const changes = rolls.getByRole("group", { name: "What changes the next damage of Longsword", exact: true });
    const middles = await Promise.all(
      [attack, rolls.getByRole("button", { name: "Damage, Longsword", exact: true }), changes.getByRole("button", { name: "Critical Hit for Longsword's next damage", exact: true }), changes.getByRole("button", { name: /^Divine Smite/ })].map(async (l) => {
        const box = (await l.boundingBox())!;
        return box.y + box.height / 2;
      }),
    );
    const [rollsAt, damageAt, criticalAt, riderAt] = middles as [number, number, number, number];
    assert.ok(Math.abs(rollsAt - damageAt) < 1 && Math.abs(criticalAt - riderAt) < 1 && criticalAt > rollsAt, `the row's controls take more than two lines: ${middles.join(", ")}`);
    // The numbers stand in the row's header, after its name, as a stat block prints them (docs/design/design-v1-dice-ui.md 4.4).
    const header = (await namedRow(attack).locator("div").first().innerText()).replace(/\s+/g, " ");
    assert.match(header, /^Longsword ?\+6 to hit, 1d8\+3 Slashing/);
    await shots.take(player, "dice-weapon-row-390");
  });

  test("12. Attack's result lands in the header line, and its row neither grows nor shows it", async () => {
    const rolls = thornRolls(player);
    const attack = rolls.getByRole("button", { name: /^Attack, Longsword$/ });
    const row = namedRow(attack);
    const before = { box: (await row.boundingBox())!, text: await row.innerText() };
    const count = diceLines(playerSocket).length;
    await attack.tap();
    const line = await waitFor("Longsword's roll", () => diceLines(playerSocket).slice(count).find((l) => l.data.rolls[0]?.label === "Longsword")?.data ?? null);
    const total = String(line.rolls[0]!.total);
    const sticky = player.locator("[data-dice-last]");
    await sticky.getByText(total, { exact: true }).waitFor();
    await waitFor("the row at rest", async () => ((await attack.getAttribute("aria-busy")) === null ? true : null));
    const after = { box: (await row.boundingBox())!, text: await row.innerText() };
    assert.equal(after.box.height, before.box.height, "the row grew as the roll landed");
    assert.equal(after.text, before.text, "the row shows something of the roll");
    await shots.take(player, "dice-attack-in-header-line");
  });

  test("13. a save spell's row says its DC where an attack's bonus stands: Hold Person DC 14 Wis, Sacred Flame DC 14 Dex and its damage", async () => {
    const rolls = thornRolls(player);
    const headerOf = async (name: string) => {
      const header = rolls.locator("div").filter({ has: player.getByText(name, { exact: true }) }).last();
      return (await header.innerText()).replace(/\s+/g, " ").trim();
    };
    assert.match(await headerOf("Hold Person"), /^Hold Person ?DC 14 WIS$/);
    assert.match(await headerOf("Sacred Flame"), /^Sacred Flame ?DC 14 DEX, \dd8 Radiant/);
    await rolls.getByText("Hold Person", { exact: true }).scrollIntoViewIfNeeded();
    await shots.take(player, "dice-save-spells-dc");
  });

  test("14. the header line keeps to its column, at 100% and at 130%", async () => {
    for (const scale of [1, 1.3]) {
      if (scale !== 1) {
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await reopenRoom(player);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        await openDicePhone(player);
        await rollWithEnter(player, playerSocket, "1d20+3");
        await settled(player);
      }
      const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const line = (await sheet.locator("[data-dice-last]").boundingBox())!;
      const column = (await sheet.locator("[data-roll-options]").boundingBox())!;
      const label = `${Math.round(scale * 100)}%`;
      assert.ok(line.x >= column.x - 0.5, `${label}: the line starts ${column.x - line.x} px left of its column`);
      assert.ok(line.x + line.width <= column.x + column.width + 0.5, `${label}: the line ends ${line.x + line.width - column.x - column.width} px right of its column`);
      await shots.take(player, `dice-header-line-column-${Math.round(scale * 100)}`);
    }
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("15. an answer sent from the panel shows in the header line with its label and no Again (LP7-DICE-10)", async () => {
    await ops!.send({ t: "roll.ask", request: { id: uuidv7(), test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thornId }] } });
    await openDicePhone(player);
    const cell = thornRolls(player).getByRole("button", { name: /^DEX [^,]*, Dexterity save, answers the DM's request/ });
    await cell.scrollIntoViewIfNeeded();
    await cell.tap();
    const sticky = player.locator("[data-dice-last]");
    await sticky.locator("[data-result-label]").filter({ hasText: /^Dexterity save$/ }).waitFor();
    // Its roll has no label of its own, so what the line says takes the option's name too (LP27-A-BLOCK-3).
    await sticky.locator('[role="status"][aria-live="polite"]').filter({ hasText: /: Dexterity save/ }).waitFor({ state: "attached" });
    assert.equal(await sticky.getByRole("button", { name: "Again" }).count(), 0, "an answer cannot go again as it went");
    await shots.take(player, "dice-answer-header-line");
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("16. the DM's Aboleth at 390 x 844, at 100% and 130%: no roll option's words run past its button, the group save's among them, and none leaves the panel", async () => {
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    await ops!.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind: "monster", name: "Aboleth", size: "large", x: 2, y: 2, visibility: "all", disposition: "hostile", actor: { inline: { ...THORN_ACTOR, srdId: "aboleth" } } } });
    for (const scale of [1, 1.3]) {
      const label = `390 x 844 at ${Math.round(scale * 100)}%`;
      await dm.setViewportSize({ width: 390, height: 844 });
      await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(dm);
      await dm.getByRole("status", { name: "Connected" }).first().waitFor();
      await dm.locator(".konvajs-content").first().waitFor();
      await pressFit(dm);
      await tapCell(dm, bounds, { x: 2.5, y: 2.5 });
      const bar = dm.getByRole("dialog", { name: "Aboleth actions" });
      await (await barControl(bar, "Roll")).click();
      const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const options = sheet.locator("[data-roll-options]");
      const group = options.getByRole("button", { name: /^Group save, DC 16 WIS/ });
      await group.waitFor();
      assert.deepEqual(await overflowing(options), [], `${label}: words run past their buttons`);
      await group.scrollIntoViewIfNeeded();
      await shots.take(dm, `dice-aboleth-group-save-${Math.round(scale * 100)}`);
      await sheet.getByRole("button", { name: "Close Dice" }).click();
      await dm.keyboard.press("Escape");
    }
    await dm.setViewportSize({ width: 1280, height: 800 });
    await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("17. a critical Flame Tongue with its three riders under Max plus a roll: at 390 x 844 at 100% and 130% the header line keeps its total, its sum and Again whole and drops whole dice for a +N, and at 320 x 568 at 130% nothing on it is cut", async () => {
    await ops!.send({ t: "room.update", settings: { critRule: "maxPlusRoll" } });
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, rolls: [...THORN_STATS.rolls, LONG_WEAPON] } } });
    // 320 at 130% stands for a small iPhone with Safari's text made larger, which narrows the page as much. There the sum may go, whole.
    for (const [width, height, scale] of [[390, 844, 1], [390, 844, 1.3], [320, 568, 1.3]] as const) {
      const label = `${width} x ${height} at ${Math.round(scale * 100)}%`;
      await player.setViewportSize({ width, height });
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      const rolls = thornRolls(player);
      const name = LONG_WEAPON.name;
      // Longsword has a Divine Smite of its own, so the chips are found in this weapon's row.
      const row = namedRow(rolls.getByRole("button", { name: `Attack, ${name}`, exact: true }));
      for (const rider of ["Flame Tongue", "Divine Smite", "Hunter's Mark"]) {
        const chip = row.getByRole("button", { name: new RegExp(`^${rider}: add \\d+d\\d+ to the next damage`) });
        await chip.scrollIntoViewIfNeeded();
        await chip.tap();
      }
      await rolls.getByRole("button", { name: `Critical Hit for ${name}'s next damage` }).tap();
      const count = diceLines(playerSocket).length;
      await rolls.getByRole("button", { name: new RegExp(`^Damage, ${name}, Critical: max plus a roll`) }).tap();
      const line = await waitFor("the critical damage's line", () => diceLines(playerSocket).slice(count).find((l) => l.data.rolls[0]?.crit !== undefined)?.data ?? null);
      const sticky = player.locator("[data-dice-last]");
      await sticky.getByText(String(line.rolls[0]!.total), { exact: true }).waitFor();
      await settled(player);
      const sum = (await sticky.getByText(/^\(\d+ max \+ \d+\)$/).textContent())!;
      const keep = [String(line.rolls[0]!.total), "Again", ...(width === 390 ? [sum] : [])];
      assert.deepEqual(await headerFaults(sticky, keep), [], `${label}: the header line`);
      assert.deepEqual(await overflowing(player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-roll-options]')), [], `${label}: words run past their buttons`);
      await shots.take(player, `dice-long-crit-header-${width}-${Math.round(scale * 100)}`);
    }
    await ops!.send({ t: "room.update", settings: { critRule: "rollTwice" } });
    await player.setViewportSize({ width: 390, height: 844 });
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("18-readline. the line under the field is always held, so the quick dice never move as a reading, a refusal or nothing shows there, and no refusal is cut", async () => {
    const refusals: Record<string, string> = {
      dice: "101d6",
      sides: "1d1001",
      number: "d20+1001",
      keep: "2d6kh3",
      terms: Array.from({ length: 21 }, () => "1").join("+"),
      sign: "1d20+",
      long: `${Array.from({ length: 15 }, () => "100d1000").join("+")}`,
      label: `1d20 ${"x".repeat(61)}`,
      other: "xyz",
      unread: "2d6 fire + 1d8 cold + dQ acid with more",
      apart: "1d20+5 to hit, 2d6+3 slashing",
      list: "1d6 goblins, 1d4 wolves",
      slip: "1d8 cold + 2d6 bludgening",
      short: "100d100 drop the lowest and the highest 50",
      often: "4d6 drop lowest 100 times",
      twoD20: "10d20 Stealth best",
      type: "1d8+3 longsword of warning + 1d6 fire",
      flat: "1d6 cold + 1000 bludgeoning",
    };
    const blockedWords = ["Rolls are not sent from a preview.", "Rolling needs a connection.", FORMULA_ERRORS.mode];
    for (const [width, height, scale] of [[390, 844, 1], [390, 844, 1.3], [320, 568, 1.3], [320, 568, 1]] as const) {
      const label = `${width} x ${height} at ${Math.round(scale * 100)}%`;
      await player.setViewportSize({ width, height });
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      const d20 = player.locator('button[aria-label="Add a d20"]');
      const top = async () => (await d20.boundingBox())!.y;
      const empty = await top();
      const signs = player.locator("[data-dice-note]").getByText("> Advantage, < Disadvantage", { exact: true });
      const [signsBox, signsLine] = [(await signs.boundingBox())!, (await player.locator("[data-dice-note]").boundingBox())!];
      assert.ok(signsBox.x + signsBox.width <= signsLine.x + signsLine.width + 1 && signsBox.y + signsBox.height <= signsLine.y + signsLine.height + 1, `${label}: the empty field's line names both signs whole`);
      await shots.take(player, `dice-readline-empty-${width}-${Math.round(scale * 100)}`);
      await field(player).fill("1d20+5 Stealth >");
      await player.getByText("1d20+5 with Advantage, Stealth", { exact: true }).waitFor();
      assert.equal(await top(), empty, `${label}: a sign's reading holds the quick dice`);
      await field(player).fill("4d20+2d4");
      await player.getByText(/^4d20\+2d4: [\d,]+ to [\d,]+$/).waitFor();
      assert.equal(await top(), empty, `${label}: a reading holds the quick dice`);
      if (width === 390 && scale === 1) await shots.take(player, "dice-readline-reading");
      await field(player).fill("2d6+3 bludgening");
      const asked = player.locator("[data-dice-note]").getByText("Did you mean bludgeoning?", { exact: true });
      await asked.waitFor();
      const [question, line] = [(await asked.boundingBox())!, (await player.locator("[data-dice-note]").boundingBox())!];
      assert.ok(question.x + question.width <= line.x + line.width + 1 && question.y + question.height <= line.y + line.height + 1, `${label}: the question about a slip is whole`);
      assert.equal(await top(), empty, `${label}: a question holds the quick dice`);
      await shots.take(player, `dice-readline-asks-${width}-${Math.round(scale * 100)}`);
      await field(player).fill("1d20+");
      await field(player).press("Enter");
      await player.locator("[data-dice-note] [role=alert]").waitFor();
      assert.equal(await top(), empty, `${label}: a refusal holds the quick dice`);
      await field(player).fill("");
      assert.equal(await top(), empty, `${label}: an empty field holds the quick dice`);
      // Each refusal and each blocked note must fit its one line whole.
      const cut: string[] = [];
      for (const [name, text] of Object.entries(refusals)) {
        await field(player).fill(text);
        await field(player).press("Enter");
        const alert = player.locator("[data-dice-note] [role=alert]");
        await alert.waitFor();
        const sizes = await player.locator("[data-dice-note]").evaluate((el) => ({ need: (el as unknown as { scrollWidth: number }).scrollWidth, have: (el as unknown as { clientWidth: number }).clientWidth, words: el.textContent ?? "" }));
        if (name === "apart") await shots.take(player, `dice-readline-two-rolls-${width}-${Math.round(scale * 100)}`);
        if (sizes.need > sizes.have + 1) cut.push(`${name}: "${sizes.words}" needs ${sizes.need}, line is ${sizes.have}`);
        assert.equal(await top(), empty, `${label}: the ${name} refusal holds the quick dice`);
      }
      const noteWidths = await player.locator("[data-dice-note]").evaluate((el, words) => {
        type Box = { clientWidth: number; style: { fontSize: string; cssText: string }; textContent: string | null; getBoundingClientRect(): { width: number }; remove(): void };
        type Doc = { createElement(tag: string): Box; body: { append(e: Box): void } };
        const line = el as unknown as Box & { ownerDocument: Doc };
        const doc = line.ownerDocument;
        const probe = doc.createElement("span");
        probe.style.cssText = `position:absolute;white-space:nowrap;font-size:${line.style.fontSize}`;
        doc.body.append(probe);
        const out = words.map((w) => {
          probe.textContent = w;
          return { w, need: probe.getBoundingClientRect().width, have: line.clientWidth };
        });
        probe.remove();
        return out;
      }, blockedWords);
      for (const n of noteWidths) if (n.need > n.have + 1) cut.push(`note "${n.w}" needs ${Math.round(n.need)}, line is ${n.have}`);
      assert.deepEqual(cut, [], `${label}: words cut`);
      await field(player).fill("");
    }
    await player.setViewportSize({ width: 390, height: 844 });
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.deepEqual(playerConsole.errors, []);
  });

  test("ra-1. Pat rolls 1d20 at 390 x 844: the dice fly with no total in the header line, land on the chip's face within 1,100 ms, and no loop runs by 2.5 s", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await openDicePhone(player);
    await diceReady(player, playerSocket);
    await watchThrow(player);
    const line = await rollWithEnter(player, playerSocket, "1d20 ra-1");
    const w = await seen(player, "the total after the throw", (w) => w.totalAt !== null);
    assert.ok(w.canvasAt !== null, "the dice canvas showed");
    assert.equal(w.totalAtCanvas, false, "the header line held no total as the dice flew");
    const land = w.totalAt! - w.canvasAt!;
    assert.ok(land >= 900 && land <= 1_100, `the total showed ${Math.round(land)} ms after the dice`);
    const chip = await player.locator("[data-dice-last] [data-face]").first().textContent();
    assert.equal(chip, String(line.rolls[0]!.faces[0]));
    assert.equal(await landedFace(player), chip, "the die landed on the face its chip shows");
    // By 2.5 s the dice are gone, and the frame count stands still: no loop runs.
    await waitFor("2.5 s after the throw", () => js<boolean>(player, `return performance.now() - ${w.canvasAt} > 2_500 || null;`));
    const rest = (await stageHook(player))!;
    await player.waitForTimeout(400);
    const later = (await stageHook(player))!;
    assert.equal(rest.shown, false, "the canvas is hidden");
    assert.equal(later.frames, rest.frames, "frames were drawn after the throw ended");

    // A throw pictured as it lands: four d6 with their scrim.
    await watchThrow(player);
    await rollWithEnter(player, playerSocket, "4d6 ra-1");
    const four = await seen(player, "the four dice", (w) => w.canvasAt !== null);
    await waitFor("the landing", () => js<boolean>(player, `return performance.now() - ${four.canvasAt} > 1_150 || null;`));
    // The scrim stands until the dice fade at 1.8 s, whatever React drew in between.
    const scrim = await js<number>(player, `return Number(getComputedStyle(document.querySelector("[data-dice-tray]").firstElementChild).opacity);`);
    assert.ok(scrim > 0.9, `the scrim is at ${scrim} as the dice land`);
    // Square under the header line's straight edge, rounded at its foot (docs/design/design-v1-look-pass-2.md D37).
    const corners = await js<string[]>(player, `const s = getComputedStyle(document.querySelector("[data-dice-tray]").firstElementChild); return [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomLeftRadius];`);
    assert.deepEqual(corners.slice(0, 2), ["0px", "0px"], "the scrim rounds its top corners");
    assert.notEqual(corners[2], "0px", "the scrim's foot is rounded");
    await shots.take(player, "ra-landed-phone");
    await settled(player);
  });

  test("ra-2. under reduced motion the total shows at once and the canvas shows the landed dice, drawn once", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      await watchThrow(player);
      const line = await rollWithEnter(player, playerSocket, "1d20 ra-2");
      const w = await seen(player, "the total", (w) => w.totalAt !== null);
      assert.ok(w.canvasAt !== null, "the landed dice showed");
      assert.ok(Math.abs(w.totalAt! - w.canvasAt!) < 100, `the total showed ${Math.round(w.totalAt! - w.canvasAt!)} ms after the dice`);
      await player.waitForTimeout(600);
      const hook = (await stageHook(player))!;
      assert.equal(hook.frames, "1", "one frame, at rest");
      assert.equal(hook.landed, String(line.rolls[0]!.faces[0]));
      await shots.take(player, "ra-reduced-motion");
      await settled(player);
    } finally {
      await player.emulateMedia({ reducedMotion: null });
    }
  });

  test("ra-3. with no WebGL, with Low power and with the switch off, the total shows at once, no canvas is made and nothing is logged", async () => {
    // No WebGL: every WebGL context refused, in a page of Pat's own.
    const page = await playerContext.newPage();
    const quiet = new ConsoleWatch("pat-no-webgl");
    quiet.attach(page);
    try {
      await page.addInitScript(() => {
        const proto = (globalThis as unknown as { HTMLCanvasElement: { prototype: { getContext(type: string, ...rest: unknown[]): unknown } } }).HTMLCanvasElement.prototype;
        const real = proto.getContext;
        proto.getContext = function (this: unknown, type: string, ...rest: unknown[]) {
          return /webgl/.test(type) ? null : real.call(this, type, ...rest);
        };
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(page);
      // The dice's chunk loads in the background some seconds after the room does, so a roll after that is the real test.
      await page.waitForTimeout(3_000);
      await watchThrow(page);
      const before = diceLines(playerSocket).length;
      await field(page).fill("1d20 ra-3 no webgl");
      await field(page).press("Enter");
      await waitFor("the no WebGL line", () => diceLines(playerSocket).length > before || null);
      const w = await seen(page, "the total", (w) => w.totalAt !== null);
      assert.equal(w.canvasAt, null);
      assert.equal(await page.locator("[data-dice-stage]").count(), 0, "no canvas without WebGL");
      assert.deepEqual([...quiet.errors, ...quiet.warnings], [], "no console message without WebGL");
    } finally {
      await page.close();
    }

    // Low power, then the switch off: each read as the room loads, so the dice never load.
    for (const [key, value] of [["rvtt.lowPower", "on"], ["rvtt.rollAnimation", "off"]] as const) {
      await player.evaluate((kv) => localStorage.setItem(kv.key, kv.value), { key, value });
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      await player.waitForTimeout(3_000);
      const messages = playerConsole.errors.length + playerConsole.warnings.length;
      await watchThrow(player);
      await rollWithEnter(player, playerSocket, `1d20 ra-3 ${key}`);
      const w = await seen(player, "the total", (w) => w.totalAt !== null);
      assert.equal(w.canvasAt, null, `${key} ${value}: no throw`);
      assert.equal(await player.locator("[data-dice-stage]").count(), 0, `${key} ${value}: no canvas`);
      assert.equal(playerConsole.errors.length + playerConsole.warnings.length, messages, `${key} ${value}: no console message`);
      await player.evaluate((k) => localStorage.removeItem(k), key);
      // The switch's old "off" also hid Dice animation in the parts store as the room loaded (features/modules/store.ts migratedChoices), so that goes too.
      await player.evaluate(() => localStorage.removeItem("rvtt.features"));
    }
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("ra-4. a tap during a throw: Again shows the first result at once and rolls again, Recent rolls' second row sends its own roll, and the formula field takes focus", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await openDicePhone(player);
    const sticky = player.locator("[data-dice-last]");
    const again = sticky.getByRole("button", { name: "Again" });
    await diceReady(player, playerSocket);

    // The header line's Again during a throw.
    await watchThrow(player);
    const first = await rollLine(player, playerSocket, "1d20 ra-4 first");
    await seen(player, "the throw", (w) => w.canvasAt !== null);
    assert.equal(await player.locator(`[data-roll-row~="${first.id}"]`).count(), 0, "the row waits for the dice");
    const count = diceLines(playerSocket).length;
    await again.tap();
    const a = await seen(player, "the first result", (w) => w.newRowAt !== null && w.downAt !== null);
    assert.ok(a.downAt! - a.canvasAt! < 1_000, "the tap came while the dice flew");
    assert.ok(a.newRowAt! - a.downAt! < 400, `the first result showed ${Math.round(a.newRowAt! - a.downAt!)} ms after the tap`);
    assert.ok(a.newRowAt! < a.canvasAt! + 1_000, "before the dice would have landed");
    await player.locator(`[data-roll-row~="${first.id}"]`).waitFor({ state: "attached" });
    const rerolled = await waitFor("the roll again", () => diceLines(playerSocket).slice(count).at(-1) ?? null);
    assert.equal(rerolled.data.rolls[0]?.label, "ra-4 first");
    await settled(player);

    // Recent rolls' second row during a throw sends that row's roll.
    await rollWithEnter(player, playerSocket, "1d6+2 ra-4 older");
    await settled(player);
    await rollWithEnter(player, playerSocket, "1d8+1 ra-4 newer");
    await settled(player);
    const rows = player.getByRole("region", { name: "Dice" }).locator("[data-roll-row]");
    await rows.nth(1).scrollIntoViewIfNeeded();
    await watchThrow(player);
    await again.tap();
    await seen(player, "the throw of the newer roll", (w) => w.canvasAt !== null);
    const second = rows.nth(1).getByRole("button", { name: /^Roll again: / });
    assert.equal(await second.getAttribute("aria-label"), "Roll again: 1d6+2 ra-4 older", "the second row is the older roll while the newer one flies");
    const before = diceLines(playerSocket).length;
    await second.tap();
    const b = await watched(player);
    assert.ok(b.downAt! - b.canvasAt! < 1_000, "the tap came while the dice flew");
    const sent = await waitFor("the second row's roll", () => diceLines(playerSocket).slice(before).at(-1)?.data ?? null);
    assert.equal(sent.rolls[0]?.formula, "1d6+2");
    assert.equal(sent.rolls[0]?.label, "ra-4 older");
    await settled(player);

    // The formula field during a throw.
    await watchThrow(player);
    await again.tap();
    await seen(player, "the throw", (w) => w.canvasAt !== null);
    await field(player).tap();
    const c = await seen(player, "the result", (w) => w.totalAt !== null && w.downAt !== null);
    assert.ok(c.downAt! - c.canvasAt! < 1_000, "the tap came while the dice flew");
    assert.ok(c.totalAt! - c.downAt! < 400, "the result showed at once");
    assert.equal((await stageHook(player))?.shown, false, "the dice are gone");
    assert.equal(await js<string | null>(player, `return document.activeElement?.getAttribute("aria-label") ?? null;`), "Dice formula", "the field took focus");
    await field(player).blur();
  });

  test("ra-5. the tracker's Roll throws nothing, with Dice open in the pane above it", async (t) => {
    if (!(await needsWebGL(dm, t))) return;
    await openSideTab(dm, "Dice");
    await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
    await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
    const bar = dm.locator("[data-pane-bar]");
    await bar.getByRole("button", { name: / below$/ }).click();
    await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName("Initiative") }).click();
    const aboleth = Object.values(dmSocket.state!.tokens).find((tk) => tk.name === "Aboleth")!;
    await ops!.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: aboleth.id }] });
    // Dice above throws a roll of its own, so the pane can hold the dice.
    await diceReady(dm, dmSocket);
    await watchThrow(dm);
    const before = diceLines(dmSocket).length;
    // Roll sits beside the value box where the row has room, else in its options (combat.e2e.ts 5b).
    const roll = dm.getByRole("button", { name: /^Roll [+−-]\d+ Initiative for Aboleth$/ }).first();
    await dm.getByRole("button", { name: "Aboleth options" }).waitFor();
    if (!(await roll.isVisible())) await dm.getByRole("button", { name: "Aboleth options" }).click();
    await roll.click();
    const line = await waitFor("the initiative line", () => diceLines(dmSocket).slice(before).find((l) => l.data.rolls[0]?.label === "Initiative")?.data ?? null);
    assert.ok(line.rolls[0]!.total > 0);
    await dm.waitForTimeout(1_500);
    assert.equal((await watched(dm)).canvasAt, null, "the tracker's Roll threw dice");
    await shots.take(dm, "ra-tracker-roll-no-dice");
    await ops!.send({ t: "encounter.end" });
    await bar.getByRole("button", { name: "Close Initiative", exact: true }).click();
    await bar.waitFor({ state: "detached" });
  });

  test("ra-6. the DM's secret roll throws on the DM's computer, and Pat's phone makes no dice", async (t) => {
    if (!(await needsWebGL(dm, t))) return;
    await openSideTab(dm, "Dice");
    await openDicePhone(player);
    await watchThrow(dm);
    await watchThrow(player);
    const before = diceLines(playerSocket).length;
    await nextRoll(dm).secret.click();
    const line = await rollWithEnter(dm, dmSocket, "1d20+4 ra-6 secret");
    assert.equal(line.to, "dm");
    await seen(dm, "the DM's throw", (w) => w.canvasAt !== null);
    await waitFor("the bare line on Pat's phone", () => diceLines(playerSocket).slice(before).find((l) => l.data.by === run.dmId) ?? null);
    await player.waitForTimeout(1_500);
    assert.equal((await watched(player)).canvasAt, null, "Pat's phone threw the DM's secret roll");
    await settled(dm);
  });

  test("ra-7. Pat's attack makes the DM's toast lead with a d20 showing Pat's face", async () => {
    // The DM's Dice panel off screen, so Pat's roll toasts.
    await openSideTab(dm, "DM");
    await openDicePhone(player);
    const attack = thornRolls(player).getByRole("button", { name: /^Attack, Longsword$/ });
    await attack.scrollIntoViewIfNeeded();
    const count = diceLines(playerSocket).length;
    await attack.tap();
    const line = await waitFor("Longsword's roll", () => diceLines(playerSocket).slice(count).find((l) => l.data.rolls[0]?.label === "Longsword")?.data ?? null);
    const face = String(keptD20(line.rolls[0]!)!.face);
    const toast = dm.locator("[data-toast]").filter({ hasText: `Pat rolled ${line.rolls[0]!.total} for` }).filter({ hasText: "Longsword" });
    await toast.waitFor();
    const die = toast.locator("[data-toast-die]");
    assert.equal(await die.getAttribute("data-toast-die"), face);
    assert.equal(await die.locator("svg text").textContent(), face, "the icon shows Pat's face");
    assert.equal(await die.locator("svg").getAttribute("aria-hidden"), "true");
    await shots.take(dm, "ra-toast-d20");
    await settled(player);
  });

  test("ra-8. at 320 x 568 at 100% and 130%, a 20d6 throw and the dice set picker never scroll sideways, the tiles are 44 px, and the canvas is drawn at its screen size", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await player.setViewportSize({ width: 320, height: 568 });
    /** The "+N" disc's number against its disc, at each size. */
    const discs: number[] = [];
    for (const scale of [1, 1.3]) {
      const label = `320 x 568 at ${Math.round(scale * 100)}%`;
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      await diceReady(player, playerSocket);
      await watchThrow(player);
      await rollWithEnter(player, playerSocket, "20d6 ra-8");
      await seen(player, "the throw", (w) => w.canvasAt !== null);
      const hook = (await stageHook(player))!;
      assert.equal(await sideways(player, "[data-dice-last]"), 0, `${label}: the pane scrolls sideways during the throw`);
      const backing = hook.cssWidth * hook.ratio * hook.zoom;
      assert.ok(Math.abs(hook.width - backing) <= 1, `${label}: the canvas is ${hook.width} px wide, not ${backing} (${hook.cssWidth} CSS px, ratio ${hook.ratio}, zoom ${hook.zoom})`);
      // The "+N" disc's number is in the tray's own pixels, as the disc is, so it keeps one size inside it at every interface size (docs/design/design-v1-look-pass-2.md D37).
      const disc = await js<{ font: number; box: number } | null>(player, `const d = document.querySelector("[data-dice-more]"); if (!d) return null; return { font: parseFloat(getComputedStyle(d).fontSize), box: parseFloat(getComputedStyle(d).width) };`);
      assert.ok(disc, `${label}: 20d6 shows no +N disc`);
      discs.push(disc.font / disc.box);
      await shots.take(player, `ra-20d6-${Math.round(scale * 100)}`);
      await settled(player);
      const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      await sheet.getByRole("button", { name: "Close Dice" }).tap();
      await sheet.waitFor({ state: "detached" });
      // The closed sheet steps back off its Back entry a moment later (harness.ts openPage), which would close the next sheet too.
      await player.waitForTimeout(500);

      await player.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
      await player.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).tap();
      await player.getByRole("button", { name: /^This device/ }).tap();
      // This device's parts start folded: Rolls holds the dice sets.
      await openGroup(player.locator('dialog[data-rvtt-sheet][aria-label="Menu"]'), "Rolls");
      const tiles = player.locator("[data-dice-set]");
      await tiles.first().scrollIntoViewIfNeeded();
      assert.equal(await tiles.count(), 8);
      for (const box of await Promise.all((await tiles.all()).map((tile) => tile.boundingBox()))) {
        assert.ok(box && box.width >= 44 && box.height >= 44, `${label}: a tile is ${box?.width} x ${box?.height}`);
      }
      assert.equal(await sideways(player, "[data-dice-set]"), 0, `${label}: This device scrolls sideways`);
      await shots.take(player, `ra-dice-picker-${Math.round(scale * 100)}`);
      await player.keyboard.press("Escape");
    }
    assert.ok(Math.abs(discs[1]! / discs[0]! - 1) < 0.01, `the +N disc's number grows inside its disc: ${discs.map((d) => d.toFixed(3)).join(" at 100%, ")} at 130%`);
    await player.setViewportSize({ width: 390, height: 844 });
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("ra-9. a roll still in the air as Pat closes the Dice sheet lands as a toast", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await openDicePhone(player);
    await diceReady(player, playerSocket);
    await watchThrow(player);
    const line = await rollWithEnter(player, playerSocket, "1d20 ra-9");
    await seen(player, "the throw", (w) => w.canvasAt !== null);
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
    const w = await seen(player, "the close", (w) => w.downAt !== null);
    assert.ok(w.downAt! - w.canvasAt! < LAND_MS, "the sheet closed while the dice flew");
    await sheet.waitFor({ state: "detached" });
    await player.locator("[data-toast]").getByText(`Rolled ${line.rolls[0]!.total}: ra-9.`).waitFor();
    await shots.take(player, "ra-closed-mid-throw-toast");
  });

  test("ra-10. Escape during a throw shows the result and closes the Dice sheet in one event, so the result lands as a toast", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    let total: number | null = null;
    // The key must come while the dice fly. A slow runner tries again rather than test a roll that has landed.
    for (let attempt = 0; attempt < 3 && total === null; attempt++) {
      await openDicePhone(player);
      await watchThrow(player);
      const line = await rollWithEnter(player, playerSocket, `1d20 ra-10 ${attempt}`);
      const w = await seen(player, "the throw", (w) => w.canvasAt !== null);
      // Escape in the formula field only leaves the field, so the key goes to the header line's Again.
      await player.locator("[data-dice-last]").getByRole("button", { name: "Again" }).focus();
      const flying = await js<number>(player, `return performance.now() - ${w.canvasAt};`);
      if (flying > LAND_MS - 300) {
        await settled(player);
        continue;
      }
      await player.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });
      total = line.rolls[0]!.total;
      await player.locator("[data-toast]").getByText(`Rolled ${total}: ra-10 ${attempt}.`).waitFor();
    }
    assert.ok(total !== null, "Escape never came while the dice flew");
    await shots.take(player, "ra-escape-mid-throw-toast");
  });

  test("fu22b-rolling. a roll whose answer waits past 200 ms says \"Rolling…\" on the sticky line, in no live region, since the result's own says it once it lands (review LP2L3)", async () => {
    // Another of Pat's phones, whose rolls never leave it while `hold` is on, so the panel waits on an answer that never comes.
    const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    try {
      await context.addCookies(await playerContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("pat-held").attach(page);
      const route = { hold: false, held: 0 };
      await page.routeWebSocket(/\/ws\?room=/, (ws) => {
        const upstream = ws.connectToServer();
        ws.onMessage((m) => {
          if (route.hold && typeof m === "string" && m.includes('"dice.roll"')) route.held++;
          else upstream.send(m);
        });
        upstream.onMessage((m) => ws.send(m));
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(page);
      route.hold = true;
      await field(page).fill("1d20 Held");
      await field(page).press("Enter");
      await waitFor("the roll held on the phone", () => (route.held === 1 ? true : null));
      const rolling = page.locator("[data-dice-last]").getByText("Rolling…", { exact: true });
      await rolling.waitFor({ timeout: 3_000 });
      const live = await rolling.evaluate((el) => (el as unknown as { closest(s: string): { outerHTML: string } | null }).closest('[role="status"], [role="alert"], [aria-live]:not([aria-live="off"])')?.outerHTML.slice(0, 120) ?? null);
      assert.equal(live, null, `"Rolling…" is in a live region: ${live}`);
      await shots.take(page, "dice-rolling-held");
    } finally {
      await context.close();
    }
  });

  test("dpf1-d1. a one-roll pick sends its own mode, the result line says what the server rolled, and the panel's Adv and Secret stay pressed", async () => {
    await player.setViewportSize({ width: 390, height: 844 });
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      await openDicePhone(player);
      await setPanelModes(player, { adv: true, secret: true });
      const roll = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]').getByRole("button", { name: "Roll", exact: true });

      await field(player).fill("1d20+1 Normal pick");
      let line = await menuRoll(player, playerSocket, roll, /^Roll options for Dice formula$/, "Roll normally");
      assert.deepEqual([line.to, line.rolls[0]?.mode, line.rolls[0]?.cancelled], ["all", undefined, undefined], "Normal drops the pressed Adv and Secret for this roll, to a player's default, public");
      assert.equal(await resultWords(player), "Normal");
      assert.deepEqual(await nextRollOf(player), { adv: true, dis: false, secret: true }, "and leaves both pressed");

      await field(player).fill("1d20+2 Dis pick");
      line = await menuRoll(player, playerSocket, roll, /^Roll options for Dice formula$/, "Roll with Disadvantage");
      assert.deepEqual([line.to, line.rolls[0]?.mode], ["dm", "dis"], "Disadvantage in place of the pressed Adv, keeping the pressed Secret");
      assert.equal(await resultWords(player), "Disadvantage, Secret");
      assert.deepEqual(await nextRollOf(player), { adv: true, dis: false, secret: true });

      // Restrained gives Disadvantage on Dexterity saves: the menu's Advantage cancels it, and the line says so.
      const effectId = uuidv7();
      await ops!.send({ t: "actor.effect.add", target: { characterId: run.thornId }, effect: { id: effectId, key: "restrained" } });
      try {
        const save = thornRolls(player).getByRole("button", { name: /^DEX [^,]*, Dexterity save/ });
        await waitFor("Restrained on Pat's Thorn", () => playerSocket.state?.characters[run.thornId]?.actor.effects.some((e) => e.id === effectId) || null);
        await sleep(300);
        line = await menuRoll(player, playerSocket, save, /^Roll options for Dexterity save/, "Roll with Advantage");
        assert.deepEqual([line.rolls[0]?.mode, line.rolls[0]?.cancelled, line.to], [undefined, true, "dm"], "Advantage and Restrained's Disadvantage cancel");
        assert.equal(await resultWords(player), "Normal: Advantage and Disadvantage cancelled, Secret");
        line = await menuRoll(player, playerSocket, save, /^Roll options for Dexterity save/, "Roll normally");
        assert.deepEqual([line.rolls[0]?.mode, line.rolls[0]?.cancelled, line.to], ["dis", undefined, "all"], "Normal drops the pressed Adv, never Restrained");
        assert.equal(await resultWords(player), "Disadvantage");
      } finally {
        await ops!.send({ t: "actor.effect.remove", target: { characterId: run.thornId }, effectId });
      }
      assert.deepEqual(await nextRollOf(player), { adv: true, dis: false, secret: true }, "four picks pressed nothing and used nothing up");
      await shots.take(player, "dpf1-d1-result-words");
    } finally {
      await setPanelModes(player, { adv: false, secret: false });
      await player.emulateMedia({ reducedMotion: null });
    }
  });

  test("wx-ui-3. weather presets Disadvantage on Thorn's rolls only once his token stands on the weathered scene: heavy rain on Perception, strong wind on a ranged weapon and not a melee one, nothing with Weather rules on rolls off, and a roll sent with it rolls two dice", async () => {
    await player.setViewportSize({ width: 390, height: 844 });
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const weatherOn = (id: string) => playerSocket.state?.scenes[id]?.weather;
    const longbow = { id: "r-longbow", name: "Longbow", kind: "weapon", ability: "dex", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "piercing", mod: true }] };
    const javelin = { id: "r-javelin", name: "Javelin", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d6", type: "piercing", mod: true }] };
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, rolls: [...THORN_STATS.rolls, longbow, javelin] } } });
    const tokenId = uuidv7();
    try {
      await openDicePhone(player);
      const rolls = thornRolls(player);
      const perception = rolls.getByRole("button", { name: /^Perception/ });
      const bow = rolls.getByRole("button", { name: /^Attack[^,]*, Longbow/ });
      const sword = rolls.getByRole("button", { name: /^Attack[^,]*, Longsword/ });
      await ops!.send({ t: "scene.update", sceneId, patch: { weather: { kind: "rain", heavy: true, wind: "strong" } } });
      await waitFor("the weather on Pat's phone", () => weatherOn(sceneId)?.kind === "rain" || null);
      await sleep(300);
      assert.doesNotMatch((await perception.getAttribute("aria-label")) ?? (await perception.innerText()), /Heavy rain/, "Thorn has no token on the scene, so the rain does not bear on him");

      await ops!.send({ t: "token.create", token: { id: tokenId, sceneId, kind: "pc", name: "Thorn", size: "medium", x: 3, y: 3, visibility: "all", disposition: "ally", actor: { ref: run.thornId } } });
      await waitFor("Thorn's token on Pat's phone", () => playerSocket.state?.tokens[tokenId] ?? null);
      await waitFor("Perception names heavy rain", async () => (/Dis: Heavy rain/.test((await perception.getAttribute("aria-label")) ?? "") ? true : null));
      const names = async (button: Locator) => (await button.getAttribute("aria-label")) ?? (await button.innerText());
      await shots.take(player, "wx-ui-3-heavy-rain-strong-wind");
      // A thrown weapon's reminder and the bow's own Disadvantage, where the weapons' group shows them (WXB-3).
      await bow.scrollIntoViewIfNeeded();
      await sleep(200);
      await shots.take(player, "wxfix-dice-strong-wind");
      const WIND_NOTE = "Strong wind: Disadvantage on ranged attack rolls with weapons.";
      assert.match(await names(bow), /Dis: Strong wind/, "a ranged weapon takes strong wind's Disadvantage");
      assert.match(await bow.innerText(), /Dis/, "and shows it on its button");
      assert.doesNotMatch(await names(sword), /Dis: Strong wind/, "a melee weapon does not");
      const jav = rolls.getByRole("button", { name: /^Attack[^,]*, Javelin/ });
      assert.equal(await names(jav), `Attack, Javelin, ${WIND_NOTE}`, "a thrown weapon names the reminder, with no preset");
      await rolls.getByText(`Longbow Dis: Strong wind. ${WIND_NOTE}`, { exact: true }).waitFor();
      // The weapons' line and the bow's tag in line on a phone, at 100% and 130%.
      const lines: string[] = [];
      for (const scale of [1, 1.3]) {
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await player.goto(`${server.origin}/r/${run.roomId}`);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        await openDicePhone(player);
        for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
          await player.setViewportSize(size);
          await sleep(200);
          const weapons = rolls.getByRole("group", { name: "Actions", exact: true });
          await bow.scrollIntoViewIfNeeded();
          await sleep(200);
          lines.push(...alignmentLines(await measureAlignment(weapons), `weapons in strong wind ${size.width}x${size.height} ${Math.round(scale * 100)}%`));
        }
      }
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await player.setViewportSize({ width: 390, height: 844 });
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      assert.deepEqual(lines, [], "the weapons' line and the bow's tag out of line");

      const before = diceLines(playerSocket).length;
      await perception.tap();
      const sent = await waitFor("Perception's roll", () => diceLines(playerSocket).slice(before).find((l) => /Perception/.test(l.data.rolls[0]?.label ?? ""))?.data ?? null);
      assert.equal(sent.rolls[0]?.mode, "dis", "heavy rain's Disadvantage rolled two dice");
      assert.equal(sent.rolls[0]?.faces.length, 2);

      await ops!.send({ t: "scene.update", sceneId, patch: { weather: { kind: "rain", heavy: true, wind: "strong", rules: false } } });
      await waitFor("Perception without the rule", async () => (!/Dis: Heavy rain/.test(await names(perception)) && !/Dis: Strong wind/.test(await names(bow)) ? true : null));
    } finally {
      await ops!.send({ t: "scene.update", sceneId, patch: { weather: null } });
      await ops!.send({ t: "token.delete", tokenId }).catch(() => undefined);
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: THORN_STATS } });
    }
  });

  test("wxfix-r2-3. what patchy fog and Frightened remind Thorn's rolls of shows before he rolls, once under each group it bears on and under Initiative on his card, in line on a phone at 100% and 130% and at 1440 x 900", async () => {
    await player.setViewportSize({ width: 390, height: 844 });
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    const FOG = "Patchy fog: Lightly Obscured. Disadvantage on Perception checks that rely on sight.";
    const CHECKS = "Frightened: Disadvantage on ability checks while the source of fear is within line of sight.";
    const INITIATIVE = "Frightened: Disadvantage on Initiative, a Dexterity check, while the source of fear is within line of sight.";
    // Clear of the Large Aboleth test 16 leaves at (2,2): the board draws tokens of one layer in id order, so a tap on both picks either.
    const at = { x: 5, y: 3 };
    const tokenId = uuidv7();
    const effectId = uuidv7();
    const group = (rolls: Locator, name: string) => foldPart(rolls, name);
    // Said where a sighted player reads it before a tap, once in each group: never only in a button's name.
    const shown = async (rolls: Locator, where: string) => {
      const card = rolls.locator("[data-dice-card]");
      const saves = group(rolls, "Saves and checks");
      const skills = group(rolls, "Skills");
      for (const [inside, text, label] of [[skills, FOG, "fog under Skills"], [saves, CHECKS, "Frightened under Saves and checks"], [skills, CHECKS, "Frightened under Skills"], [card, INITIATIVE, "Frightened under Initiative"]] as const) {
        // A group's reminders share its one line, as an attacks group's do.
        const line = inside.locator("p").filter({ hasText: text });
        await line.first().waitFor();
        assert.equal(await line.count(), 1, `${where}: ${label} said once`);
        await line.scrollIntoViewIfNeeded();
        assert.ok(await line.isVisible(), `${where}: ${label} shows`);
      }
      assert.equal(await saves.locator("p").filter({ hasText: FOG }).count(), 0, `${where}: fog bears on no save and no ability check`);
    };
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await diceFoldsOpen(context);
    try {
      await ops!.send({ t: "token.create", token: { id: tokenId, sceneId, kind: "pc", name: "Thorn", size: "medium", ...at, visibility: "all", disposition: "ally", actor: { ref: run.thornId } } });
      await ops!.send({ t: "actor.effect.add", target: { characterId: run.thornId }, effect: { id: effectId, key: "frightened" } });
      await ops!.send({ t: "scene.update", sceneId, patch: { weather: { kind: "fog" } } });
      await waitFor("the fog on Pat's phone", () => playerSocket.state?.scenes[sceneId]?.weather?.kind === "fog" || null);
      await openDicePhone(player);
      const rolls = thornRolls(player);
      const perception = rolls.getByRole("button", { name: /^Perception/ });
      await waitFor("Perception names the fog", async () => ((await perception.getAttribute("aria-label"))?.includes(FOG) ? true : null));
      // Where the Skills start, the top of the list a player scrolls down to Perception.
      await rolls.getByRole("button", { name: /^Acrobatics/ }).scrollIntoViewIfNeeded();
      await sleep(200);
      await shots.take(player, "wxfix-r2-fog-skills");
      await rolls.getByRole("button", { name: /^Initiative/ }).scrollIntoViewIfNeeded();
      await sleep(200);
      await shots.take(player, "wxfix-r2-frightened-card");
      await shown(rolls, "390 x 844");

      // Each line in line with its group on a phone, at 100% and 130%.
      const lines: string[] = [];
      for (const scale of [1, 1.3]) {
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await player.goto(`${server.origin}/r/${run.roomId}`);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        await openDicePhone(player);
        for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
          const screen = `${size.width}x${size.height} ${Math.round(scale * 100)}%`;
          await player.setViewportSize(size);
          await sleep(200);
          await shown(rolls, screen);
          for (const [name, part] of [["card", rolls.locator("[data-dice-card]")], ["Saves and checks", group(rolls, "Saves and checks")], ["Skills", group(rolls, "Skills")]] as const) {
            await part.scrollIntoViewIfNeeded();
            await sleep(200);
            lines.push(...alignmentLines(await measureAlignment(part), `${name} in fog, Frightened, ${screen}`));
          }
        }
      }
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await player.setViewportSize({ width: 390, height: 844 });
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);

      // The DM's computer at 1440 x 900, Thorn picked on the map.
      await context.addCookies(await dmContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("dm-pick").attach(page);
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      await tapCell(page, bounds, at);
      await openSideTab(page, "Dice");
      const there = page.getByRole("tabpanel", { name: sideTabName("Dice") }).getByRole("region", { name: "Rolls for Thorn" });
      await shown(there, "1440 x 900");
      for (const [name, part] of [["card", there.locator("[data-dice-card]")], ["Saves and checks", group(there, "Saves and checks")], ["Skills", group(there, "Skills")]] as const) {
        await part.scrollIntoViewIfNeeded();
        await sleep(200);
        lines.push(...alignmentLines(await measureAlignment(part), `${name} in fog, Frightened, 1440x900 100%`));
      }
      await there.locator("p").filter({ hasText: FOG }).scrollIntoViewIfNeeded();
      await sleep(200);
      await shots.take(page, "wxfix-r2-fog-1440");
      assert.deepEqual(lines, [], "a reminder's line out of line");
    } finally {
      await context.close();
      await ops!.send({ t: "scene.update", sceneId, patch: { weather: null } });
      await ops!.send({ t: "actor.effect.remove", target: { characterId: run.thornId }, effectId }).catch(() => undefined);
      await ops!.send({ t: "token.delete", tokenId }).catch(() => undefined);
    }
  });

  test("dpf1-d2. Again's menu repeats a secret roll's formula with the chosen mode, still secret and with its label", async () => {
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      await openDicePhone(player);
      await setPanelModes(player, { adv: false, secret: true });
      const first = await rollWithEnter(player, playerSocket, "1d20+3 Perception");
      assert.equal(first.to, "dm");
      const again = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-dice-last]').getByRole("button", { name: "Again", exact: true });
      await focusStill(again);
      await player.keyboard.press("ContextMenu");
      const menu = rollMenu(player, /^Roll options for Again$/);
      await menu.waitFor();
      assert.equal(await menu.getByRole("menuitem", { name: "Roll secretly" }).getAttribute("aria-disabled"), "true", "a repeat keeps its recorded visibility");
      const before = diceLines(playerSocket).length;
      await menu.getByRole("menuitem", { name: "Roll with Disadvantage" }).click();
      const line = await waitFor("the repeat", () => diceLines(playerSocket).slice(before).at(-1)?.data ?? null);
      assert.deepEqual([line.to, line.rolls[0]?.mode, line.rolls[0]?.label], ["dm", "dis", "Perception"], "secret as recorded, Disadvantage, its own label");
      assert.match(line.rolls[0]!.formula, /^2d20kl1\+3$/, "the recorded 1d20+3 with Disadvantage");
      assert.equal(await resultWords(player), "Disadvantage, Secret");
      assert.deepEqual(await nextRollOf(player), { adv: false, dis: false, secret: false }, "the first roll used the pressed Secret, the repeat nothing");
    } finally {
      await setPanelModes(player, { adv: false, secret: false });
      await player.emulateMedia({ reducedMotion: null });
    }
  });

  test("dpf1-d3. the damage menu offers no Advantage, and its Secret sends a critical with its rider once, the Critical going as after a tap", async () => {
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      await openDicePhone(player);
      const rolls = thornRolls(player);
      const critical = rolls.getByRole("button", { name: "Critical Hit for Longsword's next damage", exact: true });
      // The Longsword's own rider: the long weapon of step 17 has one of the same name.
      const smite = namedRow(rolls.getByRole("button", { name: /^Attack, Longsword$/ })).getByRole("button", { name: "Divine Smite: add 2d8 to the next damage", exact: true });
      await critical.click();
      await smite.click();
      assert.equal(await critical.getAttribute("aria-pressed"), "true");
      assert.equal(await smite.getAttribute("aria-pressed"), "true");
      const damage = rolls.getByRole("button", { name: /^Damage, Longsword/ });
      await focusStill(damage);
      await player.keyboard.press("ContextMenu");
      const menu = rollMenu(player, /^Roll options for Damage, Longsword/);
      // No Roll normally either, with nothing pressed in the panel: a tap already rolls it so (D-261031-078).
      assert.deepEqual(await menu.getByRole("menuitem").allInnerTexts(), ["Roll secretly"], "no d20 choice for damage");
      const before = diceLines(playerSocket).length;
      await menu.getByRole("menuitem", { name: "Roll secretly" }).click();
      const line = await waitFor("the damage", () => diceLines(playerSocket).slice(before).at(-1)?.data ?? null);
      await sleep(400);
      assert.equal(diceLines(playerSocket).length, before + 1, "one damage line");
      assert.equal(line.to, "dm");
      assert.deepEqual(line.rolls.map((r) => [r.type, r.crit !== undefined, r.mode]), [["slashing", true, undefined], ["radiant", true, undefined]], "the weapon's and the rider's dice, both critical, no mode");
      await waitFor("the Critical let go", async () => ((await critical.getAttribute("aria-pressed")) === "false" ? true : null));
      if ((await smite.getAttribute("aria-pressed")) === "true") await smite.click();
    } finally {
      await player.emulateMedia({ reducedMotion: null });
    }
  });

  test("dpf1-d4. a pick the server refuses, one whose answer never comes, and one lost with its socket each leave the panel's Adv pressed", async () => {
    const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    try {
      await context.addCookies(await playerContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("pat-lost").attach(page);
      const route: { spoil: boolean; hold: boolean; held: number; socket: { close(): Promise<void> } | null } = { spoil: false, hold: false, held: 0, socket: null };
      await page.routeWebSocket(/\/ws\?room=/, (ws) => {
        const upstream = ws.connectToServer();
        route.socket = ws;
        ws.onMessage((m) => {
          if (typeof m === "string" && m.includes('"dice.roll"')) {
            if (route.hold) {
              route.held++;
              return;
            }
            // A die of no sides, which the server refuses in its own words.
            if (route.spoil) return upstream.send(m.replace(/"formula":"1d20/, '"formula":"1d0'));
          }
          upstream.send(m);
        });
        upstream.onMessage((m) => ws.send(m));
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(page);
      await setPanelModes(page, { adv: true, secret: false });
      const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const roll = sheet.getByRole("button", { name: "Roll", exact: true });
      const line = sheet.locator("[data-dice-last]");
      const pick = async (formula: string) => {
        await field(page).fill(formula);
        await focusStill(roll);
        await page.keyboard.press("ContextMenu");
        await rollMenu(page, /^Roll options for Dice formula$/).getByRole("menuitem", { name: "Roll with Disadvantage" }).click();
      };

      route.spoil = true;
      await pick("1d20+1 Refused");
      await line.getByRole("alert").waitFor();
      route.spoil = false;
      assert.deepEqual(await nextRollOf(page), { adv: true, dis: false, secret: false }, "a refusal left Adv pressed");

      route.hold = true;
      await pick("1d20+2 Held");
      await waitFor("the pick held", () => (route.held === 1 ? true : null));
      await line.getByText("Rolling…", { exact: true }).waitFor({ timeout: 3_000 });
      assert.deepEqual(await nextRollOf(page), { adv: true, dis: false, secret: false }, "a pick waiting on its answer left Adv pressed");
      // The socket goes with the pick unanswered. The page sends it again or finds it never landed, and either way takes nothing from the panel.
      await route.socket!.close();
      route.hold = false;
      await line.getByText(/^This may have happened|^\d/).first().waitFor({ timeout: 15_000 });
      assert.deepEqual(await nextRollOf(page), { adv: true, dis: false, secret: false }, "a pick lost with its socket left Adv pressed");
      await shots.take(page, "dpf1-d4-unknown");
    } finally {
      await context.close();
    }
  });

  test("fu42b-hidden. a group save rolled in the side panel and hidden before its answer: a toast says it, and shown again the page holds the results and says nothing more (HIDDEN-WATCHERS)", async () => {
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    const goblins = [{ id: uuidv7(), x: 6, y: 2 }, { id: uuidv7(), x: 8, y: 2 }];
    for (const [i, g] of goblins.entries()) {
      await ops!.send({ t: "token.create", token: { id: g.id, sceneId, kind: "monster", name: `Hidden goblin ${i + 1}`, size: "medium", x: g.x, y: g.y, visibility: "all", disposition: "hostile", actor: { inline: { ...THORN_ACTOR, srdId: "goblin-warrior" } } } });
    }
    // A second DM computer, its socket routed from the start so the save's roll can wait on the wire.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    try {
      await context.addCookies(await dmContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("dm-hidden").attach(page);
      const wire: { hold: boolean; held: string[]; up: WebSocketRoute | null } = { hold: false, held: [], up: null };
      await page.routeWebSocket(/\/ws\?room=/, (ws) => {
        const upstream = ws.connectToServer();
        wire.up = upstream;
        ws.onMessage((m) => {
          if (wire.hold && typeof m === "string" && m.includes('"dice.roll"')) wire.held.push(m);
          else upstream.send(m);
        });
        upstream.onMessage((m) => ws.send(m));
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      await tapCell(page, bounds, goblins[0]!);
      await page.keyboard.down("Shift");
      await tapCell(page, bounds, goblins[1]!);
      await page.keyboard.up("Shift");
      await page.getByRole("dialog", { name: "2 selected tokens" }).waitFor();
      await openSideTab(page, "Dice");
      const rolls = page.locator('section[aria-label="Group rolls"]');
      await rolls.waitFor();
      const toasts = () => page.locator("[data-toast]").filter({ hasText: /^Rolled / }).count();
      const before = await toasts();
      wire.hold = true;
      await rolls.getByRole("button", { name: "DEX save for 2", exact: true }).click();
      await waitFor("the save's roll held on the wire", () => (wire.held.length > 0 ? true : null), 10_000);
      const creatures = page.getByRole("group", { name: "Creatures" });
      await creatures.waitFor();
      await page.getByRole("button", { name: "Hide panels" }).click();
      await creatures.waitFor({ state: "hidden" });
      wire.hold = false;
      for (const m of wire.held.splice(0)) wire.up?.send(m);
      // The page's rows and its watcher of the roll are mounted but hidden, so they watch nothing and the toast says it.
      await waitFor("a toast for the roll nobody sees", async () => ((await toasts()) > before ? true : null), 5_000);
      const heard = (await toasts()) - before;
      await shots.take(page, "fu42b-hidden-group-save-toast");
      await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
      await creatures.waitFor();
      // Shown again, the page takes the results it deferred.
      await waitFor("both rows rolled", async () => ((await creatures.getByText(/^Rolled \d/).count()) === 2 ? true : null), 5_000);
      await sleep(600);
      assert.equal((await toasts()) - before, heard, "no second toast once shown");
      await shots.take(page, "fu42b-hidden-group-save-shown");
    } finally {
      await context.close();
      for (const g of goblins) await ops!.send({ t: "token.delete", tokenId: g.id }).catch(() => undefined);
    }
  });

  test("qe-1. a damage roll typed with no words offers no chips with nothing selected and one, Thorn, with Thorn alone selected, and Pat's toast of the DM's roll carries none (QOL audit Q2)", async () => {
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    qe.row = Math.min(12, bounds.h - 2);
    // A plain creature's numbers, with HP enough that no roll here kills it.
    const goblin = { ...THORN_ACTOR, hp: { cur: 30, max: 30, temp: 0 }, ac: 12 };
    await ops!.send({ t: "token.create", token: { id: qe.thorn, sceneId, kind: "pc", name: "Thorn", size: "medium", x: 8, y: qe.row, visibility: "all", disposition: "ally", actor: { ref: run.thornId } } });
    await ops!.send({ t: "token.create", token: { id: qe.lurker, sceneId, kind: "monster", name: "Lurker", size: "medium", x: 9, y: qe.row, visibility: "dm", disposition: "hostile", actor: { inline: goblin } } });
    await ops!.send({ t: "token.create", token: { id: qe.goblinA, sceneId, kind: "monster", name: "Goblin A", size: "medium", x: 6, y: qe.row, visibility: "all", disposition: "hostile", actor: { inline: goblin } } });
    await ops!.send({ t: "token.create", token: { id: qe.goblinB, sceneId, kind: "monster", name: "Goblin B", size: "medium", x: 3, y: qe.row, visibility: "all", disposition: "hostile", actor: { inline: goblin } } });
    await waitFor("the goblins on Pat's phone", () => playerSocket.state?.tokens[qe.goblinB] ?? null);
    // A second DM computer, its socket routed from the start so an apply can wait on the wire.
    qe.context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    await qe.context.addCookies(await dmContext.cookies(server.origin));
    qe.desk = await qe.context.newPage();
    qe.console.attach(qe.desk);
    qe.wire = await routedSocket(qe.desk);
    const { page } = qeDesk();
    await page.goto(`${server.origin}/r/${run.roomId}`);
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    await page.locator(".konvajs-content").first().waitFor();
    await closeAll(player);
    await player.setViewportSize({ width: 390, height: 844 });

    await openSideTab(page, "Dice");
    const last = page.locator("[data-dice-last]");
    const none = await rollWithEnter(page, dmSocket, "2d6");
    await last.getByText(String(none.rolls[0]!.total), { exact: true }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await last.locator("[data-apply-to]").count(), 0, "chips under a roll for no creature with nothing selected");

    await tapCell(page, bounds, { x: 8, y: qe.row });
    await page.getByRole("dialog", { name: "Thorn actions" }).waitFor();
    const one = await rollWithEnter(page, dmSocket, "2d6");
    await last.getByText(String(one.rolls[0]!.total), { exact: true }).waitFor();
    await last.getByRole("group", { name: "Apply to" }).waitFor();
    assert.deepEqual(await chipNames(last), ["Thorn"], "a roll for no creature offers the selection alone");
    assert.equal(await last.getByRole("button", { name: `Apply ${one.rolls[0]!.total} damage to Thorn`, exact: true }).count(), 1, "the chip's name");
    // A roll of the DM's that Pat sees comes to him as a toast with no chips: a player's chips are for his own rolls.
    const patToast = player.locator("[data-toast]").filter({ hasText: new RegExp(`Dana the DM rolled ${one.rolls[0]!.total}`) });
    await patToast.first().waitFor();
    assert.equal(await player.locator("[data-toast-sends], [data-apply-to]").count(), 0, "Pat's toast of the DM's roll carries chips");
    await shots.take(page, "qe-1-typed-roll-thorn-chip");
  });

  test("qe-2. a chip the server refuses says why under the roll and stays offered, and Thorn's HP stands (QOL audit Q2)", async () => {
    const { page, wire } = qeDesk();
    const last = page.locator("[data-dice-last]");
    const chip = last.getByRole("button", { name: /^Apply \d+ damage to Thorn$/ });
    const before = hpOf(qe.thorn);
    // An amount below 0, which the server's own check refuses in its words.
    wire.spoil = (frame) => (frame.includes('"t":"actor.hp"') ? frame.replace(/"amount":\d+/, '"amount":-1') : frame);
    await chipsReady(last);
    try {
      await chip.click();
      const said = last.locator("[data-apply-to] p");
      await said.waitFor();
      const words = (await said.innerText()).trim();
      assert.ok(words.length > 0 && words !== "Applied to Thorn.", `the row's words: ${words}`);
      assert.equal(await chip.count(), 1, "a refused chip left the row");
      assert.equal(hpOf(qe.thorn), before, "a refused apply changed Thorn's HP");
      await shots.take(page, "qe-2-refused-in-row");
    } finally {
      wire.spoil = null;
    }
  });

  test("qe-2b. a typed roll carries the damage type its words name, so its chip halves it on Thorn, who resists it; a double tap whose answer comes between its halves reads as one press; and a chip turned away while another waits keeps its words once that one lands", async () => {
    const { page, wire } = qeDesk();
    const bounds = dmSocket.state!.scenes[dmSocket.state!.meta.playerSceneId!]!.bounds;
    const last = page.locator("[data-dice-last]");
    const line = (words: string) => last.locator("[data-apply-to] p").filter({ hasText: words });
    const full = THORN_ACTOR.hp.max;
    /** A typed roll with its chips ready, and its total. Thorn is at full HP again. */
    const typed = async (text: string): Promise<number> => {
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.thorn }, change: { kind: "set", cur: full } });
      const { rolls } = await rollWithEnter(page, dmSocket, text);
      assert.equal(rolls[0]!.type, "slashing");
      await last.getByText(String(rolls[0]!.total), { exact: true }).waitFor();
      await chipsReady(last);
      return rolls[0]!.total;
    };
    const chip = (total: number, name: string) => last.getByRole("button", { name: new RegExp(`^(Apply|Applied) ${total} Slashing damage to ${name}$`) });
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, defenses: { slashing: "resistant" } } } });
    try {
      // The second half goes as soon as the page shows the hit, which has to be within a double tap's time of the first.
      let gap = Infinity;
      for (let i = 0; i < 5 && gap >= PRESS_AGAIN_MS; i++) {
        const total = await typed("4d6 slashing damage");
        const applies = sentOps(wire.sent, "actor.hp");
        gap = await chip(total, "Thorn").evaluate((el) => {
          const page = globalThis as unknown as { requestAnimationFrame(run: () => void): void };
          const button = el as unknown as { click(): void; getAttribute(name: string): string | null };
          const first = performance.now();
          button.click();
          return new Promise<number>((done) => {
            const look = () => {
              if (button.getAttribute("aria-disabled") !== "true") return page.requestAnimationFrame(look);
              button.click();
              done(performance.now() - first);
            };
            page.requestAnimationFrame(look);
          });
        });
        await waitFor("Thorn hurt by half the roll", () => (hpOf(qe.thorn) === full - Math.floor(total / 2) ? true : null));
        assert.equal(sentOps(wire.sent, "actor.hp"), applies + 1, "a double tap sent the damage twice");
      }
      assert.ok(gap < PRESS_AGAIN_MS, `the case under test: the answer came between two halves of a double tap, ${Math.round(gap)} ms apart`);
      await line("Applied to Thorn.").waitFor();
      await page.waitForTimeout(300);
      assert.equal((await last.locator("[data-apply-to] p").innerText()).trim(), "Applied to Thorn.", "the second half of a double tap spoke");
      await shots.take(page, "qe-2b-typed-type-and-double-tap");

      await page.keyboard.down("Shift");
      await tapCell(page, bounds, { x: 6, y: qe.row });
      await page.keyboard.up("Shift");
      const total = await typed("2d6 slashing damage");
      assert.deepEqual(await chipNames(last), ["Thorn", "Goblin A"]);
      const goblin = hpOf(qe.goblinA);
      wire.hold = /"t":"actor\.hp"/;
      try {
        await chip(total, "Thorn").click();
        await waitFor("the apply on the wire", () => (wire.held.length === 1 ? true : null));
        await chip(total, "Goblin A").click();
        await line("Already applying this roll.").waitFor();
      } finally {
        release(wire);
      }
      await waitFor("Thorn hurt", () => (hpOf(qe.thorn) === full - Math.floor(total / 2) ? true : null));
      await waitFor("Thorn's chip checked", async () => ((await chip(total, "Thorn").getAttribute("aria-disabled")) === "true" ? true : null));
      await pressSettled();
      assert.equal((await last.locator("[data-apply-to] p").innerText()).trim(), "Already applying this roll.", "the first chip's answer took the second's words");
      assert.equal(hpOf(qe.goblinA), goblin, "the chip that was turned away hit Goblin A");
      await shots.take(page, "qe-2b-turned-away-words-stay");
      await chip(total, "Goblin A").click();
      await line("Applied to Thorn and Goblin A.").waitFor();
      await waitFor("Goblin A hurt by the next press", () => (hpOf(qe.goblinA) === goblin - total ? true : null));
    } finally {
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: THORN_STATS } });
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.thorn }, change: { kind: "set", cur: full } });
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.goblinA }, change: { kind: "set", cur: 30 } });
    }
  });

  test("qe-2c. a typed roll that names a damage type and not the word damage has its chip under Apply to and in an HP entry, and a d20's has neither", async () => {
    const { page } = qeDesk();
    const bounds = dmSocket.state!.scenes[dmSocket.state!.meta.playerSceneId!]!.bounds;
    const last = page.locator("[data-dice-last]");
    await tapCell(page, bounds, { x: 6, y: qe.row });
    const win = page.getByRole("dialog", { name: "Goblin A actions" });
    await win.waitFor();
    const use = win.getByRole("button", { name: /^Use \d+ \((fire|cold)\)$/ });
    const typed = async (text: string): Promise<number> => {
      const { rolls } = await rollWithEnter(page, dmSocket, text);
      await last.getByText(String(rolls[0]!.total), { exact: true }).waitFor();
      return rolls[0]!.total;
    };
    try {
      await typed("1d20+3 cold");
      await page.waitForTimeout(300);
      assert.deepEqual([await last.locator("[data-apply-to]").count(), await use.count()], [0, 0], "a d20's roll offers itself as damage");

      let hp = hpOf(qe.goblinA);
      const first = await typed("2d6+3 fire");
      await chipsReady(last);
      assert.deepEqual(await chipNames(last), ["Goblin A"]);
      await last.getByRole("button", { name: `Apply ${first} Fire damage to Goblin A`, exact: true }).click();
      await waitFor("Goblin A hurt by the chip", () => (hpOf(qe.goblinA) === hp - first ? true : null));

      hp = hpOf(qe.goblinA);
      const second = await typed("2d6+3 fire");
      await win.getByRole("button", { name: `Use ${second} (fire)`, exact: true }).click();
      await shots.take(page, "qe-2c-typed-fire");
      await win.getByRole("button", { name: "Damage", exact: true }).first().click();
      await waitFor("Goblin A hurt by the entry", () => (hpOf(qe.goblinA) === hp - second ? true : null));
    } finally {
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.goblinA }, change: { kind: "set", cur: 30 } });
    }
  });

  test("qe-2d. two damage types typed roll both, each with its type, as one damage with one chip; dice that cannot be read roll nothing and say so; and dmg says damage", async () => {
    const { page } = qeDesk();
    const last = page.locator("[data-dice-last]");
    const note = page.locator("[data-dice-note]");
    const full = THORN_ACTOR.hp.max;
    const bounds = dmSocket.state!.scenes[dmSocket.state!.meta.playerSceneId!]!.bounds;
    await tapCell(page, bounds, { x: 8, y: qe.row });
    await page.getByRole("dialog", { name: "Thorn actions" }).waitFor();
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, defenses: { fire: "immune" } } } });
    await ops!.send({ t: "actor.hp", target: { tokenId: qe.thorn }, change: { kind: "set", cur: full } });
    try {
      await field(page).fill("2d6 fire + 1d8 cold");
      assert.equal(await note.textContent(), "2d6 Fire + 1d8 Cold: 3 to 20", "both parts read before the roll");
      await shots.take(page, "qe-2d-both-read");
      const { rolls } = await rollWithEnter(page, dmSocket, "2d6 fire + 1d8 cold");
      assert.deepEqual(rolls.map((r) => [r.formula, r.type]), [["2d6", "fire"], ["1d8", "cold"]]);
      const [fire, cold] = rolls.map((r) => r.total) as [number, number];
      await last.getByText(String(fire + cold), { exact: true }).waitFor();
      await chipsReady(last);
      await shots.take(page, "qe-2d-both-rolled");
      await last.getByRole("button", { name: `Apply ${fire} Fire damage + ${cold} Cold damage to Thorn`, exact: true }).click();
      await waitFor("Thorn, immune to Fire, hurt by the Cold alone", () => (hpOf(qe.thorn) === full - cold ? true : null));

      const before = diceLines(dmSocket).length;
      for (const [text, words] of [["1d20+5 to hit, 2d6+3 slashing", "Two rolls. Roll the d20 first."], ["1d6 goblins, 1d4 wolves", "Roll these one at a time."], ["2d6 fire + 1d8 cld", "Did you mean cold?"], ["4d6 keep 3", "Keep: 4d6kh3. Drop: 4d6dl1."], ["2d6 fire + dX cold", "Not understood: + dX cold"]] as const) {
        await field(page).fill(text);
        await field(page).press("Enter");
        await note.getByRole("alert").waitFor();
        assert.equal((await note.innerText()).trim(), words);
        assert.equal(await field(page).inputValue(), text, "the words stay to be put right");
        await page.waitForTimeout(PRESS_AGAIN_MS);
      }
      await shots.take(page, "qe-2d-not-understood");
      assert.equal(diceLines(dmSocket).length, before, "nothing rolled");

      // A slip of a type is asked about before the roll, which goes out as typed.
      await field(page).fill("2d6 frie");
      assert.equal((await note.innerText()).replace(/\s+/g, " ").trim(), "Did you mean fire? 2d6, frie: 2 to 12");
      await shots.take(page, "qe-2d-did-you-mean");
      const frie = (await rollWithEnter(page, dmSocket, "2d6 frie")).rolls;
      assert.deepEqual(frie.map((r) => [r.formula, r.label, r.type]), [["2d6", "frie", undefined]]);
      const stats = (await rollWithEnter(page, dmSocket, "4d6, drop the lowest one")).rolls;
      assert.deepEqual(stats.map((r) => [r.formula, r.label]), [["4d6kh3", undefined]], "the lowest die is dropped");

      const save = (await rollWithEnter(page, dmSocket, "1d20+3 save vs 8d6 fire")).rolls;
      assert.deepEqual(save.map((r) => [r.formula, r.label, r.type]), [["1d20+3", "save vs 8d6 fire", undefined]], "dice that only say what the save is for");
      await last.getByText("save vs 8d6 fire", { exact: true }).waitFor();

      const named = (await rollWithEnter(page, dmSocket, "1d10 force + 1d6 necrotic hex")).rolls;
      assert.deepEqual(named.map((r) => [r.formula, r.label, r.type]), [["1d10", "Force and Necrotic damage (hex), Force", "force"], ["1d6", "Force and Necrotic damage (hex), Necrotic", "necrotic"]], "a word after a type names its dice");
      const [force, necrotic] = named.map((r) => r.total) as [number, number];
      await last.getByRole("button", { name: `Apply ${force} Force damage + ${necrotic} Necrotic damage to Thorn`, exact: true }).waitFor();
      await page.getByRole("button", { name: `Use ${force + necrotic} (Force and Necrotic damage, hex)`, exact: true }).waitFor();
      await shots.take(page, "qe-2d-named-part");

      await field(page).fill("1d8+3 longsword + 2d6 sneak attack");
      assert.equal(await note.textContent(), "1d8+3+2d6, longsword, sneak attack: 6 to 23", "added dice with no damage type read as one sum");
      const sum = (await rollWithEnter(page, dmSocket, "1d8+3 longsword + 2d6 sneak attack")).rolls;
      assert.deepEqual(sum.map((r) => [r.formula, r.label, r.type, r.faces.length]), [["1d8+3+2d6", "longsword, sneak attack", undefined, 3]]);
      await last.getByText("longsword, sneak attack", { exact: true }).waitFor();
      await shots.take(page, "qe-2d-sum");

      const plain = (await rollWithEnter(page, dmSocket, "2d6+3 Fire dmg")).rolls[0]!;
      assert.equal(plain.type, "fire");
      await last.getByRole("button", { name: `Apply ${plain.total} Fire damage to Thorn`, exact: true }).waitFor();
    } finally {
      await field(page).fill("");
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: THORN_STATS } });
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.thorn }, change: { kind: "set", cur: full } });
    }
  });

  test("crit-1. in a fight a critical attack's Critical waits for its damage, through the turn's later Attack, Again and shared attack and through Next, and each of them a round later takes it back", async () => {
    const { page } = qeDesk();
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    const last = page.locator("[data-dice-last]");
    const rolls = page.getByRole("region", { name: "Rolls for Thorn" });
    const attack = rolls.getByRole("button", { name: /^Attack, Longsword$/ });
    const critical = rolls.getByRole("button", { name: "Critical Hit for Longsword's next damage", exact: true });
    // Critical on 18 to 20, so the few critical attacks this needs come soon. The DM rolls them, since a player may roll only 20 at once.
    const stats = { ...THORN_STATS, critOn: 18 as const };
    const cass = { character: uuidv7(), token: uuidv7() };
    const [thornTurn, goblinTurn] = [uuidv7(), uuidv7()];
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats } });
    await ops!.send({ t: "character.create", character: { id: cass.character, name: "Cass", size: "medium", ownerIds: [], actor: THORN_ACTOR, level: 5, stats } });
    await ops!.send({ t: "token.create", token: { id: cass.token, sceneId, kind: "pc", name: "Cass", size: "medium", x: 7, y: qe.row, visibility: "all", disposition: "ally", actor: { ref: cass.character } } });
    await ops!.send({ t: "encounter.start", entries: [{ id: thornTurn, tokenId: qe.thorn, value: 20 }, { id: goblinTurn, tokenId: qe.goblinA, value: 10 }] });
    await ops!.send({ t: "encounter.next" });
    try {
      const nextTurn = page.locator("header[data-rvtt-topbar]").getByRole("button", { name: "Next turn", exact: true });
      const next = async (to: string) => {
        await nextTurn.click();
        await waitFor("the next turn", () => (dmSocket.state?.encounter?.activeEntryId === to ? true : null));
        await pressSettled();
      };
      const aRoundLater = async () => {
        await next(goblinTurn);
        await next(thornTurn);
      };
      await nextTurn.waitFor();
      await waitFor("the wider range on the DM's computer", () => (dmSocket.state?.characters[run.thornId]?.stats?.critOn === 18 ? true : null));

      /** The critical attacks whose damage is still to roll. */
      let waiting = 0;
      let rolled = 0;
      const chipIs = (when: string, on = waiting > 0) => waitFor(`the Critical ${on ? "on" : "off"} ${when}`, async () => ((await critical.getAttribute("aria-pressed")) === String(on) ? true : null));
      const newLine = async (what: string, press: Locator): Promise<DiceLine> => {
        // The DM may roll 100 at once, then two a second.
        if (++rolled > 80) await sleep(600);
        const before = diceLines(dmSocket).length;
        await press.click();
        return waitFor(`the line of ${what}`, () => diceLines(dmSocket).slice(before).at(-1)?.data ?? null);
      };
      const swings = {
        Attack: () => newLine("the Attack", attack),
        Again: () => newLine("Again", last.getByRole("button", { name: "Again", exact: true })),
        "the shared attack": async () => {
          await page.keyboard.down("Shift");
          await tapCell(page, bounds, { x: 7, y: qe.row });
          await page.keyboard.up("Shift");
          const shared = page.locator('section[aria-label="Group rolls"]').getByRole("group", { name: "Longsword for 2", exact: true });
          const line = await newLine("the shared attack", shared.getByRole("button", { name: /^Longsword for 2(, |$)/ }));
          assert.equal(line.rolls.length, 2, "Thorn's and Cass's");
          await tapCell(page, bounds, { x: 8, y: qe.row });
          await attack.waitFor();
          return line;
        },
      };
      /** One attack, with the chip read after it, and whether it was a critical of Thorn's alone. */
      const swing = async (how: keyof typeof swings): Promise<boolean> => {
        const line = await swings[how]();
        assert.equal(line.rolls[0]!.label, "Longsword");
        const crit = line.rolls.length === 1 && line.rolls[0]!.faces[0]! >= 18;
        if (crit) waiting++;
        await chipIs(`after ${how} rolled ${line.rolls.map((r) => r.faces[0]).join(" and ")}`);
        return crit;
      };
      const criticalAttack = async () => {
        for (let i = 0; i < 150; i++) if (await swing("Attack")) return;
        assert.fail("no critical attack in 150");
      };
      /** Damage rolls until one is plain: a critical one for each critical attack that waits, then the next hit's own. */
      const damages = async () => {
        for (;;) {
          const crit = waiting > 0;
          const line = await newLine("the damage", rolls.getByRole("button", { name: crit ? /^Damage, Longsword, Critical/ : /^Damage, Longsword$/ }));
          assert.deepEqual(line.rolls.map((r) => [r.formula, r.crit !== undefined]), [[crit ? "2d8+3" : "1d8+3", crit]]);
          if (!crit) return;
          waiting--;
          await chipIs("after its damage");
        }
      };

      await criticalAttack();
      for (const how of ["Again", "the shared attack", "Attack"] as const) await swing(how);
      await critical.scrollIntoViewIfNeeded();
      await shots.take(page, "crit-1-waits-through-the-turn");
      await damages();

      await criticalAttack();
      await next(goblinTurn);
      await chipIs("after Next");
      await damages();
      await next(thornTurn);

      for (const how of ["Attack", "Again", "the shared attack"] as const) {
        do {
          await criticalAttack();
          await aRoundLater();
          await chipIs("on his next turn");
          waiting = 0;
        } while (await swing(how));
        await damages();
      }

      await critical.click();
      await newLine("the attack under a Critical pressed by hand", attack);
      await waitFor("the row at rest", async () => ((await attack.getAttribute("aria-busy")) === null ? true : null));
      await chipIs("pressed by hand", true);
      await aRoundLater();
      await newLine("his next turn's attack", attack);
      await waitFor("the row at rest", async () => ((await attack.getAttribute("aria-busy")) === null ? true : null));
      await chipIs("a round later, pressed by hand", true);
      await critical.scrollIntoViewIfNeeded();
      await shots.take(page, "crit-1-by-hand");
      const doubled = await newLine("the critical damage", rolls.getByRole("button", { name: /^Damage, Longsword, Critical/ }));
      assert.ok(doubled.rolls[0]!.crit !== undefined, "and doubles the damage");
      await chipIs("after the damage", false);
    } finally {
      await ops!.send({ t: "encounter.end" });
      await ops!.send({ t: "token.delete", tokenId: cass.token });
      await ops!.send({ t: "character.delete", characterId: cass.character });
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, critOn: null } } });
      // Pat's phone tells of each roll, and the next steps read its toasts.
      await waitFor("Pat's toasts gone", async () => ((await player.locator("[data-toast]").count()) === 0 ? true : null), 30_000);
    }
  });

  test("qe-3. Pat's Longsword damage toasts on the DM's computer with Apply to naming Thorn's enemies nearest first, the hidden Lurker among them: held on the wire, the toast stays with its chip busy and the others off, and a tap on its words closes nothing; taken, it closes with Goblin A's HP down by the roll; refused, it stays and says why (QOL audit Q2)", async () => {
    const { page, wire } = qeDesk();
    // Toasts come while the Dice panel is not on screen.
    await openSideTab(page, "Initiative");
    const toast = (total: number) => page.locator("[data-toast]").filter({ hasText: new RegExp(`^Pat rolled ${total} for (Thorn, )?Longsword damage`) });
    const total = await patDamage();
    const shown = toast(total);
    await shown.getByRole("group", { name: "Apply to" }).waitFor();
    const names = await chipNames(shown);
    assert.deepEqual(names.slice(0, 3), ["Lurker", "Goblin A", "Goblin B"], `the toast's chips: ${names.join(", ")}`);
    assert.ok(!names.includes("Thorn"), "the roller among his own chips");
    const chip = shown.getByRole("button", { name: `Apply ${total} Slashing damage to Goblin A`, exact: true });
    const before = hpOf(qe.goblinA);
    const applies = sentOps(wire.sent, "actor.hp");
    wire.hold = /"t":"actor\.hp"/;
    try {
      await chip.click();
      await waitFor("the apply on the wire", () => (wire.held.length === 1 ? true : null));
      await waitFor("the toast's chip busy", async () => ((await chip.getAttribute("aria-busy")) === "true" ? true : null), 3_000);
      for (const name of names.filter((n) => n !== "Goblin A")) assert.equal(await shown.getByRole("button", { name: new RegExp(`to ${name}$`) }).isDisabled(), true, `${name}'s chip takes a tap while another waits`);
      // The words close a toast, but not one that waits.
      await shown.getByRole("button", { name: /^Pat rolled/ }).click();
      await page.waitForTimeout(400);
      assert.equal(await shown.count(), 1, "the toast closed while its chip waited");
      await shots.take(page, "qe-3-toast-busy");
    } finally {
      release(wire);
    }
    await shown.waitFor({ state: "detached" });
    await waitFor("Goblin A hurt by the roll", () => (hpOf(qe.goblinA) === before - total ? true : null));
    assert.equal(sentOps(wire.sent, "actor.hp"), applies + 1, "more than one apply went");

    const again = await patDamage();
    const refused = toast(again);
    await refused.getByRole("group", { name: "Apply to" }).waitFor();
    wire.spoil = (frame) => (frame.includes('"t":"actor.hp"') ? frame.replace(/"amount":\d+/, '"amount":-1') : frame);
    try {
      await refused.getByRole("button", { name: `Apply ${again} Slashing damage to Goblin B`, exact: true }).click();
      await refused.getByRole("alert").waitFor();
      assert.ok((await refused.getByRole("alert").innerText()).trim().length > 0, "the refusal says nothing");
      assert.equal(await refused.count(), 1, "a refused toast closed");
      await shots.take(page, "qe-3-toast-refused");
    } finally {
      wire.spoil = null;
    }
    await refused.getByRole("button", { name: /^Pat rolled/ }).click();
    await refused.waitFor({ state: "detached" });
  });

  test("qe-3b. Goblin A's HP entry applies Pat's roll, and then the toast's chip for Goblin A sends nothing, says so and keeps the toast, whose chip for Goblin B still applies and closes it", async () => {
    const { page, wire } = qeDesk();
    const bounds = dmSocket.state!.scenes[dmSocket.state!.meta.playerSceneId!]!.bounds;
    await openSideTab(page, "Initiative");
    await tapCell(page, bounds, { x: 6, y: qe.row });
    const win = page.getByRole("dialog", { name: "Goblin A actions" });
    await win.waitFor();
    const [a, b] = [hpOf(qe.goblinA), hpOf(qe.goblinB)];
    const total = await patDamage();
    const toast = page.locator("[data-toast]").filter({ hasText: new RegExp(`^Pat rolled ${total} for (Thorn, )?Longsword damage`) });
    await toast.getByRole("group", { name: "Apply to" }).waitFor();
    // By its roller: the DM's own last damage has a Use too, which can be for the same amount.
    const uses = win.getByRole("button", { name: new RegExp(`^Use ${total} \\(Pat's `) });
    const offered = await uses.count();
    await uses.first().click();
    await win.getByRole("button", { name: "Damage", exact: true }).first().click();
    await waitFor("Goblin A hurt by the entry", () => (hpOf(qe.goblinA) === a - total ? true : null));
    // The entry offers an amount until the page has its own answer that it applied. The socket read above may hear of it first, and the toast's chip would then send.
    await waitFor("the page knows the roll as applied", async () => ((await uses.count()) < offered ? true : null));
    const applies = sentOps(wire.sent, "actor.hp");
    await toast.getByRole("button", { name: `Apply ${total} Slashing damage to Goblin A`, exact: true }).click();
    await toast.getByText("Already applied to Goblin A. Type the amount in its HP entry to apply it again.").waitFor();
    await page.waitForTimeout(400);
    assert.equal(await toast.count(), 1, "the toast closed on a creature its roll already hit");
    assert.equal(sentOps(wire.sent, "actor.hp"), applies, "the toast's chip sent the roll to Goblin A again");
    await shots.take(page, "qe-3b-toast-already-applied");
    await toast.getByRole("button", { name: `Apply ${total} Slashing damage to Goblin B`, exact: true }).click();
    await toast.waitFor({ state: "detached" });
    await waitFor("Goblin B hurt by the toast", () => (hpOf(qe.goblinB) === b - total ? true : null));
    assert.equal(hpOf(qe.goblinA), a - total, "Goblin A was hit twice");
  });

  test("qe-3c. with the Dice panel on screen Pat's damage still toasts with Apply to, beside the panel and over none of it, and his attack, which nothing applies, does not (LP103-DICE-OPEN)", async () => {
    const { page } = qeDesk();
    await openSideTab(page, "Dice");
    const dice = page.locator("[data-dice-panel]");
    await dice.waitFor();
    const before = diceLines(playerSocket).length;
    await openDicePhone(player);
    await thornRolls(player).getByRole("button", { name: /^Attack, Longsword$/ }).tap();
    await waitFor("Pat's attack", () => (diceLines(playerSocket).length > before ? true : null));
    const total = await patDamage();
    const toast = page.locator("[data-toast]").filter({ hasText: new RegExp(`^Pat rolled ${total} for (Thorn, )?Longsword damage`) });
    await toast.getByRole("group", { name: "Apply to" }).waitFor();
    assert.equal(await page.locator("[data-toast]").filter({ hasText: /^Pat rolled \d+ for (Thorn, )?Longsword(?! damage)/ }).count(), 0, "the attack toasted over the panel that shows it");
    const [at, panel] = [(await toast.boundingBox())!, (await dice.boundingBox())!];
    assert.ok(at.x + at.width <= panel.x || at.x >= panel.x + panel.width || at.y + at.height <= panel.y || at.y >= panel.y + panel.height, `the toast stands over the panel: ${JSON.stringify({ at, panel })}`);
    await shots.take(page, "qe-3c-toast-beside-the-panel");
    const was = hpOf(qe.goblinB);
    await toast.getByRole("button", { name: `Apply ${total} Slashing damage to Goblin B`, exact: true }).click();
    await toast.waitFor({ state: "detached" });
    await waitFor("Goblin B hurt by the toast", () => (hpOf(qe.goblinB) === was - total ? true : null));
  });

  test("qe-4. at 480 x 320 at 130%, where an open sheet stands over the whole screen, Pat's damage toast stands in the sheet as one row with its chips hidden, and a tap shows it whole with them (QOL audit Q2)", async () => {
    const { page } = qeDesk();
    const open = async (scale: number, size: { width: number; height: number }) => {
      await page.setViewportSize(size);
      await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(page);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
    };
    await open(1.3, { width: 480, height: 320 });
    try {
      await closeAll(page);
      await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
      await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).click();
      await page.locator('dialog[data-rvtt-sheet][aria-label="Chat"]').waitFor();
      await closeAll(player);
      const total = await patDamage();
      const row = page.locator('[data-toast-form="row"]').filter({ has: page.getByRole("button", { name: new RegExp(`^Pat rolled ${total} for (Thorn, )?Longsword damage`) }) });
      await row.waitFor();
      // Mounted and hidden in the one row, which has no room for them.
      const sends = row.locator("[data-toast-sends]");
      assert.equal(await sends.count(), 1, "the row's chips are not mounted");
      assert.equal(await sends.isVisible(), false, "the one row shows its chips");
      await shots.take(page, "qe-4-toast-row");
      await row.getByRole("button", { name: /^Pat rolled/ }).click();
      const whole = page.locator('[data-toast-form="whole"]');
      await whole.locator("[data-toast-sends]").getByRole("button", { name: /to Goblin A$/ }).waitFor();
      assert.ok(await whole.locator("[data-toast-sends]").isVisible(), "the whole toast hides its chips");
      await shots.take(page, "qe-4-toast-whole");
      await whole.getByRole("button", { name: "Close", exact: true }).click();
    } finally {
      await closeAll(page);
      await open(1, { width: 1280, height: 800 });
    }
  });

  test("qe-5. with Players can apply damage and healing on, Pat's chips under his own Longsword damage name the goblins nearest Thorn and never the hidden Lurker; a chip closes the Dice sheet and fills Goblin A's HP entry with the roll and its preview, sending nothing until Apply (QOL audit Q2, D-261106-174)", async () => {
    await ops!.send({ t: "room.update", settings: { playersApplyDamage: true } });
    try {
      await waitFor("the setting on Pat's phone", () => playerSocket.state?.meta.settings.playersApplyDamage || null);
      const total = await patDamage();
      const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const last = sheet.locator("[data-dice-last]");
      await chipsReady(last);
      const names = await chipNames(last);
      assert.deepEqual(names.slice(0, 2), ["Goblin A", "Goblin B"], `Pat's chips: ${names.join(", ")}`);
      assert.ok(!names.includes("Lurker"), "Pat's chips name the hidden Lurker");
      assert.equal(playerSocket.everSaw(qe.lurker), false, "the hidden Lurker reached Pat's phone");
      const sent = playerSocket.sent.length;
      const before = hpOf(qe.goblinA);
      await js(player, `globalThis.focused = []; document.addEventListener("focusin", ({ target }) => focused.push(target.getAttribute("aria-label") || target.id || target.textContent.slice(0, 40) || target.tagName), true);`);
      await last.getByRole("button", { name: `Fill ${total} Slashing damage for Goblin A`, exact: true }).tap();
      await sheet.waitFor({ state: "hidden" });
      const entry = player.getByLabel("HP change", { exact: true }).first();
      await waitFor("the entry filled", async () => ((await entry.inputValue()) === String(total) ? true : null));
      await player.getByText(`${total} Slashing damage`).first().waitFor();
      // A phone keeps the keyboard down.
      const focus = await js<string>(player, `return \`focus went to \${focused.join(", then ") || "nothing"}, with a \${matchMedia("(pointer: coarse)").matches ? "coarse" : "fine"} pointer\`;`);
      assert.equal(await entry.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement), false, `the filled field took focus on a phone: ${focus}`);
      await player.waitForTimeout(400);
      assert.equal(sentOps(playerSocket.sent.slice(sent), "actor.hp"), 0, "the chip sent the damage before Damage was pressed");
      await shots.take(player, "qe-5-pat-chip-filled");
      await player.getByRole("button", { name: "Damage", exact: true }).first().tap();
      await waitFor("Goblin A hurt by Pat's Damage", () => (hpOf(qe.goblinA) === before - total ? true : null));
    } finally {
      await ops!.send({ t: "room.update", settings: { playersApplyDamage: false } });
    }
  });

  test("qe-5b. a chip for a party member's character token is checked once Damage lands, so a second tap fills nothing and says so (LP34-HP-1)", async () => {
    const wren = { character: uuidv7(), token: uuidv7() };
    await ops!.send({ t: "room.update", settings: { playersApplyDamage: true } });
    try {
      const sceneId = dmSocket.state!.meta.playerSceneId!;
      await ops!.send({ t: "character.create", character: { id: wren.character, name: "Wren", size: "medium", ownerIds: [], actor: THORN_ACTOR, level: 3, stats: THORN_STATS } });
      await ops!.send({ t: "token.create", token: { id: wren.token, sceneId, kind: "pc", name: "Wren", size: "medium", x: 7, y: qe.row, visibility: "all", disposition: "ally", actor: { ref: wren.character } } });
      await waitFor("Wren on Pat's phone", () => playerSocket.state?.tokens[wren.token] ?? null);
      await closeAll(player);
      const total = await patDamage();
      const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const last = sheet.locator("[data-dice-last]");
      await chipsReady(last);
      const fill = last.getByRole("button", { name: `Fill ${total} Slashing damage for Wren`, exact: true });
      assert.ok((await chipNames(last)).includes("Wren"), "Wren's chip is offered before Damage");
      const before = hpOf(wren.token);
      await fill.tap();
      await sheet.waitFor({ state: "hidden" });
      await player.getByRole("button", { name: "Damage", exact: true }).first().tap();
      await waitFor("Wren hurt by Pat's Damage", () => (hpOf(wren.token) === Math.max(0, before - total) ? true : null));
      await openDicePhone(player);
      await last.getByText(String(total), { exact: true }).first().waitFor();
      await chipsReady(last);
      const done = last.getByRole("button", { name: `Applied ${total} Slashing damage to Wren`, exact: true });
      assert.equal(await done.getAttribute("aria-disabled"), "true", "Wren's chip is not checked after Damage landed");
      assert.equal(await fill.count(), 0, "a second tap could fill Wren again");
      const sent = playerSocket.sent.length;
      // Forced, since a tap waits for a control that is not aria-disabled, and the checked chip answers all the same.
      await done.tap({ force: true });
      await last.getByText("Already applied to Wren. Type the amount in its HP entry to apply it again.").first().waitFor();
      assert.ok(await sheet.isVisible(), "a tap on a checked chip left the Dice panel to fill an entry");
      assert.equal(sentOps(playerSocket.sent.slice(sent), "actor.hp"), 0, "a tap on a checked chip sent damage");
    } finally {
      await ops!.send({ t: "room.update", settings: { playersApplyDamage: false } });
      await closeAll(player);
      await ops!.send({ t: "token.delete", tokenId: wren.token }).catch(() => undefined);
      await ops!.send({ t: "character.delete", characterId: wren.character }).catch(() => undefined);
    }
  });

  test("qe-6. with the setting off, Pat's own damage roll offers no chips (QOL audit Q2)", async () => {
    await waitFor("the setting off on Pat's phone", () => (playerSocket.state?.meta.settings.playersApplyDamage === false ? true : null));
    await closeAll(player);
    const total = await patDamage();
    const last = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-dice-last]');
    await last.getByText(String(total), { exact: true }).waitFor();
    await player.waitForTimeout(400);
    assert.equal(await last.locator("[data-apply-to]").count(), 0, "chips for a player with the setting off");
    try {
      assert.deepEqual(qe.console.errors, [], "the routed DM computer logged errors");
    } finally {
      await closeAll(player);
      await qe.context?.close();
      qe.context = null;
      qe.desk = null;
      for (const id of [qe.thorn, qe.lurker, qe.goblinA, qe.goblinB]) await ops!.send({ t: "token.delete", tokenId: id }).catch(() => undefined);
    }
  });

  test("trh-0. the token screen's room: Vex for Pat, a short Sprite and a goblin for the DM, and the DM's panel groups folded", async () => {
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    await ops!.send({ t: "character.create", character: { id: trh.vexId, name: "Vex", size: "medium", ownerIds: [run.patId], actor: THORN_ACTOR, level: 3, stats: THORN_STATS } });
    await ops!.send({ t: "monster.create", monster: { ...SPRITE_BLOCK, id: trh.sprite.monster, name: "Sprite" } });
    const inline = { ...THORN_ACTOR, hp: { cur: 7, max: 7, temp: 0 }, ac: 12, initBonus: 2 };
    await ops!.send({ t: "token.create", token: { id: trh.sprite.token, sceneId, kind: "monster", name: "Sprite", size: "small", ...trh.sprite.at, visibility: "all", disposition: "hostile", actor: { inline: { ...inline, monsterId: trh.sprite.monster } } } });
    await ops!.send({ t: "token.create", token: { id: trh.bramble.token, sceneId, kind: "monster", name: "Bramble", size: "medium", ...trh.bramble.at, visibility: "all", disposition: "hostile", actor: { inline: { ...THORN_ACTOR, srdId: "goblin-warrior" } } } });
    await waitFor("Vex on Pat's phone", () => playerSocket.state?.characters[trh.vexId]?.stats ?? null);
    await waitFor("the Sprite on the DM's page", () => dmSocket.state?.tokens[trh.sprite.token] ?? null);
    await dm.evaluate((v) => localStorage.setItem("rvtt.tokenPanelFolds", v), SHORT_PANEL);
    await closeAll(dm);
    await dm.setViewportSize({ width: 1440, height: 900 });
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await dm.locator(".konvajs-content").first().waitFor();
    await closeAll(player);
    await player.setViewportSize({ width: 390, height: 844 });
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("trh-1. Pat taps DEX, Check, on Thorn's page at 390 x 844: the line goes in at the pane's top with anchoring off and the box still, the dice fly from the box, and the total lands on the chip's face within 1,100 ms", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await warmDice(player, playerSocket);
    const sheet = await characterPage(player, run.thornId, "Thorn");
    assert.equal(await headerOf(sheet).count(), 0, "no header before a roll");
    const box = abilityBox(sheet, "Dexterity");
    // It stands under the parts a turn needs, so the page scrolls to it before anything is watched.
    await box.scrollIntoViewIfNeeded();
    await sleep(300);
    await watchHeader(box);
    const count = diceLines(playerSocket).length;
    await pickRow(player, sheet, "Dexterity", /^Dexterity check/);
    const line = await waitFor("the check's line", () => diceLines(playerSocket).slice(count).at(-1)?.data ?? null);
    const mid = await headerSeen(player, "the dice in the air", (w) => w.canvasAt !== null);
    assert.equal(mid.canvasIn, "own", "the dice hang in the panel's own tray");
    assert.equal(mid.totalAtCanvas, false, "the header held no total as the dice flew");
    assert.ok(mid.anchorOff, "the host turned the scroller's anchoring off for the insert");
    const header = headerOf(sheet);
    const pane = await scrollerOf(box);
    const top = (await header.boundingBox())!;
    assert.ok(top.y <= pane.top + 1 && top.y + top.height > pane.top, `the line sits at the pane's top: ${top.y} in a pane from ${pane.top}`);
    await shots.take(player, "trh-1-thorn-mid-throw");
    const w = await headerSeen(player, "the total", (w) => w.totalAt !== null);
    const land = w.totalAt! - w.canvasAt!;
    assert.ok(land >= 700 && land <= 1_100, `the total showed ${Math.round(land)} ms after the dice`);
    assert.ok(w.canvasGoneAt === null || w.canvasGoneAt >= w.totalAt!, "the dice stayed until the total showed");
    const chip = await header.locator("[data-face]").first().textContent();
    assert.equal(chip, String(line.rolls[0]!.faces[0]));
    assert.equal(await landedFace(player), chip, "the die landed on the face its chip shows");
    await settled(player);
    const after = await headerWatched(player);
    assert.ok(after.maxDrift <= 1, `the DEX box moved ${after.maxDrift} px`);
    assert.equal((await scrollerOf(box)).anchor, "auto", "anchoring is back on after the insert");
    assert.deepEqual(alignmentLines(await measureAlignment(header), "trh-1 390 x 844"), [], "the line is aligned");
    await shots.take(player, "trh-1-thorn-landed");
  });

  test("trh-1b. in a phone sheet its content does not fill, the line goes in and the sheet keeps its height, the box stays, and the whole throw plays", async (t) => {
    // A tall phone, since every stat block outgrows a 390 x 844 sheet: here the Sprite's panel, its HP and its block open, leaves room under it.
    const context = await browser.newContext({ viewport: { width: 390, height: 3000 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    try {
      await context.addCookies(await dmContext.cookies(server.origin));
      const page = await context.newPage();
      const quiet = new ConsoleWatch("dm-phone");
      quiet.attach(page);
      const socket = new SocketWatch("dm-phone");
      await socket.attach(context, page);
      if (!(await needsWebGL(page, t))) return;
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.evaluate((v) => localStorage.setItem("rvtt.tokenPanelFolds", v), SHORT_PANEL);
      await reopenRoom(page);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      await warmDice(page, socket);
      const panel = await tokenPanel(page, "Sprite", trh.sprite.at);
      const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Token"]');
      const size = async () => ({ height: (await sheet.boundingBox())!.height });
      await sleep(400);
      const before = await size();
      const box = abilityBox(panel, "Dexterity");
      const room = await sheet.locator("[data-pane-body]").first().evaluate((el) => {
        // The body's children end this far over its foot, since `scrollHeight` never reads below the box's own height.
        const e = el as unknown as { getBoundingClientRect(): { bottom: number }; lastElementChild: { getBoundingClientRect(): { bottom: number } } };
        return e.getBoundingClientRect().bottom - e.lastElementChild.getBoundingClientRect().bottom;
      });
      assert.ok(room > 49, `the content leaves ${room} px of the sheet empty, under the line's own height`);
      await watchHeader(box);
      await pickRow(page, panel, "Dexterity", /^Dexterity check/);
      const w = await headerSeen(page, "the total", (w) => w.totalAt !== null);
      const after = await size();
      const pane = await scrollerOf(box);
      assert.ok(Math.abs(after.height - before.height) <= 0.5, `the sheet changed its height for the line: ${before.height} then ${after.height} px`);
      assert.ok(pane.scrollTop > 40, `the content did not scroll by the line: ${pane.scrollTop} px`);
      assert.ok(w.maxDrift <= 1, `the box moved ${w.maxDrift} px`);
      assert.equal(w.canvasIn, "own", "the dice threw in the sheet's tray");
      assert.ok(w.canvasGoneAt === null || w.canvasGoneAt >= w.totalAt!, "the line did not end the throw before its total");
      assert.ok(w.totalAt! - w.canvasAt! >= 700, `the throw played to its landing: ${Math.round(w.totalAt! - w.canvasAt!)} ms`);
      await shots.take(page, "trh-1b-short-content");
      assert.deepEqual(quiet.errors, []);
    } finally {
      await context.close();
    }
  });

  test("trh-2. at 320 x 568 at 130% on Thorn's page and at 1440 x 900 on a monster's panel the box stays, the line and tray stay inside the pane and nothing scrolls sideways, and on a 3840 x 2160 screen the short panel's foot spacer makes room", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    try {
      await closeAll(player);
      await player.setViewportSize({ width: 320, height: 568 });
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await warmDice(player, playerSocket);
      const sheet = await characterPage(player, run.thornId, "Thorn");
      const box = abilityBox(sheet, "Dexterity");
      await box.scrollIntoViewIfNeeded();
      await watchHeader(box);
      await pickRow(player, sheet, "Dexterity", /^Dexterity check/);
      await headerSeen(player, "the dice in the air", midThrow);
      const header = headerOf(sheet);
      const tray = header.locator("[data-dice-tray]");
      const inPane = [...(await containmentLines(header, "trh-2 320 line")), ...(await containmentLines(tray, "trh-2 320 tray"))];
      await shots.take(player, "trh-2-thorn-320-130-mid-throw");
      const w = await headerSeen(player, "the total", (w) => w.totalAt !== null);
      assert.equal(w.canvasIn, "own");
      await settled(player);
      assert.ok((await headerWatched(player)).maxDrift <= 1, `320 x 568 at 130%: the DEX box moved ${(await headerWatched(player)).maxDrift} px`);
      assert.deepEqual(inPane, [], "the line and the tray stay inside the pane");
      assert.equal(await sideways(player, "[data-block-header]"), 0, "the sheet never scrolls sideways");
      assert.deepEqual(alignmentLines(await measureAlignment(header), "trh-2 320 x 568 at 130%"), [], "the line is aligned");
      await shots.take(player, "trh-2-thorn-320-130-landed");
    } finally {
      await closeAll(player);
      await player.setViewportSize({ width: 390, height: 844 });
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
    }

    // The DM's Sprite at 1440 x 900.
    await warmDice(dm, dmSocket);
    let panel = await tokenPanel(dm, "Sprite", trh.sprite.at);
    let box = abilityBox(panel, "Dexterity");
    await box.scrollIntoViewIfNeeded();
    await watchHeader(box);
    await pickRow(dm, panel, "Dexterity", /^Dexterity check/, "click");
    await headerSeen(dm, "the dice in the air", midThrow);
    const header = headerOf(panel);
    const tray = [...(await containmentLines(header, "trh-2 1440 line")), ...(await containmentLines(header.locator("[data-dice-tray]"), "trh-2 1440 tray"))];
    const w = await headerSeen(dm, "the total", (w) => w.totalAt !== null);
    assert.equal(w.canvasIn, "own");
    await settled(dm);
    assert.ok((await headerWatched(dm)).maxDrift <= 1, `1440 x 900: the DEX box moved ${(await headerWatched(dm)).maxDrift} px`);
    assert.deepEqual(tray, [], "the line and the tray stay inside the pane");
    assert.equal(await sideways(dm, "[data-block-header]"), 0, "the panel never scrolls sideways");
    assert.deepEqual(alignmentLines(await measureAlignment(header), "trh-2 1440 x 900"), [], "the line is aligned");
    await shots.take(dm, "trh-2-sprite-1440-landed");

    // On a 3840 x 2160 screen the Sprite's folded panel, with its HP and its block, is shorter than its pane, so the scroll that keeps the box still needs the foot spacer's room.
    try {
      await dm.setViewportSize({ width: 3840, height: 2160 });
      await tokenPanel(dm, "Bramble", trh.bramble.at);
      panel = await tokenPanel(dm, "Sprite", trh.sprite.at);
      box = abilityBox(panel, "Dexterity");
      await sleep(300);
      const short = await scrollerOf(box);
      assert.ok(short.scrollHeight <= short.clientHeight, `the panel is shorter than its pane: ${JSON.stringify(short)}`);
      await watchHeader(box);
      await pickRow(dm, panel, "Dexterity", /^Dexterity save/, "click");
      await headerSeen(dm, "the total", (w) => w.totalAt !== null);
      await settled(dm);
      const after = await scrollerOf(box);
      assert.ok(after.spacer > 0, `the foot spacer took the shortfall: ${after.spacer} px`);
      assert.ok(after.scrollTop > 0, "and the pane scrolled by the line");
      assert.ok((await headerWatched(dm)).maxDrift <= 1, `3840 x 2160: the DEX box moved ${(await headerWatched(dm)).maxDrift} px`);
      await shots.take(dm, "trh-2-sprite-3840-spacer");
    } finally {
      await dm.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("trh-3. two panels on a computer, Dice below the Token panel: a block roll throws and decorates in the token panel only, a Dice panel roll in the Dice panel only, and the Dice panel's going mid-throw leaves the block's throw to land", async (t) => {
    if (!(await needsWebGL(dm, t))) return;
    await warmDice(dm, dmSocket);
    const panel = await tokenPanel(dm, "Sprite", trh.sprite.at);
    const tabs = dm.getByRole("tablist", { name: "Panels" });
    const bar = dm.locator("[data-pane-bar]");
    if ((await bar.count()) === 0) {
      await tabs.locator('[role="tab"][aria-haspopup="menu"]').click();
      await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
      await dm.getByRole("menu", { name: "More panels" }).waitFor({ state: "detached" });
    }
    const below = async (name: string) => {
      await bar.getByRole("button", { name: / below$/ }).click();
      await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName(name) }).click();
      await dm.getByRole("group", { name: `${name} below`, exact: true }).waitFor();
    };
    try {
      await below("Dice");
      const dice = dm.getByRole("group", { name: "Dice below", exact: true });
      const box = abilityBox(panel, "Dexterity");
      await box.scrollIntoViewIfNeeded();
      // A block roll: the canvas, the scrim and any ring in the token panel's tray, none in the Dice panel's.
      await watchHeader(box);
      await pickRow(dm, panel, "Dexterity", /^Dexterity save/, "click");
      const block = await headerSeen(dm, "the block's total", (w) => w.totalAt !== null);
      assert.equal(block.canvasIn, "own", "the block's dice hang in the token panel");
      assert.ok(block.ownDecor, "its scrim is in the token panel's tray");
      assert.equal(block.foreignDecor, false, "the Dice panel's tray drew nothing");
      await shots.take(dm, "trh-3-block-roll-beside-dice");
      await settled(dm);
      const headerText = await headerOf(panel).locator("[data-block-header-row]").innerText();
      // A Dice panel roll: the reverse, and the token panel's header unchanged.
      await watchHeader(box);
      const count = diceLines(dmSocket).length;
      await field(dice).fill("1d20 trh-3");
      await field(dice).press("Enter");
      await waitFor("the Dice panel's roll", () => (diceLines(dmSocket).length > count ? true : null));
      const panelRoll = await headerSeen(dm, "the Dice panel's dice", (w) => w.canvasAt !== null);
      assert.equal(panelRoll.canvasIn, "dice", "the Dice panel's dice hang in its own tray");
      await settled(dm);
      const seen = await headerWatched(dm);
      assert.equal(seen.ownDecor, false, "the token panel's tray drew nothing");
      assert.equal(await headerOf(panel).locator("[data-block-header-row]").innerText(), headerText, "the token panel's header is unchanged");
      // The Dice panel goes mid-throw, the pane under it swapped for another so the token pane keeps its size: the block's dice still land.
      await watchHeader(box);
      await pickRow(dm, panel, "Dexterity", /^Dexterity check/, "click");
      await headerSeen(dm, "the block's dice in the air", midThrow);
      await below("Initiative");
      await dice.waitFor({ state: "detached" });
      const landed = await headerSeen(dm, "the block's total", (w) => w.totalAt !== null);
      assert.ok(landed.canvasGoneAt === null || landed.canvasGoneAt >= landed.totalAt!, "the block's throw went on to its landing");
      assert.ok(landed.totalAt! - landed.canvasAt! >= 700, `the dice flew ${Math.round(landed.totalAt! - landed.canvasAt!)} ms`);
      await settled(dm);
    } finally {
      if ((await bar.count()) > 0) {
        for (const name of ["Close Initiative", "Close Dice"]) await dm.getByRole("button", { name, exact: true }).click({ timeout: 2_000 }).catch(() => undefined);
        await bar.waitFor({ state: "detached", timeout: 3_000 }).catch(() => undefined);
      }
    }
  });

  test("trh-4. mid-throw on the DM's computer: a tap on another box shows the result and opens its list, another token selected gives one toast and a panel with no line, and Hide then show gives one toast and keeps the line, silent", async (t) => {
    if (!(await needsWebGL(dm, t))) return;
    await warmDice(dm, dmSocket);
    let panel = await tokenPanel(dm, "Sprite", trh.sprite.at);
    let box = abilityBox(panel, "Dexterity");
    await box.scrollIntoViewIfNeeded();
    // A tap on another box: the total at once, and the box's list opens.
    await watchHeader(box);
    await pickRow(dm, panel, "Dexterity", /^Dexterity check/, "click");
    const mid = await headerSeen(dm, "the dice in the air", midThrow);
    await abilityBox(panel, "Strength").click();
    const tapped = await js<number>(dm, "return performance.now();");
    await dm.getByRole("menu", { name: "Strength rolls" }).waitFor();
    const shown = await headerSeen(dm, "the total", (w) => w.totalAt !== null, 2_000);
    assert.ok(shown.totalAt! - mid.canvasAt! < 900, `the tap showed the total at once, ${Math.round(shown.totalAt! - mid.canvasAt!)} ms into the throw`);
    assert.ok(shown.totalAt! <= tapped + 50, "by the tap's click");
    await dm.keyboard.press("Escape");
    await dm.getByRole("menu", { name: "Strength rolls" }).waitFor({ state: "detached" });
    await settled(dm);

    // Another token selected mid-throw: the panel unmounts, so one toast says the roll nobody saw, and the new panel has no line.
    const toasts = (label: RegExp) => dm.locator("[data-toast]").filter({ hasText: label }).count();
    await watchHeader(box);
    await pickRow(dm, panel, "Wisdom", /^Wisdom check/, "click");
    await headerSeen(dm, "the dice in the air", midThrow);
    // No Escape first: a key in the panel would end the throw itself.
    const bramble = await tokenPanel(dm, "Bramble", trh.bramble.at, false);
    await waitFor("the unseen roll's toast", async () => ((await toasts(/Wisdom check/)) > 0 ? true : null), 5_000);
    await sleep(500);
    assert.equal(await toasts(/Wisdom check/), 1, "one own-roll toast");
    assert.equal(await headerOf(bramble).count(), 0, "the new token's panel has no line");

    // Hide mid-throw, then show: one toast, and the line kept, saying nothing more.
    panel = await tokenPanel(dm, "Sprite", trh.sprite.at);
    box = abilityBox(panel, "Dexterity");
    await box.scrollIntoViewIfNeeded();
    await watchHeader(box);
    await pickRow(dm, panel, "Charisma", /^Charisma check/, "click");
    await headerSeen(dm, "the dice in the air", midThrow);
    await dm.getByRole("button", { name: "Hide panels" }).click();
    await panel.waitFor({ state: "hidden" });
    await waitFor("the hidden roll's toast", async () => ((await toasts(/Charisma check/)) > 0 ? true : null), 5_000);
    await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    await panel.waitFor();
    const header = headerOf(panel);
    await header.locator("[data-result-label]").filter({ hasText: /Charisma check/ }).waitFor();
    await sleep(600);
    assert.equal(await toasts(/Charisma check/), 1, "one toast, and none more once shown");
    const said = (await header.locator('[role="status"], [role="alert"]').allInnerTexts()).filter((t) => t.trim() !== "");
    assert.deepEqual(said, [], "the line shown again says nothing");
    await shots.take(dm, "trh-4-shown-again");
  });

  test("trh-5. a second roll moves nothing and throws, folding the block keeps the line, and closing the panel or going to Vex's page leaves no line", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await warmDice(player, playerSocket);
    const sheet = await characterPage(player, run.thornId, "Thorn");
    // A first roll, if the page has none, so the step's roll is a second one.
    if ((await headerOf(sheet).count()) === 0) {
      await pickRow(player, sheet, "Dexterity", /^Dexterity check/);
      await headerOf(sheet).locator("[data-result-label]").waitFor();
      await settled(player);
    }
    const box = abilityBox(sheet, "Dexterity");
    // The resting sheet cuts Wisdom's box by a few px, which the press would scroll in by itself.
    await abilityBox(sheet, "Wisdom").scrollIntoViewIfNeeded();
    const before = await scrollerOf(box);
    await watchHeader(box);
    await pickRow(player, sheet, "Wisdom", /^Wisdom check/);
    const w = await headerSeen(player, "the second roll's total", (w) => w.totalAt !== null);
    assert.equal(w.canvasIn, "own", "the second roll throws, released by the header");
    assert.equal(w.anchorOff, false, "a later roll leaves anchoring alone");
    await settled(player);
    const after = await scrollerOf(box);
    assert.equal(after.scrollTop, before.scrollTop, "the second roll scrolled nothing");
    assert.ok((await headerWatched(player)).maxDrift <= 1, `the box moved ${(await headerWatched(player)).maxDrift} px`);
    // Folded, the block goes and the line stays.
    const fold = foldLine(sheet, "Stat block");
    await fold.click();
    await sheet.locator("[data-ability-grid]").waitFor({ state: "detached" });
    await headerOf(sheet).locator("[data-result-label]").filter({ hasText: /Wisdom check/ }).waitFor();
    await fold.click();
    await sheet.locator("[data-ability-grid]").first().waitFor();
    // Folded mid-throw: the fold's tap shows the total in the line that stays, so the panel closing later gives no toast (FL21-OPUS-01).
    const toasts = () => player.locator("[data-toast]").filter({ hasText: /Charisma check/ }).count();
    const quiet = await toasts();
    await watchHeader(abilityBox(sheet, "Dexterity"));
    await pickRow(player, sheet, "Charisma", /^Charisma check/);
    await headerSeen(player, "the dice in the air", midThrow);
    await fold.tap();
    await sheet.locator("[data-ability-grid]").waitFor({ state: "detached" });
    await headerOf(sheet).locator("[data-result-label]").filter({ hasText: /Charisma check/ }).waitFor();
    await sleep(600);
    await fold.click();
    await sheet.locator("[data-ability-grid]").first().waitFor();
    // Closed and opened again: no line.
    await closeAll(player);
    await sleep(800);
    assert.equal(await toasts(), quiet, "the line showed the folded roll, so its panel closing gives no toast");
    const again = await characterPage(player, run.thornId, "Thorn");
    assert.equal(await headerOf(again).count(), 0, "a panel opened again has no line");
    // A roll on Thorn's page, then Vex's page: no line (D-261101-095).
    await pickRow(player, again, "Strength", /^Strength check/);
    await headerOf(again).locator("[data-result-label]").filter({ hasText: /Strength check/ }).waitFor();
    await settled(player);
    const vex = await characterPage(player, trh.vexId, "Vex");
    assert.equal(await headerOf(vex).count(), 0, "Vex's page carries no line from Thorn's roll");
    await closeAll(player);
  });

  test("trh-5b. two panels on a computer, Dice below the Token panel: another token selected mid-throw takes the token panel's line, the Dice panel's line shows the roll, and the Dice panel's next roll gives no toast for it", async (t) => {
    if (!(await needsWebGL(dm, t))) return;
    await warmDice(dm, dmSocket);
    const panel = await tokenPanel(dm, "Sprite", trh.sprite.at);
    const tabs = dm.getByRole("tablist", { name: "Panels" });
    const bar = dm.locator("[data-pane-bar]");
    if ((await bar.count()) === 0) {
      await tabs.locator('[role="tab"][aria-haspopup="menu"]').click();
      await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
      await dm.getByRole("menu", { name: "More panels" }).waitFor({ state: "detached" });
    }
    try {
      await bar.getByRole("button", { name: / below$/ }).click();
      await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName("Dice") }).click();
      const dice = dm.getByRole("group", { name: "Dice below", exact: true });
      await dice.waitFor();
      const toasts = () => dm.locator("[data-toast]").filter({ hasText: /Intelligence check/ }).count();
      const quiet = await toasts();
      const box = abilityBox(panel, "Dexterity");
      await box.scrollIntoViewIfNeeded();
      await watchHeader(box);
      await pickRow(dm, panel, "Intelligence", /^Intelligence check/, "click");
      await headerSeen(dm, "the block's dice in the air", midThrow);
      // No Escape first: a key in the panel would end the throw itself. The Sprite's panel goes, and the Dice panel stays mounted beside.
      const bramble = await tokenPanel(dm, "Bramble", trh.bramble.at, false);
      assert.equal(await headerOf(bramble).count(), 0, "the new token's panel has no line");
      const result = dice.locator('[data-dice-last] [data-dice-open]');
      await result.filter({ hasText: /Intelligence check/ }).waitFor();
      await sleep(600);
      assert.equal(await toasts(), quiet, "the Dice panel's line shows it, so no toast");
      // The Dice panel's next roll moves its line on, and the roll it showed is still no toast.
      const count = diceLines(dmSocket).length;
      await field(dice).fill("1d20 trh-5b");
      await field(dice).press("Enter");
      await waitFor("the Dice panel's roll", () => (diceLines(dmSocket).length > count ? true : null));
      await result.filter({ hasText: /Intelligence check/ }).waitFor({ state: "detached" });
      await settled(dm);
      await sleep(800);
      assert.equal(await toasts(), quiet, "no late toast for the roll the line showed");
    } finally {
      if ((await bar.count()) > 0) {
        await dm.getByRole("button", { name: "Close Dice", exact: true }).click({ timeout: 2_000 }).catch(() => undefined);
        await bar.waitFor({ state: "detached", timeout: 3_000 }).catch(() => undefined);
      }
    }
  });

  test("fu44a-1. one announcement per roll: a block roll's header says it at the answer, and another token selected, Hide or a Dice panel beside it mid-throw says nothing more, nor does the Dice panel's own close mid-throw on a phone (LP28-A-VOICE-1, FL21-LIVE-TWICE)", async (t) => {
    if (!(await needsWebGL(dm, t))) return;
    await warmDice(dm, dmSocket);
    const toasts = (label: RegExp) => dm.locator("[data-toast]").filter({ hasText: label }).count();
    const once = (said: Heard[], what: string) => assert.deepEqual(said.map((h) => h.region), ["header"], `${what}: said once, by the header: ${JSON.stringify(said)}`);

    // Another token selected mid-throw: a toast shows the roll, and nothing says it again.
    let panel = await tokenPanel(dm, "Sprite", trh.sprite.at);
    let box = abilityBox(panel, "Dexterity");
    await box.scrollIntoViewIfNeeded();
    await watchHeader(box);
    await listenLive(dm);
    await pickRow(dm, panel, "Intelligence", /^Intelligence save/, "click");
    await headerSeen(dm, "the dice in the air", midThrow);
    await tokenPanel(dm, "Bramble", trh.bramble.at, false);
    await waitFor("the unseen roll's toast", async () => ((await toasts(/Intelligence save/)) > 0 ? true : null), 5_000);
    await sleep(500);
    once(await heardOf(dm, /Intelligence save/), "another token");

    // Hide mid-throw: the same.
    panel = await tokenPanel(dm, "Sprite", trh.sprite.at);
    box = abilityBox(panel, "Dexterity");
    await box.scrollIntoViewIfNeeded();
    await watchHeader(box);
    await listenLive(dm);
    await pickRow(dm, panel, "Wisdom", /^Wisdom save/, "click");
    await headerSeen(dm, "the dice in the air", midThrow);
    await dm.getByRole("button", { name: "Hide panels" }).click();
    await panel.waitFor({ state: "hidden" });
    await waitFor("the hidden roll's toast", async () => ((await toasts(/Wisdom save/)) > 0 ? true : null), 5_000);
    await sleep(500);
    once(await heardOf(dm, /Wisdom save/), "Hide");
    await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    await panel.waitFor();

    // Two panels, Dice below: the token panel goes mid-throw and the Dice panel's line shows the roll without saying it (FL21-LIVE-TWICE).
    const bar = dm.locator("[data-pane-bar]");
    if ((await bar.count()) === 0) {
      await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
      await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
      await dm.getByRole("menu", { name: "More panels" }).waitFor({ state: "detached" });
    }
    try {
      await bar.getByRole("button", { name: / below$/ }).click();
      await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName("Dice") }).click();
      const dice = dm.getByRole("group", { name: "Dice below", exact: true });
      await dice.waitFor();
      await box.scrollIntoViewIfNeeded();
      await watchHeader(box);
      await listenLive(dm);
      await pickRow(dm, panel, "Charisma", /^Charisma save/, "click");
      await headerSeen(dm, "the dice in the air", midThrow);
      await tokenPanel(dm, "Bramble", trh.bramble.at, false);
      await dice.locator('[data-dice-last] [data-dice-open]').filter({ hasText: /Charisma save/ }).waitFor();
      await sleep(600);
      once(await heardOf(dm, /Charisma save/), "the Dice panel beside");
    } finally {
      if ((await bar.count()) > 0) {
        await dm.getByRole("button", { name: "Close Dice", exact: true }).click({ timeout: 2_000 }).catch(() => undefined);
        await bar.waitFor({ state: "detached", timeout: 3_000 }).catch(() => undefined);
      }
    }

    // Pat's own Dice panel closed mid-throw: its line said the roll at the answer, so its toast shows it silent.
    await closeAll(player);
    await openDicePhone(player);
    await diceReady(player, playerSocket);
    await watchThrow(player);
    await listenLive(player);
    await rollWithEnter(player, playerSocket, "1d20 fu44a closed");
    await seen(player, "the dice in the air", (w) => w.canvasAt !== null && w.totalAt === null);
    await closeAll(player);
    await waitFor("the closed roll's toast", async () => ((await player.locator("[data-toast]").filter({ hasText: /fu44a closed/ }).count()) > 0 ? true : null), 5_000);
    await sleep(500);
    const said = await heardOf(player, /fu44a closed/);
    assert.deepEqual(said.map((h) => h.region), ["dice"], `the Dice panel's close: said once, by its line: ${JSON.stringify(said)}`);
  });

  test("trh-6. under reduced motion the total shows at once with the landed dice drawn once, and with Low power, the switch off or no WebGL the total shows at once with no canvas and nothing logged", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await warmDice(player, playerSocket);
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      const sheet = await characterPage(player, run.thornId, "Thorn");
      const box = abilityBox(sheet, "Dexterity");
      await watchHeader(box);
      const count = diceLines(playerSocket).length;
      await pickRow(player, sheet, "Dexterity", /^Dexterity check/);
      const line = await waitFor("the check's line", () => diceLines(playerSocket).slice(count).at(-1)?.data ?? null);
      const w = await headerSeen(player, "the total", (w) => w.totalAt !== null && w.canvasAt !== null);
      assert.equal(w.canvasIn, "own");
      assert.ok(Math.abs(w.totalAt! - w.canvasAt!) < 100, `the total showed ${Math.round(w.totalAt! - w.canvasAt!)} ms after the dice`);
      await player.waitForTimeout(600);
      const hook = (await stageHook(player))!;
      assert.equal(hook.frames, "1", "one frame, at rest");
      assert.equal(hook.landed, String(line.rolls[0]!.faces[0]));
      await shots.take(player, "trh-6-reduced-motion");
      await settled(player);
      await closeAll(player);
    } finally {
      await player.emulateMedia({ reducedMotion: null });
    }

    // Low power, then the switch off: each read as the room loads, so the dice never load.
    const rollsAtOnce = async (page: Page, watch: ConsoleWatch, what: string) => {
      const sheet = await characterPage(page, run.thornId, "Thorn");
      await page.waitForTimeout(2_000);
      const messages = watch.errors.length + watch.warnings.length;
      const box = abilityBox(sheet, "Dexterity");
      await watchHeader(box);
      await pickRow(page, sheet, "Dexterity", /^Dexterity check/);
      const w = await headerSeen(page, `${what}: the total`, (w) => w.totalAt !== null);
      await page.waitForTimeout(300);
      assert.equal((await headerWatched(page)).canvasAt, null, `${what}: no throw`);
      assert.equal(await page.locator("[data-dice-stage]").count(), 0, `${what}: no canvas`);
      assert.ok(w.lineAt !== null, `${what}: the header shows`);
      assert.equal(watch.errors.length + watch.warnings.length, messages, `${what}: no console message`);
      await closeAll(page);
    };
    for (const [key, value] of [["rvtt.lowPower", "on"], ["rvtt.rollAnimation", "off"]] as const) {
      await player.evaluate((kv) => localStorage.setItem(kv.key, kv.value), { key, value });
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      try {
        await rollsAtOnce(player, playerConsole, `${key} ${value}`);
      } finally {
        await player.evaluate((k) => localStorage.removeItem(k), key);
        // As ra-3's: the old "off" hid Dice animation in the parts store too.
        await player.evaluate(() => localStorage.removeItem("rvtt.features"));
      }
    }
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    // No WebGL: every WebGL context refused, in a page of Pat's own.
    const page = await playerContext.newPage();
    const quiet = new ConsoleWatch("pat-no-webgl");
    quiet.attach(page);
    try {
      await page.addInitScript(() => {
        const proto = (globalThis as unknown as { HTMLCanvasElement: { prototype: { getContext(type: string, ...rest: unknown[]): unknown } } }).HTMLCanvasElement.prototype;
        const real = proto.getContext;
        proto.getContext = function (this: unknown, type: string, ...rest: unknown[]) {
          return /webgl/.test(type) ? null : real.call(this, type, ...rest);
        };
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await rollsAtOnce(page, quiet, "no WebGL");
      assert.deepEqual([...quiet.errors, ...quiet.warnings], [], "no console message without WebGL");
    } finally {
      await page.close();
    }
  });

  test("trh-7. with the box at the pane's top a pointer pick leaves it in place under the line, a keyboard pick on another page's first roll brings it clear of the line with focus on it, and Tab brings the next box clear too", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    // A pointer pick: the box stays, partly under the line.
    const sheet = await characterPage(player, run.thornId, "Thorn");
    assert.equal(await headerOf(sheet).count(), 0, "a fresh page");
    const box = abilityBox(sheet, "Dexterity");
    await toPaneTop(box);
    await watchHeader(box);
    await pickRow(player, sheet, "Dexterity", /^Dexterity check/);
    await headerSeen(player, "the total", (w) => w.totalAt !== null);
    await settled(player);
    assert.ok((await headerWatched(player)).maxDrift <= 1, `the pointer pick moved the box ${(await headerWatched(player)).maxDrift} px`);
    const under = { line: (await headerOf(sheet).boundingBox())!, box: (await box.boundingBox())! };
    assert.ok(under.box.y < under.line.y + under.line.height, "the box stands partly under the line, where the finger left it");
    await shots.take(player, "trh-7-pointer-pick-under-line");

    // A keyboard pick on Vex's first roll: focus back on the box, the box wholly under the line's bottom.
    const vex = await characterPage(player, trh.vexId, "Vex");
    assert.equal(await headerOf(vex).count(), 0, "Vex's page has no line yet");
    const vexBox = abilityBox(vex, "Dexterity");
    await toPaneTop(vexBox);
    await vexBox.focus();
    await player.keyboard.press("Enter");
    const list = player.getByRole("menu", { name: "Dexterity rolls" });
    await list.waitFor();
    const check = list.getByRole("menuitem", { name: /^Dexterity check/ });
    await waitFor("focus on Check", async () => ((await check.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement)) ? true : null));
    await player.keyboard.press("Enter");
    await list.waitFor({ state: "detached" });
    const header = headerOf(vex);
    await header.locator("[data-result-label]").waitFor();
    await settled(player);
    assert.ok(await vexBox.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), "focus is back on the box");
    const line = (await header.boundingBox())!;
    const clear = (await vexBox.boundingBox())!;
    assert.ok(clear.y >= line.y + line.height - 1, `the box's top ${clear.y} is under the line's bottom ${line.y + line.height}`);
    await shots.take(player, "trh-7-keyboard-pick-clear");

    // Tab to the next box while it stands under the line: it comes clear of the line.
    const next = abilityBox(vex, "Constitution");
    await toPaneTop(next);
    await player.keyboard.press("Tab");
    await waitFor("focus on CON", async () => ((await next.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement)) ? true : null));
    await sleep(300);
    const tabbed = (await next.boundingBox())!;
    const lineNow = (await header.boundingBox())!;
    assert.ok(tabbed.y >= lineNow.y + lineNow.height - 1, `the tabbed box's top ${tabbed.y} is under the line's bottom ${lineNow.y + lineNow.height}`);
    await closeAll(player);
  });

  test("trh-8. at 320 x 568 at 130% a roll whose op the server never saw, with a snapshot that covers it, reads \"This may have happened. Check Chat.\" on two lines in the 44 px row, and the boxes stay", async () => {
    const page = await playerContext.newPage();
    const quiet = new ConsoleWatch("pat-unknown");
    // The failed receipt lookup is logged as a failed resource.
    quiet.allow = [/status of 503 .*\/receipts\//];
    quiet.attach(page);
    const lost: { n: number | null; tag: string | null; snapshots: number; gets: string[] } = { n: null, tag: null, snapshots: 0, gets: [] };
    // Only the step's own roll is swallowed, not the page's ops before it.
    let armed = false;
    try {
      // The roll's op never reaches the server, its socket closes, and the snapshot on reconnect claims the op settled: the store calls it unknown with the snapshot as the cause (client/state/store.ts applySnapshot).
      await page.routeWebSocket(/\/ws\?room=/, (ws) => {
        const up = ws.connectToServer();
        ws.onMessage((m) => {
          if (armed && lost.n === null && typeof m === "string" && m.includes('"dice.roll"')) {
            const frame = JSON.parse(m) as { n: number; op: { tag: string } };
            lost.n = frame.n;
            lost.tag = frame.op.tag;
            setTimeout(() => {
              void ws.close();
              void up.close();
            }, 50);
            return;
          }
          up.send(m);
        });
        up.onMessage((m) => {
          if (lost.n !== null && typeof m === "string" && m.startsWith('{"t":"snapshot"')) {
            const frame = JSON.parse(m) as { watermark: number };
            frame.watermark = Math.max(frame.watermark, lost.n);
            lost.snapshots++;
            ws.send(JSON.stringify(frame));
            return;
          }
          ws.send(m);
        });
      });
      // The tracker then finds no line and asks the receipt lookup, which fails, so the part stays unknown (useReceipt.ts).
      await page.route(/\/api\/rooms\/[0-9A-Z]+\/receipts\//, (route) => {
        lost.gets.push(route.request().url());
        return route.fulfill({ status: 503, body: "" });
      });
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
      await reopenRoom(page);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      const sheet = await characterPage(page, run.thornId, "Thorn");
      const grid = sheet.locator("[data-ability-grid]").first();
      await grid.scrollIntoViewIfNeeded();
      const boxes = () => grid.getByRole("button").evaluateAll((els) => els.map((el) => Math.round((el as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top * 10) / 10));
      armed = true;
      await abilityBox(sheet, "Dexterity").tap();
      const before = await boxes();
      await sleep(MENU_SETTLE_MS);
      await page.getByRole("menu", { name: "Dexterity rolls" }).getByRole("menuitem", { name: /^Dexterity check/ }).tap();
      const header = headerOf(sheet);
      await waitFor("the receipt lookup", () => (lost.gets.length > 0 ? true : null), 20_000);
      assert.ok(lost.gets[0]!.endsWith(`/receipts/${lost.tag}`), `the lookup asked for the roll's tag: ${lost.gets[0]}`);
      assert.equal(lost.snapshots > 0, true, "the reconnect's snapshot covered the op");
      await header.getByText("This may have happened. Check Chat.").waitFor();
      const words = await headerWords(header);
      assert.equal(words.lines, 2, `the words take two lines: ${JSON.stringify(words)}`);
      assert.equal(words.row, 44, "the row stays 44 px");
      const after = await boxes();
      assert.ok(after.every((top, i) => Math.abs(top - before[i]!) <= 1), `the boxes stayed: ${before.join(", ")} then ${after.join(", ")}`);
      await shots.take(page, "trh-8-unknown-320-130");
      assert.deepEqual(quiet.errors, []);
    } finally {
      await page.close();
    }
  });
  test("fu72-1. a public roll for a hidden creature reaches no player, and the DM's Recent rolls marks it Hidden from players, centered at phone and desktop width (LP72-ROLL-1)", async () => {
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const id = uuidv7();
    await ops!.send({ t: "token.create", token: { id, sceneId, kind: "monster", name: "Fu72 lurker", size: "medium", x: 2, y: 2, visibility: "dm", disposition: "hostile", actor: { inline: { ...THORN_ACTOR, srdId: "goblin-warrior" } } } });
    const tag = uuidv7();
    await ops!.send({ t: "dice.roll", tag, to: "all", rolls: [{ formula: "1d20+2", label: "Fu72 Dexterity save", creature: { tokenId: id } }] });
    await waitFor("the DM's line", () => diceLines(dmSocket).find((l) => l.data.tag === tag) ?? null);
    assert.equal(diceLines(playerSocket).some((l) => l.data.tag === tag), false, "no player got the roll");
    const original = dm.viewportSize()!;
    try {
      for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
        // Each size gets a page loaded at it, at 100%, so the step reads only what it set. A page just made narrow still shows its side panel until it lays itself out again.
        await dm.setViewportSize(size);
        await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
        await reopenRoom(dm);
        await dm.getByRole("status", { name: "Connected" }).first().waitFor();
        if (size.width >= 900) await openSideTab(dm, "Dice");
        else await openDicePhone(dm, "click");
        const row = dm.locator("[data-roll-row]").filter({ hasText: "Fu72 Dexterity save" });
        await row.waitFor();
        const mark = row.getByText("Hidden from players", { exact: true });
        await mark.waitFor();
        assert.equal(await mark.count(), 1);
        assert.deepEqual(alignmentLines(await measureAlignment(row), `fu72-1 ${size.width}x${size.height}`), [], "the row is aligned");
        await shots.take(dm, `fu72-1-hidden-roll-${size.width}`);
      }
    } finally {
      await dm.setViewportSize(original);
    }
  });
});
