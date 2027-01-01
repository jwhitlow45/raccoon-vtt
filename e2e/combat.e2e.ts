import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import type { LogEvent } from "#shared/model.ts";
import { loadMonsters, monsterActor } from "#shared/srd/monsters.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { applyHp, busyButton, assertCanvasAt, hpApply, hpWay, namedId, barControl, ConsoleWatch, openPage, openSideTab, OpSocket, pagePoint, Shots, sideTabName, SocketWatch, startServer, tapCell, Touches, trackerFold, TURN_BOX, waitFor, wholeInReach, type Server } from "./harness.ts";
import { foldLine, foldValue, openGroup, previewAs } from "./helpers/groups.ts";
import { outlinerRow } from "./helpers/outliner.ts";
import { chipsReady, pressSettled } from "./helpers/pressAgain.ts";
import { openTracker } from "./helpers/tracker.ts";
import { release, routedSocket, sentOps, type Wire } from "./helpers/wire.ts";

/**
 * The combat flow (docs/design/design-v1-combat-flow.md section 8) on the real
 * server serving the production build: the tracker's round header that
 * sticks to the order, the tracker's order, AC in the rows, Revive where a
 * tap lands, healing the dead, and companions a player adds beside their
 * character, nested in the order, with their own Reaction.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus nine, one file after
 * another. The other environment variables are the smoke run's
 * (smoke.e2e.ts). The full-screen modal sheet of the layout design is not
 * in this build, so at 480 x 320 the round header's form is checked
 * against the scroller it measures, whatever sheet holds it.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 9;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-combat-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1280, height: 800 };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let dmCdp: CDPSession;
let anaContext: BrowserContext;
let ana: Page;
let cyContext: BrowserContext;
let cy: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const anaSocket = new SocketWatch("ana");
const cySocket = new SocketWatch("cy");
const dmConsole = new ConsoleWatch("dm");
const anaConsole = new ConsoleWatch("ana");
const cyConsole = new ConsoleWatch("cy");

const run = {
  roomId: "",
  roomName: `E2E combat ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 30, h: 20 },
  otherSceneId: uuidv7(),
  anaId: "",
  cyId: "",
  bree: { id: uuidv7(), characterId: uuidv7() },
  cyPc: { id: uuidv7(), characterId: uuidv7() },
  goblins: Array.from({ length: 12 }, () => uuidv7()),
  chest: uuidv7(),
};

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };

function actor(hp: number, ac = 15) {
  return {
    hp: { cur: hp, max: hp, temp: 0 },
    life: "alive",
    ac,
    speeds: { walk: 30 },
    initBonus: 1,
    passivePerception: 10,
    senses: "",
    effects: [],
    deathSaves: { ok: 0, fail: 0 },
    notes: "",
    dmNotes: "",
  };
}

const goblinName = (i: number) => `Goblin ${i + 1}`;

/** Sets the window, the safe areas and the interface size, then loads the room again. */
async function setUp(page: Page, cdp: CDPSession, view: { width: number; height: number; scale: number; side?: number; bottom?: number }): Promise<void> {
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: view.bottom ?? 0, left: view.side ?? 0, right: view.side ?? 0 } });
  await page.setViewportSize({ width: view.width, height: view.height });
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
  /*
   * A fresh load of the room's address rather than a reload: a page
   * reloaded with a sheet open finds the sheet's history entry on top and
   * steps back off it (lib/backClose.ts), which can land mid-navigation on
   * the page before the room.
   */
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** What holds the round and the turn buttons: the panel's foot in a phone's sheet tall enough for it, else the round header. */
function turnBox(page: Page): Locator {
  return page.locator(TURN_BOX).first();
}

type Measured = { scroller: Rect; header: Rect; sticky: boolean; row: Rect | null; compactRow: number };

/** The tracker's scroller, its round header, whether the header sticks, and the first whole row under it inside the scroller. */
function measure(page: Page): Promise<Measured> {
  return page.evaluate(() => {
    type El = { getBoundingClientRect(): Rect; closest(s: string): El | null; querySelectorAll(s: string): ArrayLike<El>; firstElementChild: El | null };
    const g = globalThis as unknown as { document: { querySelector(s: string): El | null }; getComputedStyle(e: El): { position: string } };
    const box = (e: El): Rect => {
      const r = e.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const header = g.document.querySelector("[data-round-header]")!;
    const scroller = header.closest("[data-pane-body]")!;
    const s = box(scroller);
    const h = box(header);
    const rows = Array.from(header.closest("[data-round-section]")!.querySelectorAll("ol > li")).map(box);
    const row = rows.find((r) => r.top >= h.bottom - 0.5 && r.bottom <= s.bottom + 0.5) ?? null;
    const inner = header.firstElementChild ? box(header.firstElementChild) : h;
    return { scroller: s, header: h, sticky: g.getComputedStyle(header).position === "sticky", row, compactRow: inner.height };
  });
}

type HeaderRoom = { form: string; scroller: number; header: number; compactHeader: number; row: number };

/**
 * The round header's form and what it is picked from, in the page's layout
 * px (client/features/encounter/logic.ts roundHeaderForm): the scroller's
 * height, the header's as drawn, the compact header's (the pane's top
 * padding, the 44 px row and the border) and a standard row's with its gap.
 */
function headerRoom(page: Page): Promise<HeaderRoom> {
  return page.evaluate((compactRow) => {
    type El = { offsetHeight: number; clientHeight: number; dataset: Record<string, string | undefined>; parentElement: El | null; closest(s: string): El | null; querySelectorAll(s: string): ArrayLike<El> };
    const g = globalThis as unknown as { document: { querySelector(s: string): El | null }; getComputedStyle(e: El): { paddingTop: string; rowGap: string; borderBottomWidth: string } };
    const header = g.document.querySelector("[data-round-header]")!;
    const scroller = header.closest("[data-pane-body]")!;
    const rows = Array.from(header.closest("[data-round-section]")!.querySelectorAll("[data-standard-row]"));
    const order = rows[0]?.parentElement;
    const gap = order ? parseFloat(g.getComputedStyle(order).rowGap) || 0 : 0;
    const style = g.getComputedStyle(header);
    return {
      form: header.dataset.form ?? "",
      scroller: scroller.clientHeight,
      header: header.offsetHeight,
      compactHeader: parseFloat(style.paddingTop) + compactRow + parseFloat(style.borderBottomWidth),
      row: Math.min(...rows.map((r) => r.offsetHeight)) + gap,
    };
  }, 44);
}

/**
 * Resizes the window's height with the tracker's sheet open until its
 * scroller has room for the compact header and two rows, and none for the
 * full header and two, so the room alone would pick the compact row (3.1).
 * A resize, as test 3's is, not a reload. Its body is not as tall as the
 * window, and the page's pixels are `scale` layout px, so each step takes
 * what is left of the way and stops within 6 px. It stops too once the
 * header leaves its full form, as it does where the row has no room for
 * "Round N" beside its buttons. `top` brings the scroller just under the
 * full header and two rows instead, the most room the compact row takes,
 * so rows that grow as the window narrows still leave it that.
 */
async function toCompactBand(page: Page, view: { width: number; height: number; scale: number }, top = false): Promise<{ room: HeaderRoom; height: number; low: number }> {
  // A tall phone's sheet holds the round in the panel's foot, and a lower one in the header.
  let shut = view.height;
  for (; (await page.locator("[data-round-header]").count()) === 0 && shut > 200; shut -= 24) {
    await page.setViewportSize({ width: view.width, height: shut - 24 });
    await page.waitForTimeout(60);
  }
  let room = await headerRoom(page);
  const low = room.compactHeader + 2 * room.row;
  const goal = top ? room.header + 2 * room.row - 6 : low;
  let height = shut;
  // From the full form down, or up from a sheet already too short, as a mouse's taller sheet header leaves it at a phone's height (docs/design/design-v1-panel-size.md 9).
  for (let i = 0; i < 12 && (room.form === "full" || room.scroller < goal + 1) && !(room.scroller >= goal + 1 && room.scroller <= goal + 6); i++) {
    height = Math.round(height - (room.scroller - (goal + 3)) * view.scale);
    await page.setViewportSize({ width: view.width, height });
    let last = -1;
    room = await headerRoom(page);
    while (room.scroller !== last) {
      last = room.scroller;
      await page.waitForTimeout(50);
      room = await headerRoom(page);
    }
  }
  return { room, height, low };
}

/** The compact round header's "Round N" and its clock: their box in the page's pixels, their words, and the room the heading leaves after them. */
function roundWords(page: Page): Promise<{ clip: { x: number; y: number; width: number; height: number }; text: string; spare: number }> {
  return page.locator("[data-compact-heading]").evaluate((heading) => {
    type R = { left: number; top: number; right: number; bottom: number };
    type El = { textContent: string | null; getBoundingClientRect(): R };
    const h = heading as unknown as El & { querySelectorAll(s: string): ArrayLike<El> };
    const parts = Array.from(h.querySelectorAll("[data-round-words], [role='timer']"));
    const rects = parts.map((p) => p.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    return { clip: { x: left, y: top, width: right - left, height: bottom - top }, text: parts.map((p) => (p.textContent ?? "").trim()).join(" "), spare: h.getBoundingClientRect().right - right };
  });
}

/**
 * Hides the compact heading's whose-turn words after the round and its
 * clock, or shows them again, through the element's own style, as the
 * page's style policy takes no style sheet from a test. With nothing after
 * them to cut, no ellipsis lands on the round or its clock.
 */
function turnWords(page: Page, shown: boolean): Promise<void> {
  return page.locator("[data-compact-heading]").evaluate((heading, shown) => {
    type El = { style: { display: string }; matches(s: string): boolean };
    const last = (heading as unknown as { lastElementChild: El | null }).lastElementChild;
    if (!last || last.matches("[data-round-words], [role='timer']")) throw new Error("no whose-turn words after the round");
    last.style.display = shown ? "" : "none";
  }, shown);
}

/**
 * Why the compact round header does not paint "Round N" and its clock
 * whole, or null where it does: they must stand inside the heading's box
 * and draw the same as with nothing after them, since an ellipsis hides
 * what it lands on whatever their boxes say (FU31 review ASTRA-01).
 * The clock ticks each second, so a difference is looked at twice more
 * before it counts.
 */
async function roundNotWhole(page: Page): Promise<string | null> {
  const words = await roundWords(page);
  if (words.spare < -0.5) return `"${words.text}" runs ${(-words.spare).toFixed(1)} px out of the heading`;
  for (let i = 0; i < 3; i++) {
    const drawn = await page.screenshot({ clip: words.clip });
    await turnWords(page, false);
    const whole = await page.screenshot({ clip: words.clip });
    await turnWords(page, true);
    if (drawn.equals(whole)) return null;
  }
  return `"${words.text}" is drawn otherwise than whole, ${words.spare.toFixed(1)} px from the heading's end`;
}

/**
 * Scrolls the order through one whole standard row interval from `from`,
 * 2 px at a time, and fails at an offset where the stuck header leaves the
 * scroller's top or no whole row shows under it (docs/design/design-v1-combat-flow.md 3.1).
 */
async function sweepRowInterval(page: Page, from: number, label: string): Promise<void> {
  const { row } = await headerRoom(page);
  for (let d = 0; d <= Math.ceil(row); d += 2) {
    await scrollPane(page, from + d);
    const m = await measure(page);
    const at = `${label}, scrolled to ${from + d}`;
    assert.ok(m.sticky, `${at}: the header does not stick`);
    assert.ok(Math.abs(m.header.top - m.scroller.top) <= 1, `${at}: the header left the scroller's top: ${JSON.stringify({ header: m.header, scroller: m.scroller })}`);
    assert.ok(m.row, `${at}: no whole row under the stuck header: ${JSON.stringify({ header: m.header, scroller: m.scroller })}`);
  }
}

/**
 * The pane holding `inner` scrolls only down, and every control and line
 * of text in it lies within the pane's width: nothing runs out of it
 * sideways (SFB-P-1).
 */
async function fitsSideways(inner: Locator, label: string): Promise<void> {
  const wide = await inner.evaluate((el) => {
    type Box = { scrollWidth: number; clientWidth: number; tagName: string; textContent: string | null; getBoundingClientRect(): Rect; closest(s: string): Box | null; querySelectorAll(s: string): ArrayLike<Box>; getAttribute(n: string): string | null };
    const scroller = (el as unknown as Box).closest("[data-pane-body]")!;
    const pane = scroller.getBoundingClientRect();
    const out: string[] = [];
    if (scroller.scrollWidth > scroller.clientWidth + 1) out.push(`the pane scrolls sideways: ${scroller.scrollWidth} > ${scroller.clientWidth}`);
    for (const c of Array.from(scroller.querySelectorAll("select, input, button, p, h3, label"))) {
      const r = c.getBoundingClientRect();
      if (r.width > 0 && (r.left < pane.left - 1 || r.right > pane.right + 1)) {
        out.push(`${c.tagName} ${c.getAttribute("aria-label") ?? (c.textContent ?? "").slice(0, 30)}: ${Math.round(r.left)} to ${Math.round(r.right)}, the pane ${Math.round(pane.left)} to ${Math.round(pane.right)}`);
      }
    }
    return out;
  });
  assert.deepEqual(wide, [], `${label}: content runs out of the pane sideways`);
}

/**
 * The width a Select needs to show each of its choices whole, measured in
 * its own font with its padding, borders and Chrome's arrow of about
 * 20 px, and the width it has.
 */
function selectRoom(select: Locator): Promise<{ needs: { text: string; need: number }[]; has: number }> {
  return select.evaluate((el) => {
    type Styles = { font: string; paddingLeft: string; paddingRight: string; borderLeftWidth: string; borderRightWidth: string };
    type Probe = { style: Record<string, string>; textContent: string | null; getBoundingClientRect(): Rect; remove(): void };
    type Doc = { createElement(t: string): Probe; body: { append(n: Probe): void }; defaultView: { getComputedStyle(e: unknown): Styles } };
    const sel = el as unknown as { options: ArrayLike<{ text: string }>; getBoundingClientRect(): Rect; ownerDocument: Doc };
    const doc = sel.ownerDocument;
    const style = doc.defaultView.getComputedStyle(sel);
    const edges = [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce((sum, v) => sum + parseFloat(v), 0);
    const needs = Array.from(sel.options, ({ text }) => {
      const probe = doc.createElement("span");
      Object.assign(probe.style, { font: style.font, whiteSpace: "pre", position: "absolute", visibility: "hidden" });
      probe.textContent = text;
      doc.body.append(probe);
      const width = probe.getBoundingClientRect().width;
      probe.remove();
      return { text, need: width + edges + 20 };
    });
    return { needs, has: sel.getBoundingClientRect().width };
  });
}

/** Fails on a Turn Select that would cut off one of its choices, chosen or not. */
async function turnShowsWhole(select: Locator, label: string): Promise<void> {
  const room = await selectRoom(select);
  assert.ok(room.needs.length >= 2, `${label}: the Select has ${room.needs.length} choices`);
  for (const { text, need } of room.needs) assert.ok(need <= room.has + 0.5, `${label}: "${text}" needs ${Math.round(need)} px and has ${Math.round(room.has)}`);
}

/** Opens a panel: its side panel tab from 900 layout px up, else from the toolbar's list of panels. */
async function openPanelOn(page: Page, title: string): Promise<void> {
  if (await page.getByRole("tablist", { name: "Panels" }).isVisible()) {
    await openSideTab(page, title);
    return;
  }
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`).waitFor();
}

function scrollPane(page: Page, to: number): Promise<void> {
  return page.evaluate((top) => {
    const g = globalThis as unknown as { document: { querySelector(s: string): { closest(s: string): { scrollTop: number } } } };
    g.document.querySelector("[data-round-section]").closest("[data-pane-body]").scrollTop = top;
  }, to);
}

/** The accessible description Chrome gives a button, read from its accessibility tree, with the spaces it puts before commas taken out. */
async function descriptions(cdp: CDPSession, name: RegExp): Promise<string[]> {
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: { role?: { value: string }; name?: { value: string }; description?: { value: string } }[] };
  return nodes
    .filter((n) => n.role?.value === "button" && name.test(n.name?.value ?? ""))
    .map((n) => (n.description?.value ?? "").replace(/\s+,/g, ",").replace(/\s+/g, " ").trim());
}

/** The tracker's section headings in order, as a screen reader moves between them. */
function headings(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const g = globalThis as unknown as { document: { querySelector(s: string): { querySelectorAll(s: string): ArrayLike<{ textContent: string | null }> } | null } };
    const panel = g.document.querySelector("[data-round-section]")!;
    const root = (panel as unknown as { parentElement: { querySelectorAll(s: string): ArrayLike<{ textContent: string | null }> } }).parentElement;
    return Array.from(root.querySelectorAll("h3")).map((h) => (h.textContent ?? "").trim());
  });
}

/** Opens one of the token panel's folds (docs/design/design-v1-token-panel.md 3.5), unless this device already keeps it open. */
async function openFold(panel: Locator, name: string): Promise<void> {
  const fold = foldLine(panel, name);
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
}

function bar(page: Page, name: string): Locator {
  return page.getByRole("dialog", { name: `${name} actions` });
}

async function rowButton(page: Page, name: string): Promise<Locator> {
  const b = page.getByRole("button", { name: new RegExp(`^${name}[.,]`) }).first();
  await b.waitFor();
  return b;
}

function goblinState(i: number) {
  const t = dmSocket.state?.tokens[run.goblins[i]!];
  return t && "inline" in t.actor ? t.actor.inline : undefined;
}

/**
 * The QOL steps' room (docs/design/design-v1-qol.md 3, Q1, Q2 and Q12): a second DM
 * computer whose socket is routed, a Goblin Warrior with its stat block
 * beside Bree, a hidden Lurker beside the warrior, and later 90 kobolds,
 * so a fight of every creature here starts in more than one batch.
 */
const qe = {
  context: null as BrowserContext | null,
  desk: null as Page | null,
  wire: null as Wire | null,
  console: new ConsoleWatch("dm-desk"),
  warrior: uuidv7(),
  lurker: uuidv7(),
  kobolds: [] as string[],
};

function qeDesk(): { page: Page; wire: Wire } {
  assert.ok(qe.desk && qe.wire, "qe-1 opened no routed DM computer");
  return { page: qe.desk, wire: qe.wire };
}

function breeHp(): number {
  return dmSocket.state!.characters[run.bree.characterId]!.actor.hp.cur;
}

/** The warrior picked on the routed DM computer's map, so the Dice panel lists its rolls. Its window opens too. */
async function selectWarrior(page: Page): Promise<void> {
  await tapCell(page, run.bounds, { x: 6, y: 5 });
  await page.getByRole("dialog", { name: "Goblin Warrior actions" }).waitFor();
}

async function deselectWarrior(page: Page): Promise<void> {
  const win = page.getByRole("dialog", { name: "Goblin Warrior actions" });
  await win.getByRole("button", { name: /^Close/ }).first().click();
  await win.waitFor({ state: "detached" });
}

/** The newest dice line in the DM's copy with a roll whose label matches, and its total. */
function newestRoll(label: RegExp): { id: string; total: number } | null {
  const log = dmSocket.state?.log ?? [];
  for (let i = log.length - 1; i >= 0; i--) {
    const data = log[i]!.data;
    if (data?.type === "dice" && data.rolls.some((r) => label.test(r.label ?? ""))) return { id: log[i]!.id, total: data.rolls.reduce((n, r) => n + r.total, 0) };
  }
  return null;
}

/** The names on a row of Apply to chips, in order. */
async function chipNames(row: Locator): Promise<string[]> {
  return (await row.getByRole("group", { name: "Apply to" }).getByRole("button").allInnerTexts()).map((t) => t.trim());
}

/** Where each Apply to chip stands in its row, by its name, to the pixel. */
async function chipBoxes(row: Locator): Promise<Record<string, number[]>> {
  const group = row.getByRole("group", { name: "Apply to" });
  const from = (await group.boundingBox())!;
  const boxes: Record<string, number[]> = {};
  for (const chip of await group.getByRole("button").all()) {
    const box = (await chip.boundingBox())!;
    boxes[(await chip.innerText()).trim()] = [box.x - from.x, box.y - from.y, box.width, box.height].map(Math.round);
  }
  return boxes;
}

/** The chip of a creature the roll landed on: checked, and pressing it says so. */
function appliedChip(row: Locator, name: string): Locator {
  return row.getByRole("button", { name: new RegExp(`^Applied \\d+ Slashing damage to ${name}$`) });
}

/** The fight's rows in the DM's copy, by their tokens' kind: the party's values, the monsters' and every row. */
function fightRows(): { party: (number | null)[]; monsters: (number | null)[]; all: number } | null {
  const state = dmSocket.state;
  const entries = state?.encounter?.entries;
  if (!state || !entries) return null;
  const kind = (tokenId: string | undefined) => (tokenId === undefined ? undefined : state.tokens[tokenId]?.kind);
  return { party: entries.filter((e) => kind(e.tokenId) === "pc").map((e) => e.value), monsters: entries.filter((e) => kind(e.tokenId) === "monster").map((e) => e.value), all: entries.length };
}

/**
 * The Opportunity Attack notices' room (docs/design/design-v1-opportunity-attacks.md):
 * Snag and Grub, two goblins on the scene's free lower left, with Bree and
 * Cyra moved beside them, so no earlier step's creature stands in a walk.
 */
const oa = { snag: uuidv7(), grub: uuidv7(), toasts: "__oaToasts" };

/** The words on the board's canvas, as Konva holds them. */
function boardTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Node = { text(): string; isVisible(): boolean };
    const konva = (globalThis as unknown as { Konva: { stages: { find(selector: string): Node[] }[] } }).Konva;
    return konva.stages.flatMap((s) => s.find("Text")).filter((t) => t.isVisible()).map((t) => t.text());
  });
}

/** The creatures a drag's dashed reach rings are round, by token id (movement/MoveLayer.tsx ReachRings). */
function reachRings(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Node = { name(): string; isVisible(): boolean };
    const konva = (globalThis as unknown as { Konva: { stages: { find(selector: string): Node[] }[] } }).Konva;
    return konva.stages
      .flatMap((s) => s.find(".reach-ring"))
      .filter((n) => n.isVisible())
      .map((n) => n.name().split(" ").find((part) => part.startsWith("reach-") && part !== "reach-ring")!.slice("reach-".length))
      .sort();
  });
}

/** Presses on a cell's center and moves to another's, held down there, so the drag's label and rings show. */
async function holdDragCells(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const a = await pagePoint(page, run.bounds, { x: from.x + 0.5, y: from.y + 0.5 });
  const b = await pagePoint(page, run.bounds, { x: to.x + 0.5, y: to.y + 0.5 });
  await assertCanvasAt(page, a);
  await assertCanvasAt(page, b);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 12, a.y + ((b.y - a.y) * i) / 12);
}

/** Counts every toast that comes on a page with words that match, so one that leaves again still counts. */
async function countToasts(page: Page, words: string): Promise<void> {
  await page.evaluate(
    ([key, text]) => {
      type El = { matches?(s: string): boolean; textContent: string | null; querySelectorAll?(s: string): ArrayLike<El> };
      const g = globalThis as unknown as Record<string, number> & { document: { body: unknown }; MutationObserver: new (cb: (records: { addedNodes: ArrayLike<El> }[]) => void) => { observe(n: unknown, o: object): void } };
      g[key] = 0;
      new g.MutationObserver((records) => {
        for (const r of records)
          for (const n of Array.from(r.addedNodes)) {
            const toasts = [...(n.matches?.("[data-toast]") ? [n] : []), ...Array.from(n.querySelectorAll?.("[data-toast]") ?? [])];
            g[key] = (g[key] ?? 0) + toasts.filter((t) => (t.textContent ?? "").includes(text)).length;
          }
      }).observe(g.document.body, { childList: true, subtree: true });
    },
    [oa.toasts, words] as const,
  );
}

function toastsCounted(page: Page): Promise<number> {
  return page.evaluate((key) => (globalThis as unknown as Record<string, number>)[key] ?? 0, oa.toasts);
}

describe("raccoon-vtt: the combat flow", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
    dmCdp = await dmContext.newCDPSession(dm);
    anaContext = await browser.newContext({ viewport: DESK });
    ana = await anaContext.newPage();
    anaConsole.attach(ana);
    await anaSocket.attach(anaContext, ana);
    cyContext = await browser.newContext({ viewport: DESK });
    cy = await cyContext.newPage();
    cyConsole.attach(cy);
    await cySocket.attach(cyContext, cy);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, anaConsole, cyConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").filter((l) => !/"request completed"|"incoming request"/.test(l)).slice(-80).join("\n"));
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

  test("1. a DM's room with Ana's Bree, Cy's own character, twelve goblins and a chest, in a fight of fourteen", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    const password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    run.bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;

    const join = async (context: BrowserContext, name: string, color: string) => {
      const headers = { Origin: server.origin, "content-type": "application/json" };
      const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
      assert.ok(joined.ok(), `joining answered ${joined.status()}`);
      const { ticket } = (await joined.json()) as { ticket: string };
      const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
      assert.ok(done.ok(), `completing the join answered ${done.status()}`);
      return ((await done.json()) as { member: { id: string } }).member.id;
    };
    run.anaId = await join(anaContext, "Ana", "#30a46c");
    run.cyId = await join(cyContext, "Cy", "#e5484d");

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "scene.create", scene: { id: run.otherSceneId, name: "The road", bounds: { w: 30, h: 20 } } });
    // New rooms let players create characters. Test 9 checks companions work without that.
    await ops.send({ t: "room.update", settings: { playersCreateCharacters: false } });
    await ops.send({ t: "character.create", character: { id: run.bree.characterId, name: "Bree", size: "medium", ownerIds: [run.anaId], actor: actor(31, 16) } });
    await ops.send({ t: "character.create", character: { id: run.cyPc.characterId, name: "Cyra", size: "medium", ownerIds: [run.cyId], actor: actor(20, 14) } });
    const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } });
    await ops.send(token(run.bree.id, { kind: "pc", name: "Bree", x: 5, y: 5, disposition: "ally", actor: { ref: run.bree.characterId } }));
    await ops.send(token(run.cyPc.id, { kind: "pc", name: "Cyra", x: 9, y: 5, disposition: "ally", actor: { ref: run.cyPc.characterId } }));
    for (const [i, id] of run.goblins.entries()) {
      await ops.send(token(id, { kind: "monster", name: goblinName(i), number: undefined, x: 12 + (i % 6), y: 2 + Math.floor(i / 6) * 2, disposition: "hostile", actor: { inline: actor(7) } }));
    }
    await ops.send(token(run.chest, { kind: "object", name: "Chest", x: 3, y: 12, hpVisibility: "hidden", actor: { inline: actor(10, 12) } }));
    // Fourteen rows: Bree first, Cyra, then the goblins, with distinct values so the order is fixed.
    const entries = [
      { id: namedId("e-bree"), tokenId: run.bree.id, value: 25 },
      { id: namedId("e-cy"), tokenId: run.cyPc.id, value: 24 },
      ...run.goblins.map((tokenId, i) => ({ id: namedId(`e-g${i}`), tokenId, value: 20 - i })),
    ];
    await ops.send({ t: "encounter.start", entries });
    await ops.send({ t: "encounter.next" });
    await waitFor("every row in the DM's view, Bree acting", () => (dmSocket.state?.encounter?.entries.length === 14 && dmSocket.state.encounter.activeEntryId === namedId("e-bree") ? true : null));

    await ana.goto(`${server.origin}/r/${run.roomId}`);
    await ana.getByRole("status", { name: "Connected" }).first().waitFor();
    await cy.goto(`${server.origin}/r/${run.roomId}`);
    await cy.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("1b. the new room keeps every goblin's place out of Ana's order and frames before its turn, and Everyone shows her the whole order (docs/design/design-v1-combat-flow.md 11)", async () => {
    await waitFor("Ana's order of the party alone", () => (anaSocket.state?.encounter?.entries.length === 2 ? true : null));
    assert.deepEqual(anaSocket.state!.encounter!.entries.map((e) => e.id), [namedId("e-bree"), namedId("e-cy")]);
    assert.equal(anaSocket.state!.encounter!.activeEntryId, namedId("e-bree"));
    for (const i of run.goblins.keys()) assert.equal(anaSocket.everSaw(`"e-g${i}"`), false, `goblin ${i + 1}'s row reached Ana`);
    // The rest of this file reads the whole order, as a room from before the setting does.
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "all" } });
    await waitFor("Ana's whole order", () => (anaSocket.state?.encounter?.entries.length === 14 ? true : null));
    await waitFor("Cy's whole order", () => (cySocket.state?.encounter?.entries.length === 14 ? true : null));
  });

  test("2. the round header sticks while the order scrolls under it, and one whole row always shows under it, and on a phone held upright the round stands with its buttons in a foot no scroll moves", async () => {
    const sizes = [
      { width: 390, height: 844, scale: 1 },
      { width: 390, height: 844, scale: 1.3 },
      { width: 844, height: 390, scale: 1 },
      { width: 844, height: 390, scale: 1.3 },
      { width: 1280, height: 800, scale: 1 },
      { width: 1280, height: 800, scale: 1.3 },
      { width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 },
    ];
    for (const view of sizes) {
      const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await setUp(dm, dmCdp, view);
      await openTracker(dm);
      // At 130% this sheet has no room for a foot with 200 px of the order over it, so the round stays over the order there.
      if (view.width === 390 && view.scale === 1) {
        const foot = dm.locator("[data-turn-foot]");
        await foot.waitFor();
        assert.equal(await dm.locator("[data-round-header]").count(), 0, `${label}: the round stands over the list too`);
        const next = foot.getByRole("button", { name: "Next turn", exact: true });
        const at = (await next.boundingBox())!;
        for (const to of [0, 220, 5000]) {
          await scrollPane(dm, to);
          // The names in the order are lines of 19.2 px, so the page may end between two pixels, and scrolled to its end the foot then stands up to half a pixel higher. The browser draws it on the same pixel.
          const now = (await next.boundingBox())!;
          assert.ok(Math.abs(now.y - at.y) < 0.5, `${label}: Next moved from ${at.y} to ${now.y} as the panel scrolled to ${to}`);
          assert.deepEqual({ ...now, y: at.y }, at, `${label}: Next moved as the panel scrolled to ${to}`);
          assert.ok(await wholeInReach(next), `${label}: Next does not take a tap, scrolled to ${to}`);
        }
        await scrollPane(dm, 220);
        await shots.take(dm, "combat-foot-390-scrolled");
        continue;
      }
      await scrollPane(dm, 0);
      // The form follows the measured room: the header and two standard rows (client/features/encounter/logic.ts roundHeaderForm).
      const room = await headerRoom(dm);
      const scroller = room.scroller;
      const need = { full: room.header + 2 * room.row, compact: room.compactHeader + 2 * room.row };
      if (room.form === "full") assert.ok(scroller >= need.full, `${label}: a full header sticks in ${scroller} px, under its ${need.full}`);
      if (room.form === "compact") assert.ok(scroller >= need.compact, `${label}: a compact header sticks in ${scroller} px, under its ${need.compact}`);
      // A header that scrolls is drawn in full, so its height is the full one.
      if (room.form === "static") assert.ok(scroller < need.compact, `${label}: ${scroller} px holds a compact header (${need.compact}) and should stick`);
      // Scrolled into the list, through a whole row interval, the header keeps the scroller's top and a whole row shows under it.
      await scrollPane(dm, 220);
      const mid = await measure(dm);
      if (mid.sticky) {
        await sweepRowInterval(dm, 220, label);
        assert.ok(await wholeInReach(dm.locator("[data-round-header]").getByRole("button", { name: "Next" })), `${label}: Next does not take a tap at this scroll`);
      }
      if (view.width === 1280 && view.scale === 1) {
        assert.ok(mid.sticky, `${label}: the side panel's header should stick`);
        await shots.take(dm, "combat-header-1280-scrolled");
      }
      // Since the QOL pass's top bar the bars here leave a side sheet too short, so the tracker opens in the very short mode over the whole screen, with the room to stick its header: the form follows the room.
      if (view.width === 844 && view.scale === 1.3) {
        await shots.take(dm, "combat-header-844-130");
        assert.equal(mid.sticky, room.form !== "static", `${label}: a ${room.form} header in a ${scroller} px sheet ${mid.sticky ? "sticks" : "scrolls"}`);
      }
      if (view.width === 480) await shots.take(dm, "combat-header-480-130");
    }
  });

  test("2b. at 480 x 320 at 130% the tracker opens as the very short sheet, its header sticky with a row's value box in reach under it, with the bar folded into the sheet's header or not", async () => {
    const view = { width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 };
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-modal="true"]');
    // A value box focused deep in the order scrolls into view under the stuck header (its scroll margin), where a tap reaches it.
    const valueBoxInReach = async (row: number) => {
      const box = dm.locator("[data-round-section] ol > li").nth(row).getByRole("button", { name: /Initiative \d+/ });
      await box.focus();
      await dm.waitForTimeout(100);
      return wholeInReach(box);
    };
    await setUp(dm, dmCdp, view);
    await openTracker(dm);
    await sheet.waitFor();
    /*
     * The sheet's body is about 169 layout px, the full-screen dialog
     * drawing no border (docs/design/design-v1-layout-hierarchy.md 4.2). That
     * holds the full header (56) and two standard rows (108), so the header
     * sticks whole (logic.ts roundHeaderForm).
     */
    const rest = await measure(dm);
    const body = (await headerRoom(dm)).scroller;
    assert.ok(body >= 166 && body <= 171, `the very short sheet's body is ${body} layout px, not about 169`);
    assert.ok(rest.sticky, "the header does not stick in the very short sheet");
    assert.equal((await headerRoom(dm)).form, "full", "the very short sheet's header stands whole");
    await scrollPane(dm, 220);
    await sweepRowInterval(dm, 220, "the very short sheet");
    for (const row of [5, 9]) assert.ok(await valueBoxInReach(row), `row ${row}'s value box is out of reach under the header`);
    assert.ok(await wholeInReach(dm.locator("[data-round-header]").getByRole("button", { name: "Next" })), "Next is out of reach");
    await shots.take(dm, "combat-header-480-130-very-short");
    /*
     * A tap on a row selects its creature and closes the sheet. Opened again,
     * the sheet's header holds the folded bar's button, and the round header
     * still sticks with the order in reach under it. The sheet's header
     * stacks only with the alerts' button beside it too
     * (docs/design/design-v1-layout-hierarchy.md 4.2), which layout.e2e.ts checks.
     */
    await dm.getByRole("button", { name: /^Goblin 3[.,]/ }).first().click();
    await bar(dm, "Goblin 3").waitFor();
    await openTracker(dm);
    await sheet.waitFor();
    await sheet.getByRole("button", { name: "Show Goblin 3 actions" }).waitFor();
    assert.ok((await measure(dm)).sticky, "the header does not stick with the bar's button in the sheet's header");
    // The bar's button alone does not stack the sheet's header (docs/design/design-v1-layout-hierarchy.md 4.2), so the body keeps room for the round's.
    assert.equal((await headerRoom(dm)).form, "full", "the bar's button took the round header's room");
    assert.ok(await valueBoxInReach(7), "a value box is out of reach under the header");
    assert.ok(await wholeInReach(dm.locator("[data-round-header]").getByRole("button", { name: "Next" })), "Next is out of reach");
    await shots.take(dm, "combat-header-480-130-very-short-bar-folded");
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await dm.keyboard.press("Escape");
  });

  test("2c. a DM's row with no tie to settle keeps no room for a drag handle, so its name starts at its picture, and the names show whole in the very short sheet (SFB-P-13)", async () => {
    const rowsOf = () =>
      dm.evaluate(() => {
        type El = { querySelector(s: string): El | null; querySelectorAll(s: string): ArrayLike<El>; getAttribute(n: string): string | null; getBoundingClientRect(): Rect; scrollWidth: number; clientWidth: number; textContent: string | null };
        const g = globalThis as unknown as { document: { querySelectorAll(s: string): ArrayLike<El> } };
        return Array.from(g.document.querySelectorAll("[data-round-section] [data-entry-row]")).map((li) => {
          const name = li.querySelector("[data-row-name]");
          const line = li.querySelector("[data-row-button]")!.getBoundingClientRect().left - li.getBoundingClientRect().left;
          return { tied: li.querySelector('[data-drag-slot][role="button"]') !== null, line, name: name?.textContent ?? "", room: name ? name.clientWidth - name.scrollWidth : -1 };
        });
      });
    await setUp(dm, dmCdp, { width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 });
    await openTracker(dm);
    const narrow = await rowsOf();
    assert.ok(narrow.some((r) => !r.tied), "no untied row to look at");
    for (const r of narrow.filter((row) => !row.tied)) {
      assert.ok(r.line <= 1, `${r.name}'s row starts ${r.line} px in, in the very short sheet`);
      assert.ok(r.room >= 0, `${r.name} is cut off by ${-r.room} px`);
    }
    await shots.take(dm, "combat-very-short-rows");
    await dm.keyboard.press("Escape");
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openTracker(dm);
    for (const r of await rowsOf()) assert.equal(r.line > 1, r.tied, `${r.name}'s row starts ${r.line} px in, in the side panel`);
  });

  test("2d. at 480 x 320 at 130% a notice that comes and goes keeps the round header stuck and in its form: Ana's End turn stays in reach as Your turn arrives, and the DM's Next as a toast does (SFB-P-15, SFB-P-18)", async () => {
    const view = { width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 };
    const modal = (page: Page) => page.locator('dialog[data-rvtt-sheet][aria-modal="true"]');
    /*
     * The header's form and the body it is picked from: the scroller plus
     * the room the passing notices take, counted as pages/modalSlot.tsx
     * passingNoticesPx counts it. Counting a gap that is not drawn turned
     * the compact header full for the seconds a notice showed. `need` is
     * what the form as drawn needs of the body: the header and two
     * standard rows.
     */
    const room = (page: Page) =>
      page.evaluate(() => {
        type El = { offsetHeight: number; clientHeight: number; dataset: Record<string, string | undefined>; parentElement: El | null; closest(s: string): El | null; querySelector(s: string): El | null; querySelectorAll(s: string): ArrayLike<El> };
        const g = globalThis as unknown as { document: { querySelector(s: string): El | null }; getComputedStyle(e: El): { rowGap: string } };
        const header = g.document.querySelector("[data-round-header]")!;
        const notices = header.closest("dialog")!.querySelector("[data-rvtt-modal-notices]")!;
        const gap = parseFloat(g.getComputedStyle(notices).rowGap) || 0;
        let passing = 0;
        for (const name of ["turn", "toasts"]) {
          const place = notices.querySelector(`[data-rvtt-modal-slot="${name}"]`);
          if (place && place.offsetHeight > 0) passing += place.offsetHeight + gap;
        }
        const rows = Array.from(header.closest("[data-round-section]")!.querySelectorAll("[data-standard-row]"));
        const order = rows[0]?.parentElement;
        const row = Math.min(...rows.map((r) => r.offsetHeight)) + (order ? parseFloat(g.getComputedStyle(order).rowGap) || 0 : 0);
        return { form: header.dataset.form ?? "", body: header.closest("[data-pane-body]")!.clientHeight + passing, passing, need: header.offsetHeight + 2 * row };
      });
    /*
     * The form once the header has settled in it: static, or stuck with
     * room for two standard rows under it, the rule the form is picked by
     * (logic.ts roundHeaderForm). Her turn brings End turn into the full
     * header in the same render as "Your turn", and the header picks its
     * form again only after its ResizeObserver runs and React renders the
     * result, a frame or more later and longer on a busy machine. Read in
     * between, it is still the form from before End turn came. With
     * `notice`, it has to settle while the notice still shows.
     */
    const settled = (page: Page, label: string, notice: boolean) => {
      let last: Awaited<ReturnType<typeof room>> | null = null;
      return waitFor(`${label}: the round header settling in its form`, async () => {
        const now = await room(page);
        assert.ok(!notice || now.passing > 0, `${label}: the notice went before the round header settled in a form with room for two rows under it: ${JSON.stringify(last)}`);
        last = now;
        return now.form === "static" || now.body + 1 >= now.need ? now : null;
      });
    };
    const stuck = async (page: Page, button: string, label: string) => {
      const now = await settled(page, label, true);
      assert.notEqual(now.form, "static", `${label}: the round header stopped sticking`);
      assert.ok(await wholeInReach(page.locator("[data-round-header]").getByRole("button", { name: button })), `${label}: ${button} is out of reach`);
      return now;
    };
    const keeps = (during: { form: string; body: number }, rest: { form: string; body: number }, label: string) => {
      assert.equal(during.form, rest.form, `${label}: the round header changed form while the notice showed`);
      assert.ok(Math.abs(during.body - rest.body) <= 1, `${label}: the notice took ${rest.body - during.body} px more than was counted`);
    };
    const anaCdp = await anaContext.newCDPSession(ana);
    let cyraActs = false;
    try {
      // Cyra's turn, with Ana's order scrolled, then Bree's again: "Your turn" takes its place over the body for a few seconds.
      await ops.send({ t: "encounter.next" });
      cyraActs = true;
      await waitFor("Cyra's turn", () => (dmSocket.state?.encounter?.activeEntryId === namedId("e-cy") ? true : null));
      await setUp(ana, anaCdp, view);
      await openTracker(ana);
      await modal(ana).waitFor();
      await scrollPane(ana, 220);
      await ops.send({ t: "encounter.prev" });
      cyraActs = false;
      await modal(ana).locator('[data-rvtt-modal-slot="turn"] [role="status"]', { hasText: "Your turn" }).waitFor();
      const anaDuring = await stuck(ana, "End turn", "Ana, as Your turn shows");
      await shots.take(ana, "combat-header-480-130-your-turn-scrolled");
      // Her turn brings End turn into the header, so its form is compared with the one it settles in once the notice goes.
      await modal(ana).locator('[data-rvtt-modal-slot="turn"]:empty').waitFor({ state: "attached", timeout: 15_000 });
      keeps(anaDuring, await settled(ana, "Ana, once Your turn has gone", false), "Ana, as Your turn shows");
      await ana.keyboard.press("Escape");
      await modal(ana).waitFor({ state: "detached" });

      // The DM's order scrolled, and a whisper from Ana comes as a toast.
      await setUp(dm, dmCdp, view);
      await openTracker(dm);
      await modal(dm).waitFor();
      await scrollPane(dm, 220);
      const dmRest = await settled(dm, "the DM, before the toast", false);
      const anaCookie = (await anaContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
      const anaOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: anaCookie });
      try {
        const dmId = Object.values(dmSocket.state!.members).find((m) => m?.kind === "dm")!.id;
        await anaOps.send({ t: "log.whisper", to: [dmId], text: "Behind you!" });
      } finally {
        anaOps.close();
      }
      await modal(dm).locator('[data-rvtt-modal-slot="toasts"] [data-toast]').first().waitFor();
      keeps(await stuck(dm, "Next", "the DM, as a toast shows"), dmRest, "the DM, as a toast shows");
      await shots.take(dm, "combat-header-480-130-toast-scrolled");
      await dm.keyboard.press("Escape");
      await modal(dm).waitFor({ state: "detached" });
    } finally {
      /*
       * Whatever failed above, Bree acts again and Ana's page is back at
       * the desk with no sheet, as the steps after this one find it. They
       * use her page without loading it again, and a very short sheet left
       * open is modal, so it would take every tap they make. The next
       * step loads the DM's page again first.
       */
      if (cyraActs) await ops.send({ t: "encounter.prev" });
      await setUp(ana, anaCdp, { ...DESK, scale: 1 });
      await anaCdp.detach();
    }
  });

  test("3. a sheet just tall enough for the compact header and two rows sticks it as one 44 px row, a whole row showing at every offset, and 2 px less scrolls it with the order", async () => {
    /*
     * The same phone held sideways, resized with the sheet open until its
     * scroller is a given height, as the turn band does. A resize, not a
     * reload: the server delays a session's snapshots past 20 a minute.
     */
    await setUp(dm, dmCdp, { width: 844, height: 390, scale: 1 });
    await openTracker(dm);
    const sized = async (target: number): Promise<HeaderRoom> => {
      let height = dm.viewportSize()!.height;
      let room = await headerRoom(dm);
      for (let i = 0; i < 6 && room.scroller !== target; i++) {
        height -= room.scroller - target;
        await dm.setViewportSize({ width: 844, height });
        // Settled once two frames apart measure the same.
        let last = -1;
        room = await headerRoom(dm);
        while (room.scroller !== last) {
          last = room.scroller;
          await dm.waitForTimeout(50);
          room = await headerRoom(dm);
        }
      }
      assert.equal(room.scroller, target, `no height gives a ${target} px scroller: the last was ${room.scroller} px at ${height}`);
      return room;
    };
    // Tall enough for the full header, in a window still under 500 px, so every size here keeps a sideways phone's sheet padding.
    const tall = await sized(250);
    assert.equal(tall.form, "full");
    const full = tall.header;
    const compactNeed = tall.compactHeader + 2 * tall.row;
    assert.ok(compactNeed < full + 2 * tall.row, "the compact header is shorter than the full one");
    // At exactly the compact header and two rows, the tightest a sticky header gets.
    const tight = await sized(compactNeed);
    assert.equal(tight.form, "compact");
    const m = await measure(dm);
    assert.ok(m.sticky, "the compact header sticks");
    assert.ok(Math.abs(m.compactRow - 44) <= 1, `the compact header's row is ${m.compactRow} px, not 44`);
    await sweepRowInterval(dm, 200, `a ${compactNeed} px sheet`);
    // The whole whose-turn line stays in the header for a screen reader, ending in an ellipsis on screen.
    assert.match((await dm.locator("[data-round-header]").textContent()) ?? "", /Round 1.*Bree's turn|Round 1.*Press Start/);
    await shots.take(dm, "combat-header-compact");
    // At exactly the full header and two rows, it sticks in full, with a whole row at every offset.
    const fullTight = await sized(full + 2 * tall.row);
    assert.equal(fullTight.form, "full");
    await sweepRowInterval(dm, 200, `a ${full + 2 * tall.row} px sheet`);
    // 2 px under the compact need, it scrolls with the order in full.
    const short = await sized(compactNeed - 2);
    assert.equal(short.form, "static");
    assert.equal((await measure(dm)).sticky, false);
  });

  test("3-dp3. a resize that changes the round header's form draws the new form in the frame it resized, never a frame of the old one (W7-FC-1)", async () => {
    // Too short for the turn strip to take its band first (client/pages/topBarFit.ts roomyBar), so the strip keeps the bar's row at every height below and a resize changes the sheet alone.
    await setUp(dm, dmCdp, { width: 844, height: 360, scale: 1 });
    await openTracker(dm);
    /*
     * A second observer of the scroller, made after the header's own, runs
     * after it in the same frame's resize step, just before that frame
     * paints, so the form it reads is the form that frame shows. A form
     * the header picked but React drew a task later reads as the old one.
     */
    await dm.evaluate(() => {
      type El = { dataset: Record<string, string | undefined>; closest(s: string): El | null };
      const g = globalThis as unknown as { document: { querySelector(s: string): El | null }; ResizeObserver: new (cb: () => void) => { observe(e: El): void }; rvttPainted: string[] };
      const header = g.document.querySelector("[data-round-header]")!;
      g.rvttPainted = [];
      new g.ResizeObserver(() => g.rvttPainted.push(header.dataset.form ?? "")).observe(header.closest("[data-pane-body]")!);
    });
    const painted = () => dm.evaluate(() => (globalThis as unknown as { rvttPainted: string[] }).rvttPainted.at(-1) ?? "");
    const resized = async (scroller: number, form: string) => {
      const before = await headerRoom(dm);
      await dm.setViewportSize({ width: 844, height: dm.viewportSize()!.height + scroller - before.scroller });
      const after = await waitFor(`a ${scroller} px scroller in its ${form} form`, async () => {
        const now = await headerRoom(dm);
        return now.form === form ? now : null;
      });
      assert.equal(await painted(), after.form, `at ${after.scroller} px the frame that resized it showed the old form`);
    };
    const rest = await headerRoom(dm);
    assert.equal(rest.form, "full", "the sideways phone's sheet starts with a full header");
    const compactNeed = rest.compactHeader + 2 * rest.row;
    await resized(compactNeed + 4, "compact");
    await resized(compactNeed - 4, "static");
    await resized(compactNeed + 4, "compact");
    await resized(rest.scroller, "full");
  });

  test("fu31-c. the compact round header never cuts its round: at 320 x 568 at 130%, a sheet with room for the compact row and two rows has none in that row for \"Round 1\" beside Previous and Next, so the header shows in full and scrolls with the order, while at 390 x 844 at 130% it sticks as one compact row (FU30-ROUND-COMPACT)", async () => {
    for (const view of [
      { width: 320, height: 568, scale: 1.3, form: "static" },
      { width: 390, height: 844, scale: 1.3, form: "compact" },
    ]) {
      const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await setUp(dm, dmCdp, view);
      await openTracker(dm);
      const { room, height, low } = await toCompactBand(dm, view);
      assert.ok(room.scroller >= low && room.form !== "full", `${at}: no height gives a scroller over ${low} px with no room for the full header: the last was ${room.scroller} px at ${height}, ${room.form}`);
      const round = await dm.locator("[data-round-header]").evaluate((header) => {
        type R = { left: number; right: number };
        type El = { textContent: string | null; parentElement: El | null; getBoundingClientRect(): R };
        const root = header as unknown as El & { querySelectorAll(s: string): ArrayLike<El>; ownerDocument: { defaultView: { getComputedStyle(e: El): { overflowX: string } } } };
        const span = Array.from(root.querySelectorAll("span")).find((el) => /^Round \d+$/.test(el.textContent ?? ""));
        if (!span) return { words: null, cut: 0 };
        const words = span.getBoundingClientRect();
        let cut = 0;
        for (let box = span.parentElement; box && box !== root; box = box.parentElement) {
          if (root.ownerDocument.defaultView.getComputedStyle(box).overflowX !== "visible") cut = Math.max(cut, words.right - box.getBoundingClientRect().right);
        }
        return { words: span.textContent, cut };
      });
      await shots.take(dm, `fu31-round-${view.width}-${Math.round(view.scale * 100)}-${room.scroller}`);
      assert.ok(round.words, `${at}: no "Round N" in the header`);
      assert.ok(round.cut <= 0.5, `${at}: "${round.words}" is cut by ${round.cut.toFixed(1)} px in a ${room.scroller} px sheet's ${room.form} header`);
      assert.equal(room.form, view.form, `${at}: a ${room.scroller} px sheet's header`);
      assert.equal((await measure(dm)).sticky, view.form !== "static", `${at}: the header's stickiness`);
    }
  });

  test("fu31-n. a clock past its time drops the compact round header to scroll in full, and Next's fresh countdown, which fits beside Previous and Next, brings the compact row back with no resize, at 430 x 932 at 130% (FU31 review F2, ASTRA-02)", async () => {
    const view = { width: 430, height: 932, scale: 1.3 };
    const header = dm.locator("[data-round-header]");
    const turn = dmSocket.state?.encounter?.activeEntryId ?? null;
    assert.ok(turn, "a fight under way, with a turn to time");
    let moved = false;
    try {
      await setUp(dm, dmCdp, view);
      await openTracker(dm);
      const { room } = await toCompactBand(dm, view);
      assert.equal(room.form, "compact", `the header in a ${room.scroller} px sheet with no clock`);
      // Within 8 s the turn's clock is past its time, and "Time's up" leaves the row no room. The next turn's 8 s are time enough to see the row come back.
      await ops.send({ t: "room.update", settings: { turnTimerSec: 8 } });
      await waitFor("the header scrolling in full, its clock past its time", async () => (await headerRoom(dm)).form === "static" || null);
      assert.match((await header.getByRole("timer").textContent()) ?? "", /Time's up/);
      await shots.take(dm, "fu31-round-clock-over");
      await header.getByRole("button", { name: "Next turn", exact: true }).click();
      moved = true;
      // Nothing resizes: only the shorter clock and the new turn's words tell the header.
      await waitFor("the compact row back with the next turn's countdown", async () => (await headerRoom(dm)).form === "compact" || null, 4_000);
      assert.doesNotMatch((await header.getByRole("timer").textContent()) ?? "", /Time's up/);
      await shots.take(dm, "fu31-round-clock-fresh");
    } finally {
      await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } });
      if (moved) {
        await header.getByRole("button", { name: "Previous turn", exact: true }).click();
        await waitFor("the turn back where it was", () => dmSocket.state?.encounter?.activeEntryId === turn || null);
      }
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    }
  });

  test("fu31-o. the compact round header's ellipsis never paints over \"Round 1\" or its clock: at 430 x 932 at 130%, the window narrowed 1 px at a time from 24 px more than the row needs for them to 4 px less, with no clock and with one, the order's rows growing a line under the narrowest (FU31 review ASTRA-01)", async () => {
    const view = { width: 430, height: 932, scale: 1.3 };
    const off: string[] = [];
    try {
      await setUp(dm, dmCdp, view);
      await openTracker(dm);
      const { room, height } = await toCompactBand(dm, view, true);
      assert.equal(room.form, "compact", `the header in a ${room.scroller} px sheet with no clock`);
      // Ten minutes a turn, so the clock keeps its four figures while the window narrows.
      for (const timer of [0, 600]) {
        const at = timer ? "with a clock" : "with no clock";
        await ops.send({ t: "room.update", settings: { turnTimerSec: timer } });
        await dm.setViewportSize({ width: view.width, height });
        const clock = dm.locator("[data-round-header]").getByRole("timer");
        await waitFor(`the header ${at}`, async () => ((await clock.count()) > 0) === timer > 0 || null);
        await waitFor(`the compact row ${at}`, async () => (await headerRoom(dm)).form === "compact" || null);
        // The window narrower by the room the heading leaves after them leaves none.
        const edge = view.width - Math.floor((await roundWords(dm)).spare);
        let close = 0;
        for (let width = edge + 24; width >= edge - 4; width--) {
          await dm.setViewportSize({ width, height });
          // Two frames: the resize's own, in which the header picks its form, and one after.
          await dm.evaluate(() => {
            const g = globalThis as unknown as { requestAnimationFrame(fn: () => void): number };
            return new Promise<void>((done) => g.requestAnimationFrame(() => g.requestAnimationFrame(done)));
          });
          if ((await headerRoom(dm)).form !== "compact") continue;
          // Where less than an ellipsis is left after them, the ellipsis would land on them.
          if ((await roundWords(dm)).spare < 16) close++;
          const wrong = await roundNotWhole(dm);
          if (wrong) off.push(`${width} x ${height} ${at}: ${wrong}`);
        }
        assert.ok(close >= 3, `${at}: the row was compact with less than 16 px after them at only ${close} widths`);
        await shots.take(dm, `fu31-round-edge-${timer ? "clock" : "plain"}`);
      }
    } finally {
      await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } });
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    }
    assert.deepEqual(off, [], "the round or its clock not drawn whole");
  });

  test("fu31-k. in a fight, the side panel's Add creatures leaves no button alone under the others, at 1440 x 900 and 1280 x 800, at 85%, 100%, 115% and 130% (LP22-ALIGN-6)", async () => {
    const off: string[] = [];
    try {
      for (const scale of [0.85, 1, 1.15, 1.3]) {
        for (const [i, size] of [{ width: 1440, height: 900 }, DESK].entries()) {
          const at = `${size.width} x ${size.height} at ${Math.round(scale * 100)}%`;
          if (i === 0) await setUp(dm, dmCdp, { ...size, scale });
          else {
            await dm.setViewportSize(size);
            await dm.waitForTimeout(400);
          }
          await openTracker(dm);
          const add = await trackerFold(dm, "Add creatures");
          await add.getByRole("button", { name: /^Everyone here/ }).waitFor();
          await add.scrollIntoViewIfNeeded();
          off.push(...alignmentLines(await measureAlignment(add), `Add creatures at ${at}`));
          await shots.take(dm, `fu31-add-to-fight-${size.width}-${Math.round(scale * 100)}`);
        }
      }
    } finally {
      await trackerFold(dm, "Add creatures", false);
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    }
    assert.deepEqual(off, [], "out of line by more than 1 px");
  });

  test("4. scrolling to Initiative values takes the header away, and focus moving through the rows never lands under it, nor under the foot of a phone's sheet", async () => {
    for (const view of [{ ...DESK, height: 560, scale: 1 }, { width: 390, height: 844, scale: 1 }]) {
      await setUp(dm, dmCdp, view);
      const section = await openTracker(dm);
      const foot = view.width === 390;
      await trackerFold(dm, "Initiative values");
      if (!foot) {
        // The fold's title at the scroller's top: the round section has scrolled past, so its header went with it.
        const title = dm.getByRole("button", { name: /^Initiative values/ });
        await title.evaluate((h) => (h as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "start" }));
        const gone = await measure(dm);
        const at = await title.boundingBox();
        assert.ok(at && gone.header.bottom <= at.y + 1, `the header still covers Initiative values: ${JSON.stringify({ header: gone.header, at })}`);
        await shots.take(dm, "combat-header-gone");
      }
      /** What the focused row's control shows between: the header's bottom edge or the scroller's top, and the foot's top edge. */
      const clear = async (label: string) => {
        await dm.waitForTimeout(60);
        const where = await dm.evaluate(() => {
          type El = { getBoundingClientRect(): Rect; closest(s: string): El | null };
          const doc = (globalThis as unknown as { document: { activeElement: El | null; querySelector(s: string): El | null } }).document;
          const a = doc.activeElement;
          if (!a || !a.closest("[data-round-section] ol")) return null;
          const { top, bottom } = a.getBoundingClientRect();
          return { top, bottom, over: (doc.querySelector("[data-round-header]") ?? a.closest("[data-pane-body]"))!.getBoundingClientRect()[doc.querySelector("[data-round-header]") ? "bottom" : "top"], under: doc.querySelector("[data-turn-foot]")?.getBoundingClientRect().top ?? null };
        });
        if (!where) return;
        assert.ok(where.top >= where.over - 1, `${label} left focus under the header: ${JSON.stringify(where)}`);
        if (where.under !== null) assert.ok(where.bottom <= where.under + 1, `${label} left focus under the foot: ${JSON.stringify(where)}`);
      };
      // Shift+Tab from the first control of the values back into the last rows.
      await dm.getByRole("radio", { name: "One per kind" }).focus();
      for (let i = 0; i < 12; i++) {
        await dm.keyboard.press("Shift+Tab");
        await clear(`Shift+Tab ${i + 1} at ${view.width} px`);
      }
      // Tab down the list from its first row.
      await section.locator("[data-row-button]").first().focus();
      for (let i = 0; i < 24; i++) {
        await dm.keyboard.press("Tab");
        await clear(`Tab ${i + 1} at ${view.width} px`);
      }
      await trackerFold(dm, "Initiative values", false);
      if (foot) await dm.keyboard.press("Escape");
    }
  });

  test("5. the tracker's parts run by use, the ones beside the order folded with their state, the roll card under Auto initiative with its badge for a mode and no added words, and a player's run Your creatures first", async () => {
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openTracker(dm);
    const FOLDED = ["Add creatures", "Initiative values", "HP changes", "Fight settings"];
    assert.deepEqual((await headings(dm)).filter((h) => FOLDED.some((f) => h.startsWith(f))).map((h) => FOLDED.find((f) => h.startsWith(f))), FOLDED);
    await trackerFold(dm, "Initiative values");
    // Twelve goblins with values: re-roll them, and the card of what it rolled sits under the button. The choice outlasts the part's folding, and the roll reads it.
    const reroll = dm.getByRole("checkbox", { name: "Re-roll monsters that have a value" });
    await reroll.check();
    await trackerFold(dm, "Initiative values", false);
    await reroll.waitFor({ state: "detached" });
    await trackerFold(dm, "Initiative values");
    assert.equal(await reroll.isChecked(), true, "the choice to re-roll stands after a fold");
    await dm.getByRole("button", { name: /^Auto Initiative \(\d+\)/ }).click();
    const card = dm.getByRole("region", { name: "Auto Initiative results" });
    await card.waitFor();
    const button = await dm.getByRole("button", { name: /^Auto Initiative \(\d+\)/ }).boundingBox();
    const cardBox = await card.boundingBox();
    assert.ok(button && cardBox && cardBox.y > button.y, "the roll card sits under Auto Initiative's button");
    // Auto Initiative's results read as they did before the one-roll menu (D-261030-584): plain dice show no badge, "Normal" or "Secret".
    const plain = await card.innerText();
    assert.ok(!/\b(Adv|Dis|Normal|Secret)\b/.test(plain), `a plain result names no mode: ${plain}`);
    await shots.take(dm, "combat-order-dm");
    // Advantage from the one-roll menu shows as the Adv badge each result always had for it, with no added words.
    const auto = dm.getByRole("button", { name: /^Auto Initiative \(\d+\)/ });
    await auto.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "center" }));
    await auto.focus();
    await dm.keyboard.press("ContextMenu");
    await dm.getByRole("menu", { name: "Roll options for Initiative" }).getByRole("menuitem", { name: "Roll with Advantage" }).click();
    await card.getByText("Adv", { exact: true }).first().waitFor();
    const advantage = await card.innerText();
    assert.ok(!/\b(Normal|Secret)\b/.test(advantage), `an Advantage result adds no words: ${advantage}`);
    await shots.take(dm, "combat-auto-advantage");
    await openTracker(ana);
    assert.ok(!(await headings(ana)).includes("Your creatures"), "Bree is in the fight already, so Your creatures is gone");
  });

  test("5b. auto initiative's dice are the server's, secret to the DM, and a row's Roll sets the goblin's row and Ana's sets Bree's to the total that landed (docs/design/design-v1-roll-options.md 4.5, 7)", async () => {
    type DiceLine = Extract<LogEvent, { type: "dice" }>;
    const lines = (): DiceLine[] => (dmSocket.state?.log ?? []).flatMap((e) => (e.data?.type === "dice" ? [e.data] : []));
    const auto = lines().filter((l) => l.rolls.some((r) => r.label?.startsWith("Initiative")));
    assert.ok(auto.length > 0 && auto.every((l) => l.to === "dm"), "test 5's auto initiative left no secret dice line");
    const value = (entryId: string) => dmSocket.state?.encounter?.entries.find((e) => e.id === entryId)?.value;
    // Roll sits beside the value box where an unset row has room, else in the row's options, where a set row's replaces its value.
    const rollRow = async (page: Page, name: string, entryId: string) => {
      const roll = page.getByRole("button", { name: new RegExp(`^Roll [+−-]\\d+ Initiative for ${name}(, replacing -?\\d+)?$`) }).first();
      if (!(await roll.isVisible())) await page.getByRole("button", { name: `${name} options` }).click();
      const before = lines().length;
      await roll.click();
      const line = await waitFor(`${name}'s initiative line`, () => lines().slice(before).find((l) => l.rolls[0]?.label === "Initiative") ?? null);
      const total = line.rolls[0]!.total;
      await waitFor(`${name}'s row set to ${total}`, () => (value(entryId) === total ? true : null));
    };
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openTracker(dm);
    // A set row offers Roll only in its options, as "Roll again", so a stray tap never reorders the fight (W7B-P-6).
    const setRoll = dm.getByRole("button", { name: new RegExp(`^Roll [+−-]\\d+ Initiative for ${goblinName(0)}, replacing -?\\d+$`) });
    assert.equal(await setRoll.isVisible(), false, "a set row has no Roll beside its value");
    await rollRow(dm, goblinName(0), namedId("e-g0"));
    await dm.locator("[data-round-section]").getByText(/^Roll again, replaces -?\d+$/).first().waitFor();
    await openTracker(ana);
    await rollRow(ana, "Bree", namedId("e-bree"));
    // Bree leads the order again, as the steps after this one expect.
    await ops.send({ t: "encounter.setValues", values: [{ entryId: namedId("e-bree"), value: 25 }] });
  });

  test("6. AC shields: the DM's on every living row, a player's on their own creatures only, each row's description reads its AC and HP, and a player's numbers stand in one column", async () => {
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openTracker(dm);
    const dmShields = await dm.locator("[data-round-section] [role=img][aria-label^='Armor Class']").count();
    assert.equal(dmShields, 14, "the DM sees a shield on every living row");
    const g1 = await descriptions(dmCdp, /^Goblin 12\./);
    assert.ok(g1.some((d) => d.startsWith("Armor Class 15, HP 7/7")), `the goblin row's description: ${JSON.stringify(g1)}`);
    await openTracker(ana);
    const anaCdp = await anaContext.newCDPSession(ana);
    assert.equal(await ana.locator("[data-round-section] [role=img][aria-label='Armor Class 16']").count(), 1, "Ana sees Bree's shield");
    assert.equal(await ana.locator("[data-round-section] [role=img][aria-label='Armor Class 15']").count(), 0, "and no goblin's");
    const bree = await descriptions(anaCdp, /^Bree[.,]/);
    assert.ok(bree.some((d) => d.startsWith("Armor Class 16, HP 31/31")), `Bree's description: ${JSON.stringify(bree)}`);
    // Her own row ends in its three dots and the others in nothing, and all their numbers stand in one column.
    const ends = await ana.locator("[data-round-section] [data-entry-row] [data-row-button] + div > [data-line] > :first-child").evaluateAll((values) => values.map((v) => Math.round((v as unknown as { getBoundingClientRect(): { right: number } }).getBoundingClientRect().right)));
    assert.ok(ends.length > 2, `the numbers were read: ${ends.length}`);
    assert.equal(new Set(ends).size, 1, `the numbers end at ${[...new Set(ends)].join(", ")} px`);
    await shots.take(ana, "combat-ac-player");
  });

  test("7. a goblin killed shows Dead and Revive in its bar and row, Revive gives exactly 1 HP, and Ctrl+Z takes it back; a chest has no life buttons", async () => {
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openTracker(dm);
    await (await rowButton(dm, "Goblin 12")).click();
    const b = bar(dm, "Goblin 12");
    await b.waitFor();
    await applyHp(b, "Damage", "7");
    await waitFor("the goblin dead", () => (goblinState(11)?.life === "dead" ? true : null));
    await b.getByText("Revive brings it back with 1 HP.").waitFor();
    await shots.take(dm, "combat-dead-bar");
    // No AC shield on a dead row.
    await openTracker(dm);
    assert.equal(await dm.locator("[data-round-section] [role=img][aria-label^='Armor Class']").count(), 13);
    // fe1-names: the struck-through name is all the screen shows of death, so the row's description says it.
    const dead = await descriptions(dmCdp, /^Goblin 12\./);
    assert.ok(dead.some((d) => d.startsWith("HP 0/7, Dead")), `the dead goblin row's description: ${JSON.stringify(dead)}`);
    await dm.getByRole("button", { name: "Goblin 12 options" }).click();
    await dm.locator("[data-round-section]").getByRole("button", { name: "Revive" }).waitFor();
    await dm.getByRole("button", { name: "Goblin 12 options" }).click();
    // The bar's Revive: exactly 1 HP, the Dead tag gone.
    await pressSettled();
    await b.getByRole("button", { name: "Revive" }).click();
    await waitFor("the goblin back at 1", () => (goblinState(11)?.life === "alive" && goblinState(11)?.hp.cur === 1 ? true : null));
    await b.getByText("Revive brings it back with 1 HP.").waitFor({ state: "detached" });
    await dm.keyboard.press("Control+z");
    await waitFor("the goblin dead again after Ctrl+Z", () => (goblinState(11)?.life === "dead" ? true : null));
    await ops.send({ t: "actor.life", target: { tokenId: run.goblins[11]! }, life: "alive" });
    // A chest: its HP shows, and no Revive, Stabilize or Mark dead.
    await openSideTab(dm, "Outliner");
    await outlinerRow(dm.getByRole("tabpanel", { name: "Outliner" }), /^Chest/).click();
    const chest = bar(dm, "Chest");
    await chest.waitFor();
    await (await barControl(chest, "Details")).click();
    const panel = dm.getByRole("tabpanel", { name: "Token" });
    await panel.getByRole("heading", { name: "Chest" }).waitFor();
    assert.ok(await panel.getByRole("textbox", { name: "HP change" }).isVisible(), "a chest keeps its HP");
    for (const name of ["Revive", "Stabilize", "Mark dead"]) assert.equal(await panel.getByRole("button", { name }).count(), 0, `${name} on a chest`);
    await shots.take(dm, "combat-chest-panel");
  });

  test("8. healing brings back the dead at the healed HP, a typed +5 picks Heal, and with the setting off the entry says so before sending", async () => {
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openTracker(dm);
    await ops.send({ t: "actor.life", target: { tokenId: run.goblins[11]! }, life: "dead" });
    await waitFor("the goblin dead", () => (goblinState(11)?.life === "dead" ? true : null));
    await (await rowButton(dm, "Goblin 12")).click();
    const b = bar(dm, "Goblin 12");
    await b.waitFor();
    await b.getByRole("textbox", { name: "HP change" }).fill("+5");
    await b.getByText("Brings back 1 dead creature.").waitFor();
    assert.ok(await hpWay(b, "Heal").isChecked(), "a +5 picks Heal");
    await shots.take(dm, "combat-heal-count");
    await hpApply(b).click();
    await waitFor("the goblin back at 5", () => (goblinState(11)?.life === "alive" && goblinState(11)?.hp.cur === 5 ? true : null));
    await waitFor("the log says it is back", () => dmSocket.state?.log.some((e) => e.data?.type === "life" && e.data.life === "alive" && e.data.tokenId === run.goblins[11]) || null);
    // Off: kill it again, and the lines say healing does nothing.
    await ops.send({ t: "room.update", settings: { healRevives: false } });
    await ops.send({ t: "actor.life", target: { tokenId: run.goblins[11]! }, life: "dead" });
    await waitFor("dead again", () => (goblinState(11)?.life === "dead" ? true : null));
    await hpWay(b, "Heal").click();
    await b.getByRole("textbox", { name: "HP change" }).fill("5");
    await b.getByText("Healing does nothing while Goblin 12 is dead. Revive Goblin 12 first.").waitFor();
    await hpApply(b).click();
    await dm.waitForTimeout(400);
    assert.equal(goblinState(11)?.life, "dead", "a heal leaves it dead");
    await b.getByRole("textbox", { name: "HP change" }).fill("=4");
    await b.getByText("Goblin 12 stays dead at the new HP. Only Revive brings Goblin 12 back.").waitFor();
    await shots.take(dm, "combat-heal-off");
    assert.ok(await hpWay(b, "Set").isChecked(), "an =4 picks Set");
    await hpApply(b).click();
    await waitFor("dead at 4", () => (goblinState(11)?.life === "dead" && goblinState(11)?.hp.cur === 4 ? true : null));
    await ops.send({ t: "room.update", settings: { healRevives: true } });
    await ops.send({ t: "actor.life", target: { tokenId: run.goblins[11]! }, life: "alive" });
  });

  test("8b. Ana, who may only deal damage and heal, sees =12 on a dead goblin refused at once, with no promise to bring it back, and +5 counted as the heal it is (SFB-P-10)", async () => {
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    await ops.send({ t: "actor.life", target: { tokenId: run.goblins[11]! }, life: "dead" });
    await setUp(ana, await anaContext.newCDPSession(ana), { ...DESK, scale: 1 });
    await openTracker(ana);
    await (await rowButton(ana, "Goblin 12")).click();
    const b = bar(ana, "Goblin 12");
    const field = b.getByRole("textbox", { name: "HP change" });
    await field.fill("=12");
    await b.getByText("You can only deal damage to or heal this creature.").waitFor();
    assert.equal(await b.getByText("Set HP to 12").count(), 0, "the summary promises no set");
    assert.equal(await b.getByText("Brings back 1 dead creature.").count(), 0, "no line promises what a set would do");
    assert.ok(await hpApply(b).isDisabled(), "Apply waits for something Ana may send");
    for (const way of ["Temp HP", "Set"] as const) assert.equal(await hpWay(b, way).count(), 0, `${way} is not offered to Ana`);
    await shots.take(ana, "combat-relative-set-refused");
    await field.fill("+5");
    await b.getByText("You can only deal damage to or heal this creature.").waitFor({ state: "detached" });
    assert.deepEqual([await hpWay(b, "Heal").isChecked(), await hpApply(b).isEnabled()], [true, true], "a +5 lights Heal, and Apply takes it");
    assert.deepEqual([await b.getByText("Healing brings Goblin 12 back.", { exact: true }).count(), await b.getByText(/brings? back/i).count()], [1, 0], "what healing does stands there once");
    await field.fill("");
    await ops.send({ t: "room.update", settings: { playersApplyDamage: false } });
    await ops.send({ t: "actor.life", target: { tokenId: run.goblins[11]! }, life: "alive" });
  });

  test("9. Ana adds Spiritual Weapon and Wildfire Spirit beside Bree without Players can create their own characters, and the DM's log names each", async () => {
    await setUp(ana, await anaContext.newCDPSession(ana), { ...DESK, scale: 1 });
    await openSideTab(ana, "Characters");
    await openFold(ana.locator("body"), "Companions");
    // A turn of null leaves Turn untouched, so the form's own start for what it is gets sent.
    const add = async (name: string, what: "A creature" | "An effect", turn: string | null, hp?: string) => {
      await ana.getByRole("button", { name: "Add a companion" }).click();
      await ana.getByRole("textbox", { name: "Name" }).fill(name);
      await ana.getByRole("radio", { name: what }).check();
      if (turn) await ana.getByRole("combobox", { name: "Turn" }).selectOption({ label: turn });
      if (hp) {
        await ana.getByRole("textbox", { name: "HP" }).fill(hp);
        await ana.getByRole("textbox", { name: "AC" }).fill("13");
      }
      await ana.getByText("Goes next to Bree on the map.").waitFor();
      await shots.take(ana, `combat-companion-form-${what === "An effect" ? "effect" : "creature"}`);
      await ana.getByRole("button", { name: "Add and place" }).click();
      return waitFor(`${name} in the DM's view`, () => Object.values(dmSocket.state?.tokens ?? {}).find((t) => t.name === name));
    };
    // With Bree's token on another scene, the button says why it cannot place one.
    await ops.send({ t: "token.update", tokenId: run.bree.id, patch: { sceneId: run.otherSceneId } });
    await ana.getByRole("button", { name: "Add a companion" }).click();
    await ana.getByText("Bree has no token on the map.").waitFor();
    assert.ok(await ana.getByRole("button", { name: "Add and place" }).isDisabled());
    await shots.take(ana, "combat-companion-no-token");
    await ana.getByRole("button", { name: "Cancel" }).first().click();
    await ops.send({ t: "token.update", tokenId: run.bree.id, patch: { sceneId: run.sceneId, x: 5, y: 5 } });
    await waitFor("Bree back on the players' scene", () => (anaSocket.state?.tokens[run.bree.id] ? true : null));
    const weapon = await add("Spiritual Weapon", "An effect", null);
    assert.deepEqual(weapon.companion, { of: run.bree.characterId, turn: "none" }, "an effect made without touching Turn is not listed (SOL-04)");
    await bar(ana, "Spiritual Weapon").waitFor();
    await openSideTab(ana, "Characters");
    const spirit = await add("Wildfire Spirit", "A creature", "On Bree's turn, listed under Bree", "15");
    for (const t of [weapon, spirit]) {
      assert.ok(Math.abs(t.x - 5) <= 1.01 && Math.abs(t.y - 5) <= 1.01, `${t.name} landed within 5 ft of Bree: ${t.x},${t.y}`);
      assert.deepEqual(t.ownerIds, [run.anaId]);
    }
    const lines = dmSocket.state!.log.filter((e) => e.data?.type === "companion").map((e) => (e.data?.type === "companion" ? e.data.name : ""));
    assert.deepEqual(lines, ["Spiritual Weapon", "Wildfire Spirit"]);
    assert.equal(anaSocket.state!.log.some((e) => e.data?.type === "companion"), false, "the line is the DM's alone");
    // The Dice tab took the Log's place in the row, so the Log may stand behind More (docs/design/design-v1-dice.md 8.1).
    await openSideTab(dm, "Chat");
    await dm.getByText("Ana added Wildfire Spirit beside Bree.").waitFor();
    await shots.take(dm, "combat-companion-log");
    // Neither is offered a row: not in Ana's Your creatures, nor in the DM's Everyone here.
    await openTracker(ana);
    assert.equal(await ana.getByRole("heading", { name: "Your creatures" }).count(), 0, "nothing of Ana's left to join");
    await openTracker(dm);
    // Every creature but the companions is in the fight already, and the chest is an object: nothing is left to add.
    const everyone = await (await trackerFold(dm, "Add creatures")).getByRole("button", { name: /^Everyone here \(\d+\)/ }).textContent();
    assert.match(everyone ?? "", /\(0\)/, "the companions are left out");
    await trackerFold(dm, "Add creatures", false);
  });

  test("10. Wildfire Spirit shows under Bree for the DM, Ana and Cy, Spiritual Weapon nowhere in the tracker and with no HP in its panel", async () => {
    for (const page of [dm, ana, cy]) {
      await openTracker(page);
      const sub = page.getByRole("button", { name: "Wildfire Spirit, acts on Bree's turn. Show it on the map with its actions." });
      await sub.waitFor();
      assert.equal(await page.locator("[data-round-section]").getByText("Spiritual Weapon").count(), 0);
    }
    const anaCdp = await anaContext.newCDPSession(ana);
    const d = await descriptions(anaCdp, /^Wildfire Spirit, acts on/);
    assert.ok(d.some((x) => x.startsWith("Armor Class 13, HP 15/15")), `the sub-row's description: ${JSON.stringify(d)}`);
    await shots.take(cy, "combat-nested-other-player");
    await openSideTab(ana, "Characters");
    await ana.getByRole("button", { name: /^Spiritual Weapon\. Show it on the map/ }).click();
    await bar(ana, "Spiritual Weapon").waitFor();
    assert.equal(await bar(ana, "Spiritual Weapon").getByRole("textbox", { name: "HP change" }).count(), 0, "no HP entry on an effect");
    await ana.getByRole("tab", { name: "Token" }).click();
    await ana.getByText("No HP: it is an effect.").waitFor();
  });

  test("11. Ana's spirit: renamed, its AC edited, its Reaction marked and readied, both cleared on Bree's next turn, then It fired spends its own Reaction", async () => {
    const spirit = () => Object.values(dmSocket.state!.tokens).find((t) => t.companion?.turn === "shared")!;
    const effects = () => {
      const a = spirit().actor;
      return "inline" in a ? a.inline.effects : [];
    };
    await openTracker(ana);
    await ana.getByRole("button", { name: "Wildfire Spirit options" }).click();
    await ana.getByRole("switch", { name: /Reaction used/ }).last().click();
    await waitFor("its Reaction spent", () => (spirit().companion?.reactionUsed ? true : null));
    await ana.getByRole("textbox", { name: "Trigger for the Ready action" }).last().fill("if a goblin comes near");
    await ana.getByRole("button", { name: "Ready" }).last().click();
    await waitFor("its Ready held", () => (effects().some((e) => e.key === "readied") ? true : null));
    await shots.take(ana, "combat-spirit-options");
    // Bree's next turn: a Next for each of the fourteen rows brings the turn round to her again.
    const round = dmSocket.state!.encounter!.round;
    assert.equal(dmSocket.state!.encounter!.activeEntryId, namedId("e-bree"));
    for (let i = 0; i < 14; i++) await ops.send({ t: "encounter.next" });
    await waitFor("Bree's turn again", () => (dmSocket.state?.encounter?.activeEntryId === namedId("e-bree") && dmSocket.state.encounter.round === round + 1 ? true : null));
    await waitFor("both cleared", () => (!spirit().companion?.reactionUsed && !effects().some((e) => e.key === "readied") ? true : null));
    // Readied again, and It fired from the token panel.
    await ana.getByRole("textbox", { name: "Trigger for the Ready action" }).last().fill("again");
    await ana.getByRole("button", { name: "Ready" }).last().click();
    await waitFor("readied again", () => (effects().some((e) => e.key === "readied") ? true : null));
    await ana.getByRole("button", { name: /^Wildfire Spirit, acts on/ }).click();
    await ana.getByRole("tab", { name: "Token" }).click();
    const conditions = ana.getByRole("tabpanel", { name: "Token" });
    const held = conditions.getByRole("button", { name: /again/ });
    // The chip says whose turn its duration counts: Bree's, whose turn the spirit acts on.
    assert.match((await held.textContent()) ?? "", /Bree/);
    await held.click();
    await shots.take(ana, "combat-it-fired");
    await ana.getByRole("button", { name: "It fired: Reaction used" }).click();
    await waitFor("its own Reaction spent", () => (spirit().companion?.reactionUsed ? true : null));
    assert.equal(dmSocket.state!.encounter!.entries.find((e) => e.id === namedId("e-bree"))!.reactionUsed, false, "Bree's Reaction is untouched");
    // Its player renames it in Token settings and edits its AC in Stats, both folded at the panel's foot.
    const panel = ana.getByRole("tabpanel", { name: "Token" });
    await openFold(panel, "Token settings");
    await openFold(panel, "Stats");
    await panel.getByRole("textbox", { name: "Name" }).fill("Ember");
    await panel.getByRole("textbox", { name: "Armor Class" }).click();
    await waitFor("renamed", () => (spirit().name === "Ember" ? true : null));
    await panel.getByRole("textbox", { name: "Armor Class" }).fill("14");
    await panel.getByRole("textbox", { name: "Name" }).click();
    await waitFor("its AC edited", () => (((a) => "inline" in a && a.inline.ac === 14)(spirit().actor) ? true : null));
    await panel.getByRole("textbox", { name: "Name" }).fill("Wildfire Spirit");
    await panel.getByRole("textbox", { name: "Armor Class" }).click();
    await waitFor("named back", () => (spirit().name === "Wildfire Spirit" ? true : null));
    // On Bree's turn, End turn moves past Bree and the spirit both.
    await openTracker(ana);
    await turnBox(ana).getByRole("button", { name: "End turn" }).click();
    await waitFor("Cyra's turn", () => (dmSocket.state?.encounter?.activeEntryId === namedId("e-cy") ? true : null));
    await ops.send({ t: "encounter.prev" });
  });

  test("12. switching the spirit to its own turn lets Ana join it, Dismiss takes the weapon away for everyone, and Previous brings back no row of it", async () => {
    const spirit = Object.values(dmSocket.state!.tokens).find((t) => t.companion?.turn === "shared")!;
    // Ana switches it in its panel's Companion section, which waits for the server.
    await openSideTab(ana, "Characters");
    await ana.getByRole("button", { name: /^Wildfire Spirit\. Show it on the map/ }).click();
    await ana.getByRole("tab", { name: "Token" }).click();
    const panel = ana.getByRole("tabpanel", { name: "Token" });
    // Folded, the section names the character beside its label.
    assert.equal(await foldValue(foldLine(panel, "Companion")), "Bree");
    await openFold(panel, "Companion");
    await panel.getByText("Belongs to Bree. Whoever plays Bree controls it.").waitFor();
    await shots.take(ana, "combat-companion-section");
    await panel.getByRole("combobox", { name: "Turn" }).selectOption({ label: "Its own turn" });
    await waitFor("its own turn", () => (dmSocket.state?.tokens[spirit.id]?.companion?.turn === "own" ? true : null));
    await openTracker(ana);
    // A player's tracker: Your creatures right after the order, while it has something to join.
    assert.ok((await headings(ana)).includes("Your creatures"), "the spirit may join by Your creatures");
    await ana.getByRole("button", { name: "Add Wildfire Spirit" }).click();
    await waitFor("its row", () => dmSocket.state?.encounter?.entries.some((e) => e.tokenId === spirit.id) || null);
    // Its player types its value, and the row reads whose companion it is.
    const row = await rowButton(ana, "Wildfire Spirit");
    // A row that has just come takes no press for half a second.
    await pressSettled();
    await ana.getByRole("button", { name: /^Wildfire Spirit Initiative not set/ }).click();
    await ana.getByRole("textbox", { name: "Wildfire Spirit Initiative" }).fill("13");
    await ana.keyboard.press("Enter");
    await waitFor("its value", () => (dmSocket.state?.encounter?.entries.find((e) => e.tokenId === spirit.id)?.value === 13 ? true : null));
    assert.match((await row.textContent()) ?? "", /Companion of Bree/);
    const weapon = Object.values(dmSocket.state!.tokens).find((t) => t.name === "Spiritual Weapon")!;
    await openSideTab(ana, "Characters");
    await ana.getByRole("button", { name: /^Spiritual Weapon\. Show it on the map/ }).click();
    const b = bar(ana, "Spiritual Weapon");
    await (await barControl(b, "Dismiss…")).click();
    await pressSettled();
    await b.getByRole("group", { name: /^Dismiss Spiritual Weapon\?/ }).getByRole("button", { name: "Dismiss", exact: true }).click();
    await waitFor("the weapon gone for everyone", () => (!dmSocket.state?.tokens[weapon.id] && !cySocket.state?.tokens[weapon.id] ? true : null));
    await ops.send({ t: "encounter.prev" });
    await waitFor("Previous taken", () => true);
    assert.equal(dmSocket.state!.encounter!.entries.some((e) => e.tokenId === weapon.id), false);
  });

  test("13. the DM viewing as Ana sees the same nesting, and Add a companion and Dismiss flash refused", async () => {
    const spirit = Object.values(dmSocket.state!.tokens).find((t) => t.name === "Wildfire Spirit")!;
    await ops.send({ t: "token.update", tokenId: spirit.id, patch: { companion: { of: run.bree.characterId, turn: "shared" } } });
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openSideTab(dm, "DM");
    await previewAs(dm);
    const preview = dm.getByRole("dialog", { name: /^Viewing as / });
    await preview.waitFor();
    await preview.getByRole("tab", { name: "Initiative" }).click();
    await preview.getByRole("button", { name: "Wildfire Spirit, acts on Bree's turn. Show it on the map with its actions." }).waitFor();
    await shots.take(dm, "combat-viewing-as");
    await openSideTab(preview, "Characters");
    await openFold(preview, "Companions");
    await preview.getByRole("button", { name: "Add a companion" }).click();
    await preview.getByRole("textbox", { name: "Name" }).fill("Owl");
    await preview.getByRole("textbox", { name: "HP" }).fill("1");
    await preview.getByRole("textbox", { name: "Name" }).click();
    await preview.getByRole("button", { name: "Add and place" }).click();
    await preview.getByText("Read-only: nothing you do here is saved.").waitFor();
    // What was typed was never taken, so Cancel asks before it throws it away (docs/design/design-v1-look-pass.md 3.1).
    await preview.getByRole("button", { name: "Cancel" }).first().click();
    await pressSettled();
    await preview.getByRole("button", { name: "Discard", exact: true }).click();
    await preview.getByRole("button", { name: /^Wildfire Spirit\. Show it on the map/ }).click();
    const b = preview.getByRole("dialog", { name: "Wildfire Spirit actions" });
    await (await barControl(b, "Dismiss…")).click();
    await pressSettled();
    await b.getByRole("group", { name: /^Dismiss Wildfire Spirit\?/ }).getByRole("button", { name: "Dismiss", exact: true }).click();
    await preview.getByText("Read-only: nothing you do here is saved.").waitFor();
    assert.ok(dmSocket.state!.tokens[spirit.id], "nothing was dismissed");
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
  });

  test("13b. a companion in the very short sheet at 480 x 320 at 130%: its panel names Bree, and its Companion section folds with Bree beside it and opens within the sheet's width", async () => {
    await setUp(dm, dmCdp, { width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 });
    await openTracker(dm);
    await dm.getByRole("button", { name: "Wildfire Spirit, acts on Bree's turn. Show it on the map with its actions." }).click();
    const b = bar(dm, "Wildfire Spirit");
    await b.waitFor();
    await (await barControl(b, "Details")).click();
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-modal="true"]');
    await sheet.waitFor();
    const panel = sheet.getByRole("region", { name: "Token" });
    // The name block's tag, in the tracker's words (docs/design/design-v1-token-panel.md 3.6).
    await panel.getByText("Companion of Bree", { exact: true }).waitFor();
    const fold = foldLine(panel, "Companion");
    assert.equal(await fold.getAttribute("aria-expanded"), "false", "the Companion section starts folded");
    assert.equal(await foldValue(fold), "Bree", "folded, it names its character");
    await openFold(panel, "Companion");
    await panel.getByRole("combobox", { name: "Belongs to" }).waitFor();
    await panel.getByRole("button", { name: "Stop being a companion" }).scrollIntoViewIfNeeded();
    const body = sheet.locator("[data-pane-body]");
    assert.equal(await body.evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth <= (el as unknown as { clientWidth: number }).clientWidth + 1), true, "the very short sheet scrolls sideways");
    await shots.take(dm, "combat-companion-very-short-sheet");
    // Folded again, as this device kept it.
    await fold.click();
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
  });

  test("13c. a dying spirit made an effect offers no death save pips or AC to Ana or the DM, and does again as a creature (SOL-03)", async () => {
    const spirit = Object.values(dmSocket.state!.tokens).find((t) => t.name === "Wildfire Spirit")!;
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await ops.send({ t: "actor.life", target: { tokenId: spirit.id }, life: "dying" });
    await openSideTab(ana, "Characters");
    await ana.getByRole("button", { name: /^Wildfire Spirit\. Show it on the map/ }).click();
    const b = bar(ana, "Wildfire Spirit");
    const pips = b.getByRole("button", { name: /^Successes: set to/ });
    await pips.first().waitFor();
    const statsAc = async (page: Page) => {
      await page.getByRole("tab", { name: "Token" }).click();
      const panel = page.getByRole("tabpanel", { name: "Token" });
      await openFold(panel, "Stats");
      return panel.getByRole("textbox", { name: "Armor Class" }).count();
    };
    assert.equal(await statsAc(ana), 1, "a creature companion's AC is Ana's to edit");
    await ops.send({ t: "token.update", tokenId: spirit.id, patch: { kind: "object" } });
    await waitFor("an effect on Ana's page", () => (anaSocket.state?.tokens[spirit.id]?.kind === "object" ? true : null));
    await pips.first().waitFor({ state: "detached" });
    assert.equal(await statsAc(ana), 0, "an effect has no AC field");
    await shots.take(ana, "combat-effect-no-life");
    // The DM's bar on it neither.
    await openTracker(dm);
    await dm.getByRole("button", { name: /^Wildfire Spirit, acts on Bree's turn/ }).click();
    await bar(dm, "Wildfire Spirit").waitFor();
    assert.equal(await bar(dm, "Wildfire Spirit").getByRole("button", { name: /^Successes: set to/ }).count(), 0);
    // A creature again: the pips and the AC come back as they were.
    await ops.send({ t: "token.update", tokenId: spirit.id, patch: { kind: "npc" } });
    await pips.first().waitFor();
    assert.equal(await statsAc(ana), 1);
    await ops.send({ t: "actor.life", target: { tokenId: spirit.id }, life: "alive" });
  });

  test("13d. on Ana's phone, Add a companion's answer held back until after Cancel and opening Log neither selects the new token nor closes the Log (ASTRA-07)", async () => {
    // A second device of Ana's whose room socket goes through a route, so the server's frames can wait.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addCookies(await anaContext.cookies(server.origin));
    const page = await context.newPage();
    const watch = new ConsoleWatch("ana-phone");
    watch.attach(page);
    let hold = false;
    const held: (string | Buffer)[] = [];
    let toPage: ((m: string | Buffer) => void) | null = null;
    await page.routeWebSocket(/\/ws\?room=/, (ws) => {
      const upstream = ws.connectToServer();
      upstream.onMessage((m) => (hold ? held.push(m) : ws.send(m)));
      toPage = (m) => ws.send(m);
    });
    try {
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      // From the toolbar's Panels, or from an open sheet's All panels, since Panels closes an open sheet.
      const openPanel = async (title: string, from?: Locator) => {
        // A sheet on a subpage, such as the character's page a player with one character lands on, has Back where All panels was.
        if (from && !(await from.getByRole("button", { name: "All panels" }).isVisible())) await from.getByRole("button", { name: /^Back to / }).click();
        if (from) await from.getByRole("button", { name: "All panels" }).click();
        else await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
        await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
        const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
        await sheet.waitFor();
        return sheet;
      };
      const characters = await openPanel("Characters");
      await openFold(characters, "Companions");
      await characters.getByRole("button", { name: "Add a companion" }).click();
      await characters.getByRole("textbox", { name: "Name" }).fill("Flaming Sphere");
      await characters.getByRole("radio", { name: "An effect" }).check();
      hold = true;
      await characters.getByRole("button", { name: "Add and place" }).click();
      await busyButton(characters, "Add and place").waitFor();
      // The server takes it while its answer waits on the way back.
      const sphere = await waitFor("Flaming Sphere in the DM's view", () => Object.values(dmSocket.state?.tokens ?? {}).find((t) => t.name === "Flaming Sphere"));
      await characters.getByRole("button", { name: "Cancel" }).first().click();
      await characters.getByRole("button", { name: "Add a companion" }).waitFor();
      const log = await openPanel("Chat", characters);
      hold = false;
      for (const m of held.splice(0)) toPage!(m);
      // The answer arrives with the frames held back, and the page has it within moments: the Log stays open, nothing selected.
      await page.waitForTimeout(500);
      assert.equal(await log.count(), 1, "the late answer closed the Log");
      assert.ok(await log.evaluate((el) => (el as unknown as { open: boolean }).open), "the late answer hid the Log");
      assert.equal(await bar(page, "Flaming Sphere").count(), 0, "the late answer selected the new token");
      assert.deepEqual(watch.errors, []);
      await shots.take(page, "combat-companion-late-answer-log-open");
      await ops.send({ t: "token.delete", tokenId: sphere.id });
    } finally {
      await context.close();
    }
  });

  test("13e. Add a companion and Make a companion fit their pane, with no sideways scroll, at 1280 x 800, at 844 x 390 and at 480 x 320 at 130% (SFB-P-1)", async () => {
    const anaCdp = await anaContext.newCDPSession(ana);
    const goblin = goblinName(4);
    for (const view of [
      { width: 1280, height: 800, scale: 1 },
      { width: 844, height: 390, scale: 1, side: 47, bottom: 21 },
      { width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 },
    ]) {
      const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      // Ana's Add a companion, with its longest turn label chosen.
      await setUp(ana, anaCdp, view);
      await openPanelOn(ana, "Characters");
      await openFold(ana.locator("body"), "Companions");
      await ana.getByRole("button", { name: "Add a companion" }).click();
      const turn = ana.getByRole("combobox", { name: "Turn" });
      await turn.selectOption({ label: "On Bree's turn, listed under Bree" });
      await fitsSideways(turn, `Add a companion at ${label}`);
      await shots.take(ana, `combat-companion-form-fits-${view.width}`);
      await ana.getByRole("button", { name: "Cancel" }).first().click();
      // The DM's Make a companion in a goblin's Token settings, with Bree chosen.
      await setUp(dm, dmCdp, view);
      await openTracker(dm);
      await (await rowButton(dm, goblin)).click();
      await (await barControl(bar(dm, goblin), "Details")).click();
      await dm.getByRole("heading", { name: goblin }).first().waitFor();
      await openFold(dm.locator("body"), "Token settings");
      await dm.getByRole("button", { name: "Make a companion…", exact: true }).click();
      await dm.getByRole("combobox", { name: "Belongs to", exact: true }).selectOption({ label: "Bree" });
      await fitsSideways(dm.getByRole("combobox", { name: "Turn", exact: true }), `Make a companion at ${label}`);
      await shots.take(dm, `combat-make-companion-fits-${view.width}`);
      await dm.getByRole("button", { name: "Cancel", exact: true }).click();
      // With a character picked, Cancel asks first.
      await pressSettled();
      await dm.getByRole("button", { name: "Discard", exact: true }).click();
    }
    assert.equal(dmSocket.state!.tokens[run.goblins[4]!]!.companion, undefined, "nothing was sent");
  });

  test("13f. on a 390 px phone the companion forms start empty with no example values, have one Cancel, and show every turn choice whole (SFB-P-11)", async () => {
    const phone = { width: 390, height: 844, scale: 1, bottom: 34 };
    await setUp(ana, await anaContext.newCDPSession(ana), phone);
    await openPanelOn(ana, "Characters");
    await openFold(ana.locator("body"), "Companions");
    await ana.getByRole("button", { name: "Add a companion" }).click();
    const form = ana.locator('dialog[data-rvtt-sheet][aria-label="Characters"]');
    for (const name of ["Name", "HP", "AC"]) {
      assert.equal(await form.getByRole("textbox", { name, exact: true }).getAttribute("placeholder"), null, `${name} shows an example that reads as its value`);
    }
    assert.equal(await form.getByRole("button", { name: "Cancel" }).count(), 1, "the form has one Cancel");
    await turnShowsWhole(form.getByRole("combobox", { name: "Turn" }), "Add a companion at 390");
    await shots.take(ana, "combat-companion-form-390");
    await form.getByRole("button", { name: "Cancel" }).click();
    // The DM's Make a companion, and the Companion section of the spirit's panel.
    await setUp(dm, dmCdp, phone);
    await openTracker(dm);
    await (await rowButton(dm, goblinName(4))).click();
    await (await barControl(bar(dm, goblinName(4)), "Details")).click();
    const panel = dm.locator('dialog[data-rvtt-sheet][aria-label="Token"]');
    await openFold(panel, "Token settings");
    await panel.getByRole("button", { name: "Make a companion…", exact: true }).click();
    await panel.getByRole("combobox", { name: "Belongs to", exact: true }).selectOption({ label: "Bree" });
    await turnShowsWhole(panel.getByRole("combobox", { name: "Turn", exact: true }), "Make a companion at 390");
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await pressSettled();
    await panel.getByRole("button", { name: "Discard", exact: true }).click();
    await dm.keyboard.press("Escape");
    await openTracker(dm);
    await dm.getByRole("button", { name: /^Wildfire Spirit, acts on Bree's turn/ }).click();
    await (await barControl(bar(dm, "Wildfire Spirit"), "Details")).click();
    await openFold(panel, "Companion");
    await turnShowsWhole(panel.getByRole("combobox", { name: "Turn", exact: true }), "the spirit's Companion section at 390");
    await dm.keyboard.press("Escape");
  });

  test("13g. by keyboard, focus moves on when a control takes itself away: the companion forms, New character, and Revive in the bar, a row, a sub-row and the panel (SFB-P-3)", async () => {
    const focused = (page: Page) =>
      page.evaluate(() => {
        const a = (globalThis as unknown as { document: { activeElement: { tagName: string; hasAttribute(n: string): boolean; getAttribute(n: string): string | null; textContent: string | null } | null } }).document.activeElement;
        if (!a) return "none";
        return `${a.tagName.toLowerCase()} ${a.hasAttribute("data-hp-vitals") ? "HP line" : (a.getAttribute("aria-label") ?? (a.textContent ?? "").trim())}`;
      });
    const press = async (page: Page, control: Locator) => {
      await control.focus();
      await page.keyboard.press("Enter");
    };
    const lands = async (page: Page, where: RegExp, label: string) => {
      try {
        await waitFor(label, async () => where.test(await focused(page)), 3_000);
      } catch {
        assert.fail(`${label}: focus is on "${await focused(page)}", not ${where}`);
      }
    };

    // Ana's Add a companion: into the title of the subpage it opens, and back to the opener on Cancel.
    await setUp(ana, await anaContext.newCDPSession(ana), { ...DESK, scale: 1 });
    await openSideTab(ana, "Characters");
    await openFold(ana.locator("body"), "Companions");
    await press(ana, ana.getByRole("button", { name: "Add a companion" }));
    await lands(ana, /^h2 Add a companion for Bree/, "Add a companion opened");
    await press(ana, ana.getByRole("button", { name: "Cancel" }));
    await lands(ana, /^button Add a companion$/, "Add a companion cancelled");

    // The DM's New character, the same way.
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openSideTab(dm, "Characters");
    await press(dm, dm.getByRole("button", { name: "New character…" }));
    await lands(dm, /^h2 New character/, "New character opened");
    await press(dm, dm.getByRole("button", { name: "Cancel" }));
    await lands(dm, /^button New character…$/, "New character cancelled");

    // Make a companion on the chest: the first field, the opener again on Cancel, and done its section's label.
    await openSideTab(dm, "Outliner");
    await outlinerRow(dm.getByRole("tabpanel", { name: "Outliner" }), /^Chest/).click();
    await (await barControl(bar(dm, "Chest"), "Details")).click();
    const panel = dm.getByRole("tabpanel", { name: "Token" });
    await panel.getByRole("heading", { name: "Chest" }).waitFor();
    await openFold(panel, "Token settings");
    await press(dm, panel.getByRole("button", { name: "Make a companion…", exact: true }));
    await lands(dm, /^select Belongs to/, "Make a companion opened");
    await press(dm, panel.getByRole("button", { name: "Cancel", exact: true }));
    await lands(dm, /^button Make a companion…$/, "Make a companion cancelled");
    await press(dm, panel.getByRole("button", { name: "Make a companion…", exact: true }));
    await panel.getByRole("combobox", { name: "Belongs to", exact: true }).selectOption({ label: "Bree" });
    await press(dm, panel.getByRole("button", { name: "Make a companion", exact: true }));
    await waitFor("the chest a companion", () => dmSocket.state?.tokens[run.chest]?.companion);
    await lands(dm, /^button Token settings/, "Make a companion done");
    await ops.send({ t: "token.update", tokenId: run.chest, patch: { companion: null } });

    // Revive in the bar: to its frame, where Ctrl+Z still reaches the room's undo.
    const goblin = goblinName(10);
    const dead = () => ops.send({ t: "actor.life", target: { tokenId: run.goblins[10]! }, life: "dead" });
    await dead();
    await openTracker(dm);
    await (await rowButton(dm, goblin)).click();
    const b = bar(dm, goblin);
    await press(dm, b.getByRole("button", { name: "Revive" }));
    await lands(dm, new RegExp(`^div ${goblin} actions`), "Revive in the bar");
    await waitFor("the goblin alive", () => (goblinState(10)?.life === "alive" ? true : null));
    await dm.keyboard.press("Control+z");
    await waitFor("Ctrl+Z took the Revive back", () => (goblinState(10)?.life === "dead" ? true : null));
    // Revive in the row's options: to the row's button, the options still open.
    await openTracker(dm);
    await press(dm, dm.getByRole("button", { name: `${goblin} options` }));
    await press(dm, dm.locator("[data-round-section]").getByRole("button", { name: "Revive" }));
    await lands(dm, new RegExp(`^button ${goblin}[.,]`), "Revive in the row's options");
    await dm.getByRole("button", { name: `${goblin} options` }).click();
    // Revive in the panel's life controls: to its HP line, and Mark dead the same.
    await dead();
    await (await rowButton(dm, goblin)).click();
    await (await barControl(b, "Details")).click();
    await panel.getByRole("heading", { name: goblin }).waitFor();
    await press(dm, panel.getByRole("button", { name: "Revive" }));
    await lands(dm, /^div HP line$/, "Revive in the panel");
    await pressSettled();
    await press(dm, panel.getByRole("button", { name: "Mark dead" }));
    await lands(dm, /^div HP line$/, "Mark dead in the panel");
    await ops.send({ t: "actor.life", target: { tokenId: run.goblins[10]! }, life: "alive" });

    // Revive in a listed companion's options: to its sub-row's button.
    const spirit = Object.values(dmSocket.state!.tokens).find((t) => t.name === "Wildfire Spirit")!;
    await ops.send({ t: "actor.life", target: { tokenId: spirit.id }, life: "dead" });
    await openTracker(dm);
    await press(dm, dm.getByRole("button", { name: "Wildfire Spirit options" }));
    await press(dm, dm.locator("[data-round-section]").getByRole("button", { name: "Revive" }));
    await lands(dm, /^button Wildfire Spirit, acts on Bree's turn/, "Revive in the sub-row's options");
  });

  test("13g-2. by keyboard, a bar's Uses drawer keeps focus on Restore as the last restore turns it off, so Escape then closes the drawer alone (LP21-COMBAT-2, docs/design/design-v1-monster-uses.md 5)", async () => {
    const focused = () =>
      dm.evaluate(() => {
        const a = (globalThis as unknown as { document: { activeElement: { tagName: string; getAttribute(n: string): string | null; textContent: string | null } | null } }).document.activeElement;
        if (!a || a.tagName === "BODY") return "the page";
        return `${a.tagName.toLowerCase()} ${a.getAttribute("aria-label") ?? (a.textContent ?? "").trim().slice(0, 60)}`;
      });
    const lands = async (where: RegExp, label: string) => {
      try {
        await waitFor(label, async () => where.test(await focused()), 3_000);
      } catch {
        assert.fail(`${label}: focus is on "${await focused()}", not ${where}`);
      }
    };
    const i = 9;
    const goblin = goblinName(i);
    await ops.send({ t: "token.update", tokenId: run.goblins[i]!, patch: { actor: { legendary: { resistMax: 2, resistUsed: 0, actionsMax: 0, actionsUsed: 0 } } } });
    const b = bar(dm, goblin);
    try {
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
      await openTracker(dm);
      await (await rowButton(dm, goblin)).click();
      await b.getByRole("button", { name: "Uses", exact: true }).focus();
      await dm.keyboard.press("Enter");
      const drawer = b.locator("[data-uses-drawer]");
      await drawer.waitFor();
      await lands(/^button Use Legendary Resistance, 2 left$/, "the drawer opened on its first button");
      await dm.keyboard.press("Enter");
      await waitFor("one Legendary Resistance spent", () => (goblinState(i)?.legendary?.resistUsed === 1 ? true : null));
      await drawer.getByRole("button", { name: "Restore one Legendary Resistance" }).focus();
      await dm.keyboard.press("Enter");
      await waitFor("the Legendary Resistance back", () => (goblinState(i)?.legendary?.resistUsed === 0 ? true : null));
      // Restore stays once the count is full, off, so focus stays on it rather than falling to the page.
      await lands(/^button Restore one Legendary Resistance$/, "Restore keeps focus");
      assert.equal(await drawer.getByRole("button", { name: "Restore one Legendary Resistance" }).getAttribute("aria-disabled"), "true", "off while full");
      await dm.keyboard.press("Escape");
      await drawer.waitFor({ state: "detached" });
      assert.equal(await b.isVisible(), true, "Escape closed the bar, not the drawer");
      await shots.take(dm, "13g-2-uses-restore-escape");
    } finally {
      if (await b.isVisible()) await b.getByRole("button", { name: "Close", exact: true }).first().click();
      await ops.send({ t: "token.update", tokenId: run.goblins[i]!, patch: { actor: { legendary: null } } });
    }
  });

  test("13h. turning a token's Hidden off shows its row to players, by its bar, the H key, the token panel and a group's bar, and the tracker still hides a row on its own", async () => {
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    const pair = [run.goblins[2]!, run.goblins[3]!];
    const rowOf = (tokenId: string) => dmSocket.state?.encounter?.entries.find((e) => e.tokenId === tokenId);
    const anaSees = (tokenId: string) => anaSocket.state?.encounter?.entries.some((e) => e.tokenId === tokenId) ?? false;
    const missing = pair.filter((id) => !rowOf(id));
    if (missing.length > 0) await ops.send({ t: "encounter.add", entries: missing.map((tokenId) => ({ id: uuidv7(), tokenId, value: 5 })) });
    const hide = async () => {
      await dm.keyboard.press("Escape");
      await ops.send({ t: "token.updateMany", tokenIds: pair, patch: { visibility: "dm" } });
      for (const id of pair) await ops.send({ t: "encounter.update", entryId: rowOf(id)!.id, patch: { hidden: true } });
      await waitFor("both hidden, rows too", () => (pair.every((id) => dmSocket.state?.tokens[id]?.visibility === "dm" && rowOf(id)?.hidden === true) ? true : null));
      await waitFor("Ana sees neither row", () => (pair.some(anaSees) ? null : true));
    };
    const shown = async (tokenIds: string[], how: string) => {
      await waitFor(`${how}: the tokens and their rows shown`, () => (tokenIds.every((id) => dmSocket.state?.tokens[id]?.visibility === "all" && rowOf(id)?.hidden === false) ? true : null));
      await waitFor(`${how}: Ana sees the rows`, () => (tokenIds.every(anaSees) ? true : null));
    };
    const pick = async () => {
      await openTracker(dm);
      await (await rowButton(dm, "Goblin 3")).click();
      await bar(dm, "Goblin 3").waitFor();
    };

    await hide();
    await pick();
    await bar(dm, "Goblin 3").getByRole("button", { name: "Show to players", exact: true }).click();
    await shown([pair[0]!], "the bar");

    await hide();
    await pick();
    await dm.keyboard.press("h");
    await shown([pair[0]!], "the H key");

    await hide();
    await pick();
    await openSideTab(dm, "Token");
    const panel = dm.getByRole("tabpanel", { name: /^Token/ });
    await openFold(panel, "Token settings");
    await panel.getByRole("switch", { name: /^Hidden from players/ }).click();
    await shown([pair[0]!], "the panel's switch");

    await hide();
    await pick();
    await (await barControl(bar(dm, "Goblin 3"), "Multi-select")).click();
    await tapCell(dm, run.bounds, { x: 15, y: 2 });
    const group = dm.getByRole("dialog", { name: "2 selected tokens" });
    await group.getByRole("button", { name: "Show to players", exact: true }).click();
    await shown(pair, "a group's bar");
    await shots.take(dm, "combat-hidden-off-rows-shown");
    await dm.keyboard.press("Escape");

    // A row the tracker hides stays hidden while its token shows.
    await ops.send({ t: "encounter.update", entryId: rowOf(pair[0]!)!.id, patch: { hidden: true } });
    await waitFor("Ana loses that row alone", () => (!anaSees(pair[0]!) && anaSees(pair[1]!) ? true : null));
    assert.equal(dmSocket.state?.tokens[pair[0]!]?.visibility, "all");
    await ops.send({ t: "encounter.update", entryId: rowOf(pair[0]!)!.id, patch: { hidden: false } });
  });

  test("13i. back on the party alone, an ogre added mid-fight stays out of Ana's order and frames until its turn comes, then joins her tracker in its place (docs/design/design-v1-combat-flow.md 11)", async () => {
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "party" } });
    const ogre = uuidv7();
    await ops.send({ t: "token.create", token: { id: ogre, sceneId: run.sceneId, size: "large", visibility: "all", kind: "monster", name: "Ogre", x: 20, y: 12, disposition: "hostile", actor: { inline: actor(59, 11) } } });
    await ops.send({ t: "encounter.add", entries: [{ id: namedId("e-ogre"), tokenId: ogre, value: -5 }] });
    await waitFor("the ogre's row for the DM", () => (dmSocket.state?.encounter?.entries.some((e) => e.id === namedId("e-ogre")) ? true : null));
    assert.equal(anaSocket.everSaw('namedId("e-ogre")'), false, "the ogre's row reached Ana before its turn");
    const tracker = await openTracker(ana);
    assert.equal(await tracker.getByRole("button", { name: /^Ogre[.,]/ }).count(), 0);
    // The DM's row says players do not see it yet, until its turn comes.
    await openTracker(dm);
    await rowButton(dm, "Ogre");
    const secret = async () => (await descriptions(dmCdp, /^Ogre[.,]/)).some((d) => d.includes("Turn not shown"));
    await waitFor("the DM's tag on the ogre's row", async () => ((await secret()) ? true : null));
    for (let step = 0; step < 20 && dmSocket.state?.encounter?.activeEntryId !== namedId("e-ogre"); step++) {
      const was = dmSocket.state!.encounter!;
      await ops.send({ t: "encounter.next" });
      await waitFor("the DM's next turn", () => (dmSocket.state?.encounter?.activeEntryId !== was.activeEntryId || dmSocket.state?.encounter?.round !== was.round ? true : null));
      if (dmSocket.state?.encounter?.activeEntryId !== namedId("e-ogre")) assert.equal(anaSocket.everSaw('namedId("e-ogre")'), false, "the ogre's row reached Ana before its turn");
    }
    assert.equal(dmSocket.state?.encounter?.activeEntryId, namedId("e-ogre"));
    await waitFor("the ogre in Ana's order on its turn", () => (anaSocket.state?.encounter?.activeEntryId === namedId("e-ogre") ? true : null));
    const entries = anaSocket.state!.encounter!.entries;
    assert.equal(entries.at(-1)?.id, namedId("e-ogre"), "last, in its place");
    await rowButton(ana, "Ogre");
    await waitFor("the DM's tag gone from the ogre's row", async () => ((await secret()) ? null : true));
    // Its next turn keeps it there.
    await ops.send({ t: "encounter.next" });
    await waitFor("the ogre's turn over", () => (anaSocket.state?.encounter?.activeEntryId !== namedId("e-ogre") ? true : null));
    assert.ok(anaSocket.state!.encounter!.entries.some((e) => e.id === namedId("e-ogre")));
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "all" } });
  });

  test("13j. by keyboard, a press that takes a uses list's last button away hands focus to what stays: the row's next button across a recharge's turn, the turn card after its sole Use, the bar's frame after the only other row's Restore, the drawer after a Restore beside Regeneration, a tracker row's own button after the last Restore in its options, and the reopened card after Reopen (D-261024-43)", async () => {
    const focused = () =>
      dm.evaluate(() => {
        const a = (globalThis as unknown as { document: { activeElement: { tagName: string; getAttribute(n: string): string | null; innerText?: string } | null } }).document.activeElement;
        if (!a || a.tagName === "BODY") return "the page";
        // As drawn: a button holds its words twice, once unseen, to keep its width while it is busy.
        return `${a.tagName.toLowerCase()} ${a.getAttribute("aria-label") ?? (a.innerText ?? "").trim().slice(0, 60)}`;
      });
    const lands = async (where: RegExp, label: string) => {
      try {
        await waitFor(label, async () => where.test(await focused()), 3_000);
      } catch {
        assert.fail(`${label}: focus is on "${await focused()}", not ${where}`);
      }
    };
    const press = async (control: Locator) => {
      await control.focus();
      await dm.keyboard.press("Enter");
    };
    const marked = (tokenId: string, key: string) => {
      const a = dmSocket.state?.tokens[tokenId]?.actor;
      return a !== undefined && "inline" in a && a.inline.uses?.[key] !== undefined;
    };
    const srd = await loadMonsters();
    const block = (srdId: string) => monsterActor(srd.find((m) => m.srdId === srdId)!);
    // A wolf whose one use is Cold Breath, a troll limb with Regeneration alone, and a goblin with a mark its block no longer lists.
    const wolf = uuidv7();
    const limb = uuidv7();
    const old = uuidv7();
    const token = (id: string, name: string, x: number, actorOf: ReturnType<typeof block>, size = "medium") => ({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name, size, x, y: 15, visibility: "all", disposition: "hostile", actor: { inline: actorOf } } });
    await ops.send(token(wolf, "Winter Wolf", 5, block("winter-wolf"), "large"));
    await ops.send(token(limb, "Troll Limb", 9, { ...block("troll-limb"), hp: { cur: 1, max: block("troll-limb").hp.max, temp: 0 } }, "small"));
    await ops.send(token(old, "Old Goblin", 13, block("goblin-warrior"), "small"));
    await ops.send({ t: "actor.use", target: { tokenId: old }, use: { kind: "ability", key: "actions:old-breath", name: "Old Breath", limit: "recharge", min: 5, max: 1 } });
    await ops.endFight();
    await ops.send({ t: "encounter.start", entries: [{ id: namedId("e-wolf"), tokenId: wolf, value: 20 }, { id: namedId("e-limb"), tokenId: limb, value: 10 }, { id: namedId("e-old"), tokenId: old, value: 5 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("the wolf's turn", () => (dmSocket.state?.encounter?.activeEntryId === namedId("e-wolf") ? true : null));
    try {
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });

      // The wolf's turn card holds Cold Breath's Use alone: used, its row keeps its words with no button, and focus goes to the card.
      const turn = dm.getByRole("group", { name: "Winter Wolf's turn" });
      await press(turn.getByRole("button", { name: "Use Cold Breath" }));
      await lands(/^section Winter Wolf's turn$/, "the sole Use handed focus to the turn card");
      await dm.keyboard.press("Escape");
      assert.equal(await turn.isVisible(), true, "Escape put the turn card away");

      // In the wolf's drawer, Mark ready turns the row's buttons into Use: focus goes to the row's new first button, and back.
      await openTracker(dm);
      await (await rowButton(dm, "Winter Wolf")).click();
      const wolfBar = bar(dm, "Winter Wolf");
      await press(wolfBar.getByRole("button", { name: "Uses", exact: true }));
      const drawer = wolfBar.locator("[data-uses-drawer]");
      await drawer.waitFor();
      const breathUsed = () => {
        const a = dmSocket.state?.tokens[wolf]?.actor;
        return a && "inline" in a ? Object.values(a.inline.uses ?? {}).some((m) => m.name === "Cold Breath") : false;
      };
      await press(drawer.getByRole("button", { name: "Mark Cold Breath ready" }));
      await lands(/^button Use Cold Breath$/, "Mark ready handed focus to the row's Use");
      // A button waits for the server's answer, deaf to a second press, so the next press waits for it too.
      await waitFor("Cold Breath ready again", () => (breathUsed() ? null : true));
      await dm.keyboard.press("Enter");
      await lands(/^button Roll the recharge of Cold Breath, 1d6$/, "Use handed focus to the row's Roll recharge");
      await dm.keyboard.press("Escape");
      await drawer.waitFor({ state: "detached" });
      assert.equal(await wolfBar.isVisible(), true, "Escape closed the bar, not the drawer");
      await wolfBar.getByRole("button", { name: "Close", exact: true }).first().click();

      // The goblin's drawer holds one row, Old Breath, which its block no longer lists: Restore takes the drawer away, and focus goes to the bar.
      await (await rowButton(dm, "Old Goblin")).click();
      const oldBar = bar(dm, "Old Goblin");
      await press(oldBar.getByRole("button", { name: "Uses", exact: true }));
      await press(oldBar.locator("[data-uses-drawer]").getByRole("button", { name: "Restore Old Breath" }));
      await waitFor("the mark gone", () => (dmSocket.state?.tokens[old]?.actor && "inline" in dmSocket.state.tokens[old]!.actor && !dmSocket.state.tokens[old]!.actor.inline.uses?.["actions:old-breath"] ? true : null));
      await lands(/^div Old Goblin actions$/, "the last Restore handed focus to the bar");
      await oldBar.getByRole("button", { name: "Close", exact: true }).first().click();

      // The limb's drawer holds Regeneration, which has no button, and a mark its block no longer lists: Restore leaves the drawer with no button, and focus goes to the drawer, so Escape closes it alone.
      await ops.send({ t: "actor.use", target: { tokenId: limb }, use: { kind: "ability", key: "actions:old-bite", name: "Old Bite", limit: "recharge", min: 5, max: 1 } });
      await (await rowButton(dm, "Troll Limb")).click();
      const limbBar = bar(dm, "Troll Limb");
      await press(limbBar.getByRole("button", { name: "Uses", exact: true }));
      const limbDrawer = limbBar.locator("[data-uses-drawer]");
      await press(limbDrawer.getByRole("button", { name: "Restore Old Bite" }));
      await waitFor("the limb's mark gone", () => (marked(limb, "actions:old-bite") ? null : true));
      await lands(/^div Troll Limb's uses$/, "the Restore beside Regeneration handed focus to the drawer");
      await dm.keyboard.press("Escape");
      await limbDrawer.waitFor({ state: "detached" });
      assert.equal(await limbBar.isVisible(), true, "Escape closed the bar, not the drawer");
      await limbBar.getByRole("button", { name: "Close", exact: true }).first().click();

      // The goblin's row options hold the same lone row: Restore takes the row's Uses group away, and focus goes to the row's own button.
      await ops.send({ t: "actor.use", target: { tokenId: old }, use: { kind: "ability", key: "actions:old-breath", name: "Old Breath", limit: "recharge", min: 5, max: 1 } });
      await openTracker(dm);
      const oldOptions = dm.getByRole("button", { name: "Old Goblin options", exact: true });
      await press(oldOptions);
      const rowUses = dm.locator(`[data-round-section] [data-uses-group][aria-label="Old Goblin's uses"]`);
      await press(rowUses.getByRole("button", { name: "Restore Old Breath" }));
      await waitFor("the mark gone again", () => (marked(old, "actions:old-breath") ? null : true));
      await rowUses.waitFor({ state: "detached" });
      await lands(/^button Old Goblin\. Show it on the map/, "the last Restore in the row's options handed focus to the row");
      await oldOptions.click();

      // The limb's turn: its Regeneration skipped, then Reopen, the turn card's only button, takes the card away with it: focus goes to the card it reopened.
      await ops.send({ t: "encounter.next" });
      await waitFor("the limb's turn", () => (dmSocket.state?.encounter?.activeEntryId === namedId("e-limb") ? true : null));
      const regeneration = dm.getByRole("group", { name: "Regeneration for Troll Limb" });
      await regeneration.waitFor();
      // The card came in above the turn's, and going it moves the turn's up, so neither takes a press for half a second.
      await pressSettled();
      await regeneration.getByRole("button", { name: "Skip", exact: true }).click();
      await regeneration.waitFor({ state: "detached" });
      const limbTurn = dm.getByRole("group", { name: "Troll Limb's turn" });
      await pressSettled();
      await press(limbTurn.getByRole("button", { name: "Reopen: Regeneration skipped" }));
      await regeneration.waitFor();
      await lands(/^button Apply$/, "Reopen handed focus to the card it reopened");
      assert.equal(await regeneration.getByRole("button", { name: "Apply", exact: true }).evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement), true, "focus is on another card's Apply");
      await shots.take(dm, "13j-reopened");
    } finally {
      await dm.keyboard.press("Escape");
      await ops.endFight();
      for (const id of [wolf, limb, old]) await ops.send({ t: "token.delete", tokenId: id });
    }
  });

  test("s1-c-a. the DM's row options lead with the creature's uses, its counts of 10 in words at their title lines' right end, Reaction used and Ready, then the row's own from Row hidden from players to Remove, and a companion's sub-row lists its uses first, in line at 1280 x 800, 390 x 844 at 100% and 130% and 320 x 568 at 130%, the row's own line with its LA and LR together where they fit (docs/design/design-v1-token-sections.md 4, S1-ROW-1)", async () => {
    const boss = uuidv7();
    const skitter = uuidv7();
    await ops.send({ t: "token.create", token: { id: boss, sceneId: run.sceneId, kind: "monster", name: "Goblin Boss", size: "medium", x: 17, y: 15, visibility: "all", disposition: "hostile", actor: { inline: { ...actor(21), legendary: { actionsMax: 10, actionsUsed: 3, resistMax: 10, resistUsed: 1 } } } } });
    await ops.send({ t: "token.create", token: { id: skitter, sceneId: run.sceneId, kind: "monster", name: "Skitter", size: "small", x: 19, y: 15, visibility: "all", disposition: "ally", companion: { of: run.bree.characterId, turn: "shared" }, actor: { inline: actor(11) } } });
    await ops.send({ t: "actor.use", target: { tokenId: skitter }, use: { kind: "ability", key: "actions:web", name: "Web", limit: "recharge", min: 5, max: 1 } });
    await ops.endFight();
    await ops.send({ t: "encounter.start", entries: [{ id: namedId("s1-boss"), tokenId: boss, value: 18 }, { id: namedId("s1-bree"), tokenId: run.bree.id, value: 12 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("the boss's turn", () => (dmSocket.state?.encounter?.activeEntryId === namedId("s1-boss") ? true : null));
    /** Each control's top in the options, which stack in one column, so a top below another's is after it. */
    const tops = async (scope: Locator, parts: [string, Locator][]) => {
      const out: [string, number][] = [];
      for (const [name, part] of parts) {
        const box = await part.first().boundingBox();
        assert.ok(box, `no ${name}`);
        out.push([name, box.y]);
      }
      const sorted = [...out].sort((a, b) => a[1] - b[1]).map(([n]) => n);
      assert.deepEqual(sorted, parts.map(([n]) => n), "the options' order");
      return scope;
    };
    const off: string[] = [];
    try {
      for (const view of [
        { ...DESK, scale: 1 },
        // Where LA and LR fit side by side after AC and HP, but not beside them (S1-ROW-1).
        { width: 390, height: 844, scale: 1 },
        { width: 390, height: 844, scale: 1.3 },
        { width: 320, height: 568, scale: 1.3 },
      ]) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(dm, dmCdp, view);
        const tracker = await openTracker(dm);
        const toggle = tracker.getByRole("button", { name: "Goblin Boss options", exact: true });
        if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
        // A filter's inner locator is read inside each row, so it starts from the page, not the tracker.
        const row = tracker.locator("li[data-entry-row]").filter({ has: dm.getByRole("button", { name: "Goblin Boss options", exact: true }) });
        const uses = row.locator('[data-uses-group][aria-label="Goblin Boss\'s uses"]');
        // Past 6, each count reads in words where its pips would stand (docs/design/design-v1-monster-uses.md 3.1).
        await uses.locator('[data-use-row="legendary"] [data-use-pips]').getByText(/^\d+ of 10$/).waitFor();
        await tops(row, [
          ["Uses", uses],
          ["Reaction used", row.getByRole("switch", { name: /^Reaction used/ })],
          ["Ready", row.getByRole("textbox", { name: "Trigger for the Ready action" })],
          ["Row hidden from players", row.getByRole("switch", { name: /^Row hidden from players/ })],
          // The boss has no stat block, so its row offers no In lair (GP2-1). usesSurfaces.test.ts places In lair among the options.
          ["Initiative roll reminder", row.getByRole("radiogroup", { name: "Initiative roll reminder" })],
          ["Remove", row.getByRole("button", { name: "Remove from the fight" })],
        ]);
        assert.equal(await row.getByRole("switch", { name: /^In lair/ }).count(), 0, `${at}: In lair on a creature with no stat block`);
        // The counts stand inside the row: none past its right edge.
        const rowBox = (await row.boundingBox())!;
        for (const count of await uses.locator("[data-use-pips]").all()) {
          const b = (await count.boundingBox())!;
          assert.ok(b.x + b.width <= rowBox.x + rowBox.width + 0.5, `${at}: a count at ${b.x + b.width} past the row's ${rowBox.x + rowBox.width}`);
        }
        await row.scrollIntoViewIfNeeded();
        // Its options, which S1 reordered, and the row's own line: AC with HP wrap as one part, and so do the words for its states, so none stands alone where two fit (S1-ROW-1).
        off.push(...alignmentLines(await measureAlignment(row.locator("[data-row-options]")), `the boss's row options at ${at}`));
        off.push(...alignmentLines(await measureAlignment(row.locator("[data-row-button]")), `the boss's row line at ${at}`));
        // Where LA and LR fit on a line side by side, they share it.
        const pair = await row.locator("[data-row-button]").evaluate((button) => {
          const doc = button.ownerDocument;
          const line = (button.getAttribute("aria-describedby") ?? "").split(" ").map((id: string) => doc.getElementById(id)).find((part: { textContent: string | null } | null) => part?.textContent?.includes("LA "));
          if (!line) return null;
          // Each with the dot after it, which goes where its word goes.
          const tag = (lead: string) => [...line.querySelectorAll("span")].find((el) => el.children.length === 0 && new RegExp(`^${lead} \\d+/\\d+$`).test(el.textContent ?? ""))?.parentElement?.getBoundingClientRect();
          const la = tag("LA");
          const lr = tag("LR");
          if (!la || !lr) return null;
          // A space between them, at its widest.
          const gap = 0.5 * parseFloat(doc.defaultView.getComputedStyle(line).fontSize);
          return { fits: la.width + gap + lr.width <= line.getBoundingClientRect().width + 0.5, together: Math.abs(la.top - lr.top) < 1 };
        });
        assert.ok(pair, `${at}: the boss's row line shows LA and LR`);
        if (pair.fits) assert.ok(pair.together, `${at}: LA and LR fit together on a line, yet stand apart`);
        await shots.take(dm, `s1-c-row-options-${view.width}-${Math.round(view.scale * 100)}`);
        await toggle.click();

        // Skitter, sharing Bree's turn, under her row: its uses, then its own Reaction, then its Ready.
        const subToggle = tracker.getByRole("button", { name: "Skitter options", exact: true });
        await subToggle.click();
        const sub = tracker.locator("li[data-companion-row]").filter({ has: dm.getByRole("button", { name: "Skitter options", exact: true }) });
        await tops(sub, [
          ["Uses", sub.locator("[data-uses-group]")],
          ["Reaction used", sub.getByRole("switch", { name: /^Reaction used/ })],
          ["Ready", sub.getByRole("textbox", { name: "Trigger for the Ready action" })],
        ]);
        await sub.scrollIntoViewIfNeeded();
        // Its options and its line, each by itself: one is a stack of rows and the other a line beside its dots.
        off.push(...alignmentLines(await measureAlignment(sub.locator("[data-row-options]")), `Skitter's sub-row options at ${at}`));
        off.push(...alignmentLines(await measureAlignment(sub.locator("[data-row-button]")), `Skitter's sub-row line at ${at}`));
        await subToggle.click();
      }
    } finally {
      await dm.keyboard.press("Escape");
      await ops.endFight();
      for (const id of [boss, skitter]) await ops.send({ t: "token.delete", tokenId: id });
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    }
    assert.deepEqual(off, [], "out of line by more than 1 px");
  });

  test("fu31-b. a legendary row's line with three and four state tags beside LA and LR, and a companion's sub-row with three, start every part and tag at one edge and leave no part alone on its last line where two fit, at 1440 x 900, 1280 x 800, 932 x 430, 390 x 844, 360 x 740 and 320 x 568, at 100% and 130% (FU30-NOTED)", async () => {
    /*
     * Between the parts only: the state tags inside theirs are all pills,
     * which measureAlignment reads as a list of choices and does not hold to
     * the lone item rule, so a tag alone under the others in its own part
     * goes unmeasured here (FU31 review F4).
     */
    const bosses = [
      // A name no earlier step used: the table never gives a deleted creature's number again, so a second Goblin Boss would read "Goblin Boss 2".
      { id: uuidv7(), entryId: namedId("fu31-boss-3"), name: "Orc Captain", hidden: false },
      { id: uuidv7(), entryId: namedId("fu31-boss-4"), name: "Goblin Warlord", hidden: true },
    ];
    // Hidden, Readied and its own Reaction used, under Bree's row.
    const hound = { id: uuidv7(), name: "Hound" };
    for (const [i, b] of bosses.entries()) {
      await ops.send({ t: "token.create", token: { id: b.id, sceneId: run.sceneId, kind: "monster", name: b.name, size: "medium", x: 17 + 2 * i, y: 15, visibility: "all", disposition: "hostile", actor: { inline: { ...actor(21), legendary: { actionsMax: 10, actionsUsed: 3, resistMax: 10, resistUsed: 1 } } } } });
    }
    await ops.send({ t: "token.create", token: { id: hound.id, sceneId: run.sceneId, kind: "monster", name: hound.name, size: "medium", x: 15, y: 15, visibility: "dm", disposition: "ally", companion: { of: run.bree.characterId, turn: "shared" }, actor: { inline: actor(11) } } });
    await ops.endFight();
    await ops.send({ t: "encounter.start", entries: [...bosses.map((b, i) => ({ id: b.entryId, tokenId: b.id, value: 18 - i })), { id: namedId("fu31-bree"), tokenId: run.bree.id, value: 12 }] });
    for (const b of bosses) {
      await ops.send({ t: "encounter.update", entryId: b.entryId, patch: { reactionUsed: true, inLair: true, ...(b.hidden ? { hidden: true } : null) } });
      await ops.send({ t: "actor.effect.add", target: { tokenId: b.id }, effect: { id: uuidv7(), key: "readied", label: "if the door opens", duration: { mode: "turnStart", of: { entryId: b.entryId } } } });
    }
    await ops.send({ t: "token.update", tokenId: hound.id, patch: { companionReaction: true } });
    await ops.send({ t: "actor.effect.add", target: { tokenId: hound.id }, effect: { id: uuidv7(), key: "readied", label: "if the door opens", duration: { mode: "turnStart", of: { entryId: namedId("fu31-bree") } } } });
    const readied = (tokenId: string) => {
      const a = dmSocket.state?.tokens[tokenId]?.actor;
      return !!a && "inline" in a && a.inline.effects.some((e) => e.key === "readied");
    };
    await waitFor("the tags", () => (bosses.every((b) => dmSocket.state?.encounter?.entries.find((e) => e.id === b.entryId)?.inLair && readied(b.id)) && readied(hound.id) && dmSocket.state?.tokens[hound.id]?.companion?.reactionUsed ? true : null));
    const off: string[] = [];
    try {
      // One load at each interface size and a resize to each window after, since the server delays a session's snapshots past 20 a minute.
      const views = [
        ...[{ width: 1440, height: 900 }, DESK, { width: 390, height: 844 }, { width: 320, height: 568 }].map((size) => ({ ...size, scale: 1 })),
        ...[{ width: 1440, height: 900 }, { width: 932, height: 430 }, { width: 390, height: 844 }, { width: 360, height: 740 }, { width: 320, height: 568 }].map((size) => ({ ...size, scale: 1.3 })),
      ];
      let scale = 0;
      for (const view of views) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        if (view.scale !== scale) await setUp(dm, dmCdp, view);
        else {
          await dm.keyboard.press("Escape");
          await dm.setViewportSize({ width: view.width, height: view.height });
          await dm.waitForTimeout(400);
        }
        scale = view.scale;
        const tracker = await openTracker(dm);
        for (const b of bosses) {
          const row = tracker.locator("li[data-entry-row]").filter({ has: dm.getByRole("button", { name: `${b.name} options`, exact: true }) });
          const line = row.locator("[data-row-button]");
          await line.getByText("Lair", { exact: true }).waitFor();
          await row.scrollIntoViewIfNeeded();
          off.push(...alignmentLines(await measureAlignment(line), `${b.name}'s row line at ${at}`));
        }
        const sub = tracker.locator("li[data-companion-row]").filter({ has: dm.getByRole("button", { name: `${hound.name} options`, exact: true }) });
        await sub.getByText("Reaction used", { exact: true }).waitFor();
        await sub.scrollIntoViewIfNeeded();
        off.push(...alignmentLines(await measureAlignment(sub.locator("[data-row-button]")), `${hound.name}'s sub-row line at ${at}`));
        await shots.take(dm, `fu31-row-tags-${view.width}-${Math.round(view.scale * 100)}`);
      }
    } finally {
      await ops.endFight();
      for (const id of [...bosses.map((b) => b.id), hound.id]) await ops.send({ t: "token.delete", tokenId: id });
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    }
    assert.deepEqual(off, [], "out of line by more than 1 px");
  });

  test("fu33-b. a legendary row in its lair, Lair its only tag beside LA 10/10 and LR 9/10, in line within 1 px at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%: Lair, LA and LR wrap as one part, so Lair never stands alone where they fit beside it; and the check still flags a last part that could share its line (FU32-LAIR-ALONE)", async () => {
    const boss = { id: uuidv7(), entryId: namedId("fu33-boss") };
    const order = dmSocket.state?.meta.settings.playersSeeOrder ?? "all";
    // Players see the whole order, so the row is no secret and Lair is its only tag, as live play saw it.
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "all" } });
    // A name no earlier step used, as in fu31-b.
    await ops.send({ t: "token.create", token: { id: boss.id, sceneId: run.sceneId, kind: "monster", name: "Troll Elder", size: "medium", x: 17, y: 15, visibility: "all", disposition: "hostile", actor: { inline: { ...actor(21), legendary: { actionsMax: 10, actionsUsed: 0, resistMax: 10, resistUsed: 1 } } } } });
    // Whatever the DM's copy holds yet: a refusal says no fight was left.
    await ops.send({ t: "encounter.end" }).catch(() => {});
    await ops.send({ t: "encounter.start", entries: [{ id: boss.entryId, tokenId: boss.id, value: 18 }, { id: namedId("fu33-bree"), tokenId: run.bree.id, value: 12 }] });
    await ops.send({ t: "encounter.update", entryId: boss.entryId, patch: { inLair: true } });
    await waitFor("the boss in its lair", () => (dmSocket.state?.encounter?.entries.find((e) => e.id === boss.entryId)?.inLair ? true : null));
    const off: string[] = [];
    try {
      for (const view of [1440, 390, 320].flatMap((width) => [1, 1.3].map((scale) => ({ width, height: { 1440: 900, 390: 844, 320: 568 }[width]!, scale })))) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(dm, dmCdp, view);
        const tracker = await openTracker(dm);
        const row = tracker.locator("li[data-entry-row]").filter({ has: dm.getByRole("button", { name: "Troll Elder options", exact: true }) });
        const line = row.locator("[data-row-button]");
        for (const tag of ["Lair", "LA 10/10", "LR 9/10"]) await line.getByText(tag, { exact: true }).waitFor();
        await row.scrollIntoViewIfNeeded();
        off.push(...alignmentLines(await measureAlignment(line), `the boss's row line at ${at}`));
        const lair = await line.evaluate((button) => {
          const doc = button.ownerDocument;
          const desc = doc.getElementById(button.getAttribute("aria-describedby") ?? "")!;
          // Each state's words and the line's numbers are spans with no element inside, and so are the dots between the words, which say nothing.
          const leaves = [...desc.querySelectorAll("span:not([aria-hidden])")].filter((el) => el.children.length === 0 && el.getBoundingClientRect().width > 1);
          const tag = (text: string) => leaves.find((el) => el.textContent === text)!;
          const box = tag("Lair").getBoundingClientRect();
          // Each with the dot after it, which goes where its word goes.
          const wide = (el: ReturnType<typeof tag>) => el.parentElement!.getBoundingClientRect().width;
          const others = [tag("LA 10/10"), tag("LR 9/10")].map(wide);
          const beside = leaves.filter((el) => {
            const b = el.getBoundingClientRect();
            const middle = (b.top + b.bottom) / 2;
            return el !== tag("Lair") && middle > box.top && middle < box.bottom;
          });
          // A space between them, at its widest.
          const gap = 0.5 * parseFloat(doc.defaultView!.getComputedStyle(desc).fontSize);
          return { alone: beside.length === 0, fits: others.some((width) => wide(tag("Lair")) + gap + width <= desc.getBoundingClientRect().width + 0.5) };
        });
        if (lair.alone && lair.fits) off.push(`${at}: Lair alone on its line, though LA or LR fits beside it`);
        await shots.take(dm, `fu33-lair-row-${view.width}-${Math.round(view.scale * 100)}`);
      }
      // Three drawn rows of three parts, 158 px across as the row's line is at 390 x 844: the last part alone where the part before it fits beside it, alone by need, and alone where the part before it grows to fill its line, though at its content's 38 px it fits beside the last (review FU33-O3).
      const drawn = await dm.evaluate(() => {
        type El = { id: string; style: { cssText: string }; append(child: El): void };
        const doc = (globalThis as unknown as { document: { createElement(tag: string): El; body: El } }).document;
        const part = (width: number) => {
          const el = doc.createElement("span");
          el.style.cssText = `display: inline-block; width: ${width}px; height: 18px; background: #888`;
          return el;
        };
        for (const [id, last, grows] of [["fu33-could-share", 100, false], ["fu33-by-need", 132, false], ["fu33-grows", 100, true]] as const) {
          const row = doc.createElement("div");
          row.id = id;
          row.style.cssText = "position: fixed; left: 8px; top: 8px; width: 158px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; z-index: 9999";
          row.append(part(70));
          if (grows) {
            const grower = doc.createElement("span");
            grower.style.cssText = "flex-grow: 1; display: flex";
            grower.append(part(38));
            row.append(grower);
          } else row.append(part(38));
          row.append(part(last));
          doc.body.append(row);
        }
        return true;
      });
      assert.ok(drawn);
      const share = await measureAlignment(dm.locator("#fu33-could-share"));
      assert.ok(share.some((f) => f.check === "wrap-orphan"), `a last part that could share its line is not flagged: ${JSON.stringify(share)}`);
      assert.deepEqual(alignmentLines(await measureAlignment(dm.locator("#fu33-by-need")), "a last part alone by need"), []);
      const grows = await measureAlignment(dm.locator("#fu33-grows"));
      assert.ok(grows.some((f) => f.check === "wrap-orphan"), `a last part that could share its line beside a part that grows is not flagged: ${JSON.stringify(grows)}`);
    } finally {
      await dm.evaluate(() => (globalThis as unknown as { document: { querySelectorAll(s: string): { forEach(fn: (el: { remove(): void }) => void): void } } }).document.querySelectorAll("#fu33-could-share, #fu33-by-need, #fu33-grows").forEach((el) => el.remove())).catch(() => {});
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: boss.id });
      await ops.send({ t: "room.update", settings: { playersSeeOrder: order } });
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    }
    assert.deepEqual(off, [], "Lair alone, or out of line by more than 1 px");
  });

  test("qe-1. a Goblin Warrior's turn card lists Scimitar and Shortbow as the Dice panel's rows, with nothing rolled under them yet, on the DM's computers and not on Ana's (QOL audit Q1)", async () => {
    const srd = await loadMonsters();
    const block = monsterActor(srd.find((m) => m.srdId === "goblin-warrior")!);
    await ops.send({ t: "encounter.end" }).catch(() => {});
    // Beside Bree, with a hidden goblin beside it, which only the DM's chips may name.
    await ops.send({ t: "token.create", token: { id: qe.warrior, sceneId: run.sceneId, kind: "monster", name: "Goblin Warrior", size: "small", x: 6, y: 5, visibility: "all", disposition: "hostile", actor: { inline: block } } });
    await ops.send({ t: "token.create", token: { id: qe.lurker, sceneId: run.sceneId, kind: "monster", name: "Lurker", size: "small", x: 6, y: 6, visibility: "dm", disposition: "hostile", actor: { inline: block } } });
    await ops.send({ t: "encounter.start", entries: [{ id: namedId("qe-warrior"), tokenId: qe.warrior, value: 15 }, { id: namedId("qe-bree"), tokenId: run.bree.id, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("the warrior's turn", () => (dmSocket.state?.encounter?.activeEntryId === namedId("qe-warrior") ? true : null));
    // A second DM computer, its socket routed from the start so an op can wait on the wire.
    qe.context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await qe.context.addCookies(await dmContext.cookies(server.origin));
    qe.desk = await qe.context.newPage();
    qe.console.attach(qe.desk);
    qe.wire = await routedSocket(qe.desk);
    const { page } = qeDesk();
    await page.goto(`${server.origin}/r/${run.roomId}`);
    await page.getByRole("status", { name: "Connected" }).first().waitFor();

    const attacks = page.getByRole("group", { name: "Goblin Warrior's turn" }).getByRole("group", { name: "Goblin Warrior's attacks" });
    for (const name of ["Scimitar", "Shortbow"]) await attacks.getByRole("button", { name: `Attack, ${name}`, exact: true }).waitFor();
    // The Dice panel's own rows: the name, the bonus and the damage, then Attack, Damage and Critical.
    const text = (await attacks.innerText()).replace(/\s+/g, " ");
    assert.match(text, /Scimitar ?\+4 to hit/);
    assert.match(text, /Shortbow ?\+4 to hit/);
    for (const name of ["Damage, Scimitar", "Damage, Shortbow", "Critical Hit for Scimitar's next damage"]) await attacks.getByRole("button", { name, exact: true }).waitFor();
    assert.equal(await attacks.locator("[data-card-result], [data-apply-to]").count(), 0, "a result under a row before anything was rolled this turn");
    await dm.getByRole("group", { name: "Goblin Warrior's attacks" }).waitFor();
    // A monster's turn card is the DM's: Ana's computer, in the same fight, draws none.
    await waitFor("the warrior's turn on Ana's computer", () => (anaSocket.state?.encounter?.activeEntryId === namedId("qe-warrior") ? true : null));
    await ana.waitForTimeout(500);
    assert.equal(await ana.locator('[data-alert="turn"], [data-card-attacks]').count(), 0, "Ana's computer drew a turn card for the goblin");
    await shots.take(page, "qe-1-goblin-turn-card");
  });

  test("qe-2. the card's Scimitar rolls in secret, its results show under the row with Apply to naming the warrior's enemies nearest first, then the hidden Lurker; a chip held on the wire is busy on the card and under the Dice panel's newest roll alike, a second tap sends nothing, and once taken Bree's HP drops by the roll, her chip is checked in its place on both, and both rows say Applied to Bree. More creatures shows the others and comes back, and Ana reads the two secret rolls as one line (QOL audit Q2)", async () => {
    const { page, wire } = qeDesk();
    const attacks = page.getByRole("group", { name: "Goblin Warrior's turn" }).getByRole("group", { name: "Goblin Warrior's attacks" });
    const result = attacks.locator("[data-card-result]");
    const anaLines = (anaSocket.state?.log ?? []).length;
    const anaFrames = anaSocket.received.length;
    await attacks.getByRole("button", { name: "Attack, Scimitar", exact: true }).click();
    await result.getByText(/to hit/).waitFor();
    // A natural 20 names the damage a Critical Hit.
    await attacks.getByRole("button", { name: /^Damage, Scimitar/ }).click();
    await result.getByText(/Slashing damage/).waitFor();
    // A monster's rolls start secret, as the Dice panel's do. A natural 20 or 1 adds its words before Secret, and a natural 20 what it does after (dice/options.ts).
    const line = (await result.innerText()).replace(/\s+/g, " ");
    assert.match(line, /\d+ ?to hit(, Natural (20|1: a miss))?, Secret/);
    assert.match(line, /\d+ ?Slashing damage, Secret/);

    const card = attacks.locator("[data-apply-to]");
    await card.getByRole("group", { name: "Apply to" }).waitFor();
    const names = await chipNames(card);
    // The warrior is hostile, so its enemies, the party's side, come first, nearest first: Bree beside it, her Wildfire Spirit, then Cyra. Then everyone else, the DM's hidden Lurker beside the warrior the first of them, though it is nearer than Cyra.
    assert.deepEqual(names, ["Bree", "Wildfire Spirit", "Cyra", "Lurker"], `the chips: ${names.join(", ")}`);
    assert.ok(!names.includes("Goblin Warrior"), "the roller among its own chips");
    const chipLabel = (await card.getByRole("button", { name: /to Bree$/ }).getAttribute("aria-label")) ?? "";
    const amount = Number(/^Apply (\d+) Slashing damage to Bree$/.exec(chipLabel)?.[1]);
    assert.ok(amount > 0, `the chip's name: ${chipLabel}`);

    // Secret: Ana's computer gets the bare line, never its words or numbers, and no toast or chips.
    await waitFor("the secret lines on Ana's computer", () => ((anaSocket.state?.log ?? []).length >= anaLines + 2 ? true : null));
    assert.ok(!anaSocket.received.slice(anaFrames).some((f) => f.includes("Scimitar")), "the secret roll's words reached Ana");
    assert.equal(await ana.locator("[data-apply-to], [data-toast-sends]").count(), 0, "Ana's computer offers chips for the DM's secret roll");
    assert.equal(await ana.locator("[data-toast]").filter({ hasText: /Scimitar/ }).count(), 0, "a toast of the secret roll on Ana's computer");
    // Two secret rolls with nothing between them are one row of her Log.
    await openSideTab(ana, "Chat");
    const anaLog = ana.getByRole("tabpanel", { name: sideTabName("Chat") });
    await anaLog.getByText("Dana the DM rolled 2 times in secret.", { exact: true }).last().waitFor();
    await openSideTab(ana, "Initiative");

    // The Dice panel's newest roll is the card's, with the same chips.
    await openSideTab(page, "Dice");
    const last = page.locator("[data-dice-last]");
    await last.getByRole("group", { name: "Apply to" }).waitFor();
    await chipsReady(card);
    assert.deepEqual(await chipNames(last), names, "the newest roll's chips differ from the card's");

    const before = breeHp();
    const applies = sentOps(wire.sent, "actor.hp");
    const boxes = await chipBoxes(card);
    wire.hold = /"t":"actor\.hp"/;
    try {
      await card.getByRole("button", { name: chipLabel }).click();
      await waitFor("the apply on the wire", () => (wire.held.length === 1 ? true : null));
      await waitFor("the card's chip busy", async () => ((await card.getByRole("button", { name: chipLabel }).getAttribute("aria-busy")) === "true" ? true : null), 3_000);
      assert.equal(await last.getByRole("button", { name: chipLabel }).getAttribute("aria-busy"), "true", "the newest roll's chip is not busy with the card's");
      await shots.take(page, "qe-2-chip-busy");
      // A second tap while it waits sends nothing.
      await card.getByRole("button", { name: chipLabel }).dispatchEvent("click");
      await last.getByRole("button", { name: chipLabel }).dispatchEvent("click");
      await page.waitForTimeout(300);
      assert.equal(sentOps(wire.sent, "actor.hp"), applies + 1, "a second tap sent the damage again");
      assert.deepEqual(await chipBoxes(card), boxes, "a chip moved while one waits");
    } finally {
      release(wire);
    }
    await waitFor("Bree's HP down by the roll", () => (breeHp() === Math.max(0, before - amount) ? true : null));
    await card.locator("p").filter({ hasText: /^Applied to Bree\.$/ }).waitFor();
    await last.locator("p").filter({ hasText: /^Applied to Bree\.$/ }).waitFor();
    // Bree's chip is checked in its place on both, so a tap meant for it never lands on another creature.
    for (const [row, where] of [[card, "the card"], [last, "the newest roll"]] as const) {
      assert.equal(await appliedChip(row, "Bree").getAttribute("aria-disabled"), "true", `Bree's chip is not checked on ${where}`);
      assert.deepEqual(await chipNames(row), names, `an apply moved the chips on ${where}`);
    }
    assert.deepEqual(await chipBoxes(card), boxes, "a chip moved once the roll landed");
    // A second press where the first one was sends nothing and says why, once a double tap's time is over.
    await pressSettled();
    const at = (await appliedChip(card, "Bree").boundingBox())!;
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await card.getByText("Already applied to Bree. Type the amount in its HP entry to apply it again.").first().waitFor();
    assert.equal(sentOps(wire.sent, "actor.hp"), applies + 1, "more than one apply went");
    await shots.take(page, "qe-2-applied");

    // Past four creatures, More creatures shows the others in the same place, and pressed on, the first four again.
    const more = card.getByRole("button", { name: "More creatures for this roll" });
    const seen = [...names];
    const button = (await more.boundingBox())!;
    for (let i = 0; i < 40; i++) {
      await more.click();
      const shown = await chipNames(card);
      assert.ok(shown.length > 0 && shown.length <= 4, `${shown.length} chips at once`);
      if (shown[0] === names[0]) break;
      assert.ok(!shown.some((name) => seen.includes(name)), `More creatures showed one again: ${shown.join(", ")}`);
      seen.push(...shown);
      if (i === 0) await shots.take(page, "qe-2-more-creatures");
      // Past the time of a double tap.
      await pressSettled();
    }
    assert.deepEqual(await chipNames(card), names, "More creatures does not come back to the first four");
    assert.ok(seen.length > names.length, "More creatures showed nobody new");
    const still = (await more.boundingBox())!;
    assert.ok(Math.abs(still.x - button.x) <= 1 && Math.abs(still.height - button.height) <= 1, "More creatures moved sideways or changed size");
    assert.equal(sentOps(wire.sent, "actor.hp"), applies + 1, "More creatures applied something");
  });

  test("qe-2b. on a sideways phone the newest roll leaves the Dice sheet room and More creatures stays where it is, so a double tap at its place turns one page and slow taps there turn on, without ever meeting a chip, and Enter and Space keep it whole in view with its focus. At 880 x 440 the button stands under the chips beside the row's words, with the formula field whole under it, and at 844 x 390, where the turn has a band of its own, and at 480 x 320, with no room for that, the whole roll scrolls with the panel", async () => {
    const { page, wire } = qeDesk();
    await openSideTab(page, "Dice");
    try {
      // From 900 px wide a panel stands at the side and not in a sheet.
      for (const { width, height, pinned } of [{ width: 880, height: 440, pinned: true }, { width: 844, height: 390, pinned: false }, { width: 480, height: 320, pinned: false }]) {
        const at = `${width} x ${height}`;
        await page.setViewportSize({ width, height });
        // The Dice tab open on a computer's width shows as a sheet on this one.
        const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
        const last = sheet.locator("[data-dice-last]");
        const row = last.locator("[data-apply-to]");
        await chipsReady(row);
        const chip = row.getByRole("group", { name: "Apply to" }).getByRole("button").first();
        const more = row.getByRole("button", { name: "More creatures for this roll" });
        const field = sheet.getByLabel("Dice formula", { exact: true });
        assert.equal(await last.evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { position: string } }).getComputedStyle(el).position), pinned ? "sticky" : "relative", `the case under test at ${at}`);
        // The field at the sheet's foot, with a pinned result over what was scrolled past. Only the sheet's own scroller moves.
        await field.evaluate((el) => {
          const box = el.closest("[data-pane-body]") as unknown as { scrollTop: number; getBoundingClientRect(): { bottom: number } };
          box.scrollTop += el.getBoundingClientRect().bottom + 8 - box.getBoundingClientRect().bottom;
        });
        await waitFor(`the formula field whole at ${at}`, async () => ((await wholeInReach(field)) ? true : null), 3_000);
        if (pinned) {
          assert.ok(await wholeInReach(chip), "the first chip is not whole under the result");
          assert.ok(await wholeInReach(more), "More creatures is not whole under the chips");
        }
        await shots.take(page, `qe-2b-chips-${width}x${height}`);

        const names = await chipNames(row);
        const applies = sentOps(wire.sent, "actor.hp");
        await more.scrollIntoViewIfNeeded();
        assert.ok(await wholeInReach(more), `More creatures cannot be scrolled to at ${at}`);
        const place = (await more.boundingBox())!;
        const [x, y] = [place.x + place.width / 2, place.y + place.height / 2];
        const still = async (when: string) => {
          const now = (await more.boundingBox())!;
          assert.ok(Math.abs(now.x - place.x) <= 1 && Math.abs(now.y - place.y) <= 1 && Math.abs(now.width - place.width) <= 1, `More creatures moved ${when} at ${at}: ${JSON.stringify([place, now])}`);
          assert.ok(await wholeInReach(more), `More creatures is not whole ${when} at ${at}`);
          assert.equal(sentOps(wire.sent, "actor.hp"), applies, `damage went ${when} at ${at}`);
        };
        // Both taps go to the place alone, as a finger's do, whatever stands there by then.
        await page.mouse.click(x, y);
        await page.mouse.click(x, y);
        await waitFor("the next four", async () => ((await chipNames(row))[0] !== names[0] ? true : null));
        const second = await chipNames(row);
        await still("after a double tap");
        if (pinned) {
          assert.ok(await wholeInReach(chip), "the next four stay out of view");
          assert.ok(await wholeInReach(row.locator("p").first()), "the row's words are out of view");
        }
        await shots.take(page, `qe-2b-next-four-${width}x${height}`);

        // On to the first four again, which the warrior's card shows too, then one more round of keys.
        let pages = 1;
        for (; pages < 40 && (await chipNames(row))[0] !== names[0]; pages++) {
          // Past the time of a double tap.
          await pressSettled();
          await page.mouse.click(x, y);
          await still(`after ${pages + 1} taps`);
        }
        assert.deepEqual(await chipNames(row), names, `More creatures does not come back to the first four at ${at}`);
        await more.focus();
        for (let i = 0; i < pages; i++) {
          await pressSettled();
          const was = await chipNames(row);
          const key = i % 2 === 0 ? "Enter" : "Space";
          await page.keyboard.press(key);
          await waitFor(`the next four by ${key}`, async () => ((await chipNames(row))[0] !== was[0] ? true : null));
          assert.ok(await more.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement), `${key} took the focus off More creatures at ${at}`);
          await still(`after ${key}`);
          if (i === 0) assert.deepEqual(await chipNames(row), second, "a double tap skipped four");
        }
        assert.ok(pages >= 2, "the case under test: both keys were pressed");
        assert.deepEqual(await chipNames(row), names);
      }
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("qe-3. Undo takes the chip's damage back as one step, and Bree's chip is free again in its place, with nothing left that says the roll is on her (QOL audit Q2)", async () => {
    const { page } = qeDesk();
    const card = page.getByRole("group", { name: "Goblin Warrior's attacks" }).locator("[data-apply-to]");
    // The step before leaves as the window gets its size back, with the card drawn a moment later.
    await appliedChip(card, "Bree").waitFor();
    const names = await chipNames(card);
    const hurt = breeHp();
    const max = dmSocket.state!.characters[run.bree.characterId]!.actor.hp.max;
    await page.getByRole("button", { name: "Undo", exact: true }).first().click();
    await waitFor("Bree's HP back", () => (breeHp() > hurt || hurt === max ? true : null));
    await card.getByRole("button", { name: /^Apply \d+ Slashing damage to Bree$/ }).waitFor();
    assert.deepEqual([await chipNames(card), await card.locator("p").count()], [names, 0], "Undo moved a chip, or left words that the roll is on Bree");
  });

  test("once-1. one roll lands on Bree once, whichever control sends it: two HP entries filled from it, with the first answer held and then in, and a chip with an entry already filled. The first keeps its number, busy, until the answer. The later one sends nothing and says so, a double tap and a held Enter count as one press, and once the words told of the hit Apply again sends it, named in the log (docs/design/design-v1-one-roll-once.md 1.5)", async () => {
    const { page, wire } = qeDesk();
    const attacks = page.getByRole("group", { name: "Goblin Warrior's attacks" });
    // The Dice panel's newest roll: the warrior's card folds to its row while Bree's window is open.
    const newest = page.getByRole("tabpanel", { name: sideTabName("Dice") }).locator("[data-dice-last]");
    const chips = newest.locator("[data-apply-to]");
    const max = dmSocket.state!.characters[run.bree.characterId]!.actor.hp.max;
    /** The warrior's damage by `press`, with its chips offered in `row`, and its total. Bree is at full HP again. */
    const hit = async (press: Locator, row: Locator): Promise<number> => {
      await ops.send({ t: "actor.hp", target: { tokenId: run.bree.id }, change: { kind: "set", cur: max } });
      const was = newestRoll(/Scimitar damage/)?.id;
      await press.click();
      const { total } = await waitFor("the damage in the log", () => {
        const roll = newestRoll(/Scimitar damage/);
        return roll && roll.id !== was ? roll : null;
      });
      await row.getByRole("button", { name: `Apply ${total} Slashing damage to Bree`, exact: true }).waitFor();
      return total;
    };
    const use = (place: Locator, total: number) => place.getByRole("button", { name: new RegExp(`^Use ${total} \\(`) }).first();
    const value = (place: Locator) => place.getByRole("textbox", { name: "HP change" }).first().inputValue();
    const down = (by: number) => waitFor(`Bree down by ${by}`, () => (breeHp() === Math.max(0, max - by) ? true : null));

    // Two entries for Bree, her window's and the Token tab's, both filled from one roll.
    const first = await hit(attacks.getByRole("button", { name: /^Damage, Scimitar/ }), attacks.locator("[data-apply-to]"));
    await openTracker(page);
    await (await rowButton(page, "Bree")).click();
    const win = bar(page, "Bree");
    await win.waitFor();
    // By its tab, since the window's Details would put the window away.
    await openSideTab(page, "Token");
    const panel = page.getByRole("tabpanel", { name: "Token" });
    await use(panel, first).click();
    await use(win, first).click();
    let sent = sentOps(wire.sent, "actor.hp");
    wire.hold = /"t":"actor\.hp"/;
    try {
      await hpApply(win).click();
      await waitFor("the first Apply on the wire", () => (wire.held.length === 1 ? true : null));
      await hpApply(panel).dblclick();
      await panel.getByText("Already applying to Bree.", { exact: true }).first().waitFor();
      assert.deepEqual([await hpApply(win).getAttribute("aria-busy"), await value(win)], ["true", String(first)], "the first entry is not busy with its number");
      assert.equal(sentOps(wire.sent, "actor.hp"), sent + 1, "a second entry sent the roll while the first waits");
      await shots.take(page, "once-1-already-applying");
    } finally {
      release(wire);
    }
    await down(first);
    await waitFor("the first entry clear", async () => ((await value(win)) === "" ? true : null));
    assert.equal(await value(panel), String(first), "the second entry lost its amount");
    await pressSettled();
    await hpApply(panel).click();
    await panel.getByText("Already applied to Bree. Press Apply again to send it anyway.").first().waitFor();
    assert.equal(sentOps(wire.sent, "actor.hp"), sent + 1, "an entry sent past a hit its words had not told of");
    // The go-ahead: the same amount once more, still named by its roll in the DM's log.
    await pressSettled();
    await hpApply(panel).click();
    await down(first * 2);
    assert.equal(sentOps(wire.sent, "actor.hp"), sent + 2, "Apply again sent other than once");
    const line = (dmSocket.state?.log ?? []).findLast((e) => e.data?.type === "hp")?.data;
    assert.ok(line?.type === "hp" && line.source?.creatures?.some((c) => "tokenId" in c && c.tokenId === qe.warrior), `the second landing does not name its roll: ${JSON.stringify(line)}`);
    await openSideTab(page, "Dice");
    assert.equal(await appliedChip(chips, "Bree").getAttribute("aria-disabled"), "true", "Bree's chip is free after two landings");

    // An entry filled first, then the roll's chip, then the entry's Apply by a held Enter.
    const second = await hit(newest.getByRole("button", { name: "Again" }), chips);
    await use(win, second).click();
    sent = sentOps(wire.sent, "actor.hp");
    await chipsReady(chips);
    await chips.getByRole("button", { name: `Apply ${second} Slashing damage to Bree`, exact: true }).click();
    await down(second);
    await win.getByRole("textbox", { name: "HP change" }).first().focus();
    // A key held down is not paced (helpers/pace.ts), and the chip was pressed just before.
    await pressSettled();
    await page.keyboard.down("Enter");
    await win.getByText("Already applied to Bree. Press Apply again to send it anyway.").first().waitFor();
    for (let i = 0; i < 3; i++) {
      await page.waitForTimeout(250);
      await page.keyboard.down("Enter");
    }
    await page.keyboard.up("Enter");
    assert.equal(sentOps(wire.sent, "actor.hp"), sent + 1, "a held Enter sent the roll again");
    await shots.take(page, "once-1-already-applied");
    // The roll is not offered to an entry that holds only Bree any more.
    await openSideTab(page, "Token");
    await panel.getByRole("textbox", { name: "HP change" }).first().waitFor();
    assert.equal(await use(panel, second).count(), 0, "Use is offered for a roll that landed");
    await win.getByRole("textbox", { name: "HP change" }).first().fill("");
    await win.getByRole("button", { name: "Close", exact: true }).first().click();
    await ops.send({ t: "actor.hp", target: { tokenId: run.bree.id }, change: { kind: "set", cur: max } });
  });

  test("qe-2c. at 844 x 390 and at 480 x 320 a new damage roll brings the Dice sheet back to its top, with its result and first chip whole in view, from wherever the sheet was scrolled to", async () => {
    const { page } = qeDesk();
    await openSideTab(page, "Dice");
    try {
      for (const [width, height] of [[844, 390], [480, 320]] as const) {
        const at = `${width} x ${height}`;
        await page.setViewportSize({ width, height });
        const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
        const last = sheet.locator("[data-dice-last]");
        const again = last.getByRole("button", { name: "Again", exact: true });
        await last.locator("[data-apply-to]").waitFor();
        const foot = await sheet.getByLabel("Dice formula", { exact: true }).evaluate((el) => {
          const box = el.closest("[data-pane-body]") as unknown as { scrollTop: number; scrollHeight: number };
          return (box.scrollTop = box.scrollHeight), box.scrollTop;
        });
        assert.ok(foot > 0 && !(await wholeInReach(again)), `the case under test at ${at}: the last result is scrolled out of view`);
        const was = newestRoll(/Scimitar damage/)?.id;
        // A shortcut or another control may roll while the button is out of view, so the press goes to it directly.
        await again.dispatchEvent("click");
        const { total } = await waitFor("the damage in the log", () => {
          const roll = newestRoll(/Scimitar damage/);
          return roll && roll.id !== was ? roll : null;
        });
        const chip = last.getByRole("button", { name: new RegExp(`^Apply ${total} Slashing damage to `) }).first();
        await waitFor(`the new result and its first chip whole in view at ${at}`, async () => ((await wholeInReach(again)) && (await wholeInReach(chip)) ? true : null), 5_000);
        await shots.take(page, `qe-2c-new-roll-${width}x${height}`);
      }
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("qe-2d. in a side panel split in two, a damage roll from the small Dice pane's own button brings the pane back to its top as the thrown dice land, though the warrior's turn card drew the chips a second before", async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    try {
      await context.addCookies(await dmContext.cookies(server.origin));
      // Dice below, with room for thrown dice and none for a pinned roll with its chips.
      await context.addInitScript(() => localStorage.setItem("rvtt.sidePanelSplit", JSON.stringify({ dm: { top: "tracker", below: "dice", share: 760 } })));
      const page = await context.newPage();
      new ConsoleWatch("dm-card").attach(page);
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await selectWarrior(page);
      // The turn card folds to its row beside the warrior's window, and opens at a press.
      const show = page.getByRole("button", { name: "Show Goblin Warrior's turn", exact: true });
      const card = page.getByRole("group", { name: "Goblin Warrior's attacks" });
      await show.or(card).first().waitFor();
      if (await show.isVisible()) await show.click();
      await card.waitFor();
      const options = page.locator("[data-roll-options]");
      const pane = page.locator("[data-pane-body]").filter({ has: options });
      const damage = options.getByRole("button", { name: /^Damage, Scimitar/ });
      const last = pane.locator("[data-dice-last]");
      await page.evaluate(() => {
        type Node = { nodeType: number; matches(q: string): boolean; closest(q: string): unknown; querySelector(q: string): Node | null };
        const g = globalThis as unknown as { drew: string[]; document: { body: unknown }; MutationObserver: new (f: (records: { addedNodes: Iterable<Node> }[]) => void) => { observe(el: unknown, how: object): void } };
        g.drew = [];
        new g.MutationObserver((records) => {
          for (const node of records.flatMap((r) => [...r.addedNodes])) {
            const row = node.nodeType !== 1 ? null : node.matches("[data-apply-to]") ? node : node.querySelector("[data-apply-to]");
            if (row) g.drew.push(row.closest("[data-dice-last]") ? "panel" : "card");
          }
        }).observe(g.document.body, { childList: true, subtree: true });
      });
      for (const roll of ["first", "second"]) {
        await damage.scrollIntoViewIfNeeded();
        await page.waitForTimeout(100);
        const down = await pane.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
        assert.ok(down > 200, `the case under test: the pane is scrolled down to Damage, ${down} px`);
        await page.evaluate(() => void (globalThis as unknown as { drew: string[] }).drew.splice(0));
        await damage.click();
        const drew = await waitFor(`the ${roll} roll's chips on the card and in the pane`, async () => {
          const now = await page.evaluate(() => (globalThis as unknown as { drew: string[] }).drew);
          return now.includes("panel") && now.includes("card") ? now : null;
        });
        assert.equal(drew[0], "card", `the case under test: the card draws first, while the dice fly: ${drew.join(", ")}`);
        assert.equal(await last.locator("[data-loose]").count(), 1, "the case under test: a pane too short to pin its roll");
        await shots.take(page, `qe-2d-${roll}-roll-landed-1440x1100`);
        const again = last.getByRole("button", { name: "Again", exact: true });
        const chip = last.getByRole("group", { name: "Apply to" }).getByRole("button").first();
        await waitFor(`the ${roll} result and its first chip whole in view`, async () => ((await wholeInReach(again)) && (await wholeInReach(chip)) ? true : null), 3_000);
      }
    } finally {
      await context.close();
    }
  });

  test("qe-2e. a second tap at the place of Damage, where a very short Dice panel's new chips came to stand, applies nothing, and a tap there half a second later does", async () => {
    const { page, wire } = qeDesk();
    await openSideTab(page, "Dice");
    await selectWarrior(page);
    // Too short for thrown dice, so the chips come with the server's answer.
    await page.setViewportSize({ width: 844, height: 320 });
    try {
      const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const row = sheet.locator("[data-dice-last] [data-apply-to]");
      const damage = sheet.locator("[data-roll-options]").getByRole("button", { name: /^Damage, Scimitar/ });
      await row.waitFor();
      // The chips' places with the panel at its top, where the next roll's come to stand.
      await sheet.locator("[data-dice-last]").evaluate((el) => ((el.closest("[data-pane-body]") as unknown as { scrollTop: number }).scrollTop = 0));
      const boxes: { x: number; y: number; width: number; height: number }[] = [];
      for (const chip of await row.getByRole("group", { name: "Apply to" }).getByRole("button").all()) if (await wholeInReach(chip)) boxes.push((await chip.boundingBox())!);
      const from = (await damage.boundingBox())!;
      // A spot on a chip that Damage can be scrolled under.
      const shared = (b: { x: number; width: number }) => [Math.max(from.x, b.x) + 8, Math.min(from.x + from.width, b.x + b.width) - 8] as const;
      const chip = boxes.find((b) => shared(b)[0] < shared(b)[1]);
      assert.ok(chip, `the case under test: a chip stands over Damage's column: ${JSON.stringify([from, boxes])}`);
      const [x, y] = [(shared(chip)[0] + shared(chip)[1]) / 2, chip.y + chip.height / 2];
      await damage.evaluate((el, to) => {
        const { top, height } = el.getBoundingClientRect() as unknown as { top: number; height: number };
        (el.closest("[data-pane-body]") as unknown as { scrollTop: number }).scrollTop += top + height / 2 - to;
      }, y);
      const applies = sentOps(wire.sent, "actor.hp");
      const was = newestRoll(/Scimitar damage/)?.id;
      const there = () => page.evaluate(([px, py]) => (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): { closest(q: string): { ariaLabel: string | null } | null } | null } }).document.elementFromPoint(px!, py!)?.closest("button")?.ariaLabel ?? "", [x, y]);
      assert.match(await there(), /^Damage, Scimitar/, "the first tap's place");
      await page.mouse.click(x, y);
      await page.waitForFunction(([px, py]) => /^Apply \d+ /.test((globalThis as unknown as { document: { elementFromPoint(x: number, y: number): { closest(q: string): { ariaLabel: string | null } | null } | null } }).document.elementFromPoint(px!, py!)?.closest("button")?.ariaLabel ?? ""), [x, y]);
      await page.mouse.click(x, y);
      await pressSettled();
      assert.equal(sentOps(wire.sent, "actor.hp"), applies, "the second tap applied the damage");
      assert.notEqual(newestRoll(/Scimitar damage/)?.id, was, "the first tap rolled");
      await page.mouse.click(x, y);
      await waitFor("a tap on the chip sent", () => (sentOps(wire.sent, "actor.hp") === applies + 1 ? true : null));
      await shots.take(page, "qe-2e-chip-tapped-844x320");
      await page.getByRole("button", { name: "Undo", exact: true }).first().click();
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
      await deselectWarrior(page);
    }
  });

  test("pd-1. the DM's Next held on the wire leaves the warrior's turn on screen with Previous and Next waiting, Next with the spinner, a second tap sends nothing, and the answer moves the turn once", async () => {
    const { page, wire } = qeDesk();
    await openTracker(page);
    const header = turnBox(page);
    const next = header.getByRole("button", { name: "Next turn", exact: true });
    const previous = header.getByRole("button", { name: "Previous turn" });
    const acting = () => page.locator('[data-round-section] [aria-current="step"]').first().innerText();
    const before = dmSocket.state!.encounter!.activeEntryId;
    assert.equal(before, namedId("qe-warrior"), "the case under test: the warrior acts");
    assert.match(await acting(), /Goblin Warrior/);
    const sent = sentOps(wire.sent, "encounter.next");
    wire.hold = /"t":"encounter\.next"/;
    try {
      await next.click();
      await waitFor("the Next on the wire", () => (wire.held.length === 1 ? true : null));
      await waitFor("Next busy", async () => ((await next.getAttribute("aria-busy")) === "true" ? true : null), 3_000);
      assert.equal(await previous.getAttribute("aria-busy"), "true", "Previous is not busy with the waiting Next");
      const spinners = header.locator(".rvtt-spin").filter({ visible: true });
      // It comes once the wait has lasted a moment (client/features/combat/turnWait.ts).
      await spinners.first().waitFor();
      assert.equal(await spinners.count(), 1, "one spinner, Next's");
      // Nothing moves before the answer: the device shows no turn the server has not numbered.
      assert.match(await acting(), /Goblin Warrior/, "the turn moved before the answer");
      await next.dispatchEvent("click");
      await previous.dispatchEvent("click");
      await page.waitForTimeout(300);
      assert.equal(sentOps(wire.sent, "encounter.next"), sent + 1, "a second tap sent another Next");
      assert.equal(sentOps(wire.sent, "encounter.prev"), 0, "Previous went while the Next waited");
      await shots.take(page, "pd-1-next-held");
    } finally {
      release(wire);
    }
    await waitFor("the next turn", () => (dmSocket.state?.encounter?.activeEntryId !== before ? true : null));
    const after = dmSocket.state!.encounter!.activeEntryId;
    await waitFor("the desk shows the turn the server gave", async () => (!/Goblin Warrior/.test(await acting()) ? true : null));
    await waitFor("Next live again", async () => ((await next.getAttribute("aria-busy")) === null ? true : null), 3_000);
    await page.waitForTimeout(300);
    assert.equal(dmSocket.state!.encounter!.activeEntryId, after, "the turn moved more than once");

    /*
     * Busy past the shared delay, the round header's spinners move nothing: at each width its findings while busy are the
     * ones it has idle. The width changes without a reload, since each reload is a snapshot on the DM's session, and
     * Previous and Next take turns, so the run ends on Bree's turn again. Then the same at 130%, the interface size picked
     * live in the Menu's This device for the same reason, with Next and Previous at each width so the turn ends where it
     * began, and 100% picked again at the end.
     */
    const added: string[] = [];
    // A Next that waits over the order shows its spinner in its word's place, so a finding is told apart without Next's name.
    const findings = async (row: Locator, at: string) => alignmentLines(await measureAlignment(row), at).map((line) => line.slice(at.length).replace(/ Next(?=")/g, "").replace(/ \+ button "Next turn"/g, ""));
    const sizes = [[1440, 900], [390, 844], [320, 568]] as const;
    /** The round header at this width, its tracker opened where a phone width closed it, with its layout settled. */
    const headerAt = async (width: number, height: number): Promise<Locator> => {
      await page.setViewportSize({ width, height });
      const row = turnBox(page);
      // A phone width shows the tracker as a sheet, which stays open from one width to the next.
      if (!(await row.isVisible())) await openTracker(page);
      // The new width's layout settles before the idle header is read.
      await page.waitForTimeout(500);
      return row;
    };
    /** One turn change held on the wire: the busy header's findings that the idle one lacks, then the answer. */
    const busyAt = async (row: Locator, at: string, button: "Previous turn" | "Next", shot: string): Promise<void> => {
      const press = button === "Next" ? row.getByRole("button", { name: "Next turn", exact: true }) : row.getByRole("button", { name: "Previous turn" });
      const idle = new Set(await findings(row, at));
      const was = dmSocket.state!.encounter!.activeEntryId;
      wire.hold = /"t":"encounter\.(next|prev)"/;
      try {
        await press.click();
        await waitFor(`the turn change on the wire at ${at}`, () => (wire.held.length === 1 ? true : null));
        await row.locator('[aria-busy="true"] .rvtt-spin').first().waitFor({ timeout: 3_000 });
        for (const line of await findings(row, at)) if (!idle.has(line)) added.push(`the round header, busy, at ${at}${line}`);
        await shots.take(page, shot);
      } finally {
        release(wire);
      }
      await waitFor(`the turn moved at ${at}`, () => (dmSocket.state?.encounter?.activeEntryId !== was ? true : null));
      await waitFor(`the header live again at ${at}`, async () => ((await row.locator('[aria-busy="true"]').count()) === 0 ? true : null), 3_000);
    };
    /** Picks an interface size live, in the side panel's Menu at the widest size, as a DM does there. Any of the six by its label, though this file keeps to 100% and 130%. */
    const sizeTo = async (label: `${number}%`): Promise<void> => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSideTab(page, "Menu");
      const menu = page.getByRole("tabpanel", { name: sideTabName("Menu") });
      const picker = menu.getByRole("radiogroup", { name: "Interface size" });
      if (!(await picker.isVisible())) {
        const back = menu.getByRole("button", { name: /^Back to Menu/ });
        if (await back.isVisible()) await back.click();
        await menu.getByRole("button", { name: /^This device/ }).click();
        await openGroup(menu, "Interface size");
      }
      await picker.getByRole("radio", { name: label }).check({ force: true });
      await waitFor(`the interface at ${label}`, async () => ((await picker.getByRole("radio", { name: label }).isChecked()) ? true : null));
    };
    try {
      for (const [i, [width, height]] of sizes.entries()) {
        const row = await headerAt(width, height);
        await busyAt(row, `${width} x ${height}`, i % 2 === 0 ? "Previous turn" : "Next", `pd-1-busy-${width}x${height}`);
      }
      await sizeTo("130%");
      for (const [width, height] of sizes) {
        const at = `${width} x ${height} at 130%`;
        const row = await headerAt(width, height);
        await busyAt(row, at, "Next", `pd-1-busy-${width}x${height}-130-next`);
        await busyAt(row, at, "Previous turn", `pd-1-busy-${width}x${height}-130-previous`);
      }
    } finally {
      await sizeTo("100%");
      await page.setViewportSize({ width: 1440, height: 900 });
      await openTracker(page);
    }
    assert.deepEqual(added, [], "the busy round header out of line where the idle one is not");
  });

  test("qe-4. the warrior's next turn shows its card with its attacks again, and none of last turn's results or chips, though a healthy warrior has no turn record (QOL audit Q1)", async () => {
    const { page } = qeDesk();
    try {
      // Through Bree's turn, and any row her companions joined with, to the warrior's again.
      for (let i = 0; i < 4 && !(dmSocket.state?.encounter?.activeEntryId === namedId("qe-warrior") && dmSocket.state.encounter.round === 2); i++) {
        const seq = dmSocket.state?.encounter?.activeEntryId;
        await ops.send({ t: "encounter.next" });
        await waitFor("the next turn", () => (dmSocket.state?.encounter?.activeEntryId !== seq ? true : null));
      }
      assert.equal(dmSocket.state?.encounter?.round, 2, "not the warrior's turn in round 2");
      const warrior = dmSocket.state!.tokens[qe.warrior]!.actor;
      assert.ok("inline" in warrior && !warrior.inline.turnRecord, "the case under test: the warrior's turn stamped no record");
      const attacks = page.getByRole("group", { name: "Goblin Warrior's turn" }).getByRole("group", { name: "Goblin Warrior's attacks" });
      for (const name of ["Scimitar", "Shortbow"]) await attacks.getByRole("button", { name: `Attack, ${name}`, exact: true }).waitFor();
      // A result would draw with the rows, so a moment more settles it.
      await page.waitForTimeout(300);
      assert.equal(await attacks.locator("[data-card-result]").count(), 0, "last turn's Scimitar results under the row");
      assert.equal(await attacks.locator("[data-apply-to]").count(), 0, "last turn's Apply to under the row");
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
    }
  });

  test("qe-5. Roll monsters' Initiative, on at first: a start of more than one batch waits for the server with the pressed button's spinner, then every monster rolls and the party's rows wait for their players, and Undo takes back the totals, then the whole start, leaving the roll's line (QOL audit Q12)", async () => {
    const { page, wire } = qeDesk();
    await ops.send({ t: "encounter.end" }).catch(() => {});
    // 90 kobolds, so every creature here makes more than the 100 rows one op may carry.
    for (let i = 0; i < 90; i++) {
      const id = uuidv7();
      qe.kobolds.push(id);
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Kobold", size: "small", x: i % 30, y: 15 + Math.floor(i / 30), visibility: "all", disposition: "hostile", actor: { inline: actor(5, 12) } } });
    }
    await waitFor("no fight", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
    await openSideTab(page, "Initiative");
    const roll = page.getByRole("switch", { name: /^Roll monsters' Initiative/ });
    assert.equal(await roll.getAttribute("aria-checked"), "true", "the switch starts on");
    const everyone = page.getByRole("button", { name: /^Everyone here \(\d+\)$/ });
    const count = Number(/\((\d+)\)/.exec(await everyone.innerText())?.[1]);
    assert.ok(count > 100, `only ${count} creatures here`);
    // Two lines of words have two tops.
    const lines = await page.locator("[data-fight-starts] [data-words]").evaluateAll((all) => all.map((el) => { const range = el.ownerDocument.createRange(); range.selectNodeContents(el); return [el.textContent, new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size]; }));
    assert.deepEqual(lines.filter(([, n]) => n !== 1), [], "a start's words break over lines in the side panel");
    const rolls = sentOps(wire.sent, "dice.roll");
    wire.hold = /"t":"encounter\.(start|add)"/;
    try {
      await everyone.click();
      await waitFor("the start's two batches on the wire", () => (wire.held.length === 2 ? true : null));
      // A start can change the turn, so it shows once the server takes it, and the button that waits is the pressed one in New fight.
      const fresh = page.locator("section").filter({ has: page.locator('[data-search="tracker.new-fight"]') }).last();
      const waiting = fresh.locator('button[aria-busy="true"]');
      await waiting.locator(".rvtt-spin").filter({ visible: true }).waitFor();
      assert.equal(await waiting.count(), 1, "a button other than the pressed one waits");
      assert.match((await waiting.getAttribute("aria-label")) ?? "", /^Everyone here \(\d+\)$/, "the pressed button keeps its name under the spinner");
      await shots.take(page, "qe-5-rolling");
      // Nothing rolls before the server takes the start: the rows are not in the view yet.
      await page.waitForTimeout(500);
      assert.equal(sentOps(wire.sent, "dice.roll"), rolls, "the monsters rolled before the start was taken");
      // The batches reach the server one at a time, and nothing rolls until the last is taken, or the second batch's monsters would wait unrolled.
      wire.hold = null;
      const [start, add] = wire.held.splice(0);
      wire.up!.send(start!);
      await waitFor("the first batch in the fight", () => ((fightRows()?.all ?? 0) >= 100 ? true : null));
      await page.waitForTimeout(500);
      assert.equal(sentOps(wire.sent, "dice.roll"), rolls, "the monsters rolled before every batch was taken");
      wire.up!.send(add!);
    } finally {
      release(wire);
    }
    await waitFor("every monster's total", () => {
      const rows = fightRows();
      return rows && rows.all === count && rows.monsters.every((v) => v !== null) ? true : null;
    }, 20_000);
    assert.deepEqual(fightRows()!.party, [null, null], "the party's rows did not wait for their players");
    await (await trackerFold(page, "Initiative values")).getByRole("button", { name: /^Auto Initiative/ }).waitFor();
    assert.equal(await page.locator('[data-fight-starts] button[aria-busy="true"]').count(), 0, "a start still waits");
    assert.ok(sentOps(wire.sent, "dice.roll") > rolls, "no roll went");
    const line = newestRoll(/Initiative/);
    assert.ok(line, "no Initiative roll in the log");

    const undo = page.getByRole("button", { name: "Undo", exact: true }).first();
    await undo.click();
    await waitFor("the totals taken back, the fight still on", () => {
      const rows = fightRows();
      return rows && rows.all === count && rows.monsters.every((v) => v === null) ? true : null;
    });
    await undo.click();
    // Both batches were one step.
    await waitFor("the whole start taken back", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
    assert.ok(dmSocket.state!.log.some((e) => e.id === line.id), "Undo took the roll's line out of the log");
  });

  test("qe-6. the Selected token start rolls too, and with Monsters use Initiative scores on the switch stays and rolls only the rows still without a value (QOL audit Q12, plan 9 QD-OPUS-29)", async () => {
    const { page, wire } = qeDesk();
    await ops.send({ t: "encounter.end" }).catch(() => {});
    const tracker = page.getByRole("tabpanel", { name: sideTabName("Initiative") });
    const selected = tracker.getByRole("button", { name: "Selected: Goblin Warrior", exact: true });
    const selectWarrior = async () => {
      await tapCell(page, run.bounds, { x: 6, y: 5 });
      await selected.waitFor();
    };
    await openSideTab(page, "Initiative");
    await selectWarrior();
    let rolls = sentOps(wire.sent, "dice.roll");
    await selected.click();
    await waitFor("the warrior rolled", () => {
      const e = dmSocket.state?.encounter?.entries;
      return e?.length === 1 && e[0]!.tokenId === qe.warrior && e[0]!.value !== null ? true : null;
    });
    assert.equal(sentOps(wire.sent, "dice.roll"), rolls + 1, "the selected token's start rolled other than once");
    await ops.send({ t: "encounter.end" });

    await ops.send({ t: "room.update", settings: { monsterInitScore: true } });
    try {
      await waitFor("no fight", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
      await openSideTab(page, "Initiative");
      await page.getByRole("switch", { name: /^Roll monsters' Initiative/ }).waitFor();
      // The warrior's block gives it a score, so a fight of it alone has nothing to roll.
      await selectWarrior();
      rolls = sentOps(wire.sent, "dice.roll");
      await selected.click();
      await waitFor("the warrior's score", () => (dmSocket.state?.encounter?.entries[0]?.value === 12 ? true : null));
      await page.waitForTimeout(800);
      assert.equal(sentOps(wire.sent, "dice.roll"), rolls, "a fight of valued rows rolled");
      await ops.send({ t: "encounter.end" });

      // Everyone here: the warrior and the Lurker by their scores, the goblins and kobolds with none by a roll.
      await waitFor("no fight", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
      await openSideTab(page, "Initiative");
      const everyone = page.getByRole("button", { name: /^Everyone here \(\d+\)$/ });
      await everyone.waitFor();
      // The fight ended this moment by another hand, so what stands in its place takes no press yet.
      await pressSettled();
      await everyone.click();
      await waitFor("every monster's total", () => {
        const rows = fightRows();
        return rows && rows.monsters.length > 100 && rows.monsters.every((v) => v !== null) ? true : null;
      }, 20_000);
      const byToken = new Map(dmSocket.state!.encounter!.entries.map((e) => [e.tokenId, e.value]));
      assert.equal(byToken.get(qe.warrior), 12, "the roll replaced the warrior's score");
      assert.equal(byToken.get(qe.lurker), 12, "the roll replaced the Lurker's score");
      assert.ok(sentOps(wire.sent, "dice.roll") > rolls, "the rows with no score did not roll");
      await ops.send({ t: "encounter.end" });
    } finally {
      await ops.send({ t: "room.update", settings: { monsterInitScore: false } });
    }
  });

  test("pf2-1. with Roll monsters' Initiative off, Nobody yet held on the wire stays busy until the server takes the start, and Selected token pressed meanwhile adds the warrior behind it, one row", async () => {
    const { page, wire } = qeDesk();
    await ops.send({ t: "encounter.end" }).catch(() => {});
    await waitFor("no fight", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
    await openSideTab(page, "Initiative");
    const roll = page.getByRole("switch", { name: /^Roll monsters' Initiative/ });
    await pressSettled();
    await roll.click();
    await waitFor("the switch off", async () => ((await roll.getAttribute("aria-checked")) === "false" ? true : null));
    try {
      const tracker = page.getByRole("tabpanel", { name: sideTabName("Initiative") });
      const selected = tracker.getByRole("button", { name: "Selected: Goblin Warrior", exact: true });
      await tapCell(page, run.bounds, { x: 6, y: 5 });
      await selected.waitFor();
      const nobody = tracker.getByRole("button", { name: "Nobody yet", exact: true });
      wire.hold = /"t":"encounter\.(start|add)"/;
      try {
        await nobody.click();
        await waitFor("the start on the wire", () => (wire.held.length === 1 ? true : null));
        await waitFor("Nobody yet busy", async () => ((await nobody.getAttribute("aria-busy")) === "true" ? true : null), 3_000);
        assert.equal(await nobody.isDisabled(), false, "busy, not disabled, so it keeps its focus");
        await nobody.dispatchEvent("click");
        await page.waitForTimeout(300);
        assert.equal(wire.held.length, 1, "a second tap on Nobody yet sent something");
        // The fight shows only once the server takes the start, so New fight is still on screen, and the warrior's button adds.
        await selected.click();
        await waitFor("the warrior's row on the wire", () => (wire.held.length === 2 ? true : null));
        assert.match(wire.held[0]!, /"t":"encounter\.start"/);
        assert.match(wire.held[1]!, /"t":"encounter\.add"/, "a second start, which the server would refuse");
        assert.ok(wire.held[1]!.includes(qe.warrior));
        await shots.take(page, "pf2-1-start-held");
      } finally {
        release(wire);
      }
      await waitFor("the fight with the warrior", () => (dmSocket.state?.encounter?.entries.length === 1 ? true : null));
      await page.waitForTimeout(300);
      assert.deepEqual(dmSocket.state!.encounter!.entries.map((e) => e.tokenId), [qe.warrior], "one row, the warrior's");
    } finally {
      // The switch sits under New fight, which shows again once the fight is over.
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await waitFor("no fight", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
      await roll.waitFor();
      await pressSettled();
      if ((await roll.getAttribute("aria-checked")) === "false") await roll.click();
      await waitFor("the switch on", async () => ((await roll.getAttribute("aria-checked")) === "true" ? true : null));
    }
  });

  test("qe-7. with Roll monsters' Initiative off, kept on this device for the room, a start rolls nothing and the monsters wait like the party (QOL audit Q12)", async () => {
    const { page, wire } = qeDesk();
    try {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await waitFor("no fight", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
      await openSideTab(page, "Initiative");
      const roll = page.getByRole("switch", { name: /^Roll monsters' Initiative/ });
      await pressSettled();
      await roll.click();
      await waitFor("the switch off", async () => ((await roll.getAttribute("aria-checked")) === "false" ? true : null));
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), `rvtt.autoInitiativeStart.${run.roomId}`), "off");
      const rolls = sentOps(wire.sent, "dice.roll");
      await page.getByRole("button", { name: /^Everyone here \(\d+\)$/ }).click();
      await waitFor("the fight", () => (fightRows()?.monsters.length ?? 0) > 100 || null);
      await page.waitForTimeout(800);
      assert.equal(sentOps(wire.sent, "dice.roll"), rolls, "the start rolled with the switch off");
      assert.ok(fightRows()!.monsters.every((v) => v === null), "a monster got a value with the switch off");
      await ops.send({ t: "encounter.end" });
      await roll.waitFor();
      await pressSettled();
      await roll.click();
      await waitFor("the switch on", async () => ((await roll.getAttribute("aria-checked")) === "true" ? true : null));
      assert.deepEqual(qe.console.errors, [], "the routed DM computer logged errors");
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      for (const id of [qe.warrior, qe.lurker, ...qe.kobolds]) await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
      await qe.context?.close();
      qe.context = null;
      qe.desk = null;
    }
  });

  test("lp32-3. Type several values puts focus in the first value field, whole in the panel's view under the round header, from a click and from the search's press (LP32-A-SRCH-3)", async () => {
    await ops.send({ t: "encounter.end" }).catch(() => {});
    const rows = Array.from({ length: 14 }, (_, i) => ({ id: uuidv7(), label: `Bandit ${i + 1}`, value: 20 - i }));
    await ops.send({ t: "encounter.start", entries: rows });
    await waitFor("the fight", () => (dmSocket.state?.encounter?.entries.length === rows.length ? true : null));
    try {
      await openSideTab(dm, "Initiative");
      const tracker = dm.getByRole("tabpanel", { name: sideTabName("Initiative") });
      const press = tracker.getByRole("button", { name: "Type several values", exact: true });
      await trackerFold(dm, "Initiative values");
      // Focus on the first value field, which shows whole between the round header and the scroller's foot.
      const landed = (how: string) =>
        waitFor(`focus in the first value field after ${how}`, () =>
          dm.evaluate(() => {
            type Rect = { top: number; bottom: number };
            type Node = { tagName: string; getAttribute(n: string): string | null; closest(s: string): (Node & { querySelector(s: string): Node | null }) | null; getBoundingClientRect(): Rect };
            const doc = (globalThis as unknown as { document: { activeElement: Node | null } }).document;
            const el = doc.activeElement;
            const form = el?.closest("form");
            const scroller = el?.closest("[data-pane-body]");
            const header = scroller?.querySelector("[data-round-header]");
            if (!el || el.tagName !== "INPUT" || !form || !scroller || !header || form.querySelector("input") !== el) return null;
            const r = el.getBoundingClientRect();
            return { label: el.getAttribute("aria-label"), whole: r.top >= header.getBoundingClientRect().bottom - 0.5 && r.bottom <= scroller.getBoundingClientRect().bottom + 0.5 };
          }),
        );
      // The fold may stand open from an earlier step, over rows that have just come.
      await pressSettled();
      // A click, with the panel scrolled to the button, as a DM reaching for it would have it.
      await press.scrollIntoViewIfNeeded();
      await press.click();
      const clicked = await landed("a click");
      assert.equal(clicked.label, "Bandit 1 Initiative");
      assert.ok(clicked.whole, "the first value field is out of the panel's view after a click");
      await shots.take(dm, "lp32-3-click");
      const cancel = tracker.getByRole("button", { name: "Cancel", exact: true });
      await pressSettled();
      await cancel.click();
      await cancel.waitFor({ state: "detached" });
      // Shut again, so the search has to open the fold on its way.
      await trackerFold(dm, "Initiative values", false);
      // The search's press: its landing scrolls the button near the panel's top, so the fields open above it, out of sight.
      await dm.locator('[data-search-open="bar"]').click();
      await dm.locator("[data-search-field]").fill("type several values");
      await dm.locator('[data-search-row="action:tracker.initiative.values"]').waitFor();
      // The script typed no key since the press that opened the search, and an Enter that soon after it does nothing.
      await pressSettled();
      await dm.keyboard.press("Enter");
      const searched = await landed("the search's press");
      assert.equal(searched.label, "Bandit 1 Initiative");
      assert.ok(searched.whole, "the first value field is out of the panel's view after the search's press");
      await shots.take(dm, "lp32-3-search");
      await tracker.getByRole("button", { name: "Cancel", exact: true }).click();
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
    }
  });

  test("oa-1. on Snag's turn the DM's drag away from Bree and Cyra names them on its label and rings them, and the drop lists them on Snag's turn card, each with a 44 px Reaction used (docs/design/design-v1-opportunity-attacks.md 1 and 3)", async () => {
    await ops.send({ t: "encounter.end" }).catch(() => {});
    await ops.send({ t: "token.update", tokenId: run.bree.id, patch: { x: 5, y: 15 } });
    await ops.send({ t: "token.update", tokenId: run.cyPc.id, patch: { x: 7, y: 14 } });
    const goblin = (id: string, name: string, x: number, y: number) => ({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name, size: "medium", x, y, visibility: "all", disposition: "hostile", actor: { inline: actor(7) } } }) as const;
    await ops.send(goblin(oa.snag, "Snag", 6, 15));
    await ops.send(goblin(oa.grub, "Grub", 4, 16));
    await ops.send({
      t: "encounter.start",
      entries: [
        { id: namedId("oa-snag"), tokenId: oa.snag, value: 25 },
        { id: namedId("oa-bree"), tokenId: run.bree.id, value: 20 },
        { id: namedId("oa-cy"), tokenId: run.cyPc.id, value: 15 },
        { id: namedId("oa-grub"), tokenId: oa.grub, value: 10 },
      ],
    });
    await ops.send({ t: "encounter.next" });
    await waitFor("Snag's turn", () => (dmSocket.state?.encounter?.activeEntryId === namedId("oa-snag") ? true : null));
    await dm.bringToFront();
    await dm.keyboard.press("Escape");

    // Down three squares: Bree, beside Snag's square, is 10 ft off at the second, and Cyra, on its corner, at the first.
    await holdDragCells(dm, { x: 6, y: 15 }, { x: 6, y: 18 });
    try {
      const label = await waitFor("the drag's leaves line", async () => (await boardTexts(dm)).find((t) => t.includes("\nLeaves ")) ?? null, 5_000);
      assert.match(label, /^15 ft · 15 ft left\nLeaves the reach of (Bree and Cyra|Cyra and Bree)$/);
      assert.deepEqual(await reachRings(dm), [run.bree.id, run.cyPc.id].sort(), "a dashed ring round Bree and one round Cyra");
      await shots.take(dm, "oa-dm-drag-line");
    } finally {
      await dm.mouse.up();
    }
    await waitFor("Snag three squares down", () => (dmSocket.state?.tokens[oa.snag]?.y === 18 ? true : null));
    await waitFor("the rings gone with the drag", async () => ((await reachRings(dm)).length === 0 ? true : null));

    const block = dm.getByRole("group", { name: "Snag's turn" }).getByRole("group", { name: "Opportunity Attacks" });
    for (const name of ["Bree", "Cyra"]) {
      const used = block.getByRole("button", { name: `Reaction used: ${name}`, exact: true });
      await used.waitFor();
      const box = (await used.boundingBox())!;
      assert.ok(Math.abs(box.height - 44) < 0.5, `${name}'s Reaction used is ${box.height} px tall`);
    }
    await block.getByText("Unless Snag took the Disengage action.").waitFor();
    await shots.take(dm, "oa-dm-card-block");
    // Snag's turn is the DM's: Ana's computer, in the same fight, lists nobody.
    await waitFor("Snag's turn on Ana's computer", () => (anaSocket.state?.encounter?.activeEntryId === namedId("oa-snag") ? true : null));
    await ana.waitForTimeout(500);
    assert.equal(await ana.getByRole("group", { name: "Opportunity Attacks" }).count(), 0, "Ana's computer drew Snag's notices");
  });

  test("oa-2. Reaction used on a second DM computer waits on the wire busy, refuses a second tap, and once the server answers marks Cyra's Reaction, takes her row away and hands focus to Bree's", async () => {
    const context = await browser.newContext({ viewport: DESK });
    try {
      await context.addCookies(await dmContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("snag-card").attach(page);
      const wire = await routedSocket(page);
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      const block = page.getByRole("group", { name: "Snag's turn" }).getByRole("group", { name: "Opportunity Attacks" });
      const cyra = block.getByRole("button", { name: "Reaction used: Cyra", exact: true });
      await cyra.waitFor();
      wire.hold = /"t":"encounter\.update"/;
      await cyra.click();
      await waitFor("the press held on the wire", () => (wire.held.length === 1 ? true : null));
      assert.equal(await cyra.getAttribute("aria-busy"), "true", "Reaction used is busy while the server has not answered");
      await cyra.click();
      assert.equal(sentOps(wire.sent, "encounter.update"), 1, "a second tap sent the op again");
      release(wire);
      await waitFor("Cyra's Reaction used in the DM's copy", () => (dmSocket.state?.encounter?.entries.find((e) => e.id === namedId("oa-cy"))?.reactionUsed === true ? true : null));
      await cyra.waitFor({ state: "detached" });
      await waitFor("focus on Bree's Reaction used", () => page.evaluate(() => (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null } | null } }).document.activeElement?.getAttribute("aria-label") === "Reaction used: Bree" || null));
      await dm.getByRole("group", { name: "Snag's turn" }).getByRole("button", { name: "Reaction used: Cyra", exact: true }).waitFor({ state: "detached" });
    } finally {
      await context.close();
    }
  });

  test("oa-3. a push after Snag's walk keeps Bree's row, and its card dismissed stays away after a reload and in a new tab, announcing nothing (fe-52 new tab, D-261222-086, D-261222-098)", async () => {
    const block = dm.getByRole("group", { name: "Snag's turn" }).getByRole("group", { name: "Opportunity Attacks" });
    const bree = block.getByRole("button", { name: "Reaction used: Bree", exact: true });
    // Two squares off Snag's start, where a walk scanned now would leave no reach of hers.
    await ops.send({ t: "token.move", tokenId: run.bree.id, x: 4, y: 14, elevation: 0 });
    await waitFor("Bree pushed", () => (dmSocket.state?.tokens[run.bree.id]?.x === 4 ? true : null));
    await dm.waitForTimeout(500);
    assert.equal(await bree.count(), 1, "the push took Bree's row away");
    await ops.send({ t: "token.move", tokenId: run.bree.id, x: 5, y: 15, elevation: 0 });
    await waitFor("Bree back", () => (dmSocket.state?.tokens[run.bree.id]?.x === 5 ? true : null));
    await dm.getByRole("button", { name: "Dismiss Snag's turn", exact: true }).click();
    await bree.waitFor({ state: "detached" });
    // Every row the turn card's live region says on load is kept, since a card that stays away has no region to read after.
    await dmContext.addInitScript(() => {
      type El = { nodeType: number; parentElement: El | null; closest(s: string): { textContent: string | null } | null };
      type Observer = new (see: (records: { target: El }[]) => void) => { observe(target: unknown, options: object): void };
      const w = globalThis as unknown as { __said: string[]; MutationObserver: Observer; document: unknown };
      w.__said = [];
      new w.MutationObserver((records) => {
        for (const r of records) {
          const node = r.target;
          const live = (node.nodeType === 1 ? node : node.parentElement)?.closest('[data-alert="turn"] [aria-live="polite"]');
          if (live?.textContent) w.__said.push(live.textContent);
        }
      }).observe(w.document, { subtree: true, childList: true, characterData: true });
    });
    const snag = dm.getByRole("group", { name: "Snag's turn" });
    const quiet = async (page: Page, where: string) => {
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      // The walk's job and its card's wait both run on load, so the card would be back by now.
      await page.waitForTimeout(1_500);
      const stored = await page.evaluate(() => ["rvtt.dismissedCards", "rvtt.opportunityShown"].map((k) => (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem(k)));
      assert.equal(await page.getByRole("group", { name: "Snag's turn" }).count(), 0, `${where} brought the dismissed card back, with ${JSON.stringify(stored)} stored`);
      assert.deepEqual(await page.evaluate(() => (globalThis as unknown as { __said: string[] }).__said), [], `${where} announced an old row`);
    };
    await dm.reload();
    await quiet(dm, "the reload");
    const tab = await dmContext.newPage();
    new ConsoleWatch("dm-tab").attach(tab);
    try {
      await tab.setViewportSize(DESK);
      await openPage(tab, `${server.origin}/r/${run.roomId}`);
      await quiet(tab, "a new tab");
    } finally {
      await tab.close();
    }
    assert.equal(await snag.count(), 0);
  });

  test("oa-4. on Bree's turn Ana's drag away from Grub reads Leaves 5 ft of Grub, her card lists Grub with no Reaction used, and the DM gets one toast", async () => {
    await countToasts(dm, "Bree left Grub's reach.");
    await ops.send({ t: "encounter.next" });
    await waitFor("Bree's turn on Ana's computer", () => (anaSocket.state?.encounter?.activeEntryId === namedId("oa-bree") ? true : null));
    await ana.bringToFront();
    await ana.keyboard.press("Escape");
    await holdDragCells(ana, { x: 5, y: 15 }, { x: 8, y: 15 });
    try {
      const label = await waitFor("Ana's leaves line", async () => (await boardTexts(ana)).find((t) => t.includes("\nLeaves ")) ?? null, 5_000);
      // Grub has no stat block, so Ana's device counts 5 ft and says so.
      assert.match(label, /\nLeaves 5 ft of Grub$/);
      assert.deepEqual(await reachRings(ana), [oa.grub]);
      await shots.take(ana, "oa-ana-drag-line");
    } finally {
      await ana.mouse.up();
    }
    await waitFor("Bree three squares on", () => (dmSocket.state?.tokens[run.bree.id]?.x === 8 ? true : null));
    const block = ana.getByRole("group", { name: "Bree's turn" }).getByRole("group", { name: "Opportunity Attacks" });
    await block.getByText("Grub (5 ft counted)").waitFor();
    assert.equal(await block.locator("button[data-reach-used]").count(), 0, "a player marks no goblin's Reaction");
    await shots.take(ana, "oa-ana-card-block");
    await waitFor("the DM's toast", async () => ((await toastsCounted(dm)) >= 1 ? true : null));
    await dm.waitForTimeout(500);
    assert.equal(await toastsCounted(dm), 1, "one toast for one leave");
  });

  test("oa-5. Next and Previous bring Bree's walk back: Ana's card lists Grub again, and the DM gets no second toast (R4-02, LP62-OA-1)", async () => {
    // A toast whose words still show is never shown twice, so oa-4's leaves the DM's screen before Previous could repeat it.
    await dm.locator("[data-toast]").filter({ hasText: "Bree left Grub's reach." }).first().waitFor({ state: "detached", timeout: 15_000 });
    await ops.send({ t: "encounter.next" });
    await waitFor("Cyra's turn", () => (anaSocket.state?.encounter?.activeEntryId === namedId("oa-cy") ? true : null));
    await waitFor("Cyra's turn on the DM's page", () => (dmSocket.state?.encounter?.activeEntryId === namedId("oa-cy") ? true : null));
    // A second between, as a DM leaves between Next and Previous, so the DM's page draws Cyra's turn before Bree's comes back.
    await dm.waitForTimeout(1_000);
    await ops.send({ t: "encounter.prev" });
    await waitFor("Bree's turn again", () => (anaSocket.state?.encounter?.activeEntryId === namedId("oa-bree") ? true : null));
    await ana.getByRole("group", { name: "Bree's turn" }).getByRole("group", { name: "Opportunity Attacks" }).getByText("Grub (5 ft counted)").waitFor();
    await dm.waitForTimeout(1_000);
    assert.equal(await toastsCounted(dm), 1, "Previous toasted the walk again");
    await ops.send({ t: "encounter.end" });
    for (const id of [oa.snag, oa.grub]) await ops.send({ t: "token.delete", tokenId: id });
    await ops.send({ t: "token.update", tokenId: run.bree.id, patch: { x: 5, y: 5 } });
    await ops.send({ t: "token.update", tokenId: run.cyPc.id, patch: { x: 9, y: 5 } });
  });

  test("fe1-names. the DM's Log names two Bugbears the party has not met by their bracketed numbers, as the tracker does", async () => {
    const bugbears = [uuidv7(), uuidv7()];
    for (const [i, id] of bugbears.entries()) {
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Bugbear", size: "medium", x: 20 + 2 * i, y: 14, visibility: "dm", disposition: "hostile", actor: { inline: actor(27) } } });
    }
    await ops.send({ t: "actor.hp", target: { tokenId: bugbears[0]! }, change: { kind: "damage", amount: 3 } });
    await setUp(dm, dmCdp, { ...DESK, scale: 1 });
    await openSideTab(dm, "Chat");
    await dm.getByText("The DM applied 3 damage to Bugbear (1), 24/27 left.", { exact: true }).waitFor();
    await shots.take(dm, "fe1-names-log-preview");
    // The dead row's unseen word and the Log's longer names, measured where they show (fe1-names alignment).
    await ops.send({ t: "encounter.end" }).catch(() => {});
    await ops.send({ t: "encounter.start", entries: bugbears.map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 15 - i })) });
    await ops.send({ t: "actor.hp", target: { tokenId: bugbears[0]! }, change: { kind: "damage", amount: 24 } });
    await waitFor("the first Bugbear dead", () => {
      const dead = dmSocket.state?.tokens[bugbears[0]!];
      return dead && "inline" in dead.actor && dead.actor.inline.life === "dead" ? true : null;
    });
    // The side panel's Log where the layout has one, else the sheet from the toolbar's Panels.
    const openLog = async (): Promise<Locator> => {
      if (await dm.getByRole("tablist", { name: "Panels" }).isVisible()) {
        await openSideTab(dm, "Chat");
        return dm.getByRole("tabpanel", { name: sideTabName("Chat") });
      }
      await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
      await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).click();
      const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Chat"]');
      await sheet.waitFor();
      return sheet;
    };
    const off: string[] = [];
    try {
      const views = [1440, 390, 320].flatMap((width) => [1, 1.3].map((scale) => ({ width, height: { 1440: 900, 390: 844, 320: 568 }[width]!, scale })));
      for (const view of [...views, { width: 1440, height: 900, scale: 2 }]) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        // A fresh page for each, since a phone's Panels button closes the tracker's sheet rather than listing the panels.
        await setUp(dm, dmCdp, view);
        const logged = (await openLog()).locator("li").filter({ hasText: /applied 3 damage to Bugbear \(1\)/ }).first();
        await logged.scrollIntoViewIfNeeded();
        off.push(...alignmentLines(await measureAlignment(logged), `the Log's Bugbear line at ${at}`));
        await shots.take(dm, `fe1-names-log-${view.width}-${Math.round(view.scale * 100)}`);
        await setUp(dm, dmCdp, view);
        const tracker = await openTracker(dm);
        const line = tracker.locator("li[data-entry-row]").filter({ has: dm.getByRole("button", { name: "Bugbear (1) options", exact: true }) }).locator("[data-row-button]");
        await line.scrollIntoViewIfNeeded();
        const said = await descriptions(dmCdp, /^Bugbear \(1\)\./);
        if (!said.some((d) => d.startsWith("HP 0/27, Dead"))) off.push(`${at}: the dead Bugbear's description ${JSON.stringify(said)}`);
        off.push(...alignmentLines(await measureAlignment(line), `the dead Bugbear's row at ${at}`));
        await shots.take(dm, `fe1-names-row-${view.width}-${Math.round(view.scale * 100)}`);
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      for (const id of bugbears) await ops.send({ t: "token.delete", tokenId: id });
    }
    assert.deepEqual(off, []);
  });

  test("fe-52. a troll's Regeneration dismissed frees its death save's Roll in the card, HP and the Dice panel, before and after a reload; Dismiss and Done hand focus to the next card, then the map; a death save's result after Dismiss shows with Done, and Done keeps it away through a reload, never mounting it (FE-52)", async () => {
    const focused = () =>
      dm.evaluate(() => {
        const a = (globalThis as unknown as { document: { activeElement: { tagName: string; getAttribute(n: string): string | null; textContent: string | null } | null } }).document.activeElement;
        if (!a || a.tagName === "BODY") return "the page";
        return `${a.tagName.toLowerCase()} ${a.getAttribute("aria-label") ?? (a.textContent ?? "").trim().slice(0, 60)}`;
      });
    const lands = async (where: RegExp, label: string) => {
      try {
        await waitFor(label, async () => where.test(await focused()), 3_000);
      } catch {
        assert.fail(`${label}: focus is on "${await focused()}", not ${where}`);
      }
    };
    const press = async (control: Locator) => {
      await control.focus();
      await dm.keyboard.press("Enter");
    };
    const srd = await loadMonsters();
    const block = monsterActor(srd.find((m) => m.srdId === "troll")!);
    const troll = uuidv7();
    const goblin = uuidv7();
    const NAME = "Fe Troll";
    const trollNow = () => {
      const a = dmSocket.state?.tokens[troll]?.actor;
      return a && "inline" in a ? a.inline : undefined;
    };
    await ops.send({ t: "room.update", settings: { monstersDieAtZero: false } });
    await ops.send({ t: "token.create", token: { id: troll, sceneId: run.sceneId, kind: "monster", name: NAME, size: "large", x: 5, y: 15, visibility: "all", disposition: "hostile", actor: { inline: block } } });
    await ops.send({ t: "token.create", token: { id: goblin, sceneId: run.sceneId, kind: "monster", name: "Fe Goblin", size: "small", x: 12, y: 15, visibility: "all", disposition: "hostile", actor: { inline: monsterActor(srd.find((m) => m.srdId === "goblin-warrior")!) } } });
    await ops.endFight();
    await ops.send({ t: "actor.hp", target: { tokenId: troll }, change: { kind: "damage", amount: block.hp.max } });
    await waitFor("the troll dying", () => (trollNow()?.life === "dying" ? true : null));
    await ops.send({ t: "encounter.start", entries: [{ id: namedId("fe52-troll"), tokenId: troll, value: 20 }, { id: namedId("fe52-goblin"), tokenId: goblin, value: 5 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("the troll's turn", () => (dmSocket.state?.encounter?.activeEntryId === namedId("fe52-troll") ? true : null));
    // Every card that mounts on a load, so a card kept dismissed can be shown never to mount, not only to go again.
    await dmContext.addInitScript(() => {
      type El = { nodeType: number; querySelectorAll(s: string): ArrayLike<El>; getAttribute(n: string): string | null };
      type Observer = new (see: (records: { addedNodes: ArrayLike<El> }[]) => void) => { observe(target: unknown, options: object): void };
      const w = globalThis as unknown as { __mounted: string[]; MutationObserver: Observer; document: unknown };
      w.__mounted = [];
      new w.MutationObserver((records) => {
        for (const r of records)
          for (const n of Array.from(r.addedNodes)) {
            if (n.nodeType !== 1) continue;
            for (const el of [n, ...Array.from(n.querySelectorAll("[data-alert-id]"))]) {
              const id = el.getAttribute("data-alert-id");
              if (id) w.__mounted.push(id);
            }
          }
      }).observe(w.document, { subtree: true, childList: true });
    });
    const regeneration = dm.getByRole("group", { name: `Regeneration for ${NAME}` });
    const death = dm.getByRole("group", { name: `Death save for ${NAME}` });
    const turn = dm.getByRole("group", { name: `${NAME}'s turn` });
    const select = async () => {
      if (await bar(dm, NAME).isVisible()) return;
      await openTracker(dm);
      await (await rowButton(dm, NAME)).click();
      await bar(dm, NAME).waitFor();
    };
    // The open bar shows the troll's uses, so the turn card steps aside while it shows.
    const closeBar = async () => {
      await bar(dm, NAME).getByRole("button", { name: "Close", exact: true }).first().click();
      await bar(dm, NAME).waitFor({ state: "detached" });
    };
    const hpRoll = async () => {
      await select();
      return barControl(bar(dm, NAME), "Roll a Death Save");
    };
    // The Dice panel's rolls are the selected creature's.
    const diceRoll = async () => {
      await select();
      await openSideTab(dm, "Dice");
      const cell = dm.getByRole("tabpanel", { name: sideTabName("Dice") }).getByRole("region", { name: `Rolls for ${NAME}` }).getByRole("button", { name: /^Death Save/ });
      await cell.waitFor();
      return cell;
    };
    // The server's d20 may wake the troll, steady it or kill it, and each takes its death save row away. So what comes after a roll starts from a troll that has just gone down, whatever the die showed.
    const dyingAnew = async () => {
      await ops.send({ t: "actor.hp", target: { tokenId: troll }, change: { kind: "set", cur: 5 } });
      await ops.send({ t: "actor.hp", target: { tokenId: troll }, change: { kind: "damage", amount: 5 } });
      await waitFor("the troll dying, no save marked", () => {
        const now = trollNow();
        return now?.life === "dying" && now.deathSaves.ok === 0 && now.deathSaves.fail === 0 ? true : null;
      });
    };
    const free = async (control: Locator, where: string) => {
      assert.equal(await control.isDisabled(), false, `${where}'s Roll waits`);
      assert.equal(await dm.getByText("Waiting for Regeneration", { exact: true }).count(), 0, `${where}: something still says it waits`);
    };
    try {
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
      // Once for the eye. Roll says it again to a screen reader alone.
      await death.getByText("Waiting for Regeneration", { exact: true }).filter({ visible: true }).waitFor();
      await turn.waitFor();

      // fe-52 regen, and Dismiss by keyboard hands focus to the next card.
      await press(regeneration.getByRole("button", { name: "Dismiss", exact: true }));
      await regeneration.waitFor({ state: "detached" });
      await lands(new RegExp(`^section Death save for ${NAME}$`), "Dismiss handed focus to the next card");
      await free(death.getByRole("button", { name: "Roll", exact: true }), "the card");
      await free(await diceRoll(), "the Dice panel");
      await closeBar();

      // fe-52 new result: Dismiss on the open death save, then HP's Roll settles it, and the card shows its result with Done.
      await press(death.getByRole("button", { name: "Dismiss", exact: true }));
      await death.waitFor({ state: "detached" });
      await lands(new RegExp(`^section ${NAME}'s turn$`), "Dismiss on the death save handed focus to the turn card");
      const hp = await hpRoll();
      await free(hp, "HP");
      await hp.click();
      const settled = await waitFor("HP's roll settles the death save", () => trollNow()?.turnRecord?.settled?.deathSave);
      await death.getByRole("status").getByText(new RegExp(`^Rolled ${settled.total}`)).waitFor();
      await closeBar();
      await shots.take(dm, "fe-52-result-after-dismiss");

      // fe-52 done: Done by keyboard hands focus on, and a reload never mounts the card.
      await pressSettled(); // The card has just come back with its result.
      await press(death.getByRole("button", { name: "Done", exact: true }));
      await death.waitFor({ state: "detached" });
      await lands(new RegExp(`^section ${NAME}'s turn$`), "Done handed focus to the turn card");
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
      await turn.waitFor();
      await dm.waitForTimeout(500);
      const mounted = await dm.evaluate(() => (globalThis as unknown as { __mounted: string[] }).__mounted);
      assert.deepEqual(mounted.filter((id) => id.startsWith("deathSave:") || id.startsWith("regeneration:")), [], "a dismissed card mounted on the reload");
      assert.equal(await death.count(), 0);
      assert.equal(await regeneration.count(), 0);
      await shots.take(dm, "fe-52-after-reload");

      // After the reload Regeneration still holds no Roll back, and the Dice panel's rolls.
      await dyingAnew();
      const before = newestRoll(/death save/i)?.id ?? null;
      const dice = await diceRoll();
      await free(dice, "the Dice panel after the reload");
      await dice.click();
      await waitFor("the Dice panel's death save rolled", () => ((newestRoll(/death save/i)?.id ?? null) !== before ? true : null));
      await dyingAnew();
      await free(await hpRoll(), "HP after the reload");
      await closeBar();

      // The turn card's Dismiss, the column's last card: focus goes to the map.
      await press(turn.getByRole("button", { name: `Dismiss ${NAME}'s turn`, exact: true }));
      await turn.waitFor({ state: "detached" });
      await lands(/^div Map$/, "the last card's Dismiss handed focus to the map");
    } finally {
      await ops.endFight();
      await ops.send({ t: "room.update", settings: { monstersDieAtZero: true } });
      for (const id of [troll, goblin]) await ops.send({ t: "token.delete", tokenId: id });
    }
  });

  test("thp-1. on the DM's turn card a new Attack takes the last damage and its Apply to away (LP3-D10), healing at full HP says that nothing changed, Undo names the second unmet Ettin by its bracketed number (LP92-SMALL), and the fight's HP changes then say Undone (LP117-9)", async () => {
    const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
    const [first, second] = [uuidv7(), uuidv7()];
    const entry = uuidv7();
    for (const [i, id] of [first, second].entries()) {
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Ettin", size: "medium", x: 20 + 2 * i, y: 14, visibility: "dm", disposition: "hostile", actor: { inline: block } } });
    }
    try {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "encounter.start", entries: [{ id: entry, tokenId: first, value: 19 }, { id: uuidv7(), tokenId: second, value: 1 }] });
      await ops.send({ t: "encounter.next" });
      await setUp(dm, dmCdp, { ...DESK, scale: 1 });
      const attacks = dm.getByRole("group", { name: /^Ettin.*'s attacks$/ });
      const result = attacks.locator("[data-card-result]");
      const attack = attacks.getByRole("button", { name: /^Attack, Scimitar/ });
      await attack.click();
      await result.getByText(/to hit/).waitFor();
      await attacks.getByRole("button", { name: /^Damage, Scimitar/ }).click();
      await result.getByText(/Slashing damage/).waitFor();
      await attacks.locator("[data-apply-to]").waitFor();
      await shots.take(dm, "thp-1-damage");
      // The chips come in and the card scrolls to them, so a press at once may miss the button.
      await pressSettled();
      const rolled = (dmSocket.state?.log ?? []).length;
      await attack.click();
      await waitFor("the second attack", () => ((dmSocket.state?.log ?? []).length > rolled ? true : null));
      await attacks.locator("[data-apply-to]").waitFor({ state: "detached" });
      await result.getByText(/to hit/).waitFor();
      assert.doesNotMatch(await result.innerText(), /damage, Secret/, "the last hit's damage under the new attack");
      await shots.take(dm, "thp-1-attack-again");

      await tapCell(dm, run.bounds, { x: 22, y: 14 });
      const bar = dm.getByRole("dialog", { name: "Ettin (2) actions" });
      await bar.waitFor();
      await applyHp(bar, "Heal", 5);
      await bar.getByText("Nothing changed: Ettin (2) was at full HP.").filter({ visible: true }).first().waitFor();
      await shots.take(dm, "thp-1-nothing-changed");
      assert.deepEqual(alignmentLines(await measureAlignment(bar), "the bar saying that nothing changed"), []);
      await pressSettled();
      await applyHp(bar, "Damage", 3);
      const undo = dm.getByRole("button", { name: "Undo", exact: true }).first();
      await dm.getByRole("button", { name: "Undo", exact: true, description: /: damaging Ettin \(2\) / }).first().waitFor();
      await openSideTab(dm, "Initiative");
      const list = await trackerFold(dm, "HP changes");
      const line = list.locator("li").filter({ hasText: "The DM applied 3 damage to Ettin (2)" });
      await line.waitFor();
      assert.doesNotMatch(await line.innerText(), /Undone/);
      await undo.click();
      await line.getByText(/Undone\.$/).waitFor();
      await shots.take(dm, "thp-1-undone");
      assert.deepEqual(alignmentLines(await measureAlignment(list), "the HP changes with one undone"), []);

      // At 0 HP and dying the card offers Crit, the toggle the sheet and a phone's strip have (LP2-C17).
      await ops.send({ t: "room.update", settings: { monstersDieAtZero: false } });
      await ops.send({ t: "actor.hp", target: { tokenId: second }, change: { kind: "set", cur: 0 } });
      const crit = bar.getByRole("button", { name: "Critical Hit (two failed Death Saves)" });
      await crit.waitFor();
      await crit.click();
      assert.equal(await crit.getAttribute("aria-pressed"), "true");
      await shots.take(dm, "thp-1-crit");
      assert.deepEqual(alignmentLines(await measureAlignment(bar), "the card with Crit"), []);
      await applyHp(bar, "Damage", 1);
      await waitFor("two failed saves", () => {
        const hurt = dmSocket.state?.tokens[second];
        return hurt && "inline" in hurt.actor && hurt.actor.inline.deathSaves.fail === 2 ? true : null;
      });
    } finally {
      await ops.send({ t: "room.update", settings: { monstersDieAtZero: true } }).catch(() => {});
      await ops.endFight();
      for (const id of [first, second]) await ops.send({ t: "token.delete", tokenId: id });
    }
  });

  test("cut-1. a creature's name cut short keeps its number and nothing a player may not read: in the turn strip, whose name still opens the tracker, the folded turn card, the tracker's heading, the token window's title and a player's own row (FE-32)", async () => {
    /** What a line draws of a name: the cut beside the whole label it keeps for a reader, else the label itself. */
    const drawn = (line: Locator) =>
      line.evaluate((el) => {
        type El = { textContent: string | null; querySelector(s: string): El | null };
        const box = el as unknown as El;
        return (box.querySelector(":scope > [aria-hidden]") ?? box).textContent;
      });
    const strip = (page: Page) => page.locator("header[data-rvtt-topbar] [data-rvtt-strip-name]");
    const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
    const [first, second, captain, lent, away] = [uuidv7(), uuidv7(), uuidv7(), uuidv7(), uuidv7()] as const;
    const create = (id: string, x: number, extra: Record<string, unknown>) =>
      ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Skeleton Warrior", size: "medium", x, y: 16, visibility: "all", disposition: "hostile", actor: { inline: block }, ...extra } } as never);
    await ops.send({ t: "encounter.end" }).catch(() => {});
    await create(first, 4, {});
    await create(second, 6, {});
    await create(captain, 8, { name: "Bandit Captain", nameHidden: true, publicName: "Skeleton Warrior" });
    await create(lent, 10, { ownerIds: [run.anaId], disposition: "ally" });
    await create(away, 4, { sceneId: run.otherSceneId, y: 4, name: "Ogre" });
    const numbers = await waitFor("their numbers", () => {
      const all = [second, captain, lent].map((id) => dmSocket.state?.tokens[id]?.number);
      return all.every((n) => n !== undefined) ? all : null;
    });
    const [two, four, five] = numbers as [number, number, number];
    const ids = { second: uuidv7(), captain: uuidv7(), away: uuidv7(), lent: uuidv7() };
    const act = async (id: string) => {
      await ops.send({ t: "encounter.next" });
      await waitFor("the turn", () => (dmSocket.state?.encounter?.activeEntryId === id ? true : null));
    };
    const off: string[] = [];
    try {
      await ops.send({
        t: "encounter.start",
        entries: [{ id: ids.second, tokenId: second, value: 20 }, { id: ids.captain, tokenId: captain, value: 15 }, { id: ids.away, tokenId: away, value: 10 }, { id: ids.lent, tokenId: lent }],
      });
      await act(ids.second);
      for (const view of [{ width: 390, height: 844, scale: 1 }, { width: 320, height: 568, scale: 1.3 }]) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(dm, dmCdp, view);
        assert.match((await drawn(strip(dm)))!, new RegExp(`^Sk[a-z]*… ${two}$`), `the strip at ${at}`);
        const folded = dm.locator('[data-alert="turn"][data-turn-folded] [data-kind="openLine"]');
        assert.match((await drawn(folded.locator("span > span").first()))!, new RegExp(`^Skel[a-z]*( W[a-z]*)?… ${two}('s turn)?:$`), `the folded turn card at ${at}`);
        assert.match(await folded.innerText(), /2 attacks$/, `the folded turn card's count at ${at}`);
        off.push(...alignmentLines(await measureAlignment(dm.locator("header[data-rvtt-topbar] > *:not(:first-child)").filter({ has: dm.getByRole("button", { name: "Next turn" }) })), `the turn band at ${at}`));
        off.push(...alignmentLines(await measureAlignment(dm.locator('[data-alert="turn"]').first()), `the folded turn card at ${at}`));
        await shots.take(dm, `cut-1-map-${view.width}`);
        // The name lies over the strip's target, which takes the tap all the same.
        const name = (await strip(dm).boundingBox())!;
        await dm.mouse.click(name.x + name.width / 2, name.y + name.height / 2);
        const whose = dm.locator("[data-whose-turn]");
        await whose.waitFor();
        assert.match((await drawn(whose))!, new RegExp(` ?${two}('s turn)?$`), `the tracker's heading at ${at}`);
        assert.match((await whose.textContent())!, new RegExp(`Skeleton Warrior ${two}'s turn$`), `a reader hears the whole heading at ${at}`);
        await shots.take(dm, `cut-1-tracker-${view.width}`);
      }

      // The token window rests as a strip on a phone.
      await setUp(dm, dmCdp, { width: 320, height: 568, scale: 1.3 });
      await openPanelOn(dm, "Outliner");
      await dm.getByLabel("Search the scene").fill(`Skeleton Warrior ${two}`);
      await outlinerRow(dm.locator('dialog[aria-label="Outliner"]'), new RegExp(`Skeleton Warrior ${two}`)).click();
      const title = dm.locator("strong > span").filter({ hasText: "Skeleton Warrior" }).first();
      await title.waitFor();
      assert.match((await drawn(title))!, new RegExp(`^Skel[a-z]*… ${two}$`), "the window's resting title");
      assert.equal(await title.getAttribute("title"), `Skeleton Warrior ${two}`);
      await shots.take(dm, "cut-1-window-320");

      // A player's own row beside its Roll.
      await setUp(ana, await ana.context().newCDPSession(ana), { width: 1440, height: 900, scale: 1 });
      await openTracker(ana);
      const own = ana.locator("li[data-entry-row]").filter({ has: ana.getByRole("button", { name: `Skeleton Warrior ${five} options`, exact: true }) }).locator("[data-row-name]");
      assert.match((await drawn(own))!, new RegExp(`^Skel[a-z]*… ${five}$`), "Ana's own row");
      await shots.take(ana, "cut-1-own-row");

      // A disguise: the DM reads both names, the number last, and Ana the shown one alone.
      await act(ids.captain);
      await setUp(dm, dmCdp, { width: 1440, height: 900, scale: 1 });
      assert.match((await drawn(strip(dm)))!, new RegExp(`^Band[a-z ]*… \\(as Skel[a-z]*… ${four}\\)$`), "the DM's strip for a disguise");
      const button = dm.getByRole("button", { name: `Initiative, round 1. Bandit Captain (as Skeleton Warrior ${four})'s turn. Open the tracker.`, exact: true });
      await button.hover();
      await dm.getByRole("tooltip").filter({ hasText: `Bandit Captain (as Skeleton Warrior ${four})` }).waitFor();
      await shots.take(dm, "cut-1-disguise-dm");
      const anaCdp = await ana.context().newCDPSession(ana);
      for (const view of [{ width: 1440, height: 900, scale: 1 }, { width: 320, height: 568, scale: 1.3 }]) {
        await setUp(ana, anaCdp, view);
        await ana.getByRole("button", { name: new RegExp(`Skeleton Warrior ${four}'s turn`) }).first().waitFor();
        assert.match((await drawn(strip(ana)))!, new RegExp(`^Skel[a-zA-Z ]*…? ${four}$`), `Ana's strip at ${view.width}`);
        assert.doesNotMatch((await ana.locator("body").textContent())!, /Bandit/, `Ana's page at ${view.width} names the disguised creature`);
      }
      assert.equal(anaSocket.everSaw("Bandit Captain"), false, "Ana's copy held the real name");

      // A creature on another scene, whose long words the strip has no room for.
      await act(ids.away);
      await dm.getByRole("button", { name: "Initiative, round 1. Creature on another scene's turn. Open the tracker.", exact: true }).waitFor();
      assert.equal(await drawn(strip(dm)), "Another scene");
      await shots.take(dm, "cut-1-another-scene");
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      for (const id of [first, second, captain, lent]) await ops.send({ t: "token.delete", tokenId: id });
      await ops.send({ t: "token.delete", tokenId: away }).catch(() => {});
    }
    assert.deepEqual(off, []);
  });

  test("cut-3. on a phone, a second tap on a row's Roll that is down as the total lands opens no creature and leaves Initiative open (LP3-E4)", async () => {
    const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
    const [imp, bat] = [uuidv7(), uuidv7()];
    await ops.send({ t: "encounter.end" }).catch(() => {});
    for (const [i, [id, name]] of ([[imp, "Imp"], [bat, "Bat"]] as const).entries()) {
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name, size: "medium", x: 4 + 2 * i, y: 16, visibility: "all", disposition: "hostile", actor: { inline: block } } });
    }
    const rows = { imp: uuidv7(), bat: uuidv7() };
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    try {
      await ops.send({ t: "encounter.start", entries: [{ id: rows.imp, tokenId: imp }, { id: rows.bat, tokenId: bat }] });
      await ops.send({ t: "encounter.next" });
      await context.addCookies(await dmContext.cookies(server.origin));
      const phone = await context.newPage();
      const wire = await routedSocket(phone);
      await openPage(phone, `${server.origin}/r/${run.roomId}`);
      await phone.getByRole("status", { name: "Connected" }).first().waitFor();
      const fingers = new Touches(await context.newCDPSession(phone));
      await openTracker(phone);
      const roll = phone.getByRole("button", { name: /^Roll .* Initiative for Imp$/ });
      await roll.waitFor();
      await pressSettled();
      const box = (await roll.boundingBox())!;
      const spot = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
      wire.hold = /"t":"(roll\.dice|dice\.roll)"/;
      await fingers.start(spot);
      await fingers.end();
      await waitFor("the roll on the wire", () => (wire.held.length > 0 ? true : null));
      await fingers.start(spot, 120);
      release(wire);
      await roll.waitFor({ state: "detached", timeout: 2_000 });
      await fingers.end();
      await phone.waitForTimeout(600);
      assert.equal(await phone.locator("[data-entry-row]").first().isVisible(), true, "Initiative closed under the second tap");
      assert.equal(await phone.getByRole("dialog", { name: "Imp actions" }).count(), 0, "the second tap opened the creature");
      assert.equal(wire.sent.filter((m) => /"t":"(roll\.dice|dice\.roll)"/.test(m)).length, 1, `one roll for the double tap: ${wire.sent.filter((m) => m.includes("roll")).join(" | ")}`);
      // The next tap counts again.
      await pressSettled();
      await phone.getByRole("button", { name: /^Roll .* Initiative for Bat$/ }).tap();
      await waitFor("the Bat's total", () => (typeof dmSocket.state?.encounter?.entries.find((e) => e.id === rows.bat)?.value === "number" ? true : null));
    } finally {
      await context.close();
      await ops.send({ t: "encounter.end" }).catch(() => {});
      for (const id of [imp, bat]) await ops.send({ t: "token.delete", tokenId: id });
    }
  });

  test("cut-4. on a phone, one tap on a sheet's turn chip closes the sheet and opens the turn card it names, over the sheet and in its header (LPL-C8)", async () => {
    const warrior = uuidv7();
    await ops.send({ t: "encounter.end" }).catch(() => {});
    const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
    await ops.send({ t: "token.create", token: { id: warrior, sceneId: run.sceneId, kind: "monster", name: "Chip Goblin", size: "medium", x: 4, y: 16, visibility: "all", disposition: "hostile", actor: { inline: block } } });
    try {
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: warrior, value: 12 }] });
      await ops.send({ t: "encounter.next" });
      for (const filled of [false, true]) {
        const label = filled ? "a sheet that fills the screen" : "a sheet";
        await setUp(dm, dmCdp, { width: 390, height: 844, scale: 1 });
        const card = dm.locator('[data-alert="turn"]');
        await card.and(dm.locator("[data-turn-folded]")).waitFor();
        await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
        const sheet = dm.locator("dialog[data-rvtt-sheet]");
        await sheet.waitFor();
        if (filled) await sheet.getByRole("button", { name: "Expand sheet" }).click();
        await pressSettled();
        const chip = dm.locator(filled ? "[data-rvtt-dock-action]" : "[data-rvtt-dock] button").filter({ hasText: "Chip Goblin" });
        await chip.click();
        await sheet.waitFor({ state: "detached" });
        await card.getByRole("group", { name: "Chip Goblin's attacks" }).waitFor({ timeout: 3_000 });
        assert.equal(await card.getAttribute("data-turn-folded"), null, `${label}: the card came back folded`);
        await waitFor(`${label}: focus on the card`, async () => ((await card.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement)) ? true : null), 3_000);
        await shots.take(dm, `cut-4-${filled ? "filled" : "sheet"}`);
        await card.getByRole("button", { name: "Collapse Chip Goblin's turn" }).click();
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: warrior });
    }
  });

  test("cut-6. a name too long for a sheet's turn chip, for the token's button beside it and for the token window's two lines keeps its number in all three (CUT-CHIP)", async () => {
    const name = "Goblin Skirmisher of the Broken Tooth and the Long Marsh beyond the Grey Hills";
    const pair = [uuidv7(), uuidv7()] as const;
    /** The line of a cut name in `box`, as it is drawn. */
    const drawn = (box: Locator) => box.locator("span:has(> [aria-hidden] + span) > [aria-hidden]").first().innerText();
    await ops.send({ t: "encounter.end" }).catch(() => {});
    const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
    for (const [i, id] of pair.entries()) await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name, size: "medium", x: 4 + 2 * i, y: 16, visibility: "all", disposition: "hostile", actor: { inline: block } } });
    const off: string[] = [];
    try {
      const n = await waitFor("the second one's number", () => dmSocket.state?.tokens[pair[1]]?.number ?? null);
      for (const view of [{ width: 390, height: 844, scale: 1 }, { width: 320, height: 568, scale: 1.3 }, { width: 1440, height: 900, scale: 1 }]) {
        await ops.send({ t: "encounter.start", entries: pair.map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 10 + i })) });
        await ops.send({ t: "encounter.next" });
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(dm, dmCdp, view);
        await openPanelOn(dm, "Outliner");
        await dm.getByLabel("Search the scene").fill(`${name} ${n}`);
        await outlinerRow(view.width < 600 ? dm.locator('dialog[aria-label="Outliner"]') : dm.getByRole("tabpanel", { name: "Outliner" }), new RegExp(`${name} ${n}`)).click();
        const frame = dm.getByRole("dialog", { name: `${name} ${n} actions` });
        await frame.waitFor();
        // The smallest phone is too short to open it, and the strip keeps its name to one line (cut-1).
        if (view.width !== 320) {
          if (view.width < 600) await frame.getByRole("button", { name: "Expand", exact: true }).click();
          await pressSettled();
          const title = frame.locator("strong").first();
          assert.match(await drawn(title), new RegExp(`^Goblin[a-z ]*\\n[a-zA-Z ]+… ${n}$`, "i"), `the window's title at ${at}`);
          assert.equal(await title.textContent().then((text) => text!.endsWith(`${name} ${n}`)), true, `a reader hears the whole title at ${at}`);
          const lines = await title.evaluate((el) => {
            const box = el as unknown as { offsetHeight: number; scrollHeight: number };
            return [box.offsetHeight, box.scrollHeight];
          });
          assert.ok(lines[0]! <= 40 && lines[1]! <= 40, `the title takes two lines at ${at}: ${lines}`);
          off.push(...alignmentLines(await measureAlignment(frame), `the window at ${at}`));
          await shots.take(dm, `cut-6-window-${view.width}`);
        }
        if (view.width >= 600) continue;
        await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
        await dm.locator("dialog[data-rvtt-sheet]").waitFor();
        const held = dm.locator("[data-rvtt-dock] button, [data-rvtt-dock-action]");
        const chip = held.filter({ hasText: "'s turn" });
        assert.match(await drawn(chip), new RegExp(`^G[a-z ]*… ${n}('s turn)?$`, "i"), `the turn chip at ${at}`);
        await shots.take(dm, `cut-6-chip-${view.width}`);
        // Beside a long turn chip the token's button is its arrow alone, so its name shows once the fight is over.
        await ops.send({ t: "encounter.end" });
        await chip.waitFor({ state: "detached" });
        assert.match(await drawn(held.and(dm.getByRole("button", { name: `Show ${name} ${n} actions` }))), new RegExp(`^G[a-z ]*… ${n}$`, "i"), `the token's button at ${at}`);
        await shots.take(dm, `cut-6-button-${view.width}`);
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      for (const id of pair) await ops.send({ t: "token.delete", tokenId: id });
    }
    assert.deepEqual(off, []);
  });

  test("cut-5. at 1280 x 560 at 130% the next turn's card starts at its title, however far the one before was scrolled (LP3-D8)", async () => {
    const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
    const pair = [uuidv7(), uuidv7()];
    await ops.send({ t: "encounter.end" }).catch(() => {});
    for (const [i, id] of pair.entries()) await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: `Scroll Goblin ${i ? "B" : "A"}`, size: "medium", x: 4 + 2 * i, y: 16, visibility: "all", disposition: "hostile", actor: { inline: block } } });
    try {
      await ops.send({ t: "encounter.start", entries: pair.map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 20 - i })) });
      await ops.send({ t: "encounter.next" });
      await setUp(dm, dmCdp, { width: 1280, height: 560, scale: 1.3 });
      const card = (name: string) => dm.locator('[data-alert="turn"]').and(dm.getByRole("group", { name: `Scroll Goblin ${name}'s turn`, exact: true }));
      await card("A").getByRole("button", { name: "Attack, Shortbow" }).waitFor();
      /** How far the card's top stands under its column's, after a scroll to `to` where given. */
      const top = (name: string, to?: number) =>
        card(name).evaluate((el, to) => {
          type El = { parentElement: El | null; scrollTop: number; scrollHeight: number; clientHeight: number; getBoundingClientRect(): { top: number } };
          const { getComputedStyle } = globalThis as unknown as { getComputedStyle(e: El): { overflowY: string } };
          const box = el as unknown as El;
          let column = box.parentElement!;
          while (getComputedStyle(column).overflowY !== "auto") column = column.parentElement!;
          if (to !== undefined) column.scrollTop = to;
          return { top: box.getBoundingClientRect().top - column.getBoundingClientRect().top, room: column.scrollHeight - column.clientHeight };
        }, to);
      const scrolled = await top("A", 1_000);
      assert.ok(scrolled.room > 40 && scrolled.top < 0, `setup: the first card does not scroll: ${JSON.stringify(scrolled)}`);
      await pressSettled();
      await dm.getByRole("button", { name: "Next turn" }).first().click();
      await card("B").getByRole("button", { name: "Attack, Shortbow" }).waitFor();
      const next = await top("B");
      assert.ok(next.top >= 0, `the next card starts ${next.top} px above its column`);
      await shots.take(dm, "cut-5-next-card");
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      for (const id of pair) await ops.send({ t: "token.delete", tokenId: id });
    }
  });

  test("14. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, [], "the DM's page logged errors");
    assert.deepEqual(anaConsole.errors, [], "Ana's page logged errors");
    assert.deepEqual(cyConsole.errors, [], "Cy's page logged errors");
  });
});

/*
 * One Initiative row a creature (LP52B-INIT-ROWS, D-261128-039 to 045), in a
 * room of its own after the flow above, so its rows stay as they are: Shade,
 * a player character shown by two tokens, joins a fight once, by the token
 * players see, and her other token is offered on no scene, after a reload
 * too. A stale device's batch naming her is refused whole, and the next
 * press adds the rest.
 */
describe("raccoon-vtt: one Initiative row a creature", { timeout: 300_000 }, () => {
  const rows = {
    roomId: "",
    roomName: `E2E combat rows ${new Date().toISOString().slice(0, 19)}`,
    sceneId: "",
    roadId: uuidv7(),
    shade: uuidv7(),
    sa: uuidv7(),
    sb: uuidv7(),
    gob: uuidv7(),
    wolf: uuidv7(),
  };
  let rowsServer: Server;
  let rowsBrowser: Browser;
  let rowsContext: BrowserContext;
  let page: Page;
  let rowsOps: OpSocket;
  const rowsWork = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-combat-rows-"));
  const socket = new SocketWatch("dm-rows");
  const watch = new ConsoleWatch("dm-rows");
  const fight = () => socket.state?.encounter?.entries.map((e) => e.tokenId).sort() ?? null;
  const everyone = () => page.getByRole("button", { name: /^Everyone here \(\d+\)$/ });

  before(async () => {
    rowsServer = await startServer({ port: PORT, assetDir: path.join(rowsWork, "assets"), databaseUrl: DATABASE_URL });
    rowsBrowser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    rowsContext = await rowsBrowser.newContext({ viewport: DESK });
    page = await rowsContext.newPage();
    watch.attach(page);
    await socket.attach(rowsContext, page);
  });

  after(async () => {
    rowsOps?.close();
    if (rows.roomId && rowsContext) {
      try {
        const res = await rowsContext.request.delete(`${rowsServer.origin}/api/rooms/${rows.roomId}`, { headers: { Origin: rowsServer.origin }, data: { name: rows.roomName } });
        if (!res.ok()) console.error(`Deleting room ${rows.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${rows.roomId} failed`, err);
      }
    }
    await rowsBrowser?.close();
    await rowsServer?.stop();
    rmSync(rowsWork, { recursive: true, force: true });
  });

  test("dedge-b-1. Everyone here counts Shade's two tokens as one creature, and the fight takes the one players see", async () => {
    await page.goto(`${rowsServer.origin}/`);
    await page.getByLabel("Room name").fill(rows.roomName);
    await page.getByLabel("Your name").fill("Dana the DM");
    await page.getByRole("button", { name: "Create room" }).click();
    await page.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await page.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    rows.roomId = match[1]!.replace("-", "");
    await page.getByLabel("I saved my DM link").check();
    await page.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => socket.state);
    rows.sceneId = socket.state!.meta.playerSceneId!;
    const cookie = (await rowsContext.cookies(rowsServer.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    rowsOps = await OpSocket.open({ origin: rowsServer.origin, roomId: rows.roomId, cookie });
    await rowsOps.send({ t: "scene.create", scene: { id: rows.roadId, name: "The road", bounds: { w: 30, h: 20 } } });
    await rowsOps.send({ t: "character.create", character: { id: rows.shade, name: "Shade", size: "medium", ownerIds: [], actor: actor(18, 14) } });
    const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: rows.sceneId, size: "medium", visibility: "all", ...extra } });
    // Shade A is the DM's alone, so Shade B, whom players see, stands for her.
    await rowsOps.send(token(rows.sa, { kind: "pc", name: "Shade", x: 4, y: 4, disposition: "ally", visibility: "dm", actor: { ref: rows.shade } }));
    await rowsOps.send(token(rows.sb, { kind: "pc", name: "Shade", x: 6, y: 4, disposition: "ally", actor: { ref: rows.shade } }));
    await rowsOps.send(token(rows.gob, { kind: "monster", name: "Goblin", x: 10, y: 4, disposition: "hostile", actor: { inline: actor(7) } }));
    await page.locator(".konvajs-content").first().waitFor();
    await openSideTab(page, "Initiative");
    await waitFor("Everyone here (2)", async () => ((await everyone().count()) > 0 && (await everyone().innerText()).includes("(2)") ? true : null));
    await shots.take(page, "dedge-b-1-everyone");
    await everyone().click();
    await waitFor("a row for Shade B and the goblin", () => (JSON.stringify(fight()) === JSON.stringify([rows.gob, rows.sb].sort()) ? true : null));
    assert.ok(!fight()!.includes(rows.sa), "Shade A has no row of her own");
  });

  test("dedge-b-2. on the scene her other token stands on, and after a reload, Shade is not offered, a stale batch naming her is refused whole, and the next press adds the rest", async () => {
    // Shade A goes to the road, where a wolf waits, off the copy of the scene the row's token stands on.
    await rowsOps.send({ t: "token.update", tokenId: rows.sa, patch: { sceneId: rows.roadId } });
    await rowsOps.send({ t: "token.create", token: { id: rows.wolf, sceneId: rows.roadId, kind: "monster", name: "Wolf", size: "medium", visibility: "all", x: 8, y: 8, disposition: "hostile", actor: { inline: actor(11) } } });
    await openSideTab(page, "Scenes");
    const scenes = page.getByRole("tabpanel", { name: sideTabName("Scenes") });
    await scenes.getByRole("button", { name: /^The road(?![A-Za-z])/ }).first().click();
    await waitFor("the DM on the road", () => (socket.you?.sceneId === rows.roadId ? true : null));
    assert.equal(socket.state?.tokens[rows.sb], undefined, "the copy of the road lacks Shade B, whose row it holds");
    await openSideTab(page, "Initiative");
    const offered = async (label: string) => {
      await trackerFold(page, "Add creatures");
      await waitFor(`${label}: Everyone here (1)`, async () => ((await everyone().count()) > 0 && (await everyone().innerText()).includes("(1)") ? true : null));
    };
    await offered("on the road");
    await openPage(page, page.url());
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    if (socket.you?.sceneId !== rows.roadId) {
      await openSideTab(page, "Scenes");
      await page.getByRole("tabpanel", { name: sideTabName("Scenes") }).getByRole("button", { name: /^The road(?![A-Za-z])/ }).first().click();
      await waitFor("the DM on the road again", () => (socket.you?.sceneId === rows.roadId ? true : null));
    }
    await openSideTab(page, "Initiative");
    await offered("after a reload");
    await shots.take(page, "dedge-b-2-road");

    // A second device that still offers Shade A sends her with the wolf: the server takes neither.
    await assert.rejects(
      rowsOps.send({ t: "encounter.add", entries: [{ id: uuidv7(), tokenId: rows.sa }, { id: uuidv7(), tokenId: rows.wolf }] }),
      /refused: forbidden: Shade is already in the fight, so no one was added\. Press again to add the rest\.$/,
    );
    assert.equal(fight()!.length, 2, "no one was added");
    await everyone().click();
    await waitFor("the wolf joins on the second press", () => (JSON.stringify(fight()) === JSON.stringify([rows.gob, rows.sb, rows.wolf].sort()) ? true : null));
  });

  test("dedge-b-3. no page logged an error", () => {
    assert.deepEqual(watch.errors, [], "the DM's page logged errors");
  });
});

/*
 * One roll lands once on a creature, whichever device made the first hit
 * (docs/design/design-v1-one-roll-once.md 8), in a room of its own after the
 * flows above: two of the DM's computers and Pat's page, each on a socket
 * the run can hold, and a Goblin Warrior whose turn it is beside Ash and
 * Birch, two allies, and Pat's Bree. The run reads the room on a socket of
 * its own, apart from what any of the pages shows.
 */
describe("raccoon-vtt: one roll lands once, on any device", { timeout: 600_000 }, () => {
  const orl = {
    roomId: "",
    roomName: `E2E combat once ${new Date().toISOString().slice(0, 19)}`,
    sceneId: "",
    warrior: uuidv7(),
    ash: uuidv7(),
    birch: uuidv7(),
    bree: uuidv7(),
    breeCharacter: uuidv7(),
    area: uuidv7(),
  };
  const HP = 200;
  let orlServer: Server;
  let orlBrowser: Browser;
  let orlOps: OpSocket;
  const orlWork = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-combat-once-"));
  const orlSocket = new SocketWatch("dm-once");

  /** A page whose room socket the run holds. */
  type Seat = { context: BrowserContext; page: Page; watch: ConsoleWatch; wire: Wire };
  const seats: Seat[] = [];
  async function seat(name: string, viewport: { width: number; height: number }): Promise<Seat> {
    const context = await orlBrowser.newContext({ viewport });
    const page = await context.newPage();
    const watch = new ConsoleWatch(name);
    watch.attach(page);
    const wire = await routedSocket(page);
    const made = { context, page, watch, wire };
    seats.push(made);
    return made;
  }
  let a: Seat;
  let b: Seat;
  let pat: Seat;

  const hpOf = (id: string): number => {
    const { actor: on } = orlSocket.state!.tokens[id]!;
    return "inline" in on ? on.inline.hp.cur : orlSocket.state!.characters[on.ref]!.actor.hp.cur;
  };
  const at = (id: string, hp: number) => waitFor(`${id} at ${hp}`, () => (hpOf(id) === hp ? true : null));
  const attacksOn = ({ page }: Seat) => page.getByRole("group", { name: "Goblin Warrior's attacks" });
  const row = (on: Seat) => attacksOn(on).locator("[data-apply-to]");
  const free = (on: Seat, amount: number, name: string) => row(on).getByRole("button", { name: `Apply ${amount} Slashing damage to ${name}`, exact: true });
  const checked = (on: Seat, name: string) => appliedChip(row(on), name);
  /** A new damage roll on the first computer, in secret as a monster's is, offered on both. Or an open one from a third device of the DM's, offered on the second computer, whose card shows the newest roll since it made none itself. Its total. */
  async function damage(mode?: "open"): Promise<number> {
    const last = () => (orlSocket.state?.log ?? []).findLast((l) => l.data?.type === "dice");
    const was = last()?.id;
    if (mode === "open") await orlOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d6+2", label: "Scimitar damage, Slashing", type: "slashing", creature: { tokenId: orl.warrior } }] });
    else {
      // An alert that just came or went moves the card, which takes no press for a moment then.
      await pressSettled();
      await attacksOn(a).getByRole("button", { name: /^Damage, Scimitar/ }).click();
    }
    const line = await waitFor("the damage in the log", () => (last() && last()!.id !== was ? last()! : null));
    const amount = line.data?.type === "dice" ? line.data.rolls.reduce((n, roll) => n + roll.total, 0) : 0;
    for (const on of mode === "open" ? [b] : [a, b]) {
      await free(on, amount, "Ash").waitFor();
      await chipsReady(row(on));
    }
    return amount;
  }

  before(async () => {
    orlServer = await startServer({ port: PORT, assetDir: path.join(orlWork, "assets"), databaseUrl: DATABASE_URL });
    orlBrowser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    a = await seat("dm-once-1", { width: 1440, height: 900 });
    await orlSocket.attach(a.context, a.page);
  });

  after(async () => {
    orlOps?.close();
    if (orl.roomId && a) {
      const res = await a.context.request.delete(`${orlServer.origin}/api/rooms/${orl.roomId}`, { headers: { Origin: orlServer.origin }, data: { name: orl.roomName } }).catch((err: unknown) => (console.error(`Deleting room ${orl.roomId} failed`, err), null));
      if (res && !res.ok()) console.error(`Deleting room ${orl.roomId} answered ${res.status()}`);
    }
    await orlBrowser?.close();
    await orlServer?.stop();
    rmSync(orlWork, { recursive: true, force: true });
  });

  test("orl-1. the DM's two computers show the warrior's damage with the same chips, and both press Ash: her HP falls once, both chips are checked, and the second computer says why its press did nothing, without moving a chip", async () => {
    const { page } = a;
    await page.goto(`${orlServer.origin}/`);
    await page.getByLabel("Room name").fill(orl.roomName);
    await page.getByLabel("Your name").fill("Dana the DM");
    const password = await page.getByLabel("Player password").inputValue();
    await page.getByRole("button", { name: "Create room" }).click();
    await page.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec((await page.locator("code").first().textContent()) ?? "");
    assert.ok(match, "the DM link looks wrong");
    orl.roomId = match[1]!.replace("-", "");
    await page.getByLabel("I saved my DM link").check();
    await page.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => orlSocket.state);
    orl.sceneId = orlSocket.state!.meta.playerSceneId!;
    orlOps = await OpSocket.open({ origin: orlServer.origin, roomId: orl.roomId, cookie: (await a.context.cookies(orlServer.origin)).map((c) => `${c.name}=${c.value}`).join("; ") });

    pat = await seat("pat-once", { width: 1440, height: 900 });
    const headers = { Origin: orlServer.origin, "content-type": "application/json" };
    const joined = await pat.context.request.post(`${orlServer.origin}/api/rooms/${orl.roomId}/join`, { headers, data: { password } });
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await pat.context.request.post(`${orlServer.origin}/api/rooms/${orl.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    const patId = ((await done.json()) as { member: { id: string } }).member.id;

    await orlOps.send({ t: "room.update", settings: { playersApplyDamage: true } });
    await orlOps.send({ t: "character.create", character: { id: orl.breeCharacter, name: "Bree", size: "medium", ownerIds: [patId], actor: actor(HP) } });
    const put = (id: string, extra: Record<string, unknown>) => orlOps.send({ t: "token.create", token: { id, sceneId: orl.sceneId, size: "medium", visibility: "all", ...extra } });
    const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
    await put(orl.warrior, { kind: "monster", name: "Goblin Warrior", size: "small", x: 6, y: 5, disposition: "hostile", actor: { inline: block } });
    await put(orl.ash, { kind: "npc", name: "Ash", x: 8, y: 5, disposition: "ally", actor: { inline: actor(HP) } });
    await put(orl.birch, { kind: "npc", name: "Birch", x: 9, y: 5, disposition: "ally", actor: { inline: actor(HP) } });
    await put(orl.bree, { kind: "pc", name: "Bree", x: 7, y: 5, disposition: "ally", actor: { ref: orl.breeCharacter } });
    await orlOps.send({ t: "encounter.start", entries: [{ id: namedId("orl-warrior"), tokenId: orl.warrior, value: 15 }, { id: namedId("orl-bree"), tokenId: orl.bree, value: 10 }] });
    await orlOps.send({ t: "encounter.next" });

    b = await seat("dm-once-2", { width: 1440, height: 900 });
    await b.context.addCookies(await a.context.cookies(orlServer.origin));
    for (const on of [b, pat]) {
      await on.page.goto(`${orlServer.origin}/r/${orl.roomId}`);
      await on.page.getByRole("status", { name: "Connected" }).first().waitFor();
    }

    // The second computer rolled nothing. It reads the damage of this turn from the log, as a reloaded one does.
    const amount = await damage();
    const names = await chipNames(row(b));
    const boxes = await chipBoxes(row(b));
    b.wire.hold = /"t":"actor\.hp"/;
    await free(b, amount, "Ash").click();
    await waitFor("the second computer's press on the wire", () => (b.wire.held.length === 1 ? true : null));
    await free(a, amount, "Ash").click();
    await at(orl.ash, HP - amount);
    await checked(a, "Ash").waitFor();
    release(b.wire);
    await row(b).getByText("Already applied to Ash. Type the amount in its HP entry to apply it again.").first().waitFor();
    assert.equal(await checked(b, "Ash").getAttribute("aria-disabled"), "true", "the second computer's chip is free after the first one's hit");
    assert.equal(await checked(b, "Ash").getAttribute("aria-busy"), null, "its chip still waits");
    assert.deepEqual([hpOf(orl.ash), await chipNames(row(b)), await chipBoxes(row(b))], [HP - amount, names, boxes], "the roll landed twice, or a chip moved");
    assert.equal(await b.page.locator("[data-toast]").filter({ hasText: /Not saved/ }).count(), 0, "a toast said it again");
    await shots.take(b.page, "orl-1-hit-on-another-device");
    assert.deepEqual(alignmentLines(await measureAlignment(attacksOn(b)), "the turn card with a hit from another device"), []);
  });

  test("orl-2. Undo on the first computer frees the chip on both, the second one lands it, and a reload still offers the others with that one checked", async () => {
    const amount = HP - hpOf(orl.ash);
    await a.page.getByRole("button", { name: "Undo", exact: true }).first().click();
    await at(orl.ash, HP);
    for (const on of [a, b]) await free(on, amount, "Ash").waitFor();
    assert.equal(await row(b).getByText(/^Applied to/).count(), 0, "a row still says the roll is on Ash");
    await chipsReady(row(b));
    await free(b, amount, "Ash").click();
    await at(orl.ash, HP - amount);
    await checked(a, "Ash").waitFor();

    await openPage(a.page, `${orlServer.origin}/r/${orl.roomId}`);
    await a.page.getByRole("status", { name: "Connected" }).first().waitFor();
    await checked(a, "Ash").waitFor();
    await chipsReady(row(a));
    await free(a, amount, "Birch").click();
    await at(orl.birch, HP - amount);
    await row(a).getByText("Applied to Ash and Birch.").first().waitFor();
    assert.equal(hpOf(orl.ash), HP - amount);
    await shots.take(a.page, "orl-2-after-reload");
  });

  test("orl-3. an HP entry waits with its number while the other computer's chip lands: it keeps the number, says so and offers Apply again, which sends it once more", async () => {
    const before = hpOf(orl.ash);
    const amount = await damage();
    await tapCell(a.page, { w: 30, h: 20 }, { x: 8, y: 5 });
    const win = a.page.getByRole("dialog", { name: "Ash actions" });
    await win.waitFor();
    await (await barControl(win, new RegExp(`^Use ${amount} \\(`))).click();
    const field = win.getByRole("textbox", { name: "HP change" }).first();
    a.wire.hold = /"t":"actor\.hp"/;
    await hpApply(win).click();
    await waitFor("the entry's press on the wire", () => (a.wire.held.length === 1 ? true : null));
    assert.deepEqual([await hpApply(win).getAttribute("aria-busy"), await field.inputValue()], ["true", String(amount)], "the entry is not busy with its number");
    await shots.take(a.page, "orl-3-entry-waits");
    assert.deepEqual(alignmentLines(await measureAlignment(win), "an entry that waits"), []);
    await free(b, amount, "Ash").click();
    await at(orl.ash, before - amount);
    release(a.wire);
    await win.getByText("Already applied to Ash. Press Apply again to send it anyway.").first().waitFor();
    assert.deepEqual([await field.inputValue(), hpOf(orl.ash)], [String(amount), before - amount]);
    await shots.take(a.page, "orl-3-entry-refused");
    assert.deepEqual(alignmentLines(await measureAlignment(win), "an entry that was refused"), []);
    await pressSettled();
    await hpApply(win).click();
    await at(orl.ash, before - amount * 2);
    await waitFor("the entry clear", async () => ((await field.inputValue()) === "" ? true : null));
    assert.equal(await win.getByRole("button", { name: new RegExp(`^Use ${amount} `) }).count(), 0, "Use is offered for a roll that is on Ash");
    await win.getByRole("button", { name: /^Close/ }).first().click();
  });

  test("orl-4. the connection drops after the room took a press and before its answer: once it is back the chip is checked by the log, with no warning and no second hit", async () => {
    const before = hpOf(orl.birch);
    const amount = await damage();
    a.wire.deaf = true;
    await free(a, amount, "Birch").click();
    await checked(b, "Birch").waitFor();
    await a.wire.down!.close();
    a.wire.deaf = false;
    await checked(a, "Birch").waitFor();
    await row(a).getByText("Applied to Birch.", { exact: true }).first().waitFor();
    await a.page.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.equal(hpOf(orl.birch), before - amount, "the press went out again");
  });

  test("orl-5. the warrior's damage in the open, applied by the DM's chip and by Pat's entry for Bree: once, and Pat's entry holds its number with the words that say so, and lands it on Apply again", async () => {
    const before = hpOf(orl.bree);
    const amount = await damage("open");
    await tapCell(pat.page, { w: 30, h: 20 }, { x: 7, y: 5 });
    const win = pat.page.getByRole("dialog", { name: "Bree actions" });
    await win.waitFor();
    await (await barControl(win, new RegExp(`^Use ${amount} \\(`))).click();
    pat.wire.hold = /"t":"actor\.hp"/;
    await hpApply(win).click();
    await waitFor("Pat's press on the wire", () => (pat.wire.held.length === 1 ? true : null));
    await free(b, amount, "Bree").click();
    await at(orl.bree, before - amount);
    release(pat.wire);
    await win.getByText("Already applied to Bree. Press Apply again to send it anyway.").first().waitFor();
    assert.deepEqual([await win.getByRole("textbox", { name: "HP change" }).first().inputValue(), hpOf(orl.bree)], [String(amount), before - amount]);
    await shots.take(pat.page, "orl-5-player-refused");
    await pressSettled();
    await hpApply(win).click();
    await at(orl.bree, before - amount * 2);
    await checked(b, "Bree").waitFor();
  });

  test("orl-6. a group save on Ash, Birch and Bree whose damage the other computer put on Birch while its outcome was on the wire: refused whole, Bree's request stays open and the foot names Birch. Apply again lands it, and the same op closes the request", async () => {
    await orlOps.send({ t: "template.create", template: { id: orl.area, sceneId: orl.sceneId, shape: "sphere", size: 10, origin: { x: 8.5, y: 5.5, z: 0 }, yaw: 0, includeOrigin: true, color: "#e5484d", label: "Embers", ownerId: orlSocket.you!.memberId, visibility: "all" } });
    await openSideTab(a.page, "Areas");
    const panel = a.page.getByRole("tabpanel", { name: /^Areas/ });
    await panel.locator("li").filter({ hasText: "Embers" }).getByRole("button", { name: /^Save and damage/ }).click();
    const dc = panel.getByLabel("DC", { exact: true });
    await dc.fill("12");
    await dc.press("Enter");
    const was = (orlSocket.state?.log ?? []).length;
    await panel.getByLabel("Damage", { exact: true }).fill("4d6 fire");
    await pressSettled();
    await panel.locator("[data-foot]").getByRole("button").last().click();
    const line = await waitFor("the save's damage in the log", () => (orlSocket.state?.log ?? []).slice(was).find((l) => l.data?.type === "dice" && l.data.rolls.some((roll) => roll.formula === "4d6")) ?? null);
    const amount = line.data?.type === "dice" ? line.data.rolls[0]!.total : 0;
    await waitFor("Bree's request", () => (Object.keys(orlSocket.state?.rolls ?? {}).length === 1 ? true : null));
    for (const name of ["Ash", "Birch", "Bree", "Goblin Warrior"]) {
      const marks = panel.getByRole("radiogroup", { name: `${name}: fail, pass or skip` });
      if ((await marks.count()) > 0) await marks.getByRole("radio", { name: name === "Goblin Warrior" ? "Skip" : "Fail", exact: true }).click();
    }
    const [ash, birch] = [hpOf(orl.ash), hpOf(orl.birch)];
    a.wire.hold = /"t":"actor\.outcome"/;
    const apply = panel.getByRole("button", { name: /^Apply: / });
    await apply.click();
    await waitFor("the outcome on the wire", () => (a.wire.held.length === 1 ? true : null));
    const press = JSON.parse(a.wire.held[0]!) as { ops?: unknown };
    assert.ok(JSON.stringify(press).includes('"closes":["'), "the outcome does not close the request itself");
    // The same roll from the newest amount that an HP entry offers on the other computer.
    await tapCell(b.page, { w: 30, h: 20 }, { x: 9, y: 5 });
    const win = b.page.getByRole("dialog", { name: "Birch actions" });
    await win.waitFor();
    await (await barControl(win, new RegExp(`^Use ${amount} \\(`))).click();
    await hpApply(win).click();
    await at(orl.birch, birch - amount);
    release(a.wire);
    const words = "Already applied to Birch. Press Apply again to send it anyway, or Skip Birch.";
    await panel.getByRole("alert").filter({ hasText: words }).waitFor();
    assert.deepEqual([hpOf(orl.ash), hpOf(orl.birch), Object.keys(orlSocket.state!.rolls).length], [ash, birch - amount, 1], "a refused outcome changed something");
    await shots.take(a.page, "orl-6-save-refused");
    assert.deepEqual(alignmentLines(await measureAlignment(panel), "a save refused over a hit"), []);
    await pressSettled();
    await apply.click();
    await at(orl.ash, ash - amount);
    await at(orl.birch, birch - amount * 2);
    await waitFor("the request closed", () => (Object.keys(orlSocket.state?.rolls ?? {}).length === 0 ? true : null));
    await panel.getByText(/^Applied to 3\./).first().waitFor();
    // An open window folds the turn card to its row.
    await win.getByRole("button", { name: /^Close/ }).first().click();
    await win.waitFor({ state: "detached" });
  });

  test("orl-7. the entry with its number and its words on a phone and at 320 px, at 100% and 130%, in line and with Apply in reach", async () => {
    const phone = await seat("dm-once-phone", { width: 390, height: 844 });
    await phone.context.addCookies(await a.context.cookies(orlServer.origin));
    const url = `${orlServer.origin}/r/${orl.roomId}`;
    for (const [width, height, scale] of [[390, 844, 1], [390, 844, 1.3], [320, 568, 1], [320, 568, 1.3]] as const) {
      const where = `${width} x ${height} at ${scale * 100}%`;
      const amount = await damage();
      await phone.page.setViewportSize({ width, height });
      await openPage(phone.page, url);
      await phone.page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await openPage(phone.page, url);
      await phone.page.getByRole("status", { name: "Connected" }).first().waitFor();
      await tapCell(phone.page, { w: 30, h: 20 }, { x: 8, y: 5 });
      const win = phone.page.getByRole("dialog", { name: "Ash actions" });
      await win.waitFor();
      await (await barControl(win, new RegExp(`^Use ${amount} \\(`))).click();
      const was = hpOf(orl.ash);
      await free(b, amount, "Ash").click();
      await at(orl.ash, was - amount);
      await pressSettled();
      await hpApply(win).click();
      await win.getByText("Already applied to Ash. Press Apply again to send it anyway.").first().waitFor();
      assert.ok(await wholeInReach(hpApply(win)), `Apply is out of reach at ${where}`);
      await shots.take(phone.page, `orl-7-entry-${width}-${scale * 100}`);
      assert.deepEqual(alignmentLines(await measureAlignment(win), `a refused entry ${where}`), []);
      await win.getByRole("textbox", { name: "HP change" }).first().fill("");
    }
  });

  test("orl-8. no page logged an error", () => {
    for (const { watch } of seats) assert.deepEqual(watch.errors, []);
  });
});
