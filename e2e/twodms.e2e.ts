import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, openPage, OpSocket, Shots, sleep, SocketWatch, startServer, trackerFold, waitFor, wholeInReach, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { HeldOps } from "./helpers/heldOps.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { cookieOf, createRoom, creature, deleteRoom, joinRoom } from "./helpers/room.ts";
import { openTracker } from "./helpers/tracker.ts";

/**
 * Two DMs at one fight (docs/design/design-v1-two-at-once.md 1 and 4), on the
 * real server serving the production build. Dana's page holds what it sends
 * while another DM's op reaches the room first. Pat plays Bree on a phone.
 * - twob-1: another DM sets Bree and takes a goblin out as Dana's Save values is on its way: both numbers stand, the notice says so, and Use 12 puts Dana's in.
 * - twob-2: the line under a name whose number another DM set while the form is open, which Save then replaces.
 * - twob-3: Save values pressed with no connection, two of its rows set meanwhile.
 * - twob-4: goblins taken out of their group take along the number typed for it, and the focus.
 * - twob-5: Auto Initiative leaves the one monster that got a number on the way, and its card stays to say so.
 * - twob-6: a wolf hit and then lent to Pat is asked on Pat's page opened after that and on no DM page, and back with the DM on a DM page opened after that.
 * - twob-7: three saves on a page just opened, at a phone's least size and 130%: the first is whole, and each can be answered.
 * - twob-8: the form with the line under three names, the notice with its button and the column of three saves sit in line at three windows and two interface sizes.
 * - twob-9: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 111, one file after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 111;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-twodms-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const LEAST = { width: 320, height: 568 };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dana: HeldOps;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

const run = {
  roomId: "",
  roomName: `E2E two dms ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  patId: "",
  breePage: uuidv7(),
  bree: uuidv7(),
  goblins: [uuidv7(), uuidv7()],
  wolf: uuidv7(),
  rows: { bree: uuidv7(), goblins: [uuidv7(), uuidv7()] as [string, string], wolf: uuidv7() },
};

const url = () => `${server.origin}/r/${run.roomId}`;
const value = (entryId: string) => dmSocket.state?.encounter?.entries.find((e) => e.id === entryId)?.value;
const set = (entryId: string, to: number | null) => ops.send({ t: "encounter.setValue", entryId, value: to });
const notice = (words: string | RegExp) => dm.locator("[data-toast]").filter({ hasText: words });
const box = (page: Page, name: string) => page.getByRole("textbox", { name: `${name} Initiative`, exact: true });

/** A new fight of Bree, both goblins and the wolf, with no initiative yet. */
async function fight(): Promise<void> {
  await ops.endFight();
  run.rows = { bree: uuidv7(), goblins: [uuidv7(), uuidv7()], wolf: uuidv7() };
  await ops.send({ t: "encounter.start", entries: [{ id: run.rows.bree, tokenId: run.bree }, ...run.goblins.map((tokenId, i) => ({ id: run.rows.goblins[i]!, tokenId })), { id: run.rows.wolf, tokenId: run.wolf }] });
  await waitFor("the fight on Dana's page", () => (value(run.rows.wolf) === null ? true : null));
}

/** Type several values, open on a page. */
async function typeSeveral(page: Page): Promise<Locator> {
  await openTracker(page);
  const values = await trackerFold(page, "Initiative values");
  await pressSettled();
  await values.getByRole("button", { name: "Type several values", exact: true }).click();
  const form = page.locator("form").filter({ hasText: "Type each roll as rolled" });
  await form.waitFor();
  return form;
}

/** Presses Save values, once the panel takes presses again after the rows that came. */
async function save(form: Locator): Promise<void> {
  await pressSettled();
  await form.getByRole("button", { name: "Save values", exact: true }).click();
}

async function at(page: Page, size: { width: number; height: number }, scale: number): Promise<void> {
  await page.setViewportSize(size);
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(page, url());
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** A page of the context opened now, as on a device that saw nothing before. Its session store is its own. */
async function opened(context: BrowserContext, watch: ConsoleWatch, size?: { width: number; height: number }): Promise<Page> {
  const page = await context.newPage();
  watch.attach(page);
  if (size) await page.setViewportSize(size);
  await openPage(page, url());
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
  return page;
}

const saves = (page: Page) => page.locator('[data-alert="concentration"]');
const hurt = (tokenId: string, amount: number) => ops.send({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount } });
const lend = (...ownerIds: string[]) => ops.send({ t: "token.update", tokenId: run.wolf, patch: { ownerIds } });
/** The wolf concentrates anew, so that the saves of a step before it are over. */
async function concentrate(...tokenIds: string[]): Promise<void> {
  for (const tokenId of tokenIds) {
    const actor = dmSocket.state?.tokens[tokenId]?.actor;
    const effects = (actor && "ref" in actor ? dmSocket.state?.characters[actor.ref]?.actor : actor?.inline)?.effects ?? [];
    for (const e of effects) await ops.send({ t: "actor.effect.remove", target: { tokenId }, effectId: e.id });
    await ops.send({ t: "actor.effect.add", target: { tokenId }, effect: { id: uuidv7(), key: "concentrating", spell: "Bless" } });
  }
}

describe("twodms: two DMs change one fight at the same moment", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const first = await dmContext.newPage();
    dmConsole.attach(first);
    const made = await createRoom(first, { origin: server.origin, roomName: run.roomName, yourName: "Dana the DM" });
    run.roomId = made.roomId;
    run.patId = await joinRoom(patContext, { origin: server.origin, roomId: run.roomId, password: made.password, name: "Pat", color: "#30a46c" });
    await first.close();
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(dmContext, server.origin) });
    dana = await HeldOps.open(dmContext, url(), dmConsole);
    dm = dana.page;
    await dmSocket.attach(dmContext, dm);
    await openPage(dm, url());
    await waitFor("Dana's snapshot", () => dmSocket.state);
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { bounds: { w: 24, h: 16 } } });
    await ops.send({ t: "character.create", character: { id: run.breePage, name: "Bree", size: "medium", ownerIds: [run.patId], actor: creature(300) } } as never);
    const token = (id: string, x: number, extra: Record<string, unknown>) => ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", x, y: 4, ...extra } } as never);
    await token(run.bree, 2, { kind: "pc", name: "Bree", disposition: "ally", actor: { ref: run.breePage } });
    for (const [i, id] of run.goblins.entries()) await token(id, 6 + i * 2, { kind: "monster", name: "Goblin", disposition: "hostile", actor: { inline: creature(300, { initBonus: 2 }) } });
    await token(run.wolf, 12, { kind: "npc", name: "Wolf", disposition: "ally", actor: { inline: creature(300) } });
    await dm.locator(".konvajs-content").first().waitFor();
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error("errors", dmConsole.errors, patConsole.errors);
    ops?.close();
    if (run.roomId && dmContext) await deleteRoom(dmContext, server.origin, run);
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("twob-1. another DM sets Bree and takes a goblin out as Save values is on its way: every other number lands, the notice says what stands, and Use 12 puts Dana's in", async () => {
    await fight();
    const form = await typeSeveral(dm);
    await box(dm, "Bree").fill("12");
    await box(dm, "Goblin").fill("9");
    dana.hold("encounter.setValues", true);
    await save(form);
    await dana.waits();
    await set(run.rows.bree, 17);
    await ops.send({ t: "encounter.remove", entryIds: [run.rows.goblins[1]] });
    dana.letGo();
    await waitFor("the first goblin at 9", () => (value(run.rows.goblins[0]) === 9 ? true : null));
    const said = notice("Goblin 2 is no longer in the fight. Bree is at 17 now. You typed 12.");
    await said.waitFor();
    assert.equal(value(run.rows.bree), 17);
    await shots.take(dm, "twob-1-notice");
    await said.getByRole("button", { name: "Use 12", exact: true }).click();
    await waitFor("Bree at 12", () => (value(run.rows.bree) === 12 ? true : null));
    await said.waitFor({ state: "detached" });
  });

  test("twob-2. a number another DM sets while the form is open stands under its name, and Save then puts Dana's in its place", async () => {
    await fight();
    const form = await typeSeveral(dm);
    await box(dm, "Bree").fill("1");
    await set(run.rows.bree, 17);
    const line = form.getByText("Now 17. Save values puts your 1 in its place.", { exact: true });
    await line.waitFor();
    assert.equal(await box(dm, "Bree").evaluate((el) => el === document.activeElement), true, "the line took the focus");
    await box(dm, "Bree").pressSequentially("2");
    await form.getByText("Now 17. Save values puts your 12 in its place.", { exact: true }).waitFor();
    await box(dm, "Goblin").fill("9");
    await set(run.rows.goblins[1], 4);
    await form.getByText("Goblin 2 is 4 now. Save values puts your 9 in its place.", { exact: true }).waitFor();
    await shots.take(dm, "twob-2-line");
    await save(form);
    await waitFor("all as typed", () => (value(run.rows.bree) === 12 && run.rows.goblins.every((id) => value(id) === 9) ? true : null));
    await sleep(300);
    assert.equal(await notice(/You typed|what you typed/).count(), 0);
  });

  test("twob-3. Save values with no connection, two of its rows set meanwhile: the others land as Dana is back, and the notice names both", async () => {
    await fight();
    const form = await typeSeveral(dm);
    for (const [name, text] of [["Bree", "12"], ["Goblin", "9"], ["Wolf", "3"]] as const) await box(dm, name).fill(text);
    dmConsole.expectSocketFailures = true;
    await dmContext.setOffline(true);
    try {
      await save(form);
      await set(run.rows.bree, 17);
      await set(run.rows.goblins[0], 15);
    } finally {
      await dmContext.setOffline(false);
    }
    const said = notice("Bree is at 17 and Goblin 1 at 15 now, not at what you typed.");
    await said.waitFor({ timeout: 30_000 });
    assert.deepEqual([value(run.rows.bree), ...run.rows.goblins.map(value), value(run.rows.wolf)], [17, 15, 9, 3]);
    await shots.take(dm, "twob-3-back");
    await said.getByRole("button", { name: "Use mine", exact: true }).click();
    await waitFor("both as typed", () => (value(run.rows.bree) === 12 && value(run.rows.goblins[0]) === 9 ? true : null));
    await dm.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    dmConsole.expectSocketFailures = false;
  });

  test("twob-4. goblins taken out of their group as Dana types for it each take the number along, and the focus stands in one of their boxes", async () => {
    await fight();
    const form = await typeSeveral(dm);
    await box(dm, "Goblin").fill("9");
    for (const entryId of run.rows.goblins) await ops.send({ t: "encounter.update", entryId, patch: { groupKey: null } });
    const boxes = [box(dm, "Goblin 1"), box(dm, "Goblin 2")];
    for (const each of boxes) await each.waitFor();
    assert.deepEqual(await Promise.all(boxes.map((each) => each.inputValue())), ["9", "9"]);
    await waitFor("the focus in a goblin's box", async () => ((await Promise.all(boxes.map((each) => each.evaluate((el) => el === document.activeElement)))).includes(true) ? true : null));
    await box(dm, "Goblin 1").fill("14");
    await save(form);
    await waitFor("each at its own", () => (value(run.rows.goblins[0]) === 14 && value(run.rows.goblins[1]) === 9 ? true : null));
  });

  test("twob-5. Auto Initiative leaves the one monster another DM typed for on the way, and its card stays to say so", async () => {
    await fight();
    await ops.send({ t: "encounter.remove", entryIds: [run.rows.goblins[1], run.rows.wolf] });
    await openTracker(dm);
    const values = await trackerFold(dm, "Initiative values");
    dana.hold("encounter.setValues");
    await pressSettled();
    await values.getByRole("button", { name: /^Auto Initiative \(1\)/ }).click();
    await dana.waits();
    await set(run.rows.goblins[0], 40);
    dana.letGo();
    const card = dm.getByRole("region", { name: "Auto Initiative results" });
    await card.getByText(/^Goblin( 1)? is at 40 now: it changed after you pressed\.$/).waitFor();
    assert.equal(value(run.rows.goblins[0]), 40);
    await shots.take(dm, "twob-5-card");
    await pressSettled();
    await card.getByRole("button", { name: "Dismiss", exact: true }).click();
    await card.waitFor({ state: "detached" });
  });

  test("twob-6. a wolf that was hit and then lent to Pat is asked on Pat's page opened after that and on no DM page, and back with the DM on a DM page opened after that", async () => {
    await ops.endFight();
    await concentrate(run.wolf);
    await hurt(run.wolf, 30);
    await saves(dm).waitFor();
    await lend(run.patId);
    await saves(dm).waitFor({ state: "detached" });
    const pat = await opened(patContext, patConsole);
    await saves(pat).getByText(/^Wolf \(Bless\) took damage\./).waitFor();
    assert.equal(await pat.evaluate(() => document.activeElement?.closest("[data-alert]") === null), true, "the card took the focus");
    await shots.take(pat, "twob-6-pat");
    const second = await opened(dmContext, dmConsole);
    await sleep(500);
    assert.deepEqual([await saves(second).count(), await saves(dm).count()], [0, 0], "Pat is asked, and no DM");
    await second.close();
    await lend();
    await saves(pat).waitFor({ state: "detached" });
    const third = await opened(dmContext, dmConsole);
    await saves(third).getByText(/^Wolf \(Bless\) took damage\. Constitution save, DC 15\.$/).waitFor();
    await saves(third).getByRole("button", { name: "Passed", exact: true }).click();
    for (const page of [third, dm]) await saves(page).waitFor({ state: "detached" });
    await third.close();
    await pat.close();
  });

  test("twob-7. three saves on a page just opened, for two creatures of Pat's, on a phone of 320 x 568 at 130%: the first stands whole, and each can be answered", async () => {
    await lend(run.patId);
    await concentrate(run.wolf, run.bree);
    await hurt(run.bree, 30);
    await hurt(run.wolf, 10);
    await hurt(run.bree, 12);
    const pat = await opened(patContext, patConsole, LEAST);
    await at(pat, LEAST, 1.3);
    try {
      await waitFor("three saves", async () => ((await saves(pat).count()) === 3 ? true : null));
      await shots.take(pat, "twob-7-three-320-130");
      for (let left = 3; left > 0; left--) {
        const passed = saves(pat).first().getByRole("button", { name: "Passed", exact: true });
        // Cards under a cut column come up as the ones over them go, and take no press for a moment.
        await passed.scrollIntoViewIfNeeded();
        await waitFor(`Passed of ${left} in reach`, async () => ((await wholeInReach(passed)) ? true : null));
        await sleep(600);
        await passed.tap();
        await waitFor(`${left - 1} left`, async () => ((await saves(pat).count()) === left - 1 ? true : null));
      }
    } finally {
      await at(pat, PHONE, 1);
      await pat.close();
      await lend();
    }
  });

  test("twob-8. the form with its lines, the notice with its button and the column of saves sit in line at three windows, at 100% and 130%", async () => {
    const off: string[] = [];
    await concentrate(run.wolf, ...run.goblins);
    try {
      for (const size of [DESK, PHONE, LEAST]) {
        for (const scale of [1, 1.3]) {
          const where = `${size.width}-${Math.round(scale * 100)}`;
          await fight();
          await at(dm, size, scale);
          const form = await typeSeveral(dm);
          for (const [name, text] of [["Bree", "12"], ["Goblin", "9"], ["Wolf", ""]] as const) {
            await box(dm, name).fill("7");
            await box(dm, name).fill(text);
          }
          await set(run.rows.bree, 17);
          await set(run.rows.goblins[1], 4);
          await set(run.rows.wolf, 5);
          await form.getByText("Now 5. Save values clears it.", { exact: true }).waitFor();
          await form.scrollIntoViewIfNeeded();
          off.push(...alignmentLines(await measureAlignment(form), `form ${where}`));
          const wide = await form.evaluate((el) => el.scrollWidth - el.clientWidth);
          if (wide > 0) off.push(`form ${where}: ${wide} px too wide`);
          await shots.take(dm, `twob-8-form-${where}`);

          dana.hold("encounter.setValues", true);
          await save(form);
          await dana.waits();
          await set(run.rows.bree, 20);
          for (const id of run.rows.goblins) await set(id, 21);
          await set(run.rows.wolf, 22);
          dana.letGo();
          const said = notice("Wolf, Goblin 1, Goblin 2 and 1 more are not at what you typed.").or(notice(/and 1 more are not at what you typed\./)).first();
          await said.waitFor();
          const use = said.getByRole("button", { name: "Use mine", exact: true });
          // Whole as it comes, or the one row whose tap shows all of it.
          const cut = await said.evaluate((el) => {
            const box = el.parentElement!.parentElement!.parentElement!.parentElement!;
            const [own, room] = [el.getBoundingClientRect(), box.getBoundingClientRect()];
            return getComputedStyle(box).overflowY === "auto" ? Math.max(room.top - own.top, own.bottom - room.bottom) : 0;
          });
          if (cut > 1) off.push(`notice ${where}: ${cut} px cut`);
          await waitFor(`Use mine in reach at ${where}`, async () => ((await wholeInReach(use)) ? true : null));
          off.push(...alignmentLines(await measureAlignment(said), `notice ${where}`));
          await shots.take(dm, `twob-8-notice-${where}`);
        }
      }
      await ops.endFight();
      for (const tokenId of [run.wolf, ...run.goblins]) await hurt(tokenId, 10);
      for (const size of [DESK, PHONE, LEAST]) {
        for (const scale of [1, 1.3]) {
          const where = `${size.width}-${Math.round(scale * 100)}`;
          await at(dm, size, scale);
          await waitFor(`three saves at ${where}`, async () => ((await saves(dm).count()) === 3 ? true : null));
          const first = saves(dm).first();
          await waitFor(`the first save's Passed in reach at ${where}`, async () => ((await wholeInReach(first.getByRole("button", { name: "Passed", exact: true }))) ? true : null));
          for (const card of await saves(dm).all()) off.push(...alignmentLines(await measureAlignment(card), `save ${where}`));
          await shots.take(dm, `twob-8-saves-${where}`);
        }
      }
    } finally {
      await at(dm, DESK, 1);
    }
    assert.deepEqual(off, []);
  });

  test("twob-8b. a creature whose name takes two lines stands in line with its boxes under it and the line that another DM's number brings", async () => {
    const long = "Ancient Shadow Dragon of the Flooded Mill";
    await ops.send({ t: "token.update", tokenId: run.wolf, patch: { name: long } });
    const off: string[] = [];
    try {
      for (const [size, scale] of [[LEAST, 1.3], [LEAST, 1], [PHONE, 1.3], [DESK, 1]] as const) {
        await fight();
        await at(dm, size, scale);
        const form = await typeSeveral(dm);
        await box(dm, long).fill("9");
        await set(run.rows.wolf, 5);
        await form.getByText("Now 5. Save values puts your 9 in its place.", { exact: true }).waitFor();
        off.push(...alignmentLines(await measureAlignment(form), `${size.width} at ${scale}`));
        await shots.take(dm, `twob-8b-${size.width}-${Math.round(scale * 100)}`);
      }
    } finally {
      await ops.send({ t: "token.update", tokenId: run.wolf, patch: { name: "Wolf" } });
      await at(dm, DESK, 1);
    }
    assert.deepEqual(off, []);
  });

  test("twob-9. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
