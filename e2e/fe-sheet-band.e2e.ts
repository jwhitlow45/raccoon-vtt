import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { applyHp, barControl, ConsoleWatch, hpApply, namedId, openPage, OpSocket, openSideTab, pagePoint, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { foldLine, openGroup, openStatBlock } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";

/**
 * The quick band: a creature's HP and spell slots at the top of the Token
 * panel and of a character's page (client/features/tokens/QuickBand.tsx),
 * on the real server serving the production build. Dana the DM has a
 * computer, Pat plays Lirael on a phone and then at a desk, and Jake only
 * rolls. Lirael is a wizard of level 3 with a stat block, Sage one of level
 * 17 with nine levels of slots and Temporary HP, and Kess is Sage's build at
 * 0 HP, dying.
 * - qb-1: the band stands under the name on both surfaces, over the stat block and First steps, with the token window whole beside it.
 * - qb-2: it keeps its place as the panel scrolls, and nothing shows over it, before a roll and after one.
 * - qb-3: its height at every measured size, where it sticks and where it scrolls away, and its alignment.
 * - qb-3b: a rolled amount that comes or goes moves nothing below the band, and covers no focused field. A press in the band moves the band nowhere.
 * - qb-4: the line of rolled amounts, its height, and a mixed roll used from it.
 * - qb-5: two panels in an even split, where neither band sticks.
 * - qb-6: the search, Tab and Stat block land clear of it.
 * - qb-7: focus after Revive and Mark dead, with the band stuck and not.
 * - qb-8: digits and a player's Apply to chip go to the token window, never to the band.
 * - qb-9: a slot spent from its menu.
 * - qb-10: on a phone, typing in the stuck band as the keyboard takes the panel's room moves nothing.
 * - qb-10b: a tap on Apply lands though the band grew too tall to stick while the amount was typed.
 * - qb-10c: the token bar's field shows its whole hint once a phone's strip expands.
 * - qb-11: the modes' words inside their options at every width and interface size, and a panel that opens unscrolled there.
 * - qb-12: no page logged an error.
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
const SMALL_PHONE: View = { width: 320, height: 568, scale: 1 };
const viewName = (v: View) => `${v.width}x${v.height}-${Math.round(v.scale * 100)}`;

const BOUNDS = { w: 16, h: 10 };
/** The band at rest: the HP line, the field and the verbs under it. */
const BAND_PX = 149;
/** Its other lines: the slots button, long numbers under the heading, and the rolled amounts. */
const SLOTS_PX = 48;
const NUMBERS_PX = 40;
const AMOUNTS_PX = 48;
/** A narrow panel's own line for the numbers, under Mark dead as well as the heading. */
const NARROW_PX = 48;
/** The second row of the HP frame, where the panel is too narrow for its four ways side by side. */
const WAYS_PX = 44;
/** The room the band's rule keeps for a roll's header over it (bandSticks.ts ROLL_HEADER_ROOM). */
const ROLL_HEADER_PX = 60;
/** The band's padding and line under its entry (QuickBand.tsx FOOT). */
const BAND_FOOT_PX = 9;
/** After this long without a press or key in the band, a change of its height is someone else's again (QuickBand.tsx OWN_MS). */
const OWN_PRESS_MS = 1_100;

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

type Band = { sticks: boolean; height: number; resting: number; room: number; wrapped: boolean; gap: number; beside: boolean; amounts: number; narrow: boolean; ways: number; top: number; paneTop: number; scrolled: number };

/** The band as drawn: heights in layout px, places in the page's. `resting` ends with the entry's own lines, over any rolled amounts. `amounts` counts the lines those take, `narrow` says the numbers have a line of their own whatever they are (globals.css), and `ways` counts the rows of the HP frame. */
function measured(panel: Locator): Promise<Band> {
  return bandOf(panel).evaluate((node) => {
    const el = node as unknown as El;
    const pane = el.closest("[data-pane-body]")!;
    const vitals = el.querySelector("[data-hp-vitals]")!;
    const heading = el.querySelector("h3, h4")!;
    const slots = vitals.closest("[data-quick-band]")!.querySelector('button[aria-haspopup="menu"]');
    const buttons = [...el.querySelectorAll("[data-hp-amounts] button")];
    return {
      sticks: el.getAttribute("data-quick-band") === "sticks",
      height: el.offsetHeight,
      resting: ((el.querySelector("[data-hp-rows]")!.getBoundingClientRect().bottom - el.getBoundingClientRect().top) * el.offsetHeight) / el.getBoundingClientRect().height,
      room: pane.clientHeight,
      wrapped: vitals.getBoundingClientRect().top >= heading.getBoundingClientRect().bottom - 1,
      gap: slots === null ? 0 : ((slots.getBoundingClientRect().top - vitals.getBoundingClientRect().bottom) * el.offsetHeight) / el.getBoundingClientRect().height,
      beside: slots !== null && slots.getBoundingClientRect().left >= vitals.getBoundingClientRect().right && Math.abs(slots.getBoundingClientRect().top + slots.getBoundingClientRect().height / 2 - (vitals.getBoundingClientRect().top + vitals.getBoundingClientRect().height / 2)) <= 1.5,
      amounts: new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size,
      narrow: (vitals.closest("[data-hp-line]") as unknown as { offsetWidth: number }).offsetWidth < 300,
      ways: new Set([...el.querySelectorAll("[data-hp-rows] .rvtt-choice")].map((way) => Math.round(way.getBoundingClientRect().top))).size,
      top: el.getBoundingClientRect().top,
      paneTop: pane.getBoundingClientRect().top,
      scrolled: pane.scrollTop,
    };
  });
}

/** The four choices of the band's HP frame as drawn: each one's words, and the layout px between them and the nearer side border. */
function verbWords(panel: Locator): Promise<{ words: string; side: number }[]> {
  return bandOf(panel).evaluate((node) => {
    type Doc = { createRange(): { selectNodeContents(n: El): void; getBoundingClientRect(): Rect } };
    const el = node as unknown as El & { offsetWidth: number };
    const zoom = el.getBoundingClientRect().width / el.offsetWidth;
    return [...el.querySelectorAll("[data-hp-rows] .rvtt-choice")].flatMap((choice) => {
      const verb = choice as unknown as El & { clientLeft: number };
      const said = verb.querySelector("[data-words]") as (El & { textContent: string }) | null;
      if (!said) return [];
      const range = (verb.ownerDocument as unknown as Doc).createRange();
      range.selectNodeContents(said);
      const words = range.getBoundingClientRect();
      const box = verb.getBoundingClientRect();
      const side = Math.min(words.left - box.left, box.right - words.right) / zoom - verb.clientLeft;
      return [{ words: said.textContent, side: Math.round(side * 10) / 10 }];
    });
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

/** Rolls a creature's Strength check from its stat block, and waits for the roll header over its panel. */
async function rollStrength(panel: Locator): Promise<Locator> {
  await scrollTo(panel, 0);
  await openStatBlock(panel);
  await panel.getByRole("button", { name: /^Strength / }).first().click();
  await panel.page().getByRole("menu", { name: "Strength rolls" }).getByRole("menuitem").first().click();
  const header = panel.locator("[data-block-header]");
  await header.waitFor();
  return header;
}

/** Turns the page to a theme as another tab's switch does, without a load. */
async function setTheme(page: Page, choice: "light" | "dark"): Promise<void> {
  type Win = { localStorage: { setItem(k: string, v: string): void }; dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string }) => unknown; document: { documentElement: { style: { colorScheme: string } } } };
  await page.evaluate((value) => {
    const win = globalThis as unknown as Win;
    win.localStorage.setItem("rvtt.theme", value);
    win.dispatchEvent(new win.StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
  }, choice);
  await waitFor(`the ${choice} theme`, () => page.evaluate((value) => ((globalThis as unknown as Win).document.documentElement.style.colorScheme === value ? true : null), choice));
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
  // A phone, or a computer at an interface size that leaves it a phone's room.
  const panels = page.locator('nav[aria-label="Tools"] button[title="Panels"]');
  const phone = await panels.isVisible();
  if (phone) {
    // With a panel's sheet open, Panels puts it away first.
    if ((await panels.getAttribute("aria-pressed")) === "true") await panels.click();
    await panels.click();
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Characters/ }).click();
  } else await openSideTab(page, "Characters");
  const panel = phone ? page.getByRole("region", { name: "Characters", exact: true }) : page.getByRole("tabpanel", { name: sideTabName("Characters") });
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
  await socket.send({ t: "dice.roll", tag, to: "all", rolls: [{ formula: "2d4+8", label: `${spell} damage, Fire`, type: "fire" }, { formula: "1d4", label: `${spell} damage, Cold`, type: "cold" }] } as never);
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
  // On a Mac, Ctrl+K in a field deletes to the end of its line.
  await page.keyboard.press("ControlOrMeta+k");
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

  test("qb-1. the band stands right under the name on the Token panel and on her page, over the stat block and her First steps, and the token window keeps its own HP and entry", async () => {
    await at(dm, TABLET);
    const panel = await panelOf(dm, run.lirael, "Lirael");
    const order = async (scope: Locator, after: readonly string[] = []) => {
      const names = ["the name", "the band", "Stat block", ...after];
      const parts = [scope.locator("[data-creature-header]").first(), bandOf(scope), ...["Stat block", ...after].map((name) => foldLine(scope, name))];
      const marks = await Promise.all(parts.map(async (part) => (await part.elementHandle())!));
      // Each whole section: what holds its mark and none of the others'.
      const sections = await dm.evaluate((nodes) => {
        type Part = El & { parentElement: Part };
        const all = nodes as unknown as Part[];
        return all.map((mark) => {
          let section = mark;
          while (all.every((other) => other === mark || !section.parentElement.contains(other))) section = section.parentElement;
          const { top, bottom } = section.getBoundingClientRect();
          return { top, bottom };
        });
      }, marks);
      sections.slice(1).forEach(({ top }, i) => {
        // Two groups in a row share the 1 px border between them.
        assert.ok(top >= sections[i]!.bottom - 1.5, `${names[i + 1]} starts at ${top}, over ${names[i]}, which ends at ${sections[i]!.bottom}`);
        assert.ok(sections[i + 1]!.bottom > top, `${names[i + 1]} has no height`);
      });
    };
    await order(panel);
    assert.match((await bandOf(panel).innerText()).replace(/\s+/g, " "), /^HIT POINTS 21 \/ 27/i);
    const slots = bandOf(panel).getByRole("button", { name: "Slots 4, 2, left by level. Use a spell slot", exact: true });
    assert.equal((await slots.innerText()).trim(), "Slots 4, 2");

    const bar = await openWindow(dm, run.lirael, "Lirael");
    assert.match((await bar.innerText()).replace(/\s+/g, " "), /21/, "the window's own HP");
    assert.equal(await hpField(bar).count(), 1, "the window's own entry");
    await openGroup(panel, "Uses and rest");
    assert.equal(await hpField(panel).count(), 1, "one entry in the panel");
    assert.equal(await panel.locator("[data-hp-vitals]").count(), 1, "one HP line in the panel");
    await shots.take(dm, "qb-1-token-panel");

    const sheet = await pageOf(dm, run.lirael);
    // She has no attack yet, so her First steps show, under the stat block and what a fight asks for.
    await order(sheet, ["First steps"]);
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
    // With both open the panel is longer than its room, and Uses stands well down in it.
    await openGroup(panel, "Uses and rest");
    await openStatBlock(panel);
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

    // The DM's roll for a character with a player asks the player, so the roll is the goblin's own.
    const goblin = await panelOf(dm, run.goblin, "Goblin");
    await openGroup(goblin, "Uses and rest");
    const header = await rollStrength(goblin);
    await scrollTo(goblin, 400);
    const box = (await header.boundingBox())!;
    const under = await measured(goblin);
    assert.ok(Math.abs(under.top - (box.y + box.height)) <= 1, `the band is not right under the roll header: ${JSON.stringify({ header: box, band: under })}`);
    assert.equal(await overBand(goblin), "header");
    await shots.take(dm, "qb-2-under-header");
  });

  test("qb-3. at every measured size the band is as tall as its lines, with the slots button 4 px under the HP, sticks only where the panel has the room, and lines up", async (t) => {
    const seen: string[] = [];
    const off: string[] = [];
    const cases: { view: View; sticks: { Lirael: boolean; Sage?: boolean } }[] = [
      { view: DESK, sticks: { Lirael: true, Sage: true } },
      { view: { ...DESK, scale: 1.3 }, sticks: { Lirael: false, Sage: false } },
      { view: { ...DESK, scale: 2 }, sticks: { Lirael: false } },
      { view: TABLET, sticks: { Lirael: true, Sage: false } },
      { view: { ...TABLET, scale: 1.3 }, sticks: { Lirael: false, Sage: false } },
      { view: PHONE, sticks: { Lirael: false, Sage: false } },
      { view: { ...PHONE, scale: 1.3 }, sticks: { Lirael: false } },
      { view: { ...PHONE, scale: 2 }, sticks: { Lirael: false } },
      { view: SMALL_PHONE, sticks: { Lirael: false } },
      { view: { ...SMALL_PHONE, scale: 1.3 }, sticks: { Lirael: false } },
      { view: { ...SMALL_PHONE, scale: 2 }, sticks: { Lirael: false } },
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
        seen.push(`${where}: ${band.height} px of ${band.room}${band.wrapped ? ", the numbers under the heading" : ""}${band.sticks ? ", sticks" : ""}`);
        if (band.height > BAND_PX + SLOTS_PX + (band.ways > 1 ? WAYS_PX : 0) + (band.narrow ? NARROW_PX : band.wrapped ? NUMBERS_PX : 0)) off.push(`${where}: the band is ${band.height} px`);
        // Narrow panels put the button beside the numbers, on their line.
        if (band.gap < 3.5 && !band.beside) off.push(`${where}: the slots button stands ${band.gap} px under the HP line`);
        if (band.sticks !== wants) off.push(`${where}: the band ${band.sticks ? "sticks" : "does not stick"} in ${band.room} px`);
        off.push(...alignmentLines(await measureAlignment(bandOf(panel)), where));
        const wide = await bandOf(panel).evaluate((node) => {
          // The words of Mark dead end on the panel's edge, and its box a little past it: that may not make the panel, or a band that scrolls in itself, scroll sideways.
          type Box = { scrollWidth: number; clientWidth: number; closest(s: string): Box; querySelector(s: string): Box };
          const boxes = [(node as unknown as Box).closest("[data-pane-body]"), (node as unknown as Box).querySelector("[data-quick-band-body]")];
          const scrolls = (el: Box) => (globalThis as unknown as { getComputedStyle(e: Box): { overflowX: string } }).getComputedStyle(el).overflowX !== "visible";
          return Math.max(0, ...boxes.filter(scrolls).map((el) => el.scrollWidth - el.clientWidth));
        });
        if (wide > 1) off.push(`${where}: the panel scrolls ${wide} px sideways`);
        const shot = `qb-3-${who.name.toLowerCase()}-${viewName(view)}`;
        // Light too at the sizes a person meets first and at the largest interface size.
        const both = async (name: string) => {
          await shots.take(dm, name);
          if (who !== run.lirael || view.scale === 1.3) return;
          await setTheme(dm, "light");
          await shots.take(dm, `${name}-light`);
          await setTheme(dm, "dark");
        };
        await both(shot);
        if (!band.sticks) {
          await scrollTo(panel, 80);
          const down = await measured(panel);
          if (down.scrolled > 40 && band.top - down.top < 20) off.push(`${where}: a band that does not stick kept its place`);
          // The whole band at the panel's top, where a small screen starts with only its first line in view.
          await bandOf(panel).evaluate((el) => (el as unknown as { scrollIntoView(o: unknown): void }).scrollIntoView({ block: "start" }));
          await both(`${shot}-band`);
        }
      }
    }
    t.diagnostic(`measured: ${seen.join("; ")}`);
    assert.deepEqual(off, [], `${off.join("\n")}\nMeasured:\n${seen.join("\n")}`);
  });

  test("qb-3b. an amount Jake rolls, and the same amount going, moves nothing below the band, at the panel's top, scrolled, and on a phone, a field right under the band comes clear of it, and the DM's own presses in the band move the band nowhere", async (t) => {
    const place = async (target: Locator) => (await target.boundingBox())!.y;
    const notes: string[] = [];
    /** Jake's roll reaches `panel`, and `still` stays where it stood. */
    const rolls = async (panel: Locator, still: Locator, where: string) => {
      const from = { y: await place(still), band: await measured(panel) };
      const total = await mixedRoll(jakeOps, "Fireball");
      await bandOf(panel).getByRole("button", { name: new RegExp(`^Use .*${total}`) }).waitFor();
      await dm.waitForTimeout(150);
      const to = { y: await place(still), band: await measured(panel) };
      notes.push(`${where}: the band ${from.band.height} to ${to.band.height} px, the panel ${from.band.scrolled} to ${to.band.scrolled}, what is below ${from.y} to ${to.y}`);
      assert.equal(to.band.height - from.band.height, 48, `${where}: the amount did not make the band taller`);
      return { from, to, total };
    };
    const stays = (m: { from: { y: number }; to: { y: number } }, where: string) => assert.ok(Math.abs(m.to.y - m.from.y) <= 1, `${where}: what is below moved from ${m.from.y} to ${m.to.y}`);

    const healed = async () => {
      await ops.send({ t: "actor.hp", target: { characterId: run.lirael.character }, change: { kind: "set", cur: 21 } });
      await waitFor("Lirael back at 21", () => (hpOf(run.lirael).cur === 21 ? true : null));
    };
    /** The DM presses `names` in the band in turn, which stays where it stands on the screen for a while after each. */
    const presses = async (panel: Locator, names: readonly RegExp[], where: string) => {
      for (const name of names) {
        const from = await measured(panel);
        const control = bandOf(panel).getByRole("button", { name }).or(bandOf(panel).locator(".rvtt-choice").filter({ hasText: name }));
        await control.first().click();
        await dm.waitForTimeout(400);
        const to = await measured(panel);
        notes.push(`${where}, ${name.source}: the band ${from.height} to ${to.height} px, its top ${from.top} to ${to.top}, the panel ${from.scrolled} to ${to.scrolled}`);
        assert.notEqual(to.height, from.height, `${where}: ${name.source} did not change the band's height`);
        assert.ok(Math.abs(to.top - from.top) <= 1, `${where}: ${name.source} moved the band from ${from.top} to ${to.top}`);
      }
      await dm.waitForTimeout(OWN_PRESS_MS);
    };

    await at(dm, TABLET);
    const panel = await panelOf(dm, run.lirael, "Lirael");
    await openGroup(panel, "Uses and rest");
    await openStatBlock(panel);
    // A press on a line out of view scrolls to it, and the first roll is for a panel at its top.
    await scrollTo(panel, 0);
    /** Applies the amount from the token's window, so it goes from the band with no press in the panel. */
    const goes = async (still: Locator, total: number, where: string) => {
      const from = await place(still);
      const bar = windowOf(dm, "Lirael");
      await bar.getByRole("button", { name: new RegExp(`^Use ${total} `) }).click();
      await applyHp(bar, "Damage");
      await panel.locator("[data-hp-amounts]").waitFor({ state: "detached" });
      await dm.waitForTimeout(150);
      const to = await place(still);
      notes.push(`${where}, gone: what is below ${from} to ${to}`);
      assert.ok(Math.abs(to - from) <= 1, `${where}: what is below moved from ${from} to ${to} as the amount went`);
      await healed();
    };
    await openWindow(dm, run.lirael, "Lirael");
    const dexterity = panel.getByRole("button", { name: /^Dexterity / }).first();
    let rolled = await rolls(panel, dexterity, "at the top");
    stays(rolled, "at the top");
    await shots.take(dm, "qb-3b-top");
    await goes(dexterity, rolled.total, "at the top");

    const uses = panel.getByRole("heading", { name: "Uses", exact: true }).first();
    await scrollTo(panel, 300);
    rolled = await rolls(panel, uses, "scrolled");
    stays(rolled, "scrolled");
    await goes(uses, rolled.total, "scrolled");

    // Where the search lands a field: 12 px under the band's foot.
    // Token settings stands open under it, so the panel scrolls that far.
    await openGroup(panel, "Notes");
    await openGroup(panel, "Token settings");
    const note = panel.getByRole("textbox", { name: "Note for everyone", exact: true });
    await note.evaluate((node) => {
      const el = node as unknown as El & { focus(o: unknown): void };
      const pane = el.closest("[data-pane-body]")!;
      const foot = pane.querySelector("[data-quick-band]")!.getBoundingClientRect().bottom;
      pane.scrollTop += el.getBoundingClientRect().top - foot - 12;
      el.focus({ preventScroll: true });
    });
    await dm.waitForTimeout(150);
    const gap = async () => (await place(note)) - (await bandOf(panel).evaluate((el) => (el as unknown as El).getBoundingClientRect().bottom));
    assert.ok(Math.abs((await gap()) - 12) <= 1, `The note starts ${await gap()} px under the band`);
    rolled = await rolls(panel, note, "the note in focus");
    await focusOn(note, "focus still on the note");
    notes.push(`the note in focus: ${await gap()} px under the taller band`);
    assert.ok(Math.abs((await gap()) - 8) <= 1, `the taller band leaves the note ${await gap()} px under it`);
    await goes(uses, rolled.total, "the note in focus");

    // On a phone the band scrolls away with the panel. The amount from before the load is used up in the band first.
    await at(dm, PHONE);
    const sheet = await panelOf(dm, run.lirael, "Lirael");
    await bandOf(sheet).getByRole("button", { name: new RegExp(`^Use .*${rolled.total}`) }).click();
    await applyHp(bandOf(sheet), "Damage");
    await sheet.locator("[data-hp-amounts]").waitFor({ state: "detached" });
    // Whole again, so no roll brings Lirael to 0 HP and Crit onto the line.
    await healed();
    await scrollTo(sheet, 0);
    await dm.waitForTimeout(OWN_PRESS_MS);
    rolled = await rolls(sheet, foldLine(sheet, "Uses and rest"), "on a phone");
    stays(rolled, "on a phone");
    await shots.take(dm, "qb-3b-phone");
    await presses(sheet, [new RegExp(`^Use .*${rolled.total}`), /^Apply$/], "on a phone");
    assert.equal(await sheet.locator("[data-hp-amounts]").count(), 0, "the used amount stays in the band");
    await healed();
    t.diagnostic(`still: ${notes.join("; ")}`);
  });

  test("qb-4. two rolled amounts and Crit stay on one line of the stuck band, and a mixed roll used from it keeps its types through Apply", async () => {
    const rolled = await twoRolls();
    const off: string[] = [];
    for (const { view, who } of [
      { view: DESK, who: run.sage },
      { view: TABLET, who: run.lirael },
      { view: TABLET, who: run.kess },
    ]) {
      const where = `${who.name} at ${viewName(view)}`;
      await at(dm, view);
      const panel = await panelOf(dm, who, who.name);
      await bandOf(panel).getByRole("button", { name: new RegExp(`^Use .*${rolled.jake}`) }).first().waitFor();
      const band = await measured(panel);
      if (!band.sticks) off.push(`${where}: the band does not stick`);
      if (band.amounts !== 1) off.push(`${where}: the amounts take ${band.amounts} lines`);
      if (band.height > BAND_PX + AMOUNTS_PX + SLOTS_PX + (band.wrapped ? NUMBERS_PX : 0)) off.push(`${where}: the band is ${band.height} px`);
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
    await applyHp(bandOf(panel), "Damage");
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
    await openGroup(panel, "Uses and rest");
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
    const uses = foldLine(panel, "Uses and rest");
    if ((await uses.getAttribute("aria-expanded")) === "true") await uses.click();
    await search(dm, "hit points lirael", id("hp"));
    await focusOn(hpField(bandOf(panel)), "focus on the band's field");
    assert.equal(await uses.getAttribute("aria-expanded"), "false", "the search opened Uses and rest");

    await openGroup(panel, "Uses and rest");
    const tabs = async (panel: Locator, when: string) => {
      await bandOf(panel).getByRole("button", { name: "Edit Max HP and Temp HP", exact: true }).click();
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
    await tabs(panel, "before a roll");
    const goblin = await panelOf(dm, run.goblin, "Goblin");
    await openGroup(goblin, "Uses and rest");
    await rollStrength(goblin);
    await tabs(goblin, "after a roll");

    // Stat block, from the window and from the goblin's row in Initiative.
    const bar = await openWindow(dm, run.goblin, "Goblin");
    await (await barControl(bar, "Stat block")).click();
    const heading = foldLine(goblin, "Stat block");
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

  test("qb-7. Revive and Mark dead leave focus on the band's HP line, where it sticks and at 200% where it does not, with nothing scrolled", async () => {
    for (const view of [TABLET, { ...DESK, scale: 2 }]) {
      const where = viewName(view);
      await ops.send({ t: "actor.life", target: { characterId: run.kess.character }, life: "dead" });
      await waitFor("Kess dead", () => (dmSocket.state!.characters[run.kess.character]!.actor.life === "dead" ? true : null));
      await at(dm, view);
      const panel = await panelOf(dm, run.kess, "Kess");
      await openGroup(panel, "Uses and rest");
      const { sticks } = await measured(panel);
      assert.equal(sticks, view === TABLET, `the band at ${where}`);
      const spot = bandOf(panel).locator("[data-hp-vitals]");
      for (const [name, life] of [["Revive", "alive"], ["Mark dead", "dead"]] as const) {
        const button = panel.getByRole("button", { name, exact: true });
        await button.scrollIntoViewIfNeeded();
        const heading = panel.getByRole("heading", { name: "Hit Points", exact: true });
        const stood = (await heading.boundingBox())!.y;
        // Focus from script is no step by keys, so the button that has just come up here takes no press yet.
        await pressSettled();
        await button.focus();
        await dm.keyboard.press("Enter");
        await waitFor(`Kess ${life}`, () => (dmSocket.state!.characters[run.kess.character]!.actor.life === life ? true : null));
        await focusOn(spot, `focus after ${name} at ${where}`);
        const stands = (await heading.boundingBox())!.y;
        assert.ok(Math.abs(stands - stood) <= 1, `${name} at ${where} moved Hit Points from ${stood} to ${stands}`);
      }
    }
  });

  test("qb-8. with the window and the band both showing, 7 goes to the window's field, and so does a player's Apply to chip", async () => {
    await at(dm, DESK);
    const panel = await panelOf(dm, run.lirael, "Lirael");
    // Details puts the window away, and a tap on the token brings it back beside the panel.
    const bar = await openWindow(dm, run.lirael, "Lirael");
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
      await openWindow(page, run.lirael, "Lirael");
      await openSideTab(page, "Dice");
      const dice = page.getByRole("tabpanel", { name: sideTabName("Dice") });
      const seen = (dmSocket.state?.log ?? []).length;
      const formula = dice.getByLabel("Dice formula", { exact: true });
      await formula.fill("2d6");
      await formula.press("Enter");
      const line = await waitFor("Pat's roll", () => (dmSocket.state?.log ?? []).slice(seen).find((e) => e.data?.type === "dice") ?? null);
      const total = (line.data as { rolls: { total: number }[] }).rolls.reduce((n, r) => n + r.total, 0);
      const chip = dice.locator("[data-dice-last]").getByRole("button", { name: new RegExp(`^Fill ${total} .*for Lirael$`) });
      await chip.waitFor();
      // The roll's line has just come in, and its chips take no press before a person could have read them.
      await pressSettled();
      await chip.click();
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
    await ops.send({ t: "actor.use", target: { characterId: run.lirael.character }, use: { kind: "slot", level: 1 }, back: true } as never);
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
    await openGroup(panel, "Uses and rest");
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
    await hpApply(bandOf(panel)).tap();
    await waitFor("Lirael at one HP fewer", () => (hpOf(run.lirael).cur === hp - 1 ? true : null));
    assert.equal((await measured(panel)).sticks, true, "Apply let the band go");
    await pat.setViewportSize({ width: PHONE.width, height: PHONE.height });
    await pat.waitForTimeout(400);
    assert.equal((await measured(panel)).sticks, true, "the keyboard closing let the band go");
  });

  test("qb-10b. on a DM's tablet a tap on Apply lands though Temporary HP made the band too tall to stick while the amount was typed, and the band lets go after it", async () => {
    // The DM's, whose Mark dead leaves long numbers no room beside the heading.
    const context = await browser.newContext({ viewport: TABLET, hasTouch: true, reducedMotion: "reduce", storageState: await dmContext.storageState() });
    const tablet = await context.newPage();
    dmConsole.attach(tablet);
    const socket = new SocketWatch("dm tablet");
    await socket.attach(context, tablet);
    try {
      await openPage(tablet, `${server.origin}/r/${run.roomId}`);
      await at(tablet, { width: TABLET.width, height: 720, scale: 1 });
      let panel = await panelOf(tablet, run.lirael, "Lirael");
      // Room for the band with its numbers beside the heading, and none for it with them under it: it takes two fifths of the panel at most, the roll header's room with it (bandSticks.ts).
      const tall = await measured(panel);
      const spare = tall.room - (Math.ceil((tall.resting + BAND_FOOT_PX + ROLL_HEADER_PX) * 2.5) + 20);
      await at(tablet, { width: TABLET.width, height: 720 - spare, scale: 1 });
      panel = await panelOf(tablet, run.lirael, "Lirael");
      await openGroup(panel, "Uses and rest");
      const start = await measured(panel);
      assert.equal(start.sticks, true, `the band does not stick in ${start.room} px`);
      assert.equal(start.wrapped, false, "the numbers are under the heading already");
      await scrollTo(panel, 250);
      await hpField(bandOf(panel)).tap();
      await hpField(bandOf(panel)).pressSequentially("7");
      await ops.send({ t: "actor.hp", target: { characterId: run.lirael.character }, change: { kind: "temp", amount: 1500 } } as never);
      await waitFor("the numbers under the heading", async () => ((await measured(panel)).wrapped ? true : null), 4_000);
      assert.equal((await measured(panel)).sticks, true, "Temporary HP let the band go under the field");
      const from = socket.sent.length;
      await hpApply(bandOf(panel)).tap();
      await waitFor("the damage applied", () => (hpOf(run.lirael).temp === 1493 ? true : null), 4_000);
      assert.equal(opsSent(socket, from, "actor.hp").length, 1);
      await waitFor("the band let go after the tap", async () => ((await measured(panel)).sticks ? null : true), 4_000);
    } finally {
      await context.close();
      await ops.send({ t: "actor.hp", target: { characterId: run.lirael.character }, change: { kind: "temp", amount: 0 } } as never);
    }
  });

  test("qb-11. every verb's words stay inside its button, with its padding, on the Token panel and the character page at every width and interface size", async (t) => {
    const seen: string[] = [];
    const off: string[] = [];
    const measure = async (panel: Locator, where: string) => {
      // Two frames: the entry measures its new width in the first and draws its hint in the second.
      await dm.evaluate(() => new Promise((done) => (globalThis as unknown as { requestAnimationFrame(f: () => void): void }).requestAnimationFrame(() => (globalThis as unknown as { requestAnimationFrame(f: () => void): void }).requestAnimationFrame(() => done(null)))));
      const { scrolled } = await measured(panel);
      if (scrolled !== 0) off.push(`${where}: the panel opened ${scrolled} px down`);
      const verbs = await verbWords(panel);
      assert.deepEqual(verbs.map((verb) => verb.words), ["Damage", "Heal", "Temp HP", "Set"], where);
      seen.push(`${where}: ${Math.min(...verbs.map((verb) => verb.side))} px at the closest side`);
      for (const verb of verbs) if (verb.side < 4 - 0.5) off.push(`${where}: "${verb.words}" is ${verb.side} px from its choice's border`);
    };
    for (const scale of [1, 1.15, 1.3, 1.5, 2]) {
      const size = `${Math.round(scale * 100)}%`;
      await at(dm, { ...DESK, scale });
      await measure(await panelOf(dm, run.lirael, "Lirael"), `Token panel, side panel, ${size}`);
      await measure(await pageOf(dm, run.lirael), `character page, side panel, ${size}`);
      for (const surface of ["Token panel", "character page"] as const) {
        await at(dm, { ...PHONE, scale });
        const panel = surface === "Token panel" ? await panelOf(dm, run.lirael, "Lirael") : await pageOf(dm, run.lirael);
        for (const width of [390, 360, 320]) {
          await dm.setViewportSize({ width, height: PHONE.height });
          await measure(panel, `${surface}, ${width} px, ${size}`);
          if (scale !== 1.3) await shots.take(dm, `qb-11-${surface.toLowerCase().replace(" ", "-")}-${width}-${Math.round(scale * 100)}`);
        }
      }
    }
    t.diagnostic(`verbs: ${seen.join("; ")}`);
    assert.deepEqual(off, [], `${off.join("\n")}\nMeasured:\n${seen.join("\n")}`);
  });

  test("qb-12. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
