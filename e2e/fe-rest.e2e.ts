import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { Character } from "#shared/model.ts";
import { ConsoleWatch, OpSocket, openSideTab, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { previewAs, openGroup } from "./helpers/groups.ts";

/**
 * Rests around a fight and what a rest came to (fresh-eyes FE-08 and
 * FE-45), on the real server serving the production build. Dana the DM at
 * a desk, Pat on a phone playing Morgan, a Wizard 3 at 15 of 24 HP. The
 * fights hold only a goblin, since any fight in Pat's copy stops the rest.
 * - fr-1: in a fight Pat's Rest is off, its line says why and describes both rests, and the Hit Point Dice count stays.
 * - fr-2: Dana's rest of Morgan goes through in the same fight, under the line that says what players cannot do, and a toast tells her the result.
 * - fr-3: the fight over, Pat spends a die in a Short Rest and finishes it. The toast reads the HP now and before the die, and focus goes to the rest choice.
 * - fr-4: Finish with no connection is busy, the sheet closes, and the toast still comes once the server has answered.
 * - fr-5: a fight that starts closes Pat's open card and hands focus to the line.
 * - fr-6: in "View as a player" Finish leaves the card as it was, and a fight closes it there too.
 * - fr-7: Finish pressed with focus left in the HP field, as Safari leaves it, takes that focus while it waits and keeps it through a refusal, and hands it to the rest choice once the rest is taken.
 * - fr-8: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus eighty-four, one file
 * after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 84;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-rest-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const WAITS = "You can rest once the fight ends. The DM can rest your character before then.";
const DM_LINE = "A fight is running, so players cannot rest until it ends. You can still rest any creature.";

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
  roomName: `E2E fe rest ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  patId: "",
  morgan: uuidv7(),
  morganToken: uuidv7(),
  goblin: uuidv7(),
};

function actor(max: number, cur = max) {
  return { hp: { cur, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

const morgan = (socket: SocketWatch = patSocket): Character | undefined => socket.state?.characters[run.morgan];

async function morganAt(hp: number): Promise<void> {
  await waitFor(`Morgan at ${hp} HP on Pat's phone`, () => (morgan()?.actor.hp?.cur === hp ? true : null));
}

async function hurt(amount: number): Promise<void> {
  await ops.send({ t: "actor.hp", target: { characterId: run.morgan }, change: { kind: "damage", amount } } as never);
}

async function startFight(): Promise<void> {
  await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblin, value: 12 }] } as never);
  await waitFor("the fight on Pat's phone", () => (patSocket.state?.encounter ? true : null));
}

async function endFight(): Promise<void> {
  await ops.send({ t: "encounter.end" } as never);
  await waitFor("the fight over on Pat's phone", () => (patSocket.state && !patSocket.state.encounter ? true : null));
}

/** Morgan's Rest on her page, in the Characters panel or sheet `panel`. */
async function restIn(panel: Locator): Promise<Locator> {
  const heading = panel.locator("[data-creature-heading]").filter({ hasText: "Morgan" });
  const opener = panel.locator(`[data-opener="character:${run.morgan}"]`);
  await heading.or(opener).first().waitFor();
  if ((await heading.count()) === 0) await opener.click();
  await heading.waitFor();
  await openGroup(panel, "Uses and rest");
  const rest = panel.locator('xpath=.//section[*[self::h3 or self::h4][normalize-space()="Rest"]]');
  await rest.scrollIntoViewIfNeeded();
  return rest;
}

const patSheet = (page = pat) => page.locator('dialog[data-rvtt-sheet][aria-label="Characters"]');

async function patsRest(page = pat): Promise<Locator> {
  if (!(await patSheet(page).isVisible())) {
    await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Characters/ }).tap();
    await patSheet(page).waitFor();
  }
  return restIn(patSheet(page));
}

const hasFocus = (at: Locator) => at.evaluate((el) => (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement === el);

/** Another page of Pat's, whose rests wait on their way to the server until `release`, which can have the server refuse them. */
async function pageHoldingRests() {
  const page = await patContext.newPage();
  const watch = new ConsoleWatch("pat-holding");
  watch.attach(page);
  const held: ((refused: boolean) => void)[] = [];
  await page.routeWebSocket(/\/ws\?room=/, (socket) => {
    const upstream = socket.connectToServer();
    socket.onMessage((message) => {
      const frame = String(message);
      if (!frame.includes('"t":"actor.rest"')) return upstream.send(message);
      // The server refuses a rest of a character the room does not hold.
      held.push((refused) => upstream.send(refused ? frame.split(run.morgan).join(uuidv7()) : frame));
    });
    upstream.onMessage((message) => socket.send(message));
  });
  const release = async (refused: boolean) => (await waitFor("the rest on its way", () => held.shift()))(refused);
  return { page, watch, release };
}

const kindOf = (rest: Locator, kind: "Short Rest" | "Long Rest") => rest.getByRole("button", { name: `${kind}…`, exact: true });
const finishOf = (rest: Locator, kind: "Short Rest" | "Long Rest") => rest.getByRole("button", { name: `Finish the ${kind}` });
const toast = (page: Page, words: string) => page.locator("[data-toast]").filter({ hasText: words }).first();

/** The choice is off, with no card, under the line that says why. */
async function assertWaits(rest: Locator): Promise<void> {
  await rest.getByText(WAITS, { exact: true }).waitFor();
  assert.ok(await kindOf(rest, "Short Rest").isDisabled(), "Short Rest is on");
  assert.ok(await kindOf(rest, "Long Rest").isDisabled(), "Long Rest is on");
  assert.equal(await rest.getByRole("button", { name: /^Finish the / }).count(), 0, "a card shows");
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
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: { w: 24, h: 16 }, fogEnabled: false } });
  await ops.send({ t: "character.create", character: { id: run.morgan, name: "Morgan", size: "medium", ownerIds: [run.patId], actor: actor(24, 15) } } as never);
  await ops.send({ t: "character.update", characterId: run.morgan, patch: { classes: [{ id: "wizard", level: 3 }], level: 3 } } as never);
  await ops.send({ t: "token.create", token: { id: run.morganToken, sceneId: run.sceneId, kind: "pc", name: "Morgan", size: "medium", x: 2, y: 2, visibility: "all", disposition: "ally", actor: { ref: run.morgan } } } as never);
  await ops.send({ t: "token.create", token: { id: run.goblin, sceneId: run.sceneId, kind: "monster", name: "Goblin", size: "medium", x: 6, y: 4, visibility: "all", disposition: "hostile", actor: { inline: actor(10) } } } as never);

  await pat.goto(`${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await morganAt(15);
  await pat.locator(".konvajs-content").first().waitFor();
}

describe("fe-rest: rests around a fight, and what a rest came to", { concurrency: false }, () => {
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

  test("fr-1. in a fight Pat's Rest is off, its line says why and describes both rests, and the Hit Point Dice count stays", async () => {
    await join();
    await startFight();
    const rest = await patsRest();
    await assertWaits(rest);
    await rest.getByText("Hit Point Dice: 3 of 3 d6", { exact: true }).waitFor();
    // Each button carries the line itself, since a screen reader may come to either one first.
    for (const kind of ["Short Rest", "Long Rest"] as const) {
      await rest.getByRole("group", { name: "Rest", exact: true }).getByRole("button", { name: `${kind}…`, exact: true, description: WAITS, disabled: true }).waitFor();
    }
    await shots.take(pat, "fr-1-rest-waits");
  });

  test("fr-2. Dana rests Morgan in the same fight, under the line about players, and reads what the rest came to", async () => {
    await openSideTab(dm, "Characters");
    const rest = await restIn(dm.getByRole("tabpanel", { name: sideTabName("Characters") }));
    assert.equal(await rest.getByText(DM_LINE, { exact: true }).count(), 0, "the line shows before a rest is chosen");
    await kindOf(rest, "Long Rest").click();
    await rest.getByText(DM_LINE, { exact: true }).waitFor();
    await shots.take(dm, "fr-2-dm-rests-in-a-fight");
    await finishOf(rest, "Long Rest").click();
    await toast(dm, "Morgan finished a Long Rest and is at 24/24 HP, up from 15.").waitFor();
    await finishOf(rest, "Long Rest").waitFor({ state: "detached" });
    await morganAt(24);
    assert.equal(await pat.locator("[data-toast]").filter({ hasText: "finished a Long Rest" }).count(), 0, "the toast is Dana's alone");
  });

  test("fr-3. the end of the fight gives Pat's Rest back, and a Short Rest with a die spent tells the HP now and before the die", async () => {
    await endFight();
    await hurt(9);
    await morganAt(15);
    const rest = await patsRest();
    await kindOf(rest, "Short Rest").click();
    assert.equal(await rest.getByText(WAITS, { exact: true }).count(), 0, "the line stayed after the fight");
    const d6 = rest.locator('[data-hit-die="6"]');
    await d6.getByRole("button", { name: "Type a roll for a d6 Hit Point Die" }).tap();
    await d6.getByRole("textbox", { name: "HP from one d6, your roll plus Constitution" }).fill("3");
    await d6.getByRole("button", { name: "Spend", exact: true }).tap();
    await morganAt(18);
    await finishOf(rest, "Short Rest").tap();
    await toast(pat, "Morgan finished a Short Rest and is at 18/24 HP, up from 15.").waitFor();
    await shots.take(pat, "fr-3-result");
    await finishOf(rest, "Short Rest").waitFor({ state: "detached" });
    assert.ok(await hasFocus(kindOf(rest, "Short Rest")), "focus left the rest whose card closed");
    assert.equal(await kindOf(rest, "Short Rest").getAttribute("aria-expanded"), "false");
  });

  test("fr-4. Finish pressed with no connection is busy, and its toast comes after the sheet closed and the server answered", async () => {
    await hurt(3);
    await morganAt(15);
    const rest = await patsRest();
    await kindOf(rest, "Long Rest").click();
    patConsole.expectSocketFailures = true;
    await patContext.setOffline(true);
    try {
      await waitFor("Pat's phone to see it is offline", async () => ((await pat.getByRole("status", { name: "Connected" }).count()) === 0 ? true : null), 20_000);
      const finish = finishOf(rest, "Long Rest");
      await finish.tap();
      await waitFor("Finish busy", async () => ((await finish.getAttribute("aria-busy")) === "true" ? true : null));
      assert.ok(await kindOf(rest, "Short Rest").isDisabled(), "the choice is on while Finish waits");
      assert.ok(await rest.getByRole("button", { name: "Cancel", exact: true }).isDisabled(), "Cancel is on while Finish waits");
      await patSheet().getByRole("button", { name: /^Close / }).first().tap();
      await patSheet().waitFor({ state: "detached" });
      assert.equal(await pat.locator("[data-toast]").filter({ hasText: "finished a Long Rest" }).count(), 0, "a rest the server has not answered was told");
    } finally {
      await patContext.setOffline(false);
    }
    await toast(pat, "Morgan finished a Long Rest and is at 24/24 HP, up from 15.").waitFor({ timeout: 30_000 });
    await pat.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    patConsole.expectSocketFailures = false;
    await waitFor("the rest in Dana's copy", () => (morgan(dmSocket)?.actor.hp?.cur === 24 ? true : null));
  });

  test("fr-5. a fight that starts closes Pat's open card, with focus on the line that says why", async () => {
    const rest = await patsRest();
    await kindOf(rest, "Short Rest").click();
    await finishOf(rest, "Short Rest").focus();
    await startFight();
    await assertWaits(rest);
    await waitFor("focus on the line", async () => ((await pat.evaluate<string | null>("document.activeElement?.textContent ?? null")) === WAITS ? true : null));
    await endFight();
    await rest.getByText(WAITS, { exact: true }).waitFor({ state: "detached" });
    assert.equal(await rest.getByRole("button", { name: /^Finish the / }).count(), 0, "the closed card came back with the end of the fight");
    assert.ok(await kindOf(rest, "Short Rest").isEnabled(), "Rest stayed off after the fight");
  });

  test("fr-6. in View as a player Finish says nothing is saved and leaves the card usable, and a fight closes it there too", async () => {
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.locator(".konvajs-content").first().waitFor();
    await openSideTab(preview, "Characters");
    const rest = await restIn(preview.getByRole("tabpanel", { name: sideTabName("Characters") }));
    await kindOf(rest, "Long Rest").click();
    const finish = finishOf(rest, "Long Rest");
    await finish.click();
    await preview.getByText("Read-only: nothing you do here is saved.").waitFor();
    assert.ok(await finish.isVisible(), "the card closed though nothing was sent");
    assert.equal(await finish.getAttribute("aria-busy"), null, "Finish waits for an answer that cannot come");
    assert.equal(await kindOf(rest, "Long Rest").getAttribute("aria-expanded"), "true");
    await rest.getByRole("button", { name: "Cancel", exact: true }).click();
    await finish.waitFor({ state: "detached" });
    assert.equal(await preview.locator("[data-toast]").filter({ hasText: "Long Rest" }).count(), 0, "a toast told a rest that was never sent");

    await kindOf(rest, "Short Rest").click();
    await startFight();
    await assertWaits(rest);
    await endFight();
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
  });

  test("fr-7. Finish pressed with focus left in the HP field takes it while it waits, keeps it through a refusal, and hands it to the rest choice once taken", async () => {
    // With no classes the card asks for the HP its dice gave.
    await ops.send({ t: "character.update", characterId: run.morgan, patch: { classes: [], level: null } } as never);
    await hurt(9);
    await morganAt(15);
    const { page, watch, release } = await pageHoldingRests();
    try {
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      const rest = await patsRest(page);
      await kindOf(rest, "Short Rest").click();
      const field = rest.getByRole("textbox", { name: "HP regained from Hit Point Dice" });
      const finish = finishOf(rest, "Short Rest");
      /** Presses Finish as Safari does, with focus still in the field, and reads where it stands while the rest waits. */
      const press = async () => {
        assert.ok(await hasFocus(field), "focus never stood in the field");
        await finish.dispatchEvent("click");
        await waitFor("Finish busy", async () => ((await finish.getAttribute("aria-busy")) === "true" ? true : null));
        assert.ok(await field.isDisabled(), "the field is on while Finish waits");
        assert.equal(await field.inputValue(), "3", "the field lost the HP that was sent");
        assert.ok(await hasFocus(finish), "Finish did not take the focus of the field it turned off");
      };

      await field.fill("3");
      await press();
      await release(true);
      await rest.locator('[data-rest-card] [role="status"]').filter({ hasText: /\S/ }).waitFor();
      assert.ok(await field.isEnabled(), "the field stayed off after the refusal");
      assert.ok(await hasFocus(finish), "the refusal moved the focus off Finish");

      await field.focus();
      await press();
      await release(false);
      await toast(page, "Morgan finished a Short Rest and is at 18/24 HP, up from 15.").waitFor();
      await finish.waitFor({ state: "detached" });
      assert.ok(await hasFocus(kindOf(rest, "Short Rest")), "the closed card's focus was lost");
      assert.deepEqual(watch.errors, []);
    } finally {
      await page.close();
    }
  });

  test("fr-8. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
