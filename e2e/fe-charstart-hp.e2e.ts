import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { assertCanvasAt, barControl, ConsoleWatch, OpSocket, openSideTab, pagePoint, Shots, sideTabName, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { foldLine, openGroup, openHpFields } from "./helpers/groups.ts";
import { undoSetup } from "./helpers/undoScope.ts";

/**
 * What raising Max HP does to HP (client/features/tokens/MaxHpChoice.tsx),
 * number and text fields that follow a change from elsewhere until someone
 * types, and renaming a creature from its name, on the real server serving
 * the production build. Dana the DM is at a desk, Pat is on a phone.
 * - ch-1: 10 of 10 raised to 24: Enter goes to the words, Fill gives 24 of 24, and the next digit replaces the number.
 * - ch-2: 7 of 10: Keep, Cancel, Escape in the row, and Escape in the field.
 * - ch-3: a creature with no HP yet: Fill and Cancel, and focus in the field drawn next. A lower maximum, Temporary HP and Apply by keys leave focus in their field.
 * - ch-4: another number typed while the row shows, and Cancel from a field entered again.
 * - ch-5: changes from elsewhere: down with focus on Fill and with focus on the map's controls, and 12 then 30.
 * - ch-6: a commit by a tap elsewhere: said once in the room's voice, with the row's look at 390 and 320 px.
 * - ch-7: a DM resting in a note follows an edit of it made elsewhere and sends nothing back.
 * - ch-8: an unmet goblin's label and its stored name, Escape, a new name, and the tooltip that goes with the name.
 * - ch-9: a character renamed from its token takes the tokens named like it, and one Undo setup gives them back.
 * - ch-10: Pat renames a PC token lent to them, and it alone, and a lent creature's Max HP asks as well.
 * - ch-11: a click on the map that opens the row and closes the panel in one press, and one after Enter, save the maximum and leave HP. Escape beside the panel, from a button and from nowhere, is Cancel and closes nothing.
 * - ch-12: a creature with no HP given 12 by someone else while Dana types 30, then Escape in the field and beside it.
 * - ch-13: a tap just under the field, where Fill is drawn by the time it ends, answers nothing. In a sheet over the whole screen, Escape is Cancel with the sheet left open, and in the field it closes the sheet and drops the number.
 * - ch-14: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus ninety-one, one file after
 * another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 91;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-charstart-hp-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const NARROW_PHONE = { width: 320, height: 568 };
const BOUNDS = { w: 12, h: 10 };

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
  roomName: `E2E fe hp ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  patId: "",
  morgan: uuidv7(),
  nim: uuidv7(),
  morganToken: { id: uuidv7(), x: 3, y: 3 },
  oldSailor: { id: uuidv7(), x: 5, y: 3 },
  nimToken: { id: uuidv7(), x: 7, y: 3 },
  goblin: { id: uuidv7(), x: 3, y: 6 },
  goblin2: { id: uuidv7(), x: 5, y: 6 },
  wolf: { id: uuidv7(), x: 7, y: 6 },
  ooze: { id: uuidv7(), x: 3, y: 8 },
};

type Hp = { cur: number; max: number; temp: number };
const actor = (cur: number, max: number) => ({ hp: { cur, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" });

/** The parts of a text box the page reads, typed here since the e2e files are built without the DOM's types. */
type TextBox = { value: string; selectionStart: number | null; selectionEnd: number | null };

/** A box's text with its selection in brackets, so "[10]" is all selected. */
const marked = (box: Locator): Promise<string> =>
  box.evaluate((el) => {
    const { value, selectionStart, selectionEnd } = el as unknown as TextBox;
    const from = selectionStart ?? 0;
    const to = selectionEnd ?? from;
    return `${value.slice(0, from)}[${value.slice(from, to)}]${value.slice(to)}`;
  });

const hasFocus = (l: Locator): Promise<boolean> => l.evaluate((el) => (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement === el);
const focused = (l: Locator, what: string): Promise<unknown> => waitFor(`focus on ${what}`, async () => ((await l.count()) === 1 && (await hasFocus(l)) ? true : null), 5_000);

const maxOf = (panel: Locator): Locator => panel.getByRole("textbox", { name: "Max HP", exact: true });
const rowOf = (panel: Locator, to: number): Locator => panel.getByRole("group", { name: `Max HP ${to}`, exact: true });
const gone = (l: Locator, what: string): Promise<unknown> => waitFor(`${what} gone`, async () => ((await l.count()) === 0 ? true : null), 5_000);

/** A token's own HP on a page, for one that is no character's. */
const tokenHp = (at: SocketWatch, id: string): Hp | undefined => (at.state?.tokens[id]?.actor as { inline?: { hp: Hp } } | undefined)?.inline?.hp;
const tokenAt = (id: string, cur: number, max: number, what: string): Promise<unknown> =>
  waitFor(`${what} at ${cur} of ${max}`, () => {
    const hp = tokenHp(dmSocket, id);
    return hp?.cur === cur && hp.max === max ? true : null;
  });

const morganHp = (at: SocketWatch): Hp | undefined => at.state?.characters[run.morgan]?.actor.hp as Hp | undefined;

/** Morgan's HP set from elsewhere, seen on Dana's page. */
async function morganAt(cur: number, max: number): Promise<void> {
  await ops.send({ t: "actor.life", target: { characterId: run.morgan }, life: "alive" } as never);
  await ops.send({ t: "actor.hp", target: { characterId: run.morgan }, change: { kind: "set", cur, max } } as never);
  await waitFor(`Morgan at ${cur} of ${max}`, () => {
    const hp = morganHp(dmSocket);
    return hp?.cur === cur && hp.max === max && dmSocket.state?.characters[run.morgan]?.actor.life === "alive" ? true : null;
  });
}

/** Morgan's HP as it reaches Pat, so it is the server's. */
const patSees = (cur: number, max: number): Promise<unknown> =>
  waitFor(`${cur} of ${max} on Pat's phone`, () => {
    const hp = morganHp(patSocket);
    return hp?.cur === cur && hp.max === max ? true : null;
  });

async function characterPage(panel: Locator, id: string, name: string): Promise<Locator> {
  const heading = panel.locator("[data-creature-heading]").filter({ hasText: name });
  const opener = panel.locator(`[data-opener="character:${id}"]`);
  await heading.or(opener).first().waitFor();
  if ((await heading.count()) === 0) await opener.click();
  await heading.waitFor();
  await openHpFields(panel);
  return panel;
}

/** Morgan's page in Dana's side panel, with its Max HP field holding `max`. */
async function danasMorgan(cur: number, max: number): Promise<{ panel: Locator; field: Locator }> {
  await morganAt(cur, max);
  await openSideTab(dm, "Characters");
  const panel = await characterPage(dm.getByRole("tabpanel", { name: sideTabName("Characters") }), run.morgan, "Morgan");
  const field = maxOf(panel);
  await waitFor(`Max HP at ${max}`, async () => ((await field.inputValue()) === String(max) ? true : null));
  return { panel, field };
}

/** A token's panel from a tap on it and Details, its Max HP field open. */
async function tokenPanel(page: Page, at: { x: number; y: number }, name: string): Promise<Locator> {
  await page.keyboard.press("Escape");
  await tapCell(page, BOUNDS, at);
  // An unmet goblin's bar carries its number.
  const bar = page.getByRole("dialog", { name: new RegExp(`^${name}\\b.* actions$`) });
  await bar.waitFor();
  await (await barControl(bar, "Details")).click();
  const panel = page.getByRole("tabpanel", { name: "Token", exact: true }).or(page.getByRole("region", { name: "Token", exact: true }));
  await panel.locator("[data-creature-heading]").filter({ hasText: name }).waitFor();
  await openHpFields(panel);
  return panel;
}

/** A click on the map where no token stands and nothing lies over it. */
async function clickMap(page: Page): Promise<void> {
  for (const [x, y] of [[8, 8], [8, 5], [6, 8], [1, 8], [1, 5], [6, 1]] as const) {
    const at = await pagePoint(page, BOUNDS, { x: x + 0.5, y: y + 0.5 });
    const clear = await assertCanvasAt(page, at).then(() => true, () => false);
    if (clear) return page.mouse.click(at.x, at.y);
  }
  assert.fail("no clear place on the map");
}

/** Leaves focus on the page itself, as a tap on nothing does. */
const dropFocus = (page: Page): Promise<void> => page.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur(): void } | null } }).document.activeElement?.blur());

/** How many changes of HP this page has sent, which an Escape must leave alone. */
const hpSent = (from: SocketWatch): number => from.sent.filter((m) => m.includes("actor.hp")).length;

const nameButton = (panel: Locator): Locator => panel.locator("[data-creature-heading]").getByRole("button");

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
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: BOUNDS, fogEnabled: false } });
  await ops.send({ t: "character.create", character: { id: run.morgan, name: "Morgan", size: "medium", ownerIds: [run.patId], actor: actor(10, 10) } } as never);
  // Nim is nobody's, and Pat only borrows the token.
  await ops.send({ t: "character.create", character: { id: run.nim, name: "Nim", size: "medium", ownerIds: [], actor: actor(8, 8) } } as never);
  const place = (at: { id: string; x: number; y: number }, more: Record<string, unknown>) =>
    ops.send({ t: "token.create", token: { ...at, sceneId: run.sceneId, size: "medium", visibility: "all", ...more } } as never);
  await place(run.morganToken, { kind: "pc", name: "Morgan", disposition: "ally", actor: { ref: run.morgan } });
  await place(run.oldSailor, { kind: "pc", name: "Old Sailor", disposition: "ally", actor: { ref: run.morgan } });
  await place(run.nimToken, { kind: "pc", name: "Nim", disposition: "ally", ownerIds: [run.patId], actor: { ref: run.nim } });
  // Hidden, so the party has met neither and Dana reads their numbers in brackets.
  await place(run.goblin, { kind: "monster", name: "Goblin", visibility: "dm", disposition: "hostile", actor: { inline: actor(0, 0) } });
  await place(run.goblin2, { kind: "monster", name: "Goblin", visibility: "dm", disposition: "hostile", actor: { inline: actor(7, 7) } });
  await place(run.ooze, { kind: "npc", name: "Ooze", visibility: "dm", disposition: "hostile", actor: { inline: actor(0, 0) } });
  await place(run.wolf, { kind: "npc", name: "Wolf", disposition: "ally", ownerIds: [run.patId], actor: { inline: actor(11, 11) } });

  await pat.goto(`${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("the wolf on Pat's phone", () => (patSocket.state?.tokens[run.wolf.id] ? true : null));
  await pat.locator(".konvajs-content").first().waitFor();
}

describe("fe-charstart-hp: a raised Max HP asks, fields follow, and a name is renamed in place", { concurrency: false }, () => {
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

  test("ch-1. 10 of 10 raised to 24: Enter goes to the words and presses nothing, Fill gives 24 of 24, and the next digit replaces the number", async () => {
    await join();
    const { panel, field } = await danasMorgan(10, 10);
    await field.click();
    await dm.keyboard.type("24");
    await dm.keyboard.press("Enter");
    const row = rowOf(panel, 24);
    await row.waitFor();
    const words = row.getByText("Max HP goes from 10 to 24. HP was full.", { exact: true });
    await focused(words, "the row's words");
    assert.deepEqual(await row.getByRole("button").allInnerTexts(), ["Cancel", "Fill: 24 / 24", "Keep: 10 / 24"]);
    assert.deepEqual(morganHp(dmSocket), { cur: 10, max: 10, temp: 0 }, "nothing is sent before an answer");
    await shots.take(dm, "ch-1-row");

    // Past Cancel, which stands before the answers.
    await dm.keyboard.press("Tab");
    await dm.keyboard.press("Tab");
    await focused(row.getByRole("button", { name: "Fill HP: 24 of 24", exact: true }), "Fill");
    await dm.keyboard.press("Enter");
    await gone(row, "the row");
    await patSees(24, 24);
    await focused(field, "Max HP");
    assert.equal(await marked(field), "[24]");
    await dm.keyboard.type("3");
    assert.equal(await field.inputValue(), "3", "a digit after Fill");
    await dm.keyboard.press("Escape");
    await waitFor("Max HP back at 24", async () => ((await field.inputValue()) === "24" ? true : null));
    await patSees(24, 24);
  });

  test("ch-2. 7 of 10: Keep leaves HP alone, Cancel and both Escapes send nothing, and the panel stays", async () => {
    const { panel, field } = await danasMorgan(7, 10);
    const row = rowOf(panel, 24);
    const ask = async () => {
      await field.click();
      await field.fill("24");
      await dm.keyboard.press("Tab");
      await focused(row.getByText("Max HP goes from 10 to 24. HP is 7.", { exact: true }), "the row's words after Tab");
    };
    await ask();
    await row.getByRole("button", { name: "Cancel", exact: true }).click();
    await gone(row, "the row after Cancel");
    await focused(field, "Max HP after Cancel");
    assert.equal(await marked(field), "[10]");

    await ask();
    await dm.keyboard.press("Tab");
    await dm.keyboard.press("Escape");
    await gone(row, "the row after Escape");
    await focused(field, "Max HP after Escape");
    assert.equal(await marked(field), "[10]");
    assert.equal(await panel.locator("[data-creature-heading]").filter({ hasText: "Morgan" }).count(), 1, "Escape closed Morgan's page as well");

    await ask();
    await field.click();
    await dm.keyboard.press("Escape");
    await gone(row, "the row after Escape in the field");
    assert.equal(await field.inputValue(), "10");
    assert.deepEqual(morganHp(dmSocket), { cur: 7, max: 10, temp: 0 });

    await ask();
    await row.getByRole("button", { name: "Keep HP: 7 of 24", exact: true }).click();
    await patSees(7, 24);
    await focused(field, "Max HP after Keep");
  });

  test("ch-3. a creature with no HP yet: Fill and Cancel only, and focus goes to the field the section draws next, and stays in the fields after a lower number and Apply", async () => {
    const panel = await tokenPanel(dm, run.goblin, "Goblin");
    await panel.getByText("No HP yet.", { exact: true }).waitFor();
    await maxOf(panel).click();
    await dm.keyboard.type("24");
    await dm.keyboard.press("Enter");
    const row = rowOf(panel, 24);
    await row.waitFor();
    assert.deepEqual(await row.getByRole("button").allInnerTexts(), ["Cancel", "Fill: 24 / 24"]);
    await shots.take(dm, "ch-3-no-hp-yet");
    await row.getByRole("button", { name: "Fill HP: 24 of 24", exact: true }).click();
    await gone(panel.getByText("No HP yet.", { exact: true }), "No HP yet.");
    await focused(maxOf(panel), "the pair's Max HP");
    await dm.keyboard.type("3");
    assert.equal(await maxOf(panel).inputValue(), "3");
    await dm.keyboard.press("Escape");
    await tokenAt(run.goblin.id, 24, 24, "the goblin");

    // A lower one asks nothing, and Enter leaves focus where it is, as it does beside it and as Apply by keys gives it back to its field.
    await maxOf(panel).click();
    await dm.keyboard.type("20");
    await dm.keyboard.press("Enter");
    await tokenAt(run.goblin.id, 20, 20, "the goblin, lowered");
    await focused(maxOf(panel), "Max HP after a lower number");
    assert.equal(await marked(maxOf(panel)), "[20]");
    const temporary = panel.getByRole("textbox", { name: "Temporary HP", exact: true });
    await dm.keyboard.press("Tab");
    await focused(temporary, "Temporary HP after Tab");
    await dm.keyboard.type("5");
    await dm.keyboard.press("Enter");
    await waitFor("5 Temporary HP", async () => ((await marked(temporary)) === "[5]" ? true : null));
    await focused(temporary, "Temporary HP");
    await dm.keyboard.type("0");
    await dm.keyboard.press("Enter");
    const change = panel.getByRole("textbox", { name: "HP change", exact: true });
    await change.click();
    await dm.keyboard.type("3");
    await dm.keyboard.press("Tab");
    await focused(panel.getByRole("button", { name: "Damage", exact: true }), "Damage after Tab");
    await dm.keyboard.press("Enter");
    await tokenAt(run.goblin.id, 17, 20, "the goblin, hit");
    await focused(change, "HP change after Damage by keys");
    await dm.keyboard.press("Enter");
    await dm.keyboard.press("Escape");
    await tokenAt(run.goblin.id, 17, 20, "the goblin after an empty Enter");
  });

  test("ch-4. a number typed while the row shows is the one that counts, and Cancel works from a field entered again", async () => {
    const { panel, field } = await danasMorgan(10, 10);
    const ask = async (to: number) => {
      await field.click();
      await field.fill(String(to));
      await dm.keyboard.press("Enter");
      await rowOf(panel, to).waitFor();
    };
    await ask(24);
    await field.click();
    await field.selectText();
    await dm.keyboard.type("30");
    await gone(rowOf(panel, 24), "the row for 24");
    await dm.keyboard.press("Enter");
    await rowOf(panel, 30).waitFor();
    await field.click();
    await dm.keyboard.press("Shift+Tab");
    await rowOf(panel, 30).getByRole("button", { name: "Cancel", exact: true }).click();
    await gone(rowOf(panel, 30), "the row for 30");
    assert.equal(await field.inputValue(), "10");
    assert.deepEqual(morganHp(dmSocket), { cur: 10, max: 10, temp: 0 });

    await ask(24);
    await field.click();
    await field.selectText();
    await dm.keyboard.type("5");
    await dm.keyboard.press("Enter");
    await gone(rowOf(panel, 24), "the row after 5");
    await patSees(5, 5);
  });

  test("ch-5. changes from elsewhere close the row: Morgan down saves the maximum alone, with focus in the row and outside it, and a new maximum stays", async () => {
    const { panel, field } = await danasMorgan(10, 10);
    const row = rowOf(panel, 24);
    const ask = async () => {
      await field.click();
      await field.fill("24");
      await dm.keyboard.press("Enter");
      await row.waitFor();
    };
    const down = () => ops.send({ t: "actor.hp", target: { characterId: run.morgan }, change: { kind: "set", cur: 0 } } as never);
    await ask();
    await dm.keyboard.press("Tab");
    await down();
    await gone(row, "the row as Morgan went down");
    await focused(field, "Max HP after focus was on Fill");
    await patSees(0, 24);
    assert.equal(await marked(field), "[24]");

    await morganAt(10, 10);
    await ask();
    const fit = dm.getByRole("button", { name: "Fit the map to the screen", exact: true });
    await fit.focus();
    await down();
    await gone(row, "the row with focus elsewhere");
    assert.equal(await hasFocus(fit), true, "focus left the control it was on");
    await patSees(0, 24);

    await morganAt(10, 10);
    await ask();
    const max = (to: number) => ops.send({ t: "actor.hp", target: { characterId: run.morgan }, change: { kind: "set", max: to } } as never);
    await max(12);
    await gone(row, "the row under a new maximum");
    await focused(field, "Max HP");
    await waitFor("12 selected", async () => ((await marked(field)) === "[12]" ? true : null));
    await max(30);
    await waitFor("30 selected", async () => ((await marked(field)) === "[30]" ? true : null));
    await dm.keyboard.press("Tab");
    await max(31);
    await patSees(10, 31);
  });

  test("ch-6. left by a tap elsewhere the words are said once in the room's voice, focus stays out of the row, and it keeps its shape at 390 and 320 px", async () => {
    await morganAt(7, 10);
    await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
    await pat.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Characters/ }).tap();
    const sheet = pat.locator('dialog[data-rvtt-sheet][aria-label="Characters"]');
    const page = await characterPage(sheet, run.morgan, "Morgan");
    const voice = pat.locator("[data-rvtt-voice]").first();
    // Each thing said comes in a new span, so one marked now tells the next words from these.
    await voice.locator("span").evaluate((el) => (el as unknown as { setAttribute(n: string, v: string): void }).setAttribute("data-old", ""));
    await maxOf(page).tap();
    await pat.keyboard.type("24");
    await page.getByRole("heading", { name: "Hit Points", exact: true }).tap();
    const row = rowOf(page, 24);
    await row.waitFor();
    const words = "Max HP goes from 10 to 24. HP is 7.";
    await waitFor("the words said", async () => ((await voice.locator("span:not([data-old])").count()) === 1 && (await voice.textContent()) === words ? true : null));
    assert.equal(await row.evaluate((el) => (el as unknown as { contains(n: unknown): boolean }).contains((globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement)), false, "a tap elsewhere took focus into the row");

    const tops = async () => new Set((await Promise.all((await row.getByRole("button").all()).map((b) => b.boundingBox()))).map((b) => Math.round(b!.y))).size;
    await row.scrollIntoViewIfNeeded();
    assert.equal(await tops(), 1, "the three buttons share a line at 390 px");
    await shots.take(pat, "ch-6-row-390");
    await pat.setViewportSize(NARROW_PHONE);
    await row.waitFor();
    const box = await row.boundingBox();
    for (const b of await row.getByRole("button").all()) {
      const at = await b.boundingBox();
      assert.ok(at && box && at.x >= box.x && at.x + at.width <= box.x + box.width + 0.5, "a button runs out of the row at 320 px");
    }
    await row.scrollIntoViewIfNeeded();
    await shots.take(pat, "ch-6-row-320");
    await pat.setViewportSize(PHONE);
    // Keep stands where the heading was tapped. A tap there within half a second is the second of a double tap, which the row refuses (MaxHpChoice.tsx).
    await pat.waitForTimeout(600);
    await row.getByRole("button", { name: "Keep HP: 7 of 24", exact: true }).tap();
    await waitFor("Morgan at 7 of 24 on Dana's page", () => (morganHp(dmSocket)?.max === 24 && morganHp(dmSocket)?.cur === 7 ? true : null));
    await sheet.getByRole("button", { name: "Close Characters" }).first().tap();
    await sheet.waitFor({ state: "hidden" });
  });

  test("ch-7. a DM resting in a note reads what another DM writes there, and leaving it sends nothing back", async () => {
    const { panel } = await danasMorgan(10, 10);
    await openGroup(panel, "Notes");
    const note = panel.getByLabel("Note for DMs only", { exact: true });
    const write = (dmNotes: string) => ops.send({ t: "character.update", characterId: run.morgan, patch: { actor: { dmNotes } } } as never);
    await write("Owes the ferryman");
    await waitFor("the note", async () => ((await note.inputValue()) === "Owes the ferryman" ? true : null));
    await note.focus();
    await write("Paid the ferryman");
    await waitFor("the newer note under focus", async () => ((await note.inputValue()) === "Paid the ferryman" ? true : null));
    await note.blur();
    await ops.send({ t: "actor.hp", target: { characterId: run.morgan }, change: { kind: "set", cur: 9 } } as never);
    await patSees(9, 10);
    assert.equal((dmSocket.state?.characters[run.morgan]?.actor as { dmNotes?: string }).dmNotes, "Paid the ferryman", "leaving the note put the old one back");
  });

  test("ch-8. an unmet goblin reads with its number and is renamed by its stored name, and Escape goes back to the name with nothing sent", async () => {
    const panel = await tokenPanel(dm, run.goblin2, "Goblin");
    const button = nameButton(panel);
    const shown = (await panel.locator("[data-creature-heading]").innerText()).trim();
    assert.match(shown, /^Goblin \(\d+\)$/);
    assert.match((await button.getAttribute("aria-label")) ?? "", /, rename$/);
    await shots.take(dm, "ch-8-name");
    await button.click();
    const field = panel.getByRole("textbox", { name: "Token name", exact: true });
    await focused(field, "Token name");
    assert.equal(await marked(field), "[Goblin]");
    await shots.take(dm, "ch-8-renaming");
    await dm.keyboard.type("Snag");
    await dm.keyboard.press("Escape");
    await focused(button, "the name after Escape");
    assert.equal(await panel.isVisible(), true, "Escape closed the panel as well");
    // Its tooltip shows once a key moves focus to it, not where Escape hands the focus back (client/lib/inputModality.ts movedByKeys).
    await dm.keyboard.press("Tab");
    await dm.keyboard.press("Shift+Tab");
    await focused(button, "the name by Shift+Tab");
    const tip = dm.locator('[role="tooltip"]:popover-open', { hasText: /^Rename$/ });
    await tip.waitFor();

    await dm.keyboard.press("Enter");
    await focused(field, "Token name from the keyboard");
    await gone(tip, "the name's tooltip");
    assert.equal(await marked(field), "[Goblin]");
    await dm.keyboard.type("Snag");
    await dm.keyboard.press("Enter");
    await focused(button, "the name after Enter");
    await waitFor("Snag at the server", () => (dmSocket.state?.tokens[run.goblin2.id]?.name === "Snag" ? true : null));
    assert.equal(await button.getAttribute("aria-label"), "Snag, rename");
    assert.equal(dmSocket.state?.tokens[run.goblin.id]?.name, "Goblin");
  });

  test("ch-9. a character renamed from its token takes the token named like it and not the disguise, and one Undo setup gives both names back", async () => {
    const panel = await tokenPanel(dm, run.morganToken, "Morgan");
    await nameButton(panel).click();
    await dm.keyboard.type("Mira");
    await dm.keyboard.press("Enter");
    const names = (at: SocketWatch) => [at.state?.characters[run.morgan]?.name, at.state?.tokens[run.morganToken.id]?.name, at.state?.tokens[run.oldSailor.id]?.name].join(", ");
    await waitFor("Mira on Pat's phone", () => (names(patSocket) === "Mira, Mira, Old Sailor" ? true : null));
    // A character's name is Setup, which the top bar's Undo never reaches.
    await undoSetup(dm);
    await waitFor("Morgan again", () => (names(patSocket) === "Morgan, Morgan, Old Sailor" ? true : null));
  });

  test("ch-10. Pat renames a PC token lent to them and it alone, and raising a lent creature's Max HP asks", async () => {
    const nim = await tokenPanel(pat, run.nimToken, "Nim");
    await nameButton(nim).tap();
    const field = nim.getByRole("textbox", { name: "Token name", exact: true });
    await focused(field, "Token name on the phone");
    await pat.keyboard.type("Nimble");
    await shots.take(pat, "ch-10-renaming-390");
    await pat.keyboard.press("Enter");
    await waitFor("Nimble at the server", () => (dmSocket.state?.tokens[run.nimToken.id]?.name === "Nimble" ? true : null));
    assert.equal(dmSocket.state?.characters[run.nim]?.name, "Nim", "the character is not Pat's to rename");
    await pat.getByRole("button", { name: "Close Token" }).first().tap();

    const wolf = await tokenPanel(pat, run.wolf, "Wolf");
    await maxOf(wolf).tap();
    await pat.keyboard.type("24");
    await pat.keyboard.press("Enter");
    const row = rowOf(wolf, 24);
    await row.waitFor();
    await row.getByRole("button", { name: "Fill HP: 24 of 24", exact: true }).tap();
    await tokenAt(run.wolf.id, 24, 24, "the wolf");
  });

  test("ch-11. a click on the map with a raise just typed, or with its row open, saves the maximum and leaves HP as it is, and Escape beside the row is Cancel", async () => {
    await morganAt(7, 10);
    let panel = await tokenPanel(dm, run.morganToken, "Morgan");
    await maxOf(panel).click();
    await dm.keyboard.type("24");
    await clickMap(dm);
    await gone(maxOf(panel), "Morgan's panel");
    await patSees(7, 24);

    panel = await tokenPanel(dm, run.morganToken, "Morgan");
    assert.equal(await maxOf(panel).inputValue(), "24");
    assert.equal(await rowOf(panel, 24).count(), 0, "the question came back");
    const sent = hpSent(dmSocket);
    for (const from of ["a button", "nowhere"] as const) {
      await maxOf(panel).click();
      await dm.keyboard.type("40");
      await dm.keyboard.press("Enter");
      await rowOf(panel, 40).waitFor();
      if (from === "a button") await foldLine(panel, "Uses and rest").focus();
      else await dropFocus(dm);
      await dm.keyboard.press("Escape");
      await gone(rowOf(panel, 40), `the row after Escape from ${from}`);
      assert.equal(await maxOf(panel).inputValue(), "24", `Escape from ${from}`);
      assert.equal(await panel.locator("[data-creature-heading]").filter({ hasText: "Morgan" }).count(), 1, `Escape from ${from} let go of Morgan as well`);
      assert.equal(await hasFocus(maxOf(panel)), false, `Escape from ${from} moved focus into the field`);
    }
    assert.equal(hpSent(dmSocket), sent, "Escape sent a maximum");
    await maxOf(panel).click();
    await dm.keyboard.type("40");
    await dm.keyboard.press("Enter");
    await rowOf(panel, 40).waitFor();
    await clickMap(dm);
    await gone(maxOf(panel), "Morgan's panel with its row");
    await patSees(7, 40);
  });

  test("ch-12. a creature with no HP given 12 by someone else while Dana types 30 keeps the field under them, then asks from 12, and Escape drops a later raise", async () => {
    const panel = await tokenPanel(dm, run.ooze, "Ooze");
    await maxOf(panel).click();
    await dm.keyboard.type("30");
    await ops.send({ t: "actor.hp", target: { tokenId: run.ooze.id }, change: { kind: "set", cur: 12, max: 12 } } as never);
    await panel.getByText("HP is 12 of 12.", { exact: true }).waitFor();
    assert.equal(await hasFocus(maxOf(panel)), true);
    assert.equal(await maxOf(panel).inputValue(), "30");
    await dm.keyboard.press("Enter");
    await focused(rowOf(panel, 30).getByText("Max HP goes from 12 to 30. HP was full.", { exact: true }), "the row's words");
    await shots.take(dm, "ch-12-given-hp");
    await rowOf(panel, 30).getByRole("button", { name: "Keep HP: 12 of 30", exact: true }).click();
    await gone(panel.getByText("HP is 12 of 12.", { exact: true }), "the lone field's line");
    await focused(maxOf(panel), "the pair's Max HP");
    assert.equal(await marked(maxOf(panel)), "[30]");
    await tokenAt(run.ooze.id, 12, 30, "the ooze");

    const sent = hpSent(dmSocket);
    for (const from of ["the field", "nowhere"] as const) {
      // Entering the field selects its number. A click in one that has focus places the caret.
      await dropFocus(dm);
      await maxOf(panel).click();
      await dm.keyboard.type("50");
      await dm.keyboard.press("Enter");
      await rowOf(panel, 50).waitFor();
      if (from === "the field") await maxOf(panel).click();
      else await dropFocus(dm);
      await dm.keyboard.press("Escape");
      await gone(rowOf(panel, 50), `the row after Escape from ${from}`);
      assert.equal(await maxOf(panel).inputValue(), "30", `Escape from ${from}`);
    }
    assert.equal(hpSent(dmSocket), sent, "Escape sent a maximum");
  });

  test("ch-13. on a phone, a tap that lands where the row then draws Fill leaves HP alone, and a tap on the row answers, and in a sheet over the whole screen Escape drops the raise", async () => {
    await ops.send({ t: "actor.hp", target: { tokenId: run.wolf.id }, change: { kind: "set", cur: 11, max: 24 } } as never);
    await tokenAt(run.wolf.id, 11, 24, "the wolf");
    const wolf = pat.getByRole("region", { name: "Token", exact: true });
    const field = maxOf(wolf);
    const row = rowOf(wolf, 40);
    const typeMax = async () => {
      await field.tap();
      await field.selectText();
      await pat.keyboard.type("40");
    };
    await typeMax();
    await pat.keyboard.press("Enter");
    await row.waitFor();
    const fill = (await row.getByRole("button", { name: "Fill HP: 40 of 40", exact: true }).boundingBox())!;
    const from = (await field.boundingBox())!;
    await row.getByRole("button", { name: "Cancel", exact: true }).tap();
    await gone(row, "the row after Cancel");

    await typeMax();
    const now = (await field.boundingBox())!;
    await pat.touchscreen.tap(now.x + (fill.x - from.x) + fill.width / 2, now.y + (fill.y - from.y) + fill.height / 2);
    await row.waitFor();
    // Whatever the tap was to do is done by the time the next change, sent after it, is back.
    await row.getByRole("button", { name: "Keep HP: 11 of 40", exact: true }).tap();
    await tokenAt(run.wolf.id, 11, 40, "the wolf");
    await gone(row, "the row after Keep");

    // Over the whole screen the sheet is modal, and the browser itself closes it on an Escape nobody used.
    const sheet = pat.locator('dialog[data-rvtt-sheet][aria-label="Token"]');
    await sheet.getByRole("button", { name: "Expand sheet" }).focus();
    await pat.keyboard.press("Enter");
    const full = async () => ((await sheet.getAttribute("aria-modal")) === "true" ? true : null);
    await waitFor("the sheet over the whole screen", full);
    const asks = rowOf(wolf, 60);
    const ask = async () => {
      await field.tap();
      await field.selectText();
      await pat.keyboard.type("60");
      await pat.keyboard.press("Enter");
      await asks.waitFor();
    };
    const sent = hpSent(patSocket);
    await ask();
    await dropFocus(pat);
    await pat.keyboard.press("Escape");
    await gone(asks, "the row after Escape from nowhere");
    assert.equal(await field.inputValue(), "40");
    assert.equal(await full(), true, "Escape closed the sheet as well");

    await ask();
    await field.tap();
    await pat.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    // A change sent after it is back once anything the sheet sent as it closed has come too.
    await ops.send({ t: "actor.hp", target: { tokenId: run.wolf.id }, change: { kind: "set", cur: 9 } } as never);
    await tokenAt(run.wolf.id, 9, 40, "the wolf");
    assert.equal(hpSent(patSocket), sent, "Escape sent a maximum");
  });

  test("ch-14. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
