import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState } from "#shared/model.ts";
import { ConsoleWatch, openPage, openSceneGroup, openSideTab, OpSocket, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { outlinerRow } from "./helpers/outliner.ts";
import { pressKeyFast } from "./helpers/pace.ts";

/**
 * A double tap presses one thing (D-261223-137 to D-261223-139). Each step
 * taps twice in one place with a real finger, a quarter of a second apart, on
 * the smallest phone at 130%, where a list that moves by a row brings the next
 * row's button right under the finger. Then it reads the room, not the page:
 * what the players were shown, who is in, and what was found.
 *
 * - DT1: Show in Handouts' Recent shows one handout, its row stays, and two
 *   taps on its Hide hide it and show nothing.
 * - DT1b, DT3b, DT4b: two presses on two rows each count, however soon the
 *   second follows the first or its answer, since the rows keep their places.
 * - DT2: Hide in Showing now hides one.
 * - DT3: Let in lets one person in, and the row says so.
 * - DT4: Add to the party adds one character.
 * - DT4c: so do two clicks at a computer, where the whole list goes down as
 *   the character takes a row in the party's strip over the panel.
 * - DT5: Mark found on one of two toasts marks one trap, and a tap once the
 *   other toast has stood still marks that one too.
 * - DT5b: a toast that has not moved takes a press at once, however lately
 *   another left.
 * - DT6: Delete on an area deletes one.
 * - DT7: by keys, Enter twice hides one handout, and Enter, Tab to the next
 *   Hide, Enter hides both, since the DM went there.
 * - DT8: at a computer, two clicks that untick a character's only owner give
 *   it to no other player, though every name moves as the character leaves
 *   the party's strip, and quick ticks on two players count both.
 * - DT9: on a player's phone, Later on the card at the screen's foot counts
 *   just after another request left the column, and two taps on it put off one
 *   request, though the next one's card comes up in the same place.
 *   A card that a chip opens takes a press at once, since the chip stands
 *   elsewhere.
 * - DT9d: on the smallest phone that card comes up under the finger, and two
 *   taps on the chip press nothing in it.
 * - DT9b: two taps on Close of the DM's upper roll card close one, and one tap
 *   on it counts just after the lower one went, whichever has the lower id.
 * - DT9c: two taps on Close all answered leave the card alone that comes up
 *   there.
 * - DT11: two taps on Start or Next in the Initiative sheet or the turn band
 *   move one turn, and so do two clicks on Next or Previous and N pressed
 *   twice at a computer. The server has answered the first by then. A press
 *   that comes later moves the next.
 * - DT12: two taps on Revive on a character's page leave the character alive,
 *   though Mark dead stands there by then, and two on Mark dead leave it dead.
 *   So do two clicks in the Token panel at a computer.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 40, as fe-positions does,
 * since the runs never overlap. The other environment variables are the
 * smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 40;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-double-tap-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const SCALE = "1.3";
/** From one tap to the next, as a finger does a double tap. */
const TAPS_APART_MS = 250;
/** Past the half second a list waits after its rows move (client/lib/pressAgain.ts). */
const SETTLED_MS = 700;

/** Two pictures of one pixel each. */
const PIXELS = [
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
];

/** A trap whose hint a passive Perception of 10 brings. */
const RIG = { on: ["enter"], who: "any", floor: true, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", conditions: ["prone"], actions: [], find: [{ ability: "wis", skill: "perception", dc: 5 }], notice: true } as const;

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const watch = new ConsoleWatch("dm");
const deskWatch = new ConsoleWatch("dm at a computer");
const anaWatch = new ConsoleWatch("ana");
const asking: BrowserContext[] = [];

const run = { roomId: "", roomName: `E2E double tap ${new Date().toISOString().slice(0, 19)}`, password: "", scene: "", ana: "", thorn: uuidv7(), thornToken: uuidv7() };

function state(): RoomState {
  return dmSocket.state as RoomState;
}

const showing = () => Object.values(state().handouts ?? {}).map((h) => h?.title);
const playersIn = () => Object.values(state().members).flatMap((m) => (m?.kind === "player" ? [m.name] : []));
const inParty = () => Object.values(state().characters).flatMap((c) => (c?.party ? [c.name] : []));
const foundTraps = () => Object.values(state().traps ?? {}).flatMap((t) => (t?.found ? [t.name] : []));

/** The words of the button or label that stands at a place on the screen. */
function wordsAt(page: Page, x: number, y: number): Promise<string> {
  return page.evaluate<string>(`(() => { const el = document.elementFromPoint(${x}, ${y})?.closest("label, button"); return el?.getAttribute("aria-label") ?? el?.textContent ?? ""; })()`);
}

/** Taps the middle of a control, and that place on the screen again a moment later, whatever stands there then: its words. */
async function tapTwice(control: Locator, page = dm): Promise<string> {
  await control.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const box = await control.boundingBox();
  assert.ok(box, "the control is on screen");
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const first = Date.now();
  await page.touchscreen.tap(at.x, at.y);
  await page.waitForTimeout(Math.max(0, TAPS_APART_MS - (Date.now() - first)));
  const under = await wordsAt(page, at.x, at.y);
  await page.touchscreen.tap(at.x, at.y);
  // Long enough for a wrong second press to reach the room and come back.
  await page.waitForTimeout(800);
  return under;
}

/** A list with a row that says what was pressed still lines up, since no other test draws one. */
async function linesUp(list: Locator, what: string): Promise<void> {
  assert.deepEqual(alignmentLines(await measureAlignment(list), what), []);
}

async function reload(): Promise<void> {
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

/** A player who joins with the password. */
async function join(name: string, options: BrowserContextOptions = {}): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const context = await browser.newContext(options);
  asking.push(context);
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

/** Taps two controls, the second as soon after the first as a double tap's second tap comes, on a phone tall enough for both rows. */
async function tapBoth(first: Locator, second: Locator): Promise<void> {
  await dm.setViewportSize({ width: 390, height: 844 });
  try {
    await dm.waitForTimeout(SETTLED_MS);
    await second.scrollIntoViewIfNeeded();
    // Whether each can be tapped where it stands, under no header.
    for (const control of [second, first]) await control.tap({ trial: true });
    await dm.waitForTimeout(SETTLED_MS);
    const [a, b] = [(await first.boundingBox())!, (await second.boundingBox())!];
    await dm.touchscreen.tap(a.x + a.width / 2, a.y + a.height / 2);
    await dm.waitForTimeout(TAPS_APART_MS);
    await dm.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await dm.waitForTimeout(800);
  } finally {
    await dm.setViewportSize(PHONE.viewport);
  }
}

/** Two clicks in one place, `down` of the way through the control, and the words of the button or label that stood there for the second. */
async function clickTwice(desk: Page, control: Locator, down = 0.5): Promise<string> {
  await desk.waitForTimeout(SETTLED_MS);
  const box = await control.boundingBox();
  assert.ok(box, "the control is on screen");
  const [x, y] = [box.x + box.width / 2, box.y + box.height * down];
  await desk.mouse.click(x, y);
  await desk.waitForTimeout(TAPS_APART_MS);
  const under = await wordsAt(desk, x, y);
  await desk.mouse.click(x, y);
  await desk.waitForTimeout(800);
  return under;
}

/** The DM's own room on a computer. */
async function atComputer(steps: (desk: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await dmContext.storageState() });
  try {
    const desk = await context.newPage();
    deskWatch.attach(desk);
    await openPage(desk, `${server.origin}/r/${run.roomId}`);
    await desk.getByRole("status", { name: "Connected" }).first().waitFor();
    await steps(desk);
  } finally {
    await context.close();
  }
}

/** The DM's own room on a second phone, at 100% and tall enough for two cards. */
async function onTallPhone(steps: (phone: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ ...PHONE, viewport: { width: 390, height: 844 }, storageState: await dmContext.storageState() });
  try {
    await context.addInitScript(() => localStorage.setItem("rvtt.uiScale", "1"));
    const phone = await context.newPage();
    deskWatch.attach(phone);
    await openPage(phone, `${server.origin}/r/${run.roomId}`);
    await phone.getByRole("status", { name: "Connected" }).first().waitFor();
    await steps(phone);
  } finally {
    await context.close();
  }
}

/** A panel's sheet, opened afresh. */
async function openSheet(title: string): Promise<Locator> {
  await reload();
  return sheetOf(dm, title);
}

/** A panel's sheet, on a phone that shows the map. */
async function sheetOf(phone: Page, title: string): Promise<Locator> {
  await phone.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
  await phone.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).tap();
  const sheet = phone.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  await sheet.waitFor();
  return sheet;
}

async function openHandouts(): Promise<Locator> {
  const sheet = await openSheet("DM");
  const fold = sheet.getByRole("button", { name: "Handouts", exact: true });
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.tap();
  return sheet;
}

async function upload(data: string): Promise<string> {
  const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: Buffer.from(data, "base64") });
  assert.ok(res.ok(), `the upload answered ${res.status()}`);
  return ((await res.json()) as { id: string }).id;
}

describe("double tap: a second tap in the same place presses nothing else", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext(PHONE);
    dm = await dmContext.newPage();
    watch.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      console.error("[dm] errors", watch.errors, "warnings", watch.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    for (const c of asking) await c.close();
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

  test("dt-0. a DM on a 320 x 568 phone at 130%, with a player, Ana, and her Thorn", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).tap();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, "the DM link names the room");
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).tap();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.scene = state().meta.playerSceneId!;
    await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), SCALE);
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

    run.ana = await join("Ana", { ...PHONE, viewport: { width: 390, height: 844 } });
  });

  test("dt-1. Show in Recent shows one handout and its row stays, and two taps on its Hide hide it and show no other", async () => {
    const [map, letter] = [await upload(PIXELS[0]!), await upload(PIXELS[1]!)];
    // The list this device keeps, as three shows leave it.
    const recent = [
      { kind: "image", assetId: letter, title: "Letter to Ana", to: [run.ana] },
      { kind: "image", assetId: map, title: "The secret map", to: "all" },
      { kind: "image", assetId: letter, title: "The villain's face", to: "all" },
    ].map((r, i) => ({ ...r, at: Date.now() - 1000 * (i + 1) }));
    await dm.evaluate(([key, value]) => localStorage.setItem(key!, value!), [`rvtt.handoutsRecent.${run.roomId}`, JSON.stringify(recent)]);
    const sheet = await openHandouts();
    const list = sheet.getByRole("list", { name: "Recent handouts" });
    await list.waitFor();
    const rows = list.getByRole("listitem");
    const tops = async () => (await rows.evaluateAll((els) => els.map((el) => (el as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top))).map(Math.round);
    const show = list.getByRole("button", { name: "Show Letter to Ana to Ana", exact: true });
    await show.scrollIntoViewIfNeeded();
    const before = await tops();
    await tapTwice(show);
    assert.deepEqual(showing(), ["Letter to Ana"], "one handout is shown, to the one it was for");
    assert.deepEqual(await tops(), before, "and no row moved");
    await rows.first().getByText("Shown to Ana", { exact: true }).waitFor();
    await linesUp(list, "Recent with a handout shown from it");
    await shots.take(dm, "double-tap-recent");
    await tapTwice(rows.first().getByRole("button", { name: /^Hide/ }));
    assert.deepEqual(showing(), [], "hidden, and nothing shown in its place");
  });

  test("dt-1b. Show on two rows of Recent, one right after the other, shows both", async () => {
    const list = dm.getByRole("list", { name: "Recent handouts" });
    const show = list.getByRole("button", { name: /^Show / });
    await show.nth(1).waitFor();
    await tapBoth(show.nth(0), show.nth(1));
    assert.equal(showing().length, 2, `showing: ${showing().join(", ")}`);
    for (const id of Object.keys(state().handouts ?? {})) await ops.send({ t: "handout.close", handoutId: id });
  });

  test("dt-2. Hide in Showing now hides one of two", async () => {
    const [map, letter] = [await upload(PIXELS[0]!), await upload(PIXELS[1]!)];
    await ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId: letter, title: "Letter to Ana", to: [run.ana] } });
    await ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId: map, title: "The secret map", to: "all" } });
    const sheet = await openHandouts();
    const hide = sheet.getByRole("list", { name: "Handouts showing" }).getByRole("button", { name: "Hide" });
    await hide.nth(1).waitFor();
    await tapTwice(hide.first());
    assert.equal(showing().length, 1, `left showing: ${showing().join(", ")}`);
  });

  test("dt-3. Let in lets one of three in, and the row says so", async () => {
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const mode = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers, data: { mode: "ask" } });
    assert.ok(mode.ok(), `the join mode answered ${mode.status()}`);
    for (const name of ["Quinn", "Rook", "Sage"]) {
      const context = await browser.newContext();
      asking.push(context);
      const res = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join-requests`, { headers, data: { name, color: "#8e4ec6" } });
      assert.equal(res.status(), 201, `${name}'s ask answered ${res.status()}`);
    }
    const sheet = await openSheet("DM");
    const rows = sheet.getByRole("group", { name: /^Join request from / });
    await rows.nth(2).waitFor();
    const first = (await rows.first().getAttribute("aria-label"))!.replace("Join request from ", "");
    await tapTwice(rows.first().getByRole("button", { name: `Let ${first} in` }));
    assert.deepEqual(playersIn().sort(), ["Ana", first].sort(), "one person came in");
    await rows.first().getByText(`${first} is in.`, { exact: true }).waitFor();
    assert.equal(await rows.count(), 3, "the other two still wait under it");
    await shots.take(dm, "double-tap-let-in");
  });

  test("dt-3b. Let in on the next row counts the moment the first one's answer shows", async () => {
    const rows = dm.locator('dialog[data-rvtt-sheet][aria-label="DM"]').getByRole("group", { name: /^Join request from / });
    const [second, third] = [rows.nth(1).getByRole("button", { name: /^Let / }), rows.nth(2).getByRole("button", { name: /^Let / })];
    await third.scrollIntoViewIfNeeded();
    await dm.waitForTimeout(SETTLED_MS);
    await second.tap();
    await rows.nth(1).getByText(/ is in\.$/).waitFor();
    await third.tap();
    await waitFor("all three in", () => (playersIn().length === 4 ? true : null), 3_000);
  });

  test("dt-4. Add to the party adds one of three characters", async () => {
    const actor = { hp: { cur: 30, max: 30, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 1, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" } as const;
    const names = ["Mira", "Odo", "Tam"];
    for (const [i, name] of names.entries()) {
      const id = uuidv7();
      await ops.send({ t: "character.create", character: { id, name, size: "medium", ownerIds: [], actor: { ...actor, effects: [] } } });
      await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.scene, kind: "pc", name, size: "medium", visibility: "all", disposition: "ally", actor: { ref: id }, x: 3 + 2 * i, y: 7 } });
    }
    await ops.send({ t: "scene.update", sceneId: run.scene, patch: { vision: { on: true, light: "bright" } } });
    const group = await openSceneGroup(await openSheet("Scenes"), "Fog and vision");
    const add = group.getByRole("button", { name: /^Add to the party/ });
    await add.nth(2).waitFor();
    await tapTwice(add.first());
    assert.equal(inParty().length, 1, `added: ${inParty().join(", ")}`);
    await group.getByText("In the party now", { exact: true }).waitFor();
    await linesUp(group.locator("[data-sight-sources]"), "Sight sources with a character added from it");
  });

  test("dt-4b. Add to the party on two rows, one right after the other, adds both", async () => {
    const add = dm.locator("[data-sight-sources]").getByRole("button", { name: /^Add to the party/ });
    assert.equal(await add.count(), 2);
    await tapBoth(add.nth(0), add.nth(1));
    assert.equal(inParty().length, 3, `in the party: ${inParty().join(", ")}`);
  });

  test("dt-4c. at a computer, two clicks on Add to the party add one character", async () => {
    // One stays in the party, so the strip grows by the one row of the character added.
    for (const c of Object.values(state().characters).slice(1)) if (c?.party) await ops.send({ t: "character.update", characterId: c.id, patch: { party: false } });
    await atComputer(async (desk) => {
      await openSideTab(desk, "Scenes");
      const group = await openSceneGroup(desk.getByRole("tabpanel", { name: "Scenes" }), "Fog and vision");
      const add = group.getByRole("button", { name: /^Add to the party/ });
      await add.nth(1).scrollIntoViewIfNeeded();
      const under = await clickTwice(desk, add.nth(1), 0.2);
      assert.match(under, /^Add to the party/, "the other character's button must come up under the pointer, else this step shows nothing");
      assert.equal(inParty().length, 2, `in the party: ${inParty().join(", ")}`);
    });
  });

  test("dt-5. Mark found on a toast marks one trap, and a tap once the next toast stands still marks it too", async () => {
    const id = run.thorn;
    const actor = { hp: { cur: 30, max: 30, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 1, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" } as const;
    await ops.send({ t: "character.create", character: { id, name: "Thorn", size: "medium", ownerIds: [run.ana], actor: { ...actor, effects: [] } } });
    await ops.send({ t: "token.create", token: { id: run.thornToken, sceneId: run.scene, kind: "pc", name: "Thorn", size: "medium", visibility: "all", disposition: "ally", actor: { ref: id }, x: 3, y: 3 } });
    for (const [name, x, y] of [["Loose stone", 9, 1], ["Tripwire", 9, 2]] as const) {
      await ops.send({ t: "trap.create", trap: { id: uuidv7(), sceneId: run.scene, name, found: false, zone: { cells: [{ x, y, w: 1, h: 1 }] }, rig: RIG } });
    }
    await reload();
    await ops.send({ t: "token.move", tokenId: run.thornToken, x: 7, y: 2 });
    const mark = dm.locator("[data-toast]").getByRole("button", { name: "Mark found", exact: true });
    await mark.nth(1).waitFor();
    await dm.waitForTimeout(SETTLED_MS);
    await shots.take(dm, "double-tap-toasts");
    await tapTwice(mark.first());
    assert.equal(foundTraps().length, 1, `found: ${foundTraps().join(", ")}`);
    await mark.first().tap();
    await waitFor("the other trap found", () => (foundTraps().length === 2 ? true : null));
  });

  test("dt-5b. toasts dismissed one after another: the last first locks none, as none moves", async () => {
    // No one asks to join any more, so the two hints are all the toasts there are.
    const mode = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers: { Origin: server.origin, "content-type": "application/json" }, data: { mode: "password" } });
    assert.ok(mode.ok(), `the join mode answered ${mode.status()}`);
    // Fresh hints: each trap hidden again, and Thorn back past them.
    for (const t of Object.values(state().traps ?? {})) if (t) await ops.send({ t: "trap.delete", trapId: t.id });
    await reload();
    await ops.send({ t: "token.move", tokenId: run.thornToken, x: 3, y: 3 });
    for (const [name, x, y] of [["Loose stone", 9, 1], ["Tripwire", 9, 2]] as const) {
      await ops.send({ t: "trap.create", trap: { id: uuidv7(), sceneId: run.scene, name, found: false, zone: { cells: [{ x, y, w: 1, h: 1 }] }, rig: RIG } });
    }
    await ops.send({ t: "token.move", tokenId: run.thornToken, x: 7, y: 2 });
    const mark = dm.locator("[data-toast]").getByRole("button", { name: "Mark found", exact: true });
    await mark.nth(1).waitFor();
    await dm.waitForTimeout(SETTLED_MS);
    const upper = (await mark.nth(0).boundingBox())!;
    const lower = (await mark.nth(1).boundingBox())!;
    assert.ok(upper.y < lower.y, "the first hint stands over the second");
    const middle = (b: { x: number; y: number; width: number; height: number }) => [b.x + b.width / 2, b.y + b.height / 2] as const;
    await dm.touchscreen.tap(...middle(lower));
    await waitFor("one toast left", async () => ((await mark.count()) === 1 ? true : null));
    assert.ok(Math.abs((await mark.first().boundingBox())!.y - upper.y) < 1, "the upper hint stood still");
    await dm.touchscreen.tap(...middle(upper));
    await waitFor("both traps found", () => (foundTraps().length === 2 ? true : null), 3_000);
  });

  test("dt-6. Delete on an area deletes one of three", async () => {
    const you = dmSocket.you!.memberId;
    for (const x of [4, 7, 10]) {
      await ops.send({ t: "template.create", template: { id: uuidv7(), sceneId: run.scene, shape: "sphere", size: 10, origin: { x, y: 9, z: 0 }, yaw: 0, includeOrigin: false, color: "#e5484d", ownerId: you, visibility: "all" } });
    }
    const areas = () => Object.keys(state().templates ?? {}).length;
    await waitFor("three areas", () => (areas() === 3 ? true : null));
    const sheet = await openSheet("Areas");
    const del = sheet.getByRole("button", { name: /^Delete/ });
    await del.nth(2).waitFor();
    await tapTwice(del.first());
    assert.equal(areas(), 2);
  });

  test("dt-7. by keys, Enter twice in one place presses one thing, and Enter, Tab, Enter presses both controls the DM went to", async () => {
    for (const id of Object.keys(state().handouts ?? {})) await ops.send({ t: "handout.close", handoutId: id });
    const [map, letter] = [await upload(PIXELS[0]!), await upload(PIXELS[1]!)];
    for (const [assetId, title] of [[letter, "First"], [map, "Second"], [letter, "Third"], [map, "Fourth"]] as const) {
      await ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId, title, to: "all" } });
    }
    const sheet = await openHandouts();
    const rows = sheet.getByRole("list", { name: "Handouts showing" }).getByRole("listitem");
    await rows.nth(3).waitFor();
    // How many hide with these keys, pressed this far apart.
    const left = async (keys: readonly string[], apart: number) => {
      const was = showing().length;
      await rows.first().getByRole("button", { name: "Hide" }).focus();
      for (const key of keys) {
        await pressKeyFast(dm, key);
        await dm.waitForTimeout(apart);
      }
      await dm.waitForTimeout(800);
      return was - showing().length;
    };
    assert.equal(await left(["Enter", "Enter"], TAPS_APART_MS), 1, "the second Enter was the same press again");
    const back = await rows.first().getByRole("button").count();
    assert.equal(back, 2, "a row holds the picture's button and Hide, so Tab twice goes from one Hide to the next");
    assert.equal(await left(["Enter", "Tab", "Tab", "Enter"], 90), 2, "the DM went to the second");
  });

  test("dt-8. at a computer, two clicks that untick a character's only owner give it to no other player", async () => {
    // Enough names under Ana's that one of them comes up under the pointer.
    for (const name of ["Bo", "Cy", "Dee", "Eli"]) await join(name);
    const id = uuidv7();
    const actor = { hp: { cur: 30, max: 30, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 1, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" } as const;
    await ops.send({ t: "character.create", character: { id, name: "Nan", size: "medium", ownerIds: [run.ana], actor: { ...actor, effects: [] } } });
    // The strip takes only so much of the panel and scrolls beyond, so it moves what stands under it only while the party is small.
    for (const c of Object.values(state().characters)) if (c && c.ownerIds.length === 0) await ops.send({ t: "character.update", characterId: c.id, patch: { party: false } });
    const owners = () => (state().characters[id]?.ownerIds ?? []).map((m) => state().members[m]?.name);
    await atComputer(async (desk) => {
      await openSideTab(desk, "Characters");
      const panel = desk.getByRole("tabpanel", { name: "Characters" });
      await panel.getByRole("button", { name: /^Nan/ }).first().click();
      const fold = panel.getByRole("button", { name: "Players", exact: true });
      if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
      const row = (name: string) => panel.getByRole("checkbox", { name, exact: true }).locator("xpath=ancestor::label[1]");
      await row("Ana").scrollIntoViewIfNeeded();
      const under = await clickTwice(desk, row("Ana"));
      assert.ok(under !== "" && under !== "Ana", `another player's name must come up under the pointer, else this step shows nothing: ${under || "nothing"}`);
      assert.deepEqual(owners(), [], "Ana gave it up and no other player has it");

      // The first of two quick ticks moves nothing once the character is Ana's again.
      await row("Ana").click();
      await waitFor("Ana's again", () => (owners().length === 1 ? true : null));
      await desk.waitForTimeout(SETTLED_MS);
      await row("Cy").scrollIntoViewIfNeeded();
      await desk.waitForTimeout(SETTLED_MS);
      const [bo, cy] = [(await row("Bo").boundingBox())!, (await row("Cy").boundingBox())!];
      await desk.mouse.click(bo.x + bo.width / 2, bo.y + bo.height / 2);
      await desk.waitForTimeout(TAPS_APART_MS);
      await desk.mouse.click(cy.x + cy.width / 2, cy.y + cy.height / 2);
      await waitFor("three owners", () => (owners().length === 3 ? true : null), 3_000);
      await shots.take(desk, "double-tap-owners");
    });
  });

  test("dt-9. on a player's phone, Later on the card at the foot counts just after another request went, and two taps on it put off one", async () => {
    const ana = await asking[0]!.newPage();
    anaWatch.attach(ana);
    await openPage(ana, `${server.origin}/r/${run.roomId}`);
    await ana.getByRole("status", { name: "Connected" }).first().waitFor();
    const card = ana.getByRole("dialog", { name: "The DM asks for a roll" });
    const later = card.getByRole("button", { name: "Later" });
    const chips = ana.locator("[data-alert-stack] button");
    /** The newest request's card at the foot, the two before it as chips in the column. */
    const askThree = async () => {
      const ids: string[] = [];
      for (const ability of ["wis", "con", "dex"] as const) {
        const id = uuidv7();
        ids.push(id);
        await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn }] } });
        await ana.waitForTimeout(100);
      }
      await card.getByText(/Dexterity saving throw/).first().waitFor();
      await waitFor("two chips", async () => ((await chips.count()) === 2 ? true : null));
      await ana.waitForTimeout(SETTLED_MS);
      return ids;
    };

    const asked = await askThree();
    const at = (await later.boundingBox())!;
    assert.equal(await card.evaluate((el) => (el as unknown as { parentElement: { tagName: string } }).parentElement.tagName), "BODY", "the card stands outside the column");
    await ops.send({ t: "roll.close", rollIds: [asked[0]!] });
    await waitFor("one chip gone", async () => ((await chips.count()) === 1 ? true : null));
    await ana.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    await card.getByText(/Constitution saving throw/).first().waitFor({ timeout: 3_000 });
    await ops.send({ t: "roll.close", rollIds: asked.slice(1) });
    await card.waitFor({ state: "detached" });

    const again = await askThree();
    await tapTwice(later, ana);
    await card.getByText(/Constitution saving throw/).first().waitFor({ timeout: 3_000 });
    await shots.take(ana, "double-tap-foot-card");
    await ops.send({ t: "roll.close", rollIds: again });
    await card.waitFor({ state: "detached" });

    // The chip opens the oldest over the newest, and the button pressed next stands far from the chip.
    const opened = await askThree();
    await ana.locator("[data-alert-stack]").getByRole("button", { name: /^WIS|Wisdom/ }).tap();
    await card.getByText(/Wisdom saving throw/).first().waitFor();
    await later.tap();
    await card.getByText(/Dexterity saving throw/).first().waitFor({ timeout: 3_000 });
    await ops.send({ t: "roll.close", rollIds: opened });
    await card.waitFor({ state: "detached" });
  });

  test("dt-9d. on the smallest phone, where a chip's card comes up under the finger, two taps on the chip open the card and leave Later alone", async () => {
    if (asked().length > 0) await ops.send({ t: "roll.close", rollIds: asked() });
    for (const page of asking[0]!.pages()) await page.close();
    const ana = await asking[0]!.newPage();
    anaWatch.attach(ana);
    await ana.setViewportSize(PHONE.viewport);
    await openPage(ana, `${server.origin}/r/${run.roomId}`);
    await ana.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), SCALE);
    await openPage(ana, `${server.origin}/r/${run.roomId}`);
    await ana.getByRole("status", { name: "Connected" }).first().waitFor();
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn }] } });
    const card = ana.getByRole("dialog", { name: "The DM asks for a roll" });
    const later = card.getByRole("button", { name: "Later" });
    await later.waitFor();
    await ana.waitForTimeout(SETTLED_MS);
    const box = (await later.boundingBox())!;
    const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
    await later.tap();
    const chip = ana.locator("[data-alert-stack] button");
    await chip.waitFor();
    await ana.waitForTimeout(SETTLED_MS);
    const stands = (await chip.boundingBox())!;
    assert.ok(at[0] > stands.x && at[0] < stands.x + stands.width && at[1] > stands.y && at[1] < stands.y + stands.height, `the chip must stand where Later comes up, else this step shows nothing: ${JSON.stringify([at, stands])}`);
    await ana.touchscreen.tap(...at);
    await ana.waitForTimeout(TAPS_APART_MS);
    await ana.touchscreen.tap(...at);
    await ana.waitForTimeout(800);
    assert.equal(await later.isVisible(), true, "the card is still up");
    await shots.take(ana, "double-tap-chip-under-card");
    await ops.send({ t: "roll.close", rollIds: [id] });
    await card.waitFor({ state: "detached" });
  });

  /** Asks Thorn's player for two saves, the second with a lower id than the first where `falling`. The newest stands on top. */
  async function askTwo(phone: Page, falling = false): Promise<{ older: string; newer: string; close: Locator }> {
    const ids = [uuidv7(), uuidv7(Date.now() + 1000)];
    const [older, newer] = (falling ? ids.reverse() : ids) as [string, string];
    for (const [id, ability] of [[older, "str"], [newer, "wis"]] as const) {
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn }] } });
      await phone.waitForTimeout(100);
    }
    const close = phone.getByRole("button", { name: /^Close the .* save request$/ });
    await close.nth(1).waitFor();
    assert.match((await close.first().getAttribute("aria-label")) ?? "", /WIS|Wisdom/i, "the newest stands on top");
    await phone.waitForTimeout(SETTLED_MS);
    return { older, newer, close };
  }
  const asked = () => Object.keys((state() as unknown as { rolls?: Record<string, unknown> }).rolls ?? {});

  test("dt-9b. of the DM's two roll cards, two taps on the upper Close close one, and one tap counts just after the lower went, whichever id is lower", async () => {
    await onTallPhone(async (phone) => {
      for (const falling of [false, true]) {
        const order = `ids that ${falling ? "fall" : "rise"}`;
        const two = await askTwo(phone, falling);
        await tapTwice(two.close.first(), phone);
        assert.deepEqual(asked(), [two.older], `${order}: the upper one alone is closed`);
        await ops.send({ t: "roll.close", rollIds: [two.older] });
        await two.close.first().waitFor({ state: "detached" });

        const again = await askTwo(phone, falling);
        const upper = (await again.close.first().boundingBox())!;
        await again.close.nth(1).tap();
        await waitFor("the lower card gone", async () => ((await again.close.count()) === 1 ? true : null));
        assert.ok(Math.abs((await again.close.first().boundingBox())!.y - upper.y) < 1, "the upper card stood still");
        await phone.touchscreen.tap(upper.x + upper.width / 2, upper.y + upper.height / 2);
        await waitFor(`${order}: both closed`, () => (asked().length === 0 ? true : null), 3_000);
        await again.close.first().waitFor({ state: "detached" });
      }
    });
  });

  test("dt-9c. two taps on Close all answered press nothing on the card that comes up", async () => {
    await onTallPhone(async (phone) => {
      const two = await askTwo(phone);
      await ops.send({ t: "roll.answer", rollId: two.older, target: { characterId: run.thorn }, result: "pass", tag: uuidv7() });
      const all = phone.getByRole("button", { name: /^Close all answered/ });
      await all.waitFor();
      const toggle = phone.getByRole("group", { name: /^Roll request: / }).locator("button[aria-expanded]");
      const open = await toggle.first().getAttribute("aria-expanded");
      await shots.take(phone, "double-tap-close-all");
      await tapTwice(all, phone);
      assert.deepEqual(asked(), [two.newer], "the answered one is closed");
      assert.equal(await toggle.first().getAttribute("aria-expanded"), open, "and the other did not fold or unfold");
      await ops.send({ t: "roll.close", rollIds: [two.newer] });
    });
  });

  test("dt-11. two taps on Start or Next move one turn, two clicks on Next or Previous and N twice too, and a later press counts", async () => {
    const actor = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 1, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" } as const;
    const order: string[] = [];
    const entries: { id: string; tokenId: string; value: number }[] = [];
    for (const [i, name] of ["Ash", "Birch", "Cedar", "Dogwood", "Elm", "Fir"].entries()) {
      const tokenId = uuidv7();
      await ops.send({ t: "token.create", token: { id: tokenId, sceneId: run.scene, kind: "monster", name, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: { ...actor, effects: [] } }, x: 3 + i, y: 10 } });
      order.push(uuidv7());
      entries.push({ id: order[i]!, tokenId, value: 20 - i });
    }
    await ops.send({ t: "encounter.start", entries });
    /** Whose turn it is: 0 for the first creature's, -1 before Start. */
    const turn = () => order.indexOf(state().encounter?.activeEntryId ?? "");
    const sheet = await openSheet("Initiative");
    const header = sheet.locator("[data-round-header]");
    assert.equal(turn(), -1, "nobody acts before Start");
    await tapTwice(header.getByRole("button", { name: "Start", exact: true }));
    assert.equal(turn(), 0, "two taps on Start leave the first creature its turn");
    await tapTwice(header.getByRole("button", { name: "Next turn", exact: true }));
    assert.equal(turn(), 1, "two taps on Next in the sheet");
    await header.getByRole("button", { name: "Next turn", exact: true }).tap();
    await waitFor("a later press to move the next turn", () => (turn() === 2 ? true : null), 3_000);

    await reload();
    await tapTwice(dm.locator("header[data-rvtt-topbar]").getByRole("button", { name: "Next turn", exact: true }));
    assert.equal(turn(), 3, "two taps on the turn band's Next");

    await atComputer(async (desk) => {
      await clickTwice(desk, desk.locator("header[data-rvtt-topbar]").getByRole("button", { name: "Next turn", exact: true }));
      assert.equal(turn(), 4, "two clicks on the turn chip's Next");
      await openSideTab(desk, "Initiative");
      await clickTwice(desk, desk.getByRole("tabpanel", { name: "Initiative" }).getByRole("button", { name: "Previous turn", exact: true }));
      assert.equal(turn(), 3, "two clicks on Previous");
      const n = async () => {
        await desk.keyboard.press("n");
        await desk.waitForTimeout(TAPS_APART_MS);
      };
      await n();
      await n();
      await desk.waitForTimeout(SETTLED_MS);
      assert.equal(turn(), 4, "N pressed twice");
      await n();
      await waitFor("a later N to move the next turn", () => (turn() === 5 ? true : null), 3_000);
    });
    await ops.send({ t: "encounter.end" });
  });

  test("dt-12. two taps on Revive bring a character back and two on Mark dead kill it, on its page and in the Token panel", async () => {
    const target = { characterId: run.thorn };
    const life = () => state().characters[run.thorn]?.actor.life;
    await ops.send({ t: "actor.life", target, life: "dead" });
    await waitFor("Thorn dead", () => (life() === "dead" ? true : null));
    const press = (panel: Locator, name: string) => panel.locator("[data-life-controls]").getByRole("button", { name, exact: true });
    await onTallPhone(async (phone) => {
      const sheet = await sheetOf(phone, "Characters");
      await sheet.getByRole("button", { name: /^Thorn/ }).first().tap();
      assert.equal(await tapTwice(press(sheet, "Revive"), phone), "Mark dead", "Mark dead must come up under the finger, else this step shows nothing");
      assert.equal(life(), "alive", "two taps on Revive on the character's page");
      assert.equal(await tapTwice(press(sheet, "Mark dead"), phone), "Revive");
      assert.equal(life(), "dead", "two taps on Mark dead there");
      await shots.take(phone, "double-tap-revive");
      await press(sheet, "Revive").tap();
      await waitFor("one tap to bring Thorn back", () => (life() === "alive" ? true : null), 3_000);
    });

    await atComputer(async (desk) => {
      await openSideTab(desk, "Outliner");
      await outlinerRow(desk.getByRole("tabpanel", { name: "Outliner" }), /^Thorn/).click();
      await openSideTab(desk, "Token");
      const panel = desk.getByRole("tabpanel", { name: sideTabName("Token") });
      await press(panel, "Mark dead").scrollIntoViewIfNeeded();
      assert.equal(await clickTwice(desk, press(panel, "Mark dead")), "Revive");
      assert.equal(life(), "dead", "two clicks on Mark dead in the Token panel");
      assert.equal(await clickTwice(desk, press(panel, "Revive")), "Mark dead");
      assert.equal(life(), "alive", "two clicks on Revive there");
    });
  });

  test("dt-10. nothing was logged to the console", () => {
    assert.deepEqual([anaWatch.errors, anaWatch.warnings], [[], []]);
    assert.deepEqual([watch.errors, watch.warnings], [[], []]);
    assert.deepEqual([deskWatch.errors, deskWatch.warnings], [[], []]);
  });
});
