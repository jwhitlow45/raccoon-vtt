import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { loadMonsters, monsterActor } from "#shared/srd/monsters.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { RISEN_MS } from "../client/lib/pressAgain.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { applyHp, hpApply, namedId, barControl, ConsoleWatch, expandBar, OpSocket, pagePoint, readCamera, reopenRoom, Shots, SocketWatch, startServer, tapCell, Touches, waitFor, wholeInReach, type Server } from "./harness.ts";

/**
 * A player on a phone after the visual design pass, from the live play
 * review of that pass (LPD-PLAYER), on the real server serving the
 * production build:
 *
 * - The Log fits a narrow phone at a large interface size: Send, Export,
 *   the recipient picker and the times stay on screen (LPD-PLAYER-3).
 * - On the player's own turn with the turn timer over, the phone's turn
 *   band keeps End Turn on screen and the name and "Your turn" clear of
 *   the timer, at 130% on 390 and 360 px phones (LPD-PLAYER-4), and on a
 *   320 px phone too, where the name still keeps a few letters
 *   (LPD-DMPHONE-2).
 * - A total typed into a roll card, and the choice picked in it, survive
 *   turning the phone between portrait and landscape, which moves the card
 *   between the screen's foot and the alerts column (LPD-PLAYER-1). Focus
 *   stays in the Total field being typed in.
 * - A panel picked from the list of panels starts at its sheet's heading,
 *   and "All panels" goes back to its tile (LPD-PLAYER-5). The token
 *   bar's Details starts at the token's sheet too (LPD-DESK-7).
 * - A DM's blackout keeps the player's selection and the HP typed into the
 *   token bar, which hides behind the pause and comes back after it
 *   (LPD-PLAYER-7).
 * - The docked token action bar (docs/design/design-v1-bar-dock.md section 7): on
 *   its side the phone docks the bar at the bottom right, left of a sheet,
 *   and a roll card never meets it (LPD-PLAYER-2). Pans, pinches and a
 *   held press leave it open and a quick tap off closes it. Select
 *   several's tap off hides it and keeps the group, and Back then lets go.
 *   The Multi-select bar stays one row, and on screens too short for the
 *   bar it opens compact, where every button still takes a tap.
 * - A roll the DM asks for while the player types in Chat leaves the field
 *   its focus, whichever way the card before it went (LP3-E1).
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus seven. The other
 * environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 7;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-playerphone-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PORTRAIT = { width: 390, height: 844 };
/** The layout px the band's name always keeps (client/features/encounter/band.ts BAND_NAME_MIN_PX). */
const BAND_NAME_MIN_PX = 36;
const LANDSCAPE = { width: 844, height: 390 };
const CARD = "The DM asks for a roll";
/** Thorn's two weapons, so his turn card lists two attacks whose damage rows each show a result with Fill chips (LP32-B-CARD-1). */
const THORN_WEAPONS = {
  abilities: { str: 16, dex: 14, con: 12, int: 10, wis: 12, cha: 10 },
  saves: [],
  skills: {},
  adjust: {},
  defenses: {},
  rolls: [
    { id: "r-longsword", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "slashing", mod: true }] },
    { id: "r-handaxe", name: "Handaxe", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d6", type: "slashing", mod: true }] },
  ],
};
/** A plain stat block for Thorn, so a card knows its bonus and draws no bonus field (docs/design/design-v1-roll-request.md 5.2). */
const THORN_STATS = { abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls: [] };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let playerContext: BrowserContext;
let player: Page;
let playerCdp: CDPSession;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const playerSocket = new SocketWatch("player");
const dmConsole = new ConsoleWatch("dm");
const playerConsole = new ConsoleWatch("player");

const run = {
  roomId: "",
  roomName: `E2E player phone ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  thorn: { id: uuidv7(), characterId: uuidv7(), entryId: uuidv7() },
  goblin: { id: uuidv7(), entryId: uuidv7() },
  patId: "",
};

/** New entry ids for Thorn and the goblin, for a fight after the first, since a room takes each id once. */
function newEntryIds(): void {
  run.thorn.entryId = uuidv7();
  run.goblin.entryId = uuidv7();
}

/** Pat's second character, for Find my token's second press (docs/design/design-v1-qol.md 3, Q5). */
const qe = { wren: { id: uuidv7(), characterId: uuidv7() } };

/** How many turn ops Pat's page has sent: End turn sends the tracker's Next. */
function nextsSent(): number {
  return playerSocket.sent.filter((frame) => {
    const msg = JSON.parse(frame) as { t?: string; op?: { t?: string } };
    return msg.t === "op" && msg.op?.t === "encounter.next";
  }).length;
}

/** A box as the page measured it, in CSS pixels. */
type Box = { left: number; right: number };
/** The few DOM members these steps read in the page. The e2e files compile without the DOM's types. */
type El = { tagName: string; textContent: string | null; getAttribute(name: string): string | null; getBoundingClientRect(): Box };
type PageGlobals = {
  innerWidth: number;
  document: { querySelector(selector: string): (El & { querySelectorAll(selector: string): ArrayLike<El> }) | null };
};

function actor(hp = 20) {
  return {
    hp: { cur: hp, max: hp, temp: 0 },
    life: "alive",
    ac: 14,
    speeds: { walk: 30 },
    initBonus: 0,
    passivePerception: 12,
    senses: "",
    effects: [],
    deathSaves: { ok: 0, fail: 0 },
    notes: "",
    dmNotes: "",
  };
}

/**
 * How far an alert card shows over the bar once both stand still, in CSS px,
 * 0 where it keeps above it: the card's bottom as its column clips it, less
 * the bar's top. The column takes its end from the card's measured height,
 * so for a frame or two after a new line the card can stand over the bar.
 */
async function overBar(card: Locator, bar: Locator): Promise<number> {
  const read = async () => {
    const barTop = (await bar.boundingBox())!.y;
    const bottom = await card.evaluate((el) => {
      type Box = { bottom: number };
      type Node = { getBoundingClientRect(): Box; parentElement: Node | null };
      const g = globalThis as unknown as { getComputedStyle(n: Node): { overflowY: string; paddingBottom: string } };
      let shown = (el as unknown as Node).getBoundingClientRect().bottom;
      for (let box = (el as unknown as Node).parentElement; box; box = box.parentElement) {
        const style = g.getComputedStyle(box);
        if (style.overflowY === "auto" || style.overflowY === "scroll") shown = Math.min(shown, box.getBoundingClientRect().bottom - (parseFloat(style.paddingBottom) || 0));
      }
      return shown;
    });
    return bottom - barTop;
  };
  let last = await read();
  await waitFor("the card and the bar at rest", async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const now = await read();
    const still = now === last;
    last = now;
    return still || null;
  });
  return Math.max(0, Math.round(last * 10) / 10);
}

/** Sets the window and the interface size, then loads the room again. */
async function setUp(view: { width: number; height: number; scale: number }): Promise<void> {
  await player.setViewportSize({ width: view.width, height: view.height });
  await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
  await reopenRoom(player);
  await player.getByRole("status", { name: "Connected" }).first().waitFor();
  await player.locator(".konvajs-content").first().waitFor();
}

/** The phone's notch and home bar, as the browser reports them to `env()`. */
async function insets(sides: { top?: number; side?: number; bottom?: number }): Promise<void> {
  await playerCdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: sides.top ?? 0, bottom: sides.bottom ?? 0, left: sides.side ?? 0, right: sides.side ?? 0 } });
}

type Rect = { left: number; top: number; right: number; bottom: number };

async function rectOf(locator: Locator): Promise<Rect> {
  const b = await locator.boundingBox();
  assert.ok(b, "nothing on screen to measure");
  return { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
}

function intersects(a: Rect, b: Rect): boolean {
  return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
}

/** The token bar's frame, whichever token or group it is for. */
function barFrame(page: Page): Locator {
  return page.locator('[role="dialog"][data-bar-mode]');
}

/** The page point at a cell's center, after checking the map takes a tap there. */
async function cellPoint(cell: { x: number; y: number }): Promise<{ x: number; y: number }> {
  const p = await pagePoint(player, playerSocket.state!.scenes[run.sceneId]!.bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
  const at = await hit(p);
  assert.equal(at, "CANVAS", `the map does not take a tap at cell ${cell.x},${cell.y}, at ${Math.round(p.x)},${Math.round(p.y)}: ${at} does`);
  return p;
}

/**
 * A point of empty map that takes a tap: the first, scanning the window
 * from the top left in 4 px steps, that the canvas holds, two cells or
 * more from every token. A docked bar may sit beside the alerts column,
 * over the map's middle, and a compact one leaves an upright phone only
 * the strip under the top bar, so no fixed cell is sure to be clear.
 */
function emptyPoint(page: Page): Promise<{ x: number; y: number }> {
  const taken = Object.values(playerSocket.state?.tokens ?? {}).map((t) => ({ x: t.x, y: t.y }));
  return page.evaluate((taken) => {
    type Node = { tagName: string };
    const g = globalThis as unknown as {
      innerWidth: number;
      innerHeight: number;
      Konva: { stages: { x(): number; y(): number; scaleX(): number; container(): { getBoundingClientRect(): { left: number; top: number } } }[] };
      document: { elementFromPoint(x: number, y: number): Node | null };
    };
    const stage = g.Konva.stages[0]!;
    const box = stage.container().getBoundingClientRect();
    for (let y = 2; y < g.innerHeight; y += 4) {
      for (let x = 2; x < g.innerWidth; x += 4) {
        // Past the scene's edge is empty map too, which a tap reaches as one inside it.
        const cell = { x: (x - box.left - stage.x()) / stage.scaleX(), y: (y - box.top - stage.y()) / stage.scaleX() };
        if (taken.some((t) => Math.abs(t.x + 0.5 - cell.x) < 2 && Math.abs(t.y + 0.5 - cell.y) < 2)) continue;
        if (g.document.elementFromPoint(x, y)?.tagName === "CANVAS") return { x, y };
      }
    }
    throw new Error("no empty map takes a tap");
  }, taken);
}

/** What takes a tap at a point: the tag, or "bar" when the token bar does. */
function hit(p: { x: number; y: number }): Promise<string | null> {
  return player.evaluate(([x, y]) => {
    type Node = { tagName: string; closest(s: string): Node | null };
    const el = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): Node | null } }).document.elementFromPoint(x, y);
    return el ? (el.closest('[role="dialog"][data-bar-mode]') ? "bar" : el.tagName) : null;
  }, [p.x, p.y] as const);
}

/** One finger through the browser's touch input: down, along the points given, and up, with a pause where asked. */
async function touch(points: { x: number; y: number }[], holdMs = 0): Promise<void> {
  const [first, ...rest] = points;
  assert.ok(first);
  const touches = new Touches(playerCdp);
  await touches.start([first]);
  // The first event after the landing comes once the hold is over, by the page's clock too.
  let after = Math.max(holdMs, 16);
  for (const p of rest) {
    await touches.move([p], after);
    after = 16;
  }
  await touches.end([], after);
}

/** The words on the board's canvas, as Konva holds them. */
function boardTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Node = { text(): string; isVisible(): boolean };
    const konva = (globalThis as unknown as { Konva: { stages: { find(selector: string): Node[] }[] } }).Konva;
    return konva.stages.flatMap((s) => s.find("Text")).filter((t) => t.isVisible()).map((t) => t.text());
  });
}

/** A line of points from one to the other, as a finger moves. */
function along(from: { x: number; y: number }, to: { x: number; y: number }, steps = 10): { x: number; y: number }[] {
  return Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }));
}

/** What takes a tap at a control's middle: the words of the button there, or the tag of whatever else is. */
async function buttonAt(control: Locator): Promise<string | null> {
  const r = await rectOf(control);
  return player.evaluate(([x, y]) => {
    type Node = { tagName: string; textContent: string | null; closest(s: string): Node | null };
    const el = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): Node | null } }).document.elementFromPoint(x, y);
    return el?.closest("button")?.textContent?.trim() ?? el?.tagName ?? null;
  }, [(r.left + r.right) / 2, (r.top + r.bottom) / 2] as const);
}

/** Whether the turn band shows under the top bar's row: the turn strip's name stands below the room's name. */
async function bandShows(): Promise<boolean> {
  const strip = player.locator("header [data-rvtt-strip-name]").first();
  if ((await strip.count()) === 0) return false;
  return (await rectOf(strip)).top >= (await rectOf(player.locator("header h1"))).bottom - 0.5;
}

/**
 * A roll card at the screen's foot keeps what to roll, its Later, and its
 * first total and Send whole on screen and taking taps, or, on a screen
 * too short for that, it folds and the alerts column's "Roll asked" row
 * stands in, whose tap opens it with all four in reach at once.
 */
async function cardInReach(label: string, shot: string): Promise<void> {
  if (!(await card(player).isVisible())) {
    const row = player.getByRole("button", { name: /^Roll asked/ });
    await row.waitFor();
    await shots.take(player, `${shot}-row`);
    await row.tap();
    await card(player).waitFor();
    await player.waitForTimeout(200);
  }
  const box = await rectOf(card(player));
  const height = player.viewportSize()!.height;
  assert.ok(box.top >= -0.5 && box.bottom <= height + 0.5, `${label}: the roll card runs off the screen: ${JSON.stringify(box)}`);
  const title = card(player).getByText(/^The DM asks for/);
  // Roll is the card's primary while the creature waits (docs/design/design-v1-roll-request.md 5.2), so it is in reach too (W7B-P-8).
  const roll = card(player).getByRole("button", { name: /^Roll .* for / }).first();
  const parts: (readonly [string, Locator])[] = [
    ["what to roll", title],
    ["Later", card(player).getByRole("button", { name: "Later" })],
    ...((await roll.count()) > 0 ? [["Roll", roll] as const] : []),
    ["the total", card(player).getByLabel(/^Own dice: total /).first()],
    ["Send", card(player).getByRole("button", { name: /^Send / }).first()],
  ];
  const t = await rectOf(title);
  if (t.top >= box.top - 0.5 && t.bottom <= box.bottom + 0.5) {
    for (const [name, part] of parts) assert.ok(await wholeInReach(part), `${label}: ${name} is cut off or takes no tap`);
  } else {
    // The last step (docs/design/design-v1-roll-request.md 5.7): where even the screen's top cannot hold the question, Later and the
    // answer block with its roll row at once, the header stops sticking and the whole card scrolls, so each is read and tapped in turn.
    const scrolls = await card(player).evaluate((el) => {
      // Only the card at the screen's foot, portaled to the body, has that step.
      const node = el as unknown as { parentElement: unknown; firstElementChild: { style: { position: string } } | null };
      return node.parentElement === (globalThis as unknown as { document: { body: unknown } }).document.body && node.firstElementChild?.style.position !== "sticky";
    });
    assert.equal(scrolls, true, `${label}: what to roll is cut off, and the card is not at its last step: ${JSON.stringify({ t, box })}`);
    for (const [name, part] of parts) {
      await part.scrollIntoViewIfNeeded();
      assert.ok(await wholeInReach(part), `${label}: ${name}, scrolled to, is cut off or takes no tap`);
    }
  }
  await shots.take(player, shot);
}

/**
 * The way back to a roll card put off with Later: its chip, or the alerts
 * column's "Roll asked" row that stands for the chip where the column has
 * no room for it. It must show whole and take a tap as things stand:
 * `.tap()` scrolls the column first, which once hid a chip cut to a strip.
 */
async function wayBack(label: string, chip: RegExp): Promise<Locator> {
  const row = player.getByRole("button", { name: /^Roll asked/ });
  const way = (await row.isVisible()) ? row : player.getByRole("button", { name: chip });
  assert.ok(await wholeInReach(way), `${label}: the way back to the card is cut off or takes no tap`);
  return way;
}

/** Each button in the bar, scrolled into view, takes a tap at its middle: the names of those that do not. */
async function unreachable(): Promise<string[]> {
  const buttons = barFrame(player).locator("button");
  const missed: string[] = [];
  for (let i = 0; i < (await buttons.count()); i++) {
    const b = buttons.nth(i);
    if (!(await b.isVisible())) continue;
    await b.scrollIntoViewIfNeeded();
    const r = await rectOf(b);
    const at = { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
    if ((await hit(at)) !== "bar") missed.push((await b.getAttribute("aria-label")) ?? (await b.textContent()) ?? "?");
  }
  return missed;
}

/** Every control in a panel's sheet that runs past the window's edges, by its name. */
function offScreen(page: Page, region: string): Promise<string[]> {
  return page.evaluate((name) => {
    const g = globalThis as unknown as PageGlobals;
    const sheet = g.document.querySelector(`section[aria-label="${name}"]`);
    if (!sheet) return [`no sheet named ${name}`];
    return Array.from(sheet.querySelectorAll("button, input, select, time"))
      .map((el) => ({ name: el.getAttribute("aria-label") ?? el.textContent ?? el.tagName, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.right - r.left > 0 && (r.left < -0.5 || r.right > g.innerWidth + 0.5))
      .map(({ name, r }) => `${name} at ${Math.round(r.left)}-${Math.round(r.right)}`);
  }, region);
}

/**
 * The turn band's parts on the player's turn: the name and "Your turn",
 * the timer, End Turn, and the window's width. Each text's own box is
 * read, not its column's, since a column too narrow for its text lets the
 * text run over what stands beside it.
 */
function band(page: Page) {
  return page.evaluate(() => {
    const g = globalThis as unknown as PageGlobals;
    const header = g.document.querySelector("header");
    if (!header) throw new Error("no top bar");
    const box = (el: El | undefined) => (el ? { left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right } : null);
    const all = Array.from(header.querySelectorAll("*"));
    return {
      width: g.innerWidth,
      name: box(all.find((el) => el.getAttribute("data-rvtt-strip-name") !== null)),
      yourTurn: box(all.find((el) => el.textContent === "Your turn" && el.tagName === "SPAN")),
      timer: box(all.find((el) => el.getAttribute("role") === "timer")),
      endTurn: box(all.find((el) => el.tagName === "BUTTON" && el.textContent === "End turn")),
      timerText: all.find((el) => el.getAttribute("role") === "timer")?.textContent ?? "",
    };
  });
}

function card(page: Page) {
  return page.getByRole("dialog", { name: CARD });
}

/** What has focus: its tag, and its name by its aria-label or its text. */
function focused(page: Page): Promise<{ tag: string; name: string }> {
  return page.evaluate(() => {
    const a = (globalThis as unknown as { document: { activeElement: El | null } }).document.activeElement;
    return { tag: a?.tagName.toLowerCase() ?? "", name: (a?.getAttribute("aria-label") ?? a?.textContent ?? "").trim() };
  });
}

describe("raccoon-vtt player on a phone after the design pass", { timeout: 480_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
    playerContext = await browser.newContext({ viewport: PORTRAIT, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    player = await playerContext.newPage();
    playerConsole.attach(player);
    await playerSocket.attach(playerContext, player);
    playerCdp = await playerContext.newCDPSession(player);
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

  // A step that failed in the middle of its fight leaves none running, or every later step that starts one is refused.
  afterEach(() => ops?.endFight());

  test("1. a DM's room with Pat's Thorn and a goblin, Pat on a phone", async () => {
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

    // Pat joins from the phone, whose cookies the request shares.
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    const patId = ((await done.json()) as { member: { id: string } }).member.id;
    run.patId = patId;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.thorn.characterId, name: "Thorn", size: "medium", ownerIds: [patId], actor: actor(24) } });
    const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } });
    await ops.send(token(run.thorn.id, { kind: "pc", name: "Thorn", x: 8, y: 6, disposition: "ally", actor: { ref: run.thorn.characterId } }));
    await ops.send(token(run.goblin.id, { kind: "monster", name: "Goblin 1", x: 12, y: 9, disposition: "hostile", actor: { inline: actor(7) } }));

    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await waitFor("Thorn on the player's map", () => playerSocket.state?.tokens[run.thorn.id]);
  });

  for (const view of [
    { width: 360, height: 740, scale: 1.3 },
    { width: 320, height: 568, scale: 1.15 },
  ]) {
    const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
    test(`2. the Log keeps Send, Export, the recipient and the times on screen: ${label} (LPD-PLAYER-3)`, async () => {
      await setUp(view);
      await player.locator('nav[aria-label="Tools"] button[title="Panels"]').tap();
      await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).tap();
      await player.getByRole("region", { name: "Chat" }).waitFor();
      const log = player.getByRole("region", { name: "Chat" });
      await log.getByRole("textbox", { name: "Message" }).fill(`Hello from ${label}`);
      assert.deepEqual(await offScreen(player, "Chat"), [], "the Log ran past the window");
      await log.getByRole("button", { name: "Send", exact: true }).tap();
      await log.getByText(`Hello from ${label}`).waitFor();
      if (view.width === 360) await shots.take(player, "playerphone-log-360-130");
      await player.getByRole("button", { name: "Close Chat" }).tap();
    });
  }

  /**
   * The tools section of the phone's bottom bar (FL-10): where the first
   * and last tool stand against the strip they share, in screen px. The
   * strip keeps 3 layout px at each end for a focus ring
   * (components/ScrollStrip.tsx), so the section runs from those insets.
   * Where the buttons do not fit, the strip scrolls, so the first is
   * measured at its start and the last at its end.
   */
  function toolSection(page: Page, scale: number) {
    return page.evaluate((zoom) => {
      type Box = { left: number; right: number; top: number; bottom: number };
      type Node = { querySelectorAll(s: string): ArrayLike<{ getBoundingClientRect(): Box }>; getBoundingClientRect(): Box; scrollWidth: number; clientWidth: number; scrollLeft: number; children: ArrayLike<Node> };
      const g = globalThis as unknown as { document: { querySelector(s: string): Node | null } };
      const nav = g.document.querySelector('nav[aria-label="Tools"]');
      const scroller = nav?.children[0]?.children[0];
      if (!scroller || scroller.querySelectorAll("button").length === 0) return null;
      const edge = 3 * zoom;
      const buttons = () => Array.from(scroller.querySelectorAll("button")).map((b) => b.getBoundingClientRect());
      scroller.scrollLeft = 0;
      const strip = scroller.getBoundingClientRect();
      const first = buttons()[0]!;
      scroller.scrollLeft = scroller.scrollWidth;
      const all = buttons();
      const last = all[all.length - 1]!;
      scroller.scrollLeft = 0;
      return {
        count: all.length,
        stripLeft: strip.left,
        stripRight: strip.right,
        scrolls: scroller.scrollWidth > scroller.clientWidth + 1,
        startGap: first.left - (strip.left + edge),
        endGap: strip.right - edge - last.right,
        tops: Array.from(new Set(all.map((b) => Math.round(b.top)))).length,
        minWidth: Math.min(...all.map((b) => b.right - b.left)) / zoom,
        minHeight: Math.min(...all.map((b) => b.bottom - b.top)) / zoom,
      };
    }, scale);
  }

  async function sizeDm(view: { width: number; height: number; scale: number }): Promise<void> {
    await dm.setViewportSize({ width: view.width, height: view.height });
    await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await dm.locator(".konvajs-content").first().waitFor();
  }

  /*
   * Both pages load the room once per interface size and only resize the
   * window between the sizes that share it, and Draw is turned on and off
   * live. A load per size and per Draw setting spent more than a session's
   * 20 snapshots a minute (server/rooms/budgets.ts), so the server held back
   * the next test's loads, past its 30 s wait on CI.
   */
  let toolbarScale: number | null = null;
  async function sizeBoth(view: { width: number; height: number; scale: number }): Promise<void> {
    if (toolbarScale === view.scale) {
      await dm.setViewportSize({ width: view.width, height: view.height });
      await player.setViewportSize({ width: view.width, height: view.height });
      return;
    }
    // Cleared first, so a load that fails part way is redone by the next case.
    toolbarScale = null;
    await sizeDm(view);
    await setUp(view);
    toolbarScale = view.scale;
  }

  /** The tool strip once two measures in a row agree, so a resize's or a setting's new layout has landed. */
  async function steadyToolSection(page: Page, scale: number) {
    let last = "";
    const settled = await waitFor("the tool strip to settle", async () => {
      const now = await toolSection(page, scale);
      const same = JSON.stringify(now) === last;
      last = JSON.stringify(now);
      return same ? { now } : null;
    });
    // A strip wider than the window would still pass the end-gap checks, since they measure against the strip itself.
    const width = page.viewportSize()?.width;
    if (settled.now && width !== undefined) assert.ok(settled.now.stripLeft >= -1 && settled.now.stripRight <= width + 1, `the tool strip runs outside the ${width} px window: ${settled.now.stripLeft} to ${settled.now.stripRight}`);
    return settled.now;
  }

  for (const view of [
    { width: 390, height: 844, scale: 1 },
    { width: 360, height: 740, scale: 1 },
    { width: 320, height: 568, scale: 1 },
    // Measured and shown, not held to the rule: the tablet and the sideways phone keep their bars.
    { width: 820, height: 1180, scale: 1 },
    { width: 844, height: 390, scale: 1 },
    { width: 390, height: 844, scale: 1.3 },
    { width: 360, height: 740, scale: 1.3 },
    { width: 320, height: 568, scale: 1.3 },
  ]) {
    const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
    const phone = view.width < 500 && view.height > view.width;
    const tag = `${view.width}x${view.height}-${Math.round(view.scale * 100)}`;
    test(`fl10-tb. the tools span their section of the bottom bar with Draw shown and with it hidden, the DM's as the player's: ${label}`, async () => {
      await sizeBoth(view);
      try {
        for (const draw of ["all", "none"] as const) {
          // With Draw hidden a player has four tools, which is all a room with no drawing shows.
          await ops.send({ t: "room.update", settings: { playersDraw: draw } });
          await waitFor(`the toolbar with Draw ${draw === "all" ? "shown" : "hidden"}`, async () => ((await player.locator('nav[aria-label="Tools"] button[title^="Draw"]').count()) === (draw === "all" ? 1 : 0) ? true : null));
          const m = { player: await steadyToolSection(player, view.scale), dm: draw === "all" ? await steadyToolSection(dm, view.scale) : null };
          await shots.take(player, `player-toolbar-${draw === "all" ? "draw" : "nodraw"}-${tag}`);
          if (draw === "all") await shots.take(dm, `dm-toolbar-${tag}`);
          // The sideways phone shares the toolbar's row with the options, so it has no strip to measure.
          if (view.width === 844) continue;
          // The tablet keeps its capped buttons, so a player's four tools still stop short of Panels.
          if (!phone) {
            if (draw === "none") assert.ok(m.player && m.player.endGap > 0, `the tablet's four tools no longer stop short: ${JSON.stringify(m.player)}`);
            continue;
          }
          for (const [who, one] of Object.entries(m)) {
            const where = `${who}, Draw ${draw}, ${label}`;
            // The DM's bar is measured once, with Draw shown: Draw has no say in what the DM's toolbar holds.
            if (who === "dm" && draw === "none") continue;
            assert.ok(one, `${where}: no tool strip was measured`);
            assert.ok(one.count >= (who === "dm" ? 7 : 4), `${where}: only ${one.count} tools in the strip`);
            assert.ok(Math.abs(one.startGap) <= 1, `${where}: the first tool is ${one.startGap} px from its section's start`);
            assert.ok(Math.abs(one.endGap) <= 1, `${where}: the last tool is ${one.endGap} px from its section's end`);
            assert.equal(one.tops, 1, `${where}: a tool wrapped`);
            assert.ok(one.minWidth >= 43.5 && one.minHeight >= 43.5, `${where}: a tool is under 44 px (${one.minWidth} x ${one.minHeight})`);
          }
        }
      } catch (err) {
        // A failed case may have left a page half set up, so the next one loads fresh instead of trusting its size.
        toolbarScale = null;
        throw err;
      } finally {
        await ops.send({ t: "room.update", settings: { playersDraw: "all" } });
      }
    });
  }

  test("3. time is up on the player's turn: End turn stays on screen at 130% and the name keeps a few letters (LPD-PLAYER-4, LPD-DMPHONE-2)", async (t) => {
    // Whatever stops the step, Pat's phone is online again and the timer off for the ones after it.
    t.after(async () => {
      await playerContext.setOffline(false);
      playerConsole.expectSocketFailures = false;
      await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } });
    });
    await ops.send({ t: "room.update", settings: { turnTimerSec: 4 } });
    await ops.send({
      t: "encounter.start",
      entries: [
        { id: run.goblin.entryId, tokenId: run.goblin.id, value: 18 },
        { id: run.thorn.entryId, tokenId: run.thorn.id, value: 15 },
      ],
    });
    await ops.send({ t: "encounter.next" });
    await ops.send({ t: "encounter.next" });
    for (const view of [
      { width: 390, height: 844, scale: 1.3 },
      { width: 360, height: 740, scale: 1.3 },
      { width: 320, height: 568, scale: 1.3 },
      { width: 390, height: 844, scale: 1 },
    ]) {
      const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await setUp(view);
      await player.getByRole("button", { name: "End turn" }).waitFor();
      // The time past the turn needs room of its own: "Time's up +0:05" and the like.
      await waitFor(`time up in the band, ${label}`, async () => /Time's up\s*\+/.test((await band(player)).timerText) || null, 15_000);
      const b = await band(player);
      assert.ok(b.name && b.yourTurn && b.timer && b.endTurn, `${label}: the band is missing a part: ${JSON.stringify(b)}`);
      assert.ok(b.endTurn.right <= b.width + 0.5 && b.endTurn.left >= -0.5, `${label}: End turn runs off the screen: ${JSON.stringify(b)}`);
      assert.ok(b.name.right <= b.timer.left + 0.5, `${label}: the name runs over the timer: ${JSON.stringify(b)}`);
      assert.ok(b.yourTurn.right <= b.timer.left + 0.5, `${label}: "Your turn" runs over the timer: ${JSON.stringify(b)}`);
      assert.ok(b.timer.right <= b.endTurn.left + 0.5, `${label}: the timer runs under End turn: ${JSON.stringify(b)}`);
      // The band is zoomed by the interface size, so its layout px are this many screen px.
      assert.ok(b.name.right - b.name.left >= BAND_NAME_MIN_PX * view.scale - 0.5, `${label}: the name keeps too little: ${JSON.stringify(b)}`);
      if (view.width === 360) await shots.take(player, "playerphone-band-time-up-360-130");
      if (view.width === 320) await shots.take(player, "playerphone-band-time-up-320-130");
    }

    // End turn keeps to the screen while it waits on the server too: stacked at 320 px at 130%, on one line at 360 px
    // at 115% (P3-ASTRA-02, P3R-5). Offline, the op waits for a socket: Chrome's offline mode stalls the open one, which
    // the client gives up on after its heartbeat goes unanswered (smoke.e2e.ts), and the answer waits until the page is
    // back online.
    for (const view of [
      { width: 320, height: 568, scale: 1.3 },
      { width: 360, height: 740, scale: 1.15 },
    ]) {
      const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      // The last check ended Thorn's turn: the goblin's turn passes back to Thorn.
      if (dmSocket.state?.encounter?.activeEntryId !== run.thorn.entryId) {
        await waitFor("the goblin's turn", () => dmSocket.state?.encounter?.activeEntryId === run.goblin.entryId || null);
        await ops.send({ t: "encounter.next" });
      }
      await setUp(view);
      await player.getByRole("button", { name: "End turn" }).waitFor();
      await waitFor(`time up in the band, ${label}`, async () => /Time's up\s*\+/.test((await band(player)).timerText) || null, 15_000);
      playerConsole.expectSocketFailures = true;
      const closesBefore = playerSocket.closes;
      await playerContext.setOffline(true);
      await waitFor("the player's socket to drop", () => playerSocket.closes > closesBefore || null, 45_000);
      const endTurn = player.getByRole("button", { name: /End turn$/ });
      await endTurn.tap();
      await waitFor("End turn waiting on the server", async () => ((await endTurn.getAttribute("aria-busy")) === "true" ? true : null));
      const held = await band(player);
      assert.ok(held.endTurn && held.endTurn.right <= held.width + 0.5 && held.endTurn.left >= -0.5, `${label}: End turn runs off the screen while it waits: ${JSON.stringify(held)}`);
      await shots.take(player, `playerphone-end-turn-waiting-${view.width}-${Math.round(view.scale * 100)}`);
      await playerContext.setOffline(false);
      await endTurn.waitFor({ state: "detached", timeout: 45_000 });
      await player.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
      // Pat's page has its answer. The DM's copy, which the next size asks whose turn it is, can have it later.
      await waitFor("Thorn's turn over on the DM's page", () => dmSocket.state?.encounter?.activeEntryId !== run.thorn.entryId || null);
      playerConsole.expectSocketFailures = false;
    }
  });

  test("4. a total typed into the roll card, the choice picked and focus in the field survive turning the phone (LPD-PLAYER-1)", async () => {
    await setUp({ ...PORTRAIT, scale: 1 });
    const id = uuidv7();
    await ops.send({
      t: "roll.ask",
      request: { id, test: { kind: "save", choices: [{ ability: "dex" }, { ability: "str" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] },
    });
    await card(player).getByText("The DM asks for a Dexterity or Strength saving throw.").waitFor();
    await card(player).getByRole("radiogroup", { name: "Which one you rolled" }).locator("label").filter({ hasText: "Strength" }).tap();
    await card(player).getByLabel("Total Thorn rolled").fill("16");

    for (const [view, label] of [
      [LANDSCAPE, "turned to landscape"],
      [PORTRAIT, "turned back to portrait"],
    ] as const) {
      await player.setViewportSize(view);
      // Across the screen's foot in portrait, portaled to the body, and in the alerts column in landscape: a card mounted afresh.
      const portaled = view === PORTRAIT;
      const markup = player.locator(`[role="dialog"][aria-label="${CARD}"]`);
      await waitFor(`${label}: the card in its new place`, async () => {
        const top = await markup.evaluate((el) => (el as unknown as { parentElement: unknown }).parentElement === (globalThis as unknown as { document: { body: unknown } }).document.body);
        return top === portaled;
      });
      if (!portaled && !(await card(player).isVisible())) {
        // With its roll row the card no longer fits the column on its side, so it folds behind the Roll asked row, mounted with
        // what was typed (docs/design/design-v1-roll-request.md 5.7). The row's tap brings it up, and the field takes focus again.
        assert.equal(await markup.locator('input[aria-label="Own dice: total Thorn rolled"]').inputValue(), "16", `${label}: the folded card lost the total`);
        await player.getByRole("button", { name: /^Roll asked/ }).tap();
        await card(player).waitFor();
        await card(player).getByLabel("Total Thorn rolled").focus();
      }
      assert.equal(await card(player).getByLabel("Total Thorn rolled").inputValue(), "16", `${label}: the typed total is gone`);
      assert.ok(await card(player).getByRole("radio", { name: "Strength" }).isChecked(), `${label}: the chosen roll is gone`);
      const focus = await player.evaluate(() => (globalThis as unknown as { document: { activeElement: El | null } }).document.activeElement?.getAttribute("aria-label") ?? null);
      assert.equal(focus, "Own dice: total Thorn rolled", `${label}: focus left the Total field`);
    }
    await shots.take(player, "playerphone-card-after-turning");
    await card(player).getByRole("button", { name: /^Send / }).tap();
    await waitFor("Thorn's answer at the server", () => {
      const target = dmSocket.state?.rolls[id]?.targets[0];
      return target?.total === 16 ? target : null;
    });
    assert.equal(dmSocket.state?.rolls[id]?.targets[0]?.choice, 1, "Strength was sent");
    await ops.send({ t: "roll.close", rollIds: [id] });
  });

  test("5. a panel picked from the list starts at its sheet's heading, All panels goes back to its tile, and Details starts at the token's sheet (LPD-PLAYER-5)", async () => {
    await setUp({ ...PORTRAIT, scale: 1 });
    await player.locator('nav[aria-label="Tools"] button[title="Panels"]').tap();
    await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: "Menu", exact: true }).tap();
    await waitFor("the Menu sheet's heading focused", async () => {
      const f = await focused(player);
      return f.tag === "h2" && f.name === "Menu";
    });
    await player.getByRole("button", { name: "All panels" }).tap();
    await player.getByRole("list", { name: "Panels" }).waitFor();
    await waitFor("Menu's tile focused", async () => {
      const f = await focused(player);
      return f.tag === "button" && f.name === "Menu";
    });
    await shots.take(player, "playerphone-panels-tile-focused");
    await player.getByRole("button", { name: "Close Panels" }).tap();

    // The token bar's Details gives way to the token's sheet, which takes focus at its heading (LPD-DESK-7).
    const thorn = playerSocket.state!.tokens[run.thorn.id]!;
    await tapCell(player, dmSocket.state!.scenes[run.sceneId]!.bounds, { x: thorn.x, y: thorn.y });
    await (await barControl(player.getByRole("dialog", { name: "Thorn actions" }), "Details")).tap();
    await waitFor("the Token sheet's heading focused", async () => {
      const f = await focused(player);
      return f.tag === "h2" && f.name === "Token";
    });
    await player.getByRole("button", { name: "Close Token" }).tap();
  });

  test("6. a DM's blackout keeps the player's selection and typed HP: the bar hides behind the pause and comes back after (LPD-PLAYER-7)", async () => {
    await setUp({ ...PORTRAIT, scale: 1 });
    const bounds = playerSocket.state!.scenes[run.sceneId]!.bounds;
    await tapCell(player, bounds, { x: 8, y: 6 });
    const bar = player.getByRole("dialog", { name: "Thorn actions" });
    await bar.waitFor();
    // The other verbs are the expanded bar's (docs/design/design-v1-bar-compact.md 3.3).
    await expandBar(bar);
    await bar.getByRole("textbox", { name: "HP change" }).fill("5");

    await ops.send({ t: "view.blackout", blackout: true });
    await player.getByText("The DM has paused the game.").waitFor();
    assert.equal(await bar.count(), 0, "the bar hides behind the pause");
    await ops.send({ t: "view.blackout", blackout: false });

    await bar.waitFor();
    assert.equal(await bar.getByRole("textbox", { name: "HP change" }).inputValue(), "5", "the typed HP came back");
    await expandBar(bar);
    await shots.take(player, "playerphone-bar-after-blackout");
    await applyHp(bar, "Heal");
    await waitFor("no HP typed after the heal", async () => ((await bar.getByRole("textbox", { name: "HP change" }).inputValue()) === "" ? true : null));

    // A bar closed and opened again outside a blackout starts empty, as it always has.
    await bar.getByRole("textbox", { name: "HP change" }).fill("3");
    await bar.getByRole("button", { name: "Close", exact: true }).tap();
    await bar.waitFor({ state: "detached" });
    await tapCell(player, bounds, { x: 8, y: 6 });
    await bar.waitFor();
    assert.equal(await bar.getByRole("textbox", { name: "HP change" }).inputValue(), "");

    // The Token sheet open over the folded bar: each keeps its own typing through a blackout (P3-ASTRA-01).
    await bar.getByRole("textbox", { name: "HP change" }).fill("4");
    await player.locator('nav[aria-label="Tools"] button[title="Panels"]').tap();
    await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: "Token", exact: true }).tap();
    const sheet = player.getByRole("region", { name: "Token" });
    await sheet.getByRole("textbox", { name: "HP change" }).fill("2");
    await ops.send({ t: "view.blackout", blackout: true });
    await player.getByText("The DM has paused the game.").waitFor();
    await ops.send({ t: "view.blackout", blackout: false });
    await sheet.getByRole("textbox", { name: "HP change" }).waitFor();
    assert.equal(await sheet.getByRole("textbox", { name: "HP change" }).inputValue(), "2", "the sheet's typing came back");
    await player.getByRole("button", { name: "Close Token" }).tap();
    await bar.waitFor();
    assert.equal(await bar.getByRole("textbox", { name: "HP change" }).inputValue(), "4", "the bar's typing came back under the sheet");
    await shots.take(player, "playerphone-bar-and-sheet-after-blackout");
    await bar.getByRole("button", { name: "Close", exact: true }).tap();
  });

  test("fu22b-pp. two whispers are said once, the DM's blackout drops them as it drops every toast, and back from it nothing is said again while a new whisper is said once (reviews FU22B-OP-3, FU22B-OP-8)", async () => {
    await setUp({ ...PORTRAIT, scale: 1 });
    for (const text of ["First whisper.", "Second whisper."]) await ops.send({ t: "log.whisper", to: [run.patId], text });
    const toasts = player.locator("[data-toast]").filter({ hasText: /First whisper\.|Second whisper\.|After the pause\./ });
    await waitFor("both whispers", async () => ((await toasts.count()) === 2 ? true : null));
    const region = player.locator("[data-rvtt-toast-status]");
    const said = () => region.evaluate((el) => el.textContent ?? "");
    await waitFor("both whispers said", async () => ((await said()).includes("Second whisper.") ? true : null));
    const times = (text: string, words: string) => text.split(words).length - 1;
    const both = await said();
    assert.ok(times(both, "First whisper.") <= 1 && times(both, "Second whisper.") === 1, `a whisper was said twice: "${both}"`);
    await ops.send({ t: "view.blackout", blackout: true });
    await player.getByText("The DM has paused the game.").waitFor();
    await ops.send({ t: "view.blackout", blackout: false });
    await player.locator(".konvajs-content").first().waitFor();
    await player.waitForTimeout(400);
    // The pause screen drops every toast, so nothing from before the pause shows after it (docs/design/design-v1-dm-tools.md 3.11).
    assert.equal(await toasts.count(), 0, "a whisper from before the pause came back");
    assert.equal(await said(), "", "the toasts' status region said something again after the blackout");
    await ops.send({ t: "log.whisper", to: [run.patId], text: "After the pause." });
    // Said as its toast reads, with who whispered it.
    await waitFor("the new whisper said", async () => ((await said()).includes("After the pause.") ? true : null));
    assert.equal(times(await said(), "After the pause."), 1, `the new whisper was said more than once: "${await said()}"`);
    assert.equal(await toasts.count(), 1);
    await shots.take(player, "playerphone-fu22b-whisper-after-blackout");
    await toasts.first().tap();
  });

  test("7. on its side the bar docks at the bottom right, left of an open sheet, and the roll card never meets it, on its side or upright after Show (LPD-PLAYER-2)", async () => {
    await setUp({ ...LANDSCAPE, scale: 1 });
    const bounds = playerSocket.state!.scenes[run.sceneId]!.bounds;
    await tapCell(player, bounds, { x: 8, y: 6 });
    const bar = player.getByRole("dialog", { name: "Thorn actions" });
    await bar.waitFor();
    assert.equal(await barFrame(player).getAttribute("data-bar-mode"), "dock");
    const docked = await rectOf(bar);
    const toolbar = await rectOf(player.locator('nav[aria-label="Tools"]'));
    assert.ok(Math.abs(docked.right - (LANDSCAPE.width - 8)) <= 1.5 && Math.abs(docked.bottom - (toolbar.top - 8)) <= 1.5, `the bar is not at the bottom right: ${JSON.stringify({ docked, toolbar })}`);
    await player.locator('nav[aria-label="Tools"] button[title="Panels"]').tap();
    const sheet = await rectOf(player.getByRole("region", { name: "Panels" }));
    await player.waitForTimeout(150);
    const beside = await rectOf(bar);
    assert.ok(beside.right <= sheet.left - 8 + 1.5, `the bar runs under the sheet: ${JSON.stringify({ beside, sheet })}`);
    await shots.take(player, "playerphone-bar-left-of-sheet");
    await player.getByRole("button", { name: "Close Panels" }).tap();

    const id = uuidv7();
    // A check for a Thorn with a stat block: a card with its roll row, a typed bonus or Fail without rolling no longer fits the
    // column on its side and folds behind the Roll asked row (docs/design/design-v1-roll-request.md 5.7), and this step is about the
    // card beside the bar. Step 8 takes the block away again.
    await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { level: 1, stats: THORN_STATS } });
    await waitFor("Thorn's stat block on the player's phone", () => playerSocket.state?.characters[run.thorn.characterId]?.stats);
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "check", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
    await card(player).waitFor();
    await player.waitForTimeout(200);
    assert.ok(!intersects(await rectOf(card(player)), await rectOf(bar)), "on its side, the roll card meets the bar");
    await shots.take(player, "playerphone-card-and-bar-landscape");

    // Upright, the card stands at the screen's foot, and the bar keeps above it.
    await player.setViewportSize(PORTRAIT);
    await player.locator('nav[aria-label="Tools"] button[title="Panels"]').tap();
    await player.getByRole("button", { name: "Show Thorn actions" }).tap();
    await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
    await bar.waitFor();
    await card(player).waitFor();
    await player.waitForTimeout(200);
    assert.ok(!intersects(await rectOf(card(player)), await rectOf(bar)), "upright after Show, the roll card meets the bar");
    // The resting strip, its 162 px over the card: the header, the frame of ways and the field's row.
    assert.equal(await bar.getAttribute("data-bar-state"), "rest", "upright after Show, the bar is not the resting strip");
    assert.ok(Math.abs((await rectOf(bar)).bottom - (await rectOf(bar)).top - 162) <= 0.5, "upright after Show, the strip is not 162 px");
    await shots.take(player, "playerphone-card-and-bar-portrait");
    await card(player).getByRole("button", { name: "Later" }).tap();
    await ops.send({ t: "roll.close", rollIds: [id] });
  });

  test("8. by touch: a pan, a pinch and a held press leave the bar open, a quick tap off closes it, a token switches it, and the toolbar, the top bar and an alert card leave it", async () => {
    await setUp({ ...LANDSCAPE, scale: 1 });
    const id = uuidv7();
    // A check, whose card fits the column on its side (step 7).
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "check", choices: [{ ability: "con" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
    await card(player).waitFor();
    const thorn = await cellPoint({ x: 8, y: 6 });
    await touch([thorn]);
    const bar = player.getByRole("dialog", { name: "Thorn actions" });
    await bar.waitFor();

    try {
      const empty = await emptyPoint(player);
      await touch(along(empty, { x: empty.x + 20, y: empty.y + 10 }));
      const pinch = new Touches(playerCdp);
      await pinch.start([{ x: empty.x, y: empty.y, id: 1 }, { x: empty.x + 40, y: empty.y, id: 2 }]);
      for (let i = 1; i <= 6; i++) await pinch.move([{ x: empty.x - i * 4, y: empty.y, id: 1 }, { x: empty.x + 40 + i * 4, y: empty.y, id: 2 }]);
      await pinch.end();
      await player.waitForTimeout(150);
      assert.ok(await bar.isVisible(), "a pan or a pinch closed the bar");
      // The DM's page hears the ping: the server sends a member's own ping to the others.
      const pings = dmSocket.received.length;
      await touch([await emptyPoint(player)], 900);
      await waitFor("the ping at the DM's page", () => dmSocket.received.slice(pings).some((f) => f.includes('"k":"ping"')) || null, 3_000);
      assert.ok(await bar.isVisible(), "a held press that pinged closed the bar");

      await player.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Select" }).tap();
      await player.locator("header h1").tap();
      await card(player).getByText(/asks for a Constitution check/).tap();
      await player.waitForTimeout(150);
      assert.ok(await bar.isVisible(), "a tap on the toolbar, the top bar or an alert card closed the bar");

      // With the card put off, the bar docks in its corner again, clear of the goblin.
      await card(player).getByRole("button", { name: "Later" }).tap();
      await touch([await emptyPoint(player)]);
      await bar.waitFor({ state: "detached" });
      await player.getByRole("button", { name: "Fit the map to the screen" }).tap();
      await touch([await cellPoint({ x: 8, y: 6 })]);
      await bar.waitFor();
      await touch([await cellPoint({ x: 12, y: 9 })]);
      await player.getByRole("dialog", { name: "Goblin 1 actions" }).waitFor();
      await touch([await emptyPoint(player)]);
      await barFrame(player).waitFor({ state: "detached" });
    } finally {
      await ops.send({ t: "roll.close", rollIds: [id] });
      await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { stats: null } });
    }
  });

  test("9. Multi-select by touch: a tap that moves under 8 px hides the bar and keeps the group, a box drag adds and shows it, and Back then ends the mode and stays in the room", async () => {
    const extra = uuidv7();
    await ops.send({ t: "token.create", token: { id: extra, sceneId: run.sceneId, kind: "monster", name: "Goblin 2", x: 3, y: 4, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: actor(7) } } });
    await waitFor("Goblin 2 on the player's map", () => playerSocket.state?.tokens[extra]);
    await setUp({ ...LANDSCAPE, scale: 1 });
    await touch([await cellPoint({ x: 8, y: 6 })]);
    await (await barControl(player.getByRole("dialog", { name: "Thorn actions" }), "Multi-select")).tap();
    await touch([await cellPoint({ x: 12, y: 9 })]);
    await player.getByRole("dialog", { name: "2 selected tokens" }).waitFor();

    const off = await emptyPoint(player);
    await touch([off, { x: off.x + 3, y: off.y + 2 }, { x: off.x + 4, y: off.y + 3 }]);
    await barFrame(player).waitFor({ state: "detached" });
    await player.getByRole("toolbar", { name: "Select options" }).getByText("2 selected.", { exact: true }).filter({ visible: true }).waitFor();

    // A box drawn over Goblin 2 adds it and shows the bar again.
    const from = await cellPoint({ x: 1, y: 3 });
    const to = await cellPoint({ x: 5, y: 6 });
    await touch(along(from, to));
    await player.getByRole("dialog", { name: "3 selected tokens" }).waitFor();

    await touch([await emptyPoint(player)]);
    await barFrame(player).waitFor({ state: "detached" });
    const url = player.url();
    await player.goBack();
    await player.getByRole("toolbar", { name: "Select options" }).waitFor({ state: "detached" });
    assert.equal(await barFrame(player).count(), 0, "Back left a bar");
    assert.equal(player.url(), url, "Back left the room");
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await ops.send({ t: "token.delete", tokenId: extra });
  });

  for (const view of [
    { width: 320, height: 480, scale: 1.3, insets: { top: 44, bottom: 34 } },
    { width: 480, height: 320, scale: 1.3, insets: { side: 47, bottom: 21 } },
    { width: 844, height: 390, scale: 1.3, insets: { side: 47, bottom: 21 } },
  ]) {
    const label = `${view.width} x ${view.height} at 130%`;
    test(`10. the Multi-select row stands on one line with Actions and Done in it: ${label}`, async () => {
      await insets(view.insets);
      await setUp(view);
      await touch([await cellPoint({ x: 8, y: 6 })]);
      await (await barControl(player.getByRole("dialog", { name: "Thorn actions" }), "Multi-select")).tap();
      // Off the bar, where the map shows: on an upright phone, whose overlay spans the screen, only the strip under the top bar.
      await player.waitForTimeout(200);
      await touch([await emptyPoint(player)]);
      await barFrame(player).waitFor({ state: "detached" });
      const options = player.getByRole("toolbar", { name: "Select options" });
      await options.getByRole("button", { name: "Actions", exact: true }).waitFor();
      // Actions and Done stay in the row at every size, and its controls stand on one line (docs/design/design-v1-tool-options.md 9.1).
      const row = options.locator("[data-options-row]");
      for (const name of ["Actions", "Done"]) assert.equal(await row.getByRole("button", { name, exact: true }).count(), 1, `${label}: ${name} left the row`);
      const middles = await row.locator(":scope > [data-rvtt-slot]").evaluateAll((slots) =>
        slots.map((el) => {
          const r = (el as unknown as { getBoundingClientRect(): { top: number; bottom: number } }).getBoundingClientRect();
          return (r.top + r.bottom) / 2;
        }),
      );
      assert.ok(Math.max(...middles) - Math.min(...middles) <= 1, `${label}: the Multi-select row stands on more than one line`);
      await shots.take(player, `playerphone-several-row-${view.width}x${view.height}`);
      await options.getByRole("button", { name: "Done", exact: true }).tap();
      await insets({});
    });
  }

  test("11. on screens too short for the bar, with Multi-select, the turn band and a roll waiting, it opens compact: the roll stays in sight, every button takes a tap, and Panels comes back after Close", async () => {
    await ops.send({
      t: "encounter.start",
      entries: [
        { id: uuidv7(), tokenId: run.goblin.id, value: 18 },
        { id: uuidv7(), tokenId: run.thorn.id, value: 15 },
      ],
    });
    // At 844 x 390 at 130% Multi-select's row stands in the toolbar's own row, so the bar has its 151 px and docks (docs/design/design-v1-tool-options.md 10.3).
    {
      await insets({ side: 47, bottom: 21 });
      await setUp({ width: 844, height: 390, scale: 1.3 });
      await touch([await cellPoint({ x: 8, y: 6 })]);
      await (await barControl(player.getByRole("dialog", { name: "Thorn actions" }), "Multi-select")).tap();
      await player.getByRole("toolbar", { name: "Select options" }).waitFor();
      assert.equal(await player.getByRole("toolbar", { name: "Select options" }).getAttribute("data-rvtt-arrangement"), "pair");
      assert.equal(await barFrame(player).getAttribute("data-bar-mode"), "dock", "844 x 390 at 130%: the bar does not dock");
      await player.getByRole("toolbar", { name: "Select options" }).getByRole("button", { name: "Done", exact: true }).tap();
    }
    for (const view of [
      { width: 480, height: 320, scale: 1.3, insets: { side: 47, bottom: 21 } },
      { width: 320, height: 480, scale: 1.3, insets: { top: 44, bottom: 34 } },
    ]) {
      const label = `${view.width} x ${view.height} at 130%`;
      await insets(view.insets);
      await setUp(view);
      await touch([await cellPoint({ x: 8, y: 6 })]);
      const bar = player.getByRole("dialog", { name: "Thorn actions" });
      await (await barControl(bar, "Multi-select")).tap();
      const id = uuidv7();
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
      // The roll's card yields to the compact bar at the screen's foot, or waits in the column, and either way the summary row stands for it.
      const row = player.getByRole("button", { name: /^Roll asked/ });
      await row.waitFor();
      assert.equal(await barFrame(player).getAttribute("data-bar-mode"), "compact", `${label}: the bar is not compact`);
      assert.ok(!intersects(await rectOf(row), await rectOf(bar)), `${label}: the summary row meets the bar`);
      assert.equal(await card(player).isVisible(), false, `${label}: the roll card shows under the bar`);
      await shots.take(player, `playerphone-compact-${view.width}x${view.height}`);
      assert.deepEqual(await unreachable(), [], `${label}: bar buttons that take no tap`);

      // Where the overlay covers the toolbar, it takes what would have reached Panels, and on an upright phone a tool too.
      const panels = player.locator('nav[aria-label="Tools"] button[title="Panels"]');
      const p = await rectOf(panels);
      const over = await rectOf(bar);
      const centre = { x: (p.left + p.right) / 2, y: (p.top + p.bottom) / 2 };
      if (intersects(p, over)) {
        assert.equal(await hit(centre), "bar", `${label}: Panels shows through the overlay`);
        if (view.width < view.height) {
          const tool = await rectOf(player.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Select" }));
          assert.equal(await hit({ x: (tool.left + tool.right) / 2, y: (tool.top + tool.bottom) / 2 }), "bar", `${label}: a tool shows through the overlay`);
        }
      }

      // The summary row's tap hides the bar and shows the roll card: at its foot, in the column, or with the alerts over the screen where the column has no room, which Close puts away.
      if (await row.isVisible()) {
        await row.tap();
        await bar.waitFor({ state: "detached" });
        await card(player).waitFor();
        await card(player).getByRole("button", { name: "Later" }).tap();
        const alerts = player.getByRole("dialog", { name: "Alerts" });
        if ((await alerts.count()) > 0) await alerts.getByRole("button", { name: "Close", exact: true }).tap();
        await player.getByRole("toolbar", { name: "Select options" }).getByRole("button", { name: "Actions", exact: true }).tap();
        await bar.waitFor();
      }
      await bar.getByRole("button", { name: "Close", exact: true }).tap();
      await bar.waitFor({ state: "detached" });
      assert.notEqual(await hit(centre), "bar", `${label}: the closed bar still covers Panels`);
      await panels.tap();
      await player.getByRole("region", { name: "Panels" }).waitFor();
      await player.getByRole("button", { name: "Close Panels" }).tap();
      await ops.send({ t: "roll.close", rollIds: [id] });
      await player.evaluate(() => (globalThis as unknown as { localStorage: { removeItem(k: string): void } }).localStorage.removeItem("rvtt.uiScale"));
    }
    await insets({});
    await ops.send({ t: "encounter.end" });
  });

  for (const view of [
    { width: 390, height: 844, scale: 1, insets: {} },
    { width: 480, height: 320, scale: 1.3, insets: { side: 47, bottom: 21 } },
    { width: 320, height: 480, scale: 1.3, insets: { top: 44, bottom: 34 } },
  ]) {
    const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
    test(`12. with a roll card waiting at the screen's foot, Multi-select's Actions takes a tap after a tap off, and the card's title, Later, total and Send show whole and take a tap, or the summary row stands in and opens it so: ${label}`, async () => {
      await insets(view.insets);
      await setUp(view);
      await touch([await cellPoint({ x: 8, y: 6 })]);
      await (await barControl(player.getByRole("dialog", { name: "Thorn actions" }), "Multi-select")).tap();
      const id = uuidv7();
      try {
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
        await player.waitForTimeout(300);
        await touch([await emptyPoint(player)]);
        await barFrame(player).waitFor({ state: "detached" });
        await player.waitForTimeout(300);
        const options = player.getByRole("toolbar", { name: "Select options" });
        const actions = options.getByRole("button", { name: "Actions", exact: true });
        assert.equal(await buttonAt(actions), "Actions", `${label}: something covers Actions while the roll waits`);
        if (await card(player).isVisible()) assert.ok(!intersects(await rectOf(card(player)), await rectOf(options)), `${label}: the roll card covers the Multi-select bar`);
        await cardInReach(label, `playerphone-card-in-reach-several-${view.width}x${view.height}`);
        await card(player).getByRole("button", { name: "Later" }).tap();
        await card(player).waitFor({ state: "detached" });
        await actions.tap();
        await player.getByRole("dialog", { name: "Thorn actions" }).waitFor();
      } finally {
        await ops.send({ t: "roll.close", rollIds: [id] });
        await insets({});
      }
    });

    test(`13. with the Ruler's options showing, a roll card at the screen's foot keeps its title, Later, total and Send whole in reach, or the summary row stands in and opens it so: ${label}`, async () => {
      await insets(view.insets);
      await setUp(view);
      await player.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Ruler" }).tap();
      await player.getByRole("toolbar", { name: "Ruler options" }).waitFor();
      const id = uuidv7();
      try {
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
        await player.waitForTimeout(400);
        await cardInReach(label, `playerphone-card-in-reach-ruler-${view.width}x${view.height}`);
        await card(player).getByRole("button", { name: "Later" }).tap();
        await card(player).waitFor({ state: "detached" });
      } finally {
        await ops.send({ t: "roll.close", rollIds: [id] });
        await insets({});
      }
    });
  }

  for (const fight of [false, true]) {
    const label = `480 x 320 at 130% ${fight ? "in a fight, under the turn band" : "with no fight"}`;
    test(`14. ${label}, a long roll question opened from the Roll asked row shows its question, Later, total and Send, at once or in turn as the card scrolls, each taking a tap, and is answered`, async () => {
      if (fight) {
        await ops.send({
          t: "encounter.start",
          entries: [
            { id: uuidv7(), tokenId: run.goblin.id, value: 18 },
            { id: uuidv7(), tokenId: run.thorn.id, value: 15 },
          ],
        });
      }
      await insets({ side: 47, bottom: 21 });
      const id = uuidv7();
      try {
        await setUp({ width: 480, height: 320, scale: 1.3 });
        await player.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Ruler" }).tap();
        await player.getByRole("toolbar", { name: "Ruler options" }).waitFor();
        assert.equal(await bandShows(), fight, `${label}: the turn band ${fight ? "is missing" : "shows"}`);
        // Two saves to choose from: a question of three lines at this size, and a choice above the total.
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }, { ability: "str" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
        await player.getByRole("button", { name: /^Roll asked/ }).waitFor();
        await player.waitForTimeout(400);
        assert.equal(await card(player).isVisible(), false, `${label}: the card shows on a screen too short for it`);
        await cardInReach(label, `playerphone-card-in-reach-${fight ? "fight" : "no-fight"}-480x320`);
        const answer = card(player);
        const total = answer.getByLabel("Total Thorn rolled");
        const send = answer.getByRole("button", { name: /^Send / });
        await answer.getByRole("radiogroup", { name: "Which one you rolled" }).locator("label").filter({ hasText: "Strength" }).tap();
        await total.fill("13");
        // With its roll row the card may scroll here (docs/design/design-v1-roll-request.md 5.7), so Send is scrolled to first.
        await send.scrollIntoViewIfNeeded();
        assert.ok(await wholeInReach(send), `${label}: Send is cut off or takes no tap once the total is in`);
        await send.tap();
        await waitFor(`Thorn's answer at the server, ${label}`, () => (dmSocket.state?.rolls[id]?.targets[0]?.total === 13 ? true : null));
      } finally {
        await ops.send({ t: "roll.close", rollIds: [id] });
        if (fight) await ops.send({ t: "encounter.end" });
        await insets({});
      }
    });
  }

  for (const view of [
    { width: 480, height: 320, insets: { side: 47, bottom: 21 }, fight: false },
    { width: 480, height: 320, insets: { side: 47, bottom: 21 }, fight: true },
    { width: 320, height: 480, insets: { top: 44, bottom: 34 }, fight: true },
  ]) {
    const label = `${view.width} x ${view.height} at 130%${view.fight ? " in a fight" : ""}`;
    const shot = `${view.width}x${view.height}${view.fight ? "-fight" : ""}`;
    test(`15. with the Ruler on a screen too short for a roll card, after Later the chip, or the row that stands for it, shows whole and takes a tap, which opens the card at once: ${label}`, async () => {
      if (view.fight) {
        await ops.send({
          t: "encounter.start",
          entries: [
            { id: uuidv7(), tokenId: run.goblin.id, value: 18 },
            { id: uuidv7(), tokenId: run.thorn.id, value: 15 },
          ],
        });
      }
      await insets(view.insets);
      const id = uuidv7();
      try {
        await setUp({ width: view.width, height: view.height, scale: 1.3 });
        await player.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Ruler" }).tap();
        await player.getByRole("toolbar", { name: "Ruler options" }).waitFor();
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
        await player.waitForTimeout(400);
        await cardInReach(label, `playerphone-card-before-later-${shot}`);
        await card(player).getByRole("button", { name: "Later" }).tap();
        await card(player).waitFor({ state: "detached" });
        await player.waitForTimeout(300);
        const way = await wayBack(label, /^WIS save: waiting for your roll\./);
        await shots.take(player, `playerphone-way-back-${shot}`);
        await way.tap();
        await player.waitForTimeout(400);
        assert.ok(await card(player).isVisible(), `${label}: the tap left the card folded`);
        await cardInReach(`${label}, after Later`, `playerphone-card-back-${shot}`);
        await waitFor(`focus on the card, ${label}`, async () => ((await focused(player)).name === "The DM asks for a roll" ? true : null));
      } finally {
        await ops.send({ t: "roll.close", rollIds: [id] });
        if (view.fight) await ops.send({ t: "encounter.end" });
        await insets({});
      }
    });
  }

  for (const scale of [1, 1.3]) {
    const label = `480 x 320 at ${Math.round(scale * 100)}%`;
    // No insets: with a landscape phone's, the narrower column folds the chip into its summary row, which already puts the bar away.
    test(`16. with Multi-select's bar open over a roll chip, the chip's tap puts the bar away, keeping the group, and opens the card in reach with focus: ${label}`, async () => {
      const id = uuidv7();
      try {
        await setUp({ width: 480, height: 320, scale });
        await touch([await cellPoint({ x: 8, y: 6 })]);
        await (await barControl(player.getByRole("dialog", { name: "Thorn actions" }), "Multi-select")).tap();
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
        await player.waitForTimeout(400);
        await cardInReach(label, `playerphone-several-card-before-later-480x320-${Math.round(scale * 100)}`);
        await card(player).getByRole("button", { name: "Later" }).tap();
        await card(player).waitFor({ state: "detached" });
        const options = player.getByRole("toolbar", { name: "Select options" });
        await options.getByRole("button", { name: "Actions", exact: true }).tap();
        await barFrame(player).waitFor();
        const chip = player.getByRole("button", { name: /^WIS save: waiting for your roll\./ });
        assert.ok(await wholeInReach(chip), `${label}: the chip is out of reach with the bar open`);
        await shots.take(player, `playerphone-several-bar-over-chip-480x320-${Math.round(scale * 100)}`);

        await chip.tap();
        await player.waitForTimeout(400);
        assert.ok(await card(player).isVisible(), `${label}: the chip's tap left the card folded behind the bar`);
        assert.equal(await barFrame(player).count(), 0, `${label}: the bar stayed open over the card`);
        await cardInReach(`${label}, after a chip`, `playerphone-several-card-from-chip-480x320-${Math.round(scale * 100)}`);
        await waitFor(`focus on the card, ${label}`, async () => ((await focused(player)).name === "The DM asks for a roll" ? true : null));
        // The group is still held: Multi-select still counts Thorn, and once the card is put off, Actions brings his bar back.
        assert.equal(await options.getByText("1 selected.", { exact: true }).filter({ visible: true }).count(), 1, `${label}: Multi-select let go of the group`);
        await card(player).getByRole("button", { name: "Later" }).tap();
        await card(player).waitFor({ state: "detached" });
        await options.getByRole("button", { name: "Actions", exact: true }).tap();
        await player.getByRole("dialog", { name: "Thorn actions" }).waitFor();
      } finally {
        await ops.send({ t: "roll.close", rollIds: [id] });
      }
    });
  }

  test("17. in a fight at 480 x 320 at 130% with Multi-select, after Later the chip, or the row that stands for it, shows whole and takes a tap without covering Actions, and opens the card", async () => {
    const label = "480 x 320 at 130% in a fight with Multi-select";
    await insets({ side: 47, bottom: 21 });
    const id = uuidv7();
    try {
      await setUp({ width: 480, height: 320, scale: 1.3 });
      await touch([await cellPoint({ x: 8, y: 6 })]);
      await (await barControl(player.getByRole("dialog", { name: "Thorn actions" }), "Multi-select")).tap();
      // The tap off hides the bar and keeps the group, before the turn band takes the map's last room.
      await touch([await emptyPoint(player)]);
      await barFrame(player).waitFor({ state: "detached" });
      await ops.send({
        t: "encounter.start",
        entries: [
          { id: uuidv7(), tokenId: run.goblin.id, value: 18 },
          { id: uuidv7(), tokenId: run.thorn.id, value: 15 },
        ],
      });
      await player.waitForTimeout(300);
      assert.equal(await bandShows(), true, `${label}: the turn band is missing`);
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
      await player.waitForTimeout(400);
      await cardInReach(label, "playerphone-several-fight-card-before-later-480x320");
      await card(player).getByRole("button", { name: "Later" }).tap();
      await card(player).waitFor({ state: "detached" });
      await player.waitForTimeout(300);
      const options = player.getByRole("toolbar", { name: "Select options" });
      const actions = options.getByRole("button", { name: "Actions", exact: true });
      assert.ok(await wholeInReach(actions), `${label}: something covers Actions after Later`);
      const way = await wayBack(label, /^WIS save: waiting for your roll\./);
      await shots.take(player, "playerphone-several-fight-way-back-480x320");
      await way.tap();
      await player.waitForTimeout(400);
      assert.ok(await card(player).isVisible(), `${label}: the tap left the card folded`);
      await cardInReach(`${label}, after Later`, "playerphone-several-fight-card-back-480x320");
      await waitFor(`focus on the card, ${label}`, async () => ((await focused(player)).name === "The DM asks for a roll" ? true : null));
      assert.equal(await options.getByText("1 selected.", { exact: true }).filter({ visible: true }).count(), 1, `${label}: Multi-select let go of the group`);
      await card(player).getByRole("button", { name: "Later" }).tap();
      await card(player).waitFor({ state: "detached" });
      assert.ok(await wholeInReach(actions), `${label}: something covers Actions after the second Later`);
    } finally {
      await ops.send({ t: "roll.close", rollIds: [id] });
      await ops.send({ t: "encounter.end" });
      await insets({});
    }
  });

  for (const tool of ["Multi-select", "Ruler"] as const) {
    const label = `480 x 320 at 130% on Thorn's turn with ${tool}`;
    const shot = tool === "Ruler" ? "ruler" : "several";
    test(`18. on the player's own turn in a fight at 480 x 320 at 130%, with a roll put off with Later, End turn and the way back to the card are both whole in reach: ${tool}`, async () => {
      await insets({ side: 47, bottom: 21 });
      const id = uuidv7();
      try {
        await setUp({ width: 480, height: 320, scale: 1.3 });
        if (tool === "Ruler") {
          await player.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Ruler" }).tap();
          await player.getByRole("toolbar", { name: "Ruler options" }).waitFor();
        } else {
          await touch([await cellPoint({ x: 8, y: 6 })]);
          await (await barControl(player.getByRole("dialog", { name: "Thorn actions" }), "Multi-select")).tap();
          await touch([await emptyPoint(player)]);
          await barFrame(player).waitFor({ state: "detached" });
        }
        // Thorn acts first, so once the fight starts End turn stands in the band.
        await ops.send({
          t: "encounter.start",
          entries: [
            { id: uuidv7(), tokenId: run.thorn.id, value: 18 },
            { id: uuidv7(), tokenId: run.goblin.id, value: 15 },
          ],
        });
        await ops.send({ t: "encounter.next" });
        const endTurn = player.locator("header").getByRole("button", { name: "End turn", exact: true });
        await endTurn.waitFor();
        await player.waitForTimeout(300);
        assert.equal(await bandShows(), true, `${label}: the turn band is missing`);
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
        await player.waitForTimeout(400);
        await cardInReach(label, `playerphone-own-turn-card-before-later-${shot}-480x320`);
        await card(player).getByRole("button", { name: "Later" }).tap();
        await card(player).waitFor({ state: "detached" });
        await player.waitForTimeout(300);
        const way = await wayBack(label, /^WIS save: waiting for your roll\./);
        assert.ok(await wholeInReach(endTurn), `${label}: End turn is covered with the way back showing`);
        const options = player.getByRole("toolbar", { name: `${tool === "Ruler" ? "Ruler" : "Select"} options` });
        for (const name of tool === "Ruler" ? ["Keep this ruler on the map", "Clear"] : ["Actions", "Done"]) {
          assert.ok(await wholeInReach(options.getByRole("button", { name, exact: true })), `${label}: ${name} is covered with the way back showing`);
        }
        await shots.take(player, `playerphone-own-turn-way-back-${shot}-480x320`);
        await way.tap();
        await player.waitForTimeout(400);
        assert.ok(await card(player).isVisible(), `${label}: the tap left the card folded`);
      } finally {
        await ops.send({ t: "roll.close", rollIds: [id] });
        await ops.send({ t: "encounter.end" });
        await insets({});
      }
    });
  }

  for (const scale of [1, 1.3]) {
    const label = `480 x 320 at ${Math.round(scale * 100)}% with kept rulers`;
    const shot = `480x320-${Math.round(scale * 100)}`;
    test(`19. with the kept rulers behind their chip and a roll put off with Later, the way back covers no control in the row nor ⋯, and the kept rulers in their pop-up are in reach: ${label}`, async () => {
      await insets({ side: 47, bottom: 21 });
      const id = uuidv7();
      const kept = Array.from({ length: 10 }, () => uuidv7());
      try {
        for (const [i, drawingId] of kept.entries()) {
          await ops.send({
            t: "drawing.create",
            drawing: { id: drawingId, sceneId: run.sceneId, kind: "ruler", points: [1, 1, 2 + i, 1], style: { stroke: "#ffffff", width: 2, opacity: 1 }, ownerId: run.patId, visibility: "all", anchors: [null, null] },
          });
        }
        await setUp({ width: 480, height: 320, scale });
        await player.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Ruler" }).tap();
        const options = player.getByRole("toolbar", { name: "Ruler options" });
        await options.waitFor();
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
        await player.waitForTimeout(400);
        await cardInReach(label, `playerphone-kept-rulers-card-before-later-${shot}`);
        await card(player).getByRole("button", { name: "Later" }).tap();
        await card(player).waitFor({ state: "detached" });
        await player.waitForTimeout(300);
        await wayBack(label, /^WIS save: waiting for your roll\./);
        await shots.take(player, `playerphone-kept-rulers-way-back-${shot}`);
        // Every control in the row, and ⋯, takes a tap with the way back showing.
        const controls = options.locator("[data-options-row] > [data-rvtt-slot] button, [data-rvtt-more] button");
        assert.ok((await controls.count()) > 0, `${label}: the row shows no control`);
        for (let i = 0; i < (await controls.count()); i++) {
          const b = controls.nth(i);
          assert.ok(await wholeInReach(b), `${label}: the way back covers ${(await b.getAttribute("aria-label")) ?? (await b.textContent())}`);
        }
        // The kept rulers in their chip's pop-up, or in ⋯ where the chip waits there, each in reach once the pop-up scrolls to it.
        const chip = options.locator("[data-options-row]").getByRole("button", { name: /^Kept/ });
        if ((await chip.count()) > 0) await chip.tap();
        else await options.getByRole("button", { name: "More options" }).tap();
        const remove = player.getByRole("dialog").getByRole("button", { name: /^Remove the kept ruler/ });
        assert.equal(await remove.count(), kept.length, `${label}: the pop-up lists every kept ruler`);
        for (let i = 0; i < (await remove.count()); i++) {
          const b = remove.nth(i);
          await b.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "nearest" }));
          assert.ok(await wholeInReach(b), `${label}: kept ruler ${i + 1} is out of reach in the pop-up`);
        }
        await player.keyboard.press("Escape");
      } finally {
        await ops.send({ t: "roll.close", rollIds: [id] });
        for (const drawingId of kept) await ops.send({ t: "drawing.delete", drawingId });
        await insets({});
      }
    });
  }

  /** The token bar as drawn: its mode, box, whether it cuts its content short, and how many of its buttons show whole in its scroller. */
  function barFacts(bar: Locator): Promise<{ mode: string | null; top: number; height: number; clipped: boolean; whole: number }> {
    return bar.evaluate((el) => {
      type Box = { top: number; bottom: number; height: number };
      type Node = { getBoundingClientRect(): Box; scrollHeight: number; clientHeight: number; scrollTop: number };
      const frame = el as unknown as Node & { getAttribute(name: string): string | null; querySelector(s: string): Node; querySelectorAll(s: string): ArrayLike<Node> };
      const scroller = frame.querySelector("[data-bar-scroll]");
      const view = scroller.getBoundingClientRect();
      const whole = Array.from(frame.querySelectorAll("button")).filter((b) => {
        const r = b.getBoundingClientRect();
        return r.height > 0 && r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5;
      }).length;
      const r = frame.getBoundingClientRect();
      return { mode: frame.getAttribute("data-bar-mode"), top: r.top, height: r.height, clipped: scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 4, whole };
    });
  }

  /** Conditions enough to make Thorn's bar taller than its smaller size anywhere on a phone. */
  const MANY = ["blinded", "charmed", "deafened", "frightened", "poisoned", "prone", "restrained", "stunned"] as const;

  /**
   * Pans the map so Thorn stands at the window's middle, where his bar gets
   * the least room on either side, and opens it.
   */
  async function openThornAtMiddle(view: { width: number; height: number }): Promise<Locator> {
    const thorn = await cellPoint({ x: 8, y: 6 });
    const from = await emptyPoint(player);
    await touch(along(from, { x: from.x, y: from.y + (view.height / 2 - thorn.y) }, 20));
    await touch([await cellPoint({ x: 8, y: 6 })]);
    const bar = player.getByRole("dialog", { name: "Thorn actions" });
    await bar.waitFor();
    await player.waitForTimeout(300);
    return bar;
  }

  /** Presses Expand on a resting strip and waits for the bar it grows into to hold still. */
  async function expand(bar: Locator): Promise<void> {
    await bar.getByRole("button", { name: "Expand", exact: true }).tap();
    await waitFor("the bar to expand", async () => ((await bar.getAttribute("data-bar-state")) === "expanded" ? true : null));
    await player.waitForTimeout(400);
  }

  for (const view of [
    { width: 390, height: 844 },
    { width: 440, height: 956 },
  ]) {
    const label = `${view.width} x ${view.height}`;
    test(`bs-1. at ${label} Expand, just left of Close, grows Thorn's bar up from the strip's foot to show more of it with Thorn still on the map, Collapse brings the strip back, and a reload opens it resting (docs/design/design-v1-bar-compact.md 5)`, async () => {
      const KEY = "rvtt.tokenBarLarger";
      const target = { characterId: run.thorn.characterId };
      const effects = MANY.map((key) => ({ id: uuidv7(), key }));
      for (const effect of effects) await ops.send({ t: "actor.effect.add", target, effect });
      await setUp({ ...view, scale: 1 });
      let bar = player.getByRole("dialog", { name: "Thorn actions" });
      try {
        bar = await openThornAtMiddle(view);
        const before = await barFacts(bar);
        assert.equal(before.mode, "span", `${label}: the bar does not span`);
        assert.equal(await bar.getAttribute("data-bar-state"), "rest", `${label}: the bar opened expanded`);
        assert.equal(Math.round(before.height), 162, `${label}: the strip is ${before.height} px tall`);

        // Its button keeps the 44 px target and stands just left of Close, in its row.
        const grow = bar.getByRole("button", { name: "Expand", exact: true });
        const close = bar.getByRole("button", { name: "Close", exact: true });
        const [l, c] = [await rectOf(grow), await rectOf(close)];
        assert.ok(l.right - l.left >= 44 - 0.5 && l.bottom - l.top >= 44 - 0.5, `${label}: Expand is under 44 px: ${JSON.stringify(l)}`);
        assert.ok(l.right <= c.left + 0.5 && c.left - l.right <= 8.5, `${label}: Expand is not just left of Close: ${JSON.stringify({ l, c })}`);
        assert.ok(Math.abs(l.top - c.top) <= 1 && Math.abs(l.bottom - c.bottom) <= 1, `${label}: Expand is out of Close's row`);

        await expand(bar);
        const grown = await barFacts(bar);
        assert.ok(grown.height >= before.height + 80, `${label}: Expand grew the bar from ${before.height} to only ${grown.height} px`);
        assert.ok(Math.abs(grown.top + grown.height - (before.top + before.height)) <= 1, `${label}: the expanded bar left the strip's foot`);
        assert.ok(grown.whole > before.whole, `${label}: Expand shows no more of the bar: ${before.whole} buttons whole, then ${grown.whole}`);
        assert.ok(grown.height <= (view.height * 2) / 3 + 2, `${label}: the bar took more than two thirds of the screen: ${grown.height} px`);
        // Thorn stays on the map, clear of the bar, the top bars and the toolbar.
        assert.equal(await hit(await pagePoint(player, playerSocket.state!.scenes[run.sceneId]!.bounds, { x: 8.5, y: 6.5 })), "CANVAS", `${label}: Thorn is out of view`);
        await shots.take(player, `playerphone-bs1-expanded-${view.width}`);

        await bar.getByRole("button", { name: "Collapse", exact: true }).tap();
        await bar.getByRole("button", { name: "Expand", exact: true }).waitFor();
        await player.waitForTimeout(300);
        const back = await barFacts(bar);
        assert.ok(Math.abs(back.top - before.top) <= 1 && Math.abs(back.height - before.height) <= 1, `${label}: Collapse left the bar at ${back.top} + ${back.height}, not ${before.top} + ${before.height}`);

        // Expanded lasts while the bar stays open, and the device never keeps it: a reload opens the strip.
        await expand(bar);
        assert.equal(await player.evaluate((key) => localStorage.getItem(key), KEY), null, `${label}: Expand stored ${KEY}`);
        await setUp({ ...view, scale: 1 });
        bar = await openThornAtMiddle(view);
        assert.equal(await bar.getAttribute("data-bar-state"), "rest", `${label}: after the reload the bar opened expanded`);
        await shots.take(player, `playerphone-bs1-reloaded-${view.width}`);
      } finally {
        if (await bar.isVisible()) await bar.getByRole("button", { name: "Close", exact: true }).tap();
        for (const effect of effects) await ops.send({ t: "actor.effect.remove", target, effectId: effect.id });
      }
    });
  }

  test("bs-2. at 390 x 844 with the bar expanded, a drag of Thorn two cells down, under the bar's cover, hides his bar and shows it again expanded where it stood, at the height it had, and the map moves once to clear him (review BS-O2, D-261024-22, docs/design/design-v1-bar-compact.md 5.3)", async () => {
    const view = { width: 390, height: 844 };
    const target = { characterId: run.thorn.characterId };
    const effects = MANY.map((key) => ({ id: uuidv7(), key }));
    for (const effect of effects) await ops.send({ t: "actor.effect.add", target, effect });
    await setUp({ ...view, scale: 1 });
    let bar = player.getByRole("dialog", { name: "Thorn actions" });
    try {
      bar = await openThornAtMiddle(view);
      await expand(bar);
      const before = await barFacts(bar);
      const cam = await readCamera(player);

      await touch(along(await cellPoint({ x: 8, y: 6 }), await pagePoint(player, playerSocket.state!.scenes[run.sceneId]!.bounds, { x: 8.5, y: 8.5 }), 12));
      await waitFor("Thorn two cells down", () => playerSocket.state?.tokens[run.thorn.id]?.y === 8 || null);
      await bar.waitFor();
      await player.waitForTimeout(700);
      const settled = await readCamera(player);
      const dropped = await barFacts(bar);
      assert.equal(await bar.getAttribute("data-bar-state"), "expanded", "the drop rested the bar");
      // The height worked out at Expand holds, what the drop adds to the content scrolling.
      assert.ok(Math.abs(dropped.top - before.top) <= 0.5 && Math.abs(dropped.height - before.height) <= 0.5, `the bar moved from ${before.top} + ${before.height} to ${dropped.top} + ${dropped.height}`);
      // Dropped under the bar's cover, Thorn is cleared of the expanded bar's top by one move of the map.
      assert.ok(cam && settled && settled.y !== cam.y, `the drop under the bar moved no map: ${JSON.stringify({ cam, settled })}`);
      const foot = await pagePoint(player, playerSocket.state!.scenes[run.sceneId]!.bounds, { x: 8.5, y: 9 });
      assert.ok(foot.y + 30 <= dropped.top + 0.5, `Thorn's label meets the bar after the drop: ${foot.y} against ${dropped.top}`);
      await player.waitForTimeout(500);
      const later = await readCamera(player);
      assert.ok(settled && later && later.y === settled.y && Math.abs((await barFacts(bar)).top - dropped.top) <= 0.5, "the map or the bar moved after the drop settled");
    } finally {
      if (await bar.isVisible()) await bar.getByRole("button", { name: "Close", exact: true }).tap();
      for (const effect of effects) await ops.send({ t: "actor.effect.remove", target, effectId: effect.id });
      await ops.send({ t: "token.move", tokenId: run.thorn.id, x: 8, y: 6 });
    }
  });

  test("bs-3. at 390 x 844 with Thorn's bar expanded, a tap on another token opens its bar expanded, Collapse rests it with the map where it stood, Multi-select pressed in the expanded bar rests it, and expanded again, the group's bar as Multi-select gathers the other token stays expanded, as does Thorn's as it lets go (reviews LP19-BS-1 and LP19-OPUS-4, D-261024-22, docs/design/design-v1-bar-compact.md 5.3)", async () => {
    const view = { width: 390, height: 844 };
    const target = { characterId: run.thorn.characterId };
    const effects = MANY.map((key) => ({ id: uuidv7(), key }));
    // A second token of Thorn's, a cell east of him, with his conditions and so his tall bar.
    const echo = uuidv7();
    for (const effect of effects) await ops.send({ t: "actor.effect.add", target, effect });
    await ops.send({ t: "token.create", token: { id: echo, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "pc", name: "Echo", x: 9, y: 6, disposition: "ally", actor: { ref: run.thorn.characterId } } });
    await setUp({ ...view, scale: 1 });
    let bar = player.getByRole("dialog", { name: "Thorn actions" });
    const echoBar = player.getByRole("dialog", { name: "Echo actions" });
    const groupBar = player.getByRole("dialog", { name: "2 selected tokens" });
    const done = player.getByRole("toolbar", { name: "Select options" }).getByRole("button", { name: "Done", exact: true });
    const state = (frame: Locator) => frame.getAttribute("data-bar-state");
    try {
      bar = await openThornAtMiddle(view);
      const before = await barFacts(bar);
      await expand(bar);
      const grown = await barFacts(bar);
      assert.ok(grown.height >= before.height + 80, `Expand grew Thorn's bar from ${before.height} to only ${grown.height} px`);

      // Echo, beside him, opens expanded, as tall as Thorn's, since its content is his.
      await touch([await cellPoint({ x: 9, y: 6 })]);
      await echoBar.waitFor();
      await player.waitForTimeout(500);
      assert.equal(await state(echoBar), "expanded", "Echo's bar opened resting");
      const opened = await barFacts(echoBar);
      assert.ok(Math.abs(opened.height - grown.height) <= 1, `Echo's bar opened at ${opened.height} px, not Thorn's expanded ${grown.height}`);
      await shots.take(player, "playerphone-bs3-echo-expanded");

      // Its Collapse rests it, the map left where it stands.
      const cam = await readCamera(player);
      await echoBar.getByRole("button", { name: "Collapse", exact: true }).tap();
      await echoBar.getByRole("button", { name: "Expand", exact: true }).waitFor();
      await player.waitForTimeout(300);
      const now = await readCamera(player);
      assert.ok(now && cam && Math.abs(now.y - cam.y) <= 0.5, `Collapse on Echo's bar moved the map from ${cam?.y} to ${now?.y}`);
      const back = await barFacts(echoBar);
      assert.ok(Math.abs(back.height - before.height) <= 1, `Collapse left Echo's bar at ${back.height} px, not ${before.height}`);

      // Thorn again, expanded, then Multi-select gathers Echo: the group's bar stays expanded, and so does Thorn's as Multi-select lets go of Echo.
      await touch([await cellPoint({ x: 8, y: 6 })]);
      await bar.waitFor();
      await player.waitForTimeout(500);
      await expand(bar);
      // Multi-select's options row lifts the bar by its height and leaves the map where it stands (docs/design/design-v1-bar-compact.md 3.2), and a drag on the map selects in Multi-select, so the map is panned up first, as a player would, Echo clear of the lifted bar.
      const echoAt = await pagePoint(player, playerSocket.state!.scenes[run.sceneId]!.bounds, { x: 9.5, y: 6.5 });
      const top = (await barFacts(bar)).top;
      if (echoAt.y > top - 120) await panBy(Math.min(echoAt.y, top - 8), top - 120 - echoAt.y);
      await (await barControl(bar, "Multi-select")).tap();
      // Pressed in the expanded bar, Multi-select rests it, so the map is free for gathering. Expanded again, the state carries through the gathering.
      await waitFor("Multi-select to rest Thorn's bar", async () => ((await state(bar)) === "rest" ? true : null), 3_000);
      await expand(bar);
      await touch([await cellPoint({ x: 9, y: 6 })]);
      await groupBar.waitFor();
      await player.waitForTimeout(500);
      assert.equal(await state(groupBar), "expanded", "the group's bar opened resting");
      await shots.take(player, "playerphone-bs3-group-expanded");
      await touch([await cellPoint({ x: 9, y: 6 })]);
      await groupBar.waitFor({ state: "detached" });
      await bar.waitFor();
      await player.waitForTimeout(500);
      assert.equal(await state(bar), "expanded", "Thorn's bar rested as Multi-select let go of Echo");
      await shots.take(player, "playerphone-bs3-let-go-expanded");
    } finally {
      for (const b of [bar, echoBar, groupBar]) if (await b.isVisible()) await b.getByRole("button", { name: /^(Close|Deselect all)$/ }).tap();
      if (await done.isVisible()) await done.tap();
      await ops.send({ t: "token.delete", tokenId: echo });
      for (const effect of effects) await ops.send({ t: "actor.effect.remove", target, effectId: effect.id });
    }
  });

  /** Pans the map with one finger by `dy`, from a point at height `y` on the window's left edge, past the scene's and left of an upright bar, which is empty map. */
  async function panBy(y: number, dy: number): Promise<void> {
    const from = { x: 4, y };
    assert.equal(await hit(from), "CANVAS", `the map does not take the pan at ${from.x},${from.y}`);
    await touch(along(from, { x: from.x, y: from.y + dy }, 12));
    await player.waitForTimeout(400);
  }

  /** The DM's whisper to Pat, and its toast once it shows. */
  async function whisperToPat(text: string): Promise<Locator> {
    await ops.send({ t: "log.whisper", to: [run.patId], text });
    const toast = player.locator("[data-toast]").filter({ hasText: text }).first();
    await toast.waitFor();
    await player.waitForTimeout(300);
    return toast;
  }

  test("fu24r1-own. at 390 x 844 a whisper keeps above Thorn's expanded bar and stays where it is when another token's bar opens, expanded or after Close as the strip: an upright phone's bar never hangs over the toasts (review FU24-OPUS-1, docs/design/design-v1-bar-compact.md 3.5)", async () => {
    const view = { width: 390, height: 844 };
    const target = { characterId: run.thorn.characterId };
    const effects = MANY.map((key) => ({ id: uuidv7(), key }));
    // A scout on Thorn's row, whose bar for Pat is short.
    const scout = uuidv7();
    for (const effect of effects) await ops.send({ t: "actor.effect.add", target, effect });
    await ops.send({ t: "token.create", token: { id: scout, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Scout", x: 11, y: 6, disposition: "hostile", actor: { inline: actor(7) } } });
    await waitFor("the scout on the player's map", () => playerSocket.state?.tokens[scout]);
    await setUp({ ...view, scale: 1 });
    const bar = player.getByRole("dialog", { name: "Thorn actions" });
    const scoutBar = player.getByRole("dialog", { name: "Scout actions" });
    try {
      for (const way of ["tap", "close"] as const) {
        await touch([await cellPoint({ x: 8, y: 6 })]);
        await bar.waitFor();
        await expand(bar);
        const head = await rectOf(bar.locator("[data-sticky-header]"));
        const toast = await whisperToPat(`Above Thorn's header, then ${way}.`);
        const placed = await rectOf(toast);
        assert.ok(!intersects(placed, head) && placed.bottom <= head.top, `${way}: the whisper ${JSON.stringify(placed)} meets Thorn's header ${JSON.stringify(head)}`);
        if (way === "close") {
          await bar.getByRole("button", { name: "Close", exact: true }).tap();
          await bar.waitFor({ state: "detached" });
        }
        await touch([await cellPoint({ x: 11, y: 6 })]);
        await scoutBar.waitFor();
        await player.waitForTimeout(700);
        assert.equal(await scoutBar.getAttribute("data-bar-state"), way === "tap" ? "expanded" : "rest", `${way}: the scout's bar`);
        const other = await rectOf(scoutBar);
        assert.ok(!intersects(placed, other), `${way}: the scout's bar ${JSON.stringify(other)} meets the whisper ${JSON.stringify(placed)}`);
        const now = await rectOf(toast);
        assert.ok(Math.abs(now.top - placed.top) < 0.5, `${way}: the whisper went from ${placed.top} to ${now.top} as the scout's bar opened`);
        await shots.take(player, `playerphone-fu24r1-own-${way}`);
        await toast.tap();
        await toast.waitFor({ state: "detached" });
        await scoutBar.getByRole("button", { name: "Close", exact: true }).tap();
        await scoutBar.waitFor({ state: "detached" });
      }
    } finally {
      for (const b of [bar, scoutBar]) if (await b.isVisible()) await b.getByRole("button", { name: "Close", exact: true }).tap();
      await ops.send({ t: "token.delete", tokenId: scout });
      for (const effect of effects) await ops.send({ t: "actor.effect.remove", target, effectId: effect.id });
    }
  });

  test("fu24r1-pan. at 390 x 844 a one-finger pan long after the bar opened and a whisper came leaves the strip, the expanded bar's header and the whisper where they stand (review FU24-OPUS-3, docs/design/design-v1-bar-compact.md 3.1)", async () => {
    const view = { width: 390, height: 844 };
    await setUp({ ...view, scale: 1 });
    const bar = player.getByRole("dialog", { name: "Thorn actions" });
    try {
      await touch([await cellPoint({ x: 8, y: 6 })]);
      await bar.waitFor();
      for (const resting of [true, false]) {
        if (!resting) await expand(bar);
        await player.waitForTimeout(400);
        const before = await rectOf(bar);
        const toast = await whisperToPat(resting ? "Watch the stairs." : "Mind the gap.");
        const placed = await rectOf(toast);
        assert.ok(placed.bottom <= before.top, `the whisper ${JSON.stringify(placed)} meets the bar ${JSON.stringify(before)}`);
        // Past the bar's opening and the whisper's first moments.
        await player.waitForTimeout(900);
        await panBy(Math.min(before.top - 60, placed.bottom + 60), 40);
        assert.deepEqual(await rectOf(bar), before, `${resting ? "the strip" : "the expanded bar"} moved with the pan`);
        const now = await rectOf(toast);
        assert.ok(Math.abs(now.top - placed.top) < 0.5, `the whisper went from ${placed.top} to ${now.top} with the pan`);
        await shots.take(player, `playerphone-fu24r1-pan-${resting ? "rest" : "expanded"}`);
        await toast.tap();
        await toast.waitFor({ state: "detached" });
      }
    } finally {
      if (await bar.isVisible()) await bar.getByRole("button", { name: "Close", exact: true }).tap();
    }
  });

  /** How much of an element's height a finger down its middle meets, 0 to 1. */
  async function shownShare(el: Locator): Promise<number> {
    return el.evaluate((node) => {
      const n = node as unknown as { contains(o: unknown): boolean; getBoundingClientRect(): { left: number; top: number; width: number; height: number } };
      const page = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): unknown } }).document;
      const b = n.getBoundingClientRect();
      return [...Array(20).keys()].filter((i) => n.contains(page.elementFromPoint(b.left + b.width / 2, b.top + ((i + 0.5) * b.height) / 20))).length / 20;
    });
  }

  test("fe-notices-3. a whisper that comes over an open roll request shows whole above it at 320 x 568 and at 390 x 844 at 200%, and where the request reaches the screen's top, at 320 x 568 at 130%, it waits and shows once the request is put off, and a whisper that stands before a request folds to its row goes under the row (LP94-NOTICE-1)", async () => {
    const id = uuidv7();
    // No stat block, so the card keeps its bonus fields and stands tall.
    await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { stats: null } });
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }, { ability: "str" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
    const card = player.getByRole("dialog", { name: CARD }).filter({ visible: true }).first();
    const folded = player.getByRole("button", { name: /^Roll asked:/ }).filter({ visible: true }).first();
    let folds = 0;
    const late = uuidv7();
    try {
      for (const view of [{ width: 320, height: 568, scale: 1 }, { ...PORTRAIT, scale: 2 }, { width: 320, height: 568, scale: 1.3 }]) {
        const at = `${view.width}-${view.scale * 100}`;
        await setUp(view);
        await card.or(folded).first().waitFor();
        if (!(await card.isVisible())) {
          // Its row keeps its place and its words, and a whisper that comes goes under it.
          const row = await rectOf(folded);
          const under = await whisperToPat(`Under the row at ${at}.`);
          await player.waitForTimeout(700);
          await shots.take(player, `fe-notices-request-row-${at}`);
          assert.deepEqual(await rectOf(folded), row, `${at}: the row moved for the whisper`);
          assert.ok((await rectOf(under)).top >= row.bottom, `${at}: the whisper stands under the row`);
          assert.deepEqual([await shownShare(folded), await shownShare(under)], [1, 1], `${at}: a part of the row or the whisper is covered`);
          // The other way round: the whisper stands first, and goes under the row as the request folds.
          await ops.send({ t: "roll.close", rollIds: [id] });
          await folded.waitFor({ state: "detached" });
          await waitFor("the whisper's time to run out", async () => (await player.locator("[data-toast]").count()) === 0 || null, 40_000);
          const first = await whisperToPat(`Before the row at ${at}.`);
          const alone = await rectOf(first);
          // Past the moment in which a toast counts as new and makes way for any card (Room.tsx cardWaitMs).
          await player.waitForTimeout(1_000);
          await ops.send({ t: "roll.ask", request: { id: late, test: { kind: "save", choices: [{ ability: "dex" }, { ability: "str" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
          await folded.waitFor();
          await player.waitForTimeout(700);
          await shots.take(player, `fe-notices-request-row-late-${at}`);
          assert.deepEqual(await rectOf(folded), row, `${at}: the row does not stand at its place over the whisper that came first`);
          assert.ok(alone.top < row.bottom && (await rectOf(first)).top >= row.bottom, `${at}: the whisper that came first did not go under the row`);
          assert.deepEqual([await shownShare(folded), await shownShare(first)], [1, 1], `${at}: a part of the row or the whisper that came first is covered`);
          folds++;
          await folded.tap();
        }
        await card.waitFor();
        const text = `Over the request at ${at}.`;
        const toast = player.locator("[data-toast]").filter({ hasText: text }).first();
        await ops.send({ t: "log.whisper", to: [run.patId], text });
        const high = (await rectOf(card)).top < 48 * view.scale;
        if (high) {
          // Longer than a toast lasts, so one whose time ran unseen would be gone.
          await player.waitForTimeout(6_000);
          assert.equal(await toast.count(), 0, `${at}: the whisper is drawn with no place for it`);
          await shots.take(player, `fe-notices-request-${at}`);
          await card.getByRole("button", { name: "Later" }).tap();
        }
        await toast.waitFor();
        await player.waitForTimeout(300);
        await shots.take(player, `fe-notices-request-${at}${high ? "-later" : ""}`);
        assert.equal(await shownShare(toast), 1, `${at}: a part of the whisper is covered`);
        if (!high) assert.ok((await rectOf(toast)).bottom <= (await rectOf(card)).top, `${at}: the whisper ${JSON.stringify(await rectOf(toast))} lies over the request ${JSON.stringify(await rectOf(card))}`);
        else assert.equal(view.scale, 1.3, `${at}: the request reaches the screen's top`);
      }
      assert.ok(folds > 0, "at one size the request folds to its row");
    } finally {
      await ops.send({ t: "roll.close", rollIds: [id, late] });
    }
  });

  test("fe-notices-4. toasts that stood under a Death save go into the free room above a token bar that opens once the card is gone, and one that comes with both open takes the row over the top bar: at 390 x 844 and 320 x 568 (TOAST-KEEPS-PLACE)", async () => {
    const target = { characterId: run.thorn.characterId };
    const hp = playerSocket.state!.characters[run.thorn.characterId]!.actor!.hp.cur;
    const moss = { id: uuidv7(), tokenId: uuidv7() };
    await ops.send({ t: "character.create", character: { id: moss.id, name: "Moss", size: "medium", ownerIds: [run.patId], actor: actor(9) } });
    await ops.send({ t: "token.create", token: { id: moss.tokenId, sceneId: run.sceneId, size: "medium", kind: "pc", name: "Moss", x: 11, y: 18, visibility: "all", disposition: "ally", actor: { ref: moss.id } } });
    const bar = player.getByRole("dialog", { name: "Moss actions" });
    const save = player.locator('[data-alert="deathSave"]').filter({ visible: true });
    try {
      for (const view of [{ ...PORTRAIT, scale: 1 }, { width: 320, height: 568, scale: 1 }]) {
        await setUp(view);
        newEntryIds();
        await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: moss.tokenId, value: 18 }, { id: run.thorn.entryId, tokenId: run.thorn.id, value: 10 }] });
        await ops.send({ t: "encounter.next" });
        await ops.send({ t: "actor.hp", target, change: { kind: "damage", amount: hp } });
        await player.locator("[data-rvtt-life-notice]").getByRole("button", { name: /^OK/ }).tap();
        await ops.send({ t: "encounter.next" });
        await save.waitFor();
        const under = await whisperToPat("Hold on.");
        const card = await rectOf(save);
        assert.ok((await rectOf(under)).top >= card.bottom, "the whisper stands under the card");
        // A mouse over a toast holds its time, so the step's own waits never end it.
        await under.dispatchEvent("pointerenter");
        await ops.send({ t: "actor.hp", target, change: { kind: "heal", amount: hp } });
        await save.waitFor({ state: "detached" });
        // On the small phone the map is so low that the toast can lie over any token on it.
        const find = player.getByRole("button", { name: "Find my token" });
        for (let press = 0; press < 2 && (await bar.count()) === 0; press++) {
          await find.tap();
          await player.getByRole("dialog", { name: /^(Moss|Thorn) actions$/ }).waitFor();
        }
        await bar.waitFor();
        if ((await bar.getAttribute("data-bar-state")) === "rest") await expand(bar);
        await player.waitForTimeout(400);
        await shots.take(player, `fe-notices-bar-${view.width}`);
        const open = await rectOf(bar);
        assert.ok((await player.locator("[data-toast]").count()) > 0, "a toast still shows");
        for (const toast of await player.locator("[data-toast]").all()) {
          const at = await rectOf(toast);
          assert.ok(at.bottom <= open.top && at.top >= 0, `${view.width}: a toast ${JSON.stringify(at)} meets the open bar ${JSON.stringify(open)}`);
          assert.equal(await shownShare(toast), 1, `${view.width}: a part of a toast is covered`);
        }
        await ops.send({ t: "actor.hp", target, change: { kind: "damage", amount: hp } });
        await player.locator("[data-rvtt-life-notice]").getByRole("button", { name: /^OK/ }).tap();
        await player.waitForTimeout(700);
        const late = await whisperToPat("And again.");
        await shots.take(player, `fe-notices-bar-card-${view.width}`);
        const at = await rectOf(late);
        assert.ok(!intersects(at, await rectOf(bar)), `${view.width}: the whisper ${JSON.stringify(at)} meets the open bar`);
        if (await save.count()) assert.ok(!intersects(at, await rectOf(save)), `${view.width}: the whisper ${JSON.stringify(at)} meets the card`);
        await late.dispatchEvent("pointerenter");
        await bar.getByRole("button", { name: "Close", exact: true }).tap();
        await bar.waitFor({ state: "detached" });
        await save.waitFor();
        await player.waitForTimeout(400);
        await shots.take(player, `fe-notices-bar-closed-${view.width}`);
        assert.ok((await rectOf(late)).top >= (await rectOf(save)).bottom, `${view.width}: with the bar gone the whisper leaves the row for its place under the card, as one that comes now`);
        await ops.send({ t: "actor.hp", target, change: { kind: "heal", amount: hp } });
        await ops.endFight();
      }
    } finally {
      await ops.endFight();
      await ops.send({ t: "character.delete", characterId: moss.id });
      const now = playerSocket.state!.characters[run.thorn.characterId]!.actor!.hp.cur;
      if (now < hp) await ops.send({ t: "actor.hp", target, change: { kind: "heal", amount: hp - now } });
    }
  });

  test("fe-notices-5. Dismiss all stands under three toasts and not under two, lines up at every size, and one press takes them all away, and where a small phone has no room for three whispers and their Reply it stays away (TOASTS-TAPPED-FAST)", async () => {
    const all = player.getByRole("button", { name: "Dismiss all", exact: true });
    const toasts = player.locator("[data-toast]");
    const off: string[] = [];
    for (const view of [{ width: 1440, height: 900 }, PORTRAIT, { width: 320, height: 568 }].flatMap((size) => [1, 1.3].map((scale) => ({ ...size, scale })))) {
      const at = `${view.width}-${view.scale * 100}`;
      await setUp(view);
      for (const n of [1, 2]) await whisperToPat(`Whisper ${n} at ${at}.`);
      if (await all.count()) off.push(`${at}: it stands under two`);
      await whisperToPat(`Whisper 3 at ${at}.`);
      if (view.width === 320 && view.scale === 1.3) {
        // The oldest made way, so there are two again, and nothing lies over them.
        assert.equal(await toasts.count(), 2, `${at}: the whispers that fit`);
        assert.equal(await all.count(), 0, `${at}: it stands under two whispers`);
        for (const toast of await toasts.all()) if ((await shownShare(toast)) !== 1) off.push(`${at}: a part of a whisper is covered`);
        await shots.take(player, `fe-notices-whispers-${at}`);
        await waitFor("the whispers' time to run out", async () => (await toasts.count()) === 0 || null, 40_000);
        // Rolls have no Reply, so three of them fit.
        for (const n of [1, 2, 3]) {
          await ops.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d4", label: `Roll ${n}` }] });
          await waitFor(`roll ${n}`, async () => (await toasts.count()) === n || null);
        }
      }
      await all.waitFor();
      await pressSettled();
      await shots.take(player, `fe-notices-dismiss-all-${at}`);
      const button = await rectOf(all);
      for (const toast of await toasts.all()) if (intersects(await rectOf(toast), button)) off.push(`${at}: it meets a toast`);
      if ((await shownShare(all)) !== 1) off.push(`${at}: a part of it is covered`);
      off.push(...alignmentLines(await measureAlignment(all), `Dismiss all at ${at}`));
      await player.mouse.click((button.left + button.right) / 2, (button.top + button.bottom) / 2);
      await waitFor(`no toast at ${at}`, async () => ((await toasts.count()) === 0 && (await all.count()) === 0) || null);
    }
    assert.deepEqual(off, []);
    await setUp({ ...PORTRAIT, scale: 1 });
    // A finger there as it comes meant the map, so a press in its first half second leaves the toasts. The page refuses that click before anybody hears it, so the press is timed as it goes down.
    for (const n of [1, 2]) await whisperToPat(`Whisper ${n} under a finger.`);
    const came = player.evaluate<number>(`new Promise((done) => { const look = () => (document.querySelector("[data-rvtt-dismiss-all]") ? done(performance.now()) : requestAnimationFrame(look)); look(); })`);
    const pressed = player.evaluate<number>(`new Promise((done) => addEventListener("pointerdown", (e) => done(e.timeStamp), { capture: true, once: true }))`);
    await ops.send({ t: "log.whisper", to: [run.patId], text: "Whisper 3 under a finger." });
    const since = await came;
    const early = await rectOf(all);
    await player.mouse.click((early.left + early.right) / 2, (early.top + early.bottom) / 2);
    const after = (await pressed) - since;
    await player.waitForTimeout(100);
    // A machine too slow to press in time shows nothing here.
    if (after < RISEN_MS - 50) assert.equal(await toasts.count(), 3, `the press ${Math.round(after)} ms after it came took them`);
    await waitFor("the toasts' time to run out", async () => (await toasts.count()) === 0 || null);
    // With the keyboard it works as well, and focus never falls to the page.
    for (const n of [1, 2, 3]) await whisperToPat(`Whisper ${n} by key.`);
    await all.focus();
    await player.keyboard.press("Enter");
    await waitFor("no toast after Enter", async () => (await toasts.count()) === 0 || null);
    assert.notEqual(await player.evaluate("document.activeElement.tagName"), "BODY");
  });

  test("bc-a1. a reload whose sheet mark sits on the room's own history entry, with Home behind it, keeps the room and shows Connected, and the mark is gone (lib/backClose.ts)", async () => {
    // The race on purpose: a sheet's Back entry written over the room's own entry as a reload begins.
    const room = `${server.origin}/r/${run.roomId}`;
    await player.goto(`${server.origin}/`);
    await player.goto(room);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await player.evaluate(() => {
      const h = (globalThis as unknown as { history: { state: unknown; replaceState(data: unknown, unused: string): void } }).history;
      h.replaceState({ ...((h.state as object | null) ?? {}), rvttOverlay: true }, "");
    });
    await player.reload();
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.equal(new URL(player.url()).pathname.replace("-", ""), `/r/${run.roomId}`, "the reload left the room");
    const mark = await player.evaluate(() => ((globalThis as unknown as { history: { state: Record<string, unknown> | null } }).history.state ?? {}).rvttOverlay ?? null);
    assert.equal(mark, null, "the mark stayed");
    // With the mark gone, Back leaves the room at once, for Home.
    await player.goBack();
    await player.getByRole("button", { name: "Create room" }).waitFor();
    await player.goto(room);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("qe-1. Find my token selects Pat's token and opens its bar, a second press goes on to his next token and opens its bar, and in Multi-select it adds the token and opens the bar without taking one out", async () => {
    await ops.send({ t: "character.create", character: { id: qe.wren.characterId, name: "Wren", size: "medium", ownerIds: [run.patId], actor: actor(18) } });
    await ops.send({ t: "token.create", token: { id: qe.wren.id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "pc", name: "Wren", x: 3, y: 3, disposition: "ally", actor: { ref: qe.wren.characterId } } });
    await waitFor("Wren on Pat's map", () => playerSocket.state?.tokens[qe.wren.id]);
    await setUp({ ...PORTRAIT, scale: 1 });
    // Find goes through Pat's tokens of one kind by id (features/find/findToken.ts).
    const order = [
      { id: run.thorn.id, name: "Thorn" },
      { id: qe.wren.id, name: "Wren" },
    ].sort((a, b) => (a.id < b.id ? -1 : 1));
    const find = player.getByRole("button", { name: "Find my token" });
    for (const [i, want] of [...order, order[0]!].entries()) {
      await find.tap();
      const bar = player.getByRole("dialog", { name: `${want.name} actions` });
      await bar.waitFor();
      const other = order.find((o) => o.id !== want.id)!;
      assert.equal(await player.getByRole("dialog", { name: `${other.name} actions` }).count(), 0, `press ${i + 1}: ${other.name}'s bar stayed open`);
      if (i === 0) await shots.take(player, "qe-1-find-opens-bar");
    }

    // In Multi-select a press adds the next token and never takes one out: the group keeps both, and the bar opens on a token the group already held with the bar hidden.
    await (await barControl(player.getByRole("dialog", { name: `${order[0]!.name} actions` }), "Multi-select")).tap();
    await find.tap();
    const group = player.getByRole("dialog", { name: "2 selected tokens" });
    await group.waitFor();
    // Off the bar, where the map shows, as step 10 hides it.
    await player.waitForTimeout(200);
    await touch([await emptyPoint(player)]);
    await barFrame(player).waitFor({ state: "detached" });
    const options = player.getByRole("toolbar", { name: "Select options" });
    await options.getByText("2 selected.", { exact: true }).filter({ visible: true }).waitFor();
    // The next press finds the token the group already holds: a tap's toggle would take it out and leave the bar hidden, so the group's bar never came.
    await find.tap();
    await group.waitFor();
    await shots.take(player, "qe-1-find-in-multi-select");
    await options.getByRole("button", { name: "Done", exact: true }).tap();
    await barFrame(player).waitFor({ state: "detached" });
    await ops.send({ t: "token.delete", tokenId: qe.wren.id });
    await waitFor("Wren gone from Pat's map", () => (playerSocket.state?.tokens[qe.wren.id] ? null : true));
  });

  test("qe-2. on Pat's own turn End turn also stands at the right end of Thorn's own bar, two-lined at 130%, and in the expanded bar: two presses there and on the strip send one Next, and it leaves once the turn moves on", async () => {
    newEntryIds();
    await ops.send({ t: "encounter.start", entries: [{ id: run.goblin.entryId, tokenId: run.goblin.id, value: 18 }, { id: run.thorn.entryId, tokenId: run.thorn.id, value: 15 }] });
    await ops.send({ t: "encounter.next" });
    try {
      // The goblin's turn: Thorn's bar offers no End turn.
      await setUp({ ...PORTRAIT, scale: 1 });
      await player.getByRole("button", { name: "Find my token" }).tap();
      const bar = player.getByRole("dialog", { name: "Thorn actions" });
      await bar.waitFor();
      assert.equal(await bar.getByRole("button", { name: /End turn$/ }).count(), 0, "End turn on Thorn's bar on the goblin's turn");
      await ops.send({ t: "encounter.next" });
      await waitFor("Thorn's turn on Pat's page", () => playerSocket.state?.encounter?.activeEntryId === run.thorn.entryId || null);

      const own = bar.getByRole("button", { name: /End turn$/ });
      await own.waitFor();
      const ownBox = (await own.boundingBox())!;
      const barBox = (await bar.boundingBox())!;
      assert.ok(barBox.x + barBox.width - (ownBox.x + ownBox.width) <= 24, `End turn stands ${Math.round(barBox.x + barBox.width - ownBox.x - ownBox.width)} px short of the bar's right end`);
      assert.ok(await wholeInReach(own), "the bar's End turn takes no tap");
      await shots.take(player, "qe-2-end-turn-own-bar");

      // The turn that the DM began takes no press for its first half second.
      await pressSettled();
      // One wait for both buttons: the second press while the first waits sends nothing more.
      const sentBefore = nextsSent();
      await player.evaluate(() => {
        type B = { click(): void; textContent: string | null };
        const d = (globalThis as unknown as { document: { querySelector(s: string): { querySelectorAll(s: string): ArrayLike<B> } | null } }).document;
        const ends = (root: { querySelectorAll(s: string): ArrayLike<B> } | null) => Array.from(root?.querySelectorAll("button") ?? []).filter((b) => (b.textContent ?? "").trim().endsWith("End turn"));
        const inBar = ends(d.querySelector('[role="dialog"][data-bar-mode]'))[0];
        const inStrip = ends(d.querySelector("header"))[0];
        inBar?.click();
        inStrip?.click();
      });
      await waitFor("the goblin's turn", () => dmSocket.state?.encounter?.activeEntryId === run.goblin.entryId || null);
      await player.waitForTimeout(500);
      assert.equal(nextsSent() - sentBefore, 1, "two presses on the bar's and the strip's End turn sent more than one Next");
      assert.equal(dmSocket.state?.encounter?.activeEntryId, run.goblin.entryId, "the turn moved past the goblin");
      await own.waitFor({ state: "detached" });

      // Two lines at 130%, and the expanded bar's play row ends in it too.
      await ops.send({ t: "encounter.next" });
      await setUp({ ...PORTRAIT, scale: 1.3 });
      await player.getByRole("button", { name: "Find my token" }).tap();
      await bar.waitFor();
      const stacked = bar.getByRole("button", { name: /End turn$/ });
      await stacked.waitFor();
      assert.ok(await wholeInReach(stacked), "the two-line End turn takes no tap at 130%");
      await shots.take(player, "qe-2-end-turn-own-bar-130");
      await expandBar(bar);
      const expanded = bar.getByRole("button", { name: /End turn$/ });
      await expanded.scrollIntoViewIfNeeded();
      assert.ok(await wholeInReach(expanded), "the expanded bar's End turn takes no tap");
      await shots.take(player, "qe-2-end-turn-expanded-130");
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
    }
    await barFrame(player).getByRole("button", { name: "Close", exact: true }).first().tap().catch(() => {});
    await setUp({ ...PORTRAIT, scale: 1 });
  });

  test("lp32-1. an opened turn card on an upright phone stops above the bar a Fill chip opened, so the bar's Apply and End turn take a tap: Pat's own card at 390 x 844 and 320 x 568 at 100% and 130%, and a monster's card on the DM's phone over a token's bar (LP32-B-CARD-1)", async () => {
    const warrior = { id: uuidv7(), entryId: uuidv7() };
    const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
    await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { level: 5, stats: THORN_WEAPONS } });
    await ops.send({ t: "token.create", token: { id: warrior.id, sceneId: run.sceneId, kind: "monster", name: "Goblin Warrior", size: "small", x: 9, y: 6, visibility: "all", disposition: "hostile", actor: { inline: block } } });
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    newEntryIds();
    await ops.send({ t: "encounter.start", entries: [{ id: run.thorn.entryId, tokenId: run.thorn.id, value: 18 }, { id: warrior.entryId, tokenId: warrior.id, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("Thorn's turn on Pat's page", () => playerSocket.state?.encounter?.activeEntryId === run.thorn.entryId || null);
    const off: string[] = [];
    let phone: BrowserContext | null = null;
    try {
      for (const view of [{ ...PORTRAIT, scale: 1 }, { ...PORTRAIT, scale: 1.3 }, { width: 320, height: 568, scale: 1 }, { width: 320, height: 568, scale: 1.3 }]) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(view);
        const card = player.locator('[data-alert="turn"]');
        await card.getByRole("button", { name: "Show Thorn's turn" }).tap();
        const attacks = card.getByRole("group", { name: "Thorn's attacks" });
        for (const weapon of ["Handaxe", "Longsword"]) {
          const lines = (playerSocket.state?.log ?? []).length;
          await attacks.getByRole("button", { name: new RegExp(`^Damage, ${weapon}`) }).tap();
          await waitFor(`${weapon} damage in the log`, () => ((playerSocket.state?.log ?? []).slice(lines).some((l) => l.data?.type === "dice" && l.data.by === run.patId) ? true : null));
        }
        const chip = attacks.getByRole("button", { name: /^Fill \d+ Slashing damage for Goblin Warrior$/ }).first();
        await chip.waitFor();
        // Two rolls' chips may have just come, and one takes no press just after.
        await pressSettled();
        await shots.take(player, `lp32-1-pat-card-rolled-${view.width}-${Math.round(view.scale * 100)}`);
        await chip.tap();
        const bar = player.getByRole("dialog", { name: "Goblin Warrior actions" });
        await bar.waitFor();
        await waitFor(`the entry filled at ${at}`, async () => (/^\d+$/.test(await bar.getByLabel("HP change", { exact: true }).first().inputValue()) ? true : null));
        await shots.take(player, `lp32-1-pat-bar-filled-${view.width}-${Math.round(view.scale * 100)}`);
        const pat = await overBar(card, bar);
        if (pat > 0.5) off.push(`${at}: the open card stands ${pat} px over the bar`);
        if (!(await wholeInReach(hpApply(bar)))) off.push(`${at}: the bar's Apply is under the card`);
        const end = bar.getByRole("button", { name: /End turn$/ });
        if ((await end.count()) > 0 && !(await wholeInReach(end))) off.push(`${at}: the bar's End turn is under the card`);
        off.push(...alignmentLines(await measureAlignment(card), `Pat's open turn card over the bar at ${at}`));
        off.push(...alignmentLines(await measureAlignment(bar), `the bar a Fill opened at ${at}`));
        // A click from script: before the fix the card stood over the Close too.
        await bar.getByRole("button", { name: "Close", exact: true }).first().dispatchEvent("click");
      }

      // The DM's phone, on the warrior's turn: its card opened and rolled, and Thorn's bar opened from the map.
      await ops.send({ t: "encounter.next" });
      phone = await browser.newContext({ viewport: PORTRAIT, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await phone.addCookies(await dmContext.cookies(server.origin));
      const page = await phone.newPage();
      const phoneConsole = new ConsoleWatch("dm-phone");
      phoneConsole.attach(page);
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      // Thorn's bar first, while the card is still folded to its row and leaves his cell clear.
      await tapCell(page, dmSocket.state!.scenes[run.sceneId]!.bounds, { x: 8, y: 6 });
      const bar = page.getByRole("dialog", { name: "Thorn actions" });
      await bar.waitFor();
      const card = page.locator('[data-alert="turn"]');
      await card.getByRole("button", { name: "Show Goblin Warrior's turn" }).tap();
      const attacks = card.getByRole("group", { name: "Goblin Warrior's attacks" });
      for (const weapon of ["Scimitar", "Shortbow"]) {
        await attacks.getByRole("button", { name: new RegExp(`^Damage, ${weapon}`) }).tap();
        await attacks.locator("[data-card-result]").nth(weapon === "Scimitar" ? 0 : 1).waitFor();
      }
      await bar.waitFor();
      await shots.take(page, "lp32-1-dm-card-over-bar-390-100");
      const over = await overBar(card, bar);
      if (over > 0.5) off.push(`the DM's phone: the warrior's open card stands ${over} px over Thorn's bar`);
      for (const control of [bar.getByLabel("HP change", { exact: true }).first(), bar.getByRole("button", { name: "Conditions" }).first()]) {
        if (!(await wholeInReach(control))) off.push(`the DM's phone: Thorn's bar's ${await control.getAttribute("aria-label") ?? "control"} is under the warrior's card`);
      }
      off.push(...alignmentLines(await measureAlignment(card), "the DM's open turn card over a bar at 390 x 844 at 100%"));
      assert.deepEqual(phoneConsole.errors, [], "the DM's phone logged errors");
    } finally {
      await phone?.close();
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "room.update", settings: { playersApplyDamage: false } }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: warrior.id }).catch(() => {});
      await setUp({ ...PORTRAIT, scale: 1 });
    }
    assert.deepEqual(off, [], "a control of the bar under the card, or out of line by more than 1 px");
  });

  test("lp32-9. a reload mid-turn keeps the turn card's results: Pat's Longsword attack and damage show under their row again with Apply to, said nowhere and toasted nowhere (LP32-B-CARD-2)", async () => {
    await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { level: 5, stats: THORN_WEAPONS } });
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    newEntryIds();
    await ops.send({ t: "encounter.start", entries: [{ id: run.thorn.entryId, tokenId: run.thorn.id, value: 18 }, { id: run.goblin.entryId, tokenId: run.goblin.id, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("Thorn's turn on Pat's page", () => playerSocket.state?.encounter?.activeEntryId === run.thorn.entryId || null);
    try {
      await setUp({ ...PORTRAIT, scale: 1 });
      const card = player.locator('[data-alert="turn"]');
      const attacks = card.getByRole("group", { name: "Thorn's attacks" });
      /** Taps a row's control and returns the total of the line it rolled. */
      const roll = async (name: RegExp) => {
        const lines = (playerSocket.state?.log ?? []).length;
        await attacks.getByRole("button", { name }).tap();
        const line = await waitFor(`${name.source} in the log`, () => (playerSocket.state?.log ?? []).slice(lines).find((l) => l.data?.type === "dice" && l.data.by === run.patId) ?? null);
        return line.data?.type === "dice" ? line.data.rolls.reduce((n, r) => n + r.total, 0) : 0;
      };
      await card.getByRole("button", { name: "Show Thorn's turn" }).tap();
      const hit = await roll(/^Attack, Longsword$/);
      const hurt = await roll(/^Damage, Longsword/);
      const result = attacks.locator("[data-card-result]");
      await result.filter({ hasText: new RegExp(`${hurt} ?Slashing damage`) }).waitFor();
      await shots.take(player, "lp32-9-before-reload");

      await setUp({ ...PORTRAIT, scale: 1 });
      await card.getByRole("button", { name: "Show Thorn's turn" }).tap();
      await result.filter({ hasText: new RegExp(`${hurt} ?Slashing damage`) }).waitFor();
      assert.match((await result.innerText()).replace(/\s+/g, " "), new RegExp(`${hit} ?to hit`), "the attack's result is gone after the reload");
      await attacks.getByRole("button", { name: new RegExp(`^Fill ${hurt} Slashing damage for Goblin 1$`) }).waitFor();
      await shots.take(player, "lp32-9-after-reload");
      assert.deepEqual(alignmentLines(await measureAlignment(card), "Thorn's turn card read back after a reload at 390 x 844 at 100%"), []);
      await player.waitForTimeout(500);
      assert.equal(await card.getByText("Rolling…").count(), 0, "a result read back from the log reads as rolling");
      assert.equal(await player.locator("[data-toast]").filter({ hasText: /Longsword/ }).count(), 0, "a result read back from the log toasted");
      const said = await card.locator('[role="status"][aria-live="polite"]').allTextContents();
      assert.deepEqual(said.filter((t) => t.trim() !== ""), [], "a result read back from the log was said again");
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "room.update", settings: { playersApplyDamage: false } }).catch(() => {});
    }
  });

  test("kt-1. while the DM's ask for a roll stands open on Pat's turn, its Roll is the one solid button: End turn is outlined in the same place and size and the turn card folds to its line, and both are as before once Pat puts it off or has rolled, at 390 x 844 and 1280 x 800", async () => {
    await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { level: 5, stats: THORN_WEAPONS } });
    newEntryIds();
    await ops.send({ t: "encounter.start", entries: [{ id: run.thorn.entryId, tokenId: run.thorn.id, value: 18 }, { id: run.goblin.entryId, tokenId: run.goblin.id, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("Thorn's turn on Pat's page", () => playerSocket.state?.encounter?.activeEntryId === run.thorn.entryId || null);
    const asked: string[] = [];
    try {
      for (const view of [PORTRAIT, { width: 1280, height: 800 }]) {
        const wide = view.width >= 900;
        const at = `${view.width} x ${view.height}`;
        await setUp({ ...view, scale: 1 });
        const turn = player.locator('[data-alert="turn"]');
        const attacks = turn.getByRole("group", { name: "Thorn's attacks" });
        const end = player.locator("header").getByRole("button", { name: "End turn", exact: true });
        await end.waitFor();
        const pill = async () => ({ kind: await end.locator("[data-pill]").getAttribute("data-kind"), box: await end.locator("[data-pill]").boundingBox() });
        /** The solid buttons in view that are not off, on the map and in the top bar: the side panel beside them has its own. */
        const solid = () => player.locator(':not([role="tabpanel"] *)[data-kind="main"]:not([data-off])').filter({ visible: true }).evaluateAll((all) => (all as unknown as { innerText: string }[]).map((el) => el.innerText.trim().replace(/\s+/g, " ")));
        const before = await pill();
        assert.equal(before.kind, "main", `${at}: End turn is solid`);
        const card = player.locator('[aria-label="The DM asks for a roll"]');

        // Wide, Pat's focus is in the open turn card as the request folds it.
        if (wide) await attacks.getByRole("button", { name: /^Attack, Longsword$/ }).focus();
        const id = uuidv7();
        asked.push(id);
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "check", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
        await card.waitFor();
        const show = turn.getByRole("button", { name: "Show Thorn's turn" });
        await show.waitFor();
        if (wide) assert.equal(await show.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), true, "the line that stands for the card has the focus");
        assert.deepEqual(await pill(), { ...before, kind: "act" }, `${at}: End turn is outlined where it stood`);
        assert.deepEqual((await solid()).filter((words) => !/^Roll /.test(words)), [], `${at}: Roll is the one solid button`);
        await shots.take(player, `kt-1-asked-${view.width}`);

        // Pat may open the turn card meanwhile, and a double tap on its arrow does not dismiss it.
        await pressSettled();
        const line = await show.boundingBox();
        assert.ok(line);
        await player.touchscreen.tap(line.x + line.width - 8, line.y + line.height / 2);
        await player.touchscreen.tap(line.x + line.width - 8, line.y + line.height / 2);
        await turn.getByRole("button", { name: "Collapse Thorn's turn" }).waitFor();
        await attacks.waitFor();
        await shots.take(player, `kt-1-shown-beside-${view.width}`);

        // Put off, the request leaves End turn solid. The turn card is as it was before the ask: open wide, its line on a phone.
        await card.getByRole("button", { name: "Later, fold it into a chip" }).tap();
        await card.waitFor({ state: "detached" });
        assert.deepEqual(await pill(), before, `${at}: End turn is solid again after Later`);
        await (wide ? attacks : show).waitFor();

        await player.getByRole("button", { name: /^WIS check: / }).tap();
        await card.waitFor();
        assert.equal((await pill()).kind, "act");
        await show.waitFor();
        await pressSettled();
        await card.getByRole("button", { name: /^Roll .*for Thorn$/ }).tap();
        await waitFor("the roll", () => playerSocket.state?.rolls[id]?.targets[0]?.dice ?? null);
        assert.deepEqual(await pill(), before, `${at}: End turn is solid again once rolled`);
        await ops.send({ t: "roll.close", rollIds: [id] });
        await card.waitFor({ state: "detached" });
      }
    } finally {
      await ops.send({ t: "roll.close", rollIds: asked.filter((id) => dmSocket.state?.rolls[id] !== undefined) }).catch(() => {});
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await setUp({ ...PORTRAIT, scale: 1 });
    }
  });

  test("once-2. on Pat's phone his Longsword damage fills Goblin 1's token bar and its Token sheet: the sheet's Apply lands it, then the bar's says it is already applied and sends nothing until Apply again (docs/design/design-v1-roll-clarity.md C8)", async () => {
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    const patContext = player.context();
    const patOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: (await patContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ") });
    const goblin = () => {
      const token = dmSocket.state!.tokens[run.goblin.id]!;
      return "inline" in token.actor ? token.actor.inline.hp.cur : 0;
    };
    const set = (cur: number) => ops.send({ t: "actor.hp", target: { tokenId: run.goblin.id }, change: { kind: "set", cur } });
    const sent = () => playerSocket.sent.filter((m) => m.includes('"t":"actor.hp"')).length;
    const healed = 7;
    try {
      await setUp({ ...PORTRAIT, scale: 1 });
      await set(healed);
      const lines = (playerSocket.state?.log ?? []).length;
      await patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d2", label: "Longsword damage, Slashing", creature: { tokenId: run.thorn.id } }] });
      const rolled = await waitFor("Pat's damage in his log", () => (playerSocket.state?.log ?? []).slice(lines).find((l) => l.data?.type === "dice" && l.data.by === run.patId) ?? null);
      const total = rolled.data?.type === "dice" ? rolled.data.rolls.reduce((n, r) => n + r.total, 0) : 0;
      const at = playerSocket.state!.tokens[run.goblin.id]!;
      await tapCell(player, dmSocket.state!.scenes[run.sceneId]!.bounds, { x: at.x, y: at.y });
      const bar = player.getByRole("dialog", { name: "Goblin 1 actions" });
      const use = new RegExp(`^Use ${total} \\(`);
      await (await barControl(bar, use)).tap();
      // From Panels, since the bar's Details would put the bar away.
      await player.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
      await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: "Token", exact: true }).tap();
      const sheet = player.getByRole("region", { name: "Token", exact: true });
      await sheet.getByRole("button", { name: use }).first().tap();
      const before = sent();
      await applyHp(sheet, "Damage");
      await waitFor("the goblin hurt once", () => (goblin() === healed - total ? true : null));
      await player.getByRole("button", { name: "Close Token" }).tap();
      await bar.waitFor();
      const apply = hpApply(bar);
      await apply.tap();
      await bar.getByText("Already applied to Goblin 1. Press Apply again to send it anyway.").first().waitFor();
      assert.equal(sent(), before + 1, "the bar sent a roll the sheet had applied");
      await shots.take(player, "once-2-already-applied");
      await pressSettled();
      await apply.tap();
      await waitFor("the goblin hurt twice", () => (goblin() === healed - total * 2 ? true : null));
      assert.equal(sent(), before + 2);
    } finally {
      patOps.close();
      await set(healed).catch(() => {});
      await ops.send({ t: "room.update", settings: { playersApplyDamage: false } }).catch(() => {});
    }
  });

  test("oa-pp. on Thorn's turn at 390 x 844 his drag away from Goblin 1 reads Leaves 5 ft of Goblin 1, the folded card says left Goblin 1's reach, the DM's toast names the hidden Lurker too, and no frame of Pat's carries the Lurker (docs/design/design-v1-opportunity-attacks.md 1, 3 and 7)", async () => {
    const lurker = uuidv7();
    // A room takes a row's id once, and the steps before ended fights under these.
    newEntryIds();
    const frames = { received: playerSocket.received.length, sent: playerSocket.sent.length };
    await ops.send({ t: "encounter.end" }).catch(() => {});
    await ops.send({ t: "token.move", tokenId: run.thorn.id, x: 8, y: 6 });
    await ops.send({ t: "token.move", tokenId: run.goblin.id, x: 9, y: 6 });
    // Beside Thorn's start on the other side, seen by the DM alone.
    await ops.send({ t: "token.create", token: { id: lurker, sceneId: run.sceneId, kind: "monster", name: "Lurker", size: "medium", x: 7, y: 6, visibility: "dm", disposition: "hostile", actor: { inline: actor(7) } } });
    await ops.send({ t: "encounter.start", entries: [{ id: run.thorn.entryId, tokenId: run.thorn.id, value: 18 }, { id: run.goblin.entryId, tokenId: run.goblin.id, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    try {
      await setUp({ width: 390, height: 844, scale: 1 });
      await waitFor("Thorn's turn on Pat's page", () => (playerSocket.state?.encounter?.activeEntryId === run.thorn.entryId && playerSocket.state.tokens[run.goblin.id]?.x === 9 ? true : null));
      const from = await cellPoint({ x: 8, y: 6 });
      const to = await cellPoint({ x: 8, y: 9 });
      const touches = new Touches(playerCdp);
      await touches.start([from]);
      for (const p of along(from, to, 12)) await touches.move([p], 16);
      try {
        const label = await waitFor("Pat's leaves line", async () => (await boardTexts(player)).find((t) => t.includes("\nLeaves ")) ?? null, 5_000);
        // Goblin 1 has no stat block, so Pat's device counts 5 ft and says so. The Lurker is no creature Pat's copy holds.
        assert.match(label, /\nLeaves 5 ft of Goblin 1$/);
        await shots.take(player, "oa-pp-drag-line");
      } finally {
        await touches.end([], 16);
      }
      await waitFor("Thorn three squares down", () => (playerSocket.state?.tokens[run.thorn.id]?.y === 9 ? true : null));
      const folded = player.locator('[data-alert="turn"][data-turn-folded]');
      await waitFor("the folded card's notice", async () => (/^Thorn's turn: left Goblin 1's reach/.test((await folded.first().innerText().catch(() => "")).trim()) ? true : null));
      await shots.take(player, "oa-pp-folded-card");
      await dm.locator("[data-toast]").filter({ hasText: /^Thorn left the reach of (Goblin 1 and Lurker|Lurker and Goblin 1)\.$/ }).first().waitFor();
      await player.waitForTimeout(500);
      const carried = [...playerSocket.received.slice(frames.received), ...playerSocket.sent.slice(frames.sent)].filter((f) => f.includes(lurker) || f.includes("Lurker"));
      assert.deepEqual(carried, [], "a frame of Pat's carried the Lurker");
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: lurker }).catch(() => {});
      await ops.send({ t: "token.move", tokenId: run.thorn.id, x: 8, y: 6 });
      await ops.send({ t: "token.move", tokenId: run.goblin.id, x: 12, y: 9 });
    }
  });

  test("lp3-e1. on Pat's own turn at 390 x 844 an ask for a roll that comes while he types in Chat leaves the focus, his words and the caret in its field, whichever way the card before it went", async () => {
    newEntryIds();
    await ops.send({ t: "encounter.start", entries: [{ id: run.thorn.entryId, tokenId: run.thorn.id, value: 18 }, { id: run.goblin.entryId, tokenId: run.goblin.id, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    const open = new Set<string>();
    const ask = async () => {
      const id = uuidv7();
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
      open.add(id);
      await waitFor("the ask on Pat's phone", () => playerSocket.state?.rolls[id] ?? null);
      return id;
    };
    const close = async (ids: string[]) => {
      await ops.send({ t: "roll.close", rollIds: ids });
      for (const id of ids) open.delete(id);
    };
    const at = card(player);
    const total = at.getByLabel("Own dice: total Thorn rolled");
    // Each leaves the focus inside the card as it goes.
    const ways: Record<string, (id: string) => Promise<void>> = {
      Later: () => at.getByRole("button", { name: "Later, fold it into a chip" }).tap(),
      "Roll, then Done": async (id) => {
        await at.getByRole("button", { name: /^Roll .*for Thorn$/ }).tap();
        await waitFor("the roll", () => playerSocket.state?.rolls[id]?.targets[0]?.dice ?? null);
        await at.getByRole("button", { name: "Done, fold it into a chip" }).tap();
      },
      "his own total, sent": async () => {
        await total.fill("14");
        await total.press("Enter");
      },
      "the DM's close": async (id) => {
        await total.focus();
        await close([id]);
      },
    };
    try {
      await waitFor("Thorn's turn on Pat's page", () => playerSocket.state?.encounter?.activeEntryId === run.thorn.entryId || null);
      await setUp({ ...PORTRAIT, scale: 1 });
      for (const [way, goes] of Object.entries(ways)) {
        const first = await ask();
        await at.waitFor();
        await pressSettled();
        await goes(first);
        await at.waitFor({ state: "detached" });

        await player.locator('nav[aria-label="Tools"] button[title="Panels"]').tap();
        await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).tap();
        const field = player.getByRole("region", { name: "Chat" }).getByRole("textbox", { name: "Message" });
        await field.tap();
        await player.keyboard.type("On my way");
        for (let i = 0; i < 4; i++) await player.keyboard.press("ArrowLeft");
        await ask();
        await player.getByRole("button", { name: /roll asked/i }).filter({ visible: true }).first().waitFor();
        await player.waitForTimeout(300);
        assert.equal((await focused(player)).name, "Message", `after ${way}: Chat's field has the focus`);
        await player.keyboard.type("!");
        const typed = await field.evaluate((el) => {
          const box = el as unknown as { value: string; selectionStart: number };
          return [box.value, box.selectionStart];
        });
        assert.deepEqual(typed, ["On my! way", 6], `after ${way}: his words and the caret`);
        await field.fill("");
        await player.getByRole("button", { name: "Close Chat" }).tap();
        await close([...open]);
        await at.waitFor({ state: "detached" });
      }
    } finally {
      await close([...open].filter((id) => dmSocket.state?.rolls[id] !== undefined)).catch(() => {});
      await ops.send({ t: "encounter.end" }).catch(() => {});
    }
  });

  test("thp-2. a check by one of two choices opens with the lit one and its Roll in sight on every phone (LP3-E5), and once his own total is sent, Change is off until another is typed (LP3-E6)", async () => {
    await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { level: 1, stats: THORN_WEAPONS } });
    const off: string[] = [];
    const inSight = async (what: string, control: Locator) => {
      const whole = await control.evaluate((el) => {
        const box = (el as unknown as { getBoundingClientRect(): { left: number; top: number; width: number; height: number } }).getBoundingClientRect();
        const at = (y: number) => (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): unknown } }).document.elementFromPoint(box.left + box.width / 2, y);
        const holds = (hit: unknown) => hit !== null && ((el as unknown as { contains(n: unknown): boolean }).contains(hit) || (hit as { contains(n: unknown): boolean }).contains(el));
        return [box.top + 3, box.top + box.height / 2, box.top + box.height - 3].every((y) => holds(at(y)));
      });
      if (!whole) off.push(what);
    };
    // By his token the card names him too, and Poisoned adds its line, so a small phone at 130% has no room for all of it.
    const byToken = { tokenId: run.thorn.id };
    const poison = uuidv7();
    for (const view of [{ width: 320, height: 568, scale: 1.3, byToken }, { width: 320, height: 568, scale: 1.3 }, { width: 320, height: 568, scale: 1 }, { ...PORTRAIT, scale: 1.3 }, { ...PORTRAIT, scale: 1 }]) {
      const named = "byToken" in view;
      const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%${named ? ", named" : ""}`;
      const shot = `${view.width}-${Math.round(view.scale * 100)}${named ? "-named" : ""}`;
      const id = uuidv7();
      await setUp(view);
      if (named) await ops.send({ t: "actor.effect.add", target: { characterId: run.thorn.characterId }, effect: { id: poison, key: "poisoned" } });
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "check", choices: [{ ability: "str", skill: "athletics" }, { ability: "dex", skill: "acrobatics" }] }, dcShown: false, resultShown: false, targets: [named ? byToken : { characterId: run.thorn.characterId }] } });
      try {
        // Where the whole card has no room, a row stands for it until it is tapped.
        const row = player.getByRole("button", { name: /^Roll asked/ });
        await card(player).or(row).filter({ visible: true }).first().waitFor();
        await pressSettled();
        if (!(await card(player).isVisible())) await row.tap();
        await card(player).waitFor();
        await player.waitForTimeout(300);
        await shots.take(player, `thp-2-two-choices-${shot}`);
        const lit = card(player).locator("[data-roll-choice] label").first();
        assert.equal(await lit.getByRole("radio").isChecked(), true, "setup: the higher bonus, Strength, is lit");
        await inSight(`${at}: the lit choice`, lit);
        await inSight(`${at}: Roll`, card(player).getByRole("button", { name: /^Roll .*for Thorn$/ }));
        off.push(...alignmentLines(await measureAlignment(card(player)), `the two choices at ${at}`));
        if (named) assert.ok((await rectOf(card(player).locator("[data-answer]"))).bottom > (await rectOf(card(player))).bottom, "setup: the card has room for the lit choice and the whole answer, so it shows nothing");
        const total = card(player).getByLabel("Own dice: total Thorn rolled");
        await total.fill("14");
        await total.press("Enter");
        await waitFor("the total", () => playerSocket.state?.rolls[id]?.targets[0]?.total ?? null);
        await player.getByRole("button", { name: /: sent .*14/ }).first().tap();
        const change = card(player).getByRole("button", { name: /^Change / });
        await change.waitFor();
        assert.deepEqual([await change.getAttribute("aria-disabled"), await change.getAttribute("data-kind")], ["true", "act"], `${at}: Change with nothing to change`);
        await shots.take(player, `thp-2-sent-${shot}`);
        await total.fill("15");
        assert.deepEqual([await change.getAttribute("aria-disabled"), await change.getAttribute("data-kind")], [null, "main"], `${at}: Change with another total`);
      } finally {
        await ops.send({ t: "roll.close", rollIds: [id] });
        if (named) await ops.send({ t: "actor.effect.remove", target: { characterId: run.thorn.characterId }, effectId: poison });
      }
    }
    assert.deepEqual(off, [], "out of sight, or out of line by more than 1 px");
  });

  test("thp-3. on a dying Thorn's turn the death save's Roll is the one solid button, and End turn is solid again once it is rolled (LP3-E7)", async () => {
    const target = { characterId: run.thorn.characterId };
    const hp = playerSocket.state!.characters[run.thorn.characterId]!.actor!.hp.cur;
    const save = player.locator('[data-alert="deathSave"]').filter({ visible: true });
    const end = player.locator('[data-rvtt-action="end-turn"]').filter({ visible: true }).first().locator("[data-pill]");
    const solid = async () => [await end.getAttribute("data-kind"), await save.getByRole("button", { name: /^(Roll|Done)/ }).first().getAttribute("data-kind")];
    try {
      for (const view of [{ ...PORTRAIT, scale: 1 }, { width: 320, height: 568, scale: 1.3 }]) {
        const at = `${view.width} x ${view.height}`;
        await setUp(view);
        newEntryIds();
        await ops.send({ t: "encounter.start", entries: [{ id: run.goblin.entryId, tokenId: run.goblin.id, value: 18 }, { id: run.thorn.entryId, tokenId: run.thorn.id, value: 10 }] });
        await ops.send({ t: "encounter.next" });
        await ops.send({ t: "actor.hp", target, change: { kind: "damage", amount: hp } });
        await player.locator("[data-rvtt-life-notice]").getByRole("button", { name: /^OK/ }).tap();
        await ops.send({ t: "encounter.next" });
        await save.waitFor();
        await end.waitFor();
        await shots.take(player, `thp-3-dying-${view.width}`);
        assert.deepEqual(await solid(), ["act", "main"], at);
        await player.waitForTimeout(RISEN_MS);
        await save.getByRole("button", { name: /^Roll/ }).tap();
        await save.getByRole("button", { name: "Done" }).waitFor();
        await waitFor(`${at}: End turn solid`, async () => ((await end.getAttribute("data-kind")) === "main" ? true : null));
        await shots.take(player, `thp-3-rolled-${view.width}`);
        // His own card then has Crit as the strip and the sheet do, a toggle and no box to tick (LP2-C17).
        // Down anew, since a natural 20 has him up again.
        await ops.send({ t: "actor.hp", target, change: { kind: "set", cur: hp } });
        await ops.send({ t: "actor.hp", target, change: { kind: "damage", amount: hp } });
        await player.locator("[data-rvtt-life-notice]").getByRole("button", { name: /^OK/ }).tap();
        await player.getByRole("button", { name: "Find my token" }).tap();
        const bar = player.getByRole("dialog", { name: "Thorn actions" });
        await bar.waitFor();
        await expandBar(bar);
        const crit = bar.getByRole("button", { name: "Critical Hit (two failed Death Saves)" }).filter({ visible: true });
        await crit.scrollIntoViewIfNeeded();
        assert.deepEqual([await crit.count(), await crit.innerText(), await bar.getByRole("checkbox").count()], [1, "Crit", 0], at);
        assert.deepEqual(alignmentLines(await measureAlignment(bar), `Thorn's card with Crit at ${at}`), []);
        await shots.take(player, `thp-3-crit-${view.width}`);
        await ops.send({ t: "encounter.end" });
        await ops.send({ t: "actor.life", target, life: "alive" });
        await ops.send({ t: "actor.hp", target, change: { kind: "set", cur: hp } });
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "actor.hp", target, change: { kind: "set", cur: hp } }).catch(() => {});
    }
  });

  test("20. nothing went wrong in the browsers", () => {
    assert.deepEqual(dmConsole.errors, [], "the DM's page logged errors");
    assert.deepEqual(playerConsole.errors, [], "the player's page logged errors");
  });
});
