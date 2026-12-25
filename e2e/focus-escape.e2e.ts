import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { barControl, ConsoleWatch, OpSocket, openSideTab, pickTool, sideTabName, sleep, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { foldLine, openGroup } from "./helpers/groups.ts";
import { PRESS_AGAIN_MS } from "../client/lib/pressAgain.ts";

/**
 * Escape leaves things (docs/design focus contract 1.4 to 1.6), pressed with
 * real keys, each step reading `document.activeElement` after the press:
 *
 * - HP change: Escape leaves the box for the token window's frame, keeping
 *   what was typed, and the next Escape closes the window, with focus on
 *   the map. A letter then goes to the room's key, not into the box.
 * - A field that saves on leaving throws its edit away on Escape: the
 *   token's note, the scene's name, the Initiative box, a resource's open
 *   amount, and a field in a sheet that is not over the whole screen, which
 *   the next Escape closes.
 * - An Escape that ends an input method's text closes nothing.
 * - A switch is no field: Escape in a phone's sheet closes the sheet.
 * - One Escape answers one question, the newest first, in the Journal's
 *   editor.
 *
 * Where a step reads where focus lands it takes the home the lane that
 * marks homes gives (the frame, a sheet's title), or the map's focus
 * target, which is where a field with no home of its own goes.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 80. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 80;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-focus-escape-"));
const assetDir = path.join(work, "assets");

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = {
  roomId: "",
  roomName: `E2E focus escape ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 30, h: 20 },
  thorn: uuidv7(),
  thornToken: uuidv7(),
  goblin: uuidv7(),
  entry: uuidv7(),
};

function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

/** The page-side shapes the steps read, as e2e code has no DOM types. */
type Doc = { activeElement: { tagName: string; getAttribute(n: string): string | null; closest(s: string): unknown } | null; body: unknown };

/** What has focus, as "tag:name": the name is its label, else its role. "body" when nothing has it. */
async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = (globalThis as unknown as { document: Doc }).document;
    const a = d.activeElement;
    if (!a || a === d.body) return "body";
    return `${a.tagName.toLowerCase()}:${a.getAttribute("aria-label") ?? a.getAttribute("role") ?? ""}`;
  });
}

/** Whether focus is inside `scope`, the selector of a box. */
async function focusIn(page: Page, scope: string): Promise<boolean> {
  return page.evaluate((s) => {
    const d = (globalThis as unknown as { document: Doc }).document;
    return d.activeElement?.closest(s) != null;
  }, scope);
}

/** Waits for what has focus to read `want`, since a close hands focus on a commit later. */
async function focusIs(page: Page, want: string | RegExp, what: string): Promise<void> {
  let last = "";
  await waitFor(what, async () => {
    last = await focused(page);
    return typeof want === "string" ? last === want : want.test(last) ? true : null;
  }, 5_000).catch(() => assert.fail(`${what}: focus is on ${last}`));
}

/** A keydown of Escape that an input method sends as it ends its text, sent to the focused element as the browser would. */
async function composingEscape(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const d = (globalThis as unknown as { document: { activeElement: { dispatchEvent(e: unknown): boolean } | null }; KeyboardEvent: new (t: string, i: unknown) => unknown }).document;
    const KeyboardEventCtor = (globalThis as unknown as { KeyboardEvent: new (t: string, i: unknown) => unknown }).KeyboardEvent;
    return d.activeElement!.dispatchEvent(new KeyboardEventCtor("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
  });
}

async function reload(page: Page): Promise<void> {
  await page.goto(`${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** Thorn's token window, from a tap on his token. */
async function thornsBar(page: Page): Promise<Locator> {
  await tapCell(page, run.bounds, { x: 5, y: 5 });
  const bar = page.getByRole("dialog", { name: "Thorn actions" });
  await bar.waitFor();
  return bar;
}

/** Thorn's Token tab beside the map, with him selected. */
async function thornsTab(page: Page): Promise<Locator> {
  await thornsBar(page);
  await openSideTab(page, "Token");
  return page.getByRole("tabpanel", { name: sideTabName("Token") });
}

describe("raccoon-vtt: Escape leaves fields and things", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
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

  test("fe2e-1. a DM's room with Thorn and a goblin in a fight", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    run.bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [], actor: actor(45), level: 5 } });
    await ops.send({ t: "character.update", characterId: run.thorn, patch: { resources: [{ id: "loh", name: "Lay on Hands", max: 25, reset: "long", pool: true }] } });
    await ops.send({ t: "token.create", token: { id: run.thornToken, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "pc", name: "Thorn", x: 5, y: 5, disposition: "ally", actor: { ref: run.thorn } } });
    await ops.send({ t: "token.create", token: { id: run.goblin, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Goblin", x: 9, y: 5, disposition: "hostile", actor: { inline: actor(7) } } });
    await ops.send({ t: "encounter.start", entries: [{ id: run.entry, tokenId: run.thornToken, value: 18 }, { id: uuidv7(), tokenId: run.goblin, value: 8 }] });
    await reload(dm);
  });

  test("fe2e-2. fe-b4: Escape in HP change leaves the box for the token window and keeps what was typed, and the next Escape closes the window onto the map", async () => {
    const bar = await thornsBar(dm);
    const hp = (await barControl(bar, "HP change", "textbox")).first();
    await hp.click();
    await hp.fill("2");
    await dm.keyboard.press("Escape");
    await focusIs(dm, "div:Thorn actions", "focus after the first Escape");
    assert.equal(await hp.inputValue(), "2", "the box keeps what was typed");
    // A letter now goes to the room's key, never into the box.
    await dm.keyboard.press("n");
    assert.equal(await hp.inputValue(), "2", "the letter did not type into the box");
    await dm.keyboard.press("Escape");
    await bar.waitFor({ state: "hidden" });
    await focusIs(dm, "div:Map", "focus after the window closes");
  });

  test("fe2e-3. an Escape that ends an input method's text leaves the HP box, the window and the room alone", async () => {
    const bar = await thornsBar(dm);
    const hp = (await barControl(bar, "HP change", "textbox")).first();
    await hp.click();
    await hp.fill("3");
    const delivered = await composingEscape(dm);
    assert.equal(delivered, true, "the press was not used");
    assert.equal(await focused(dm), "input:HP change");
    assert.equal(await bar.isVisible(), true);
    assert.equal(await hp.inputValue(), "3");
    await dm.keyboard.press("Escape");
    await dm.keyboard.press("Escape");
    await bar.waitFor({ state: "hidden" });
  });

  test("fe2e-4. fe-33 note: a note typed in the token's panel is thrown away by Escape, with no op sent", async () => {
    const panel = await thornsTab(dm);
    await openGroup(panel, "Notes");
    const note = panel.getByRole("textbox", { name: "Note for everyone" });
    await note.click();
    await note.fill("typed then dropped");
    const sent = dmSocket.sent.length;
    await dm.keyboard.press("Escape");
    assert.notEqual(await focused(dm), "textarea:Note for everyone", "focus left the note");
    assert.notEqual(await focused(dm), "body", "focus did not fall to the page");
    assert.equal(await note.inputValue(), "", "the note was put back");
    await dm.waitForTimeout(400);
    assert.equal(dmSocket.sent.slice(sent).filter((m) => m.includes("note")).length, 0, "no note op was sent");
    await reload(dm);
    const again = await thornsTab(dm);
    await openGroup(again, "Notes");
    assert.equal(await again.getByRole("textbox", { name: "Note for everyone" }).inputValue(), "", "the note is empty after a reload");
  });

  test("fe2e-4b. fe-33 token fields: a one-line name and a number typed in Token settings are thrown away by Escape, with nothing sent", async () => {
    const panel = await thornsTab(dm);
    const fold = foldLine(panel, "Token settings");
    if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
    const name = panel.getByRole("textbox", { name: "Name", exact: true }).first();
    const height = panel.getByRole("textbox", { name: "Height", exact: true });
    const token = () => dmSocket.state?.tokens[run.thornToken];
    const was = { name: token()?.name, height: token()?.height };
    for (const [field, typed] of [[name, "Thorn Renamed"], [height, "9"]] as const) {
      await field.scrollIntoViewIfNeeded();
      await field.click();
      await field.fill(typed);
      await dm.keyboard.press("Escape");
      assert.notEqual(await focused(dm), "body", "focus did not fall to the page");
      await dm.waitForTimeout(400);
      assert.notEqual(await field.inputValue(), typed, "the field was put back");
    }
    assert.deepEqual({ name: token()?.name, height: token()?.height }, was, "nothing was saved");
  });

  test("fe2e-5. fe-33 blur saves: a scene's name typed and left by Escape is not saved", async () => {
    await openSideTab(dm, "Scenes");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
    const field = panel.getByRole("textbox", { name: "Scene name" }).last();
    const before = await field.inputValue();
    await field.click();
    await field.fill(`${before} typed`);
    await dm.keyboard.press("Escape");
    assert.notEqual(await focused(dm), "input:Scene name");
    await dm.waitForTimeout(300);
    assert.equal(await field.inputValue(), before, "the name was put back");
    await reload(dm);
    await openSideTab(dm, "Scenes");
    assert.equal(await dm.getByRole("tabpanel", { name: sideTabName("Scenes") }).getByRole("textbox", { name: "Scene name" }).last().inputValue(), before, "the name is unchanged after a reload");
  });

  test("fe2e-5b. fe-33 blur saves: a scene's size typed and left by Escape is not saved", async () => {
    await openSideTab(dm, "Scenes");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Scenes") });
    const across = panel.getByRole("textbox", { name: /across/i }).first();
    if ((await across.count()) === 0) await panel.getByRole("button", { name: /^(Scene|Size)/ }).first().click({ timeout: 2_000 });
    const was = await across.inputValue();
    await across.scrollIntoViewIfNeeded();
    await across.click();
    await across.fill("17");
    await dm.keyboard.press("Escape");
    assert.notEqual(await focused(dm), "body");
    await dm.waitForTimeout(400);
    assert.equal(await across.inputValue(), was, "the size was put back");
    assert.equal(dmSocket.state?.scenes[run.sceneId]?.bounds.w, run.bounds.w, "the scene's size is unchanged");
  });

  test("fe2e-6. fe-33 initiative: 15 typed in a row's Initiative box and Escape put the old value back, with focus on its button", async () => {
    await openSideTab(dm, "Initiative");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Initiative") });
    const open = panel.getByRole("button", { name: /^Thorn Initiative 18/ });
    await open.click();
    const box = panel.getByRole("textbox", { name: "Thorn Initiative" });
    await box.fill("15");
    await dm.keyboard.press("Escape");
    await focusIs(dm, /^button:Thorn Initiative 18/, "focus after Escape in the Initiative box");
    await dm.waitForTimeout(300);
    assert.equal(dmSocket.state?.encounter?.entries.find((e) => e.id === run.entry)?.value, 18, "the value is unchanged");
    await reload(dm);
    await openSideTab(dm, "Initiative");
    await dm.getByRole("tabpanel", { name: sideTabName("Initiative") }).getByRole("button", { name: /^Thorn Initiative 18/ }).waitFor();
  });

  test("fe2e-7. fe-33 inline step: a resource's open amount closes on Escape, and the panel and the token window stay", async () => {
    const panel = await thornsTab(dm);
    await openGroup(panel, "Uses and rest");
    const use = panel.getByRole("button", { name: "Use Lay on Hands, 25 of 25 left" });
    await use.scrollIntoViewIfNeeded();
    await use.click();
    const field = panel.getByRole("textbox", { name: "Lay on Hands to spend, up to 25" });
    await field.waitFor();
    await field.fill("4");
    assert.equal(await composingEscape(dm), true);
    assert.equal(await field.isVisible(), true, "an Escape that ends an input method's text leaves the step open");
    await dm.keyboard.press("Escape");
    await field.waitFor({ state: "hidden" });
    await focusIs(dm, /^button:Use Lay on Hands/, "focus after the amount closes");
    assert.equal(await panel.isVisible(), true, "the panel stays");
    assert.equal(await dm.getByRole("dialog", { name: "Thorn actions" }).isVisible(), true, "the token window stays");
  });

  test("fe2e-8. fe-33 pane: a trap pane's name typed and Escape closes the pane and drops the name", async () => {
    const trapId = uuidv7();
    const cell = { x: 3, y: 10 };
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Dart Plate", zone: { cells: [{ x: cell.x, y: cell.y, w: 1, h: 1 }] }, rig } });
    await waitFor("the trap in the DM's view", () => dmSocket.state?.traps[trapId] ?? null);
    await pickTool(dm, "Trap");
    await tapCell(dm, run.bounds, cell);
    const pane = dm.getByRole("dialog", { name: "Edit trap" });
    await pane.waitFor();
    const name = pane.getByRole("textbox", { name: "Name", exact: true });
    if ((await name.count()) === 0) await pane.getByRole("button", { name: /^Name/ }).first().click();
    await name.click();
    await name.fill("Renamed by mistake");
    await dm.keyboard.press("Escape");
    await pane.waitFor({ state: "hidden" });
    await dm.waitForTimeout(400);
    assert.equal(dmSocket.state?.traps[trapId]?.name, "Dart Plate", "the name was not saved as the pane closed");
    assert.notEqual(await focused(dm), "body", "focus did not fall to the page");
    await pickTool(dm, "Select");
  });

  test("fe2e-9. fe-33 sheet field: on a phone, Escape in a sheet's text field drops the edit and leaves the field, and the next Escape closes the sheet", async () => {
    await dm.setViewportSize({ width: 390, height: 844 });
    await reload(dm);
    await tapCell(dm, run.bounds, { x: 5, y: 5 });
    await (await barControl(dm.getByRole("dialog", { name: "Thorn actions" }), "Details")).click();
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Token"]');
    await sheet.getByRole("heading", { name: "Thorn" }).first().waitFor();
    await openGroup(sheet, "Notes");
    const note = sheet.getByRole("textbox", { name: "Note for everyone" });
    await note.click();
    await note.fill("typed on a phone");
    await dm.keyboard.press("Escape");
    assert.equal(await sheet.isVisible(), true, "the first Escape leaves the field and keeps the sheet");
    assert.equal(await note.inputValue(), "", "the note was put back");
    assert.notEqual(await focused(dm), "textarea:Note for everyone");
    assert.notEqual(await focused(dm), "body", "focus did not fall to the page");
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  });

  test("fe2e-10. fe-33 switch: a switch is no text field, so Escape on one in a phone's sheet closes the sheet", async () => {
    await tapCell(dm, run.bounds, { x: 5, y: 5 });
    await (await barControl(dm.getByRole("dialog", { name: "Thorn actions" }), "Details")).click();
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Token"]');
    await sheet.getByRole("heading", { name: "Thorn" }).first().waitFor();
    // Every group open, so one of the sheet's own switches is there to stand on.
    for (const fold of await sheet.getByRole("button", { expanded: false }).all()) await fold.click({ timeout: 1_000 }).catch(() => {});
    const own = sheet.getByRole("switch").filter({ visible: true }).first();
    await own.focus();
    assert.equal(await own.evaluate((el) => el === (el.ownerDocument as unknown as { activeElement: unknown }).activeElement), true, "the switch has focus");
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  });

  test("fe2e-11. fe-33 full sheet: Escape in a note in a sheet over the whole screen closes the sheet and the note is not saved", async () => {
    await tapCell(dm, run.bounds, { x: 5, y: 5 });
    await (await barControl(dm.getByRole("dialog", { name: "Thorn actions" }), "Details")).click();
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Token"]');
    await sheet.getByRole("heading", { name: "Thorn" }).first().waitFor();
    await sheet.getByRole("button", { name: "Expand sheet" }).click();
    await waitFor("the sheet over the whole screen", async () => ((await sheet.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(":modal"))) ? true : null), 5_000);
    await openGroup(sheet, "Notes");
    const note = sheet.getByRole("textbox", { name: "Note for everyone" });
    await note.click();
    await note.fill("typed in a full sheet");
    const sent = dmSocket.sent.length;
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await dm.waitForTimeout(400);
    assert.equal(dmSocket.sent.slice(sent).filter((m) => m.includes("typed in a full sheet")).length, 0, "the note was not sent as the sheet closed");
  });

  test("fe2e-12. fe-33 inline step full: a resource's open amount in a sheet over the whole screen closes on Escape, and the sheet stays", async () => {
    await tapCell(dm, run.bounds, { x: 5, y: 5 });
    await (await barControl(dm.getByRole("dialog", { name: "Thorn actions" }), "Details")).click();
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Token"]');
    await sheet.getByRole("heading", { name: "Thorn" }).first().waitFor();
    await sheet.getByRole("button", { name: "Expand sheet" }).click();
    await waitFor("the sheet over the whole screen", async () => ((await sheet.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(":modal"))) ? true : null), 5_000);
    await openGroup(sheet, "Uses and rest");
    const use = sheet.getByRole("button", { name: "Use Lay on Hands, 25 of 25 left" });
    await use.scrollIntoViewIfNeeded();
    await use.click();
    const field = sheet.getByRole("textbox", { name: "Lay on Hands to spend, up to 25" });
    await field.waitFor();
    await field.fill("4");
    await dm.keyboard.press("Escape");
    await field.waitFor({ state: "hidden" });
    assert.equal(await sheet.isVisible(), true, "the sheet stays");
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  });

  test("fe2e-13. in the Journal's editor one Escape answers one question, the block's before the editor's, and one on Keep editing goes back into the editor", async () => {
    await dm.setViewportSize({ width: 1440, height: 900 });
    await ops.send({ t: "journal.create", page: { id: uuidv7(), title: "Lost letter", access: "dm", blocks: [{ id: "block-one-01", text: "Part 1" }] } });
    await openSideTab(dm, "Journal");
    const journal = dm.getByRole("tabpanel", { name: "Journal" });
    await journal.getByRole("button", { name: /^Lost letter/ }).click();
    await journal.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = dm.getByRole("dialog", { name: "Edit Lost letter", exact: true });
    const question = editor.getByText("Throw away your changes?");
    const title = editor.getByRole("textbox", { name: "Title" });
    await title.fill("Lost letters");
    await dm.keyboard.press("Escape");
    await question.waitFor();
    const bin = editor.getByRole("button", { name: /^Delete block 1/ });
    await bin.click();
    await waitFor("the block to ask", async () => ((await bin.getAttribute("data-escape-first")) === null ? null : true));
    await sleep(PRESS_AGAIN_MS + 50);
    await dm.keyboard.press("Escape");
    assert.equal(await bin.getAttribute("data-escape-first"), null, "the block's question goes");
    assert.ok(await question.isVisible(), "the editor's own stands");
    await editor.getByRole("button", { name: "Keep editing", exact: true }).focus();
    await dm.keyboard.press("Escape");
    await question.waitFor({ state: "detached" });
    assert.ok(await focusIn(dm, "dialog[open] input, dialog[open] button"), `back in the editor, not on ${await focused(dm)}`);
    await dm.keyboard.press("Escape");
    await question.waitFor();
    await editor.getByRole("button", { name: "Discard", exact: true }).click({ delay: PRESS_AGAIN_MS });
    await editor.waitFor({ state: "detached" });
  });
});
