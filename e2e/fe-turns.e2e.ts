import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, OpSocket, openPage, openSideTab, Shots, sideTabName, SocketWatch, startServer, tapCell, waitFor, type Server, TURN_BOX, trackerFold } from "./harness.ts";
import { previewAs, openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";

/**
 * The tracker's End the fight and New fight, and a player's notice that
 * their turn is over (fresh-eyes FE-28, FE-36 and FE-46), on the real
 * server serving the production build. Dana the DM at a 1280 px desk, Pat
 * on a phone playing Morgan. The scene is under fog but for its left half,
 * where Morgan, Thalia and a goblin stand. Zorvath stands in the fog.
 * - fe-turns-1: with no fight, New fight names the selected creature as selected, says who Visible to players leaves out, and starts with that one.
 * - fe-turns-2: End the fight stands under the order at its right side, the order's last control, for Dana alone.
 * - fe-turns-3: it stays under the form that types several values, and the search reaches it there.
 * - fe-turns-4: the tag "Turn not shown" is whole in the side panel at 1280 px and on a phone at 390 px.
 * - fe-turns-5: Pat is told once that Morgan's turn is over, after Dana's Next and after their own End turn, and the notice leaves when Previous gives the turn back.
 * - fe-turns-6: a turn that passes to a creature in the fog gives Pat the same notice, with no word of who acts.
 * - fe-turns-7: in "View as a player" Dana's Next raises no notice, while Pat's own page has it.
 * - fe-turns-7b: a held Enter sends one Next, only arms End the fight, and steps a creature's Elevation on.
 * - fe-turns-8: a pointer is told to click again and the keyboard to press again, a second Enter ends the fight, and focus goes on in the tracker there and as the next one starts.
 * - fe-turns-8b: Dana ends the fight by mouse: Pat, who typed an Initiative and went back to the map, keeps moving Morgan by the arrows, and a Space of Dana's starts no fight.
 * - fe-turns-8c: another device ends the fight as Dana types Thalia's Initiative, before the first digit or after it, or between two boxes of Type several values: the rest of the number, its Enter and a Space start no fight, change no HP and delete nothing.
 * - fe-turns-9: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus eighty-five, one file
 * after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 85;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-turns-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const BOUNDS = { w: 24, h: 16 };

const OVER = "Morgan's turn is over.";
const TAG = "Turn not shown";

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
  roomName: `E2E fe turns ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  patId: "",
  morgan: uuidv7(),
  tokens: { morgan: uuidv7(), thalia: uuidv7(), goblin: uuidv7(), zorvath: uuidv7() },
  rows: { morgan: uuidv7(), thalia: uuidv7(), goblin: uuidv7(), zorvath: uuidv7() },
};
type Who = keyof typeof run.rows;

function actor(max: number) {
  return { hp: { cur: max, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

const tracker = () => dm.getByRole("tabpanel", { name: sideTabName("Initiative") });
const endButton = (words = "End the fight") => tracker().getByRole("button", { name: words, exact: true });
/** End the fight once it asks. */
const ENDS = "End the fight?";
const toasts = (page: Page | Locator, words: string) => page.locator("[data-toast]").filter({ hasText: words });

async function acts(who: Who): Promise<void> {
  await waitFor(`${who}'s turn`, () => (dmSocket.state?.encounter?.activeEntryId === run.rows[who] ? true : null));
}

async function turn(to: Who, op: "encounter.next" | "encounter.prev" = "encounter.next"): Promise<void> {
  await ops.send({ t: op });
  await acts(to);
}

/** Pat's notice gone, by a tap on it as a player would, so the next one is a new one. */
async function clearNotice(): Promise<void> {
  const notice = toasts(pat, OVER).first();
  if ((await notice.count()) === 0) return;
  await notice.tap().catch(() => undefined);
  await notice.waitFor({ state: "detached", timeout: 15_000 });
}

/** What has focus on Dana's page: a control's words. */
function focused(): Promise<string> {
  return dm.evaluate<string>("(document.activeElement?.innerText ?? '').trim()");
}

/** Each "Turn not shown" on the page, with whether its words are cut. */
async function tags(): Promise<{ cut: boolean; width: number; need: number }[]> {
  return dm.getByText(TAG, { exact: true }).filter({ visible: true }).evaluateAll((all) =>
    (all as unknown as { scrollWidth: number; clientWidth: number }[]).map((el) => ({ cut: el.scrollWidth > el.clientWidth, width: el.clientWidth, need: el.scrollWidth })),
  );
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
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: BOUNDS, fogEnabled: true } });
  await ops.send({ t: "fog.live", sceneId: run.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 12, h: 16 } }] });
  await ops.send({ t: "room.update", settings: { playersSeeOrder: "all", revealHiddenOnTurn: false } } as never);
  await ops.send({ t: "character.create", character: { id: run.morgan, name: "Morgan", size: "medium", ownerIds: [run.patId], actor: actor(24) } } as never);
  const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } }) as never;
  await ops.send(token(run.tokens.morgan, { kind: "pc", name: "Morgan", x: 2, y: 2, disposition: "ally", actor: { ref: run.morgan } }));
  await ops.send(token(run.tokens.thalia, { kind: "npc", name: "Thalia", x: 8, y: 9, disposition: "ally", actor: { inline: actor(18) } }));
  await ops.send(token(run.tokens.goblin, { kind: "monster", name: "Goblin", x: 6, y: 4, disposition: "hostile", actor: { inline: actor(10) } }));
  await ops.send(token(run.tokens.zorvath, { kind: "monster", name: "Zorvath", x: 20, y: 10, disposition: "hostile", actor: { inline: actor(30) } }));

  await pat.goto(`${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("Morgan on Pat's phone", () => patSocket.state?.tokens[run.tokens.morgan]);
  await pat.locator(".konvajs-content").first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

/** Morgan, the goblin, Zorvath and Thalia, on Morgan's turn. */
async function fight(): Promise<void> {
  await ops.endFight();
  await waitFor("no fight", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
  for (const who of Object.keys(run.rows) as Who[]) run.rows[who] = uuidv7();
  const value: Record<Who, number> = { morgan: 20, goblin: 15, zorvath: 10, thalia: 5 };
  await ops.send({ t: "encounter.start", entries: (Object.keys(value) as Who[]).map((who) => ({ id: run.rows[who], tokenId: run.tokens[who], value: value[who] })) } as never);
  await turn("morgan");
  await waitFor("Morgan's turn on Pat's phone", () => (patSocket.state?.encounter?.activeEntryId === run.rows.morgan ? true : null));
}

describe("fe-turns: End the fight, New fight and a turn that is over", { concurrency: false }, () => {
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

  test("fe-turns-1. New fight names the selected creature as selected, says who Visible to players leaves out, and starts with that one", async () => {
    await join();
    await openSideTab(dm, "Initiative");
    await tracker().getByText(/^Selected token needs one picked on the map\. Visible to players leaves out hidden creatures and any the players cannot see now\.$/).waitFor();
    await tracker().getByRole("button", { name: "Visible to players (3)", exact: true }).waitFor();
    await tapCell(dm, BOUNDS, { x: 8, y: 9 });
    const selected = tracker().getByRole("button", { name: "Selected: Thalia", exact: true });
    await selected.waitFor();
    await shots.take(dm, "fe-turns-1-new-fight");
    await selected.click();
    await waitFor("a fight with Thalia alone", () => (dmSocket.state?.encounter?.entries.map((e) => e.tokenId).join() === run.tokens.thalia ? true : null));
    assert.equal(await tracker().getByText(/Visible to players leaves out/).count(), 0, "the line stays with a fight on");
  });

  test("fe-turns-2. End the fight stands under the order at its right side, the order's last control, for Dana alone", async () => {
    await fight();
    await openSideTab(dm, "Initiative");
    const rows = tracker().locator("li[data-entry-row]");
    await waitFor("four rows", async () => ((await rows.count()) === 4 ? true : null));
    const last = (await rows.last().boundingBox())!;
    const end = (await endButton().boundingBox())!;
    const next = (await tracker().getByRole("button", { name: /^Add creatures/ }).boundingBox())!;
    assert.ok(end.y >= last.y + last.height, `End the fight is ${end.y - last.y - last.height} px under the last row`);
    assert.ok(end.y + end.height <= next.y, "End the fight runs into the next part");
    assert.ok(Math.abs(end.x + end.width - last.x - last.width) <= 1, `End the fight ends ${last.x + last.width - end.x - end.width} px from the rows' side`);
    assert.ok(end.height >= 44, `End the fight is ${end.height} px tall`);
    assert.equal(await tracker().getByRole("heading", { name: "End", exact: true }).count(), 0);
    await shots.take(dm, "fe-turns-2-end-under-the-order");

    await rows.last().getByRole("button", { name: "Thalia options", exact: true }).focus();
    await dm.keyboard.press("Tab");
    assert.equal(await dm.evaluate<string>("document.activeElement.getAttribute('role')"), "switch", "Multi-select, for the order's rows");
    await dm.keyboard.press("Tab");
    assert.equal(await focused(), "End the fight");
    await dm.keyboard.press("Tab");
    assert.match(await focused(), /^Add creatures/);

    await pat.getByRole("button", { name: /^Initiative, round/ }).first().tap();
    await pat.locator(TURN_BOX).first().waitFor();
    assert.equal(await pat.getByRole("button", { name: /the fight/ }).count(), 0, "Pat's tracker can end the fight");
    await pat.locator("dialog[data-rvtt-sheet][open]").getByRole("button", { name: /^Close / }).first().tap();
  });

  test("fe-turns-3. End the fight stays under the form that types several values, and the search reaches it there", async () => {
    await (await trackerFold(tracker(), "Initiative values")).getByRole("button", { name: "Type several values", exact: true }).click();
    const form = tracker().locator("form").filter({ hasText: "Type each roll as rolled" });
    await form.waitFor();
    const formBox = (await form.boundingBox())!;
    const end = (await endButton().boundingBox())!;
    assert.ok(end.y >= formBox.y + formBox.height, "End the fight stands over the form");
    await shots.take(dm, "fe-turns-3-end-under-the-form");
    // The form's first field has focus, where a Mac keeps Ctrl+K for the field and opens the search by Cmd+K.
    await dm.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
    const sheet = dm.locator("[data-search-sheet]");
    await sheet.locator("[data-search-field]").fill("end the fight");
    await sheet.getByText("End the fight", { exact: true }).first().waitFor();
    await dm.keyboard.press("Enter");
    await sheet.waitFor({ state: "detached" });
    // The search's Enter is the first press on it, so it asks.
    await waitFor("focus on End the fight, asking", async () => ((await focused()) === ENDS ? true : null));
    assert.ok(await form.isVisible(), "the search closed the form");
    assert.ok(dmSocket.state?.encounter, "the search ended the fight");
    // All of this may take a script less than the half second in which the form takes no press after the one that opened it.
    await pressSettled();
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await form.waitFor({ state: "detached" });
  });

  test("fe-turns-4. the tag Turn not shown is whole in the side panel at 1280 px and on a phone at 390 px", async () => {
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "party" } } as never);
    try {
      await waitFor("three tags at 1280 px", async () => ((await tags()).length === 3 ? true : null));
      const desk = await tags();
      console.log(`fe-turns-4 at 1280 px: ${JSON.stringify(desk)}`);
      assert.ok(desk.every((t) => !t.cut), `cut at 1280 px: ${JSON.stringify(desk)}`);
      await shots.take(dm, "fe-turns-4-tag-1280");

      await dm.setViewportSize(PHONE);
      await dm.reload();
      await dm.getByRole("status", { name: "Connected" }).first().waitFor();
      await dm.getByRole("button", { name: /^Initiative, round/ }).first().click();
      await dm.locator(TURN_BOX).first().waitFor();
      await waitFor("three tags at 390 px", async () => ((await tags()).length === 3 ? true : null));
      const phone = await tags();
      console.log(`fe-turns-4 at 390 px: ${JSON.stringify(phone)}`);
      assert.ok(phone.every((t) => !t.cut), `cut at 390 px: ${JSON.stringify(phone)}`);
      await shots.take(dm, "fe-turns-4-tag-390");
    } finally {
      await ops.send({ t: "room.update", settings: { playersSeeOrder: "all" } } as never);
      await dm.setViewportSize(DESK);
      // The new size closes the phone's sheet, whose step back can abort a reload.
      await openPage(dm, dm.url());
      await dm.getByRole("status", { name: "Connected" }).first().waitFor();
      await openSideTab(dm, "Initiative");
    }
  });

  test("fe-turns-5. Pat is told once that Morgan's turn is over, after Dana's Next and after End turn, and the notice leaves when Previous gives the turn back", async () => {
    const header = tracker().locator("[data-round-header]");
    await header.getByRole("button", { name: "Next turn", exact: true }).click();
    await toasts(pat, OVER).first().waitFor();
    assert.equal(await toasts(pat, OVER).count(), 1);
    await shots.take(pat, "fe-turns-5-turn-over");
    await acts("goblin");
    await header.getByRole("button", { name: "Previous turn", exact: true }).click();
    await acts("morgan");
    await toasts(pat, OVER).first().waitFor({ state: "detached", timeout: 3_000 });

    const end = pat.locator("header").getByRole("button", { name: "End turn", exact: true });
    await end.waitFor();
    const describedBy = await end.getAttribute("aria-describedby");
    assert.ok(describedBy, "End turn has no description");
    assert.equal(await pat.locator(`[id="${describedBy}"]`).textContent(), "The DM can also move the turn on.");
    await end.tap();
    await acts("goblin");
    await toasts(pat, OVER).first().waitFor();
    assert.equal(await toasts(pat, OVER).count(), 1);
    assert.equal(await toasts(dm, "turn is over").count(), 0, "Dana was told too");
    await clearNotice();
  });

  test("fe-turns-6. a turn that passes to a creature in the fog gives the same notice, with no word of who acts", async () => {
    await fight();
    await clearNotice();
    await ops.send({ t: "encounter.remove", entryIds: [run.rows.goblin] });
    await turn("zorvath");
    await toasts(pat, OVER).first().waitFor();
    assert.doesNotMatch((await pat.locator("[data-toast]").allTextContents()).join(" "), /Zorvath|Goblin/);
    assert.equal(patSocket.state?.encounter?.activeEntryId, null, "Pat's copy says who acts");
    assert.equal(patSocket.everSaw("Zorvath"), false, "Zorvath reached Pat's phone");
    await clearNotice();
  });

  test("fe-turns-7. in View as a player Dana's Next raises no notice, while Pat's own page has it", async () => {
    await fight();
    await clearNotice();
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.locator(".konvajs-content").first().waitFor();
    await openSideTab(preview, "Initiative");
    const acting = (name: string) => preview.locator('li[data-entry-row][aria-current="step"]').filter({ hasText: name });
    await acting("Morgan").waitFor();
    await turn("goblin");
    await toasts(pat, OVER).first().waitFor();
    await acting("Goblin").waitFor();
    await dm.waitForTimeout(500);
    assert.equal(await toasts(dm, "turn is over").count(), 0, "the preview told Dana of Pat's turn");
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
  });

  test("fe-turns-7b. a held Enter sends one Next, only arms End the fight, and steps a creature's Elevation on", async () => {
    /** Enter held through `repeats` of the key, about as long as a slow press. */
    const hold = async (repeats: number) => {
      for (let i = 0; i <= repeats; i++) {
        await dm.keyboard.down("Enter");
        await dm.waitForTimeout(40);
      }
      await dm.keyboard.up("Enter");
    };
    await openSideTab(dm, "Initiative");
    const before = dmSocket.state!.encounter!;
    assert.equal(before.activeEntryId, run.rows.goblin);
    await tracker().getByRole("button", { name: "Next turn", exact: true }).focus();
    await hold(20);
    await acts("zorvath");
    // Long enough for a second Next to have come back too.
    await dm.waitForTimeout(500);
    assert.equal(dmSocket.state!.encounter!.activeEntryId, run.rows.zorvath, "a held Enter went past one turn");
    assert.equal(dmSocket.state!.encounter!.round, before.round);

    await endButton().focus();
    await hold(20);
    await endButton(ENDS).waitFor();
    await shots.take(dm, "fe-turns-7b-held-enter-arms");
    assert.ok(dmSocket.state?.encounter, "a held Enter ended the fight");
    // A question put by a key stands while the button keeps the focus (client/components/kinds/asking.ts).
    await dm.keyboard.press("Escape");
    await endButton().waitFor();

    await tapCell(dm, BOUNDS, { x: 8, y: 9 });
    await openSideTab(dm, "Token");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Token") });
    await openGroup(panel, "Position");
    const up = panel.getByRole("button", { name: "Elevation plus 5", exact: true });
    await up.focus();
    await hold(5);
    await waitFor("Thalia 30 ft up", () => (dmSocket.state?.tokens[run.tokens.thalia]?.elevation === 30 ? true : null));
    await ops.send({ t: "token.update", tokenId: run.tokens.thalia, patch: { elevation: 0 } } as never);
  });

  test("fe-turns-8. End the fight asks after one click or one Enter, stands down by itself, ends the fight at a second Enter, and focus goes on in the tracker there and as the next one starts", async () => {
    await openSideTab(dm, "Initiative");
    await endButton().click();
    await endButton(ENDS).waitFor();
    // Put by a click, it stands down by itself after ten seconds.
    await endButton().waitFor({ timeout: 15_000 });
    await endButton().focus();
    await dm.keyboard.press("Enter");
    await endButton(ENDS).waitFor();
    assert.ok(dmSocket.state?.encounter, "one Enter ended the fight");
    await pressSettled();
    await dm.keyboard.press("Enter");
    await waitFor("the fight over", () => (dmSocket.state && !dmSocket.state.encounter ? true : null));
    await waitFor("focus on the first way to start a fight", async () => (/^Everyone here \(\d+\)$/.test(await focused()) ? true : null));
    await shots.take(dm, "fe-turns-8-focus-after-the-end");
    await dm.keyboard.press("Enter");
    await waitFor("a fight", () => dmSocket.state?.encounter);
    await waitFor("focus on Start", async () => ((await focused()) === "Start" ? true : null));
    // Another device's end takes the button from under the focus too, and hands on to nothing an Enter would press.
    await ops.send({ t: "encounter.end" });
    await waitFor("focus on the Initiative tab", async () => (sideTabName("Initiative").test(await focused()) ? true : null));
  });

  test("fe-turns-8b. Dana ends the fight by mouse: Pat, who typed an Initiative and went back to the map, keeps moving Morgan by the arrows, and a Space of Dana's starts no fight", async () => {
    await fight();
    const context = await browser.newContext({ viewport: DESK, storageState: await patContext.storageState() });
    try {
      const desk = await context.newPage();
      await desk.goto(`${server.origin}/r/${run.roomId}`);
      await desk.getByRole("status", { name: "Connected" }).first().waitFor();
      await desk.locator(".konvajs-content").first().waitFor();
      await openSideTab(desk, "Initiative");
      const panel = desk.getByRole("tabpanel", { name: sideTabName("Initiative") });
      await panel.getByRole("button", { name: /^Morgan Initiative 20/ }).click();
      await panel.getByRole("textbox", { name: "Morgan Initiative", exact: true }).fill("21");
      await desk.keyboard.press("Enter");
      await waitFor("Morgan's 21", () => (dmSocket.state?.encounter?.entries.find((e) => e.id === run.rows.morgan)?.value === 21 ? true : null));
      const x = () => dmSocket.state!.tokens[run.tokens.morgan]!.x;
      const from = x();
      await tapCell(desk, BOUNDS, { x: from, y: 2 });
      await desk.keyboard.press("ArrowRight");
      await waitFor("Morgan a square to the right", () => (x() === from + 1 ? true : null));

      await openSideTab(dm, "Initiative");
      await endButton().click();
      await endButton(ENDS).waitFor();
      await pressSettled();
      await endButton(ENDS).click();
      await panel.getByText("No fight is running.", { exact: true }).waitFor();
      await tracker().getByText("No fight is running.", { exact: true }).waitFor();
      await shots.take(desk, "fe-turns-8b-pat-on-the-map");
      const onPage = (page: Page) => page.evaluate<boolean>("document.activeElement === document.body");
      assert.equal(await onPage(desk), true, "Pat's focus left the map");
      await desk.keyboard.press("ArrowRight");
      await waitFor("Morgan two squares to the right", () => (x() === from + 2 ? true : null));

      assert.equal(await onPage(dm), true, "Dana's focus went to a button with no ring");
      await dm.keyboard.press("Space");
      await dm.waitForTimeout(500);
      assert.equal(dmSocket.state?.encounter ?? null, null, "Space started a fight");
    } finally {
      await context.close();
    }
  });

  test("fe-turns-8c. another device ends the fight as Dana types Thalia's Initiative, before the first digit or after it, or between two boxes of Type several values: the rest of the number, its Enter and a Space start no fight, change no HP and delete nothing", async () => {
    const hp = () => (dmSocket.state?.tokens[run.tokens.thalia]?.actor as { inline: { hp: { cur: number } } } | undefined)?.inline.hp.cur;
    const label = () => dm.evaluate<string | null>("document.activeElement?.getAttribute('aria-label') ?? null");
    await openSideTab(dm, "Initiative");
    // Selected, so a digit outside a field starts Thalia's HP change, and a way to start a fight is one Enter away.
    await tapCell(dm, BOUNDS, { x: 8, y: 9 });
    const start = tracker().getByRole("button", { name: "Selected: Thalia", exact: true });
    await start.waitFor();
    const press = async (button: Locator, by: "keys" | "mouse") => {
      if (by === "mouse") return button.click();
      await button.focus();
      await dm.keyboard.press("Enter");
    };
    const cases = [
      { by: "keys", typed: "1" },
      { by: "mouse", typed: "1" },
      { by: "keys", typed: null },
      { by: "mouse", typed: null },
      { by: "mouse", typed: "between boxes" },
    ] as const;
    for (const { by, typed } of cases) {
      const what = `${by}, ${typed ?? "nothing"} typed`;
      await fight();
      await pressSettled();
      if (typed === "between boxes") {
        await press((await trackerFold(tracker(), "Initiative values")).getByRole("button", { name: "Type several values", exact: true }), by);
        await waitFor("the first box", async () => ((await label()) === "Morgan Initiative" ? true : null));
        for (const key of ["2", "1", "Enter"]) await dm.keyboard.press(key);
        assert.equal(await label(), "Goblin Initiative", "Enter goes to the next box");
      } else {
        await press(tracker().getByRole("button", { name: /^Thalia Initiative 5/ }), by);
        const field = tracker().getByRole("textbox", { name: "Thalia Initiative", exact: true });
        await field.waitFor();
        assert.equal(await label(), "Thalia Initiative");
        if (typed !== null) {
          await field.selectText();
          await dm.keyboard.press(typed);
          assert.equal(await field.inputValue(), typed);
        }
      }
      await ops.send({ t: "encounter.end" });
      await start.waitFor();
      if (by === "keys") await waitFor("focus on the Initiative tab", async () => (sideTabName("Initiative").test(await focused()) ? true : null));
      else assert.equal(await dm.evaluate<boolean>("document.activeElement === document.body"), true, `${what}: focus went to a control with no ring`);

      for (const key of ["Backspace", "1", "8"]) await dm.keyboard.press(key);
      assert.notEqual(await label(), "HP change", `${what}: the rest of the number started an HP change`);
      if (by === "keys" && typed !== null) await shots.take(dm, "fe-turns-8c-another-device-ended-it");
      // The number is over at its Enter, or as Dana leaves the window, so the next digit is the HP's again.
      if (by === "mouse" && typed !== null) await dm.evaluate("window.dispatchEvent(new Event('blur'))");
      else {
        await dm.keyboard.press("Enter");
        await dm.keyboard.press("Space");
      }
      await dm.waitForTimeout(500);
      assert.equal(dmSocket.state?.encounter ?? null, null, `${what}: a fight started`);
      assert.equal(hp(), 18, `${what}: Thalia's HP`);

      await dm.keyboard.press("3");
      await waitFor(`${what}: an HP change of 3`, async () => ((await label()) === "HP change" ? true : null));
      await dm.keyboard.press("Escape");
    }
  });

  test("fe-turns-9. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
