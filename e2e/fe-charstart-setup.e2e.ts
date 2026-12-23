import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, diceFoldsOpen, openSideTab, OpSocket, Shots, sideTabName, SocketWatch, startServer, waitFor, wholeInReach, type Server } from "./harness.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * A new character's First steps (client/features/tokens/SetupGroup.tsx), the
 * sheets they open, and the name on a character's page that renames it, on
 * the real server serving the production build. Dana the DM is at a desk,
 * Pat is on a phone.
 * - cs-1: New character, then Create, shows four steps on a page nobody typed a class, a score or a roll into.
 * - cs-2: Classes: Fighter 3 saved, the step done, and focus on the next step.
 * - cs-3: the stat block, which Attacks waits for, with the level the classes gave and HP left alone.
 * - cs-4: Attacks: the editor opens on a weapon whose section is in view, and once it is saved the steps leave, with focus on the name.
 * - cs-5: a tablet turned across 900 px with the Classes sheet open keeps the row typed in it, and its Save goes back to the page as it is now.
 * - cs-6: Class resources hidden while its sheet is open closes it for good and takes its step.
 * - cs-7: renamed from its page, the character takes the token named like it and not its disguise, and one undo gives both names back.
 * - cs-8: a new character's save waits for a typed bonus on Pat's phone, and rolls with that one.
 * - cs-9: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus ninety-two, one file after
 * another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 92;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-charstart-setup-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const TABLET = { width: 820, height: 1180 };
const PHONE = { width: 390, height: 844 };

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
  roomName: `E2E fe setup ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  patId: "",
  oswin: uuidv7(),
  bryn: uuidv7(),
  oswinToken: uuidv7(),
  stranger: uuidv7(),
  brynToken: uuidv7(),
};

const actor = () => ({ hp: { cur: 10, max: 10, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" });

const hasFocus = (l: Locator): Promise<boolean> => l.evaluate((el) => (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement === el);
const focused = (l: Locator, what: string): Promise<unknown> => waitFor(`focus on ${what}`, async () => ((await l.count()) === 1 && (await hasFocus(l)) ? true : null), 5_000);
const gone = (l: Locator, what: string): Promise<unknown> => waitFor(`${what} gone`, async () => ((await l.count()) === 0 ? true : null), 5_000);

const steps = (panel: Locator): Locator => panel.locator("[data-setup-group]");
const step = (panel: Locator, id: "classes" | "statBlock" | "attacks" | "resources"): Locator => panel.locator(`[data-setup-step="${id}"]`);
const sheetOf = (page: Page, title: string): Locator => page.getByRole("dialog", { name: title, exact: true });
/** Dana's Characters panel: a tab from 900 px up, and a sheet under it. */
const danasPanel = (): Locator => dm.getByRole("tabpanel", { name: sideTabName("Characters") }).or(dm.locator('dialog[data-rvtt-sheet][aria-label="Characters"]')).filter({ visible: true });

/** A character's page in Dana's side panel, from whatever the panel shows. */
async function danasPage(id: string, name: string): Promise<Locator> {
  await openSideTab(dm, "Characters");
  const panel = danasPanel();
  const heading = panel.locator("[data-creature-heading]").filter({ hasText: name });
  if ((await heading.count()) === 0) {
    const back = dm.getByRole("button", { name: "Back to Characters", exact: true });
    if (await back.isVisible()) await back.click();
    await panel.locator(`[data-opener="character:${id}"]`).click();
  }
  await heading.waitFor();
  return panel;
}

/** This device's hidden parts, written as another window of the app does, so the page hears them by its storage event. */
async function hidden(page: Page, dmParts: Record<string, boolean>): Promise<void> {
  await page.evaluate((value) => {
    const w = globalThis as unknown as { localStorage: { setItem(k: string, v: string): void }; dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string }) => unknown };
    w.localStorage.setItem("rvtt.features", value);
    w.dispatchEvent(new w.StorageEvent("storage", { key: "rvtt.features", newValue: value }));
  }, JSON.stringify({ v: 1, dm: dmParts, player: {} }));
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
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: { w: 12, h: 10 }, fogEnabled: false } });
  await ops.send({ t: "character.create", character: { id: run.oswin, name: "Oswin", size: "medium", ownerIds: [], actor: actor() } } as never);
  await ops.send({ t: "character.create", character: { id: run.bryn, name: "Bryn", size: "medium", ownerIds: [run.patId], actor: actor() } } as never);
  const place = (id: string, name: string, x: number, characterId: string) =>
    ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "pc", name, x, y: 3, size: "medium", visibility: "all", disposition: "ally", actor: { ref: characterId } } } as never);
  await place(run.oswinToken, "Oswin", 3, run.oswin);
  await place(run.stranger, "Old Sailor", 5, run.oswin);
  await place(run.brynToken, "Bryn", 7, run.bryn);

  await diceFoldsOpen(patContext);
  await pat.goto(`${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("Bryn on Pat's phone", () => (patSocket.state?.characters[run.bryn] ? true : null));
}

describe("fe-charstart-setup: a new character's first steps, and its name renamed on its page", { concurrency: false }, () => {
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
    await join();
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

  /** Ilsa as the server holds her, made in cs-1 with New character. */
  const ilsa = () => Object.values(dmSocket.state?.characters ?? {}).find((c) => c?.name === "Ilsa");
  let panel: Locator;

  test("cs-1. New character then Create opens a page with four steps on it, and holds no class, score or roll", async () => {
    await openSideTab(dm, "Characters");
    panel = danasPanel();
    await panel.locator('[data-opener="new-character"]').click();
    await panel.getByRole("textbox", { name: "Name", exact: true }).fill("Ilsa");
    await panel.getByRole("button", { name: "Create", exact: true }).click();
    await panel.locator("[data-creature-heading]").filter({ hasText: "Ilsa" }).waitFor();
    assert.equal(await steps(panel).getByRole("listitem").count(), 4);
    assert.deepEqual(await steps(panel).locator("li button").allInnerTexts(), ["Add your classes", "Add a stat block", "Add a class resource"], "Attacks waits for the stat block");
    await step(panel, "attacks").getByText("Weapons and spells you roll on your turn. Add the stat block first.", { exact: true }).waitFor();
    const made = await waitFor("Ilsa at the server", ilsa);
    assert.deepEqual([made.classes, made.stats, made.level, made.resources], [undefined, undefined, undefined, undefined]);
    await shots.take(dm, "cs-1-new-character");
  });

  test("cs-2. Fighter 3 saved in the Classes sheet marks the step done, with focus on the next one", async () => {
    await step(panel, "classes").getByRole("button").click();
    const sheet = sheetOf(dm, "Classes");
    const pick = sheet.getByRole("group", { name: "New class" }).getByRole("combobox", { name: "Class" });
    await focused(pick, "the first row's Class");
    await pick.selectOption("fighter");
    const plus = sheet.getByRole("button", { name: "Fighter level plus 1" });
    await plus.click();
    await plus.click();
    await sheet.getByRole("button", { name: "Save", exact: true }).click();
    await sheet.waitFor({ state: "detached" });
    await step(panel, "classes").getByText("Fighter 3", { exact: true }).waitFor();
    assert.equal(await step(panel, "classes").getByRole("button").count(), 0);
    await focused(step(panel, "statBlock").getByRole("button"), "Add a stat block");
    await shots.take(dm, "cs-2-classes-done");
  });

  test("cs-3. a stat block saved with one score leaves HP and the classes alone, and Attacks offers a weapon", async () => {
    await step(panel, "statBlock").getByRole("button").click();
    const editor = sheetOf(dm, "Ilsa's stat block");
    await editor.getByLabel("Strength score").fill("16");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    const made = await waitFor("Ilsa's stat block at the server", () => (ilsa()?.stats ? ilsa() : null));
    assert.equal(made.stats?.abilities.str, 16);
    assert.deepEqual(made.stats?.rolls, []);
    assert.deepEqual(made.classes, [{ id: "fighter", level: 3 }]);
    assert.equal(made.level, 3);
    assert.deepEqual([made.actor.hp.cur, made.actor.hp.max], [10, 10]);
    await focused(step(panel, "attacks").getByRole("button", { name: "Add a weapon", exact: true }), "Add a weapon");
  });

  test("cs-4. Add a weapon opens the editor on one, its section in view and its Name ready, and once it is saved the steps leave", async () => {
    await step(panel, "attacks").getByRole("button").click();
    const editor = sheetOf(dm, "Ilsa's stat block");
    await editor.waitFor();
    const name = editor.getByRole("textbox", { name: "Name", exact: true });
    await focused(name, "the weapon's Name");
    const weapons = editor.getByRole("heading", { name: "Weapons", exact: true });
    await waitFor("the Weapons heading in view", async () => ((await wholeInReach(weapons)) ? true : null), 5_000);
    assert.equal(await wholeInReach(name), true, "the weapon's Name is in view under its heading");
    await shots.take(dm, "cs-4-weapon");
    await name.fill("Longsword");
    await editor.getByLabel("Formula", { exact: true }).fill("1d8");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    await waitFor("the longsword at the server", () => (ilsa()?.stats?.rolls[0]?.name === "Longsword" ? true : null));
    await gone(steps(panel), "First steps");
    await focused(panel.locator("[data-creature-heading]"), "Ilsa's name");
    await shots.take(dm, "cs-4-done");
  });

  test("cs-5. a tablet turned across 900 px keeps the row typed in the Classes sheet, and its Save goes back to the page as it is now", async () => {
    panel = await danasPage(run.oswin, "Oswin");
    await step(panel, "classes").getByRole("button").click();
    const sheet = sheetOf(dm, "Classes");
    await sheet.getByRole("combobox", { name: "Class" }).selectOption("wizard");
    await sheet.getByRole("button", { name: "Wizard level plus 1" }).click();
    const typed = async (where: string) => {
      const row = sheet.getByRole("group", { name: "Wizard", exact: true });
      await row.waitFor();
      assert.equal(await row.getByRole("textbox", { name: "Wizard level", exact: true }).inputValue(), "2", where);
      assert.equal(await sheet.count(), 1, where);
    };
    try {
      await dm.setViewportSize(TABLET);
      await dm.locator('dialog[data-rvtt-sheet][aria-label="Characters"]').waitFor();
      await typed("upright at 820");
      await shots.take(dm, "cs-5-classes-820");
      await sheet.getByRole("button", { name: "Save", exact: true }).click();
      await sheet.waitFor({ state: "detached" });
      await step(danasPanel(), "classes").getByText("Wizard 2", { exact: true }).waitFor();
      await focused(step(danasPanel(), "statBlock").getByRole("button"), "Add a stat block on the page drawn anew");
    } finally {
      await dm.setViewportSize(DESK);
    }
  });

  test("cs-6. Class resources hidden while its sheet is open closes the sheet and takes the step, and shown again it opens nothing", async () => {
    panel = await danasPage(run.oswin, "Oswin");
    await step(panel, "resources").getByRole("button").click();
    const sheet = sheetOf(dm, "Add a class resource");
    await sheet.waitFor();
    try {
      await hidden(dm, { classResources: false });
      await gone(sheet, "the sheet");
      await gone(step(panel, "resources"), "its step");
      assert.equal(await steps(panel).getByRole("listitem").count(), 3);
    } finally {
      await hidden(dm, {});
    }
    await step(panel, "resources").waitFor();
    assert.equal(await sheet.count(), 0, "the sheet opened again by itself");
  });

  test("cs-7. a character renamed from its page takes the token named like it and not its disguise, and one undo gives both names back", async () => {
    panel = await danasPage(run.oswin, "Oswin");
    const name = panel.getByRole("button", { name: "Oswin, rename", exact: true });
    await name.click();
    const field = panel.getByRole("textbox", { name: "Character name", exact: true });
    await focused(field, "Character name");
    await dm.keyboard.type("Osric");
    await dm.keyboard.press("Enter");
    await focused(panel.getByRole("button", { name: "Osric, rename", exact: true }), "the new name");
    const names = () => [patSocket.state?.tokens[run.oswinToken]?.name, patSocket.state?.tokens[run.stranger]?.name].join(", ");
    await waitFor("Osric's token on Pat's phone", () => (names() === "Osric, Old Sailor" ? true : null));
    await dm.getByRole("button", { name: "Undo", exact: true }).first().click();
    await waitFor("Oswin again", () => (names() === "Oswin, Old Sailor" && dmSocket.state?.characters[run.oswin]?.name === "Oswin" ? true : null));
  });

  test("cs-8. a new character's save waits for a typed bonus on Pat's phone, and rolls with the one typed", async () => {
    await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
    await pat.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Dice/ }).tap();
    const options = pat.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-roll-options]');
    await options.waitFor();
    await openGroup(options, "Saves and checks");
    const save = options.getByRole("button", { name: /Strength save/ });
    assert.equal(await save.isDisabled(), true, "a save rolled with a +0 nobody gave");
    await save.scrollIntoViewIfNeeded();
    await shots.take(pat, "cs-8-waits");
    await options.getByRole("textbox", { name: "Bonus", exact: true }).fill("+5");
    await waitFor("the save ready", async () => ((await save.isEnabled()) ? true : null));
    await save.tap();
    const rolled = await waitFor("Bryn's save in the log", () => {
      const data = (patSocket.state?.log ?? []).map((e) => e.data).find((d) => d?.type === "dice");
      return data?.type === "dice" ? data.rolls[0] : null;
    });
    assert.match(rolled.formula, /\+ ?5$/);
  });

  test("cs-9. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
