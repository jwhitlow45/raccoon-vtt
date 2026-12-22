import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { ConsoleWatch, OpSocket, Shots, SocketWatch, startServer, tapCell, touchSwipe, waitFor, type Server } from "./harness.ts";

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
 * - Panels by Enter starts at the list's title, and Tab goes on into the
 *   sheet. Down on the pair's second tool opens Tools.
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

const run = { roomId: "", roomName: `E2E focus ${new Date().toISOString().slice(0, 19)}`, dmLink: "", sceneId: "", bounds: { w: 0, h: 0 }, goblin: { id: uuidv7(), x: 0, y: 0 } };

/** A 1440 x 900 laptop's maximized browser at 200%, where the toolbar shows Select and one tool as a pair. */
const PAIR = { width: 720, height: 400 };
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
    await tile(dm, "Log").focus();
    await dm.keyboard.press("Enter");
    await sheet(dm, "Log").waitFor();
    await dm.keyboard.press("Escape");
    await sheet(dm, "Log").waitFor({ state: "detached" });
    await focusIs(dm, "Escape: focus on Panels", onPanels);
    await shots.take(dm, "focus-b3-escape-pair");

    await openByKeys(dm, "Log");
    await sheet(dm, "Log").getByRole("button", { name: "Close Log" }).focus();
    await dm.keyboard.press("Enter");
    await sheet(dm, "Log").waitFor({ state: "detached" });
    await focusIs(dm, "Close Log: focus on Panels", onPanels);
  });

  test("fe-b3 press. a press that does not focus, as Safari's, on Panels, Log and Close Log still gives focus back to Panels", async () => {
    await openRoom(dm, PAIR);
    await pressWithoutFocus(panelsButton(dm));
    await sheet(dm, "Panels").waitFor();
    await pressWithoutFocus(tile(dm, "Log"));
    await sheet(dm, "Log").waitFor();
    await pressWithoutFocus(sheet(dm, "Log").getByRole("button", { name: "Close Log" }));
    await sheet(dm, "Log").waitFor({ state: "detached" });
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
      await open.first().getByRole("button", { name: /^Close / }).first().focus();
      await dm.keyboard.press("Enter");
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
    await openByKeys(dm, "Log");
    await focusIs(dm, "focus in Log's sheet", (f) => f.sheet === "Log");
    await dm.setViewportSize({ width: 1180, height: 820 });
    await focusIs(dm, "wide: focus on Log's tab", (f) => f.tab && /^Log/.test(f.name));
    await dm.setViewportSize({ width: 820, height: 1180 });
    await focusIs(dm, "narrow again: focus on the sheet's title", (f) => f.sheet === "Log" && f.tag !== "button" && f.name === "Log");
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
    await tile(phone, "Log").tap();
    await sheet(phone, "Log").waitFor();
    await phone.goBack();
    await sheet(phone, "Log").waitFor({ state: "detached" });
    await focusIs(phone, "Back: focus on Panels", onPanels);

    await panelsButton(phone).tap();
    await tile(phone, "Log").tap();
    const log = sheet(phone, "Log");
    await log.waitFor();
    const box = (await log.boundingBox())!;
    const x = box.x + box.width / 2;
    await touchSwipe(phoneCdp, { x, y: box.y + 12 }, { x, y: box.y + box.height + 200 }, { steps: 12, everyMs: 16 });
    await log.waitFor({ state: "detached" });
    await focusIs(phone, "swipe: focus on Panels", onPanels);
  });

  test("fe-focus. no console errors", () => {
    assert.deepEqual(consoles.dm.errors, []);
    assert.deepEqual(consoles.phone.errors, []);
  });
});
