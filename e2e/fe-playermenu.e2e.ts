import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, mapCanvasBox, openPage, OpSocket, readCamera, restingCamera, Shots, sleep, SocketWatch, startServer, waitFor, wholeInReach, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { panelIn } from "./helpers/panelSweep.ts";

/**
 * A player finds their token and the X-card (fresh-eyes FE-50), on the real
 * server serving the production build, with Dana the DM at a desk and Pat on
 * a phone and on a computer. Pat plays Thorn and has a mule on loan.
 * - fe-playermenu-1: Find my token in Pat's name menu does what the top bar's button does, on a phone and on a computer, and X-card… stands under a line with what it is for.
 * - fe-playermenu-2: the bar, the menu and the search go through Pat's tokens in one cycle, by Enter and Shift+Enter alike.
 * - fe-playermenu-3: a token on another floor that Pat holds is found from the search, and that floor shows.
 * - fe-playermenu-4: with no token on the scene neither the menu nor the search offers it, and with nothing of Pat's own the name stands over X-card….
 * - fe-playermenu-5: at every window and interface size the name menu, the Menu's X-card and its open card are whole and in line, and the X starts below the closed card.
 * - fe-playermenu-6: on a computer Chat's button puts the focus in the message field, so what is typed next is a message and no shortcut, by a click and by a key, in the side panel and in a narrow window's sheet. On a phone the focus stays, so no keyboard comes up.
 * - fe-playermenu-7: a double tap on Reply in a whisper's toast, whose second half lands on the map, leaves the focus in the answer's field.
 * - fe-playermenu-8: in a small window with a token window open a toast stands beside that window and covers no button of the top bar, whole and shown in full, with a card in the alerts too.
 * - fe-playermenu-8b: at eight window sizes with a token window open, a whisper's Reply and the names a damage roll applies to stand beside the window with no word broken, and only a toast that neither side has the width for stands over the top bar.
 * - fe-playermenu-8c: a handout that comes while Pat has the X-card open waits, with the X in reach, and comes as Pat leaves the card.
 * - fe-playermenu-9: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 110.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 110;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-playermenu-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

type Size = { width: number; height: number };
const DESK: Size = { width: 1440, height: 900 };
const PHONE: Size = { width: 390, height: 844 };
const SMALL: Size = { width: 320, height: 568 };

const XCARD_LINE = "Safety tool. Ask the table to edit out what just happened.";
const XCARD_DETAIL = "Safety tool. If something isn't OK for you, ask the table to edit it out. Nobody will know who.";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let phoneContext: BrowserContext;
let deskContext: BrowserContext;
let dm: Page;
/** Pat's page on a phone, and on a computer. */
let phone: Page;
let desk: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const consoles = { dm: new ConsoleWatch("dm"), phone: new ConsoleWatch("phone"), desk: new ConsoleWatch("desk") };

const run = {
  roomId: "",
  roomName: `E2E fe playermenu ${new Date().toISOString().slice(0, 19)}`,
  keep: "",
  patId: "",
  character: uuidv7(),
  // Each token takes a new id as it is put back, since the server takes none that was deleted.
  thorn: "",
  mule: "",
};

function actor(max: number) {
  return { hp: { cur: max, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

// ---------------------------------------------------------------- Pat's pages

const topBar = (page: Page) => page.locator("header[data-rvtt-topbar]").first();
/** A creature's action bar. The mule is "Mule 2" once it has been put back. */
const barWindow = (page: Page, name: string) => page.getByRole("dialog", { name: new RegExp(`^${name}( \\d+)? actions$`) });
const searchBox = (page: Page) => page.getByRole("combobox");

/** Pat's name menu, opened. */
async function nameMenu(page: Page): Promise<Locator> {
  await topBar(page).locator('[data-chip="you"]').first().click();
  const menu = page.locator('[role="menu"][data-chip-menu="you"]');
  await menu.waitFor();
  return menu;
}

const item = (menu: Locator, id: string) => menu.locator(`[data-chip-item="${id}"]`);

/** What the menu holds in order: its heading as "# Pat", a line as "---", and each item by its words. */
function shape(menu: Locator): Promise<string[]> {
  return menu.evaluate((root) => {
    type El = { getAttribute(n: string): string | null; children: ArrayLike<El>; innerText: string; hasAttribute(n: string): boolean };
    const out: string[] = [];
    const walk = (el: El) => {
      for (const child of Array.from(el.children)) {
        if (child.getAttribute("role") === "separator") out.push("---");
        else if (child.getAttribute("role") === "group") {
          out.push(`# ${child.children[0]?.innerText.trim()}`);
          walk(child);
        } else if (child.hasAttribute("data-chip-item")) out.push(child.innerText.trim().split(/\n+/)[0] ?? "");
      }
    };
    walk(root as unknown as El);
    return out;
  });
}

async function openSearch(page: Page): Promise<void> {
  await page.keyboard.press("Control+k");
  await searchBox(page).waitFor();
}

const searchRow = (page: Page, id: string) => page.locator(`[data-search-row="${id}"]`);

/** Where a cell of a token draws on the page. */
async function spot(page: Page, cell: { x: number; y: number }): Promise<{ x: number; y: number }> {
  const box = await mapCanvasBox(page);
  const cam = await restingCamera(page);
  return { x: box.x + cam.x + (cell.x + 0.5) * cam.scale, y: box.y + cam.y + (cell.y + 0.5) * cam.scale };
}

/** `name`'s token is the one picked, its action bar open, and it draws where nothing lies over the map. */
async function found(page: Page, name: string, cell: { x: number; y: number }): Promise<void> {
  await barWindow(page, name).waitFor();
  await inSight(page, name, cell);
}

async function inSight(page: Page, name: string, cell: { x: number; y: number }): Promise<void> {
  const at = await spot(page, cell);
  const over = await page.evaluate(([x, y]) => {
    type El = { closest(s: string): unknown; outerHTML: string };
    const el = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): El | null } }).document.elementFromPoint(x!, y!);
    return el === null ? "nothing" : el.closest(".konvajs-content") ? null : el.outerHTML.slice(0, 160);
  }, [at.x, at.y]);
  assert.equal(over, null, `${name} draws at ${Math.round(at.x)}, ${Math.round(at.y)} under ${over}`);
}

/** Zoomed all the way in on the far corner, where no token stands. */
async function lost(page: Page): Promise<void> {
  const bar = page.locator('[role="dialog"][data-bar-mode]');
  if ((await bar.count()) > 0) await bar.getByRole("button", { name: "Close", exact: true }).first().click();
  await bar.waitFor({ state: "detached" });
  const box = await mapCanvasBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(2_000, 2_000);
  await restingCamera(page);
}

/** Pat's page at a window and interface size, loaded afresh. */
async function patAt(page: Page, size: Size, scale: number): Promise<void> {
  await page.setViewportSize(size);
  await page.evaluate((v) => localStorage.setItem("rvtt.uiScale", v), String(scale));
  await openRoom(page);
}

async function openRoom(page: Page): Promise<void> {
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

async function boxOf(target: Locator, what: string): Promise<{ l: number; t: number; r: number; b: number }> {
  const b = await target.boundingBox();
  assert.ok(b, `${what} is not drawn`);
  return { l: b.x, t: b.y, r: b.x + b.width, b: b.y + b.height };
}

// ---------------------------------------------------------------- what Dana does

const put = (id: string, token: Record<string, unknown>) => ops.send({ t: "token.create", token: { id, sceneId: run.keep, size: "medium", visibility: "all", disposition: "ally", ...token } });
const THORN = { x: 3, y: 4 };
const MULE = { x: 6, y: 9 };
const placeThorn = (sceneId = run.keep) => put((run.thorn = uuidv7()), { kind: "pc", name: "Thorn", ...THORN, sceneId, actor: { ref: run.character } });
const placeMule = () => put((run.mule = uuidv7()), { kind: "npc", name: "Mule", ...MULE, ownerIds: [run.patId], actor: { inline: actor(11) } });
const gone = async (id: string) => {
  await ops.send({ t: "token.delete", tokenId: id });
  await waitFor("the token gone from Pat's pages", () => (patSocket.state!.tokens[id] ? null : true));
};

async function enter(): Promise<void> {
  await dm.goto(`${server.origin}/`);
  await dm.getByLabel("Room name").fill(run.roomName);
  await dm.getByLabel("Your name").fill("Dana the DM");
  const password = await dm.getByLabel("Player password").inputValue();
  await dm.getByRole("button", { name: "Create room" }).click();
  await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
  const link = (await dm.locator("code").first().textContent()) ?? "";
  const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
  assert.ok(match, "the DM link has a room code");
  run.roomId = match[1]!.replace("-", "");
  await dm.getByLabel("I saved my DM link").check();
  await dm.getByRole("button", { name: "Continue to the room" }).click();
  await waitFor("the DM's snapshot", () => dmSocket.state);
  run.keep = dmSocket.state!.meta.playerSceneId!;

  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await phoneContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await phoneContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  run.patId = ((await done.json()) as { member: { id: string } }).member.id;
  await deskContext.addCookies(await phoneContext.cookies(server.origin));

  const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
  await ops.send({ t: "scene.update", sceneId: run.keep, patch: { name: "The keep", bounds: { w: 48, h: 36 }, fogEnabled: false } });
  await ops.send({ t: "character.create", character: { id: run.character, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor(24) } });
  await placeThorn();
  await openRoom(phone);
  await openRoom(desk);
  await dm.locator(".konvajs-content").first().waitFor();
}

describe("raccoon-vtt: a player's name menu finds their token and the X-card", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, databaseUrl: DATABASE_URL, assetDir });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    phoneContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    deskContext = await browser.newContext({ viewport: DESK });
    dm = await dmContext.newPage();
    phone = await phoneContext.newPage();
    desk = await deskContext.newPage();
    consoles.dm.attach(dm);
    consoles.phone.attach(phone);
    consoles.desk.attach(desk);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(phoneContext, phone);
    await enter();
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error("errors", Object.values(consoles).map((c) => c.errors));
    ops?.close();
    if (run.roomId && dmContext) {
      const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } }).catch((err: unknown) => console.error(`Deleting room ${run.roomId} failed`, err));
      if (res && !res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("fe-playermenu-1. Find my token in the name menu frames Thorn, picks him and opens his bar, as the top bar's button does, and X-card… says under a line what it is for", async () => {
    for (const [page, kind] of [[phone, "phone"], [desk, "computer"]] as const) {
      await lost(page);
      const menu = await nameMenu(page);
      assert.deepEqual(await shape(menu), ["# Pat", "Thorn's sheet", "Find my token", "---", "X-card…"], kind);
      assert.ok(await item(menu, "xcard").getByText(XCARD_LINE, { exact: true }).first().isVisible(), `${kind}: what the X-card is for is not in sight`);
      await shots.take(page, `fe-playermenu-1-menu-${kind}`);
      await item(menu, "findMine").click();
      await menu.waitFor({ state: "detached" });
      await found(page, "Thorn", THORN);
      await shots.take(page, `fe-playermenu-1-found-${kind}`);
      const { scale } = (await readCamera(page))!;
      await lost(page);
      await topBar(page).getByRole("button", { name: "Find my token" }).click();
      await found(page, "Thorn", THORN);
      assert.equal((await readCamera(page))!.scale, scale, `${kind}: the bar's button zooms otherwise`);
    }
  });

  test("fe-playermenu-2. the bar, the menu and the search go through Thorn and the mule in one cycle, by Enter and by Shift+Enter", async () => {
    await placeMule();
    await openRoom(desk);
    try {
      const bar = () => topBar(desk).getByRole("button", { name: "Find my token" }).click();
      const menu = async () => item(await nameMenu(desk), "findMine").click();
      const search = (key: string, words: string) => async () => {
        await openSearch(desk);
        await searchBox(desk).fill(words);
        await waitFor(`"${words}" lists it first`, async () => ((await desk.locator("[data-search-row]").first().getAttribute("data-search-row")) === "item:findMine" ? true : null));
        if (key === "Enter") await shots.take(desk, "fe-playermenu-2-search");
        await desk.keyboard.press(key);
        await searchBox(desk).waitFor({ state: "detached" });
      };
      const presses = [bar, menu, search("Enter", "my token"), search("Shift+Enter", "where am i"), menu, bar];
      for (const [i, press] of presses.entries()) {
        await press();
        if (i % 2 === 0) await found(desk, "Thorn", THORN);
        else await found(desk, "Mule", MULE);
      }
    } finally {
      await gone(run.mule);
    }
  });

  test("fe-playermenu-3. from the search, on a phone with a panel open, a token upstairs is found, and its floor shows", async () => {
    const loft = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: loft, name: "The keep", bounds: { w: 48, h: 36 } }, floor: { beside: run.keep, side: "above", besideName: "Ground floor", name: "Loft" } });
    await placeMule();
    await gone(run.thorn);
    await placeThorn(loft);
    await openRoom(phone);
    await waitFor("Pat holds the loft", () => (patSocket.state!.scenes[loft] && patSocket.state!.tokens[run.thorn] ? true : null));
    try {
      const shownFloor = () => topBar(phone).locator('[data-floors="button"]').first();
      await topBar(phone).getByRole("button", { name: "Find my token" }).click();
      await found(phone, "Thorn", THORN);
      await topBar(phone).getByRole("button", { name: "Find my token" }).click();
      await found(phone, "Mule", MULE);
      const sheet = await panelIn(phone, "Menu");
      await openSearch(phone);
      await searchBox(phone).fill("find my token");
      await searchRow(phone, "item:findMine").click();
      await searchBox(phone).waitFor({ state: "detached" });
      // Over the sheet, which stays as it does for the top bar's button, and his bar comes up once that closes.
      await inSight(phone, "Thorn", THORN);
      await shots.take(phone, "fe-playermenu-3-over-the-sheet");
      await sheet.getByRole("button", { name: "Close Menu", exact: true }).click();
      await found(phone, "Thorn", THORN);
      assert.match((await shownFloor().getAttribute("aria-label")) ?? "", /Loft/);
      await shots.take(phone, "fe-playermenu-3-loft");
    } finally {
      await gone(run.thorn);
      await gone(run.mule);
      await ops.send({ t: "scene.delete", sceneId: loft });
      await placeThorn();
      await openRoom(phone);
    }
  });

  test("fe-playermenu-4. with no token on the scene neither the menu nor the search offers it, and with nothing of Pat's own the name stands over X-card…", async () => {
    await gone(run.thorn);
    await openRoom(desk);
    const menu = await nameMenu(desk);
    // The sheet alone: no item that would only say there is nothing to find.
    assert.deepEqual(await shape(menu), ["# Pat", "Thorn's sheet", "---", "X-card…"]);
    await desk.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    await openSearch(desk);
    await searchBox(desk).fill("my token");
    await waitFor("the search to settle", async () => ((await desk.locator("[data-search-row], [data-search-none]").count()) > 0 ? true : null));
    assert.equal(await searchRow(desk, "item:findMine").count(), 0);
    // A token that comes while the search is open brings its row with it.
    await placeThorn();
    await searchRow(desk, "item:findMine").waitFor();
    await desk.keyboard.press("Escape");
    await searchBox(desk).waitFor({ state: "detached" });
    await gone(run.thorn);

    await ops.send({ t: "room.update", settings: { playersCreateCharacters: false } });
    await ops.send({ t: "character.update", characterId: run.character, patch: { ownerIds: [] } });
    try {
      await openRoom(desk);
      const bare = await nameMenu(desk);
      assert.deepEqual(await shape(bare), ["# Pat", "X-card…"]);
      await shots.take(desk, "fe-playermenu-4-nothing");
      await desk.keyboard.press("Escape");
    } finally {
      await ops.send({ t: "character.update", characterId: run.character, patch: { ownerIds: [run.patId] } });
      await ops.send({ t: "room.update", settings: { playersCreateCharacters: true } });
      await placeThorn();
      await openRoom(desk);
    }
  });

  for (const [size, kind] of [[DESK, "computer"], [PHONE, "phone"], [SMALL, "small phone"]] as const)
    for (const scale of [1, 1.3])
      test(`fe-playermenu-5. on a ${kind} at ${scale * 100}% the name menu, the Menu's X-card and its open card are whole and in line, and the X starts below the closed card`, async () => {
        const page = size === DESK ? desk : phone;
        const at = `${size.width}-${scale * 100}`;
        await patAt(page, size, scale);
        const menu = await nameMenu(page);
        const sheetOf = await boxOf(menu, "the name menu");
        assert.ok(sheetOf.l >= 0 && sheetOf.r <= size.width && sheetOf.b <= size.height, `the name menu runs off the screen: ${JSON.stringify(sheetOf)}`);
        for (const id of ["findMine", "xcard"]) assert.ok(await wholeInReach(item(menu, id)), `${id} takes no tap`);
        assert.deepEqual(alignmentLines(await measureAlignment(menu), `the name menu at ${at}`), []);
        await shots.take(page, `fe-playermenu-5-name-menu-${at}`);
        await item(menu, "xcard").click();
        const sheet = page.getByRole("dialog", { name: "X-card", exact: true });
        await sheet.getByRole("button", { name: "Send the X-card" }).waitFor();
        assert.deepEqual(alignmentLines(await measureAlignment(sheet.locator("section").last()), `the X-card's sheet at ${at}`), []);
        await shots.take(page, `fe-playermenu-5-sheet-${at}`);
        await page.keyboard.press("Escape");
        await sheet.waitFor({ state: "detached" });

        const panel = await panelIn(page, "Menu");
        const closed = panel.getByRole("button", { name: /^X-card/ });
        await closed.getByText(XCARD_DETAIL, { exact: true }).waitFor();
        await closed.scrollIntoViewIfNeeded();
        assert.deepEqual(alignmentLines(await measureAlignment(closed), `the X-card at ${at}`), []);
        await shots.take(page, `fe-playermenu-5-menu-${at}`);
        const was = await boxOf(closed, "the closed card");
        await closed.click();
        const send = panel.getByRole("button", { name: "Send the X-card" });
        await send.waitFor();
        const x = await boxOf(send, "the X");
        assert.deepEqual(alignmentLines(await measureAlignment(panel.getByRole("region", { name: "X-card", exact: true })), `the open X-card at ${at}`), []);
        await shots.take(page, `fe-playermenu-5-open-${at}`);
        const foot = Math.min(size.height, (await boxOf(panel, "the Menu")).b);
        assert.ok(foot - x.t >= 60, `only ${Math.round(foot - x.t)} px of the X show over the Menu's foot, with no scroll`);
        assert.ok(x.t >= was.b, `the X starts at ${Math.round(x.t)}, over the closed card, which ended at ${Math.round(was.b)}: a second tap would send it`);
        await panel.getByRole("button", { name: "Cancel", exact: true }).click();
      });

  test("fe-playermenu-6. on a computer what is typed right after Chat's button is a message, and on a phone the button raises no keyboard", async () => {
    const tool = () => dm.evaluate(() => (globalThis as unknown as { document: { querySelector(s: string): { textContent: string | null } | null } }).document.querySelector('nav[aria-label="Tools"] [aria-pressed="true"]')?.textContent?.trim());
    const message = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
    const button = (page: Page) => topBar(page).getByRole("button", { name: /^Chat/ });
    const hasFocus = async (field: Locator) => (await field.count()) > 0 && (await field.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement));
    try {
      for (const [by, size] of [["click", DESK], ["Enter", DESK], ["click", { width: 700, height: 800 }]] as const) {
        await dm.setViewportSize(size);
        await openRoom(dm);
        const before = await tool();
        if (by === "click") await button(dm).click();
        else {
          await button(dm).focus();
          await dm.keyboard.press("Enter");
        }
        const where = `${by} at ${size.width} px`;
        await waitFor(`the focus in the message field after ${where}`, () => hasFocus(message(dm)), 2_000);
        await dm.keyboard.type("dodge");
        assert.equal(await message(dm).inputValue(), "dodge", `typed after ${where}`);
        assert.equal(await tool(), before, `typing after ${where} took another tool`);
        await message(dm).fill("");
        // The second press takes Chat away again, and the focus is on the button it was made with.
        await button(dm).click();
        await message(dm).waitFor({ state: "detached" });
      }
    } finally {
      await dm.setViewportSize(DESK);
    }

    await button(phone).tap();
    await message(phone).waitFor();
    await sleep(500);
    assert.ok(!(await hasFocus(message(phone))), "the field took the focus on a phone, and its keyboard would come up");
    await button(phone).tap();
    await message(phone).waitFor({ state: "detached" });
  });

  test("fe-playermenu-7. a double tap on a whisper toast's Reply leaves the focus in the answer's field, whenever its second half lands", async () => {
    const cdp = await phoneContext.newCDPSession(phone);
    const tap = async (at: { x: number; y: number }) => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    try {
      for (const gap of [110, 300, 420]) {
        await openRoom(phone);
        await ops.send({ t: "log.whisper", to: [run.patId], text: `Psst, ${gap}.` });
        const reply = phone.getByRole("button", { name: /^Reply to/ }).first();
        await reply.waitFor();
        await sleep(600);
        const box = await boxOf(reply, "Reply");
        const at = { x: (box.l + box.r) / 2, y: (box.t + box.b) / 2 };
        await tap(at);
        await sleep(gap);
        await tap(at);
        await phone.getByRole("textbox", { name: /^Reply to/ }).waitFor();
        await sleep(600);
        await phone.keyboard.type("Aye");
        assert.equal(await phone.getByRole("textbox", { name: /^Reply to/ }).inputValue(), "Aye", `${gap} ms apart, what is typed next goes nowhere`);
      }
    } finally {
      await cdp.detach();
      await openRoom(phone);
    }
  });

  test("fe-playermenu-8. with a token window open in a small window a toast stands beside it and leaves every button of the top bar in reach", async () => {
    const goblin = uuidv7();
    await put(goblin, { kind: "monster", name: "Goblin", x: 8, y: 6, disposition: "hostile", actor: { inline: actor(7) } });
    await ops.send({ t: "actor.hp", target: { characterId: run.character }, change: { kind: "damage", amount: 24 } });
    await ops.send({ t: "encounter.start", entries: [goblin, run.thorn].map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 20 - i })) });
    try {
      await dm.setViewportSize({ width: 1280, height: 720 });
      await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
      // The goblin's turn, with no card, then dying Thorn's, whose death save card stands in the alerts. Both again with the window dragged to the left, where the alerts hang on the toast's side.
      for (const [side, turn] of [["right", "Goblin"], ["right", "Thorn"], ["left", "Goblin"], ["left", "Thorn"]] as const) {
        await ops.send({ t: "encounter.next" });
        await openRoom(dm);
        if (turn === "Thorn") await dm.locator('[data-alert="deathSave"]').first().waitFor();
        const at = await spot(dm, { x: 8, y: 6 });
        await dm.mouse.click(at.x, at.y);
        await barWindow(dm, "Goblin").waitFor();
        await sleep(400);
        if (side === "left") {
          const grip = await boxOf(barWindow(dm, "Goblin").locator("[data-pane-grip]"), "the window's grip");
          const from = { x: (grip.l + grip.r) / 2, y: (grip.t + grip.b) / 2 };
          await dm.mouse.move(from.x, from.y);
          await dm.mouse.down();
          await dm.mouse.move(from.x - 40, from.y, { steps: 4 });
          await dm.mouse.move(12, from.y, { steps: 8 });
          await dm.mouse.up();
          await sleep(300);
          const box = await boxOf(barWindow(dm, "Goblin"), "the window");
          assert.ok(box.l < 30, `setup: the window stands at ${box.l}`);
        }
        await topBar(dm).locator('[data-chip="dm"]').first().click();
        await dm.locator('[data-chip-item="bringEveryone"]').click();
        const toast = dm.locator("[data-toast]").filter({ hasText: "Players' maps moved" }).first();
        await toast.waitFor();
        await sleep(300);
        await shots.take(dm, `fe-playermenu-8-${side}-${turn.toLowerCase()}`);
        const clear = async (form: string) => {
          const t = await boxOf(toast, "the toast");
          for (const other of [barWindow(dm, "Goblin"), topBar(dm), ...(await dm.locator("[data-alert]").filter({ visible: true }).all())]) {
            const o = await boxOf(other, "what it may cover");
            assert.ok(t.r <= o.l || o.r <= t.l || t.b <= o.t || o.b <= t.t, `with the window on the ${side} on the ${turn}'s turn the toast ${form} lies over ${JSON.stringify(o)}: ${JSON.stringify(t)}`);
          }
        };
        await clear("as a row");
        for (const name of ["Undo", /^Next/, /^Chat/]) assert.ok(await wholeInReach(topBar(dm).getByRole("button", { name }).first()), `${String(name)} takes no press on the ${turn}'s turn with the window on the ${side}`);
        await toast.click();
        await sleep(300);
        if ((await toast.count()) > 0) await clear("shown whole");
      }
      await barWindow(dm, "Goblin").getByRole("button", { name: "Reset window position and size" }).click();
      // The same card as Pat has it, with what Skip and Dismiss do.
      for (const size of [DESK, PHONE, SMALL]) {
        for (const scale of [1, 1.3]) {
          const page = size === DESK ? desk : phone;
          await patAt(page, size, scale);
          const card = page.locator('[data-alert="deathSave"]').filter({ visible: true }).first();
          await card.getByText("Skip passes it over for everyone. Dismiss only hides it on this device.", { exact: true }).waitFor();
          assert.ok(await wholeInReach(card.getByRole("button", { name: "Roll", exact: true })), `Roll is not whole in sight at ${size.width}-${scale * 100}`);
          assert.deepEqual(alignmentLines(await measureAlignment(card), `the death save card at ${size.width}-${scale * 100}`), []);
          await shots.take(page, `fe-playermenu-8-card-${size.width}-${scale * 100}`);
        }
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => undefined);
      await ops.send({ t: "token.delete", tokenId: goblin });
      await ops.send({ t: "actor.hp", target: { characterId: run.character }, change: { kind: "heal", amount: 24 } });
      await dm.setViewportSize(DESK);
      await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await openRoom(dm);
    }
  });

  test("fe-playermenu-8b. beside a token window no button or name of a toast breaks inside a word, at eight window sizes, and the top bar stays free", async () => {
    const goblins = ["Goblin", "Goblin Skirmisher of the Broken Tooth"].map((name, i) => ({ id: uuidv7(), name, x: 8 + i, y: 6 }));
    for (const { id, ...at } of goblins) await put(id, { kind: "monster", ...at, disposition: "hostile", actor: { inline: actor(40) } });
    await ops.send({ t: "encounter.start", entries: [goblins[1]!.id, run.thorn].map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 20 - i })) });
    await ops.send({ t: "encounter.next" });
    const cookie = (await phoneContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const patOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    const dana = dmSocket.you!.memberId;
    /** Each button of the toast but its words, as drawn: the words of it that break over two lines, and whether any is cut. */
    const buttonsOf = (toast: Locator) =>
      toast.evaluate((el) => {
        type Text = { textContent: string };
        type El = { getBoundingClientRect(): { height: number }; querySelectorAll(s: string): ArrayLike<El>; firstChild: Text | null; textContent: string | null; ownerDocument: { createRange(): { setStart(n: unknown, at: number): void; setEnd(n: unknown, at: number): void; getClientRects(): ArrayLike<{ top: number }> } }; scrollWidth: number; clientWidth: number };
        const box = el as unknown as El;
        return Array.from(box.querySelectorAll("button")).slice(1).filter((b) => b.getBoundingClientRect().height > 0).map((b) => {
          const text = b.querySelectorAll("[data-words]")[0]!.firstChild!;
          const broken = [...text.textContent.matchAll(/\S+/g)].filter((word) => {
            const range = b.ownerDocument.createRange();
            range.setStart(text, word.index);
            range.setEnd(text, word.index + word[0].length);
            return new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size > 1;
          });
          return { name: text.textContent, broken: broken.map((w) => w[0]), cut: b.scrollWidth > b.clientWidth + 1 };
        });
      });
    const off: string[] = [];
    try {
      for (const [width, height, scale] of [[1000, 700, 1], [920, 600, 1], [640, 600, 1], [1280, 800, 1], [1024, 640, 1], [800, 600, 1], [720, 450, 1], [1280, 720, 1.3]] as const) {
        await dm.setViewportSize({ width, height });
        await dm.evaluate((v) => localStorage.setItem("rvtt.uiScale", v), String(scale));
        await openRoom(dm);
        const at = await spot(dm, { x: 8, y: 6 });
        await dm.mouse.click(at.x, at.y);
        await barWindow(dm, "Goblin").waitFor();
        await sleep(300);
        for (const [what, words, send] of [
          ["whisper", "Can I hide behind the altar", () => patOps.send({ t: "log.whisper", to: [dana], text: "Can I hide behind the altar before the goblins see me?" })],
          ["damage", "Longsword damage", () => patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d8+3", label: "Longsword damage, Slashing", creature: { tokenId: run.thorn } }] })],
        ] as const) {
          await send();
          const toast = dm.locator("[data-toast]").filter({ hasText: words }).first();
          await toast.waitFor();
          await sleep(300);
          const name = `${width} x ${height} at ${scale * 100}%, ${what}`;
          await shots.take(dm, `fe-playermenu-8b-${what}-${width}x${height}`);
          const buttons = await buttonsOf(toast);
          const t = await boxOf(toast, "the toast");
          const [bar, window] = [await boxOf(topBar(dm), "the top bar"), await boxOf(barWindow(dm, "Goblin"), "the window")];
          const meets = (o: typeof t) => t.l < o.r && o.l < t.r && t.t < o.b && o.t < t.b;
          const overBar = meets(bar);
          console.log(`fe-playermenu-8b ${name}: ${overBar ? "over the top bar" : "on the map"}, ${Math.round(t.r - t.l)} x ${Math.round(t.b - t.t)}, ${buttons.map((b) => b.name).join(" | ")}`);
          if (buttons.length !== (what === "whisper" ? 1 : 2)) off.push(`${name}: ${buttons.length} buttons in sight`);
          for (const b of buttons) if (b.broken.length > 0 || b.cut) off.push(`${name}: "${b.name}" breaks in ${b.broken.join(", ")}${b.cut ? ", cut" : ""}`);
          if (overBar) off.push(`${name}: over the top bar`);
          if (meets(window)) off.push(`${name}: over the token window`);
          // The next one is read alone. A toast takes no press for its first half second.
          await sleep(400);
          await toast.locator("button").first().click();
          await toast.waitFor({ state: "detached" });
        }
      }
      assert.deepEqual(off, []);

      // A name of one word that no side has the width for: over the top bar, as before, and it stays there.
      const long = uuidv7();
      goblins.push({ id: long, name: "Wolfeschlegelsteinhausen", x: 9, y: 7 });
      await put(long, { kind: "monster", name: "Wolfeschlegelsteinhausen", x: 9, y: 7, disposition: "hostile", actor: { inline: actor(40) } });
      await dm.setViewportSize({ width: 900, height: 600 });
      await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await openRoom(dm);
      const at = await spot(dm, { x: 8, y: 6 });
      await dm.mouse.click(at.x, at.y);
      await barWindow(dm, "Goblin").waitFor();
      await sleep(300);
      await patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d8+3", label: "Longsword damage, Slashing", creature: { tokenId: run.thorn } }] });
      const toast = dm.locator("[data-toast]").filter({ hasText: "Longsword damage" }).first();
      await toast.waitFor();
      await shots.take(dm, "fe-playermenu-8b-long-word");
      const places = new Set<string>();
      for (let i = 0; i < 8; i++) {
        const box = await boxOf(toast, "the toast");
        places.add(`${Math.round(box.l)}, ${Math.round(box.t)}`);
        await sleep(60);
      }
      assert.deepEqual([...places], ["12, 4"], "it stands over the top bar and nowhere else");
    } finally {
      patOps.close();
      await ops.send({ t: "encounter.end" }).catch(() => undefined);
      for (const { id } of goblins) await ops.send({ t: "token.delete", tokenId: id });
      await dm.setViewportSize(DESK);
      await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await openRoom(dm);
    }
  });

  test("fe-playermenu-8c. a handout that comes while Pat has the X-card open waits, and comes as Pat leaves the card", async () => {
    await patAt(phone, PHONE, 1);
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: Buffer.from(PIXEL, "base64") });
    assert.ok(res.ok(), `the upload answered ${res.status()}`);
    const { id: assetId } = (await res.json()) as { id: string };
    const popup = (title: string) => phone.getByRole("dialog", { name: title, exact: true });
    // From the name menu's sheet and from the Menu's own card.
    for (const from of ["name menu", "Menu"] as const) {
      const title = `Letter by the ${from}`;
      const handout = uuidv7();
      if (from === "name menu") await item(await nameMenu(phone), "xcard").click();
      else await (await panelIn(phone, "Menu")).getByRole("button", { name: /^X-card/ }).click();
      const x = phone.getByRole("button", { name: "Send the X-card" });
      await x.waitFor();
      await ops.send({ t: "handout.show", handout: { id: handout, assetId, title, to: "all" } });
      await waitFor("the handout on Pat's page", () => patSocket.state?.handouts[handout]);
      await sleep(700);
      await shots.take(phone, `fe-playermenu-8c-${from === "Menu" ? "menu" : "name-menu"}`);
      assert.equal(await popup(title).count(), 0, `it covers the X opened from the ${from}`);
      assert.ok(await wholeInReach(x), `the X opened from the ${from} takes no tap`);
      if (from === "name menu") await phone.keyboard.press("Escape");
      else await phone.getByRole("button", { name: "Cancel", exact: true }).click();
      await popup(title).waitFor();
      await ops.send({ t: "handout.close", handoutId: handout });
      await popup(title).waitFor({ state: "detached" });
    }
  });

  test("fe-playermenu-9. no page logged an error", () => {
    for (const c of Object.values(consoles)) assert.deepEqual(c.errors, []);
  });
});
