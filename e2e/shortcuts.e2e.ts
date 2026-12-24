import { pointerText } from "./helpers/pointerText.ts";
import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { ConsoleWatch, OpSocket, openSideTab, pagePoint, pickOption, pickTool, pressOption, reopenRoom, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { pressFast } from "./helpers/pace.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * The shortcut sheet (docs/design/design-v1-dm-tools.md 3.14): the keys, then on
 * a desktop what a key or another mouse button does with a click, a drag
 * or the wheel, on every device the drags of attached tokens, and on an
 * Android phone its Back button, each for the viewer's role. The DM opens it with `?` on a computer, and a player from
 * Menu, This device, on a phone. Full screen (lib/fullscreen.ts) rides
 * along: the top bar's button, its key and its Menu switch on a computer,
 * and the switch alone on a phone. On the computer, the DM moves Fog's
 * key from the sheet, swaps it with Ruler's and resets them all
 * (state/keyBindings.ts). In a 390 px window at 130%, Change and Reset
 * keep clear of every row's words. Then a second press of a tool's key
 * moves through its main choice (docs/design/design-v1-tool-cycle.md 8), on the
 * computer and on the phone with a keyboard. On a scene of several floors,
 * `[` and `]` show the floor below and the floor above
 * (docs/design/design-v1-floors.md 7.2).
 *
 * It runs with `pnpm test:e2e` on its own port: E2E_PORT plus fourteen.
 * The other environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 14;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-shortcuts-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let playerContext: BrowserContext;
let dm: Page;
let player: Page;
const dmSocket = new SocketWatch("dm");
const playerSocket = new SocketWatch("player");
const dmConsole = new ConsoleWatch("dm");
const playerConsole = new ConsoleWatch("player");

const run = {
  roomId: "",
  roomName: `E2E shortcuts ${new Date().toISOString().slice(0, 19)}`,
  password: "",
};

/** What the rows under one of the sheet's headings say you do: the text of each row's heading cell. */
function inputs(sheet: Locator, heading: string): Promise<string[]> {
  return sheet.getByRole("heading", { name: heading, exact: true }).locator("xpath=ancestor::section[1]").locator("th").allTextContents();
}

/** The sheet's section headings, in order. */
function headings(sheet: Locator): Promise<string[]> {
  return sheet.getByRole("heading", { level: 3 }).allTextContents();
}

/** The page's own full screen element's tag: "HTML" for the whole page, or null. */
function fullscreenTag(page: Page): Promise<string | null> {
  return page.evaluate(() => (globalThis as unknown as { document: { fullscreenElement: { tagName: string } | null } }).document.fullscreenElement?.tagName ?? null);
}

async function fullscreenIs(page: Page, on: boolean, what: string): Promise<void> {
  await waitFor(what, async () => (((await fullscreenTag(page)) === "HTML") === on ? true : null));
}

/** Whether a tap at the middle of `target` lands on it, so nothing, the page in full screen included, covers it. */
async function onTop(target: Locator): Promise<boolean> {
  return target.evaluate((el) => {
    const r = (el as unknown as { getBoundingClientRect(): { left: number; top: number; width: number; height: number } }).getBoundingClientRect();
    const hit = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): unknown } }).document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && (el as unknown as { contains(other: unknown): boolean }).contains(hit);
  });
}

/** Chrome on an Android phone, whose Back button the room answers. */
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

describe("raccoon-vtt shortcut sheet on a desktop and an Android phone", { timeout: 120_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    playerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: ANDROID_UA });
    dm = await dmContext.newPage();
    player = await playerContext.newPage();
    dmConsole.attach(dm);
    playerConsole.attach(player);
    await dmSocket.attach(dmContext, dm);
    await playerSocket.attach(playerContext, player);
  });

  after(async () => {
    cycle.ops?.close();
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, playerConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("1. the DM creates a room on a computer and a player joins from a phone", async () => {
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
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();

    // A new device is answered 403 by GET /me before it joins, which Chrome logs.
    playerConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByLabel("Player password").fill(run.password);
    await player.getByRole("button", { name: "Next" }).click();
    await player.getByLabel("Your name").fill("Pat");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await waitFor("the player's snapshot", () => playerSocket.state);
    playerConsole.allow = [];
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("2. on a computer, ? shows the DM's keys, then the mouse with keys, and no Android row", async () => {
    await dm.keyboard.press("?");
    const sheet = dm.getByRole("dialog", { name: "Shortcuts" });
    await sheet.waitFor();
    const titles = await headings(sheet);
    assert.deepEqual(titles.slice(0, 3), ["Keys", "Mouse with keys", "Mouse and touch"], titles.join(", "));
    assert.ok(!titles.includes("Android"), titles.join(", "));
    for (const surface of ["Side panel tabs", "Handout viewer", "Token window", "Initiative", "Roll requests", "Token and character fields", "Label, pin and light panes", "Dialogs", "Images"]) {
      assert.ok(titles.includes(surface), `${surface} in ${titles.join(", ")}`);
    }
    // Request a roll's fields send it (docs/design/design-v1-roll-request.md 8).
    assert.deepEqual(await inputs(sheet, "Roll requests"), ["Enter", "ContextMenu, Shift+F10", "Up, Down, Home, End"]);
    assert.equal(await sheet.getByRole("region").count(), 0, "headings, not landmarks");

    const keys = await inputs(sheet, "Keys");
    for (const k of ["Ctrl+Z", "T", "H", "/", "?", "U", "Escape", "Ctrl+V (Cmd+V on a Mac)"]) assert.ok(keys.includes(k), `${k} in ${keys.join(", ")}`);
    assert.deepEqual(await inputs(sheet, "Mouse with keys"), [
      "Shift or Ctrl+click a token (Cmd on a Mac)",
      "Shift or Ctrl+drag on empty map (Cmd on a Mac)",
      "Right-click a token",
      "Alt+drag a token (Option on a Mac)",
      "Drag with the right or middle button",
      "Space+drag",
      "Ctrl+wheel, or a pinch on a trackpad",
      "Ctrl+wheel, or a pinch on a trackpad",
      "Right-click a roll button",
      "Double-click the side panel's edge",
    ]);
    // pa: the side panel's width, its own section after the tabs (docs/design/design-v1-panel-size.md 6).
    assert.deepEqual(await inputs(sheet, "Side panel width"), ["Left, Right", "Home, End", "Escape"]);
    assert.deepEqual(await inputs(sheet, "Initiative"), ["Enter", "Escape", "Enter", "ContextMenu, Shift+F10", "Up, Down, Home, End"], "the DM types several values");
    // dpf1: a roll button's one-roll options by its keys, after the panel's own (docs/design/design-v1-roll-mode-menu.md 7).
    assert.deepEqual((await inputs(sheet, "Dice")).slice(-2), ["ContextMenu, Shift+F10", "Up, Down, Home, End"]);
    await shots.take(dm, "shortcuts-dm-computer");
    await sheet.getByRole("heading", { name: "Mouse with keys", exact: true }).scrollIntoViewIfNeeded();
    await shots.take(dm, "shortcuts-dm-computer-mouse");
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
  });

  test("ambc-2. on a phone, This device starts with every group folded, each saying what it holds, no line under its header and every name at one edge, in line, and a group opened stays open through a reload", async () => {
    const openThisDevice = async () => {
      await player.locator('button[title="Panels"]').click();
      await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
      await player.getByRole("button", { name: /^This device/ }).click();
      const menu = player.getByRole("dialog", { name: "Menu" });
      await menu.getByRole("button", { name: "Interface size", exact: true }).waitFor();
      return menu;
    };
    const groupsOf = (menu: Locator) =>
      menu.locator("[data-panel-group]").evaluateAll((boxes) =>
        boxes.map((box) => {
          type El = { querySelector(s: string): El | null; getAttribute(n: string): string | null; textContent: string | null; getBoundingClientRect(): { left: number }; ownerDocument: { getElementById(id: string): El | null } };
          const el = box as unknown as El;
          const fold = el.querySelector("[data-group-fold]");
          const name = el.querySelector("[data-group-name]");
          const style = (globalThis as unknown as { getComputedStyle(e: unknown): { borderTopWidth: string } }).getComputedStyle(box);
          const described = fold?.getAttribute("aria-describedby");
          return {
            name: name?.textContent ?? "",
            left: name?.getBoundingClientRect().left ?? NaN,
            line: style.borderTopWidth !== "0px",
            open: fold?.getAttribute("aria-expanded") ?? null,
            summary: described ? (el.ownerDocument.getElementById(described)?.textContent ?? "") : null,
          };
        }),
      );
    let menu = await openThisDevice();
    // Nothing stored: setup folds below 900 px (docs/design/design-v1-panel-groups.md 6.2).
    const start = await groupsOf(menu);
    assert.deepEqual(start.map((g) => g.name), ["Interface size", "Theme", "Screen", "Battery", "Map detail", "Weather", "Sounds", "Rolls", "Shortcuts", "Screen reader", "Sheet handle"]);
    assert.deepEqual(start.map((g) => g.open), start.map(() => "false"), "every group folded");
    assert.deepEqual(start.map((g) => g.line), start.map((_, i) => i > 0), "no line under the sheet's header, one over every other group");
    for (const g of start) assert.ok(Math.abs(g.left - start[0]!.left) <= 1, `${g.name}'s name at ${g.left}, Interface size's at ${start[0]!.left}`);
    const summaries = Object.fromEntries(start.map((g) => [g.name, g.summary]));
    assert.equal(summaries["Interface size"], "100%");
    assert.equal(summaries.Theme, "Dark");
    assert.equal(summaries.Screen, "Full screen off");
    assert.equal(summaries.Battery, "Low power off");
    assert.match(summaries["Map detail"] ?? "", /^Phone size/);
    assert.match(summaries.Weather ?? "", /^Moving/);
    assert.match(summaries.Sounds ?? "", /^(Volume \d+%|Muted)$/);
    assert.equal(summaries.Rolls, "Roll animation on");
    assert.equal(summaries.Shortcuts, null, "Shortcuts holds no setting to sum up");
    assert.equal(summaries["Sheet handle"], "Ringed tail");
    assert.deepEqual(alignmentLines(await measureAlignment(menu), "This device folded on a phone"), []);
    await shots.take(player, "ambc-2-this-device-folded");
    // The viewer's tap is kept on this device.
    await menu.getByRole("button", { name: "Rolls", exact: true }).click();
    await menu.locator("[data-dice-set]").first().waitFor();
    assert.deepEqual(alignmentLines(await measureAlignment(menu.getByRole("button", { name: "Rolls", exact: true }).locator("xpath=ancestor::h3[1]")), "This device's Rolls header open"), []);
    await player.reload();
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    menu = await openThisDevice();
    assert.deepEqual((await groupsOf(menu)).filter((g) => g.open === "true").map((g) => g.name), ["Rolls"], "Rolls stays open through a reload, and only Rolls");
    // Roll animation's switch is this role's Dice animation (docs/design/design-v1-features.md 3, D-261127-301): off, the part hides in Features, the old key is never written, and on again it shows.
    type Store = { localStorage: { getItem(k: string): string | null } };
    const stored = () => player.evaluate(() => ["rvtt.features", "rvtt.rollAnimation"].map((k) => (globalThis as unknown as Store).localStorage.getItem(k)));
    const animation = menu.getByRole("switch", { name: "Roll animation" });
    await animation.click();
    await waitFor("Dice animation hidden for the player", async () => ((await stored())[0] === JSON.stringify({ v: 1, dm: {}, player: { diceAnimation: false } }) ? true : null));
    assert.equal((await stored())[1], null, "the old key is never written");
    assert.equal(await menu.getByRole("button", { name: /^Features/ }).innerText().then((t) => t.includes("1 hidden")), true);
    await animation.click();
    await waitFor("Dice animation shown again", async () => ((await stored())[0] === JSON.stringify({ v: 1, dm: {}, player: {} }) ? true : null));
    await menu.getByRole("button", { name: "Rolls", exact: true }).click();
    await player.keyboard.press("Escape");
  });

  test("3. on an Android phone, Menu, This device shows a player's keys and the Back button, and nothing for the mouse or the DM", async () => {
    await player.locator('button[title="Panels"]').click();
    await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
    await player.getByRole("button", { name: /^This device/ }).click();
    // This device's groups start folded on a phone (docs/design/design-v1-panel-groups.md 6.2).
    await openGroup(player.getByRole("dialog", { name: "Menu" }), "Shortcuts");
    await player.getByRole("button", { name: "Show the shortcuts" }).click();
    const sheet = player.getByRole("dialog", { name: "Shortcuts" });
    await sheet.waitFor();
    const titles = await headings(sheet);
    // A phone drags with a finger, so the drags of attached tokens show there too (docs/design/design-v1-attach.md 4.6).
    assert.deepEqual(titles.slice(0, 3), ["Keys", "Mouse and touch", "Android"], titles.join(", "));
    assert.ok(!titles.includes("Mouse with keys"), titles.join(", "));
    assert.ok(!titles.includes("Label, pin and light panes"), "the panes are the DM's");
    // A player's roll card: Enter sends a typed total, or rolls from the Bonus or Extra dice field (docs/design/design-v1-roll-request.md 8).
    assert.deepEqual(await inputs(sheet, "Roll requests"), ["Enter", "Enter", "ContextMenu, Shift+F10", "Up, Down, Home, End"]);

    const keys = await inputs(sheet, "Keys");
    for (const k of ["Ctrl+Z", "V", "N", "U", "/", "Escape"]) assert.ok(keys.includes(k), `${k} in ${keys.join(", ")}`);
    for (const k of ["T", "H", "Ctrl+V (Cmd+V on a Mac)"]) assert.ok(!keys.includes(k), `the DM's ${k} is not a player's`);
    assert.deepEqual(await inputs(sheet, "Android"), ["Back button"]);
    // dpf1: a phone's hold and a reader's double-tap and hold open a roll's one-roll options, and its keys are listed too.
    const pointer = await inputs(sheet, "Mouse and touch");
    for (const row of ["Hold a roll button", "Double-tap and hold a roll button with a screen reader"]) assert.ok(pointer.includes(row), `${row} in ${pointer.join(", ")}`);
    // sbr: the stat block's ability boxes and their rolls (docs/design/design-v1-stat-block-rolls.md 13).
    for (const row of [await pointerText(sheet, "Tap, hold or right-click an ability box in a stat block"), "Hold or right-click a roll in an ability's rolls"]) assert.ok(pointer.includes(row), `sbr-sheet: ${row} in ${pointer.join(", ")}`);
    const fields = await inputs(sheet, "Token and character fields");
    assert.deepEqual(fields.slice(2, 7), ["Enter, Space, Down, ContextMenu, Shift+F10", "Up", "ContextMenu, Shift+F10", "Escape", "Up, Down, Home, End"], `sbr-sheet: the ability keys follow the field keys: ${fields.join(" | ")}`);
    assert.deepEqual((await inputs(sheet, "Dice")).slice(-2), ["ContextMenu, Shift+F10", "Up, Down, Home, End"]);
    assert.deepEqual(await inputs(sheet, "Initiative"), ["Enter", "Escape", "ContextMenu, Shift+F10", "Up, Down, Home, End"], "only the DM types several values");
    assert.deepEqual(await inputs(sheet, "Handout viewer"), ["+, -", "0", "Arrow keys", "Page Down, Page Up", "Space, Shift+Space", "Home, End"]);
    await shots.take(player, "shortcuts-player-android");
    await sheet.getByRole("heading", { name: "Android", exact: true }).scrollIntoViewIfNeeded();
    await shots.take(player, "shortcuts-player-android-back");
    await player.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
  });

  test("vol-k. U mutes and unmutes this device, the sheet says so for both roles, and This device's mute toggle names U in its tooltip and aria-keyshortcuts", async () => {
    await dm.keyboard.press("?");
    const sheet = dm.getByRole("dialog", { name: "Shortcuts" });
    await sheet.waitFor();
    await sheet.getByText("Mute or unmute this device's sound", { exact: true }).waitFor();
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    const choice = () => dm.evaluate(() => localStorage.getItem("rvtt.roomSound"));
    const before = await choice();
    await dm.keyboard.press("u");
    await waitFor("U mutes", async () => ((await choice()) === "off" ? true : null));
    await dm.keyboard.press("u");
    await waitFor("U unmutes", async () => ((await choice()) === "on" ? true : null));
    // The toggle does what U does, so it names the key.
    await openSideTab(dm, "Menu");
    const menu = dm.getByRole("tabpanel", { name: sideTabName("Menu") });
    // The page's back sits in the side panel's header, outside the tab panel.
    const back = dm.getByRole("button", { name: /^Back to Menu/ });
    if (await back.isVisible()) await back.click();
    await menu.getByRole("button", { name: /^This device/ }).click();
    await openGroup(menu, "Sounds");
    const toggle = menu.getByRole("button", { name: "Mute", exact: true });
    assert.equal(await toggle.getAttribute("aria-keyshortcuts"), "U");
    const tip = await toggle.evaluate((el) => {
      const doc = (globalThis as unknown as { document: { getElementById(id: string): { getAttribute(name: string): string | null; textContent: string | null } | null } }).document;
      for (const id of (el.getAttribute("aria-describedby") ?? "").split(" ")) {
        const t = doc.getElementById(id);
        if (t?.getAttribute("role") === "tooltip") return t.textContent;
      }
      return null;
    });
    assert.equal(tip, "Mute (U)");
    if (before === null) await dm.evaluate(() => localStorage.removeItem("rvtt.roomSound"));
    await back.click();
  });

  test("3b. on a 320 px phone at 130%, the sheet scrolls only down: a key's note wraps under its keycap", async () => {
    await player.setViewportSize({ width: 320, height: 568 });
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await player.locator('button[title="Panels"]').click();
    await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
    await player.getByRole("button", { name: /^This device/ }).click();
    // This device's groups start folded on a phone (docs/design/design-v1-panel-groups.md 6.2).
    await openGroup(player.getByRole("dialog", { name: "Menu" }), "Shortcuts");
    await player.getByRole("button", { name: "Show the shortcuts" }).click();
    const sheet = player.getByRole("dialog", { name: "Shortcuts" });
    await sheet.waitFor();
    const paste = sheet.getByRole("heading", { name: "Images", exact: true });
    await paste.scrollIntoViewIfNeeded();
    const wide = await sheet.evaluate((root) => {
      type El = { scrollWidth: number; clientWidth: number; tagName: string; textContent: string | null };
      const all = [root as unknown as El, ...(Array.from((root as unknown as { querySelectorAll(s: string): ArrayLike<unknown> }).querySelectorAll("*")) as El[])];
      return all.filter((el) => el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1).map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 30)}: ${el.scrollWidth} > ${el.clientWidth}`);
    });
    assert.deepEqual(wide, [], "content wider than its box at 320 px and 130%");
    await shots.take(player, "shortcuts-player-320-130-paste");
    await player.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await player.setViewportSize({ width: 390, height: 844 });
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("fs-a. full screen on a computer by the top bar's button, W and Menu, This device, and on a 390 px phone by the Menu alone, with sheets on top", async () => {
    const bar = dm.locator("header:has(h1)").first();
    await bar.getByRole("button", { name: "Full screen", exact: true }).click();
    await fullscreenIs(dm, true, "full screen by the top bar");
    const leave = bar.getByRole("button", { name: "Leave full screen", exact: true });
    await leave.waitFor();
    // A sheet opened in full screen shows over it, and Escape still closes it.
    await dm.keyboard.press("?");
    const sheet = dm.getByRole("dialog", { name: "Shortcuts" });
    await sheet.waitFor();
    assert.equal(await onTop(sheet.getByRole("heading", { name: "Keys", exact: true })), true, "the shortcut sheet shows in full screen");
    assert.ok((await inputs(sheet, "Keys")).includes("W"), "the sheet lists W");
    await shots.take(dm, "fs-a-dm-full-screen-sheet");
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await leave.click();
    await fullscreenIs(dm, false, "out of full screen by the top bar");
    await bar.getByRole("button", { name: "Full screen", exact: true }).waitFor();

    // W, from the button that kept focus, and never while typing in a field.
    await dm.keyboard.press("w");
    await fullscreenIs(dm, true, "full screen by W");
    await leave.waitFor();
    await dm.keyboard.press("w");
    await fullscreenIs(dm, false, "out of full screen by W");
    await dm.keyboard.press("/");
    const search = dm.getByRole("searchbox", { name: "Search the scene" }).or(dm.getByRole("textbox", { name: "Search the scene" }));
    await waitFor("the outliner's search focused", () => search.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement));
    await dm.keyboard.press("w");
    assert.equal(await search.inputValue(), "w", "W typed into the field");
    assert.equal(await fullscreenTag(dm), null, "W in a field leaves full screen alone");
    await search.fill("");

    // Menu, This device: a switch named Full screen, checked while the page is in it.
    await openSideTab(dm, "Menu");
    await dm.getByRole("button", { name: /^This device/ }).click();
    const toggle = dm.getByRole("switch", { name: "Full screen" });
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    await toggle.click();
    await fullscreenIs(dm, true, "full screen by Menu, This device");
    await waitFor("the switch on", async () => ((await toggle.getAttribute("aria-checked")) === "true" ? true : null));
    await leave.waitFor();
    await toggle.click();
    await fullscreenIs(dm, false, "out of full screen by the switch");
    await waitFor("the switch off", async () => ((await toggle.getAttribute("aria-checked")) === "false" ? true : null));

    // A phone's top bar has no room and no button for it. Its Menu has the switch, and its sheet stays over the page in full screen.
    assert.equal(await player.locator("header:has(h1)").first().getByRole("button", { name: /full screen/i }).count(), 0, "no full screen button in a 390 px top bar");
    await player.locator('button[title="Panels"]').click();
    await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
    await player.getByRole("button", { name: /^This device/ }).click();
    await openGroup(player.getByRole("dialog", { name: "Menu" }), "Screen");
    const phoneToggle = player.getByRole("switch", { name: "Full screen" });
    // The sheet's own button fills the sheet, not the page, so it goes by a name of its own.
    const menuSheet = player.getByRole("dialog").filter({ has: phoneToggle });
    assert.equal(await menuSheet.getByRole("button", { name: "Expand sheet" }).count(), 1, "the sheet's own button is Expand sheet");
    assert.equal(await menuSheet.getByRole("button", { name: /full screen/i }).count(), 0, "one Full screen control in the sheet");
    await phoneToggle.tap();
    await fullscreenIs(player, true, "a phone in full screen by Menu, This device");
    await waitFor("the phone's switch on", async () => ((await phoneToggle.getAttribute("aria-checked")) === "true" ? true : null));
    assert.equal(await onTop(phoneToggle), true, "the Menu's sheet stays over the page in full screen");
    await shots.take(player, "fs-a-phone-full-screen-menu");
    await phoneToggle.tap();
    await fullscreenIs(player, false, "the phone out of full screen");
    await player.keyboard.press("Escape");
  });

  test("kb-a. on a computer, the DM moves Fog's key from the sheet: the old key stops, the new one picks Fog, the tooltip and the sheet say so, a reload keeps it, a swap with Ruler works, and Reset all keys gives the defaults back", async () => {
    const tools = dm.getByRole("navigation", { name: "Tools" });
    const fog = tools.getByRole("button", { name: "Fog", exact: true });
    const ruler = tools.getByRole("button", { name: "Ruler", exact: true });
    const toolIs = async (button: Locator, what: string) => waitFor(what, async () => ((await button.getAttribute("aria-pressed")) === "true" ? true : null));
    /** A tool's tooltip, which a mouse's toolbar shows in place of a native title: the one its description names. */
    const tipOf = (button: Locator) =>
      button.evaluate((el) => {
        const doc = (globalThis as unknown as { document: { getElementById(id: string): { getAttribute(name: string): string | null; textContent: string | null } | null } }).document;
        for (const id of (el.getAttribute("aria-describedby") ?? "").split(" ")) {
          const tip = doc.getElementById(id);
          if (tip?.getAttribute("role") === "tooltip") return tip.textContent;
        }
        return null;
      });
    const openSheet = async () => {
      await dm.keyboard.press("?");
      const sheet = dm.getByRole("dialog", { name: "Shortcuts" });
      await sheet.waitFor();
      return sheet;
    };
    const closeSheet = async (sheet: Locator) => {
      await dm.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });
    };
    /** The key a row of the sheet shows, by the shortcut's name. */
    const keyOf = (sheet: Locator, name: string) => sheet.locator("tr", { has: dm.getByRole("button", { name: `Change the key for ${name}`, exact: true }) }).locator("th").textContent();
    const stored = () => dm.evaluate(() => localStorage.getItem("rvtt.keys"));

    await dm.keyboard.press("v");
    assert.equal(await tipOf(fog), "Fog (F)", "the tooltip names the default key");
    assert.equal(await fog.getAttribute("title"), null, "a computer's tool has the shared tooltip, never a native title");
    let sheet = await openSheet();
    const change = sheet.getByRole("button", { name: "Change the key for Fog", exact: true });
    // Escape while the row waits cancels the wait and leaves the sheet open.
    await change.click();
    await sheet.locator("table").getByText("Press a key, or Escape to cancel.").waitFor();
    await dm.keyboard.press("Escape");
    await sheet.locator("table").getByText("Press a key, or Escape to cancel.").waitFor({ state: "detached" });
    assert.equal(await sheet.isVisible(), true, "Escape cancelled the wait, not the sheet");
    // A key that stays as it is is refused with its reason, and the row still waits.
    await change.click();
    await dm.keyboard.press("ArrowUp");
    await sheet.locator("table").getByText("The arrow and Page keys stay for moving and raising tokens. Press another key, or Escape to cancel.").waitFor();
    await dm.keyboard.press("k");
    await waitFor("Fog's row to show K", async () => ((await keyOf(sheet, "Fog")) === "K" ? true : null));
    await sheet.getByRole("button", { name: "Reset the key for Fog", exact: true }).waitFor();
    assert.equal(await stored(), '{"v":1,"keys":{"tool:fog":"k"}}', "only the change is kept");
    await shots.take(dm, "kb-a-dm-fog-on-k");
    await closeSheet(sheet);

    assert.equal(await tipOf(fog), "Fog (K)", "the tooltip names the new key at once");
    // It shows on hover, as every icon alone's name does, and closes the name keyboard focus showed on Ruler: one at a time (LP8-UI-8). Only focus a key moves shows a name, so Tab takes it there from Select.
    await dm.keyboard.press("v");
    await tools.getByRole("button", { name: "Select", exact: true }).focus();
    await dm.keyboard.press("Tab");
    await dm.locator('[role="tooltip"]:popover-open', { hasText: /^Ruler/ }).waitFor();
    await fog.hover();
    await dm.locator('[role="tooltip"]:popover-open', { hasText: "Fog (K)" }).waitFor();
    assert.equal(await dm.locator('[role="tooltip"]:popover-open').count(), 1, "two names show at once");
    await dm.mouse.move(0, 0);
    await dm.keyboard.press("f");
    await dm.waitForTimeout(150);
    assert.equal(await fog.getAttribute("aria-pressed"), "false", "F no longer picks Fog");
    await dm.keyboard.press("k");
    await toolIs(fog, "K to pick Fog");
    await dm.keyboard.press("v");

    // A reload keeps it, on this device.
    await dm.reload();
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.equal(await tipOf(fog), "Fog (K)", "the tooltip after a reload");
    await dm.keyboard.press("k");
    await toolIs(fog, "K to pick Fog after a reload");
    await dm.keyboard.press("v");

    // Ruler's R: already taken, so the sheet offers to swap.
    sheet = await openSheet();
    assert.equal(await keyOf(sheet, "Fog"), "K", "the sheet after a reload");
    const fogChange = sheet.getByRole("button", { name: "Change the key for Fog", exact: true });
    await fogChange.click();
    await dm.keyboard.press("r");
    await sheet.locator("table").getByText("Already Ruler.").waitFor();
    // Escape there is Cancel, and the sheet stays.
    await dm.keyboard.press("Escape");
    await sheet.locator("table").getByText("Already Ruler.").waitFor({ state: "detached" });
    assert.equal(await keyOf(sheet, "Fog"), "K", "nothing changed");
    await fogChange.click();
    await dm.keyboard.press("r");
    await sheet.locator("table").getByText("Already Ruler.").waitFor();
    const swap = sheet.getByRole("button", { name: "Swap", exact: true });
    await waitFor("focus on Swap", () => swap.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement));
    await shots.take(dm, "kb-a-dm-already-ruler");
    await swap.click();
    await waitFor("Fog on R and Ruler on K", async () => ((await keyOf(sheet, "Fog")) === "R" && (await keyOf(sheet, "Ruler")) === "K" ? true : null));
    await closeSheet(sheet);
    assert.equal(await tipOf(fog), "Fog (R)");
    assert.equal(await tipOf(ruler), "Ruler (K)");
    await dm.keyboard.press("r");
    await toolIs(fog, "R to pick Fog");
    await dm.keyboard.press("k");
    await toolIs(ruler, "K to pick Ruler");
    await dm.keyboard.press("v");

    // Reset all keys asks for a second tap, then every key is its default again.
    sheet = await openSheet();
    await sheet.locator("footer").getByRole("button", { name: "Reset all keys", exact: true }).click();
    await sheet.locator("footer").getByRole("button", { name: await pointerText(sheet.locator("footer"), "Tap again to reset all keys"), exact: true }).click();
    await waitFor("the defaults", async () => ((await keyOf(sheet, "Fog")) === "F" && (await keyOf(sheet, "Ruler")) === "R" ? true : null));
    assert.equal(await sheet.getByRole("button", { name: /^Reset the key for/ }).count(), 0, "nothing left to reset");
    assert.equal(await stored(), '{"v":1,"keys":{}}');
    await closeSheet(sheet);
    assert.equal(await tipOf(fog), "Fog (F)");
    await dm.keyboard.press("f");
    await toolIs(fog, "F to pick Fog again");
    await dm.keyboard.press("v");

    // A touch phone with no keyboard keeps the plain list. The reload forgets the keys pressed on it in the steps before, which a page takes for a keyboard's.
    await player.reload();
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await player.locator('button[title="Panels"]').click();
    await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
    await player.getByRole("button", { name: /^This device/ }).click();
    // This device's groups start folded on a phone (docs/design/design-v1-panel-groups.md 6.2).
    await openGroup(player.getByRole("dialog", { name: "Menu" }), "Shortcuts");
    await player.getByRole("button", { name: "Show the shortcuts" }).click();
    const phoneSheet = player.getByRole("dialog", { name: "Shortcuts" });
    await phoneSheet.waitFor();
    assert.equal(await phoneSheet.getByRole("button", { name: /^Change the key for/ }).count(), 0, "no Change on a touch phone");
    assert.equal(await phoneSheet.getByRole("button", { name: "Reset all keys" }).count(), 0);
    await phoneSheet.getByRole("button", { name: /^Close/ }).first().tap();
    await phoneSheet.waitFor({ state: "detached" });
  });

  test("FU40-B ISO5-SHEET-WIDE. at 390 and 320 px, 130%, shortcut words and every rebind or conflict control fit and stay reachable", async () => {
    const previousViewport = dm.viewportSize();
    const previous = await dm.evaluate(() => {
      const storage = (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage;
      return ["rvtt.uiScale", "rvtt.keys"].map((key) => [key, storage.getItem(key)] as const);
    });
    try {
      for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
        await dm.setViewportSize(size);
        await dm.evaluate(() => {
          const storage = (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage;
          storage.setItem("rvtt.uiScale", "1.3");
          // A preexisting Fog binding leaves Turn left unbound, so its conflict offers Take.
          storage.setItem("rvtt.keys", JSON.stringify({ v: 1, keys: { "tool:fog": "q" } }));
        });
        await reopenRoom(dm);
        await dm.getByRole("status", { name: "Connected" }).first().waitFor();
        await dm.keyboard.press("?");
        const sheet = dm.getByRole("dialog", { name: "Shortcuts" });
        await sheet.waitFor();
        // Draw on K, so one row also offers Reset.
        await sheet.getByRole("button", { name: "Change the key for Draw", exact: true }).click();
        await dm.keyboard.press("k");
        await sheet.getByRole("button", { name: "Reset the key for Draw", exact: true }).waitFor();

        const layout = await sheet.evaluate((root) => {
          type Rect = { left: number; right: number; top: number; bottom: number };
          type Node = { nodeType: number; textContent: string | null; childNodes: ArrayLike<Node> };
          type El = Node & { nextElementSibling: El | null; tagName: string; querySelector(s: string): El | null; querySelectorAll(s: string): ArrayLike<El>; getBoundingClientRect(): Rect; getAttribute(n: string): string | null; scrollWidth: number; clientWidth: number };
          const doc = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: Node): void; getClientRects(): ArrayLike<Rect> } } }).document;
          const overlaps = (a: Rect, b: Rect) => a.right > b.left + 0.5 && a.left < b.right - 0.5 && a.bottom > b.top + 0.5 && a.top < b.bottom - 0.5;
          // A cell's words as the boxes of their lines, so a word under a button is found however the cell wraps.
          const lines = (cell: Node): Rect[] => {
            const out: Rect[] = [];
            const walk = (n: Node) => {
              if (n.nodeType === 3 && (n.textContent ?? "").trim()) {
                const range = doc.createRange();
                range.selectNodeContents(n);
                out.push(...Array.from(range.getClientRects()));
              }
              Array.from(n.childNodes).forEach(walk);
            };
            walk(cell);
            return out;
          };
          const el = root as unknown as El;
          const covered: string[] = [];
          let longest = { words: "", lines: 0 };
          let rows = 0;
          for (const row of Array.from(el.querySelectorAll("tr"))) {
            const key = row.querySelector("th");
            const words = row.querySelector("td");
            if (!key || !words) continue;
            const ownButtons = Array.from(row.querySelectorAll("button"));
            const next = row.nextElementSibling;
            const buttons = ownButtons.length > 0 ? ownButtons : next?.querySelector("td")?.getAttribute("headers") === key.getAttribute("id") ? Array.from(next.querySelectorAll("button")) : [];
            if (buttons.length === 0) continue;
            rows++;
            const boxes = [...lines(key), ...lines(words)];
            for (const button of buttons) {
              for (const box of boxes) if (overlaps(button.getBoundingClientRect(), box)) covered.push(`${button.getAttribute("aria-label")} over "${(words.textContent ?? "").trim()}"`);
            }
            const text = (words.textContent ?? "").trim();
            if (text.length > longest.words.length) longest = { words: text, lines: new Set(lines(words).map((r) => Math.round(r.top))).size };
          }
          const wide = [el, ...Array.from(el.querySelectorAll("*"))].filter((e) => e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.tagName} ${e.scrollWidth} > ${e.clientWidth}`);
          return { rows, covered, longest, wide };
        });
        assert.ok(layout.rows >= 20, `only ${layout.rows} rows with Change`);
        assert.deepEqual(layout.covered, [], `a button over a row's words at ${size.width} px and 130%`);
        assert.ok(layout.longest.lines >= 2, `the longest row, "${layout.longest.words}", is on ${layout.longest.lines} line`);
        assert.deepEqual(layout.wide, [], `content wider than its box at ${size.width} px and 130%`);
        await shots.take(dm, `fu40-b-shortcuts-${size.width}-130-top`);
        await sheet.getByText(layout.longest.words, { exact: true }).scrollIntoViewIfNeeded();
        await shots.take(dm, `fu40-b-shortcuts-${size.width}-130-longest`);

        const controlsFit = async (conflict = false) => {
          const bounds = await sheet.boundingBox();
          assert.ok(bounds);
          for (const control of await sheet.getByRole("button", { name: conflict ? /^(Swap|Take|Cancel)$/ : /^(Change the key for |Reset the key for )/ }).all()) {
            await control.scrollIntoViewIfNeeded();
            const box = await control.boundingBox();
            assert.ok(box && box.x >= bounds.x - 1 && box.x + box.width <= bounds.x + bounds.width + 1, `${size.width}: ${await control.getAttribute("aria-label") ?? await control.innerText()} extends outside the sheet`);
            await control.click({ trial: true });
          }
        };
        await controlsFit();
        await sheet.getByRole("button", { name: "Change the key for Draw", exact: true }).click();
        await dm.keyboard.press("r");
        await sheet.locator("table").getByText("Already Ruler.").waitFor();
        await controlsFit(true);
        await shots.take(dm, `fu40-b-shortcuts-${size.width}-130-conflict`);
        await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
        await sheet.getByRole("button", { name: "Change the key for Turn left", exact: true }).click();
        await dm.keyboard.press("r");
        await sheet.getByRole("button", { name: "Take", exact: true }).waitFor();
        await controlsFit(true);
        await shots.take(dm, `fu40-b-shortcuts-${size.width}-130-take`);
        await sheet.getByRole("button", { name: "Cancel", exact: true }).click();

        await sheet.locator("footer").getByRole("button", { name: "Reset all keys", exact: true }).click();
        await sheet.locator("footer").getByRole("button", { name: await pointerText(sheet.locator("footer"), "Tap again to reset all keys"), exact: true }).click();
        await sheet.getByRole("button", { name: "Reset the key for Draw", exact: true }).waitFor({ state: "detached" });
        await dm.keyboard.press("Escape");
        await sheet.waitFor({ state: "detached" });
      }
    } finally {
      // Restore storage before reloading, which also closes a listening or conflict row after any assertion failure.
      await dm.evaluate((entries) => {
        const storage = (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void; removeItem(k: string): void } }).localStorage;
        for (const [key, value] of entries) {
          if (value === null) storage.removeItem(key);
          else storage.setItem(key, value);
        }
      }, previous);
      if (previousViewport) await dm.setViewportSize(previousViewport);
      await reopenRoom(dm);
      await dm.getByRole("status", { name: "Connected" }).first().waitFor();
      await dm.getByRole("dialog", { name: "Shortcuts" }).waitFor({ state: "detached" });
    }
  });

  // ------------------------------------------------ the tool cycle (docs/design/design-v1-tool-cycle.md 8)

  /** The tool's own options row, by its tool's name. */
  const optionsOf = (page: Page, tool: string) => page.getByRole("toolbar", { name: `${tool} options` });
  const toolButton = (page: Page, name: string) => page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name, exact: true });
  const voice = (page: Page) => page.locator("[data-rvtt-tool-status]");
  const said = async (page: Page) => ((await voice(page).textContent()) ?? "").trim();
  /** Marks what the status holds now, so `saidNothing` can tell that no press since said anything, even words that repeat. */
  const markSaid = (page: Page) => voice(page).locator("span").evaluate((el) => el.setAttribute("data-old", ""));
  const saidNothing = async (page: Page) => (await voice(page).locator("span[data-old]").count()) === 1;
  const saidNow = async (page: Page, words: string) => waitFor(`the status to say "${words}"`, async () => ((await voice(page).locator("span:not([data-old])").count()) === 1 && (await said(page)) === words ? true : null));
  /** A key with focus off any field, so it reaches the room. */
  const keyOn = async (page: Page, key: string) => {
    await page.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur?(): void } | null } }).document.activeElement?.blur?.());
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  };
  const chipShows = (page: Page, tool: string, group: string, value: string) =>
    waitFor(`${tool}'s ${group} to show ${value}`, async () => ((await optionsOf(page, tool).getByRole("button", { name: new RegExp(`^${group}: ${value}( |$)`) }).count()) > 0 ? true : null));
  const checked = (page: Page, tool: string, option: string) =>
    waitFor(`${tool}'s ${option} to be checked`, async () => ((await optionsOf(page, tool).getByRole("radio", { name: option, exact: true }).first().isChecked()) ? true : null));
  const cycle = { sceneId: "", bounds: { w: 0, h: 0 }, ops: null as OpSocket | null };
  const clickCell = async (page: Page, cell: { x: number; y: number }) => {
    const p = await pagePoint(page, cycle.bounds, { x: cell.x + 0.5, y: cell.y + 0.5 });
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(150);
  };
  /** The newest `aoe` frame the player's page received: an area preview the DM shares. */
  const lastAoe = () => {
    for (let i = playerSocket.received.length - 1; i >= 0; i--) {
      const frame = JSON.parse(playerSocket.received[i]!) as { t?: string; e?: { k?: string; shape?: string; size?: number; origin?: { x: number; y: number } } };
      if (frame.e?.k === "aoe") return frame.e;
    }
    return null;
  };

  test("tc-a. on a computer, A with another tool picks Area as it was, and again moves its shape: on, back with Shift, once while held, shown from a tuck, a plain area at its own size and point, Fireball held, and a trap's area saved with its new shape", async () => {
    cycle.sceneId = dmSocket.state!.meta.playerSceneId!;
    cycle.bounds = dmSocket.state!.scenes[cycle.sceneId]!.bounds;
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    cycle.ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await keyOn(dm, "r");
    await markSaid(dm);
    await keyOn(dm, "a");
    await chipShows(dm, "Area", "Shape", "Cone");
    assert.ok(await saidNothing(dm), "picking the tool says nothing");

    await keyOn(dm, "a");
    await chipShows(dm, "Area", "Shape", "Sphere");
    await saidNow(dm, "Area: Sphere");
    await shots.take(dm, "tc-a-dm-sphere");
    await keyOn(dm, "Shift+A");
    await chipShows(dm, "Area", "Shape", "Cone");
    await keyOn(dm, "Shift+A");
    await chipShows(dm, "Area", "Shape", "Emanation");
    await saidNow(dm, "Area: Emanation");

    // Held down, a key moves once: its repeats do nothing.
    await dm.keyboard.down("a");
    await dm.keyboard.down("a");
    await dm.keyboard.down("a");
    await dm.keyboard.up("a");
    await dm.waitForTimeout(150);
    await chipShows(dm, "Area", "Shape", "Cone");

    // Tucked by a tap, A shows the row and moves in one press.
    await toolButton(dm, "Area").click();
    await waitFor("Area's options tucked", async () => ((await dm.locator('[role="toolbar"][data-rvtt-arrangement]').getAttribute("data-rvtt-tucked")) === "" ? true : null));
    await keyOn(dm, "a");
    await waitFor("Area's options shown", async () => ((await dm.locator('[role="toolbar"][data-rvtt-arrangement]').getAttribute("data-rvtt-tucked")) === null ? true : null));
    await chipShows(dm, "Area", "Shape", "Sphere");

    // A plain area being placed takes the next shape at that shape's own size, at the same point, and players see it change.
    await keyOn(dm, "Shift+A");
    await chipShows(dm, "Area", "Shape", "Cone");
    await clickCell(dm, { x: 10, y: 8 });
    await optionsOf(dm, "Area").getByRole("button", { name: "Place", exact: true }).waitFor();
    await pressOption(dm, "Area", "Shared");
    const cone = await waitFor("the shared cone", () => (lastAoe()?.shape === "cone" ? lastAoe() : null));
    await keyOn(dm, "a");
    const sphere = await waitFor("the shared sphere", () => (lastAoe()?.shape === "sphere" ? lastAoe() : null));
    assert.equal(sphere.size, 20, "a sphere's own size");
    assert.deepEqual([sphere.origin?.x, sphere.origin?.y], [cone.origin?.x, cone.origin?.y], "at the same point");
    await optionsOf(dm, "Area").getByText("20 ft Sphere").first().waitFor();
    await optionsOf(dm, "Area").getByRole("button", { name: "Cancel", exact: true }).click();
    await optionsOf(dm, "Area").getByRole("button", { name: "Place", exact: true }).waitFor({ state: "detached" });

    // Fireball's area, tucked: A shows the row, keeps the spell and says why.
    const spell = optionsOf(dm, "Area").locator("[data-options-row]").getByRole("combobox", { name: "Spell" });
    await spell.fill("Fireball");
    await spell.press("Enter");
    await optionsOf(dm, "Area").getByRole("button", { name: "Cancel", exact: true }).waitFor();
    await toolButton(dm, "Area").click();
    await markSaid(dm);
    await keyOn(dm, "a");
    await saidNow(dm, "The spell sets the shape. Cancel to pick another.");
    await chipShows(dm, "Area", "Shape", "Sphere");
    assert.equal(await dm.locator('[role="toolbar"][data-rvtt-arrangement]').getAttribute("data-rvtt-tucked"), null, "the row shows");
    // Placed, its line names the spell it kept.
    await clickCell(dm, { x: 14, y: 8 });
    await optionsOf(dm, "Area").getByText("Fireball").first().waitFor();
    await shots.take(dm, "tc-a-dm-fireball-held");
    await optionsOf(dm, "Area").getByRole("button", { name: "Cancel", exact: true }).click();

    // A trap's area takes the next shape, and Save still puts it into the trap.
    const trapId = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await cycle.ops.send({ t: "trap.create", trap: { id: trapId, sceneId: cycle.sceneId, name: "Cycle Pit", zone: { cells: [{ x: 4, y: 4, w: 1, h: 1 }] }, rig } });
    await waitFor("the trap in the DM's view", () => dmSocket.state?.traps[trapId]);
    await pickTool(dm, "Trap");
    await clickCell(dm, { x: 4, y: 4 });
    const pane = dm.getByRole("dialog", { name: "Edit trap" });
    await pane.waitFor();
    const fold = pane.getByRole("button", { name: "Targets", exact: true });
    if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
    await pane.getByRole("radiogroup", { name: "Targets" }).getByRole("radio", { name: "Everyone in an area" }).click();
    await pane.getByRole("button", { name: "Place the area", exact: true }).click();
    await optionsOf(dm, "Area").waitFor();
    await clickCell(dm, { x: 12, y: 6 });
    const before = (await optionsOf(dm, "Area").getByRole("button", { name: /^Shape: / }).first().getAttribute("aria-label")) ?? "";
    await keyOn(dm, "a");
    await waitFor("the trap's area on its next shape", async () => (((await optionsOf(dm, "Area").getByRole("button", { name: /^Shape: / }).first().getAttribute("aria-label")) ?? before) !== before ? true : null));
    const shapeNow = /^Shape: (\w+)/.exec((await optionsOf(dm, "Area").getByRole("button", { name: /^Shape: / }).first().getAttribute("aria-label")) ?? "")?.[1]?.toLowerCase();
    await optionsOf(dm, "Area").getByRole("button", { name: "Save to trap", exact: true }).click();
    await waitFor("the trap hits the area of the new shape", () => {
      const hits = dmSocket.state?.traps[trapId]?.rig?.hits as { area?: { shape?: string } } | string | undefined;
      return typeof hits === "object" && hits.area?.shape === shapeNow ? true : null;
    });
    await pane.waitFor();
    await pane.getByRole("button", { name: "Done", exact: true }).click();
    await pane.waitFor({ state: "detached" });
    await keyOn(dm, "v");
  });

  test("tc-b. on a computer, D moves Draw's drawing tool through Eraser and back to Pen, holds a shape with corners and text waiting, leaves a stroke being drawn as it is, and A types into the spell field", async () => {
    await keyOn(dm, "d");
    await chipShows(dm, "Draw", "Drawing tool", "Pen");
    for (const mode of ["Line", "Arrow", "Box", "Circle", "Shape", "Text", "Eraser", "Pen"]) {
      await keyOn(dm, "d");
      await chipShows(dm, "Draw", "Drawing tool", mode);
      await saidNow(dm, `Draw: ${mode}`);
    }

    // A shape with two corners holds, and so does text waiting for its words, with focus on its Cancel.
    for (let i = 0; i < 5; i++) await keyOn(dm, "d");
    await chipShows(dm, "Draw", "Drawing tool", "Shape");
    await clickCell(dm, { x: 6, y: 6 });
    await clickCell(dm, { x: 9, y: 6 });
    await optionsOf(dm, "Draw").getByRole("button", { name: "Finish", exact: true }).waitFor();
    await markSaid(dm);
    await keyOn(dm, "d");
    await saidNow(dm, "Finish or cancel the shape first.");
    await chipShows(dm, "Draw", "Drawing tool", "Shape");
    await optionsOf(dm, "Draw").getByRole("button", { name: "Undo corner", exact: true }).waitFor();
    await shots.take(dm, "tc-b-dm-shape-held");
    await optionsOf(dm, "Draw").getByRole("button", { name: "Cancel", exact: true }).click();
    await keyOn(dm, "d");
    await chipShows(dm, "Draw", "Drawing tool", "Text");
    await clickCell(dm, { x: 7, y: 9 });
    const text = optionsOf(dm, "Draw").getByRole("textbox", { name: "Text" });
    await text.waitFor();
    await text.fill("Here be");
    const cancel = optionsOf(dm, "Draw").getByRole("button", { name: "Cancel", exact: true });
    await cancel.focus();
    await markSaid(dm);
    await dm.keyboard.press("d");
    await saidNow(dm, "Add or cancel the text first.");
    assert.equal(await text.inputValue(), "Here be", "the text kept");
    await chipShows(dm, "Draw", "Drawing tool", "Text");
    await cancel.click();

    // During a mouse drag, D moves nothing: the stroke goes on as Pen.
    await keyOn(dm, "d");
    await keyOn(dm, "d");
    await chipShows(dm, "Draw", "Drawing tool", "Pen");
    const strokes = () => Object.values(dmSocket.state?.drawings ?? {}).filter((d) => d?.kind === "free").length;
    const had = strokes();
    const a = await pagePoint(dm, cycle.bounds, { x: 14.5, y: 4.5 });
    const b = await pagePoint(dm, cycle.bounds, { x: 18.5, y: 7.5 });
    await markSaid(dm);
    await dm.mouse.move(a.x, a.y);
    await dm.mouse.down();
    await dm.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
    await dm.keyboard.press("d");
    await dm.mouse.move(b.x, b.y, { steps: 5 });
    await dm.mouse.up();
    await waitFor("the stroke drawn as Pen", () => (strokes() > had ? true : null));
    await chipShows(dm, "Draw", "Drawing tool", "Pen");
    assert.ok(await saidNothing(dm), "a press during a drag says nothing");

    // A typed in the spell field is a letter of the spell.
    await keyOn(dm, "a");
    const shapeBefore = await optionsOf(dm, "Area").getByRole("button", { name: /^Shape: / }).first().getAttribute("aria-label");
    const spell = optionsOf(dm, "Area").locator("[data-options-row]").getByRole("combobox", { name: "Spell" });
    await spell.click();
    await dm.keyboard.press("a");
    assert.equal(await spell.inputValue(), "a");
    assert.equal(await optionsOf(dm, "Area").getByRole("button", { name: /^Shape: / }).first().getAttribute("aria-label"), shapeBefore);
    await spell.fill("");
    await keyOn(dm, "v");
  });

  test("tc-c. on a computer, F moves Fog's Clear or add fog and keeps a polygon's corners and the line, R moves the Ruler's Measure and a reload keeps it, T moves Add token's blank kind and leaves three goblins waiting, and V, P, M and G only show their options", async () => {
    await cycle.ops!.send({ t: "scene.update", sceneId: cycle.sceneId, patch: { fogEnabled: true } });
    await waitFor("fog on", () => (dmSocket.state?.scenes[cycle.sceneId]?.fogEnabled ? true : null));
    await keyOn(dm, "f");
    await checked(dm, "Fog", "Clear fog");
    await pickOption(dm, "Fog", "Shape", "Polygon");
    await clickCell(dm, { x: 3, y: 3 });
    await clickCell(dm, { x: 6, y: 3 });
    const line = async () => ((await optionsOf(dm, "Fog").locator("[data-options-line]").first().textContent()) ?? "").trim();
    const lineBefore = await line();
    await keyOn(dm, "f");
    await checked(dm, "Fog", "Add fog");
    await saidNow(dm, "Fog: Add fog");
    assert.equal(await line(), lineBefore, "the line as it was");
    await keyOn(dm, "f");
    await checked(dm, "Fog", "Clear fog");
    assert.equal(await optionsOf(dm, "Fog").getByRole("button", { name: "Undo corner", exact: true }).isEnabled(), true, "the corners kept");
    await optionsOf(dm, "Fog").getByRole("button", { name: "Undo corner", exact: true }).click();
    await optionsOf(dm, "Fog").getByRole("button", { name: "Undo corner", exact: true }).click();
    await pickOption(dm, "Fog", "Shape", "Rectangle");

    // R, R: Walking, kept on this device through a reload, then Straight again.
    await keyOn(dm, "r");
    await keyOn(dm, "r");
    await saidNow(dm, "Ruler: Walking");
    assert.equal(await dm.evaluate(() => localStorage.getItem("rvtt.ruler.measure")), "walking");
    await dm.reload();
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await keyOn(dm, "v");
    await keyOn(dm, "r");
    await checked(dm, "Ruler", "Walking");
    await keyOn(dm, "r");
    await checked(dm, "Ruler", "Straight");

    // T, T: Blank NPC. With three goblins waiting, T leaves them waiting.
    await keyOn(dm, "t");
    await chipShows(dm, "Add token", "Blank token kind", "Blank monster");
    await keyOn(dm, "t");
    await chipShows(dm, "Add token", "Blank token kind", "Blank NPC");
    await saidNow(dm, "Add token: Blank NPC");
    await openSideTab(dm, "Monsters");
    await dm.getByRole("tabpanel").getByRole("searchbox", { name: "Search monsters" }).fill("goblin");
    await dm.getByRole("tabpanel").getByRole("button", { name: /^Goblin/ }).first().click();
    await pressFast(dm.getByRole("tabpanel").getByRole("button", { name: "How many plus 1", exact: true }), 2);
    await dm.getByRole("tabpanel").getByRole("button", { name: "Place 3 on the map", exact: true }).click();
    const waiting = optionsOf(dm, "Add token").getByText(/Click the map to place 3 × Goblin/);
    await waiting.first().waitFor();
    await markSaid(dm);
    await keyOn(dm, "t");
    await waiting.first().waitFor();
    assert.ok(await saidNothing(dm), "nothing said with goblins waiting");
    await optionsOf(dm, "Add token").getByRole("button", { name: "Cancel", exact: true }).click();

    // V, P, M and G have no main choice: pressed again they only show their tucked options.
    for (const [key, name] of [["v", "Select"], ["p", "Ping"], ["m", "Pin"], ["g", "Line up grid"]] as const) {
      await keyOn(dm, key);
      if (key === "v") await optionsOf(dm, "Select").waitFor({ state: "detached" }).catch(() => undefined);
      else {
        await toolButton(dm, name).click();
        await waitFor(`${name}'s options tucked`, async () => ((await dm.locator('[role="toolbar"][data-rvtt-arrangement]').getAttribute("data-rvtt-tucked")) === "" ? true : null));
      }
      await markSaid(dm);
      await keyOn(dm, key);
      if (key !== "v") await waitFor(`${name}'s options shown`, async () => ((await dm.locator('[role="toolbar"][data-rvtt-arrangement]').getAttribute("data-rvtt-tucked")) === null ? true : null));
      assert.ok(await saidNothing(dm), `${name}: nothing said`);
    }
    await keyOn(dm, "v");
  });

  test("tc-c2. on the player's phone with a keyboard, R moves the Ruler's Measure to Walking and says so, and with a panel's sheet over the options A moves Area's shape, says so, and the row shows it once the sheet closes (TC-ASTRA-04)", async () => {
    await keyOn(player, "v");
    await keyOn(player, "r");
    // Test 3 left Menu's sheet open over the options.
    for (let i = 0; i < 3 && (await player.locator('[role="toolbar"][data-rvtt-arrangement]').count()) === 0; i++) await keyOn(player, "Escape");
    await optionsOf(player, "Ruler").waitFor();
    await markSaid(player);
    await keyOn(player, "r");
    await saidNow(player, "Ruler: Walking");
    assert.equal(await player.evaluate(() => localStorage.getItem("rvtt.ruler.measure")), "walking");
    await keyOn(player, "r");
    await saidNow(player, "Ruler: Straight");

    await keyOn(player, "a");
    await chipShows(player, "Area", "Shape", "Cone");
    await player.locator('button[title="Panels"]').click();
    await waitFor("a panel's sheet over the options", async () => ((await player.locator('[role="toolbar"][data-rvtt-arrangement]').count()) === 0 ? true : null));
    assert.equal(await player.locator('[aria-modal="true"]').count(), 0, "the sheet is not modal");
    await markSaid(player);
    await keyOn(player, "a");
    await saidNow(player, "Area: Sphere");
    await shots.take(player, "tc-c2-player-sheet-area-sphere");
    await keyOn(player, "Escape");
    await chipShows(player, "Area", "Shape", "Sphere");
    await keyOn(player, "v");
  });

  test("tc-d. on a computer, D with Draw's Stroke pop-up open closes it and moves to Line, Area moved to K moves with K and not A, and the sheet's Toolbar row says what the key does", async () => {
    await keyOn(dm, "d");
    await chipShows(dm, "Draw", "Drawing tool", "Pen");
    await optionsOf(dm, "Draw").getByRole("button", { name: /^Stroke: / }).click();
    const stroke = dm.getByRole("dialog", { name: "Stroke" });
    await stroke.waitFor();
    await stroke.getByRole("radio", { name: "Thick", exact: true }).focus();
    await dm.keyboard.press("d");
    await stroke.waitFor({ state: "detached" });
    await chipShows(dm, "Draw", "Drawing tool", "Line");
    await keyOn(dm, "Shift+D");
    await chipShows(dm, "Draw", "Drawing tool", "Pen");

    await dm.keyboard.press("?");
    let sheet = dm.getByRole("dialog", { name: "Shortcuts" });
    await sheet.waitFor();
    const row = sheet.getByRole("heading", { name: "Toolbar", exact: true }).locator("xpath=ancestor::section[1]").locator("tr", { hasText: "The tool's key" });
    const words = ((await row.locator("td").first().textContent()) ?? "").trim();
    assert.ok(words.startsWith("Show its hidden options and go to its next main choice, such as Area's next shape. With Shift on a letter key, the one before. It never hides them"), words);
    await sheet.getByRole("button", { name: "Change the key for Area", exact: true }).click();
    await dm.keyboard.press("k");
    await sheet.getByRole("button", { name: "Reset the key for Area", exact: true }).waitFor();
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await keyOn(dm, "k");
    await chipShows(dm, "Area", "Shape", "Cone");
    await keyOn(dm, "k");
    await chipShows(dm, "Area", "Shape", "Sphere");
    await saidNow(dm, "Area: Sphere");
    await markSaid(dm);
    await keyOn(dm, "a");
    await chipShows(dm, "Area", "Shape", "Sphere");
    assert.ok(await saidNothing(dm), "A does nothing");
    await keyOn(dm, "Shift+K");
    await chipShows(dm, "Area", "Shape", "Cone");
    await dm.keyboard.press("?");
    sheet = dm.getByRole("dialog", { name: "Shortcuts" });
    await sheet.getByRole("button", { name: "Reset the key for Area", exact: true }).click();
    await sheet.getByRole("button", { name: "Reset the key for Area", exact: true }).waitFor({ state: "detached" });
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await keyOn(dm, "v");
  });

  test("tc-e. on a computer, F while Fog's options still load moves the choice, and the row arrives showing Add fog", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await dm.route("**/assets/Options-*.js", async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes("Clear or add fog")) await held;
      await route.fulfill({ response, body });
    });
    try {
      await reopenRoom(dm);
      await dm.getByRole("status", { name: "Connected" }).first().waitFor();
      await keyOn(dm, "v");
      await keyOn(dm, "f");
      await dm.getByText("Loading the options…").first().waitFor();
      await keyOn(dm, "f");
      await saidNow(dm, "Fog: Add fog");
      release();
      await checked(dm, "Fog", "Add fog");
      await keyOn(dm, "f");
      await checked(dm, "Fog", "Clear fog");
    } finally {
      release();
      await dm.unroute("**/assets/Options-*.js");
    }
    await keyOn(dm, "v");
  });

  test("tc-f. on a computer, B moves the builder's mode through all twelve and back to Brush, saying Walls and doors and Heights and stairs where the tiles show the slash, Shift+B goes to Add a wing, focus on Terrain goes to the row's neighbor, and a shape room with corners and an open label pane hold", async () => {
    await keyOn(dm, "b");
    await chipShows(dm, "Map builder", "Builder mode", "Brush");
    // By the names a screen reader says, the chip's and the status's, never "Walls slash doors" (FU32-SR-NAMES).
    for (const mode of ["Rectangle room", "Shape room", "Erase", "Erase area", "Walls and doors", "Heights and stairs", "Difficult ground", "Label", "Lights", "Stamp", "Add a wing", "Brush"]) {
      await keyOn(dm, "b");
      await chipShows(dm, "Map builder", "Builder mode", mode);
      await saidNow(dm, `Map builder: ${mode}`);
    }
    // Each tile shows its whole name, with the slash, and is named for a screen reader without it.
    await optionsOf(dm, "Map builder").getByRole("button", { name: /^Builder mode: / }).click();
    const tiles = dm.getByRole("dialog", { name: "Builder mode" }).getByRole("radiogroup", { name: "Builder mode" });
    for (const [spoken, shown] of [
      ["Walls and doors", "Walls/doors"],
      ["Heights and stairs", "Heights/stairs"],
    ]) {
      const tile = tiles.getByRole("radio", { name: spoken, exact: true });
      assert.equal(((await tile.locator("xpath=..").innerText()) ?? "").replace(/\s+/g, ""), shown, `${spoken}'s tile`);
    }
    await dm.keyboard.press("Escape");
    await tiles.waitFor({ state: "detached" });
    await keyOn(dm, "Shift+B");
    await chipShows(dm, "Map builder", "Builder mode", "Add a wing");
    await keyOn(dm, "b");
    await chipShows(dm, "Map builder", "Builder mode", "Brush");

    // Shape room to Erase with Terrain focused: Erase has no Terrain, so focus goes to the row's neighbor, never the page.
    await keyOn(dm, "b");
    await keyOn(dm, "b");
    await chipShows(dm, "Map builder", "Builder mode", "Shape room");
    await optionsOf(dm, "Map builder").getByRole("button", { name: /^Terrain: / }).focus();
    await dm.keyboard.press("b");
    await chipShows(dm, "Map builder", "Builder mode", "Erase");
    const focus = await dm.evaluate(() => {
      const doc = (globalThis as unknown as { document: { activeElement: { tagName: string; closest(s: string): unknown } | null; body: unknown } }).document;
      const el = doc.activeElement;
      return { body: el === doc.body || el === null, inRow: el?.closest('[role="toolbar"][data-rvtt-arrangement]') != null };
    });
    assert.deepEqual(focus, { body: false, inRow: true }, "focus on the row's neighbor");

    // A shape room with two corners holds.
    await keyOn(dm, "Shift+B");
    await chipShows(dm, "Map builder", "Builder mode", "Shape room");
    await clickCell(dm, { x: 3, y: 10 });
    await clickCell(dm, { x: 6, y: 10 });
    await optionsOf(dm, "Map builder").getByRole("button", { name: "Cancel", exact: true }).waitFor();
    await markSaid(dm);
    await keyOn(dm, "b");
    await saidNow(dm, "Close or cancel the room first.");
    await chipShows(dm, "Map builder", "Builder mode", "Shape room");
    await optionsOf(dm, "Map builder").getByRole("button", { name: "Cancel", exact: true }).waitFor();
    await optionsOf(dm, "Map builder").getByRole("button", { name: "Cancel", exact: true }).click();

    // A label's pane open, focus on its size choice: the pane and its words stay.
    await pickOption(dm, "Map builder", "Builder mode", "Label");
    await optionsOf(dm, "Map builder").getByRole("textbox", { name: "Label text" }).fill("Crypt");
    await clickCell(dm, { x: 20, y: 10 });
    await waitFor("the label made", () => Object.values(dmSocket.state?.labels ?? {}).find((l) => l?.text === "Crypt"));
    await clickCell(dm, { x: 20, y: 10 });
    const pane = dm.getByRole("dialog", { name: "Edit label" });
    await pane.waitFor();
    await pane.getByLabel("Label text").fill("Crypt of bones");
    await pane.getByRole("radio").first().focus();
    await markSaid(dm);
    await dm.keyboard.press("b");
    await saidNow(dm, "Finish or close the label first.");
    await chipShows(dm, "Map builder", "Builder mode", "Label");
    assert.equal(await pane.getByLabel("Label text").inputValue(), "Crypt of bones", "the pane and its words kept");
    await shots.take(dm, "tc-f-dm-label-held");
    await pane.getByLabel("Label text").blur();
    await keyOn(dm, "Escape");
    await pane.waitFor({ state: "detached" });
    await pickOption(dm, "Map builder", "Builder mode", "Brush");
    await keyOn(dm, "v");
  });

  test("tc-x. on a computer, X twice from another tool goes to Trip wire with its hint, and X with a trap's pane open moves nothing and says nothing", async () => {
    await keyOn(dm, "v");
    await keyOn(dm, "x");
    await checked(dm, "Trap", "Squares");
    await keyOn(dm, "x");
    await checked(dm, "Trap", "Trip wire");
    await saidNow(dm, "Trap: Trip wire");
    await optionsOf(dm, "Trap").getByText("Drag from one end of the trip wire to the other.").first().waitFor();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    const trapId = uuidv7();
    await cycle.ops!.send({ t: "trap.create", trap: { id: trapId, sceneId: cycle.sceneId, name: "Cycle Snare", zone: { cells: [{ x: 22, y: 3, w: 1, h: 1 }] }, rig } });
    await waitFor("the snare in the DM's view", () => dmSocket.state?.traps[trapId]);
    await clickCell(dm, { x: 22, y: 3 });
    const pane = dm.getByRole("dialog", { name: "Edit trap" });
    await pane.waitFor();
    await markSaid(dm);
    await keyOn(dm, "x");
    assert.ok(await saidNothing(dm), "nothing said with the pane open");
    await pane.getByRole("button", { name: "Done", exact: true }).click();
    await pane.waitFor({ state: "detached" });
    await checked(dm, "Trap", "Trip wire");
    await keyOn(dm, "Shift+X");
    await checked(dm, "Trap", "Squares");
    await keyOn(dm, "v");
  });

  // ------------------------------------------------ keys on their controls (D-261028-09)

  test("fl1-a. on a computer, each control that does a shortcut names its key in its tooltip and aria-keyshortcuts, never its name: the top bar's, the tools', the side panel's, the outliner's search, a token's bar's, and the View menu's turns and This device's Show the shortcuts in their words, each within 1 px at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, while a touch phone shows none", async () => {
    /** The shared tooltip an icon alone describes itself by, as its words say. */
    const tipOf = (button: Locator) =>
      button.evaluate((el) => {
        const doc = (globalThis as unknown as { document: { getElementById(id: string): { getAttribute(name: string): string | null; textContent: string | null } | null } }).document;
        for (const id of (el.getAttribute("aria-describedby") ?? "").split(" ")) {
          const tip = doc.getElementById(id);
          if (tip?.getAttribute("role") === "tooltip") return tip.textContent;
        }
        return null;
      });
    /** A control's name, its key's attribute and its tooltip, to compare in one go. */
    const keyed = async (button: Locator) => ({ name: await button.getAttribute("aria-label"), keys: await button.getAttribute("aria-keyshortcuts"), tip: await tipOf(button) });
    await keyOn(dm, "v");
    const bar = dm.locator("header:has(h1)").first();
    assert.deepEqual(await keyed(bar.getByRole("button", { name: "Undo", exact: true })), { name: "Undo", keys: "Control+Z Meta+Z", tip: "Undo your last play or board change: adding a label (Ctrl+Z)" });
    assert.deepEqual(await keyed(bar.getByRole("button", { name: "Redo", exact: true })), { name: "Redo", keys: "Control+Shift+Z Meta+Shift+Z", tip: "Redo your last play or board change (Ctrl+Shift+Z)" });
    const view = bar.getByRole("button", { name: /^View: / });
    assert.deepEqual({ keys: await view.getAttribute("aria-keyshortcuts"), tip: await tipOf(view) }, { keys: "I", tip: "Change the view (I)" });
    assert.match((await view.getAttribute("aria-label")) ?? "", /^View: [A-Za-z-]+$/, "its name stays the view's");
    assert.deepEqual(await keyed(bar.getByRole("button", { name: "Fit the map to the screen", exact: true })), { name: "Fit the map to the screen", keys: "0", tip: "Fit the map to the screen (0)" });
    assert.deepEqual(await keyed(bar.getByRole("button", { name: "Full screen", exact: true })), { name: "Full screen", keys: "W", tip: "Full screen (W)" });
    assert.deepEqual(await keyed(toolButton(dm, "Fog")), { name: "Fog", keys: "F", tip: "Fog (F)" });
    assert.deepEqual(await keyed(dm.getByRole("button", { name: "Hide panels", exact: true })), { name: "Hide panels", keys: "S", tip: "Hide panels (S)" });
    await openSideTab(dm, "Outliner");
    const search = dm.getByRole("searchbox", { name: "Search the scene" }).or(dm.getByRole("textbox", { name: "Search the scene" }));
    assert.deepEqual({ placeholder: await search.getAttribute("placeholder"), keys: await search.getAttribute("aria-keyshortcuts") }, { placeholder: "Search the scene (/)", keys: "/" });

    // A token's bar: Hidden, Locked and Delete name H, L and the Delete keys, and keep their names.
    const tokenId = uuidv7();
    const goblin = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 0, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    await cycle.ops!.send({ t: "token.create", token: { id: tokenId, sceneId: cycle.sceneId, kind: "monster", name: "Hint Goblin", size: "medium", x: 14, y: 10, disposition: "hostile", visibility: "all", actor: { inline: goblin } } });
    await waitFor("the goblin in the DM's view", () => dmSocket.state?.tokens[tokenId]);
    await clickCell(dm, { x: 14, y: 10 });
    const tokenBar = dm.getByRole("dialog", { name: "Hint Goblin actions" });
    await tokenBar.waitFor();
    const barKey = async (name: string) => {
      const button = tokenBar.getByRole("button", { name, exact: true }).first();
      await button.waitFor();
      return { keys: await button.getAttribute("aria-keyshortcuts"), tip: await tipOf(button) };
    };
    assert.deepEqual(await barKey("Hidden"), { keys: "H", tip: "Hidden (H)" });
    assert.deepEqual(await barKey("Locked"), { keys: "L", tip: "Locked (L)" });
    assert.deepEqual(await barKey("Delete"), { keys: "Delete Backspace", tip: "Delete (Delete, Backspace)" });
    await tokenBar.getByRole("button", { name: "Hidden", exact: true }).first().hover();
    await dm.locator('[role="tooltip"]:popover-open', { hasText: "Hidden (H)" }).waitFor();
    await shots.take(dm, "fl1-a-dm-hidden-tooltip");
    await dm.mouse.move(0, 0);
    await cycle.ops!.send({ t: "token.delete", tokenId });
    await tokenBar.waitFor({ state: "detached" });

    /** Each keyed button's words on one line: its key never wraps it. Only the words count, not the icon beside them. */
    const lines: string[] = [];
    const foldedAt: string[] = [];
    const wholeLines = async (root: Locator, at: string) => {
      const broken = await root.locator("button[aria-keyshortcuts]").evaluateAll((buttons) =>
        buttons.flatMap((b) => {
          type Node = { nodeType: number; textContent: string | null; childNodes: ArrayLike<Node> };
          const doc = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: Node): void; getClientRects(): ArrayLike<{ top: number }> } } }).document;
          const tops: number[] = [];
          const walk = (n: Node) => {
            if (n.nodeType === 3 && (n.textContent ?? "").trim()) {
              const range = doc.createRange();
              range.selectNodeContents(n);
              tops.push(...Array.from(range.getClientRects()).map((r) => r.top));
            }
            Array.from(n.childNodes).forEach(walk);
          };
          walk(b as unknown as Node);
          tops.sort((x, y) => x - y);
          // A new line starts where a word's top is more than a few px below the line before.
          const count = tops.reduce((n, top, i) => (i > 0 && top - tops[i - 1]! > 4 ? n + 1 : n), tops.length > 0 ? 1 : 0);
          return count > 1 ? [`"${(b as unknown as Node).textContent}" on ${count} lines`] : [];
        }),
      );
      lines.push(...broken.map((line) => `${at}: ${line}`));
    };
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      for (const scale of [1, 1.3]) {
        const at = `${size.width}x${size.height}${scale === 1 ? "" : "-130"}`;
        await dm.setViewportSize(size);
        await dm.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await reopenRoom(dm);
        await dm.getByRole("status", { name: "Connected" }).first().waitFor();
        const wide = (await dm.getByRole("tablist", { name: "Panels" }).count()) > 0;
        const openMenu = async () => {
          if (wide) await openSideTab(dm, "Menu");
          else {
            await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
            await dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
          }
        };
        // The View menu in Isometric, where the turns show on every layout. On the narrowest phones the View button folds into the room's menu (D-261026-12).
        const folded = (await dm.getByRole("button", { name: /^View: / }).count()) === 0;
        if (folded) {
          foldedAt.push(at);
          await openMenu();
          const row = dm.getByRole("button", { name: /^View\b(?! as)/ });
          // The row stands in for the button, so it names I too.
          assert.deepEqual({ keys: await row.getAttribute("aria-keyshortcuts"), title: await row.getAttribute("title") }, { keys: "I", title: "View (I)" }, `${at}: the menu's View row`);
          await row.click();
        } else await dm.getByRole("button", { name: /^View: / }).click();
        const menu = dm.getByRole("dialog", { name: "View" });
        await menu.waitFor();
        await menu.getByRole("radio", { name: "Isometric", exact: true }).check();
        const left = menu.getByRole("button", { name: "Turn left", exact: true });
        await waitFor(`${at}: Turn left enabled`, async () => ((await left.isEnabled()) ? true : null));
        assert.equal((await left.textContent())?.trim(), "Turn left (Q)", `${at}: Turn left's words name Q`);
        assert.equal(await left.getAttribute("aria-keyshortcuts"), "Q");
        assert.equal((await menu.getByRole("button", { name: "Turn right", exact: true }).textContent())?.trim(), "Turn right (E)", `${at}: Turn right's words name E`);
        lines.push(...alignmentLines(await measureAlignment(menu.locator("[data-view-menu]")), `${at} view menu`));
        await wholeLines(menu, `${at} view menu`);
        await shots.take(dm, `fl1-a-dm-view-menu-${at}`);
        // Its name runs on into the help under it, so it matches by its start.
        await menu.getByRole("radio", { name: /^Follow the scene/ }).check();
        await dm.keyboard.press("Escape");
        await menu.waitFor({ state: "detached" });

        // This device's Shortcuts, from the room's menu, which a folded View button left open. A reload may come back to This device itself.
        if (!folded) await openMenu();
        const thisDevice = dm.getByRole("button", { name: /^This device/ });
        const show = dm.getByRole("button", { name: "Show the shortcuts", exact: true });
        // The menu's panel loads as it opens.
        await thisDevice.or(show).first().waitFor();
        if ((await thisDevice.count()) > 0) await thisDevice.click();
        // Folded on a phone until opened (docs/design/design-v1-panel-groups.md 6.2).
        await openGroup(dm, "Shortcuts");
        await show.scrollIntoViewIfNeeded();
        assert.equal((await show.textContent())?.trim(), "Show the shortcuts (?)", `${at}: its words name ?`);
        assert.equal(await show.getAttribute("aria-keyshortcuts"), "?");
        const section = show.locator("xpath=..");
        lines.push(...alignmentLines(await measureAlignment(section), `${at} this device shortcuts`));
        await wholeLines(section, `${at} this device shortcuts`);
        await shots.take(dm, `fl1-a-dm-this-device-${at}`);
      }
    }
    assert.deepEqual(lines, []);
    assert.ok(foldedAt.length > 0, "the View button folded into the menu at some size");
    await dm.evaluate(() => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", "1"));
    await dm.setViewportSize({ width: 1280, height: 800 });
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();

    // A touch phone that has shown no keyboard names no key. The reload forgets the keys pressed on it before.
    await player.reload();
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    const phoneView = player.getByRole("button", { name: /^View: / });
    await phoneView.waitFor();
    assert.equal(await phoneView.getAttribute("aria-keyshortcuts"), null, "no key on the phone's View button");
    const select = player.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Select", exact: true });
    assert.deepEqual({ keys: await select.getAttribute("aria-keyshortcuts"), title: await select.getAttribute("title") }, { keys: null, title: "Select" });
  });

  test("fl1-b. the phone's first key from a hardware keyboard names every control's key at once, with nothing reloaded or opened again", async () => {
    const phoneView = player.getByRole("button", { name: /^View: / });
    const select = player.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Select", exact: true });
    assert.equal(await phoneView.getAttribute("aria-keyshortcuts"), null, "no key yet");
    // Marked, so the same elements are found after the key: nothing mounts again.
    await phoneView.evaluate((el) => el.setAttribute("data-fl1-mark", ""));
    await select.evaluate((el) => el.setAttribute("data-fl1-mark", ""));
    // Shift does nothing in the room, so only the keyboard's discovery can change what the page shows.
    await player.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur?(): void } | null } }).document.activeElement?.blur?.());
    await player.keyboard.press("Shift");
    await waitFor("I on the phone's View button", async () => ((await phoneView.getAttribute("aria-keyshortcuts")) === "I" ? true : null));
    assert.deepEqual({ keys: await select.getAttribute("aria-keyshortcuts"), title: await select.getAttribute("title") }, { keys: "V", title: "Select (V)" });
    assert.equal(await player.locator("[data-fl1-mark]").count(), 2, "the same View and Select buttons");
  });

  test("flr-k. on a scene of several floors, the DM's Floor names [ and ] in its tooltip and aria-keyshortcuts, the sheet lists both, ] and [ show the floor above and below and say when there is none, and the player, who holds one floor, has no Floor", async () => {
    const tipOf = (button: Locator) =>
      button.evaluate((el) => {
        const doc = (globalThis as unknown as { document: { getElementById(id: string): { getAttribute(name: string): string | null; textContent: string | null } | null } }).document;
        for (const id of (el.getAttribute("aria-describedby") ?? "").split(" ")) {
          const tip = doc.getElementById(id);
          if (tip?.getAttribute("role") === "tooltip") return tip.textContent;
        }
        return null;
      });
    const ground = cycle.sceneId;
    const upper = uuidv7();
    const name = dmSocket.state!.scenes[ground]!.name;
    await cycle.ops!.send({ t: "scene.create", scene: { id: upper, name, bounds: cycle.bounds }, floor: { beside: ground, side: "above", besideName: "Ground floor" } });
    await cycle.ops!.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    try {
      const floor = dm.locator('header[data-rvtt-topbar] [data-floors="button"]');
      await floor.waitFor();
      assert.deepEqual(
        { name: await floor.getAttribute("aria-label"), keys: await floor.getAttribute("aria-keyshortcuts"), tip: await tipOf(floor) },
        { name: "Floor: Ground floor. Show another floor", keys: "[ ]", tip: "Show another floor ([ and ])" },
      );
      await keyOn(dm, "]");
      await waitFor("] shows Upper floor", async () => ((await floor.getAttribute("aria-label")) === "Floor: Upper floor. Show another floor" ? true : null));
      await keyOn(dm, "]");
      await dm.locator("[data-toast]").filter({ hasText: "No floor above Upper floor." }).first().waitFor();
      await keyOn(dm, "[");
      await waitFor("[ shows Ground floor", async () => ((await floor.getAttribute("aria-label")) === "Floor: Ground floor. Show another floor" ? true : null));

      await keyOn(dm, "?");
      const sheet = dm.getByRole("dialog", { name: "Shortcuts" });
      await sheet.waitFor();
      const keys = await inputs(sheet, "Keys");
      for (const k of ["[", "]"]) assert.ok(keys.includes(k), `${k} in ${keys.join(", ")}`);
      await sheet.getByRole("row").filter({ hasText: "Show the floor below" }).first().waitFor();
      await sheet.getByRole("row").filter({ hasText: "Show the floor above" }).first().waitFor();
      await dm.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });

      assert.equal(await player.locator('[data-floors="button"]').count(), 0, "the player holds Ground alone");
    } finally {
      await cycle.ops!.send({ t: "scene.delete", sceneId: upper });
    }
    await waitFor("the DM's Floor gone with Upper", async () => ((await dm.locator('[data-floors="button"]').count()) === 0 ? true : null));
  });

  test("4. neither page logged an error", () => {
    assert.deepEqual(dmConsole.errors, [], "the DM's console");
    assert.deepEqual(playerConsole.errors, [], "the player's console");
  });
});
