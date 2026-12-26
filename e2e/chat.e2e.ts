import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { ConsoleWatch, openSideTab, OpSocket, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";

/**
 * Messages one tap away, on the real server serving the production build.
 * Dana and Jake are both DMs, Pat plays on a phone and Lee is another
 * player.
 * - chat-1: every member's top bar has a button for messages at its end, 44 px, down to a phone 320 px wide, with the count on it, which moves nothing, and none on Panels or More. Its panel stands beside Menu in the lists.
 * - chat-1c: a second press brings back what was there, only the button looks pressed for Chat on a phone, and focus goes back to it from a close.
 * - chat-2: it opens at the newest line, however far up it was left, after another tab, and from a hidden sheet.
 * - chat-2b: it stays there as the sheet fills the screen and comes back, as the phone turns, and after a close while it fills it.
 * - chat-3: an author edits a message from its row, in place on every page, and an edited whisper reaches nobody who did not have it.
 * - chat-4: a message on its way offers no edit, Save waits for a connection and says so, a refusal keeps the words, and Escape goes back to the row.
 * - chat-5: an edit whose message is on an older page stands alone, and goes into it once that page is loaded.
 * - chat-6: Reply on a whisper's toast answers whoever sent it and nobody else, with what was being written set aside and brought back.
 * - chat-6c: with Chat open the same Reply stands on the whisper's own line.
 * - chat-6d: a whisper to someone who left before it arrived comes back with what happened, never over newer words, and goes nowhere by itself.
 * - chat-6e: words that Undo brings back wait where another DM was named meanwhile, into an emptied field and over a Send, and To asks before anything is typed.
 * - chat-7: what is being written lasts through closing, a blackout and a turn across 900 px, and a reload drops it and finds none of it on the device.
 * - chat-7c: so does an edit, and it ends on what it covered, a reply too.
 * - chat-7b: focus on that button stays there where the layout gets wide and the side panel comes.
 * - chat-9: a message being edited stays in view while lines come in, and Reply in a whisper's notice, which shows the whisper's newest words, opens Chat at it.
 * - chat-9b: an edit cancelled on a dead line that looks open holds up nothing that was made after it.
 * - chat-9c: on a low screen at a large interface size too, the next new line after Save or Cancel brings Chat to its newest.
 * - chat-9d: on a laptop with Chat open, a whisper out of view waits over the field by its sender's name, with nothing moved, until one press goes to it.
 * - chat-9e: on a phone too, and a window with no room for it has it once there is some.
 * - chat-9f: a whisper that went by behind another browser tab or a dialog, or whose beginning is over the list, waits too.
 * - chat-10: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and one, one
 * file after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 101;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-chat-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const SMALL = { width: 320, height: 568 };
const UPRIGHT = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
/** The panel's name, on its button, its tile, its entry in More and its sheet. */
const CHAT = "Chat";

let server: Server;
let browser: Browser;
let ops: OpSocket;
let leeOps: OpSocket;
const contexts: BrowserContext[] = [];
const consoles: ConsoleWatch[] = [];
const run = { roomId: "", dmKey: "", roomName: `E2E chat ${new Date().toISOString().slice(0, 19)}`, password: "owlbear-druid-wand" };

type Seat = { context: BrowserContext; page: Page; socket: SocketWatch; id: string };
let dana: Seat;
let jake: Seat;
let pat: Seat;
let leeId = "";

const headers = () => ({ Origin: server.origin, "content-type": "application/json" });
const cookieOf = async (context: BrowserContext) => (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");

async function newContext(options: Parameters<Browser["newContext"]>[0]): Promise<BrowserContext> {
  const context = await browser.newContext(options);
  context.setDefaultTimeout(15_000);
  contexts.push(context);
  return context;
}

/** Opens the room in a context that has joined it. */
async function sit(label: string, context: BrowserContext): Promise<Seat> {
  const page = await context.newPage();
  const watch = new ConsoleWatch(label);
  watch.attach(page);
  consoles.push(watch);
  const socket = new SocketWatch(label);
  await socket.attach(context, page);
  const seat = { context, page, socket, id: "" };
  await reload(seat);
  seat.id = (await waitFor(`${label}'s snapshot`, () => socket.you)).memberId;
  return seat;
}

async function reload(seat: Pick<Seat, "page">): Promise<void> {
  await seat.page.goto(`${server.origin}/r/${run.roomId}`);
  await seat.page.getByRole("status", { name: "Connected" }).first().waitFor();
  await seat.page.locator(".konvajs-content").first().waitFor();
}

/** The interface size the page has from its next load. */
const scale = (page: Page, to: number): Promise<void> =>
  page.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), to);

async function joinPlayer(context: BrowserContext, name: string, color: string): Promise<string> {
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers: headers(), data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers: headers(), data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

const toolbar = (page: Page): Locator => page.getByRole("navigation", { name: "Tools", exact: true });
const bar = (page: Page): Locator => page.getByRole("banner");
const chatButton = (page: Page): Locator => bar(page).locator('[data-rvtt-action="panel:log"]');
const panelsButton = (page: Page): Locator => toolbar(page).getByRole("button", { name: /^Panels/ });
const sheetOf = (page: Page, name = CHAT): Locator => page.locator(`dialog[data-rvtt-sheet][aria-label="${name}"]`);
/** The panel's own content, in a sheet or the side panel. */
const field = (page: Page): Locator => page.locator('form input[enterkeyhint="send"]').filter({ visible: true });
/** What is being written, with who gets it. */
const form = (page: Page): Locator => page.locator("form").filter({ has: page.locator('input[enterkeyhint="send"]'), visible: true });
/** The field and the form of an edit, which sends nothing new. */
const editField = (page: Page): Locator => page.locator('form input[aria-label^="Edit your"]').filter({ visible: true });
const editForm = (page: Page): Locator => page.locator("form").filter({ has: page.locator('input[aria-label^="Edit your"]'), visible: true });
const rowOf = (page: Page, words: string): Locator => page.locator("li[data-log-id]").filter({ hasText: words, visible: true });
const editOf = (page: Page, words: string): Locator => rowOf(page, words).getByRole("button", { name: /^Edit your / });
const editedOf = (page: Page, words: string): Locator => rowOf(page, words).getByRole("button", { name: /^Edited at / });
/** Longer than a press is ignored after a field changes places, as the second of a double tap would be. */
const pace = (page: Page): Promise<void> => page.waitForTimeout(600);
const toastOf = (page: Page, words: string): Locator => page.locator("[data-toast]").filter({ hasText: words });

/** The last two tiles of a phone's list of panels, by their whole words. Leaves the list closed. */
async function lastPanels(page: Page): Promise<string[]> {
  await panelsButton(page).tap();
  const list = page.getByRole("region", { name: "Panels" });
  const tiles = list.getByRole("list", { name: "Panels" }).getByRole("button");
  await tiles.first().waitFor();
  const names = (await tiles.allTextContents()).slice(-2).map((name) => name.trim());
  await list.getByRole("button", { name: "Close Panels" }).tap();
  await list.waitFor({ state: "detached" });
  return names;
}

type Box = { x: number; y: number; width: number; height: number };
/** Every button of the top bar and the room's name, in layout px of the page. */
const barBoxes = (page: Page): Promise<Box[]> =>
  bar(page).evaluate((el) => {
    type El = { getBoundingClientRect(): Box; querySelectorAll(s: string): ArrayLike<El> };
    return Array.from((el as unknown as El).querySelectorAll("button, h1")).map((b) => {
      const { x, y, width, height } = b.getBoundingClientRect();
      return { x, y, width, height };
    });
  });

/** That the button is 44 px, whole on the screen, in line with the buttons beside it, over none of them, and last, and that a full bar leaves the connection's dot clear of the room's name. */
async function standsLast(page: Page, at: string, zoom = 1): Promise<void> {
  const all = await barBoxes(page);
  const chat = (await chatButton(page).boundingBox())!;
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;
  assert.ok(near(chat.width, 44 * zoom) && near(chat.height, 44 * zoom), `${at}: ${chat.width} x ${chat.height}`);
  assert.ok(chat.x + chat.width <= page.viewportSize()!.width + 0.5, `${at}: whole on the screen`);
  const last = all.at(-1)!;
  assert.ok(near(last.x, chat.x), `${at}: the last of the bar's buttons`);
  const before = all.at(-2)!;
  assert.ok(before.x + before.width <= chat.x + 0.5, `${at}: over the button before it`);
  assert.ok(near(before.y + before.height / 2, chat.y + chat.height / 2), `${at}: in line with the button before it`);
  const dotRoom = await bar(page).evaluate((el) => {
    type El = { getBoundingClientRect(): Box; querySelector(s: string): El | null; previousElementSibling: El | null };
    const name = (el as unknown as El).querySelector("h1")!;
    const dot = name.previousElementSibling!.getBoundingClientRect();
    return name.getBoundingClientRect().x - dot.x - dot.width;
  });
  assert.ok(dotRoom >= 6 * zoom - 0.5, `${at}: the connection's dot stands ${dotRoom} px from the room's name`);
}

/** The count on the button, or null while it has none. */
const countOf = async (page: Page): Promise<string | null> => (await chatButton(page).getAttribute("aria-label"))?.match(/^Chat, (\d+) unread$/)?.[1] ?? null;
const counted = (page: Page, n: number): Promise<true> => waitFor(`${n} unread on the button`, async () => ((await countOf(page)) === (n === 0 ? null : String(n)) ? true : null));

/** Waits until the last line holds `words` and shows whole, over the field being written in. */
async function newest(page: Page, words: string): Promise<void> {
  let last = "";
  try {
    await waitFor(`"${words}" in view`, async () => {
      const line = page.locator("li[data-log-id]").filter({ visible: true }).last();
      if ((await line.count()) === 0) return null;
      const text = (await line.textContent()) ?? "";
      const row = await line.boundingBox();
      const foot = await form(page).boundingBox();
      const body = await page.locator("[data-pane-body]").filter({ has: field(page) }).last().boundingBox();
      last = JSON.stringify({ text, row, foot, body });
      if (!row || !foot || !body || !text.includes(words)) return null;
      return row.y >= body.y - 1 && row.y + row.height <= Math.min(foot.y, body.y + body.height) + 1 ? true : null;
    });
  } catch (err) {
    await shots.take(page, "chat-failed-newest");
    throw new Error(`the last line stands at ${last}`, { cause: err });
  }
}

/** Scrolls to the log's start. A scroll in the very frame in which the pane changes its height counts as one from before (LogPanel.tsx onScroll), and the list stays at its end, so it is asked for until it holds. */
async function scrollUp(page: Page): Promise<void> {
  const body = page.locator("[data-pane-body]").filter({ has: field(page) }).last();
  await waitFor("the newest line out of view", async () => {
    await body.evaluate((el) => ((el as unknown as { scrollTop: number }).scrollTop = 0));
    await page.waitForTimeout(50);
    const newest = page.locator("li[data-log-id]").filter({ visible: true }).last();
    return (await newest.boundingBox())!.y > (await form(page).boundingBox())!.y ? true : null;
  });
}

/** The style of its focus ring, "none" where it draws none. */
const ring = (locator: Locator): Promise<string> => locator.evaluate((el) => (globalThis as unknown as { getComputedStyle(of: unknown): { outlineStyle: string } }).getComputedStyle(el).outlineStyle);
const focused = (locator: Locator): Promise<boolean> => locator.evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === el);
const holds = (seat: Seat, words: string): boolean => seat.socket.state!.log.some((e) => e.text === words) || seat.socket.received.some((frame) => frame.includes(words));

describe("chat: messages one tap away, and answers to one person", { concurrency: false, timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    const danaContext = await newContext({ viewport: DESK });
    const made = await danaContext.request.post(`${server.origin}/api/rooms`, { headers: headers(), data: { name: run.roomName, playerPassword: run.password, dmName: "Dana" } });
    assert.equal(made.status(), 201, await made.text());
    const { roomId, dmLink } = (await made.json()) as { roomId: string; dmLink: string };
    run.roomId = roomId;
    run.dmKey = dmLink.slice(dmLink.indexOf("#dm=") + 4);
    const jakeContext = await newContext({ viewport: DESK });
    const second = await jakeContext.request.post(`${server.origin}/api/rooms/${roomId}/dm`, { headers: headers(), data: { key: run.dmKey, name: "Jake" } });
    assert.ok(second.ok(), `the second DM answered ${second.status()}`);
    const patContext = await newContext({ viewport: UPRIGHT, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await joinPlayer(patContext, "Pat", "#30a46c");
    const leeContext = await newContext({ viewport: DESK });
    leeId = await joinPlayer(leeContext, "Lee", "#8e4ec6");
    dana = await sit("Dana", danaContext);
    jake = await sit("Jake", jakeContext);
    pat = await sit("Pat", patContext);
    ops = await OpSocket.open({ origin: server.origin, roomId, cookie: await cookieOf(danaContext) });
    leeOps = await OpSocket.open({ origin: server.origin, roomId, cookie: await cookieOf(leeContext) });
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of consoles) console.error(`[${c.label}]`, c.errors, c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    leeOps?.close();
    if (run.roomId && dana) {
      try {
        const res = await dana.context.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: headers(), data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("chat-1a. every member's top bar ends in a button for messages, down to a phone 320 px wide at 130%, whose count moves nothing and stands nowhere else", async () => {
    const { page } = pat;
    await chatButton(page).waitFor();
    try {
      // Within the new width at both ends: the wider layout before it has the button past the first alone.
      const laidOut = (size: { width: number }) =>
        waitFor(`the bar laid out ${size.width} px wide`, async () => {
          const { x } = (await chatButton(page).boundingBox())!;
          return x > size.width - 60 && x < size.width ? true : null;
        });
      for (const [size, at] of [[UPRIGHT, "390 x 844"], [SIDEWAYS, "844 x 390"], [SMALL, "320 x 568"]] as const) {
        await page.setViewportSize(size);
        await laidOut(size);
        await standsLast(page, `Pat at ${at}`);
        assert.deepEqual(alignmentLines(await measureAlignment(bar(page)), `the top bar at ${at}`), []);
      }
      await page.setViewportSize(UPRIGHT);
      await laidOut(UPRIGHT);
      const before = await barBoxes(page);
      await ops.send({ t: "log.chat", text: "Welcome, all." });
      await counted(page, 1);
      assert.deepEqual(await barBoxes(page), before, "the count moved something in the bar");
      assert.doesNotMatch((await panelsButton(page).textContent()) ?? "", /unread|\d/, "Panels counts the message too");
      assert.deepEqual(alignmentLines(await measureAlignment(bar(page)), "the top bar with a count"), []);
      await shots.take(page, "chat-1-button-upright");
      assert.deepEqual(await lastPanels(page), [CHAT, "Menu"], "its tile stands beside Menu, with no count of its own");
      await chatButton(page).tap();
      await sheetOf(page).waitFor();
      await waitFor("the button pressed", async () => ((await chatButton(page).getAttribute("aria-pressed")) === "true" ? true : null));
      await counted(page, 0);
      await newest(page, "Welcome, all.");
      await shots.take(page, "chat-1-open-upright");
      await chatButton(page).tap();
      await sheetOf(page).waitFor({ state: "detached" });
      assert.equal(await chatButton(page).getAttribute("aria-pressed"), "false");
      // By a key its sheet takes focus on its title, so Tab goes on into it.
      await chatButton(page).focus();
      await page.keyboard.press("Enter");
      await sheetOf(page).waitFor();
      await waitFor("focus on the sheet's title", async () => ((await focused(sheetOf(page).getByRole("heading", { name: CHAT, exact: true }))) ? true : null));
      await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
      await sheetOf(page).waitFor({ state: "detached" });
    } finally {
      // The steps after it start from the upright phone with nothing open, whatever became of this one.
      await page.setViewportSize(UPRIGHT);
      if (await sheetOf(page).isVisible()) await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
      await sheetOf(page).waitFor({ state: "detached" });
    }
  });

  test("chat-1b. a DM's phone has it at 320 px and 130% too, and on a computer neither the tabs nor More counts messages", async () => {
    const { page } = dana;
    await openSideTab(page, "Initiative");
    await leeOps.send({ t: "log.chat", text: "Lee is here." });
    await waitFor("the count on the DM's button", () => countOf(page));
    const tabs = page.getByRole("tablist", { name: "Panels" });
    assert.doesNotMatch((await tabs.textContent()) ?? "", /unread|\d/, "the tabs or More count the message too");
    assert.equal(await tabs.getByRole("tab", { name: /^Chat/ }).count(), 0, "Chat stands in the row");
    await tabs.locator('[role="tab"][aria-haspopup="menu"]').click();
    const items = page.getByRole("menu", { name: "More panels" }).getByRole("menuitemradio");
    await items.first().waitFor();
    assert.deepEqual((await items.allTextContents()).slice(-2), [CHAT, "Menu"], "last in More, beside Menu, with no count");
    await page.keyboard.press("Escape");
    await scale(page, 1.3);
    try {
      await page.setViewportSize(SMALL);
      await reload(dana);
      await standsLast(page, "Dana at 320 x 568 and 130%", 1.3);
      await leeOps.send({ t: "log.chat", text: "Lee is still here." });
      await waitFor("the count there too", () => countOf(page));
      await shots.take(page, "chat-1-button-dm-320-130");
      // What that bar has no room for is in the DM's own menu.
      assert.equal(await bar(page).getByRole("button", { name: "Undo", exact: true }).count(), 1);
      assert.equal(await bar(page).getByRole("button", { name: "Redo", exact: true }).count(), 0);
      await bar(page).getByRole("button", { name: /^DM options/ }).click();
      const menu = page.getByRole("menu");
      for (const name of [/^Redo/, /^Volume/, /^View$/]) await menu.getByRole("menuitem", { name }).waitFor();
      await shots.take(page, "chat-1-dm-menu-320-130");
      await page.keyboard.press("Escape");
    } finally {
      await page.setViewportSize(DESK);
      await scale(page, 1);
      await reload(dana);
    }
  });

  test("chat-1c. a second press goes back to what was there, only Chat's button looks pressed for it on a phone, and a close gives focus back to it", async () => {
    const desk = dana.page;
    const panel = (title: string) => desk.getByRole("tabpanel", { name: new RegExp(`^${title}`) });
    await openSideTab(desk, "Journal");
    await chatButton(desk).click();
    await panel(CHAT).waitFor();
    assert.equal(await chatButton(desk).getAttribute("aria-pressed"), "true");
    await chatButton(desk).click();
    await panel("Journal").waitFor();
    assert.equal(await chatButton(desk).getAttribute("aria-pressed"), "false");
    // A hidden side panel shows for it and hides again.
    await desk.getByRole("button", { name: "Hide panels", exact: true }).click();
    await panel("Journal").waitFor({ state: "hidden" });
    await chatButton(desk).click();
    await panel(CHAT).waitFor();
    await chatButton(desk).click();
    await panel(CHAT).waitFor({ state: "hidden" });
    await desk.getByRole("button", { name: "Panels", exact: true }).click();
    await panel("Journal").waitFor();
    // Two panels keep both, Chat below among them, and so does what this device stores of them.
    type Storage = { localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } };
    const split = () => desk.evaluate(() => JSON.parse((globalThis as unknown as Storage).localStorage.getItem("rvtt.sidePanelSplit") ?? "{}").dm as unknown);
    await desk.evaluate(() => (globalThis as unknown as Storage).localStorage.setItem("rvtt.sidePanelSplit", JSON.stringify({ dm: { top: "journal", below: "log" } })));
    await reload(dana);
    const both = async () => {
      await panel("Journal").waitFor();
      await field(desk).waitFor();
    };
    await both();
    await chatButton(desk).click();
    await field(desk).waitFor({ state: "detached" });
    await chatButton(desk).click();
    await both();
    await desk.getByRole("button", { name: "Hide panels", exact: true }).click();
    await panel("Journal").waitFor({ state: "hidden" });
    await chatButton(desk).click();
    await field(desk).waitFor();
    await chatButton(desk).click();
    await desk.getByRole("button", { name: "Panels", exact: true }).waitFor();
    assert.deepEqual(await split(), { top: "journal", below: "log" }, "two presses changed the pair this device keeps");
    await desk.getByRole("button", { name: "Panels", exact: true }).click();
    await both();
    await desk.evaluate(() => (globalThis as unknown as Storage).localStorage.removeItem("rvtt.sidePanelSplit"));
    await reload(dana);

    const { page } = pat;
    const pressed = async () => [await chatButton(page).getAttribute("aria-pressed"), await panelsButton(page).getAttribute("aria-pressed")];
    const back = sheetOf(page).getByRole("button", { name: "All panels", exact: true });
    const close = () => sheetOf(page).getByRole("button", { name: `Close ${CHAT}` });
    for (const end of ["close", "Escape"] as const) {
      await chatButton(page).focus();
      await page.keyboard.press("Enter");
      await sheetOf(page).waitFor();
      assert.deepEqual(await pressed(), ["true", "false"], "Panels looks pressed for Chat");
      assert.equal(await back.count(), 0, "a way back to a list it did not come from");
      if (end === "close") {
        await close().focus();
        await page.keyboard.press("Enter");
      } else await page.keyboard.press("Escape");
      await sheetOf(page).waitFor({ state: "detached" });
      await waitFor(`focus back on the button after ${end}`, async () => ((await focused(chatButton(page))) ? true : null));
    }
    // From the list Chat has its way back there, and still only its button looks pressed.
    await panelsButton(page).tap();
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: CHAT, exact: true }).tap();
    await sheetOf(page).waitFor();
    assert.deepEqual(await pressed(), ["true", "false"]);
    await back.tap();
    await page.getByRole("region", { name: "Panels" }).waitFor();
    assert.deepEqual(await pressed(), ["false", "true"]);
    // Over another panel's sheet Chat takes its place, and Panels over Chat opens the list.
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: "Dice", exact: true }).tap();
    await sheetOf(page, "Dice").waitFor();
    assert.deepEqual(await pressed(), ["false", "true"]);
    await chatButton(page).tap();
    await sheetOf(page).waitFor();
    assert.equal(await back.count(), 0);
    assert.deepEqual(await pressed(), ["true", "false"]);
    await panelsButton(page).tap();
    await page.getByRole("region", { name: "Panels" }).waitFor();
    assert.equal(await sheetOf(page).count(), 0);
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: "Close Panels" }).tap();
  });

  test("chat-2. it opens at its newest line, however far up it was left: closed on a phone, behind another tab, and hidden with its sheet", async () => {
    for (let i = 1; i <= 40; i++) await ops.send({ t: "log.chat", text: `Line ${i} of a long evening.` });
    const { page } = pat;
    await chatButton(page).tap();
    await newest(page, "Line 40 ");
    await scrollUp(page);
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    await sheetOf(page).waitFor({ state: "detached" });
    for (const n of [41, 42]) await ops.send({ t: "log.chat", text: `Line ${n} of a long evening.` });
    await chatButton(page).tap();
    await newest(page, "Line 42 ");

    // On its side the sheet can be hidden, which keeps the panel.
    await page.setViewportSize(SIDEWAYS);
    await sheetOf(page).getByRole("button", { name: /^Hide/ }).waitFor();
    await scrollUp(page);
    await sheetOf(page).getByRole("button", { name: /^Hide/ }).tap();
    await waitFor("the sheet hidden", async () => ((await field(page).count()) === 0 ? true : null));
    await ops.send({ t: "log.chat", text: "Line 43 of a long evening." });
    await panelsButton(page).tap();
    await newest(page, "Line 43 ");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    await page.setViewportSize(UPRIGHT);

    const desk = dana.page;
    await openSideTab(desk, CHAT);
    await newest(desk, "Line 43 ");
    await scrollUp(desk);
    await openSideTab(desk, "Dice");
    await ops.send({ t: "log.chat", text: "Line 44 of a long evening." });
    await openSideTab(desk, CHAT);
    await newest(desk, "Line 44 ");
  });

  test("chat-2b. it stays at its newest line as its sheet fills the screen and comes back, turns, and closes while it fills it", async () => {
    const { page } = pat;
    await page.setViewportSize(UPRIGHT);
    await chatButton(page).tap();
    await newest(page, "Line 44 ");
    const body = page.locator("[data-pane-body]").filter({ has: field(page) }).last();
    const height = async () => (await body.boundingBox())!.height;
    const small = await height();
    const expand = sheetOf(page).getByRole("button", { name: "Expand sheet", exact: true });
    const fills = async (on: boolean) => {
      await expand.press("Enter");
      await waitFor(on ? "the sheet to fill the screen" : "the sheet back at its height", async () => ((await height()) > small + 100 === on ? true : null));
    };
    await fills(true);
    await newest(page, "Line 44 ");
    await fills(false);
    await newest(page, "Line 44 ");
    await fills(true);
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    await sheetOf(page).waitFor({ state: "detached" });
    await chatButton(page).tap();
    await newest(page, "Line 44 ");
    await page.setViewportSize(SIDEWAYS);
    await newest(page, "Line 44 ");
    await page.setViewportSize(UPRIGHT);
    await newest(page, "Line 44 ");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    await sheetOf(page).waitFor({ state: "detached" });
  });

  test("chat-3. an edit from the row changes the message in place on every page, opens its earlier words, and one of a whisper reaches its reader alone", async () => {
    const { page } = pat;
    await chatButton(page).tap();
    await field(page).fill("I rolled a 51");
    await field(page).press("Enter");
    await editOf(page, "I rolled a 51").waitFor();
    await pace(page);
    const id = await rowOf(page, "I rolled a 51").getAttribute("data-log-id");
    const box = (await editOf(page, "I rolled a 51").boundingBox())!;
    assert.ok(box.width >= 44 && box.height >= 44, `${box.width} x ${box.height} px to tap`);
    assert.equal(await rowOf(page, "Line 44 ").getByRole("button").count(), 0, "a line of someone else's");
    await editOf(page, "I rolled a 51").tap();
    await waitFor("focus in the edit's field", async () => ((await focused(editField(page))) ? true : null));
    assert.equal(await editField(page).inputValue(), "I rolled a 51");
    assert.equal(await editField(page).getAttribute("aria-label"), "Edit your message");
    await editForm(page).getByText(/^Editing your message from .+ It goes to the same people\.$/).waitFor();
    assert.equal(await sheetOf(page).getByRole("combobox", { name: "Send to" }).count(), 0);
    const save = editForm(page).getByRole("button", { name: "Save edit", exact: true });
    assert.equal(await save.isDisabled(), true, "the same words");
    await editField(page).fill("I rolled a 15");
    assert.deepEqual(alignmentLines(await measureAlignment(editForm(page)), "an edit at 390 x 844"), []);
    for (const [size, name] of [[{ width: 360, height: 740 }, "narrow"], [SIDEWAYS, "sideways"], [UPRIGHT, "upright"]] as const) {
      await page.setViewportSize(size);
      await editField(page).waitFor();
      assert.deepEqual(alignmentLines(await measureAlignment(editForm(page)), `an edit at ${size.width} x ${size.height}`), []);
      let last = "";
      await waitFor(`the message being edited over the field at ${size.width} x ${size.height}`, async () => {
        const row = (await page.locator(`li[data-log-id="${id}"]`).boundingBox())!;
        const words = (await page.locator(`li[data-log-id="${id}"]`).getByText("I rolled a 51", { exact: true }).boundingBox())!;
        const foot = (await editForm(page).boundingBox())!;
        const body = (await page.locator("[data-pane-body]").filter({ has: editField(page) }).last().boundingBox())!;
        last = JSON.stringify({ row, words, foot, body });
        // On its side the row is a little taller than its room, and stands from its top.
        return row.y >= body.y && words.y + words.height / 2 < foot.y ? true : null;
      }).catch(async (err: unknown) => {
        await shots.take(page, `chat-failed-edit-${name}`);
        throw new Error(`the message being edited stands at ${last}`, { cause: err });
      });
      await shots.take(page, `chat-3-edit-${name}`);
    }
    await pace(page);
    await save.tap();
    const row = page.locator(`li[data-log-id="${id}"]`);
    await row.getByText("I rolled a 15", { exact: true }).waitFor();
    await field(page).waitFor();
    assert.equal(await rowOf(page, "I rolled a 51").count(), 0);
    await waitFor("focus back on the row", async () => ((await focused(editOf(page, "I rolled a 15"))) ? true : null));
    await editedOf(page, "I rolled a 15").tap();
    await row.getByRole("list", { name: "Earlier words" }).getByText(/^Sent .+: I rolled a 51$/).waitFor();
    const earlier = (await row.getByRole("list", { name: "Earlier words" }).boundingBox())!;
    assert.ok(earlier.y + earlier.height <= (await form(page).boundingBox())!.y, "the earlier words came up behind the field");
    assert.deepEqual(alignmentLines(await measureAlignment(row), "an edited message, opened, at 390 x 844"), []);
    await shots.take(page, "chat-3-edited-upright");

    const desk = dana.page;
    await openSideTab(desk, CHAT);
    await rowOf(desk, "I rolled a 15").waitFor();
    assert.equal(await rowOf(desk, "I rolled a 51").count(), 0, "the first words still stand on their own");
    assert.equal(await editOf(desk, "I rolled a 15").count(), 0, "someone else's message");
    await editedOf(desk, "I rolled a 15").click();
    await rowOf(desk, "I rolled a 15").getByText(/^Sent .+: I rolled a 51$/).waitFor();
    assert.deepEqual(alignmentLines(await measureAlignment(rowOf(desk, "I rolled a 15")), "an edited message, opened, at 1440 x 900"), []);
    await shots.take(desk, "chat-3-edited-desk");

    await sheetOf(page).getByRole("combobox", { name: "Send to" }).selectOption(`m:${leeId}`);
    await field(page).fill("The ring is cursd");
    await pace(page);
    await field(page).press("Enter");
    await editOf(page, "The ring is cursd").waitFor();
    await pace(page);
    await editOf(page, "The ring is cursd").tap();
    assert.equal(await editField(page).getAttribute("aria-label"), "Edit your whisper");
    await editField(page).fill("The ring is cursed");
    await pace(page);
    await editField(page).press("Enter");
    await editedOf(page, "The ring is cursed").waitFor();
    await leeOps.send({ t: "log.chat", text: "What ring?" });
    await waitFor("the public line at Jake's", () => (holds(jake, "What ring?") ? true : null));
    for (const words of ["The ring is cursd", "The ring is cursed"]) for (const seat of [jake, dana]) assert.equal(holds(seat, words), false, `a DM read "${words}"`);
    await sheetOf(page).getByRole("combobox", { name: "Send to" }).selectOption("all");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
  });

  test("chat-4. no edit of a message still on its way, none saved without a connection, a refusal keeps the words, and Escape goes back to the row", async () => {
    const { page } = pat;
    const watch = consoles.find((c) => c.label === "Pat")!;
    await chatButton(page).tap();
    // The page's socket logs each failed reconnect while it is offline.
    watch.allow = [/ERR_INTERNET_DISCONNECTED/];
    await field(page).fill("One moment");
    await field(page).press("Enter");
    await editOf(page, "One moment").waitFor();
    await field(page).fill("Half a thought");
    await pace(page);
    await field(page).press("Enter");
    await editOf(page, "Half a thought").waitFor();
    await pace(page);
    await editOf(page, "Half a thought").tap();
    await editField(page).fill("A whole thought");
    await pace(page);
    // Saved in the very moment the connection goes, so no answer can come first. The room may have it or not by then.
    await editForm(page)
      .getByRole("button", { name: "Save edit", exact: true })
      .evaluate((save) => (globalThis as unknown as { addEventListener(type: string, run: () => void, options: object): void }).addEventListener("offline", () => (save as unknown as { click(): void }).click(), { capture: true, once: true }));
    await pat.context.setOffline(true);
    try {
      await editForm(page).getByText("Your edit is saved once the connection is back.", { exact: true }).waitFor();
      assert.deepEqual(alignmentLines(await measureAlignment(editForm(page)), "an edit that waits for the connection at 390 x 844"), []);
      await shots.take(page, "chat-4-edit-waits-upright");
      await editForm(page).getByRole("button", { name: "Cancel editing" }).tap();
      await field(page).waitFor();
      await pace(page);
      await editOf(page, "One moment").tap();
      await editField(page).fill("One moment more");
      await editForm(page).getByText("Editing needs a connection.", { exact: true }).waitFor({ timeout: 45_000 });
      assert.equal(await editForm(page).getByRole("button", { name: "Save edit", exact: true }).isDisabled(), true);
      assert.deepEqual(alignmentLines(await measureAlignment(editForm(page)), "an edit without a connection at 390 x 844"), []);
      await shots.take(page, "chat-4-edit-offline-upright");
      await editField(page).press("Escape");
      await field(page).waitFor();
      assert.equal(await sheetOf(page).count(), 1, "Escape closed the sheet too");
      await waitFor("focus on the row's Edit", async () => ((await focused(editOf(page, "One moment"))) ? true : null));
      assert.equal(await rowOf(page, "One moment more").count(), 0, "a cancelled edit changed the row");
      // T1: a public message and a whisper, one after the other, with another line between them and the room.
      await field(page).fill("To all of you");
      await pace(page);
      await field(page).press("Enter");
      await sheetOf(page).getByRole("combobox", { name: "Send to" }).selectOption(`m:${leeId}`);
      await field(page).fill("To Lee alone");
      await field(page).press("Enter");
      await rowOf(page, "To Lee alone").waitFor();
      await ops.send({ t: "log.chat", text: "Between the two" });
      for (const words of ["To all of you", "To Lee alone"]) assert.equal(await editOf(page, words).count(), 0, `"${words}" is not the room's yet`);
    } finally {
      await pat.context.setOffline(false);
    }
    for (const words of ["To all of you", "To Lee alone"]) await editOf(page, words).waitFor({ timeout: 30_000 });
    watch.allow = [];
    await editOf(page, "To Lee alone").tap();
    await editField(page).fill("To Lee and nobody else");
    await pace(page);
    await editField(page).press("Enter");
    await editedOf(page, "To Lee and nobody else").waitFor();
    await rowOf(page, "To all of you").waitFor();
    await leeOps.send({ t: "log.chat", text: "Got it." });
    await waitFor("the public line at Jake's", () => (holds(jake, "Got it.") ? true : null));
    for (const words of ["To Lee alone", "To Lee and nobody else"]) assert.equal(holds(jake, words), false, `a DM read "${words}"`);
    await sheetOf(page).getByRole("combobox", { name: "Send to" }).selectOption("all");

    // Five edits from another device of Pat's, while one more is being written here.
    await pace(page);
    await editOf(page, "One moment").tap();
    await editField(page).fill("One moment, please");
    const id = (await rowOf(page, "One moment").getAttribute("data-log-id"))!;
    const patOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(pat.context) });
    for (let n = 1; n <= 5; n++) await patOps.send({ t: "log.revise", id, kind: "chat", text: `Moment ${n}` });
    patOps.close();
    await rowOf(page, "Moment 5").waitFor();
    assert.equal(await editField(page).inputValue(), "One moment, please", "words typed here were replaced");
    await pace(page);
    await editField(page).press("Enter");
    await editForm(page).getByText("This message has been edited 5 times, the most it can be. Send a new message instead.", { exact: true }).waitFor();
    assert.equal(await editField(page).inputValue(), "One moment, please");
    assert.deepEqual(alignmentLines(await measureAlignment(editForm(page)), "an edit that was refused at 390 x 844"), []);
    await shots.take(page, "chat-4-edit-refused-upright");
    await editForm(page).getByRole("button", { name: "Cancel editing" }).tap();
    await field(page).waitFor();
    assert.equal(await editOf(page, "Moment 5").count(), 0, "no sixth edit is offered");
    await waitFor("focus on the row", async () => ((await focused(editedOf(page, "Moment 5"))) ? true : null));
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
  });

  test("chat-6a. a player's Reply to one DM of two never reaches the other, and a second line goes where the first did", async () => {
    const { page } = pat;
    await openSideTab(dana.page, "Dice");
    await ops.send({ t: "log.whisper", to: [pat.id], text: "Is the baron lying?" });
    const toast = toastOf(page, "Is the baron lying?");
    await toast.waitFor();
    assert.deepEqual(alignmentLines(await measureAlignment(toast), "the whisper's toast at 390 x 844"), []);
    await shots.take(page, "chat-6-toast-upright");
    await toast.getByRole("button", { name: "Reply to Dana", exact: true }).tap();
    await field(page).waitFor();
    await waitFor("focus in the reply's field", async () => ((await focused(field(page))) ? true : null));
    assert.equal(await field(page).getAttribute("aria-label"), "Reply to Dana");
    assert.equal(await field(page).inputValue(), "");
    await sheetOf(page).getByText("Replying to Dana. Only Dana gets it.", { exact: true }).waitFor();
    assert.equal(await sheetOf(page).getByRole("combobox", { name: "Send to" }).count(), 0);
    assert.deepEqual(alignmentLines(await measureAlignment(form(page)), "a reply at 390 x 844"), []);
    await shots.take(page, "chat-6-reply-upright");
    await page.keyboard.type("Through his teeth");
    await page.keyboard.press("Enter");
    await waitFor("the reply at Dana's", () => (holds(dana, "Through his teeth") ? true : null));
    assert.equal(await field(page).inputValue(), "");
    await page.keyboard.type("Twice over");
    await page.keyboard.press("Enter");
    await waitFor("the second line at Dana's", () => (holds(dana, "Twice over") ? true : null));
    // A public line after both, so Jake's page has heard everything it ever will of them.
    await leeOps.send({ t: "log.chat", text: "Done whispering?" });
    await waitFor("the public line at Jake's", () => (holds(jake, "Done whispering?") ? true : null));
    for (const words of ["Is the baron lying?", "Through his teeth", "Twice over"]) assert.equal(holds(jake, words), false, `the other DM got "${words}"`);
    await page.locator("li[data-log-id]").filter({ hasText: "Through his teeth" }).getByText("Whisper to Dana", { exact: true }).waitFor();
    await sheetOf(page).getByRole("button", { name: "End reply to Dana" }).tap();
    await sheetOf(page).getByRole("combobox", { name: "Send to" }).waitFor();
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
  });

  test("chat-6b. a reply over a message half written sets it aside, names it, and gives it back to its own recipients, by End reply and by Escape", async () => {
    const { page } = dana;
    await openSideTab(page, CHAT);
    await field(page).fill("The bridge falls");
    await openSideTab(page, "Dice");
    await leeOps.send({ t: "log.whisper", to: [dana.id], text: "I steal the ring." });
    await toastOf(page, "I steal the ring.").getByRole("button", { name: "Reply to Lee", exact: true }).click();
    await waitFor("focus in the reply's field", async () => ((await focused(field(page))) ? true : null));
    assert.equal(await field(page).inputValue(), "");
    await page.getByText("Your message to Everyone is set aside.", { exact: true }).waitFor();
    assert.deepEqual(alignmentLines(await measureAlignment(form(page)), "a reply over a message at 1440 x 900"), []);
    await shots.take(page, "chat-6-set-aside-desk");
    await page.keyboard.type("Roll Sleight of Hand");
    await page.keyboard.press("Enter");
    await waitFor("the reply in Dana's log", () => (holds(dana, "Roll Sleight of Hand") ? true : null));
    await page.getByRole("button", { name: "End reply to Lee" }).click();
    await waitFor("the message back", async () => ((await field(page).inputValue()) === "The bridge falls" ? true : null));
    assert.equal(await focused(field(page)), true);

    await openSideTab(page, "Dice");
    await leeOps.send({ t: "log.whisper", to: [dana.id], text: "And I run." });
    await toastOf(page, "And I run.").getByRole("button", { name: "Reply to Lee", exact: true }).click();
    await waitFor("focus in the second reply's field", async () => ((await focused(field(page))) ? true : null));
    await page.keyboard.type("Where");
    await page.keyboard.press("Escape");
    await waitFor("the message back after Escape", async () => ((await field(page).inputValue()) === "The bridge falls" ? true : null));
    assert.equal(await focused(field(page)), false, "what is typed next would go into the message to everyone");
    await page.keyboard.type("x");
    assert.equal(await field(page).inputValue(), "The bridge falls");
    await field(page).press("Enter");
    await waitFor("the message at Pat's", () => (holds(pat, "The bridge falls") ? true : null));
    assert.equal(holds(pat, "Roll Sleight of Hand"), false, "the reply reached another player");
  });

  test("chat-6c. with Chat open no notice comes, and a whisper's own line has the Reply", async () => {
    const { page } = pat;
    await chatButton(page).tap();
    await ops.send({ t: "log.whisper", to: [pat.id], text: "Look behind the door." });
    const line = page.locator("li[data-log-id]").filter({ hasText: "Look behind the door." });
    const button = line.getByRole("button", { name: "Reply to Dana", exact: true });
    await button.waitFor();
    assert.equal(await page.locator("[data-toast]").filter({ hasText: "Look behind the door." }).count(), 0);
    const box = (await button.boundingBox())!;
    assert.ok(box.width >= 44 && box.height >= 44, `${box.width} x ${box.height} px to tap`);
    const row = (await line.boundingBox())!;
    assert.ok(row.height < 80, `the line grew to ${row.height} px for its button`);
    // What is said to everyone, and Pat's own whispers above it, have none.
    for (const words of ["Done whispering?", "Through his teeth"]) assert.equal(await page.locator("li[data-log-id]").filter({ hasText: words }).getByRole("button", { name: /^Reply/ }).count(), 0, words);
    assert.deepEqual(alignmentLines(await measureAlignment(line), "a whisper's line at 390 x 844"), []);
    await shots.take(page, "chat-6-line-reply-upright");
    await button.tap();
    await waitFor("focus in the reply's field", async () => ((await focused(field(page))) ? true : null));
    assert.equal(await field(page).getAttribute("aria-label"), "Reply to Dana");
    await page.keyboard.type("Nothing there");
    await page.keyboard.press("Enter");
    await waitFor("the reply at Dana's", () => (holds(dana, "Nothing there") ? true : null));
    // No person is this quick: a press so soon after the reply came up would be the second of a double tap, and does nothing.
    await page.waitForTimeout(600);
    await sheetOf(page).getByRole("button", { name: "End reply to Dana" }).tap();
    await sheetOf(page).getByRole("combobox", { name: "Send to" }).waitFor();
  });

  test("chat-6d. a whisper to someone who left before it arrived waits, named, over newer words, and goes to nobody until someone else is picked", async () => {
    const { page } = pat;
    const robinId = await joinPlayer(await newContext({ viewport: DESK }), "Robin", "#e5484d");
    const to = sheetOf(page).getByRole("combobox", { name: "Send to" });
    await waitFor("Robin among the choices", async () => ((await to.locator(`option[value="m:${robinId}"]`).count()) === 1 ? true : null));
    await to.selectOption(`m:${robinId}`);
    await field(page).fill("The key is under the mat");
    const watch = consoles.find((c) => c.label === "Pat")!;
    // The page's socket logs each failed reconnect while it is offline.
    watch.allow = [/ERR_INTERNET_DISCONNECTED/];
    await pat.context.setOffline(true);
    try {
      await waitFor("Pat's page to see it is offline", async () => ((await page.getByRole("status", { name: "Connected" }).count()) === 0 ? true : null), 20_000).catch(() => undefined);
      await field(page).press("Enter");
      await to.selectOption("all");
      await field(page).fill("Good evening");
      const removed = await dana.context.request.delete(`${server.origin}/api/rooms/${run.roomId}/members/${robinId}`, { headers: { Origin: server.origin } });
      assert.ok(removed.ok(), `removing Robin answered ${removed.status()}`);
    } finally {
      await pat.context.setOffline(false);
    }
    await page.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    const said = "Your whisper to Robin was not sent. They left the room.";
    await sheetOf(page).getByText(said, { exact: true }).waitFor();
    watch.allow = [];
    assert.equal(await field(page).inputValue(), "Good evening", "newer words were covered");
    assert.deepEqual(alignmentLines(await measureAlignment(form(page)), "a whisper that waits at 390 x 844"), []);
    await shots.take(page, "chat-6-not-sent-waits-upright");
    await sheetOf(page).getByRole("button", { name: "Put back your whisper to Robin", exact: true }).tap();
    await waitFor("the words put back", async () => ((await field(page).inputValue()) === "The key is under the mat" ? true : null));
    assert.equal(await sheetOf(page).getByRole("button", { name: "Send", exact: true }).isDisabled(), true);
    assert.deepEqual(alignmentLines(await measureAlignment(form(page)), "a whisper put back at 390 x 844"), []);
    await shots.take(page, "chat-6-not-sent-back-upright");
    await to.selectOption(`m:${leeId}`);
    // A person's pace, as above.
    await page.waitForTimeout(600);
    await field(page).press("Enter");
    await page.locator("li[data-log-id]").filter({ hasText: "The key is under the mat" }).getByText("Whisper to Lee", { exact: true }).waitFor();
    await waitFor("the newer words back", async () => ((await field(page).inputValue()) === "Good evening" ? true : null));
    assert.equal(await focused(field(page)), false, "what is typed next would join them");
    await leeOps.send({ t: "log.chat", text: "Found it." });
    await waitFor("the public line at Jake's", () => (holds(jake, "Found it.") ? true : null));
    assert.equal(holds(jake, "The key is under the mat"), false, "a DM read a whisper to another player");
    await field(page).fill("");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
  });

  test("chat-6e. a whisper to the DM, cleared and brought back by Undo after another DM came, waits until somebody is picked", async () => {
    const { page } = pat;
    await chatButton(page).tap();
    const to = sheetOf(page).getByRole("combobox", { name: "Send to" });
    await to.selectOption("dm");
    await field(page).focus();
    await page.keyboard.type("Jake moved the ogre");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    assert.equal(await field(page).inputValue(), "");
    const anotherDm = async (name: string) => {
      const joined = await (await newContext({ viewport: DESK })).request.post(`${server.origin}/api/rooms/${run.roomId}/dm`, { headers: headers(), data: { key: run.dmKey, name } });
      assert.ok(joined.ok(), `joining as the DM ${name} answered ${joined.status()}`);
      return (await waitFor(`${name} at Pat's`, () => Object.values(pat.socket.state!.members).find((m) => m.name === name) ?? null)).id;
    };
    const send = sheetOf(page).getByRole("button", { name: "Send", exact: true });
    const inesId = await anotherDm("Ines");
    await sheetOf(page).getByText("The next whisper would reach a new DM. Pick who to send it to.", { exact: true }).waitFor();
    await page.keyboard.press("ControlOrMeta+z");
    await waitFor("the words back by Undo", async () => ((await field(page).inputValue()) === "Jake moved the ogre" ? true : null));
    await sheetOf(page).getByText("It would reach a new DM now. Pick who to send it to.", { exact: true }).waitFor();
    assert.equal(await send.isDisabled(), true);
    assert.deepEqual(alignmentLines(await measureAlignment(form(page)), "a whisper that waits for a pick at 390 x 844"), []);
    await shots.take(page, "chat-6-undone-waits-upright");
    await page.keyboard.press("Enter");
    assert.equal(await field(page).inputValue(), "Jake moved the ogre");
    // Something else goes to all three DMs from the same field. Then a fourth comes, and Undo is pressed back over that Send.
    await to.selectOption("dm");
    await field(page).focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("Never mind");
    await page.keyboard.press("Enter");
    await waitFor("the harmless line at Jake's", () => (holds(jake, "Never mind") ? true : null));
    assert.equal(await field(page).inputValue(), "");
    const nilsId = await anotherDm("Nils");
    await sheetOf(page).getByText("The next whisper would reach a new DM. Pick who to send it to.", { exact: true }).waitFor();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("ControlOrMeta+z");
      assert.equal(await send.isDisabled(), true, `after ${i + 1} Undos, with "${await field(page).inputValue()}"`);
      await page.keyboard.press("Enter");
    }
    await field(page).fill("Jake moved the ogre");
    assert.equal(await send.isDisabled(), true);
    // Each of those it was written for can be picked by name.
    await to.selectOption(`m:${dana.id}`);
    await field(page).press("Enter");
    await waitFor("the whisper at Dana's", () => (holds(dana, "Jake moved the ogre") ? true : null));
    await leeOps.send({ t: "log.chat", text: "Whose turn is it?" });
    await waitFor("the public line at Jake's", () => (holds(jake, "Whose turn is it?") ? true : null));
    assert.equal(holds(jake, "Jake moved the ogre"), false, "the other DM read a whisper to Dana");
    for (const id of [inesId, nilsId]) {
      const removed = await dana.context.request.delete(`${server.origin}/api/rooms/${run.roomId}/members/${id}`, { headers: { Origin: server.origin } });
      assert.ok(removed.ok(), `removing a DM answered ${removed.status()}`);
    }
    await to.selectOption("all");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
  });

  test("chat-7. what is being written lasts through a close, a blackout and a turn across 900 px, and a reload drops it with nothing left on the device", async () => {
    const { page } = pat;
    const same = async (what: string) => {
      await field(page).waitFor();
      assert.equal(await field(page).inputValue(), "Between us, half a", what);
      assert.equal(await page.getByRole("combobox", { name: "Send to" }).filter({ visible: true }).inputValue(), `m:${leeId}`, `${what}: to someone else`);
    };
    await page.setViewportSize({ width: 412, height: 915 });
    await chatButton(page).tap();
    await sheetOf(page).getByRole("combobox", { name: "Send to" }).selectOption(`m:${leeId}`);
    await field(page).fill("Between us, half a");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    await sheetOf(page).waitFor({ state: "detached" });
    await chatButton(page).tap();
    await same("after a close");
    await ops.send({ t: "view.blackout", blackout: true });
    await page.getByText("The DM has paused the game.").waitFor();
    await ops.send({ t: "view.blackout", blackout: false });
    await page.locator(".konvajs-content").first().waitFor();
    if (!(await field(page).isVisible())) await chatButton(page).tap();
    await same("after a blackout");
    await page.setViewportSize({ width: 915, height: 412 });
    await openSideTab(page, CHAT);
    await same("in the side panel");
    await page.setViewportSize({ width: 412, height: 915 });
    await sheetOf(page).waitFor();
    await same("turned back");
    const kept = await page.evaluate(() => {
      const g = globalThis as unknown as { localStorage: Record<string, string>; sessionStorage: Record<string, string> };
      return JSON.stringify([{ ...g.localStorage }, { ...g.sessionStorage }]);
    });
    assert.equal(kept.includes("Between us"), false, "the device stored the words");
    await reload(pat);
    await chatButton(page).tap();
    await field(page).waitFor();
    assert.equal(await field(page).inputValue(), "");
    assert.equal(await sheetOf(page).getByRole("combobox", { name: "Send to" }).inputValue(), "all");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
  });

  test("chat-7b. focus on the button stays there as the side panel comes and goes at 900 px", async () => {
    const { page } = pat;
    const phone = [{ width: 412, height: 915 }, { width: 915, height: 412 }] as const;
    // The first time a page is that wide it works out whether its side panel starts hidden, as a short one's does.
    for (const [narrow, wide, first] of [[...phone, true], [{ width: 880, height: 900 }, { width: 920, height: 900 }, false], [...phone, false]] as const) {
      await page.setViewportSize(narrow);
      if (first) await reload(pat);
      await chatButton(page).focus();
      assert.equal(await focused(chatButton(page)), true);
      for (const size of [wide, narrow]) {
        await page.setViewportSize(size);
        await waitFor(`the bar laid out at ${size.width} px`, async () => (Math.abs((await chatButton(page).boundingBox())!.x + 48 - (await bar(page).boundingBox())!.width) < 2 ? true : null));
        await page.waitForTimeout(300);
        assert.equal(await focused(chatButton(page)), true, `at ${size.width} x ${size.height}`);
      }
    }
    await page.setViewportSize({ width: 412, height: 915 });
  });

  test("chat-7c. an edit lasts through a close and a turn, and ends on the reply it covered", async () => {
    const { page } = pat;
    if (!(await field(page).isVisible())) await chatButton(page).tap();
    await ops.send({ t: "log.whisper", to: [pat.id], text: "Who has the key?" });
    await rowOf(page, "Who has the key?").getByRole("button", { name: "Reply to Dana", exact: true }).tap();
    await field(page).fill("Lee does");
    await pace(page);
    await field(page).press("Enter");
    await editOf(page, "Lee does").waitFor();
    await pace(page);
    await editOf(page, "Lee does").tap();
    await editField(page).fill("Lee had");
    const same = async (what: string) => {
      await editField(page).waitFor();
      assert.equal(await editField(page).inputValue(), "Lee had", what);
    };
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    await sheetOf(page).waitFor({ state: "detached" });
    await chatButton(page).tap();
    await same("after a close");
    await page.setViewportSize({ width: 915, height: 412 });
    await openSideTab(page, CHAT);
    await same("in the side panel");
    await page.setViewportSize({ width: 412, height: 915 });
    await sheetOf(page).waitFor();
    await same("turned back");
    await pace(page);
    await editField(page).press("Enter");
    await editedOf(page, "Lee had").waitFor();
    await waitFor("the edit at Dana's", () => (holds(dana, "Lee had") ? true : null));
    await field(page).waitFor();
    assert.equal(await field(page).getAttribute("aria-label"), "Reply to Dana");
    assert.equal(await field(page).inputValue(), "");
    await pace(page);
    await sheetOf(page).getByRole("button", { name: "End reply to Dana" }).tap();
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    assert.equal(holds(jake, "Lee had"), false, "the other DM read the edit");
  });

  test("chat-7d. on a phone on its side at 130%, where the field scrolls with the lines, Reply and Edit bring it into view, and Save the message", async () => {
    const { page } = pat;
    const body = sheetOf(page).locator("[data-pane-body]").last();
    const inView = async (controls: Record<string, Locator>, where: string) => {
      let why = "";
      await waitFor(where, async () => {
        const pane = (await body.boundingBox())!;
        const out: string[] = [];
        for (const [name, control] of Object.entries(controls)) {
          const b = await control.boundingBox();
          if (!b || b.y < pane.y - 0.5 || b.y + b.height > pane.y + pane.height + 0.5) out.push(`${name} ${JSON.stringify(b)}`);
        }
        why = `${out.join(", ")}, the pane ${JSON.stringify(pane)}`;
        return out.length === 0 ? true : null;
      }, 5_000).catch(() => assert.fail(`${where}: ${why}`));
    };
    await scale(page, 1.3);
    await page.setViewportSize({ width: 844, height: 390 });
    await reload(pat);
    try {
      // From the toast, with Chat closed.
      await ops.send({ t: "log.whisper", to: [pat.id], text: "Do you see the lever?" });
      const toast = toastOf(page, "Do you see the lever?");
      await toast.getByRole("button", { name: "Reply to Dana", exact: true }).tap();
      await inView({ field: field(page), Send: form(page).getByRole("button", { name: "Send", exact: true }) }, "a reply from the toast");
      assert.ok(await focused(field(page)));
      await shots.take(page, "chat-7d-reply");
      await pace(page);
      await form(page).getByRole("button", { name: "End reply to Dana" }).tap();
      // From the row, up among the lines.
      await pace(page);
      await rowOf(page, "Do you see the lever?").getByRole("button", { name: "Reply to Dana", exact: true }).tap();
      await inView({ field: field(page) }, "a reply from the row");
      await field(page).fill("By the dor");
      await pace(page);
      await field(page).press("Enter");
      await editOf(page, "By the dor").waitFor({ state: "attached" });
      await pace(page);
      await editOf(page, "By the dor").tap();
      const save = editForm(page).getByRole("button", { name: "Save edit", exact: true });
      await inView({ field: editField(page), Save: save }, "an edit");
      await editField(page).fill("By the door");
      await shots.take(page, "chat-7d-edit");
      await pace(page);
      await save.tap();
      await editedOf(page, "By the door").waitFor({ state: "attached" });
      await inView({ message: rowOf(page, "By the door") }, "the message once its edit is saved");
      await shots.take(page, "chat-7d-saved");
    } finally {
      await scale(page, 1);
      await page.setViewportSize(UPRIGHT);
      await reload(pat);
    }
  });

  test("chat-5. an edit whose message is on an older page stands alone, and Show older puts it into its message with the lines in view where they were", async () => {
    const { page } = dana;
    const said = "Meet at the old mill";
    await leeOps.send({ t: "log.chat", text: said });
    const id = (await waitFor("the message at Dana's", () => dana.socket.state!.log.find((e) => e.text === said) ?? null)).id;
    // The live log holds the newest 200 lines everyone reads: the message is still in it for the edit, and out of it after.
    for (let n = 1; n <= 190; n++) await ops.send({ t: "log.chat", text: `Verse ${n} of the ballad.` });
    await leeOps.send({ t: "log.revise", id, kind: "chat", text: "Meet at the new mill" });
    for (let n = 191; n <= 205; n++) await ops.send({ t: "log.chat", text: `Verse ${n} of the ballad.` });
    await reload(dana);
    await openSideTab(page, CHAT);
    const alone = rowOf(page, "Meet at the new mill");
    await alone.getByText("Edit of an earlier message", { exact: true }).waitFor();
    assert.equal(await alone.getByRole("button").count(), 0);
    await alone.scrollIntoViewIfNeeded();
    assert.deepEqual(alignmentLines(await measureAlignment(alone), "an edit alone at 1440 x 900"), []);
    await shots.take(page, "chat-5-edit-alone-desk");
    await page.locator("[data-pane-body]").filter({ has: field(page) }).last().evaluate((el) => ((el as unknown as { scrollTop: number }).scrollTop = 0));
    await page.getByRole("button", { name: "Show older", exact: true }).click();
    await waitFor("the edit in its message", async () => ((await page.locator(`li[data-log-id="${id}"]`).filter({ hasText: "Meet at the new mill" }).count()) === 1 ? true : null));
    assert.equal(await rowOf(page, "Meet at the new mill").count(), 1);
    assert.equal(await page.getByText("Edit of an earlier message", { exact: true }).count(), 0);
    await editedOf(page, "Meet at the new mill").waitFor();
  });

  test("chat-5b. at 200% the lines in view stay where they are as Show older puts the edit on top of them into its message", async () => {
    const { page } = dana;
    await scale(page, 2);
    await reload(dana);
    try {
      await chatButton(page).click();
      const alone = rowOf(page, "Meet at the new mill");
      await alone.getByText("Edit of an earlier message", { exact: true }).waitFor();
      await alone.evaluate((el) => (el as unknown as { scrollIntoView(o: unknown): void }).scrollIntoView({ block: "start" }));
      // The scroll event comes with the next frame.
      await page.waitForTimeout(200);
      const next = rowOf(page, "Verse 191 of the ballad.");
      const before = (await next.boundingBox())!;
      assert.ok(before.y + before.height <= (await form(page).boundingBox())!.y, "the next line is in view over the field");
      // Pressed where it is: a click of the test's own would scroll up to it first.
      await page.getByRole("button", { name: "Show older", exact: true }).evaluate((el) => (el as unknown as { click(): void }).click());
      await waitFor("the edit in its message", async () => ((await page.getByText("Edit of an earlier message", { exact: true }).count()) === 0 ? true : null));
      const after = (await next.boundingBox())!;
      assert.ok(Math.abs(after.y - before.y) <= 2, `the next line went from ${Math.round(before.y)} to ${Math.round(after.y)}`);
      await shots.take(page, "chat-5b-older-200");
    } finally {
      await scale(page, 1);
      await reload(dana);
    }
  });

  // After chat-5 and 5b, which count on no other edit lying across the start of a page of older lines.
  test("chat-9. a message being edited stays in view as lines come in, and Reply in a whisper's notice, which follows an edit of its own, opens Chat at that whisper", async () => {
    const { page } = pat;
    const inView = (words: string) =>
      waitFor(`"${words}" in view over its edit`, async () => {
        const [row, foot, body] = [await rowOf(page, words).boundingBox(), await editForm(page).boundingBox(), await page.locator("[data-pane-body]").filter({ has: editField(page) }).last().boundingBox()];
        return row && foot && body && row.y >= body.y - 1 && row.y + row.height <= foot.y + 1 ? true : null;
      });
    await chatButton(page).tap();
    await field(page).fill("A line to mend");
    await pace(page);
    await field(page).press("Enter");
    await editOf(page, "A line to mend").waitFor();
    await pace(page);
    await editOf(page, "A line to mend").tap();
    await editField(page).fill("A line mended");
    for (let n = 1; n <= 14; n++) {
      await ops.send({ t: "log.chat", text: `Meanwhile ${n}.` });
      await rowOf(page, `Meanwhile ${n}.`).waitFor();
      await inView("A line to mend");
    }
    assert.equal(await editField(page).inputValue(), "A line mended");
    await shots.take(page, "chat-9-edited-in-view-upright");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();

    await ops.send({ t: "log.whisper", to: [pat.id], text: "Meet me at nine" });
    const toast = toastOf(page, "Meet me at");
    await toast.getByText("Meet me at nine").waitFor();
    const whisper = pat.socket.state!.log.find((e) => e.text === "Meet me at nine")!;
    await ops.send({ t: "log.revise", id: whisper.id, kind: "whisper", to: [pat.id], text: "Meet me at ten" });
    await toast.getByText("Meet me at ten").waitFor();
    assert.equal(await toast.count(), 1, "the edit brought a notice of its own");
    await shots.take(page, "chat-9-notice-edited-upright");
    await toast.getByRole("button", { name: "Reply to Dana", exact: true }).tap();
    await newest(page, "Meet me at ten");
    await shots.take(page, "chat-9-reply-over-edit-upright");
    await sheetOf(page).getByRole("button", { name: "End reply to Dana" }).tap();
    await inView("A line to mend");
    await pace(page);
    await editField(page).press("Enter");
    await waitFor("focus on the row", async () => ((await focused(editOf(page, "A line mended"))) ? true : null));
    // The composer has changed its height within the next frames, which is when a list that follows would have gone.
    await page.waitForTimeout(300);
    const [saved, foot, body] = [(await rowOf(page, "A line mended").boundingBox())!, (await form(page).boundingBox())!, (await page.locator("[data-pane-body]").filter({ has: field(page) }).last().boundingBox())!];
    assert.ok(saved.y >= body.y - 1 && saved.y + saved.height <= foot.y + 1, `the message just saved stands at ${JSON.stringify({ saved, foot, body })}`);
    await shots.take(page, "chat-9-saved-in-view-upright");
    await ops.send({ t: "log.chat", text: "And back to the end." });
    await newest(page, "And back to the end.");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
  });

  test("chat-9b. an edit cancelled on a line that is dead but looks open leaves the message and the edit after it to go out once the line is back", async () => {
    const { page } = pat;
    // While the line is dead nothing gets through either way, and the page's socket still looks open.
    const line = { dead: false, drop: async () => {} };
    await page.routeWebSocket(/\/ws\?room=/, (ws) => {
      const upstream = ws.connectToServer();
      line.dead = false;
      let gone = false;
      ws.onMessage((m) => void (line.dead || gone || upstream.send(m)));
      upstream.onMessage((m) => void (line.dead || gone || ws.send(m)));
      line.drop = async () => {
        gone = true;
        await upstream.close();
        await ws.close();
      };
    });
    await reload(pat);
    await chatButton(page).tap();
    for (const words of ["The first of two", "The second of two"]) {
      await field(page).fill(words);
      await pace(page);
      await field(page).press("Enter");
      await editOf(page, words).waitFor();
    }
    await pace(page);
    line.dead = true;
    await editOf(page, "The first of two").tap();
    await editField(page).fill("The first, never sent");
    await pace(page);
    await editField(page).press("Enter");
    await editForm(page).getByRole("button", { name: "Cancel editing" }).tap();
    await field(page).waitFor();
    await field(page).fill("Right behind it");
    await pace(page);
    await field(page).press("Enter");
    await rowOf(page, "Right behind it").waitFor();
    await editOf(page, "The second of two").tap();
    await editField(page).fill("The second, corrected");
    await pace(page);
    await editField(page).press("Enter");
    assert.equal(holds(jake, "Right behind it"), false, "the line was not dead");
    await line.drop();
    await editedOf(page, "The second, corrected").waitFor({ timeout: 30_000 });
    await editOf(page, "Right behind it").waitFor();
    const texts = await waitFor("both at Jake's", () => {
      const log = jake.socket.state!.log.map((e) => e.text ?? "");
      return log.includes("Right behind it") && log.includes("The second, corrected") ? log : null;
    });
    for (const words of ["Right behind it", "The second, corrected"]) assert.equal(texts.filter((t) => t === words).length, 1, `"${words}" once`);
    assert.ok(texts.indexOf("Right behind it") < texts.indexOf("The second, corrected"), "in the order they were made");
    assert.equal(holds(jake, "The first, never sent"), false, "the cancelled edit was saved");
    await editOf(page, "The first of two").waitFor();
    assert.equal(await editedOf(page, "The first of two").count(), 0);
    await shots.take(page, "chat-9b-after-the-dead-line");
    await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
  });

  test("chat-9c. on a phone at 130% with the keyboard up the edited message comes into view after Save and after Cancel, and the next new line brings Chat to its newest", async () => {
    const { page } = pat;
    await scale(page, 1.3);
    await reload(pat);
    try {
      await chatButton(page).tap();
      await field(page).waitFor();
      // What a keyboard leaves of the window.
      await page.setViewportSize({ width: 390, height: 508 });
      for (const [end, words] of [["Save edit", "Low down one"], ["Cancel editing", "Low down two"]] as const) {
        await field(page).fill(words);
        await pace(page);
        await field(page).press("Enter");
        await editOf(page, words).waitFor({ state: "attached" });
        await pace(page);
        await editOf(page, words).tap();
        await editField(page).fill(`${words}, edited`);
        for (let n = 1; n <= 8; n++) await ops.send({ t: "log.chat", text: `While ${words}: ${n}.` });
        await rowOf(page, `While ${words}: 8.`).waitFor({ state: "attached" });
        await pace(page);
        await editForm(page).getByRole("button", { name: end, exact: true }).tap();
        await field(page).waitFor({ state: "attached" });
        await waitFor(`"${words}" in view after ${end}`, async () => {
          const [row, body] = [await rowOf(page, words).filter({ hasNotText: "While" }).boundingBox(), await page.locator("[data-pane-body]").filter({ has: page.locator("li[data-log-id]"), visible: true }).last().boundingBox()];
          return row && body && row.y >= body.y - 1 && row.y + row.height <= body.y + body.height + 1 ? true : null;
        });
        await page.waitForTimeout(300);
        await shots.take(page, `chat-9c-after-${end.split(" ")[0]!.toLowerCase()}`);
        for (const n of [1, 2]) {
          await ops.send({ t: "log.chat", text: `After ${words}: ${n}.` });
          await newest(page, `After ${words}: ${n}.`);
        }
      }
      await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    } finally {
      await scale(page, 1);
      await page.setViewportSize(UPRIGHT);
      await reload(pat);
    }
  });

  test("chat-9d. a whisper that comes while Chat on a laptop is held at an edit or further up waits by name over the field, moves nothing, and one press goes to it", async () => {
    const { page } = dana;
    await openSideTab(page, CHAT);
    const waits = page.getByRole("button", { name: /^(Whisper from |\d+ whispers).*, further (up|down)$/ });
    const boxes = async (...of: Locator[]) => Promise.all(of.map(async (l) => (await l.boundingBox())!));
    await field(page).fill("The door is locked");
    await field(page).press("Enter");
    await editOf(page, "The door is locked").click();
    await editField(page).fill("The door is barred");
    for (let n = 1; n <= 16; n++) await leeOps.send({ t: "log.chat", text: `Out loud ${n}.` });
    await rowOf(page, "Out loud 16.").waitFor({ state: "attached" });
    await pace(page);
    const still = [rowOf(page, "The door is locked"), editField(page), ...["Cancel editing", "Save edit"].map((name) => editForm(page).getByRole("button", { name }))];
    const before = await boxes(...still);
    await leeOps.send({ t: "log.whisper", to: [dana.id], text: "Quartz is for you" });
    await waits.waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(await boxes(...still), before, "something moved as the whisper came");
    assert.equal(await waits.textContent(), "Whisper from Lee");
    assert.equal(await toastOf(page, "Quartz").count(), 0, "told twice");
    const [way, row] = await boxes(waits, rowOf(page, "The door is locked"));
    assert.ok(row!.y + row!.height <= way!.y + 1, `the edited message ends at ${row!.y + row!.height}, under the way at ${way!.y}`);
    assert.ok(way!.height >= 44);
    for (const [who, other] of [["Jake", jake], ["Pat", pat]] as const) {
      assert.equal(holds(other, "Quartz is for you"), false, who);
      assert.equal(await other.page.getByRole("button", { name: /^Whisper from Lee/ }).count(), 0, who);
    }
    await shots.take(page, "chat-9d-whisper-waits-at-edit");
    await waits.click();
    const reply = rowOf(page, "Quartz is for you").getByRole("button", { name: "Reply to Lee", exact: true });
    await waitFor("focus on the whisper's Reply", async () => ((await focused(reply)) ? true : null));
    assert.equal(await ring(reply), "none", "a ring after a press of the mouse");
    await waits.waitFor({ state: "detached" });
    await page.waitForTimeout(300);
    const [whisper, foot] = await boxes(rowOf(page, "Quartz is for you"), editForm(page));
    assert.ok(whisper!.y + whisper!.height <= foot!.y + 1, "the whisper stands under the composer");
    assert.equal(await editField(page).inputValue(), "The door is barred");
    await shots.take(page, "chat-9d-at-the-whisper");
    await editForm(page).getByRole("button", { name: "Cancel editing" }).click();

    // Further up, by the keys, and with a name longer than the panel.
    await leeOps.send({ t: "member.update", memberId: leeId, name: "Leonora Quillfeather of the Seventeen Lanterns, Keeper of Keys" });
    await scrollUp(page);
    await leeOps.send({ t: "log.whisper", to: [dana.id], text: "Second quartz" });
    await waits.waitFor();
    assert.equal(await waits.getAttribute("aria-label"), "Whisper from Leonora Quillfeather of the Seventeen Lanterns, Keeper of Keys, further down");
    const [long, field_] = await boxes(waits, field(page));
    const pane = (await form(page).boundingBox())!;
    assert.ok(long!.x + long!.width <= pane.x + pane.width + 14 && long!.height < 50, `the name runs to ${long!.x + long!.width} of ${pane.x + pane.width}, ${long!.height} high`);
    assert.ok(field_!.y >= long!.y + long!.height);
    await shots.take(page, "chat-9d-long-name");
    await field(page).focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await waitFor("focus on the way there", async () => ((await focused(waits)) ? true : null));
    await page.keyboard.press("Enter");
    const second = rowOf(page, "Second quartz").getByRole("button", { name: /^Reply to Leonora/ });
    await waitFor("focus on the second whisper's Reply", async () => ((await focused(second)) ? true : null));
    assert.notEqual(await ring(second), "none", "no ring after a key");
    await waits.waitFor({ state: "detached" });
    await leeOps.send({ t: "member.update", memberId: leeId, name: "Lee" });
  });

  test("chat-9e. on a phone it waits where the list keeps a line of text over it, and in a lower window comes once there is room, said at once in both", async () => {
    const { page } = pat;
    const waits = sheetOf(page).getByRole("button", { name: /^Whisper from Dana, further (up|down)$/ });
    const said = sheetOf(page).getByRole("status").filter({ hasText: /^Whisper from Dana, further (up|down)\.$/ });
    const body = sheetOf(page).locator("[data-pane-body]").last();
    const send = sheetOf(page).getByRole("button", { name: "Send", exact: true });
    let n = 0;
    const whispered = async (): Promise<string> => {
      const words = `Shell ${++n}.`;
      await ops.send({ t: "log.whisper", to: [pat.id], text: words });
      await rowOf(page, words).waitFor({ state: "attached" });
      await said.waitFor({ state: "attached" });
      await page.waitForTimeout(300);
      return words;
    };
    /** The way there, over a list that keeps a line of text, one press from the whisper and its Reply. */
    const leads = async (words: string, where: string) => {
      await waits.waitFor();
      const [way, pane] = [(await waits.boundingBox())!, (await body.boundingBox())!];
      const zoom = way.height / 44;
      assert.ok((way.y - pane.y) / zoom >= 36, `${where}: the list keeps ${(way.y - pane.y) / zoom} px`);
      assert.deepEqual(alignmentLines(await measureAlignment(waits), where), []);
      await shots.take(page, `chat-9e-${where}`);
      await waits.tap();
      await waitFor(`${where}: focus on Reply`, async () => ((await focused(rowOf(page, words).getByRole("button", { name: "Reply to Dana", exact: true }))) ? true : null));
      await waits.waitFor({ state: "detached" });
      const [row, foot] = [(await rowOf(page, words).boundingBox())!, (await form(page).boundingBox())!];
      assert.ok(row.y >= pane.y - 1 && row.y + row.height <= foot.y + 1, `${where}: the whisper stands at ${JSON.stringify({ row, foot, pane })}`);
      await pace(page);
    };

    await chatButton(page).tap();
    for (const [size, where] of [[UPRIGHT, "upright-100"], [SIDEWAYS, "sideways-100"]] as const) {
      await page.setViewportSize(size);
      await scrollUp(page);
      const before = [await field(page).boundingBox(), await send.boundingBox(), await body.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop)];
      const words = await whispered();
      await waits.waitFor();
      assert.deepEqual([await field(page).boundingBox(), await send.boundingBox(), await body.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop)], before, `${where}: something moved`);
      await leads(words, where);
    }

    // With the keyboard up over an edit there is no room, and the whisper is there once the keyboard has gone.
    await page.setViewportSize(UPRIGHT);
    await field(page).fill("Sand in the lock");
    await field(page).press("Enter");
    await editOf(page, "Sand in the lock").waitFor({ state: "attached" });
    await pace(page);
    await editOf(page, "Sand in the lock").tap();
    await editField(page).fill("Sand in every lock");
    await page.setViewportSize({ width: 390, height: 508 });
    for (let i = 1; i <= 12; i++) await ops.send({ t: "log.chat", text: `Under the keys ${i}.` });
    await rowOf(page, "Under the keys 12.").waitFor({ state: "attached" });
    const under = await whispered();
    assert.equal(await waits.count(), 0, "a line in a window with no room for it");
    const [keys, pane] = [(await editField(page).boundingBox())!, (await body.boundingBox())!];
    assert.ok(keys.y >= pane.y - 1 && keys.y + keys.height <= pane.y + pane.height + 1, "the field is out of view");
    await shots.take(page, "chat-9e-keyboard-no-room");
    await editForm(page).getByRole("button", { name: "Save edit" }).tap();
    await field(page).waitFor({ state: "attached" });
    await page.setViewportSize(UPRIGHT);
    await leads(under, "keyboard-gone");

    // At 130% the notice for a player with no character takes the room from the list, and gives it back as it goes.
    await scale(page, 1.3);
    await reload(pat);
    try {
      await chatButton(page).tap();
      await field(page).waitFor();
      await scrollUp(page);
      const large = await whispered();
      assert.equal(await waits.count(), 0);
      await shots.take(page, "chat-9e-upright-130-under-notice");
      await page.getByRole("button", { name: /^Dismiss/ }).filter({ visible: true }).first().tap();
      await leads(large, "upright-130");
      await sheetOf(page).getByRole("button", { name: `Close ${CHAT}` }).tap();
    } finally {
      await scale(page, 1);
      await reload(pat);
    }
  });

  test("chat-9f. a whisper that went by behind another browser tab or a dialog waits once Chat can be seen, one still in view does not, and one longer than the list leads to its beginning", async () => {
    const { page } = dana;
    const waits = page.getByRole("button", { name: /^(Whisper from |\d+ whispers).*, further (up|down)$/ });
    // The tests' browser calls every page visible, so the page is told what a tab in front of it tells.
    const tab = (state: "hidden" | "visible") =>
      page.evaluate((now) => {
        const d = (globalThis as unknown as { document: { dispatchEvent(e: Event): void } }).document;
        Object.defineProperty(d, "visibilityState", { configurable: true, get: () => now });
        d.dispatchEvent(new Event("visibilitychange"));
      }, state);
    const covers = [
      { name: "tab", on: () => tab("hidden"), off: () => tab("visible") },
      {
        name: "dialog",
        on: async () => {
          // In the field it would be a word's end.
          await page.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur(): void } } }).document.activeElement.blur());
          await page.keyboard.press("?");
          await page.locator("dialog[open]").waitFor();
        },
        off: async () => {
          await page.keyboard.press("Escape");
          await page.locator("dialog[open]").waitFor({ state: "detached" });
        },
      },
    ];
    for (const cover of covers) {
      await leeOps.send({ t: "log.chat", text: `Before the ${cover.name}.` });
      await rowOf(page, `Before the ${cover.name}.`).waitFor();
      await cover.on();
      await leeOps.send({ t: "log.whisper", to: [dana.id], text: `Opal behind the ${cover.name}` });
      for (let n = 1; n <= 16; n++) await leeOps.send({ t: "log.chat", text: `Over the ${cover.name} ${n}.` });
      await rowOf(page, `Over the ${cover.name} 16.`).waitFor({ state: "attached" });
      await page.waitForTimeout(300);
      assert.equal(await page.locator("[data-waiting]").count(), 0, `${cover.name}: the way came with nobody to see it`);
      await cover.off();
      await waits.waitFor();
      assert.equal(await waits.getAttribute("aria-label"), "Whisper from Lee, further up");
      await shots.take(page, `chat-9f-after-${cover.name}`);
      await waits.click();
      await waits.waitFor({ state: "detached" });
      await field(page).fill(`Back from the ${cover.name}`);
      await field(page).press("Enter");
      await rowOf(page, `Back from the ${cover.name}`).waitFor();

      await cover.on();
      await leeOps.send({ t: "log.whisper", to: [dana.id], text: `Still in view, ${cover.name}` });
      await rowOf(page, `Still in view, ${cover.name}`).waitFor({ state: "attached" });
      await cover.off();
      await page.waitForTimeout(300);
      for (let n = 1; n <= 16; n++) await leeOps.send({ t: "log.chat", text: `After the ${cover.name} ${n}.` });
      await rowOf(page, `After the ${cover.name} 16.`).waitFor();
      await page.waitForTimeout(300);
      assert.equal(await page.locator("[data-waiting]").count(), 0, `${cover.name}: seen, and told of again`);
    }

    // As long as a message gets, in the smallest window with the side panel that has room for the way.
    await page.setViewportSize({ width: 1100, height: 480 });
    await pace(page);
    await leeOps.send({ t: "log.whisper", to: [dana.id], text: `Long opal. ${"The vault under the mill opens at dusk. ".repeat(40)}`.slice(0, 1000) });
    await waits.waitFor();
    assert.equal(await waits.getAttribute("aria-label"), "Whisper from Lee, further up");
    await shots.take(page, "chat-9f-long-whisper-waits");
    await waits.click();
    await waits.waitFor({ state: "detached" });
    await page.waitForTimeout(300);
    const reply = rowOf(page, "Long opal.").getByRole("button", { name: "Reply to Lee", exact: true });
    assert.equal(await focused(reply), true);
    const [row, foot] = [(await rowOf(page, "Long opal.").boundingBox())!, (await form(page).boundingBox())!];
    const top = await rowOf(page, "Long opal.").evaluate((li) => {
      type El = { parentElement: El | null; getBoundingClientRect(): { top: number }; scrollHeight: number; clientHeight: number };
      let el = (li as unknown as El).parentElement;
      while (el && el.scrollHeight <= el.clientHeight + 1) el = el.parentElement;
      return el ? el.getBoundingClientRect().top : 0;
    });
    assert.ok(row.y >= top - 1 && row.y < foot.y, `it begins at ${row.y}, the list at ${top}`);
    await shots.take(page, "chat-9f-long-whisper-begins");
    await page.setViewportSize(DESK);
  });

  test("chat-10. no page logged an error", () => {
    for (const c of consoles) assert.deepEqual(c.errors, [], c.label);
  });
});
