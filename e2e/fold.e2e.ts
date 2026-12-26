import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { ConsoleWatch, OpSocket, pagePoint, reopenRoom, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { pressSettled } from "./helpers/pressAgain.ts";

/**
 * What floats over a phone's map under a sheet (docs/design/design-v1-visual.md
 * 3.2.1), and the turn strip in a landscape phone's top bar (3.2):
 *
 * - The token bar and the fight alerts fold under a portrait sheet into a
 *   dock on its edge, and focus goes where 3.2.1 says after each fold,
 *   Show, Close, Escape and Back. Folded controls cannot be seen or
 *   reached by Tab, and a half-typed HP entry survives.
 * - The dock clears the top bars and the sheet keeps its 120 px, at every
 *   interface size, on real phone sizes with and without safe areas, and
 *   in a forced case where the dock's buttons move into the sheet's header.
 * - A time-up under a sheet is read out by Room's status region.
 * - Every top bar button stays on screen in a landscape fight, for the DM
 *   and for a player on their turn, at 100% and 130%.
 *
 * The cases that mix a selected token with a roll request wait on the
 * rolls' side of the dock (part 5 of the design pass): set
 * FOLD_WITHOUT_ROLLS=1 to skip them where that part is not merged yet.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus two, which it shares with
 * table.e2e.ts and vision.e2e.ts, since the runs go one after another. The
 * other environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 2;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";
const WITHOUT_ROLLS = process.env.FOLD_WITHOUT_ROLLS === "1";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fold-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let dmCdp: CDPSession;
let playerContext: BrowserContext;
let player: Page;
let playerCdp: CDPSession;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");
const playerConsole = new ConsoleWatch("player");

const run = {
  roomId: "",
  roomName: `E2E fold ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 0, h: 0 },
  thorn: { id: uuidv7(), characterId: uuidv7(), x: 0, y: 0 },
  goblins: [uuidv7(), uuidv7(), uuidv7()],
  entries: { thorn: uuidv7(), goblins: [uuidv7(), uuidv7(), uuidv7()] },
};

const SCALES = [0.85, 1, 1.15, 1.3] as const;

/** The few DOM parts the page functions read, typed by hand: the e2e files compile without the DOM library. */
type El = {
  tagName: string;
  textContent: string | null;
  getAttribute(name: string): string | null;
  closest(selector: string): El | null;
  querySelector(selector: string): El | null;
  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number; height: number };
};
type Doc = { activeElement: El | null; querySelector(selector: string): El | null; querySelectorAll(selector: string): ArrayLike<El> };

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

/** Sets the window, the interface size and the safe areas, then loads the room again. */
async function setUp(page: Page, cdp: CDPSession, view: { width: number; height: number; scale: number; top?: number; bottom?: number }): Promise<void> {
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: view.top ?? 0, bottom: view.bottom ?? 0, left: 0, right: 0 } });
  await page.setViewportSize({ width: view.width, height: view.height });
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
  await reopenRoom(page);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

function topBar(page: Page) {
  return page.locator("header").filter({ has: page.locator("h1") });
}

function panelsButton(page: Page) {
  return page.locator('nav[aria-label="Tools"] button[title="Panels"]');
}

/** The token bar as the page holds it, folded or not. */
function barFrame(page: Page, name = "Thorn actions") {
  return page.locator(`[role="dialog"][aria-label="${name}"]`);
}

/** What has focus: its name, role and tag, and whether it sits in the token bar or the alerts column. */
function focused(page: Page) {
  return page.evaluate(() => {
    const a = (globalThis as unknown as { document: Doc }).document.activeElement;
    return {
      name: a?.getAttribute("aria-label") ?? a?.textContent?.trim() ?? "",
      role: a?.getAttribute("role") ?? "",
      tag: a?.tagName ?? "",
      inBar: a?.closest('[role="dialog"][aria-label$="actions"]') != null,
      inColumn: a?.closest("[data-alert]") != null,
      inCard: a?.closest('[aria-label="The DM asks for a roll"]') != null,
    };
  });
}

/** Opens the list of panels with a click that leaves focus where it is, as a tap on a phone that does not focus buttons would. */
async function openPanelsKeepingFocus(page: Page): Promise<void> {
  await panelsButton(page).dispatchEvent("click");
  await page.getByRole("region", { name: "Panels" }).waitFor();
}

async function tapThorn(page: Page): Promise<void> {
  const p = await pagePoint(page, run.bounds, { x: run.thorn.x + 0.5, y: run.thorn.y + 0.5 });
  await page.mouse.click(p.x, p.y);
  await page.getByRole("dialog", { name: "Thorn actions" }).waitFor();
}

/** The DM selects Thorn through the Party panel, which closes its sheet and opens Thorn's bar. */
async function selectThornAsDm(): Promise<void> {
  await panelsButton(dm).click();
  await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Party/ }).click();
  await dm.getByRole("button", { name: /^Thorn: HP/ }).click();
  await dm.getByRole("dialog", { name: "Thorn actions" }).waitFor();
}

/**
 * Every button in the top bar and its turn band lies inside the window. It
 * waits for the bar to settle, since a bar that overflows hands the strip
 * to the band. The fight alerts column hangs from the bar's element too,
 * and scrolls on its own, so its cards are left out.
 */
async function assertBarInWindow(page: Page, label: string): Promise<void> {
  const size = page.viewportSize()!;
  const outside = async () =>
    topBar(page)
      .locator("button")
      .evaluateAll(
        (buttons, s) =>
          buttons
            .filter((b) => b.closest("[data-alert]") === null)
            .map((b) => ({ name: b.getAttribute("aria-label") ?? b.textContent ?? "", r: b.getBoundingClientRect() }))
            .filter(({ r }) => r.width > 0 && (r.left < -0.5 || r.right > s.width + 0.5 || r.top < -0.5 || r.bottom > s.height + 0.5))
            .map(({ name, r }) => `${name} at ${Math.round(r.left)}-${Math.round(r.right)}`),
        size,
      );
  let last: string[] = [];
  for (let i = 0; i < 20; i++) {
    last = await outside();
    if (last.length === 0) return;
    await page.waitForTimeout(100);
  }
  assert.fail(`${label}: top bar buttons outside the window: ${last.join(", ")}`);
}

type Box = { top: number; bottom: number; left: number; right: number; height: number };

/** The turn strip's button and the room's name in the top bar, once the strip has settled in the bar's row or in its band, and what the bar cuts off the name. */
async function turnBar(page: Page): Promise<{ strip: Box; name: Box; nameCut: number }> {
  const read = () =>
    topBar(page).evaluate((bar) => {
      type Cut = El & { scrollWidth: number; clientWidth: number };
      const header = bar as unknown as { querySelector(s: string): Cut; querySelectorAll(s: string): ArrayLike<Cut> };
      const box = (el: Cut): Box => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
      };
      const strip = Array.from(header.querySelectorAll("button")).find((b) => /^Initiative, round/.test(b.getAttribute("aria-label") ?? ""))!;
      const name = header.querySelector("h1");
      return { strip: box(strip), name: box(name), nameCut: name.scrollWidth - name.clientWidth };
    });
  let last = await read();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100);
    const now = await read();
    if (JSON.stringify(now) === JSON.stringify(last)) break;
    last = now;
  }
  return last;
}

async function boxes(page: Page) {
  return page.evaluate(() => {
    const document = (globalThis as unknown as { document: Doc }).document;
    const box = (el: El | null | undefined): Box | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
    };
    const bar = Array.from(document.querySelectorAll("header")).find((h) => h.querySelector("h1"));
    return {
      bars: box(bar),
      dock: box(document.querySelector("[data-rvtt-dock]")),
      // The sheet's outer box, its border included: its region is a section inside the dialog.
      sheet: box(document.querySelector('dialog[data-rvtt-sheet][aria-label="Panels"]')),
      toolbar: box(document.querySelector('nav[aria-label="Tools"]')),
    };
  });
}

/** Every button in a sheet's header lies inside the sheet, side by side, each a 44 px target at `scale`. */
async function assertHeaderFits(sheet: Locator, scale: number, label: string): Promise<void> {
  const box = await sheet.boundingBox();
  assert.ok(box, `${label}: no sheet`);
  const header = sheet.locator("header").first();
  const buttons = await header.locator("button").evaluateAll((els) =>
    els
      .map((e) => ({ name: e.getAttribute("aria-label") ?? e.textContent ?? "", step: e.hasAttribute("data-sheet-step"), r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0)
      .map(({ name, step, r }) => ({ name, step, left: r.left, right: r.right, h: r.height })),
  );
  assert.ok(buttons.length > 0, `${label}: the header has no buttons`);
  for (const [i, b] of buttons.entries()) {
    assert.ok(b.left >= box.x - 0.5 && b.right <= box.x + box.width + 0.5, `${label}: "${b.name}" leaves the sheet (${Math.round(b.left)}-${Math.round(b.right)} in ${Math.round(box.x)}-${Math.round(box.x + box.width)})`);
    assert.ok(b.h >= 44 * scale - 1, `${label}: "${b.name}" is under 44 px`);
    // With a mouse the step arrows stand in their own strip above the row (docs/design/design-v1-panel-size.md 5.2), so only the row's buttons sit side by side.
    const next = buttons.slice(i + 1).find((n) => n.step === b.step);
    if (next) assert.ok(b.right <= next.left + 0.5, `${label}: "${b.name}" and "${next.name}" overlap`);
  }
}

/**
 * The fight alerts column's last button, scrolled into its view, lies above
 * the toolbar and takes a tap: the column scrolls as a whole rather than
 * running under the toolbar, where its last button showed through and took
 * no tap.
 */
async function assertColumnReachable(page: Page, label: string): Promise<void> {
  const result = await page.locator("[data-alert]").first().evaluate((alert) => {
    type Node = El & {
      parentElement: Node | null;
      scrollHeight: number;
      clientHeight: number;
      querySelectorAll(selector: string): ArrayLike<Node>;
      getClientRects(): ArrayLike<unknown>;
      scrollIntoView(options: { block: string }): void;
      contains(other: unknown): boolean;
    };
    const g = globalThis as unknown as { document: Doc & { elementFromPoint(x: number, y: number): unknown }; getComputedStyle(el: unknown): { overflowY: string } };
    let column = (alert as unknown as Node).parentElement;
    while (column && g.getComputedStyle(column).overflowY !== "auto") column = column.parentElement;
    if (!column) return { error: "no scrolling column" };
    const buttons = Array.from(column.querySelectorAll("button")).filter((b) => b.getClientRects().length > 0);
    const last = buttons.at(-1);
    if (!last) return { error: "no button in the column" };
    last.scrollIntoView({ block: "nearest" });
    const r = last.getBoundingClientRect();
    const toolbar = g.document.querySelector('nav[aria-label="Tools"]')?.getBoundingClientRect();
    const hit = g.document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return {
      name: last.getAttribute("aria-label") ?? last.textContent ?? "",
      bottom: r.bottom,
      toolbarTop: toolbar?.top ?? Number.POSITIVE_INFINITY,
      tappable: hit === last || last.contains(hit),
      scrolls: column.scrollHeight > column.clientHeight,
    };
  });
  assert.ok(!("error" in result), `${label}: ${"error" in result ? result.error : ""}`);
  if ("error" in result) return;
  assert.ok(result.bottom <= result.toolbarTop + 0.5, `${label}: "${result.name}" ends at ${result.bottom}, under the toolbar at ${result.toolbarTop}`);
  assert.ok(result.tappable, `${label}: "${result.name}" is covered`);
}

/** The dock on the sheet's edge: clear of the bars, on the sheet and 8 layout px in from its sides, and the sheet at least 120 layout px, clear of the toolbar. */
async function assertDocked(page: Page, scale: number, label: string): Promise<void> {
  await page.locator("[data-rvtt-dock]").waitFor();
  // The dock follows the sheet's height once it is measured.
  await page.waitForTimeout(150);
  const b = await boxes(page);
  const size = page.viewportSize()!;
  assert.ok(b.bars && b.dock && b.sheet && b.toolbar, `${label}: missing ${JSON.stringify(b)}`);
  assert.ok(b.dock.top >= b.bars.bottom - 0.5, `${label}: the dock (top ${b.dock.top}) runs under the top bars (bottom ${b.bars.bottom})`);
  assert.ok(Math.abs(b.dock.bottom - b.sheet.top) <= 1.5, `${label}: the dock (bottom ${b.dock.bottom}) is not on the sheet's edge (${b.sheet.top})`);
  assert.ok(b.sheet.height >= 120 * scale - 1, `${label}: the sheet is ${b.sheet.height} px, under 120 layout px`);
  assert.ok(b.sheet.bottom <= b.toolbar.top + 1, `${label}: the sheet runs under the toolbar`);
  assert.ok(b.dock.left >= 0 && b.dock.right <= size.width, `${label}: the dock leaves the window`);
  // It takes the sheet's width and place, a phone's whole width or a tablet's centered sheet (docs/design/design-v1-look-pass.md 2.8). No case here has side safe areas.
  const inset = 8 * scale;
  assert.ok(
    Math.abs(b.dock.left - b.sheet.left - inset) <= 1.5 && Math.abs(b.sheet.right - b.dock.right - inset) <= 1.5,
    `${label}: the dock (${b.dock.left} to ${b.dock.right}) does not keep ${inset} px in from the sheet (${b.sheet.left} to ${b.sheet.right})`,
  );
}

describe("raccoon-vtt: what floats over a phone's map folds under a sheet", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
    dmCdp = await dmContext.newCDPSession(dm);
    playerContext = await browser.newContext({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    player = await playerContext.newPage();
    playerConsole.attach(player);
    playerCdp = await playerContext.newCDPSession(player);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
      console.error(`[${playerConsole.label}] errors`, playerConsole.errors, "warnings", playerConsole.warnings);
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

  test("1. a DM's room with Pat's Thorn and three goblins", async () => {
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

    // Pat joins from the phone, whose cookies the request shares.
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    const patId = ((await done.json()) as { member: { id: string } }).member.id;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    const cx = Math.floor(run.bounds.w / 2);
    const cy = Math.floor(run.bounds.h / 3);
    run.thorn = { ...run.thorn, x: cx, y: cy };
    await ops.send({ t: "character.create", character: { id: run.thorn.characterId, name: "Thorn", size: "medium", ownerIds: [patId], actor: actor(24) } });
    const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } });
    await ops.send(token(run.thorn.id, { kind: "pc", name: "Thorn", x: run.thorn.x, y: run.thorn.y, disposition: "ally", actor: { ref: run.thorn.characterId } }));
    for (const [i, id] of run.goblins.entries()) {
      await ops.send(token(id, { kind: "monster", name: `Goblin ${i + 1}`, x: cx + 2 + i, y: cy + 3, disposition: "hostile", actor: { inline: actor() } }));
    }
    await waitFor("the goblins in the DM's view", () => run.goblins.every((id) => dmSocket.state?.tokens[id]) || null);

    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("2. the top bar keeps every button on screen as a fight starts and the turn comes to the player, at a fixed size (3.2)", async () => {
    await setUp(dm, dmCdp, { width: 667, height: 375, scale: 1 });
    await setUp(player, playerCdp, { width: 667, height: 375, scale: 1 });
    await assertBarInWindow(dm, "DM before the fight");
    await assertBarInWindow(player, "player before the fight");

    await ops.send({
      t: "encounter.start",
      entries: [
        { id: run.entries.goblins[0], tokenId: run.goblins[0], value: 18 },
        { id: run.entries.thorn, tokenId: run.thorn.id, value: 15 },
        { id: run.entries.goblins[1], tokenId: run.goblins[1], value: 10 },
        { id: run.entries.goblins[2], tokenId: run.goblins[2], value: 5 },
      ],
    });
    await ops.send({ t: "encounter.next" });
    await player.getByRole("button", { name: /^Initiative, round 1\. Another creature's turn|^Initiative, round 1\. Goblin 1/ }).waitFor();
    await assertBarInWindow(dm, "DM, the goblin's turn");
    await assertBarInWindow(player, "player, the goblin's turn");

    await ops.send({ t: "encounter.next" });
    await player.getByRole("button", { name: "End turn" }).waitFor();
    await assertBarInWindow(player, "player on their turn");
    await assertBarInWindow(dm, "DM, the player's turn");
    await shots.take(player, "fold-landscape-player-turn");
  });

  for (const size of [
    { width: 844, height: 390 },
    { width: 667, height: 375 },
  ]) {
    for (const scale of [1, 1.3]) {
      const label = `${size.width} x ${size.height} at ${Math.round(scale * 100)}%`;
      test(`3. every top bar button stays on screen in a landscape fight: ${label}`, async () => {
        await setUp(dm, dmCdp, { ...size, scale });
        await dm.getByRole("button", { name: /^Initiative, round/ }).waitFor();
        await assertBarInWindow(dm, `DM, ${label}`);
        await setUp(player, playerCdp, { ...size, scale });
        await player.getByRole("button", { name: "End turn" }).waitFor();
        await assertBarInWindow(player, `player on their turn, ${label}`);
        if (size.width === 844 && scale === 1) {
          // Tall enough to spare the band, so the strip leaves the bar's row before the room's name is cut, Pat's chip loses its name, or Search or Full screen leaves (docs/design/design-v1-interface-sizes.md 4.2).
          const bar = await turnBar(player);
          assert.ok(bar.strip.top >= bar.name.bottom, `the turn strip is not in its band: ${JSON.stringify(bar)}`);
          assert.equal(bar.nameCut, 0, "the room's name is cut with the strip in its band");
          assert.equal(await topBar(player).locator("[data-chip-name]").innerText(), "Pat", "Pat's chip lost its name");
          assert.equal(await topBar(player).locator('[data-search-open="bar"]').count(), 1, "Search left the bar");
          assert.equal(await topBar(player).getByRole("button", { name: "Full screen", exact: true }).count(), 1, "Full screen left the bar");
          await shots.take(player, "fold-landscape-strip-in-band");
        }
      });
    }
  }

  test("3. at 844 x 390 with a home bar's 21 px the turn strip keeps the top bar's row, since the map cannot spare the band (F22)", async () => {
    for (const [page, cdp, who] of [
      [dm, dmCdp, "DM"],
      [player, playerCdp, "player on their turn"],
    ] as const) {
      await setUp(page, cdp, { width: 844, height: 390, scale: 1, bottom: 21 });
      await page.getByRole("button", { name: /^Initiative, round/ }).waitFor();
      await assertBarInWindow(page, who);
      const bar = await turnBar(page);
      const middle = (r: { top: number; bottom: number }) => (r.top + r.bottom) / 2;
      assert.ok(Math.abs(middle(bar.strip) - middle(bar.name)) < 8, `${who}: the turn strip is not in the top bar's row: ${JSON.stringify(bar)}`);
    }
    await shots.take(player, "fold-landscape-strip-in-bar");
  });

  test("3. at 844 x 390 a goblin's turn shows its whole name, in the bar or in the band", async () => {
    await setUp(dm, dmCdp, { width: 844, height: 390, scale: 1 });
    await setUp(player, playerCdp, { width: 844, height: 390, scale: 1 });
    // Back to the goblin before Thorn, whom the player may not see: "Another creature", which a phone's bar cut to "Another cre…".
    await ops.send({ t: "encounter.prev" });
    await player.getByRole("button", { name: /^Initiative, round 1\. (Another creature|Goblin 1)'s turn/ }).waitFor();
    for (const [page, who] of [
      [dm, "DM"],
      [player, "player"],
    ] as const) {
      await assertBarInWindow(page, `${who}, a goblin's turn`);
      const names = await page.locator("[data-rvtt-strip-name]").evaluateAll((els) =>
        els.map((e) => {
          const el = e as unknown as { textContent: string | null; scrollWidth: number; clientWidth: number };
          return { text: el.textContent ?? "", scroll: el.scrollWidth, client: el.clientWidth };
        }),
      );
      assert.equal(names.length, 1, `${who}: one turn strip`);
      for (const n of names) assert.ok(n.scroll <= n.client, `${who}: the strip's name "${n.text}" is cut, ${n.scroll} px in ${n.client}`);
    }
    await shots.take(player, "fold-landscape-goblin-turn");
    await ops.send({ t: "encounter.next" });
    await player.getByRole("button", { name: "End turn" }).waitFor();
  });

  test("4. the token bar folds under a portrait sheet, keeps its state, and focus follows (3.2.1)", async () => {
    await setUp(player, playerCdp, { width: 375, height: 667, scale: 1 });
    await tapThorn(player);
    const hp = barFrame(player).getByLabel("HP change");
    await hp.fill("7");
    await hp.focus();

    // Folding with focus in the bar's body: focus moves to the dock's Show button.
    await openPanelsKeepingFocus(player);
    await player.getByRole("group", { name: "Thorn actions" }).waitFor();
    assert.equal(await barFrame(player).getAttribute("hidden"), "", "the bar did not fold");
    assert.equal(await player.getByRole("dialog", { name: "Thorn actions" }).count(), 0, "the folded bar is still in the accessibility tree");
    assert.equal((await focused(player)).name, "Show Thorn actions");
    // The first "Close" on the page is still the sheet's, which the other runs' helpers rely on (5.4).
    assert.equal(await player.getByRole("button", { name: /^Close/ }).first().getAttribute("aria-label"), "Close Panels");
    await shots.take(player, "fold-dock-token");

    // Tab never reaches a folded control.
    for (let i = 0; i < 30; i++) {
      await player.keyboard.press("Tab");
      const f = await focused(player);
      assert.equal(f.inBar, false, `Tab reached the folded bar: ${f.name}`);
    }

    // Show: the sheet closes and focus goes to the bar's frame, which unfolds as it was.
    await player.getByRole("button", { name: "Show Thorn actions" }).click();
    await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
    assert.deepEqual(await focused(player).then((f) => [f.name, f.role]), ["Thorn actions", "dialog"]);
    assert.equal(await hp.inputValue(), "7", "the typed HP did not survive the fold");

    // Escape closes the sheet, and focus, which was in the sheet, goes to the bar's frame.
    await panelsButton(player).click();
    await player.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).focus();
    await player.keyboard.press("Escape");
    await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
    assert.equal((await focused(player)).name, "Thorn actions", "focus after Escape");
    assert.equal(await hp.inputValue(), "7");

    // Back does the same.
    await panelsButton(player).click();
    await player.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).focus();
    await player.goBack();
    await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
    assert.equal((await focused(player)).name, "Thorn actions", "focus after Back");
    assert.equal(await hp.inputValue(), "7");

    // Close in the dock lets go of the token. The sheet stays, and focus goes to its back button.
    await panelsButton(player).click();
    await player.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).click();
    await player.getByRole("region", { name: "Chat" }).waitFor();
    await player.getByRole("group", { name: "Thorn actions" }).getByRole("button", { name: "Close" }).click();
    await barFrame(player).waitFor({ state: "detached" });
    assert.equal((await focused(player)).name, "All panels", "focus after the dock's Close");
    assert.equal(await player.locator("[data-rvtt-dock]").count(), 0, "the dock stayed with nothing in it");
    await player.getByRole("button", { name: "Close Chat" }).click();
  });

  test("5. a time-up under a sheet is read out, and the alerts summary shows it (3.2.1)", async () => {
    await ops.send({ t: "room.update", settings: { turnTimerSec: 4 } });
    // Round on to Thorn's next turn, a new one, so its clock starts with the timer on.
    for (let i = 0; i < 4; i++) await ops.send({ t: "encounter.next" });
    await player.getByRole("button", { name: /^Initiative, round 2\. Your turn/ }).waitFor();
    await panelsButton(player).click();
    await player.getByRole("region", { name: "Panels" }).waitFor();

    const status = player.locator("[data-rvtt-fold-status]");
    await waitFor("the status region to read the time-up", async () => /Time is up for your turn/.test((await status.textContent()) ?? ""), 15_000);
    const summary = player.getByRole("button", { name: /^Time is up/ });
    await summary.waitFor();
    // It ends in the chevron Show has beside it (docs/design/design-v1-look-pass-2.md D28).
    assert.equal(await summary.locator("svg").count(), 1, "the summary has no chevron");
    assert.equal(await player.locator('[data-alert="timeUp"]').isVisible(), false, "the column did not fold");
    await shots.take(player, "fold-dock-time-up");

    // The summary closes the sheet and shows the alert it names.
    await summary.click();
    await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
    const f = await focused(player);
    assert.ok(f.inColumn && /Time is up for your turn/.test(f.name), `focus after the summary: ${JSON.stringify(f)}`);

    // Folding with focus in the column moves it to the summary.
    await openPanelsKeepingFocus(player);
    assert.match((await focused(player)).name, /^Time is up/);
    await player.getByRole("button", { name: "Close Panels" }).click();
    // Its words are a status and its Dismiss a button of its own, so a tap on the words dismisses nothing (D27).
    const card = player.locator('[data-alert="timeUp"]');
    await card.getByRole("status").filter({ hasText: /Time is up for your turn/ }).waitFor();
    const words = await card.getByRole("status").boundingBox();
    assert.ok(words);
    await player.mouse.click(words.x + 4, words.y + words.height / 2);
    assert.equal(await card.count(), 1, "a tap on the words dismissed the time-up");
    // Its kind leads its words, and its Dismiss is the close alone (docs/design/design-v1-icons-2.md 4).
    assert.equal(await card.locator(":scope > span:first-child svg").count(), 1, "the timer leads the time-up");
    assert.equal((await card.getByRole("button", { name: /^Dismiss Time is up/ }).innerText()).trim(), "", "Dismiss draws its close alone");
    await card.getByRole("button", { name: /^Dismiss Time is up/ }).click();
    await card.waitFor({ state: "detached" });
    await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } });
  });

  test("ic2-fold. an effect that ends leads its line with its art, then its words and the close (docs/design/design-v1-icons-2.md 4)", async () => {
    // Frightened on Thorn until the end of the next goblin's turn, which ends one turn on: an effect set to end with the turn of the creature acting runs to the end of its next one.
    const active = () => dmSocket.state?.encounter?.activeEntryId;
    assert.equal(active(), run.entries.thorn, "Thorn's turn, as test 5 left it");
    await ops.send({ t: "actor.effect.add", target: { characterId: run.thorn.characterId }, effect: { id: uuidv7(), key: "frightened", duration: { mode: "turnEnd", of: { entryId: run.entries.goblins[1] } } } });
    await waitFor("Thorn frightened", () => (dmSocket.state?.characters[run.thorn.characterId]?.actor.effects.some((e) => e.key === "frightened") ? true : null));
    await ops.send({ t: "encounter.next" });
    await ops.send({ t: "encounter.next" });
    const line = player.getByRole("group", { name: "Frightened ended on Thorn.", exact: true });
    await line.waitFor();
    const art = await line.locator(":scope > span:first-child > span").evaluate((el) => (el as unknown as { style: { maskImage: string; webkitMaskImage: string } }).style.maskImage || (el as unknown as { style: { webkitMaskImage: string } }).style.webkitMaskImage);
    assert.match(art, /conditions\/frightened\.svg/, "Frightened's art leads the line");
    await line.getByRole("status").getByText("Frightened ended on Thorn.", { exact: true }).waitFor();
    const dismiss = line.getByRole("button", { name: "Dismiss Frightened ended on Thorn", exact: true });
    assert.equal((await dismiss.innerText()).trim(), "", "Dismiss draws its close alone");
    await shots.take(player, "fold-ic2-ended-line");
    await dismiss.click();
    await line.waitFor({ state: "detached" });
    // Round on to Thorn's turn again, as the later steps find it.
    for (let i = 0; i < 4 && active() !== run.entries.thorn; i++) {
      const was = active();
      await ops.send({ t: "encounter.next" });
      await waitFor("the turn moved", () => (active() !== was ? true : null));
    }
    assert.equal(active(), run.entries.thorn);
  });

  for (const size of [
    { width: 320, height: 480 },
    { width: 375, height: 667 },
  ]) {
    for (const scale of SCALES) {
      const label = `${size.width} x ${size.height} at ${Math.round(scale * 100)}%`;
      test(`6. in a fight the dock clears the top bars and the sheet keeps 120 px: ${label}`, async () => {
        await setUp(dm, dmCdp, { ...size, scale });
        // A DM's portrait bar holds the name, the chip, Undo, Redo and Fit: the chip gives way to its dot before Fit leaves the screen.
        await assertBarInWindow(dm, `DM, ${label}`);
        await selectThornAsDm();
        await panelsButton(dm).click();
        await assertDocked(dm, scale, label);
        await dm.getByRole("button", { name: "Close Panels" }).click();
        await dm.keyboard.press("Escape");
      });
    }
  }

  for (const profile of [
    { width: 375, height: 667, top: 0, bottom: 0 },
    { width: 375, height: 812, top: 47, bottom: 34 },
  ]) {
    for (const scale of [1, 1.3]) {
      const label = `${profile.width} x ${profile.height} with ${profile.top} and ${profile.bottom} px insets at ${Math.round(scale * 100)}%`;
      test(`7. a real phone docks above the sheet: ${label}`, async () => {
        await setUp(player, playerCdp, { ...profile, scale });
        await assertBarInWindow(player, `player, ${label}`);
        await tapThorn(player);
        await panelsButton(player).click();
        await assertDocked(player, scale, label);
        if (profile.top > 0 && scale === 1.3) await shots.take(player, "fold-dock-iphone-130");
        await player.getByRole("button", { name: "Close Panels" }).click();
        await player.keyboard.press("Escape");
      });
    }
  }

  test("8. 320 x 480 at 130%: three concentration checks, a roll request and a selected token still dock above a 120 px sheet", async () => {
    await setUp(dm, dmCdp, { width: 320, height: 480, scale: 1.3 });
    for (const id of run.goblins) {
      await ops.send({ t: "actor.effect.add", target: { tokenId: id }, effect: { id: uuidv7(), key: "concentrating", spell: "Hex" } });
      await ops.send({ t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: 2 } });
    }
    await ops.send({
      t: "roll.ask",
      request: { id: uuidv7(), test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: false, resultShown: false, targets: [{ tokenId: run.thorn.id }] },
    });
    await dm.locator('[data-alert="concentration"]').nth(2).waitFor();
    await assertBarInWindow(dm, "DM, 320 x 480 at 130%");
    assert.equal(await topBar(dm).locator('[data-chip="dm"][data-chip-form="dot"]').count(), 1, "the DM's chip did not give way to its dot");
    await selectThornAsDm();
    await panelsButton(dm).click();
    await assertDocked(dm, 1.3, "320 x 480 at 130%, alerts and a token");
    const summary = dm.getByRole("button", { name: /^Concentration save \+\d/ });
    await summary.waitFor();
    const name = (await summary.getAttribute("aria-label")) ?? "";
    assert.match(name, /Goblin 1 makes a Concentration save, Goblin 2 makes a Concentration save, Goblin 3 makes a Concentration save/);
    if (!WITHOUT_ROLLS) assert.match(name, /rolls? /i, "the summary leaves out the open roll request");
    await shots.take(dm, "fold-dock-alerts-320-130");
  });

  test("9. 320 x 480 at 130% with 44 and 34 px insets: the dock's buttons move into the sheet's header", async () => {
    await setUp(dm, dmCdp, { width: 320, height: 480, scale: 1.3, top: 44, bottom: 34 });
    for (const id of run.goblins) await ops.send({ t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: 1 } });
    // Here the column has room for no whole card, so the three stand as its summary row.
    await dm.locator('[data-alert="concentration"]').nth(2).waitFor({ state: "attached" });
    await selectThornAsDm();
    // This screen is too short to dock the bar, so it opens compact over the toolbar (docs/design/design-v1-bar-dock.md 1.4), and a pointer reaches Panels only once it closes. The keyboard still does.
    await panelsButton(dm).press("Enter");
    const sheet = dm.getByRole("region", { name: "Panels" });
    await sheet.waitFor();
    await dm.waitForTimeout(150);
    assert.equal(await dm.locator("[data-rvtt-dock]").count(), 0, "the dock was drawn where it does not fit");
    const header = sheet.locator("header").first();
    const show = header.getByRole("button", { name: "Show Thorn actions" });
    const summary = header.getByRole("button", { name: /^Concentration save/ });
    await show.waitFor();
    await summary.waitFor();
    const b = await boxes(dm);
    assert.ok(b.bars && b.sheet && b.toolbar);
    assert.ok(b.sheet.height >= 120 * 1.3 - 1, `the sheet is ${b.sheet.height} px`);
    assert.ok(b.sheet.top >= b.bars.bottom - 0.5, "the sheet runs under the top bars");
    assert.ok(b.sheet.bottom <= b.toolbar.top + 1, "the sheet runs under the toolbar");
    await assertHeaderFits(sheet, 1.3, "the Panels list");
    // The header's buttons are the kit's small buttons, not hand-made pills (docs/design/design-v1-look-pass-2.md D28).
    for (const b of [show, summary]) assert.equal(await b.evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).borderTopLeftRadius), "10px", `${await b.getAttribute("aria-label")} is not a small button`);
    assert.equal(await header.getByRole("button", { name: /^Close/ }).count(), 1, "two closes in the header");
    await shots.take(dm, "fold-header-forced");

    // The header's chip shows the bar, as Show does.
    await show.click();
    await sheet.waitFor({ state: "detached" });
    assert.equal((await focused(dm)).name, "Thorn actions");

    // A real panel's subpage adds Back to the same header: Menu, then Members.
    await panelsButton(dm).press("Enter");
    await sheet.getByRole("button", { name: /^Menu/ }).click();
    const menu = dm.getByRole("region", { name: "Menu" });
    await menu.getByRole("button", { name: /^Members/ }).click();
    await menu.getByRole("button", { name: "Back to Menu" }).waitFor();
    await menu.locator("header").first().getByRole("button", { name: /^Concentration save/ }).waitFor();
    await assertHeaderFits(menu, 1.3, "Members, with Back and the dock's buttons");
    await shots.take(dm, "fold-header-forced-subpage");

    // The encounter editor asking before it discards a change: the question takes the title's place, and the dock's buttons step aside.
    await menu.getByRole("button", { name: "Close Menu" }).click();
    await panelsButton(dm).press("Enter");
    await sheet.getByRole("button", { name: /^Encounters/ }).click();
    const encounters = dm.getByRole("region", { name: "Encounters" });
    await encounters.getByRole("button", { name: "New encounter…" }).click();
    await encounters.getByLabel("Encounter name").fill("Ambush at the ford");
    await encounters.getByRole("button", { name: "Back to Encounters" }).click();
    const ask = encounters.getByRole("button", { name: "Discard changes?" });
    await ask.waitFor();
    await assertHeaderFits(encounters, 1.3, "the encounter editor asking");
    assert.equal(await encounters.locator("header").first().getByRole("button", { name: /^Concentration save/ }).count(), 0, "the dock's buttons stayed beside the question");
    await shots.take(dm, "fold-header-forced-asking");
    await pressSettled();
    await ask.click();
    await encounters.getByRole("button", { name: "New encounter…" }).waitFor();
    await encounters.locator("header").first().getByRole("button", { name: /^Concentration save/ }).waitFor();
    await encounters.getByRole("button", { name: "Close Encounters" }).click();
    await dm.keyboard.press("Escape");
    await dmCdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: 0, left: 0, right: 0 } });
  });

  describe("with a roll waiting for the player (needs the rolls' side of the dock)", { skip: WITHOUT_ROLLS ? "FOLD_WITHOUT_ROLLS=1" : false }, () => {
    test("10. Escape, Back and each Show button with a token selected and a roll asked", async () => {
      // Tall enough in a fight for the bar's strip over the card. Step 11b is on a phone that is not.
      await setUp(player, playerCdp, { width: 390, height: 844, scale: 1 });
      // The card at the screen's foot stands taller with its roll row (docs/design/design-v1-roll-request.md 5.7) and covers Thorn's
      // cell, so Later puts it aside while Thorn is tapped, and the summary brings it back.
      await player.getByRole("dialog", { name: "The DM asks for a roll" }).getByRole("button", { name: "Later" }).click();
      await tapThorn(player);
      await panelsButton(player).click();
      await player.getByRole("button", { name: /^Roll asked/ }).click();
      await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
      const card = player.getByRole("dialog", { name: "The DM asks for a roll" });
      await card.waitFor();

      const reopen = async () => {
        await panelsButton(player).click();
        await player.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).focus();
        await player.getByRole("button", { name: /^Roll asked/ }).waitFor();
      };
      // A closing sheet gives focus to the card it was hiding, before the token bar.
      await reopen();
      await player.keyboard.press("Escape");
      assert.equal((await focused(player)).inCard, true, "focus after Escape");
      await reopen();
      await player.goBack();
      await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
      assert.equal((await focused(player)).inCard, true, "focus after Back");
      // Show shows what it names.
      await reopen();
      await player.getByRole("button", { name: "Show Thorn actions" }).click();
      assert.equal((await focused(player)).name, "Thorn actions", "focus after Show");
      await reopen();
      await player.getByRole("button", { name: /^Roll asked/ }).click();
      await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
      assert.equal((await focused(player)).inCard, true, "focus after the summary");
    });

    test("11. a roll put off with Later stays put off when the sheet closes, and the summary opens it", async () => {
      await player.getByRole("dialog", { name: "The DM asks for a roll" }).getByRole("button", { name: "Later" }).click();
      await panelsButton(player).click();
      await player.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).focus();
      await player.keyboard.press("Escape");
      await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
      assert.equal(await player.getByRole("dialog", { name: "The DM asks for a roll" }).count(), 0, "Later did not hold");
      assert.equal((await focused(player)).name, "Thorn actions", "focus after Escape with the roll put off");
      await panelsButton(player).click();
      await player.getByRole("button", { name: /^Roll asked/ }).click();
      await player.getByRole("dialog", { name: "The DM asks for a roll" }).waitFor();
      assert.equal((await focused(player)).inCard, true, "focus after the summary opened the put-off roll");
    });

    test("11b. in a fight on a phone too low for the token's strip over the card, Roll asked on a sheet's edge puts the strip away and opens the card, one put off before and one that came under the strip", async () => {
      await setUp(player, playerCdp, { width: 375, height: 667, scale: 1 });
      const card = player.getByRole("dialog", { name: "The DM asks for a roll" });
      const later = card.getByRole("button", { name: "Later" });
      const opens = async (when: string) => {
        await panelsButton(player).click();
        await player.getByRole("button", { name: /^Roll asked/ }).click();
        await player.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
        await card.waitFor();
        await player.waitForTimeout(150);
        assert.equal((await focused(player)).inCard, true, `${when}: focus after the summary`);
        assert.equal(await barFrame(player).isVisible(), false, `${when}: the strip stayed over the card`);
        await later.click();
      };
      await later.click();
      await tapThorn(player);
      await opens("put off");

      await tapThorn(player);
      const id = uuidv7();
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "con" }] }, dcShown: false, resultShown: false, targets: [{ tokenId: run.thorn.id }] } });
      await player.getByRole("button", { name: /^Roll asked: the DM asks for a Constitution/ }).waitFor();
      assert.equal(await card.isVisible(), false, "the card shows beside the strip, so this phone proves nothing");
      await opens("came under the strip");
      await ops.send({ t: "roll.close", rollIds: [id] });
    });
  });

  describe("a landscape phone's alerts column (needs the rolls' cards)", { skip: WITHOUT_ROLLS ? "FOLD_WITHOUT_ROLLS=1" : false }, () => {
    test("12. at 844 x 390 concentration checks over the DM's desk, and a roll card over two chips, scroll as one column above the toolbar", async () => {
      await setUp(dm, dmCdp, { width: 844, height: 390, scale: 1 });
      // A check comes up as the damage arrives, so the page loaded above has none until the goblins take more.
      for (const id of run.goblins) await ops.send({ t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: 1 } });
      await dm.locator('[data-alert="concentration"]').nth(2).waitFor();
      await dm.getByRole("group", { name: /^Roll request: / }).first().waitFor();
      await assertColumnReachable(dm, "DM at 844 x 390");
      await shots.take(dm, "fold-landscape-dm-column");

      // Checks for a Thorn with a stat block: a save's card, or one with a bonus field, no longer fits the column on its side
      // with its roll row and folds behind the Roll asked row (docs/design/design-v1-roll-request.md 5.7). This step is about a card
      // over chips in one scrolling column.
      await ops.send({
        t: "character.update",
        characterId: run.thorn.characterId,
        patch: { level: 1, stats: { abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls: [] } },
      });
      for (const ability of ["str", "dex", "con"] as const) {
        await ops.send({
          t: "roll.ask",
          request: { id: uuidv7(), test: { kind: "check", choices: [{ ability }] }, dcShown: true, resultShown: true, targets: [{ tokenId: run.thorn.id }] },
        });
      }
      const card = player.getByRole("dialog", { name: "The DM asks for a roll" });
      // The room's long name sends the turn strip to its band, and the column under it is too short for the card, so the Roll asked row stands for it and a tap opens it whole.
      await setUp(player, playerCdp, { width: 844, height: 390, scale: 1 });
      const asked = player.getByRole("button", { name: /^Roll asked/ });
      await asked.waitFor();
      assert.ok((await turnBar(player)).strip.top >= 52, "the turn strip is not in its band");
      assert.equal(await card.isVisible(), false, "the card shows under its own Roll asked row");
      await shots.take(player, "fold-landscape-player-band-asked");
      await asked.click();
      await card.waitFor();
      const opened = (await card.boundingBox())!;
      assert.ok(opened.y >= 0 && opened.y + opened.height <= 390, `the card opened at ${JSON.stringify(opened)}, past the window`);
      // Its foot is not held to the toolbar's top, since a card asked for may rise over it. What counts is that its buttons take a tap.
      await card.getByRole("button", { name: "Later" }).click({ trial: true });
      await card.getByRole("button", { name: "Roll +1 for Thorn" }).click({ trial: true });
      await shots.take(player, "fold-landscape-player-band-card");

      // A short name leaves the strip in the top bar's row, and the column holds the card over the chips.
      await ops.send({ t: "room.update", name: "Fold" });
      try {
        await setUp(player, playerCdp, { width: 844, height: 390, scale: 1 });
        await card.waitFor();
        await player.getByRole("button", { name: /^Rolls \d+\/\d+/ }).waitFor();
        await assertColumnReachable(player, "player at 844 x 390");
        await shots.take(player, "fold-landscape-player-column");
      } finally {
        await ops.send({ t: "room.update", name: run.roomName });
      }
    });
  });

  describe("a scrolled alerts column under a sheet (needs the rolls' cards)", { skip: WITHOUT_ROLLS ? "FOLD_WITHOUT_ROLLS=1" : false }, () => {
    test("13. a column scrolled down and folded under a sheet: the summary brings the check it names back into view, and it takes a tap", async () => {
      await setUp(dm, dmCdp, { width: 320, height: 480, scale: 1.3 });
      for (const id of run.goblins) await ops.send({ t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: 1 } });
      await dm.locator('[data-alert="concentration"]').nth(2).waitFor();
      // Down to the column's foot, so the first check, which the summary will name, is out of sight above. The column keeps its place while folded.
      const scrolled = await dm.locator('[data-alert="concentration"]').first().evaluate((alert) => {
        type Box = { parentElement: Box | null; scrollTop: number; scrollHeight: number; clientHeight: number };
        const styleOf = (globalThis as unknown as { getComputedStyle(el: unknown): { overflowY: string } }).getComputedStyle;
        let box = (alert as unknown as Box).parentElement;
        while (box && styleOf(box).overflowY !== "auto") box = box.parentElement;
        if (!box) return null;
        box.scrollTop = box.scrollHeight;
        return { scrolls: box.scrollHeight > box.clientHeight, top: box.scrollTop };
      });
      assert.ok(scrolled?.scrolls, "the column has nothing to scroll at this size, so this step shows nothing");
      await panelsButton(dm).click();
      const sheet = dm.getByRole("region", { name: "Panels" });
      await sheet.waitFor();
      await dm.getByRole("button", { name: /^Concentration save/ }).click();
      await sheet.waitFor({ state: "detached" });

      const shown = await dm.evaluate(() => {
        type Node = El & { parentElement: Node | null; contains(other: unknown): boolean };
        const g = globalThis as unknown as { document: Doc & { elementFromPoint(x: number, y: number): unknown }; getComputedStyle(el: unknown): { overflowY: string } };
        const active = g.document.activeElement as Node | null;
        const check = active?.closest('[data-alert="concentration"]') as Node | null;
        let box = check?.parentElement ?? null;
        while (box && g.getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
        if (!active || !check || !box) return null;
        const r = active.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        const hit = g.document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        return {
          name: active.getAttribute("aria-label") ?? active.textContent ?? "",
          first: check === g.document.querySelector('[data-alert="concentration"]'),
          inside: r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5,
          tappable: hit === active || active.contains(hit),
        };
      });
      assert.ok(shown, "focus is not in a concentration check");
      assert.ok(shown.first, "focus went to another check than the one the summary names");
      assert.ok(shown.inside, `"${shown.name}" has focus out of the column's view`);
      assert.ok(shown.tappable, `"${shown.name}" is covered`);
      await shots.take(dm, "fold-column-revealed");
    });
  });

  test("14. with a token selected, arrows in the bar's HP field move its caret and leave the token where it stands", async () => {
    await setUp(dm, dmCdp, { width: 1280, height: 800, scale: 1 });
    const p = await pagePoint(dm, run.bounds, { x: run.thorn.x + 0.5, y: run.thorn.y + 0.5 });
    await dm.mouse.click(p.x, p.y);
    const bar = dm.getByRole("dialog", { name: "Thorn actions" });
    await bar.waitFor();
    const field = bar.getByRole("textbox", { name: "HP change" });
    const where = () => {
      const t = dmSocket.state?.tokens[run.thorn.id];
      return t ? { x: t.x, y: t.y } : null;
    };
    const before = where();
    assert.ok(before, "Thorn is not in the DM's view");
    await field.click();
    await dm.keyboard.type("12");
    await dm.keyboard.press("ArrowLeft");
    await dm.keyboard.type("7");
    assert.equal(await field.inputValue(), "172", "the arrow did not move the caret");
    // A nudge would reach the server's state at once: give it the time it would take.
    await dm.waitForTimeout(400);
    assert.deepEqual(where(), before, "the arrow moved the token");
    await field.fill("");
    await dm.keyboard.press("Escape");
  });

  test("15. an upright tablet at 820 x 1180: the docked bar folds under a sheet, and Show brings it back to its stored spot with focus on its frame", async () => {
    // A resize, not a reload: this run has loaded the page many times, and the server's snapshot budget would make the next load wait.
    await dm.setViewportSize({ width: 820, height: 1180 });
    const p = await pagePoint(dm, run.bounds, { x: run.thorn.x + 0.5, y: run.thorn.y + 0.5 });
    await dm.mouse.click(p.x, p.y);
    const bar = barFrame(dm);
    await bar.waitFor();
    assert.equal(await bar.getAttribute("data-bar-mode"), "dock", "the tablet's bar does not dock");
    // Moved off its default spot by the grip's keys, so Show's return to it means something.
    await bar.getByRole("button", { name: "Move window", exact: true }).focus();
    await dm.keyboard.press("Shift+ArrowUp");
    // How far down that is depends on the cards that stand over the window, so the step reads it.
    const stored = () => dm.evaluate(() => (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem("rvtt.tokenBarSpot"));
    const spot = await waitFor("the moved window's spot stored", stored);
    assert.match(spot, /^\{"corner":"tr","x":0,"y":[1-9]\d*\}$/, "the grip's keys left the window at its default spot");
    const docked = await bar.boundingBox();
    assert.ok(docked, "the bar has no box");
    await panelsButton(dm).click();
    await assertDocked(dm, 1, "820 x 1180, a docked bar");
    assert.equal(await bar.isVisible(), false, "the docked bar did not fold under the sheet");
    await dm.getByRole("button", { name: "Show Thorn actions" }).click();
    await dm.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
    const back = await bar.boundingBox();
    assert.ok(back && Math.abs(back.x - docked.x) < 1 && Math.abs(back.y - docked.y) < 1, `Show did not bring the bar back to its spot: ${JSON.stringify({ docked, back })}`);
    assert.equal((await focused(dm)).name, "Thorn actions");
    assert.equal(await stored(), spot, "the stored spot changed");
    await shots.take(dm, "fold-tablet-docked-back");
    await bar.getByRole("button", { name: "Reset window position and size", exact: true }).click();
    await dm.keyboard.press("Escape");
  });

  test("lp3-dock-a. an upright tablet at 820 x 1180: the sheet stands no wider than a medium dialog in the middle of the map, and the dock row on its edge takes its width and place (docs/design/design-v1-look-pass.md 2.8)", async () => {
    // Still 820 x 1180 from the step before, which resized rather than reloaded for the server's snapshot budget.
    await tapThorn(dm);
    await panelsButton(dm).click();
    await assertDocked(dm, 1, "820 x 1180, the sheet and its dock");
    const b = await boxes(dm);
    const width = b.sheet!.right - b.sheet!.left;
    assert.ok(Math.abs(width - 560) <= 1, `the sheet is ${width} px wide, not a medium dialog's 560`);
    assert.ok(Math.abs(b.sheet!.left - (820 - width) / 2) <= 1, `the sheet is not centered: ${b.sheet!.left} to ${b.sheet!.right}`);
    await shots.take(dm, "fold-lp3-tablet-sheet-dock");
    await dm.getByRole("button", { name: "Close Panels" }).click();
    await dm.keyboard.press("Escape");
  });

  test("fu21b-3. the dock's alerts summary, tapped with a token's bar folded under the sheet, hands focus to the check it names and to nothing on the way (FU20B-OP-12)", async () => {
    // Still 820 x 1180 from the steps before, which resized rather than reloaded for the server's snapshot budget.
    const goblin = run.goblins[0]!;
    await ops.send({ t: "actor.effect.add", target: { tokenId: goblin }, effect: { id: uuidv7(), key: "concentrating", spell: "Bless" } });
    await ops.send({ t: "actor.hp", target: { tokenId: goblin }, change: { kind: "damage", amount: 1 } });
    await dm.locator('[data-alert="concentration"]').first().waitFor();
    await tapThorn(dm);
    await panelsButton(dm).click();
    await assertDocked(dm, 1, "820 x 1180, a check and a token");
    const summary = dm.locator("[data-rvtt-dock]").getByRole("button", { name: /^Concentration save/ });
    await summary.waitFor();
    // Every element that takes focus from here on, in order.
    await dm.evaluate(() => {
      type Target = { getAttribute(name: string): string | null; textContent: string | null; closest(s: string): unknown };
      const g = globalThis as unknown as { document: { addEventListener(type: string, f: (e: { target: Target }) => void): void }; rvttFocusLog?: string[] };
      g.rvttFocusLog = [];
      g.document.addEventListener("focusin", (e) => {
        const t = e.target;
        const where = t.closest('[role="dialog"][aria-label$="actions"]') ? "bar" : t.closest("[data-alert]") ? "column" : "other";
        g.rvttFocusLog?.push(`${where}: ${t.getAttribute("aria-label") ?? t.textContent?.trim() ?? ""}`);
      });
    });
    await summary.click();
    await dm.getByRole("region", { name: "Panels" }).waitFor({ state: "detached" });
    await waitFor("focus in the check", async () => ((await focused(dm)).inColumn ? true : null));
    const log = await dm.evaluate(() => (globalThis as unknown as { rvttFocusLog?: string[] }).rvttFocusLog ?? []);
    // The summary's own focus from the click comes first.
    const after = log.slice(log.findIndex((l) => /Concentration save/.test(l) && !l.startsWith("column")) + 1);
    assert.ok(after.length > 0 && after.every((l) => l.startsWith("column")), `focus went elsewhere on its way to the check: ${JSON.stringify(log)}`);
    await dm.keyboard.press("Escape");
  });

  test("16. no page errors along the way", () => {
    assert.deepEqual(dmConsole.errors.filter((e) => e.startsWith("uncaught")), []);
    assert.deepEqual(playerConsole.errors.filter((e) => e.startsWith("uncaught")), []);
  });
});
