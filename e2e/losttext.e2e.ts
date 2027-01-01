import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { openGroup } from "./helpers/groups.ts";
import { HeldOps } from "./helpers/heldOps.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { ConsoleWatch, openPage, openSideTab, OpSocket, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";

/**
 * Two windows that write the same text, on the real server serving the
 * production build: Dana, the DM, at a desk, and Pat, who plays Thorn, on a
 * phone. Nobody's words are replaced without a word, and nothing a person
 * typed is lost: offline, with the panel closed, with the page closed, or
 * once their seat is gone.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and seven, one
 * file after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 107;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-losttext-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let pat: Page;
let ops: OpSocket;
let dmSocket = new SocketWatch("dm");
let patSocket = new SocketWatch("pat");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

const run = { roomId: "", roomName: `E2E lost text ${new Date().toISOString().slice(0, 19)}`, password: "", patId: "", thorn: uuidv7() };
const NOTES = "Carries a silver key.\nOwes the smith 12 gp.\nAfraid of spiders.";

const actor = (notes: string) => ({ hp: { cur: 45, max: 45, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes, dmNotes: "" });

/** The room's notes of Thorn, as the DM's page has them from the server. */
const stored = () => dmSocket.state?.characters[run.thorn]?.actor.notes;
const reads = (notes: string) => waitFor(`the room's notes to read ${JSON.stringify(notes)}`, () => (stored() === notes ? true : null), 10_000).catch(() => assert.equal(stored(), notes));
/** Someone else writes Thorn's notes, from a device of their own. */
const write = (notes: string) => ops.send({ t: "character.update", characterId: run.thorn, patch: { actor: { notes } } });

const connected = (page: Page) => page.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
const toast = (page: Page, words: string) => page.locator("[data-toast]").filter({ hasText: words });

/** Thorn's page: Pat's Characters sheet opens on it, and the DM's opens it from its row. */
async function thorn(page: Page): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  let panel: Locator;
  if ((await tabs.count()) > 0 && (await tabs.first().isVisible())) {
    await openSideTab(page, "Characters");
    panel = page.getByRole("tabpanel", { name: "Characters" });
  } else {
    panel = page.locator('dialog[data-rvtt-sheet][aria-label="Characters"]');
    await panels(page, "Characters", panel);
  }
  const heading = panel.locator("[data-creature-heading]").filter({ hasText: "Thorn" });
  const opener = panel.locator(`[data-opener="character:${run.thorn}"]`);
  await heading.or(opener).first().waitFor();
  if ((await heading.count()) === 0) await opener.click();
  await heading.waitFor();
  return panel;
}

/** Opens a phone's sheet from the tool bar's Panels list. */
async function panels(page: Page, name: string, sheet: Locator): Promise<void> {
  if (await sheet.isVisible()) return;
  await closeSheets(page);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await sheet.waitFor();
}

async function closeSheets(page: Page): Promise<void> {
  const open = page.locator("dialog[data-rvtt-sheet]").filter({ visible: true });
  for (let i = 0; i < 3 && (await open.count()) > 0; i++) {
    const n = await open.count();
    await open.first().getByRole("button", { name: /^Close / }).first().click();
    await waitFor("a sheet put away", async () => ((await open.count()) < n ? true : null), 5_000);
  }
}

/** The field with Thorn's card notes on his page. */
async function notesOf(page: Page): Promise<{ panel: Locator; field: Locator }> {
  const panel = await thorn(page);
  await openGroup(panel, "Notes");
  const field = panel.getByRole("textbox", { name: "Card notes" });
  await field.waitFor();
  return { panel, field };
}

/** Pat's phone joins the room under this name. */
async function joins(name: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color: "#30a46c" } });
  return ((await done.json()) as { member: { id: string } }).member.id;
}

async function offline(context: BrowserContext, page: Page, watch: ConsoleWatch): Promise<void> {
  watch.expectSocketFailures = true;
  await context.setOffline(true);
  await waitFor("the page to see it is offline", async () => ((await page.getByRole("status", { name: "Connected" }).count()) === 0 ? true : null), 20_000);
}

/** Pat's page, on a phone. */
async function patsPage(): Promise<void> {
  pat = await patContext.newPage();
  patConsole.attach(pat);
  patSocket = new SocketWatch("pat");
  await patSocket.attach(patContext, pat);
  await openPage(pat, `${server.origin}/r/${run.roomId}`);
  await connected(pat);
}

describe("raccoon-vtt: two windows that write one text", { timeout: 300_000 }, () => {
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
    if (run.roomId && dmContext) {
      const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } }).catch(() => null);
      if (!res?.ok()) console.error(`Deleting room ${run.roomId} answered ${res?.status()}`);
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("lt-1. a room with Pat's Thorn, whose card has notes", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec((await dm.locator("code").first().textContent()) ?? "");
    assert.ok(match);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.patId = await joins("Pat");
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor(NOTES), level: 5 } });
    await ops.send({ t: "character.update", characterId: run.thorn, patch: { classes: [{ id: "fighter", level: 5 }] } });
    await reads(NOTES);
    await patsPage();
  });

  test("lt-2. a note saved elsewhere while it is typed in stays out of the field, and the save holds both", async () => {
    const { panel, field } = await notesOf(dm);
    await field.focus();
    await field.evaluate((el) => (el as unknown as { setSelectionRange(a: number, b: number): void; value: string }).setSelectionRange(9_999, 9_999));
    await dm.keyboard.type("\nLikes Dana's dog.");
    const typed = `${NOTES}\nLikes Dana's dog.`;
    assert.equal(await field.inputValue(), typed);
    const { field: phone } = await notesOf(pat);
    await phone.fill(NOTES.replace("12 gp", "9 gp"));
    await phone.blur();
    await reads(NOTES.replace("12 gp", "9 gp"));
    await panel.getByText("This note has changed. Saving keeps those changes and adds yours.").waitFor();
    assert.equal(await field.inputValue(), typed, "nothing moves under the hand");
    await shots.take(dm, "lt-note-changed-desk");
    await field.blur();
    await reads(typed.replace("12 gp", "9 gp"));
    await toast(dm, "Card notes of Thorn had changed meanwhile. Both changes are saved.").waitFor();
    assert.equal(await field.inputValue(), typed.replace("12 gp", "9 gp"));
    await write(NOTES);
    await reads(NOTES);
  });

  test("lt-3. one line changed by both is not replaced: both versions stand under the field to choose from", async () => {
    const { panel, field } = await notesOf(dm);
    await field.fill(NOTES.replace("spiders", "the dark"));
    await write(NOTES.replace("spiders", "deep water"));
    await panel.getByText("This note has changed where you changed it.").waitFor();
    await field.blur();
    await panel.getByRole("group", { name: "In the room" }).waitFor();
    assert.equal(stored(), NOTES.replace("spiders", "deep water"));
    assert.equal(await field.inputValue(), NOTES.replace("spiders", "deep water"), "the field shows the room's");
    assert.match((await panel.getByRole("group", { name: "Yours" }).textContent()) ?? "", /the dark/);
    await panel.getByRole("button", { name: "Keep both" }).scrollIntoViewIfNeeded();
    // The versions say it themselves once they are in sight.
    await toast(dm, "Not saved: Card notes of Thorn.").waitFor({ state: "detached" });
    await shots.take(dm, "lt-note-versions-desk");
    await pressSettled();
    await panel.getByRole("button", { name: "Keep both" }).click();
    await reads(`${NOTES.replace("spiders", "deep water")}\nAfraid of the dark.`);
    await panel.getByRole("group", { name: "Yours" }).waitFor({ state: "detached" });
    await write(NOTES);
    await reads(NOTES);
  });

  test("lt-4. written with no connection, the panel and then the page closed: it is offered as the page opens again", async () => {
    const { field } = await notesOf(pat);
    await offline(patContext, pat, patConsole);
    await field.fill(NOTES.replace("spiders", "the dark"));
    await field.blur();
    await closeSheets(pat);
    await write(NOTES.replace("spiders", "deep water"));
    await pat.close();
    await patContext.setOffline(false);
    patConsole.expectSocketFailures = false;
    await patsPage();
    const note = toast(pat, "Not saved: Card notes of Thorn. Your version is still here.");
    await note.waitFor({ timeout: 20_000 });
    await shots.take(pat, "lt-unsaved-toast-phone");
    assert.equal(stored(), NOTES.replace("spiders", "deep water"), "nothing is sent by itself");
    // The Menu has it too, for when the toast is gone.
    const menu = pat.locator('dialog[data-rvtt-sheet][aria-label="Menu"]');
    await panels(pat, "Menu", menu);
    const row = menu.getByRole("button", { name: /^Unsaved writing/ });
    await row.waitFor();
    await row.scrollIntoViewIfNeeded();
    await shots.take(pat, "lt-menu-row-phone");
    await row.tap();
    const dialog = pat.getByRole("dialog", { name: "Unsaved writing", exact: true });
    await dialog.getByRole("group", { name: "Yours" }).waitFor();
    await shots.take(pat, "lt-unsaved-dialog-phone");
    await pressSettled();
    await dialog.getByRole("button", { name: "Use yours" }).tap();
    await reads(NOTES.replace("spiders", "the dark"));
    await dialog.waitFor({ state: "detached" });
    await row.waitFor({ state: "detached" });
    assert.notEqual(await pat.evaluate(() => (globalThis as unknown as { document: { activeElement: { tagName: string } | null } }).document.activeElement?.tagName), "BODY", "the focus is not lost with the row");
    assert.deepEqual(await kept(pat), []);
    await write(NOTES);
    await reads(NOTES);
  });

  test("lt-4b. what one window still sends is not told of in another, and is there to choose once that window is closed", async () => {
    const other = await patContext.newPage();
    patConsole.attach(other);
    let slow = false;
    await other.routeWebSocket(/\/ws\?room=/, (page) => {
      const room = page.connectToServer();
      page.onMessage((message) => {
        if (!slow || !String(message).includes('"t":"op"')) room.send(message);
      });
    });
    await openPage(other, `${server.origin}/r/${run.roomId}`);
    await connected(other);
    const { field } = await notesOf(other);
    slow = true;
    await field.fill(`${NOTES}\nSnores.`);
    await field.blur();
    await waitFor("the device to keep it", async () => ((await kept(other)).length === 1 ? true : null));
    const turnsTo = (page: Page) => page.evaluate(() => void (globalThis as unknown as EventTarget).dispatchEvent(new Event("focus")));
    const note = toast(pat, "Not saved: Card notes of Thorn. Your version is still here.");
    await turnsTo(pat);
    await pat.waitForTimeout(3_000);
    assert.equal(await note.count(), 0, "the window that sends it answers for it");
    await other.close();
    await turnsTo(pat);
    await note.waitFor();
    assert.equal(stored(), NOTES);
    await note.getByRole("button", { name: /^Show/ }).tap();
    const dialog = pat.getByRole("dialog", { name: "Unsaved writing", exact: true });
    await dialog.getByText("The page was closed before the room answered. The room does not hold this now.").waitFor();
    await shots.take(pat, "lt-closed-window-phone");
    await pressSettled();
    await dialog.getByRole("button", { name: "Save yours" }).tap();
    await reads(`${NOTES}\nSnores.`);
    await dialog.waitFor({ state: "detached" });
    await waitFor("the device to keep nothing", async () => ((await kept(pat)).length === 0 ? true : null));
    await write(NOTES);
    await reads(NOTES);
  });

  test("lt-5. written with no connection and nothing else changed there: it goes out as the connection is back, without a word", async () => {
    const { field } = await notesOf(pat);
    await offline(patContext, pat, patConsole);
    await field.fill(`${NOTES}\nSings badly.`);
    await field.blur();
    await closeSheets(pat);
    await patContext.setOffline(false);
    await connected(pat);
    patConsole.expectSocketFailures = false;
    await reads(`${NOTES}\nSings badly.`);
    assert.equal(await pat.locator("[data-toast]").count(), 0);
    await waitFor("the device to keep nothing", async () => ((await kept(pat)).length === 0 ? true : null));
  });

  test("lt-5b. written with no connection and no room on the device: Unsaved writing has it meanwhile, and closing the page asks first", async () => {
    const { field } = await notesOf(pat);
    await offline(patContext, pat, patConsole);
    // Every write fails as on a full device, until `full` is false.
    const device = (full: boolean) =>
      pat.evaluate((full) => {
        const { prototype } = (globalThis as unknown as { Storage: { prototype: { setItem(...entry: string[]): void; was?(...entry: string[]): void } } }).Storage;
        prototype.was ??= prototype.setItem;
        prototype.setItem = full
          ? () => {
              throw new Error("full");
            }
          : prototype.was;
      }, full);
    await device(true);
    await field.fill(`${NOTES}\nHums.`);
    await field.blur();
    const menu = pat.locator('dialog[data-rvtt-sheet][aria-label="Menu"]');
    await panels(pat, "Menu", menu);
    const row = menu.getByRole("button", { name: /^Unsaved writing/ });
    await row.tap();
    const dialog = pat.getByRole("dialog", { name: "Unsaved writing", exact: true });
    await dialog.getByText("The room has not answered yet. This device could not store it. It is only on this page.").waitFor();
    await dialog.getByRole("button", { name: "Copy yours" }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Discard yours" }).count(), 0, "it is on its way");
    await shots.take(pat, "lt-loose-phone");
    const asks = pat.waitForEvent("dialog");
    await pat.close({ runBeforeUnload: true });
    const question = await asks;
    assert.equal(question.type(), "beforeunload");
    await question.dismiss();
    await device(false);
    await patContext.setOffline(false);
    await connected(pat);
    patConsole.expectSocketFailures = false;
    await reads(`${NOTES}\nHums.`);
    await dialog.waitFor({ state: "detached" });
    await row.waitFor({ state: "detached" });
    await closeSheets(pat);
  });

  test("lt-6. two open Classes sheets: the second Save keeps the first one's class", async () => {
    const open = async (page: Page) => {
      const panel = await thorn(page);
      await openGroup(panel, "Uses and rest");
      await panel.getByRole("button", { name: "Edit classes" }).click();
      const sheet = page.getByRole("dialog", { name: "Classes", exact: true });
      await sheet.waitFor();
      return sheet;
    };
    const [mine, theirs] = [await open(pat), await open(dm)];
    await mine.getByRole("button", { name: "Add a class" }).tap();
    await mine.getByRole("combobox").last().selectOption({ label: "Wizard" });
    await theirs.getByRole("button", { name: "Add a class" }).click();
    await theirs.getByRole("combobox").last().selectOption({ label: "Rogue" });
    await theirs.getByRole("button", { name: "Save", exact: true }).click();
    await theirs.waitFor({ state: "detached" });
    await mine.getByText("These classes have changed. Saving keeps those changes and adds yours.").waitFor();
    await shots.take(pat, "lt-classes-changed-phone");
    await mine.getByRole("button", { name: "Save", exact: true }).tap();
    await mine.waitFor({ state: "detached" });
    const classes = () => dmSocket.state?.characters[run.thorn]?.classes?.map((c) => `${c.id} ${c.level}`);
    await waitFor("both classes in the room", () => (classes()?.length === 3 ? true : null));
    assert.deepEqual(classes(), ["fighter 5", "rogue 1", "wizard 1"]);
  });

  test("lt-7. two editors of one journal page: what the other window saved is kept, and a line both changed is asked about", async () => {
    const page = uuidv7();
    const [first, second] = ["blockone0001", "blocktwo0002"];
    const rumor = "The crypt is below the mill.\n\nNobody goes there after dark.";
    const texts = () => dmSocket.state?.journal[page]?.blocks.map((b) => b.text);
    await ops.send({ t: "journal.create", page: { id: page, title: "The old crypt", access: "all", blocks: [{ id: first, text: rumor }, { id: second, text: "The key is in the altar.", secret: true }] } });
    // The same DM at a narrow window beside the first.
    const beside = await dmContext.newPage();
    dmConsole.attach(beside);
    await beside.setViewportSize({ width: 390, height: 844 });
    await openPage(beside, `${server.origin}/r/${run.roomId}`);
    await connected(beside);
    const editor = async (of: Page) => {
      const dialog = of.getByRole("dialog", { name: "Edit The old crypt" });
      if (await dialog.isVisible()) return dialog;
      const edit = of.getByRole("button", { name: "Edit", exact: true });
      if (!(await edit.isVisible())) {
        if (of === dm) await openSideTab(dm, "Journal");
        else await panels(of, "Journal", of.locator('dialog[data-rvtt-sheet][aria-label="Journal"]'));
        const row = of.getByRole("button", { name: /^The old crypt/ });
        await row.or(edit).first().waitFor();
        if (await row.isVisible()) await row.click();
      }
      await edit.click();
      await dialog.waitFor();
      return dialog;
    };
    const mine = await editor(beside);
    await mine.getByRole("textbox", { name: "Secret 2" }).fill("The key is in the altar. It is rusty.");
    const theirs = await editor(dm);
    await theirs.getByRole("textbox", { name: "Text 1" }).fill(rumor.replace("the mill", "the old mill"));
    await theirs.getByRole("button", { name: "Save", exact: true }).click();
    await theirs.waitFor({ state: "detached" });
    await mine.getByText("This page has changed. Saving keeps those changes and adds yours.").waitFor();
    await shots.take(beside, "lt-page-changed-phone");
    await mine.getByRole("button", { name: "Save", exact: true }).click();
    await mine.waitFor({ state: "detached" });
    await waitFor("both changes on the page", () => (texts()?.[1]?.endsWith("rusty.") ? true : null));
    assert.deepEqual(texts(), [rumor.replace("the mill", "the old mill"), "The key is in the altar. It is rusty."]);
    await toast(beside, "Journal page The old crypt had changed meanwhile. Both changes are saved.").waitFor();

    const again = await editor(beside);
    await again.getByRole("textbox", { name: "Text 1" }).fill("The crypt is below the inn.\n\nNobody goes there after dark.");
    await (await editor(dm)).getByRole("textbox", { name: "Text 1" }).fill("The crypt is below the chapel.\n\nNobody goes there after dark.");
    await theirs.getByRole("button", { name: "Save", exact: true }).click();
    await theirs.waitFor({ state: "detached" });
    await again.getByText("This page has changed where you changed it: Text. Save shows both versions to choose from.").waitFor();
    await again.getByRole("button", { name: "Save", exact: true }).click();
    await again.getByRole("group", { name: "In the room" }).waitFor();
    await shots.take(beside, "lt-page-versions-phone");
    await again.getByRole("button", { name: "Back to editing" }).click();
    assert.equal(await again.getByRole("textbox", { name: "Text 1" }).inputValue(), "The crypt is below the inn.\n\nNobody goes there after dark.");
    await again.getByRole("button", { name: "Save", exact: true }).click();
    await pressSettled();
    await again.getByRole("button", { name: "Use yours" }).click();
    await again.waitFor({ state: "detached" });
    await waitFor("the version chosen", () => (texts()?.[0]?.includes("the inn") ? true : null));

    // Written for the DMs alone, on a page that is then shared.
    await ops.send({ t: "journal.update", pageId: page, patch: { access: "dm" } });
    await waitFor("the page is the DMs' own", () => (dmSocket.state?.journal[page]?.access === "dm" ? true : null));
    const last = await editor(beside);
    const typed = last.getByRole("textbox", { name: "Text 1" });
    await typed.fill("The innkeeper dug the crypt.");
    const was = (await typed.boundingBox())!.y;
    await ops.send({ t: "journal.update", pageId: page, patch: { access: "all" } });
    await last.getByText("Everyone can read this page now. Saving shows them what you wrote.").waitFor();
    await shots.take(beside, "lt-page-shared-phone");
    assert.ok(await last.getByRole("radio", { name: "Everyone" }).isChecked(), "the field says who reads the page by now");
    const moved = (await typed.boundingBox())!.y - was;
    assert.ok(Math.abs(moved) <= 1, `the text typed in moved by ${moved} px`);
    await last.getByRole("button", { name: "Cancel" }).click();
    // The question takes no press for half a second after it came up.
    await pressSettled();
    await last.getByRole("button", { name: "Discard", exact: true }).click();
    await last.waitFor({ state: "detached" });
    assert.ok(texts()?.[0]?.includes("the inn."), "nothing of it reached the page");
    await beside.close();
  });

  test("lt-8. a stat block's editor names the line both changed, and shows both versions of it", async () => {
    const owl = uuidv7();
    await ops.send({ t: "companionBlock.create", block: { ...emptyStatBlock(), id: owl, characterId: run.thorn, name: "Moss Owl", ac: 12 } });
    const panel = await thorn(pat);
    await openGroup(panel, "Companions");
    await panel.getByRole("button", { name: /^Stat blocks/ }).tap();
    await panel.getByRole("button", { name: /^Moss Owl/ }).tap();
    await pat.getByRole("button", { name: "Edit", exact: true }).tap();
    const editor = pat.getByRole("dialog", { name: "Edit Moss Owl" });
    await editor.getByRole("textbox", { name: "AC", exact: true }).fill("15");
    await ops.send({ t: "companionBlock.update", blockId: owl, patch: { ac: 13, languages: "Sylvan" } });
    await editor.getByText("This stat block has changed where you changed it: AC. Save shows both versions to choose from.").waitFor();
    await shots.take(pat, "lt-block-changed-phone");
    await editor.getByRole("button", { name: "Save", exact: true }).tap();
    await editor.getByRole("heading", { name: "AC" }).waitFor();
    await shots.take(pat, "lt-block-versions-phone");
    await pressSettled();
    await editor.getByRole("button", { name: "Use yours" }).tap();
    await editor.waitFor({ state: "detached" });
    const block = () => dmSocket.state?.companionBlocks?.[owl];
    await waitFor("the line chosen", () => (block()?.ac === 15 ? true : null));
    assert.equal(block()?.languages, "Sylvan", "the other line stays as it was changed");
    await panel.getByRole("button", { name: "Back to Thorn" }).tap();
    await closeSheets(pat);
  });

  test("lt-8b. a phone that joins as someone else while its page has no connection: that page becomes theirs, and nothing of the first goes out", async () => {
    await write(NOTES);
    await reads(NOTES);
    const { field } = await notesOf(pat);
    await offline(patContext, pat, patConsole);
    await field.fill("Pat's last words.");
    await field.blur();
    await waitFor("the device to keep it", async () => ((await kept(pat)).length === 1 ? true : null));
    await patContext.clearCookies();
    run.patId = await joins("Quinn");
    await ops.send({ t: "character.update", characterId: run.thorn, patch: { ownerIds: [run.patId] } });
    const socket = patSocket.sockets;
    await patContext.setOffline(false);
    await waitFor("the page to be Quinn's", () => (patSocket.sockets > socket && patSocket.you?.memberId === run.patId ? true : null), 30_000);
    await connected(pat);
    patConsole.expectSocketFailures = false;
    assert.equal(await (await notesOf(pat)).field.inputValue(), NOTES);
    await pat.waitForTimeout(3_000);
    assert.equal(stored(), NOTES);
    assert.equal(await toast(pat, "Not saved").count(), 0, "Quinn is shown nothing of Pat's");
    assert.equal((await kept(pat)).length, 1);
    await pat.evaluate(() => (globalThis as unknown as { localStorage: { clear(): void } }).localStorage.clear());
  });

  test("lt-9. a player taken out of the room keeps what they typed on the page, and the device forgets it", async () => {
    const { field } = await notesOf(pat);
    await offline(patContext, pat, patConsole);
    await field.fill("A word of farewell.");
    await field.blur();
    assert.equal((await kept(pat)).length, 1);
    const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}/members/${run.patId}`, { headers: { Origin: server.origin } });
    assert.ok(res.ok(), `taking Pat out answered ${res.status()}`);
    patConsole.allow = [/401|403|404/];
    await patContext.setOffline(false);
    await pat.getByRole("heading", { name: "Your unsaved writing" }).waitFor({ timeout: 30_000 });
    await pat.getByRole("group", { name: "Yours" }).getByText("A word of farewell.").waitFor();
    await shots.take(pat, "lt-out-of-the-room-phone");
    assert.deepEqual(await kept(pat), []);
  });

  test("np-10. a calendar and a date saved as the page closes are offered as it opens again, and go out as they were typed", async () => {
    await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "months", months: [{ name: "Frost", days: 30 }, { name: "Thaw", days: 30 }] } });
    const room = `${server.origin}/r/${run.roomId}`;
    const first = await HeldOps.open(dmContext, room, dmConsole);
    await openSideTab(first.page, "Time");
    await first.page.getByRole("button", { name: "Calendar…", exact: true }).click();
    const calendar = first.page.getByRole("dialog", { name: "Calendar", exact: true });
    await calendar.getByRole("textbox", { name: "Month 1 name", exact: true }).fill("Rime");
    await calendar.getByLabel("Day", { exact: true }).fill("20");
    first.hold("clock.update");
    await calendar.getByRole("button", { name: "Save", exact: true }).click();
    await first.waits();
    await first.page.close();

    const again = await HeldOps.open(dmContext, room, dmConsole);
    await toast(again.page, "Not saved: Calendar. Your version is still here.").getByRole("button", { name: /^Show/ }).click({ timeout: 20_000 });
    const unsaved = again.page.getByRole("dialog", { name: "Unsaved writing", exact: true });
    await unsaved.getByText("Rime, 30 days", { exact: true }).waitFor();
    await unsaved.getByRole("heading", { name: "Date and time", exact: true }).waitFor();
    await unsaved.getByText(/^Rime 20, .*, 8:00 AM$/).waitFor();
    await shots.take(again.page, "lt-calendar-unsaved-desk");
    await pressSettled();
    await unsaved.getByRole("button", { name: "Save yours", exact: true }).click();
    await unsaved.waitFor({ state: "detached" });
    await waitFor("both in the room", () => {
      const clock = dmSocket.state?.clock;
      return clock?.calendar.kind === "months" && clock.calendar.months[0]?.name === "Rime" && clock.t === 19 * 86_400 + 8 * 3_600 ? true : null;
    });
    assert.equal(again.ops("clock.update")[0]?.claim, first.ops("clock.update")[0]?.claim, "the same save, sent again");
    assert.deepEqual(await kept(again.page), []);
    await again.page.close();
  });

  test("lt-10. no page logged an error", () => {
    assert.deepEqual([dmConsole.errors, patConsole.errors], [[], []]);
  });
});

/** The keys of what the device keeps of anyone's writing. */
function kept(page: Page): Promise<string[]> {
  return page.evaluate(() => Object.keys((globalThis as unknown as { localStorage: Record<string, string> }).localStorage).filter((key) => key.startsWith("rvtt.edits.")));
}
