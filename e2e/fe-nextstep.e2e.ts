import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { fitScale, parseUiScale } from "../client/features/device/fit.ts";
import { theme } from "../client/lib/theme.ts";
import { ConsoleWatch, openPage, openSideTab, OpSocket, Shots, sideTabName, sleep, SocketWatch, startServer, movePlayersLine, waitFor, type Server, TURN_BOX } from "./harness.ts";
import { previewAs } from "./helpers/groups.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { PRESS_SETTLED_MS, pressSettled } from "./helpers/pressAgain.ts";
import { addSound } from "./soundRoom.ts";

/**
 * The notice that tells a player what to do next (fresh-eyes FE-05 and
 * FE-15): make a character, put it on the map, join the fight. On the real
 * server serving the production build with ROOM_SOUND on, with Dana the DM at a
 * 1280 px desk and Pat, who has just joined, on a phone.
 * - fe-nextstep-1: with no character Pat is told so, once out loud, and Make your character opens New character. What Pat typed there is still there from the notice, from Find my token's toast and from the name menu, which has the step first.
 * - fe-nextstep-2: in a room where players make no characters Pat is told to ask the DM, with no button to make one anywhere.
 * - fe-nextstep-3: it waits behind Sound's ask, the connection notice and the Viewing notice, and stands and is said after them.
 * - fe-nextstep-4: Dana's page, her View as a player and a table display have none.
 * - fe-nextstep-5: Place Thistle puts the token on the map and selects it, and the notice goes.
 * - fe-nextstep-6: three characters have a button each, by name, and one on a phone held sideways.
 * - fe-nextstep-7: where only the DM places tokens the notice says so, and goes as Dana places Thistle.
 * - fe-nextstep-8: a fight Dana has not started asks nothing. Join the fight adds Thistle once and opens Initiative with Thistle's Roll. Out of the fight again, Thistle is not asked back in.
 * - fe-nextstep-9: with a lent mule in the fight, Thistle placed late is still asked in.
 * - fe-nextstep-9b: during a fight, a double tap on Place Thistle places it and does not press the Join the fight that comes up there. A tap a moment later joins.
 * - fe-nextstep-10: it hides while Initiative shows, as a phone's sheet and in either half of the side panel, and shows where the lower half has no room or the panel is hidden.
 * - fe-nextstep-11: Dismiss puts focus on the map and lasts until a reload, or for the fight until a new one, even one that starts in the same moment.
 * - fe-nextstep-12: moved to another scene mid-fight, Pat places Thistle and is not asked to join. A page loaded after the move asks once, hears why not, and asks no more.
 * - fe-nextstep-13: with a slow server nothing is said of the token Pat placed until the server has it.
 * - fe-nextstep-14: in an upright phone's open sheet it is one row under the header, clear of the title and Close, and a very short sheet hides it.
 * - fe-nextstep-15: at every window and interface size, with and without a fight, every button is whole, 44 px, on the screen and clear of the toolbar, and the notice is in line.
 * - fe-notices-6: a map that is all black says why once that has lasted three seconds: nothing revealed, too dark for Thistle, else to ask the DM. What ends the black ends it, and it lines up at every size and in a phone's sheet. The way to a light that it names is there on a phone and on a computer.
 * - fe-notices-7: Dana, looking at that scene, is told so too, with the reason and the way to what changes it.
 * - fe-notices-8: a Dismiss and a Not now hold for the scene and its reason, so the next reason speaks, and that nobody of the party is there is told once, by the arrival notice or by this one.
 * - fe-nextstep-16: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus ninety-seven, one file
 * after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 97;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-nextstep-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

type Size = { width: number; height: number };
const DESK: Size = { width: 1280, height: 800 };
const PHONE: Size = { width: 390, height: 844 };
const PHONE_SIDEWAYS: Size = { width: 844, height: 390 };
const TV: Size = { width: 1280, height: 720 };

const MAKE = "You have no character yet. Make one here, or ask the DM to give you one.";
const ASK = "You have no character yet. Ask the DM to give you one.";
const PLACE = "Thistle is not on the map yet.";
const DM_PLACES = "Thistle is not on the map yet. The DM puts it there.";
const SEVERAL = "Your characters are not on the map yet.";
const JOIN = "A fight is on, and Thistle is not in it yet.";
const UNREVEALED = "You can't see any of this map yet. The DM shows it as you go.";
const TOO_DARK = "It's too dark for Thistle to see. To carry a light, open Thistle's action bar in full and choose Light.";
const ASK_WHY = "You can't see any of this map yet. If that seems wrong, ask the DM.";
/** The windows and interface sizes both notices about a black map are measured at. */
const BLACK_AT: readonly (Size & { scale: number })[] = [{ width: 1440, height: 900 }, PHONE, { width: 320, height: 568 }].flatMap((size) => [1, 1.3].map((scale) => ({ ...size, scale })));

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
const tvConsole = new ConsoleWatch("tv");

const run = {
  roomId: "",
  roomName: `E2E fe nextstep ${new Date().toISOString().slice(0, 19)}`,
  road: "",
  patId: "",
};

function actor(max: number) {
  return { hp: { cur: max, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

// ---------------------------------------------------------------- what the pages show and say

const step = (page: Page | Locator = pat, kind?: string) => page.locator(kind ? `[data-rvtt-next-step="${kind}"]` : "[data-rvtt-next-step]");
const button = (name: string) => step().getByRole("button", { name, exact: true });
/** Presses a button of the notice, once it takes presses: for a moment after one step took another's place it takes none. */
async function press(name: string): Promise<void> {
  await button(name).waitFor();
  await pressSettled();
  await button(name).tap();
}
const buttonNames = () => step().getByRole("button").evaluateAll((all) => all.map((b) => (b as unknown as { getAttribute(n: string): string | null }).getAttribute("aria-label") ?? (b as unknown as { innerText: string }).innerText.trim()));
const openSheet = () => pat.locator("dialog[data-rvtt-sheet][open]");
const middle = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const nameField = () => openSheet().getByRole("textbox", { name: "Name", exact: true });
const toast = (words: string) => pat.locator("[data-toast]").filter({ hasText: words }).first();

/** Waits for the notice of `kind`, and checks its words. */
async function stepIs(kind: string, words: string): Promise<void> {
  await step(pat, kind).waitFor();
  await step(pat, kind).getByText(words, { exact: true }).first().waitFor();
}

/** The notice is away, and stays away for the time a late one would take to come. */
async function noStep(why: string): Promise<void> {
  await waitFor(`no notice: ${why}`, async () => ((await step().count()) === 0 ? true : null));
  await sleep(500);
  assert.equal(await step().count(), 0, `the notice came back: ${why}`);
}

/** Every line the room's polite voice held on a page since it loaded. In place before the page's own scripts, since a notice speaks as the room opens. */
const HEAR = `(() => {
  const heard = [];
  globalThis.__heard = heard;
  const last = new Map();
  new MutationObserver(() => {
    for (const el of document.querySelectorAll("[data-rvtt-voice]")) {
      const text = (el.textContent ?? "").trim();
      if (text === (last.get(el) ?? "")) continue;
      last.set(el, text);
      if (text !== "") heard.push(text);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
})()`;

/** How many times a page said `words`. */
async function timesSaid(words: string, page: Page = pat): Promise<number> {
  const heard = await page.evaluate(() => (globalThis as unknown as { __heard: string[] }).__heard);
  return heard.filter((line) => line.includes(words)).length;
}

const said = (words: string, times = 1, page: Page = pat) => waitFor(`"${words}" said ${times} times`, async () => ((await timesSaid(words, page)) === times ? true : null));

/** Where focus is on Pat's page: the map's own target, in a window, sheet or panel, on the page's body, or elsewhere. */
function focusOn(): Promise<string> {
  return pat.evaluate(`(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "body";
    if (el.hasAttribute("data-focus-page")) return "map";
    if (el.closest("dialog[data-rvtt-sheet]")) return "sheet";
    const window = el.closest('[role="dialog"]');
    return window ? "window " + window.getAttribute("aria-label") : "elsewhere";
  })()`);
}

async function findMyToken(): Promise<void> {
  await pat.getByRole("button", { name: "Find my token", exact: true }).first().click();
}

/** A press of Find my token while the notice says the same: the notice wears a ring, and no toast repeats its words (LP123B-F-1). */
async function findPointsAtTheNotice(): Promise<void> {
  await findMyToken();
  await waitFor("the notice's ring", () => step().evaluate((el) => (el as unknown as { firstElementChild: { getAnimations(): unknown[] } }).firstElementChild.getAnimations().length > 0), 1_000);
  await sleep(300);
  assert.equal(await pat.locator("[data-toast]").count(), 0, "a toast repeats the notice");
}

/** Pat's name menu, opened. */
async function nameMenu(): Promise<Locator> {
  await pat.locator('header[data-rvtt-topbar] [data-chip="you"]').first().click();
  const menu = pat.locator('[role="menu"][data-chip-menu="you"]');
  await menu.waitFor();
  return menu;
}

const menuItems = (menu: Locator) => menu.locator("[data-chip-item]").evaluateAll((all) => all.map((el) => (el as unknown as { getAttribute(n: string): string | null }).getAttribute("data-chip-item") ?? ""));

async function closeSheets(): Promise<void> {
  while ((await openSheet().count()) > 0) {
    const before = await openSheet().count();
    await openSheet().first().getByRole("button", { name: /^Close / }).first().click();
    await waitFor("a sheet closed", async () => ((await openSheet().count()) < before ? true : null));
  }
}

/** A panel as a phone opens it, from the toolbar's list. */
async function openPanel(title: string): Promise<void> {
  await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await pat.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await openSheet().first().waitFor();
}

/** Pat's Initiative on a phone, from the turn strip. */
async function openInitiative(): Promise<void> {
  await pat.getByRole("button", { name: /^Initiative, round/ }).first().click();
  await pat.locator(TURN_BOX).first().waitFor();
}

/** Pat's page at a window and interface size, loaded afresh by its address, since a reload with a sheet open steps back off the sheet's history entry. */
async function patAt(size: Size, scale: number, store: Record<string, string | null> = {}): Promise<void> {
  await pat.setViewportSize(size);
  await pat.evaluate((all) => {
    for (const [key, value] of Object.entries(all)) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  }, { ...store, "rvtt.uiScale": String(scale) });
  await openPage(pat, `${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await pat.locator(".konvajs-content").first().waitFor();
}

// ---------------------------------------------------------------- what Dana does

/** An empty room again: no fight, the Road shown, no characters and no tokens, and players free to make characters. Each test builds what it needs from here. */
async function fresh(): Promise<void> {
  await ops.endFight();
  if (dmSocket.state!.meta.playerSceneId !== run.road) await ops.send({ t: "room.setPlayerScene", sceneId: run.road });
  await creating(true);
  const gone = new Set<string>();
  await waitFor("an empty room", async () => {
    const tokens = Object.keys(dmSocket.state!.tokens);
    const characters = Object.keys(dmSocket.state!.characters);
    for (const id of tokens.filter((id) => !gone.has(id))) {
      gone.add(id);
      await ops.send({ t: "token.delete", tokenId: id });
    }
    for (const id of characters.filter((id) => !gone.has(id))) {
      gone.add(id);
      await ops.send({ t: "character.delete", characterId: id });
    }
    return tokens.length === 0 && characters.length === 0 ? true : null;
  });
  await waitFor("Pat's empty room", () => (Object.keys(patSocket.state!.tokens).length + Object.keys(patSocket.state!.characters).length === 0 && !patSocket.state!.encounter ? true : null));
}

async function creating(on: boolean): Promise<void> {
  await ops.send({ t: "room.update", settings: { playersCreateCharacters: on } });
}

/** A character Dana gives Pat. */
async function give(name: string): Promise<string> {
  const id = uuidv7();
  await ops.send({ t: "character.create", character: { id, name, size: "medium", ownerIds: [run.patId], actor: actor(20) } });
  return id;
}

async function put(token: Record<string, unknown>): Promise<string> {
  const id = uuidv7();
  await ops.send({ t: "token.create", token: { id, sceneId: run.road, size: "medium", visibility: "all", ...token } });
  return id;
}

const putCharacter = (character: string, name: string, at: { x: number; y: number }, sceneId = run.road) => put({ kind: "pc", name, ...at, sceneId, disposition: "ally", actor: { ref: character } });
const putGoblin = (at: { x: number; y: number }, sceneId = run.road) => put({ kind: "monster", name: "Goblin", ...at, sceneId, disposition: "hostile", actor: { inline: actor(7) } });

/** A fight of `tokens`, on the first one's turn, which puts its row in every player's order. */
async function fight(...tokens: string[]): Promise<void> {
  await ops.send({ t: "encounter.start", entries: tokens.map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 20 - i })) });
  await ops.send({ t: "encounter.next" });
}

const rowsOf = (tokenId: string) => dmSocket.state?.encounter?.entries.filter((e) => e.tokenId === tokenId) ?? [];
const tokensOf = (character: string) => Object.values(dmSocket.state?.tokens ?? {}).filter((t) => "ref" in t.actor && t.actor.ref === character);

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
  run.road = dmSocket.state!.meta.playerSceneId!;

  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  run.patId = ((await done.json()) as { member: { id: string } }).member.id;

  const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
  await ops.send({ t: "scene.update", sceneId: run.road, patch: { name: "Road", bounds: { w: 24, h: 16 }, fogEnabled: false } });

  await openPage(pat, `${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await pat.locator(".konvajs-content").first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

// ---------------------------------------------------------------- the sizes

type Rect = { l: number; t: number; r: number; b: number };
type Drawn = { box: Rect; bar: Rect; tools: Rect; buttons: { name: string; rect: Rect; onTop: boolean; cut: boolean }[] };

/** The notice as drawn, in screen px, once it stands still. */
async function drawnStep(): Promise<Drawn> {
  const read = () =>
    pat.evaluate(`(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
      const box = document.querySelector("[data-rvtt-next-step]");
      const bar = document.querySelector("header[data-rvtt-topbar]");
      const tools = document.querySelector('nav[aria-label="Tools"]');
      if (!box || !bar || !tools) return null;
      return {
        box: rect(box),
        bar: rect(bar),
        tools: rect(tools),
        buttons: [...box.querySelectorAll("button")].map((el) => {
          const r = el.getBoundingClientRect();
          return { name: el.getAttribute("aria-label") ?? el.innerText.trim(), rect: rect(el), onTop: el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)), cut: el.scrollWidth > el.clientWidth + 1 };
        }),
      };
    })()`) as Promise<Drawn | null>;
  let last = "";
  return waitFor("the notice to stand still", async () => {
    const now = await read();
    const same = now !== null && JSON.stringify(now) === last;
    last = JSON.stringify(now);
    if (!same) await sleep(100);
    return same ? now : null;
  });
}

/** The notice's form in a window: the layout height is the window's over the interface size it shows at (noticeForm in client/features/nextStep/nextStep.ts, which reads the client's stores). */
function formAt(size: Size, scale: number): { row: boolean; places: number; wide: boolean } {
  const shown = fitScale(parseUiScale(String(scale)), size);
  const height = size.height / shown;
  return { row: height < 360, places: height < 500 ? 1 : 3, wide: size.width / shown >= theme.layout.wideMinWidth };
}

/** Every way the notice misses at one size: a button that is wrong, small, cut, covered or off the screen, or a box over the toolbar or the top bar. */
function misses(at: string, size: Size, seen: Drawn, want: readonly string[]): string[] {
  const off: string[] = [];
  const names = seen.buttons.map((b) => b.name);
  if (JSON.stringify(names) !== JSON.stringify(want)) off.push(`${at}: the buttons are ${JSON.stringify(names)}, not ${JSON.stringify(want)}`);
  for (const b of seen.buttons) {
    const { l, t, r, b: foot } = b.rect;
    if (r - l < theme.touch - 0.5 || foot - t < theme.touch - 0.5) off.push(`${at}: "${b.name}" is ${(r - l).toFixed(1)} x ${(foot - t).toFixed(1)} px`);
    if (l < -0.5 || t < -0.5 || r > size.width + 0.5 || foot > size.height + 0.5) off.push(`${at}: "${b.name}" leaves the screen`);
    if (!b.onTop) off.push(`${at}: "${b.name}" is covered`);
    if (b.cut) off.push(`${at}: "${b.name}" is cut`);
  }
  if (seen.box.b > seen.tools.t + 0.5) off.push(`${at}: the notice ends ${(seen.box.b - seen.tools.t).toFixed(1)} px under the toolbar's top`);
  if (seen.box.t < seen.bar.b - 0.5) off.push(`${at}: the notice starts ${(seen.bar.b - seen.box.t).toFixed(1)} px over the top bar's foot`);
  return off;
}

/** The longest name a character can have, which the notice cuts, and 24 of the widest letter, which it does not. */
const LONG = ["Ash of the Very Long and Winding Road Beside the Windswept Hills of Everglen Hollow", "Thistle of the Very Long and Winding Road Beside the Windswept Hills of Everglen H"].map((name) => name.slice(0, 80).trimEnd());
const WIDE = "W".repeat(24);

/** The windows measured at each interface size: the design's (appendix 1), with those whose layout is 360 to 400 px high, and the alignment sweep's. */
const SIZES: Record<string, Size[]> = {
  "1": [PHONE, { width: 320, height: 568 }, PHONE_SIDEWAYS, { width: 667, height: 375 }, { width: 800, height: 360 }, { width: 1440, height: 900 }],
  "1.3": [PHONE, { width: 320, height: 568 }, PHONE_SIDEWAYS, { width: 480, height: 320 }, { width: 1440, height: 900 }],
  "2": [PHONE, { width: 1440, height: 789 }, { width: 1440, height: 720 }],
};

describe("fe-nextstep: what a player who has just arrived does next", { concurrency: false }, () => {
  before(async () => {
    process.env.ROOM_SOUND = "1";
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await patContext.addInitScript(HEAR);
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    dmConsole.attach(dm);
    patConsole.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
    await enter();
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

  test("fe-nextstep-1. with no character Pat is told so, and Make your character opens New character, where what Pat typed is kept from the notice, the toast and the name menu", async () => {
    await stepIs("make", MAKE);
    assert.deepEqual(await buttonNames(), ["Dismiss", "Make your character"]);
    await said(MAKE);
    await shots.take(pat, "fe-nextstep-1-make");

    await press("Make your character");
    await nameField().waitFor();
    await noStep("Characters is open");
    assert.equal(await focusOn(), "sheet", "focus did not go to the panel the button opened");
    await nameField().fill("Thistle Half-typed");
    await closeSheets();
    await stepIs("make", MAKE);

    // Another panel in between, then the notice again.
    await openPanel("Chat");
    await closeSheets();
    await press("Make your character");
    assert.equal(await nameField().inputValue(), "Thistle Half-typed", "the notice opened a new form");
    await closeSheets();

    const menu = await nameMenu();
    assert.equal((await menuItems(menu))[0], "newCharacter", "the name menu does not start with the step");
    await shots.take(pat, "fe-nextstep-1-menu");
    await menu.locator('[data-chip-item="newCharacter"]').tap();
    assert.equal(await nameField().inputValue(), "Thistle Half-typed", "the name menu opened a new form");
    await closeSheets();
    await stepIs("make", MAKE);
    assert.equal(await timesSaid(MAKE), 1, "said again after a panel");

    // Words a screen reader has just been given stay in their region for five seconds, and the same words again are no news to it meanwhile.
    await waitFor("the voice's region to empty", async () => ((await pat.locator("[data-rvtt-voice]").allTextContents()).every((text) => text.trim() === "") ? true : null));
    await findPointsAtTheNotice();
    await said(MAKE, 2);
    // Dismissed, the notice no longer answers the press, so a toast does.
    await press("Dismiss");
    await findMyToken();
    await toast("You have no character yet.").getByRole("button", { name: "Make your character" }).tap();
    assert.equal(await nameField().inputValue(), "Thistle Half-typed", "Find my token's toast opened a new form");
    await closeSheets();
    await patAt(PHONE, 1);
  });

  test("fe-nextstep-2. in a room where players make no characters Pat is told to ask the DM, and nothing offers to make one", async () => {
    await creating(false);
    try {
      await stepIs("ask", ASK);
      assert.deepEqual(await buttonNames(), ["Dismiss"]);
      await said(ASK);
      await shots.take(pat, "fe-nextstep-2-ask");
      await findPointsAtTheNotice();
      const menu = await nameMenu();
      assert.ok(!(await menuItems(menu)).includes("newCharacter"), "the name menu offers a character Pat cannot make");
      await pat.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
    } finally {
      await creating(true);
    }
    await stepIs("make", MAKE);
  });

  test("fe-nextstep-3. it waits behind Sound's ask, the connection notice and the Viewing notice, and stands and is said after them", async () => {
    // Sound's ask, up before the notice ever stood on this page.
    const song = await addSound({ context: dmContext, origin: server.origin, roomId: run.roomId, ops, id: uuidv7(), name: "Tavern", use: "music", ms: 60_000 });
    await ops.send({ t: "music.play", run: uuidv7(), soundId: song, order: [song], repeat: "all", fade: 0 });
    try {
      await patAt(PHONE, 1, { "rvtt.roomSound": null });
      const ask = pat.getByRole("status").filter({ hasText: "The DM is playing sound for the room." });
      await ask.waitFor();
      await noStep("Sound asks");
      assert.equal(await timesSaid(MAKE), 0, "said while it did not show");
      await ask.getByRole("button", { name: "Stay muted" }).tap();
      await stepIs("make", MAKE);
      await said(MAKE);
    } finally {
      await ops.send({ t: "sound.stopAll" });
    }

    // The connection notice, once it is due.
    const closes = patSocket.closes;
    patConsole.expectSocketFailures = true;
    await patContext.setOffline(true);
    try {
      await waitFor("Pat's socket to drop", () => patSocket.closes > closes || null, 45_000);
      await pat.getByText(/^(You are offline\.|Reconnecting…)/).first().waitFor();
      await noStep("the connection notice stands");
    } finally {
      await patContext.setOffline(false);
    }
    await pat.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    patConsole.expectSocketFailures = false;
    await stepIs("make", MAKE);
    assert.equal(await timesSaid(MAKE), 1, "said again after a reconnect");

    // Another floor of the scene, which Pat looks at.
    const upper = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Road", bounds: { w: 24, h: 16 } }, floor: { beside: run.road, side: "above", besideName: "Ground floor", name: "Upper floor" } });
    await ops.send({ t: "floor.open", sceneId: upper, open: true });
    try {
      await waitFor("the upper floor on Pat's phone", () => patSocket.state?.scenes[upper]);
      await pickFloor(upper);
      const viewing = pat.locator('[data-floors="notice"]');
      await viewing.waitFor();
      await noStep("the Viewing notice stands");
      await viewing.getByRole("button", { name: /^Back to / }).tap();
      await viewing.waitFor({ state: "detached" });
      await stepIs("make", MAKE);
    } finally {
      await ops.send({ t: "scene.delete", sceneId: upper });
    }
  });

  test("fe-nextstep-4. Dana's page, her View as a player and a table display have none, and the preview's name menu no Make your character", async () => {
    await stepIs("make", MAKE);
    assert.equal(await step(dm).count(), 0, "the DM's own page has the notice");
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.locator(".konvajs-content").first().waitFor();
    await sleep(500);
    assert.equal(await step(dm).count(), 0, "View as a player has the notice");
    await preview.locator('[data-chip="you"]').first().click();
    const menu = dm.locator('[role="menu"][data-chip-menu="you"]');
    await menu.waitFor();
    assert.ok(!(await menuItems(menu)).includes("newCharacter"), "the preview's name menu offers to make a character");
    await dm.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });

    const tvContext = await browser.newContext({ viewport: TV });
    try {
      const tv = await tvContext.newPage();
      tvConsole.attach(tv);
      const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
      assert.equal(res.status(), 201, await res.text());
      const { code } = (await res.json()) as { code: string };
      await tv.goto(`${server.origin}/display`);
      await tv.getByLabel("Code from the DM's screen").fill(code);
      await tv.getByRole("button", { name: "Connect" }).click();
      await tv.locator(".konvajs-content").first().waitFor();
      await sleep(500);
      assert.equal(await step(tv).count(), 0, "the table display has the notice");
    } finally {
      await tvContext.close();
    }
  });

  test("fe-nextstep-5. Place Thistle puts the token on the map and selects it, and the notice goes", async () => {
    await fresh();
    const thistle = await give("Thistle");
    await stepIs("place", PLACE);
    assert.deepEqual(await buttonNames(), ["Dismiss", "Place Thistle"]);
    await said(PLACE);
    await shots.take(pat, "fe-nextstep-5-place");
    await findPointsAtTheNotice();
    await shots.take(pat, "fe-nextstep-5-pointed-at");
    await press("Place Thistle");
    const token = await waitFor("Thistle on the map", () => tokensOf(thistle)[0]);
    await noStep("Thistle is on the map");
    assert.equal(await focusOn(), "map");
    assert.equal(tokensOf(thistle).length, 1);
    const { w, h } = dmSocket.state!.scenes[run.road]!.bounds;
    assert.ok(token.x >= 0 && token.x < w && token.y >= 0 && token.y < h, `Thistle stands at ${token.x}, ${token.y}`);
    // Selected with its window closed, as any token a placement puts down, so an arrow key moves it.
    assert.equal(await pat.getByRole("dialog", { name: "Thistle actions" }).count(), 0, "placing opened Thistle's window");
    await pat.keyboard.press("ArrowRight");
    await waitFor("Thistle a square to the right", () => (tokensOf(thistle)[0]!.x === token.x + 1 ? true : null), 10_000);
  });

  test("fe-nextstep-6. three characters have a button each, by name, and one on a phone held sideways", async () => {
    await fresh();
    const thistle = await give("Thistle");
    await give("Bramble");
    await give("Ash");
    await stepIs("place", SEVERAL);
    await waitFor("three Place buttons", async () => ((await buttonNames()).length === 4 ? true : null));
    assert.deepEqual(await buttonNames(), ["Place Ash", "Place Bramble", "Place Thistle", "Dismiss"]);
    await shots.take(pat, "fe-nextstep-6-three");
    await findPointsAtTheNotice();
    await pat.setViewportSize(PHONE_SIDEWAYS);
    try {
      await waitFor("one Place button", async () => ((await buttonNames()).length === 2 ? true : null));
      assert.deepEqual(await buttonNames(), ["Dismiss", "Place Ash"]);
    } finally {
      await pat.setViewportSize(PHONE);
    }
    await press("Place Thistle");
    await waitFor("Thistle on the map", () => tokensOf(thistle)[0]);
    await noStep("one of three is on the map");
  });

  test("fe-nextstep-7. where only the DM places tokens the notice says so, and goes as Dana places Thistle", async () => {
    await fresh();
    await creating(false);
    const thistle = await give("Thistle");
    await stepIs("dmPlaces", DM_PLACES);
    assert.deepEqual(await buttonNames(), ["Dismiss"]);
    await findPointsAtTheNotice();
    // Focus in the notice as it leaves goes to the map, not off the page.
    await button("Dismiss").focus();
    await putCharacter(thistle, "Thistle", { x: 4, y: 4 });
    await noStep("Dana placed Thistle");
    await waitFor("focus on the map", async () => ((await focusOn()) === "map" ? true : null), 5_000);
  });

  test("fe-nextstep-8. a fight Dana has not started asks nothing, Join the fight adds Thistle once and opens Initiative with Thistle's Roll, and out of the fight again Thistle is not asked back in", async () => {
    await fresh();
    const thistle = await putCharacter(await give("Thistle"), "Thistle", { x: 4, y: 4 });
    const goblin = await putGoblin({ x: 9, y: 4 });
    await waitFor("Thistle on Pat's phone", () => patSocket.state?.tokens[thistle]);
    await noStep("no fight is on");
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: goblin, value: 20 }] });
    await waitFor("the fight on Pat's phone", () => patSocket.state?.encounter);
    await noStep("Dana still prepares the fight");
    await ops.send({ t: "encounter.next" });
    await stepIs("join", JOIN);
    assert.deepEqual(await buttonNames(), ["Dismiss", "Join the fight"]);
    await said(JOIN);
    await shots.take(pat, "fe-nextstep-8-join");
    await press("Join the fight");
    await waitFor("Thistle's row", () => rowsOf(thistle)[0]);
    const row = pat.locator("li[data-entry-row]").filter({ hasText: "Thistle" });
    await row.getByRole("button", { name: /^Roll/ }).first().waitFor();
    assert.equal(rowsOf(thistle).length, 1);
    await closeSheets();
    await noStep("Thistle is in the fight");

    await ops.send({ t: "encounter.remove", entryIds: [rowsOf(thistle)[0]!.id] });
    await waitFor("Thistle out of the fight", () => (patSocket.state?.encounter?.entries.some((e) => e.tokenId === thistle) ? null : true));
    await noStep("Dana took Thistle out of the fight");
    await openInitiative();
    await pat.getByRole("button", { name: "Add Thistle", exact: true }).waitFor();
    await closeSheets();
  });

  test("fe-nextstep-9. with a lent mule in the fight, Thistle placed late is still asked in", async () => {
    await fresh();
    const character = await give("Thistle");
    const goblin = await putGoblin({ x: 9, y: 4 });
    const mule = await put({ kind: "npc", name: "Mule", x: 5, y: 6, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor(11) } });
    await fight(goblin, mule);
    await waitFor("the fight on Pat's phone", () => patSocket.state?.encounter);
    // Find my token finds the mule, so no token is missing.
    await noStep("the mule is on the map and in the fight");
    await putCharacter(character, "Thistle", { x: 4, y: 4 });
    await stepIs("join", JOIN);
  });

  test("fe-nextstep-9b. a double tap on Place Thistle during a fight places it and joins nothing, and a tap once Join the fight stands there joins", async () => {
    await fresh();
    const character = await give("Thistle");
    await fight(await putGoblin({ x: 9, y: 4 }));
    await stepIs("place", PLACE);
    await pressSettled();
    const at = middle((await button("Place Thistle").boundingBox())!);
    await pat.touchscreen.tap(at.x, at.y);
    await sleep(150);
    await pat.touchscreen.tap(at.x, at.y);
    const token = await waitFor("Thistle on the map", () => tokensOf(character)[0]);
    await stepIs("join", JOIN);
    const join = (await button("Join the fight").boundingBox())!;
    assert.ok(at.x > join.x && at.x < join.x + join.width && at.y > join.y && at.y < join.y + join.height, "Join the fight came up under the finger");
    // Long enough for a wrong second press to reach the room and come back.
    await sleep(PRESS_SETTLED_MS + 400);
    assert.equal(rowsOf(token.id).length, 0, "the second tap joined the fight");
    assert.equal(await openSheet().count(), 0, "the second tap opened Initiative");
    await pat.touchscreen.tap(at.x, at.y);
    await waitFor("Thistle in the fight", () => rowsOf(token.id).length === 1 || null);
    await closeSheets();
  });

  test("fe-nextstep-10. it hides while Initiative shows, on a phone and in either half of the side panel, and shows where the lower half has no room or the panel is hidden", async () => {
    await fresh();
    await putCharacter(await give("Thistle"), "Thistle", { x: 4, y: 4 });
    await fight(await putGoblin({ x: 9, y: 4 }));
    await stepIs("join", JOIN);
    await openInitiative();
    await noStep("Initiative is the open sheet");
    await closeSheets();
    await stepIs("join", JOIN);
    const desk = { "rvtt.sidePanel": null, "rvtt.sidePanelSplit": null };
    try {
      await patAt(DESK, 1, desk);
      await pat.getByRole("tabpanel", { name: sideTabName("Initiative") }).waitFor();
      await noStep("Initiative is the open tab");
      await openSideTab(pat, "Chat");
      await stepIs("join", JOIN);
      await shots.take(pat, "fe-nextstep-10-desk");

      await patAt(DESK, 1, { "rvtt.sidePanelSplit": JSON.stringify({ player: { top: "log", below: "tracker" } }) });
      const below = pat.getByRole("group", { name: "Initiative below", exact: true });
      await below.waitFor();
      await noStep("Initiative is the lower half");
      // Too short for two halves, the panel shows the Log alone.
      await pat.setViewportSize({ width: DESK.width, height: 340 });
      await below.waitFor({ state: "hidden" });
      await stepIs("join", JOIN);
      await pat.setViewportSize(DESK);
      await below.waitFor();
      await noStep("the lower half is back");
      await pat.getByRole("button", { name: "Hide panels" }).click();
      await stepIs("join", JOIN);
    } finally {
      await patAt(PHONE, 1, desk);
    }
  });

  test("fe-nextstep-11. Dismiss puts focus on the map and lasts until a reload, or for the fight until a new one, even one that starts in the same moment", async () => {
    await fresh();
    const character = await give("Thistle");
    await stepIs("place", PLACE);
    await said(PLACE);
    await press("Dismiss");
    await noStep("dismissed");
    assert.equal(await focusOn(), "map");
    // Find my token still says it, since Pat asked.
    await findMyToken();
    await toast(PLACE).getByRole("button", { name: "Place Thistle" }).waitFor();
    await patAt(PHONE, 1);
    await stepIs("place", PLACE);
    await said(PLACE);

    await putCharacter(character, "Thistle", { x: 4, y: 4 });
    const goblins = [await putGoblin({ x: 9, y: 4 }), await putGoblin({ x: 11, y: 4 })];
    await fight(goblins[0]!);
    await stepIs("join", JOIN);
    await said(JOIN);
    await press("Dismiss");
    await noStep("dismissed for this fight");
    await ops.send({ t: "encounter.add", entries: [{ id: uuidv7(), tokenId: goblins[1]!, value: 5 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("the second goblin in Pat's order", () => (patSocket.state?.encounter?.entries.some((e) => e.tokenId === goblins[1]) ? true : null));
    await noStep("the same fight, with another goblin in it");

    await Promise.all([ops.send({ t: "encounter.end" }), fight(goblins[0]!)]);
    await stepIs("join", JOIN);
    await said(JOIN, 2);
  });

  test("fe-nextstep-12. moved to another scene mid-fight, Pat places Thistle and is not asked to join, and a page loaded after the move asks once, hears why not, and asks no more", async () => {
    await fresh();
    const character = await give("Thistle");
    const thistle = await putCharacter(character, "Thistle", { x: 4, y: 4 });
    await fight(await putGoblin({ x: 9, y: 4 }), thistle);
    await waitFor("Thistle's row on Pat's phone", () => (patSocket.state?.encounter?.entries.some((e) => e.tokenId === thistle) ? true : null));
    const bridge = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: bridge, name: "Bridge", bounds: { w: 24, h: 16 }, fogEnabled: false } });
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "all" } });
    try {
      await ops.send({ t: "room.setPlayerScene", sceneId: bridge });
      await stepIs("place", PLACE);
      await press("Place Thistle");
      // Dana still looks at the Road, so only Pat's page holds the bridge's tokens.
      const second = await waitFor("Thistle on the bridge", () => Object.values(patSocket.state?.tokens ?? {}).find((t) => t.sceneId === bridge && "ref" in t.actor && t.actor.ref === character));
      await noStep("the page saw Thistle in this fight");

      await patAt(PHONE, 1);
      await stepIs("join", JOIN);
      await press("Join the fight");
      await toast("Thistle is already in the fight.").waitFor();
      await closeSheets();
      await noStep("the server refused the join");
      assert.deepEqual([rowsOf(thistle).length, rowsOf(second.id).length], [1, 0]);
      // A goblin that comes into view and leaves it again is no new fight.
      const goblin = await putGoblin({ x: 12, y: 8 }, bridge);
      const row = uuidv7();
      await ops.send({ t: "encounter.add", entries: [{ id: row, tokenId: goblin, value: 5 }] });
      await waitFor("the goblin in Pat's order", () => (patSocket.state?.encounter?.entries.some((e) => e.id === row) ? true : null));
      await noStep("a goblin came into view");
      await ops.send({ t: "encounter.remove", entryIds: [row] });
      await waitFor("the goblin out of Pat's order", () => (patSocket.state?.encounter?.entries.some((e) => e.id === row) ? null : true));
      await noStep("the goblin left view");
    } finally {
      await ops.send({ t: "room.update", settings: { playersSeeOrder: "party" } });
      await ops.endFight();
      await ops.send({ t: "room.setPlayerScene", sceneId: run.road });
      await ops.send({ t: "scene.delete", sceneId: bridge });
    }
  });

  test("fe-nextstep-13. with a slow server nothing is said of the token Pat placed until the server has it", async () => {
    await fresh();
    const character = await give("Thistle");
    await fight(await putGoblin({ x: 9, y: 4 }));
    // Another of Pat's pages, whose new token waits on the way until the test lets it go.
    const page = await patContext.newPage();
    const slowConsole = new ConsoleWatch("pat's slow page");
    slowConsole.attach(page);
    const wire = { hold: true, held: [] as string[], up: null as WebSocketRoute | null };
    await page.routeWebSocket(/\/ws\?room=/, (ws) => {
      const up = ws.connectToServer();
      wire.up = up;
      ws.onMessage((m) => {
        if (wire.hold && typeof m === "string" && m.includes('"token.create"')) wire.held.push(m);
        else up.send(m);
      });
      up.onMessage((m) => ws.send(m));
    });
    try {
      await openPage(page, `${server.origin}/r/${run.roomId}`);
      await step(page, "place").waitFor();
      await said(PLACE, 1, page);
      await step(page).getByRole("button", { name: "Place Thistle", exact: true }).tap();
      await step(page, "join").waitFor();
      assert.equal(wire.held.length, 1, "the token went out");
      await sleep(1_000);
      assert.equal(await timesSaid(JOIN, page), 0, "said before the server had the token");
      wire.hold = false;
      for (const frame of wire.held.splice(0)) wire.up!.send(frame);
      await waitFor("Thistle on the map", () => tokensOf(character)[0]);
      await said(JOIN, 1, page);
      assert.deepEqual(slowConsole.errors, []);
    } finally {
      await page.close();
    }
  });

  test("fe-nextstep-14. in an upright phone's open sheet it is one row under the header, clear of the title and Close, and a very short sheet hides it", async () => {
    await fresh();
    const thistle = await give("Thistle");
    await step(pat, "place").waitFor();
    await openPanel("Chat");
    const inside = step(openSheet(), "place");
    await inside.waitFor();
    assert.equal(await step().count(), 1, "it stands over the map too");
    assert.deepEqual(await buttonNames(), ["Place Thistle", "Dismiss"]);
    assert.equal(await button("Dismiss").textContent(), "", "its Dismiss is not the X of the one row");
    const box = (await inside.boundingBox())!;
    assert.ok(box.height < 2 * theme.touch, `the one row is ${box.height.toFixed(1)} px high`);
    // Each takes a tap at its middle, which a notice over it would take instead.
    const close = openSheet().getByRole("button", { name: "Close Chat", exact: true });
    await close.tap({ trial: true });
    const under = (await close.boundingBox())!;
    assert.ok(box.y >= under.y + under.height - 0.5, `the notice starts ${(under.y + under.height - box.y).toFixed(1)} px over Close's foot`);
    for (const name of await buttonNames()) await button(name).tap({ trial: true });
    assert.deepEqual(alignmentLines(await measureAlignment(step()), "in the Log's sheet"), []);
    await shots.take(pat, "fe-nextstep-14-sheet");
    // Focus in it as it leaves goes to the sheet's title, not off the page.
    await button("Dismiss").focus();
    const token = await putCharacter(thistle, "Thistle", { x: 4, y: 4 });
    await noStep("Dana placed Thistle");
    assert.equal(await focusOn(), "sheet");
    await ops.send({ t: "token.delete", tokenId: token });
    await inside.waitFor();
    await close.tap();
    await openSheet().waitFor({ state: "detached" });
    await stepIs("place", PLACE);
    assert.equal(await button("Dismiss").textContent(), "Dismiss", "it did not go back to its full form over the map");
    try {
      await patAt({ width: 480, height: 320 }, 1.3);
      await step(pat, "place").waitFor();
      assert.deepEqual(await buttonNames(), ["Place Thistle", "Dismiss"]);
      await openPanel("Chat");
      await noStep("the Log covers the screen");
      await closeSheets();
      await step(pat, "place").waitFor();
    } finally {
      await patAt(PHONE, 1);
    }
  });

  test("fe-nextstep-15. at every window and interface size, with and without a fight, every button is whole, 44 px, on the screen and clear of the toolbar, and the notice is in line", async () => {
    const off: string[] = [];
    const rooms: string[] = [];
    /** Measures the notice of `kind` in each window at `scale`. `places` are the names its Place buttons carry, by name. */
    const measure = async (what: string, kind: string, scale: number, names: (form: { row: boolean; places: number }) => string[]) => {
      for (const size of SIZES[String(scale)]!) {
        const form = formAt(size, scale);
        const at = `${what}, ${size.width} x ${size.height} at ${Math.round(scale * 100)}%`;
        await pat.setViewportSize(size);
        await sleep(200);
        // Initiative, a computer's first tab, holds the join itself.
        if (form.wide) await openSideTab(pat, "Chat");
        else await closeSheets();
        // The one button to take ends the row, after Dismiss. In the one row of a low window Dismiss is the X at its end.
        const takes = names(form);
        const want = takes.length === 1 && !form.row ? ["Dismiss", ...takes] : [...takes, "Dismiss"];
        await step(pat, kind).waitFor();
        await waitFor(`${at}: its buttons`, async () => ((await buttonNames()).length === want.length ? true : null)).catch(() => {});
        const seen = await drawnStep();
        off.push(...misses(at, size, seen, want));
        off.push(...alignmentLines(await measureAlignment(step()), at));
        rooms.push(`${at}: ${(seen.box.b - seen.box.t).toFixed(0)} high, ${(seen.tools.t - seen.box.b).toFixed(0)} left`);
        await shots.take(pat, `fe-nextstep-15-${what.replaceAll(" ", "-")}-${size.width}x${size.height}-${Math.round(scale * 100)}`);
      }
    };
    try {
      for (const scale of Object.keys(SIZES).map(Number)) {
        await fresh();
        const characters = [];
        for (const name of [...LONG, WIDE]) characters.push(await give(name));
        const place = (form: { places: number }) => [...LONG, WIDE].map((name) => `Place ${name}`).slice(0, form.places);
        await patAt(PHONE, scale);
        await measure("three to place", "place", scale, place);
        await fight(await putGoblin({ x: 9, y: 4 }));
        await measure("three to place in a fight", "place", scale, place);

        for (const id of characters.splice(1)) await ops.send({ t: "character.delete", characterId: id });
        await measure("one to place in a fight", "place", scale, () => [`Place ${LONG[0]!}`]);
        const token = await putCharacter(characters[0]!, LONG[0]!, { x: 4, y: 4 });
        await measure("a long name to join", "join", scale, (form) => [form.row ? `Join with ${LONG[0]!}` : "Join the fight"]);

        await ops.send({ t: "token.delete", tokenId: token });
        await ops.send({ t: "character.delete", characterId: characters[0]! });
        const wide = await give(WIDE);
        await creating(false);
        await measure("the DM places in a fight", "dmPlaces", scale, () => []);
        await putCharacter(wide, WIDE, { x: 4, y: 4 });
        await measure("wide letters to join", "join", scale, (form) => [form.row ? `Join with ${WIDE}` : "Join the fight"]);
      }
    } finally {
      // The room each box left above the toolbar, which chose the height the one-row form starts at.
      console.log(rooms.join("\n"));
      await patAt(PHONE, 1);
      await fresh();
    }
    assert.deepEqual(off, []);
  });

  test("fe-notices-6. a map that is all black says why once it has lasted, and what ends the black ends it (LP101-DARK-WHY)", async () => {
    await fresh();
    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 24, h: 16 }, fogEnabled: true } });
    const thistle = await give("Thistle");
    const token = await putCharacter(thistle, "Thistle", { x: 4, y: 4 }, vault);
    try {
      await ops.send({ t: "room.setPlayerScene", sceneId: vault });
      await waitFor("Pat on the Vault", () => (patSocket.state?.meta.playerSceneId === vault ? true : null));
      await sleep(1_500);
      assert.equal(await step().count(), 0, "a map just come to is not told of yet");
      await stepIs("black", UNREVEALED);
      await said(UNREVEALED);
      assert.deepEqual(await buttonNames(), ["Dismiss"]);
      await ops.send({ t: "fog.live", sceneId: vault, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 2, y: 2, w: 6, h: 6 } }] });
      await noStep("Dana revealed a part");

      await ops.send({ t: "fog.reset", sceneId: vault, to: "hidden" });
      await ops.send({ t: "scene.update", sceneId: vault, patch: { vision: { on: true, light: "dark" } } });
      await stepIs("black", TOO_DARK);
      await said(TOO_DARK);
      const off: string[] = [];
      for (const view of BLACK_AT) {
        const at = `${view.width}-${view.scale * 100}`;
        await patAt(view, view.scale);
        await stepIs("black", TOO_DARK);
        off.push(...misses(at, view, await drawnStep(), ["Dismiss"]), ...alignmentLines(await measureAlignment(step()), at));
        await shots.take(pat, `fe-notices-black-player-${at}`);
      }
      await patAt(PHONE, 1);
      await openPanel("Chat");
      await openSheet().locator('[data-rvtt-next-step="black"]').waitFor();
      off.push(...alignmentLines(await measureAlignment(step()), "in Chat's sheet"));
      await shots.take(pat, "fe-notices-black-player-sheet");
      await closeSheets();
      assert.deepEqual(off, []);
      // The way that the words name. A phone's bar rests with Light behind Expand, and a computer's keeps it folded under More.
      for (const size of [PHONE, DESK]) {
        await patAt(size, 1);
        await stepIs("black", TOO_DARK);
        await findMyToken();
        if (size === DESK) await pat.locator('button[data-kind="openLine"]').filter({ hasText: /^MoreLight, /, visible: true }).waitFor();
        const light = pat.getByRole("button", { name: "Light", exact: true });
        const whole = size === PHONE ? pat.getByRole("button", { name: "Expand", exact: true }) : pat.locator('button[data-kind="openLine"]').filter({ hasText: /^More/, visible: true });
        await whole.waitFor();
        assert.equal(await light.count(), 0, `Light at ${size.width} before the bar is open in full`);
        await whole.click();
        await pressSettled();
        await light.click();
        await pat.getByRole("group", { name: "Light", exact: true }).getByRole("radio", { name: /^Torch/ }).click();
        await noStep(`Thistle carries a torch at ${size.width}`);
        await ops.send({ t: "token.update", tokenId: token, patch: { light: null } });
        await ops.send({ t: "fog.reset", sceneId: vault, to: "hidden" });
      }
      await patAt(PHONE, 1);

      // The words are the same whatever else keeps Thistle from seeing.
      await ops.send({ t: "token.delete", tokenId: token });
      await ops.send({ t: "fog.reset", sceneId: vault, to: "hidden" });
      // Nobody of the party stands on the black map, so the step offers no Place that could only be refused.
      await stepIs("dmPlaces", DM_PLACES);
      await press("Dismiss");
      await stepIs("black", ASK_WHY);
      await said(ASK_WHY);
      await press("Dismiss");
      await noStep("dismissed");
      assert.equal(await focusOn(), "map");
    } finally {
      await patAt(PHONE, 1);
      await ops.send({ t: "room.setPlayerScene", sceneId: run.road });
      await ops.send({ t: "scene.delete", sceneId: vault });
    }
  });

  test("fe-notices-7. Dana is told that players see only black on the scene shown, why, and where to change it (LP101-DARK-WHY)", async () => {
    await fresh();
    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 24, h: 16 }, fogEnabled: true } });
    const thistle = await give("Thistle");
    const told = dm.locator("[data-rvtt-black-map]").filter({ visible: true });
    const says = async (reason: string, words: string) => {
      await dm.locator(`[data-rvtt-black-map="${reason}"]`).filter({ visible: true }).waitFor();
      assert.ok(((await told.textContent()) ?? "").includes(words), `it says ${await told.textContent()}`);
      await said(words, 1, dm);
    };
    const names = () => told.getByRole("button").allTextContents();
    const gone = async (why: string) => {
      await told.waitFor({ state: "detached" });
      await sleep(500);
      assert.equal(await told.count(), 0, `the notice came back: ${why}`);
    };
    const dmAt = async (size: Size, scale: number) => {
      await dm.setViewportSize(size);
      await dm.evaluate((value) => localStorage.setItem("rvtt.uiScale", value), String(scale));
      await openPage(dm, `${server.origin}/r/${run.roomId}`);
      await dm.locator(".konvajs-content").first().waitFor();
      await waitFor("Dana on the Vault", () => (dmSocket.you?.sceneId === vault ? true : null));
    };
    // Pat's page hears itself from its load on. Dana's starts here.
    await dm.evaluate(HEAR);
    try {
      await ops.send({ t: "room.setPlayerScene", sceneId: vault });
      await waitFor("Pat on the Vault", () => (patSocket.state?.meta.playerSceneId === vault ? true : null));
      await sleep(4_000);
      assert.equal(await told.count(), 0, "Dana still looks at the Road");
      await openSideTab(dm, "Scenes");
      await dm.getByRole("tabpanel", { name: /^Scenes/ }).getByRole("button", { name: /^Vault(?! \()/ }).first().click();
      await says("reveal", "Players can't see any of Vault yet: nothing is revealed.");
      assert.deepEqual(await names(), ["Open Fog", "Not now"]);
      await told.getByRole("button", { name: "Open Fog", exact: true }).click();
      await dm.locator('nav[aria-label="Tools"] [aria-pressed="true"]').filter({ hasText: "Fog" }).first().waitFor();
      await gone("the Fog tool is out");
      const tool = (name: string) => dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name, exact: true }).click();
      await tool("Select");
      await told.waitFor();
      assert.equal(await told.getAttribute("data-rvtt-black-map"), "reveal", "still nothing is revealed");
      await tool("Fog");
      await gone("the Fog tool is out again");
      await ops.send({ t: "fog.live", sceneId: vault, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 2, y: 2, w: 6, h: 6 } }] });
      await gone("a part is revealed");

      await ops.send({ t: "fog.reset", sceneId: vault, to: "hidden" });
      await ops.send({ t: "scene.update", sceneId: vault, patch: { vision: { on: true, light: "dark" } } });
      await sleep(4_000);
      await gone("the Fog tool is still out");
      await tool("Select");
      await says("nobody", "Players can't see any of Vault: nobody of the party is there.");
      assert.deepEqual(await names(), ["Not now"]);
      const token = await putCharacter(thistle, "Thistle", { x: 4, y: 4 }, vault);
      await says("dark", "Players can't see any of Vault: it's dark, and nobody there has a light or Darkvision.");
      assert.deepEqual(await names(), ["Open Fog and vision", "Not now"]);
      const off: string[] = [];
      for (const view of BLACK_AT) {
        const at = `${view.width}-${view.scale * 100}`;
        await dmAt(view, view.scale);
        await dm.locator('[data-rvtt-black-map="dark"]').filter({ visible: true }).waitFor();
        await sleep(300);
        off.push(...alignmentLines(await measureAlignment(told), at));
        for (const button of await told.getByRole("button").all()) {
          await button.click({ trial: true });
          const box = (await button.boundingBox())!;
          if (box.height < 43.5 || box.x < 0 || box.x + box.width > view.width) off.push(`${at}: ${await button.textContent()} at ${JSON.stringify(box)}`);
        }
        const lines = await told.getByText("Not now", { exact: true }).evaluate((el) => {
          const words = el.ownerDocument.createRange();
          words.selectNodeContents(el);
          return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size;
        });
        if (lines !== 1) off.push(`${at}: Not now on ${lines} lines`);
        await shots.take(dm, `fe-notices-black-dm-${at}`);
      }
      assert.deepEqual(off, []);

      // Held sideways, the words stand whole in the room More would take. Where they do not, More reads them out.
      await ops.send({ t: "scene.update", sceneId: vault, patch: { vision: { on: false, light: "dark" } } });
      for (const [name, cut] of [["Mill yard by night", false], ["The Sunken Halls of the Forgotten Kings of Mill Hill", true]] as const) {
        await ops.send({ t: "scene.update", sceneId: vault, patch: { name } });
        await dmAt({ width: 844, height: 390 }, 1);
        await dm.locator('[data-rvtt-black-map="reveal"]').filter({ visible: true }).waitFor();
        await sleep(300);
        const last = () =>
          told.getByText("nothing is revealed.").evaluate((el) => {
            const { clientHeight, scrollHeight } = el.parentElement!;
            return scrollHeight <= clientHeight + 1;
          });
        assert.equal(await last(), !cut, `${name}: whether the last words show`);
        assert.deepEqual((await names()).slice(0, -2), cut ? ["More"] : [], name);
        const middle = async (of: Locator) => {
          const box = (await of.boundingBox())!;
          return box.y + box.height / 2;
        };
        const [words, button] = [await middle(told.getByText("nothing is revealed.").locator("..")), await middle(told.getByRole("button", { name: "Not now", exact: true }))];
        assert.ok(Math.abs(words - button) <= 1, `${name}: the words' middle is at ${words} and the buttons' at ${button}`);
        await shots.take(dm, `fe-notices-black-dm-sideways${cut ? "-cut" : ""}`);
        if (!cut) continue;
        await told.getByRole("button", { name: "More", exact: true }).click();
        await told.getByRole("button", { name: "Less", exact: true }).waitFor();
        assert.equal(await last(), true, "opened, they all show");
      }
      await ops.send({ t: "scene.update", sceneId: vault, patch: { name: "Vault", vision: { on: true, light: "dark" } } });
      await dmAt(DESK, 1);
      await told.getByRole("button", { name: "Open Fog and vision", exact: true }).click();
      await dm.locator('[data-search="scenes.players"]').first().waitFor();
      await ops.send({ t: "token.update", tokenId: token, patch: { light: { bright: 20, dim: 20 } } });
      await gone("Thistle carries a torch");

      await ops.send({ t: "token.delete", tokenId: token });
      await ops.send({ t: "fog.reset", sceneId: vault, to: "hidden" });
      await told.waitFor();
      await told.getByRole("button", { name: "Not now", exact: true }).click();
      await sleep(4_000);
      assert.equal(await told.count(), 0, "it came back after Not now");
      assert.notEqual(await dm.evaluate("document.activeElement.tagName"), "BODY");
    } finally {
      await ops.send({ t: "room.setPlayerScene", sceneId: run.road });
      await dm.setViewportSize(DESK);
      await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await openSideTab(dm, "Scenes");
      await dm.getByRole("tabpanel", { name: /^Scenes/ }).getByRole("button", { name: /^Road(?! \()/ }).first().click();
      await ops.send({ t: "scene.delete", sceneId: vault });
    }
  });

  test("fe-notices-8. a Dismiss and a Not now hold for the reason they answered, so the scene's next reason speaks, and a missing party is told of once (LP109-4, LP109-6)", async () => {
    await fresh();
    await patAt(PHONE, 1);
    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 24, h: 16 }, fogEnabled: true } });
    const thistle = await give("Thistle");
    const token = await putCharacter(thistle, "Thistle", { x: 4, y: 4 }, vault);
    const told = dm.locator("[data-rvtt-black-map]").filter({ visible: true });
    const reason = (name: string) => dm.locator(`[data-rvtt-black-map="${name}"]`).filter({ visible: true });
    const arrival = dm.locator("[data-rvtt-arrival]").filter({ visible: true });
    const notNow = async (notice: Locator) => {
      await notice.getByRole("button", { name: "Not now", exact: true }).click();
      // Longer than a black map lasts before anybody is told.
      await sleep(4_000);
      assert.equal(await told.count(), 0, `after Not now it says ${await told.allTextContents()}`);
    };
    const light = (vision: Record<string, unknown>) => ops.send({ t: "scene.update", sceneId: vault, patch: { vision } });
    const scenes = () => dm.getByRole("tabpanel", { name: /^Scenes/ });
    /** Moves the players from Scenes, and answers the question a scene with no fog asks first. */
    const move = async (name: string, id: string) => {
      // The list takes no press for half a second after the players moved.
      await pressSettled();
      await (await movePlayersLine(dm, name)).click();
      const anyway = scenes().getByRole("button", { name: "Move anyway", exact: true });
      await waitFor(`Pat on the ${name}`, async () => {
        if (patSocket.state?.meta.playerSceneId === id) return true;
        if (await anyway.isVisible()) {
          await pressSettled();
          await anyway.click();
        }
        return null;
      });
    };
    try {
      await openSideTab(dm, "Scenes");
      await scenes().getByRole("button", { name: /^Vault(?! \()/ }).first().click();
      await move("Vault", vault);
      // Shown by hand, then dark, for Pat and for Dana.
      await stepIs("black", UNREVEALED);
      await press("Dismiss");
      await reason("reveal").waitFor();
      await notNow(told);
      await noStep("dismissed");
      await light({ on: true, light: "dark" });
      await stepIs("black", TOO_DARK);
      await reason("dark").waitFor();
      await press("Dismiss");
      await notNow(told);
      await noStep("dismissed too");
      await light({ on: false, light: "dark" });
      await sleep(4_000);
      assert.deepEqual([await step().count(), await told.count()], [0, 0], "the first reason was put away before");

      // Nobody there: the arrival notice says so, and once is enough.
      await move("Road", run.road);
      await ops.send({ t: "token.delete", tokenId: token });
      await light({ on: true, light: "bright" });
      await move("Vault", vault);
      await arrival.filter({ hasText: "Thistle has no token here." }).waitFor();
      await shots.take(dm, "fe-notices-nobody-told-once");
      await notNow(arrival);
      // Blinded before it stands there, so Thistle never sees a spot of it.
      await ops.send({ t: "actor.effect.add", target: { characterId: thistle }, effect: { id: uuidv7(), key: "blinded" } });
      await putCharacter(thistle, "Thistle", { x: 4, y: 4 }, vault);
      await reason("unseeing").waitFor();
      await notNow(told);
    } finally {
      await scenes().getByRole("button", { name: /^Road(?! \()/ }).first().click();
      if (dmSocket.state!.meta.playerSceneId !== run.road) await ops.send({ t: "room.setPlayerScene", sceneId: run.road });
      await ops.send({ t: "scene.delete", sceneId: vault });
    }
  });

  test("fe-nextstep-16. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
    assert.deepEqual(tvConsole.errors, []);
  });
});

/** Pat picks a floor to look at, from the bar's Floor button or, where the bar folded it, from Menu. */
async function pickFloor(sceneId: string): Promise<void> {
  const onBar = pat.locator('header[data-rvtt-topbar] [data-floors="button"]').first();
  if (await onBar.isVisible()) await onBar.click();
  else {
    await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    await pat.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
    await pat.locator('[data-floors="menu-row"]').getByRole("button").first().click();
  }
  const menu = pat.locator('[data-floors="menu"]').first();
  await menu.waitFor();
  await menu.locator(`[data-floor-row="${sceneId}"]`).click();
  await menu.waitFor({ state: "detached" });
  // Menu's sheet, which would hide the notices.
  await closeSheets();
}
