import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { DiceRoll, LogEntry, LogEvent } from "#shared/model.ts";
import { uuidv7 } from "#shared/ids.ts";
import { blockOf, customMonster } from "#shared/testutil.ts";
import { PALETTES } from "../client/lib/theme.ts";
import { alignmentLines, disabledLookLines, measureAlignment } from "./helpers/alignment.ts";
import { OUTCOME_RESTORED, OUTCOME_UNDONE, OUTCOME_UNAVAILABLE, assertPrivateOutcome, openSaveDice, saveOutcomes } from "./helpers/saveOutcomes.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { namedId, barControl, ConsoleWatch, diceFoldsOpen, multiSelect, OpSocket, openSideTab, pressFit, reopenRoom, resultLine, Shots, SocketWatch, startServer, tapCell, waitFor, wholeInReach, type Server } from "./harness.ts";

/**
 * Roll options and the group save (docs/design/design-v1-roll-options.md 11), on
 * the real server serving the production build, with the DM and a player
 * each on a phone at 375 x 667 and the DM's interface at 130%: one
 * goblin's options from its bar's Roll, a tap on an option scrolled to
 * the foot of the sheet showing its result in the header line, in view
 * (docs/design/design-v1-dice-ui.md 4.1), a critical hit's
 * damage under the room's "Max plus a roll" rule, then three goblins and
 * Bree selected for a DC 13 Dexterity save. The goblins roll on the
 * server, Bree's player answers on her card, 5d6 fire + 5d6 radiant rolls
 * in one line, and Apply hurts each by its save in one step, which the
 * players see as HP lines and one Ctrl+Z takes back whole.
 *
 * The player's card has no Roll of its own in this tree, so Bree's player
 * types her total, the card's other way to answer.
 *
 * The dice pass's part (docs/design/design-v1-dice-pass.md 5.3, steps `dp-`):
 * three goblins selected show one card with their names and cells that say
 * "DEX" under "Saves for 3", and their shared Scimitar keeps its hits and
 * Roll damage through folds and selection changes that keep two or more,
 * and loses them once fewer than two are selected.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus twenty-two, one file
 * after another as the others. The other environment variables are the
 * smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 22;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-groupsave-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { width: 375, height: 667 };
/** Three shared attacks' results with no mode named. */
const PLAIN_RESULTS = /^\d+ (hit|miss|Critical Hit)(, \d+ (hit|miss|Critical Hit)){2}$/;
const HP = 60;
const DC = 13;
/** Bree's typed total, a fail against the DC. */
const BREE_TOTAL = 8;

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let playerContext: BrowserContext;
let dm: Page;
let player: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const playerSocket = new SocketWatch("player");
const dmConsole = new ConsoleWatch("dm");
const playerConsole = new ConsoleWatch("player");

const run = {
  roomId: "",
  roomName: `E2E group save ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  patId: "",
  sceneId: "",
  bounds: { w: 30, h: 20 },
  bree: { characterId: uuidv7(), id: uuidv7(), x: 4, y: 3 },
  goblins: [6, 8, 10].map((x, i) => ({ id: uuidv7(), name: `Goblin ${i + 1}`, x, y: 3 })),
  /** A red dragon wyrmling, whose Fire Breath is a save action with its own Group save. */
  dragon: { id: uuidv7(), name: "Wyrmling", x: 13, y: 3 },
  /** A wolf Pat owns that is neither her character nor a companion. */
  wolf: { id: uuidv7(), name: "Wolf", x: 16, y: 3 },
  /** The goblins' save line and the damage line, read once each lands. */
  saves: [] as DiceRoll[],
  fire: 0,
  radiant: 0,
};

type DiceLine = Extract<LogEvent, { type: "dice" }>;
type HpLine = Extract<LogEvent, { type: "hp" }>;

function diceLines(log: readonly LogEntry[] | undefined): DiceLine[] {
  return (log ?? []).flatMap((e) => (e.data?.type === "dice" ? [e.data] : []));
}

function hpLines(log: readonly LogEntry[] | undefined): HpLine[] {
  return (log ?? []).flatMap((e) => (e.data?.type === "hp" ? [e.data] : []));
}

function actor(hp: number, extra: Record<string, unknown> = {}) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 2, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...extra };
}

function goblinHp(id: string): number | undefined {
  const t = dmSocket.state?.tokens[id];
  return t && "inline" in t.actor ? t.actor.inline.hp?.cur : undefined;
}

function breeHp(): number | undefined {
  return dmSocket.state?.characters[run.bree.characterId]?.actor.hp?.cur;
}

/** A "#rrggbb" token as the "rgb(r, g, b)" the browser reports for a computed color. */
function hexToRgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/** The Dice sheet on a phone. */
function diceSheet(page: Page): Locator {
  return page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
}

/** Scrolls the button's scroller until the button's foot is at its foot, so a question opened below it starts out of sight. */
async function scrollToFoot(button: Locator): Promise<void> {
  const room = await button.evaluate((el) => {
    const styleOf = (e: unknown) => (globalThis as unknown as { getComputedStyle(e: unknown): { overflowY: string } }).getComputedStyle(e);
    let box = el.parentElement;
    while (box && !(/(auto|scroll)/.test(styleOf(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
    if (!box) return null;
    const zoom = box.getBoundingClientRect().height / box.offsetHeight;
    box.scrollTop += (el.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom) / zoom + 2;
    return box.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
  });
  assert.ok(room !== null && room < 8, `the button sits at the panel's foot: ${room} px below it`);
}

/** Every top, rounded, that the side panel's tab row draws at over `ms`, read on each frame. */
function tabTops(page: Page, ms: number): Promise<number[]> {
  return page.evaluate((span) => {
    type El = { getBoundingClientRect(): { top: number } };
    const g = globalThis as unknown as { document: { querySelector(s: string): El | null }; performance: { now(): number }; requestAnimationFrame(f: () => void): void };
    const tops = new Set<number>();
    return new Promise<number[]>((resolve) => {
      const start = g.performance.now();
      const tick = () => {
        const tabs = g.document.querySelector('[role="tablist"][aria-label="Panels"]');
        if (tabs) tops.add(Math.round(tabs.getBoundingClientRect().top));
        if (g.performance.now() - start < span) g.requestAnimationFrame(tick);
        else resolve([...tops]);
      };
      tick();
    });
  }, ms);
}

/** The sheet's scrolling body as it shows on screen. */
function sheetView(page: Page): Promise<{ top: number; bottom: number }> {
  return page.evaluate(() => {
    type El = { getBoundingClientRect(): { top: number; bottom: number } };
    const g = globalThis as unknown as { document: { querySelector(s: string): El | null } };
    const body = g.document.querySelector('dialog[data-rvtt-sheet][aria-label="Dice"] [data-pane-body]');
    if (!body) throw new Error("The Dice sheet has no scrolling body");
    const r = body.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });
}

/** The DM's selection made exactly these goblins, by Multi-select, from none. */
async function selectGoblins(which: readonly number[]): Promise<void> {
  if (await diceSheet(dm).isVisible()) await diceSheet(dm).getByRole("button", { name: "Close Dice" }).tap();
  const none = dm.getByRole("button", { name: "Deselect all" }).first();
  if (await none.isVisible()) {
    await none.tap();
    await waitFor("the selection let go", async () => ((await dm.getByRole("button", { name: "Deselect all" }).count()) === 0 ? true : null));
  }
  const done = dm.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) await done.tap();
  // A toast from the steps before, such as Fire Breath's applied damage, may stand over the goblins' cells.
  await dismissToasts(dm);
  const first = run.goblins[which[0]!]!;
  await tapCell(dm, run.bounds, first);
  const bar = dm.getByRole("dialog", { name: `${first.name} actions` });
  await bar.waitFor();
  await multiSelect(bar);
  for (const i of which.slice(1)) await tapCell(dm, run.bounds, run.goblins[i]!);
}

/** Taps away the toasts the steps before left over the map, such as Fire Breath's applied damage. */
async function dismissToasts(page: Page): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const toast = page.locator("button[data-toast], div[data-toast] > button").filter({ visible: true });
    if ((await toast.count()) === 0) return;
    await toast.first().tap({ timeout: 1000 }).catch(() => {});
    // A toast that has just moved, as when the sheet beside it closed or the one over it left, takes no press yet.
    if ((await toast.count()) > 0) await pressSettled();
  }
}

/** Taps these goblins on the map in Multi-select, each in or out of the selection, with the Dice sheet closed, since on a phone it stands over them. */
async function pickOnMap(which: readonly number[]): Promise<void> {
  if (await diceSheet(dm).isVisible()) {
    await diceSheet(dm).getByRole("button", { name: "Close Dice" }).tap();
    await diceSheet(dm).waitFor({ state: "hidden" });
  }
  await dismissToasts(dm);
  for (const i of which) await tapCell(dm, run.bounds, run.goblins[i]!);
}

/** How many tokens the DM's page has selected: the group window's "N selected", else 1 for one token's window, else 0. */
function dmSelection(): Promise<number> {
  return dm.evaluate(() => {
    type El = { getAttribute(n: string): string | null; textContent: string | null };
    const d = (globalThis as unknown as { document: { querySelectorAll(s: string): ArrayLike<El> } }).document;
    const bars = Array.from(d.querySelectorAll('[role="dialog"][data-bar-mode]'));
    for (const bar of bars) {
      const count = /(\d+) selected/.exec(bar.textContent ?? "");
      if (count) return Number(count[1]);
    }
    return bars.some((e) => / actions$/.test(e.getAttribute("aria-label") ?? "")) ? 1 : 0;
  });
}

/** The Dice sheet's several-selected options, from the group bar's Roll unless the sheet already shows them. */
async function openGroupRolls(): Promise<Locator> {
  const sheet = diceSheet(dm);
  if (!(await sheet.isVisible())) {
    await (await barControl(dm.locator('[role="dialog"][data-bar-mode]'), "Roll")).tap();
    await sheet.waitFor();
  }
  const rolls = sheet.locator('section[aria-label="Group rolls"]');
  await rolls.waitFor();
  return rolls;
}

/** The damage a creature takes from this save's parts: each part halved on its own on a pass, as 5.4 has it. */
function expected(pass: boolean): number {
  return pass ? Math.floor(run.fire / 2) + Math.floor(run.radiant / 2) : run.fire + run.radiant;
}

describe("raccoon-vtt group save", { timeout: 300_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    playerContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    for (const context of [dmContext, playerContext]) await diceFoldsOpen(context);
    dm = await dmContext.newPage();
    player = await playerContext.newPage();
    dmConsole.attach(dm);
    playerConsole.attach(player);
    await dmSocket.attach(dmContext, dm);
    await playerSocket.attach(playerContext, player);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, playerConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("1. the DM makes a room on a phone at 130%, a player joins on a phone, and three goblins and Bree stand on the map", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).tap();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).tap();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    run.bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;

    // A new device is answered 403 by GET /me before it joins, which Chrome logs.
    playerConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByLabel("Player password").fill(run.password);
    await player.getByRole("button", { name: "Next" }).tap();
    await player.getByLabel("Your name").fill("Pat");
    await player.getByRole("button", { name: "Join", exact: true }).tap();
    await waitFor("the player's snapshot", () => playerSocket.state);
    playerConsole.allow = [];
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    run.patId = playerSocket.you!.memberId;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    // Hardy goblins linked to the SRD's Goblin Warrior, for its Dexterity save +2: the damage never takes one to 0.
    await ops.send({ t: "character.create", character: { id: run.bree.characterId, name: "Bree", size: "medium", ownerIds: [run.patId], actor: actor(HP) } });
    const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } });
    await ops.send(token(run.bree.id, { kind: "pc", name: "Bree", x: run.bree.x, y: run.bree.y, disposition: "ally", actor: { ref: run.bree.characterId } }));
    for (const g of run.goblins) await ops.send(token(g.id, { kind: "monster", name: g.name, x: g.x, y: g.y, disposition: "hostile", actor: { inline: actor(HP, { srdId: "goblin-warrior" }) } }));
    await ops.send(token(run.dragon.id, { kind: "monster", name: run.dragon.name, x: run.dragon.x, y: run.dragon.y, disposition: "hostile", actor: { inline: actor(HP, { srdId: "red-dragon-wyrmling" }) } }));
    await waitFor("every token on the player's map", () => [run.bree, ...run.goblins, run.dragon].every((t) => playerSocket.state?.tokens[t.id]) || null);

    await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await dm.locator(".konvajs-content").first().waitFor();
    await pressFit(dm);
  });

  test("2. a goblin's Roll opens its options, shot at 375 x 667 at 130%, and a tap on a save scrolled to the sheet's foot shows its result in the header line, in view", async () => {
    const goblin = run.goblins[0]!;
    await tapCell(dm, run.bounds, goblin);
    const bar = dm.getByRole("dialog", { name: `${goblin.name} actions` });
    await bar.waitFor();
    await (await barControl(bar, "Roll")).tap();
    const sheet = diceSheet(dm);
    await sheet.waitFor();
    const options = sheet.locator("[data-roll-options]");
    await options.getByRole("group", { name: "Saves" }).waitFor();
    // The bar's Roll scrolls the panel to the options (4.1).
    const view = await sheetView(dm);
    const top = await options.boundingBox();
    assert.ok(top && top.y >= view.top - 1 && top.y < view.bottom, `the options start at ${top?.y}, outside the sheet's view ${view.top}-${view.bottom}`);
    await shots.take(dm, "groupsave-options-130");

    const save = options.getByRole("button", { name: /^CHA [^,]*, Charisma save/ });
    await save.evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "end" }));
    const before = diceLines(dmSocket.state?.log).length;
    await save.tap();
    const line = await waitFor("the Cha save's line", () => diceLines(dmSocket.state?.log).slice(before)[0] ?? null);
    // The result lands in the panel's header line, which stays in view, and never under the cell (docs/design/design-v1-dice-ui.md 4.1).
    const result = sheet.locator("[data-dice-last]").getByText(String(line.rolls[0]!.total), { exact: true });
    await result.waitFor();
    await waitFor("the result inside the sheet's view", async () => {
      const box = await result.boundingBox();
      const shown = await sheetView(dm);
      return box !== null && box.y >= shown.top - 1 && box.y + box.height <= shown.bottom + 1 ? true : null;
    });
    assert.equal(await save.locator("xpath=..").getByRole("status").count(), 0, "a result under the cell");
    await shots.take(dm, "groupsave-option-result-130");
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
    await sheet.waitFor({ state: "hidden" });
  });

  test("2b. under Max plus a roll, a goblin's Scimitar with Critical pressed rolls 6 max + 1d6+2 on the server, and the header line says so", async () => {
    await ops.send({ t: "room.update", settings: { critRule: "maxPlusRoll" } });
    await waitFor("the rule in the DM's view", () => dmSocket.state?.meta.settings.critRule === "maxPlusRoll" || null);
    const goblin = run.goblins[0]!;
    await tapCell(dm, run.bounds, goblin);
    const bar = dm.getByRole("dialog", { name: `${goblin.name} actions` });
    await bar.waitFor();
    await (await barControl(bar, "Roll")).tap();
    const sheet = diceSheet(dm);
    await sheet.waitFor();
    const options = sheet.locator("[data-roll-options]");
    // How far the sheet scrolls sideways, which a long label on the sticky line must not add to.
    const sideways = () =>
      dm.evaluate(() => {
        type El = { scrollWidth: number; clientWidth: number };
        const g = globalThis as unknown as { document: { querySelector(s: string): El | null } };
        const body = g.document.querySelector('dialog[data-rvtt-sheet][aria-label="Dice"] [data-pane-body]');
        if (!body) throw new Error("The Dice sheet has no scrolling body");
        return body.scrollWidth - body.clientWidth;
      });
    const atRest = await sideways();
    await options.getByRole("button", { name: "Critical Hit for Scimitar's next damage" }).tap();
    // The Damage cell names the room's rule, which the server rolls it by.
    const damage = options.getByRole("button", { name: "Damage, Scimitar, Critical: max plus a roll" });
    await damage.evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "center" }));
    const before = diceLines(dmSocket.state?.log).length;
    await damage.tap();
    const line = await waitFor("the critical damage line", () => diceLines(dmSocket.state?.log).slice(before).find((l) => l.rolls.some((r) => r.crit !== undefined)) ?? null);
    const roll = line.rolls[0]!;
    assert.equal(roll.formula, "1d6+2", "the formula as asked, not doubled");
    assert.equal(roll.crit, "maxPlusRoll");
    assert.equal(roll.faces.length, 1);
    assert.equal(roll.total, 6 + roll.faces[0]! + 2);
    assert.match(roll.label ?? "", /^Scimitar critical damage/);
    // The tap that rolls lets Critical go, so the cell's name loses the rule's words.
    await options.getByRole("button", { name: "Damage, Scimitar", exact: true }).waitFor();
    await sheet.locator("[data-dice-last]").getByText(String(roll.total), { exact: true }).waitFor();
    await shots.take(dm, "groupsave-crit-max-plus-roll-130");
    const after = await sideways();
    assert.ok(after <= atRest + 1, `the crit's label and sum on the sticky line widen the sheet sideways from ${atRest} to ${after} px`);
    // The sticky line puts the sum beside the total, and Recent rolls reads the rule's formula before the dice.
    await sheet.locator("[data-dice-last]").getByText(`(6 max + ${roll.faces[0]! + 2})`, { exact: true }).waitFor();
    const recent = sheet.getByText("6 max + 1d6+2", { exact: true });
    await recent.scrollIntoViewIfNeeded();
    await shots.take(dm, "groupsave-crit-recent-rolls-130");
    await ops.send({ t: "room.update", settings: { critRule: "rollTwice" } });
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
    await sheet.waitFor({ state: "hidden" });
  });

  test("3. with three goblins and Bree selected, Dex save for 4 against DC 13 rolls the goblins on the server and asks Bree's player", async () => {
    const first = run.goblins[0]!;
    await tapCell(dm, run.bounds, first);
    const bar = dm.getByRole("dialog", { name: `${first.name} actions` });
    await bar.waitFor();
    await multiSelect(bar);
    for (const t of [...run.goblins.slice(1), run.bree]) await tapCell(dm, run.bounds, t);
    const group = dm.locator('[role="dialog"][data-bar-mode]');
    await (await barControl(group, "Roll")).tap();
    const sheet = diceSheet(dm);
    await sheet.waitFor();
    const groupRolls = sheet.getByRole("region", { name: "Group rolls" }).or(sheet.locator('section[aria-label="Group rolls"]'));
    await groupRolls.getByText("4 selected").waitFor();

    const dcField = groupRolls.getByLabel("DC for the group");
    await dcField.fill(String(DC));
    await dcField.press("Enter");
    const asksBefore = Object.keys(dmSocket.state?.rolls ?? {}).length;
    const linesBefore = diceLines(dmSocket.state?.log).length;
    await groupRolls.getByRole("button", { name: "DEX save for 4" }).tap();

    // The page opens with the results coming in: one line of three goblin saves, one request for Bree.
    const line = await waitFor("the goblins' saves", () => diceLines(dmSocket.state?.log).slice(linesBefore).find((l) => l.rolls.length === 3) ?? null);
    assert.deepEqual(new Set(line.rolls.map((r) => r.tokenId)), new Set(run.goblins.map((g) => g.id)));
    assert.equal(line.dc, DC);
    run.saves = line.rolls;
    const isBree = (t: { tokenId?: string; characterId?: string }) => t.characterId === run.bree.characterId || t.tokenId === run.bree.id;
    const request = await waitFor("Bree's request", () => Object.values(dmSocket.state?.rolls ?? {}).find((r) => r.targets.some(isBree)) ?? null);
    assert.equal(request.targets.length, 1, "the request asks Bree alone");
    assert.equal(Object.keys(dmSocket.state!.rolls).length, asksBefore + 1, "one request");
    await sheet.getByRole("group", { name: "Creatures" }).waitFor();

    // Bree's player answers on her card.
    const card = player.getByRole("dialog", { name: "The DM asks for a roll" }).or(player.locator('[aria-label="The DM asks for a roll"]'));
    await card.first().waitFor();
    const total = card.first().getByLabel("Total Bree rolled");
    await total.fill(String(BREE_TOTAL));
    await total.press("Enter");
    await waitFor("Bree's answer on the DM's page", () => {
      const r = dmSocket.state?.rolls[request.id];
      return r?.targets.some((t) => t.total === BREE_TOTAL) ? true : null;
    });
    // The answer and its verdict read in words beside it, apart from the DM's own mark, which stays unset (W7B-P-11, W7B-P-12).
    // The row's words are a result line of their own (D-261030-584), so its row is the line's parent.
    await sheet.locator("[data-roll-result-base]", { hasText: `Asked: typed ${BREE_TOTAL}` }).locator("xpath=../..").getByText(`Fail vs DC ${DC}`).waitFor();
    assert.equal(await sheet.getByRole("radiogroup", { name: "Bree: fail, pass or skip" }).getByRole("radio", { checked: true }).count(), 0, "no mark of the DM's");
  });

  test("4. 5d6 fire + 5d6 radiant rolls in one line, the rolled page shows Apply in view at 130% in an expanded sheet, and Apply hurts each by its save in one step that the players see", async () => {
    const sheet = diceSheet(dm);
    const outcome = sheet.getByRole("group", { name: "Outcome" });
    if ((await outcome.count()) === 0) await sheet.getByRole("button", { name: "Edit", exact: true }).tap();
    const damage = sheet.getByLabel("Damage", { exact: true });
    await damage.fill("5d6 fire + 5d6 radiant");
    const before = diceLines(dmSocket.state?.log).length;
    // Enter in the damage field rolls the parts (the shortcut sheet's Dice row).
    await damage.press("Enter");
    const line = await waitFor("the damage line", () => diceLines(dmSocket.state?.log).slice(before).find((l) => l.rolls.length === 2) ?? null);
    const byType = Object.fromEntries(line.rolls.map((r) => [(r.label ?? "").split(", ").at(-1)?.toLowerCase(), r]));
    assert.equal(byType.fire?.formula, "5d6");
    assert.equal(byType.radiant?.formula, "5d6");
    run.fire = byType.fire!.total;
    run.radiant = byType.radiant!.total;

    const apply = sheet.getByRole("button", { name: /^Apply: / });
    await apply.waitFor();
    await damage.blur();
    // At its resting height the sheet is too short here for a foot with 200 px of rows over it, so Apply stands at the page's end. Expanded, with the sheet at its top, the rows' count, the first row's name and Apply in the foot show with no scroll (5.8).
    assert.equal(await wholeInReach(apply), false, "the foot covers rows of a sheet at its resting height");
    const resting = await sheetView(dm);
    await sheet.getByRole("button", { name: "Expand sheet", exact: true }).tap();
    await waitFor("the sheet to fill the screen", async () => ((await sheetView(dm)).top < resting.top - 50 ? true : null));
    const creatures = sheet.getByRole("group", { name: "Creatures" });
    await creatures.evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "start" }));
    const shown = await sheetView(dm);
    for (const [what, part] of [
      ["the count", creatures.getByText(/\d+ (pass|fail)/).first()],
      ["the first row's name", creatures.getByText(run.goblins[0]!.name, { exact: true }).or(creatures.getByText("Bree", { exact: true })).first()],
    ] as const) {
      const box = await part.boundingBox();
      assert.ok(box && box.y >= shown.top - 1 && box.y + box.height <= shown.bottom + 1, `${what} lies at ${box?.y}, outside the sheet's view ${shown.top}-${shown.bottom}`);
    }
    assert.ok(await wholeInReach(apply), "Apply is not in view on the rolled page");
    await shots.take(dm, "groupsave-rolled-130");
    await sheet.getByRole("button", { name: "Expand sheet", exact: true }).tap();

    const hpBefore = hpLines(playerSocket.state?.log).length;
    await apply.tap();
    await dm.getByText("Group save: 4 took damage. Undo takes it all back.").first().waitFor();
    await sheet.getByText("Applied to 4. Undo takes it all back.").waitFor();
    for (const g of run.goblins) {
      const roll = run.saves.find((r) => r.tokenId === g.id)!;
      const want = HP - expected(roll.total >= DC);
      await waitFor(`${g.name} at ${want}`, () => (goblinHp(g.id) === want ? true : null));
    }
    await waitFor(`Bree at ${HP - expected(false)}`, () => (breeHp() === HP - expected(false) ? true : null));

    // The players see the HP lines of the creatures they can see, Bree's with its amount.
    const seen = await waitFor("the HP lines on the player's phone", () => {
      const lines = hpLines(playerSocket.state?.log).slice(hpBefore);
      return lines.length >= 4 ? lines : null;
    });
    const breeLine = seen.find((l) => l.characterId === run.bree.characterId || l.tokenId === run.bree.id);
    assert.equal(breeLine?.amount, expected(false), `Bree's line: ${JSON.stringify(breeLine)}`);
    const goblinIds = new Set<string>(run.goblins.map((g) => g.id));
    assert.deepEqual(new Set(seen.flatMap((l) => (l.tokenId && goblinIds.has(l.tokenId) ? [l.tokenId] : []))), goblinIds);
    // Apply closed the request it asked, so the player's card goes.
    await waitFor("Bree's request closed", () => (Object.keys(dmSocket.state?.rolls ?? {}).length === 0 ? true : null));
    await player.locator('[aria-label="The DM asks for a roll"]').waitFor({ state: "detached" });
    await shots.take(dm, "groupsave-applied-130");
  });

  test("5. one Ctrl+Z takes the whole outcome back", async () => {
    await dm.keyboard.press("Control+z");
    for (const g of run.goblins) await waitFor(`${g.name} back at ${HP}`, () => (goblinHp(g.id) === HP ? true : null));
    await waitFor(`Bree back at ${HP}`, () => (breeHp() === HP ? true : null));
  });

  test("undo-scope-reopen: exact choices return, DC rejudges totals, Redo relocks and retains local edits", async () => {
    const sheet = diceSheet(dm);
    await sheet.getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
    const record = Object.entries(saveOutcomes(dmSocket)).find(([, value]) => value.state === "undone");
    assert.ok(record, "whole Undo publishes the retained outcome");
    const [id, status] = record;
    assert.equal(status.revision, 2);
    assertPrivateOutcome(playerSocket, id, status.plan);
    const historical = structuredClone(diceLines(dmSocket.state?.log));
    const sent = dmSocket.sent.length;
    const dc = sheet.getByLabel("DC", { exact: true });
    // Bree's kept answer is a result line, not a field (step 3), so the new DC judges that line again.
    const breeAnswer = sheet.locator("[data-roll-result-base]", { hasText: `Asked: typed ${BREE_TOTAL}` }).locator("xpath=../..");
    await dc.fill("1");
    await dc.press("Enter");
    await breeAnswer.getByText("Pass vs DC 1").waitFor();
    await sheet.getByRole("radiogroup", { name: "Bree: fail, pass or skip" }).getByRole("radio", { name: "Fail", exact: true }).check({ force: true });
    assert.deepEqual(diceLines(dmSocket.state?.log), historical, "editing a DC draws no dice and rewrites no historical DC");
    assert.ok(dmSocket.sent.slice(sent).every((frame) => JSON.parse(frame).t !== "op"), "local edits send no commands");
    await dm.keyboard.press("Control+Shift+z");
    await sheet.getByText(OUTCOME_RESTORED, { exact: true }).waitFor();
    assert.equal(await sheet.getByRole("button", { name: /^Apply: / }).count(), 0);
    // The locked page shows the DC Redo restored, not the edit kept aside (D-261031-180).
    await waitFor("the restored DC on the locked page", async () => ((await dc.inputValue()) === String(DC) ? true : null));
    assert.equal(saveOutcomes(dmSocket)[id]?.revision, 3);
    await dm.keyboard.press("Control+z");
    await sheet.getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
    await sheet.getByRole("button", { name: "Resume your edits", exact: true }).tap();
    await waitFor("the kept DC back", async () => ((await dc.inputValue()) === "1" ? true : null));
    await dc.fill(String(DC));
    await dc.press("Enter");
    await shots.take(dm, "undo-scope-group-save-reopened-130");
  });

  test("undo-scope-offline: another device undoes while this page is offline, reload checks status, and a new device invents no choices", async () => {
    const sheet = diceSheet(dm);
    await sheet.getByRole("button", { name: /^Apply: / }).tap();
    await sheet.getByText("Applied to 4. Undo takes it all back.", { exact: true }).waitFor();
    const applied = Object.entries(saveOutcomes(dmSocket)).find(([, value]) => value.state === "applied");
    assert.ok(applied);
    await dmContext.setOffline(true);
    try {
      await ops.step("undo");
      assert.equal(await sheet.getByRole("button", { name: /^Apply: / }).count(), 0, "offline cached receipts cannot unlock");
    } finally {
      await dmContext.setOffline(false);
    }
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await pressFit(dm);
    await openSaveDice(dm);
    await sheet.waitFor();
    // A reload opens the Dice panel on its first page, whose notice of the kept group save opens it (Undo pops no panel open).
    await sheet.locator("[data-open-group-save]").getByRole("button", { name: "Open", exact: true }).tap();
    await sheet.getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
    assert.equal(saveOutcomes(dmSocket)[applied[0]]?.state, "undone");
    const sent = dmSocket.sent.length;
    const thirdContext = await browser.newContext({ viewport: PHONE, storageState: await dmContext.storageState(), isMobile: true, hasTouch: true });
    try {
      const third = await thirdContext.newPage();
      await third.goto(`${server.origin}/r/${run.roomId}`);
      await third.getByRole("status", { name: "Connected" }).first().waitFor();
      await openSaveDice(third);
      assert.equal(await diceSheet(third).getByText(OUTCOME_UNDONE, { exact: true }).count(), 0);
      assert.equal(await diceSheet(third).getByRole("button", { name: /^Apply: / }).count(), 0, "status alone never manufactures a draft");
    } finally {
      await thirdContext.close();
    }
    assert.ok(dmSocket.sent.slice(sent).every((frame) => JSON.parse(frame).t !== "op"), "reconciliation sends no automatic command");
    await shots.take(dm, "undo-scope-offline-reload-reopened");
  });

  test("undo-scope-reapply: each Apply gets a new plan and checkpoint, and explicit server/player/damage rerolls keep old Log facts", async () => {
    const sheet = diceSheet(dm);
    const before = Object.entries(saveOutcomes(dmSocket)).find(([, value]) => value.state === "undone");
    assert.ok(before);
    await sheet.getByRole("button", { name: /^Apply: / }).tap();
    await sheet.getByText("Applied to 4. Undo takes it all back.", { exact: true }).waitFor();
    const next = saveOutcomes(dmSocket)[before[0]];
    assert.ok(next);
    assert.notEqual(next.plan, before[1].plan);
    assert.equal(next.revision, before[1].revision + 1);
    await dm.keyboard.press("Control+z");
    await sheet.getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
    const oldLines = structuredClone(diceLines(dmSocket.state?.log));
    await sheet.getByRole("button", { name: "Roll saves again", exact: true }).tap();
    await waitFor("fresh server save tags", () => diceLines(dmSocket.state?.log).length > oldLines.length || null);
    const fresh = diceLines(dmSocket.state?.log).slice(oldLines.length);
    assert.ok(fresh.every((line) => !oldLines.some((old) => old.tag === line.tag)), "rerolls use fresh tags");
    assert.deepEqual(diceLines(dmSocket.state?.log).slice(0, oldLines.length), oldLines);
    const asks = await waitFor("one new Bree request", () => Object.values(dmSocket.state?.rolls ?? {}).filter((ask) => ask.targets.some((target) => target.characterId === run.bree.characterId)).length === 1 ? Object.values(dmSocket.state!.rolls) : null);
    assert.ok(asks.every((ask) => /save again/.test(ask.note ?? "")));
    const card = player.locator('[aria-label="The DM asks for a roll"]').first();
    await card.getByLabel("Total Bree rolled").fill(String(BREE_TOTAL));
    await card.getByLabel("Total Bree rolled").press("Enter");
    await waitFor("Bree's fresh answer", () => Object.values(dmSocket.state?.rolls ?? {}).some((ask) => ask.targets.some((target) => target.total === BREE_TOTAL)) || null);
    const outcome = sheet.getByRole("group", { name: "Outcome" });
    if ((await outcome.count()) === 0) await sheet.getByRole("button", { name: "Edit", exact: true }).tap();
    const logged = diceLines(dmSocket.state?.log).length;
    await outcome.getByRole("button", { name: "Roll again", exact: true }).tap();
    await waitFor("explicit damage reroll", () => diceLines(dmSocket.state?.log).length > logged || null);
    // Discard closes page-owned asks without applying this new random result to later fixtures.
    await sheet.getByRole("button", { name: "Discard…", exact: true }).tap();
    await sheet.getByText(/^Discard the /).waitFor();
    await pressSettled();
    await sheet.getByRole("button", { name: "Discard", exact: true }).tap();
    // Step 6 starts by letting go of the group selected since step 3, which the reload above already dropped, so the goblins are selected again.
    await selectGoblins([0, 1, 2]);
  });

  test("6. the wyrmling's Fire Breath Group save opens on no creature, and the goblins selected after it become its rows (W7B-P-1)", async () => {
    // The applied page and the group of four from the steps before give way first.
    if (await diceSheet(dm).isVisible()) await diceSheet(dm).getByRole("button", { name: "Close Dice" }).tap();
    await dm.getByRole("button", { name: "Deselect all" }).first().tap();
    await waitFor("the group let go", async () => ((await dm.getByRole("button", { name: "Deselect all" }).count()) === 0 ? true : null));
    // Multi-select from step 3 ends, so a tap selects one token again.
    const done = dm.getByRole("button", { name: "Done", exact: true });
    if (await done.isVisible()) await done.tap();
    await dismissToasts(dm);
    await tapCell(dm, run.bounds, run.dragon);
    const bar = dm.getByRole("dialog", { name: `${run.dragon.name} actions` });
    await bar.waitFor();
    await (await barControl(bar, "Roll")).tap();
    const sheet = diceSheet(dm);
    await sheet.waitFor();
    const groupSave = sheet.locator("[data-roll-options]").getByRole("button", { name: "Group save, DC 13 DEX" });
    await groupSave.scrollIntoViewIfNeeded();
    await groupSave.tap();
    // Off, a button repeats the reason for a screen reader, so the words a finger reads are the foot's.
    await sheet.locator("[data-foot]").getByText("Select the creatures it hits, or place an area from it.").filter({ visible: true }).waitFor();
    await sheet.getByText("From Fire Breath: Dexterity save, DC 13", { exact: false }).waitFor();
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
    await sheet.waitFor({ state: "hidden" });

    // The goblins selected now are the page's rows: it follows the selection until the roll, and never holds the wyrmling.
    const first = run.goblins[0]!;
    await tapCell(dm, run.bounds, first);
    const goblinBar = dm.getByRole("dialog", { name: `${first.name} actions` });
    await goblinBar.waitFor();
    await multiSelect(goblinBar);
    for (const g of run.goblins.slice(1)) await tapCell(dm, run.bounds, g);
    // The group's Roll opens the Dice panel's first page, where the open group save's row opens it again.
    await (await barControl(dm.locator('[role="dialog"][data-bar-mode]'), "Roll")).tap();
    await sheet.waitFor();
    await sheet.getByText("Fire Breath's save: set up.").locator("xpath=..").getByRole("button", { name: "Open" }).tap();
    const creatures = sheet.getByRole("group", { name: "Creatures" });
    await creatures.getByText("3 creatures").waitFor();
    for (const g of run.goblins) await creatures.getByText(g.name, { exact: true }).waitFor();
    assert.equal(await creatures.getByText(run.dragon.name, { exact: true }).count(), 0, "the wyrmling is not its own target");
    await shots.take(dm, "groupsave-fire-breath-rows-130");

    // As No save the page stays in setup until Apply, and one goblin's amount still opens its own field (ASTRA-13, round 2).
    await sheet.getByRole("radiogroup", { name: "What they roll" }).getByRole("radio", { name: "No save" }).check({ force: true });
    const damage = sheet.getByLabel("Damage", { exact: true });
    await damage.fill("10");
    await damage.blur();
    const one = run.goblins[0]!;
    await creatures.getByRole("button", { name: `${one.name}'s damage, 10. Change it` }).tap();
    const own = creatures.getByLabel(`${one.name}'s damage`, { exact: true });
    await own.fill("4");
    await own.press("Enter");
    await creatures.getByRole("button", { name: `${one.name}'s damage, 4, typed. Change it` }).waitFor();
    // FL-3: a typed override carries each part through the same row and Apply.
    await own.fill("4 fire + 1 cold");
    await own.press("Enter");
    await creatures.getByRole("button", { name: `${one.name}'s damage, 5, typed. Change it` }).waitFor();
    await sheet.getByRole("button", { name: /^Apply: / }).tap();
    await sheet.getByText("Applied to 3. Undo takes it all back.").waitFor();
    await waitFor(`${one.name} at ${HP - 5}`, () => (goblinHp(one.id) === HP - 5 ? true : null));
    for (const g of run.goblins.slice(1)) await waitFor(`${g.name} at ${HP - 10}`, () => (goblinHp(g.id) === HP - 10 ? true : null));
    const source = dmSocket.state!.tokens[run.dragon.id]!.actor;
    assert.ok("inline" in source);
    assert.equal(source.inline.uses?.["actions:fire-breath"]?.used, 1, "Apply embeds the recharge spend in its one outcome");
    // The breath's HP lines name the wyrmling, for the DM and for Pat, who sees it (docs/design/design-v1-damage-source.md A3).
    for (const watch of [dmSocket, playerSocket]) {
      const breath = await waitFor(`the breath's three HP lines on ${watch === dmSocket ? "the DM's" : "Pat's"} socket`, () => {
        const lines = hpLines(watch.state?.log).slice(-3);
        return lines.length === 3 && lines.every((l) => l.source?.creatures !== undefined) ? lines : null;
      });
      for (const line of breath) assert.deepEqual(line.source, { by: dmSocket.you!.memberId, dm: true, creatures: [{ tokenId: run.dragon.id }] });
    }
    await shots.take(dm, "groupsave-no-save-own-amount-130");
  });

  test("undo-scope-partial: an HP Log correction and refused whole Undo leave the page locked", async () => {
    const sheet = diceSheet(dm);
    const record = Object.entries(saveOutcomes(dmSocket)).find(([, value]) => value.state === "applied");
    assert.ok(record);
    const hpLine = dmSocket.state?.log.findLast((line) => line.data?.type === "hp" && line.data.tokenId === run.goblins[0]!.id);
    assert.ok(hpLine);
    await ops.send({ t: "undo", log: hpLine.id });
    await waitFor("HP correction restores just the one target", () => goblinHp(run.goblins[0]!.id) === HP || null);
    assert.equal(await sheet.getByText("Applied to 3. Undo takes it all back.", { exact: true }).count(), 1);
    assert.equal(await sheet.getByRole("button", { name: /^Apply: / }).count(), 0);
    await assert.rejects(ops.step("undo"), /changed|since/i);
    assert.equal(saveOutcomes(dmSocket)[record[0]]?.state, "applied");
    assert.equal(saveOutcomes(dmSocket)[record[0]]?.revision, record[1].revision);
    assert.equal(await sheet.getByText(OUTCOME_UNDONE, { exact: true }).count(), 0);
    await shots.take(dm, "undo-scope-partial-correction-locked");
  });

  test("undo-scope-missing-checkpoint: a retained applied draft without its checkpoint stays locked after reload", async () => {
    await dm.evaluate((key) => {
      const raw = sessionStorage.getItem(key);
      if (!raw) throw new Error("expected an applied draft");
      const draft = JSON.parse(raw) as { beforeApply?: unknown };
      delete draft.beforeApply;
      sessionStorage.setItem(key, JSON.stringify(draft));
    }, `rvtt.groupSave.${run.roomId}.${dmSocket.you!.memberId}`);
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await pressFit(dm);
    await openSaveDice(dm);
    const sheet = diceSheet(dm);
    // A reload opens the Dice panel on its first page, whose notice of the kept group save opens it (Undo pops no panel open).
    await sheet.locator("[data-open-group-save]").getByRole("button", { name: "Open", exact: true }).tap();
    await sheet.getByText(OUTCOME_UNAVAILABLE, { exact: true }).waitFor();
    assert.equal(await sheet.getByRole("button", { name: /^Apply: / }).count(), 0);
    await shots.take(dm, "undo-scope-missing-checkpoint-locked");
    await sheet.getByRole("button", { name: "Done", exact: true }).tap();
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
  });

  test("7. Pat's own wolf, neither her character nor a companion, gets its options from its bar's Roll (W7B-P-7)", async () => {
    await ops.send({ t: "token.create", token: { id: run.wolf.id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: run.wolf.name, x: run.wolf.x, y: run.wolf.y, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor(11, { srdId: "wolf" }) } } });
    await waitFor("the wolf on Pat's map", () => playerSocket.state?.tokens[run.wolf.id]);
    await pressFit(player);
    await tapCell(player, run.bounds, run.wolf);
    const bar = player.getByRole("dialog", { name: `${run.wolf.name} actions` });
    await bar.waitFor();
    await (await barControl(bar, "Roll")).tap();
    const sheet = diceSheet(player);
    await sheet.waitFor();
    const options = sheet.locator("[data-roll-options]");
    await sheet.getByRole("region", { name: `Rolls for ${run.wolf.name}` }).waitFor();
    await options.getByRole("button", { name: /^(Attack|Damage), Bite/ }).first().waitFor();
    await shots.take(player, "groupsave-player-wolf-options");
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
  });

  test("dp-gs1. three goblins selected: the card says 3 selected with their names, and a save's cell reads DEX under Saves for 3, named DEX save for 3, on one line at 130%", async () => {
    await selectGoblins([0, 1, 2]);
    const rolls = await openGroupRolls();
    const card = rolls.locator("[data-dice-card]");
    await card.getByRole("heading", { name: "3 selected" }).waitFor();
    await card.getByText(run.goblins.map((g) => g.name).join(", "), { exact: true }).waitFor();
    await rolls.getByText("Saves for 3", { exact: true }).waitFor();
    for (const [kind, a] of [["save", "DEX"], ["save", "CHA"], ["check", "STR"]] as const) {
      const cell = rolls.getByRole("button", { name: `${a} ${kind} for 3`, exact: true });
      assert.equal((await cell.textContent())?.trim(), a, `${a} ${kind}'s words`);
      const box = await cell.boundingBox();
      // One line: the 44 px floor at 130%, and a pixel for rounding.
      assert.ok(box && box.height <= 44 * 1.3 + 1, `${a} ${kind} for 3 is ${box?.height} px tall`);
    }
    await shots.take(dm, "dp-groupsave-several-card-130");
  });

  test("dp-gs2. Shared attacks keep their hits and Roll damage through a fold before the answer, a fold between Attack and Damage, and each again across a selection change that keeps two or more, and their results name a mode only where it adds no line", async () => {
    const rolls = await openGroupRolls();
    const fold = rolls.locator("[data-kind=openLine]", { hasText: "Shared attacks" });
    // The attack's button adds what bears on it to its name ("Scimitar for 3, Dis: Poisoned"), so the attack is found by its own group's name.
    const shared = (n: number) => rolls.getByRole("group", { name: `Scimitar for ${n}`, exact: true });
    const attack = (n: number) => shared(n).getByRole("button", { name: new RegExp(`^Scimitar for ${n}(, |$)`) });
    await attack(3).scrollIntoViewIfNeeded();
    const ac = shared(3).getByLabel("Target's AC");
    await ac.fill("1");
    await ac.press("Enter");

    /** Taps the attack and folds Shared attacks in one task, so the fold lands before any answer can. */
    const attackThenFold = async (n: number): Promise<DiceRoll[]> => {
      const before = diceLines(dmSocket.state?.log).length;
      await attack(n).evaluate((button, foldName) => {
        type El = { click(): void; textContent: string | null; closest(s: string): El | null; querySelectorAll(s: string): ArrayLike<El> };
        const root = (button as unknown as El).closest('section[aria-label="Group rolls"]')!;
        const folds = Array.from(root.querySelectorAll("[data-kind=openLine]"));
        (button as unknown as El).click();
        folds.find((f) => f.textContent?.startsWith(foldName))!.click();
      }, "Shared attacks");
      assert.equal(await fold.getAttribute("aria-expanded"), "false", "folded in the attack's own task");
      const line = await waitFor("the shared attack's line", () => diceLines(dmSocket.state?.log).slice(before).find((l) => l.rolls.length === 3 && l.rolls.every((r) => r.label === "Scimitar")) ?? null);
      return line.rolls;
    };
    const hitsOf = (rolls: DiceRoll[]) => rolls.filter((r) => r.faces[0] !== 1).length;
    const hitWords = (n: number) => `Roll damage for ${n} hit${n === 1 ? "" : "s"}`;
    /** Folded, the row says the hits that wait. Opened, the results and Roll damage are back. */
    const reopened = async (hits: number, why: string) => {
      if (hits > 0) await fold.getByText(`Scimitar: ${hits} hit${hits === 1 ? "" : "s"}`, { exact: false }).waitFor();
      await fold.tap();
      await waitFor(`Shared attacks open (${why})`, async () => ((await fold.getAttribute("aria-expanded")) === "true" ? true : null));
      // Plain rolls add no "Normal", and the DM's secret dice match the panel's Secret, so the line names no mode (D-261030-583).
      await resultLine(rolls, PLAIN_RESULTS);
      if (hits > 0) await rolls.getByRole("button", { name: hitWords(hits), exact: true }).waitFor();
    };

    // Folded before the answer.
    let sent = await attackThenFold(3);
    let hits = hitsOf(sent);
    await reopened(hits, "before the answer");
    await shots.take(dm, "dp-groupsave-shared-before-answer-130");
    const plain = await resultLine(rolls, PLAIN_RESULTS);
    assert.ok(!plain.hasDetail && plain.readable === plain.shown, `plain results show their words alone: ${JSON.stringify(plain)}`);
    // Folded between Attack and Damage.
    await fold.tap();
    await reopened(hits, "between Attack and Damage");

    // Again before the answer, with Goblin 3 let go while it is folded: two stay selected, and the hits stay the three sent.
    // The sheet stands over the goblins on a phone, so the DM closes it to pick on the map and opens it again, which keeps the attack too.
    sent = await attackThenFold(3);
    hits = hitsOf(sent);
    await pickOnMap([2]);
    await openGroupRolls();
    await rolls.locator("[data-dice-card]").getByRole("heading", { name: "2 selected" }).waitFor();
    await reopened(hits, "after a selection change, before the answer");
    await attack(2).waitFor();
    await shots.take(dm, "dp-groupsave-shared-selection-change-130");

    // Between Attack and Damage, with Goblin 3 taken back.
    await fold.tap();
    await pickOnMap([2]);
    await openGroupRolls();
    await rolls.locator("[data-dice-card]").getByRole("heading", { name: "3 selected" }).waitFor();
    await reopened(hits, "after a selection change, between Attack and Damage");
    await attack(3).waitFor();
    if (hits > 0) {
      const before = diceLines(dmSocket.state?.log).length;
      await rolls.getByRole("button", { name: hitWords(hits), exact: true }).tap();
      await waitFor("the hits' damage line", () => diceLines(dmSocket.state?.log).slice(before).find((l) => l.rolls.every((r) => r.label?.startsWith(`Scimitar damage for ${hits} hits`))) ?? null);
      await resultLine(rolls, /^\d+ damage\. Every HP entry offers it as a chip\.$/);
    }

    // Fewer than two selected ends the view of several, and its hits go with it.
    await pickOnMap([2, 1]);
    await waitFor("one goblin selected", async () => ((await dmSelection()) === 1 ? true : null));
    // The next tap is on the goblin just let go, and at once it would be the end of a double tap.
    await pressSettled();
    await pickOnMap([1, 2]);
    await openGroupRolls();
    await rolls.locator("[data-dice-card]").getByRole("heading", { name: "3 selected" }).waitFor();
    await attack(3).waitFor();
    assert.equal(await rolls.getByRole("button", { name: /^Roll damage for/ }).count(), 0, "the old hits are gone");
    assert.equal(await rolls.getByText(/^\d+ (hit|miss|Critical Hit)( \([^)]+\))?,/).count(), 0, "the old results are gone");

    // Disadvantage from the attack's one-roll menu is worth naming, but three of it run onto a second line on this phone at 130%.
    // The line keeps its compact words, and its accessible name keeps the mode (D-261030-583).
    const logged = diceLines(dmSocket.state?.log).length;
    await attack(3).focus();
    await dm.keyboard.press("ContextMenu");
    await dm.getByRole("menu", { name: "Roll options for Scimitar for 3" }).getByRole("menuitem", { name: "Roll with Disadvantage" }).tap();
    const disLine = await waitFor("the attack with Disadvantage", () => diceLines(dmSocket.state?.log).slice(logged).find((l) => l.rolls.length === 3 && l.rolls.every((r) => r.label === "Scimitar")) ?? null);
    assert.ok(disLine.rolls.every((r) => r.mode === "dis"), "each attack rolled with Disadvantage");
    // This fresh row has no AC typed, so its results are totals alone.
    const dis = await resultLine(rolls, /^\d+(, \d+){2}\W*Disadvantage/);
    assert.ok(dis.hasDetail && !dis.showsDetail, `the mode is kept for screen readers alone on a narrow phone: ${JSON.stringify(dis)}`);
    assert.match(dis.shown, /^\d+(, \d+){2}$/, "the compact words show");
    assert.match(dis.readable, /^\d+(, \d+){2}, Disadvantage$/, `a reader hears the totals, then the mode they share, once: ${JSON.stringify(dis)}`);
    assert.equal(dis.height, dis.compactHeight, "no line added");
    assert.ok(dis.detailHeight > dis.compactHeight, `the detailed words would have added a line: ${JSON.stringify(dis)}`);

    // Two goblins Poisoned and one not: their modes differ, so a reader hears each total with its own mode, after the shown words.
    // An AC makes each result a verdict too, so the detailed words still need a second line here.
    const poisons = run.goblins.slice(0, 2).map((g) => ({ token: g.id, effect: uuidv7() }));
    try {
      for (const p of poisons) await ops.send({ t: "actor.effect.add", target: { tokenId: p.token }, effect: { id: p.effect, key: "poisoned" } });
      // Two of the three Poisoned bear on the attack, and its button's name says so (WXB-3) while its group keeps the plain name.
      await waitFor("the attack names the Poisoned", async () => (/^Scimitar for 3, .*Poisoned/.test((await attack(3).getAttribute("aria-label")) ?? "") ? true : null));
      const fresh = shared(3).getByLabel("Target's AC");
      await fresh.fill("1");
      await fresh.press("Enter");
      const before = diceLines(dmSocket.state?.log).length;
      await attack(3).tap();
      const mixedLine = await waitFor("the attack with mixed modes", () => diceLines(dmSocket.state?.log).slice(before).find((l) => l.rolls.length === 3 && l.rolls.every((r) => r.label === "Scimitar")) ?? null);
      const poisoned = new Set<string>(poisons.map((p) => p.token));
      assert.deepEqual(mixedLine.rolls.map((r) => r.mode === "dis"), mixedLine.rolls.map((r) => poisoned.has(r.tokenId!)), `only the Poisoned goblins rolled with Disadvantage: ${JSON.stringify(mixedLine.rolls.map((r) => [r.tokenId, r.mode]))}`);
      const mixed = await resultLine(rolls, new RegExp(`^${mixedLine.rolls.map((r) => `${r.total} (hit|miss|Critical Hit)`).join(", ")}\\b`));
      assert.ok(mixed.hasDetail && !mixed.showsDetail, `the modes are kept for screen readers alone on a narrow phone: ${JSON.stringify(mixed)}`);
      const parts = mixed.shown.split(", ");
      const detailed = parts.map((part, i) => (mixedLine.rolls[i]!.mode === "dis" ? `${part} (Disadvantage)` : part)).join(", ");
      assert.equal(mixed.readable, `${mixed.shown}; ${detailed}`, `a reader hears each total with its own mode: ${JSON.stringify(mixed)}`);
      assert.equal(mixed.height, mixed.compactHeight, "no line added");
    } finally {
      for (const p of poisons) await ops.send({ t: "actor.effect.remove", target: { tokenId: p.token }, effectId: p.effect }).catch(() => undefined);
    }
    await diceSheet(dm).getByRole("button", { name: "Close Dice" }).tap();
  });

  test("undo-scope-zero: 2 fire, pass and resistance changes no entity, local storage failure retains memory, and Undo/Redo reopen/relock without player notices", async () => {
    const resistant = uuidv7();
    await ops.send({ t: "monster.create", monster: { id: resistant, ...blockOf(customMonster(resistant, { resistances: "Fire" })) } });
    for (const goblin of run.goblins.slice(0, 2)) await ops.send({ t: "token.update", tokenId: goblin.id, patch: { actor: { monsterId: resistant } } });
    await selectGoblins([0, 1]);
    const rolls = await openGroupRolls();
    await rolls.getByRole("button", { name: "DEX save for 2", exact: true }).tap();
    const sheet = diceSheet(dm);
    const creatures = sheet.getByRole("group", { name: "Creatures" });
    for (const goblin of run.goblins.slice(0, 2)) {
      await creatures.getByRole("radiogroup", { name: `${goblin.name}: fail, pass or skip` }).getByRole("radio", { name: "Pass", exact: true }).check({ force: true });
    }
    if ((await sheet.getByRole("group", { name: "Outcome" }).count()) === 0) await sheet.getByRole("button", { name: "Edit", exact: true }).tap();
    await sheet.getByLabel("Damage", { exact: true }).fill("2 fire");
    await sheet.getByLabel("Damage", { exact: true }).blur();
    await sheet.getByRole("radiogroup", { name: "On a pass" }).getByRole("radio", { name: "Half", exact: true }).check({ force: true });
    const hp = run.goblins.slice(0, 2).map((goblin) => goblinHp(goblin.id));
    const existing = new Set(Object.keys(saveOutcomes(dmSocket)));
    await dm.evaluate(() => {
      const original = Storage.prototype.setItem;
      (globalThis as unknown as { restoreSaveStorage: () => void }).restoreSaveStorage = () => { Storage.prototype.setItem = original; };
      Storage.prototype.setItem = function(key: string, value: string) {
        if (key.startsWith("rvtt.groupSave.")) throw new Error("simulated session storage failure");
        original.call(this, key, value);
      };
    });
    try {
      // Half of 2 fire, resisted, is 0 for each. Apply keeps its words for a plan that changes no HP and still sends the tracked outcome.
      await sheet.getByRole("button", { name: "Nothing to apply", exact: true }).tap();
      await sheet.getByText("This save can reopen here until this tab closes.", { exact: true }).waitFor();
      const current = await waitFor("tracked zero-change Apply", () => Object.entries(saveOutcomes(dmSocket)).sort((a, b) => b[1].seq - a[1].seq).find(([id, value]) => !existing.has(id) && value.state === "applied" && value.revision === 1));
      assert.deepEqual(run.goblins.slice(0, 2).map((goblin) => goblinHp(goblin.id)), hp);
      const playerBefore = structuredClone(playerSocket.state);
      await ops.step("undo");
      await sheet.getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
      assert.equal(saveOutcomes(dmSocket)[current[0]]?.state, "undone");
      assert.deepEqual(playerSocket.state, playerBefore, "lifecycle-only Undo writes no player notice or counter");
      await ops.step("redo");
      await sheet.getByText(OUTCOME_RESTORED, { exact: true }).waitFor();
      assert.equal(saveOutcomes(dmSocket)[current[0]]?.revision, 3);
      assert.deepEqual(playerSocket.state, playerBefore);
      assertPrivateOutcome(playerSocket, current[0], current[1].plan);
      await shots.take(dm, "undo-scope-zero-relocked-memory-only");
    } finally {
      await dm.evaluate(() => (globalThis as unknown as { restoreSaveStorage: () => void }).restoreSaveStorage());
    }
  });

  test("fu42b-1. with the reopened save open, the wyrmling's Group save pressed at the panel's foot brings its question into view and focuses Keep it (LP27-A-GS-1)", async () => {
    // Undo reopens the zero-change save, which holds its rolls, so another start asks first.
    await ops.step("undo");
    const sheet = diceSheet(dm);
    await sheet.getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
    await sheet.waitFor({ state: "hidden" });
    const none = dm.getByRole("button", { name: "Deselect all" }).first();
    if (await none.isVisible()) await none.tap();
    const done = dm.getByRole("button", { name: "Done", exact: true });
    if (await done.isVisible()) await done.tap();
    await dismissToasts(dm);
    await tapCell(dm, run.bounds, run.dragon);
    const bar = dm.getByRole("dialog", { name: `${run.dragon.name} actions` });
    await bar.waitFor();
    await (await barControl(bar, "Roll")).tap();
    await sheet.waitFor();
    const groupSave = sheet.locator("[data-roll-options]").getByRole("button", { name: "Group save, DC 13 DEX" });
    await groupSave.waitFor();
    await scrollToFoot(groupSave);
    await groupSave.tap();
    const question = sheet.getByRole("group", { name: "Discard the Dexterity save for 2?" });
    await question.waitFor();
    await waitFor("the question whole in view", async () => ((await wholeInReach(question)) ? true : null));
    assert.equal(await question.evaluate((el) => el.ownerDocument.activeElement === el), true, "focus on the question, and on neither answer");
    assert.ok(await wholeInReach(sheet.getByRole("button", { name: "Close Dice" })), "the sheet's header stays in view");
    assert.deepEqual(alignmentLines(await measureAlignment(question), "the replace question at 375 x 667 at 130%"), []);
    await shots.take(dm, "fu42b-replace-confirm-in-view-130");
    await dm.keyboard.press("Enter");
    assert.ok(await question.isVisible(), "Enter answers nothing");
    await dm.keyboard.press("Escape");
    await question.waitFor({ state: "detached" });
    await sheet.locator("[data-open-group-save]").getByText(/^Dexterity save for 2: /).waitFor();
  });

  test("fu43a-gs-wide. the same question at 1440 x 900, in the Dice tab of the side panel, comes into view and takes the focus (FU42-OPUS-3)", async () => {
    // The save fu42b-1 kept is still open on this page. The panel is no sheet here, so its scroller is the tab's own.
    await dm.setViewportSize({ width: 1440, height: 900 });
    try {
      // Turned wide, the page closes the phone's sheet and the Dice tab of the side panel shows the same open save and the wyrmling's rolls.
      await dm.getByRole("tablist", { name: "Panels" }).waitFor();
      // The party bar above the tabs, its code loaded long since, draws with the panel. It came some 300 ms later on a lazy part's first render, pushed the panel down 139 px, and took this question out of view on a slow CI page (D-261106-393).
      const tops = await tabTops(dm, 500);
      assert.equal(tops.length, 1, `the side panel's tabs stay where they first drew: ${tops.join(", ")}`);
      assert.ok(await dm.getByRole("button", { name: "Ask the party" }).isVisible(), "the party bar stands above them");
      await openSideTab(dm, "Dice");
      const panel = dm.getByRole("tabpanel", { name: /^Dice/ });
      const groupSave = panel.locator("[data-roll-options]").getByRole("button", { name: "Group save, DC 13 DEX" });
      await groupSave.waitFor();
      await scrollToFoot(groupSave);
      await groupSave.click();
      const question = panel.getByRole("group", { name: "Discard the Dexterity save for 2?" });
      await question.waitFor();
      await waitFor("the question whole in view", async () => ((await wholeInReach(question)) ? true : null));
      assert.equal(await question.evaluate((el) => el.ownerDocument.activeElement === el), true, "focus on the question, and on neither answer");
      assert.deepEqual(alignmentLines(await measureAlignment(question), "the replace question at 1440 x 900 at 130%"), []);
      await shots.take(dm, "fu43a-replace-confirm-in-view-wide");
      await dm.keyboard.press("Enter");
      assert.ok(await question.isVisible(), "Enter answers nothing");
      await dm.keyboard.press("Escape");
      await question.waitFor({ state: "detached" });
      await panel.locator("[data-open-group-save]").getByText(/^Dexterity save for 2: /).waitFor();
    } finally {
      await dm.setViewportSize(PHONE);
    }
  });

  test("fu43a-gs-cast. a player's ask for saves, opened on the DM's desk while the save is open, asks the same question in view and focuses it (FU42-OPUS-3)", async () => {
    const cookie = (await playerContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const asking = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    const castId = uuidv7();
    await dm.setViewportSize({ width: 1440, height: 900 });
    try {
      await asking.send({ t: "cast.ask", cast: { id: castId, caster: run.bree.id, sceneId: run.sceneId, spell: "Sacred Flame", targets: [run.goblins[0]!.id] } });
      await dm.getByRole("tablist", { name: "Panels" }).waitFor();
      // The DM's desk of asks lies over the map, apart from the Dice tab.
      const card = dm.getByRole("group", { name: /Bree asks for saves: Sacred Flame/ });
      await card.waitFor();
      if ((await card.getByRole("button", { name: /Open/ }).count()) === 0) await card.getByRole("button", { expanded: false }).first().click();
      await card.getByRole("button", { name: /Open/ }).click();
      const question = card.getByRole("group", { name: "Discard the Dexterity save for 2?" });
      await question.waitFor();
      await waitFor("the question whole in view", async () => ((await wholeInReach(question)) ? true : null));
      assert.equal(await question.evaluate((el) => el.ownerDocument.activeElement === el), true, "focus on the question, and on neither answer");
      assert.deepEqual(alignmentLines(await measureAlignment(question), "the cast page's replace question at 1440 x 900 at 130%"), []);
      await shots.take(dm, "fu43a-replace-confirm-cast-wide");
      await question.getByRole("button", { name: "Keep it" }).click();
      await question.waitFor({ state: "detached" });
      await openSideTab(dm, "Dice");
      await dm.getByRole("tabpanel", { name: /^Dice/ }).locator("[data-open-group-save]").getByText(/^Dexterity save for 2: /).waitFor();
    } finally {
      await asking.send({ t: "cast.close", castId, end: "withdrawn" }); // Its caster may end it no other way, and its card would stand over the map.
      asking.close();
      await dm.setViewportSize(PHONE);
    }
  });

  test("lk1-held-menu. a roll menu open on the group save page when the connection drops reads as off, and a click, Enter and Shift+F10 on a row send no roll and leave it open", async () => {
    // The save fu43a-gs-cast kept is still open: back on the phone, the page shows its Dice sheet again. A reopened save locks itself
    // when the connection drops, so it would close the menu by its own Roll's `disabled`. A fresh page's Roll stays enabled, and only
    // the page's held group stops it, which is the case under test.
    const sheet = diceSheet(dm);
    await sheet.waitFor();
    const open = sheet.locator("[data-open-group-save]").getByRole("button", { name: "Open", exact: true });
    if (await open.isVisible()) {
      await open.tap();
      await sheet.getByRole("button", { name: /^Discard…?$/ }).tap();
      if ((await sheet.getByText(/^Discard .*\?$/).count()) > 0) {
        await pressSettled();
        await sheet.getByRole("button", { name: "Discard", exact: true }).tap();
      }
    }
    const groupSave = sheet.locator("[data-roll-options]").getByRole("button", { name: "Group save, DC 13 DEX" });
    await groupSave.waitFor();
    await scrollToFoot(groupSave);
    await groupSave.tap();
    const outcome = sheet.getByRole("group", { name: "Outcome" });
    if ((await outcome.count()) === 0) await sheet.getByRole("button", { name: "Edit", exact: true }).tap();
    await sheet.getByLabel("Damage", { exact: true }).fill("2d6 fire");
    const roll = outcome.getByRole("button", { name: /^Roll( again)?$/ }).first();
    await roll.focus();
    await dm.keyboard.press("ContextMenu");
    const menu = dm.getByRole("menu", { name: "Roll options for Group damage" });
    await menu.waitFor();
    const rows = menu.getByRole("menuitem");
    assert.ok((await rows.count()) >= 1, "the menu has its choices");
    const off = hexToRgb(PALETTES.dark.textDisabled);
    /** What the rows show: each one's aria-disabled and the color of its words. */
    const rowLook = () => rows.evaluateAll((els) => els.map((el) => ({ ariaDisabled: el.getAttribute("aria-disabled"), color: (globalThis as unknown as { getComputedStyle(e: unknown): { color: string } }).getComputedStyle(el).color })));
    assert.ok((await rowLook()).some((row) => row.ariaDisabled !== "true"), "while online, the menu's choices are live");

    const logged = diceLines(dmSocket.state?.log).length;
    const sent = dmSocket.sent.length;
    // The page's own socket complains while the connection is gone, which is the point of the step.
    dmConsole.expectSocketFailures = true;
    await dmContext.setOffline(true);
    try {
      // The page holds itself while the connection is gone, and the menu stays open with its choices off.
      await waitFor("the page held", async () => ((await roll.isDisabled()) ? true : null));
      await waitFor("every choice off", async () => ((await rowLook()).every((row) => row.ariaDisabled === "true") ? true : null));
      for (const row of await rowLook()) assert.equal(row.color, off, `a held choice draws the disabled color: ${JSON.stringify(row)}`);
      // The app-wide check on the whole held page, which reads opacity too, so a held select the browser's own sheet fades fails it (LP29-A-LOOK-1).
      assert.deepEqual(await disabledLookLines(sheet, "lk1-held-menu"), []);
      await shots.take(dm, "lk1-held-menu-130");

      const first = rows.first();
      await first.click({ force: true });
      await first.focus();
      await dm.keyboard.press("Enter");
      await dm.keyboard.press("Space");
      await dm.keyboard.press("Shift+F10");
      // Shift+F10 here lands on a RollModeMenu row, which carries no press bindings (`events`), so it does not test their drop. Menu.test.ts covers a held row with `events` ignoring a contextmenu and a long press.
      // The menu staying open is the only thing a closed socket can show. SocketWatch records frames the page sends or receives, so a roll the
      // menu tried to send while offline would never appear: the sends and the log are read once the connection is back.
      assert.ok(await menu.isVisible(), "no press on a held choice closes the menu");
      assert.equal(await first.getAttribute("aria-disabled"), "true");
    } finally {
      await dmContext.setOffline(false);
    }
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    dmConsole.expectSocketFailures = false;
    // A roll that a held row let through would have gone out as an op (or been held for the reconnect), so wait a moment for one.
    await dm.waitForTimeout(1_000);
    assert.deepEqual(dmSocket.sent.slice(sent).filter((frame) => JSON.parse(frame).t === "op"), [], "no roll or other op left the page");
    assert.equal(diceLines(dmSocket.state?.log).length, logged, "no roll reached the log");
    await dm.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
  });

  test("qe-1. the group bar's Save opens the group save page for three goblins, its DC offers step 3's DC 13 under Recent, and with dice in Damage one press rolls the saves and the damage", async () => {
    await selectGoblins([0, 1, 2]);
    const group = dm.locator('[role="dialog"][data-bar-mode]');
    await group.getByText("3 selected").waitFor();
    await (await barControl(group, "Save")).tap();
    // The page lk1-held-menu left open rolled nothing, but its damage was typed (LP117-4).
    const typed = group.getByRole("group", { name: /^Discard .*save.*\?$/ });
    await typed.waitFor();
    await pressSettled();
    await typed.getByRole("button", { name: "Discard", exact: true }).tap();
    const sheet = diceSheet(dm);
    await sheet.waitFor();
    await sheet.getByText("Dexterity save for 3").first().waitFor();
    // The DCs this device sent for a save stand beside the DC field (docs/design/design-v1-qol.md 3, Q9): step 3 sent 13.
    const recent = sheet.getByRole("group", { name: "Recent DCs", exact: true });
    await recent.waitFor();
    const chip = recent.getByRole("button", { name: `DC ${DC}`, exact: true });
    await chip.tap();
    await waitFor("the DC filled", async () => ((await sheet.getByRole("textbox", { name: "DC", exact: true }).inputValue()) === String(DC) ? true : null));
    await shots.take(dm, "qe-1-group-save-recent-dc");

    const outcome = sheet.getByRole("group", { name: "Outcome" });
    if ((await outcome.count()) === 0) await sheet.getByRole("button", { name: "Edit", exact: true }).tap();
    await sheet.getByLabel("Damage", { exact: true }).fill("2d6 fire");
    const both = sheet.getByRole("button", { name: "Roll 3 saves and damage", exact: true });
    await both.waitFor();
    const before = diceLines(dmSocket.state?.log).length;
    await both.tap();
    const lines = await waitFor("the saves and the damage from one press", () => {
      const fresh = diceLines(dmSocket.state?.log).slice(before);
      const saves = fresh.find((l) => l.rolls.length === 3);
      const damage = fresh.find((l) => l.rolls.length === 1 && l.rolls[0]!.formula === "2d6");
      return saves && damage ? { saves, damage, count: fresh.length } : null;
    });
    assert.equal(lines.saves.dc, DC);
    assert.deepEqual(new Set(lines.saves.rolls.map((r) => r.tokenId)), new Set(run.goblins.map((g) => g.id)));
    await dm.waitForTimeout(500);
    assert.equal(diceLines(dmSocket.state?.log).length - before, 2, "one press rolled once each");
  });

  test("qe-2. with that page holding rolls, Save on the group bar asks in the bar, Discard the Dexterity save for 3? with the question focused, and Keep it keeps the rolled page", async () => {
    const sheet = diceSheet(dm);
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
    await sheet.waitFor({ state: "hidden" });
    const group = dm.locator('[role="dialog"][data-bar-mode]');
    await group.getByText("3 selected").waitFor();
    await (await barControl(group, "Save")).tap();
    const ask = group.getByRole("group", { name: "Discard the Dexterity save for 3?" });
    await ask.waitFor();
    await waitFor("focus on the question", () => ask.evaluate((el) => el.ownerDocument.activeElement === el || null));
    await shots.take(dm, "qe-2-group-save-replace");
    const logged = diceLines(dmSocket.state?.log).length;
    await ask.getByRole("button", { name: "Keep it", exact: true }).tap();
    await ask.waitFor({ state: "detached" });
    assert.equal(await diceSheet(dm).isVisible(), false, "Keep it opened the Dice sheet");
    assert.equal(diceLines(dmSocket.state?.log).length, logged, "Keep it rolled something");
    // The rolled page is still the one open, so Save asks again, and Discard then opens a fresh page, the selection's rows unrolled.
    await (await barControl(group, "Save")).tap();
    await ask.waitFor();
    await pressSettled();
    await ask.getByRole("button", { name: "Discard", exact: true }).tap();
    await diceSheet(dm).waitFor();
    await diceSheet(dm).getByText("Dexterity save for 3").first().waitFor();
    await diceSheet(dm).getByRole("button", { name: /^Roll 3 saves/ }).first().waitFor();
    assert.equal(diceLines(dmSocket.state?.log).length, logged, "Discard rolled something");

    // A switch the DM set on that fresh page is work too, with nothing typed or rolled.
    await diceSheet(dm).getByRole("switch", { name: "Against a spell" }).tap();
    await diceSheet(dm).getByRole("button", { name: "Close Dice" }).tap();
    await diceSheet(dm).waitFor({ state: "hidden" });
    await (await barControl(group, "Save")).tap();
    await ask.waitFor();
    await pressSettled();
    await ask.getByRole("button", { name: "Discard", exact: true }).tap();
    await diceSheet(dm).getByRole("button", { name: /^Roll 3 saves/ }).first().waitFor();
  });

  test("qfu1-gs-1. a mode picked from the menu of Roll 3 saves and damage reaches both rolls: Roll secretly hides the saves and the damage alike, and Advantage rolls each save with it beside the damage (QOL-JOINT-MENU-E2E)", async () => {
    const sheet = diceSheet(dm);
    const group = dm.locator('[role="dialog"][data-bar-mode]');
    /** Fills the fresh page's Damage, picks `item` from the joint button's menu, and returns the two lines its one press rolled. */
    const pick = async (item: string) => {
      await sheet.getByText("Dexterity save for 3").first().waitFor();
      if ((await sheet.getByRole("group", { name: "Outcome" }).count()) === 0) await sheet.getByRole("button", { name: "Edit", exact: true }).tap();
      await sheet.getByLabel("Damage", { exact: true }).fill("2d6 fire");
      // Shown to players, so a press hides the dice only where the menu says to.
      const hide = sheet.getByRole("switch", { name: "Hide the monsters' rolls from players" });
      if ((await hide.getAttribute("aria-checked")) !== "false") await hide.tap();
      await waitFor("the monsters' rolls shown to players", async () => ((await hide.getAttribute("aria-checked")) === "false" ? true : null));
      const both = sheet.getByRole("button", { name: "Roll 3 saves and damage", exact: true });
      await both.waitFor();
      const before = diceLines(dmSocket.state?.log).length;
      await both.focus();
      await dm.keyboard.press("ContextMenu");
      await dm.getByRole("menu", { name: "Roll options for Roll 3 saves and damage" }).getByRole("menuitem", { name: item, exact: true }).tap();
      const lines = await waitFor(`the saves and the damage from ${item}`, () => {
        const fresh = diceLines(dmSocket.state?.log).slice(before);
        const saves = fresh.find((l) => l.rolls.length === 3);
        const damage = fresh.find((l) => l.rolls.length === 1 && l.rolls[0]!.formula === "2d6");
        return saves && damage ? { saves, damage } : null;
      });
      await dm.waitForTimeout(300);
      assert.equal(diceLines(dmSocket.state?.log).length - before, 2, `${item}: one press rolled once each`);
      assert.deepEqual(new Set(lines.saves.rolls.map((r) => r.tokenId)), new Set(run.goblins.map((g) => g.id)));
      return lines;
    };
    /** Discards the rolled page from the group bar's Save, which opens a fresh one for the same three. */
    const fresh = async () => {
      await sheet.getByRole("button", { name: "Close Dice" }).tap();
      await sheet.waitFor({ state: "hidden" });
      await (await barControl(group, "Save")).tap();
      const ask = group.getByRole("group", { name: "Discard the Dexterity save for 3?" });
      await ask.waitFor();
      await pressSettled();
      await ask.getByRole("button", { name: "Discard", exact: true }).tap();
      await sheet.waitFor();
    };

    const secret = await pick("Roll secretly");
    assert.deepEqual({ saves: secret.saves.to, damage: secret.damage.to }, { saves: "dm", damage: "dm" }, "Roll secretly hides the saves and the damage");
    assert.ok(secret.saves.rolls.every((r) => r.mode === undefined), `the saves roll with no mode: ${JSON.stringify(secret.saves.rolls.map((r) => r.mode))}`);
    await shots.take(dm, "qfu1-gs-1-joint-secret");

    await fresh();
    const adv = await pick("Roll with Advantage");
    assert.ok(adv.saves.rolls.every((r) => r.mode === "adv"), `each save rolls with Advantage: ${JSON.stringify(adv.saves.rolls.map((r) => r.mode))}`);
    assert.deepEqual({ saves: adv.saves.to, damage: adv.damage.to }, { saves: "all", damage: "all" }, "Advantage hides neither, as a plain press would not");
    await shots.take(dm, "qfu1-gs-1-joint-advantage");
  });

  test("sp-4. Monsters roll pressed on the way it has already, by touch and by Space, takes back one goblin's own way, and the roll is what the rows say (SP-01)", async () => {
    const sheet = diceSheet(dm);
    const group = dm.locator('[role="dialog"][data-bar-mode]');
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
    await sheet.waitFor({ state: "hidden" });
    await (await barControl(group, "Save")).tap();
    const ask = group.getByRole("group", { name: "Discard the Dexterity save for 3?" });
    await ask.waitFor();
    await pressSettled();
    await ask.getByRole("button", { name: "Discard", exact: true }).tap();
    await sheet.waitFor();
    const all = sheet.getByRole("radiogroup", { name: "Monsters roll", exact: true });
    const server = all.getByRole("radio", { name: "Server", exact: true });
    const rolls = (n: number) => sheet.getByRole("button", { name: `Roll ${n} saves`, exact: true }).waitFor();
    await rolls(3);
    assert.equal(await server.isChecked(), true);
    const own = sheet.getByText("+2, Type", { exact: true });
    const typed = async () => {
      await sheet.getByRole("button", { name: "How Goblin 2 rolls", exact: true }).tap();
      const menu = dm.getByRole("menu", { name: "How Goblin 2 rolls", exact: true });
      await menu.getByRole("menuitemradio", { name: "Type", exact: true }).tap();
      await menu.waitFor({ state: "detached" });
      await own.waitFor();
      await rolls(2);
      assert.equal(await server.isChecked(), true, "one goblin's own way turned the choice for all");
    };
    await typed();
    await shots.take(dm, "sp-4-one-goblin-typed");
    await server.tap();
    await own.waitFor({ state: "detached" });
    await rolls(3);
    await shots.take(dm, "sp-4-taken-back");
    await typed();
    await server.focus();
    await dm.keyboard.press("Space");
    await own.waitFor({ state: "detached" });
    await rolls(3);
    // Type for all, then one goblin back to the server: the one roll that goes is that goblin's.
    await all.getByRole("radio", { name: "Type", exact: true }).tap();
    await sheet.getByRole("button", { name: "How Goblin 2 rolls", exact: true }).tap();
    await dm.getByRole("menu", { name: "How Goblin 2 rolls", exact: true }).getByRole("menuitemradio", { name: "Server +2", exact: true }).tap();
    await sheet.getByText("+2, Server", { exact: true }).waitFor();
    const before = diceLines(dmSocket.state?.log).length;
    await pressSettled();
    await sheet.getByRole("button", { name: "Roll 1 save", exact: true }).tap();
    const line = await waitFor("the one save", () => diceLines(dmSocket.state?.log)[before] ?? null);
    assert.deepEqual(line.rolls.map((r) => r.tokenId), [run.goblins[1]!.id]);
  });

  test("qe-3. Request a roll offers the same recent DC beside a save's DC field, and a check keeps its typical DCs with no Recent", async () => {
    if (await diceSheet(dm).isVisible()) {
      await diceSheet(dm).getByRole("button", { name: "Close Dice" }).tap();
      await diceSheet(dm).waitFor({ state: "hidden" });
    }
    const picker = dm.getByRole("list", { name: "Panels" });
    if (!(await picker.isVisible())) await dm.locator('button[title="Panels"]').tap();
    await picker.getByRole("button", { name: /^Party/ }).tap();
    await dm.getByRole("button", { name: "Ask the party" }).first().tap();
    const ask = dm.getByRole("dialog", { name: "Request a roll" });
    await ask.waitFor();
    await ask.getByRole("radiogroup", { name: "Saving throw" }).getByRole("radio", { name: "Wisdom" }).tap();
    const recent = ask.getByRole("group", { name: "Recent DCs", exact: true });
    await recent.getByRole("button", { name: `DC ${DC}`, exact: true }).tap();
    assert.equal(await ask.getByRole("textbox", { name: "DC", exact: true }).or(ask.getByLabel("DC", { exact: true })).first().inputValue(), String(DC));
    await shots.take(dm, "qe-3-request-recent-dc");
    // A check's DC is the typical ones, so no Recent row stands beside it.
    await ask.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { name: "Strength" }).tap();
    await waitFor("no Recent DCs for a check", async () => ((await recent.count()) === 0 ? true : null));
    await dm.keyboard.press("Escape");
    await ask.waitFor({ state: "detached" });
  });

  test("lp32-6. at 1440 x 900, a DC the group save just rolled is offered under Recent by the next group save page in the same Dice tab, without leaving it (LP32-B-DC-1)", async () => {
    const NEW_DC = 17;
    await dm.setViewportSize({ width: 1440, height: 900 });
    try {
      await dm.getByRole("tablist", { name: "Panels" }).waitFor();
      const panel = dm.getByRole("tabpanel", { name: /^Dice/ });
      const group = dm.locator('[role="dialog"][data-bar-mode]');
      /** The group bar's Save, discarding the page that holds rolls, then the fresh page for the three goblins in the Dice tab, which stays drawn. */
      const save = async () => {
        await selectGoblins([0, 1, 2]);
        await group.getByText("3 selected").waitFor();
        await (await barControl(group, "Save")).click();
        const ask = group.getByRole("group", { name: "Discard the Dexterity save for 3?" });
        await ask.waitFor();
        await pressSettled();
        await ask.getByRole("button", { name: "Discard", exact: true }).click();
        await ask.waitFor({ state: "detached" });
        await panel.getByRole("button", { name: /^Roll 3 saves/ }).first().waitFor();
      };
      await save();
      const dc = panel.getByLabel("DC", { exact: true });
      await dc.fill(String(NEW_DC));
      await dc.press("Enter");
      const before = diceLines(dmSocket.state?.log).length;
      await panel.getByRole("button", { name: /^Roll 3 saves/ }).first().click();
      const line = await waitFor("the saves at the new DC", () => diceLines(dmSocket.state?.log).slice(before).find((l) => l.rolls.length === 3) ?? null);
      assert.equal(line.dc, NEW_DC);
      await waitFor("the DC kept on this device", () => dm.evaluate((key) => localStorage.getItem(key)?.includes(String(17)) || null, `rvtt.saveDcs.${run.roomId}`));
      // The next page in the same tab reads the list again as it opens.
      await save();
      const recent = panel.getByRole("group", { name: "Recent DCs", exact: true });
      await recent.getByRole("button", { name: `DC ${DC}`, exact: true }).waitFor();
      await shots.take(dm, "lp32-6-recent-dcs");
      assert.equal(await recent.getByRole("button", { name: `DC ${NEW_DC}`, exact: true }).count(), 1, "the DC just rolled is not under Recent");
    } finally {
      await dm.setViewportSize(PHONE);
    }
  });

  test("lp117-1. after Undo and Start over an area's save keeps the creatures its Apply named, whichever token is picked on the map and through a reload, the area's own button asks before it replaces the page, and the next Apply reaches them all (LP117-1, LP117-4)", async () => {
    const area = uuidv7();
    // Over the three goblins, with Bree and the wyrmling outside it.
    await ops.send({ t: "template.create", template: { id: area, sceneId: run.sceneId, shape: "sphere", size: 15, origin: { x: 8.5, y: 3.5, z: 0 }, yaw: 0, includeOrigin: true, color: "#e5484d", label: "Cinders", ownerId: dmSocket.you!.memberId, visibility: "all" } });
    const panel = (name: string) => dm.locator(`dialog[data-rvtt-sheet][aria-label="${name}"]`);
    const open = async (name: string) => {
      await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
      await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${name}`) }).tap();
      await panel(name).waitFor();
      return panel(name);
    };
    /** Closes the open sheet and picks one token on the map, alone. */
    const pickAlone = async (token: { name: string; x: number; y: number }) => {
      for (const name of ["Dice", "Areas"]) {
        if (!(await panel(name).isVisible())) continue;
        await panel(name).getByRole("button", { name: `Close ${name}` }).tap();
        await panel(name).waitFor({ state: "hidden" });
      }
      const none = dm.getByRole("button", { name: "Deselect all" }).first();
      if (await none.isVisible()) {
        await none.tap();
        await waitFor("the selection let go", async () => ((await dm.getByRole("button", { name: "Deselect all" }).count()) === 0 ? true : null));
      }
      const done = dm.getByRole("button", { name: "Done", exact: true });
      if (await done.isVisible()) await done.tap();
      await dismissToasts(dm);
      await tapCell(dm, run.bounds, token);
      await dm.getByRole("dialog", { name: `${token.name} actions` }).waitFor();
      assert.equal(await dmSelection(), 1);
    };
    /** Rolls the page's three saves, marks them all failed and applies 3 cold to each. */
    const applyAll = async (sheet: Locator) => {
      const before = run.goblins.map((g) => goblinHp(g.id)!);
      await sheet.getByRole("button", { name: "Roll 3 saves", exact: true }).tap();
      await sheet.getByRole("button", { name: "All fail", exact: true }).tap();
      await sheet.getByRole("button", { name: /^Apply: / }).tap();
      await sheet.getByText("Applied to 3. Undo takes it all back.").waitFor();
      for (const [i, g] of run.goblins.entries()) await waitFor(`${g.name} at ${before[i]! - 3}`, () => (goblinHp(g.id) === before[i]! - 3 ? true : null));
    };
    const keeps = async (sheet: Locator) => {
      const creatures = sheet.getByRole("group", { name: "Creatures" });
      await creatures.getByText("3 creatures", { exact: true }).waitFor();
      for (const g of run.goblins) await creatures.getByText(g.name, { exact: true }).waitFor();
      await sheet.getByRole("button", { name: "Roll 3 saves", exact: true }).waitFor();
    };

    await pickAlone(run.dragon);
    let sheet = await open("Areas");
    await sheet.locator("li").filter({ hasText: "Cinders" }).getByRole("button", { name: /^Save and damage/ }).tap();
    await keeps(sheet);
    const dc = sheet.getByLabel("DC", { exact: true });
    await dc.fill(String(DC));
    await dc.press("Enter");
    const damage = sheet.getByLabel("Damage", { exact: true });
    // Two of the goblins resist fire since the zero-change save above.
    await damage.fill("3 cold");
    await damage.blur();
    await applyAll(sheet);
    await ops.step("undo");
    await sheet.getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
    await sheet.getByRole("button", { name: "Start over…", exact: true }).tap();
    const question = sheet.getByRole("group", { name: "Start over? This replaces these save results." });
    await question.waitFor();
    await pressSettled();
    await question.getByRole("button", { name: "Start over", exact: true }).tap();
    await question.waitFor({ state: "detached" });
    await sheet.getByRole("group", { name: "Creatures" }).scrollIntoViewIfNeeded();
    await shots.take(dm, "lp117-1-started-over");
    await keeps(sheet);
    // Another token picked, and one of its own.
    for (const token of [{ ...run.bree, name: "Bree" }, run.goblins[0]!]) {
      await pickAlone(token);
      sheet = await open("Areas");
      await keeps(sheet);
    }
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await pressFit(dm);
    await pickAlone(run.dragon);
    // The area's own button asks before it takes that page's place, and Keep it opens the page here (LP117-4).
    sheet = await open("Areas");
    await sheet.locator("li").filter({ hasText: "Cinders" }).getByRole("button", { name: /^Save and damage/ }).tap();
    const replace = sheet.getByRole("group", { name: /^Discard .*Cinders.*save\?$/ });
    await replace.waitFor();
    await pressSettled();
    await replace.getByRole("button", { name: "Keep it", exact: true }).tap();
    await keeps(sheet);
    assert.equal(await sheet.getByLabel("DC", { exact: true }).inputValue(), String(DC));
    await pickAlone(run.dragon);
    await (await open("Dice")).locator("[data-open-group-save]").getByRole("button", { name: "Open", exact: true }).tap();
    // It is still the area's save, which Areas holds.
    sheet = panel("Areas");
    await sheet.waitFor();
    await keeps(sheet);
    await applyAll(sheet);
    await ops.send({ t: "template.delete", templateId: area });
  });

  test("lp117-6. a roll refused for a missing bonus says so over the button on a phone, in view, until the bonus is typed (LP117-6)", async () => {
    const area = uuidv7();
    const villager = uuidv7();
    // A creature with no stat block, in one area with the goblins.
    await ops.send({ t: "token.create", token: { id: villager, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "npc", name: "Villager", x: 8, y: 5, disposition: "neutral", actor: { inline: actor(HP) } } });
    await ops.send({ t: "template.create", template: { id: area, sceneId: run.sceneId, shape: "sphere", size: 15, origin: { x: 8.5, y: 3.5, z: 0 }, yaw: 0, includeOrigin: true, color: "#e5484d", label: "Embers", ownerId: dmSocket.you!.memberId, visibility: "all" } });
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Areas"]');
    if (!(await sheet.isVisible())) {
      await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
      await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Areas/ }).tap();
      await sheet.waitFor();
    }
    const done = sheet.getByRole("button", { name: "Done", exact: true });
    if (await done.isVisible()) {
      await done.tap();
      await pressSettled();
    }
    await sheet.locator("li").filter({ hasText: "Embers" }).getByRole("button", { name: /^Save and damage/ }).tap();
    await sheet.getByText("4 creatures", { exact: true }).waitFor();
    await sheet.getByRole("button", { name: "How Villager rolls", exact: true }).tap();
    const menu = dm.getByRole("menu", { name: "How Villager rolls", exact: true });
    await menu.getByRole("menuitemradio", { name: /^Server/ }).tap();
    await menu.waitFor({ state: "detached" });
    const roll = sheet.getByRole("button", { name: "Roll 4 saves", exact: true });
    await pressSettled();
    await roll.tap();
    const why = sheet.getByRole("alert").filter({ hasText: "Type Villager's bonus, or pick Type." });
    await why.waitFor();
    await shots.take(dm, "lp117-6-refused");
    const [words, button, body] = [await why.boundingBox(), await roll.boundingBox(), await sheet.locator("[data-pane-body]").first().boundingBox()];
    assert.ok(words && button && body);
    assert.ok(words.y >= body.y && words.y + words.height <= body.y + body.height, `the words at ${words.y} are outside the sheet, ${body.y} to ${body.y + body.height}`);
    assert.ok(words.y < button.y && button.y - (words.y + words.height) < 40, `the words end at ${words.y + words.height}, the button starts at ${button.y}`);
    const bonus = sheet.getByLabel("Bonus for Villager", { exact: true });
    await bonus.fill("3");
    await bonus.press("Enter");
    await why.waitFor({ state: "detached" });
    await shots.take(dm, "lp117-6-mended");
    await roll.tap();
    await sheet.getByRole("group", { name: "Creatures" }).getByText(/\d+ (pass|fail)/).first().waitFor();
    await sheet.getByRole("button", { name: "Discard…", exact: true }).tap();
    await pressSettled();
    await sheet.getByRole("group", { name: "Discard Embers's save?" }).getByRole("button", { name: "Discard", exact: true }).tap();
    await ops.send({ t: "template.delete", templateId: area });
    await ops.send({ t: "token.delete", tokenId: villager });
  });

  for (const wide of [false, true]) {
    test(`ags-1. ${wide ? "at 1440 x 900" : "on a phone"}, Save and damage in another area's options on the map asks over the open save, in view and focused, and Keep it goes back to it (LP119-1)`, async () => {
      const areas = [{ id: uuidv7(), label: "Cinders", x: 8.5 }, { id: uuidv7(), label: "Frost", x: 20.5 }];
      for (const { id, label, x } of areas) await ops.send({ t: "template.create", template: { id, sceneId: run.sceneId, shape: "sphere", size: 15, origin: { x, y: 3.5, z: 0 }, yaw: 0, includeOrigin: true, color: "#e5484d", label, ownerId: dmSocket.you!.memberId, visibility: "all" } });
      if (wide) await dm.setViewportSize({ width: 1440, height: 900 });
      try {
        const panel = wide ? dm.getByRole("tabpanel", { name: /^Areas/ }) : dm.locator('dialog[data-rvtt-sheet][aria-label="Areas"]');
        const open = async () => {
          if (wide) return openSideTab(dm, "Areas");
          if (await panel.isVisible()) return;
          await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
          await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Areas/ }).tap();
          await panel.waitFor();
        };
        await open();
        const listed = (label: string, button: string | RegExp) => panel.locator("li").filter({ hasText: label }).getByRole("button", { name: button });
        // Frost is picked on the map with the Area tool, whose options then stand over it.
        await listed("Frost", "Edit").waitFor();
        // The two areas have just joined the list.
        await pressSettled();
        await listed("Frost", "Edit").click();
        await dm.getByRole("toolbar", { name: "Area options" }).waitFor();
        await open();
        await pressSettled();
        await listed("Cinders", /^Save and damage/).click();
        const dc = panel.getByLabel("DC", { exact: true });
        await dc.fill("17");
        await dc.press("Enter");
        const fromTheMap = async () => {
          if (!wide && (await panel.isVisible())) {
            await panel.getByRole("button", { name: "Close Areas" }).click();
            await panel.waitFor({ state: "hidden" });
          }
          await pressSettled();
          const bar = dm.getByRole("toolbar", { name: "Area options" });
          const inRow = bar.locator("[data-options-row]").getByRole("button", { name: "Save and damage", exact: true });
          await bar.waitFor();
          if (await inRow.isVisible()) await inRow.click();
          else {
            await bar.getByRole("button", { name: "More options", exact: true }).click();
            await dm.getByRole("dialog", { name: "More Area options" }).getByRole("button", { name: "Save and damage", exact: true }).click();
          }
          await panel.waitFor();
        };
        const question = panel.getByRole("group", { name: "Discard Cinders's save?" });
        await fromTheMap();
        await question.waitFor();
        await waitFor("the question whole in view", async () => ((await wholeInReach(question)) ? true : null));
        assert.equal(await question.evaluate((el) => el.ownerDocument.activeElement === el), true, "focus on the question, and on neither answer");
        assert.deepEqual(alignmentLines(await measureAlignment(question), `the question over an open save ${wide ? "at 1440 x 900" : "on a phone"} at 130%`), []);
        await shots.take(dm, `ags-1-asks-${wide ? "wide" : "phone"}`);
        await pressSettled();
        await question.getByRole("button", { name: "Keep it", exact: true }).click();
        await question.waitFor({ state: "detached" });
        assert.equal(await dc.inputValue(), "17", "the open save as it was");
        await fromTheMap();
        await question.waitFor();
        await pressSettled();
        await question.getByRole("button", { name: "Discard", exact: true }).click();
        await panel.getByText(/^From Frost/).waitFor();
        assert.equal(await dc.inputValue(), "");
        await panel.getByRole("button", { name: "Discard", exact: true }).click();
        await listed("Frost", /^Save and damage/).waitFor();
      } finally {
        if (wide) await dm.setViewportSize(PHONE);
        for (const { id } of areas) await ops.send({ t: "template.delete", templateId: id });
      }
    });
  }

  test("ags-2. by keyboard alone on the DM's computer: Roll hands focus to the creatures, a typed total keeps it, Apply hands it to Done, and a creature deleted since keeps what it took on its row (LP117-8, SVT-5)", async () => {
    const victims = [uuidv7(), uuidv7()];
    for (const [i, id] of victims.entries()) await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "npc", name: `Villager ${i + 1}`, x: 20 + 2 * i, y: 8, disposition: "neutral", actor: { inline: actor(HP) } } });
    const areas = [{ id: uuidv7(), label: "Embers", x: 21.5, y: 8.5 }, { id: uuidv7(), label: "Cinders", x: 8.5, y: 3.5 }];
    for (const { id, label, x, y } of areas) await ops.send({ t: "template.create", template: { id, sceneId: run.sceneId, shape: "sphere", size: 15, origin: { x, y, z: 0 }, yaw: 0, includeOrigin: true, color: "#e5484d", label, ownerId: dmSocket.you!.memberId, visibility: "all" } });
    const deskContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await dmContext.storageState() });
    const deskConsole = new ConsoleWatch("desk");
    try {
      const desk = await deskContext.newPage();
      deskConsole.attach(desk);
      await desk.goto(dm.url());
      await desk.getByRole("status", { name: "Connected" }).first().waitFor();
      await openSideTab(desk, "Areas");
      const panel = desk.getByRole("tabpanel", { name: /^Areas/ });
      const focused = (what: Locator) => what.evaluate((el) => el.ownerDocument.activeElement === el);
      const creatures = panel.getByRole("group", { name: "Creatures" });
      // The goblins roll on the server, by a pick from the button's menu, which goes with the button.
      await panel.locator("li").filter({ hasText: "Cinders" }).getByRole("button", { name: /^Save and damage/ }).click();
      await panel.getByRole("button", { name: "Roll 3 saves", exact: true }).focus();
      await desk.keyboard.press("Shift+F10");
      await desk.getByRole("menu", { name: /^Roll options for Roll 3 saves/ }).waitFor();
      await pressSettled();
      await desk.keyboard.press("Enter");
      await waitFor("focus on the goblins", async () => ((await focused(creatures)) ? true : null));
      await creatures.getByText(/\d+ (pass|fail)/).first().waitFor();
      await panel.getByRole("button", { name: "Discard…", exact: true }).click();
      await pressSettled();
      await panel.getByRole("group", { name: "Discard Cinders's save?" }).getByRole("button", { name: "Discard", exact: true }).click();
      await panel.locator("li").filter({ hasText: "Embers" }).getByRole("button", { name: /^Save and damage/ }).click();
      await panel.getByText("2 creatures", { exact: true }).waitFor();
      const dc = panel.getByLabel("DC", { exact: true });
      await dc.fill("12");
      await dc.press("Enter");
      assert.equal(await focused(dc), true, "the DC keeps the focus");
      await panel.getByLabel("Damage", { exact: true }).fill("9 cold");
      const freeze = panel.locator("[data-foot]").getByRole("button").last();
      await freeze.focus();
      await pressSettled();
      await desk.keyboard.press("Enter");
      await waitFor("focus on the creatures", async () => ((await focused(creatures)) ? true : null));
      for (const [name, total] of [["Villager 1", "4"], ["Villager 2", "19"]] as const) {
        const field = panel.getByLabel(`${name}'s total`, { exact: true });
        await field.focus();
        await desk.keyboard.type(total);
        await desk.keyboard.press("Enter");
        assert.equal(await focused(field), true, `${name}'s total keeps the focus`);
      }
      await shots.take(desk, "ags-2-typed");
      await panel.getByRole("button", { name: /^Apply: 2 take damage/ }).focus();
      await pressSettled();
      await desk.keyboard.press("Enter");
      const done = panel.getByRole("button", { name: "Done", exact: true });
      await done.waitFor();
      await waitFor("focus on Done", async () => ((await focused(done)) ? true : null));
      const said = async () => (await creatures.innerText()).replace(/\s+/g, " ");
      const before = await said();
      assert.match(before, /9/);
      await ops.send({ t: "token.delete", tokenId: victims[0]! });
      await waitFor("the token gone", () => (dmSocket.state?.tokens[victims[0]!] ? null : true));
      await desk.waitForTimeout(300);
      assert.equal(await said(), before, "the rows say what the save did");
      await shots.take(desk, "ags-2-deleted-since");
      await done.focus();
      await pressSettled();
      await desk.keyboard.press("Enter");
      await panel.locator("li").filter({ hasText: "Embers" }).waitFor();
      assert.deepEqual(deskConsole.errors, []);
    } finally {
      await deskContext.close();
      for (const { id } of areas) await ops.send({ t: "template.delete", templateId: id });
      await ops.send({ t: "token.delete", tokenId: victims[1]! });
    }
  });

  test("orl-1. the save's damage is on a goblin already, from another device: on a phone and at 320 px, at 100% and 130%, Apply says so in view over itself, in line, and Apply again lands the whole outcome once (docs/design/design-v1-one-roll-once.md 1.6)", async () => {
    const area = uuidv7();
    await ops.send({ t: "template.create", template: { id: area, sceneId: run.sceneId, shape: "sphere", size: 15, origin: { x: 8.5, y: 3.5, z: 0 }, yaw: 0, includeOrigin: true, color: "#e5484d", label: "Scorch", ownerId: dmSocket.you!.memberId, visibility: "all" } });
    const [first, ...others] = run.goblins;
    const words = `Already applied to ${first!.name}. Press Apply again to send it anyway, or Skip ${first!.name}.`;
    const watch = new ConsoleWatch("dm-phone-2");
    try {
      for (const [width, height, scale] of [[390, 844, 1], [390, 844, 1.3], [320, 568, 1], [320, 568, 1.3]] as const) {
        const at = `${width} x ${height} at ${scale * 100}%`;
        for (const goblin of run.goblins) await ops.send({ t: "actor.hp", target: { tokenId: goblin.id }, change: { kind: "set", cur: HP } });
        const context = await browser.newContext({ viewport: { width, height }, storageState: await dmContext.storageState(), isMobile: true, hasTouch: true });
        try {
          const phone = await context.newPage();
          watch.attach(phone);
          await phone.addInitScript((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
          await phone.goto(`${server.origin}/r/${run.roomId}`);
          await phone.getByRole("status", { name: "Connected" }).first().waitFor();
          await phone.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
          await phone.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Areas/ }).tap();
          const sheet = phone.locator('dialog[data-rvtt-sheet][aria-label="Areas"]');
          await sheet.waitFor();
          await sheet.locator("li").filter({ hasText: "Scorch" }).getByRole("button", { name: /^Save and damage/ }).tap();
          await sheet.getByRole("radio", { name: "No save" }).tap();
          const before = diceLines(dmSocket.state?.log).length;
          const damage = sheet.getByLabel("Damage", { exact: true });
          // Two of the goblins resist fire since undo-scope-zero.
          await damage.fill("2d6 force");
          await damage.press("Enter");
          await waitFor("the damage line", () => (diceLines(dmSocket.state?.log).length > before ? true : null));
          const line = dmSocket.state!.log.findLast((l) => l.data?.type === "dice")!;
          const total = line.data?.type === "dice" ? line.data.rolls.reduce((n, roll) => n + roll.total, 0) : 0;
          await ops.send({ t: "actor.hp", target: { tokenId: first!.id }, change: { kind: "damage", amount: 1 }, roll: line.id, landed: [] });
          await waitFor("the other device's hit", () => (goblinHp(first!.id) === HP - 1 ? true : null));
          await damage.blur();
          const apply = sheet.getByRole("button", { name: /^Apply: / });
          await apply.scrollIntoViewIfNeeded();
          await pressSettled();
          await apply.tap();
          const why = sheet.getByRole("alert").filter({ hasText: words });
          await why.waitFor();
          const [said, button] = [await why.boundingBox(), await apply.boundingBox()];
          assert.ok(said && button && said.y >= 0 && said.y + said.height <= button.y && button.y + button.height <= height, `${at}: the words at ${said?.y} and Apply at ${button?.y} are not in view together`);
          assert.equal(goblinHp(others[0]!.id), HP, `${at}: an Apply that asked sent something`);
          await shots.take(phone, `orl-1-foot-${width}-${scale * 100}`);
          assert.deepEqual(alignmentLines(await measureAlignment(sheet), `the save's question ${at}`), []);
          await pressSettled();
          await apply.tap();
          await sheet.getByText("Applied to 3. Undo takes it all back.").waitFor();
          assert.deepEqual(run.goblins.map((g) => goblinHp(g.id)), [HP - 1 - total, HP - total, HP - total], at);
        } finally {
          await context.close();
        }
      }
      assert.deepEqual(watch.errors, []);
    } finally {
      await ops.send({ t: "template.delete", templateId: area });
      for (const goblin of run.goblins) await ops.send({ t: "actor.hp", target: { tokenId: goblin.id }, change: { kind: "set", cur: HP } });
    }
  });

  test("8. nothing went wrong in the browsers", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });
});
