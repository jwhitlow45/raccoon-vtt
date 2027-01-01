import { pointerText } from "./helpers/pointerText.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { mapCanvasBox, restingCamera, applyHp, barControl, ConsoleWatch, forgetChecks, hpApply, OpSocket, openSceneGroup, pagePoint, pickOption, pickTool, reopenRoom, Shots, showCells, SocketWatch, startServer, tapCell, Touches, waitFor, wholeInReach, type Server } from "./harness.ts";
import { outlinerRow } from "./helpers/outliner.ts";
import { boardLabel, numberScope, ownLabel, previewNumbers } from "../shared/numbering.ts";

/**
 * A DM running a session from a phone, after the whole-app design pass
 * (docs/design/design-v1-visual.md), as the live play review found it
 * (LPD-DMPHONE): the bugs it fixed, each checked where a DM meets it.
 *
 * The docked token action bar's part (docs/design/design-v1-bar-dock.md section 7):
 * on its side the bar and the alerts never meet (LPD-DMPHONE-3), the
 * column stays inside the window and a focused card never scrolls the room
 * (LPD-DMPHONE-4), "Viewing as Pat" covers no card and a toast never moves
 * the column (LPD-DMPHONE-9), and at 130% every bar button takes a tap
 * with a concentration check in sight.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus seven, which it shares
 * with playerphone.e2e.ts, since the runs go one after another. The other
 * environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 7;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-dmphone-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let dmCdp: CDPSession;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = {
  roomId: "",
  roomName: `E2E DM phone ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  sceneId: "",
  /** A creature concentrating on Hex, whose damage brings up a concentration check for the DM. */
  hag: "",
};

/**
 * A creature's name as the DM's board and its bar read it now. The steps
 * make a Scout, a Brute or a Zombie again after deleting the last, and the
 * table never gives a deleted creature's number again, so from the second
 * on they read "Scout 2", "Brute 2" and on.
 */
function boardName(tokenId: string): string {
  const state = dmSocket.state!;
  const t = state.tokens[tokenId]!;
  return boardLabel(previewNumbers(state, numberScope(state, t)), t, "dm");
}

/** A creature's name as a trap's toast reads it for the DM: the log's, with the table's number alone. */
function toastName(tokenId: string): string {
  return ownLabel(null, dmSocket.state!.tokens[tokenId]!);
}

async function hurtHag(): Promise<void> {
  await ops.send({ t: "actor.hp", target: { tokenId: run.hag }, change: { kind: "damage", amount: 1 } });
}

/** A change for Undo to take back while the Hag's check is up. Undoing the damage would take the check with it. */
async function stepHag(): Promise<void> {
  const { x, y } = dmSocket.state!.tokens[run.hag]!;
  await ops.send({ t: "token.move", tokenId: run.hag, x: x === 1 ? 2 : 1, y });
}

/** The few DOM parts the page functions read, typed by hand: the e2e files compile without the DOM library. */
type El = {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  getAttribute(name: string): string | null;
  textContent: string | null;
  querySelectorAll(selector: string): ArrayLike<El>;
  getBoundingClientRect(): { top: number; bottom: number };
};
type Win = {
  document: { activeElement: El | null; querySelector(selector: string): El | null };
};

/** The layout px the band's name always keeps (client/features/encounter/band.ts BAND_NAME_MIN_PX). */
const BAND_NAME_MIN_PX = 36;

type Box = { left: number; right: number };
type BandEl = { tagName: string; textContent: string | null; parentElement: BandEl | null; getAttribute(name: string): string | null; getBoundingClientRect(): Box; closest(selector: string): BandEl | null };

/** The turn band's name, timer and Next disks as the page lays them out, and the window's width. */
function band(page: Page): Promise<{ width: number; name: Box | null; timer: Box | null; next: Box | null; timerText: string }> {
  return page.evaluate(() => {
    const g = globalThis as unknown as { innerWidth: number; document: { querySelector(s: string): { querySelectorAll(s: string): ArrayLike<BandEl> } | null } };
    const all = Array.from(g.document.querySelector("header")?.querySelectorAll("*") ?? []);
    const box = (el: BandEl | null | undefined): Box | null => (el ? { left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right } : null);
    const timer = all.find((el) => el.getAttribute("role") === "timer");
    return {
      width: g.innerWidth,
      name: box(all.find((el) => el.getAttribute("data-rvtt-strip-name") !== null)),
      timer: box(timer),
      // The disks' own "Next", not the word on the DM's Next button at the band's end (QOL audit Q4).
      next: box(all.find((el) => el.tagName === "SPAN" && el.textContent === "Next" && el.closest("button") === null)?.parentElement),
      timerText: timer?.textContent ?? "",
    };
  });
}

function panelsButton(page: Page): Locator {
  return page.locator('nav[aria-label="Tools"] button[title="Panels"]');
}

/** Opens a panel as a sheet from the list of panels. */
async function openPanel(page: Page, name: string): Promise<Locator> {
  await panelsButton(page).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name, exact: true }).click();
  // The outer match is the panel's sheet, should a panel ever draw a section of the same name inside it, as Party's bar once did.
  const sheet = page.locator(`section[aria-label="${name}"]`).first();
  await sheet.waitFor();
  return sheet;
}

/** The sheet's scrolling body: how far it is scrolled, and where it shows on screen. */
function sheetBody(page: Page, name: string): Promise<{ top: number; height: number; scrollHeight: number; viewTop: number; viewBottom: number }> {
  return page.evaluate((name) => {
    const g = globalThis as unknown as Win;
    const body = g.document.querySelector(`section[aria-label="${name}"] [data-pane-body]`);
    if (!body) throw new Error(`The ${name} sheet has no scrolling body`);
    const r = body.getBoundingClientRect();
    return { top: body.scrollTop, height: body.clientHeight, scrollHeight: body.scrollHeight, viewTop: r.top, viewBottom: r.bottom };
  }, name);
}

/** Scrolls a row to the foot of its sheet's body and taps it, as a finger would after scrolling a long list. */
async function scrollAndTap(page: Page, row: Locator): Promise<void> {
  await row.evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "end" }));
  const box = await row.boundingBox();
  assert.ok(box, "the row is not on screen");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** What has focus, and where it lies on screen. */
function focused(page: Page): Promise<{ name: string; top: number; bottom: number }> {
  return page.evaluate(() => {
    const a = (globalThis as unknown as Win).document.activeElement;
    const r = a?.getBoundingClientRect();
    return { name: (a?.getAttribute("aria-label") ?? a?.textContent ?? "").trim(), top: r?.top ?? 0, bottom: r?.bottom ?? 0 };
  });
}

/**
 * A subpage opens at its top, and Back puts the list where it was with
 * the row that opened it in view, on the row's own focus.
 */
async function assertSubpageScroll(page: Page, sheetName: string, row: Locator, back: string, rowName: RegExp): Promise<void> {
  await scrollAndTap(page, row);
  await page.getByRole("button", { name: back }).waitFor();
  const sub = await sheetBody(page, sheetName);
  assert.equal(sub.top, 0, `${sheetName}: the subpage opens scrolled ${sub.top} px down, not at its top`);
  await page.getByRole("button", { name: back }).click();
  await page.locator(`section[aria-label="${sheetName}"]`).getByRole("button", { name: rowName }).first().waitFor();
  const after = await sheetBody(page, sheetName);
  assert.ok(after.top > 0, `${sheetName}: Back left the list at its top, not where it was scrolled`);
  const f = await focused(page);
  assert.match(f.name, rowName, `${sheetName}: focus went back to "${f.name}"`);
  assert.ok(f.top >= after.viewTop - 1 && f.bottom <= after.viewBottom + 1, `${sheetName}: the row that took focus lies at ${Math.round(f.top)}-${Math.round(f.bottom)}, outside the sheet's view ${Math.round(after.viewTop)}-${Math.round(after.viewBottom)}`);
}

type Rect = { left: number; top: number; right: number; bottom: number };

function intersects(a: Rect, b: Rect): boolean {
  return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
}

async function rectOf(locator: Locator): Promise<Rect> {
  const b = await locator.boundingBox();
  assert.ok(b, "nothing on screen to measure");
  return { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
}

/** What shows of an element: its box cut by every box around it that clips, as a stack of toasts that scrolls cuts a toast. */
function shownRect(locator: Locator): Promise<Rect> {
  return locator.evaluate((el) => {
    type Node = { parentElement: Node | null; getBoundingClientRect(): Rect };
    const g = globalThis as unknown as { getComputedStyle(n: Node): { overflowX: string; overflowY: string } };
    const own = (el as unknown as Node).getBoundingClientRect();
    let out: Rect = { left: own.left, top: own.top, right: own.right, bottom: own.bottom };
    for (let n = (el as unknown as Node).parentElement; n; n = n.parentElement) {
      const cs = g.getComputedStyle(n);
      if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
      const c = n.getBoundingClientRect();
      out = { left: Math.max(out.left, c.left), top: Math.max(out.top, c.top), right: Math.min(out.right, c.right), bottom: Math.min(out.bottom, c.bottom) };
    }
    return out;
  });
}

/** The token bar's frame, whichever token or group it is for. */
function barFrame(page: Page): Locator {
  return page.locator('[role="dialog"][data-bar-mode]');
}

/** Sets the window, the safe areas and the interface size, then loads the room again. */
async function setUp(view: { width: number; height: number; scale: number; top?: number; side?: number; bottom?: number; keepChecks?: true }): Promise<void> {
  await dmCdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: view.top ?? 0, bottom: view.bottom ?? 0, left: view.side ?? 0, right: view.side ?? 0 } });
  await dm.setViewportSize({ width: view.width, height: view.height });
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
  // A reload keeps the concentration checks the tab still showed, which each test but kc-1 starts without.
  if (view.keepChecks) await dm.reload();
  else {
    await forgetChecks(dm);
    await reopenRoom(dm);
  }
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

/**
 * The fight alerts column's cards as drawn, each clipped to the part its
 * column leaves in view, and the column's own box. The rolls' cards sit
 * in a wrapper with no box of its own, so its children count instead.
 */
function column(page: Page, within = "body"): Promise<{ cards: Rect[]; box: Rect | null; width: number; height: number }> {
  return page.evaluate((root) => {
    type Node = { tagName: string; parentElement: Node | null; getBoundingClientRect(): Rect & { width: number }; querySelectorAll(s: string): ArrayLike<Node> };
    const g = globalThis as unknown as { innerWidth: number; innerHeight: number; document: { querySelector(s: string): Node | null } };
    const cards: Rect[] = [];
    let box: Rect | null = null;
    for (const el of Array.from(g.document.querySelector(root)?.querySelectorAll('[data-alert]:not([data-alert="rolls"]), [data-alert="rolls"] > *') ?? [])) {
      let col: Node = el;
      while (col.parentElement && col.parentElement.tagName !== "HEADER") col = col.parentElement;
      const r = el.getBoundingClientRect();
      const c = col.getBoundingClientRect();
      box = { left: c.left, top: c.top, right: c.right, bottom: c.bottom };
      const top = Math.max(r.top, c.top);
      const bottom = Math.min(r.bottom, c.bottom);
      if (r.width > 0 && bottom - top > 0.5) cards.push({ left: r.left, top, right: r.right, bottom });
    }
    return { cards, box, width: g.innerWidth, height: g.innerHeight };
  }, within);
}

/** What takes a tap at a point: "bar" when the token bar does, else the tag. */
function hit(page: Page, p: { x: number; y: number }): Promise<string | null> {
  return page.evaluate(([x, y]) => {
    type Node = { tagName: string; closest(s: string): Node | null };
    const el = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): Node | null } }).document.elementFromPoint(x, y);
    return el ? (el.closest('[role="dialog"][data-bar-mode]') ? "bar" : el.tagName) : null;
  }, [p.x, p.y] as const);
}

describe("raccoon-vtt: a DM runs the session from a phone", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
    dmCdp = await dmContext.newCDPSession(dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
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

  test("1. the DM makes a room on a phone, with a journal of many pages", async () => {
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
    run.sceneId = dmSocket.state!.meta.playerSceneId!;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    const text = Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1} of the citadel's long history.`).join("\n\n");
    for (let i = 1; i <= 16; i++) {
      const blockId = randomUUID().replace(/-/g, "").slice(0, 12);
      await ops.send({ t: "journal.create", page: { id: uuidv7(), title: `Lore page ${String(i).padStart(2, "0")}`, access: "all", blocks: [{ id: blockId, text }] } });
    }
    await waitFor("the pages in the DM's view", () => Object.keys(dmSocket.state?.journal ?? {}).length >= 16 || null);
  });

  test("2. a stat block opened from far down the monster list starts at its top, and Back returns to the list where it was (LPD-DMPHONE-1)", async () => {
    const sheet = await openPanel(dm, "Monsters");
    const row = sheet.getByRole("button", { name: /^Goblin Boss/ }).first();
    await assertSubpageScroll(dm, "Monsters", row, "Back to Monsters", /^Goblin Boss/);
    await shots.take(dm, "dmphone-monsters-back");
    await sheet.getByRole("button", { name: "Close Monsters" }).click();
  });

  test("3. a journal page opened from down the list starts at its top, and Back returns to the list where it was (LPD-DMPHONE-1)", async () => {
    const sheet = await openPanel(dm, "Journal");
    const row = sheet.getByRole("button", { name: /^Lore page 16/ }).first();
    await assertSubpageScroll(dm, "Journal", row, "Back to Journal", /^Lore page 16/);
    await sheet.getByRole("button", { name: "Close Journal" }).click();
  });

  test("4. pages added from another device above the row that opened a page move it down, and Back still brings it into view", async () => {
    const sheet = await openPanel(dm, "Journal");
    await scrollAndTap(dm, sheet.getByRole("button", { name: /^Lore page 16/ }).first());
    await dm.getByRole("button", { name: "Back to Journal" }).waitFor();
    // Sorted by title, these land above every Lore page, far more than the sheet shows.
    for (let i = 1; i <= 12; i++) {
      const blockId = randomUUID().replace(/-/g, "").slice(0, 12);
      await ops.send({ t: "journal.create", page: { id: uuidv7(), title: `Added page ${String(i).padStart(2, "0")}`, access: "all", blocks: [{ id: blockId, text: "Written at the table." }] } });
    }
    await waitFor("the added pages in the DM's view", () => Object.keys(dmSocket.state?.journal ?? {}).length >= 28 || null);
    await dm.getByRole("button", { name: "Back to Journal" }).click();
    await sheet.getByRole("button", { name: /^Lore page 16/ }).first().waitFor();
    const view = await sheetBody(dm, "Journal");
    const f = await focused(dm);
    assert.match(f.name, /^Lore page 16/, `focus went back to "${f.name}"`);
    assert.ok(f.top >= view.viewTop - 1 && f.bottom <= view.viewBottom + 1, `the row that took focus lies at ${Math.round(f.top)}-${Math.round(f.bottom)}, outside the sheet's view ${Math.round(view.viewTop)}-${Math.round(view.viewBottom)}`);
    await shots.take(dm, "dmphone-journal-back-moved");
    await sheet.getByRole("button", { name: "Close Journal" }).click();
  });

  test("5. closing roll cards puts focus on the next card, then on the map, never on the page (LPD-DMPHONE-7)", async () => {
    // A character a player plays, which a request may ask. Pat joins with another device's cookies.
    const pat = await browser.newContext();
    let patId = "";
    try {
      const headers = { Origin: server.origin, "content-type": "application/json" };
      const joined = await pat.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
      assert.ok(joined.ok(), `joining answered ${joined.status()}`);
      const { ticket } = (await joined.json()) as { ticket: string };
      const done = await pat.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
      assert.ok(done.ok(), `completing the join answered ${done.status()}`);
      patId = ((await done.json()) as { member: { id: string } }).member.id;
    } finally {
      await pat.close();
    }
    const characterId = uuidv7();
    const actor = { hp: { cur: 20, max: 20, temp: 0 }, life: "alive", ac: 14, speeds: { walk: 30 }, initBonus: 0, passivePerception: 12, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    await ops.send({ t: "character.create", character: { id: characterId, name: "Thorn", size: "medium", ownerIds: [patId], actor } });

    // Three requests, oldest first: a Str save, a Dex save the DM marks passed, and a Wis save.
    const ids = { str: uuidv7(), dex: uuidv7(), wis: uuidv7() };
    for (const [ability, id] of Object.entries(ids)) {
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability }] }, dcShown: true, resultShown: true, targets: [{ characterId }] } });
      // Each asked at a time of its own, so the newest is certain.
      await dm.waitForTimeout(20);
    }
    await ops.send({ t: "roll.answer", rollId: ids.dex, target: { characterId }, result: "pass", tag: uuidv7() });
    const card = (test: string) => dm.getByRole("group", { name: `Roll request: ${test}` });
    await card("WIS save").waitFor();

    // The newest card came in above the others, and each close below moves the cards, so every press here waits for them to stand still.
    await pressSettled();
    // Close all answered stands above the cards, so focus goes to the first card left.
    await dm.getByRole("button", { name: "Close all answered (1)" }).tap();
    await card("DEX save").waitFor({ state: "detached" });
    await waitFor("the WIS save card focused", async () => (await focused(dm)).name.startsWith("WIS save"));

    // A card's Close: focus goes to the card after it.
    await pressSettled();
    await dm.getByRole("button", { name: "Close the WIS save request" }).tap();
    await waitFor("the STR save card focused", async () => (await focused(dm)).name.startsWith("STR save"));
    await shots.take(dm, "dmphone-next-card-focused");

    // The last card's Close: nothing in the column is left, so the map takes focus.
    await pressSettled();
    await dm.getByRole("button", { name: "Close the STR save request" }).tap();
    await card("STR save").waitFor({ state: "detached" });
    await waitFor("the map focused", async () => (await focused(dm)).name === "Map");
  });

  test("6. with the turn's time up, the band keeps a few letters of the name and its Next disks on screen, giving the disks up first (LPD-DMPHONE-2)", async () => {
    const entries = [];
    for (let i = 1; i <= 5; i++) {
      const id = uuidv7();
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: `Goblin ${i}`, x: 4 + i, y: 6, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
      entries.push({ id: uuidv7(), tokenId: id, value: 20 - i });
    }
    await ops.send({ t: "room.update", settings: { turnTimerSec: 4 } });
    await ops.send({ t: "encounter.start", entries });
    await ops.send({ t: "encounter.next" });
    const nextShown: Record<string, boolean> = {};
    for (const view of [
      { width: 390, height: 844, scale: 1 },
      { width: 390, height: 844, scale: 1.3 },
      { width: 320, height: 568, scale: 1 },
      { width: 320, height: 568, scale: 1.3 },
    ]) {
      const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await dm.setViewportSize({ width: view.width, height: view.height });
      await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
      await reopenRoom(dm);
      await dm.getByRole("status", { name: "Connected" }).first().waitFor();
      await waitFor(`time up in the band, ${label}`, async () => /Time's up\s*\+/.test((await band(dm)).timerText) || null, 15_000);
      const b = await band(dm);
      assert.ok(b.name && b.timer, `${label}: the band is missing a part: ${JSON.stringify(b)}`);
      assert.ok(b.name.right - b.name.left >= BAND_NAME_MIN_PX * view.scale - 0.5, `${label}: the name keeps too little: ${JSON.stringify(b)}`);
      assert.ok(b.name.right <= b.timer.left + 0.5, `${label}: the name runs over the timer: ${JSON.stringify(b)}`);
      assert.ok(b.timer.right <= b.width + 0.5, `${label}: the timer runs off the screen: ${JSON.stringify(b)}`);
      if (b.next) assert.ok(b.next.left >= b.timer.right && b.next.right <= b.width + 0.5, `${label}: the Next disks run off the screen: ${JSON.stringify(b)}`);
      nextShown[label] = b.next !== null;
      if (view.width === 320 && view.scale === 1.3) await shots.take(dm, "dmphone-band-time-up-320-130");
    }
    assert.equal(nextShown["390 x 844 at 100%"], true, "a phone at 100% keeps its Next disks with the time up");
    assert.equal(nextShown["320 x 568 at 130%"], false, "the disks give way before the name");
    await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } });
    await ops.send({ t: "encounter.end" });
    await dm.evaluate(() => localStorage.removeItem("rvtt.uiScale"));
    await dm.setViewportSize({ width: 390, height: 844 });
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("7. the docked bar and the alerts column share the right of the map: they never meet on its side, the column stays in the window, and every bar button takes a tap at 130% (LPD-DMPHONE-3, LPD-DMPHONE-4)", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const caster = uuidv7();
    await ops.send({ t: "token.create", token: { id: caster, sceneId: run.sceneId, kind: "monster", name: "Hag", x: 1, y: 17, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: { ...goblin(), hp: { cur: 40, max: 40, temp: 0 } } } } });
    await ops.send({ t: "actor.effect.add", target: { tokenId: caster }, effect: { id: uuidv7(), key: "concentrating", spell: "Hex" } });
    run.hag = caster;
    for (const view of [
      { width: 844, height: 390, scale: 1 },
      { width: 844, height: 390, scale: 1.3, side: 47, bottom: 21 },
      { width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 },
      { width: 320, height: 480, scale: 1.3, top: 44, bottom: 34 },
      { width: 390, height: 844, scale: 1 },
    ]) {
      const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await setUp(view);
      // A check comes up as the damage arrives, so a page loaded again has none until the Hag takes more.
      await hurtHag();
      await dm.locator('[data-alert="concentration"]').first().waitFor({ state: "attached" });
      // On the smallest screens the check's card covers the whole map, so the outliner picks the Hag, as a DM would there.
      const p = await pagePoint(dm, bounds, { x: 1.5, y: 17.5 });
      if ((await hit(dm, p)) === "CANVAS") {
        await dm.touchscreen.tap(p.x, p.y);
      } else {
        const outliner = await openPanel(dm, "Outliner");
        await outliner.getByLabel("Search the scene").fill("Hag");
        await outlinerRow(outliner, /^Hag/).tap();
      }
      const bar = dm.getByRole("dialog", { name: "Hag actions" });
      await bar.waitFor();
      await dm.waitForTimeout(250);
      const r = await rectOf(bar);
      const col = await column(dm);
      if (view.width > view.height) for (const c of col.cards) assert.ok(!intersects(c, r), `${label}: a card meets the bar: ${JSON.stringify({ c, r })}`);
      if (view.width === 390) {
        // Upright with a check at the column's head, the strip keeps off the Hag, low on the screen: it opens at the map's foot and moves the map once to clear her (BB-6, docs/design/design-v1-bar-compact.md 3.6).
        const a = await pagePoint(dm, bounds, { x: 1, y: 17 });
        const b = await pagePoint(dm, bounds, { x: 2, y: 18 });
        const hag = { left: a.x, top: a.y, right: b.x, bottom: b.y };
        assert.ok(!intersects(hag, r), `${label}: the bar covers the Hag: ${JSON.stringify({ hag, r })}`);
      }
      // The check, or the summary row that stands for it, is in sight with the bar open.
      const check = dm.locator('[data-alert="concentration"]').first();
      const row = dm.getByRole("button", { name: /^Concentration save/ });
      assert.ok((await check.isVisible()) || (await row.isVisible()), `${label}: neither the check nor the summary row shows`);
      // The column's box never reaches past the window (LPD-DMPHONE-4).
      if (col.box) assert.ok(col.box.right <= col.width + 0.5 && col.box.left >= -0.5, `${label}: the column runs past the window: ${JSON.stringify(col.box)}`);
      if (view.scale === 1.3) {
        const missed: string[] = [];
        const buttons = bar.locator("button");
        for (let i = 0; i < (await buttons.count()); i++) {
          const b = buttons.nth(i);
          if (!(await b.isVisible())) continue;
          await b.scrollIntoViewIfNeeded();
          const br = await rectOf(b);
          if ((await hit(dm, { x: (br.left + br.right) / 2, y: (br.top + br.bottom) / 2 })) !== "bar") missed.push((await b.textContent()) ?? "?");
        }
        assert.deepEqual(missed, [], `${label}: bar buttons that take no tap`);
      }
      await shots.take(dm, `dmphone-bar-and-column-${view.width}x${view.height}-${Math.round(view.scale * 100)}`);
      await bar.getByRole("button", { name: "Close", exact: true }).tap();
      await bar.waitFor({ state: "detached" });
    }

    // The column's last card taking focus never scrolls the room frame.
    await setUp({ width: 844, height: 390, scale: 1 });
    await hurtHag();
    await dm.locator('[data-alert="concentration"]').first().waitFor();
    const scrolled = await dm.evaluate(() => {
      type Node = { tagName: string; parentElement: Node | null; scrollLeft: number; scrollTop: number; focus(): void; querySelectorAll(s: string): ArrayLike<Node> };
      const g = globalThis as unknown as { document: { querySelectorAll(s: string): ArrayLike<Node> }; getComputedStyle(el: Node): { position: string } };
      const focusables = Array.from(g.document.querySelectorAll("[data-alert] button, [data-alert][tabindex]"));
      const last = focusables[focusables.length - 1];
      if (!last) return null;
      last.focus();
      let frame: Node | null = last;
      while (frame && g.getComputedStyle(frame).position !== "fixed") frame = frame.parentElement;
      return frame ? { left: frame.scrollLeft, top: frame.scrollTop } : null;
    });
    assert.deepEqual(scrolled, { left: 0, top: 0 }, "a focused card scrolled the room");
    await dmCdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: 0, left: 0, right: 0 } });
  });

  test("8. Viewing as Pat covers no card, and a toast does not move the column (LPD-DMPHONE-9)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    await hurtHag();
    const check = dm.locator('[data-alert="concentration"]').first();
    await check.waitFor();
    const before = await rectOf(check);
    await stepHag();
    // Undo and Redo each say what they took back, in a toast.
    await dm.getByRole("button", { name: "Undo", exact: true }).tap();
    await dm.locator("[data-toast]").first().waitFor();
    await dm.waitForTimeout(150);
    const during = await rectOf(check);
    assert.ok(Math.abs(during.top - before.top) < 0.5, `a toast moved the column: ${JSON.stringify({ before, during })}`);
    await dm.getByRole("button", { name: "Redo", exact: true }).tap();

    const thorn = Object.values(dmSocket.state!.characters).find((c) => c.name === "Thorn");
    assert.ok(thorn, "Thorn is not in the room");
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: thorn.id }] } });
    // Preview starts folded.
    await openGroup(await openPanel(dm, "DM"), "Preview");
    await dm.getByRole("button", { name: "View as Pat", exact: true }).tap();
    const preview = dm.getByRole("dialog", { name: "Viewing as Pat" });
    await preview.waitFor();
    await dm.waitForTimeout(300);
    const notice = await rectOf(preview.getByRole("status").filter({ hasText: "Viewing as Pat." }));
    for (const c of (await column(dm, 'dialog[aria-label="Viewing as Pat"]')).cards) assert.ok(!intersects(c, notice), `"Viewing as Pat" covers a card: ${JSON.stringify({ c, notice })}`);
    await shots.take(dm, "dmphone-viewing-as-pat");
    await preview.getByRole("button", { name: "Exit", exact: true }).tap();
    await preview.waitFor({ state: "detached" });
    await ops.send({ t: "roll.close", rollIds: [id] });
  });

  test("fu20b-1. at 390 x 844 a toast that shows while a check's card is up starts 8 px under the card, never over it (fu16 item 8)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    await hurtHag();
    const check = dm.locator('[data-alert="concentration"]').first();
    await check.waitFor();
    await dm.waitForTimeout(200);
    const card = await rectOf(check);
    await stepHag();
    // Undo says what it took back in a toast.
    await dm.getByRole("button", { name: "Undo", exact: true }).tap();
    const toast = dm.locator("[data-toast]").filter({ hasText: /^(Undid|Nothing to undo|Could not undo)/ }).first();
    await toast.waitFor();
    const t = await rectOf(toast);
    assert.ok(!intersects(t, card), `the toast covers the check: ${JSON.stringify({ t, card })}`);
    assert.ok(Math.abs(t.top - (card.bottom + 8)) < 1.5, `the toast starts at ${t.top}, not 8 px under the card's foot at ${card.bottom}`);
    assert.ok(Math.abs((await rectOf(check)).top - card.top) < 0.5, "the toast moved the column");
    await shots.take(dm, "dmphone-fu20b-toast-under-card");
    await dm.getByRole("button", { name: "Redo", exact: true }).tap();
  });

  test("9. the column stays below a lasting notice as the turn band comes and goes, which moves the notice (LPD-DMPHONE-9)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    // Framing a starting view from a phone shows the "Starting view" bar under the top bar, a notice that lasts. A phone starts the Size and view group folded.
    const scenes = await openPanel(dm, "Scenes");
    await (await openSceneGroup(scenes, "Size and view")).getByRole("button", { name: "Save current view" }).tap();
    const framing = dm.getByRole("group", { name: "Starting view" });
    await framing.waitFor();
    await hurtHag();
    const check = dm.locator('[data-alert="concentration"]').first();
    await check.waitFor();
    const clear = async (label: string) => {
      await dm.waitForTimeout(300);
      const notice = await rectOf(framing);
      const card = await rectOf(check);
      assert.ok(card.top >= notice.bottom + 8 - 1, `${label}: the check runs under the notice: ${JSON.stringify({ notice, card })}`);
    };
    await clear("before the band");
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.hag, value: 12 }] });
    await dm.getByRole("button", { name: /^Initiative, round/ }).first().waitFor();
    await clear("with the band");
    await shots.take(dm, "dmphone-notice-band-column");
    await ops.send({ t: "encounter.end" });
    await dm.getByRole("button", { name: /^Initiative, round/ }).first().waitFor({ state: "detached" });
    await clear("after the band");
    await framing.getByRole("button", { name: "Cancel" }).tap();
  });

  test("10. at 480 x 320 at 130% under the Starting view notice, the summary row standing for the checks is never under the notice nor over a button, and its tap opens the alerts over the screen, where Passed answers a check and Close goes back to the row", async () => {
    const label = "480 x 320 at 130% under the Starting view notice";
    await setUp({ width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 });
    const scenes = await openPanel(dm, "Scenes");
    await (await openSceneGroup(scenes, "Size and view")).getByRole("button", { name: "Save current view" }).tap();
    const framing = dm.getByRole("group", { name: "Starting view" });
    await framing.waitFor();
    // Two checks, so the alerts stay open once one is answered.
    await hurtHag();
    await hurtHag();
    await dm.locator('[data-alert="concentration"]').nth(1).waitFor({ state: "attached" });
    await dm.waitForTimeout(400);
    // The notice leaves the column no room for the check, and paints over the column, so the row must find a spot of its own.
    const row = dm.getByRole("button", { name: /^Concentration save/ });
    await shots.take(dm, "dmphone-row-under-notice-480x320");
    assert.ok(await wholeInReach(row), `${label}: the summary row is hidden or cut off`);
    const r = await rectOf(row);
    assert.ok(!intersects(r, await rectOf(framing)), `${label}: the row meets the notice`);
    for (const name of ["Cancel", "Save view"]) {
      assert.ok(await wholeInReach(framing.getByRole("button", { name, exact: true })), `${label}: the notice's ${name} takes no tap`);
    }
    // The top bar's Redo and Fit already overlap by a hair at this size, so the row is checked against each button's box rather than by hit tests.
    const bars = dm.locator("header button:visible:not([data-rvtt-backdrop])");
    for (let i = 0; i < (await bars.count()); i++) {
      const b = bars.nth(i);
      const name = (await b.getAttribute("aria-label")) ?? (await b.textContent()) ?? "?";
      if (name.startsWith("Concentration save")) continue;
      assert.ok(!intersects(r, await rectOf(b)), `${label}: the row covers ${name} in the top bar`);
    }
    // The notice leaves the column no room for a whole check either, so the row's tap opens the alerts over the screen.
    await row.tap();
    const check = dm.locator('[data-alert="concentration"]').first();
    await check.waitFor();
    await dm.waitForTimeout(300);
    await shots.take(dm, "dmphone-alerts-over-notice-480x320");
    for (const name of ["Passed", "Failed"]) {
      assert.ok(await wholeInReach(check.getByRole("button", { name, exact: true })), `${label}: ${name} is cut off or takes no tap after the row's tap`);
    }
    const alerts = dm.getByRole("dialog", { name: "Alerts" });
    assert.equal(await alerts.count(), 1, `${label}: the alerts did not open over the screen`);
    // Every sheet and dialog's header, in its one-row form: the title a heading, Close its 44 px icon, whole in reach (docs/design/design-v1-look-pass-2.md D7).
    const head = alerts.locator("header").first();
    assert.equal(await head.getByRole("heading", { name: "Alerts", exact: true }).count(), 1, `${label}: the alerts' header is not SheetHeader`);
    const close = head.getByRole("button", { name: "Close", exact: true });
    assert.ok(await wholeInReach(close), `${label}: the alerts' Close is out of reach`);
    const closeBox = await close.boundingBox();
    assert.ok(closeBox && Math.abs(closeBox.height - 44 * 1.3) < 1.5, `${label}: the alerts' Close is not the 44 px icon: ${JSON.stringify(closeBox)}`);
    await check.getByRole("button", { name: "Passed", exact: true }).tap();
    await waitFor(`one check left, ${label}`, async () => ((await alerts.locator('[data-alert="concentration"]').count()) === 1 ? true : null));
    // Modal: the page behind takes no focus, and Tab and Shift+Tab wrap inside.
    const inAlerts = () =>
      dm.evaluate(() => {
        const a = (globalThis as unknown as { document: { activeElement: { closest(s: string): unknown } | null } }).document.activeElement;
        return a?.closest('[aria-modal="true"]') != null;
      });
    await alerts.getByRole("button", { name: "Close", exact: true }).focus();
    for (const key of ["Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Tab", "Tab", "Tab", "Tab", "Tab"]) {
      await dm.keyboard.press(key);
      assert.equal(await inAlerts(), true, `${label}: ${key} took focus out of the alerts`);
    }
    const fit = dm.getByRole("button", { name: "Fit the map to the screen" });
    assert.equal(await fit.evaluate((el) => el.closest("[inert]") !== null), true, `${label}: Fit behind the alerts is not inert`);
    await alerts.getByRole("button", { name: "Close", exact: true }).tap();
    await alerts.waitFor({ state: "detached" });
    await waitFor(`focus back on the row, ${label}`, async () => ((await focused(dm)).name.startsWith("Concentration save") ? true : null));
    // The last check answered over the screen takes the alerts and the row with it: focus goes to the map, not to the page.
    await row.tap();
    await alerts.waitFor();
    // This check moved up as the one above it was answered.
    await pressSettled();
    await alerts.locator('[data-alert="concentration"]').first().getByRole("button", { name: "Passed", exact: true }).tap();
    await alerts.waitFor({ state: "detached" });
    await waitFor(`focus on the map once nothing waits, ${label}`, async () => ((await focused(dm)).name === "Map" ? true : null));
    await framing.getByRole("button", { name: "Cancel" }).tap();
  });

  test("11. at 480 x 320 at 130% with the Ruler, the summary row's tap shows the check whole, Passed and Failed taking a tap", async () => {
    const label = "480 x 320 at 130% with the Ruler";
    await setUp({ width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 });
    await dm.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Ruler" }).tap();
    await dm.getByRole("toolbar", { name: "Ruler options" }).waitFor();
    await hurtHag();
    await dm.locator('[data-alert="concentration"]').first().waitFor({ state: "attached" });
    await dm.waitForTimeout(400);
    const row = dm.getByRole("button", { name: /^Concentration save/ });
    assert.ok(await wholeInReach(row), `${label}: the summary row is hidden or cut off`);
    await row.tap();
    const check = dm.locator('[data-alert="concentration"]').first();
    await check.waitFor();
    await dm.waitForTimeout(300);
    await shots.take(dm, "dmphone-check-asked-480x320");
    for (const name of ["Passed", "Failed"]) {
      assert.ok(await wholeInReach(check.getByRole("button", { name, exact: true })), `${label}: ${name} is cut off or takes no tap after the row's tap`);
    }
    await check.getByRole("button", { name: "Passed", exact: true }).tap();
  });

  test("kc-1. a reload keeps the concentration checks still open, and none that was answered", async () => {
    const checks = dm.locator('[data-alert="concentration"]');
    const waiting = async (count: number, what: string) => waitFor(`${count} open, ${what}`, async () => ((await checks.count()) === count ? true : null));
    await setUp({ width: 390, height: 844, scale: 1 });
    await waiting(0, "every check so far answered");
    await hurtHag();
    await hurtHag();
    await waiting(2, "as the damage lands");
    // Each write the page makes from its first moment on, since one with nothing open would lose the checks to a second reload.
    await dm.addInitScript(() => {
      const { setItem } = Storage.prototype;
      const kept: string[] = ((globalThis as unknown as { keptChecks: string[] }).keptChecks = []);
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("rvtt.checks.")) kept.push(value);
        setItem.call(this, key, value);
      };
    });
    await setUp({ width: 390, height: 844, scale: 1, keepChecks: true });
    await waiting(2, "after a reload");
    const writes = await dm.evaluate(() => (globalThis as unknown as { keptChecks: string[] }).keptChecks.map((raw) => (JSON.parse(raw) as { open: string[] }).open.length));
    assert.ok(writes.length > 0 && writes.every((open) => open === 2), `checks kept by each write after the reload: ${writes}`);
    const row = dm.getByRole("button", { name: /^Concentration save/ });
    if (!(await checks.first().isVisible())) await row.tap();
    await checks.first().getByRole("button", { name: "Passed", exact: true }).tap();
    await waiting(1, "one answered");
    await setUp({ width: 390, height: 844, scale: 1, keepChecks: true });
    await waiting(1, "after another reload");
    await shots.take(dm, "dmphone-check-after-reload-390x844");
    if (!(await checks.first().isVisible())) await row.tap();
    await checks.first().getByRole("button", { name: "Passed", exact: true }).tap();
    await waiting(0, "both answered");
    await setUp({ width: 390, height: 844, scale: 1, keepChecks: true });
    // Hurt once more, so the page has read the whole Log by the time that one check shows.
    await hurtHag();
    await waiting(1, "the new one alone");
    if (!(await checks.first().isVisible())) await row.tap();
    await checks.first().getByRole("button", { name: "Passed", exact: true }).tap();
  });

  test("fd-13d. at 844 x 390 in a fight, with a check waiting and four traps going off, no alert and no toast stands over what the Trap pane or a journal page asks for on the map, as none does over a reading", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const middle = Math.floor(bounds.h / 2);
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    const made: { traps: string[]; walkers: string[] } = { traps: [], walkers: [] };
    const trapAt = async (name: string, x: number): Promise<string> => {
      const id = uuidv7();
      made.traps.push(id);
      await ops.send({ t: "trap.create", trap: { id, sceneId: run.sceneId, name, zone: { cells: [{ x, y: middle, w: 1, h: 1 }] }, rig } });
      return id;
    };
    const goesOff = async (name: string, x: number) => {
      const trapId = await trapAt(name, x);
      const walker = uuidv7();
      made.walkers.push(walker);
      await ops.send({ t: "token.create", token: { id: walker, sceneId: run.sceneId, kind: "monster", name: "Scout", x, y: middle - 3, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
      await ops.send({ t: "token.move", tokenId: walker, x, y: middle });
      await waitFor(`${name} gone off`, () => ((dmSocket.state?.traps[trapId]?.rig?.due?.length ?? 0) > 0 ? true : null));
    };
    const clear = async () => {
      for (const trapId of made.traps.splice(0)) await ops.send({ t: "trap.delete", trapId });
      for (const tokenId of made.walkers.splice(0)) await ops.send({ t: "token.delete", tokenId });
    };
    const staysInSight = async (tool: "Trap" | "Pin", words: RegExp) => {
      const line = dm.getByRole("toolbar", { name: `${tool} options` }).locator('[data-options-line="shown"]');
      await line.filter({ hasText: words }).waitFor();
      await hurtHag();
      // Enough toasts to fill the map's height. Each scout walks onto its trap, since the DM's own Set it off toasts nothing.
      for (const [i, name] of ["Needle Plate", "Tripwire", "Snare", "Swinging blade"].entries()) await goesOff(name, 8 + i * 4);
      await dm.locator("[data-toast]").filter({ hasText: "Swinging blade went off" }).first().waitFor();
      await dm.waitForTimeout(400);
      await shots.take(dm, `dmphone-fd-13d-${tool.toLowerCase()}`);
      const asked = await rectOf(line);
      const drawn = dm.locator('[data-toast]:visible, [data-alert]:visible, button:visible:text-matches("to answer")');
      const shown = await Promise.all(Array.from({ length: await drawn.count() }, async (_, i) => ({ words: (await drawn.nth(i).textContent()) ?? "", ...(await shownRect(drawn.nth(i))) })));
      assert.deepEqual(shown.filter((s) => intersects(s, asked)), [], `${tool}: these stand over its request at ${JSON.stringify(asked)}`);
      const lowest = Math.max(...shown.map((s) => s.bottom));
      assert.ok(lowest > asked.top - 44, `${tool}: the lowest toast ends at ${lowest}, with room to spare over the request at ${asked.top}, so this step shows nothing`);
    };
    try {
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.hag, value: 12 }] });
      // A name that takes the request past the middle of the map.
      const cage = "Falling cage of the drowned citadel";
      const cageId = await trapAt(cage, 3);
      await waitFor("the trap in the DM's view", () => (dmSocket.state?.traps[cageId] ? true : null));
      await setUp({ width: 844, height: 390, scale: 1 });
      await dm.getByRole("button", { name: /^Initiative, round/ }).first().waitFor();
      await pickTool(dm, "Trap");
      const pane = dm.getByRole("dialog", { name: "Edit trap" });
      const p = await pagePoint(dm, bounds, { x: 3.5, y: middle + 0.5 });
      assert.equal(await hit(dm, p), "CANVAS", "the trap is under something");
      await dm.touchscreen.tap(p.x, p.y);
      await pane.getByText(cage, { exact: true }).first().waitFor();
      const add = pane.getByRole("button", { name: "Add squares", exact: true });
      if (!(await add.isVisible())) await pane.getByRole("button", { name: /^Trigger/ }).first().tap();
      await add.tap();
      await staysInSight("Trap", /to add to Falling cage of the drowned citadel, or tap one square\.$/);
      await clear();

      // Loaded again, the page holds none of those toasts and checks.
      await setUp({ width: 844, height: 390, scale: 1 });
      const journal = await openPanel(dm, "Journal");
      await journal.getByRole("button", { name: /^Lore page 01/ }).first().tap();
      await dm.getByRole("button", { name: "Pin to the map" }).tap();
      await staysInSight("Pin", /^Tap the map to place the pin for Lore page 01\.$/);
    } finally {
      await ops.send({ t: "encounter.end" });
      await clear();
      await setUp({ width: 390, height: 844, scale: 1 });
    }
  });

  test("12. at 320 x 420 at 130% with the Ruler, a check opened in the column moves over the screen when a turn band arrives and leaves the column too short for it", async () => {
    // A height where the check fits whole from the column's place down to the toolbar without the band, and not with it.
    const label = "320 x 420 at 130% with the Ruler";
    await setUp({ width: 320, height: 420, scale: 1.3, top: 44, bottom: 34 });
    await dm.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Ruler" }).tap();
    await dm.getByRole("toolbar", { name: "Ruler options" }).waitFor();
    await hurtHag();
    await dm.locator('[data-alert="concentration"]').first().waitFor({ state: "attached" });
    await dm.waitForTimeout(400);
    await dm.getByRole("button", { name: /^Concentration save/ }).tap();
    const check = dm.locator('[data-alert="concentration"]').first();
    await check.waitFor();
    await dm.waitForTimeout(300);
    assert.equal(await dm.getByRole("dialog", { name: "Alerts" }).count(), 0, `${label}: the check did not open in the column, so the band has nothing to change`);
    assert.ok(await wholeInReach(check.getByRole("button", { name: "Passed", exact: true })), `${label}: Passed is cut off in the column`);
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.hag, value: 12 }] });
    await dm.getByRole("button", { name: /^Initiative, round/ }).first().waitFor();
    await dm.waitForTimeout(400);
    await shots.take(dm, "dmphone-check-band-arrives-320x420");
    assert.equal(await dm.getByRole("dialog", { name: "Alerts" }).count(), 1, `${label}: the check stayed in a column too short for it`);
    for (const name of ["Passed", "Failed"]) {
      assert.ok(await wholeInReach(check.getByRole("button", { name, exact: true })), `${label}: ${name} is cut off once the band arrives`);
    }
    await check.getByRole("button", { name: "Passed", exact: true }).tap();
    await ops.send({ t: "encounter.end" });
  });

  test("13. a check for a creature with no stat block: Roll d20 is the main button at the end of their row, and its tap opens a bonus field beside Adv and Dis that the roll then takes", async () => {
    // At 320 px and 130% the row keeps "d20" alone, so the three still share a line (client/features/encounter/CardRoll.tsx SHORT_UNDER).
    for (const view of [
      { width: 320, height: 480, scale: 1.3, words: "d20" },
      { width: 390, height: 844, scale: 1, words: "Roll d20" },
    ]) {
      const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await setUp(view);
      await hurtHag();
      const check = dm.locator('[data-alert="concentration"]').first();
      await check.waitFor();
      const roll = check.getByRole("button", { name: "Roll d20", exact: true });
      assert.equal((await roll.innerText()).trim(), view.words, `${label}: Roll d20's words`);
      assert.equal(await roll.getAttribute("aria-expanded"), "false", `${label}: Roll d20 does not say it opens a field`);
      const passed = await rectOf(check.getByRole("button", { name: "Passed", exact: true }));
      const main = await rectOf(roll);
      assert.ok(Math.abs(main.top - passed.top) < 1 && main.left > passed.right, `${label}: Roll d20 does not end the row of Passed and Failed`);
      assert.equal(await check.getByRole("textbox").count(), 0, `${label}: the bonus field shows before Roll d20's tap`);
      await shots.take(dm, `dmphone-check-roll-d20-${view.width}`);
      if (view.width === 320) {
        await check.getByRole("button", { name: "Passed", exact: true }).tap();
        await check.waitFor({ state: "detached" });
        continue;
      }
      await roll.tap();
      const bonus = check.getByRole("textbox", { name: "Bonus for Hag", exact: true });
      await bonus.waitFor();
      assert.equal(await bonus.evaluate((el) => el === (el.ownerDocument as unknown as { activeElement: unknown }).activeElement), true, `${label}: the bonus field did not take focus`);
      await check.getByRole("radio", { name: "Adv, Advantage", exact: true }).waitFor();
      const before = (dmSocket.state?.log ?? []).length;
      await bonus.fill("3");
      await shots.take(dm, "dmphone-check-bonus-typed");
      // The button that opened the field now rolls, which it does half a second after.
      await pressSettled();
      await check.getByRole("button", { name: "Roll d20+3", exact: true }).tap();
      const rolled = await waitFor(`${label}: the hag's roll`, () => {
        for (const e of (dmSocket.state?.log ?? []).slice(before)) {
          const data = e.data as { type?: string; rolls?: { faces: number[]; total: number }[] } | undefined;
          const r = data?.type === "dice" ? data.rolls?.[0] : undefined;
          if (r) return r;
        }
        return null;
      });
      assert.deepEqual([rolled.faces.length, rolled.total - rolled.faces[0]!], [1, 3], `${label}: the roll did not take the bonus typed: ${JSON.stringify(rolled)}`);
      // The card goes as its roll decides it, leaving the notice that says how.
      await dm.getByText(`Hag rolled ${rolled.total}:`).first().waitFor();
    }
  });

  test("lp8fix-a. on a tablet, on a phone held sideways, and in the Token panel at half height on a small phone at 130%, Delete asks with a red button that stands clear of the spot its opener was tapped, so a second tap there deletes nothing", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: Math.floor(bounds.w / 2), y: Math.floor(bounds.h / 2) };
    for (const view of [
      { width: 820, height: 1180, scale: 1 },
      { width: 844, height: 390, scale: 1, side: 47, bottom: 21 },
      { width: 320, height: 568, scale: 1.3 },
    ]) {
      const label = `${view.width} x ${view.height}`;
      const id = uuidv7();
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Zombie", x: cell.x, y: cell.y, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
      await waitFor(`${label}: the zombie in the DM's view`, () => dmSocket.state?.tokens[id] ?? null);
      await setUp(view);
      const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      assert.equal(await hit(dm, p), "CANVAS", `${label}: the zombie is under something`);
      await dm.touchscreen.tap(p.x, p.y);
      const bar = dm.getByRole("dialog", { name: `${boardName(id)} actions` });
      await bar.waitFor();
      const inPanel = view.scale > 1;
      if (inPanel) await (await barControl(bar, "Details")).click();
      const home = inPanel ? dm.getByRole("tabpanel", { name: "Token", exact: true }).or(dm.getByRole("region", { name: "Token", exact: true })) : bar;
      const opener = inPanel ? home.locator("[data-away-row]").getByRole("button", { name: "Delete…", exact: true }) : await barControl(bar, "Delete…");
      // At the panel's foot, where the question has the least room under it.
      if (inPanel) await opener.evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "end" }));
      else await opener.scrollIntoViewIfNeeded();
      // The panel or the open part came up under the last tap, and takes none for a moment.
      await dm.waitForTimeout(700);
      const was = await rectOf(opener);
      const spot = { x: (was.left + was.right) / 2, y: (was.top + was.bottom) / 2 };
      await dm.touchscreen.tap(spot.x, spot.y);
      const sure = home.getByRole("group", { name: /^Delete Zombie/ }).getByRole("button", { name: "Delete", exact: true });
      await sure.waitFor();
      await shots.take(dm, `dmphone-delete-asks-${view.width}x${view.height}`);
      const red = await rectOf(sure);
      // As far off as two buttons stand apart, not only out of the finger's middle. A scroll place rounds by up to a pixel.
      const clear = red.bottom <= was.top - 7 || red.top >= was.bottom || red.right <= was.left || red.left >= was.right;
      assert.ok(clear, `${label}: the red button is not clear of where its opener was tapped: ${JSON.stringify({ was, red })}`);
      const seen = await shownRect(sure);
      assert.ok(seen.bottom - seen.top >= red.bottom - red.top - 1, `${label}: the red button is out of view: ${JSON.stringify({ red, seen })}`);
      await dm.touchscreen.tap(spot.x, spot.y);
      await dm.waitForTimeout(800);
      assert.ok(dmSocket.state?.tokens[id], `${label}: the second tap at the opener's spot deleted`);
      if (!(await sure.isVisible())) await opener.click();
      await dm.waitForTimeout(700);
      await sure.tap();
      await waitFor(`${label}: the zombie deleted by the red button`, () => (dmSocket.state && !dmSocket.state.tokens[id] ? true : null));
    }
    await dmCdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: 0, left: 0, right: 0 } });
  });

  test("lp116-3. at 320 x 568 at 130%, Back takes the question of Delete back and leaves the token's card, and its Token panel, open, and the next Back closes them", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: Math.floor(bounds.w / 2), y: Math.floor(bounds.h / 2) };
    const id = uuidv7();
    await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Zombie", x: cell.x, y: cell.y, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await waitFor("the zombie in the DM's view", () => dmSocket.state?.tokens[id] ?? null);
    await setUp({ width: 320, height: 568, scale: 1.3 });
    const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
    await dm.touchscreen.tap(p.x, p.y);
    const bar = dm.getByRole("dialog", { name: `${boardName(id)} actions` });
    await bar.waitFor();
    const panel = dm.getByRole("tabpanel", { name: "Token", exact: true }).or(dm.getByRole("region", { name: "Token", exact: true }));
    const room = dm.url();
    for (const [what, home, opener] of [
      ["the card", bar, () => barControl(bar, "Delete…")],
      ["the panel", panel, async () => panel.locator("[data-away-row]").getByRole("button", { name: "Delete…", exact: true })],
    ] as const) {
      if (what === "the panel") await (await barControl(bar, "Details")).click();
      const ask = await opener();
      await ask.scrollIntoViewIfNeeded();
      // What came up under the last tap takes none for a moment.
      await dm.waitForTimeout(700);
      await ask.tap();
      const question = home.getByRole("group", { name: /^Delete Zombie/ });
      await question.waitFor();
      await dm.goBack();
      await question.waitFor({ state: "detached" });
      await shots.take(dm, `dmphone-back-answers-${what.replace("the ", "")}`);
      await dm.waitForTimeout(300);
      assert.ok(await home.isVisible(), `${what} stays open once Back has answered its question`);
      assert.ok(await ask.isVisible(), `${what} is where it was`);
    }
    await dm.goBack();
    await panel.waitFor({ state: "hidden" });
    if (await bar.isVisible()) {
      await dm.goBack();
      await bar.waitFor({ state: "detached" });
    }
    assert.equal(dm.url(), room, "and the room stays");
    assert.ok(dmSocket.state?.tokens[id], "Back deleted nothing");
    await ops.send({ t: "token.delete", tokenId: id });
  });

  test("fu20b-r1-5. at 390 x 844 a trap that goes off while its pane is open docks the alerts' summary row on the pane's top edge, clear of the top bars and of the pane's header and Close: its tap closes the pane and shows the trap's card, and the pane's Close brings the cards back too (fu20b Q2)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    // Left of the middle, clear of the alerts column down the right.
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    await showCells(dm, bounds, [cell]);
    const trapId = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Dart Plate", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await waitFor("the trap in the DM's view", () => dmSocket.state?.traps[trapId] ?? null);
    await pickTool(dm, "Trap");
    const pane = dm.getByRole("dialog", { name: "Edit trap" });
    const openPane = async (label: string) => {
      const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      assert.equal(await hit(dm, p), "CANVAS", `${label}: the trap is under something`);
      await dm.touchscreen.tap(p.x, p.y);
      await pane.waitFor();
      await pane.getByText("Dart Plate", { exact: true }).first().waitFor();
    };
    await openPane("first");
    await ops.send({ t: "trap.spring", trapId, tokenIds: [run.hag] });
    const cards = dm.getByRole("group", { name: "Dart Plate went off" });
    const dock = dm.locator("[data-rvtt-pane-dock]");
    const row = dock.getByRole("button", { name: /went off.*Close the pane to answer\.$/ });
    const close = pane.getByRole("button", { name: "Close", exact: true });
    const onEdge = async (label: string) => {
      await row.waitFor();
      // The row follows the pane's height once it is measured, and the pane makes room for it.
      await dm.waitForTimeout(300);
      const r = await rectOf(dock);
      const s = await rectOf(pane);
      const bars = await rectOf(dm.locator("header").filter({ has: dm.locator("h1") }));
      assert.ok(Math.abs(r.bottom - s.top) <= 1.5, `${label}: the row (foot ${r.bottom}) is not on the pane's edge (${s.top})`);
      assert.ok(r.top >= bars.bottom - 0.5, `${label}: the row (top ${r.top}) runs under the top bars (foot ${bars.bottom})`);
      assert.ok(await wholeInReach(row), `${label}: something covers the row`);
      assert.ok(await wholeInReach(close), `${label}: the pane's Close is out of reach`);
      assert.equal(await cards.first().isVisible(), false, `${label}: a card draws over the pane`);
    };
    await onEdge("as the trap goes off");
    await shots.take(dm, "dmphone-fu20b-r1-pane-dock");
    // Its tap closes the pane, and the trap's card shows with focus in it, as the dock's row does under a panel sheet.
    await row.tap();
    await pane.waitFor({ state: "detached" });
    await cards.first().waitFor();
    await waitFor("focus in the trap's card", () =>
      dm.evaluate(() => {
        type Node = { closest(s: string): Node | null };
        const a = (globalThis as unknown as { document: { activeElement: Node | null } }).document.activeElement;
        return a?.closest('[data-alert="rolls"]') != null || null;
      }),
    );
    assert.equal(await dock.count(), 0, "the row stayed with the pane gone");
    await shots.take(dm, "dmphone-fu20b-r1-pane-dock-tapped");
    // The pane's own Close brings the cards back too.
    await openPane("again");
    await onEdge("with the trap still waiting");
    await close.tap();
    await pane.waitFor({ state: "detached" });
    await cards.first().waitFor();
    assert.equal(await dock.count(), 0, "the row stayed after Close");
    for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
    await ops.send({ t: "trap.delete", trapId });
    await waitFor("the trap gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] ? true : null));
    await pickTool(dm, "Select");
  });

  test("fu20b-r2-3. at 667 x 375 at 130%, where the row and the pane's least height do not both fit under the top bar, a trap that goes off while its pane is open docks no row there: the pane stays clear of the top bar with its Close in reach, and the alerts come back as it closes (FU20B-ASTRA-4)", async () => {
    await setUp({ width: 667, height: 375, scale: 1.3 });
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    await showCells(dm, bounds, [cell]);
    const trapId = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Loose Stone", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await waitFor("the trap in the DM's view", () => dmSocket.state?.traps[trapId] ?? null);
    try {
      await pickTool(dm, "Trap");
      const pane = dm.getByRole("dialog", { name: "Edit trap" });
      const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      assert.equal(await hit(dm, p), "CANVAS", "the trap is under something");
      await dm.touchscreen.tap(p.x, p.y);
      await pane.getByText("Loose Stone", { exact: true }).first().waitFor();
      await ops.send({ t: "trap.spring", trapId, tokenIds: [run.hag] });
      await waitFor("the springing waiting", () => ((dmSocket.state?.traps[trapId]?.rig?.due?.length ?? 0) >= 1 ? true : null));
      await dm.waitForTimeout(500);
      assert.equal(await dm.locator("[data-rvtt-pane-dock]").count(), 0, "a row docked on the pane with no room for it");
      const bars = await rectOf(dm.locator("header").filter({ has: dm.locator("h1") }));
      const s = await rectOf(pane);
      assert.ok(s.top >= bars.bottom - 0.5, `the pane (top ${s.top}) runs under the top bar (foot ${bars.bottom})`);
      const close = pane.getByRole("button", { name: "Close", exact: true });
      assert.ok(await wholeInReach(close), "the pane's Close is out of reach");
      await shots.take(dm, "dmphone-fu20b-r2-pane-no-room");
      await close.tap();
      await pane.waitFor({ state: "detached" });
      // The column's own row or its card, whichever the room leaves.
      await dm.getByRole("button", { name: /Loose Stone went off/ }).or(dm.getByRole("group", { name: "Loose Stone went off" })).first().waitFor();
      await shots.take(dm, "dmphone-fu20b-r2-pane-no-room-closed");
    } finally {
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.delete", trapId });
      await waitFor("the trap gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] ? true : null));
      await pickTool(dm, "Select");
      await setUp({ width: 390, height: 844, scale: 1 });
    }
  });

  test("fu21b-1. at 390 x 844 a trap that goes off while its pane is open toasts 8 px under the pane's header, so the header, its Close and the alerts row on the pane's edge stay in reach (LP15-FU-8)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    await showCells(dm, bounds, [cell]);
    const trapId = uuidv7();
    const walker = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Needle Plate", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await ops.send({ t: "token.create", token: { id: walker, sceneId: run.sceneId, kind: "monster", name: "Scout", x: cell.x, y: cell.y - 3, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await waitFor("the trap and the scout in the DM's view", () => (dmSocket.state?.traps[trapId] && dmSocket.state.tokens[walker] ? true : null));
    try {
      await pickTool(dm, "Trap");
      const pane = dm.getByRole("dialog", { name: "Edit trap" });
      const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      assert.equal(await hit(dm, p), "CANVAS", "the trap is under something");
      await dm.touchscreen.tap(p.x, p.y);
      await pane.getByText("Needle Plate", { exact: true }).first().waitFor();
      // The pane settles at its measured height before the trap goes off.
      await dm.waitForTimeout(300);
      // Not the DM's own Set it off, which toasts nothing: the scout walks onto the plate.
      await ops.send({ t: "token.move", tokenId: walker, x: cell.x, y: cell.y });
      const toast = dm.locator("[data-toast]").filter({ hasText: `Needle Plate went off: ${toastName(walker)}.` }).first();
      await toast.waitFor();
      const t = await rectOf(toast);
      const head = await rectOf(pane.locator("[data-sheet-grab]").first());
      const bars = await rectOf(dm.locator("header").filter({ has: dm.locator("h1") }));
      assert.ok(head.top >= bars.bottom - 0.5, `the pane's header (top ${head.top}) runs under the top bars (foot ${bars.bottom})`);
      assert.ok(Math.abs(t.top - (head.bottom + 8)) < 1.5, `the toast starts at ${t.top}, not 8 px under the pane's header at ${head.bottom}`);
      assert.ok(!intersects(t, head), `the toast covers the pane's header: ${JSON.stringify({ t, head })}`);
      assert.ok(await wholeInReach(pane.getByRole("button", { name: "Close", exact: true })), "the pane's Close is out of reach");
      const row = dm.locator("[data-rvtt-pane-dock]").getByRole("button");
      if ((await row.count()) > 0) assert.ok(await wholeInReach(row.first()), "the alerts row on the pane's edge is out of reach");
      // The toast's own Save and damage takes a tap too.
      assert.ok(await wholeInReach(toast.getByRole("button", { name: "Save and damage", exact: true })), "the toast's Save and damage is out of reach");
      await shots.take(dm, "dmphone-fu21b-pane-toast");
    } finally {
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.delete", trapId });
      await ops.send({ t: "token.delete", tokenId: walker });
      await waitFor("the trap and the scout gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] && !dmSocket.state.tokens[walker] ? true : null));
      await pickTool(dm, "Select");
    }
  });

  test("fu21b-2. at 480 x 320 at 130%, where the bars leave a trap's pane less than its least height, the pane stands over the top bar with its header, Close and a toast in reach (FU20B-PANE-480)", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    const made = { trapId: "", walker: "" };
    const clear = async () => {
      const { trapId, walker } = made;
      if (trapId) {
        for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
        await ops.send({ t: "trap.delete", trapId });
      }
      if (walker && dmSocket.state?.tokens[walker]) await ops.send({ t: "token.delete", tokenId: walker });
      await waitFor("the trap and the scout gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] && !dmSocket.state.tokens[walker] ? true : null));
      made.trapId = "";
      made.walker = "";
    };
    try {
      for (const view of [
        { width: 480, height: 320, scale: 1.3 },
        { width: 480, height: 320, scale: 1.3, side: 47, bottom: 21 },
      ]) {
        const label = `480 x 320 at 130%${view.side ? " with 47 px at the sides and 21 at the foot" : ""}`;
        made.trapId = uuidv7();
        made.walker = uuidv7();
        const { trapId, walker } = made;
        await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Tripwire", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
        await ops.send({ t: "token.create", token: { id: walker, sceneId: run.sceneId, kind: "monster", name: "Scout", x: cell.x, y: cell.y - 3, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
        await waitFor("the trap and the scout in the DM's view", () => (dmSocket.state?.traps[trapId] && dmSocket.state.tokens[walker] ? true : null));
        await setUp(view);
        await showCells(dm, bounds, [cell]);
        await pickTool(dm, "Trap");
        const pane = dm.getByRole("dialog", { name: "Edit trap" });
        const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
        await dm.touchscreen.tap(p.x, p.y);
        await pane.getByText("Tripwire", { exact: true }).first().waitFor();
        await dm.waitForTimeout(300);
        const bars = await rectOf(dm.locator("header").filter({ has: dm.locator("h1") }));
        const s = await rectOf(pane);
        const head = pane.locator("[data-sheet-grab]").first();
        const h = await rectOf(head);
        assert.ok(s.top < bars.bottom, `${label}: the pane (top ${s.top}) fits under the top bar (foot ${bars.bottom}), so this step shows nothing`);
        assert.ok(h.top >= -0.5, `${label}: the pane's header (top ${h.top}) runs off the screen`);
        assert.ok(s.bottom - s.top >= 120 * 1.3 - 1, `${label}: the pane is ${s.bottom - s.top} px, under its least height`);
        const close = pane.getByRole("button", { name: "Close", exact: true });
        assert.ok(await wholeInReach(close), `${label}: the pane's Close is out of reach`);
        assert.ok(await wholeInReach(head.locator("strong").first()), `${label}: the pane's title is covered`);
        // A toast still shows over the pane, under its header.
        await ops.send({ t: "token.move", tokenId: walker, x: cell.x, y: cell.y });
        const toast = dm.locator("[data-toast]").filter({ hasText: `Tripwire went off: ${toastName(walker)}.` }).first();
        await toast.waitFor();
        await dm.waitForTimeout(200);
        assert.ok(await wholeInReach(toast.getByRole("button", { name: "Save and damage", exact: true })), `${label}: the toast's Save and damage is covered`);
        // What shows of it: a stack too tall for its room scrolls there, its newest in view (review LP16-PT-2).
        assert.ok(!intersects(await shownRect(toast), await rectOf(head)), `${label}: the toast covers the pane's header`);
        assert.ok(await wholeInReach(close), `${label}: the toast took the pane's Close out of reach`);
        await shots.take(dm, `dmphone-fu21b-pane-480${view.side ? "-insets" : ""}`);
        await close.tap();
        await pane.waitFor({ state: "detached" });
        await pickTool(dm, "Select");
        await clear();
      }
    } finally {
      await clear();
      await setUp({ width: 390, height: 844, scale: 1 });
    }
  });

  test("fu22b-1. at 390 x 844 a whisper at the top of the notices moves under a trap pane's header as the pane opens, the same toast, never drawn anew (review FU21B-OP-7)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    await showCells(dm, bounds, [cell]);
    const trapId = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Needle Plate", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await waitFor("the trap in the DM's view", () => dmSocket.state?.traps[trapId] ?? null);
    try {
      await pickTool(dm, "Trap");
      await whisperFromPat("Behind you!");
      const toast = dm.locator("[data-toast]").filter({ hasText: "Behind you!" }).first();
      await toast.waitFor();
      // Marked on the element itself: a toast drawn anew is a new element, without the mark.
      const inLayer = () => toast.evaluate((el) => (el as unknown as { closest(s: string): unknown }).closest("[data-rvtt-toast-layer]") !== null);
      await toast.evaluate((el) => Object.assign(el, { fu22bMark: true }));
      assert.equal(await inLayer(), false, "the whisper did not start at the top of the notices, so this step shows nothing");
      // Said once by the toasts' one status region, and the toast itself is no live region, so moving it can say nothing (review FU22B-OP-3).
      const region = dm.locator("[data-rvtt-toast-status]");
      const said = () => region.evaluate((el) => (el.textContent ?? "").split("Behind you!").length - 1);
      await waitFor("the whisper said", async () => ((await said()) === 1 ? true : null));
      await region.locator("span").evaluate((el) => Object.assign(el, { fu22bSaid: true }));
      assert.equal(await toast.evaluate((el) => (el as unknown as { closest(s: string): unknown }).closest('[role="status"], [role="alert"], [aria-live]:not([aria-live="off"])') === null), true, "the toast is a live region of its own");
      const pane = dm.getByRole("dialog", { name: "Edit trap" });
      const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      await dm.touchscreen.tap(p.x, p.y);
      await pane.getByText("Needle Plate", { exact: true }).first().waitFor();
      const head = pane.locator("[data-sheet-grab]").first();
      await waitFor("the whisper 8 px under the pane's header", async () => {
        const t = await rectOf(toast);
        const h = await rectOf(head);
        return Math.abs(t.top - (h.bottom + 8)) < 1.5 ? true : null;
      }, 3_000);
      assert.equal(await inLayer(), true, "the whisper is not in the toasts' layer");
      assert.equal(await toast.evaluate((el) => (el as unknown as { fu22bMark?: boolean }).fu22bMark === true), true, "the whisper was drawn anew as it moved");
      assert.equal(await said(), 1, "the whisper was said again as it moved");
      assert.equal(await region.locator("span").evaluate((el) => (el as unknown as { fu22bSaid?: boolean }).fu22bSaid === true), true, "the status region spoke again as the whisper moved");
      assert.ok(!intersects(await rectOf(toast), await rectOf(head)), "the whisper covers the pane's header");
      assert.ok(await wholeInReach(pane.getByRole("button", { name: "Close", exact: true })), "the pane's Close is out of reach");
      await shots.take(dm, "dmphone-fu22b-whisper-under-pane");
      await pane.getByRole("button", { name: "Close", exact: true }).tap();
      await pane.waitFor({ state: "detached" });
    } finally {
      await ops.send({ t: "trap.delete", trapId });
      await waitFor("the trap gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] ? true : null));
      await pickTool(dm, "Select");
    }
  });

  test("fu22b-2. at 480 x 320 at 130% with a label's pane open, a whisper and then a trap's toast run past the room above the tool's options: the whisper goes, and the trap's Save and damage stays on screen and takes a tap (review LP16-PT-2)", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    const spot = { x: 6, y: Math.floor(bounds.h / 2) };
    const labelId = uuidv7();
    const trapId = uuidv7();
    const walker = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "build.label", sceneId: run.sceneId, labelId, label: { x: spot.x + 0.5, y: spot.y + 0.5, text: "Gate", size: 1 } });
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Tripwire", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await ops.send({ t: "token.create", token: { id: walker, sceneId: run.sceneId, kind: "monster", name: "Scout", x: cell.x, y: cell.y - 3, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await waitFor("the trap and the scout in the DM's view", () => (dmSocket.state?.traps[trapId] && dmSocket.state.tokens[walker] ? true : null));
    try {
      await setUp({ width: 480, height: 320, scale: 1.3 });
      await showCells(dm, bounds, [spot]);
      await pickTool(dm, "Map builder");
      await pickOption(dm, "Map builder", "Builder mode", "Label");
      const pane = dm.getByRole("dialog", { name: "Edit label" });
      const p = await pagePoint(dm, bounds, { x: spot.x + 0.5, y: spot.y + 0.5 });
      await dm.touchscreen.tap(p.x, p.y);
      await pane.waitFor();
      await dm.waitForTimeout(300);
      await whisperFromPat("Behind you!");
      const whisper = dm.locator("[data-toast]").filter({ hasText: "Behind you!" });
      await whisper.first().waitFor();
      await ops.send({ t: "token.move", tokenId: walker, x: cell.x, y: cell.y });
      const toast = dm.locator("[data-toast]").filter({ hasText: `Tripwire went off: ${toastName(walker)}.` }).first();
      await toast.waitFor();
      await dm.waitForTimeout(200);
      const save = toast.getByRole("button", { name: "Save and damage", exact: true });
      const b = await rectOf(save);
      const screen = await dm.evaluate(() => (globalThis as unknown as { innerHeight: number }).innerHeight);
      assert.ok(b.top >= 0 && b.bottom <= screen + 0.5, `the trap's Save and damage runs off the screen: ${JSON.stringify(b)} on a ${screen} px screen`);
      assert.ok(await wholeInReach(save), "the trap's Save and damage is covered");
      assert.equal(await whisper.count(), 0, "the whisper, logged and with no button, stayed while the trap's toast ran past its room");
      // The stack keeps above the tool's controls, scrolling where it runs past them, so Label and its field stay in reach too. Their hint line may be covered.
      const controls = await dm
        .getByRole("toolbar", { name: "Map builder options" })
        .evaluate((el) => Math.min(...Array.from((el as unknown as { querySelectorAll(s: string): ArrayLike<{ getBoundingClientRect(): { top: number; height: number } }> }).querySelectorAll("[data-options-row] button, [data-options-row] input")).map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.top)));
      const shown = await shownRect(toast);
      assert.ok(shown.bottom <= controls + 0.5, `the toast runs down to ${shown.bottom}, over the tool's controls at ${controls}`);
      await shots.take(dm, "dmphone-fu22b-trap-toast-480");
      // The room shrinks with no scroll of the stack's own: following its newest, it stays at its foot, Save and damage whole (review FU22B-ASTRA-02).
      await dm.setViewportSize({ width: 480, height: 306 });
      // The toast moves with the room, and Save and damage is pressed below.
      await pressSettled();
      assert.ok(await wholeInReach(save), "with the room shrunk, the trap's Save and damage is cut");
      await save.tap();
      await toast.waitFor({ state: "detached" });
    } finally {
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.delete", trapId });
      await ops.send({ t: "token.delete", tokenId: walker });
      await ops.send({ t: "build.label", sceneId: run.sceneId, labelId, label: null });
      await waitFor("the trap and the scout gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] && !dmSocket.state.tokens[walker] ? true : null));
      await setUp({ width: 390, height: 844, scale: 1 });
      await pickTool(dm, "Select");
    }
  });

  test("fu22b-3. at 390 x 844 under a trap pane, a whisper, then the trap's toast: with the trap's Save and damage focused, the whisper's going moves nothing, and Enter on it still works (review FU22B-ASTRA-01)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    await showCells(dm, bounds, [cell]);
    const trapId = uuidv7();
    const walker = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Snare", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await ops.send({ t: "token.create", token: { id: walker, sceneId: run.sceneId, kind: "monster", name: "Scout", x: cell.x, y: cell.y - 3, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await waitFor("the trap and the scout in the DM's view", () => (dmSocket.state?.traps[trapId] && dmSocket.state.tokens[walker] ? true : null));
    try {
      await pickTool(dm, "Trap");
      const pane = dm.getByRole("dialog", { name: "Edit trap" });
      const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      await dm.touchscreen.tap(p.x, p.y);
      await pane.getByText("Snare", { exact: true }).first().waitFor();
      await dm.waitForTimeout(300);
      await whisperFromPat("Over here!");
      const whisper = dm.locator("[data-toast]").filter({ hasText: "Over here!" });
      await whisper.waitFor();
      // Both toasts have a button, so both stay 12 s. The trap's comes 5 s later, so it is still there well after the whisper goes.
      await dm.waitForTimeout(5_000);
      await ops.send({ t: "token.move", tokenId: walker, x: cell.x, y: cell.y });
      const toast = dm.locator("[data-toast]").filter({ hasText: `Snare went off: ${toastName(walker)}.` }).first();
      await toast.waitFor();
      const save = toast.getByRole("button", { name: "Save and damage", exact: true });
      await save.focus();
      const focused = () => save.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement);
      assert.equal(await focused(), true, "Save and damage did not take focus, so this step shows nothing");
      // The whisper's 12 s run out before the trap's.
      await whisper.waitFor({ state: "detached", timeout: 10_000 });
      await dm.waitForTimeout(200);
      assert.equal(await focused(), true, "Save and damage lost its focus as the whisper above it went");
      await dm.keyboard.press("Enter");
      await toast.waitFor({ state: "detached" });
      await shots.take(dm, "dmphone-fu22b-focus-kept");
    } finally {
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.delete", trapId });
      await ops.send({ t: "token.delete", tokenId: walker });
      await waitFor("the trap and the scout gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] && !dmSocket.state.tokens[walker] ? true : null));
      await setUp({ width: 390, height: 844, scale: 1 });
      await pickTool(dm, "Select");
    }
  });

  test("lp18-to. at 390 x 844 a whisper after a trap's toast, which came with its card at the notices' top, stands under that toast, not over its Save and damage, and a toast under a trap pane's header stays on screen as the phone turns sideways (reviews LP18-TO-3 and LP18-TO-4)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    await showCells(dm, bounds, [cell]);
    const trapId = uuidv7();
    const walker = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Tripstone", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await ops.send({ t: "token.create", token: { id: walker, sceneId: run.sceneId, kind: "monster", name: "Scout", x: cell.x, y: cell.y - 3, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await waitFor("the trap and the scout in the DM's view", () => (dmSocket.state?.traps[trapId] && dmSocket.state.tokens[walker] ? true : null));
    const springs = async () => {
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.update", trapId, patch: { state: "armed" } });
      await ops.send({ t: "token.update", tokenId: walker, patch: { x: cell.x, y: cell.y - 3 } });
      await ops.send({ t: "token.move", tokenId: walker, x: cell.x, y: cell.y });
    };
    try {
      // The trap's toast and its card come together. With no moment to wait for the card's measure, the toast stays at the notices' top, over the card, as a card measured late leaves it (review LP18-TO-5 places it under the card otherwise).
      await dm.evaluate(() => ((globalThis as unknown as { rvttToastCardMs?: number }).rvttToastCardMs = 0));
      await springs();
      const toast = dm.locator("[data-toast]").filter({ hasText: `Tripstone went off: ${toastName(walker)}.` }).first();
      await toast.waitFor();
      await dm.waitForTimeout(400);
      await whisperFromPat("Behind you!");
      const whisper = dm.locator("[data-toast]").filter({ hasText: "Behind you!" }).first();
      await whisper.waitFor();
      await dm.waitForTimeout(300);
      const save = toast.getByRole("button", { name: "Save and damage", exact: true });
      assert.ok(!intersects(await rectOf(whisper), await rectOf(toast)), `the whisper ${JSON.stringify(await rectOf(whisper))} covers the trap's toast ${JSON.stringify(await rectOf(toast))}`);
      assert.ok(await wholeInReach(save), "the trap's Save and damage is out of reach under the whisper");
      await shots.take(dm, "dmphone-lp18-whisper-under-trap-toast");
      await toast.locator("button").first().click();
      // The whisper moved up as the toast above it went.
      await pressSettled();
      await whisper.click();
      await toast.waitFor({ state: "detached" });
      await dm.evaluate(() => delete (globalThis as unknown as { rvttToastCardMs?: number }).rvttToastCardMs);

      // Under the trap's pane, open as a sheet, the trap goes off again. Then the phone turns sideways, where the pane is a card.
      await pickTool(dm, "Trap");
      const pane = dm.getByRole("dialog", { name: "Edit trap" });
      const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      await dm.touchscreen.tap(p.x, p.y);
      await pane.getByText("Tripstone", { exact: true }).first().waitFor();
      await dm.waitForTimeout(300);
      await springs();
      await toast.waitFor();
      // FU39-ASTRA-01: settling the card leaves the sole toast, so turning the
      // pane sideways moves it to notices, and turning back empties notices.
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await dm.waitForTimeout(300);
      assert.equal(await dm.locator("[data-toast]").count(), 1, "FU39-ASTRA-01: the moving toast must be alone");
      const inLayer = () => toast.evaluate((el) => (el as unknown as { closest(selector: string): unknown }).closest("[data-rvtt-toast-layer]") !== null);
      assert.equal(await inLayer(), true, "FU39-ASTRA-01: the upright pane must start the toast in the layer");
      await toast.evaluate((el) => (el as unknown as { setAttribute(name: string, value: string): void }).setAttribute("data-e2e-kept", "sole-toast"));
      await save.focus();
      assert.equal(await save.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), true);
      await dm.setViewportSize({ width: 844, height: 390 });
      await dm.waitForTimeout(800);
      const sideways = await rectOf(toast);
      assert.ok(sideways.top >= 0 && sideways.bottom <= 390, `turned sideways, the trap's toast stands at ${sideways.top} to ${sideways.bottom}, off the screen`);
      assert.ok(await wholeInReach(save), "turned sideways, the trap's Save and damage is out of reach");
      assert.equal(await inLayer(), false, "FU39-ASTRA-01: turning sideways must empty the source layer");
      assert.equal(await save.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), true, "FU39-ASTRA-01: layer to notices blurred Save and damage");
      assert.equal(await toast.getAttribute("data-e2e-kept"), "sole-toast", "FU39-ASTRA-01: the toast remounted");
      await shots.take(dm, "dmphone-lp18-pane-toast-turned");
      await dm.setViewportSize({ width: 390, height: 844 });
      await dm.waitForTimeout(800);
      assert.equal(await dm.locator("[data-toast]").count(), 1);
      assert.equal(await inLayer(), true, "FU39-ASTRA-01: turning upright must empty the source notices");
      assert.equal(await save.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), true, "FU39-ASTRA-01: notices to layer blurred Save and damage");
      assert.equal(await toast.getAttribute("data-e2e-kept"), "sole-toast", "FU39-ASTRA-01: the toast remounted on return");
      assert.ok(await wholeInReach(save), "FU39-ASTRA-01: the returned action is out of reach");
      await shots.take(dm, "dmphone-fu39-sole-toast-returned");
    } finally {
      await dm.setViewportSize({ width: 390, height: 844 });
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.delete", trapId });
      await ops.send({ t: "token.delete", tokenId: walker });
      await waitFor("the trap and the scout gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] && !dmSocket.state.tokens[walker] ? true : null));
      await setUp({ width: 390, height: 844, scale: 1 });
      await pickTool(dm, "Select");
    }
  });

  test("fu23b-to5. at 390 x 844 a trap's toast that comes with its card, with no card in the column before, stands under that card once the column measures it with a whisper already showing, 8 px apart, never over the card's buttons (review LP18-TO-5, D-261223-120)", async () => {
    await setUp({ width: 390, height: 844, scale: 1 });
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: 3, y: Math.floor(bounds.h / 2) };
    await showCells(dm, bounds, [cell]);
    const trapId = uuidv7();
    const walker = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Stepstone", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await ops.send({ t: "token.create", token: { id: walker, sceneId: run.sceneId, kind: "monster", name: "Scout", x: cell.x, y: cell.y - 3, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await waitFor("the trap and the scout in the DM's view", () => (dmSocket.state?.traps[trapId] && dmSocket.state.tokens[walker] ? true : null));
    try {
      assert.equal((await column(dm)).cards.length, 0, "the column shows no card before the trap goes off");
      // A whisper long past new, with no button: the card that comes takes it under it too, so the card opens at the column's own top.
      await dm.evaluate(() => ((globalThis as unknown as { rvttToastCardMs?: number }).rvttToastCardMs = 0));
      await whisperFromPat("Wait here.");
      const kept = dm.locator("[data-toast]").filter({ hasText: "Wait here." }).first();
      await kept.waitFor();
      const keptBefore = await rectOf(kept);
      await dm.evaluate(() => delete (globalThis as unknown as { rvttToastCardMs?: number }).rvttToastCardMs);
      await ops.send({ t: "token.move", tokenId: walker, x: cell.x, y: cell.y });
      const toast = dm.locator("[data-toast]").filter({ hasText: `Stepstone went off: ${toastName(walker)}.` }).first();
      const card = dm.getByRole("group", { name: "Stepstone went off" }).first();
      await toast.waitFor();
      await card.waitFor();
      // Read as both show and again once nothing is moving, so a toast that slid under the card late, or moved again after, is caught.
      let first: { kept: number; toast: number } | null = null;
      for (const when of ["as they show", "after 900 ms"]) {
        if (when !== "as they show") await dm.waitForTimeout(900);
        const t = await rectOf(toast);
        const c = await rectOf(card);
        const k = await rectOf(kept);
        assert.ok(c.top < keptBefore.bottom, `${when}, the card stands at ${c.top}, clear of the whisper's old place, so it never opened at the column's top`);
        first ??= { kept: k.top, toast: t.top };
        assert.ok(Math.abs(k.top - first.kept) < 0.5 && Math.abs(t.top - first.toast) < 0.5, `${when}, a toast moved again after taking its place below the card`);
        assert.ok(!intersects(t, c), `${when}, the trap's toast ${JSON.stringify(t)} covers its card ${JSON.stringify(c)}`);
        assert.ok(Math.abs(k.top - (c.bottom + 8)) < 1.5, `${when}, the whisper starts at ${k.top}, not 8 px under the card's foot at ${c.bottom}`);
        assert.ok(Math.abs(t.top - (k.bottom + 8)) < 1.5, `${when}, the trap's toast starts at ${t.top}, not 8 px under the whisper's foot at ${k.bottom}`);
      }
      // The phone folds the card to its header, whose tap unfolds it: every button it shows takes a tap, and so does the toast's Save and damage.
      const buttons = [toast.getByRole("button", { name: "Save and damage", exact: true }), ...(await card.getByRole("button").all())];
      assert.ok(buttons.length > 1, "the card shows no button");
      for (const b of buttons) assert.ok(await wholeInReach(b), `${(await b.textContent()) ?? "a button"} is out of reach`);
      await shots.take(dm, "dmphone-fu23b-trap-toast-under-its-card");
    } finally {
      await dm.evaluate(() => delete (globalThis as unknown as { rvttToastCardMs?: number }).rvttToastCardMs);
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.delete", trapId });
      await ops.send({ t: "token.delete", tokenId: walker });
      await waitFor("the trap and the scout gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] && !dmSocket.state.tokens[walker] ? true : null));
    }
  });

  test("sm-1. on a 440 or 430 px phone the Setup tools menu holds all five setup tools in one row, on narrower phones three and two with no tool alone, each name on one line and the box as wide as its rows, and at 85%, 115% and 130% a row with the room stays one", async () => {
    try {
      for (const view of [
        { width: 440, height: 956, scale: 1, rows: [5] },
        { width: 430, height: 932, scale: 1, rows: [5] },
        { width: 402, height: 874, scale: 1, rows: [3, 2] },
        { width: 375, height: 667, scale: 1, rows: [3, 2] },
        // The browser snaps a zoomed gap to its layout unit, so a row the box hugs is a hair narrower than its computed gaps add up to (FU25-OPUS-1).
        { width: 390, height: 844, scale: 0.85, rows: [5] },
        { width: 500, height: 900, scale: 1.15, rows: [5] },
        { width: 560, height: 900, scale: 1.3, rows: [5] },
      ]) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp({ width: view.width, height: view.height, scale: view.scale });
        await pickTool(dm, "Select");
        await dm.locator('nav[aria-label="Tools"]').getByRole("button", { name: /^Setup tools/ }).tap();
        const menu = dm.getByRole("menu", { name: "Setup tools" });
        await menu.waitFor();
        const items = await menuTiles(menu);
        assert.deepEqual(
          items.map((i) => i.name),
          ["Add token", "Pin", "Trap", "Map builder", "Line up grid"],
          `${at}: the menu holds ${items.map((i) => i.name).join(", ")}`,
        );
        for (const i of items) assert.equal(i.lines, 1, `${at}: "${i.name}" takes ${i.lines} lines`);
        // Rows by their tops, in order: a tile within a pixel of the row before stands in it.
        const rows: (typeof items)[] = [];
        for (const i of items) {
          const last = rows[rows.length - 1];
          if (last && Math.abs(last[0]!.top - i.top) < 1) last.push(i);
          else rows.push([i]);
        }
        assert.deepEqual(
          rows.map((r) => r.length),
          view.rows,
          `${at}: the tiles stand ${rows.map((r) => r.map((i) => i.name).join(" + ")).join(" / ")}`,
        );
        const box = await rectOf(dm.locator("[data-rvtt-popover]").filter({ has: menu }));
        assert.ok(box.left >= 0 && box.right <= view.width, `${at}: the menu runs past the window, ${JSON.stringify(box)}`);
        // The box hugs its widest row: its 12 px padding and 1 px border at each side, no more, scaled with the interface.
        const widest = Math.max(...rows.map((r) => r[r.length - 1]!.right - r[0]!.left));
        assert.ok(Math.abs(box.right - box.left - (widest + 26 * view.scale)) < 1.5, `${at}: the box is ${box.right - box.left} px wide around rows ${widest} px wide`);
        await shots.take(dm, `dmphone-sm1-setup-menu-${view.width}-${Math.round(view.scale * 100)}`);
        await dm.keyboard.press("Escape");
        await menu.waitFor({ state: "detached" });
      }
    } finally {
      await setUp({ width: 390, height: 844, scale: 1 });
    }
  });

  /** Presses Expand on a resting strip and waits for the bar it grows into to hold still. */
  async function expand(bar: Locator): Promise<void> {
    await bar.getByRole("button", { name: "Expand", exact: true }).tap();
    await waitFor("the bar to expand", async () => ((await bar.getAttribute("data-bar-state")) === "expanded" ? true : null));
    await dm.waitForTimeout(400);
  }

  test("lp19-bs2. at 390 x 844 a toast that comes while a low token's strip rests, or its bar stands expanded, never covers its header, so Close and Expand or Collapse stay in reach, with no alert card and under a trap's card (review LP19-BS-2, docs/design/design-v1-bar-compact.md 3.5)", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    // Low on the map, where the strip opens over the brute and moves the map once to clear it.
    const cell = { x: Math.floor(bounds.w / 2), y: bounds.h - 2 };
    const brute = uuidv7();
    const trapId = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "token.create", token: { id: brute, sceneId: run.sceneId, kind: "monster", name: "Brute", x: cell.x, y: cell.y, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Needle Plate", zone: { cells: [{ x: 1, y: 1, w: 1, h: 1 }] }, rig } });
    await waitFor("the brute and the trap in the DM's view", () => (dmSocket.state?.tokens[brute] && dmSocket.state.traps[trapId] ? true : null));
    const bar = dm.getByRole("dialog", { name: `${boardName(brute)} actions` });
    try {
      await setUp({ width: 390, height: 844, scale: 1 });
      const p = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      assert.equal(await hit(dm, p), "CANVAS", "the brute is under something");
      await dm.touchscreen.tap(p.x, p.y);
      await bar.waitFor();
      await dm.waitForTimeout(400);
      const head = bar.locator("[data-sticky-header]");
      const check = async (label: string, words: string, size: "Expand" | "Collapse") => {
        const h = await rectOf(head);
        await whisperFromPat(words);
        const toast = dm.locator("[data-toast]").filter({ hasText: words }).first();
        await toast.waitFor();
        await dm.waitForTimeout(300);
        const t = await rectOf(toast);
        for (const other of await dm.locator("[data-toast]").all()) assert.ok(!intersects(await rectOf(other), h), `${label}: a toast ${JSON.stringify(await rectOf(other))} covers the bar's header ${JSON.stringify(h)}`);
        assert.ok(t.bottom <= h.top + 0.5 || t.top >= h.bottom - 0.5, `${label}: the whisper ${JSON.stringify(t)} meets the header ${JSON.stringify(h)}`);
        for (const name of ["Close", size]) assert.ok(await wholeInReach(bar.getByRole("button", { name, exact: true })), `${label}: ${name} is out of reach`);
        await shots.take(dm, `dmphone-lp19-bs2-${label}`);
      };
      await check("no-card", "Is the brute asleep?", "Expand");
      // Expanded, then a trap's card: the bar keeps under the card or the column's summary row, and the trap's toast and the next whisper off its header.
      await expand(bar);
      await ops.send({ t: "trap.spring", trapId, tokenIds: [run.hag] });
      await dm.getByRole("group", { name: "Needle Plate went off" }).first().waitFor({ state: "attached" });
      await dm.waitForTimeout(900);
      await check("card", "The plate clicked under the hag.", "Collapse");
    } finally {
      if (await bar.isVisible()) await bar.getByRole("button", { name: "Close", exact: true }).tap();
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.delete", trapId });
      await ops.send({ t: "token.delete", tokenId: brute });
      await waitFor("the brute and the trap gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] && !dmSocket.state.tokens[brute] ? true : null));
    }
  });

  test("lp19-bs3. at 390 x 844 a low token's strip that opens while a trap's toast stands under the alerts' card moves the map up once to clear it, never so far that the token's top passes the toast (review LP19-BS-3, docs/design/design-v1-bar-compact.md 3.6)", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const brute = uuidv7();
    const walker = uuidv7();
    const trapId = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    const cell = { x: Math.floor(bounds.w / 2), y: bounds.h - 2 };
    await ops.send({ t: "token.create", token: { id: brute, sceneId: run.sceneId, kind: "monster", name: "Brute", x: cell.x, y: cell.y, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await ops.send({ t: "token.create", token: { id: walker, sceneId: run.sceneId, kind: "monster", name: "Scout", x: 1, y: 4, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Needle Plate", zone: { cells: [{ x: 1, y: 1, w: 1, h: 1 }] }, rig } });
    await waitFor("the brute, the scout and the trap in the DM's view", () => (dmSocket.state?.tokens[brute] && dmSocket.state.tokens[walker] && dmSocket.state.traps[trapId] ? true : null));
    const bar = dm.getByRole("dialog", { name: `${boardName(brute)} actions` });
    try {
      await setUp({ width: 390, height: 844, scale: 1 });
      // A move onto the plate toasts the DM, with Save and damage, and brings its card.
      await ops.send({ t: "token.move", tokenId: walker, x: 1, y: 1 });
      const toast = dm.locator("[data-toast]").filter({ hasText: `Needle Plate went off: ${toastName(walker)}.` }).first();
      await toast.waitFor();
      await dm.getByRole("group", { name: "Needle Plate went off" }).first().waitFor({ state: "attached" });
      await dm.waitForTimeout(900);
      const t = await rectOf(toast);
      // The map fits with the brute's label clear of where the strip opens (its top at 614 here), so two fingers first pan the brute's middle 30 px under that, as the DM would, and drag no token.
      const fitted = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      const dy = 644 - fitted.y;
      if (dy > 0) {
        const fingers = new Touches(dmCdp);
        await fingers.start([
          { x: 12, y: 420, id: 1 },
          { x: 378, y: 420, id: 2 },
        ]);
        for (let i = 1; i <= 12; i++)
          await fingers.move([
            { x: 12, y: 420 + (dy * i) / 12, id: 1 },
            { x: 378, y: 420 + (dy * i) / 12, id: 2 },
          ]);
        await fingers.end();
        await dm.waitForTimeout(600);
      }
      const before = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      const below = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 1 });
      assert.ok(below.y + 34 > 614, `the brute's label is clear of the strip before the tap: its foot at ${below.y}`);
      assert.equal(await hit(dm, before), "CANVAS", "the brute is under something");
      await dm.touchscreen.tap(before.x, before.y);
      await bar.waitFor();
      await dm.waitForTimeout(700);
      const top = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y });
      const middle = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
      const foot = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 1 });
      const b = await rectOf(bar);
      assert.equal(await bar.getAttribute("data-bar-state"), "rest");
      // The map moved up, until the brute's label, its foot and the 34 px under it, clears the strip, or its top stops 8 px under the toast (barDock.ts clearShift).
      assert.ok(middle.y < before.y - 0.5, `the map did not move: the brute's middle at ${middle.y}, from ${before.y}`);
      assert.ok(foot.y + 34 <= b.top + 0.5 || Math.abs(top.y - (t.bottom + 8)) <= 1, `the move stopped short of the strip ${JSON.stringify(b)} and of the toast for no reason: ${JSON.stringify({ top, foot, t })}`);
      assert.ok(top.y >= t.bottom + 8 - 1, `the brute's top went to ${top.y}, past 8 px under the trap's toast, whose foot is at ${t.bottom}`);
      assert.equal(await hit(dm, middle), "CANVAS", "the brute does not take a tap");
      await shots.take(dm, "dmphone-lp19-bs3-strip-under-the-toast");
    } finally {
      if (await bar.isVisible()) await bar.getByRole("button", { name: "Close", exact: true }).tap();
      for (const due of dmSocket.state?.traps[trapId]?.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId, due: due.id });
      await ops.send({ t: "trap.delete", trapId });
      await ops.send({ t: "token.delete", tokenId: brute });
      await ops.send({ t: "token.delete", tokenId: walker });
      await waitFor("the brute, the scout and the trap gone", () => (dmSocket.state && !dmSocket.state.traps[trapId] && !dmSocket.state.tokens[brute] && !dmSocket.state.tokens[walker] ? true : null));
    }
  });

  /** A brute low on the map, where its strip opens over it and the map moves once to clear it, made for one step and removed after it. */
  async function lowBrute(): Promise<{ id: string; at: { x: number; y: number }; bar: Locator; head: Locator; remove(): Promise<void> }> {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cell = { x: Math.floor(bounds.w / 2), y: bounds.h - 2 };
    const id = uuidv7();
    await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Brute", x: cell.x, y: cell.y, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    await waitFor("the brute in the DM's view", () => dmSocket.state?.tokens[id] ?? null);
    await setUp({ width: 390, height: 844, scale: 1 });
    const at = await pagePoint(dm, bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
    assert.equal(await hit(dm, at), "CANVAS", "the brute is under something");
    const bar = dm.getByRole("dialog", { name: `${boardName(id)} actions` });
    return {
      id,
      at,
      bar,
      head: bar.locator("[data-sticky-header]"),
      remove: async () => {
        if (await bar.isVisible()) await bar.getByRole("button", { name: "Close", exact: true }).tap();
        await ops.send({ t: "token.delete", tokenId: id });
        await waitFor("the brute gone", () => (dmSocket.state && !dmSocket.state.tokens[id] ? true : null));
      },
    };
  }

  test("fu24-q1. at 390 x 844 a whisper already showing at the top of the notices stays where it is, the same toast, never drawn anew, as a low token's strip opens and as it expands: an upright phone's bar never hangs over the toasts (review LP19-Q1, docs/design/design-v1-bar-compact.md 3.5)", async () => {
    const brute = await lowBrute();
    try {
      const words = "Did the brute hear that?";
      await whisperFromPat(words);
      const toast = dm.locator("[data-toast]").filter({ hasText: words }).first();
      await toast.waitFor();
      // Long past new, so only the bar can move it.
      await dm.waitForTimeout(900);
      const was = await rectOf(toast);
      await toast.evaluate((el) => (el as unknown as { setAttribute(name: string, value: string): void }).setAttribute("data-e2e-kept", "1"));
      await dm.touchscreen.tap(brute.at.x, brute.at.y);
      await brute.bar.waitFor();
      await dm.waitForTimeout(400);
      for (const size of ["Expand", "Collapse"] as const) {
        if (size === "Collapse") await expand(brute.bar);
        const h = await rectOf(brute.head);
        for (const other of await dm.locator("[data-toast]").all()) assert.ok(!intersects(await rectOf(other), h), `${size}: a toast ${JSON.stringify(await rectOf(other))} covers the bar's header ${JSON.stringify(h)}`);
        const t = await rectOf(toast);
        assert.ok(Math.abs(t.top - was.top) < 0.5, `${size}: the whisper went from ${was.top} to ${t.top}`);
        assert.equal(await toast.getAttribute("data-e2e-kept"), "1", `${size}: the whisper was drawn anew`);
        for (const name of ["Close", size]) assert.ok(await wholeInReach(brute.bar.getByRole("button", { name, exact: true })), `${size}: ${name} is out of reach`);
      }
      await shots.take(dm, "dmphone-fu24-q1-bar-opens-under-a-whisper");
    } finally {
      await brute.remove();
    }
  });

  test("fu24-o3. at 390 x 844 a whisper over a low token's expanded bar stays clear of its header and of a check's card when the card comes and caps the bar or gives way to the summary row (review LP19-OPUS-3, docs/design/design-v1-bar-compact.md 5.1)", async () => {
    const brute = await lowBrute();
    const check = dm.locator('[data-alert="concentration"]').first();
    // A roll in step 13 may have ended the hag's Hex.
    await ops.send({ t: "actor.effect.add", target: { tokenId: run.hag }, effect: { id: uuidv7(), key: "concentrating", spell: "Hex" } }).catch(() => undefined);
    try {
      await dm.touchscreen.tap(brute.at.x, brute.at.y);
      await brute.bar.waitFor();
      await expand(brute.bar);
      // Past the bar's opening, so only the card can move anything.
      await dm.waitForTimeout(900);
      const words = "Watch the hag.";
      await whisperFromPat(words);
      const toast = dm.locator("[data-toast]").filter({ hasText: words }).first();
      await toast.waitFor();
      await dm.waitForTimeout(300);
      // Damage to the hag brings up her concentration check, with no toast of its own.
      await hurtHag();
      await check.waitFor({ state: "attached" });
      await dm.waitForTimeout(600);
      const down = await rectOf(brute.head);
      const t = await rectOf(toast);
      const boxes: [string, { left: number; top: number; right: number; bottom: number }][] = [["the bar's header", down]];
      if (await check.isVisible()) boxes.push(["the check's card", await rectOf(check)]);
      for (const [what, box] of boxes) assert.ok(!intersects(t, box), `the whisper ${JSON.stringify(t)} covers ${what} ${JSON.stringify(box)}`);
      for (const name of ["Close", "Collapse"]) assert.ok(await wholeInReach(brute.bar.getByRole("button", { name, exact: true })), `${name} is out of reach`);
      if (await check.isVisible()) assert.ok(await wholeInReach(check.getByRole("button", { name: "Passed", exact: true })), "the check's Passed is out of reach");
      else assert.ok(await dm.getByRole("button", { name: /^Concentration save/ }).isVisible(), "neither the check nor the summary row shows");
      await shots.take(dm, "dmphone-fu24-o3-card-over-the-expanded-bar");
    } finally {
      await brute.remove();
      if (await check.isVisible()) await check.getByRole("button", { name: "Passed", exact: true }).tap();
      await check.waitFor({ state: "detached" });
    }
  });

  test("qe-1. in a fight the DM's band ends with Next, a 44 px target with the next faces beside it where they fit; held on the wire, a press shows it busy and a second sends nothing, and the answer moves the turn once (QOL audit Q4, chips C3)", async () => {
    const entries: { id: string; tokenId: string; value: number }[] = [];
    for (let i = 1; i <= 4; i++) {
      const id = uuidv7();
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: `Kobold ${i}`, x: 4 + i, y: 9, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
      entries.push({ id: uuidv7(), tokenId: id, value: 20 - i });
    }
    await ops.send({ t: "encounter.start", entries });
    await ops.send({ t: "encounter.next" });
    await waitFor("the first kobold's turn", () => (dmSocket.state?.encounter?.activeEntryId === entries[0]!.id ? true : null));
    // A second phone of the DM's, its socket routed from the start so Next can wait on the wire.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const sent: string[] = [];
    const wire: { hold: boolean; held: (string | Buffer)[]; send: ((m: string | Buffer) => void) | null } = { hold: false, held: [], send: null };
    const nexts = () => sent.filter((m) => m.includes('"t":"encounter.next"')).length;
    try {
      await context.addCookies(await dmContext.cookies(server.origin));
      const page = await context.newPage();
      const watch = new ConsoleWatch("dm-phone-2");
      watch.attach(page);
      await page.routeWebSocket(/\/ws\?room=/, (ws) => {
        const upstream = ws.connectToServer();
        wire.send = (m) => upstream.send(m);
        ws.onMessage((m) => {
          const text = typeof m === "string" ? m : m.toString("utf8");
          sent.push(text);
          if (wire.hold && text.includes('"t":"encounter.next"')) wire.held.push(m);
          else upstream.send(m);
        });
        upstream.onMessage((m) => ws.send(m));
      });
      for (const scale of [1, 1.3]) {
        const at = `390 x 844 at ${Math.round(scale * 100)}%`;
        await page.goto(`${server.origin}/r/${run.roomId}`);
        await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await reopenRoom(page);
        await page.getByRole("status", { name: "Connected" }).first().waitFor();
        const next = page.locator("header[data-rvtt-topbar]").getByRole("button", { name: "Next turn", exact: true });
        await next.waitFor();
        const box = (await next.boundingBox())!;
        assert.ok(box.height >= 44 * scale - 0.5 && box.width >= 44 * scale - 0.5, `${at}: Next is ${box.width} x ${box.height}`);
        // The band's own faces, not the pill's word: the faces' "Next" stands outside any button.
        const faces = await page.locator("header[data-rvtt-topbar]").evaluate((header) => {
          type El = { textContent: string | null; parentElement: El | null; children: ArrayLike<unknown>; closest(s: string): unknown };
          const label = Array.from((header as unknown as { querySelectorAll(s: string): ArrayLike<El> }).querySelectorAll("span")).find((el) => el.textContent === "Next" && el.closest("button") === null);
          return label?.parentElement ? label.parentElement.children.length - 1 : 0;
        });
        const nextBox = (await next.boundingBox())!;
        assert.ok(nextBox.x + nextBox.width <= 390 + 0.5, `${at}: Next runs off the screen`);
        if (scale === 1) assert.ok(faces >= 1, `${at}: the band gave up every next face beside Next`);
        await shots.take(page, `dmphone-qe-1-band-next-${Math.round(scale * 100)}`);
      }

      const before = nexts();
      wire.hold = true;
      const next = page.locator("header[data-rvtt-topbar]").getByRole("button", { name: "Next turn", exact: true });
      await next.tap();
      await waitFor("Next on the wire", () => (wire.held.length === 1 ? true : null));
      await waitFor("Next busy", async () => ((await next.getAttribute("aria-busy")) === "true" ? true : null), 3_000);
      await next.dispatchEvent("click");
      await page.waitForTimeout(300);
      assert.equal(nexts(), before + 1, "a second press while Next waits sent another");
      await shots.take(page, "dmphone-qe-1-band-next-busy");
      wire.hold = false;
      for (const m of wire.held.splice(0)) wire.send!(m);
      await waitFor("the second kobold's turn", () => (dmSocket.state?.encounter?.activeEntryId === entries[1]!.id ? true : null));
      await waitFor("Next at rest", async () => ((await next.getAttribute("aria-busy")) === null ? true : null), 3_000);
      await page.waitForTimeout(400);
      assert.equal(dmSocket.state?.encounter?.activeEntryId, entries[1]!.id, "the turn moved more than once");
      assert.deepEqual(watch.errors, []);
    } finally {
      await context.close();
      await ops.send({ t: "encounter.end" }).catch(() => {});
      for (const e of entries) await ops.send({ t: "token.delete", tokenId: e.tokenId }).catch(() => {});
    }
  });

  test("once-3. on the DM's phone one secret roll fills a token's bar and its Token sheet: the sheet's Apply lands it, then the bar's says it is already applied and sends nothing until Apply again (docs/design/design-v1-roll-clarity.md C8)", async () => {
    const id = uuidv7();
    const cell = { x: 8, y: 9 };
    const hp = () => {
      const token = dmSocket.state?.tokens[id];
      return token && "inline" in token.actor ? token.actor.inline.hp.cur : null;
    };
    const sent = () => dmSocket.sent.filter((m) => m.includes('"t":"actor.hp"')).length;
    await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Husk", ...cell, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: goblin() } } });
    try {
      await setUp({ width: 390, height: 844, scale: 1 });
      await showCells(dm, dmSocket.state!.scenes[run.sceneId]!.bounds, [cell]);
      const lines = (dmSocket.state?.log ?? []).length;
      // At most 4 in two landings, so the 7 HP creature stands throughout.
      await ops.send({ t: "dice.roll", tag: uuidv7(), to: "dm", rolls: [{ formula: "1d2", label: "Shortsword damage, Piercing" }] });
      const rolled = await waitFor("the damage in the log", () => (dmSocket.state?.log ?? []).slice(lines).find((l) => l.data?.type === "dice") ?? null);
      const total = rolled.data?.type === "dice" ? rolled.data.rolls.reduce((n, r) => n + r.total, 0) : 0;
      await tapCell(dm, dmSocket.state!.scenes[run.sceneId]!.bounds, cell);
      const bar = dm.getByRole("dialog", { name: "Husk actions" });
      const use = new RegExp(`^Use ${total} \\(`);
      await (await barControl(bar, use)).tap();
      // From Panels, since the bar's Details would put the bar away.
      const sheet = await openPanel(dm, "Token");
      await sheet.getByRole("button", { name: use }).first().tap();
      const before = sent();
      await applyHp(sheet, "Damage");
      await waitFor("the creature hurt once", () => (hp() === 7 - total ? true : null));
      await dm.getByRole("button", { name: "Close Token" }).tap();
      await bar.waitFor();
      const apply = hpApply(bar);
      await apply.tap();
      await bar.getByText("Already applied to Husk. Press Apply again to send it anyway.").first().waitFor();
      assert.equal(sent(), before + 1, "the bar sent a roll the sheet had applied");
      await shots.take(dm, "once-3-already-applied");
      await dm.waitForTimeout(450);
      await apply.tap();
      await waitFor("the creature hurt twice", () => (hp() === 7 - total * 2 ? true : null));
      assert.equal(sent(), before + 2);
    } finally {
      await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
    }
  });

  test("mt-4. on a map fitted to squares of 11 px a tap on a trap's badge opens the trap, at 130% too, and places no second one", async () => {
    const [sceneId, trapId] = [uuidv7(), uuidv7()];
    const was = dmSocket.state!.meta.playerSceneId;
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "The long stair", bounds: { w: 32, h: 44 }, fogEnabled: false } });
    const rig = { on: ["enter"], who: "party", floor: false, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId, name: "Loose Stone", zone: { cells: [{ x: 15, y: 20, w: 1, h: 1 }] }, rig } });
    await ops.send({ t: "room.setPlayerScene", sceneId });
    try {
      for (const scale of [1, 1.3]) {
        await setUp({ width: 390, height: 844, scale });
        await dm.getByRole("button", { name: "Fit the map to the screen", exact: true }).tap();
        await pickTool(dm, "Trap");
        const cam = await restingCamera(dm);
        assert.ok(cam.scale < 13, `the set-up: the squares are ${cam.scale} px`);
        const map = await mapCanvasBox(dm);
        // The badge's middle, 12 px in from its zone's corner (client/features/traps/rules.ts trapBadgeAt): past a square of this size.
        const at = { x: map.x + cam.x + 15 * cam.scale + 12, y: map.y + cam.y + 20 * cam.scale + 12 };
        await shots.take(dm, `mt-4-badge-${scale}`);
        await dm.touchscreen.tap(at.x, at.y);
        await dm.getByRole("dialog", { name: "Edit trap" }).getByText("Loose Stone", { exact: true }).first().waitFor();
        await shots.take(dm, `mt-4-trap-${scale}`);
        assert.deepEqual(Object.keys(dmSocket.state!.traps), [trapId], `${scale}: one trap still`);
        await dm.keyboard.press("Escape");
      }
    } finally {
      await ops.send({ t: "room.setPlayerScene", sceneId: was });
      await ops.send({ t: "scene.delete", sceneId }).catch(() => {});
    }
  });

  test("mt-5. a tap on the map before the builder's label has words puts the focus in its field, and what is typed next is the label", async () => {
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    for (const view of [{ width: 390, height: 844, scale: 1 }, { width: 320, height: 568, scale: 1.3 }]) {
      const at = `${view.width} at ${view.scale * 100}%`;
      await setUp(view);
      await pickTool(dm, "Map builder");
      await pickOption(dm, "Map builder", "Builder mode", "Label");
      const before = new Set(Object.keys(dmSocket.state?.labels ?? {}));
      const box = await mapCanvasBox(dm, { visible: true });
      const spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await dm.touchscreen.tap(spot.x, spot.y);
      await dm.getByText("Type the label's text first.").first().waitFor();
      // The focus comes after the tap's own click (client/features/builder/stamps/afterClick.ts).
      await waitFor(`the focus in the label's field, ${at}`, async () => ((await focused(dm)).name === "Label text" ? true : null), 3_000);
      await dm.keyboard.type("door");
      assert.equal(await dm.getByRole("toolbar", { name: "Map builder options" }).getByRole("textbox", { name: "Label text" }).first().inputValue(), "door");
      await shots.take(dm, `mt-5-label-${view.width}`);
      await dm.touchscreen.tap(spot.x, spot.y);
      const id = await waitFor("the label", () => Object.keys(dmSocket.state?.labels ?? {}).find((k) => !before.has(k)) ?? null);
      assert.equal(dmSocket.state!.labels[id]!.text, "door");
      await ops.send({ t: "build.label", sceneId: run.sceneId, labelId: id, label: null }).catch(() => {});
    }
  });

  test("mt-6. with Fog's ⋯ open, the other DM's fog off shuts it, and Turn fog on stands in the row", async () => {
    for (const view of [{ width: 390, height: 844, scale: 1 }, { width: 320, height: 568, scale: 1.3 }]) {
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: true } });
      await setUp(view);
      await pickTool(dm, "Fog");
      const bar = dm.getByRole("toolbar", { name: "Fog options" });
      await bar.getByRole("button", { name: "More options" }).tap();
      const more = dm.getByRole("dialog", { name: "More Fog options" });
      await more.waitFor();
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: false } });
      await more.waitFor({ state: "detached" });
      const on = bar.locator("[data-options-row]").getByRole("button", { name: "Turn fog on" });
      await on.waitFor();
      assert.equal(await bar.getByRole("button", { name: "More options" }).count(), 0);
      await shots.take(dm, `mt-6-fog-off-${view.width}`);
      assert.ok(await dm.evaluate(() => (globalThis as unknown as { document: { activeElement: unknown; body: unknown } }).document.activeElement !== (globalThis as unknown as { document: { body: unknown } }).document.body), "no focus on the page");
    }
  });
});

/**
 * An open tile menu's items: each one's name, its box's top, left and
 * right, and how many lines its name takes, counted from its words' line
 * boxes, so a name that breaks onto a second line counts two however tall
 * its tile is.
 */
function menuTiles(menu: Locator): Promise<{ name: string; top: number; left: number; right: number; lines: number }[]> {
  return menu.evaluate((el) => {
    type Box = { top: number; left: number; right: number; height: number };
    type Node = { textContent: string | null; getBoundingClientRect(): Box; querySelector(s: string): Node | null; querySelectorAll(s: string): ArrayLike<Node> };
    const doc = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: Node): void; getClientRects(): ArrayLike<Box> } } }).document;
    return Array.from((el as unknown as Node).querySelectorAll('[role="menuitemradio"]')).map((item) => {
      // The words are the tile's one span that is neither its glyph (aria-hidden) nor its description (hidden).
      const words = item.querySelector(":scope > span:not([aria-hidden]):not([hidden])");
      const { top, left, right } = item.getBoundingClientRect();
      if (!words) return { name: "", top, left, right, lines: 0 };
      const range = doc.createRange();
      range.selectNodeContents(words);
      const lines = new Set(
        Array.from(range.getClientRects())
          .filter((r) => r.height > 0)
          .map((r) => Math.round(r.top)),
      );
      return { name: words.textContent ?? "", top, left, right, lines: lines.size };
    });
  });
}

/** Pat, joined once from a device of their own, whose cookies send a whisper to the DM. */
let patCookie = "";

async function whisperFromPat(text: string): Promise<void> {
  if (!patCookie) {
    const context = await browser.newContext();
    try {
      const headers = { Origin: server.origin, "content-type": "application/json" };
      const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
      assert.ok(joined.ok(), `joining answered ${joined.status()}`);
      const { ticket } = (await joined.json()) as { ticket: string };
      const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
      assert.ok(done.ok(), `completing the join answered ${done.status()}`);
      patCookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    } finally {
      await context.close();
    }
  }
  const pat = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: patCookie });
  try {
    await pat.send({ t: "log.whisper", to: [dmSocket.you!.memberId], text });
  } finally {
    pat.close();
  }
}

function goblin() {
  return {
    hp: { cur: 7, max: 7, temp: 0 },
    life: "alive",
    ac: 15,
    speeds: { walk: 30 },
    initBonus: 2,
    passivePerception: 9,
    senses: "",
    effects: [],
    deathSaves: { ok: 0, fail: 0 },
    notes: "",
    dmNotes: "",
  };
}
