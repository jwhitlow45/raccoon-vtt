import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, OpSocket, openSideTab, reopenRoom, Shots, sideTabName, sleep, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { foldLine, openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { bonusPopover } from "./helpers/typedBonus.ts";

/**
 * From a sheet to its rolls, and rolls of a creature without numbers
 * (docs/design/design-v1-roll-options.md, As built), on the real server
 * serving the production build. Dana the DM is at a desk at 1440 x 900 and
 * Pat on a phone at 390 x 844. Thorn has a stat block, and Morgan, Pat's
 * too, has none.
 * - sd-1: Roll spells and Roll attacks open the Dice panel at that group, unfolded for that showing, for Dana by mouse and by key.
 * - sd-2: the same on Pat's phone, by tap.
 * - sd-3: a roll without a bonus asks for it, rolls by the one typed and then at one tap, and the next roll asks anew.
 * - sd-4: a mode picked before there is a bonus is kept, the menu changes the bonus, and Clear the bonuses forgets them.
 * - sd-5: Attack stands on the card with no group opened, and a player's says the DM decides.
 * - sd-6: a double tap and a held Enter send one roll, and Escape keeps what was typed.
 * - sd-7: Dana's ask of a played creature opens the request instead of a bonus.
 * - sd-8: a bonus is gone after a reload, and never on the device or in the room.
 * - sd-9: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and seven, one
 * file after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 107;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-sheet-dice-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const BOUNDS = { w: 20, h: 12 };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let pat: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const consoles = { dm: new ConsoleWatch("dm"), pat: new ConsoleWatch("pat") };

const run = {
  roomId: "",
  roomName: `E2E sheet dice ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  patId: "",
  sceneId: "",
  thorn: { character: uuidv7(), token: uuidv7(), x: 3, y: 3 },
  morgan: { character: uuidv7(), token: uuidv7(), x: 6, y: 3 },
};

const ACTOR = { hp: { cur: 30, max: 30, temp: 0 }, life: "alive", ac: 14, speeds: { walk: 30 }, initBonus: 1, passivePerception: 12, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };

const THORN_STATS = {
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
  saves: ["wis", "cha"],
  skills: { athletics: "prof" },
  spellAbility: "wis",
  adjust: {},
  defenses: {},
  rolls: [
    { id: "ls", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", mod: true, type: "slashing" }] },
    { id: "jv", name: "Javelin", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d6", mod: true, type: "piercing" }] },
    { id: "sf", name: "Sacred Flame", kind: "spell", ability: "spell", level: 0, save: { ability: "dex", onPass: "none" }, dice: [{ formula: "1d8", type: "radiant" }] },
    { id: "gb", name: "Guiding Bolt", kind: "spell", ability: "spell", level: 1, attack: { prof: true, bonus: 0 }, dice: [{ formula: "4d6", type: "radiant", upcast: "1d6" }] },
  ],
};

async function join(context: BrowserContext, name: string, color: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

type DiceData = { rolls: { formula: string; label?: string; mode?: string; faces: number[] }[] };

/** The dice lines in the room, as the viewer of `socket` holds them. */
function rolled(socket: SocketWatch): DiceData[] {
  return (socket.state?.log ?? []).flatMap((e) => (e.data?.type === "dice" ? [e.data as unknown as DiceData] : []));
}

/** What `act` rolls: the one line it adds, and none after it. */
async function oneRoll(what: string, act: () => Promise<void>): Promise<DiceData["rolls"][number]> {
  const before = rolled(patSocket).length;
  await act();
  await waitFor(what, () => (rolled(patSocket).length > before ? true : null));
  await sleep(400);
  assert.equal(rolled(patSocket).length, before + 1, `${what} rolled more than once`);
  return rolled(patSocket)[before]!.rolls[0]!;
}

const patSheet = (name: string): Locator => pat.locator(`dialog[data-rvtt-sheet][aria-label="${name}"]`);

async function openPatPanel(name: string): Promise<Locator> {
  if (await patSheet(name).isVisible()) return patSheet(name);
  await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
  await pat.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${name}`) }).tap();
  await patSheet(name).waitFor();
  return patSheet(name);
}

async function closePatPanel(name: string): Promise<void> {
  if (!(await patSheet(name).isVisible())) return;
  await patSheet(name).getByRole("button", { name: `Close ${name}` }).first().tap();
  await patSheet(name).waitFor({ state: "hidden" });
}

/** Pat's options in the Dice sheet, for one of the two creatures. */
async function patOptions(name: "Thorn" | "Morgan"): Promise<Locator> {
  const options = (await openPatPanel("Dice")).locator("[data-roll-options]");
  await options.getByRole("tablist", { name: "Roll for" }).getByRole("tab", { name, exact: true }).tap();
  await options.getByRole("region", { name: `Rolls for ${name}` }).waitFor();
  return options;
}

/** What the in-page code reads, typed here since the e2e files are built without the DOM's types. */
type El = { parentElement: El | null; scrollTop: number; scrollHeight: number; clientHeight: number; getBoundingClientRect(): { top: number; bottom: number; height: number } };
type Globals = { document: { activeElement: unknown }; getComputedStyle(el: El): { overflowY: string } };

/** Where a group's line stands in the panel's scroller, once it stands still: how far under the newest-roll line, or under the scroller's top while the room has no roll, whether the scroller is at its end, and whether the line has the focus. */
async function landing(within: Locator, group: string): Promise<{ under: number; atEnd: boolean; focused: boolean; open: boolean }> {
  const line = foldLine(within.locator("[data-roll-options]"), group);
  await line.waitFor();
  let was = "";
  await waitFor(`${group} to stand still`, async () => {
    await sleep(120);
    const now = JSON.stringify(await line.boundingBox());
    const still = now === was;
    was = now;
    return still || null;
  });
  const newest = within.locator("[data-dice-last]");
  const last = (await newest.count()) > 0 ? await newest.boundingBox() : null;
  return line.evaluate((el, lastBottom) => {
    const g = globalThis as unknown as Globals;
    let box = (el as unknown as El).parentElement;
    while (box && g.getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
    return {
      under: Math.round((el as unknown as El).getBoundingClientRect().top - (lastBottom ?? box?.getBoundingClientRect().top ?? 0)),
      atEnd: box !== null && box.scrollTop + box.clientHeight >= box.scrollHeight - 1,
      focused: g.document.activeElement === el,
      open: el.getAttribute("aria-expanded") === "true",
    };
  }, last ? last.y + last.height : null);
}

function assertLanded(at: Awaited<ReturnType<typeof landing>>, what: string): void {
  assert.ok(at.open, `${what} opened folded`);
  assert.ok(at.focused, `${what}'s line has no focus`);
  assert.ok(at.under >= 0 && (at.under <= 24 || at.atEnd), `${what} is not at the top under the newest roll: ${JSON.stringify(at)}`);
}

describe("raccoon-vtt: a sheet's rolls and rolls without numbers", { timeout: 300_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    consoles.dm.attach(dm);
    consoles.pat.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("sd-0. the room: Thorn with a stat block and Morgan without, both Pat's", async () => {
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
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    run.patId = await join(patContext, "Pat", "#30a46c");
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { bounds: BOUNDS, fogEnabled: false } });
    for (const [name, at, stats] of [["Thorn", run.thorn, THORN_STATS], ["Morgan", run.morgan, undefined]] as const) {
      await ops.send({ t: "character.create", character: { id: at.character, name, size: "medium", ownerIds: [run.patId], actor: ACTOR, level: 5, ...(stats ? { stats } : {}) } } as never);
      await ops.send({ t: "token.create", token: { id: at.token, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "pc", name, x: at.x, y: at.y, disposition: "ally", actor: { ref: at.character } } } as never);
    }
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("Pat's two creatures", () => (patSocket.state?.tokens[run.thorn.token] && patSocket.state.tokens[run.morgan.token] ? true : null));
    await pat.locator(".konvajs-content").first().waitFor();
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await dm.locator(".konvajs-content").first().waitFor();
  });

  test("sd-1. Dana's Roll spells and Roll attacks open the Dice panel at that group, by mouse and by key, and a group she folds stays folded for the panel's next opening", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const dicePanel = dm.getByRole("tabpanel", { name: sideTabName("Dice") });
    // Dana keeps Thorn's Actions folded on this computer.
    await tapCell(dm, bounds, run.thorn);
    await openSideTab(dm, "Dice");
    const actions = foldLine(dicePanel.locator("[data-roll-options]"), "Actions");
    await actions.waitFor();
    await actions.click();
    assert.equal(await actions.getAttribute("aria-expanded"), "false");
    await dm.keyboard.press("Escape");

    await openSideTab(dm, "Characters");
    const characters = dm.getByRole("tabpanel", { name: sideTabName("Characters") });
    await characters.locator(`[data-opener="character:${run.thorn.character}"]`).first().click();
    await characters.locator("[data-creature-heading]").filter({ hasText: "Thorn" }).waitFor();
    await openGroup(characters, "Stat block");
    await openGroup(characters, "Weapons");
    await openGroup(characters, "Spells");
    const attacks = characters.getByRole("button", { name: "Roll attacks", exact: true });
    await attacks.scrollIntoViewIfNeeded();
    await shots.take(dm, "sd-1-sheet-1440");
    assert.equal(await characters.getByRole("button", { name: /Longsword/ }).count(), 0, "the weapons' lines stay text");

    await attacks.click();
    await dicePanel.waitFor();
    assertLanded(await landing(dicePanel, "Actions"), "Actions");
    await shots.take(dm, "sd-1-landed-1440");

    await openSideTab(dm, "Characters");
    const spells = characters.getByRole("button", { name: "Roll spells", exact: true });
    await spells.focus();
    await dm.keyboard.press("Enter");
    await dicePanel.waitFor();
    assertLanded(await landing(dicePanel, "Spells"), "Spells");
    // Tab goes on into the group's rolls.
    await dm.keyboard.press("Tab");
    assert.ok(await dicePanel.locator('[data-option-fold="spells"]').evaluate((el) => (el as unknown as { contains(o: unknown): boolean }).contains((globalThis as unknown as Globals).document.activeElement)), "Tab left the group");
    // The panel left since, its Actions are folded again, as Dana had them.
    assert.equal(await actions.getAttribute("aria-expanded"), "false", "a sheet's press stored the group open");
  });

  test("sd-2. on Pat's phone Roll attacks and Roll spells open the Dice sheet at Thorn's group", async () => {
    await patOptions("Morgan");
    await closePatPanel("Dice");
    for (const [words, group] of [["Roll attacks", "Actions"], ["Roll spells", "Spells"]] as const) {
      const page = await openPatPanel("Characters");
      const opener = page.locator(`[data-opener="character:${run.thorn.character}"]`).first();
      const heading = page.locator("[data-creature-heading]").filter({ hasText: "Thorn" });
      await opener.or(heading).first().waitFor();
      if (!(await heading.isVisible())) await opener.tap();
      await heading.waitFor();
      await openGroup(page, "Stat block");
      await openGroup(page, group === "Actions" ? "Weapons" : "Spells");
      const button = page.getByRole("button", { name: words, exact: true });
      await button.scrollIntoViewIfNeeded();
      await shots.take(pat, `sd-2-sheet-${group.toLowerCase()}-390`);
      await pressSettled();
      await button.tap();
      await patSheet("Dice").waitFor();
      await patSheet("Dice").getByRole("region", { name: "Rolls for Thorn" }).waitFor();
      assertLanded(await landing(patSheet("Dice"), group), group);
      await shots.take(pat, `sd-2-landed-${group.toLowerCase()}-390`);
      await closePatPanel("Dice");
    }
  });

  test("sd-3. Morgan's Dexterity save asks for its bonus, rolls by the one typed, then at one tap, and the Wisdom save asks for its own", async () => {
    const options = await patOptions("Morgan");
    await openGroup(options, "Saves and checks");
    const dex = options.getByRole("button", { name: /^DEX d20[^,]*, Dexterity save/ });
    await dex.scrollIntoViewIfNeeded();
    const before = rolled(patSocket).length;
    await dex.tap();
    const { box, field, send } = bonusPopover(pat, "Dexterity save");
    await field.waitFor();
    assert.equal(await send.getAttribute("aria-disabled"), "true");
    assert.equal(await field.getAttribute("inputmode"), null, "a number pad has no minus on a phone");
    assert.equal(await field.evaluate((el) => el === (globalThis as unknown as Globals).document.activeElement), true, "the field has the focus as it opens");
    await shots.take(pat, "sd-3-asks-390");
    await field.press("Enter");
    await sleep(300);
    assert.equal(rolled(patSocket).length, before, "Enter rolled with no bonus typed");
    await field.fill("+3");
    assert.equal(await send.textContent(), "Roll d20+3");
    await shots.take(pat, "sd-3-typed-390");
    const first = await oneRoll("the Dexterity save", () => field.press("Enter"));
    assert.deepEqual([first.formula, first.label], ["1d20+3", "Dexterity save"]);
    await box.waitFor({ state: "detached" });
    assert.match((await dex.getAttribute("aria-label")) ?? "", /^DEX d20\+3, Dexterity save with the bonus you typed/);
    await pressSettled();
    const second = await oneRoll("the same save again", () => dex.tap());
    assert.equal(second.formula, "1d20+3");
    assert.equal(await box.count(), 0, "a kept bonus was asked for again");

    await pressSettled();
    await options.getByRole("button", { name: /^WIS d20, Wisdom save$/ }).tap();
    const wis = bonusPopover(pat, "Wisdom save");
    await wis.field.waitFor();
    assert.equal(await wis.field.inputValue(), "", "a Wisdom save took a Dexterity save's bonus");
    await wis.field.press("Escape");
    await wis.box.waitFor({ state: "detached" });

    // Another creature and back.
    await patOptions("Thorn");
    await patOptions("Morgan");
    assert.match((await dex.getAttribute("aria-label")) ?? "", /^DEX d20\+3/, "the bonus went with the creature");
  });

  test("sd-4. Advantage picked before there is a bonus is kept, the menu changes the bonus, and Clear the bonuses forgets every one", async () => {
    const options = await patOptions("Morgan");
    await openGroup(options, "Saves and checks");
    const con = options.getByRole("button", { name: /^CON d20[^,]*, Constitution save/ });
    await con.scrollIntoViewIfNeeded();
    await con.press("Shift+F10");
    await pat.getByRole("menuitem", { name: "Roll with Advantage" }).tap();
    const { box, field, send } = bonusPopover(pat, "Constitution save");
    await field.waitFor();
    assert.equal(await box.getAttribute("aria-label") ?? (await box.innerText()).split("\n")[0], "Constitution save, Advantage");
    await field.fill("-1");
    await pressSettled();
    const roll = await oneRoll("the Constitution save", () => send.tap());
    assert.equal(roll.faces.length, 2, "Advantage was lost on the way to the bonus");
    assert.match(roll.formula, /[-−] ?1$/);

    await con.press("Shift+F10");
    await pat.getByRole("menuitem", { name: "Change the bonus…" }).tap();
    await field.waitFor();
    assert.equal(await field.inputValue(), "-1");
    await field.fill("+7");
    await field.press("Escape");
    await box.waitFor({ state: "detached" });
    assert.match((await con.getAttribute("aria-label")) ?? "", /^CON d20\+7/, "Escape dropped the bonus typed");

    const clear = options.getByRole("button", { name: "Clear the bonuses", exact: true });
    await clear.scrollIntoViewIfNeeded();
    await shots.take(pat, "sd-4-card-kept-390");
    await clear.tap();
    await waitFor("nothing left to clear", async () => ((await clear.getAttribute("aria-disabled")) === "true" ? true : null));
    assert.match((await con.getAttribute("aria-label")) ?? "", /^CON d20, /);
  });

  test("sd-5. Attack stands on Morgan's card beside Initiative with no group opened, rolls by its bonus, and says the DM decides", async () => {
    const options = await patOptions("Morgan");
    const card = options.locator("[data-dice-card]");
    const attack = card.getByRole("button", { name: /^Attack d20/ });
    const initiative = card.getByRole("button", { name: /^Initiative/ });
    await initiative.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "center" }));
    const [a, i] = [(await attack.boundingBox())!, (await initiative.boundingBox())!];
    assert.ok(Math.abs(a.y + a.height / 2 - (i.y + i.height / 2)) <= 1 && a.x >= i.x + i.width, `Attack is not beside Initiative: ${JSON.stringify({ a, i })}`);
    await shots.take(pat, "sd-5-card-390");
    await attack.tap();
    const { box, field } = bonusPopover(pat, "Attack");
    await field.fill("+5");
    const roll = await oneRoll("the attack", () => field.press("Enter"));
    assert.deepEqual([roll.formula, roll.label], ["1d20+5", "Attack"]);
    await box.waitFor({ state: "detached" });
    await patSheet("Dice").getByText("The DM decides if it hits.", { exact: true }).waitFor();
  });

  test("sd-6. a double tap on Roll and a held Enter each send one roll", async () => {
    const options = await patOptions("Morgan");
    await openGroup(options, "Saves and checks");
    const str = options.getByRole("button", { name: /^STR d20[^,]*, Strength save/ });
    await str.scrollIntoViewIfNeeded();
    await pressSettled();
    await str.tap();
    const { box, field, send } = bonusPopover(pat, "Strength save");
    await field.fill("+2");
    const at = (await send.boundingBox())!;
    await pressSettled();
    await oneRoll("the double tapped save", async () => {
      await pat.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
      await pat.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    });
    await box.waitFor({ state: "detached" });
    const int = options.getByRole("button", { name: /^INT d20[^,]*, Intelligence save/ });
    await int.focus();
    await pat.keyboard.press("Enter");
    const other = bonusPopover(pat, "Intelligence save");
    await other.field.fill("+1");
    await oneRoll("the save by a held Enter", async () => {
      for (let n = 0; n < 5; n++) await pat.keyboard.down("Enter");
      await pat.keyboard.up("Enter");
    });
  });

  test("sd-7. Dana's Ask on Morgan opens the request, and with Ask off his save asks her for the bonus", async () => {
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    await dm.keyboard.press("Escape");
    await tapCell(dm, bounds, run.morgan);
    await openSideTab(dm, "Dice");
    const options = dm.getByRole("tabpanel", { name: sideTabName("Dice") }).locator("[data-roll-options]");
    await options.getByRole("region", { name: "Rolls for Morgan" }).waitFor();
    await openGroup(options, "Saves and checks");
    const dex = options.getByRole("button", { name: /^DEX d20[^,]*, Dexterity save/ });
    await shots.take(dm, "sd-7-card-1440");
    await dex.click();
    const request = dm.getByRole("dialog", { name: "Request a roll" });
    await request.waitFor();
    assert.equal(await bonusPopover(dm, "Dexterity save").field.count(), 0);
    await request.getByRole("button", { name: /^(Cancel|Close)/ }).first().click();
    await request.waitFor({ state: "hidden" });
    await options.getByRole("switch", { name: /^Ask Morgan to roll/ }).click();
    await pressSettled();
    await dex.click();
    await bonusPopover(dm, "Dexterity save").field.waitFor();
    await shots.take(dm, "sd-7-asks-1440");
    await dm.keyboard.press("Escape");
    await options.getByRole("switch", { name: /^Ask Morgan to roll/ }).click();
  });

  test("sd-8. a typed bonus is gone after a reload, and was never on the device or in the room", async () => {
    let options = await patOptions("Morgan");
    await openGroup(options, "Saves and checks");
    const str = () => options.getByRole("button", { name: /^STR d20[^,]*, Strength save/ });
    assert.match((await str().getAttribute("aria-label")) ?? "", /^STR d20\+2/);
    const stored = await pat.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    assert.ok(!stored.includes("strength") && !/"\+2"/.test(stored) && !stored.includes('\\"save\\"'), "the bonus is stored on the device");
    await reopenRoom(pat);
    options = await patOptions("Morgan");
    await openGroup(options, "Saves and checks");
    assert.match((await str().getAttribute("aria-label")) ?? "", /^STR d20, /);
  });

  test("sd-9. nothing went wrong in the browsers", () => {
    assert.deepEqual(consoles.dm.errors, []);
    assert.deepEqual(consoles.pat.errors, []);
  });
});
