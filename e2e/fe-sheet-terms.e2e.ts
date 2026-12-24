import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { barControl, ConsoleWatch, expandBar, OpSocket, openSideTab, pagePoint, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * What a word on the token window or the sheet means, and what the buttons
 * there and on the Ruler do, on the real server serving the production
 * build. Dana the DM uses a mouse at a desk and Pat taps on a phone. Pat
 * owns Morgan, whose token stands on the map beside a goblin's.
 * - st-1: at the desk PP opens its full name, number and meaning beside it, on the screen, and a second press, Escape and a key work as on any popover.
 * - st-2: on the phone PP opens the same, and its press is as tall as a fingertip on a line no taller for it.
 * - st-2b: at 130% on a small phone upright and sideways PP's popover stays on the screen, off PP and its number, and scrolls where it is short of room.
 * - st-3: the window's What these do lists the buttons that show, for Pat and for the DM, and the resting strip has none, nor has a goblin's window on Pat's phone, whose Multi-select could change nothing.
 * - st-4: the sheet's Init and Range rings say what they are.
 * - st-5: the Ruler's What these do tells only the DM what their own ruler does with no way around.
 * - st-6: an opened stat block says what a shape gives.
 * - st-7: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus ninety-eight, one file
 * after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 98;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-sheet-terms-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const BOUNDS = { w: 12, h: 10 };

const PP_MEANS = "What the DM checks a hidden creature or trap against when this creature is not searching. Usually 10 plus its Wisdom (Perception) bonus.";
const OWN_RULER = "Where there is no way around, your own ruler goes through the wall until you share it.";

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
  roomName: `E2E fe terms ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  patId: "",
  morgan: uuidv7(),
  morganToken: { id: uuidv7(), x: 6, y: 3 },
  goblin: { id: uuidv7(), x: 7, y: 3 },
};

type Box = { x: number; y: number; width: number; height: number };

async function boxOf(l: Locator, what: string): Promise<Box> {
  const box = await l.boundingBox();
  assert.ok(box, `${what} has no box`);
  return box;
}

/** Holds a popover to the window, whole. */
async function onScreen(page: Page, pop: Locator, what: string): Promise<Box> {
  const box = await boxOf(pop, what);
  const size = page.viewportSize()!;
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, `${what} leaves the ${size.width} x ${size.height} window: ${JSON.stringify(box)}`);
  return box;
}

/** Holds a term's popover above or below its word and number, never over them. */
async function clearOfWords(term: Locator, box: Box, what: string): Promise<void> {
  const words = await boxOf(term.locator("> span"), `${what}'s words`);
  assert.ok(box.y >= words.y + words.height || box.y + box.height <= words.y, `${what}'s popover, ${box.y} to ${box.y + box.height}, covers its words, ${words.y} to ${words.y + words.height}`);
}

/** Pat's phone at a size and an interface size, loaded anew. */
async function phoneAt(size: { width: number; height: number }, scale: number): Promise<void> {
  await pat.setViewportSize(size);
  await pat.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await pat.reload();
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await pat.locator(".konvajs-content").first().waitFor();
}

/** Morgan's PP in the expanded window on Pat's phone, with More stats open where it holds the number. */
async function morgansPp(): Promise<Locator> {
  const bar = await windowOf(pat, "Morgan", run.morganToken);
  await expandBar(bar);
  const pp = bar.getByRole("button", { name: "PP 11, Passive Perception", exact: true });
  const more = bar.getByRole("button", { name: "More stats", exact: true });
  if (!(await pp.isVisible()) && (await more.isVisible())) await more.tap();
  await pp.waitFor();
  return pp;
}

/** A token's window from a press on it. */
async function windowOf(page: Page, name: string, at: { x: number; y: number }): Promise<Locator> {
  const bar = page.getByRole("dialog", { name: `${name} actions` });
  if (await bar.isVisible()) return bar;
  const p = await pagePoint(page, BOUNDS, { x: at.x + 0.5, y: at.y + 0.5 });
  if (page === pat) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
  await bar.waitFor();
  return bar;
}

/** The names What these do lists, in its order. */
function listed(pop: Locator): Promise<string[]> {
  return pop.locator("dt").allTextContents();
}

async function gone(pop: Locator, how: string): Promise<void> {
  await waitFor(`the popover closed by ${how}`, async () => ((await pop.count()) === 0 ? true : null), 5_000);
}

async function join(): Promise<void> {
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
  run.sceneId = dmSocket.state!.meta.playerSceneId!;

  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  run.patId = ((await done.json()) as { member: { id: string } }).member.id;

  const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
  const actor = { hp: { cur: 10, max: 10, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: BOUNDS, fogEnabled: false } });
  await ops.send({ t: "character.create", character: { id: run.morgan, name: "Morgan", size: "medium", ownerIds: [run.patId], actor } } as never);
  const abilities = { str: 10, dex: 14, con: 12, int: 10, wis: 13, cha: 8 };
  await ops.send({ t: "character.update", characterId: run.morgan, patch: { level: 3, stats: { abilities, saves: ["int", "wis"], skills: {}, adjust: {}, defenses: {}, rolls: [] } } } as never);
  await ops.send({ t: "token.create", token: { ...run.morganToken, sceneId: run.sceneId, kind: "pc", name: "Morgan", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.morgan } } } as never);
  await ops.send({ t: "token.create", token: { ...run.goblin, sceneId: run.sceneId, kind: "monster", name: "Goblin", size: "small", visibility: "all", disposition: "hostile", actor: { inline: { ...actor, ac: 15, passivePerception: 9 } } } } as never);

  await pat.goto(`${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("both tokens on Pat's phone", () => (patSocket.state?.tokens[run.morganToken.id] && patSocket.state.tokens[run.goblin.id] ? true : null));
  await pat.locator(".konvajs-content").first().waitFor();
}

describe("fe-sheet-terms: what the words mean and what the buttons do", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    dmConsole.attach(dm);
    patConsole.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
    await join();
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error("errors", dmConsole.errors, patConsole.errors);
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

  test("st-1. at the desk PP opens its full name, number and meaning beside it, whole on the screen, and closes as any popover does", async () => {
    const bar = await windowOf(dm, "Goblin", run.goblin);
    const pp = bar.getByRole("button", { name: "PP 9, Passive Perception", exact: true });
    const pop = dm.getByRole("dialog", { name: "Passive Perception 9", exact: true });
    await pp.click();
    await pop.waitFor();
    assert.equal(await pop.innerText().then((t) => t.replace(/\s*\n\s*/g, "|").trim()), `Passive Perception 9|${PP_MEANS}`);
    const word = await boxOf(pp, "PP");
    const box = await onScreen(dm, pop, "PP's popover");
    assert.ok(box.x < word.x + word.width && box.x + box.width > word.x, "the popover does not stand by its word");
    await clearOfWords(pp, box, "PP");
    await shots.take(dm, "st-1-pp-desk");
    await pp.click();
    await gone(pop, "a second press");

    await pp.focus();
    await dm.keyboard.press("Enter");
    await pop.waitFor();
    await dm.keyboard.press("Escape");
    await gone(pop, "Escape");
    assert.ok(await bar.isVisible(), "Escape closed the window with the popover");
    assert.ok(await pp.evaluate((el) => (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement === el), "Escape left focus off PP");
  });

  test("st-2. on the phone PP opens the same, and its press is as tall as a fingertip on a line no taller for it", async () => {
    const pp = await morgansPp();
    const bar = await windowOf(pat, "Morgan", run.morganToken);
    const press = await boxOf(pp, "PP");
    assert.ok(press.height >= 43.5, `PP's press is ${press.height} px tall`);
    const speed = await boxOf(bar.getByRole("img", { name: "Speed 30 ft", exact: true }), "the speed");
    const words = await boxOf(pp.locator("> span"), "PP's words");
    assert.ok(Math.abs(words.height - speed.height) < 1 && speed.height < 30, `PP's words are ${words.height} px tall beside the speed's ${speed.height}`);
    await pp.tap();
    const pop = pat.getByRole("dialog", { name: "Passive Perception 11", exact: true });
    await pop.waitFor();
    assert.ok((await pop.innerText()).includes(PP_MEANS));
    await clearOfWords(pp, await onScreen(pat, pop, "PP's popover on the phone"), "PP");
    await shots.take(pat, "st-2-pp-phone");
    await pat.keyboard.press("Escape");
    await gone(pop, "Escape");
  });

  test("st-2b. at 130% on a small phone, upright and sideways, PP's popover stays on the screen and off PP and its number", async () => {
    for (const size of [{ width: 320, height: 568 }, { width: 667, height: 375 }]) {
      const at = `${size.width} x ${size.height} at 130%`;
      await phoneAt(size, 1.3);
      const pp = await morgansPp();
      await pp.scrollIntoViewIfNeeded();
      await pp.tap();
      const pop = pat.getByRole("dialog", { name: "Passive Perception 11", exact: true });
      await pop.waitFor();
      const box = await onScreen(pat, pop, `PP's popover at ${at}`);
      await clearOfWords(pp, box, `PP at ${at}`);
      assert.ok(box.height >= 44, `at ${at} the popover is ${box.height} px tall`);
      await shots.take(pat, `st-2b-pp-${size.width}x${size.height}-130`);
      await pat.keyboard.press("Escape");
      await gone(pop, "Escape");
    }
    await phoneAt(PHONE, 1);
  });

  test("st-3. What these do lists the buttons that show and no others, and the resting strip has none", async () => {
    for (const [page, name, at] of [
      [pat, "Morgan", run.morganToken],
      [dm, "Goblin", run.goblin],
    ] as const) {
      const bar = await windowOf(page, name, at);
      await expandBar(bar);
      const open = await barControl(bar, "What these do, token buttons");
      await open.scrollIntoViewIfNeeded();
      await open.click();
      const pop = page.getByRole("dialog", { name: "What these do", exact: true });
      await pop.waitFor();
      const shown: string[] = [];
      // Elevation stands over the buttons as a word and its stepper.
      if ((await bar.getByRole("button", { name: /^Elevation plus/ }).count()) > 0) shown.push("Elevation");
      for (const button of ["Multi-select", "Attach", "Place freely"]) {
        const name = new RegExp(`^${button}`);
        if ((await bar.getByRole("button", { name }).or(bar.getByRole("switch", { name })).count()) > 0) shown.push(button);
      }
      assert.ok(shown.includes("Multi-select"), `${name}'s window shows no Multi-select`);
      assert.deepEqual([...(await listed(pop))].sort(), [...shown].sort(), `${name}'s list`);
      assert.equal(await pop.getByText(`${page === pat ? "Tap more of your own tokens" : "Click more tokens"}, then move or change them together. Locked tokens stay where they are, and objects take no conditions.`, { exact: true }).count(), 1, "the pointer's word");
      await onScreen(page, pop, "What these do");
      await shots.take(page, `st-3-what-these-do-${name.toLowerCase()}`);
      await page.keyboard.press("Escape");
      await gone(pop, "Escape");
    }
    const bar = await windowOf(pat, "Morgan", run.morganToken);
    if ((await bar.getAttribute("data-bar-state")) === "expanded") {
      await bar.getByRole("button", { name: "Collapse", exact: true }).tap();
      await waitFor("Morgan's strip at rest", async () => ((await bar.getAttribute("data-bar-state")) === "rest" ? true : null), 5_000);
      assert.equal(await bar.getByRole("button", { name: /^What these do/ }).count(), 0, "the resting strip offers What these do");
    }
    await bar.getByRole("button", { name: "Close", exact: true }).first().tap();

    const goblin = await windowOf(pat, "Goblin", run.goblin);
    await expandBar(goblin);
    await goblin.getByRole("switch", { name: /^Multi-select/ }).waitFor();
    assert.equal(await goblin.getByRole("button", { name: /^What these do/ }).count(), 0, "the goblin's window promises Pat a change");
    await goblin.getByRole("button", { name: "Close", exact: true }).first().tap();
  });

  test("st-4. the sheet's Init and Range rings say what they are", async () => {
    await openSideTab(dm, "Characters");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Characters") });
    const heading = panel.locator("[data-creature-heading]").filter({ hasText: "Morgan" });
    const opener = panel.locator(`[data-opener="character:${run.morgan}"]`);
    await heading.or(opener).first().waitFor();
    if ((await heading.count()) === 0) await opener.click();
    await heading.waitFor();

    await panel.getByRole("button", { name: "Init +2, Initiative", exact: true }).click();
    const init = dm.getByRole("dialog", { name: "Initiative +2", exact: true });
    await init.waitFor();
    assert.ok((await init.innerText()).includes("When a creature rolls for its place in the turn order, this is added to the d20."));
    await clearOfWords(panel.getByRole("button", { name: "Init +2, Initiative", exact: true }), await onScreen(dm, init, "Init's popover"), "Init");
    await dm.keyboard.press("Escape");
    await gone(init, "Escape");

    await dm.keyboard.press("Escape");
    const bar = await windowOf(dm, "Goblin", run.goblin);
    await (await barControl(bar, "Details")).click();
    const token = dm.getByRole("tabpanel", { name: "Token", exact: true });
    await openGroup(token, "Position");
    const rings = token.getByRole("button", { name: "Range rings", exact: true });
    await rings.scrollIntoViewIfNeeded();
    assert.equal(await token.getByRole("heading", { name: "Range rings", exact: true }).count(), 1, "the heading lost its name");
    await rings.click();
    const pop = dm.getByRole("dialog", { name: "Range rings", exact: true });
    await pop.waitFor();
    assert.ok((await pop.innerText()).includes("Outlines around the token that show how far a distance reaches, such as a spell's range."));
    // The heading's capitals are the heading's alone.
    assert.equal(await pop.locator("strong").evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { textTransform: string } }).getComputedStyle(el).textTransform), "none");
    await clearOfWords(rings, await onScreen(dm, pop, "Range rings' popover"), "Range rings");
    await shots.take(dm, "st-4-range-rings");
    await dm.keyboard.press("Escape");
    await gone(pop, "Escape");
  });

  test("st-5. the Ruler's What these do says what Straight, Walking and Keep do, and tells only the DM what their own ruler does with no way around", async () => {
    for (const page of [dm, pat]) {
      const who = page === dm ? "the DM" : "Pat";
      if (page === dm) {
        await page.keyboard.press("Escape");
        await page.keyboard.press("r");
      } else await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Ruler/ }).tap();
      const row = page.getByRole("toolbar", { name: "Ruler options" });
      await row.waitFor();
      const chip = row.getByRole("button", { name: "What these do", exact: true });
      // A phone's row has no room for it, so it waits behind ⋯, where its meanings stand open.
      if (await chip.isVisible()) await chip.click();
      else await row.getByRole("button", { name: "More options", exact: true }).click();
      const pop = page.getByRole("dialog").filter({ has: page.locator('[data-meaning="walking"]') });
      await pop.waitFor();
      assert.deepEqual(await listed(pop), ["Straight", "Walking", "Keep"], who);
      assert.equal((await pop.innerText()).includes(OWN_RULER), page === dm, `${who} and the sentence on their own ruler`);
      await onScreen(page, pop, `the Ruler's What these do for ${who}`);
      await shots.take(page, `st-5-ruler-${page === dm ? "dm" : "pat"}`);
      await page.keyboard.press("Escape");
      await gone(pop, "Escape");
    }
    await dm.keyboard.press("v");
  });

  test("st-6. an opened stat block says what a shape gives", async () => {
    await openSideTab(dm, "Characters");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Characters") });
    const opener = panel.locator(`[data-opener="character:${run.morgan}"]`);
    const heading = panel.locator("[data-creature-heading]").filter({ hasText: "Morgan" });
    await heading.or(opener).first().waitFor();
    if ((await heading.count()) === 0) await opener.click();
    await openGroup(panel, "Stat block");
    await panel.getByText("A shape gives the character a creature's AC, Speed and attacks, for Wild Shape or Polymorph. HP stay the character's own.", { exact: true }).waitFor();
  });

  test("st-7. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
