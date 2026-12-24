import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState } from "#shared/model.ts";
import { barControl, ConsoleWatch, expandBar, multiSelect, openPage, openSideTab, OpSocket, pagePoint, pickOption, readCamera, sceneGroupFold, Shots, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { pressFast } from "./helpers/pace.ts";

/**
 * The second half of a double tap presses nothing in what its first half
 * opened, closed or brought up (client/lib/doubleTap.ts, D-261223-292 to
 * D-261223-303). Each step taps twice in one place and first says what stood
 * under the second tap, since a step where nothing stands there shows
 * nothing.
 *
 * - DO1: End turn on a player's phone leaves the Initiative panel shut,
 *   though the turn band lies where the button was.
 * - DO2: Duplicate in a token's opened bar makes one copy and changes no size.
 * - DO3: Remove in a saved encounter removes one monster and saves nothing.
 * - DO4: Finish the Long Rest takes one rest and opens no companion form.
 * - DO5: a death save pip stays set, and two pips one after another both count.
 * - DO6: Cancel in a changed Set the date and time stops at "Discard
 *   changes?", and never presses Set.
 * - DO7: Done in the Monster filters presses nothing in the encounter behind.
 * - DO8: the cross of a sheet over the map picks no creature behind it, and
 *   no backdrop's second tap does.
 * - DO9: a row of the Menu opens its page and presses nothing on it.
 * - DO10: at a computer, Enter twice on what opens a dialog leaves the
 *   dialog's form unsent.
 * - DO11: an opened toast's words close it, and leave the newer toast that
 *   takes its row unopened.
 * - DO12: a press half a second after one's own counts, though a slow page
 *   drew the first one's change late.
 * - DO13: a tap half a second after the one that opened a sheet counts on
 *   what came up under the finger.
 * - DO14: Add in Initiative before a fight adds one creature and leaves
 *   Multi-select off.
 * - DO15: Apply in a group save applies once, and its outcome stays.
 * - DO16: Apply in the bar over the map hurts once and leaves Multi-select
 *   off.
 * - DO17: Finish in the party's Long Rest rests once and leaves its card shut,
 *   and Enter twice on what opens the card rests nobody.
 * - DO18: a drag or a pinch that starts where a sheet has just closed moves
 *   the map, though a tap there does nothing.
 * - DO19: a second tap beside the first presses nothing that has only just
 *   come up there, and one further off picks it once it may have been seen.
 * - DO20: quick presses all count on a stepper and on the dice.
 * - DO21: with the eraser on, a double tap on a sheet's cross erases nothing
 *   behind it, nor does one that slips a little aside, and a drag that starts
 *   there does.
 * - DO22 to DO25: a question asked in place, such as "Tap again to delete",
 *   takes no answer from the second half of a double tap: on a token's bar, a
 *   character's page and a scene's menu, on Reveal all and End the fight, on a
 *   move that warns, and by Enter in the search.
 * - DO26: a question in a line beside its button takes none either, where
 *   another's stood there before or a screen reader makes both presses.
 * - DO27: a trash can that asks in the Journal still stands under the finger,
 *   however little room its line has, so a second tap a moment later answers.
 * - DO28: so does Cancel in a dialog and in a panel's form, where Set, Create
 *   or Add and place came to stand under it.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 93. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 93;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-double-tap-over-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const TALL = { width: 390, height: 844 };
const SMALL = { width: 320, height: 568 };
/** From one tap of a double tap to the next. */
const TAPS_APART_S = 0.25;
/** From the finger's coming down to its going up. */
const HELD_S = 0.05;
/** Past the half second in which a second press may be a double tap's other half (client/lib/pressAgain.ts). */
const SETTLED_MS = 700;

const SPEEDS = { walk: 30 };
const actor = (max: number) => ({ hp: { cur: max, max, temp: 0 }, life: "alive", ac: 12, speeds: SPEEDS, initBonus: 1, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" }) as const;

/** A trap that a creature notices beside it, which the DM hears of in a toast. */
const RIG = { on: ["enter"], who: "any", floor: true, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", conditions: ["prone"], actions: [], find: [{ ability: "wis", skill: "perception", dc: 5 }], notice: true } as const;

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let anaContext: BrowserContext;
let dm: Page;
let ana: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const watch = new ConsoleWatch("dm");
const anaWatch = new ConsoleWatch("ana");
const deskWatch = new ConsoleWatch("dm at a computer");

const run = { roomId: "", roomName: `E2E double tap over ${new Date().toISOString().slice(0, 19)}`, password: "", scene: "", ana: "", thorn: uuidv7(), thornToken: uuidv7(), goblin: uuidv7() };

const state = (): RoomState => dmSocket.state as RoomState;
const thorn = () => state().characters[run.thorn]!;

/** What stands at a place on the screen: its control's words, and the dialog around it or the map under it. */
function standsAt(page: Page, at: Spot): Promise<string> {
  return page.evaluate<string>(`(() => {
    const el = document.elementFromPoint(${at.x}, ${at.y});
    const control = el?.closest("button, a, label, input, select, [role='tab'], [role^='menuitem']");
    const place = el?.closest("dialog, [popover]");
    const words = control ? (control.getAttribute("aria-label") ?? control.textContent ?? "").trim() : "";
    return words + " @ " + (place ? (place.getAttribute("aria-label") ?? "a popover") : el?.closest(".konvajs-content") ? "the map" : "the page");
  })()`);
}

type Spot = { x: number; y: number };

const sessions = new Map<Page, CDPSession>();

async function sessionOf(page: Page): Promise<CDPSession> {
  let cdp = sessions.get(page);
  if (!cdp) sessions.set(page, (cdp = await page.context().newCDPSession(page)));
  return cdp;
}

/** Waits for a time that a touch is about to carry, as none comes from the future: the page would have drawn a press's change before the press. */
async function reached(page: Page, seconds: number): Promise<void> {
  await page.waitForTimeout(Math.max(0, seconds * 1000 - Date.now()));
}

/** Touches the screen as a finger does, each touch with a time of its own, so a slow machine's double tap is still a double tap. */
async function touch(page: Page, at: Spot, seconds: number): Promise<void> {
  const cdp = await sessionOf(page);
  await reached(page, seconds);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at, id: 1 }], timestamp: seconds });
  await reached(page, seconds + HELD_S);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: seconds + HELD_S });
}

/** Notes the clicks that reach the page from here on, by the words of what they press. */
async function hearClicks(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    if (window.e2eClicks === undefined) {
      document.addEventListener("click", (e) => {
        const control = e.target.closest("button, a, label, input, select, [role='tab'], [role^='menuitem']");
        window.e2eClicks.push(control ? (control.getAttribute("aria-label") ?? control.textContent ?? "").trim() : "nothing");
      }, true);
    }
    window.e2eClicks = [];
  })()`);
}

/**
 * Taps a spot twice, a quarter second apart by the taps' own times. The
 * second goes out once `under` stands there, since the server's answer may
 * take a slow machine longer. Gives what the page heard pressed, in order.
 */
async function tapSpotTwice(page: Page, at: Spot, under: RegExp): Promise<string[]> {
  await page.waitForTimeout(SETTLED_MS);
  await hearClicks(page);
  const first = Date.now() / 1000;
  await touch(page, at, first);
  let stands = "";
  for (const until = Date.now() + 5_000; Date.now() < until; await page.waitForTimeout(20)) {
    stands = await standsAt(page, at);
    if (under.test(stands)) break;
  }
  assert.match(stands, under, "what must lie under the second tap, else this step shows nothing");
  await touch(page, at, first + TAPS_APART_S);
  // Long enough for a wrong second press to reach the room and come back.
  await page.waitForTimeout(800);
  const heard = await page.evaluate<string[]>("window.e2eClicks");
  if (process.env.E2E_DEBUG === "1") console.log("DBG", stands, "| heard", JSON.stringify(heard));
  return heard;
}

/** Presses Enter with a time of its own, as `touch` does. */
async function enter(page: Page, seconds: number): Promise<void> {
  const cdp = await sessionOf(page);
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key, text: "\r", timestamp: seconds });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key, timestamp: seconds + 0.05 });
}

/** Presses a control twice, a tenth of a second apart, as a screen reader does: with no finger and no key. */
async function activateTwice(control: Locator): Promise<void> {
  await control.page().waitForTimeout(SETTLED_MS);
  await control.evaluate((el) => {
    const button = el as unknown as { click(): void };
    button.click();
    setTimeout(() => button.click(), 100);
  });
  // Long enough for a wrong second press to reach the room and come back.
  await control.page().waitForTimeout(800);
}

/** The middle of a control on the screen, scrolled into view. */
async function middleOf(control: Locator): Promise<Spot> {
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  assert.ok(box, "the control is on screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const tapTwice = async (page: Page, control: Locator, under: RegExp) => tapSpotTwice(page, await middleOf(control), under);

/** One tap well after the last, which no guard takes for a double tap's other half. */
async function tap(control: Locator): Promise<void> {
  await control.page().waitForTimeout(SETTLED_MS);
  await control.tap();
}

/** A page of the room at one size of window and interface, opened afresh. */
async function at(page: Page, size: { width: number; height: number }, scale: number): Promise<void> {
  await page.setViewportSize(size);
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** A panel's sheet, from the toolbar's Panels. */
async function openSheet(page: Page, title: string): Promise<Locator> {
  await tap(page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }));
  await tap(page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }));
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  await sheet.waitFor();
  return sheet;
}

/** Thorn's page in Ana's Characters. */
async function openThorn(): Promise<Locator> {
  const sheet = await openSheet(ana, "Characters");
  const rest = sheet.getByText("Long Rest", { exact: true }).first();
  await ana.waitForTimeout(SETTLED_MS);
  if (!(await rest.isVisible())) await tap(sheet.getByRole("button", { name: /^Thorn/ }).first());
  return sheet;
}

/** Taps a button that asks in place, sees its question under the same spot, and answers with a second tap there a moment later. */
async function answersInPlace(page: Page, control: Locator, question: RegExp, what: string): Promise<void> {
  const spot = await middleOf(control);
  await tap(control);
  await page.waitForTimeout(100);
  assert.match(await standsAt(page, spot), question, what);
  await shots.take(page, what);
  await page.waitForTimeout(SETTLED_MS);
  await page.touchscreen.tap(spot.x, spot.y);
}

async function openSetTime(): Promise<Locator> {
  const sheet = await openSheet(dm, "Time");
  await tap(sheet.getByRole("button", { name: "Set the date and time…", exact: true }));
  const dialog = dm.getByRole("dialog", { name: "Set the date and time", exact: true });
  await dialog.waitFor();
  return dialog;
}

/** Puts the goblin on the map under a spot of the screen, sixteen squares large, since the map may shift a little as what covers it goes. */
async function goblinUnder(spot: Spot): Promise<void> {
  await ops.send({ t: "token.update", tokenId: run.goblin, patch: { size: "gargantuan" } });
  const [zero, one] = [await pagePoint(dm, { w: 0, h: 0 }, { x: 0, y: 0 }), await pagePoint(dm, { w: 0, h: 0 }, { x: 1, y: 1 })];
  const cell = (v: number, from: number, to: number) => Math.max(0, Math.round((v - from) / (to - from)) - 2);
  await ops.send({ t: "token.move", tokenId: run.goblin, x: cell(spot.x, zero.x, one.x), y: cell(spot.y, zero.y, one.y), elevation: 0 });
  await waitFor("the goblin there", () => (state().tokens[run.goblin]?.size === "gargantuan" && state().tokens[run.goblin]?.y === cell(spot.y, zero.y, one.y) ? true : null));
}

describe("double tap: nothing that came up under the first tap is pressed by the second", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    const phone = { viewport: TALL, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
    dmContext = await browser.newContext(phone);
    anaContext = await browser.newContext(phone);
    dm = await dmContext.newPage();
    watch.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  afterEach(async () => {
    if (process.env.E2E_DEBUG !== "1") return;
    await shots.take(dm, "debug-dm");
    if (ana) await shots.take(ana, "debug-ana");
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      console.error("[dm] errors", watch.errors, "warnings", watch.warnings);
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

  test("do-0. a room with Ana on her phone, her Thorn and a goblin", async () => {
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
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await anaContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await anaContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Ana", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    run.ana = ((await done.json()) as { member: { id: string } }).member.id;

    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.ana], party: true, actor: { ...actor(30), effects: [] } } });
    const shown = { sceneId: run.scene, size: "medium", visibility: "all" } as const;
    await ops.send({ t: "token.create", token: { id: run.thornToken, kind: "pc", name: "Thorn", disposition: "ally", actor: { ref: run.thorn }, x: 3, y: 3, ...shown } });
    await ops.send({ t: "token.create", token: { id: run.goblin, kind: "monster", name: "Goblin", disposition: "hostile", actor: { inline: { ...actor(7), effects: [] } }, x: 6, y: 6, ...shown } });
    ana = await anaContext.newPage();
    anaWatch.attach(ana);
    await openPage(ana, `${server.origin}/r/${run.roomId}`);
    await at(ana, TALL, 1);
  });

  test("do-1. two taps on End turn end the turn and leave the Initiative panel shut", async () => {
    const [first, second] = [uuidv7(), uuidv7()];
    await ops.send({ t: "encounter.start", entries: [{ id: first, tokenId: run.thornToken, value: 20 }, { id: second, tokenId: run.goblin, value: 5 }] });
    await ops.send({ t: "encounter.next" });
    const end = ana.locator("header[data-rvtt-topbar]").getByRole("button", { name: "End turn", exact: true });
    await end.waitFor();
    // The turn band, which opens the panel, fills the row that the button stood in.
    await tapTwice(ana, end, /^Initiative, round/);
    assert.equal(state().encounter?.activeEntryId, second, "the turn is over");
    assert.equal(await ana.locator('dialog[aria-label="Initiative"]').count(), 0, "and no panel is over the map");
  });

  test("do-2. two taps on Duplicate make one copy of the goblin's size", async () => {
    // Low enough for the bar to scroll by a row: the copy's comes up at its top, under a finger that was at its foot.
    await at(dm, { width: 390, height: 800 }, 1);
    const sheet = await openSheet(dm, "Outliner");
    await tap(sheet.getByRole("treeitem", { name: /^Goblin/ }).first());
    const bar = dm.locator('[role="dialog"][data-bar-mode]').filter({ visible: true });
    await expandBar(bar);
    const duplicate = bar.getByRole("button", { name: "Duplicate", exact: true });
    const scrolled = await bar.locator("[data-bar-scroll]").evaluate((el) => {
      const box = el as unknown as { scrollTop: number; scrollHeight: number };
      box.scrollTop = box.scrollHeight;
      return box.scrollTop;
    });
    assert.ok(scrolled > 30, `the bar scrolls by a row: ${scrolled} px`);
    const goblins = () => Object.values(state().tokens).filter((t) => t.name.startsWith("Goblin"));
    await tapTwice(dm, duplicate, /^(?!Duplicate)\S/);
    assert.equal(goblins().length, 2, "one copy");
    assert.deepEqual(goblins().map((t) => t.size), ["medium", "medium"], "and none changed its size");
    for (const t of goblins()) if (t.id !== run.goblin) await ops.send({ t: "token.delete", tokenId: t.id });
    await ops.send({ t: "encounter.end" });
  });

  test("do-3. two taps on the first monster's Remove take one out of the encounter and save nothing", async () => {
    const encounter = uuidv7();
    await ops.send({ t: "savedEncounter.create", encounter: { id: encounter, name: "Crypt", monsters: [{ srdId: "goblin-boss", count: 1 }, { srdId: "goblin-warrior", count: 1 }] } });
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "Encounters");
    await tap(sheet.getByText("Crypt", { exact: true }).first());
    const remove = sheet.getByRole("button", { name: /^Remove / });
    // An unsaved change draws Save changes, and with the sheet scrolled a little the browser holds the rows under the removed one still by scrolling back. Save changes comes down under the top of Remove.
    await tap(sheet.getByRole("button", { name: "How many Goblin Warrior plus 1", exact: true }));
    await remove.first().evaluate((el) => {
      const scroller = (el as unknown as { closest(s: string): { scrollTop: number } | null }).closest("[data-pane-body]");
      if (scroller) scroller.scrollTop = 100;
    });
    const box = await remove.first().boundingBox();
    assert.ok(box, "Remove is on screen");
    assert.deepEqual(await tapSpotTwice(dm, { x: box.x + box.width / 2, y: box.y + 6 }, /^Save changes/), ["Remove Goblin Boss"]);
    assert.equal(await remove.count(), 1, "one line is left");
    assert.equal(state().savedEncounters?.[encounter]?.monsters.length, 2, "and the saved encounter is as it was");
    assert.ok(await sheet.getByRole("button", { name: "Save changes", exact: true }).isEnabled(), "Save changes still waits for a press of its own");
  });

  test("do-4. two taps on Finish the Long Rest take one rest and open nothing", async () => {
    await at(ana, TALL, 1);
    const sheet = await openThorn();
    await tap(sheet.getByText("Long Rest", { exact: true }).first());
    await tapTwice(ana, sheet.getByRole("button", { name: "Finish the Long Rest", exact: true }), /^Add a companion/);
    assert.equal(await sheet.getByText("Add a companion for Thorn", { exact: true }).count(), 0, "no form opened");
  });

  test("do-5. two taps on a death save pip leave it set, and two pips one after another both count", async () => {
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "dying" });
    await waitFor("Thorn dying", () => (thorn().actor.life === "dying" ? true : null));
    await at(ana, TALL, 1);
    const sheet = await openThorn();
    const pips = sheet.getByRole("button", { name: /^Successes: set to/ });
    await tapTwice(ana, pips.first(), /^Successes: set to 0/);
    assert.equal(thorn().actor.deathSaves?.ok, 1, "one success stays");
    // A third tap is measured from the first too, not from the second, which was refused.
    const last = await middleOf(pips.nth(1));
    await ana.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await touch(ana, last, first);
    await waitFor("the second pip to offer the way back", async () => (/^Successes: set to 1/.test(await standsAt(ana, last)) ? true : null));
    for (const after of [0.15, 0.3]) await touch(ana, last, first + after);
    await ana.waitForTimeout(800);
    assert.equal(thorn().actor.deathSaves?.ok, 2, "three quick taps set the second pip once");
    await tap(pips.nth(1));
    await waitFor("one success again", () => (thorn().actor.deathSaves?.ok === 1 ? true : null));
    await ana.waitForTimeout(SETTLED_MS);
    const [second, third] = [await middleOf(pips.nth(1)), await middleOf(pips.nth(2))];
    const from = Date.now() / 1000;
    await touch(ana, second, from);
    await waitFor("the second to be drawn", async () => (/set to 1/.test((await pips.nth(1).getAttribute("aria-label")) ?? "") ? true : null));
    await touch(ana, third, from + TAPS_APART_S);
    await waitFor("both to count", () => (thorn().actor.life === "stable" || thorn().actor.deathSaves?.ok === 3 ? true : null), 3_000);
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "alive" });
  });

  test("do-6. two taps on Cancel in a changed Set the date and time stop at its question", async () => {
    await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3600, shown: true, calendar: { kind: "days" } });
    for (const [size, scale] of [[SMALL, 1.3], [TALL, 1]] as const) {
      await at(dm, size, scale);
      const dialog = await openSetTime();
      await dialog.getByLabel("Day", { exact: true }).fill("9");
      // The question takes a line of its own, and Cancel asks where it stood.
      assert.deepEqual(await tapTwice(dm, dialog.getByRole("button", { name: "Cancel", exact: true }), /^Discard changes\? /), ["Cancel"], `${size.width} px`);
      assert.ok(await dialog.isVisible(), `${size.width} px: the second tap threw the change away`);
      // A tap of its own answers the question.
      await tap(dialog.getByRole("button", { name: /^Discard changes/ }).first());
      await dialog.waitFor({ state: "detached" });
    }
  });

  test("do-7. two taps on Done in the Monster filters press nothing in the encounter behind", async () => {
    for (const [size, scale] of [[SMALL, 1.3], [TALL, 1]] as const) {
      await at(dm, size, scale);
      const sheet = await openSheet(dm, "Encounters");
      const open = sheet.getByRole("button", { name: /^Filters/ });
      await dm.waitForTimeout(SETTLED_MS);
      if (!(await open.isVisible())) await tap(sheet.getByText("Crypt", { exact: true }).first());
      await tap(open);
      const filters = dm.getByRole("dialog", { name: "Monster filters" });
      await filters.waitFor();
      const box = await filters.getByRole("button", { name: "Done", exact: true }).boundingBox();
      assert.ok(box, "Done is on screen");
      await tap(filters.getByRole("button", { name: "Done", exact: true }));
      await filters.waitFor({ state: "detached" });
      const spots = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((part) => ({ x: box.x + box.width * part, y: box.y + box.height / 2 }));
      const stands = await Promise.all(spots.map((spot) => standsAt(dm, spot)));
      const over = stands.findIndex((words) => /^\S.* @/.test(words));
      assert.notEqual(over, -1, `no control stands behind Done: ${stands.join(", ")}`);
      await tap(open);
      await filters.waitFor();
      assert.deepEqual(await tapSpotTwice(dm, spots[over]!, /^(?!Done)\S.* @/), ["Done"], `${size.width} px`);
    }
  });

  test("do-8. two taps on the cross of a sheet over the map, or on a dialog's backdrop, pick no creature there", async () => {
    await at(dm, TALL, 1);
    const picked = () => dm.locator('[role="dialog"][data-bar-mode]').filter({ visible: true }).count();
    const sheet = await openSheet(dm, "Dice");
    const cross = sheet.getByRole("button", { name: "Close Dice" });
    const over = await middleOf(cross);
    await goblinUnder(over);
    await tapTwice(dm, cross, / @ the map$/);
    assert.equal(await picked(), 0, "the goblin under the cross was picked");
    // A tap of its own picks it, so the step had something to pick.
    await dm.waitForTimeout(SETTLED_MS);
    await touch(dm, over, Date.now() / 1000);
    await waitFor("the goblin to be picked", async () => ((await picked()) === 1 ? true : null), 5_000);

    const backdrop = { x: 195, y: 180 };
    await goblinUnder(backdrop);
    const dialog = await openSetTime();
    assert.match(await standsAt(dm, backdrop), /^ @ Set the date and time$/, "the dialog's backdrop lies there");
    await tapSpotTwice(dm, backdrop, / @ the map$/);
    await dialog.waitFor({ state: "detached" });
    assert.equal(await picked(), 0, "the goblin under the backdrop was picked");
  });

  test("do-9. two taps on a row of the Menu open its page, and two on Back go back one page", async () => {
    await at(dm, SMALL, 1.3);
    const sheet = await openSheet(dm, "Menu");
    const rows = sheet.getByRole("navigation", { name: "Room menu" });
    const row = rows.getByRole("button", { name: /^This device/ });
    assert.equal((await tapTwice(dm, row, /^Features/)).length, 1, "the second tap opened Features, the first row on This device");
    await sheet.getByRole("heading", { name: "This device", exact: true }).first().waitFor();
    await tapTwice(dm, sheet.getByRole("button", { name: /^Back/ }).first(), /^All panels/);
    assert.ok(await rows.isVisible(), "Back goes to the Menu and no further");
  });

  test("do-10. at a computer, Enter twice on what opens a dialog sends nothing in it", async () => {
    const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await dmContext.storageState() })).newPage();
    deskWatch.attach(desk);
    await openPage(desk, `${server.origin}/r/${run.roomId}`);
    await at(desk, { width: 1440, height: 900 }, 1);
    await openSideTab(desk, "Time");
    const button = desk.getByRole("tabpanel", { name: "Time" }).getByRole("button", { name: "Set the date and time…", exact: true });
    await button.focus();
    await desk.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await enter(desk, first);
    const dialog = desk.getByRole("dialog", { name: "Set the date and time", exact: true });
    const day = dialog.getByLabel("Day", { exact: true });
    await waitFor("the focus in its first field", async () => ((await day.evaluate((el) => el.matches(":focus"))) ? true : null));
    await enter(desk, first + TAPS_APART_S);
    await desk.waitForTimeout(800);
    assert.ok(await dialog.isVisible(), "the second Enter sent the form");
    // One of its own sends it.
    await enter(desk, Date.now() / 1000);
    await dialog.waitFor({ state: "detached" });
  });

  test("do-11. two taps on an opened toast's words close it and leave the newer one that takes its row as it is", async () => {
    // The goblin back on a square of its own, out of Thorn's way.
    await ops.send({ t: "token.update", tokenId: run.goblin, patch: { size: "medium", x: 14, y: 14 } });
    await ops.send({ t: "token.move", tokenId: run.thornToken, x: 3, y: 3, elevation: 0 });
    // Small enough for a token's bar to leave the toasts one row, over the top bar's.
    await at(dm, { width: 320, height: 440 }, 1.3);
    const sheet = await openSheet(dm, "Outliner");
    await tap(sheet.getByRole("treeitem", { name: /^Thorn/ }).first());
    for (const [name, x, y] of [["Loose stone", 9, 1], ["Tripwire", 9, 2]] as const) {
      await ops.send({ t: "trap.create", trap: { id: uuidv7(), sceneId: run.scene, name, found: false, zone: { cells: [{ x, y, w: 1, h: 1 }] }, rig: RIG } });
    }
    await ops.send({ t: "token.move", tokenId: run.thornToken, x: 7, y: 2, elevation: 0 });
    const row = dm.locator('[data-toast-form="row"]').filter({ visible: true });
    const whole = dm.locator('[data-toast-form="whole"]').filter({ visible: true });
    await row.waitFor();
    // One row for the two hints, with the newest in it.
    await tap(row.getByRole("button").first());
    await whole.waitFor();
    const heard = await tapTwice(dm, whole.getByRole("button").first(), /^(?!Discard)\S.* @/);
    assert.equal(heard.length, 1, `heard: ${heard.join(", ")}`);
    assert.equal(await whole.count(), 0, "the second tap opened the hint that took the row");
    assert.equal(await row.count(), 1, "the other hint waits in the row");
  });

  test("do-12. a press half a second after one's own counts, though a slow page drew its change late", async () => {
    const life = () => thorn().actor.life;
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "dead" });
    await waitFor("Thorn dead", () => (life() === "dead" ? true : null));
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "Characters");
    await tap(sheet.getByRole("button", { name: /^Thorn/ }).first());
    const controls = sheet.locator("[data-life-controls]");
    const spot = await middleOf(controls.getByRole("button", { name: "Revive", exact: true }));
    await dm.waitForTimeout(SETTLED_MS);
    // Keeps the page busy for 150 ms as the first press reaches it, so its change is drawn that much after it.
    await dm.evaluate(`document.addEventListener("click", () => { const until = performance.now() + 150; while (performance.now() < until); }, { capture: true, once: true })`);
    const first = Date.now() / 1000;
    await touch(dm, spot, first);
    await waitFor("Mark dead under the finger", async () => (/^Mark dead/.test(await standsAt(dm, spot)) ? true : null), 3_000);
    await touch(dm, spot, first + HELD_S + 0.51);
    await waitFor("the second press to count", () => (life() === "dead" ? true : null), 3_000);
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "alive" });
  });

  test("do-13. a tap more than half a second after the one that opened a sheet counts on what came up under it", async () => {
    await at(dm, { width: 320, height: 568 }, 1.3);
    await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }));
    const row = await middleOf(dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Scenes/ }));
    await dm.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await touch(dm, row, first);
    const fold = sceneGroupFold(dm.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]'), "Fog and vision");
    const under = await middleOf(fold);
    assert.ok(Math.hypot(under.x - row.x, under.y - row.y) < 44, "the group comes up under the finger, else this step shows nothing");
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
    await touch(dm, under, first + HELD_S + 0.51);
    await waitFor("the group to open", async () => ((await fold.getAttribute("aria-expanded")) === "true" ? true : null));
  });

  test("do-14. two taps on Add Thorn before the fight add Thorn once and leave Multi-select off", async () => {
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblin, value: 5 }] });
    await at(ana, TALL, 1);
    const sheet = await openSheet(ana, "Initiative");
    await tapTwice(ana, sheet.getByRole("button", { name: "Add Thorn", exact: true }), /^Multi-select/);
    assert.equal(Object.values(state().encounter?.entries ?? {}).length, 2, "Thorn is in the fight once");
    assert.equal(await sheet.getByRole("switch", { name: "Multi-select", exact: true }).getAttribute("aria-checked"), "false", "and no row is being picked");
    await ops.send({ t: "encounter.end" });
  });

  test("do-15. two taps on a group save's Apply apply once and leave the outcome on its page", async () => {
    const orcs = [uuidv7(), uuidv7()];
    for (const [i, id] of orcs.entries()) {
      await ops.send({ t: "token.create", token: { id, sceneId: run.scene, kind: "monster", name: `Orc ${i + 1}`, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: { ...actor(40), effects: [], srdId: "goblin-warrior" } }, x: 12 + 2 * i, y: 3 } });
    }
    await at(dm, TALL, 1);
    const spots: Spot[] = [];
    for (const i of [0, 1]) spots.push(await pagePoint(dm, { w: 0, h: 0 }, { x: 12.5 + 2 * i, y: 3.5 }));
    await touch(dm, spots[0]!, Date.now() / 1000);
    const bar = dm.locator('[role="dialog"][data-bar-mode]').filter({ visible: true });
    await bar.waitFor();
    await multiSelect(bar);
    await dm.waitForTimeout(SETTLED_MS);
    await touch(dm, await pagePoint(dm, { w: 0, h: 0 }, { x: 14.5, y: 3.5 }), Date.now() / 1000);
    await bar.getByText("2 selected").first().waitFor();
    await tap(await barControl(bar, "Save"));
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    await sheet.waitFor();
    const dc = sheet.getByLabel("DC", { exact: true });
    await dc.fill("13");
    await dc.press("Enter");
    await sheet.getByLabel("Damage", { exact: true }).fill("2d6 fire");
    await tap(sheet.getByRole("button", { name: "Roll 2 saves and damage", exact: true }));
    const heard = await tapTwice(dm, sheet.getByRole("button", { name: /^Apply: / }), /^Done/);
    assert.deepEqual(heard.filter((words) => words === "Done"), [], "Done hears nothing");
    await sheet.getByText("Applied to 2. Undo takes it all back.").waitFor();
    assert.equal(await sheet.getByRole("button", { name: "Done", exact: true }).count(), 1, "and it still stands to be read");
    for (const id of orcs) await ops.send({ t: "token.delete", tokenId: id });
  });

  test("do-16. two taps on a player's Apply in the bar over the map hurt an ogre once and leave Multi-select off", async () => {
    const ogre = uuidv7();
    await ops.send({ t: "token.create", token: { id: ogre, sceneId: run.scene, kind: "monster", name: "Ogre", size: "medium", visibility: "all", disposition: "hostile", actor: { inline: { ...actor(40), effects: [] } }, x: 12, y: 3 } });
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    const cookie = (await anaContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const hers = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await hers.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d4+4", label: "Longsword damage, Slashing", creature: { tokenId: run.thornToken } }] });
    hers.close();
    await at(ana, TALL, 1);
    await tapCell(ana, { w: 0, h: 0 }, { x: 12, y: 3 });
    const bar = ana.locator('[role="dialog"][data-bar-mode]').filter({ visible: true });
    await bar.waitFor();
    // The rolled amount's Use goes with the hit, and the wider Multi-select takes its place.
    await tap(bar.getByRole("button", { name: /^Use / }).first());
    await tapTwice(ana, bar.getByRole("button", { name: "Apply", exact: true }), /^Multi-select/);
    const hurt = state().tokens[ogre]!.actor;
    assert.ok("inline" in hurt && hurt.inline.hp.cur >= 32 && hurt.inline.hp.cur <= 35, "one hit");
    assert.equal(await bar.getByRole("button", { name: "Multi-select", exact: true }).getAttribute("aria-pressed"), "false");
    await ops.send({ t: "room.update", settings: { playersApplyDamage: false } });
    await ops.send({ t: "token.delete", tokenId: ogre });
  });

  test("do-17. two taps on Finish in the party's Long Rest rest once and leave its card shut, and Enter twice on what opens it rests nobody", async () => {
    // A list longer than its sheet, which scrolls up as the card at its end goes.
    const others = ["Bree", "Cade", "Dorn", "Elia", "Finn"].map((name) => ({ name, id: uuidv7() }));
    for (const { id, name } of others) await ops.send({ t: "character.create", character: { id, name, size: "medium", ownerIds: [], actor: { ...actor(20), effects: [] } } });
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "Characters");
    const open = sheet.getByRole("button", { name: "Long Rest for the party", exact: true });
    await tap(open);
    const finish = sheet.getByRole("button", { name: "Finish the Long Rest", exact: true });
    await finish.evaluate((el) => {
      const scroller = (el as unknown as { closest(s: string): { scrollTop: number; scrollHeight: number } | null }).closest("[data-pane-body]");
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    await tapTwice(dm, finish, /^Long Rest for the party/);
    assert.equal(thorn().actor.hp.cur, thorn().actor.hp.max, "the party rested");
    assert.equal(await open.count(), 1, "and its card is shut");
    await open.focus();
    await dm.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await enter(dm, first);
    await waitFor("Finish to have the focus", async () => ((await finish.count()) === 1 && (await finish.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(":focus"))) ? true : null));
    await enter(dm, first + TAPS_APART_S);
    await dm.waitForTimeout(800);
    assert.equal(await finish.count(), 1, "the card still waits for its answer");
    for (const { id } of others) await ops.send({ t: "character.delete", characterId: id });
  });

  test("do-18. a drag or a pinch that starts where a sheet has just closed moves the map", async () => {
    await at(dm, TALL, 1);
    const cdp = await sessionOf(dm);
    for (const fingers of [1, 2]) {
      const sheet = await openSheet(dm, "Dice");
      const spot = await middleOf(sheet.getByRole("button", { name: "Close Dice" }));
      await dm.waitForTimeout(SETTLED_MS);
      const first = Date.now() / 1000;
      await touch(dm, spot, first);
      await waitFor("the map there", async () => (/ @ the map$/.test(await standsAt(dm, spot)) ? true : null));
      // The map moves by itself as the sheet that covered it goes.
      await pagePoint(dm, { w: 0, h: 0 }, { x: 0, y: 0 });
      const before = (await readCamera(dm))!;
      const points = (by: number) => [{ x: spot.x - by, y: spot.y, id: 1 }, ...(fingers === 2 ? [{ x: spot.x - 150 + by, y: spot.y, id: 2 }] : [])];
      const start = first + HELD_S + TAPS_APART_S;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0).slice(0, 1), timestamp: start });
      if (fingers === 2) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0), timestamp: start + 0.02 });
      for (const step of [1, 2, 3, 4]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(12 * step), timestamp: start + 0.03 + 0.02 * step });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + 0.2 });
      await dm.waitForTimeout(300);
      const after = (await readCamera(dm))!;
      if (fingers === 1) assert.ok(before.x - after.x > 30, `the map went with the finger: from ${before.x} to ${after.x}`);
      else assert.ok(after.scale < before.scale * 0.9, `the map shrank with the fingers: from ${before.scale} to ${after.scale}`);
    }
  });

  test("do-19. of the options a tool brought up, a second tap 26 px beside the first presses nothing, nor does one 40 px off within 100 ms, and one 350 ms later picks what it lands on", async () => {
    await at(dm, TALL, 1);
    const ruler = dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Ruler/ });
    for (const [off, apart, heard] of [[26, 0.35, ["Ruler"]], [40, 0.1, ["Ruler"]], [40, 0.35, ["Ruler", "Shared"]]] as const) {
      // High on the button, which leaves the options that near.
      const box = (await ruler.boundingBox())!;
      const spot = { x: box.x + box.width / 2, y: box.y + 6 };
      const beside = { x: spot.x, y: spot.y - off };
      await dm.waitForTimeout(SETTLED_MS);
      await hearClicks(dm);
      const first = Date.now() / 1000;
      await touch(dm, spot, first);
      await waitFor("the ruler's Shared above it", async () => (/^Shared/.test(await standsAt(dm, beside)) ? true : null), 5_000);
      assert.match(await standsAt(dm, spot), /^Ruler/, "the opener is still under the first tap");
      await touch(dm, beside, first + HELD_S + apart);
      await dm.waitForTimeout(800);
      assert.deepEqual(await dm.evaluate<string[]>("window.e2eClicks"), heard, `${off} px off, ${apart} s later`);
      if (heard.length > 1) await touch(dm, beside, Date.now() / 1000);
      await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Select/ }));
    }
  });

  test("do-20. quick presses all count on a stepper, on the dice, and on one die after another", async () => {
    await at(dm, TALL, 1);
    const encounters = await openSheet(dm, "Encounters");
    await tap(encounters.getByText("Crypt", { exact: true }).first());
    await dm.waitForTimeout(SETTLED_MS);
    const many = encounters.getByRole("spinbutton", { name: /^How many Goblin Warrior/ }).or(encounters.getByLabel("How many Goblin Warrior", { exact: true })).first();
    const from = Number(await many.inputValue());
    await pressFast(encounters.getByRole("button", { name: "How many Goblin Warrior plus 1", exact: true }), 3);
    await waitFor("three more", async () => (Number(await many.inputValue()) === from + 3 ? true : null), 3_000);

    await at(dm, TALL, 1);
    const dice = await openSheet(dm, "Dice");
    await dm.waitForTimeout(SETTLED_MS);
    await pressFast(dice.getByRole("button", { name: "Add a d6", exact: true }), 3);
    await pressFast(dice.getByRole("button", { name: "Add a d8", exact: true }), 1);
    await waitFor("the dice", async () => ((await dice.getByLabel("Dice formula", { exact: true }).inputValue()).replaceAll(" ", "") === "3d6+1d8" ? true : null), 3_000);
  });

  test("do-21. with the eraser on, two taps on the cross of a sheet over a drawing leave it, the second a little aside too, and a drag there erases it", async () => {
    await at(dm, TALL, 1);
    await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Draw/ }));
    await pickOption(dm, "Draw", "Drawing tool", "Eraser");
    const sheet = await openSheet(dm, "Dice");
    const cross = sheet.getByRole("button", { name: "Close Dice" });
    const spot = await middleOf(cross);
    const [zero, one] = [await pagePoint(dm, { w: 0, h: 0 }, { x: 0, y: 0 }), await pagePoint(dm, { w: 0, h: 0 }, { x: 1, y: 1 })];
    const [x, y] = [(spot.x - zero.x) / (one.x - zero.x), (spot.y - zero.y) / (one.y - zero.y)];
    // Tall and wide enough to lie there still once the map has moved as the sheet goes.
    const drawing = uuidv7();
    await ops.send({ t: "drawing.create", drawing: { id: drawing, sceneId: run.scene, kind: "rect", points: [x - 12, y - 12, x + 12, y + 12], style: { stroke: "#e5484d", width: 2, opacity: 1, fill: "#e5484d" }, ownerId: dmSocket.you!.memberId, visibility: "all" } });
    await tapTwice(dm, cross, / @ the map$/);
    assert.ok(state().drawings[drawing], "the drawing stays");

    const slipped = await openSheet(dm, "Dice");
    await dm.waitForTimeout(SETTLED_MS);
    const closed = Date.now() / 1000;
    await touch(dm, await middleOf(slipped.getByRole("button", { name: "Close Dice" })), closed);
    const aside = { x: spot.x - 32, y: spot.y };
    await waitFor("the map aside of it", async () => (/ @ the map$/.test(await standsAt(dm, aside)) ? true : null));
    await touch(dm, aside, closed + HELD_S + 0.3);
    await dm.waitForTimeout(800);
    assert.ok(state().drawings[drawing], "and stays under a tap that slipped 32 px");

    const again = await openSheet(dm, "Dice");
    await dm.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await touch(dm, await middleOf(again.getByRole("button", { name: "Close Dice" })), first);
    await waitFor("the map there", async () => (/ @ the map$/.test(await standsAt(dm, spot)) ? true : null));
    const cdp = await sessionOf(dm);
    const start = first + HELD_S + TAPS_APART_S;
    await reached(dm, start);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...spot, id: 1 }], timestamp: start });
    for (const step of [1, 2, 3]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: spot.x - 12 * step, y: spot.y, id: 1 }], timestamp: start + 0.02 * step });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + 0.1 });
    await waitFor("the drag to erase it", () => (state().drawings[drawing] ? null : true), 3_000);
    await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Select/ }));
  });

  /** Two taps on a control that asks in place: it still asks, in the same spot. */
  async function asksTwice(page: Page, control: Locator, question: RegExp): Promise<void> {
    const spot = await middleOf(control);
    await tapSpotTwice(page, spot, question);
    assert.match(await standsAt(page, spot), question, "it still waits for its answer");
  }

  test("do-22. two taps on Delete, on a token's bar, a character's page or a scene's menu, delete nothing", async () => {
    await at(dm, TALL, 1);
    const outliner = await openSheet(dm, "Outliner");
    await tap(outliner.getByRole("treeitem", { name: /^Goblin/ }).first());
    const bar = dm.locator('[role="dialog"][data-bar-mode]').filter({ visible: true });
    await expandBar(bar);
    await asksTwice(dm, bar.getByRole("button", { name: "Delete", exact: true }), /^Tap again to delete/);
    assert.ok(state().tokens[run.goblin], "the goblin stays");

    const tempo = uuidv7();
    await ops.send({ t: "character.create", character: { id: tempo, name: "Tempo", size: "medium", ownerIds: [run.ana], actor: { ...actor(20), effects: [] } } });
    await at(ana, TALL, 1);
    const characters = await openSheet(ana, "Characters");
    const remove = characters.getByRole("button", { name: "Delete Tempo", exact: true });
    await tap(characters.getByRole("button", { name: /^Tempo/ }).first());
    await remove.waitFor();
    await asksTwice(ana, remove, /^Tap again to delete/);
    assert.ok(state().characters[tempo], "Tempo, who could not come back, stays");
    await tap(characters.getByRole("button", { name: "Tap again to delete", exact: true }));
    await waitFor("one more tap, a second later, to delete it", () => (state().characters[tempo] ? null : true));

    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 20, h: 20 } } });
    await at(dm, TALL, 1);
    const scenes = await openSheet(dm, "Scenes");
    await tap(scenes.getByRole("button", { name: "More for Vault", exact: true }));
    await asksTwice(dm, dm.getByRole("dialog", { name: "Vault", exact: true }).getByRole("button", { name: /^Delete/ }), /^Tap again to delete/);
    assert.ok(state().scenes[vault], "the scene stays");
    await ops.send({ t: "scene.delete", sceneId: vault });
  });

  test("do-23. two taps on Reveal all show the players nothing, and two on End the fight go on fighting", async () => {
    await ops.send({ t: "scene.update", sceneId: run.scene, patch: { fogEnabled: true } });
    await at(dm, TALL, 1);
    await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Fog/ }));
    await tap(dm.getByRole("toolbar", { name: "Fog options" }).getByRole("button", { name: "More options" }));
    const covered = JSON.stringify(state().fogTiles);
    await asksTwice(dm, dm.getByRole("dialog", { name: "More Fog options" }).getByRole("button", { name: "Reveal all", exact: true }), /Tap again: reveal all.* @ More Fog options/);
    assert.equal(JSON.stringify(state().fogTiles), covered, "the fog lies as it did");
    await ops.send({ t: "scene.update", sceneId: run.scene, patch: { fogEnabled: false } });

    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.thornToken, value: 20 }, { id: uuidv7(), tokenId: run.goblin, value: 5 }] });
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "Initiative");
    await asksTwice(dm, sheet.getByRole("button", { name: "End the fight", exact: true }), /^Tap again to end the fight/);
    assert.ok(state().encounter, "the fight goes on");
    await ops.send({ t: "encounter.end" });
  });

  test("do-24. two taps on Move players, onto a scene whose fog is off, ask and move nobody", async () => {
    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 20, h: 20 }, fogEnabled: false } });
    await at(dm, TALL, 1);
    const scenes = await openSheet(dm, "Scenes");
    await asksTwice(dm, scenes.getByRole("button", { name: "Move players to Vault", exact: true }), /^Move players to Vault/);
    await scenes.getByRole("button", { name: "Move anyway", exact: true }).waitFor();
    assert.equal(state().meta.playerSceneId, run.scene);
    await ops.send({ t: "scene.delete", sceneId: vault });
  });

  test("do-25. at a computer, Enter twice on Move players here in the search asks and moves nobody", async () => {
    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 20, h: 20 }, fogEnabled: false } });
    const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await dmContext.storageState() })).newPage();
    deskWatch.attach(desk);
    await openPage(desk, `${server.origin}/r/${run.roomId}`);
    await at(desk, { width: 1440, height: 900 }, 1);
    await openSideTab(desk, "Scenes");
    await desk.getByRole("button", { name: /^Vault/ }).first().click();
    await desk.getByRole("button", { name: "Move players to Vault", exact: true }).waitFor();
    await desk.keyboard.press("Control+k");
    const search = desk.locator("dialog[data-search-sheet]");
    await search.locator("[data-search-field]").fill("move players here");
    const row = search.locator('[data-search-row="item:movePlayers"]');
    await row.waitFor();
    for (let i = 0; i < 20 && (await row.getAttribute("aria-selected")) !== "true"; i++) await desk.keyboard.press("ArrowDown");
    await desk.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await enter(desk, first);
    await row.getByText("Move players anyway").waitFor();
    await enter(desk, first + TAPS_APART_S);
    await desk.waitForTimeout(800);
    assert.ok(await row.getByText("Move players anyway").isVisible(), "it still asks");
    assert.equal(state().meta.playerSceneId, run.scene);
    // An arrow puts the question away.
    await desk.keyboard.press("ArrowUp");
    await row.getByText("Move players anyway").waitFor({ state: "detached" });
    await activateTwice(row);
    assert.ok(await row.getByText("Move players anyway").isVisible(), "and asks a screen reader's double press");
    assert.equal(state().meta.playerSceneId, run.scene);
    await desk.context().close();
    await ops.send({ t: "scene.delete", sceneId: vault });
  });

  test("do-26. two presses on Move players ask and move nobody, though another scene's question stood there, nor do a screen reader's, and its two on a changed dialog's cross throw nothing away", async () => {
    const [vault, crypt] = [uuidv7(), uuidv7()];
    for (const [id, name] of [[vault, "Vault"], [crypt, "Crypt"]] as const) await ops.send({ t: "scene.create", scene: { id, name, bounds: { w: 20, h: 20 }, fogEnabled: false } });
    await at(dm, TALL, 1);
    const scenes = await openSheet(dm, "Scenes");
    const move = (name: string) => scenes.getByRole("button", { name: `Move players to ${name}`, exact: true });
    const anyway = (scene: string) => scenes.locator(`[data-search-page="scene:${scene}"]`).getByRole("button", { name: "Move anyway", exact: true });
    await tap(move("Crypt"));
    await anyway(crypt).waitFor();
    await asksTwice(dm, move("Vault"), /^Move players to Vault/);
    assert.ok(await anyway(vault).isVisible(), "it asks about Vault");
    assert.equal(state().meta.playerSceneId, run.scene, "and nobody moved");
    await activateTwice(move("Crypt"));
    assert.ok(await anyway(crypt).isVisible(), "it asks about Crypt");
    assert.equal(state().meta.playerSceneId, run.scene, "and nobody moved");
    for (const sceneId of [vault, crypt]) await ops.send({ t: "scene.delete", sceneId });

    await at(dm, TALL, 1);
    const dialog = await openSetTime();
    await dialog.getByLabel("Day", { exact: true }).fill("9");
    await activateTwice(dialog.getByRole("button", { name: /^Close/ }));
    assert.ok(await dialog.getByText("Throw away your changes?").isVisible(), "the change stays");
    await tap(dialog.getByRole("button", { name: /^Close/ }));
    await dialog.waitFor({ state: "detached" });
  });

  test("do-27. a page's and a block's trash can in the Journal ask under the finger, at 390 px at 100%, 130% and 200%, and a tap a moment later answers", async () => {
    for (const scale of [1, 1.3, 2]) {
      const page = uuidv7();
      const block = (n: number) => ({ id: page.replaceAll("-", "").slice(-11) + n, text: `Part ${n}` });
      await ops.send({ t: "journal.create", page: { id: page, title: "Lost letter", access: "dm", blocks: [block(1), block(2)] } });
      await at(dm, TALL, scale);
      const journal = await openSheet(dm, "Journal");
      await tap(journal.getByRole("button", { name: /^Lost letter/ }));
      const editor = dm.getByRole("dialog", { name: "Edit Lost letter", exact: true });
      await tap(journal.getByRole("button", { name: "Edit", exact: true }));
      await answersInPlace(dm, editor.getByRole("button", { name: "Delete block 1", exact: true }), /^Delete it\? @/, `do-27-block-${scale * 100}`);
      await editor.getByRole("region", { name: "Block 2" }).waitFor({ state: "detached" });
      await tap(editor.getByRole("button", { name: "Save", exact: true }));
      await editor.waitFor({ state: "detached" });
      await answersInPlace(dm, journal.getByRole("button", { name: "Delete page", exact: true }), /^Delete the page\? @/, `do-27-page-${scale * 100}`);
      await waitFor("the page to go", () => (state().journal[page] ? null : true));
    }
  });

  test("do-28. Cancel asks where it stood in a dialog and in a panel's form, and a second tap there a moment later leaves", async () => {
    const time = JSON.stringify(state().clock);
    const characters = Object.keys(state().characters).length;
    const tokens = Object.keys(state().tokens).length;
    for (const scale of [1, 1.3, 2]) {
      await at(dm, TALL, scale);
      const dialog = await openSetTime();
      await dialog.getByLabel("Day", { exact: true }).fill("9");
      await answersInPlace(dm, dialog.getByRole("button", { name: "Cancel", exact: true }), /^Discard changes\? @/, `do-28-time-${scale * 100}`);
      await dialog.waitFor({ state: "detached" });

      await at(dm, TALL, scale);
      const sheet = await openSheet(dm, "Characters");
      await tap(sheet.getByRole("button", { name: /^New character/ }).first());
      await sheet.getByLabel("Name", { exact: true }).fill("Nobody");
      await answersInPlace(dm, sheet.getByRole("button", { name: "Cancel", exact: true }), /^Discard changes\? @/, `do-28-character-${scale * 100}`);
      await sheet.getByLabel("Name", { exact: true }).waitFor({ state: "detached" });

      await at(ana, TALL, scale);
      const thorn = await openThorn();
      await tap(thorn.getByRole("button", { name: "Add a companion", exact: true }));
      await thorn.getByLabel("Name", { exact: true }).fill("Wolf");
      await answersInPlace(ana, thorn.getByRole("button", { name: "Cancel", exact: true }), /^Discard changes\? @/, `do-28-companion-${scale * 100}`);
      await thorn.getByRole("button", { name: "Add a companion", exact: true }).waitFor();
    }
    assert.equal(JSON.stringify(state().clock), time, "the time stands");
    assert.equal(Object.keys(state().characters).length, characters, "nobody was made");
    assert.equal(Object.keys(state().tokens).length, tokens, "nor placed");
  });

  test("do-99. nothing was logged to the console", () => {
    assert.deepEqual([anaWatch.errors, anaWatch.warnings], [[], []]);
    assert.deepEqual([watch.errors, watch.warnings], [[], []]);
    assert.deepEqual([deskWatch.errors, deskWatch.warnings], [[], []]);
  });
});
