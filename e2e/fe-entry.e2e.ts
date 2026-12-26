import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type Route } from "playwright-core";
import { ConsoleWatch, Shots, sleep, startServer, waitFor, type Server } from "./harness.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * The pages outside a room at the interface size a person chose, and
 * Home's choices (fresh-eyes FE-37 and FE-49), on the real server serving
 * the production build.
 * - fe20-1 to fe20-9: Home, the size dialog, a new room's DM link step, Join, a pasted DM link, the table display's setup and the pages a room shows as it opens, fails or ends.
 * - fe20-17 to fe20-19: Back from the claim page, links that cannot be read, and Home, the dialog and Join in both themes.
 * - fe20-22: Back from the claim page onto the same room's join page.
 * - fe20-10 to fe20-16, fe20-20, fe20-21 and fe20-23: the human check in each form that asks for it, on a second server that has Cloudflare's test keys.
 *
 * No page here reaches Cloudflare. The check's script is answered by a
 * stand-in that draws a box of the size asked for, with the flexible
 * widget's 300 px floor, and passes when it is clicked. The forms' answers
 * are the test's own too, so the server never asks Cloudflare about a token.
 *
 * A real DM link never reaches an assertion's words or a screenshot: the
 * steps that read one are given a made up link.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus ninety-five, one server
 * after the other.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 95;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-entry-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

type Size = { width: number; height: number };
const DESK: Size = { width: 1440, height: 900 };
const PHONE: Size = { width: 390, height: 844 };
const SMALL: Size = { width: 320, height: 568 };
const SMALL_SIDEWAYS: Size = { width: 568, height: 320 };
/** The narrowest phone that shows 150%, where a page's column is narrower than on the small phone at 130%. */
const NARROW: Size = { width: 375, height: 667 };
const LAPTOP: Size = { width: 1280, height: 800 };
const at = (size: Size, percent: number) => `${size.width}x${size.height} at ${percent}%`;

/** A room no server holds, for the pages whose answers are the test's own. */
const MADE_UP_ROOM = { id: "K7QH2MXA", shown: "K7QH-2MXA" };
/** The shape of a DM key, and none a server ever made. */
const MADE_UP_KEY = "made-up-key-for-a-test-".padEnd(43, "0");

let server: Server;
let browser: Browser;

type Visit = { page: Page; context: BrowserContext; watch: ConsoleWatch };
type State = Awaited<ReturnType<BrowserContext["storageState"]>>;

/**
 * A page of its own for `steps`, on a device that has chosen `percent`, or
 * nothing yet. The choice is stored once, so one made in the test stays
 * when a page loads again.
 */
async function visit(size: Size, percent: number | null, steps: (v: Visit) => Promise<void>, state?: State): Promise<void> {
  const touch = size.width < 600;
  const context = await browser.newContext({ viewport: size, isMobile: touch, hasTouch: touch, ...(state ? { storageState: state } : {}) });
  try {
    if (percent !== null) {
      await context.addInitScript((scale) => {
        try {
          if (localStorage.getItem("rvtt.uiScale") === null) localStorage.setItem("rvtt.uiScale", scale);
        } catch {
          // The blank page before the first one has no storage.
        }
      }, String(percent / 100));
    }
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const watch = new ConsoleWatch(at(size, percent ?? 100));
    // A device with no way into a room asks who it is there, and Chrome logs the refusal.
    watch.allow = [/status of 40[134] .*\/api\/(rooms|admin)\b/];
    watch.attach(page);
    await steps({ page, context, watch });
    assert.deepEqual({ errors: watch.errors, warnings: watch.warnings }, { errors: [], warnings: [] }, `the console of ${watch.label}`);
  } finally {
    await context.close();
  }
}

/** The size a part draws at. Chrome keeps it in single precision, so 1.3 reads 1.29999995. */
const zoomOf = async (part: Locator) => Number((await part.evaluate((el) => (el as unknown as { currentCSSZoom?: number }).currentCSSZoom ?? 1)).toFixed(4));
/** A page's column, which draws at the interface size. The `main` around it does not. */
const column = (page: Page) => page.locator("main > div").first();
/** How far the page runs past the window's side. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const root = (globalThis as unknown as { document: { documentElement: { scrollWidth: number; clientWidth: number } } }).document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
const sizeButton = (page: Page, percent: number) => page.locator("header").getByRole("button", { name: `Interface size ${percent}%`, exact: true });
const cardOf = (page: Page, title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

async function boxOf(part: Locator, what: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await part.boundingBox();
  assert.ok(box, `${what} is not drawn`);
  return box;
}

/** The page draws at `percent`, says so on its size button, and never scrolls sideways. */
async function drawnAt(page: Page, percent: number, what: string): Promise<void> {
  await sizeButton(page, percent).waitFor();
  assert.equal(await zoomOf(column(page)), percent / 100, `${what}: the column's zoom`);
  assert.equal(await overflow(page), 0, `${what}: the page scrolls sideways`);
}

const sizeDialog = (page: Page) => page.getByRole("dialog", { name: "Interface size", exact: true });

async function pickSize(page: Page, from: number, to: number): Promise<void> {
  await sizeButton(page, from).click();
  await sizeDialog(page).getByRole("radio", { name: `${to}%`, exact: true }).check({ force: true });
  await sizeDialog(page).getByRole("button", { name: "Done" }).click();
  await sizeDialog(page).waitFor({ state: "detached" });
}

/** What has focus, by its value or its words. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = (globalThis as unknown as { document: { activeElement: { value?: string; textContent: string | null; tagName: string } | null } }).document.activeElement;
    return el ? `${el.tagName.toLowerCase()} ${el.value || el.textContent || ""}`.trim() : "nothing";
  });

const waitsFocus = (page: Page, what: string, words: string) => waitFor(`focus on ${what}`, async () => ((await focused(page)) === words ? true : null));

describe("raccoon-vtt fe-entry e2e: the pages outside a room", { timeout: 480_000 }, () => {
  const run = { roomId: "", name: `E2E fe entry ${new Date().toISOString().slice(0, 19)}`, dm: undefined as State | undefined };

  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error(server?.output().split("\n").slice(-40).join("\n"));
    if (run.roomId && run.dm) {
      const context = await browser.newContext({ storageState: run.dm });
      const res = await context.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.name } });
      if (!res.ok() && res.status() !== 401 && res.status() !== 404) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      await context.close();
    }
    await browser?.close();
    await server?.stop();
  });

  test("fe20-1. Home draws at the size a room would show, on a phone, a small phone and a computer", async () => {
    for (const [size, shown] of [[PHONE, 150], [SMALL, 130], [DESK, 200]] as const) {
      await visit(size, 200, async ({ page }) => {
        await page.goto(`${server.origin}/`);
        await page.getByLabel("Room name").waitFor();
        await drawnAt(page, shown, at(size, 200));
        if (size === DESK) assert.equal(Math.round((await boxOf(column(page), "the column")).width), 960, "the column on a computer at 200%");
        await cardOf(page, "Table display (TV)").getByRole("button", { name: "Set up this screen" }).waitFor();
        await shots.take(page, `fe20-home-${size.width}-200`);
      });
    }
    await visit(DESK, null, async ({ page }) => {
      await page.goto(`${server.origin}/`);
      await page.getByLabel("Room name").waitFor();
      await drawnAt(page, 100, at(DESK, 100));
      const tv = await boxOf(cardOf(page, "Table display (TV)"), "the TV's card");
      assert.ok(tv.y + tv.height <= DESK.height, `the TV's card ends at ${Math.round(tv.y + tv.height)} px, under the window's foot`);
    });
  });

  test("fe20-2. The size dialog takes effect at once and keeps focus, and each way out returns it to the button", async () => {
    await visit(DESK, 200, async ({ page }) => {
      await page.goto(`${server.origin}/`);
      await sizeButton(page, 200).click();
      const dialog = sizeDialog(page);
      await dialog.getByRole("radio", { name: "100%", exact: true }).check({ force: true });
      await waitFor("the page at 100% under the open dialog", async () => ((await zoomOf(column(page))) === 1 ? true : null));
      await dialog.waitFor();
      assert.equal(await focused(page), "input 1", "focus after a pick");
      assert.equal(((await dialog.getByRole("status").textContent()) ?? "").trim(), "", "a line about a size the screen shows whole");
      await dialog.getByRole("button", { name: "Done" }).click();
      await dialog.waitFor({ state: "detached" });
      await waitsFocus(page, "the size button after Done", "button Interface size 100%");
      for (const [way, leave] of [
        ["Escape", () => page.keyboard.press("Escape")],
        ["Close", () => dialog.getByRole("button", { name: /^Close/ }).click()],
      ] as const) {
        await sizeButton(page, 100).click();
        await dialog.waitFor();
        await leave();
        await dialog.waitFor({ state: "detached" });
        await waitsFocus(page, `the size button after ${way}`, "button Interface size 100%");
      }
    });
    await visit(PHONE, 200, async ({ page }) => {
      await page.goto(`${server.origin}/`);
      await sizeButton(page, 150).click();
      const dialog = sizeDialog(page);
      assert.ok(await dialog.getByRole("radio", { name: "200%", exact: true }).isChecked(), "the size chosen is not the one checked");
      await dialog.getByText("This screen is too small for 200%, so it shows 150%.", { exact: true }).waitFor();
      await shots.take(page, "fe20-size-dialog-390-200");
    });
  });

  test("fe20-3. A size chosen on Home holds on the DM link step and in the room", async () => {
    await visit(PHONE, null, async ({ page, context }) => {
      await page.goto(`${server.origin}/`);
      await pickSize(page, 100, 150);
      await page.getByLabel("Room name").fill(run.name);
      await page.getByLabel("Your name").fill("Dana the DM");
      await page.getByRole("button", { name: "Create room" }).click();
      await page.getByRole("heading", { name: "Save your DM link" }).waitFor();
      await drawnAt(page, 150, "the DM link step");
      await page.getByLabel("I saved my DM link").check();
      await page.getByRole("button", { name: "Continue to the room" }).click();
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      assert.equal(await zoomOf(page.getByRole("navigation", { name: "Tools" })), 1.5, "the room's own size");
      run.roomId = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})$/.exec(new URL(page.url()).pathname)?.[1]?.replace("-", "") ?? "";
      assert.ok(run.roomId, "the room's page names no room");
      run.dm = await context.storageState();
    });
  });

  test("fe20-4. The DM link step says this browser stays signed in, and how a lost link is replaced, and its cards keep to the column on small phones", async () => {
    for (const [size, percent] of [[PHONE, 150], [NARROW, 150], [SMALL, 130]] as const) {
      await visit(size, percent, async ({ page }) => {
        await page.route("**/api/rooms", (route) => route.fulfill({ json: { roomId: MADE_UP_ROOM.id, dmLink: `/r/${MADE_UP_ROOM.shown}#dm=${MADE_UP_KEY}` } }));
        await page.goto(`${server.origin}/`);
        await page.getByLabel("Room name").fill("A made up room");
        await page.getByLabel("Your name").fill("Dana the DM");
        await page.getByRole("button", { name: "Create room" }).click();
        await page.getByRole("heading", { name: "Save your DM link" }).waitFor();
        await page.getByText(/^This device is signed in as the DM and stays signed in on this browser\./).waitFor();
        // In the DM link's own card, the one the link is in.
        const own = page.locator("section").filter({ has: page.locator("code") }).first();
        await own
          .getByText("Lost it later? A device still signed in as DM can add another DM device, or make a new DM link, in Menu, then Members. If no DM device is left, whoever runs this server can make a new link.", { exact: true })
          .waitFor();
        await own.getByText("QR code for another DM device", { exact: true }).click();
        const what = `the DM link step, ${at(size, percent)}`;
        await drawnAt(page, percent, what);
        const { x, width } = await boxOf(column(page), `${what}: the column`);
        const cards = await page.locator("section").all();
        assert.ok(cards.length >= 2, `${what}: ${cards.length} cards`);
        for (const card of cards) {
          const box = await boxOf(card, `${what}: a card`);
          assert.ok(Math.abs(box.x - x) <= 1 && Math.abs(box.x + box.width - (x + width)) <= 1, `${what}: a card runs from ${box.x} to ${box.x + box.width}, its column from ${x} to ${x + width}`);
          const code = await boxOf(card.getByRole("img", { name: /^QR code of the/ }), `${what}: a card's QR code`);
          assert.ok(code.x >= box.x && code.x + code.width <= box.x + box.width, `${what}: a QR code runs past its card`);
          assert.ok(Math.abs(code.width - code.height) <= 1, `${what}: a QR code is ${code.width} by ${code.height}`);
        }
        await shots.take(page, `fe20-dm-link-step-${size.width}-${percent}`);
      });
    }
  });

  test("fe20-5. Join draws at the chosen size with the size button, and the table display's setup does not", async () => {
    await visit(PHONE, 130, async ({ page }) => {
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByLabel("Player password").waitFor();
      await drawnAt(page, 130, "Join");
      await shots.take(page, "fe20-join-390-130");
    });
    await visit(DESK, 200, async ({ page }) => {
      await page.goto(`${server.origin}/display`);
      await page.getByLabel("Code from the DM's screen").waitFor();
      assert.equal(await zoomOf(column(page)), 1, "the display's setup takes the device's interface size");
      assert.equal(await page.getByRole("button", { name: /^Interface size/ }).count(), 0, "the display's setup offers an interface size it does not take");
    });
  });

  test("fe20-6. New stands under the player password on a phone at 150% and beside it on a computer", async () => {
    for (const [size, percent, under] of [[PHONE, 150, true], [DESK, 200, false]] as const) {
      await visit(size, percent, async ({ page }) => {
        await page.goto(`${server.origin}/`);
        await page.getByRole("button", { name: "Import from a backup" }).click();
        for (const title of ["Create a room", "Import a room"]) {
          const card = cardOf(page, title);
          const input = card.getByLabel("Player password");
          const what = `${title}, ${at(size, percent)}`;
          const field = await boxOf(input, `${what}: the field`);
          const row = await boxOf(input.locator(".."), `${what}: the field's row`);
          const fresh = await boxOf(card.getByRole("button", { name: "New, suggest another password" }), `${what}: New`);
          if (under) {
            assert.ok(fresh.y >= field.y + field.height, `${what}: New is not under the field`);
            assert.ok(Math.abs(field.width - row.width) <= 1, `${what}: the field is ${Math.round(field.width)} px of its row's ${Math.round(row.width)}`);
          } else assert.ok(Math.abs(fresh.y - field.y) <= 1 && fresh.x >= field.x + field.width, `${what}: New is not beside the field`);
        }
        assert.equal(await overflow(page), 0, `${at(size, percent)}: the page scrolls sideways`);
      });
    }
  });

  test("fe20-7. A DM link pasted into Join a room opens the claim page for that link", async () => {
    await visit(PHONE, 150, async ({ page }) => {
      const asked: { path: string; right: boolean }[] = [];
      await page.route(`**/api/rooms/${MADE_UP_ROOM.id}/**`, async (route) => {
        const req = route.request();
        const posted = req.method() === "POST" ? (req.postDataJSON() as { key?: string } | null) : null;
        if (posted) asked.push({ path: new URL(req.url()).pathname, right: posted.key === MADE_UP_KEY });
        await route.fulfill({ status: 403, json: posted ? { error: "choose_member", dmMembers: [] } : { error: "not_a_member" } });
      });
      await page.goto(`${server.origin}/`);
      const join = cardOf(page, "Join a room");
      await join.getByLabel("Player link or room ID").fill(`https://vtt.example.com/r/${MADE_UP_ROOM.shown}#dm=${MADE_UP_KEY}`);
      await join.getByRole("button", { name: "Join", exact: true }).click();
      await page.getByRole("heading", { name: "DM link", exact: true }).waitFor();
      await waitFor("the claim", () => (asked.length > 0 ? true : null));
      assert.deepEqual(asked, [{ path: `/api/rooms/${MADE_UP_ROOM.id}/dm`, right: true }], "what the pasted link asked of the server");
      await drawnAt(page, 150, "the claim page");
    });
  });

  test("fe20-8. The room's opening page draws at the chosen size, and so does the page that says it did not open", async () => {
    await visit(
      PHONE,
      null,
      async ({ page }) => {
        let open: () => void = () => {};
        const held = new Promise<void>((resolve) => (open = resolve));
        await page.route(/\/assets\/LiveRoom-[^/]*\.js$/, async (route) => {
          await held;
          await route.continue();
        });
        await page.goto(`${server.origin}/r/${run.roomId}`);
        const loading = page.getByText("Opening the room…", { exact: true });
        await loading.waitFor();
        assert.equal(await zoomOf(loading), 1.5, "the words while the room's code loads");
        open();
        await page.getByRole("status", { name: "Connected" }).first().waitFor();
      },
      run.dm,
    );
    await visit(
      PHONE,
      null,
      async ({ page, watch }) => {
        // Chrome logs the load the test refuses, and the page the import that failed with it.
        watch.allow.push(/ERR_FAILED/, /dynamically imported module/);
        // The page then asks for the file's headers, to tell a dropped load from being offline or an update.
        await page.route(/\/assets\/LiveRoom-[^/]*\.js$/, (route) => (route.request().method() === "HEAD" ? route.continue() : route.abort()));
        await page.goto(`${server.origin}/r/${run.roomId}`);
        await page.getByText("The room didn't open. Reload to try again.", { exact: true }).waitFor();
        await page.getByRole("heading", { name: "RaccoonVTT", exact: true }).waitFor();
        await drawnAt(page, 150, "the page of a room that did not open");
      },
      run.dm,
    );
  });

  test("fe20-17. Back from the claim page leaves the link behind, and the room then opens for a player without sending it again", async () => {
    await visit(PHONE, 100, async ({ page, watch }) => {
      // Chrome logs the question the claim is answered with.
      watch.allow.push(/status of 409 .*\/api\/rooms\b/);
      let claims = 0;
      const room = `/api/rooms/${MADE_UP_ROOM.id}`;
      await page.route(new RegExp(`${room}\\b`), async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (route.request().method() === "POST") {
          claims++;
          return route.fulfill({ status: 409, json: { error: "choose_member", roomId: MADE_UP_ROOM.id, dmMembers: [] } });
        }
        if (path === room) return route.fulfill({ json: { roomId: MADE_UP_ROOM.id, name: "A made up room", joinMode: "password" } });
        return route.fulfill({ status: 401, json: { error: "unauthorized" } });
      });
      await page.goto(`${server.origin}/`);
      const join = cardOf(page, "Join a room");
      await join.getByLabel("Player link or room ID").fill(`Your DM link: ${server.origin}/r/${MADE_UP_ROOM.shown}#dm=${MADE_UP_KEY}. Keep it safe!`);
      await join.getByRole("button", { name: "Join", exact: true }).click();
      const asks = page.getByRole("heading", { name: "What should the table call you?" });
      await asks.waitFor();
      assert.equal(claims, 1, "claims once the link opened");
      await page.goBack();
      await join.waitFor();
      await page.goForward();
      await asks.waitFor();
      assert.equal(claims, 2, "claims after Forward, whose address has the link");
      await page.goBack();
      await join.getByLabel("Player link or room ID").fill(MADE_UP_ROOM.shown);
      await join.getByRole("button", { name: "Join", exact: true }).click();
      await page.getByLabel("Player password").waitFor();
      await sleep(300);
      assert.equal(claims, 2, "claims after the room was joined by its ID");
    });
  });

  test("fe20-22. Back from a DM link opened on the room's own join page shows that page again, asked or refused", async () => {
    await visit(PHONE, 100, async ({ page, watch }) => {
      watch.allow.push(/status of 409 .*\/api\/rooms\b/);
      let claims = 0;
      let refused = false;
      const room = `/api/rooms/${MADE_UP_ROOM.id}`;
      await page.route(new RegExp(`${room}\\b`), async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (route.request().method() === "POST") {
          claims++;
          if (refused) return route.fulfill({ status: 403, json: { error: "forbidden" } });
          return route.fulfill({ status: 409, json: { error: "choose_member", roomId: MADE_UP_ROOM.id, dmMembers: [] } });
        }
        if (path === room) return route.fulfill({ json: { roomId: MADE_UP_ROOM.id, name: "A made up room", joinMode: "password" } });
        return route.fulfill({ status: 401, json: { error: "unauthorized" } });
      });
      await page.goto(`${server.origin}/r/${MADE_UP_ROOM.shown}`);
      const password = page.getByLabel("Player password");
      const asks = page.getByRole("heading", { name: "What should the table call you?" });
      const dead = page.getByText("This DM link does not work anymore. The DM may have replaced it.", { exact: true });
      const signIn = page.locator("form").filter({ has: page.getByLabel("DM link or invite") });
      const open = async () => {
        // A player's join page keeps the odd DM's way in folded.
        await openGroup(page, "I have a DM link or invite");
        await signIn.getByLabel("DM link or invite").fill(`${server.origin}/r/${MADE_UP_ROOM.shown}#dm=${MADE_UP_KEY}`);
        await signIn.getByRole("button", { name: "Continue", exact: true }).click();
      };
      await password.waitFor();
      await open();
      await asks.waitFor();
      await page.goBack();
      await password.waitFor();
      assert.equal(await asks.count(), 0, "the claim page is gone");
      assert.equal(claims, 1, "claims after Back");

      // A refused link leaves the address, which then reads the same as the join page's under it.
      refused = true;
      await open();
      await dead.waitFor();
      assert.ok(!page.url().includes("#"), "the refused link is still in the address");
      await sizeButton(page, 100).click();
      await sizeDialog(page).getByRole("button", { name: "Done" }).click();
      await dead.waitFor();
      await page.goBack();
      await password.waitFor();
      assert.equal(await dead.count(), 0, "the refusal is gone");
      await sleep(300);
      assert.equal(claims, 2, "claims after the refusal and Back");
    });
  });

  test("fe20-18. A DM link that cannot be read says so where it was pasted, and joins nothing", async () => {
    await visit(PHONE, 100, async ({ page }) => {
      await page.goto(`${server.origin}/`);
      const join = cardOf(page, "Join a room");
      const signIn = cardOf(page, "DM sign-in");
      for (const link of [`v.example/r/${MADE_UP_ROOM.shown}#dm=short`, `https://v.example/r/K7QH%2MXA#dm=${MADE_UP_KEY}`]) {
        await join.getByLabel("Player link or room ID").fill(link);
        await join.getByRole("button", { name: "Join", exact: true }).click();
        await join.getByText("This link looks cut off. Copy the whole DM link or invite.", { exact: true }).waitFor();
        await signIn.getByLabel("DM link or invite").fill(link);
        await signIn.getByRole("button", { name: "Continue", exact: true }).click();
        await signIn.getByText("That is not a DM link or invite. Paste the whole link.", { exact: true }).waitFor();
        assert.equal(new URL(page.url()).pathname, "/", "the page left Home");
      }
    });
  });

  test("fe20-19. Home, the size dialog and Join draw at the size in the dark and the light theme, on phones and a laptop", async () => {
    for (const [size, percent] of [[SMALL, 130], [PHONE, 100], [LAPTOP, 100]] as const) {
      const grounds = new Set<string>();
      for (const theme of ["dark", "light"] as const) {
        await visit(size, percent, async ({ page, context }) => {
          await context.addInitScript((choice) => {
            try {
              localStorage.setItem("rvtt.theme", choice);
            } catch {
              // The blank page before the first one has no storage.
            }
          }, theme);
          const what = `${at(size, percent)}, ${theme}`;
          const shot = (name: string) => shots.take(page, `fe20-${name}-${size.width}-${percent}-${theme}`);
          await page.goto(`${server.origin}/`);
          await page.getByLabel("Room name").waitFor();
          await drawnAt(page, percent, `Home, ${what}`);
          grounds.add(await page.locator("main").evaluate((el) => (globalThis as unknown as { getComputedStyle(el: unknown): { backgroundColor: string } }).getComputedStyle(el).backgroundColor));
          await shot("home");
          await sizeButton(page, percent).click();
          await sizeDialog(page).getByRole("radio", { name: `${percent}%`, exact: true }).waitFor({ state: "attached" });
          await shot("size-dialog");
          await page.goto(`${server.origin}/r/${run.roomId}`);
          await page.getByLabel("Player password").waitFor();
          await drawnAt(page, percent, `Join, ${what}`);
          await shot("join");
        });
      }
      assert.equal(grounds.size, 2, `${at(size, percent)}: both themes draw on one ground`);
    }
  });

  test("fe20-9. A DM link cut short, and a room that ended, keep the size and its button", async () => {
    await visit(PHONE, 150, async ({ page }) => {
      await page.goto(`${server.origin}/r/${run.roomId}#dm=short`);
      await page.getByRole("heading", { name: "This link looks cut off" }).waitFor();
      await drawnAt(page, 150, "a DM link cut short");
    });
    await visit(
      PHONE,
      null,
      async ({ page, context, watch }) => {
        // The server closes the room's socket for good, and the page may try it once more.
        watch.expectSocketFailures = true;
        await page.goto(`${server.origin}/r/${run.roomId}`);
        await page.getByRole("status", { name: "Connected" }).first().waitFor();
        const pinch = async () => !/user-scalable=no/.test((await page.locator('meta[name="viewport"]').getAttribute("content")) ?? "");
        assert.equal(await pinch(), false, "a pinch zooms the page of an open room");
        const gone = await context.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.name } });
        assert.ok(gone.ok(), `deleting the room answered ${gone.status()}`);
        run.roomId = "";
        await page.getByRole("heading", { name: "This room is gone" }).waitFor();
        await drawnAt(page, 150, "the page of a room that ended");
        assert.equal(await pinch(), true, "a pinch does not zoom the page of a room that ended");
        await shots.take(page, "fe20-ended-390-150");
      },
      run.dm,
    );
  });
});

/** Cloudflare's published keys for tests. The secret is public too, and nothing here is ever sent to be checked with it. */
const TEST_KEYS = { TURNSTILE_SITE_KEY: "1x00000000000000000000AA", TURNSTILE_SECRET: "1x0000000000000000000000000000000AA" };

/** The stand-in for Cloudflare's script. A click on the box passes the check, with a token that names the widget it came from, and an "oops" event on it is an error Cloudflare reports. It takes focus, as the frame Cloudflare draws does. */
const CHECK_SCRIPT = `(() => {
  let made = 0;
  const drawn = new Map();
  window.turnstile = {
    render(box, options) {
      const id = "w" + ++made;
      const el = document.createElement("div");
      el.dataset.check = options.size;
      el.dataset.checkId = id;
      el.textContent = "Human check";
      el.tabIndex = 0;
      Object.assign(el.style, { boxSizing: "border-box", border: "1px solid #888" }, options.size === "compact" ? { width: "150px", height: "140px" } : { width: "100%", minWidth: "300px", height: "65px" });
      el.addEventListener("click", () => options.callback("token-" + id));
      el.addEventListener("oops", () => options["error-callback"]("300030"));
      box.append(el);
      drawn.set(id, el);
      return id;
    },
    remove(id) {
      drawn.get(id)?.remove();
      drawn.delete(id);
    },
  };
})();`;

const tokenOf = (widget: string) => `token-${widget}`;

/**
 * What a page of the check asks for, all answered here. A form sent with no
 * token is told the check is needed, and one with a token that it did not
 * pass, so every form stays on its page and shows a fresh check.
 */
class Answers {
  /** The token of each form sent, in order, null for one sent without. */
  readonly tokens: (string | null)[] = [];
  /** Addresses of Cloudflare's other than its script, which no page may ask for. */
  readonly strays: string[] = [];
  /** The check's script does not load, as behind a blocker. */
  blocked = false;
  #script = Promise.resolve();
  #answer = Promise.resolve();
  #joinMode: "password" | "ask_only" = "password";

  /** Holds the check's script until the function it gives is called. */
  holdScript(): () => void {
    let go: () => void = () => {};
    this.#script = new Promise((resolve) => (go = resolve));
    return go;
  }

  /** Holds the answers to the forms the same way. */
  holdAnswer(): () => void {
    let go: () => void = () => {};
    this.#answer = new Promise((resolve) => (go = resolve));
    return go;
  }

  askOnly(): void {
    this.#joinMode = "ask_only";
  }

  async attach(context: BrowserContext): Promise<void> {
    await context.route(/^https:\/\/challenges\.cloudflare\.com\//, async (route) => {
      if (!route.request().url().startsWith("https://challenges.cloudflare.com/turnstile/v0/api.js")) {
        this.strays.push(route.request().url());
        return route.abort();
      }
      await this.#script;
      if (this.blocked) return route.abort();
      await route.fulfill({ contentType: "text/javascript", body: CHECK_SCRIPT });
    });
    const room = `/api/rooms/${MADE_UP_ROOM.id}`;
    await context.route(/\/api\/(rooms|admin)\b/, async (route) => {
      const at = new URL(route.request().url()).pathname;
      if (route.request().method() === "POST") return this.#sent(route, at);
      if (at === room) return route.fulfill({ json: { roomId: MADE_UP_ROOM.id, name: "A made up room", joinMode: this.#joinMode } });
      if (at === `${room}/join-requests/mine`) return route.fulfill({ status: 204 });
      return route.fulfill({ status: 401, json: { error: "unauthorized" } });
    });
  }

  async #sent(route: Route, at: string): Promise<void> {
    const req = route.request();
    const form = (at === "/api/rooms/import" ? JSON.parse(Buffer.from(req.headers()["x-import-form"] ?? "", "base64url").toString("utf8")) : req.postDataJSON()) as { turnstileToken?: string };
    this.tokens.push(form.turnstileToken ?? null);
    await this.#answer;
    await route.fulfill({ status: 403, json: { error: form.turnstileToken ? "turnstile_failed" : "turnstile_required" } });
  }
}

type Form = {
  name: string;
  /** Fills the form up to its check, and gives its card. */
  open(page: Page, answers: Answers): Promise<Locator>;
  /** What it says when it is sent while the check has no token. */
  waits: string;
  /** Whether it then sends by itself once the check passes. It opens in that wait, since only a refusal brings the check up. */
  resends: boolean;
};

const CREATE: Form = {
  name: "Create a room",
  async open(page) {
    await page.goto(`${server.origin}/`);
    const card = cardOf(page, "Create a room");
    await card.getByLabel("Room name").fill("A made up room");
    await card.getByLabel("Your name").fill("Dana the DM");
    return card;
  },
  waits: "Wait a moment for the human check to finish.",
  resends: false,
};

const FORMS: Form[] = [
  CREATE,
  {
    name: "Import a room",
    async open(page) {
      await page.goto(`${server.origin}/`);
      const card = cardOf(page, "Import a room");
      await card.getByRole("button", { name: "Import from a backup" }).click();
      await card.locator('input[type="file"]').setInputFiles({ name: "backup.zip", mimeType: "application/zip", buffer: Buffer.from("not a real backup") });
      await card.getByLabel("Your name").fill("Dana the DM");
      return card;
    },
    waits: "Wait a moment for the human check to finish.",
    resends: false,
  },
  {
    name: "Join the game",
    async open(page) {
      await page.goto(`${server.origin}/r/${MADE_UP_ROOM.shown}`);
      const card = cardOf(page, "Join the game");
      await card.getByLabel("Player password").fill("three-made-words");
      await card.getByRole("button", { name: "Next" }).click();
      return card;
    },
    waits: "Checking you're human",
    resends: true,
  },
  {
    name: "Ask to join",
    async open(page, answers) {
      answers.askOnly();
      await page.goto(`${server.origin}/r/${MADE_UP_ROOM.shown}`);
      const card = cardOf(page, "Ask to join");
      await card.getByLabel("Your name").fill("Quinn");
      await card.getByRole("button", { name: "Ask to join" }).click();
      return card;
    },
    waits: "Checking you're human",
    resends: true,
  },
];

/** The box a form holds for the check, found by the containment that keeps the widget from widening it. */
const checkBox = (card: Locator) => card.locator('[style*="contain: inline-size"]');

type Seen = { widgets: { id: string; size: string }[]; zoom: number; width: number; height: number; left: number; right: number; overflow: number };

const seeCheck = (card: Locator): Promise<Seen> =>
  checkBox(card).evaluate((el) => {
    type El = {
      currentCSSZoom?: number;
      dataset: Record<string, string | undefined>;
      querySelectorAll(s: string): ArrayLike<El>;
      getBoundingClientRect(): { width: number; height: number; left: number; right: number };
      ownerDocument: { documentElement: { scrollWidth: number; clientWidth: number } };
    };
    const box = el as unknown as El;
    const { width, height, left, right } = box.getBoundingClientRect();
    const root = box.ownerDocument.documentElement;
    return {
      widgets: Array.from(box.querySelectorAll("[data-check]")).map((w) => ({ id: w.dataset.checkId ?? "", size: w.dataset.check ?? "" })),
      zoom: box.currentCSSZoom ?? 1,
      width,
      height,
      left,
      right,
      overflow: root.scrollWidth - root.clientWidth,
    };
  });

const HEIGHTS = { flexible: 65, compact: 140 } as const;
type CheckSize = keyof typeof HEIGHTS;

/** One widget stands, of `size` and at its own size whatever the page's, inside its card. Gives its id. */
async function standing(card: Locator, size: CheckSize, what: string, not?: string): Promise<string> {
  const drawn = async () => {
    const now = await seeCheck(card);
    const [first] = now.widgets;
    return now.widgets.length === 1 && first!.size === size && first!.id !== not ? now : null;
  };
  await waitFor(`${what}: a ${size} check${not ? " drawn afresh" : ""}`, drawn);
  // The widget is drawn one frame before the box takes its height, so a look between the two finds the other size's.
  const seen = await waitFor(`${what}: the check's box to be ${HEIGHTS[size]} px tall`, async () => {
    const now = await drawn();
    return now && Math.abs(now.height - HEIGHTS[size]) <= 1 ? now : null;
  });
  const frame = await boxOf(card, `${what}: the card`);
  assert.ok(Math.abs(seen.zoom - 1) < 0.001, `${what}: the check draws at ${seen.zoom} times its size`);
  assert.ok(seen.left >= frame.x && seen.right <= frame.x + frame.width, `${what}: the check runs past its card`);
  assert.equal(seen.overflow, 0, `${what}: the page scrolls sideways`);
  return seen.widgets[0]!.id;
}

/** The check passes, as when a person ticks it. */
async function pass(card: Locator): Promise<void> {
  await card.locator("[data-check]").click();
}

const submit = (card: Locator) => card.locator('button[type="submit"]');

/** Where a form says it waits for the check. A button that says it holds the same words unseen, for its width. */
const waitsIn = (card: Locator, form: Form) => card.getByText(form.waits, { exact: true }).filter({ visible: true });

/** Pressed with no token held, the form says so and sends nothing. */
async function sendsNothing(form: Form, card: Locator, answers: Answers, what: string): Promise<void> {
  const sent = answers.tokens.length;
  await submit(card).click();
  await waitsIn(card, form).waitFor();
  // Long enough for a form that did send to reach the test.
  await sleep(300);
  assert.deepEqual(answers.tokens.slice(sent), [], `${what}: the form went out with a token of a check no longer there`);
}

async function sentWith(answers: Answers, count: number, widget: string, what: string): Promise<void> {
  await waitFor(`${what}: the form sent`, () => (answers.tokens.length >= count ? true : null));
  await sleep(300);
  assert.equal(answers.tokens.length, count, `${what}: how often the form was sent`);
  assert.equal(answers.tokens.at(-1), tokenOf(widget), `${what}: the token the form was sent with`);
}

/** Leaves the form holding a token it has not sent, and gives the widget the token is of. */
async function holdToken(form: Form, card: Locator, answers: Answers, size: CheckSize, what: string): Promise<string> {
  let widget = await standing(card, size, what);
  if (form.resends) {
    // The refusal that brought the check up left the form to send by itself. Its refused token draws a fresh check, and the next one waits for the person.
    const sent = answers.tokens.length;
    await pass(card);
    await sentWith(answers, sent + 1, widget, what);
    widget = await standing(card, size, what, widget);
  }
  await pass(card);
  return widget;
}

describe("raccoon-vtt fe-entry e2e: the human check", { timeout: 600_000 }, () => {
  before(async () => {
    const kept = Object.fromEntries(Object.keys(TEST_KEYS).map((name) => [name, process.env[name]]));
    Object.assign(process.env, TEST_KEYS);
    try {
      server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    } finally {
      for (const [name, value] of Object.entries(kept)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error(server?.output().split("\n").slice(-40).join("\n"));
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  /** A page whose every answer about a room or the check is the test's. */
  async function checked(size: Size, percent: number, steps: (page: Page, answers: Answers, watch: ConsoleWatch) => Promise<void>): Promise<void> {
    await visit(size, percent, async ({ page, context, watch }) => {
      const answers = new Answers();
      await answers.attach(context);
      await steps(page, answers, watch);
      assert.deepEqual(answers.strays, [], "a page asked Cloudflare for more than the check's script");
    });
  }

  test("fe20-10. On a phone at 150% each form's check takes the card's width at its own size, and holds its height while it loads", async () => {
    for (const form of FORMS) {
      await checked(PHONE, 150, async (page, answers) => {
        const what = `${form.name}, ${at(PHONE, 150)}`;
        const load = answers.holdScript();
        const card = await form.open(page, answers);
        const words = card.getByText("Loading the human check…", { exact: true });
        await words.waitFor();
        assert.equal(await zoomOf(words), 1.5, `${what}: the words over the box lose the page's size`);
        assert.ok(Math.abs((await seeCheck(card)).height - HEIGHTS.flexible) <= 1, `${what}: the box before the check loads`);
        load();
        const widget = await standing(card, "flexible", what);
        const { width } = await seeCheck(card);
        assert.ok(width >= 304 && width <= 311, `${what}: the check is ${width} px wide`);
        await checkBox(card).scrollIntoViewIfNeeded();
        await shots.take(page, `fe20-check-${form.name.toLowerCase().replaceAll(" ", "-")}-390-150`);
        const sent = answers.tokens.length;
        await pass(card);
        if (!form.resends) await submit(card).click();
        await sentWith(answers, sent + 1, widget, what);
      });
    }
  });

  test("fe20-11. On a small phone at 130% each form's check is the compact one, and its box is as tall before it loads", async () => {
    for (const form of FORMS) {
      await checked(SMALL, 130, async (page, answers) => {
        const what = `${form.name}, ${at(SMALL, 130)}`;
        const load = answers.holdScript();
        const card = await form.open(page, answers);
        await card.getByText("Loading the human check…", { exact: true }).waitFor();
        const early = await seeCheck(card);
        assert.ok(Math.abs(early.height - HEIGHTS.compact) <= 1, `${what}: the box is ${early.height} px tall before the check loads`);
        assert.equal(early.overflow, 0, `${what}: the page scrolls sideways before the check loads`);
        load();
        await standing(card, "compact", what);
        await checkBox(card).scrollIntoViewIfNeeded();
        await shots.take(page, `fe20-check-${form.name.toLowerCase().replaceAll(" ", "-")}-320-130`);
      });
    }
  });

  test("fe20-12. Turned upright and back with a token held, each form draws the check that fits and asks again, and sends once with the check that stands", async () => {
    for (const form of FORMS) {
      await checked(SMALL_SIDEWAYS, 130, async (page, answers) => {
        const what = `${form.name}, turned at 130%`;
        const card = await form.open(page, answers);
        const wide = await holdToken(form, card, answers, "flexible", `${what}, sideways`);
        await page.setViewportSize(SMALL);
        await standing(card, "compact", `${what}, upright`, wide);
        await sendsNothing(form, card, answers, `${what}, upright`);
        const tall = await holdToken(form, card, answers, "compact", `${what}, upright`);
        await page.setViewportSize(SMALL_SIDEWAYS);
        await standing(card, "flexible", `${what}, sideways again`, tall);
        await sendsNothing(form, card, answers, `${what}, sideways again`);

        // Join and Ask to join are now waiting for the check to send by themselves, and the turn must neither send nor lose that.
        const sent = answers.tokens.length;
        await page.setViewportSize(SMALL);
        const last = await standing(card, "compact", `${what}, upright again`);
        await sleep(300);
        assert.equal(answers.tokens.length, sent, `${what}: turning the phone sent the form`);
        await pass(card);
        if (!form.resends) await submit(card).click();
        await sentWith(answers, sent + 1, last, `${what}, upright again`);
      });
    }
  });

  test("fe20-13. A larger size from the header with a token held draws the compact check where the wide one no longer fits", async () => {
    const size: Size = { width: 375, height: 812 };
    for (const form of FORMS) {
      await checked(size, 100, async (page, answers) => {
        const what = `${form.name}, ${size.width}x${size.height}`;
        const card = await form.open(page, answers);
        const wide = await holdToken(form, card, answers, "flexible", `${what} at 100%`);
        await pickSize(page, 100, 130);
        await standing(card, "compact", `${what} at 130%`, wide);
        await sendsNothing(form, card, answers, `${what} at 130%`);
      });
    }
  });

  test("fe20-14. A larger size that leaves the wide check room keeps the check and its token", async () => {
    await checked(PHONE, 100, async (page, answers) => {
      const card = await CREATE.open(page, answers);
      const widget = await holdToken(CREATE, card, answers, "flexible", at(PHONE, 100));
      await pickSize(page, 100, 150);
      assert.equal(await standing(card, "flexible", at(PHONE, 150)), widget, "the check was drawn again");
      await submit(card).click();
      await sentWith(answers, 1, widget, at(PHONE, 150));
    });
  });

  test("fe20-15. A phone turned while Create is on its way sends it once, and the answer brings a fresh check", async () => {
    await checked(SMALL_SIDEWAYS, 130, async (page, answers) => {
      const card = await CREATE.open(page, answers);
      const wide = await holdToken(CREATE, card, answers, "flexible", "sideways");
      const answer = answers.holdAnswer();
      await submit(card).click();
      await sentWith(answers, 1, wide, "sideways");
      await page.setViewportSize(SMALL);
      const turned = await standing(card, "compact", "upright, with no answer yet");
      answer();
      await card.getByText("The human check did not pass. Try again.", { exact: true }).waitFor();
      await standing(card, "compact", "upright, after the answer", turned);
      await sendsNothing(CREATE, card, answers, "upright, after the answer");
      assert.deepEqual(answers.tokens, [tokenOf(wide)], "what Create sent");
    });
  });

  test("fe20-16. The admin's sign-in keeps the check and itself at their own size", async () => {
    const widths: number[] = [];
    for (const percent of [85, 200]) {
      await checked(DESK, percent, async (page) => {
        const what = `Admin, ${at(DESK, percent)}`;
        await page.goto(`${server.origin}/admin`);
        const card = cardOf(page, "Sign in");
        await card.getByLabel("Admin password").waitFor();
        await standing(card, "flexible", what);
        widths.push((await seeCheck(card)).width);
        assert.equal(await checkBox(card).evaluate((el) => (el as unknown as { style: { zoom: string } }).style.zoom), "", `${what}: the check cancels a size the page does not have`);
        assert.equal(await page.getByRole("button", { name: /^Interface size/ }).count(), 0, `${what}: a size button on a page that takes no size`);
      });
    }
    assert.equal(widths[0], widths[1], "the check's width at 85% and at 200%");
  });

  /** Where focus is: the check's box, a widget by its id, or a field by its label. */
  const focusIn = (page: Page) =>
    page.evaluate(() => {
      type El = { dataset: Record<string, string | undefined>; getAttribute(name: string): string | null; labels?: ArrayLike<{ textContent: string | null }>; tagName: string };
      const el = (globalThis as unknown as { document: { activeElement: El | null } }).document.activeElement;
      return el?.dataset.checkId ?? el?.getAttribute("aria-label") ?? el?.labels?.[0]?.textContent ?? el?.tagName.toLowerCase() ?? "nothing";
    });

  test("fe20-20. Turning the phone leaves focus on the check when it was there, one Tab before the new one, and never takes it from a field", async () => {
    for (const form of FORMS) {
      await checked(SMALL_SIDEWAYS, 130, async (page, answers) => {
        const what = `${form.name}, turned at 130%`;
        const card = await form.open(page, answers);
        const wide = await standing(card, "flexible", `${what}, sideways`);
        await card.locator("[data-check]").focus();
        assert.equal(await focusIn(page), wide, `${what}: focus before the turn`);
        await page.setViewportSize(SMALL);
        const tall = await standing(card, "compact", `${what}, upright`, wide);
        assert.equal(await focusIn(page), "Human check", `${what}: focus after the turn`);
        await page.keyboard.press("Tab");
        assert.equal(await focusIn(page), tall, `${what}: focus after the turn and Tab`);

        const field = card.locator("input:not([type=file])").first();
        await field.focus();
        const label = await focusIn(page);
        await page.setViewportSize(SMALL_SIDEWAYS);
        await standing(card, "flexible", `${what}, sideways again`, tall);
        assert.equal(await focusIn(page), label, `${what}: the new check took focus from a field`);
      });
    }
  });

  test("fe20-21. A form refused after its check passed keeps focus on the check, one Tab before the fresh one", async () => {
    for (const form of FORMS.filter((f) => f.resends)) {
      await checked(PHONE, 100, async (page, answers) => {
        const card = await form.open(page, answers);
        const spent = await standing(card, "flexible", form.name);
        const sent = answers.tokens.length;
        await pass(card);
        await sentWith(answers, sent + 1, spent, form.name);
        const fresh = await standing(card, "flexible", form.name, spent);
        assert.equal(await focusIn(page), "Human check", `${form.name}: focus after the refusal`);
        await page.keyboard.press("Tab");
        assert.equal(await focusIn(page), fresh, `${form.name}: focus after the refusal and Tab`);
      });
    }
  });

  test("fe20-23. A check that could not load says so alone, with no word to wait for it, and pressing the button loads it again", async () => {
    const failed = "The human check could not load. Check your connection, then try again.";
    // Chrome logs the script the test refuses.
    const refused = /net::ERR_FAILED.*challenges\.cloudflare\.com/;
    for (const form of FORMS) {
      await checked(PHONE, 100, async (page, answers, watch) => {
        watch.allow = [...watch.allow, refused];
        answers.blocked = true;
        const card = await form.open(page, answers);
        const line = card.getByText(failed, { exact: true });
        await line.waitFor();
        const sent = answers.tokens.length;
        if (!form.resends) {
          await submit(card).click();
          await sleep(300);
          await line.waitFor();
        }
        assert.equal(await line.count(), 1, `${form.name}: how often it says so`);
        assert.equal(await waitsIn(card, form).count(), 0, `${form.name}: it asks to wait for a check that cannot come`);
        await shots.take(page, `fe20-check-blocked-${form.name.toLowerCase().replaceAll(" ", "-")}`);
        answers.blocked = false;
        await submit(card).click();
        const widget = await standing(card, "flexible", form.name);
        assert.equal(await line.count(), 0, `${form.name}: the check stands and still says it could not load`);
        await pass(card);
        if (!form.resends) await submit(card).click();
        await sentWith(answers, sent + 1, widget, form.name);
      });
    }
    await checked(DESK, 100, async (page, answers, watch) => {
      watch.allow = [...watch.allow, refused];
      answers.blocked = true;
      await page.goto(`${server.origin}/admin`);
      const card = cardOf(page, "Sign in");
      await card.getByText(failed, { exact: true }).waitFor();
      const password = card.getByLabel("Admin password");
      await password.fill("three-made-words");
      answers.blocked = false;
      await card.getByRole("button", { name: "Sign in", exact: true }).click();
      await standing(card, "flexible", "Admin");
      assert.equal(await password.inputValue(), "three-made-words", "Admin: loading the check again lost the password");
      assert.equal(await card.getByText(failed, { exact: true }).count(), 0, "Admin: the check stands and still says it could not load");
    });
  });

  test("fe20-24. A check that reports an error says so in place of the word to wait, until its own retry passes or the button loads it again, with the form as it was", async () => {
    const failed = "The human check could not load. Check your connection, then try again.";
    for (const form of FORMS) {
      await checked(PHONE, 100, async (page, answers) => {
        const card = await form.open(page, answers);
        const first = await standing(card, "flexible", form.name);
        const sent = answers.tokens.length;
        const line = card.getByText(failed, { exact: true });
        const errs = () => checkBox(card).locator("[data-check]").dispatchEvent("oops");
        if (!form.resends) {
          await submit(card).click();
          await waitsIn(card, form).waitFor();
        }
        await errs();
        await line.waitFor();
        assert.equal(await waitsIn(card, form).count(), 0, `${form.name}: it still asks to wait`);
        await shots.take(page, `fe20-check-error-${form.name.toLowerCase().replaceAll(" ", "-")}`);
        if (form === CREATE) {
          await pass(card);
          await line.waitFor({ state: "detached" });
          await submit(card).click();
          await sentWith(answers, sent + 1, first, "Create, after the check's own retry");
          return;
        }
        await submit(card).click();
        await line.waitFor({ state: "detached" });
        const fresh = await standing(card, "flexible", form.name);
        assert.notEqual(fresh, first, `${form.name}: the button left the failed check`);
        await pass(card);
        if (!form.resends) await submit(card).click();
        await sentWith(answers, sent + 1, fresh, form.name);
      });
    }
  });
});
