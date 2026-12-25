import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { STAT_BLOCK_FILE_FORMAT, STAT_BLOCK_FILE_VERSION, writeStatBlockFile, type StatBlockFile } from "#core/rules/dnd5e/statBlockFile.ts";
import { STAT_BLOCK_SCHEMA_VERSION } from "#core/rules/dnd5e/statBlock.ts";
import { sampleStatBlock } from "#core/testing/statBlock.ts";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, OpSocket, openSideTab, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { PRESS_SETTLED_MS } from "./helpers/pressAgain.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * Opening a stat block file in the monster editor
 * (docs/design/design-v1-stat-block-file.md 2, its cases in 6). A file
 * picked or dropped fills every field and keeps the chosen image, with
 * nothing sent until Save, on a new monster, a saved one and a player's
 * companion block. Drops on the editor's dialog and its backdrop read,
 * while drops in another dialog, outside every dialog, or of two files at
 * once do not. Each refusal has its line, Save waits out a slow read, and
 * the top box is measured on a computer and a phone. The DM is at a
 * computer, and Ana, who plays Bree, on a phone.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus forty-six, which
 * snapoff.e2e.ts uses too. A shard runs its files one after another, so
 * the two never hold the port at once.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 46;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-statblockfile-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let anaContext: BrowserContext;
let ana: Page;
const dmSocket = new SocketWatch("dm");
const anaSocket = new SocketWatch("ana");
const consoles = { dm: new ConsoleWatch("dm"), ana: new ConsoleWatch("ana") };

const run = {
  roomId: "",
  roomName: `E2E stat block file ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  anaId: "",
  bree: uuidv7(),
};

/** A file as setInputFiles takes it. */
type Payload = { name: string; mimeType: string; buffer: Buffer };

/** A stat block file of core's sample block, through core's own writer, with what `block` and `over` replace. */
function statBlockFile(block: Record<string, unknown> = {}, over: Record<string, unknown> = {}, name = "hedge-raccoon.statblock.json"): Payload {
  const file = { format: STAT_BLOCK_FILE_FORMAT, version: STAT_BLOCK_FILE_VERSION, system: "dnd5e", schemaVersion: STAT_BLOCK_SCHEMA_VERSION, statBlock: { ...sampleStatBlock(), ...block }, ...over };
  const written = writeStatBlockFile(file as StatBlockFile);
  // A file the writer refuses, such as one for another game, is written as it stands.
  const text = written.ok ? written.text : `${JSON.stringify(file, null, 2)}\n`;
  return { name, mimeType: "application/json", buffer: Buffer.from(text) };
}

const rawFile = (text: string | Buffer, name = "monster.statblock.json"): Payload => ({ name, mimeType: "application/json", buffer: typeof text === "string" ? Buffer.from(text) : text });

const FILE_LABEL = "Open a stat block file";
const REPLACE_LABEL = "Open a file and replace every field";
const READ_BACK = (name: string) => `Read ${name} from the file. Check every field below before you save.`;

/** The page's own globals the in-page steps below use. The e2e files are typed without the DOM. */
type PageEl = { setAttribute(n: string, v: string): void; removeAttribute(n: string): void; dispatchEvent(e: unknown): boolean; tagName: string; type?: string };
type PageGlobals = {
  document: { querySelector(s: string): PageEl | null; activeElement: PageEl | null; body: PageEl };
  DataTransfer: new () => { items: { add(file: unknown): void }; setData(type: string, value: string): void };
  DragEvent: new (type: string, init: { dataTransfer: unknown; bubbles: boolean; cancelable: boolean; relatedTarget: unknown }) => { defaultPrevented: boolean };
  File: new (parts: string[], name: string, init: { type: string }) => unknown;
  Blob: { prototype: { arrayBuffer(): Promise<ArrayBuffer> } };
  __holdReads?: boolean;
  __held?: (() => void)[];
  __releaseReads?: () => void;
};

/**
 * Holds every read of a file's bytes on the page while `__holdReads` is
 * set, until `__releaseReads`, so a step can act while a read is under way.
 */
function holdableReads(): void {
  const g = globalThis as unknown as PageGlobals;
  const original = g.Blob.prototype.arrayBuffer;
  g.Blob.prototype.arrayBuffer = function (this: unknown) {
    if (!g.__holdReads) return original.call(this);
    return new Promise((resolve, reject) => {
      (g.__held ??= []).push(() => void original.call(this).then(resolve, reject));
    });
  };
  g.__releaseReads = () => {
    for (const go of (g.__held ?? []).splice(0)) go();
  };
}

async function holdReads(page: Page, on: boolean): Promise<void> {
  await page.evaluate((hold) => void ((globalThis as unknown as PageGlobals).__holdReads = hold), on);
}

async function releaseReads(page: Page): Promise<void> {
  await page.evaluate(() => (globalThis as unknown as PageGlobals).__releaseReads?.());
}

/**
 * A drag event as the browser fires one, cancelable and bubbling, aimed at
 * `at` (the body when it is "body"), holding `files` or `text`. Answers
 * whether a listener cancelled it, which for a file drop is what keeps the
 * browser from opening the file in the tab.
 */
async function drag(page: Page, type: "dragenter" | "dragover" | "dragleave" | "drop", at: Locator | "body", input: { files?: { name: string; text: string }[]; text?: string }): Promise<boolean> {
  if (at !== "body") await at.evaluate((el) => (el as unknown as PageEl).setAttribute("data-e2e-drag", ""));
  return page.evaluate(
    (arg) => {
      const g = globalThis as unknown as PageGlobals;
      const target = g.document.querySelector("[data-e2e-drag]") ?? g.document.body;
      target.removeAttribute("data-e2e-drag");
      const dt = new g.DataTransfer();
      for (const f of arg.files) dt.items.add(new g.File([f.text], f.name, { type: "application/json" }));
      if (arg.text !== null) dt.setData("text/plain", arg.text);
      const event = new g.DragEvent(arg.type, { dataTransfer: dt, bubbles: true, cancelable: true, relatedTarget: null });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { type, files: input.files ?? [], text: input.text ?? null },
  );
}

/** A drop of `payload`, as `drag` takes it. */
const dropFile = (payload: Payload) => ({ name: payload.name, text: payload.buffer.toString("utf8") });

/** The editor's top box: the paste and file buttons and their notices. The dialog's card is a section too, so the box is the inner one. */
function topBox(editor: Locator): Locator {
  // A filter's inner locator is read inside each section, so it starts from the page, not from the editor.
  return editor.locator("section").filter({ has: editor.page().getByText(/^(Paste a stat block|Hide the paste box)$/) }).last();
}

/** The file control: its input, which lies see-through over the label that names it. */
function fileInput(editor: Locator, label = FILE_LABEL): Locator {
  return editor.getByRole("button", { name: label, exact: true });
}

/** The op frames this page sent since `from`. */
function opsSent(socket: SocketWatch, from: number): string[] {
  return socket.sent
    .slice(from)
    .map((f) => JSON.parse(f) as { t: string; op?: { t: string } })
    .filter((m) => m.t === "op")
    .map((m) => m.op!.t);
}

/**
 * Every HTTP request a page makes to the server's API (/api/), so a step can
 * show it made none. The server answers room data over HTTP only there, so a
 * read that asks the server for anything over HTTP lands here, by fetch, XHR,
 * beacon or a form. The socket is not an HTTP request to Playwright, so the
 * steps check its frames apart (`dmSocket.sent`). Static files are left out
 * because the page loads them by itself, at times a step does not set: the
 * panels' code it preloads a little after it connects (pages/RoomChrome.tsx),
 * the game icons the icon grid fetches, and fonts.
 */
function requests(page: Page): { count: number } {
  const seen = { count: 0 };
  page.on("request", (req) => {
    const at = new URL(req.url());
    if (at.origin === server.origin && at.pathname.startsWith("/api/")) seen.count++;
  });
  return seen;
}
let dmRequests: { count: number };

async function valueIs(field: Locator, value: string): Promise<void> {
  await waitFor(`${value} in its field`, async () => ((await field.inputValue()) === value ? true : null), 5_000);
}

/**
 * How far the words of each control in the top box's first row sit from
 * the middle of its box, in px: "Paste a stat block" and the file button.
 */
async function rowCenters(box: Locator): Promise<{ name: string; off: number }[]> {
  type Rect = { top: number; bottom: number };
  type El = { querySelector(s: string): { textContent: string | null } | null; getBoundingClientRect(): Rect; ownerDocument: { createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): Rect }; defaultView: { getComputedStyle(el: unknown): { borderTopWidth: string; borderBottomWidth: string; paddingTop: string; paddingBottom: string } } } };
  return box
    .locator(":scope > div")
    .first()
    .locator("button, label")
    .evaluateAll((els) =>
      (els as unknown as El[]).flatMap((el) => {
        const words = el.querySelector("[data-words]");
        if (!words) return [];
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(words);
        const text = range.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const cs = el.ownerDocument.defaultView.getComputedStyle(el);
        const top = box.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop);
        const bottom = box.bottom - parseFloat(cs.borderBottomWidth) - parseFloat(cs.paddingBottom);
        return [{ name: (words.textContent ?? "").trim(), off: Math.round(((text.top + text.bottom) / 2 - (top + bottom) / 2) * 10) / 10 }];
      }),
    );
}

/** The top box's checks within 1 px, as the alignment sweep measures it, and its buttons' words centered. */
async function aligned(box: Locator, screen: string): Promise<void> {
  assert.deepEqual(alignmentLines(await measureAlignment(box), screen), [], `${screen} out of line`);
  const centers = await rowCenters(box);
  console.log(`${screen}: ${centers.map((c) => `"${c.name}" ${c.off} px from its middle`).join(", ")}`);
  assert.equal(centers.length, 2, `${screen}: both buttons measured`);
  for (const c of centers) assert.ok(Math.abs(c.off) <= 1, `${screen}: "${c.name}" is ${c.off} px off its middle`);
}

/** Opens a panel on a phone, through the Tools bar's Panels. */
async function phonePanel(page: Page, title: string): Promise<Locator> {
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  await sheet.waitFor();
  return sheet;
}

async function join(context: BrowserContext, name: string, color: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

function actor(over: Record<string, unknown> = {}) {
  return { hp: { cur: 20, max: 20, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...over };
}

async function newMonster(): Promise<Locator> {
  await openSideTab(dm, "Monsters");
  // A step before may have left the panel on a monster's page.
  const back = dm.getByRole("button", { name: "Back to Monsters", exact: true });
  if (await back.isVisible()) await back.click();
  await dm.getByRole("tabpanel").getByRole("button", { name: "New monster…", exact: true }).click();
  const editor = dm.getByRole("dialog", { name: "New monster" });
  await editor.waitFor();
  return editor;
}

/** Cancel, then Discard if the editor asks. */
async function discard(editor: Locator): Promise<void> {
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  // The question takes no answer for its first half second (client/components/kinds/Remove.tsx).
  await editor.page().waitForTimeout(PRESS_SETTLED_MS);
  const throwAway = editor.getByRole("button", { name: "Discard", exact: true });
  if (await throwAway.isVisible()) await throwAway.click();
  await editor.waitFor({ state: "detached" });
}

describe("raccoon-vtt stat block files", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    anaContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    for (const context of [dmContext, anaContext]) await context.addInitScript(holdableReads);
    dm = await dmContext.newPage();
    ana = await anaContext.newPage();
    consoles.dm.attach(dm);
    consoles.ana.attach(ana);
    await dmSocket.attach(dmContext, dm);
    await anaSocket.attach(anaContext, ana);
    dmRequests = requests(dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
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

  test("SBF-0. a DM's room, and Ana, who plays Bree, on a phone", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.anaId = await join(anaContext, "Ana", "#30a46c");
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.bree, name: "Bree", size: "medium", ownerIds: [run.anaId], actor: actor() } });
    ops.close();
    await ana.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("Ana's snapshot", () => anaSocket.state);
  });

  test("SBF-1. a picked file fills every field of a new monster and keeps its image, sends nothing until Save, and Save creates the monster", async () => {
    const editor = await newMonster();
    await editor.getByRole("button", { name: "Set image…", exact: true }).click();
    const picker = dm.getByRole("dialog").filter({ has: dm.getByRole("tab", { name: "Icons" }) });
    await picker.getByRole("tab", { name: "Icons", exact: true }).click();
    await picker.getByRole("list", { name: "Icons" }).getByRole("button").first().click();
    await picker.getByRole("button", { name: "Use", exact: true }).click();
    await picker.waitFor({ state: "detached" });
    await editor.getByRole("button", { name: "Change image…", exact: true }).waitFor();

    const input = fileInput(editor);
    assert.equal(await input.getAttribute("accept"), ".json,application/json", "a computer's picker offers JSON files");
    await input.focus();
    const frames = dmSocket.sent.length;
    const fetched = dmRequests.count;
    await input.setInputFiles(statBlockFile({}, { srd: { version: "5.2.1", id: "goblin-warrior" } }));
    const box = topBox(editor);
    await box.getByRole("status").getByText(READ_BACK("Hedge Raccoon"), { exact: true }).waitFor();
    await box.getByText("The file marks it as a creature from the SRD 5.2.1.", { exact: true }).waitFor();
    assert.equal(dmSocket.sent.length, frames, "the read sends no frame");
    assert.equal(dmRequests.count, fetched, "the read makes no request");
    assert.equal(await input.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), true, "focus stays on the file control");

    const block = sampleStatBlock();
    await valueIs(editor.getByRole("textbox", { name: "Name", exact: true }), block.name);
    await valueIs(editor.getByRole("textbox", { name: "Type", exact: true }), block.type);
    await valueIs(editor.getByRole("textbox", { name: "AC", exact: true }), String(block.ac));
    await valueIs(editor.getByRole("textbox", { name: "HP", exact: true }), String(block.hp.average));
    await valueIs(editor.getByRole("textbox", { name: "Hit Point Dice", exact: true }), block.hp.formula);
    await valueIs(editor.getByRole("textbox", { name: "Speed", exact: true }), block.speed);
    await valueIs(editor.getByRole("textbox", { name: "Skills", exact: true }), block.skills);
    await valueIs(editor.getByRole("textbox", { name: "Senses", exact: true }), block.senses);
    await valueIs(editor.getByRole("combobox", { name: "CR", exact: true }), block.cr);
    await valueIs(editor.getByRole("textbox", { name: "Traits 1, name" }), block.traits[0]!.name);
    await valueIs(editor.getByRole("textbox", { name: "Actions 1, text" }), block.actions[0]!.text);
    await editor.getByRole("button", { name: "Change image…", exact: true }).waitFor();
    await shots.take(dm, "sbf-1-read-back");
    await aligned(box, "1440x900 read-back");

    const before = dmSocket.sent.length;
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(opsSent(dmSocket, before), ["monster.create"]);
    const saved = await waitFor("the monster in the room", () => Object.values(dmSocket.state?.monsters ?? {}).find((m) => m.name === block.name));
    assert.ok(saved.defaultImage && "icon" in saved.defaultImage, "the image chosen before the read is the monster's");
    assert.deepEqual([saved.ac, saved.hp, saved.traits, saved.actions], [block.ac, block.hp, block.traits, block.actions]);
    await dm.reload();
    await waitFor("the DM's snapshot after a reload", () => (dmSocket.state?.monsters ? true : null));
    await openSideTab(dm, "Monsters");
    await dm.getByRole("tabpanel").getByRole("button", { name: new RegExp(`^${block.name}`) }).first().waitFor();
  });

  test("SBF-2. a saved monster's file replaces every field, its notice shows with the paste box closed and a paste read clears it, and Cancel asks to discard", async () => {
    await openSideTab(dm, "Monsters");
    await dm.getByRole("tabpanel").getByRole("button", { name: /^Hedge Raccoon/ }).first().click();
    await dm.getByRole("tabpanel").getByRole("button", { name: "Edit", exact: true }).click();
    const editor = dm.getByRole("dialog", { name: "Edit Hedge Raccoon" });
    await editor.waitFor();
    assert.equal(await editor.getByRole("button", { name: "Hide the paste box" }).count(), 0, "the paste box starts closed");
    await fileInput(editor, REPLACE_LABEL).setInputFiles(statBlockFile({ name: "Bramble Raccoon", ac: 14, traits: [] }));
    const box = topBox(editor);
    await box.getByText(READ_BACK("Bramble Raccoon"), { exact: true }).waitFor();
    await valueIs(editor.getByRole("textbox", { name: "Name", exact: true }), "Bramble Raccoon");
    await valueIs(editor.getByRole("textbox", { name: "AC", exact: true }), "14");
    assert.equal(await editor.getByRole("textbox", { name: "Traits 1, name" }).count(), 0, "the file's empty traits replace the saved one");

    await box.getByRole("button", { name: "Paste a stat block", exact: true }).click();
    await box.getByRole("textbox").fill("Cave Lurker\nLarge Monstrosity, Unaligned\nAC 13\nHP 22 (4d10)\nSpeed 30 ft.");
    await box.getByRole("button", { name: "Read it and replace every field", exact: true }).click();
    await box.getByText("Read. Check every field below against the book before you save.", { exact: true }).waitFor();
    assert.equal(await box.getByText(READ_BACK("Bramble Raccoon"), { exact: true }).count(), 0, "the paste's read clears the file's notice");
    await valueIs(editor.getByRole("textbox", { name: "Name", exact: true }), "Cave Lurker");

    await fileInput(editor, REPLACE_LABEL).setInputFiles(statBlockFile({ name: "Bramble Raccoon" }));
    await box.getByText(READ_BACK("Bramble Raccoon"), { exact: true }).waitFor();
    assert.equal(await box.getByText("Read. Check every field below against the book before you save.", { exact: true }).count(), 0, "and the file's read clears the paste's");

    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await editor.getByRole("alert").filter({ hasText: "Throw away your changes?" }).waitFor();
    assert.ok(await fileInput(editor, REPLACE_LABEL).isDisabled(), "no file is read while the editor asks");
    await dm.waitForTimeout(PRESS_SETTLED_MS);
    await editor.getByRole("button", { name: "Discard", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.equal(Object.values(dmSocket.state!.monsters ?? {}).find((m) => m.name === "Hedge Raccoon")?.ac, 12, "nothing was saved");
  });

  test("SBF-3. a file dropped in the editor or on its backdrop reads; one in the image picker, outside every dialog, or two at once do not; a text drag passes", async () => {
    const editor = await newMonster();
    const dialog = dm.locator('dialog[aria-label="New monster"]');
    const name = editor.getByRole("textbox", { name: "Name", exact: true });
    const box = topBox(editor);

    assert.equal(await drag(dm, "dragenter", name, { files: [dropFile(statBlockFile())] }), true, "a file dragged over the editor is the editor's");
    await box.getByText("Drop the file to read it", { exact: true }).waitFor();
    await shots.take(dm, "sbf-3-drop-outline");
    await aligned(box, "1440x900 drop outline");
    await drag(dm, "dragleave", "body", { files: [dropFile(statBlockFile())] });
    await box.getByText("Drop the file to read it", { exact: true }).waitFor({ state: "detached" });

    assert.equal(await drag(dm, "drop", name, { files: [dropFile(statBlockFile({ name: "Inside Raccoon" }))] }), true);
    await valueIs(name, "Inside Raccoon");
    assert.equal(await drag(dm, "drop", dialog, { files: [dropFile(statBlockFile({ name: "Backdrop Raccoon" }))] }), true);
    await valueIs(name, "Backdrop Raccoon");

    const senses = editor.getByRole("textbox", { name: "Senses", exact: true });
    assert.equal(await drag(dm, "drop", senses, { text: "Blindsight 10 ft." }), false, "a text drop into a field is the field's");
    assert.equal(await drag(dm, "drop", "body", { files: [dropFile(statBlockFile({ name: "Nowhere Raccoon" }))] }), true, "a file dropped outside every dialog is stopped");

    await editor.getByRole("button", { name: "Set image…", exact: true }).click();
    const picker = dm.getByRole("dialog").filter({ has: dm.getByRole("tab", { name: "Icons" }) });
    await picker.getByRole("tab", { name: "Icons", exact: true }).waitFor();
    assert.equal(await drag(dm, "drop", picker.getByRole("tab", { name: "Icons", exact: true }), { files: [dropFile(statBlockFile({ name: "Picker Raccoon" }))] }), true, "a file dropped in the picker is stopped");
    await dm.keyboard.press("Escape");
    await picker.waitFor({ state: "detached" });

    assert.equal(await drag(dm, "drop", name, { files: [dropFile(statBlockFile({ name: "One" })), dropFile(statBlockFile({ name: "Two" }))] }), true);
    await box.getByRole("alert").getByText("Drop one file at a time.", { exact: true }).waitFor();
    await box.getByRole("alert").getByText("This file could not be read.", { exact: true }).waitFor();
    await dm.waitForTimeout(300);
    assert.equal(await name.inputValue(), "Backdrop Raccoon", "only the drops in the editor read");
    await discard(editor);
  });

  test("SBF-4. a file too big, with broken JSON, for another game or in a newer format is refused with its line, the fields left as they were", async () => {
    const editor = await newMonster();
    const name = editor.getByRole("textbox", { name: "Name", exact: true });
    await name.fill("Kept Name");
    const input = fileInput(editor);
    const box = topBox(editor);
    const cases: [Payload, string][] = [
      [rawFile(Buffer.alloc(70 * 1024, 0x20)), "The file is 70 KiB, and a stat block file is at most 64 KiB."],
      [rawFile('{"format": "raccoon-stat-block",'), "It is not a stat block file, or its JSON is broken."],
      [statBlockFile({}, { system: "pf2e" }), "It holds a stat block for another game. This app reads D&D 5e stat blocks."],
      [statBlockFile({}, { version: 2 }), "It was saved in a newer format than this app reads. An update to the app may read it."],
      [rawFile(""), "The file is empty."],
    ];
    for (const [payload, line] of cases) {
      await input.setInputFiles(payload);
      const alert = box.getByRole("alert");
      await alert.getByText(line, { exact: true }).waitFor();
      await alert.getByText("This file could not be read.", { exact: true }).waitFor();
      assert.equal(await name.inputValue(), "Kept Name", `${line}: the fields stay`);
    }
    await input.setInputFiles(statBlockFile({ type: 7, size: "colossal" }));
    await box.getByRole("alert").getByText("Its stat block has lines this app cannot take:", { exact: true }).waitFor();
    await box.getByRole("alert").getByText("Size is not one of the choices it can take.", { exact: true }).waitFor();
    await box.getByRole("alert").getByText("Type holds the wrong kind of value.", { exact: true }).waitFor();
    await shots.take(dm, "sbf-4-refused");
    await aligned(box, "1440x900 refused");
    await discard(editor);
  });

  test("SBF-5. while a file is read, Save is busy and refuses a press, a second pick is ignored, and a read the preview interrupts fills nothing", async () => {
    const editor = await newMonster();
    const input = fileInput(editor);
    const label = editor.locator("label").filter({ has: dm.locator('input[type="file"]') });
    const save = editor.getByRole("button", { name: "Save", exact: true });
    // A draft Save would take, so a press that got through would send it.
    await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Waiting Raccoon");
    await holdReads(dm, true);
    await input.focus();
    await input.setInputFiles(statBlockFile({ name: "Slow Raccoon" }));
    await waitFor("the label busy", async () => ((await label.getAttribute("aria-busy")) === "true" ? true : null), 5_000);
    assert.equal(await input.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), true, "focus stays on the file control through the read");
    assert.equal(await save.getAttribute("aria-busy"), "true", "Save shows busy");
    await editor.getByText("Reading the file…", { exact: true }).waitFor();
    const before = dmSocket.sent.length;
    await save.click();
    await input.setInputFiles(statBlockFile({ name: "Second Raccoon" }));
    await dm.waitForTimeout(300);
    assert.deepEqual(opsSent(dmSocket, before), [], "Save sent nothing while the read ran");
    assert.ok(await editor.isVisible(), "the editor stays");
    await holdReads(dm, false);
    await releaseReads(dm);
    await valueIs(editor.getByRole("textbox", { name: "Name", exact: true }), "Slow Raccoon");
    assert.equal(await label.getAttribute("aria-busy"), null);

    await holdReads(dm, true);
    await input.setInputFiles(statBlockFile({ name: "Interrupted Raccoon" }));
    await waitFor("the label busy", async () => ((await label.getAttribute("aria-busy")) === "true" ? true : null), 5_000);
    await editor.getByRole("button", { name: "Preview", exact: true }).click();
    await editor.getByRole("button", { name: "Edit", exact: true }).click();
    await holdReads(dm, false);
    await releaseReads(dm);
    await dm.waitForTimeout(300);
    assert.equal(await editor.getByRole("textbox", { name: "Name", exact: true }).inputValue(), "Slow Raccoon", "the read Preview interrupted filled nothing");
    assert.equal(await save.getAttribute("aria-busy"), null);
    await discard(editor);
  });

  test("SBF-6. Ana opens a file for Bree's companion stat block on her phone, unfiltered, and Save creates it", async () => {
    const characters = await phonePanel(ana, "Characters");
    await openGroup(characters, "Companions");
    await characters.getByRole("button", { name: /^Stat blocks \(0\)$/ }).click();
    await ana.getByRole("heading", { name: "Bree's stat blocks" }).waitFor();
    await ana.getByRole("button", { name: "New stat block", exact: true }).click();
    const editor = ana.getByRole("dialog", { name: "New stat block for Bree" });
    await editor.waitFor();
    const input = fileInput(editor);
    assert.equal(await input.getAttribute("accept"), "", "a phone's picker has no filter");
    await input.setInputFiles(statBlockFile({ name: "Moth Spirit" }));
    const box = topBox(editor);
    await box.getByText(READ_BACK("Moth Spirit"), { exact: true }).waitFor();
    await valueIs(editor.getByRole("textbox", { name: "Name", exact: true }), "Moth Spirit");
    await shots.take(ana, "sbf-6-phone-read-back");
    await aligned(box, "390x844 read-back");
    const before = anaSocket.sent.length;
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(opsSent(anaSocket, before), ["companionBlock.create"]);
    await waitFor("Bree's block", () => Object.values(anaSocket.state?.companionBlocks ?? {}).find((b) => b.name === "Moth Spirit" && b.characterId === run.bree));
  });

  test("SBF-7. no page logged an error", () => {
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    assert.deepEqual(consoles.ana.errors, [], "Ana's page logged errors");
  });
});
