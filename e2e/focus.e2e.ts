import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { ConsoleWatch, openSideTab, OpSocket, pickOption, pickTool, readCamera, Shots, SocketWatch, startServer, tapCell, touchSwipe, waitFor, type Server } from "./harness.ts";
import { PRESS_AGAIN_MS } from "../client/lib/pressAgain.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * Where focus goes as layers open and close, pressed with real keys
 * (docs focus contract 1.1 to 1.3 and 1.9, fresh-eyes FE-B3, FE-B5, FE-39
 * and FE-33's closes), reading `document.activeElement` after each step:
 *
 * - Home's Create room by Enter lands on "Save your DM link", and Continue
 *   to the room by Enter on the room's name.
 * - A panel's sheet closed by Escape, its Close, Back or a swipe gives
 *   focus back to what opened it, Panels, on a phone and where the tool
 *   pair shows, a press that does not focus (Safari's) included. In a
 *   landscape sheet beside the token window, Panels, not the window.
 * - A search that opened by Ctrl+K from the page lands on the map once its
 *   panel closes, and one opened with focus on Fit map goes back to Fit.
 * - A tablet crossing 900 px with Log open keeps focus on Log: its tab,
 *   then its sheet's title.
 * - The token window closed by Enter on Close gives focus to the map, and a
 *   stale press on Fit map never becomes its opener.
 * - After a click on the map, a token window opened from its Initiative row
 *   and a panel's sheet opened from Panels close to the map, not to the row
 *   or to Panels, and Space held over the map moves it, also after an
 *   arrow key moved the token or a typed HP change, which gives focus
 *   back to the page and draws no ring around the map.
 * - A tap that selects another token leaves focus on the page, a label's
 *   pane and a dialog that opened from the page give it to the map, and the
 *   preview of a player gives it back to View.
 * - More panels by Enter opens on its first panel, and by a click leaves
 *   focus on More until Up goes to the last.
 * - Panels by Enter starts at the list's title, and Tab goes on into the
 *   sheet. Down on the pair's second tool opens Tools.
 * - A scene and a journal page deleted by keys give focus to the row that
 *   took the place of theirs, and Party keeps it as it folds.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus seventy-nine, one file
 * after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 79;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-focus-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let phoneContext: BrowserContext;
let phone: Page;
let phoneCdp: CDPSession;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const consoles = { dm: new ConsoleWatch("dm"), phone: new ConsoleWatch("phone") };

const run = { roomId: "", roomName: `E2E focus ${new Date().toISOString().slice(0, 19)}`, dmLink: "", sceneId: "", bounds: { w: 0, h: 0 }, goblin: { id: uuidv7(), x: 0, y: 0 }, password: "" };

/** The layout of a 1366 x 657 browser window at 200%, too short for a row of options over the toolbar, so the toolbar shows Select and one tool as a pair. */
const PAIR = { width: 683, height: 328 };
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };

/** The page-side shapes the reads use, as e2e code has no DOM types. */
type DomEl = {
  tagName: string;
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  closest(selector: string): DomEl | null;
  ownerDocument: { activeElement: DomEl | null; body: DomEl };
  dispatchEvent(e: unknown): boolean;
};

/** What has focus: its tag, role and name, and which sheet, menu or window it sits in. "body" when nothing has it. */
type Focus = { tag: string; role: string | null; name: string; map: boolean; sheet: string | null; menu: string | null; window: string | null; tab: boolean };

function focused(page: Page): Promise<Focus> {
  return page.locator(":root").evaluate((node) => {
    const root = node as unknown as DomEl;
    const el = root.ownerDocument.activeElement;
    if (!el || el === root.ownerDocument.body) return { tag: "body", role: null, name: "", map: false, sheet: null, menu: null, window: null, tab: false };
    return {
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role"),
      name: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 60),
      map: el.hasAttribute("data-focus-page"),
      sheet: el.closest("dialog[data-rvtt-sheet]")?.getAttribute("aria-label") ?? null,
      menu: el.closest('[role="menu"]')?.getAttribute("aria-label") ?? null,
      window: el.closest('[role="dialog"]:not(dialog)')?.getAttribute("aria-label") ?? null,
      tab: el.getAttribute("role") === "tab",
    };
  });
}

/** Waits until focus matches, and says where it is when it never does. */
async function focusIs(page: Page, what: string, check: (f: Focus) => boolean, timeoutMs = 5_000): Promise<Focus> {
  return waitFor(what, async () => {
    const f = await focused(page);
    return check(f) ? f : null;
  }, timeoutMs).catch(async (err: unknown) => {
    throw new Error(`${String(err)}: focus is on ${JSON.stringify(await focused(page))}`);
  });
}

const onPanels = (f: Focus) => f.tag === "button" && /^Panels/.test(f.name) && f.sheet === null;
const onMap = (f: Focus) => f.map;

/** A click that does not move focus, as Safari's and VoiceOver's on a button. */
async function pressWithoutFocus(control: Locator): Promise<void> {
  await control.evaluate((el) => {
    const C = (globalThis as unknown as { MouseEvent: new (type: string, init: { bubbles: boolean; cancelable: boolean; detail: number }) => unknown }).MouseEvent;
    (el as unknown as DomEl).dispatchEvent(new C("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
}

const sheet = (page: Page, title: string) => page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
const panelsButton = (page: Page) => page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ });
const tile = (page: Page, name: string) => sheet(page, "Panels").getByRole("button", { name: new RegExp(`^${name}`) });

async function openRoom(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(size);
  await page.goto(`${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** Panels by Enter, then a tile by Enter: the panel's sheet opens with focus in it. */
async function openByKeys(page: Page, name: string): Promise<void> {
  await panelsButton(page).focus();
  await page.keyboard.press("Enter");
  await sheet(page, "Panels").waitFor();
  await tile(page, name).focus();
  await page.keyboard.press("Enter");
  await sheet(page, name).waitFor();
}

async function goblinWindow(page: Page): Promise<Locator> {
  await tapCell(page, run.bounds, run.goblin);
  const win = page.getByRole("dialog", { name: /Goblin/ }).first();
  await win.waitFor();
  return win;
}

/** A click on open map toward the screen's left edge, away from the tokens in its middle. Returns where. */
async function clickOpenMap(page: Page): Promise<{ x: number; y: number }> {
  const { width, height } = page.viewportSize()!;
  const at = await page.evaluate(
    ({ width, height }) => {
      const doc = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): DomEl | null } }).document;
      for (let x = 20; x < width / 3; x += 20) for (let y = Math.round(height / 2); y < height - 20; y += 20) if (doc.elementFromPoint(x, y)?.closest(".konvajs-content")) return { x, y };
      return null;
    },
    { width, height },
  );
  assert.ok(at, "no open map toward the left edge");
  await page.mouse.click(at.x, at.y);
  return at;
}

/** Space held for a drag from `from` moves the map. */
async function spaceMoves(page: Page, from: { x: number; y: number }, when: string): Promise<void> {
  const was = await readCamera(page);
  await page.keyboard.down("Space");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  const now = await readCamera(page);
  assert.ok(was && now && (was.x !== now.x || was.y !== now.y), `${when}: Space and a drag did not move the map: ${JSON.stringify({ was, now, focus: await focused(page) })}`);
}

describe("raccoon-vtt: where focus goes as layers open and close", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    dm = await dmContext.newPage();
    consoles.dm.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    ops?.close();
    if (run.roomId && dmContext) {
      try {
        await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("fe-39 home. Create room by Enter lands on Save your DM link, and Continue to the room by Enter on the room's name", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByLabel("Your name").press("Enter");
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    await focusIs(dm, "focus on the step's name", (f) => f.tag === "h1" && f.name === "Save your DM link");
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    run.dmLink = link;
    await dm.getByLabel("I saved my DM link").check();
    // fe-39 entry
    await dm.getByRole("button", { name: "Continue to the room" }).focus();
    await dm.keyboard.press("Enter");
    await waitFor("the DM's snapshot", () => dmSocket.state);
    await focusIs(dm, "focus on the room's name", (f) => f.tag === "h1" && f.name === run.roomName, 15_000);

    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    run.bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    run.goblin = { ...run.goblin, x: Math.floor(run.bounds.w / 2), y: Math.floor(run.bounds.h / 2) };
    const actor = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 2, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    await ops.send({ t: "token.create", token: { id: run.goblin.id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Goblin", x: run.goblin.x, y: run.goblin.y, disposition: "hostile", actor: { inline: actor } } });
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Orc", x: run.goblin.x + 2, y: run.goblin.y, disposition: "hostile", actor: { inline: actor } } });
    await ops.send({ t: "build.label", sceneId: run.sceneId, labelId: uuidv7(), label: { x: run.goblin.x - 2.5, y: run.goblin.y + 0.5, text: "Gate", size: 1 } });
    const headers = { Origin: server.origin, "content-type": "application/json" };
    phoneContext = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const joined = await phoneContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await phoneContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `Pat's join answered ${done.status()}`);
    // The phone below signs in as the DM, so Pat's session goes with this context.
    await phoneContext.close();
  });

  test("fe-b3 escape and close. where the pair shows, Panels by Enter starts at the list's title, and Log closed by Escape or by Enter on Close Log gives focus back to Panels", async () => {
    await openRoom(dm, PAIR);
    await panelsButton(dm).focus();
    await dm.keyboard.press("Enter");
    await sheet(dm, "Panels").waitFor();
    // fe-39 list
    await focusIs(dm, "focus on the list's title", (f) => f.tag !== "button" && f.name === "Panels" && f.sheet === "Panels");
    await dm.keyboard.press("Tab");
    await focusIs(dm, "Tab goes on into the sheet", (f) => f.sheet === "Panels" && f.tag !== "body");
    await tile(dm, "Chat").focus();
    await dm.keyboard.press("Enter");
    await sheet(dm, "Chat").waitFor();
    await dm.keyboard.press("Escape");
    await sheet(dm, "Chat").waitFor({ state: "detached" });
    await focusIs(dm, "Escape: focus on Panels", onPanels);
    await shots.take(dm, "focus-b3-escape-pair");

    await openByKeys(dm, "Chat");
    await sheet(dm, "Chat").getByRole("button", { name: "Close Chat" }).focus();
    await dm.keyboard.press("Enter");
    await sheet(dm, "Chat").waitFor({ state: "detached" });
    await focusIs(dm, "Close Log: focus on Panels", onPanels);
  });

  test("fe-b3 press. a press that does not focus, as Safari's, on Panels, Log and Close Log still gives focus back to Panels", async () => {
    await openRoom(dm, PAIR);
    await pressWithoutFocus(panelsButton(dm));
    await sheet(dm, "Panels").waitFor();
    await pressWithoutFocus(tile(dm, "Chat"));
    await sheet(dm, "Chat").waitFor();
    await pressWithoutFocus(sheet(dm, "Chat").getByRole("button", { name: "Close Chat" }));
    await sheet(dm, "Chat").waitFor({ state: "detached" });
    await focusIs(dm, "focus on Panels", onPanels);
  });

  test("fe-b3 search. Ctrl+K from the page, a result that opens a panel, then its Close by Enter, lands on the map, and from Fit map goes back to Fit map", async () => {
    await openRoom(dm, PAIR);
    const search = dm.locator("dialog[data-search-sheet]");
    const land = async () => {
      await search.waitFor();
      await dm.locator("[data-search-field]").fill("theme");
      await dm.locator('[data-search-row="setting:menu.this-device.theme.choice"]').waitFor();
      while ((await dm.locator('[data-search-row="setting:menu.this-device.theme.choice"]').getAttribute("aria-selected")) !== "true") await dm.keyboard.press("ArrowDown");
      await dm.keyboard.press("Enter");
      await search.waitFor({ state: "detached" });
      const open = dm.locator("dialog[data-rvtt-sheet]").filter({ visible: true });
      await open.first().waitFor();
      // Escape on the landed choice, not a text field, closes the sheet once the focus-escape lane's row 5 lands. Its Close by Enter takes the same return.
      await open.first().getByRole("button", { name: /^Close / }).first().press("Enter");
      await waitFor("the sheet closed", async () => ((await open.count()) === 0 ? true : null));
    };
    await dm.locator(":root").evaluate((node) => ((node as unknown as { ownerDocument: { activeElement: { blur(): void } | null } }).ownerDocument.activeElement?.blur()));
    await dm.keyboard.press("Control+k");
    await land();
    await focusIs(dm, "Ctrl+K from the page: focus on the map", onMap);

    // fe-b3 search chain
    await dm.getByRole("button", { name: /^Fit the map/ }).focus();
    await dm.keyboard.press("Control+k");
    await land();
    await focusIs(dm, "from Fit map: focus back on Fit map", (f) => /^Fit the map/.test(f.name));
  });

  test("fe-b3 unfolded bar. in a landscape sheet beside the token window, Panels, Dice, Escape gives focus back to Panels, not the window", async () => {
    await openRoom(dm, SIDEWAYS);
    await goblinWindow(dm);
    await openByKeys(dm, "Dice");
    await dm.keyboard.press("Escape");
    await sheet(dm, "Dice").waitFor({ state: "detached" });
    await focusIs(dm, "focus on Panels", onPanels);
  });

  test("fe-b3 crossing. a tablet with Log open and focus in it keeps focus on Log as it widens past 900 px and narrows again", async () => {
    await openRoom(dm, { width: 820, height: 1180 });
    await openByKeys(dm, "Chat");
    await focusIs(dm, "focus in Log's sheet", (f) => f.sheet === "Chat");
    await dm.setViewportSize({ width: 1180, height: 820 });
    await focusIs(dm, "wide: focus on Log's tab", (f) => f.tab && /^Chat/.test(f.name));
    await dm.setViewportSize({ width: 820, height: 1180 });
    await focusIs(dm, "narrow again: focus on the sheet's title", (f) => f.sheet === "Chat" && f.tag !== "button" && f.name === "Chat");
    await dm.keyboard.press("Escape");
  });

  test("fe-33 close. the token window closed by Enter on Close gives focus to the map", async () => {
    await openRoom(dm, DESK);
    const win = await goblinWindow(dm);
    await win.getByRole("button", { name: /^Close/ }).first().focus();
    await dm.keyboard.press("Enter");
    await win.waitFor({ state: "detached" });
    await focusIs(dm, "focus on the map", onMap);
  });

  test("fe-33 stale press. a press on Fit map that did not focus, a tap on the map and a token selected: Escape twice lands on the map, not Fit map", async () => {
    await openRoom(dm, DESK);
    await pressWithoutFocus(dm.getByRole("button", { name: /^Fit the map/ }));
    await tapCell(dm, run.bounds, { x: 1, y: 1 });
    const win = await goblinWindow(dm);
    await dm.keyboard.press("Escape");
    await dm.keyboard.press("Escape");
    await win.waitFor({ state: "detached" });
    await focusIs(dm, "focus on the map", onMap);
  });

  test("fe-33 map press. a token opened from its Initiative row and let go of by a click on open map leaves focus on the map: Space moves it and presses no row", async () => {
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblin.id, value: 12 }] });
    try {
      await openRoom(dm, DESK);
      await openSideTab(dm, "Initiative");
      await dm.locator("[data-row-button]").filter({ hasText: "Goblin" }).first().click();
      const win = dm.getByRole("dialog", { name: /Goblin/ }).first();
      await win.waitFor();
      const at = await clickOpenMap(dm);
      await win.waitFor({ state: "detached" });
      await focusIs(dm, "focus on the map, not the row", onMap);
      await spaceMoves(dm, at, "after the row and the map");
      await dm.waitForTimeout(300);
      assert.equal(await win.count(), 0, "Space pressed the row and opened the goblin again");
      // The drag's own press left focus on the page, where Space holds the map too.
      assert.equal((await focused(dm)).tag, "body");

      // The same with a click on the goblin itself, which keeps its window, then keys that move no focus: the arrows step it away and back.
      const col = () => dmSocket.state?.tokens[run.goblin.id]?.x;
      const open = async () => {
        await dm.locator("[data-row-button]").filter({ hasText: "Goblin" }).first().click();
        await win.waitFor();
        await tapCell(dm, run.bounds, run.goblin);
        await dm.waitForTimeout(300);
        assert.equal(await win.count(), 1, "a click on the goblin closed its window");
        assert.equal((await focused(dm)).tag, "body");
      };
      const arrows = async () => {
        await dm.keyboard.press("ArrowRight");
        await waitFor("the goblin one step right", () => (col() === run.goblin.x + 1 ? true : null));
        await dm.keyboard.press("ArrowLeft");
        await waitFor("the goblin back", () => (col() === run.goblin.x ? true : null));
      };
      const mapRing = () => dm.locator("[data-rvtt-on-board][data-rvtt-ring]").evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { outlineStyle: string } }).getComputedStyle(el).outlineStyle);
      const letGo = async (when: string) => {
        await dm.keyboard.press("Escape");
        await win.waitFor({ state: "detached" });
        await focusIs(dm, `${when}: focus on the map, not the row`, onMap);
        assert.equal(await mapRing(), "solid", `${when}: the map draws its ring for focus a key gave it`);
        await spaceMoves(dm, at, when);
        await dm.waitForTimeout(300);
        assert.equal(await win.count(), 0, `${when}: Space pressed the row`);
      };
      await open();
      await arrows();
      await letGo("after the arrows");

      // A typed HP change gives focus back to the page and draws no ring around the map, and the arrows and the next digit still work.
      await open();
      const field = win.getByRole("textbox", { name: "HP change", exact: true });
      for (const [digit, left] of [["2", 5], ["1", 4]] as const) {
        await dm.keyboard.press(digit);
        await waitFor(`HP change holds ${digit}`, async () => ((await field.inputValue()) === digit ? true : null));
        await dm.keyboard.press("Enter");
        await waitFor(`${left} HP left`, () => {
          const actor = dmSocket.state?.tokens[run.goblin.id]?.actor;
          return actor && "inline" in actor && actor.inline.hp.cur === left ? true : null;
        });
        await focusIs(dm, `Enter on ${digit}: focus on the page`, (f) => f.tag === "body");
        assert.equal(await mapRing(), "none", `Enter on ${digit} drew a ring around the map`);
      }
      await arrows();
      await letGo("after a typed HP change");
    } finally {
      await ops.send({ t: "encounter.end" });
    }
  });

  test("fe-33 map press, a sheet. where the pair shows, Panels by mouse, a click on open map, then Escape leaves focus on the map: Space moves it and opens no list", async () => {
    await openRoom(dm, PAIR);
    await panelsButton(dm).click();
    await sheet(dm, "Panels").waitFor();
    const at = await clickOpenMap(dm);
    await dm.keyboard.press("Escape");
    await sheet(dm, "Panels").waitFor({ state: "detached" });
    await focusIs(dm, "focus on the map, not Panels", onMap);
    await spaceMoves(dm, at, "after the sheet");
    await dm.waitForTimeout(300);
    assert.equal(await sheet(dm, "Panels").count(), 0, "Space opened the list again");
  });

  test("fe-33 next token. a tap that selects another token leaves focus on the page, not in its window", async () => {
    await openRoom(dm, DESK);
    const win = await goblinWindow(dm);
    await tapCell(dm, run.bounds, { x: run.goblin.x + 2, y: run.goblin.y });
    await dm.getByRole("dialog", { name: /Orc/ }).first().waitFor();
    await win.waitFor({ state: "detached" });
    await dm.waitForTimeout(200);
    assert.equal((await focused(dm)).tag, "body");
  });

  test("fe-33 pane and dialog. a label's pane closed from its field, and the shortcut sheet opened from the page, give focus to the map", async () => {
    await openRoom(dm, DESK);
    await pickTool(dm, "Map builder");
    await pickOption(dm, "Map builder", "Builder mode", "Label");
    await tapCell(dm, run.bounds, { x: run.goblin.x - 3, y: run.goblin.y });
    const pane = dm.getByRole("dialog", { name: "Edit label" });
    await pane.getByLabel("Label text").focus();
    await dm.keyboard.press("Escape");
    await pane.waitFor({ state: "detached" });
    await focusIs(dm, "the pane: focus on the map", onMap);

    await openRoom(dm, DESK);
    assert.equal((await focused(dm)).tag, "body");
    await dm.keyboard.press("?");
    const open = dm.locator("dialog[open]");
    await open.first().waitFor();
    await dm.keyboard.press("Escape");
    await waitFor("the shortcut sheet closed", async () => ((await open.count()) === 0 ? true : null));
    await focusIs(dm, "the dialog: focus on the map", onMap);
  });

  test("fe-33 preview. Escape in a field of the view as a player closes the preview, with focus back on View", async () => {
    await openRoom(dm, DESK);
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: "DM" });
    await openGroup(panel, "Preview");
    await panel.getByRole("button", { name: "View as Pat", exact: true }).focus();
    await dm.keyboard.press("Enter");
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.locator(".konvajs-content").first().waitFor();
    await openSideTab(preview, "Chat");
    await preview.getByRole("tabpanel", { name: "Chat" }).getByRole("textbox").first().focus();
    await dm.keyboard.press("Escape");
    await preview.waitFor({ state: "detached" });
    await focusIs(dm, "focus on View", (f) => f.tag === "button" && f.name === "View as Pat");
  });

  test("fe-39 more. More panels by Enter opens on its first panel, and by a click keeps focus until Up goes to the last", async () => {
    await openRoom(dm, DESK);
    const more = dm.getByRole("tab", { name: "More panels" });
    const items = dm.getByRole("menu", { name: "More panels" }).locator('[role^="menuitem"]');
    await more.focus();
    await dm.keyboard.press("Enter");
    // Two panels stands above the panels as a choice of its own, so the first panel is where the menu starts.
    await focusIs(dm, "focus on the menu's first panel", (f) => f.menu === "More panels" && f.name === "Areas");
    await dm.keyboard.press("Escape");
    await focusIs(dm, "Escape: back on More", (f) => f.tab && f.menu === null);
    await more.click();
    await items.first().waitFor();
    assert.equal((await focused(dm)).tab, true, "a click leaves focus on More");
    await dm.keyboard.press("ArrowUp");
    await focusIs(dm, "Up: focus in the menu", (f) => f.menu === "More panels");
    assert.equal(await items.last().evaluate((el) => (el as unknown as DomEl).ownerDocument.activeElement === (el as unknown as DomEl)), true, "on its last item");
  });

  test("fe-33 options row home. the Area tool's Spell field sits in a row whose home is the Area button, and Escape from the field goes there", async () => {
    await openRoom(dm, DESK);
    await pickTool(dm, "Area");
    const spell = dm.locator("[data-options-row]").getByRole("combobox", { name: "Spell" });
    await spell.waitFor();
    const home = await spell.evaluate((el) => {
      const from = (el as unknown as DomEl).closest("[data-focus-home]") as unknown as { getAttribute(n: string): string; ownerDocument: { getElementById(id: string): DomEl | null } } | null;
      const button = from?.ownerDocument.getElementById(from.getAttribute("data-focus-home"));
      return button ? { tag: button.tagName.toLowerCase(), name: button.getAttribute("aria-label") ?? button.textContent } : null;
    });
    assert.deepEqual(home, { tag: "button", name: "Area" });
    await spell.focus();
    await dm.keyboard.type("fire");
    const found = dm.getByRole("dialog", { name: "Spells" });
    await found.waitFor();
    // The first Escape closes the spells the text found, by the pop-up's own rule, and the next leaves the field.
    await dm.keyboard.press("Escape");
    await found.waitFor({ state: "detached" });
    await focusIs(dm, "Escape with the spells open: still in Spell", (f) => f.name === "Spell");
    await dm.keyboard.press("Escape");
    await focusIs(dm, "Escape in Spell: the Area button", (f) => f.tag === "button" && f.name === "Area");
  });

  test("fe-b5. where the pair shows, Down on the second tool while not in use opens Tools, and Enter still picks it", async () => {
    await openRoom(dm, PAIR);
    const tools = dm.getByRole("navigation", { name: "Tools" });
    const second = tools.locator("button[data-tool]").nth(1);
    assert.notEqual(await second.getAttribute("data-tool"), "select", "the pair shows a second tool");
    assert.equal(await second.getAttribute("data-active"), "false");
    assert.equal(await second.getAttribute("aria-haspopup"), "menu");
    await second.focus();
    await dm.keyboard.press("ArrowDown");
    await focusIs(dm, "focus in Tools", (f) => f.menu === "Tools");
    await dm.keyboard.press("Escape");
    const name = (await second.getAttribute("aria-label")) ?? "";
    await focusIs(dm, "back on the tool", (f) => f.tag === "button" && f.menu === null && f.name === name);
    await dm.keyboard.press("Enter");
    await waitFor("the tool picked", async () => ((await second.getAttribute("data-active")) === "true" ? true : null));
    await dm.keyboard.press("Escape");
  });

  test("fe-b3 phone. on a phone, Log closed by Back and by a swipe down gives focus back to Panels", async () => {
    phoneContext = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    phone = await phoneContext.newPage();
    phoneCdp = await phoneContext.newCDPSession(phone);
    // Signing in by the DM link first asks who this is, which the server answers with these two.
    consoles.phone.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/, /status of 409 .*\/api\/rooms\/[0-9A-Z]{8}\/dm\)$/];
    consoles.phone.attach(phone);
    await phone.goto(run.dmLink);
    await phone.getByRole("button", { name: /Dana the DM/ }).tap();
    await phone.getByRole("status", { name: "Connected" }).first().waitFor();
    await phone.locator(".konvajs-content").first().waitFor();
    await panelsButton(phone).tap();
    await tile(phone, "Chat").tap();
    await sheet(phone, "Chat").waitFor();
    await phone.goBack();
    await sheet(phone, "Chat").waitFor({ state: "detached" });
    await focusIs(phone, "Back: focus on Panels", onPanels);

    await panelsButton(phone).tap();
    await tile(phone, "Chat").tap();
    const log = sheet(phone, "Chat");
    await log.waitFor();
    const box = (await log.boundingBox())!;
    const x = box.x + box.width / 2;
    await touchSwipe(phoneCdp, { x, y: box.y + 12 }, { x, y: box.y + box.height + 200 }, { steps: 12, everyMs: 16 });
    await log.waitFor({ state: "detached" });
    await focusIs(phone, "swipe: focus on Panels", onPanels);
  });

  /** The red answer of a question, pressed by its key once it takes one. */
  async function answerByKeys(yes: Locator): Promise<void> {
    await yes.waitFor();
    await dm.waitForTimeout(PRESS_AGAIN_MS + 50);
    await yes.focus();
    await dm.keyboard.press("Enter");
  }

  test("pw-1. a scene deleted by keys gives focus to the dots of the scene that took its row, else of the last one, and with the rest in a shut folder to the folder", async () => {
    const scene = (name: string, folder?: string) => ops.send({ t: "scene.create", scene: { id: uuidv7(), name, bounds: { w: 20, h: 14 }, fogEnabled: false, ...(folder ? { folder } : null) } });
    const deleteByKeys = async (name: string) => {
      await dm.getByRole("button", { name: `More for ${name}`, exact: true }).focus();
      await dm.keyboard.press("Enter");
      await dm.getByRole("menuitem", { name: /^Delete scene/ }).focus();
      await dm.keyboard.press("Enter");
      await answerByKeys(dm.getByRole("dialog", { name: `Delete ${name}?` }).getByRole("button", { name: "Delete scene", exact: true }));
      await waitFor(`${name} gone`, () => !Object.values(dmSocket.state!.scenes).some((s) => s!.name === name) || null);
    };
    for (const name of ["Abbey", "Bridge", "Cave"]) await scene(name);
    for (const [size, name, next] of [[DESK, "Abbey", "Bridge"], [PHONE, "Cave", "Bridge"]] as const) {
      await openRoom(dm, size);
      if (size === DESK) await openSideTab(dm, "Scenes");
      else await openByKeys(dm, "Scenes");
      await deleteByKeys(name);
      await focusIs(dm, `${name} deleted at ${size.width}: focus on ${next}'s dots`, (f) => f.name === `More for ${next}`);
    }
    // The scene on screen, the only one outside a shut folder. The folder opens, as the DM's device goes on to a scene in it.
    await scene("Dock", "Town");
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { folder: "Town" } });
    await openRoom(dm, DESK);
    await openSideTab(dm, "Scenes");
    await dm.getByRole("button", { name: /^Bridge/ }).first().click();
    await waitFor("the DM on Bridge", () => dmSocket.state!.scenes[dmSocket.you!.sceneId!]?.name === "Bridge" || null);
    const town = dm.getByRole("button", { name: /^Town/ });
    await waitFor("Town shut", async () => {
      if ((await town.getAttribute("aria-expanded")) === "false") return true;
      await town.click();
      return null;
    });
    await deleteByKeys("Bridge");
    await focusIs(dm, "Bridge deleted from the screen: focus on Town", (f) => /^Town/.test(f.name));
  });

  test("pw-2. a journal page deleted by keys gives focus to the row that took its place, else the one before, else New page", async () => {
    for (const title of ["Alpha", "Beta", "Gamma"]) await ops.send({ t: "journal.create", page: { id: uuidv7(), title, access: "dm", blocks: [] } });
    for (const [size, title, next] of [[DESK, "Beta", /^Gamma/], [DESK, "Gamma", /^Alpha/], [PHONE, "Alpha", /^New page/]] as const) {
      await openRoom(dm, size);
      if (size === DESK) await openSideTab(dm, "Journal");
      else await openByKeys(dm, "Journal");
      await dm.getByRole("button", { name: new RegExp(`^${title}`) }).focus();
      await dm.keyboard.press("Enter");
      await focusIs(dm, `${title} open: focus on its title`, (f) => f.tag === "h2" && f.name === title);
      await dm.getByRole("button", { name: "Delete page…", exact: true }).focus();
      await dm.keyboard.press("Enter");
      await answerByKeys(dm.getByRole("button", { name: "Delete page", exact: true }));
      await waitFor(`${title} gone`, () => !Object.values(dmSocket.state!.journal).some((page) => page!.title === title) || null);
      await focusIs(dm, `${title} deleted at ${size.width}: focus on the next place`, (f) => f.tag === "button" && next.test(f.name));
    }
  });

  test("pw-3. Party keeps the focus as it folds and opens", async () => {
    const actor = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 2, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    await ops.send({ t: "character.create", character: { id: uuidv7(), name: "Thorn", size: "medium", ownerIds: [], party: true, actor } });
    await openRoom(dm, DESK);
    const party = dm.getByRole("button", { name: "Party", exact: true });
    await party.focus();
    const open = await party.getAttribute("aria-expanded");
    for (const now of [open === "true" ? "false" : "true", open]) {
      await dm.keyboard.press("Enter");
      await waitFor("Party turned", async () => (await party.getAttribute("aria-expanded")) === now || null);
      await focusIs(dm, `Party ${now === "true" ? "opened" : "folded"}: focus on it`, (f) => f.name === "Party");
    }
  });

  test("fe-focus. no console errors", () => {
    assert.deepEqual(consoles.dm.errors, []);
    assert.deepEqual(consoles.phone.errors, []);
  });
});
