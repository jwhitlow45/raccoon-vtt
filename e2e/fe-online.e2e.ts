import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { ConsoleWatch, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";

/**
 * Who is online, on the join page's "Who are you?" (fresh-eyes FE-57), on
 * the real server serving the production build. Dana the DM at a desk, Kim
 * on a phone in the room, Lee who joined and left, and newcomers with the
 * password.
 * - fo-1: a wrong password tells nothing about the room's players, on the page or in the answer.
 * - fo-2: with the right one Kim reads Online and Lee Offline, to the eye and to a screen reader, and upright, sideways and at 130% the buttons and tags stay whole.
 * - fo-3: Kim closes her page, and the next password answer says Offline.
 * - fo-4: five minutes on, and on a page that slept past them, whether or not an event says it woke, the tags are gone, nothing moved, and a pick past the ticket goes back to the password.
 * - fo-5: an answer with no word on who is online shows no tag.
 * - fo-6: a newcomer continues as Kim while she plays, at once, and both devices are Kim.
 * - fo-7: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus eighty-seven, one file
 * after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 87;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-online-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
/** A new device's room page asks GET /me first and is answered 403: that is how it picks the join page, and Chrome logs it. */
const ME_403 = /status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/;
/** A refused join step, where a test asks for one. */
const JOIN_403 = /status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/join(\/complete)?\)$/;
/** A name long enough to wrap beside its tag on every phone. */
const LONG = "Leopoldina of the Very Long and Windswept Northern Marches";

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let kimContext: BrowserContext;
let kim: Page;
let kimSocket = new SocketWatch("kim");
const watches: ConsoleWatch[] = [];

const run = { roomId: "", roomName: `E2E fe online ${new Date().toISOString().slice(0, 19)}`, password: "owlbear-druid-wand", kimId: "" };

const roomUrl = () => `${server.origin}/r/${run.roomId}`;
const headers = () => ({ Origin: server.origin, "content-type": "application/json" });

/** A new device's page, on the room's join page, with its console watched. */
async function newcomer(label: string, before?: (page: Page) => Promise<void>, options: Parameters<Browser["newContext"]>[0] = PHONE): Promise<{ context: BrowserContext; page: Page; watch: ConsoleWatch }> {
  const context = await browser.newContext(options);
  context.setDefaultTimeout(10_000);
  const page = await context.newPage();
  const watch = new ConsoleWatch(label);
  watch.allow = [ME_403];
  watch.attach(page);
  watches.push(watch);
  await before?.(page);
  await page.goto(roomUrl());
  await page.getByRole("heading", { name: "Join the game" }).waitFor();
  return { context, page, watch };
}

/** Sends the password as the page does, and gives the answer it got. */
async function next(page: Page, password = run.password): Promise<{ status: number; text: string }> {
  await page.getByLabel("Player password").fill(password);
  const answered = page.waitForResponse((r) => r.url().endsWith(`/api/rooms/${run.roomId}/join`));
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const res = await answered;
  return { status: res.status(), text: await res.text() };
}

/** The button to continue as `name`, by its whole name: with `tag` after it, or with no tag to hear. */
const pick = (page: Page, name: string, tag?: "Online" | "Offline"): Locator => page.getByRole("button", { name: `Continue as ${name}${tag ? `, ${tag}` : ""}`, exact: true });

/** A player's device joins over the API, as the page would. */
async function joinByApi(context: BrowserContext, name: string, color: string): Promise<string> {
  const step1 = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers: headers(), data: { password: run.password } });
  assert.ok(step1.ok(), `joining answered ${step1.status()}`);
  const { ticket } = (await step1.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers: headers(), data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

/** Kim's phone in the room, on a page of its own. */
async function openKim(): Promise<void> {
  kim = await kimContext.newPage();
  const watch = new ConsoleWatch("kim");
  watch.attach(kim);
  watches.push(watch);
  kimSocket = new SocketWatch("kim");
  await kimSocket.attach(kimContext, kim);
  await kim.goto(roomUrl());
  await kim.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("Kim's snapshot", () => kimSocket.you);
}

/** The window sizes the list is measured at, each at the interface sizes beside it. */
const SIZES: { width: number; height: number; scales: number[] }[] = [
  { width: 1440, height: 900, scales: [1, 1.3] },
  { width: 1280, height: 800, scales: [1, 1.3] },
  { width: 390, height: 844, scales: [1, 1.3] },
  { width: 320, height: 568, scales: [1, 1.3] },
  { width: 844, height: 390, scales: [1, 1.3] },
  { width: 667, height: 375, scales: [1, 1.3] },
  { width: 480, height: 320, scales: [1.3] },
];

// The e2e files compile without the DOM library, so the page's globals are typed by hand.
type Win = {
  dispatchEvent(e: unknown): void;
  StorageEvent: new (type: string, init: { key: string; newValue: string }) => unknown;
  innerWidth: number;
  document: { documentElement: { scrollWidth: number; style: { colorScheme: string } } };
};

/** Picks an Interface size with the join page's own size button, which reads the size the page draws at. */
async function drawAt(page: Page, scale: number): Promise<void> {
  const size = `${Math.round(scale * 100)}%`;
  const button = page.locator("header").getByRole("button", { name: /^Interface size \d+%$/ });
  if ((await button.innerText()) === `Interface size ${size}`) return;
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Interface size", exact: true });
  await dialog.getByRole("radio", { name: size, exact: true }).check({ force: true });
  await dialog.getByRole("button", { name: "Done" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.locator("header").getByRole("button", { name: `Interface size ${size}`, exact: true }).waitFor();
}

async function theme(page: Page, choice: "dark" | "light"): Promise<void> {
  await page.evaluate((value) => {
    const win = globalThis as unknown as Win;
    localStorage.setItem("rvtt.theme", value);
    win.dispatchEvent(new win.StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
  }, choice);
  await waitFor(`the ${choice} theme`, () => page.evaluate((value) => ((globalThis as unknown as Win).document.documentElement.style.colorScheme === value ? true : null), choice), 5_000);
}

/** How many lines the first `length` letters of an element's words stand on. */
function linesOf(words: Locator, length: number): Promise<number> {
  return words.evaluate((el, letters) => {
    type Doc = { createRange(): { setStart(n: unknown, at: number): void; setEnd(n: unknown, at: number): void; getClientRects(): { length: number } } };
    const node = el as unknown as { firstChild: unknown; ownerDocument: Doc };
    const range = node.ownerDocument.createRange();
    range.setStart(node.firstChild, 0);
    range.setEnd(node.firstChild, letters);
    return range.getClientRects().length;
  }, length);
}

type Box = { x: number; y: number; width: number; height: number };
const boxesOf = async (page: Page): Promise<Box[]> => Promise.all((await page.getByRole("button", { name: /^Continue as/ }).all()).map(async (b) => (await b.boundingBox())!));

describe("fe-online: who is online, on the join page", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext(DESK);
    kimContext = await browser.newContext(PHONE);
    kimContext.setDefaultTimeout(10_000);
    const made = await dmContext.request.post(`${server.origin}/api/rooms`, { headers: headers(), data: { name: run.roomName, playerPassword: run.password, dmName: "Dana the DM" } });
    assert.equal(made.status(), 201, await made.text());
    run.roomId = ((await made.json()) as { roomId: string }).roomId;
    run.kimId = await joinByApi(kimContext, "Kim", "#30a46c");
    const lee = await browser.newContext(PHONE);
    await joinByApi(lee, "Lee", "#8e4ec6");
    await lee.close();
    await openKim();
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") for (const w of watches) console.error(`[${w.label}]`, w.errors, w.warnings);
    if (run.roomId && dmContext) {
      try {
        const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: headers(), data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("fo-1. a wrong password tells nothing about the room's players, on the page or in the answer", async () => {
    const { context, page, watch } = await newcomer("fo-1");
    watch.allow = [ME_403, JOIN_403];
    const answer = await next(page, "wrong-password");
    assert.deepEqual([answer.status, answer.text], [403, '{"error":"bad_password"}']);
    await page.getByRole("button", { name: "Next", exact: true }).waitFor();
    const words = await page.locator("body").innerText();
    for (const secret of ["Kim", "Lee", "Online", "Offline", "Continue as"]) assert.ok(!words.includes(secret), `the page says ${secret}`);
    await context.close();
  });

  test("fo-2. with the right password Kim reads Online and Lee Offline, and every size keeps the buttons and tags whole", async () => {
    const { context, page } = await newcomer("fo-2");
    const answer = await next(page);
    assert.equal(answer.status, 200);
    await pick(page, "Kim", "Online").waitFor();
    await pick(page, "Lee", "Offline").waitFor();
    // The list keeps its order, whoever is online.
    assert.deepEqual(await page.getByRole("button", { name: /^Continue as/ }).allInnerTexts().then((all) => all.map((t) => t.split(/\s*\n\s*/).join(" "))), ["Continue as Kim Online", "Continue as Lee Offline"]);
    await shots.take(page, "fo-2-online-tags");

    const wide = await browser.newContext(PHONE);
    const longId = await joinByApi(wide, LONG, "#3e8ef7");
    await wide.close();
    await page.reload();
    await page.getByRole("heading", { name: "Join the game" }).waitFor();
    assert.equal((await next(page)).status, 200);
    await pick(page, LONG, "Offline").waitFor();
    const card = page.getByRole("heading", { name: "Who are you?" }).locator("xpath=ancestor::section[1]");
    const problems: string[] = [];
    for (const { width, height, scales } of SIZES) {
      await page.setViewportSize({ width, height });
      for (const scale of scales) {
        await drawAt(page, scale);
        const at = `${width} x ${height} at ${scale * 100}%`;
        problems.push(...alignmentLines(await measureAlignment(card), `Who are you? at ${at}`));
        if (await page.evaluate(() => (globalThis as unknown as Win).document.documentElement.scrollWidth > (globalThis as unknown as Win).innerWidth)) problems.push(`the page scrolls sideways at ${at}`);
        for (const [name, tag] of [["Kim", "Online"], ["Lee", "Offline"], [LONG, "Offline"]] as const) {
          const button = pick(page, name, tag);
          const [outer, words, pill] = [await button.boundingBox(), await button.getByText(`Continue as ${name}`, { exact: true }).boundingBox(), await button.getByText(tag, { exact: true }).boundingBox()];
          assert.ok(outer && words && pill, `${name} at ${at}`);
          // Half a pixel for the rounding a scaled box takes.
          if (outer.height < 44 * scale - 0.5) problems.push(`${name} is ${outer.height} px tall at ${at}`);
          if (outer.x < 0 || outer.x + outer.width > width) problems.push(`${name} runs off the page at ${at}`);
          // Beside the name, or under it where a line has no room for both.
          if (words.x + words.width > pill.x && words.y + words.height > pill.y) problems.push(`${name} runs into its tag at ${at}`);
          if ((await linesOf(button.getByText(`Continue as ${name}`, { exact: true }), "Continue".length)) > 1) problems.push(`the word Continue breaks before ${name} at ${at}`);
          if (words.y < outer.y || words.y + words.height > outer.y + outer.height) problems.push(`the words of ${name} leave their button at ${at}`);
          if (pill.x + pill.width > outer.x + outer.width || pill.y < outer.y || pill.y + pill.height > outer.y + outer.height) problems.push(`the tag of ${name} leaves its button at ${at}`);
        }
        if ((width === 320 && scale === 1.3) || (width === 1280 && scale === 1)) {
          for (const choice of ["light", "dark"] as const) {
            await theme(page, choice);
            await shots.take(page, `fo-2-long-name-${width}-${scale * 100}-${choice}`);
          }
        }
      }
    }
    assert.deepEqual(problems, []);
    await context.close();
    // Gone again, so the later steps read two players.
    const removed = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}/members/${longId}`, { headers: { Origin: server.origin } });
    assert.equal(removed.status(), 204);
  });

  test("fo-3. Kim closes her page, and the next password answer says Offline", async () => {
    const { context, page } = await newcomer("fo-3");
    await next(page);
    await pick(page, "Kim", "Online").waitFor();
    await kim.close();
    // The room hears of a closed page a moment later. Nothing on this page changes until the password goes again.
    await page.waitForTimeout(1_000);
    assert.equal(await pick(page, "Kim", "Online").count(), 1, "a tag changed by itself");
    await page.reload();
    await page.getByRole("heading", { name: "Join the game" }).waitFor();
    await next(page);
    await pick(page, "Kim", "Offline").waitFor();
    await context.close();
    await openKim();
  });

  test("fo-4. five minutes on, and on a page that slept past them, the tags are gone, nothing moved, and a pick past the ticket goes back to the password", async () => {
    for (const how of ["open", "asleep", "in view"] as const) {
      const { context, page, watch } = await newcomer(`fo-4 ${how}`, async (p) => {
        // The page's own clock, so its five minutes pass when the test says.
        await p.clock.install();
      });
      const sent: string[] = [];
      page.on("request", (r) => sent.push(`${r.method()} ${new URL(r.url()).pathname}`));
      await next(page);
      await pick(page, "Kim", "Online").waitFor();
      const before = await boxesOf(page);
      sent.length = 0;
      if (how === "open") {
        await page.clock.fastForward(4 * 60_000);
        assert.equal(await pick(page, "Kim", "Online").count(), 1, "the tags went early");
        await page.clock.fastForward(61_000);
      } else {
        // The clock moves on with no timer run, then the page comes back into view.
        await page.clock.setSystemTime(Date.now() + 60 * 60_000);
        assert.equal(await pick(page, "Kim", "Online").count(), 1, "the tags went before the page came back");
        // A laptop that slept with the page in view may wake with no event, and the page's next look at the clock is its own.
        if (how === "in view") await page.clock.fastForward(16_000);
        else await page.evaluate(() => {
          const page = (globalThis as unknown as { document: { dispatchEvent(e: unknown): boolean } }).document;
          page.dispatchEvent(new Event("visibilitychange"));
        });
      }
      await pick(page, "Kim").waitFor();
      await pick(page, "Lee").waitFor();
      assert.equal(await page.getByText("Online", { exact: true }).isVisible(), false, "a tag still shows");
      assert.deepEqual(await boxesOf(page), before, "a button moved as the tags went");
      assert.deepEqual(sent, [], "the page asked the server for something");
      await shots.take(page, `fo-4-tags-gone-${how.replace(" ", "-")}`);

      if (how === "open") {
        // The server's own clock has not moved, so its answer to a ticket that ran out stands in here.
        watch.allow = [ME_403, JOIN_403];
        await page.route(`**/api/rooms/${run.roomId}/join/complete`, (route) => route.fulfill({ status: 403, contentType: "application/json", body: '{"error":"bad_ticket"}' }));
        await pick(page, "Kim").click();
        await page.getByText("That took a while, so press Next again.", { exact: true }).waitFor();
        assert.equal((await next(page)).status, 200);
        await pick(page, "Kim", "Online").waitFor();
      }
      await context.close();
    }
  });

  test("fo-5. an answer with no word on who is online shows no tag", async () => {
    const { context, page } = await newcomer("fo-5", async (p) => {
      await p.route(`**/api/rooms/${run.roomId}/join`, async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as { players: Record<string, unknown>[] };
        await route.fulfill({ response: res, json: { ...body, players: body.players.map(({ online: _online, ...rest }) => rest) } });
      });
    });
    await next(page);
    await pick(page, "Kim").waitFor();
    await pick(page, "Lee").waitFor();
    assert.equal(await page.getByText(/^(Online|Offline)$/).count(), 0);
    await context.close();
  });

  test("fo-6. a newcomer continues as Kim while she plays, at once, and both devices are Kim", async () => {
    const { context, page } = await newcomer("fo-6");
    const socket = new SocketWatch("fo-6");
    await socket.attach(context, page);
    await next(page);
    await pick(page, "Kim", "Online").click();
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    await waitFor("the newcomer's snapshot", () => socket.you);
    assert.deepEqual([socket.you?.memberId, socket.you?.role], [run.kimId, "player"]);
    assert.equal(kimSocket.closes, 0, "Kim's own phone was put out");
    assert.equal(kimSocket.you?.memberId, run.kimId);
    await kim.getByRole("status", { name: "Connected" }).first().waitFor();
    await shots.take(page, "fo-6-in-as-kim");
    await context.close();
  });

  test("fo-7. no page logged an error", () => {
    assert.deepEqual(watches.flatMap((w) => [...w.errors, ...w.warnings].map((line) => `[${w.label}] ${line}`)), []);
  });
});
