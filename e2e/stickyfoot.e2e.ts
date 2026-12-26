import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { dismissNextStep } from "./helpers/nextStep.ts";
import { ConsoleWatch, openSideTab, OpSocket, pagePoint, Shots, sideTabName, sleep, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { pressSettled } from "./helpers/pressAgain.ts";

/**
 * Sticky footers sit flush on the foot of the box that scrolls them
 * (LP7-CHROME-OWNER-1): the Log's composer in the side panel, in the lower
 * of two panels, in a phone's sheet at its normal height and full screen,
 * and in the very short sheet, a group save's Apply, and a popover's
 * "Scroll for more". Under content shorter than its pane, the composer and
 * Apply stand at that foot too. A sticky box keeps inside its scroller's padding, so
 * at `bottom: 0` each stood a padding's height above the edge, with what
 * scrolled showing under it.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus twenty-three, one file
 * after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 23;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-stickyfoot-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let pat: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

const run = {
  roomId: "",
  roomName: `E2E sticky foot ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 30, h: 20 },
  goblins: [uuidv7(), uuidv7()],
};

type Rect = { top: number; bottom: number; left: number; right: number; width: number; height: number };
/** The few DOM members these steps read in the page. The e2e files compile without the DOM's types. */
type El = {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  parentElement: El | null;
  getBoundingClientRect(): Rect;
  contains(other: unknown): boolean;
  closest(s: string): El | null;
};
type Win = { document: { elementFromPoint(x: number, y: number): unknown }; getComputedStyle(el: El): { position: string; borderBottomWidth: string } };

function actor(hp: number, extra: Record<string, unknown> = {}) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...extra };
}

/**
 * With its scroller scrolled to the middle, where its box would rest on the
 * scroller's padding if it could: how far the footer's foot stands above the
 * scroller's, both read from boxes so the interface size's zoom counts
 * alike, and whether a point just above that foot lands on the footer
 * rather than on something scrolled under it.
 */
async function footAt(footer: Locator): Promise<{ gap: number; covered: boolean }> {
  return footer.evaluate((node) => {
    const el = node as unknown as El;
    const g = globalThis as unknown as Win;
    let scroller = el.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /(auto|scroll)/.test((g.getComputedStyle(scroller) as unknown as { overflowY: string }).overflowY))) scroller = scroller.parentElement;
    if (!scroller) throw new Error("the footer has no scroller around it");
    scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
    // A pane's body has no border, so its box's foot is its scrollport's.
    const foot = scroller.getBoundingClientRect().bottom;
    const f = el.getBoundingClientRect();
    const hit = g.document.elementFromPoint(f.left + f.width / 2, foot - 3);
    return { gap: Math.round((foot - f.bottom) * 10) / 10, covered: hit !== null && el.contains(hit) };
  });
}

async function flush(footer: Locator, where: string): Promise<void> {
  const at = await footAt(footer);
  assert.ok(Math.abs(at.gap) <= 1, `${where}: the footer stands ${at.gap} px above its pane's foot`);
  assert.ok(at.covered, `${where}: something scrolled shows under the footer`);
}

/** Where the footer stands in a pane its content leaves room in: its foot above the pane's, in screen px, and whether the content does leave room. */
async function restsAt(footer: Locator): Promise<{ gap: number; short: boolean; over: string }> {
  return footer.evaluate((node) => {
    const el = node as unknown as El;
    const pane = el.closest("[data-pane-body]");
    if (!pane) throw new Error("the footer has no pane around it");
    return { gap: Math.round((pane.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom) * 10) / 10, short: pane.scrollHeight <= pane.clientHeight + 1, over: `${pane.scrollHeight} px in ${pane.clientHeight}` };
  });
}

/** A group save's Apply at the foot of a pane its rows leave room in. The DM's Guide link follows the save, one short scroll down, so the pane is read from its top. */
async function applyAtFoot(footer: Locator, where: string): Promise<void> {
  const at = await footer.evaluate((node) => {
    const el = node as unknown as El & { previousElementSibling: El };
    const pane = el.closest("[data-pane-body]")!;
    pane.scrollTop = 0;
    return { gap: pane.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom, room: el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().bottom };
  });
  assert.ok(Math.abs(at.gap) <= 1, `${where}: Apply's foot stands ${at.gap} px above its pane's`);
  assert.ok(at.room > 20, `${where}: the rows fill the pane, ${at.room} px short of Apply, so this step tests nothing`);
}

/** A foot with too little of its page over it to stay: out of view at the page's top, and whole in view at its end. */
async function atPageEnd(apply: Locator, where: string): Promise<void> {
  const pane = apply.locator("xpath=ancestor::*[@data-pane-body][1]");
  await waitFor(`${where}: the foot lets go`, async () => (await apply.locator("xpath=ancestor::div[@data-foot][1]").evaluate((el) => (globalThis as unknown as Win).getComputedStyle(el as unknown as El).position)) !== "sticky" || null, 5_000);
  await pane.evaluate((el) => void ((el as unknown as El).scrollTop = 0));
  const [at, box] = [(await apply.boundingBox())!, (await pane.boundingBox())!];
  assert.ok(at.y + at.height > box.y + box.height, `${where}: the page is short enough to show Apply, so this step tests nothing`);
  await pane.evaluate((el) => void ((el as unknown as El).scrollTop = (el as unknown as El).scrollHeight));
  await wholeIn(pane, { Apply: apply }, where);
}

async function flushWhenShort(footer: Locator, where: string): Promise<void> {
  const at = await restsAt(footer);
  assert.ok(at.short, `${where}: the content fills the pane, ${at.over}, so this step tests nothing`);
  assert.ok(Math.abs(at.gap) <= 1, `${where}: the footer stands ${at.gap} px above its pane's foot`);
}

async function setUp(page: Page, view: { width: number; height: number; scale: number }): Promise<void> {
  await page.setViewportSize({ width: view.width, height: view.height });
  // The interface size is read from this origin's storage, so the page is on the room before it is set.
  if (!page.url().startsWith(server.origin)) await page.goto(`${server.origin}/r/${run.roomId}`);
  await page.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
  await page.goto(`${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** Each of `controls` whole inside the box of `pane`. */
async function wholeIn(pane: Locator, controls: Record<string, Locator>, where: string): Promise<void> {
  let why: string[] = [];
  await waitFor(`${where}: in view`, async () => {
    const box = (await pane.boundingBox())!;
    why = [];
    for (const [name, control] of Object.entries(controls)) {
      const b = (await control.boundingBox())!;
      if (b.y < box.y - 0.5 || b.y + b.height > box.y + box.height + 0.5) why.push(`${name} ${Math.round(b.y)} to ${Math.round(b.y + b.height)}, the pane ${Math.round(box.y)} to ${Math.round(box.y + box.height)}`);
    }
    return why.length === 0 ? true : null;
  }, 5_000).catch(() => assert.fail(`${where}: ${why.join(", ")}`));
}

/** `row` of the Log whole in its pane and over the composer. */
async function overField(sheet: Locator, row: Locator, where: string): Promise<void> {
  await wholeIn(sheet.locator("form").last().locator("xpath=ancestor::*[@data-pane-body][1]"), { "the newest line": row.last() }, where);
  const line = (await row.last().boundingBox())!;
  const form = (await sheet.locator("form").last().boundingBox())!;
  assert.ok(line.y + line.height <= form.y + 0.5, `${where}: the newest line ends at ${Math.round(line.y + line.height)}, under the composer from ${Math.round(form.y)}`);
}

/** A phone's Log sheet, from the list of panels. */
async function logSheet(page: Page): Promise<Locator> {
  await page.locator('nav[aria-label="Tools"] button[title="Panels"]').click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).click();
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Chat"]');
  await sheet.locator("form").waitFor();
  return sheet;
}

describe("raccoon-vtt: sticky footers sit on their pane's foot", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
    patContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    pat = await patContext.newPage();
    patConsole.attach(pat);
    await patSocket.attach(patContext, pat);
  });

  after(async () => {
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

  test("0. a DM's room with two goblins and Pat", async () => {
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

    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    for (const [i, id] of run.goblins.entries()) {
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Goblin", x: 6 + 2 * i, y: 4, disposition: "hostile", actor: { inline: actor(10, { srdId: "goblin-warrior" }) } } });
    }
    await setUp(pat, { width: 390, height: 844, scale: 1 });
  });

  test("fe15-foot-1. with two lines in the Log, its composer stands at the foot of a phone's sheet, at rest and full screen, and of the side panel", async () => {
    for (const text of ["The door grinds open.", "Something moves behind the pillars."]) await ops.send({ t: "log.chat", text });
    for (const scale of [1, 1.3]) {
      // Two lines and the composer fill the resting sheet of a phone 844 px tall to the last pixel.
      await setUp(pat, { width: 412, height: 915, scale });
      // Pat has no character, and the notice that says so takes a row of the open sheet.
      await dismissNextStep(pat);
      const sheet = await logSheet(pat);
      await waitFor("the chat in Pat's Log", async () => ((await sheet.getByText("Something moves behind the pillars.").count()) > 0 ? true : null));
      // At 130% two lines fill the resting sheet.
      if (scale === 1) await flushWhenShort(sheet.locator("form").last(), "the Log at rest at 100%");
      await shots.take(pat, `fe15-foot-1-rest-${scale * 100}`);
      await sheet.getByRole("button", { name: "Expand sheet" }).tap();
      await waitFor("the sheet full", async () => ((await sheet.getAttribute("aria-modal")) === "true" ? true : null));
      await flushWhenShort(sheet.locator("form").last(), `the Log full screen at ${scale * 100}%`);
    }
    await openSideTab(dm, "Chat");
    const tab = dm.getByRole("tabpanel", { name: sideTabName("Chat") });
    await tab.getByText("Something moves behind the pillars.").waitFor();
    await flushWhenShort(tab.locator("form").last(), "the Log's tab");
    await shots.take(dm, "fe15-foot-1-side");
  });

  test("0b. a Log long enough to scroll anywhere, and on the DM's tab at its newest line, though it was left with all its lines in view", async () => {
    await openSideTab(dm, "Dice");
    for (let i = 0; i < 40; i++) await ops.send({ t: "log.chat", text: `Aboleth ${i + 1} is back on their feet.` });
    await waitFor("the chat in the DM's view", () => ((dmSocket.state?.log.length ?? 0) >= 40 ? true : null));
    await openSideTab(dm, "Chat");
    const tab = dm.getByRole("tabpanel", { name: sideTabName("Chat") });
    await overField(tab, tab.getByRole("listitem").filter({ hasText: "Aboleth 40 is back" }), "Chat's tab, opened again");
    await setUp(pat, { width: 390, height: 844, scale: 1 });
  });

  test("1. the side panel: the Log's composer on its tab and as the lower of two panels", async () => {
    await openSideTab(dm, "Chat");
    const tab = dm.getByRole("tabpanel", { name: sideTabName("Chat") });
    await footAt(tab.locator("form").last());
    await shots.take(dm, "stickyfoot-side-log");
    await flush(tab.locator("form").last(), "the Log's tab");
    await openSideTab(dm, "Initiative");
    await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
    await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
    await dm.locator("[data-pane-bar]").getByRole("button", { name: / below$/ }).click();
    await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName("Chat") }).click();
    const below = dm.getByRole("group", { name: /^Chat below/ });
    await flush(below.locator("form").last(), "the Log below");
    await shots.take(dm, "stickyfoot-log-below");
  });

  test("2. a popover's Scroll for more lies on its foot", async () => {
    await dm.setViewportSize({ width: 1280, height: 560 });
    try {
      await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
      const fade = dm.locator("[data-rvtt-popover]").getByText("Scroll for more", { exact: true });
      await fade.waitFor();
      const at = await fade.evaluate((node) => {
        const el = node as unknown as El;
        const g = globalThis as unknown as Win;
        const box = el.closest("[data-rvtt-popover]")!;
        const b = box.getBoundingClientRect();
        return Math.round((b.bottom - parseFloat(g.getComputedStyle(box).borderBottomWidth || "0") - el.getBoundingClientRect().bottom) * 10) / 10;
      });
      await shots.take(dm, "stickyfoot-popover");
      assert.ok(Math.abs(at) <= 1, `Scroll for more stands ${at} px above the popover's foot`);
    } finally {
      await dm.keyboard.press("Escape");
      await dm.setViewportSize({ width: 1280, height: 800 });
    }
  });

  test("3. a group save's Apply in the Dice panel", async () => {
    for (const [i, id] of run.goblins.entries()) {
      const t = dmSocket.state!.tokens[id]!;
      const p = await pagePoint(dm, run.bounds, { x: t.x + 0.5, y: t.y + 0.5 });
      if (i > 0) await dm.keyboard.down("Shift");
      await dm.mouse.click(p.x, p.y);
      if (i > 0) await dm.keyboard.up("Shift");
    }
    await dm.locator('[role="dialog"][data-bar-mode]').getByRole("button", { name: "Roll", exact: true }).click();
    const dice = dm.getByRole("tabpanel", { name: sideTabName("Dice") }).or(dm.getByRole("group", { name: /^Dice below/ }));
    await dice.getByRole("button", { name: "Set up a group save" }).click();
    await dice.getByRole("radiogroup", { name: "What they roll" }).getByRole("radio", { name: "No save" }).check({ force: true });
    const damage = dice.getByLabel("Damage", { exact: true });
    await damage.fill("10");
    await damage.blur();
    try {
      const apply = dice.getByRole("button", { name: /^Apply/ }).first();
      await apply.waitFor();
      // Half of a low window's side panel is no room for a foot over 200 px of rows (components/kinds/ActionRow.tsx Foot).
      await dm.setViewportSize({ width: 1280, height: 600 });
      await atPageEnd(apply, "the group save in half of a low side panel");
      await dm.setViewportSize({ width: 1280, height: 1000 });
      const foot = apply.locator("xpath=ancestor::div[@data-foot][1]");
      await footAt(foot);
      await shots.take(dm, "stickyfoot-group-save");
      await flush(foot, "the group save's Apply");
    } finally {
      await dm.setViewportSize({ width: 1280, height: 800 });
    }
  });

  test("fe15-foot-2. a group save with few creatures has Apply at the foot of a tall pane, opened from Dice and from Areas, and on a resting phone sheet in view at its foot where 200 px of the page stay over it, else at the page's end", async () => {
    const applyFoot = (root: Locator) => root.getByRole("button", { name: /^Apply/ }).first().locator("xpath=ancestor::div[@data-foot][1]");
    // Step 3's save, still open in Dice.
    await dm.setViewportSize({ width: 1280, height: 2000 });
    const dice = dm.getByRole("tabpanel", { name: sideTabName("Dice") }).or(dm.getByRole("group", { name: /^Dice below/ }));
    await applyFoot(dice).waitFor();
    await shots.take(dm, "fe15-foot-2-dice");
    await applyAtFoot(applyFoot(dice), "the group save in Dice");
    // The same save on a phone's sheets, at rest. The two lower ones leave under 200 px of the page over the foot, so it stands at the page's end there.
    for (const view of [{ width: 390, height: 844 }, { width: 375, height: 667 }, { width: 320, height: 568 }]) {
      await dm.setViewportSize(view);
      const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      // The Panels button also closes an open sheet, and Dice may open by itself a moment after the resize, so each look takes one step.
      await waitFor("the Dice sheet", async () => {
        if (await sheet.isVisible()) return true;
        const pick = dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Dice/ });
        await ((await pick.isVisible()) ? pick : dm.locator('nav[aria-label="Tools"] button[title="Panels"]')).click({ timeout: 2_000 }).catch(() => undefined);
        await sleep(400);
        return null;
      });
      await applyFoot(sheet).waitFor();
      const apply = sheet.getByRole("button", { name: /^Apply/ }).first();
      if (view.height < 800) await atPageEnd(apply, `the group save in Dice at ${view.width} x ${view.height}`);
      else {
        await flush(applyFoot(sheet), `the group save in Dice at ${view.width} x ${view.height}`);
        await wholeIn(sheet, { Apply: apply }, `the group save in Dice at ${view.width} x ${view.height}`);
      }
      await shots.take(dm, `fe15-foot-2-dice-${view.width}`);
      await sheet.getByRole("button", { name: "Close Dice" }).click();
    }
    await dm.setViewportSize({ width: 1280, height: 2000 });
    // From an area over one goblin.
    const templateId = uuidv7();
    await ops.send({ t: "template.create", template: { id: templateId, sceneId: run.sceneId, shape: "sphere", size: 5, origin: { x: 6.5, y: 4.5, z: 0 }, yaw: 0, includeOrigin: true, color: "#e5484d", label: "Cinders", ownerId: dmSocket.you!.memberId, visibility: "all" } });
    await openSideTab(dm, "Areas");
    const areas = dm.getByRole("tabpanel", { name: sideTabName("Areas") });
    await areas.getByRole("button", { name: /^Save and damage/ }).first().click();
    // The open save asks first: it holds no rolls, so it may go.
    const replace = areas.getByRole("button", { name: /^Discard/ });
    await waitFor("the area's save or its question", async () => ((await replace.count()) + (await areas.getByRole("radiogroup", { name: "What they roll" }).count()) > 0 ? true : null));
    if ((await areas.getByRole("radiogroup", { name: "What they roll" }).count()) === 0) {
      await pressSettled();
      await replace.first().click();
    }
    await areas.getByRole("radiogroup", { name: "What they roll" }).getByRole("radio", { name: "No save" }).check({ force: true });
    const damage = areas.getByLabel("Damage", { exact: true });
    await damage.fill("10");
    await damage.blur();
    await applyFoot(areas).waitFor();
    await shots.take(dm, "fe15-foot-2-areas");
    await applyAtFoot(applyFoot(areas), "the group save in Areas");
    await ops.send({ t: "template.delete", templateId });
    await dm.setViewportSize({ width: 1280, height: 800 });
  });

  test("4. a phone's sheet: the Log at its normal height and full screen, upright, at 100% and 130%", async () => {
    for (const scale of [1, 1.3]) {
      await setUp(pat, { width: 390, height: 844, scale });
      const sheet = await logSheet(pat);
      await flush(sheet.locator("form").last(), `the Log's sheet at ${scale * 100}%`);
      await sheet.getByRole("button", { name: "Expand sheet" }).focus();
      await pat.keyboard.press("Enter");
      await waitFor("the sheet full", async () => ((await sheet.getAttribute("aria-modal")) === "true" ? true : null));
      await flush(sheet.locator("form").last(), `the Log full screen at ${scale * 100}%`);
      await shots.take(pat, `stickyfoot-phone-full-${scale * 100}`);
    }
  });

  test("5. the very short sheet: a phone on its side at 480 x 320, 130%", async () => {
    await setUp(pat, { width: 480, height: 320, scale: 1.3 });
    const sheet = await logSheet(pat);
    assert.equal(await sheet.getAttribute("aria-modal"), "true", "the very short mode covers the screen");
    await flush(sheet.locator("form").last(), "the Log in the very short sheet");
    await shots.take(pat, "stickyfoot-very-short");
  });

  test("5b. a pane too short for a line over the composer, a phone on its side at 115% and 130% and a small one with a notice over Chat: it opens with its newest line whole over the field, and the field and Send are a scroll away", async () => {
    const NEWEST = "The last torch goes out.";
    await ops.send({ t: "log.chat", text: NEWEST });
    for (const view of [
      { width: 844, height: 390, scale: 1.15 },
      { width: 844, height: 390, scale: 1.3 },
      { width: 667, height: 375, scale: 1.3 },
      { width: 320, height: 568, scale: 1.3 },
    ]) {
      const where = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await setUp(pat, view);
      if (view.width < view.height) await pat.locator("[data-rvtt-next-step]").waitFor();
      const sheet = await logSheet(pat);
      const row = (text: string) => sheet.getByRole("listitem").filter({ hasText: text });
      await sheet.getByText(NEWEST).last().waitFor({ state: "attached" });
      await overField(sheet, row(NEWEST), `${where}, as it opens`);
      await shots.take(pat, `stickyfoot-short-${view.width}-${Math.round(view.scale * 100)}`);
      const message = sheet.getByLabel("Message", { exact: true });
      const send = sheet.getByRole("button", { name: "Send", exact: true });
      const body = sheet.locator("[data-pane-body]");
      const toFoot = () => body.evaluate((node) => ((node as unknown as El).scrollTop = (node as unknown as El).scrollHeight));
      await toFoot();
      await wholeIn(body, { Message: message, Send: send }, `${where}, scrolled down`);
      await shots.take(pat, `stickyfoot-short-${view.width}-${Math.round(view.scale * 100)}-field`);
      // A line that comes while the reader is at the field moves it nowhere.
      const before = (await message.boundingBox())!.y;
      const meanwhile = `The lamp dims at ${where}.`;
      await ops.send({ t: "log.chat", text: meanwhile });
      await sheet.getByText(meanwhile).waitFor({ state: "attached" });
      await waitFor("the field in its place", async () => (Math.abs((await message.boundingBox())!.y - before) <= 1 ? true : null)).catch(() => assert.fail(`${where}: the line moved the field`));
      // Back up at the lines, the newest comes into view whole. A browser tells of a scroll a frame later, and a line that beat it would find the reader at the field.
      await body.evaluate(async (node) => {
        (node as unknown as El).scrollTop -= 40;
        const frame = () => new Promise((drawn) => (globalThis as unknown as { requestAnimationFrame(f: (at: unknown) => void): void }).requestAnimationFrame(drawn));
        await frame();
        await frame();
      });
      const next = `The lamp is out at ${where}.`;
      await ops.send({ t: "log.chat", text: next });
      await sheet.getByText(next).waitFor({ state: "attached" });
      await overField(sheet, row(next), `${where}, after a line came`);
      // Taken out again, so every size opens on the same line.
      await ops.send({ t: "log.chat", text: NEWEST });
      await sheet.getByRole("button", { name: "Close Chat" }).tap();
    }
  });

  test("6. nothing went wrong in the browsers", () => {
    for (const c of [dmConsole, patConsole]) assert.deepEqual(c.errors, [], `${c.label}'s console`);
  });
});
