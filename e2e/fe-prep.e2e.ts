import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { JournalPage } from "#shared/model.ts";
import { ConsoleWatch, openPage, OpSocket, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { asksClear, focusedName, panelIn, PAST, PHONE, sweep, SWEEP, twice, WIDE } from "./helpers/panelSweep.ts";
import { addSound, soundView } from "./soundRoom.ts";

/**
 * The panels a DM prepares from, Journal, Sound and Monsters, and a player's
 * handouts in the Library (steps `fe11prep-`), on the real server serving the
 * production build. For each panel:
 *
 * - its list, its pages, its forms and its questions line up at 1440 x 900,
 *   390 x 844 and 320 x 568, at 100% and 130%, with every control 44 px or
 *   more
 * - the second tap of a double tap does nothing where one thing takes
 *   another's place
 * - focus stays with what it is on, or goes back to what opened a dialog
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and six, one
 * file after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 106;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-prep-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let context: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = { roomId: "", password: "", roomName: `E2E prep ${new Date().toISOString().slice(0, 19)}`, rumors: uuidv7(), map: uuidv7(), letter: uuidv7(), tavern: uuidv7(), lurker: uuidv7(), sounds: {} as Record<string, string> };
const LONG = "What the ferryman of the old mill said at night";

const button = (at: Locator, name: string): Locator => at.getByRole("button", { name, exact: true });
const playlistNow = () => dmSocket.state!.playlists?.[run.tavern];
const pageNow = (id: string): JournalPage | undefined => dmSocket.state!.journal[id];

/** A panel on a page opened anew at this size. */
async function reopenAt(panel: string, size: { width: number; height: number }, scale = 1): Promise<Locator> {
  await dm.setViewportSize({ width: size.width, height: size.height });
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  return panelIn(dm, panel);
}

/** Waits for the focus on the control with this name. */
async function focusIs(want: string | RegExp, when: string): Promise<void> {
  let last = "";
  await waitFor(`focus ${when}`, async () => {
    last = await focusedName(dm);
    return (typeof want === "string" ? last === want : want.test(last)) || null;
  }).catch(() => assert.fail(`focus ${when} is on ${JSON.stringify(last)}, not ${want}`));
}

/** Rows each as high as their own words, which the sweep of a list names. */
const ownHeights = (line: string): boolean => /: kind-height [\d.]+ px, /.test(line);
/** A choice over the whole line centers each word in its share, so with the last one picked no word starts at the edge. */
const sharedOut = (line: string): boolean => /\[radiogroup\] "[^"]+" words at [\d.]+ past its padding/.test(line);

describe("fe-prep: the panels a DM prepares from", { timeout: 900_000 }, () => {
  before(async () => {
    // startServer passes this process's environment on.
    process.env.ROOM_SOUND = "1";
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1", args: ["--autoplay-policy=no-user-gesture-required"] });
    context = await browser.newContext({ viewport: WIDE, reducedMotion: "reduce" });
    dm = await context.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(context, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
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

  test("fe11prep-0. a room with three journal pages, two of them in a folder", async () => {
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
    const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "journal.create", page: { id: run.rumors, title: "Rumors", access: "all", blocks: [{ id: "bridgeblock1", text: "The bridge is out." }, { id: "ferrymanblok", text: "The ferryman took the planks.", secret: true }] } });
    await ops.send({ t: "journal.create", page: { id: run.map, title: "Old map", folder: "Lore", access: "dm", blocks: [{ id: "fadedmapblok", text: "A faded map of the crypt." }] } });
    await ops.send({ t: "journal.create", page: { id: run.letter, title: LONG, folder: "Lore", access: "all", blocks: [] } });
    await waitFor("the pages", () => (pageNow(run.letter) ? true : null));
  });

  test("fe11prep-1. the journal's list, a page, its questions and its editor line up at every size", async () => {
    const lines: string[] = [];
    for (const { at, scale, ...size } of SWEEP) {
      const panel = await reopenAt("Journal", size, scale);
      const see = async (what: string, box: Locator) => {
        lines.push(...(await sweep(box, scale, `${at} ${what}`)).filter((line) => !ownHeights(line) && !sharedOut(line)));
        await shots.take(dm, `fe11prep-journal-${what}-${at}`);
      };
      await button(panel, "New page…").waitFor();
      const folder = panel.getByRole("button", { name: /^Lore/ });
      if ((await folder.getAttribute("aria-expanded")) === "false") await folder.click();
      const list = button(panel, "New page…").locator("xpath=ancestor::*[@data-column][last()]");
      await see("list", list);
      await panel.getByRole("button", { name: /^Rumors/ }).click();
      const page = panel.getByRole("article");
      await page.getByText("The bridge is out.").waitFor();
      await dm.waitForTimeout(PAST);
      lines.push(...(await asksClear(button(page, "Delete page…"), panel.getByRole("group", { name: "Delete Rumors?" }), `${at} journal`)));
      await see("page", page);
      await button(page, "Cancel").click();
      await button(page, "Edit").click();
      const editor = dm.getByRole("dialog", { name: "Edit Rumors" });
      await editor.getByLabel("Secret 2").waitFor();
      await see("editor", editor);
      await editor.getByLabel("Title").fill("Rumors at the ford");
      await editor.getByRole("radio", { name: "One player" }).click();
      await button(editor, "Add text").scrollIntoViewIfNeeded();
      const [text, secret] = [(await button(editor, "Add text").boundingBox())!, (await button(editor, "Add a secret").boundingBox())!];
      if (Math.abs(text.y - secret.y) > 1 && Math.abs(text.x - secret.x) > 1) lines.push(`${at} editor: Add a secret starts its line ${(secret.x - text.x).toFixed(1)} px aside of Add text`);
      await button(editor, "Cancel").click();
      await button(editor, "Discard").waitFor();
      await see("discard", editor);
      await dm.waitForTimeout(PAST);
      await button(editor, "Discard").click();
      await editor.waitFor({ state: "detached" });
    }
    assert.deepEqual(lines, []);
  });

  test("sp-2. a new journal page has its title and folder on one line and its text whole in view, at 1440 x 900 and 390 x 844", async () => {
    for (const size of [{ width: 1440, height: 900 }, PHONE]) {
      const at = `${size.width} x ${size.height}`;
      const panel = await reopenAt("Journal", size);
      await button(panel, "New page…").click();
      const editor = dm.getByRole("dialog", { name: "New page" });
      const [title, folder, text, save] = await Promise.all([editor.getByLabel("Title"), editor.getByLabel("Folder"), editor.getByLabel("Text 1"), button(editor, "Save")].map(async (field) => (await field.boundingBox())!));
      assert.ok(Math.abs(title!.y - folder!.y) <= 1 && folder!.x > title!.x + title!.width, `${at}: the folder stands ${folder!.y - title!.y} px under the title`);
      assert.ok(text!.y + text!.height <= save!.y, `${at}: the text field ends ${text!.y + text!.height - save!.y} px past the top of Save`);
      await button(editor, "Cancel").click();
      await editor.waitFor({ state: "detached" });
    }
  });

  test("fe11prep-2. in the journal, the second tap of a double tap opens no editor, turns no secret back, moves and deletes nothing", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width} px`;
      const panel = await reopenAt("Journal", size);
      await twice(panel.getByRole("button", { name: /^Rumors/ }));
      const page = panel.getByRole("article");
      await page.waitFor();
      await dm.waitForTimeout(400);
      assert.equal(await dm.locator("dialog[open]").filter({ has: dm.getByLabel("Title") }).count(), 0, `${at}: a row's second tap opened the editor`);

      const revealed = () => pageNow(run.rumors)!.blocks[1]!.secret!.revealed;
      await twice(button(page, "Reveal"));
      await waitFor("the secret revealed", () => revealed() || null);
      await dm.waitForTimeout(500);
      assert.equal(revealed(), true, `${at}: two taps hid it again`);
      await dm.waitForTimeout(PAST);
      await twice(button(page, "Hide"));
      await waitFor("the secret hidden", () => !revealed() || null);
      await dm.waitForTimeout(500);
      assert.equal(revealed(), false, `${at}: two taps on Hide showed the secret to players`);

      await dm.waitForTimeout(PAST);
      await twice(button(page, "Delete page…"));
      await panel.getByRole("group", { name: "Delete Rumors?" }).waitFor();
      await dm.waitForTimeout(500);
      assert.ok(pageNow(run.rumors), `${at}: two taps deleted the page`);
      await button(page, "Cancel").click();
      await focusIs("Delete page…", "after Cancel");

      await button(page, "Edit").click();
      const editor = dm.getByRole("dialog", { name: "Edit Rumors" });
      const texts = () => editor.locator("textarea").evaluateAll((all) => all.map((t) => (t as unknown as { value: string }).value.split(" ")[1]));
      assert.deepEqual(await texts(), ["bridge", "ferryman"]);
      await twice(button(editor, "Move block 1 down"));
      await dm.waitForTimeout(500);
      assert.deepEqual(await texts(), ["ferryman", "bridge"], `${at}: two taps moved a block back, or another one`);
      await twice(button(editor, "Delete block 1"));
      await dm.waitForTimeout(300);
      assert.equal((await texts()).length, 2, `${at}: two taps deleted a block`);
      await dm.waitForTimeout(PAST);

      // Cancel and Keep editing stand on one spot, and so do Save and Discard.
      await twice(button(editor, "Cancel"));
      await button(editor, "Keep editing").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await button(editor, "Discard").count(), 1, `${at}: the question went with the second tap`);
      await dm.waitForTimeout(PAST);
      await twice(button(editor, "Keep editing"));
      await button(editor, "Save").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await button(editor, "Discard").count(), 0, `${at}: the second tap asked again`);
      await dm.waitForTimeout(PAST);
      await button(editor, "Cancel").click();
      await dm.waitForTimeout(PAST);
      await button(editor, "Discard").click();
      await editor.waitFor({ state: "detached" });
      await focusIs("Edit", "after the editor");
      assert.deepEqual(pageNow(run.rumors)!.blocks.map((b) => b.text.split(" ")[1]), ["bridge", "ferryman"]);
    }
  });

  test("fe11prep-3. in the journal's editor, keys on an arrow go with the block, and an arrow at the end of its way keeps the focus", async () => {
    // Add the date stands in the editor while a clock runs.
    await ops.send({ t: "clock.start", id: uuidv7(), at: 2 * 86_400 + 20 * 3_600, shown: false, calendar: { kind: "days" } });
    const panel = await reopenAt("Journal", WIDE);
    await panel.getByRole("button", { name: /^Rumors/ }).click();
    await button(panel, "Edit").click();
    const editor = dm.getByRole("dialog", { name: "Edit Rumors" });
    await button(editor, "Move block 1 down").focus();
    await dm.keyboard.press("Enter");
    await focusIs("Move block 2 down", "after the way down");
    await dm.waitForTimeout(PAST);
    await dm.keyboard.press("Enter");
    await focusIs("Move block 2 down", "at the end of its way");
    // Two presses, the first of which asks, take a block away, and the next one's bin has the focus, then Add text.
    for (const after of ["Delete block 1", "Add text"]) {
      await button(editor, "Delete block 1").focus();
      await dm.waitForTimeout(PAST);
      await dm.keyboard.press("Enter");
      await dm.waitForTimeout(PAST);
      await dm.keyboard.press("Enter");
      await focusIs(after, "after a block is gone");
    }
    // What is typed right after goes into the new box, for the date under its heading. On the button, each space would add one more.
    for (const [add, label, over] of [["Add a secret", "Secret 1", ""], ["Add text", "Text 2", ""], ["Add the date", "Text 3", "### Day 3, 8:00 PM\n"]] as const) {
      await button(editor, add).focus();
      await dm.keyboard.press("Enter");
      await dm.keyboard.type("Under the old mill");
      assert.equal(await editor.getByRole("textbox", { name: label, exact: true }).inputValue(), `${over}Under the old mill`);
    }
    assert.equal(await editor.getByRole("textbox", { name: /^(Secret|Text) \d$/ }).count(), 3);
    await dm.keyboard.press("Escape");
    await dm.waitForTimeout(PAST);
    await button(editor, "Discard").click();
    await editor.waitFor({ state: "detached" });
    await ops.send({ t: "clock.stop" });
  });

  /** The playlist maker's window, by its title. */
  const maker = (name: string): Locator => dm.getByRole("dialog", { name, exact: true }).filter({ has: dm.locator("[data-music-maker]") });
  /** Opens an effect's page from the board's Edit. */
  async function soundPage(panel: Locator, name: string): Promise<void> {
    const effects = panel.getByRole("heading", { name: "Effects", exact: true }).locator("xpath=ancestor::section[1]");
    if ((await button(effects, "Edit").count()) > 0) await button(effects, "Edit").click();
    await dm.waitForTimeout(PAST);
    await effects.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await panel.getByRole("textbox", { name: "Name" }).waitFor();
  }

  test("fe11prep-4. Sound's two views, a sound's page and the playlist maker line up at every size, with their questions", async () => {
    for (const [name, use, ms] of [["Road", "music", 240_000], ["The long march to the drowned citadel", "music", 241_000], ["March", "music", 242_000], ["Quiet harbor", "music", 243_000], ["Rain", "loop", 3_000], ["Thunder", "effect", 1_000]] as const) {
      run.sounds[name] = await addSound({ context, origin: server.origin, roomId: run.roomId, ops, id: uuidv7(), name, use, ms });
    }
    const order = [run.sounds.Road!, run.sounds["The long march to the drowned citadel"]!];
    await ops.send({ t: "playlist.create", id: run.tavern, name: "Tavern night", sounds: order, repeat: "all", fade: 5 });
    await ops.send({ t: "music.play", run: uuidv7(), playlistId: run.tavern, order, index: 0, repeat: "all", fade: 5 });
    await waitFor("the playlist", () => playlistNow() ?? null);
    const lines: string[] = [];
    for (const { at, scale, ...size } of SWEEP) {
      const panel = await reopenAt("Sound", size, scale);
      const see = async (what: string, box: Locator) => {
        lines.push(...(await sweep(box, scale, `${at} ${what}`)).filter((line) => !ownHeights(line) && !sharedOut(line)));
        await shots.take(dm, `fe11prep-sound-${what}-${at}`);
      };
      const next = panel.getByRole("button", { name: /^Up next/ });
      await next.waitFor();
      if ((await next.getAttribute("aria-expanded")) === "false") await next.click();
      await panel.getByRole("list", { name: "Up next" }).waitFor();
      await see("now", panel.locator('[data-sound-view="now"]'));
      await soundPage(panel, "Thunder");
      await dm.waitForTimeout(PAST);
      const question = panel.getByRole("group", { name: "Delete Thunder?" });
      lines.push(...(await asksClear(button(panel, "Delete sound…"), question, `${at} sound`)));
      await see("page", button(panel, "Delete sound…").locator("xpath=ancestor::*[@data-column][last()]"));
      await button(question, "Cancel").click();
      await dm.getByRole("button", { name: /^Back to Sound/ }).first().click();
      await soundView(panel, "Library").click();
      await panel.getByRole("searchbox", { name: "Search music" }).waitFor();
      await see("library", panel.locator("[data-music-library]"));
      await panel.getByRole("list", { name: "Playlists" }).getByRole("button", { name: /^Tavern night/ }).click();
      const win = maker("Tavern night");
      await win.waitFor();
      await see("maker", win);
      const add = win.getByRole("tab", { name: "Add tracks" });
      if ((await add.count()) > 0) {
        await add.click();
        await win.getByRole("searchbox", { name: "Search music" }).waitFor();
        await see("maker-add", win);
      }
      await dm.waitForTimeout(PAST);
      await button(win, "Add March").click();
      await dm.waitForTimeout(PAST);
      await button(win, "Cancel").click();
      await button(win, "Discard").waitFor();
      await see("maker-discard", win);
      await dm.waitForTimeout(PAST);
      await button(win, "Discard").click();
      await win.waitFor({ state: "detached" });
    }
    assert.deepEqual(lines, []);
  });

  test("fe11prep-5. in Sound, the second tap of a double tap adds no second track, takes none out, deletes nothing and answers no question", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width} px`;
      const panel = await reopenAt("Sound", size);
      await soundView(panel, "Library").click();
      await twice(panel.getByRole("list", { name: "Playlists" }).getByRole("button", { name: /^Tavern night/ }));
      const win = maker("Tavern night");
      await win.waitFor();
      const tab = async (name: RegExp) => {
        const one = win.getByRole("tab", { name });
        if ((await one.count()) > 0) await one.click();
      };
      const tracks = () => win.getByRole("list", { name: "Tracks in order" }).locator("[data-music-row-name]").allTextContents();
      await tab(/^Tracks/);
      assert.equal((await tracks()).length, 2);
      await tab(/^Add tracks/);
      await dm.waitForTimeout(PAST);
      await twice(button(win, "Add March"));
      await tab(/^Tracks/);
      await dm.waitForTimeout(500);
      assert.deepEqual((await tracks()).slice(2), ["March"], `${at}: two taps added a second track`);
      await dm.waitForTimeout(PAST);
      const [, next, last] = await tracks();
      await twice(button(win, "Take Road out of Tavern night"));
      await dm.waitForTimeout(500);
      assert.deepEqual(await tracks(), [next, last], `${at}: two taps take one track out, not the next one too`);
      await dm.waitForTimeout(PAST);
      await twice(button(win, "Delete playlist…"));
      const question = win.getByRole("group", { name: "Delete Tavern night?" });
      await question.waitFor();
      await dm.waitForTimeout(500);
      assert.ok(playlistNow(), `${at}: two taps deleted the playlist`);
      await button(question, "Cancel").click();
      await focusIs("Delete playlist…", "after Cancel");
      await dm.waitForTimeout(PAST);
      await twice(button(win, "Cancel"));
      await button(win, "Keep editing").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await button(win, "Discard").count(), 1, `${at}: the question went with the second tap`);
      await dm.waitForTimeout(PAST);
      await twice(button(win, "Keep editing"));
      await button(win, "Save").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await button(win, "Discard").count(), 0, `${at}: the second tap asked again`);
      await dm.waitForTimeout(PAST);
      await button(win, "Cancel").click();
      await dm.waitForTimeout(PAST);
      await button(win, "Discard").click();
      await win.waitFor({ state: "detached" });
      await focusIs(/^Tavern night/, "after the maker");
      assert.equal(playlistNow()!.sounds.length, 2, `${at}: the playlist changed`);

      await soundView(panel, "Now playing").click();
      await soundPage(panel, "Thunder");
      await dm.waitForTimeout(PAST);
      await twice(button(panel, "Delete sound…"));
      await panel.getByRole("group", { name: "Delete Thunder?" }).waitFor();
      await dm.waitForTimeout(500);
      assert.ok(dmSocket.state!.sounds?.[run.sounds.Thunder!], `${at}: two taps deleted the sound`);
    }
    await ops.send({ t: "music.stop" });
  });

  /** A creature with one of each kind of line, so every part of its page and its editor shows. */
  const LURKER = {
    size: "large", type: "Monstrosity", alignment: "Unaligned", ac: 14, initiative: 2,
    hp: { average: 22, formula: "4d10" }, speed: "30 ft., Climb 30 ft.",
    abilities: { str: { score: 16, save: 3 }, dex: { score: 14, save: 2 }, con: { score: 10, save: 0 }, int: { score: 3, save: -4 }, wis: { score: 12, save: 1 }, cha: { score: 5, save: -3 } },
    skills: "Stealth +4", vulnerabilities: "", resistances: "", immunities: "", gear: "", senses: "Darkvision 60 ft.", passivePerception: 11, languages: "None", cr: "2", xp: 450,
    traits: [{ name: "Amphibious", text: "The lurker breathes air and water." }, { name: "Damp", text: "It drips." }],
    actions: [{ name: "Bite", text: "Melee Attack Roll: +5, reach 5 ft. Hit: 10 (2d6 + 3) Piercing damage." }],
    bonusActions: [], reactions: [], legendaryActions: [],
  } as const;
  const lurkerNow = () => dmSocket.state!.monsters[run.lurker];
  const LURKER_ROW = /^Lurker of the drowned vault/;

  test("fe11prep-6. Monsters' list, a monster's page and its editor line up at every size, with their questions", async () => {
    await ops.send({ t: "monster.create", monster: { ...structuredClone(LURKER), id: run.lurker, name: "Lurker of the drowned vault" } as never });
    await waitFor("the monster", () => lurkerNow() ?? null);
    const lines: string[] = [];
    for (const { at, scale, ...size } of SWEEP) {
      const panel = await reopenAt("Monsters", size, scale);
      const see = async (what: string, box: Locator) => {
        lines.push(...(await sweep(box, scale, `${at} ${what}`)).filter((line) => !ownHeights(line) && !sharedOut(line)));
        await shots.take(dm, `fe11prep-monsters-${what}-${at}`);
      };
      // A short list, so the measure ends.
      await panel.getByRole("searchbox", { name: "Search monsters" }).fill("lurker");
      await panel.getByRole("heading", { name: /^SRD 5\.2\.1 \(\d+ of \d+\)$/ }).waitFor();
      await see("list", button(panel, "New monster…").locator("xpath=ancestor::*[@data-column][last()]"));
      await panel.getByRole("button", { name: LURKER_ROW }).click();
      await dm.waitForTimeout(PAST);
      const question = panel.getByRole("group", { name: "Delete Lurker of the drowned vault?" });
      lines.push(...(await asksClear(button(panel, "Delete monster…"), question, `${at} monster`)));
      await see("page", button(panel, "Delete monster…").locator("xpath=ancestor::*[@data-column][last()]"));
      await button(question, "Cancel").click();
      await button(panel, "Edit").click();
      const editor = dm.getByRole("dialog", { name: "Edit Lurker of the drowned vault" });
      await editor.waitFor();
      await button(editor, "Paste a stat block").click();
      await editor.getByRole("textbox", { name: "Stat block text" }).waitFor();
      await see("editor", editor);
      await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Vault lurker");
      await button(editor, "Cancel").click();
      await button(editor, "Discard").waitFor();
      await see("editor-discard", editor);
      await dm.waitForTimeout(PAST);
      await button(editor, "Discard").click();
      await editor.waitFor({ state: "detached" });
    }
    assert.deepEqual(lines, []);
  });

  test("fe11prep-7. in Monsters, the second tap of a double tap presses nothing on the page a row opened, deletes nothing and answers no question, and the editor's lines keep the focus", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width} px`;
      const panel = await reopenAt("Monsters", size);
      await panel.getByRole("searchbox", { name: "Search monsters" }).fill("lurker");
      await twice(panel.getByRole("button", { name: LURKER_ROW }));
      await button(panel, "Edit").waitFor();
      await dm.waitForTimeout(500);
      assert.equal(await dm.locator("dialog[open]:not([data-rvtt-sheet])").count(), 0, `${at}: a row's second tap opened something on the page`);
      assert.equal(await panel.getByRole("group", { name: /^Delete / }).count(), 0, `${at}: a row's second tap asked to delete`);

      await twice(button(panel, "Delete monster…"));
      await panel.getByRole("group", { name: "Delete Lurker of the drowned vault?" }).waitFor();
      await dm.waitForTimeout(500);
      assert.ok(lurkerNow(), `${at}: two taps deleted the monster`);
      await button(panel, "Cancel").click();
      await focusIs("Delete monster…", "after Cancel");

      await button(panel, "Edit").click();
      const editor = dm.getByRole("dialog", { name: "Edit Lurker of the drowned vault" });
      await editor.waitFor();
      const traits = () => editor.getByRole("textbox", { name: /^Traits \d+, name$/ }).count();
      assert.equal(await traits(), 2);
      await twice(button(editor, "Remove Traits 1"));
      await dm.waitForTimeout(500);
      assert.equal(await traits(), 2, `${at}: two taps took a trait out`);
      await dm.waitForTimeout(PAST);
      await button(editor, "Remove Traits 1").focus();
      await dm.keyboard.press("Enter");
      await dm.waitForTimeout(PAST);
      await dm.keyboard.press("Enter");
      await waitFor("a trait gone", async () => ((await traits()) === 1 ? true : null));
      await focusIs("Remove Traits 1", "after a trait is gone");

      await dm.waitForTimeout(PAST);
      await twice(button(editor, "Cancel"));
      await button(editor, "Keep editing").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await button(editor, "Discard").count(), 1, `${at}: the question went with the second tap`);
      await dm.waitForTimeout(PAST);
      await twice(button(editor, "Keep editing"));
      await button(editor, "Save").waitFor();
      await dm.waitForTimeout(300);
      assert.equal(await button(editor, "Discard").count(), 0, `${at}: the second tap asked again`);
      await dm.waitForTimeout(PAST);
      await button(editor, "Cancel").click();
      await dm.waitForTimeout(PAST);
      await button(editor, "Discard").click();
      await editor.waitFor({ state: "detached" });
      await focusIs("Edit", "after the editor");
      assert.equal(lurkerNow()!.traits.length, 2, `${at}: the stored monster changed`);
    }
  });

  test("fe11prep-8. a player's handouts in the Library are one row each that opens the handout, in line at every size", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64");
    const put = await context.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: png });
    assert.ok(put.ok(), `the handout's upload answered ${put.status()}`);
    const assetId = ((await put.json()) as { id: string }).id;
    const playerContext = await browser.newContext({ viewport: WIDE, reducedMotion: "reduce" });
    try {
      const headers = { Origin: server.origin, "content-type": "application/json" };
      const joined = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
      const { ticket } = (await joined.json()) as { ticket: string };
      await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
      const player = await playerContext.newPage();
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      for (const title of ["Strange letter", "The map under the ferryman's floorboards"]) await ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId, title, to: "all" } });
      const lines: string[] = [];
      for (const { at, scale, ...size } of SWEEP) {
        await player.setViewportSize(size);
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await openPage(player, `${server.origin}/r/${run.roomId}`);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        const shown = player.locator("dialog[open]").filter({ has: player.getByText("The DM shows you") });
        while ((await shown.waitFor({ timeout: 2_000 }).then(() => true, () => false))) {
          await shown.getByRole("button", { name: /^Close/ }).last().click();
          await player.waitForTimeout(PAST);
        }
        const panel = await panelIn(player, "Library");
        const row = panel.getByRole("button", { name: "Strange letter" });
        await row.waitFor();
        assert.equal(await panel.getByRole("listitem").filter({ hasText: "Strange letter" }).getByRole("button").count(), 1, `${at}: a handout's row holds more than itself`);
        lines.push(...(await sweep(row.locator("xpath=ancestor::*[@data-column][1]"), scale, `${at} handouts`)).filter((line) => !ownHeights(line)));
        await shots.take(player, `fe11prep-library-${at}`);
        await row.click();
        await player.getByRole("dialog", { name: "Strange letter" }).waitFor();
        await player.getByRole("dialog", { name: "Strange letter" }).getByRole("button", { name: /^Close/ }).last().click();
      }
      assert.deepEqual(lines, []);
    } finally {
      await playerContext.close();
    }
  });

  test("fe11prep-9. no console errors", () => {
    assert.deepEqual(dmConsole.errors, []);
  });
});
