import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { barControl, ConsoleWatch, namedId, openPage, OpSocket, openSideTab, pagePoint, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * The quick band: a creature's HP and spell slots at the top of the Token
 * panel and of a character's page (client/features/tokens/QuickBand.tsx),
 * on the real server serving the production build. Dana the DM has a
 * computer, Pat plays Lirael on a phone and then at a desk, and Jake only
 * rolls. Lirael is a wizard of level 3 with a stat block, Sage one of level
 * 17 with nine levels of slots and Temporary HP, and Kess is Sage's build at
 * 0 HP, dying.
 * - qb-1: the band stands under the name on both surfaces, over the stat block, with the token window whole beside it.
 * - qb-2: it keeps its place as the panel scrolls, and nothing shows over it, before a roll and after one.
 * - qb-3: its height at every measured size, where it sticks and where it scrolls away, and its alignment.
 * - qb-4: the line of rolled amounts, its height, and a mixed roll used from it.
 * - qb-5: two panels in an even split, where neither band sticks.
 * - qb-6: the search, Tab and Stat block land clear of it.
 * - qb-7: focus after Revive and Mark dead, with the band stuck and not.
 * - qb-8: digits and a player's Apply to chip go to the token window, never to the band.
 * - qb-9: a slot spent from its menu.
 * - qb-10: on a phone, typing in the stuck band as the keyboard takes the panel's room moves nothing.
 * - qb-11: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred, one file after
 * another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 100;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-sheet-band-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

type View = { width: number; height: number; scale: number };
const DESK: View = { width: 1440, height: 900, scale: 1 };
const TABLET: View = { width: 1180, height: 820, scale: 1 };
const PHONE: View = { width: 390, height: 844, scale: 1 };
const viewName = (v: View) => `${v.width}x${v.height}-${Math.round(v.scale * 100)}`;

const BOUNDS = { w: 16, h: 10 };
/** The band at rest: the HP line, the modes and the field, and the same with the slots button on a line of its own. */
const ONE_LINE_PX = 151;
const WRAPPED_PX = 177;
/** With the line of rolled amounts under the field. */
const FIGHT_PX = 199;
const FIGHT_WRAPPED_PX = 227;

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let jakeContext: BrowserContext;
let dm: Page;
let pat: Page;
let ops: OpSocket;
let jakeOps: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

type Hero = { name: string; character: string; token: string; x: number; y: number };
const hero = (name: string, x: number, y: number): Hero => ({ name, character: uuidv7(), token: uuidv7(), x, y });

const run = {
  roomId: "",
  roomName: `E2E fe sheet band ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  sceneId: "",
  patId: "",
  lirael: hero("Lirael", 3, 7),
  sage: hero("Sage", 7, 7),
  kess: hero("Kess", 11, 7),
  goblin: { id: uuidv7(), x: 13, y: 3 },
};

/** The parts of a page's elements the checks read, typed here since the e2e files are built without the DOM's types. */
type Rect = { top: number; bottom: number; left: number; right: number; width: number; height: number };
type El = {
  offsetHeight: number;
  clientHeight: number;
  scrollHeight: number;
  scrollTop: number;
  style: Record<string, string>;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): Rect;
  closest(selector: string): El | null;
  querySelector(selector: string): El | null;
  querySelectorAll(selector: string): Iterable<El>;
  contains(other: El | null): boolean;
  ownerDocument: { activeElement: El | null; elementFromPoint(x: number, y: number): El | null };
};

const ABILITIES = { str: 8, dex: 14, con: 12, int: 17, wis: 13, cha: 10 };
const STATS = { abilities: ABILITIES, saves: ["int", "wis"], skills: {}, adjust: {}, defenses: {}, rolls: [] };
function actor(cur: number, max: number, over: Record<string, unknown> = {}) {
  return { hp: { cur, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 13, senses: "Darkvision 60 ft.", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...over };
}

const bandOf = (panel: Locator) => panel.locator("[data-quick-band]");
const windowOf = (page: Page, name: string) => page.getByRole("dialog", { name: `${name} actions` });
/** The Token tab from 900 px up, the Token sheet below. Exact, since the panel's Token settings group is a region of its own. */
const tokenPanel = (page: Page) => page.getByRole("tabpanel", { name: "Token", exact: true }).or(page.getByRole("region", { name: "Token", exact: true }));
const hpField = (scope: Locator) => scope.getByRole("textbox", { name: "HP change", exact: true });

type Band = { sticks: boolean; height: number; room: number; wrapped: boolean; amounts: number; top: number; paneTop: number; scrolled: number };

/** The band as drawn: heights in layout px, places in the page's. `amounts` counts the lines its rolled amounts take. */
function measured(panel: Locator): Promise<Band> {
  return bandOf(panel).evaluate((node) => {
    const el = node as unknown as El;
    const pane = el.closest("[data-pane-body]")!;
    const vitals = el.querySelector("[data-hp-vitals]")!;
    const slots = vitals.closest("[data-quick-band]")!.querySelector('button[aria-haspopup="menu"]');
    const buttons = [...el.querySelectorAll("[data-hp-amounts] button")];
    return {
      sticks: el.getAttribute("data-quick-band") === "sticks",
      height: el.offsetHeight,
      room: pane.clientHeight,
      wrapped: slots !== null && slots.getBoundingClientRect().top >= vitals.getBoundingClientRect().bottom - 1,
      amounts: new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size,
      top: el.getBoundingClientRect().top,
      paneTop: pane.getBoundingClientRect().top,
      scrolled: pane.scrollTop,
    };
  });
}

/** Scrolls the panel `panel`'s body to `top`, in its own px, and waits for the frame. */
async function scrollTo(panel: Locator, top: number): Promise<void> {
  await bandOf(panel).evaluate((node, y) => {
    (node as unknown as El).closest("[data-pane-body]")!.scrollTop = y;
  }, top);
  await panel.page().waitForTimeout(150);
}

/** What stands on the page just over the band's top edge, inside the panel: "strip", "header", "nothing" where the band touches the panel's top, else what shows through. */
function overBand(panel: Locator): Promise<string> {
  return bandOf(panel).evaluate((node) => {
    const el = node as unknown as El;
    const pane = el.closest("[data-pane-body]")!;
    const box = el.getBoundingClientRect();
    if (box.top - pane.getBoundingClientRect().top < 2) return "nothing";
    const hit = el.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top - 2);
    if (!hit) return "no element";
    if (hit.closest("[data-block-header]")) return "header";
    return hit.getAttribute("aria-hidden") === "true" && hit.closest("[data-creature-header]") === null ? "strip" : `shows ${hit.getAttribute("aria-label") ?? "the sheet"}`;
  });
}

/** Whether the top of `target` stands at or under the band's foot, or the panel's own top where the band does not stick. */
async function clearOfBand(panel: Locator, target: Locator, what: string): Promise<void> {
  await waitFor(`${what} clear of the band`, async () => {
    const box = await target.boundingBox();
    const band = await bandOf(panel).boundingBox();
    assert.ok(box && band, `${what} has no box`);
    return box.y >= band.y + band.height - 1 ? true : null;
  }, 4_000);
}

const lastLoad = new Map<Page, number>();
/** Apart enough that the server's limit on one session's requests never holds a load back. */
const LOAD_GAP_MS = 3_500;

/** Loads the room at a size and interface scale, with every group as a fresh device has it. */
async function at(page: Page, view: View): Promise<void> {
  const since = Date.now() - (lastLoad.get(page) ?? 0);
  if (since < LOAD_GAP_MS) await page.waitForTimeout(LOAD_GAP_MS - since);
  lastLoad.set(page, Date.now());
  await page.setViewportSize({ width: view.width, height: view.height });
  await page.evaluate((scale) => {
    const store = (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void; removeItem(k: string): void } }).localStorage;
    store.setItem("rvtt.uiScale", String(scale));
    store.setItem("rvtt.rollAnimation", "off");
    for (const key of ["rvtt.tokenPanelFolds", "rvtt.sidePanel", "rvtt.sidePanelSplit"]) store.removeItem(key);
  }, view.scale);
  await openPage(page, `${server.origin}/r/${run.roomId.slice(0, 4)}-${run.roomId.slice(4)}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** Taps a token, and waits for its window. */
async function openWindow(page: Page, who: { x: number; y: number }, name: string): Promise<Locator> {
  await page.keyboard.press("Escape");
  const fit = page.getByRole("button", { name: "Fit the map to the screen" });
  if ((await fit.count()) > 0 && (await fit.isVisible())) {
    await fit.click();
    await page.waitForTimeout(300);
  }
  const p = await pagePoint(page, BOUNDS, { x: who.x + 0.5, y: who.y + 0.5 });
  await page.mouse.click(p.x, p.y);
  const bar = windowOf(page, name);
  await bar.waitFor();
  return bar;
}

/** A creature's Token panel, through Details in its window. */
async function panelOf(page: Page, who: { x: number; y: number }, name: string): Promise<Locator> {
  const bar = await openWindow(page, who, name);
  await (await barControl(bar, "Details")).click();
  const panel = tokenPanel(page);
  await panel.locator("[data-creature-heading]").filter({ hasText: name }).first().waitFor();
  await bandOf(panel).waitFor();
  return panel;
}

/** A character's page in the Characters panel of a desk. */
async function pageOf(page: Page, who: Hero): Promise<Locator> {
  await openSideTab(page, "Characters");
  const panel = page.getByRole("tabpanel", { name: sideTabName("Characters") });
  const heading = panel.locator("[data-creature-heading]").filter({ hasText: who.name });
  const opener = panel.locator(`[data-opener="character:${who.character}"]`);
  await heading.or(opener).first().waitFor();
  if ((await heading.count()) === 0) await opener.click();
  await heading.waitFor();
  return panel;
}

function hpOf(who: Hero) {
  return dmSocket.state!.characters[who.character]!.actor.hp;
}

/** One roll of two damage types, as a spell of both sends: 11 to 20, so its button has its usual width and Lirael stands after it. */
async function mixedRoll(socket: OpSocket, spell: string): Promise<number> {
  const seen = (dmSocket.state?.log ?? []).length;
  const tag = uuidv7();
  await socket.send({ t: "dice.roll", tag, to: "all", rolls: [{ formula: "2d4+8", label: `${spell} damage, Fire` }, { formula: "1d4", label: `${spell} damage, Cold` }] } as never);
  const line = await waitFor("the roll's line", () => (dmSocket.state?.log ?? []).slice(seen).find((e) => e.data?.type === "dice" && e.data.tag === tag) ?? null);
  const data = line.data as { rolls: { total: number }[] };
  return data.rolls.reduce((n, r) => n + r.total, 0);
}

/** Dana's and Jake's newest rolls, each of two damage types, which every HP entry then offers. */
async function twoRolls(): Promise<{ dana: number; jake: number }> {
  return { jake: await mixedRoll(jakeOps, "Fireball"), dana: await mixedRoll(ops, "Ice Storm") };
}

function isFocused(target: Locator): Promise<boolean> {
  return target.evaluate((node) => node === ((node as unknown as El).ownerDocument.activeElement as unknown));
}

function focusWords(page: Page): Promise<string> {
  return page.evaluate(() => {
    const a = (globalThis as unknown as { document: { activeElement: { tagName: string; outerHTML: string } | null } }).document.activeElement;
    return a ? a.outerHTML.slice(0, 160) : "nothing";
  });
}

async function focusOn(target: Locator, what: string): Promise<void> {
  await waitFor(what, async () => ((await target.count()) > 0 && (await isFocused(target)) ? true : null), 4_000).catch(async (err: unknown) => {
    throw new Error(`${String(err)}: focus is on ${await focusWords(target.page())}`);
  });
}

/** Picks a search result by its id. */
async function search(page: Page, text: string, id: string): Promise<void> {
  await page.keyboard.press("Control+k");
  const field = page.locator("[data-search-field]");
  await field.waitFor();
  await field.fill(text);
  const row = page.locator(`[data-search-row="${id}"]`);
  await row.waitFor();
  await row.click();
  await page.locator("dialog[data-search-sheet]").waitFor({ state: "detached" });
}

const opsSent = (watch: SocketWatch, from: number, t: string) => watch.sent.slice(from).filter((m) => m.includes(`"t":"${t}"`));

async function joinAs(context: BrowserContext, name: string, color: string): Promise<{ id: string; cookie: string }> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  const { member } = (await done.json()) as { member: { id: string } };
  return { id: member.id, cookie: await cookieOf(context) };
}

async function cookieOf(context: BrowserContext): Promise<string> {
  return (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
}

async function setTheRoom(): Promise<void> {
  await dm.goto(`${server.origin}/`);
  await dm.getByLabel("Room name").fill(run.roomName);
  await dm.getByLabel("Your name").fill("Dana the DM");
  run.password = await dm.getByLabel("Player password").inputValue();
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

  run.patId = (await joinAs(patContext, "Pat", "#30a46c")).id;
  const jake = await joinAs(jakeContext, "Jake", "#e5484d");
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(dmContext) });
  jakeOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: jake.cookie });

  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: BOUNDS, fogEnabled: false } });
  const heroes = [
    { who: run.lirael, level: 3, ownerIds: [run.patId], actor: actor(21, 27) },
    { who: run.sage, level: 17, ownerIds: [], actor: actor(104, 127, { hp: { cur: 104, max: 127, temp: 15 } }) },
    { who: run.kess, level: 17, ownerIds: [], actor: actor(0, 127, { life: "dying" }) },
  ];
  for (const h of heroes) {
    await ops.send({ t: "character.create", character: { id: h.who.character, name: h.who.name, size: "medium", ownerIds: h.ownerIds, actor: h.actor, level: h.level, stats: STATS } } as never);
    await ops.send({ t: "character.update", characterId: h.who.character, patch: { classes: [{ id: "wizard", level: h.level }], level: h.level } } as never);
    await ops.send({ t: "token.create", token: { id: h.who.token, sceneId: run.sceneId, kind: "pc", name: h.who.name, size: "medium", x: h.who.x, y: h.who.y, visibility: "all", disposition: "ally", actor: { ref: h.who.character } } } as never);
  }
  await ops.send({ t: "token.create", token: { id: run.goblin.id, sceneId: run.sceneId, kind: "monster", name: "Goblin", size: "medium", x: run.goblin.x, y: run.goblin.y, visibility: "all", disposition: "hostile", actor: { inline: actor(10, 10, { srdId: "goblin-warrior" }) } } } as never);
  await waitFor("the room in the DM's view", () => (dmSocket.state?.tokens[run.goblin.id] ? true : null));
}

describe("fe-sheet-band: HP and spell slots at the top of a creature's panel", { concurrency: false, timeout: 1_200_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK, reducedMotion: "reduce" });
    patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce" });
    jakeContext = await browser.newContext();
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    dmConsole.attach(dm);
    patConsole.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
    await setTheRoom();
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error("errors", dmConsole.errors, patConsole.errors);
    ops?.close();
    jakeOps?.close();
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

  test("qb-1. the band stands right under the name on the Token panel and on her page, over the stat block, and the token window keeps its own HP and entry", async () => {
    await at(dm, TABLET);
    const panel = await panelOf(dm, run.lirael, "Lirael");
    const order = async (scope: Locator) => {
      const tops = await Promise.all([scope.locator("[data-creature-header]").first(), bandOf(scope), scope.getByRole("button", { name: "Stat block", exact: true })].map(async (l) => (await l.boundingBox())!.y));
      assert.deepEqual([...tops].sort((a, b) => a - b), tops, `the name, the band, then the stat block: ${tops.join(", ")}`);
    };
    await order(panel);
    assert.match((await bandOf(panel).innerText()).replace(/\s+/g, " "), /^21 \/ 27/);
    const slots = bandOf(panel).getByRole("button", { name: "Slots 4, 2, left by level. Use a spell slot", exact: true });
    assert.equal((await slots.innerText()).trim(), "Slots 4, 2");

    const bar = windowOf(dm, "Lirael");
    assert.ok(await bar.isVisible(), "Details closed the window at a desk");
    assert.match((await bar.innerText()).replace(/\s+/g, " "), /21/, "the window's own HP");
    assert.equal(await hpField(bar).count(), 1, "the window's own entry");
    await openGroup(panel, "Combat");
    assert.equal(await hpField(panel).count(), 1, "one entry in the panel");
    assert.equal(await panel.locator("[data-hp-vitals]").count(), 1, "one HP line in the panel");
    await shots.take(dm, "qb-1-token-panel");

    const sheet = await pageOf(dm, run.lirael);
    await order(sheet);
    // Whatever a page puts between the name and the stat block, such as a new character's first steps, stands under the band.
    const next = await bandOf(sheet).evaluate((node) => {
      const el = node as unknown as El & { parentElement: { children: Iterable<El> } };
      const boxes = [...el.parentElement.children].filter((c) => c.offsetHeight > 0 && c.getAttribute("aria-hidden") !== "true");
      return boxes.indexOf(el);
    });
    assert.equal(next, 1, "the band is not the first thing under the name");
    await shots.take(dm, "qb-1-character-page");
  });

  test("qb-2. at 1180 x 820 the band keeps its box as the panel scrolls to Uses, with nothing of the sheet over it, and rests right under the roll header after a roll", async () => {
    await at(dm, TABLET);
    const panel = await panelOf(dm, run.lirael, "Lirael");
    await openGroup(panel, "Combat");
    const start = await measured(panel);
    assert.equal(start.sticks, true, "the band does not stick at 1180 x 820");
    const uses = panel.getByRole("heading", { name: "Uses", exact: true }).first();
    await uses.evaluate((el) => (el as unknown as { scrollIntoView(o: unknown): void }).scrollIntoView({ block: "center" }));
    await dm.waitForTimeout(150);
    const down = await measured(panel);
    assert.ok(down.scrolled > 200, `the panel did not scroll: ${down.scrolled}`);
    assert.ok(await uses.isVisible());
    await scrollTo(panel, down.scrolled + 120);
    const further = await measured(panel);
    assert.ok(Math.abs(further.top - down.top) < 1 && further.height === down.height, `the band moved: ${JSON.stringify({ down, further })}`);
    assert.ok(["strip", "nothing"].includes(await overBand(panel)), `over the stuck band: ${await overBand(panel)}`);
    await shots.take(dm, "qb-2-scrolled");

    await scrollTo(panel, 0);
    if ((await panel.getByRole("button", { name: "Stat block", exact: true }).getAttribute("aria-expanded")) === "false") await openGroup(panel, "Stat block");
    await panel.getByRole("button", { name: /^Strength 8/ }).click();
    await dm.getByRole("menu", { name: "Strength rolls" }).getByRole("menuitem").first().click();
    const header = panel.locator("[data-block-header]");
    await header.waitFor();
    await scrollTo(panel, 400);
    const box = (await header.boundingBox())!;
    const under = await measured(panel);
    assert.ok(Math.abs(under.top - (box.y + box.height)) <= 1, `the band is not right under the roll header: ${JSON.stringify({ header: box, band: under })}`);
    assert.equal(await overBand(panel), "header");
    await shots.take(dm, "qb-2-under-header");
  });

  test("qb-3. at every measured size the band is at most 151 px, or 177 px with its slots button on a second line, sticks only where the panel has the room, and lines up", async () => {
    const seen: string[] = [];
    const off: string[] = [];
    const cases: { view: View; sticks: { Lirael: boolean; Sage?: boolean } }[] = [
      { view: DESK, sticks: { Lirael: true, Sage: true } },
      { view: { ...DESK, scale: 1.3 }, sticks: { Lirael: true, Sage: true } },
      { view: { ...DESK, scale: 2 }, sticks: { Lirael: false } },
      { view: TABLET, sticks: { Lirael: true, Sage: true } },
      { view: { ...TABLET, scale: 1.3 }, sticks: { Lirael: true, Sage: false } },
      { view: PHONE, sticks: { Lirael: false, Sage: false } },
      { view: { ...PHONE, scale: 1.3 }, sticks: { Lirael: false } },
      { view: { width: 320, height: 568, scale: 1 }, sticks: { Lirael: false } },
      { view: { width: 320, height: 568, scale: 1.3 }, sticks: { Lirael: false } },
      { view: { width: 844, height: 390, scale: 1 }, sticks: { Lirael: false } },
    ];
    for (const { view, sticks } of cases) {
      for (const [who, wants] of [[run.lirael, sticks.Lirael], [run.sage, sticks.Sage]] as const) {
        if (wants === undefined) continue;
        // Loaded for each, since the first one's window or sheet can lie over the second's token.
        await at(dm, view);
        const where = `${who.name} at ${viewName(view)}`;
        const panel = await panelOf(dm, who, who.name);
        const band = await measured(panel);
        seen.push(`${where}: ${band.height} px of ${band.room}${band.wrapped ? ", slots wrapped" : ""}`);
        if (band.height > (band.wrapped ? WRAPPED_PX : ONE_LINE_PX)) off.push(`${where}: the band is ${band.height} px`);
        if (band.sticks !== wants) off.push(`${where}: the band ${band.sticks ? "sticks" : "does not stick"} in ${band.room} px`);
        off.push(...alignmentLines(await measureAlignment(bandOf(panel)), where));
        const wide = await bandOf(panel).evaluate((node) => {
          const el = node as unknown as El & { scrollWidth: number; clientWidth: number };
          return el.scrollWidth - el.clientWidth;
        });
        if (wide > 1) off.push(`${where}: the band is ${wide} px wider than its panel`);
        if (!band.sticks) {
          await scrollTo(panel, 80);
          const down = await measured(panel);
          if (down.scrolled > 40 && band.top - down.top < 20) off.push(`${where}: a band that does not stick kept its place`);
        }
        await shots.take(dm, `qb-3-${who.name.toLowerCase()}-${viewName(view)}`);
      }
    }
    assert.deepEqual(off, [], `${off.join("\n")}\nMeasured:\n${seen.join("\n")}`);
  });

  test("qb-4. two rolled amounts and Crit stay on one line of the stuck band, and a mixed roll used from it keeps its types through Apply", async () => {
    const rolled = await twoRolls();
    const off: string[] = [];
    for (const { view, who } of [
      { view: { ...TABLET, scale: 1.3 }, who: run.lirael },
      { view: TABLET, who: run.lirael },
      { view: TABLET, who: run.sage },
      { view: TABLET, who: run.kess },
    ]) {
      const where = `${who.name} at ${viewName(view)}`;
      await at(dm, view);
      const panel = await panelOf(dm, who, who.name);
      await bandOf(panel).getByRole("button", { name: new RegExp(`^Use .*${rolled.jake}`) }).first().waitFor();
      const band = await measured(panel);
      if (!band.sticks) off.push(`${where}: the band does not stick`);
      if (band.amounts !== 1) off.push(`${where}: the amounts take ${band.amounts} lines`);
      if (band.height > (band.wrapped ? FIGHT_WRAPPED_PX : FIGHT_PX)) off.push(`${where}: the band is ${band.height} px`);
      const crit = bandOf(panel).getByRole("button", { name: "Critical Hit (two failed Death Saves)", exact: true });
      if ((await crit.count()) !== (who === run.kess ? 1 : 0)) off.push(`${where}: Crit shows ${await crit.count()} times`);
      off.push(...alignmentLines(await measureAlignment(bandOf(panel)), where));
      await shots.take(dm, `qb-4-${who.name.toLowerCase()}-${viewName(view)}`);
    }
    assert.deepEqual(off, [], off.join("\n"));

    const panel = await panelOf(dm, run.lirael, "Lirael");
    const amount = bandOf(panel).getByRole("button", { name: new RegExp(`^Use ${rolled.dana} \\(`) }).first();
    assert.doesNotMatch(await bandOf(panel).innerText(), /Cold/, "the types show before the amount is used");
    await amount.click();
    assert.equal(await hpField(bandOf(panel)).inputValue(), String(rolled.dana));
    await bandOf(panel).getByText(/Cold/i).first().waitFor();
    assert.equal((await measured(panel)).sticks, true, "the preview let the band go");
    await shots.take(dm, "qb-4-preview");
    const from = dmSocket.sent.length;
    const before = hpOf(run.lirael).cur;
    await bandOf(panel).getByRole("button", { name: "Apply", exact: true }).click();
    await waitFor("Lirael hurt", () => (hpOf(run.lirael).cur === before - rolled.dana ? true : null));
    const sent = opsSent(dmSocket, from, "actor.hp");
    assert.equal(sent.length, 1, "Apply sent other than once");
    assert.match(sent[0]!, /"type":"fire".*"type":"cold"/, "the op lost the roll's types");
    await ops.send({ t: "actor.hp", target: { characterId: run.lirael.character }, change: { kind: "set", cur: 21 } });
    await waitFor("Lirael back at 21", () => (hpOf(run.lirael).cur === 21 ? true : null));

    // Typed by hand, the preview under the field changes nothing about sticking either.
    await hpField(bandOf(panel)).fill("10 fire + 4 cold");
    await dm.waitForTimeout(200);
    assert.equal((await measured(panel)).sticks, true, "a typed amount let the band go");
    await hpField(bandOf(panel)).fill("");
  });

  test("qb-5. with two panels in an even split at 1440 x 900 neither band sticks, and one panel again brings it back", async () => {
    await at(dm, DESK);
    const token = await panelOf(dm, run.sage, "Sage");
    assert.equal((await measured(token)).sticks, true);
    const tabs = dm.getByRole("tablist", { name: "Panels" });
    const more = tabs.locator('[role="tab"][aria-haspopup="menu"]');
    const twoPanels = dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" });
    await more.click();
    await twoPanels.click();
    const paneBar = dm.locator("[data-pane-bar]");
    await paneBar.waitFor();
    await openSideTab(dm, "Token");
    if ((await paneBar.getByRole("button", { name: "Characters below", exact: true }).count()) === 0) {
      await paneBar.getByRole("button", { name: / below$/ }).click();
      await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName("Characters") }).click();
    }
    const below = dm.getByRole("group", { name: "Characters below", exact: true });
    await below.waitFor();
    const opener = below.locator(`[data-opener="character:${run.lirael.character}"]`);
    if ((await bandOf(below).count()) === 0) await opener.click();
    await bandOf(below).waitFor();
    for (const [pane, name] of [[token, "the top panel"], [below, "the panel below"]] as const) {
      const band = await measured(pane);
      assert.equal(band.sticks, false, `${name}'s band sticks in ${band.room} px`);
    }
    await shots.take(dm, "qb-5-two-panels");
    await more.click();
    await twoPanels.click();
    await paneBar.waitFor({ state: "detached" });
    await openSideTab(dm, "Token");
    await waitFor("the band stuck again", async () => ((await measured(token)).sticks ? true : null), 4_000);
  });

  test("qb-6. what the search, Tab and Stat block bring into view stands clear of the stuck band, and Tab back into the band scrolls nothing", async () => {
    await at(dm, TABLET);
    let panel = await panelOf(dm, run.lirael, "Lirael");
    await openGroup(panel, "Combat");
    const id = (key: string) => `field:token:${run.lirael.token}:${key}`;
    await search(dm, "conditions lirael", id("conditions"));
    await clearOfBand(panel, panel.locator('[data-search="token.conditions"]').first(), "Conditions");
    await search(dm, "senses lirael", id("senses"));
    await clearOfBand(panel, panel.locator('[data-search="token.senses"]').first(), "Senses");
    // A rest stands on her page alone.
    const sheet = dm.getByRole("tabpanel", { name: sideTabName("Characters") });
    await search(dm, "short rest lirael", `field:character:${run.lirael.character}:short-rest`);
    await clearOfBand(sheet, sheet.locator('[data-search="character.rest.short"]').first(), "Short Rest");

    // Hit Points itself lands in the band, and opens nothing.
    await openSideTab(dm, "Token");
    panel = tokenPanel(dm);
    const combat = panel.getByRole("button", { name: "Combat", exact: true });
    if ((await combat.getAttribute("aria-expanded")) === "true") await combat.click();
    await search(dm, "hit points lirael", id("hp"));
    await waitFor("focus on the band's modes", async () => ((await dm.locator('[data-quick-band] [role="radio"]:focus, [data-quick-band] input[type="radio"]:focus').count()) === 1 ? true : null), 4_000).catch(async (err: unknown) => {
      throw new Error(`${String(err)}: focus is on ${await focusWords(dm)}`);
    });
    assert.equal(await combat.getAttribute("aria-expanded"), "false", "the search opened Combat");

    await openGroup(panel, "Combat");
    const tabs = async (when: string) => {
      const max = panel.getByRole("textbox", { name: "Max HP", exact: true });
      // Under the band to begin with, so the browser has to bring it out.
      await max.evaluate((node) => {
        const el = node as unknown as El;
        const pane = el.closest("[data-pane-body]")!;
        pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 20;
      });
      await max.focus();
      await dm.keyboard.press("Shift+Tab");
      await dm.keyboard.press("Tab");
      await focusOn(max, `focus on Max HP ${when}`);
      await clearOfBand(panel, max, `Max HP ${when}`);
      const at = (await measured(panel)).scrolled;
      await hpField(bandOf(panel)).focus();
      await dm.waitForTimeout(200);
      assert.equal((await measured(panel)).scrolled, at, `focus in the stuck band scrolled the panel ${when}`);
    };
    await tabs("before a roll");
    await scrollTo(panel, 0);
    await openGroup(panel, "Stat block");
    await panel.getByRole("button", { name: /^Strength 8/ }).click();
    await dm.getByRole("menu", { name: "Strength rolls" }).getByRole("menuitem").first().click();
    await panel.locator("[data-block-header]").waitFor();
    await tabs("after a roll");

    // Stat block, from the window and from the goblin's row in Initiative.
    const bar = await openWindow(dm, run.goblin, "Goblin");
    await (await barControl(bar, "Stat block")).click();
    const goblin = tokenPanel(dm);
    const heading = goblin.getByRole("button", { name: "Stat block", exact: true });
    await focusOn(heading, "focus on the goblin's Stat block");
    await clearOfBand(goblin, heading, "Stat block from the window");
    await ops.send({ t: "encounter.start", entries: [{ id: namedId("e-goblin"), tokenId: run.goblin.id, value: 12 }, { id: namedId("e-lirael"), tokenId: run.lirael.token, value: 9 }] } as never);
    try {
      await openSideTab(dm, "Initiative");
      const tracker = dm.getByRole("tabpanel", { name: sideTabName("Initiative") });
      const button = tracker.getByRole("button", { name: "Stat block", exact: true });
      if ((await button.count()) === 0) await tracker.getByRole("button", { name: "Goblin options" }).click();
      await button.click();
      await focusOn(heading, "focus on Stat block from the row");
      await clearOfBand(goblin, heading, "Stat block from the row");
    } finally {
      await ops.send({ t: "encounter.end" } as never);
    }
  });

  test("qb-7. Revive and Mark dead leave focus on the band's HP line where it sticks, and at 200% on the Hit Points heading with nothing scrolled", async () => {
    for (const view of [TABLET, { ...DESK, scale: 2 }]) {
      const where = viewName(view);
      await ops.send({ t: "actor.life", target: { characterId: run.kess.character }, life: "dead" });
      await waitFor("Kess dead", () => (dmSocket.state!.characters[run.kess.character]!.actor.life === "dead" ? true : null));
      await at(dm, view);
      const panel = await panelOf(dm, run.kess, "Kess");
      await openGroup(panel, "Combat");
      const { sticks } = await measured(panel);
      assert.equal(sticks, view === TABLET, `the band at ${where}`);
      const spot = sticks ? bandOf(panel).locator("[data-hp-vitals]") : panel.getByRole("heading", { name: "Hit Points", exact: true });
      for (const [name, life] of [["Revive", "alive"], ["Mark dead", "dead"]] as const) {
        const button = panel.getByRole("button", { name, exact: true });
        await button.scrollIntoViewIfNeeded();
        const stood = (await measured(panel)).scrolled;
        await button.focus();
        await dm.keyboard.press("Enter");
        await waitFor(`Kess ${life}`, () => (dmSocket.state!.characters[run.kess.character]!.actor.life === life ? true : null));
        await focusOn(spot, `focus after ${name} at ${where}`);
        if (!sticks) assert.ok(Math.abs((await measured(panel)).scrolled - stood) <= 1, `${name} at ${where} scrolled the panel`);
      }
    }
  });

  test("qb-8. with the window and the band both showing, 7 goes to the window's field, and so does a player's Apply to chip", async () => {
    await at(dm, DESK);
    const panel = await panelOf(dm, run.lirael, "Lirael");
    const bar = windowOf(dm, "Lirael");
    await bar.waitFor();
    await dm.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur(): void } | null } }).document.activeElement?.blur());
    await dm.keyboard.press("7");
    await waitFor("7 in the window's field", async () => ((await hpField(bar).inputValue()) === "7" ? true : null), 4_000);
    assert.equal(await hpField(bandOf(panel)).inputValue(), "", "the band took the digit");
    await hpField(bar).fill("");

    // Pat at a desk, where the panel stays beside the window.
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } } as never);
    const context = await browser.newContext({ viewport: DESK, reducedMotion: "reduce" });
    await context.addCookies(await patContext.cookies(server.origin));
    const page = await context.newPage();
    patConsole.attach(page);
    try {
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      await panelOf(page, run.lirael, "Lirael");
      await openSideTab(page, "Dice");
      const dice = page.getByRole("tabpanel", { name: sideTabName("Dice") });
      const seen = (dmSocket.state?.log ?? []).length;
      const formula = dice.getByLabel("Dice formula", { exact: true });
      await formula.fill("2d6");
      await formula.press("Enter");
      const line = await waitFor("Pat's roll", () => (dmSocket.state?.log ?? []).slice(seen).find((e) => e.data?.type === "dice") ?? null);
      const total = (line.data as { rolls: { total: number }[] }).rolls.reduce((n, r) => n + r.total, 0);
      await dice.locator("[data-dice-last]").getByRole("button", { name: new RegExp(`^Fill ${total} .*for Lirael$`) }).click();
      const window = windowOf(page, "Lirael");
      await waitFor("the window's field filled", async () => ((await hpField(window).inputValue()).startsWith(String(total)) ? true : null), 4_000);
      await openSideTab(page, "Token");
      assert.equal(await hpField(bandOf(tokenPanel(page))).inputValue(), "", "the chip filled the band too");
      await hpField(window).fill("");
    } finally {
      await context.close();
      await ops.send({ t: "room.update", settings: { playersApplyDamage: false } } as never);
    }
  });

  test("qb-9. Slots, then Level 1, spends one slot, closes the menu and leaves focus on the button, whose words follow", async () => {
    await at(dm, TABLET);
    const panel = await panelOf(dm, run.lirael, "Lirael");
    const slots = bandOf(panel).getByRole("button", { name: /^Slots / });
    await slots.click();
    const menu = dm.getByRole("menu", { name: "Use a spell slot" });
    await menu.waitFor();
    assert.deepEqual((await menu.getByRole("menuitem").allInnerTexts()).map((t) => t.trim()), ["Level 1, 4 left", "Level 2, 2 left"]);
    const menuLines = alignmentLines(await measureAlignment(dm.locator("[data-rvtt-popover]").filter({ has: menu })), "the slots menu");
    assert.deepEqual(menuLines, [], menuLines.join("\n"));
    await shots.take(dm, "qb-9-slots-menu");
    const from = dmSocket.sent.length;
    await menu.getByRole("menuitem", { name: /^Level 1/ }).click();
    await menu.waitFor({ state: "detached" });
    assert.equal(opsSent(dmSocket, from, "actor.use").length, 1);
    await focusOn(slots, "focus on the slots button");
    assert.equal((await slots.innerText()).trim(), "Slots 3, 2");
    await ops.send({ t: "actor.use", target: { characterId: run.lirael.character }, use: { kind: "slot", level: 1, back: true } } as never);
    await waitFor("the button's words back", async () => ((await slots.innerText()).trim() === "Slots 4, 2" ? true : null));
  });

  test("qb-10. on Pat's phone with the sheet expanded, tapping the stuck band's field and losing 300 px to the keyboard keeps the band stuck and scrolls nothing, through Apply and after the keyboard goes", async () => {
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await at(pat, PHONE);
    const bar = await openWindow(pat, run.lirael, "Lirael");
    await (await barControl(bar, "Details")).tap();
    const panel = tokenPanel(pat);
    await bandOf(panel).waitFor();
    assert.equal((await measured(panel)).sticks, false, "the band sticks in a sheet at rest");
    const dialog = pat.locator('dialog[data-rvtt-sheet][aria-label="Token"]');
    const expand = dialog.getByRole("button", { name: "Expand sheet" });
    await expand.focus();
    await pat.keyboard.press("Enter");
    await waitFor("the sheet full", async () => ((await dialog.getAttribute("aria-modal")) === "true" ? true : null), 4_000);
    await waitFor("the band stuck in the full sheet", async () => ((await measured(panel)).sticks ? true : null), 4_000);
    await openGroup(panel, "Combat");
    await scrollTo(panel, 200);
    const before = await measured(panel);
    await hpField(bandOf(panel)).tap();
    await pat.setViewportSize({ width: PHONE.width, height: PHONE.height - 300 });
    await pat.waitForTimeout(400);
    const typing = await measured(panel);
    assert.ok(typing.room < before.room - 200, `the panel's area did not shrink: ${typing.room}`);
    assert.equal(typing.sticks, true, "the keyboard let the band go");
    assert.ok(Math.abs(typing.scrolled - before.scrolled) <= 1, `the panel scrolled from ${before.scrolled} to ${typing.scrolled}`);
    assert.ok(typing.height <= typing.room - 88 + 1, `the stuck band is ${typing.height} px of ${typing.room}`);
    await hpField(bandOf(panel)).pressSequentially("1");
    await shots.take(pat, "qb-10-keyboard");
    const hp = hpOf(run.lirael).cur;
    await bandOf(panel).getByRole("button", { name: "Apply", exact: true }).tap();
    await waitFor("Lirael at one HP fewer", () => (hpOf(run.lirael).cur === hp - 1 ? true : null));
    assert.equal((await measured(panel)).sticks, true, "Apply let the band go");
    await pat.setViewportSize({ width: PHONE.width, height: PHONE.height });
    await pat.waitForTimeout(400);
    assert.equal((await measured(panel)).sticks, true, "the keyboard closing let the band go");
  });

  test("qb-11. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
