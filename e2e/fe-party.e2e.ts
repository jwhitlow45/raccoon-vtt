import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState } from "#shared/model.ts";
import { ConsoleWatch, openPage, openSceneGroup, openSideTab, OpSocket, Shots, sideTabName, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup } from "./helpers/groups.ts";
import { pressScene } from "./helpers/pressAgain.ts";
import { rowPast } from "./helpers/rowPast.ts";

/**
 * A character in the party before a player plays it
 * (docs/design/design-v1-prepared-party.md), for a DM who prepares alone with a
 * table display on:
 *
 * - P1: New character starts in the party, so the party bar lists it, and
 *   Ask the party still has nobody to ask.
 * - P2: in the dark the display and a player see its token and torchlight,
 *   until the DM takes it out of the party.
 * - P3: Sight sources names the characters that share nothing, and a row
 *   whose Add to the party was pressed stays and holds the focus.
 * - P4: the page, the form and the list line up at every size, and at 200%.
 * - P5: the switch says which floor it opens, from another scene and on the
 *   players' own, and the press opens it.
 * - P6: Add token says the same before a tap and before the marker's Enter.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 40, as fe-positions does,
 * since the runs never overlap. The other environment variables are the
 * smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 40;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-party-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SMALL = { width: 320, height: 568 };
const SIDEWAYS = { width: 844, height: 390 };
const BOUNDS = { w: 20, h: 14 };
/** How far, in px, the empty side of the arrow that ends a line hangs over the line's edge, so that its paint ends on it (client/components/kinds/signs.ts atTheEnd). */
const ARROW_HANGS = 3;

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let anaContext: BrowserContext;
let tvContext: BrowserContext;
let dm: Page;
let ana: Page;
let tv: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const anaSocket = new SocketWatch("ana");
const tvSocket = new SocketWatch("display");
const consoles = { dm: new ConsoleWatch("dm"), ana: new ConsoleWatch("ana"), tv: new ConsoleWatch("display") };

const run = {
  roomId: "",
  roomName: `E2E party ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  ground: "",
  attic: uuidv7(),
  roof: uuidv7(),
  spire: uuidv7(),
  camp: uuidv7(),
  thorn: "",
  wren: uuidv7(),
  orla: uuidv7(),
  thornToken: uuidv7(),
};

type Html = { getAttribute(n: string): string | null; textContent: string | null };
type Doc = { activeElement: Html | null; body: unknown; getElementById(id: string): Html | null };

function state(): RoomState {
  return dmSocket.state as RoomState;
}

function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

/** What describes a control, as a screen reader reads it after its name. */
function descriptionOf(control: Locator): Promise<string> {
  return control.evaluate((el) => {
    const d = (globalThis as unknown as { document: Doc }).document;
    const ids = (el as unknown as Html).getAttribute("aria-describedby")?.split(" ") ?? [];
    return ids.map((id) => d.getElementById(id)?.textContent?.trim() ?? "").join(" ").replace(/\s+/g, " ");
  });
}

/** Waits for focus on `want`, which moves once the change is drawn. */
async function focusIs(page: Page, want: string, what: string): Promise<void> {
  let last = "";
  await waitFor(what, async () => {
    last = await page.evaluate(() => {
      const d = (globalThis as unknown as { document: Doc }).document;
      const a = d.activeElement;
      return !a || a === d.body ? "body" : (a.getAttribute("aria-label") ?? a.textContent?.trim() ?? "");
    });
    return last === want || null;
  }, 5_000).catch(() => assert.fail(`${what}: focus is on ${JSON.stringify(last)}`));
}

/** Presses a control by keys alone: focus on it, then Enter. */
async function pressByKeys(control: Locator): Promise<void> {
  await control.focus();
  await control.page().keyboard.press("Enter");
}

/** Opens the room again at a size and an interface size. */
async function reopenAt(size: { width: number; height: number }, scale = 1): Promise<void> {
  await dm.setViewportSize(size);
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

/** A panel, as a tab beside the map or as a sheet, whichever this layout has. */
async function openPanel(title: string): Promise<Locator> {
  if (await dm.getByRole("tablist", { name: "Panels" }).isVisible()) {
    await openSideTab(dm, title);
    return dm.getByRole("tabpanel", { name: sideTabName(title) });
  }
  const sheet = dm.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  if (await sheet.isVisible()) return sheet;
  // With another sheet open, Panels puts it away rather than listing the panels.
  const open = dm.locator("dialog[data-rvtt-sheet]").filter({ visible: true });
  if (await open.count()) {
    await open.first().getByRole("button", { name: /^Close / }).first().click();
    await open.first().waitFor({ state: "detached" });
  }
  await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await sheet.waitFor();
  return sheet;
}

/** The Characters panel on its list, whichever page it was left on. */
async function characterList(): Promise<Locator> {
  const panel = await openPanel("Characters");
  const back = dm.getByRole("button", { name: "Back to Characters" });
  if (await back.isVisible()) await back.click();
  await panel.getByRole("button", { name: "New character…" }).waitFor();
  return panel;
}

/** A character's page with its Players group open, and its In the party switch. */
async function partySwitch(name: string): Promise<Locator> {
  const panel = await characterList();
  await panel.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  await openGroup(panel, "Players");
  const control = panel.getByRole("switch", { name: /^In the party/ });
  await control.waitFor();
  return control;
}

/** The Sight sources of the scene on screen. */
async function sightSources(): Promise<Locator> {
  const group = await openSceneGroup(await openPanel("Scenes"), "Fog and vision");
  const list = group.locator("[data-sight-sources]");
  await list.waitFor();
  return list;
}

/** Shows the DM a scene from the Scenes panel's list. */
async function showScene(name: string): Promise<void> {
  const panel = await openPanel("Scenes");
  await pressScene(panel.getByRole("button", { name: new RegExp(`^${name}(?![A-Za-z])`) }).first());
  await waitFor(`${name} on screen`, async () => (await panel.getByRole("textbox", { name: "Scene name", exact: true }).inputValue()) === name || null);
}

/** Steps the DM's map up or down a floor, by ] or [, until it shows `name`. */
async function showFloor(name: string, key: "]" | "["): Promise<void> {
  await dm.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur?(): void } | null } }).document.activeElement?.blur?.());
  await dm.keyboard.press(key);
  const button = dm.locator('header[data-rvtt-topbar] [data-floors="button"]');
  await waitFor(`${name} shown`, async () => (await button.getAttribute("aria-label").catch(() => null)) === `Floor: ${name}. Show another floor` || null);
}

const inParty = (id: string) => state().characters[id]?.party === true;
const opened = (id: string) => waitFor("the floor open to the players", () => (state().openFloors?.[id] && anaSocket.state?.scenes[id] ? true : null));
const tilesOf = (socket: SocketWatch) => Object.keys((socket.state as unknown as { sight?: Record<string, unknown> } | null)?.sight ?? {}).filter((k) => k.startsWith(`${run.ground}:`)).length;
const underLine = () => dm.locator("[data-options-under]").filter({ visible: true });

async function join(context: BrowserContext, name: string): Promise<void> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
}

describe("fe-party: a character in the party before a player plays it", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: WIDE });
    anaContext = await browser.newContext({ viewport: WIDE });
    tvContext = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    dm = await dmContext.newPage();
    ana = await anaContext.newPage();
    tv = await tvContext.newPage();
    consoles.dm.attach(dm);
    consoles.ana.attach(ana);
    consoles.tv.attach(tv);
    await dmSocket.attach(dmContext, dm);
    await anaSocket.attach(anaContext, ana);
    await tvSocket.attach(tvContext, tv);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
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

  test("fe-party-0. a DM alone at a dark Tower of four floors, a table display, and Ana, who plays nobody", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, "the DM link names the room");
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.ground = state().meta.playerSceneId!;
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

    const dark = { fogEnabled: true, vision: { on: true, light: "dark" } } as const;
    await ops.send({ t: "scene.update", sceneId: run.ground, patch: { name: "Tower", bounds: BOUNDS, ...dark } });
    await ops.send({ t: "scene.create", scene: { id: run.attic, name: "Tower", bounds: BOUNDS }, floor: { beside: run.ground, side: "above", besideName: "Ground floor", name: "Attic" } });
    await ops.send({ t: "scene.create", scene: { id: run.roof, name: "Tower", bounds: BOUNDS }, floor: { beside: run.attic, side: "above", name: "Roof" } });
    await ops.send({ t: "scene.create", scene: { id: run.spire, name: "Tower", bounds: BOUNDS }, floor: { beside: run.roof, side: "above", name: "Spire" } });
    await ops.send({ t: "scene.create", scene: { id: run.camp, name: "Camp", bounds: BOUNDS, ...dark } });

    await join(anaContext, "Ana");
    consoles.ana.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await ana.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("Ana's snapshot", () => anaSocket.state);
    consoles.ana.allow = [];

    await openSideTab(dm, "DM");
    await openGroup(dm, "Table display");
    await dm.getByRole("button", { name: "Add a TV" }).click();
    const code = (await dm.locator('[aria-label^="Display code "]').textContent()) ?? "";
    await dm.getByRole("button", { name: "Done" }).click();
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await waitFor("the display's snapshot", () => tvSocket.state);
  });

  test("fe-party-1. New character starts in the party: the party bar lists Thorn, and Ask the party still says nobody plays", async () => {
    const panel = await characterList();
    await panel.getByRole("button", { name: "New character…" }).click();
    await panel.getByLabel("Name", { exact: true }).fill("Thorn");
    const box = panel.getByRole("checkbox", { name: /^In the party/ });
    assert.equal(await box.isChecked(), true, "ticked to start");
    const pick = panel.getByRole("checkbox", { name: "Ana", exact: true });
    await pick.check();
    assert.equal(await box.count(), 0, "a player who plays it takes the box away");
    await pick.uncheck();
    assert.equal(await box.isChecked(), true, "and it comes back as it was");
    await shots.take(dm, "fe-party-new-character");
    await panel.getByRole("button", { name: "Create", exact: true }).click();
    const thorn = await waitFor("Thorn", () => Object.values(state().characters).find((c) => c?.name === "Thorn"));
    run.thorn = thorn.id;
    assert.deepEqual([thorn.party, thorn.ownerIds ?? []], [true, []]);

    assert.equal(await (await partySwitch("Thorn")).getAttribute("aria-checked"), "true");
    await shots.take(dm, "fe-party-page");
    const list = await characterList();
    await list.getByRole("button", { name: /^Thorn/ }).filter({ hasText: "no player yet · in the party" }).waitFor();
    const party = dm.locator('section[aria-label="Party"]').first();
    await party.getByRole("button", { name: /^Thorn[:,]/ }).waitFor();
    await party.getByRole("button", { name: "Ask the party", exact: true }).click();
    await dm.getByText("No player plays a character yet.").first().waitFor();
    await dm.keyboard.press("Escape");
  });

  test("fe-party-2. in the dark the display and Ana see Thorn and its torchlight, until the DM takes it out of the party", async () => {
    await ops.send({ t: "token.create", token: { id: run.thornToken, sceneId: run.ground, kind: "pc", name: "Thorn", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.thorn }, x: 4, y: 4, light: { bright: 20, dim: 20 } } });
    for (const socket of [tvSocket, anaSocket]) {
      await waitFor(`Thorn on ${socket.label}'s map`, () => socket.state?.tokens[run.thornToken]);
      await waitFor(`its torchlight for ${socket.label}`, () => tilesOf(socket) > 0 || null);
    }
    await tv.waitForTimeout(500);
    await shots.take(tv, "fe-party-display-lit");
    const control = await partySwitch("Thorn");
    assert.match(await descriptionOf(control), /^On, players know Thorn by name, always see it and share its sight\. .*What it showed stays shown\.$/);
    await control.click();
    await waitFor("Thorn out of the party", () => !inParty(run.thorn) || null);
    for (const socket of [tvSocket, anaSocket]) {
      await waitFor(`Thorn gone from ${socket.label}'s map`, () => socket.state?.tokens[run.thornToken] === undefined || null);
      await waitFor(`no sight for ${socket.label}`, () => tilesOf(socket) === 0 || null);
    }
  });

  test("fe-party-3. Sight sources names Thorn and Wren, and Add to the party by keys keeps each row, which says so and holds the focus", async () => {
    await ops.send({ t: "character.create", character: { id: run.wren, name: "Wren", size: "medium", ownerIds: [], actor: actor(18) } });
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.ground, kind: "pc", name: "Wren", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.wren }, x: 7, y: 4 } });
    const list = await sightSources();
    const thorn = list.getByRole("button", { name: "Add to the party, Thorn", exact: true });
    const wren = list.getByRole("button", { name: "Add to the party, Wren", exact: true });
    await wren.waitFor();
    assert.equal(await list.getByText("In the party, players know a character by name. What it shows them stays shown if you take it out later.").count(), 1);
    assert.equal(await descriptionOf(thorn), "In the party, players know a character by name. What it shows them stays shown if you take it out later.");
    await shots.take(dm, "fe-party-sources");
    await pressByKeys(thorn);
    await waitFor("Thorn in the party", () => inParty(run.thorn) || null);
    await focusIs(dm, "In the party now", "focus after the first press");
    // The list takes no press for half a second after a row changes (client/lib/pressAgain.ts), unless Tab or an arrow went there.
    await dm.waitForTimeout(600);
    await pressByKeys(wren);
    await waitFor("Wren in the party", () => inParty(run.wren) || null);
    await focusIs(dm, "In the party now", "focus after the last press");
    assert.equal(await list.getByRole("button", { name: /^Add to the party/ }).count(), 0);
  });

  test("fe-party-4. the page, the character's row, the form and Sight sources line up at every size, and nothing runs past the panel at 200%", async () => {
    await ops.send({ t: "character.update", characterId: run.wren, patch: { party: false } });
    const lines: string[] = [];
    const measure = async (root: Locator, screen: string) => {
      lines.push(...alignmentLines(await measureAlignment(root), screen));
      const past = await root.evaluate((el) => {
        const e = el as unknown as { scrollWidth: number; clientWidth: number };
        return e.scrollWidth - e.clientWidth;
      });
      if (past > ARROW_HANGS) lines.push(`${screen}: ${past} px past its side`);
    };
    for (const [size, scale] of [[WIDE, 1], [WIDE, 1.3], [WIDE, 2], [PHONE, 1], [PHONE, 1.3], [SMALL, 1], [SMALL, 1.3], [SIDEWAYS, 1]] as const) {
      const at = `${size.width}x${size.height} at ${Math.round(scale * 100)}%`;
      await reopenAt(size, scale);
      const control = await partySwitch("Wren");
      await control.scrollIntoViewIfNeeded();
      await measure(control.locator("xpath=ancestor::*[@data-panel-group][1]"), `the page's Players, ${at}`);
      const over = await rowPast(control);
      if (over > 0) lines.push(`the page's Players, ${at}: the switch's row is ${over} px taller than what the panel shows`);
      await shots.take(dm, `fe-party-page-${size.width}-${Math.round(scale * 100)}`);
      const panel = await characterList();
      const row = panel.getByRole("button", { name: /^Thorn/ }).filter({ hasText: "no player yet · in the party" });
      await row.scrollIntoViewIfNeeded();
      await measure(row, `Thorn's row, ${at}`);
      if (await row.evaluate((el) => [...(el as unknown as { querySelectorAll(s: string): Iterable<{ scrollWidth: number; clientWidth: number }> }).querySelectorAll("span")].some((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth))) lines.push(`Thorn's row, ${at}: its words are cut off`);
      await shots.take(dm, `fe-party-list-${size.width}-${Math.round(scale * 100)}`);
      await panel.getByRole("button", { name: "New character…" }).click();
      const box = panel.getByRole("checkbox", { name: /^In the party/ });
      await box.scrollIntoViewIfNeeded();
      await measure(box.locator("xpath=ancestor::section[1]"), `New character, ${at}`);
      await dm.getByRole("button", { name: "Back to Characters" }).click();
      const list = await sightSources();
      await list.getByRole("button", { name: "Add to the party, Wren" }).scrollIntoViewIfNeeded();
      await measure(list, `Sight sources, ${at}`);
      await shots.take(dm, `fe-party-sources-${size.width}-${Math.round(scale * 100)}`);
    }
    assert.deepEqual(lines, []);
    await reopenAt(WIDE);
  });

  test("fe-party-5. the switch says what it may open from Camp, names Attic from Tower, and the press opens it to Ana", async () => {
    await ops.send({ t: "character.create", character: { id: run.orla, name: "Orla", size: "medium", ownerIds: [], actor: actor(20) } });
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.attic, kind: "pc", name: "Orla", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.orla }, x: 5, y: 5 } });
    await showScene("Camp");
    assert.match(await descriptionOf(await partySwitch("Orla")), /^Players are on Tower\. If Orla stands on a floor there they haven't reached, this opens it to them\. /);
    await showScene("Tower");
    const control = await partySwitch("Orla");
    await waitFor("the warning by name", async () => /^Players haven't reached Attic\. Orla stands there, so this opens it to them\. /.test(await descriptionOf(control)) || null);
    await shots.take(dm, "fe-party-warning");
    assert.equal(state().openFloors?.[run.attic], undefined, "the words alone open nothing");
    assert.equal(anaSocket.state?.scenes[run.attic], undefined);
    await control.click();
    await opened(run.attic);
    assert.doesNotMatch(await descriptionOf(control), /haven't reached/);
  });

  test("fe-party-6. Add token says that Thorn opens the Roof before a tap, and the Spire before the marker's Enter, and each opens as it lands", async () => {
    await showFloor("Attic", "]");
    await showFloor("Roof", "]");
    const place = async () => {
      const panel = await characterList();
      await panel.getByRole("button", { name: /^Thorn/ }).first().click();
      return panel.getByRole("button", { name: "Place a token", exact: true });
    };
    await (await place()).click();
    await underLine().waitFor();
    assert.equal((await underLine().innerText()).trim(), "Players haven't reached Roof. Placing Thorn here opens it to them.");
    assert.equal(await descriptionOf(dm.getByRole("button", { name: "Place in the middle", exact: true })), "Players haven't reached Roof. Placing Thorn here opens it to them.");
    await shots.take(dm, "fe-party-add-token");
    assert.equal(state().openFloors?.[run.roof], undefined, "the words alone open nothing");
    await tapCell(dm, BOUNDS, { x: 6, y: 6 });
    await opened(run.roof);

    await showFloor("Spire", "]");
    await pressByKeys(await place());
    const marker = dm.getByRole("application", { name: "Placement marker for Thorn", exact: true });
    await marker.waitFor();
    await focusIs(dm, "Placement marker for Thorn", "focus on the marker");
    assert.match(await descriptionOf(marker), /^Players haven't reached Spire\. Placing Thorn here opens it to them\. /);
    assert.equal((await underLine().innerText()).trim(), "Players haven't reached Spire. Placing Thorn here opens it to them.");
    assert.equal(state().openFloors?.[run.spire], undefined);
    await dm.keyboard.press("Enter");
    await opened(run.spire);
    assert.equal(await underLine().count(), 0, "the row went with the placement");
  });

  test("fe-party-7. no console errors", () => {
    for (const c of Object.values(consoles)) assert.deepEqual(c.errors, [], c.label);
  });
});
