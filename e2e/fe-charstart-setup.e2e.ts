import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, diceFoldsOpen, openSideTab, OpSocket, Shots, sideTabName, SocketWatch, startServer, waitFor, wholeInReach, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup } from "./helpers/groups.ts";
import { undoSetup } from "./helpers/undoScope.ts";

/**
 * A new character's First steps (client/features/tokens/SetupGroup.tsx), the
 * sheets they open, and the name on a character's page that renames it, on
 * the real server serving the production build. Dana the DM is at a desk,
 * Pat is on a phone.
 * - cs-1: New character, then Create, shows four steps on a page nobody typed a class, a score or a roll into.
 * - cs-2: Classes: Fighter 3 saved, its lines following the level as it is typed, the step done, and focus on the next step.
 * - cs-3: the stat block, which Attacks waits for, with the level the classes gave and HP left alone.
 * - cs-4: Attacks: the editor opens on a weapon whose section is in view, and once it is saved the steps leave, with focus on the name.
 * - cs-10: an editor open as a tablet turns across 900 px: the first Back asks about what was typed, and the second closes the editor alone.
 * - cs-5: a tablet turned across 900 px with the Classes sheet open keeps the row typed in it, and its Save goes back to the page as it is now.
 * - cs-6: Class resources hidden while its sheet is open closes it for good and takes its step.
 * - cs-7: renamed from its page, the character takes the token named like it and not its disguise, and one Undo setup gives both names back.
 * - cs-8: a new character's save waits for a typed bonus on Pat's phone, and rolls with that one.
 * - cs-9: a stat block opened again while its Save is unanswered says "Saving…", and its fields come in with nothing moved under a finger. With no connection it opens without that Save, and says so.
 * - cs-10: no page logged an error.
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
let bryn: BrynsPage;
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

/** Where the two states of an editor opened again are looked at: a phone, the smallest one at the largest interface, and a desk. */
const EDITOR_SIZES = [
  { ...PHONE, scale: 1 },
  { width: 320, height: 568, scale: 1.3 },
  { ...DESK, scale: 1 },
];

/** A page of Pat's whose room can stop answering, or go away. */
class BrynsPage {
  readonly console = new ConsoleWatch("bryn");
  private context: BrowserContext | null = null;
  private toPage: ((m: string | Buffer) => void) | null = null;
  private held: (string | Buffer)[] | null = null;

  /** Bryn's page, the one Pat plays, at a size, in a new context. */
  async open(at: (typeof EDITOR_SIZES)[number]): Promise<Page> {
    await this.context?.close();
    this.held = null;
    const phone = at.width < 900;
    this.context = await browser.newContext({ viewport: { width: at.width, height: at.height }, ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : null) });
    await this.context.addCookies(await patContext.cookies(server.origin));
    await this.context.addInitScript((scale) => localStorage.setItem("rvtt.uiScale", scale), String(at.scale));
    const page = await this.context.newPage();
    this.console.attach(page);
    await page.routeWebSocket(/\/ws\?room=/, (ws) => {
      const upstream = ws.connectToServer();
      ws.onMessage((m) => upstream.send(m));
      upstream.onMessage((m) => (this.held ? this.held.push(m) : ws.send(m)));
      this.toPage = (m) => ws.send(m);
    });
    await page.goto(`${server.origin}/r/${run.roomId}`);
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    if (phone) {
      await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
      await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Characters/ }).tap();
    } else await openSideTab(page, "Characters");
    await openGroup(page, "Stat block");
    return page;
  }

  /** Every answer waits from here on. */
  hold(): void {
    this.held = [];
  }

  release(): void {
    const held = this.held ?? [];
    this.held = null;
    for (const m of held) this.toPage?.(m);
  }

  /** The connection goes, and the answers on their way with it. */
  async drop(): Promise<void> {
    this.console.expectSocketFailures = true;
    await this.context!.setOffline(true);
    this.held = null;
  }

  async connect(): Promise<void> {
    await this.context!.setOffline(false);
    await this.context!.pages()[0]!.getByRole("status", { name: "Connected" }).first().waitFor({ state: "attached", timeout: 20_000 });
    this.console.expectSocketFailures = false;
  }
}

/** This device's theme, chosen as another window of the app does. */
async function themeOf(page: Page, look: "dark" | "light"): Promise<void> {
  type Win = { dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string }) => unknown; document: { documentElement: { style: { colorScheme: string } } } };
  await page.evaluate((value) => {
    const win = globalThis as unknown as Win;
    localStorage.setItem("rvtt.theme", value);
    win.dispatchEvent(new win.StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
  }, look);
  await waitFor(`the ${look} theme`, () => page.evaluate((value) => ((globalThis as unknown as Win).document.documentElement.style.colorScheme === value ? true : null), look), 5_000);
}

/** What reaches past its own box sideways in a dialog, or past the dialog's. */
const cutIn = (root: Locator): Promise<string[]> =>
  root.evaluate((node) => {
    type El = { tagName: string; textContent: string | null; scrollWidth: number; clientWidth: number; getBoundingClientRect(): { left: number; right: number; width: number }; querySelector(s: string): El; querySelectorAll(s: string): Iterable<El> };
    const dialog = node as unknown as El;
    const { getComputedStyle } = globalThis as unknown as { getComputedStyle(el: El): { display: string } };
    const card = dialog.querySelector("section").getBoundingClientRect();
    return [...dialog.querySelectorAll("section > *, button, input, select, [role=status], p, strong")].flatMap((el) => {
      const box = el.getBoundingClientRect();
      const words = (el.textContent ?? "").trim().slice(0, 40);
      if (box.width === 0) return [];
      if (box.left < card.left - 0.5 || box.right > card.right + 0.5) return [`${el.tagName} "${words}" reaches past the card`];
      return el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline" ? [`${el.tagName} "${words}" is cut`] : [];
    });
  });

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
    bryn = new BrynsPage();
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
    // The lines under the row follow the number, and Enter keeps it with the sheet open and focus on it.
    const level = sheet.getByRole("textbox", { name: "Fighter level", exact: true });
    await level.click();
    await dm.keyboard.type("2");
    await sheet.getByText("Hit Point Dice: 2 d10.", { exact: true }).waitFor();
    await sheet.getByText(/^Level 2 in all\./).waitFor();
    await dm.keyboard.press("Enter");
    await focused(level, "the level after Enter");
    assert.equal(await sheet.count(), 1, "Enter sent the sheet");
    assert.equal(ilsa()?.classes, undefined);
    await sheet.getByRole("button", { name: "Fighter level plus 1" }).click();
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

  test("cs-10. an editor open as a tablet turns across 900 px stays over the Characters sheet: the first Back asks about what was typed, and the second closes the editor alone", async () => {
    const editors = [
      {
        step: "classes",
        async type() {
          const sheet = sheetOf(dm, "Classes");
          await sheet.getByRole("combobox", { name: "Class" }).selectOption("wizard");
          return sheet;
        },
      },
      {
        step: "statBlock",
        async type() {
          await sheetOf(dm, "Oswin's stat block").getByRole("button", { name: "D&D Beyond…", exact: true }).click();
          const sheet = sheetOf(dm, "D&D Beyond");
          await sheet.getByRole("textbox", { name: "Share link or character number", exact: true }).fill("https://www.dndbeyond.com/characters/678");
          return sheet;
        },
      },
    ] as const;
    for (const editor of editors) {
      panel = await danasPage(run.oswin, "Oswin");
      await step(panel, editor.step).getByRole("button").click();
      const sheet = await editor.type();
      try {
        await dm.setViewportSize(TABLET);
        const characters = dm.locator('dialog[data-rvtt-sheet][aria-label="Characters"]');
        await characters.waitFor();
        await dm.goBack();
        await sheet.getByText("Throw away your changes?").waitFor();
        assert.ok(await characters.isVisible(), `${editor.step}: the first Back closed the page under the editor`);
        if (editor.step === "classes") await shots.take(dm, "cs-10-back-asks-820");
        await dm.goBack();
        await gone(sheet, `${editor.step}: the editor after the second Back`);
        assert.ok(await characters.isVisible(), `${editor.step}: the second Back closed the page as well`);
        await step(danasPanel(), editor.step).getByRole("button").waitFor();
      } finally {
        await dm.setViewportSize(DESK);
      }
    }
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

  test("cs-7. a character of the party renamed from its page takes the token named like it and not its disguise, and one Undo setup gives both names back", async () => {
    // Out of the party, its tokens keep names of their own.
    await ops.send({ t: "character.update", characterId: run.oswin, patch: { party: true } });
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
    const oswinAgain = () => waitFor("Oswin again", () => (names() === "Oswin, Old Sailor" && dmSocket.state?.characters[run.oswin]?.name === "Oswin" ? true : null));
    await undoSetup(dm);
    await oswinAgain();

    // The name in Stats does the same.
    panel = await danasPage(run.oswin, "Oswin");
    const stats = panel.getByRole("button", { name: "Stats", exact: true });
    if ((await stats.getAttribute("aria-expanded")) === "false") await stats.click();
    await field.fill("Osric");
    await field.blur();
    await waitFor("Osric's token on Pat's phone from Stats", () => (names() === "Osric, Old Sailor" && dmSocket.state?.characters[run.oswin]?.name === "Osric" ? true : null));
    await undoSetup(dm);
    await oswinAgain();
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

  test("cs-9. Bryn gets a stat block", async () => {
    await ops.send({ t: "character.update", characterId: run.bryn, patch: { stats: { abilities: { str: 8, dex: 14, con: 12, int: 10, wis: 10, cha: 13 } } } });
  });

  for (const at of EDITOR_SIZES) {
    test(`cs-9. Bryn's stat block opened again before its Save is answered, at ${at.width} x ${at.height} and ${Math.round(at.scale * 100)}%`, async () => {
      const page = await bryn.open(at);
      const name = `${at.width}x${at.height}-${Math.round(at.scale * 100)}`;
      const place = at.width < 900 ? page.locator('dialog[data-rvtt-sheet][aria-label="Characters"]') : page.getByRole("tabpanel", { name: sideTabName("Characters") });
      const edit = place.getByRole("button", { name: "Edit", exact: true });
      const editor = sheetOf(page, "Bryn's stat block");
      const [cancel, close, saving] = [editor.getByRole("button", { name: "Cancel", exact: true }), editor.getByRole("button", { name: /^Close/ }), editor.getByRole("status").getByText("Saving…", { exact: true })];
      const strength = editor.getByLabel("Strength score");
      const lines: string[] = [];
      const measured = async (state: string) => {
        for (const look of ["light", "dark"] as const) {
          await themeOf(page, look);
          await shots.take(page, `cs-9-${name}-${state}-${look}`);
        }
        lines.push(...alignmentLines(await measureAlignment(editor), `${state} at ${name}`));
        for (const [what, control] of Object.entries({ Cancel: cancel, Close: close })) if (!(await wholeInReach(control))) lines.push(`${state} at ${name}: ${what} is cut`);
        lines.push(...(await cutIn(editor)).map((text) => `${state} at ${name}: ${text}`));
      };
      /** Saves a new Strength whose answer waits, and closes the editor on it. */
      const saveUnanswered = async (score: string) => {
        await edit.click();
        await strength.fill(score);
        bryn.hold();
        await editor.getByRole("button", { name: "Save", exact: true }).click();
        await cancel.click();
        await gone(editor, "the editor");
      };

      const first = String(10 + EDITOR_SIZES.indexOf(at) * 2);
      await saveUnanswered(first);
      await focused(edit, "Edit");
      await edit.click();
      await saving.waitFor();
      assert.equal(await strength.count(), 0, "fields shown before the answer");
      await measured("saving");
      const before = [await cancel.boundingBox(), await close.boundingBox()];
      const finger = before[0]!;
      bryn.release();
      await strength.waitFor();
      assert.equal(await strength.inputValue(), first);
      assert.deepEqual([await cancel.boundingBox(), await close.boundingBox()], before, "Cancel and Close stay where they were");
      const under = await page.evaluate(([x, y]) => (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): { closest(s: string): { textContent: string } | null } | null } }).document.elementFromPoint(x, y)?.closest("button")?.textContent, [finger.x + finger.width / 2, finger.y + finger.height / 2] as const);
      assert.equal(under, "Cancel", "the button under a finger on Cancel");
      await focused(editor, "the editor, as it opens at any other time");
      await measured("fields");
      await cancel.click();
      await gone(editor, "the editor");
      await focused(edit, "Edit");

      const second = String(Number(first) + 1);
      await saveUnanswered(second);
      await bryn.drop();
      await edit.click();
      const notice = editor.getByText("This shows the stat block without your last Save, which goes in once the connection is back.", { exact: false });
      await notice.waitFor();
      assert.equal(await strength.inputValue(), first, "the room's own copy");
      assert.equal(await wholeInReach(notice), true, "the whole notice shows");
      await measured("no-connection");
      await bryn.connect();
      await waitFor(`Strength ${second} at the server`, () => (dmSocket.state?.characters[run.bryn]?.stats?.abilities.str === Number(second) ? true : null), 20_000);
      await cancel.click();
      await gone(editor, "the editor");
      assert.deepEqual(lines, []);
    });
  }

  test("cs-10. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
    assert.deepEqual(bryn.console.errors, []);
  });
});
