import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import sharp from "sharp";
import { uuidv7 } from "#shared/ids.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { ConsoleWatch, mapCanvasBox, openNewScene, openPage, openSceneGroup, openSideTab, OpSocket, pickOption, pickTool, pressOption, reopenRoom, sceneGroupFold, Shots, sleep, SocketWatch, startServer, waitFor, wholeInReach, type Server } from "./harness.ts";
import { cookieOf, createRoom, deleteRoom, joinRoom } from "./helpers/room.ts";

/**
 * Forms that keep what was typed, on the real server serving the production
 * build: Dana, the DM, at a desk and on a tablet, and Pat, who plays Thorn,
 * on a phone. Each step leaves a form half filled the way a table does, with
 * the wrong button, another tool, another DM or a turn of the screen.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 31, one file after another.
 * The other environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 31;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-keptforms-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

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

const run = { roomId: "", roomName: `E2E kept forms ${new Date().toISOString().slice(0, 19)}`, password: "", patId: "", sceneId: "", thorn: uuidv7(), pit: uuidv7(), goblin: uuidv7(), orc: uuidv7() };

const actor = { hp: { cur: 20, max: 45, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
const thorn = () => dmSocket.state?.characters[run.thorn];

/** The phones a form is looked at on. */
const PHONES = [
  { width: 390, height: 844, scale: 1 },
  { width: 320, height: 568, scale: 1.3 },
] as const;
async function setUp(page: Page, at: { width: number; height: number; scale: number }): Promise<string> {
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), at.scale);
  await page.setViewportSize({ width: at.width, height: at.height });
  await reopenRoom(page);
  return `${at.width}${at.scale > 1 ? "-130" : ""}`;
}

/** Opens a panel: the side panel's tab on a wide screen, else its sheet from the tool bar's Panels list. */
async function panel(page: Page, name: string): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if ((await tabs.count()) > 0 && (await tabs.first().isVisible())) {
    await openSideTab(page, name);
    return page.getByRole("tabpanel", { name });
  }
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${name}"]`);
  if (await sheet.isVisible()) return sheet;
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await sheet.waitFor();
  return sheet;
}

/** Clicks the middle of a square of the map, wherever the camera has it. */
async function clickSquare(page: Page, x: number, y: number): Promise<void> {
  const canvas = await mapCanvasBox(page);
  await waitFor("the map's stage", () => page.evaluate(() => ((globalThis as unknown as { Konva?: { stages: unknown[] } }).Konva?.stages.length ? true : null)));
  const at = await page.evaluate(
    (square) => {
      const { Konva } = globalThis as unknown as { Konva: { stages: { scaleX(): number; x(): number; y(): number; getLayers(): { scaleX(): number; x(): number; y(): number }[] }[] } };
      const s = Konva.stages[0]!;
      const layer = s.getLayers()[0]!;
      const scale = s.scaleX() * layer.scaleX();
      return { x: s.x() + layer.x() + (square.x + 0.5) * scale, y: s.y() + layer.y() + (square.y + 0.5) * scale };
    },
    { x, y },
  );
  await page.mouse.click(canvas.x + at.x, canvas.y + at.y);
}

const toast = (page: Page, words: string) => page.locator("[data-toast]").filter({ hasText: words });
const off: string[] = [];
const measure = async (root: Locator, screen: string) => void off.push(...alignmentLines(await measureAlignment(root), screen));

describe("raccoon-vtt: forms that keep what was typed", { timeout: 420_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    patContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") for (const c of [dmConsole, patConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
    ops?.close();
    if (run.roomId && dmContext) await deleteRoom(dmContext, server.origin, { roomId: run.roomId, roomName: dmSocket.state?.meta.name ?? run.roomName });
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("kf-1. a room with Pat's Thorn, a Fighter with Hit Point Dice to spend", async () => {
    const made = await createRoom(dm, { origin: server.origin, roomName: run.roomName, yourName: "Dana the DM" });
    run.roomId = made.roomId;
    run.password = made.password;
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    run.patId = await joinRoom(patContext, { origin: server.origin, roomId: run.roomId, password: run.password, name: "Pat", color: "#30a46c" });
    const cookie = await cookieOf(dmContext, server.origin);
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor, level: 5 } });
    await ops.send({ t: "character.update", characterId: run.thorn, patch: { classes: [{ id: "fighter", level: 5 }] } });
    pat = await patContext.newPage();
    patConsole.attach(pat);
    await patSocket.attach(patContext, pat);
    await openPage(pat, `${server.origin}/r/${run.roomId}`);
    await pat.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
  });

  test("kf-2. Finish on a Short Rest stops at a Hit Point Die roll that was typed and not spent, with its words under the field", async () => {
    for (const at of PHONES) {
      const size = await setUp(pat, at);
      const sheet = await panel(pat, "Characters");
      await sheet.locator("[data-creature-heading]").filter({ hasText: "Thorn" }).waitFor();
      await openGroup(sheet, "Uses and rest");
      const hp = thorn()!.actor.hp.cur;
      await sheet.getByRole("button", { name: "Short Rest…" }).tap();
      await sheet.getByRole("button", { name: "Type a roll for a d10 Hit Point Die" }).tap();
      const field = sheet.locator('[data-hit-die="10"] input');
      await field.fill("6");
      await pressSettled();
      await sheet.getByRole("button", { name: "Finish the Short Rest" }).tap();
      const why = sheet.getByText("This roll is not spent yet. Spend it, or clear it to finish without it.");
      await why.waitFor();
      assert.equal(await field.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), true, "the focus is in the field");
      assert.ok(await wholeInReach(why), "and its words are in sight");
      await measure(sheet.locator("[data-rest-card]"), `kf-2 the rest card at ${size}`);
      await shots.take(pat, `kf-2-typed-roll-${size}`);
      assert.equal(thorn()!.actor.hp.cur, hp, "nothing was sent");
      await pressSettled();
      await sheet.getByRole("button", { name: "Spend", exact: true }).tap();
      await waitFor("the die spent", () => (thorn()!.actor.hp.cur === hp + 6 ? true : null));
      await pressSettled();
      await sheet.getByRole("button", { name: "Finish the Short Rest" }).tap();
      await toast(pat, "Thorn finished a Short Rest").first().waitFor();
    }
  });

  test("kf-3. Back on a condition's page asks before it throws a chosen Duration away", async () => {
    for (const at of PHONES) {
      const size = await setUp(pat, at);
      const sheet = await panel(pat, "Characters");
      await sheet.getByRole("button", { name: "Add a condition" }).tap();
      await sheet.locator('[data-effect-tile="poisoned"]').tap();
      await sheet.getByRole("combobox", { name: "Duration", exact: true }).selectOption("rounds");
      await pressSettled();
      await sheet.getByRole("button", { name: "Back", exact: true }).tap();
      const question = sheet.getByText("Throw away your changes?");
      await question.waitFor();
      await measure(question.locator('xpath=ancestor::*[@role="group"][1]'), `kf-3 the question at ${size}`);
      await shots.take(pat, `kf-3-condition-back-${size}`);
      await pressSettled();
      await sheet.getByRole("button", { name: "Keep editing" }).tap();
      await question.waitFor({ state: "detached" });
      assert.equal(await sheet.getByRole("combobox", { name: "Duration", exact: true }).inputValue(), "rounds");
      await pressSettled();
      await sheet.getByRole("button", { name: "Back", exact: true }).tap();
      await pressSettled();
      await sheet.getByRole("button", { name: "Discard", exact: true }).tap();
      await sheet.locator('[data-effect-tile="poisoned"]').waitFor();
      assert.deepEqual(thorn()!.actor.effects, []);
    }
  });

  test("kf-4. a room name typed in Room settings is there again after Back, and Save sends it", async () => {
    const menu = await panel(dm, "Menu");
    const open = async () => {
      await menu.getByRole("button", { name: /^Room settings/ }).click();
      await menu.getByRole("textbox", { name: "Room name" }).waitFor();
    };
    await open();
    await menu.getByRole("textbox", { name: "Room name" }).fill("The Drowned Abbey");
    await dm.getByRole("button", { name: "Back to Menu" }).click();
    await pressSettled();
    await panel(dm, "Scenes");
    await panel(dm, "Menu");
    await open();
    assert.equal(await menu.getByRole("textbox", { name: "Room name" }).inputValue(), "The Drowned Abbey");
    assert.equal(dmSocket.state!.meta.name, run.roomName);
    await shots.take(dm, "kf-4-room-name");
    await menu.getByRole("button", { name: "Save the room name" }).click();
    await waitFor("the room's new name", () => (dmSocket.state!.meta.name === "The Drowned Abbey" ? true : null));
  });

  test("kf-5. words typed with Draw's Text wait through another tool and another shape, and go on the map with Add", async () => {
    await pickTool(dm, "Draw");
    await pickOption(dm, "Draw", "Drawing tool", "Text");
    const canvas = await mapCanvasBox(dm);
    await dm.mouse.click(canvas.x + 300, canvas.y + 300);
    const field = dm.getByRole("toolbar", { name: "Draw options" }).getByRole("textbox", { name: "Text on the map" });
    await field.fill("Trapdoor here");
    await pickTool(dm, "Select");
    await toast(dm, "Your text is not on the map yet. Draw keeps it under Text.").waitFor();
    await shots.take(dm, "kf-5-text-kept");
    await pickTool(dm, "Draw");
    assert.equal(await field.inputValue(), "Trapdoor here");
    await pickOption(dm, "Draw", "Drawing tool", "Line");
    await dm.getByText("Text still holds what you typed.").first().waitFor();
    await measure(dm.getByRole("toolbar", { name: "Draw options" }), "kf-5 Draw's options");
    await shots.take(dm, "kf-5-other-shape");
    await pickOption(dm, "Draw", "Drawing tool", "Text");
    await field.waitFor();
    await pressOption(dm, "Draw", "Add");
    await waitFor("the text on the map", () => Object.values(dmSocket.state!.drawings).find((d) => d?.text === "Trapdoor here") ?? null);
    await pickTool(dm, "Select");
  });

  test("kf-6. a trap's message typed as the other DM deletes the trap is under Unsaved writing", async () => {
    const rig = { on: ["enter"], who: "party", floor: true, stops: true, resets: "never", hits: "trigger", find: [], actions: [], foundOnSpring: true, notice: false };
    await ops.send({ t: "trap.create", trap: { id: run.pit, sceneId: run.sceneId, name: "Hidden Pit", zone: { cells: [{ x: 8, y: 6, w: 3, h: 3 }] }, rig } });
    await waitFor("the trap on the DM's copy", () => dmSocket.state?.traps[run.pit] ?? null);
    await pickTool(dm, "Trap");
    // A tap on any of its squares opens its pane, wherever the camera has the map.
    await clickSquare(dm, 9, 7);
    const pane = dm.getByRole("dialog", { name: "Edit trap" });
    await pane.waitFor();
    await openGroup(pane, "Message");
    await pane.getByRole("textbox", { name: "What players read" }).fill("The floor gives way!");
    await ops.send({ t: "trap.delete", trapId: run.pit });
    await pane.waitFor({ state: "detached" });
    const note = toast(dm, "Not saved: Message of Hidden Pit. Your version is still here.");
    await note.waitFor();
    await note.getByRole("button", { name: /^Show/ }).click();
    const dialog = dm.getByRole("dialog", { name: "Unsaved writing", exact: true });
    assert.match((await dialog.getByRole("group", { name: "Yours" }).textContent()) ?? "", /The floor gives way!/);
    await shots.take(dm, "kf-6-trap-message");
    await pressSettled();
    await dialog.getByRole("button", { name: "Discard yours" }).click();
    await pressSettled();
    await dialog.getByRole("button", { name: /^Discard yours/ }).click();
    await dialog.waitFor({ state: "detached" });
    await pickTool(dm, "Select");
  });

  /** The one question of a form on its way out, whole and in reach, in a panel's `root`. */
  const asked = async (root: Locator, screen: string): Promise<void> => {
    const question = root.getByText("Throw away your changes?", { exact: true });
    await question.waitFor();
    assert.equal(await question.count(), 1, `${screen}: one question`);
    for (const name of ["Keep editing", "Discard"]) {
      const answer = root.getByRole("button", { name, exact: true });
      assert.equal(await answer.count(), 1, `${screen}: one ${name}`);
      await waitFor(`${screen}: ${name} in reach`, async () => ((await wholeInReach(answer)) ? true : null));
    }
    assert.ok(await wholeInReach(question), `${screen}: the question in reach`);
  };
  const notAsked = (root: Locator) => root.getByText("Throw away your changes?", { exact: true }).waitFor({ state: "detached" });

  test("fd125-7. a label's or a pin's changes not sent are told of as the other DM deletes it or its scene, and not where this DM deletes it", async () => {
    const [ford, sign, cave] = [uuidv7(), uuidv7(), uuidv7()];
    const label = (labelId: string, sceneId: string, text: string | null) => ops.send({ t: "build.label", sceneId, labelId, label: text === null ? null : { x: 9.5, y: 9.5, text, size: 0.7 } });
    const pin = (sceneId: string) => ops.send({ t: "pin.put", pin: { id: sign, sceneId, x: 14.5, y: 9.5, label: "Old sign", color: "#30a46c", visibility: "dm" } });
    const pinPane = dm.getByRole("dialog", { name: "Edit pin" });
    const openPin = async () => {
      await pickTool(dm, "Pin");
      await clickSquare(dm, 14, 9);
      await pinPane.waitFor();
      await pinPane.getByRole("textbox", { name: "Pin label" }).fill("The ferry");
    };
    const notSaved = (words: string) => toast(dm, `Not saved: your changes to ${words}`);

    await pin(run.sceneId);
    await openPin();
    await shots.take(dm, "fd125-7-pin-typed");
    await ops.send({ t: "pin.remove", pinId: sign });
    await pinPane.waitFor({ state: "detached" });
    await notSaved("the pin Old sign. The pin was deleted.").waitFor();
    await shots.take(dm, "fd125-7-pin-deleted");

    await label(ford, run.sceneId, "Ford");
    await pickTool(dm, "Map builder");
    await pickOption(dm, "Map builder", "Builder mode", "Label");
    const labelPane = dm.getByRole("dialog", { name: "Edit label" });
    const openLabel = async () => {
      await clickSquare(dm, 9, 9);
      await labelPane.waitFor();
      await labelPane.getByRole("textbox", { name: "Label text" }).fill("Flooded ford");
    };
    await openLabel();
    await label(ford, run.sceneId, null);
    await labelPane.waitFor({ state: "detached" });
    await notSaved("the label Ford. The label was deleted.").waitFor();

    // Its own Delete says nothing of the kind.
    await label(ford, run.sceneId, "Shallows");
    await openLabel();
    await labelPane.getByRole("button", { name: "Delete", exact: true }).click();
    await pressSettled();
    await labelPane.getByRole("button", { name: /^Delete/ }).last().click();
    await labelPane.waitFor({ state: "detached" });
    await sleep(400);
    assert.equal(await notSaved("the label Shallows").count(), 0);

    // Nor does its own Clear build.
    await label(ford, run.sceneId, "Shallows");
    await openLabel();
    await dm.getByRole("toolbar", { name: "Map builder options" }).getByRole("button", { name: "More options" }).click();
    const more = dm.getByRole("dialog", { name: "More Map builder options" });
    await more.getByRole("button", { name: "Clear build", exact: true }).click();
    await pressSettled();
    assert.equal(await labelPane.count(), 1, "the pane still stands");
    await more.getByRole("button", { name: "Clear build?", exact: true }).click();
    await labelPane.waitFor({ state: "detached" });
    await sleep(400);
    assert.equal(await notSaved("the label Shallows").count(), 0, "cleared by this DM");

    // Nor Clear the build in the scene's settings.
    await label(ford, run.sceneId, "Rapids");
    await openLabel();
    const walls = await openSceneGroup(await panel(dm, "Scenes"), "Walls and movement");
    await walls.getByRole("button", { name: "Clear the build", exact: true }).click();
    await pressSettled();
    assert.equal(await labelPane.count(), 1, "the pane still stands");
    await walls.getByRole("button", { name: /^Clear the build\?/ }).click();
    await labelPane.waitFor({ state: "detached" });
    await sleep(400);
    assert.equal(await notSaved("the label Rapids").count(), 0, "cleared by this DM in the settings");

    // What another DM changed of a label that this one only looked at is no change of theirs.
    await label(ford, run.sceneId, "Shallows");
    await clickSquare(dm, 9, 9);
    await labelPane.waitFor();
    await label(ford, run.sceneId, "Deep water");
    await sleep(400);
    await label(ford, run.sceneId, null);
    await labelPane.waitFor({ state: "detached" });
    await sleep(400);
    assert.equal(await notSaved("the label Deep water").count(), 0, "nothing was typed");

    // Nor does another scene shown by this DM, whose own way out it was. Its deletion under the pane does.
    await ops.send({ t: "scene.create", scene: { id: cave, name: "Cave", bounds: { w: 30, h: 20 } } });
    await pin(cave);
    const show = async (sceneId: string, name: RegExp) => {
      const scenes = await panel(dm, "Scenes");
      await scenes.getByRole("button", { name }).first().click();
      await waitFor("the scene shown", () => dmSocket.you?.sceneId === sceneId || null);
      await sleep(500);
    };
    const home = new RegExp(`^${dmSocket.state!.scenes[run.sceneId]!.name}`);
    await show(cave, /^Cave/);
    await openPin();
    await show(run.sceneId, home);
    await sleep(400);
    assert.equal(await notSaved("the pin Old sign. The pin").count() + (await notSaved("the pin Old sign. The scene").count()), 0, "the DM left it");
    await show(cave, /^Cave/);
    await openPin();
    await ops.send({ t: "scene.delete", sceneId: cave });
    await notSaved("the pin Old sign. The scene was deleted.").waitFor();
    await shots.take(dm, "fd125-7-scene-deleted");
    await waitFor("the DM on another scene", () => dmSocket.you?.sceneId === run.sceneId || null);
    await pickTool(dm, "Select");
  });

  test("la-1. a condition half made on a phone: the browser's Back, the sheet's close, Escape and the header's Back each ask once, and pressed again take the question back", async () => {
    for (const at of PHONES) {
      const size = await setUp(pat, at);
      const sheet = await panel(pat, "Characters");
      await sheet.getByRole("button", { name: "Add a condition" }).tap();
      await sheet.locator('[data-effect-tile="poisoned"]').tap();
      await sheet.getByRole("combobox", { name: "Duration", exact: true }).selectOption("rounds");
      const rounds = sheet.getByRole("textbox", { name: "Rounds", exact: true });
      const ways: [string, () => Promise<unknown>][] = [
        // The number still stands in its field here, as it does over a phone's keyboard.
        ["browser-back", () => pat.evaluate(() => history.back())],
        ["close", () => sheet.getByRole("button", { name: "Close Characters" }).tap()],
        ["escape", () => pat.keyboard.press("Escape")],
        ["header-back", () => sheet.getByRole("button", { name: "Back to Characters" }).tap()],
      ];
      await rounds.fill("7");
      for (const [name, go] of ways) {
        await pressSettled();
        await go();
        await asked(sheet, `la-1 ${name} at ${size}`);
        if (name === "close") await measure(sheet, `la-1 the page that asks at ${size}`);
        await shots.take(pat, `la-1-${name}-${size}`);
        await pressSettled();
        await go();
        await notAsked(sheet);
        assert.equal(await rounds.inputValue(), "7", `${name}: pressed again it closes nothing`);
      }
      await pressSettled();
      await sheet.getByRole("button", { name: "Close Characters" }).tap();
      await asked(sheet, `la-1 at last at ${size}`);
      await pressSettled();
      await sheet.getByRole("button", { name: "Discard", exact: true }).tap();
      await sheet.waitFor({ state: "detached" });
      assert.deepEqual(thorn()!.actor.effects, []);
    }
  });

  test("la-2. beside the DM's side panel another tab and the browser's Back ask, and a click on another creature keeps the form for its own", async () => {
    await setUp(dm, { width: 1440, height: 900, scale: 1 });
    const token = (id: string, name: string, x: number) => ({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name, size: "medium", x, y: 6, elevation: 0, rotation: 0, visibility: "all", disposition: "hostile", hpVisibility: "label", ownerIds: [], actor: { inline: actor } } });
    await ops.send(token(run.goblin, "Goblin", 9));
    await ops.send(token(run.orc, "Orc", 12));
    await waitFor("both on the DM's copy", () => (dmSocket.state?.tokens[run.goblin] && dmSocket.state.tokens[run.orc] ? true : null));
    await clickSquare(dm, 9, 6);
    const side = await panel(dm, "Token");
    await side.getByRole("button", { name: "Add a condition" }).click();
    await side.locator('[data-effect-tile="poisoned"]').click();
    await side.getByRole("combobox", { name: "Duration", exact: true }).selectOption("rounds");
    const rounds = side.getByRole("textbox", { name: "Rounds", exact: true });
    await rounds.fill("7");
    const tab = (name: string) => dm.getByRole("tablist", { name: "Panels" }).getByRole("tab", { name }).click();
    for (const [name, go] of [["tab", () => tab("Initiative")], ["browser-back", () => dm.goBack({ waitUntil: "commit" }).catch(() => null)]] as const) {
      await pressSettled();
      await go();
      await asked(side, `la-2 ${name}`);
      await measure(side, `la-2 ${name}`);
      await shots.take(dm, `la-2-${name}`);
      await pressSettled();
      await side.getByRole("button", { name: "Keep editing" }).click();
      await notAsked(side);
      assert.equal(await rounds.inputValue(), "7");
    }
    await pressSettled();
    await clickSquare(dm, 12, 6);
    await side.locator("[data-creature-heading]").filter({ hasText: "Orc", visible: true }).waitFor();
    assert.equal(await rounds.isVisible(), false);
    assert.equal(await side.getByText("Throw away your changes?").count(), 0, "a click on the map asks nothing");
    await shots.take(dm, "la-2-another-creature");
    await pressSettled();
    await clickSquare(dm, 9, 6);
    await rounds.waitFor();
    assert.equal(await rounds.inputValue(), "7", "and dropped nothing");
    await pressSettled();
    await clickSquare(dm, 12, 6);
    await rounds.waitFor({ state: "hidden" });
    await pressSettled();
    await tab("Initiative");
    await asked(side, "la-2 from another creature");
    await shots.take(dm, "la-2-asks-on-its-own-creature");
    await pressSettled();
    await side.getByRole("button", { name: "Discard", exact: true }).click();
    await dm.getByRole("tabpanel", { name: "Initiative" }).waitFor();
    assert.deepEqual(dmSocket.state!.tokens[run.goblin]!.actor, { inline: { ...actor } });
  });

  test("la-3. the other forms of the panels ask in their own place, whole and in line at every size", async () => {
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { folder: "Act one" } });
    const forms: [panel: string, name: string, fill: (root: Locator) => Promise<unknown>][] = [
      ["Scenes", "folder", async (root) => {
        await root.getByRole("button", { name: "Rename folder" }).click();
        await root.getByRole("textbox", { name: "Folder name" }).fill("Act two");
      }],
      ["Time", "clock", (root) => root.locator('input[type="time"]').fill("09:15")],
      ["Monsters", "monster", async (root) => {
        await root.getByRole("searchbox", { name: "Search monsters" }).fill("ogre");
        await root.getByRole("button", { name: /^Ogre\b/ }).first().click();
        await root.getByRole("button", { name: "How many plus 1" }).click();
      }],
      ["Menu", "password", async (root) => {
        await root.getByRole("button", { name: /^Members/ }).click();
        await openGroup(root, "Player password");
        await root.getByRole("textbox", { name: "New player password" }).fill("three words here");
      }],
    ];
    for (const at of [{ width: 1440, height: 900, scale: 1 }, ...PHONES]) {
      const size = await setUp(dm, at);
      if (at.width >= 900) await dm.getByRole("tablist", { name: "Panels" }).waitFor();
      for (const [title, name, fill] of forms) {
        const root = await panel(dm, title);
        await fill(root);
        await pressSettled();
        // The smaller phone leaves a panel's first page by All panels, which leads to the list.
        const list = root.getByRole("button", { name: "All panels" });
        const toList = at.width < 390 && (await list.count()) > 0;
        if (toList) await list.click();
        else if (at.width < 900) await root.getByRole("button", { name: `Close ${title}` }).click();
        else await dm.getByRole("tablist", { name: "Panels" }).getByRole("tab", { name: "Initiative" }).click();
        await asked(root, `la-3 ${name} at ${size}`);
        await measure(root, `la-3 ${name} at ${size}`);
        await shots.take(dm, `la-3-${name}-${size}`);
        await pressSettled();
        await root.getByRole("button", { name: "Discard", exact: true }).click();
        await root.waitFor({ state: "hidden" });
        if (toList) await dm.getByRole("button", { name: "Close Panels" }).click();
      }
    }
    await setUp(dm, { width: 1440, height: 900, scale: 1 });
    await dm.getByRole("tablist", { name: "Panels" }).waitFor();
  });

  test("la-4. a lower panel that a short window hides comes up for its question, and two forms on one creature have their turns", async () => {
    await setUp(dm, { width: 1440, height: 900, scale: 1 });
    const goblin = dm.getByRole("dialog", { name: "Goblin actions" });
    await waitFor("the goblin selected", async () => {
      if (!(await goblin.isVisible())) await clickSquare(dm, 9, 6);
      return (await goblin.isVisible()) || null;
    });
    await panel(dm, "Initiative");
    await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
    await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
    const lower = dm.locator('[data-pane-panel="token"]');
    await lower.getByRole("button", { name: "Add a condition" }).click();
    await lower.locator('[data-effect-tile="poisoned"]').click();
    await lower.getByRole("combobox", { name: "Duration", exact: true }).selectOption("rounds");
    await openGroup(lower, "Uses and rest");
    await lower.getByRole("button", { name: "Short Rest…" }).click();
    await lower.getByRole("textbox", { name: "HP regained from Hit Point Dice" }).fill("6");
    await dm.setViewportSize({ width: 1440, height: 460 });
    await lower.waitFor({ state: "hidden" });
    await pressSettled();
    await dm.goBack({ waitUntil: "commit" }).catch(() => null);
    await lower.getByText("Throw away your changes?", { exact: true }).waitFor();
    await shots.take(dm, "la-4-the-lower-panel-asks");
    await asked(lower, "la-4 the first form");
    await pressSettled();
    await lower.getByRole("button", { name: "Discard", exact: true }).click();
    await pressSettled();
    await asked(lower, "la-4 the second form");
    await measure(lower, "la-4 the lower panel in the upper place");
    await pressSettled();
    await lower.getByRole("button", { name: "Discard", exact: true }).click();
    await dm.locator('[data-pane-panel="tracker"]').waitFor();
    await lower.waitFor({ state: "hidden" });
    await dm.setViewportSize({ width: 1440, height: 900 });
    await lower.waitFor();
    assert.equal(await lower.getByText("Throw away your changes?").count(), 0);
    await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
    await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
    await lower.waitFor({ state: "detached" });
  });

  test("la-5. a monster picked in the room search asks over the card that shows, and lands once Discard answers", async () => {
    await setUp(dm, { width: 1440, height: 900, scale: 1 });
    await dm.getByRole("tablist", { name: "Panels" }).waitFor();
    const monsters = await panel(dm, "Monsters");
    await monsters.getByRole("searchbox", { name: "Search monsters" }).fill("ogre");
    await monsters.getByRole("button", { name: /^Ogre\b/ }).first().click();
    await monsters.getByRole("button", { name: "How many plus 1" }).click();
    const search = async (words: string, row: RegExp) => {
      await pressSettled();
      await dm.locator('[data-search-open="bar"]').filter({ visible: true }).first().click();
      const sheet = dm.locator("[data-search-sheet]");
      await sheet.locator("[data-search-field]").fill(words);
      await sheet.locator("[data-search-row]").filter({ hasText: row }).first().waitFor();
      await pressSettled();
      await sheet.locator("[data-search-row]").filter({ hasText: row }).first().click();
      await sheet.waitFor({ state: "detached" });
    };
    await search("goblin warrior", /^Goblin Warrior/);
    await asked(monsters, "la-5 over the card");
    assert.ok(await dm.getByRole("heading", { name: "Ogre", level: 2 }).first().isVisible(), "the card stands under its question");
    await shots.take(dm, "la-5-search-asks");
    await pressSettled();
    await monsters.getByRole("button", { name: "Discard", exact: true }).click();
    await dm.getByRole("heading", { name: "Goblin Warrior", level: 2 }).first().waitFor();
    await dm.getByRole("button", { name: "Back to Monsters" }).click();
  });

  test("la-6. a companion taken from Pat under a Ready trigger: Pat is told what was not saved, and every way out of Initiative is free", async () => {
    const sparky = uuidv7();
    await ops.send({ t: "token.create", token: { id: sparky, sceneId: run.sceneId, kind: "npc", name: "Sparky", size: "small", x: 4, y: 6, elevation: 0, rotation: 0, visibility: "all", disposition: "ally", hpVisibility: "label", companion: { of: run.thorn, turn: "shared" }, actor: { inline: actor } } } as never);
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), characterId: run.thorn, value: 15 }] } as never);
    const owners = (ownerIds: string[]) => ops.send({ t: "character.update", characterId: run.thorn, patch: { ownerIds } } as never);
    const trigger = (sheet: Locator) => sheet.getByRole("textbox", { name: "Trigger for the Ready action" });
    for (const at of PHONES) {
      const size = await setUp(pat, at);
      const sheet = await panel(pat, "Initiative");
      const options = sheet.getByRole("button", { name: "Sparky options" });
      await options.click();
      await trigger(sheet).fill("if the door opens");
      // Shut, as the finding had it: the form waits out of sight.
      await pressSettled();
      await options.click();
      await trigger(sheet).waitFor({ state: "hidden" });
      await owners([]);
      await toast(pat, "Not saved: the Ready trigger for Sparky. The creature is no longer yours.").waitFor();
      assert.equal(await options.count(), 0, "no options to open");
      await shots.take(pat, `la-6-told-${size}`);
      await pressSettled();
      if (at === PHONES[0]) await sheet.getByRole("button", { name: "Close Initiative" }).click();
      else await pat.goBack({ waitUntil: "commit" }).catch(() => null);
      await sheet.waitFor({ state: "hidden" });
      assert.equal(await pat.getByText("Throw away your changes?").count(), 0, `${size}: nothing asks`);
      await owners([run.patId]);
      await waitFor("Thorn is Pat's again", () => (patSocket.state?.characters[run.thorn]?.ownerIds?.includes(run.patId) ? true : null));
    }
    await ops.send({ t: "encounter.end" } as never);
    await ops.send({ t: "token.delete", tokenId: sparky } as never);
  });

  /** Lets the map image's upload that is held go on, and its later tries too. `drop` ends one the page gave up. */
  let go: () => void = () => {};
  let drop: () => void = () => {};
  let holding = false;
  const holdUploads = () =>
    dmContext.route(/\/assets\?kind=map/, async (route) => {
      if (!holding) return route.continue();
      const on = await new Promise<boolean>((done) => {
        go = () => done(true);
        drop = () => done(false);
      });
      holding = false;
      await (on ? route.continue() : route.abort().catch(() => {}));
    });
  const image = (shade: number) => sharp({ create: { width: 1500, height: 1000, channels: 3, background: { r: shade, g: 90, b: 70 } } }).png().toBuffer();
  const pick = async (scenes: Locator, name: string, shade: number) => {
    const group = await openSceneGroup(scenes, "Map image");
    const opens = group.getByRole("button", { name: /^(Add a|Replace) map image…$/ });
    if ((await opens.count()) > 0) await opens.click();
    holding = true;
    await group.locator('input[type="file"]').first().setInputFiles({ name, mimeType: "image/png", buffer: await image(shade) });
    await group.getByText("Uploading…").first().waitFor();
    return group;
  };

  test("kf-7. a map image on its way goes on as a tablet is turned, and with the panel closed it says that it is in", async () => {
    await dm.setViewportSize({ width: 1180, height: 820 });
    await holdUploads();
    await pick(await panel(dm, "Scenes"), "crypt_30x20.png", 40);
    await dm.setViewportSize({ width: 820, height: 1180 });
    await dm.getByRole("tablist", { name: "Panels" }).waitFor({ state: "detached" });
    const sheet = await panel(dm, "Scenes");
    await (await openSceneGroup(sheet, "Map image")).getByText("Uploading…").first().waitFor();
    await shots.take(dm, "kf-7-turned");
    const held = dmSocket.state!.scenes[run.sceneId]!.map?.assetId;
    go();
    const first = await waitFor("the image on the scene", () => {
      const now = dmSocket.state!.scenes[run.sceneId]!.map?.assetId;
      return now !== undefined && now !== held ? now : null;
    });
    await pressSettled();
    const again = await panel(dm, "Scenes");
    await pick(again, "crypt_30x20.png", 160);
    await again.getByRole("button", { name: "Close Scenes" }).click();
    await again.waitFor({ state: "hidden" });
    go();
    await waitFor("the second image on the scene", () => (dmSocket.state!.scenes[run.sceneId]!.map?.assetId !== first ? true : null));
    await toast(dm, "has its map image.").waitFor();
    await shots.take(dm, "kf-7-in-with-the-panel-shut");
    await dmContext.unroute(/\/assets\?kind=map/);
  });

  test("kf-8. Cancel stops a map image on its way, and a phase added with its group folded meanwhile says that it is in", async () => {
    await holdUploads();
    const mapId = () => dmSocket.state!.scenes[run.sceneId]!.map?.assetId;
    const held = mapId();
    for (const at of PHONES) {
      const label = await setUp(dm, at);
      const group = await pick(await panel(dm, "Scenes"), "crypt_30x20.png", 200);
      const cancel = group.getByRole("button", { name: "Cancel", exact: true });
      await cancel.scrollIntoViewIfNeeded();
      // A spinner's box is wider as it turns.
      await dm.evaluate(() => {
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = 0;
        }
      });
      await measure(group, `kf-8 Cancel over an upload, ${label}`);
      await shots.take(dm, `kf-8-cancel-${label}`);
      await cancel.click();
      await group.getByText("Uploading…").first().waitFor({ state: "detached" });
      drop();
      await pressSettled();
    }
    assert.equal(mapId(), held, "the map is the one from before");
    await setUp(dm, { width: 1180, height: 820, scale: 1 });
    await dm.getByRole("tablist", { name: "Panels" }).waitFor();
    const scenes = await panel(dm, "Scenes");
    const group = await openSceneGroup(scenes, "Map image");
    const phases = group.getByRole("region", { name: "Map phases" }).or(group.locator("section").filter({ has: dm.getByRole("heading", { name: "Map phases" }) })).first();
    holding = true;
    await phases.locator('input[type="file"]').first().setInputFiles({ name: "Flooded.png", mimeType: "image/png", buffer: await image(220) });
    await phases.getByRole("button", { name: "Cancel", exact: true }).waitFor();
    await pressSettled();
    await sceneGroupFold(scenes, "Map image").click();
    await phases.waitFor({ state: "hidden" });
    go();
    await toast(dm, "has a new map phase, Flooded.").waitFor();
    await waitFor("the new phase in the room", () => dmSocket.state!.scenes[run.sceneId]!.phases?.at(-1)?.name === "Flooded" || null);
    await shots.take(dm, "kf-8-phase-in-with-its-group-folded");
    await dmContext.unroute(/\/assets\?kind=map/);
  });

  test("kf-9. a number typed in New scene and then Create tapped, which takes no focus on an iPhone, makes the scene that wide", async () => {
    await setUp(dm, PHONES[0]);
    const before = new Set(Object.keys(dmSocket.state!.scenes));
    const sheet = await panel(dm, "Scenes");
    await openNewScene(sheet);
    // The widest way's own fields stand unseen under the ones that show, to keep their room.
    const across = sheet.getByRole("textbox", { name: "Squares across", exact: true });
    await across.fill("12");
    // Chrome gives a tapped button the focus, so the tap comes without the press that does.
    const create = sheet.getByRole("button", { name: "Create", exact: true });
    await create.dispatchEvent("mouseup");
    await create.dispatchEvent("click", { detail: 1 });
    const made = await waitFor("the new scene", () => Object.values(dmSocket.state!.scenes).find((s) => !before.has(s.id)) ?? null);
    assert.equal(made.bounds.w, 12);
  });

  test("kf-10. everything measured stands within 1 px, and no page logged an error", () => {
    assert.deepEqual(off, []);
    assert.deepEqual([...dmConsole.errors, ...patConsole.errors], []);
  });
});
