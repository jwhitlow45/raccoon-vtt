import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { ConsoleWatch, openPage, OpSocket, Shots, sleep, SocketWatch, startServer, trackerFold, TURN_BOX, waitFor, wholeInReach, type Server } from "./harness.ts";

/**
 * Initiative on the DM's phone: the foot with the round, Previous and Next,
 * the folds under the order, and what a real double tap does where a tap
 * swaps the controls under the finger. It runs on the real server serving
 * the production build, on a 390 x 844 touch screen.
 * - turnfoot-1: Next and Previous keep one place through a whole round, whoever acts, in the foot at 100% and over the order at 130%, where the sheet is too short for a foot.
 * - turnfoot-2: a sheet that grows and shrinks past the foot's least height never shows two Next buttons nor none, nor a foot with less than 200 px of the order over it, in any frame.
 * - turnfoot-3: a double tap on a way to start, on End the fight and on Remove from the fight does the first tap's work alone.
 * - turnfoot-4: the folds say their state in their line, and a reload finds each as this device left it.
 * - turnfoot-5: at 320 px and 130% nothing in the panel runs out at the side, and Next takes a tap.
 * - turnfoot-6: the page logged no error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and five, one
 * file after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 105;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-turnfoot-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { width: 390, height: 844 };
/** Between the taps of a double tap. */
const DOUBLE_MS = 90;

/** In the order they act. The second name is longer than a phone's line, and the third has hardly one. */
const CREATURES = ["Thalia", "Bartholomew the Exceedingly Verbose, Keeper of the Ninth Gate", "Ox", "Goblin"];

let server: Server;
let browser: Browser;
let context: BrowserContext;
let dm: Page;
let cdp: CDPSession;
let ops: OpSocket;
const socket = new SocketWatch("dm");
const watch = new ConsoleWatch("dm");
const run = { roomId: "", roomName: `E2E turnfoot ${new Date().toISOString().slice(0, 19)}`, sceneId: "", tokens: CREATURES.map(() => uuidv7()), rows: CREATURES.map(() => uuidv7()) };

const sheet = () => dm.locator('dialog[data-rvtt-sheet][aria-label="Initiative"]');
const foot = () => sheet().locator("[data-turn-foot]");
const button = (name: string | RegExp, within: Locator = sheet()) => within.getByRole("button", { name, exact: true });
const acts = (i: number) => waitFor(`${CREATURES[i]}'s turn`, () => (socket.state?.encounter?.activeEntryId === run.rows[i] ? true : null));

function actor(max: number) {
  return { hp: { cur: max, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

async function noFight(): Promise<void> {
  if (socket.state?.encounter) await ops.send({ t: "encounter.end" });
  await waitFor("no fight", () => (socket.state && !socket.state.encounter ? true : null));
}

/** Everyone in the fight with a value, on the first creature's turn. */
async function fight(): Promise<void> {
  await noFight();
  run.rows = CREATURES.map(() => uuidv7());
  await ops.send({ t: "encounter.start", entries: run.rows.map((id, i) => ({ id, tokenId: run.tokens[i], value: 20 - i })) } as never);
  await ops.send({ t: "encounter.next" });
  await acts(0);
}

/** The room afresh at a size, with the panel open in its sheet. */
async function openAt(view: { width: number; height: number; scale: number }): Promise<void> {
  await dm.setViewportSize({ width: view.width, height: view.height });
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator('button[title="Panels"]').first().tap();
  await dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Initiative/ }).first().tap();
  await sheet().waitFor();
  await settled(sheet());
}

/** Waits until a box holds still, as a sheet does once it has slid in. */
async function settled(box: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let last = "";
  return waitFor("a box that holds still", async () => {
    const now = await box.boundingBox();
    const same = now !== null && JSON.stringify(now) === last;
    last = JSON.stringify(now);
    if (!same) await sleep(120);
    return same ? now : null;
  });
}

/** Two quick taps on one spot of the screen, as a finger makes them, whatever stands there by the second. */
async function doubleTap(on: Locator): Promise<void> {
  await on.scrollIntoViewIfNeeded();
  const box = await settled(on);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  for (const wait of [DOUBLE_MS, 0]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(wait);
  }
}

describe("turnfoot: Initiative on the DM's phone", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    dm = await context.newPage();
    watch.attach(dm);
    await socket.attach(context, dm);
    cdp = await context.newCDPSession(dm);

    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, "the DM link has a room code");
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => socket.state);
    run.sceneId = socket.state!.meta.playerSceneId!;
    const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    for (const [i, name] of CREATURES.entries()) {
      await ops.send({ t: "token.create", token: { id: run.tokens[i], sceneId: run.sceneId, size: "medium", visibility: "all", kind: "npc", name, x: 2 + 2 * i, y: 3, disposition: "ally", actor: { inline: actor(20) } } } as never);
    }
  });

  after(async () => {
    ops?.close();
    if (run.roomId && context) {
      try {
        const res = await context.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("turnfoot-1. Next and Previous keep one place through a whole round, whoever acts, in the foot at 100% and over the order at 130%", async () => {
    for (const scale of [1, 1.3]) {
      await fight();
      await openAt({ ...PHONE, scale });
      const label = `at ${scale * 100}%`;
      const box = sheet().locator(TURN_BOX).first();
      await box.waitFor();
      assert.equal(await foot().count(), scale === 1 ? 1 : 0, `${label}: the foot`);
      const next = button("Next turn", box);
      const previous = button("Previous turn", box);
      const at = { next: await settled(next), previous: await settled(previous) };
      for (const i of [1, 2, 3, 0]) {
        // A press this soon after the last one that moved the turn does nothing (client/features/encounter/turnPress.ts).
        await pressSettled();
        await next.tap();
        await acts(i);
        await box.getByText(CREATURES[i]!, { exact: false }).first().waitFor();
        assert.deepEqual({ next: await next.boundingBox(), previous: await previous.boundingBox() }, at, `${label}: the buttons moved as ${CREATURES[i]} began to act`);
        assert.ok(await wholeInReach(next), `${label}: Next does not take a tap on ${CREATURES[i]}'s turn`);
        if (i === 1) await shots.take(dm, `turnfoot-1-long-name-${scale * 100}`);
      }
    }
  });

  test("turnfoot-2. a sheet that grows and shrinks past the foot's least height never shows two Next buttons nor none, nor a foot with less than 200 px of the order over it, in any frame", async () => {
    await fight();
    await openAt({ ...PHONE, scale: 1 });
    await foot().waitFor();
    // Counted after each frame's layout and before its paint, which is what the eye gets.
    await dm.evaluate(() => {
      type Box = { clientHeight: number; closest(s: string): Box | null; getBoundingClientRect(): { height: number } };
      const g = globalThis as unknown as { seen: string[]; document: { querySelectorAll(s: string): ArrayLike<Box> }; requestAnimationFrame(f: () => void): void; MessageChannel: new () => { port1: { onmessage: () => void }; port2: { postMessage(m: unknown): void } } };
      g.seen = [];
      const channel = new g.MessageChannel();
      channel.port1.onmessage = () => {
        const feet = g.document.querySelectorAll("dialog [data-turn-foot]");
        const tight = feet[0] !== undefined && feet[0].closest("[data-pane-body]")!.clientHeight - feet[0].getBoundingClientRect().height < 200;
        const seen = `${feet.length} foot${tight ? " with too little over it" : ""}, ${g.document.querySelectorAll("dialog [data-round-header]").length} header`;
        if (g.seen.at(-1) !== seen) g.seen.push(seen);
      };
      const frame = () => {
        channel.port2.postMessage(0);
        g.requestAnimationFrame(frame);
      };
      g.requestAnimationFrame(frame);
    });
    for (const height of [420, 844, 400, 844]) {
      await dm.setViewportSize({ width: PHONE.width, height });
      await sheet().locator(height === 844 ? "[data-turn-foot]" : "[data-round-header]").waitFor();
      await settled(sheet());
    }
    const seen = await dm.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
    assert.ok(seen.includes("0 foot, 1 header") && seen.includes("1 foot, 0 header"), `both forms showed: ${seen.join(" | ")}`);
    assert.deepEqual([...new Set(seen)].sort(), ["0 foot, 1 header", "1 foot, 0 header"], "a frame showed the round twice, not at all, or in a foot that does not fit");
  });

  test("turnfoot-3. a double tap on a way to start, on End the fight and on Remove from the fight does the first tap's work alone", async () => {
    await noFight();
    await openAt({ ...PHONE, scale: 1 });
    await doubleTap(button(/^Everyone here/));
    await waitFor("a fight", () => (socket.state?.encounter?.entries.length === CREATURES.length ? true : null));
    await foot().waitFor();
    await sleep(800);
    assert.equal(socket.state!.encounter?.activeEntryId ?? null, null, "the second tap started the first turn");
    assert.equal(socket.state!.encounter?.entries.length, CREATURES.length, "the second tap changed who fights");

    await fight();
    // What the new fight brought under a finger takes no press for a moment (client/components/rowsInPlace.ts).
    await pressSettled();
    await doubleTap(button("End the fight"));
    await button("End the fight?").waitFor();
    await pressSettled();
    assert.ok(socket.state!.encounter, "a double tap ended the fight");
    await shots.take(dm, "turnfoot-3-end-asks");

    await openAt({ ...PHONE, scale: 1 });
    await button("Ox options").tap();
    await doubleTap(button("Remove from the fight"));
    await button("Remove from the fight?").waitFor();
    await pressSettled();
    assert.equal(socket.state!.encounter!.entries.length, CREATURES.length, "a double tap removed Ox");
    await button("Remove from the fight?").tap();
    await waitFor("a fight without Ox", () => (socket.state?.encounter?.entries.some((e) => e.id === run.rows[2]) === false ? true : null));

    await button("End the fight").tap();
    await button("End the fight?").waitFor();
    await pressSettled();
    await button("End the fight?").tap();
    await waitFor("the fight over", () => (socket.state?.encounter ? null : true));
  });

  test("turnfoot-4. the folds say their state in their line, and a reload finds each as this device left it", async () => {
    await fight();
    await openAt({ ...PHONE, scale: 1 });
    const line = (title: string) => sheet().getByRole("button", { name: new RegExp(`^${title}`) });
    const says = async (title: string, value: string) => waitFor(`${title}: ${value}`, async () => (((await line(title).innerText()) ?? "").includes(value) ? true : null));
    await says("Initiative values", "All set");
    await says("HP changes", "None yet");
    await trackerFold(sheet(), "HP changes");
    await trackerFold(sheet(), "Fight settings", false);
    await openAt({ ...PHONE, scale: 1 });
    assert.equal(await line("HP changes").getAttribute("aria-expanded"), "true", "HP changes is shut after a reload");
    assert.equal(await line("Fight settings").getAttribute("aria-expanded"), "false", "Fight settings is open after a reload");
    await trackerFold(sheet(), "HP changes", false);
    await trackerFold(sheet(), "Fight settings");
    await openAt({ ...PHONE, scale: 1 });
    assert.equal(await line("HP changes").getAttribute("aria-expanded"), "false", "HP changes is open after a reload");
    assert.equal(await line("Fight settings").getAttribute("aria-expanded"), "true", "Fight settings is shut after a reload");
  });

  test("turnfoot-5. at 320 px and 130% nothing in the panel runs out at the side, and Next takes a tap", async () => {
    await fight();
    await openAt({ width: 320, height: 568, scale: 1.3 });
    for (const title of ["Add creatures", "Initiative values", "HP changes", "Fight settings"] as const) await trackerFold(sheet(), title);
    const out = await sheet().evaluate((el) => {
      type El = { getBoundingClientRect(): { left: number; right: number; width: number }; innerText: string; tagName: string; closest(s: string): unknown };
      const all = (el as unknown as { querySelectorAll(s: string): Iterable<El> }).querySelectorAll("button, input, select, label, p, h2, h3, [data-turn-foot], [data-round-header]");
      return [...all].map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 1 && (r.left < -0.5 || r.right > 320.5)).map(({ e, r }) => `${e.tagName} ${e.innerText?.slice(0, 30)} ${r.left.toFixed(1)} to ${r.right.toFixed(1)}`);
    });
    assert.deepEqual(out, [], "a control runs out of the sheet at its side");
    const next = button("Next turn");
    await next.scrollIntoViewIfNeeded();
    assert.ok(await wholeInReach(next), "Next does not take a tap");
    await next.tap();
    await acts(1);
    await shots.take(dm, "turnfoot-5-320-130");
  });

  test("turnfoot-6. the page logged no error", () => {
    assert.deepEqual(watch.errors, []);
  });
});
