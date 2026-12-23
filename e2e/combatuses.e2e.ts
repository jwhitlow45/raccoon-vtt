import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { assertPrivateOutcome, saveOutcomes } from "./helpers/saveOutcomes.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { limitedUses } from "#shared/dice/uses.ts";
import type { Actor, LogEvent, RoomState } from "#shared/model.ts";
import { loadMonsters, monsterActor, type SrdMonster } from "#shared/srd/monsters.ts";
import { blockOf, customMonster } from "#shared/testutil.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { wrappedButtons } from "./helpers/wraps.ts";
import { alignmentLines, measureAlignment, toastsUnderCards } from "./helpers/alignment.ts";
import { namedId, barControl, ConsoleWatch, expandBar, OpSocket, openPage, openSideTab, Shots, sideTabName, SocketWatch, startServer, tapCell, untilReady, waitFor, type Server } from "./harness.ts";

/**
 * Combat uses (docs/design/design-v1-combat-controls.md 4 to 6 and 11), on the
 * real server serving the production build. The DM runs the fight from a
 * desk and a phone at once, and Pat plays Thorn on a phone:
 * - On Thorn's turn the DM's phone takes Fiery Rays from the dragon's
 *   tracker row and Pounce from its token bar's Uses drawer, Fiery Rays
 *   greyed until the dragon's next turn, and spends a Legendary
 *   Resistance. Pat's copy holds none of the counts, and his log names the
 *   uses without them.
 * - The desk marks Fire Breath used from its bar, and the phone's row and
 *   chips show it.
 * - The dragon's turn brings the recharge card to both DM devices and the
 *   turn card, open on the desk and folded on the phone. One roll counts,
 *   and a reload shows the same result.
 * - In lair gives the dragon its lair counts and XP.
 * - The troll's turn brings Regeneration with its Fire noted: Apply heals
 *   it, and the next round Skip leaves "Regeneration skipped" with Reopen
 *   on its turn card.
 * - Thorn at 0 HP gets his death save card on Pat's phone and the DM's,
 *   settled once by Pat's roll.
 * - A toast on the DM's phone starts under a lone turn card, folded and
 *   open.
 * - Dragons placed in their lair join with In lair on through the group
 *   bar's Start a fight and Add to the fight and the tracker's own.
 * - The Dice panel's X/Day Use with none left says so on a tap.
 * - Where the SRD's stat blocks did not load, In lair and every join
 *   stay off beside the failure's reload.
 * - A saved encounter's line ticked In its lair for a block with lair
 *   actions alone, placed with no fight on, joins the fight the tracker's
 *   Start a fight begins with In lair on, and the Monsters place card
 *   offers the box for it too (lair46).
 * - Each count shows as pips on its row's title line, to read only
 *   (docs/design/design-v1-monster-uses.md): Restore corrects it, off while full,
 *   Undo takes back exactly a mis-tap, Pat lent an Aboleth reads the same
 *   rows, and the title lines keep their rule at every size, for the
 *   Aboleth, the dragon, a Tarrasque's 6 and Thorn's class resources.
 * Every new screen is measured with the alignment check at 1440 x 900,
 * 390 x 844 and 320 x 568, at 100% and 130%.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus twenty-eight, one file
 * after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 28;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-combatuses-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let deskContext: BrowserContext;
let phoneContext: BrowserContext;
let patContext: BrowserContext;
let desk: Page;
let phone: Page;
let pat: Page;
let deskCdp: CDPSession;
let phoneCdp: CDPSession;
let patCdp: CDPSession;
let ops: OpSocket;
let srd: readonly SrdMonster[] = [];
const deskSocket = new SocketWatch("desk");
const phoneSocket = new SocketWatch("phone");
const patSocket = new SocketWatch("pat");
const deskConsole = new ConsoleWatch("desk");
const phoneConsole = new ConsoleWatch("phone");
const patConsole = new ConsoleWatch("pat");

const run = {
  roomId: "",
  roomName: `E2E combat uses ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 30, h: 20 },
  patId: "",
  thorn: uuidv7(),
  thornToken: uuidv7(),
  dragon: uuidv7(),
  troll: uuidv7(),
  goblin: uuidv7(),
  lair: [uuidv7(), uuidv7(), uuidv7()],
  dretch: uuidv7(),
  /** The monster Uses steps' creatures (mu-c, mu-d): an Aboleth lent to Pat, and a Tarrasque, whose Legendary Resistance counts 6. */
  aboleth: uuidv7(),
  tarrasque: uuidv7(),
  /** The link that signs a device in as the DM, a session of its own (cu-b-1, cu-b-14). */
  dmLink: "",
};

const DRAGON = "Adult Red Dragon";
const DRAGON_AT = { x: 13, y: 5 };
const THORN_AT = { x: 5, y: 5 };
const BREATH = "actions:fire-breath";
const ABOLETH_AT = { x: 26, y: 2 };
const TARRASQUE_AT = { x: 25, y: 9 };

type View = { width: number; height: number; scale: number; bottom?: number };
const DESK: View = { width: 1440, height: 900, scale: 1 };
const PHONE: View = { width: 390, height: 844, scale: 1 };
const SMALL: View = { width: 320, height: 568, scale: 1 };
const SIDEWAYS: View = { width: 844, height: 390, scale: 1 };
/** The same phone with a home bar, too short to spare the turn band, so the turn strip keeps the top bar's row (client/pages/topBarFit.ts roomyBar). */
const SIDEWAYS_HOME_BAR: View = { ...SIDEWAYS, bottom: 21 };

function plainActor(hp: number, max = hp): Actor {
  return { hp: { cur: hp, max, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

function srdActor(id: string, hp?: number): Actor {
  const m = srd.find((x) => x.srdId === id);
  assert.ok(m, `no SRD monster ${id}`);
  const made = monsterActor(m);
  return hp === undefined ? made : { ...made, hp: { ...made.hp, cur: hp } };
}

/** Sets the window and the interface size, then opens the room again. */
async function setUp(page: Page, cdp: CDPSession, view: View): Promise<void> {
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: view.bottom ?? 0, left: 0, right: 0 } });
  await page.setViewportSize({ width: view.width, height: view.height });
  // Each size starts with every card showing: a card dismissed at the size before stays away through a load (FE-52).
  await page.evaluate((s) => {
    localStorage.setItem("rvtt.uiScale", String(s));
    localStorage.removeItem("rvtt.dismissedCards");
  }, view.scale);
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  // The desk and the op socket share one session, and a run that reloads quickly meets the server's snapshot budget of 20 a minute a session, which delays a snapshot rather than refuse it, up to a minute (server/rooms/budgets.ts).
  await page.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 75_000 });
  await page.locator(".konvajs-content").first().waitFor();
}

/** The DM's copy of a token's actor, as the desk's socket holds it. */
function actorOf(state: RoomState | null, tokenId: string): Actor | undefined {
  const token = state?.tokens[tokenId];
  if (!token) return undefined;
  return "inline" in token.actor ? token.actor.inline : state?.characters[token.actor.ref]?.actor;
}
const dragon = () => actorOf(deskSocket.state, run.dragon);
const troll = () => actorOf(deskSocket.state, run.troll);
const thorn = () => deskSocket.state?.characters[run.thorn]?.actor;

/** Moves the turn on until `entryId` acts, as the DM, and waits for both DM devices to see it. */
async function turnTo(entryId: string): Promise<void> {
  for (let i = 0; i < 6 && deskSocket.state?.encounter?.activeEntryId !== entryId; i++) {
    const encounter = deskSocket.state!.encounter!;
    await ops.send({ t: "encounter.next", from: { entry: encounter.activeEntryId, round: encounter.round } });
    await waitFor("the turn moved", () => (deskSocket.state?.encounter?.activeEntryId !== encounter.activeEntryId || deskSocket.state?.encounter?.round !== encounter.round ? true : null));
  }
  assert.equal(deskSocket.state?.encounter?.activeEntryId, entryId);
  await waitFor("the phone sees the turn", () => (phoneSocket.state?.encounter?.activeEntryId === entryId ? true : null));
  // This turn's cards stand where the last turn's did.
  await pressSettled();
}

/** Opens the tracker: the side panel's tab from 900 layout px up, else the turn strip's button that opens its sheet. */
async function openTracker(page: Page): Promise<Locator> {
  const tab = page.getByRole("tab", { name: "Initiative" });
  if ((await tab.count()) > 0 && (await tab.first().isVisible())) await tab.first().click();
  else await page.getByRole("button", { name: /^Initiative, round/ }).first().click();
  await page.locator("[data-round-header]").first().waitFor();
  return page.locator("[data-round-section]").first();
}

/** Puts away a phone's open sheets, which would take a tap meant for the map. */
async function closeSheets(page: Page): Promise<void> {
  const open = page.locator("dialog[data-rvtt-sheet]").filter({ visible: true });
  for (let i = 0; i < 3; i++) {
    const n = await open.count();
    if (n === 0) return;
    await open.first().getByRole("button", { name: /^Close / }).first().click();
    await waitFor("a sheet put away", async () => ((await open.count()) < n ? true : null), 5_000);
  }
}

/** A row's options in the tracker, opened, and the Uses group in them. */
async function rowUses(page: Page, name: string): Promise<Locator> {
  const tracker = await openTracker(page);
  const toggle = tracker.getByRole("button", { name: `${name} options` });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  const group = tracker.locator("[data-uses-group]").filter({ has: page.getByText("Uses", { exact: true }) }).first();
  await group.waitFor();
  return group;
}

/** A creature's bar's Uses drawer, the dragon's unless named, opened from a tap on its token. */
async function barUses(page: Page, name = DRAGON, at = DRAGON_AT): Promise<Locator> {
  await closeSheets(page);
  await tapCell(page, run.bounds, at);
  const bar = page.getByRole("dialog", { name: `${name} actions` });
  await bar.waitFor();
  // An upright phone's strip draws Uses only where it fits, else Expand shows it (docs/design/design-v1-bar-compact.md 6).
  const uses = await barControl(bar, "Uses");
  await waitFor("the Uses button ready", async () => ((await uses.isEnabled()) ? true : null));
  if ((await uses.getAttribute("aria-pressed")) !== "true") await uses.click();
  const drawer = bar.locator("[data-uses-drawer]");
  await drawer.waitFor();
  return drawer;
}

/** Closes a creature's token bar, the dragon's unless named, by its own Close, so it leaves the alerts column's lane. */
async function closeBar(page: Page, name = DRAGON): Promise<void> {
  const bar = page.getByRole("dialog", { name: `${name} actions` });
  if ((await bar.count()) === 0) return;
  await bar.getByRole("button", { name: "Close", exact: true }).first().click();
  await bar.waitFor({ state: "detached" });
}

/** Taps away the toasts left standing, by their own buttons. */
async function dismissToasts(page: Page): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const toast = page.locator("button[data-toast], div[data-toast] > button").filter({ visible: true });
    if ((await toast.count()) === 0) return;
    await toast.first().click({ timeout: 1000 }).catch(() => {});
  }
}

/** The three dragons placed in their lair, each where a tap on its middle cell finds it. */
const LAIR_AT = [
  { x: 1, y: 14 },
  { x: 6, y: 14 },
  { x: 11, y: 14 },
];
const lairName = (i: number) => `Lair Dragon ${i + 1}`;
const lairCell = (i: number) => ({ x: LAIR_AT[i]!.x + 1, y: LAIR_AT[i]!.y + 1 });

/** The DM's rows for the lair dragons: whether each is in the fight, and with In lair on. */
function lairRows(): (boolean | null)[] {
  return run.lair.map((id) => {
    const entry = deskSocket.state?.encounter?.entries.find((e) => e.tokenId === id);
    return entry ? entry.inLair : null;
  });
}

/** Lets go of the desk's selection and its group, so the next tap selects afresh. */
async function deselect(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  const none = page.getByRole("button", { name: "Deselect all" }).first();
  if (await none.isVisible()) await none.click();
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) await done.click();
  await page.keyboard.press("Escape");
}

/** The desk's group bar for these lair dragons, selected by Multi-select from none. */
async function groupOf(page: Page, which: readonly number[]): Promise<Locator> {
  await deselect(page);
  await dismissToasts(page);
  await tapCell(page, run.bounds, lairCell(which[0]!));
  const bar = page.getByRole("dialog", { name: `${lairName(which[0]!)} actions` });
  await bar.waitFor();
  await bar.getByRole("button", { name: "Multi-select", exact: true }).click();
  for (const i of which.slice(1)) await tapCell(page, run.bounds, lairCell(i));
  const group = page.getByRole("dialog", { name: `${which.length} selected tokens` });
  await group.waitFor();
  return group;
}

/** A tracker section on a desk by its heading, such as "More creatures", with a fight or before one. */
async function trackerSection(page: Page, heading: string): Promise<Locator> {
  const tab = page.getByRole("tab", { name: "Initiative" }).first();
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) }).last();
  await section.waitFor();
  return section;
}

/** The alerts column's cards of one kind. */
function alerts(page: Page, kind: string): Locator {
  return page.locator(`[data-alert="${kind}"]`);
}

/** The token's panel: the side panel's Token tab from 900 px up, the Token sheet below. */
function tokenPanel(page: Page): Locator {
  return page.getByRole("tabpanel", { name: "Token", exact: true }).or(page.getByRole("region", { name: "Token", exact: true }));
}

/**
 * Puts the DM's turn card away on this device. A reload brings it back,
 * and on a phone held upright at 130% it covers the dragon's cells.
 */
async function dismissTurnCard(page: Page): Promise<void> {
  const card = alerts(page, "turn");
  await card.waitFor();
  const show = card.getByRole("button", { name: /^Show .*'s turn$/ });
  if (await show.isVisible()) await show.click();
  await card.getByRole("button", { name: /^Dismiss .*'s turn$/ }).click();
  await card.waitFor({ state: "detached" });
}

/** A creature's Token panel, from a tap on its token and Details in its bar. */
async function creaturePanel(page: Page, name: string, at: { x: number; y: number }): Promise<Locator> {
  await closeSheets(page);
  await deselect(page);
  await tapCell(page, run.bounds, at);
  const bar = page.getByRole("dialog", { name: `${name} actions` });
  await bar.waitFor();
  await (await barControl(bar, "Details")).click();
  const panel = tokenPanel(page);
  await panel.getByRole("heading", { name }).first().waitFor();
  const combat = panel.getByRole("button", { name: "Combat", exact: true });
  if ((await combat.getAttribute("aria-expanded")) === "false") await combat.click();
  return panel;
}

/** A section of a panel by its own heading. */
function sectionIn(scope: Locator, heading: string): Locator {
  return scope.locator(`xpath=.//section[*[self::h3 or self::h4][normalize-space()="${heading}"] or *[not(self::section)]/*[self::h3 or self::h4][normalize-space()="${heading}"]]`);
}

/** A panel's group by the name on its fold (components/Panel.tsx Group). */
function groupIn(scope: Locator, name: string): Locator {
  return scope.locator("[data-panel-group]").filter({ has: scope.page().getByRole("button", { name, exact: true }) });
}

/** The headings of Combat's sections, in order. */
function combatSections(panel: Locator): Promise<string[]> {
  return groupIn(panel, "Combat").evaluate((el) => Array.from((el as unknown as { querySelectorAll(s: string): ArrayLike<{ textContent: string | null }> }).querySelectorAll("h4")).map((h) => (h.textContent ?? "").trim()));
}

/**
 * A folded group's row and its summary: the row's height, the summary's
 * words, the width it takes and the width its words need, whether its
 * words are cut, and its floor, 4em of its own font (docs/design/design-v1-icons-2.md 3.3).
 */
function foldedSummary(panel: Locator, name: string): Promise<{ text: string; width: number; needs: number; cut: boolean; floor: number; row: number }> {
  type Box = { width: number; height: number };
  type El = { textContent: string | null; scrollWidth: number; clientWidth: number; getBoundingClientRect(): Box; querySelector(s: string): El | null };
  return panel.getByRole("button", { name, exact: true }).evaluate((el) => {
    const button = el as unknown as El;
    const summary = button.querySelector("[id$='-summary']");
    if (!summary) throw new Error("no summary on the folded row");
    const fontSize = parseFloat((globalThis as unknown as { getComputedStyle(e: El): { fontSize: string } }).getComputedStyle(summary).fontSize);
    // Layout px, as the floor and the words' width are: a larger interface size scales the boxes on the page.
    const width = summary.clientWidth;
    return { text: summary.textContent ?? "", width, needs: summary.scrollWidth, cut: summary.scrollWidth > summary.clientWidth + 1, floor: fontSize * 4, row: button.getBoundingClientRect().height };
  });
}

/** The DM's use lines as one device's log holds them. */
function useLines(state: RoomState | null): Extract<LogEvent, { type: "use" }>[] {
  return (state?.log ?? []).flatMap((e) => (e.data?.type === "use" ? [e.data] : []));
}

/** Each part of the alignment sweep: what it measured, and what was off. */
const sweep: string[] = [];
const measured = new Set<string>();
let restoreSeen = 0;

async function measure(page: Page, root: Locator, screen: string): Promise<void> {
  await root.first().waitFor();
  measured.add(screen.replace(/ at .*$/, ""));
  const lines = alignmentLines(await measureAlignment(root.first()), screen);
  // A Restore button reads on one line at every size (fu28): its text laid out in more than one box has wrapped.
  const wrapped = await wrappedButtons(root.first(), "Restore");
  restoreSeen += wrapped.seen;
  lines.push(...wrapped.wrapped.map((t) => `${screen}: ${t} wraps`));
  if (lines.length > 0) {
    sweep.push(...lines);
    await shots.take(page, `cu-b-align-${screen.replace(/[^a-z0-9]+/gi, "-")}`);
  }
}

describe("raccoon-vtt: combat uses", { timeout: 900_000 }, () => {
  before(async () => {
    srd = await loadMonsters();
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    deskContext = await browser.newContext({ viewport: DESK });
    phoneContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    patContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    desk = await deskContext.newPage();
    phone = await phoneContext.newPage();
    pat = await patContext.newPage();
    deskConsole.attach(desk);
    phoneConsole.attach(phone);
    patConsole.attach(pat);
    await deskSocket.attach(deskContext, desk);
    await phoneSocket.attach(phoneContext, phone);
    await patSocket.attach(patContext, pat);
    deskCdp = await deskContext.newCDPSession(desk);
    phoneCdp = await phoneContext.newCDPSession(phone);
    patCdp = await patContext.newCDPSession(pat);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [deskConsole, phoneConsole, patConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    if (run.roomId && deskContext) {
      try {
        const res = await deskContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("cu-b-1. a DM on a desk and a phone, Pat's Thorn, an adult red dragon, a troll that took Fire and a goblin, in a fight", async () => {
    await desk.goto(`${server.origin}/`);
    await desk.getByLabel("Room name").fill(run.roomName);
    await desk.getByLabel("Your name").fill("Dana the DM");
    const password = await desk.getByLabel("Player password").inputValue();
    await desk.getByRole("button", { name: "Create room" }).click();
    await desk.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await desk.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    run.dmLink = link;
    await desk.getByLabel("I saved my DM link").check();
    await desk.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the desk's snapshot", () => deskSocket.state);
    run.sceneId = deskSocket.state!.meta.playerSceneId!;
    run.bounds = deskSocket.state!.scenes[run.sceneId]!.bounds;

    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    run.patId = ((await done.json()) as { member: { id: string } }).member.id;

    // The DM's phone is a second device of the same DM, signed in by the DM link as a real one is (smoke.e2e.ts 1b). A copy of
    // the desk's cookie would make it the same session, whose reloads here and on the desk would together outrun the server's
    // 20 snapshots a minute a session (design 10.4), so the server would hold a phone's reload for about 30 s (cu-b-9).
    phoneConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/, /status of 409 .*\/api\/rooms\/[0-9A-Z]{8}\/dm\)$/];
    await phone.goto(link);
    await phone.getByRole("button", { name: /Dana the DM/ }).click();
    await waitFor("the phone's snapshot", () => phoneSocket.state);
    assert.equal(phoneSocket.you?.memberId, deskSocket.you?.memberId, "the phone is the same DM");
    phoneConsole.allow = [];
    const cookie = (await deskContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: plainActor(30), level: 5 } });
    await ops.send({
      t: "character.update",
      characterId: run.thorn,
      patch: {
        resources: [
          { id: "rage", name: "Rage", max: 3, reset: "shortOne", preset: "barbarian-rage", level: 5, atLevel: 5 },
          { id: "loh", name: "Lay on Hands", max: 25, reset: "long", pool: true },
        ],
      },
    });
    const token = (id: string, extra: Record<string, unknown>) => ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, visibility: "all", ...extra } });
    await token(run.thornToken, { kind: "pc", name: "Thorn", size: "medium", x: THORN_AT.x, y: THORN_AT.y, disposition: "ally", actor: { ref: run.thorn } });
    await token(run.dragon, { kind: "monster", name: DRAGON, size: "huge", x: DRAGON_AT.x - 1, y: DRAGON_AT.y - 1, disposition: "hostile", actor: { inline: srdActor("adult-red-dragon") } });
    await token(run.troll, { kind: "monster", name: "Troll", size: "large", x: 18, y: 9, disposition: "hostile", actor: { inline: srdActor("troll", 60) } });
    await token(run.goblin, { kind: "monster", name: "Goblin", size: "small", x: 22, y: 5, disposition: "hostile", actor: { inline: plainActor(7) } });
    await ops.send({ t: "actor.hp", target: { tokenId: run.troll }, change: { kind: "damage", amount: 10, types: ["fire"] } });
    await ops.send({
      t: "encounter.start",
      entries: [
        { id: namedId("e-thorn"), tokenId: run.thornToken, value: 20 },
        { id: namedId("e-dragon"), tokenId: run.dragon, value: 15 },
        { id: namedId("e-troll"), tokenId: run.troll, value: 10 },
        { id: namedId("e-goblin"), tokenId: run.goblin, value: 5 },
      ],
    });
    await waitFor("the fight", () => deskSocket.state?.encounter);

    for (const [page, watch, socket] of [
      [phone, phoneConsole, phoneSocket],
      [pat, patConsole, patSocket],
    ] as const) {
      watch.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
      await openPage(page, `${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await waitFor(`${watch.label}'s snapshot`, () => socket.state);
      watch.allow = [];
    }
    await turnTo(namedId("e-thorn"));
    assert.deepEqual(troll()?.hurt, ["fire"], "the troll's Fire is recorded");
  });

  test("cu-b-2. on Thorn's turn the DM's phone takes Fiery Rays from the dragon's row, greyed after, and a Legendary Resistance", async () => {
    const group = await rowUses(phone, DRAGON);
    await countShows(group, "legendary", "3 of 3");
    await shots.take(phone, "cu-b-row-uses");
    await group.getByRole("button", { name: "Use Fiery Rays, Legendary Action, 3 left" }).click();
    await countShows(group, "legendary", "2 of 3");
    await waitFor("Fiery Rays marked until the dragon's turn", () => (dragon()?.uses?.["legendaryActions:fiery-rays"]?.kind === "turn" ? true : null));
    const rays = group.getByRole("button", { name: "Use Fiery Rays, Legendary Action, 2 left" });
    assert.equal(await rays.getAttribute("aria-disabled"), "true", "greyed until the start of its next turn");
    // Off, it keeps its tap, which says why: Playwright takes aria-disabled for disabled, so the tap is forced.
    await rays.click({ force: true });
    await group.getByRole("status").getByText("Fiery Rays: until the start of its next turn.", { exact: true }).waitFor();
    await group.getByRole("button", { name: "Use Legendary Resistance, 3 left" }).click();
    await countShows(group, "resist", "2 of 3");
    await waitFor("one Resistance spent", () => (dragon()?.legendary?.resistUsed === 1 ? true : null));
    await shots.take(phone, "cu-b-row-uses-spent");
  });

  test("cu-b-3. the phone's bar takes Pounce from its Uses drawer, and Pat's copy holds no count", async () => {
    const drawer = await barUses(phone);
    await countShows(drawer, "legendary", "2 of 3");
    await shots.take(phone, "cu-b-bar-drawer");
    await drawer.getByRole("button", { name: "Use Pounce, Legendary Action, 2 left" }).click();
    await waitFor("Pounce spent", () => (dragon()?.legendary?.actionsUsed === 2 ? true : null));
    await countShows(drawer, "legendary", "1 of 3");
    // What Pat's copy holds of the dragon: no counts, no marks, no record, and use lines by name alone (8).
    await waitFor("Pat reads the uses", () => (useLines(patSocket.state).length >= 3 ? true : null));
    const seen = actorOf(patSocket.state, run.dragon) as Partial<Actor> | undefined;
    assert.ok(seen);
    for (const field of ["uses", "turnRecord", "hurt", "legendary"] as const) assert.equal(field in seen, false, field);
    for (const line of useLines(patSocket.state)) {
      assert.equal("left" in line || "max" in line || "cost" in line, false, JSON.stringify(line));
    }
    assert.deepEqual(
      useLines(patSocket.state).map((l) => [l.what, l.name ?? null]),
      [
        ["legendary", "Fiery Rays"],
        ["resist", null],
        ["legendary", "Pounce"],
      ],
    );

    // At 440 x 956 the strip holds Uses: from there the bar expands with the drawer, and the drawer's own close, Escape in it, rests the bar again with focus back on the strip's Uses (docs/design/design-v1-bar-compact.md 5.3, review BB-OPUS-5).
    await setUp(phone, phoneCdp, { width: 440, height: 956, scale: 1 });
    try {
      await closeSheets(phone);
      await tapCell(phone, run.bounds, DRAGON_AT);
      const bar = phone.getByRole("dialog", { name: `${DRAGON} actions` });
      await bar.waitFor();
      assert.equal(await bar.getAttribute("data-bar-state"), "rest", "the bar did not open resting");
      const fromRest = bar.locator("[data-rest-row]").getByRole("button", { name: "Uses", exact: true });
      await waitFor("the strip's Uses ready", async () => ((await fromRest.isEnabled()) ? true : null));
      await fromRest.click();
      const drawer = bar.locator("[data-uses-drawer]");
      await drawer.waitFor();
      await waitFor("the bar to expand", async () => ((await bar.getAttribute("data-bar-state")) === "expanded" ? true : null), 3_000);
      await drawer.getByRole("button").first().focus();
      await phone.keyboard.press("Escape");
      await drawer.waitFor({ state: "detached" });
      await waitFor("the bar to rest", async () => ((await bar.getAttribute("data-bar-state")) === "rest" ? true : null), 3_000);
      await waitFor("focus back on the strip's Uses", async () => ((await fromRest.evaluate((el) => el.ownerDocument.activeElement === el)) ? true : null), 2_000);
      await shots.take(phone, "cu-b-uses-from-rest-440");
    } finally {
      await setUp(phone, phoneCdp, PHONE);
    }
  });

  test("cu-b-4. the desk marks Fire Breath used from its bar, and the phone's row and chips show it", async () => {
    const drawer = await barUses(desk);
    const breath = drawer.locator("[data-use-row=ability]").filter({ hasText: "Fire Breath, Recharge 5–6" });
    await breath.getByText(", Ready", { exact: true }).waitFor();
    await breath.getByRole("button", { name: "Use Fire Breath" }).click();
    await waitFor("Fire Breath used", () => (dragon()?.uses?.[BREATH]?.kind === "recharge" ? true : null));
    await breath.getByRole("button", { name: "Mark Fire Breath ready" }).waitFor();
    await shots.take(desk, "cu-b-desk-drawer-used");
    await closeBar(desk);
    const group = await rowUses(phone, DRAGON);
    await group.locator("[data-use-row=ability]").filter({ hasText: "Fire Breath, Recharge 5–6" }).getByText(", Used", { exact: true }).waitFor();
    const tracker = phone.locator("[data-round-section]").first();
    await tracker.getByText("Fire Breath used", { exact: true }).first().waitFor();
    await closeSheets(phone);
  });

  test("undo-scope-recharge: an already-used embedded recharge stays spent after whole Undo on both DM devices", async () => {
    const id = uuidv7();
    const previous = structuredClone(dragon()?.uses?.[BREATH]);
    assert.ok(previous);
    const hp = actorOf(deskSocket.state, run.goblin)!.hp.cur;
    await ops.send({ t: "actor.outcome", label: "Fire Breath", plan: id, page: { id, expectRevision: 0 }, recharge: { target: { tokenId: run.dragon }, use: { kind: "ability", key: BREATH, name: "Fire Breath", limit: "recharge", max: 1, min: 5, ifReady: true } }, targets: [{ target: { tokenId: run.goblin }, amount: 1 }] });
    await waitFor("tracked outcome on both DM devices", () => saveOutcomes(deskSocket)[id]?.state === "applied" && saveOutcomes(phoneSocket)[id]?.state === "applied" || null);
    assert.deepEqual(dragon()?.uses?.[BREATH], previous);
    await ops.step("undo");
    await waitFor("whole outcome undone on both devices", () => saveOutcomes(deskSocket)[id]?.state === "undone" && saveOutcomes(phoneSocket)[id]?.state === "undone" || null);
    assert.equal(actorOf(deskSocket.state, run.goblin)!.hp.cur, hp);
    assert.deepEqual(dragon()?.uses?.[BREATH], previous, "Undo returns only a use this outcome spent");
    assertPrivateOutcome(patSocket, id);
    const group = await rowUses(phone, DRAGON);
    await group.locator("[data-use-row=ability]").filter({ hasText: "Fire Breath" }).getByText(", Used", { exact: true }).waitFor();
    await shots.take(phone, "undo-scope-recharge-already-used");
    await closeSheets(phone);
  });

  test("undo-scope-ready-recharge: one outcome restores both targets, conditions, Resistance and its newly consumed recharge", async () => {
    const use = { kind: "ability", key: BREATH, name: "Fire Breath", limit: "recharge", max: 1, min: 5, ifReady: true };
    // A give back never carries the Dice panel's ifReady mark (protocol.ts actor.use).
    const { ifReady: _ready, ...given } = use;
    await ops.send({ t: "actor.use", target: { tokenId: run.dragon }, use: given, back: true });
    await waitFor("Fire Breath ready before Apply", () => !dragon()?.uses?.[BREATH] || null);
    const beforeDragon = structuredClone(dragon());
    const beforeGoblin = structuredClone(actorOf(deskSocket.state, run.goblin));
    const id = uuidv7();
    await ops.send({ t: "actor.outcome", label: "Fire Breath", plan: id, page: { id, expectRevision: 0 }, recharge: { target: { tokenId: run.dragon }, use }, targets: [
      { target: { tokenId: run.dragon }, amount: 1, resist: true, effects: [{ id: uuidv7(), key: "frightened" }] },
      { target: { tokenId: run.goblin }, amount: 1, effects: [{ id: uuidv7(), key: "frightened" }] },
    ] });
    await waitFor("recharge and Resistance committed together", () => dragon()?.uses?.[BREATH]?.used === 1 && dragon()?.legendary?.resistUsed === beforeDragon!.legendary!.resistUsed + 1 || null);
    assert.ok(actorOf(deskSocket.state, run.goblin)?.effects.some((effect) => effect.key === "frightened"));
    await ops.step("undo");
    await waitFor("whole lifecycle undone", () => saveOutcomes(deskSocket)[id]?.state === "undone" || null);
    assert.deepEqual(dragon(), beforeDragon);
    assert.deepEqual(actorOf(deskSocket.state, run.goblin), beforeGoblin);
    assertPrivateOutcome(patSocket, id);
    // Return the fixture to the used breath that the next recharge-turn step expects.
    await ops.send({ t: "actor.use", target: { tokenId: run.dragon }, use });
    await waitFor("the original used-breath fixture restored", () => dragon()?.uses?.[BREATH]?.used === 1 || null);
  });

  test("ic2-bar-2. the bar's play row leads Uses with its icon and Conditions keeps its words alone, on no more lines than without the icon, and the strip's Uses keeps its words alone, at 1280 x 800 at 85% to 115%, on phones at 100% and 130% and on a phone held sideways (docs/design/design-v1-icons-2.md 8)", async () => {
    const views = [
      [desk, deskCdp, { width: 1280, height: 800, scale: 1 }],
      [desk, deskCdp, { width: 1280, height: 800, scale: 0.85 }],
      [desk, deskCdp, { width: 1280, height: 800, scale: 1.15 }],
      [phone, phoneCdp, { ...SMALL, scale: 1.3 }],
      [phone, phoneCdp, { ...PHONE, scale: 1.3 }],
      [phone, phoneCdp, PHONE],
      [phone, phoneCdp, SIDEWAYS],
    ] as const;
    try {
      for (const [page, cdp, view] of views) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(page, cdp, view);
        await closeSheets(page);
        await tapCell(page, run.bounds, DRAGON_AT);
        const bar = page.getByRole("dialog", { name: `${DRAGON} actions` });
        await bar.waitFor();
        // An upright phone's strip offers Uses where it fits, in words alone, since an icon there would push a control off it.
        assert.equal(await bar.locator('[data-rest-row] [data-rest-item="uses"] svg').count(), 0, `${at}: the strip's Uses draws an icon`);
        await expandBar(bar);
        const play = bar.locator('[data-bar-row="play"]');
        const uses = play.getByRole("button", { name: "Uses", exact: true });
        await waitFor("the Uses button ready", async () => ((await uses.isEnabled()) ? true : null));
        assert.equal(await uses.locator("svg").count(), 1, `${at}: the play row's Uses draws no icon`);
        assert.equal(await play.getByRole("button", { name: "Conditions", exact: true }).locator("svg").count(), 0, `${at}: the play row's Conditions draws an icon`);
        // The row's lines and height as drawn, and again with Uses' icon taken out, which the row wraps as it did before the icon.
        const lines = await play.evaluate((el) => {
          type Box = { top: number; height: number };
          type El = { textContent: string | null; parentElement: El | null; nextSibling: El | null; getBoundingClientRect(): Box; querySelector(s: string): El | null; querySelectorAll(s: string): Iterable<El>; remove(): void; insertBefore(a: El, b: El | null): void };
          const row = el as unknown as El;
          const read = () => {
            const tops = [...row.querySelectorAll("button")].map((b) => b.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => Math.round(r.top));
            return { lines: new Set(tops).size, height: Math.round(row.getBoundingClientRect().height * 10) / 10 };
          };
          const icon = [...row.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === "Uses")?.querySelector("svg") ?? null;
          if (!icon?.parentElement) return null;
          const drawn = read();
          const parent = icon.parentElement;
          const next = icon.nextSibling;
          icon.remove();
          const without = read();
          parent.insertBefore(icon, next);
          return { drawn, without };
        });
        assert.ok(lines, `${at}: no icon to take out`);
        assert.deepEqual(lines.drawn, lines.without, `${at}: the play row with Uses' icon, and without it`);
        assert.deepEqual(alignmentLines(await measureAlignment(play), `the bar's play row at ${at}`), []);
        await shots.take(page, `ic2-bar-2-${view.width}-${Math.round(view.scale * 100)}`);
        await bar.getByRole("button", { name: "Close", exact: true }).first().click();
        await bar.waitFor({ state: "detached" });
      }
    } finally {
      await setUp(desk, deskCdp, DESK);
      await setUp(phone, phoneCdp, PHONE);
    }
  });

  test("cu-b-5. the dragon's turn: the recharge card on both DM devices, the turn card open on the desk and folded on the phone, one roll and its result after a reload", async () => {
    await turnTo(namedId("e-dragon"));
    const deskCard = desk.getByRole("group", { name: `Fire Breath can recharge (5–6). ${DRAGON}` });
    const phoneCard = phone.getByRole("group", { name: `Fire Breath can recharge (5–6). ${DRAGON}` });
    await deskCard.waitFor();
    await phoneCard.waitFor();
    const turn = alerts(desk, "turn");
    await turn.getByText(`${DRAGON}'s turn`, { exact: true }).waitFor();
    // The card's Legendary Actions: the title with its pips and when they come, with no buttons (docs/design/design-v1-monster-uses.md 3.2).
    await countShows(turn, "legendary", "3 of 3");
    await turn.locator('[data-use-row="legendary"]').getByText("After other creatures' turns", { exact: true }).waitFor();
    assert.equal(await turn.locator('[data-use-row="legendary"] button').count(), 0, "no legendary action on the card");
    await countShows(turn, "resist", "2 of 3");
    // Its one attack, Rend, counts ahead of its uses on the folded line (QOL audit Q1).
    await alerts(phone, "turn").getByText(`${DRAGON}'s turn: 1 attack, 3 uses`, { exact: true }).waitFor();
    await shots.take(desk, "cu-b-dragon-turn-desk");
    await shots.take(phone, "cu-b-dragon-turn-phone");
    // On its own turn the dragon takes no legendary action, wherever the DM looks.
    const group = await rowUses(phone, DRAGON);
    const rays = group.getByRole("button", { name: "Use Fiery Rays, Legendary Action, 3 left" });
    assert.equal(await rays.getAttribute("aria-disabled"), "true");
    await countShows(group, "legendary", "3 of 3");
    await closeSheets(phone);

    await deskCard.getByRole("button", { name: "Roll", exact: true }).click();
    const settled = await waitFor("the roll settles the prompt", () => dragon()?.turnRecord?.settled?.[`recharge:${BREATH}`]);
    assert.equal(settled.state, "done");
    const result = settled.outcome === "ready" ? `Rolled ${settled.total}: Fire Breath is ready.` : `Rolled ${settled.total}: Fire Breath stays used.`;
    await deskCard.getByRole("status").getByText(result, { exact: true }).waitFor();
    await phoneCard.getByRole("status").getByText(result, { exact: true }).waitFor();
    assert.equal(dragon()?.uses?.[BREATH] === undefined, settled.outcome === "ready", "a roll of 5 or 6 takes the mark");
    // A second roll from the other device is refused: its card shows Done, not Roll.
    assert.equal(await phoneCard.getByRole("button", { name: "Roll", exact: true }).count(), 0);
    await openPage(phone, phone.url());
    await phone.getByRole("status", { name: "Connected" }).first().waitFor();
    await phoneCard.getByRole("status").getByText(result, { exact: true }).waitFor();
    await shots.take(phone, "cu-b-recharge-after-reload");
    await phoneCard.getByRole("button", { name: "Done", exact: true }).click();
    await phoneCard.waitFor({ state: "detached" });
    assert.equal(await deskCard.count(), 1, "Done hides it on this device alone");
  });

  test("ic2-cu. the turn card's fold leads with its chevron and its Dismiss is the close, their names keep their words: folded on the phone, Show and its count, open, Collapse and Dismiss, and on the desk Dismiss (docs/design/design-v1-icons-2.md 4)", async () => {
    const lead = (button: Locator) => button.evaluate((el) => (el as unknown as { firstElementChild: { tagName: string } | null }).firstElementChild?.tagName.toLowerCase() ?? null);
    const close = async (button: Locator, why: string) => {
      assert.equal((await button.innerText()).trim(), "", `${why} draws no words`);
      assert.equal(await button.locator("svg").count(), 1, `${why} draws the close`);
    };
    const show = alerts(phone, "turn").getByRole("button", { name: `Show ${DRAGON}'s turn`, exact: true });
    await show.waitFor();
    assert.equal(await lead(show), "svg", "the chevron leads the folded line");
    assert.equal(await show.getAttribute("aria-expanded"), "false");
    const count = await show.evaluate((el) => {
      const e = el as unknown as { getAttribute(n: string): string | null; ownerDocument: { getElementById(id: string): { textContent: string | null } | null } };
      return e.ownerDocument.getElementById(e.getAttribute("aria-describedby") ?? "")?.textContent ?? null;
    });
    assert.equal(count, "1 attack, 3 uses", "the count its name leaves out is its description");
    await show.click();
    const collapse = alerts(phone, "turn").getByRole("button", { name: `Collapse ${DRAGON}'s turn`, exact: true });
    await collapse.waitFor();
    assert.equal(await lead(collapse), "svg", "the chevron leads the open card's title");
    assert.equal(await collapse.getAttribute("aria-expanded"), "true");
    await close(alerts(phone, "turn").getByRole("button", { name: `Dismiss ${DRAGON}'s turn`, exact: true }), "the phone's Dismiss");
    await shots.take(phone, "cu-ic2-turn-open-phone");
    await collapse.click();
    await show.waitFor();
    await close(alerts(desk, "turn").getByRole("button", { name: `Dismiss ${DRAGON}'s turn`, exact: true }), "the desk's Dismiss");
  });

  test("cu-b-6. In lair gives the dragon its lair's legendary counts and XP", async () => {
    const tracker = await openTracker(desk);
    const toggle = tracker.getByRole("button", { name: `${DRAGON} options` });
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    // In lair drops a tap while the dragon's block loads, and while its last change waits for the server.
    const lair = tracker.getByRole("switch", { name: /^In lair/ });
    await untilReady(lair, "In lair");
    await lair.click();
    await waitFor("the lair's counts", () => (dragon()?.legendary?.actionsMax === 4 && dragon()?.legendary?.resistMax === 4 ? true : null));
    const m = srd.find((x) => x.srdId === "adult-red-dragon")!;
    assert.equal(dragon()?.xp, m.xpInLair);
    assert.equal(dragon()?.legendary?.resistUsed, 1, "what was used stays used");
    await countShows(tracker, "resist", "3 of 4");
    await untilReady(lair, "In lair");
    await lair.click();
    await waitFor("back to its counts", () => (dragon()?.legendary?.actionsMax === 3 ? true : null));
    assert.equal(dragon()?.xp, m.xp);
  });

  test("cu-b-7. the troll's turn: Regeneration with its Fire noted, Apply heals it, and the next round Skip leaves Reopen on its turn card", async () => {
    await turnTo(namedId("e-troll"));
    const card = desk.getByRole("group", { name: "Regeneration for Troll" });
    await card.getByText("Troll regenerates 15 HP.", { exact: true }).waitFor();
    await card.getByText("Recorded Fire damage may stop Regeneration.", { exact: true }).waitFor();
    await card.getByText("A plain number typed into the HP entry has no damage type, so it is not counted.", { exact: true }).waitFor();
    await shots.take(desk, "cu-b-regeneration");
    const before = troll()!.hp.cur;
    await card.getByRole("button", { name: "Apply", exact: true }).click();
    await waitFor("the troll healed", () => (troll()!.hp.cur === Math.min(troll()!.hp.max, before + 15) ? true : null));
    await card.getByRole("status").getByText("Regenerated 15 HP.", { exact: true }).waitFor();
    await card.getByRole("button", { name: "Done", exact: true }).click();

    await ops.send({ t: "actor.hp", target: { tokenId: run.troll }, change: { kind: "damage", amount: 20, types: ["acid"] } });
    await turnTo(namedId("e-goblin"));
    await turnTo(namedId("e-troll"));
    const again = desk.getByRole("group", { name: "Regeneration for Troll" });
    await again.getByText("Recorded Acid damage may stop Regeneration.", { exact: true }).waitFor();
    await again.getByRole("button", { name: "Skip", exact: true }).click();
    await again.waitFor({ state: "detached" });
    const turn = alerts(desk, "turn");
    await turn.getByText("Regeneration skipped", { exact: true }).waitFor();
    await shots.take(desk, "cu-b-regeneration-skipped");
    await pressSettled();
    await turn.getByRole("button", { name: "Reopen: Regeneration skipped" }).click();
    await desk.getByRole("group", { name: "Regeneration for Troll" }).waitFor();
    await waitFor("Reopen opens it again for every device", () => (troll()!.turnRecord?.settled?.regeneration === undefined ? true : null));
  });

  test("cu-b-8. Thorn at 0 HP: his death save card on Pat's phone and the DM's, settled once by Pat's roll", async () => {
    await ops.send({ t: "actor.hp", target: { characterId: run.thorn }, change: { kind: "damage", amount: 30 } });
    await waitFor("Thorn dying", () => (thorn()?.life === "dying" ? true : null));
    await turnTo(namedId("e-thorn"));
    const card = pat.getByRole("group", { name: "Death save for Thorn" });
    await card.getByText("Thorn is dying. Death save: 0 successes, 0 failures.", { exact: true }).waitFor();
    await desk.getByRole("group", { name: "Death save for Thorn" }).waitFor();
    await shots.take(pat, "cu-b-death-save");
    await card.getByRole("button", { name: "Roll", exact: true }).click();
    const settled = await waitFor("Pat's roll settles it", () => thorn()?.turnRecord?.settled?.deathSave);
    assert.equal(settled.state, "done");
    await card.getByRole("status").getByText(new RegExp(`^Rolled ${settled.total}: `)).waitFor();
    await desk.getByRole("group", { name: "Death save for Thorn" }).getByRole("status").getByText(new RegExp(`^Rolled ${settled.total}: `)).waitFor();
    await shots.take(pat, "cu-b-death-save-rolled");
    // His turn card holds his class resources: folded on a phone, Show opens it, and Rage is used from it.
    const turn = alerts(pat, "turn");
    await turn.getByText("Thorn's turn: 2 uses", { exact: true }).waitFor();
    await turn.getByRole("button", { name: "Show Thorn's turn" }).click();
    await alerts(pat, "turn").getByRole("button", { name: /^Use Rage, 3 of 3 left/ }).click();
    await waitFor("Rage used", () => (deskSocket.state?.characters[run.thorn]?.resources?.find((r) => r.id === "rage")?.used === 1 ? true : null));
    // Rage's words take a second line where Lay on Hands' fit beside a button, so its rows keep one height only with their buttons on a line of their own (lp20-cc-1).
    await measure(pat, alerts(pat, "turn"), "Thorn's turn card with his class resources at 390 x 844 at 100%");
    await alerts(pat, "turn").getByRole("button", { name: /^Use Lay on Hands/ }).click();
    await alerts(pat, "turn").getByRole("textbox", { name: /^Lay on Hands to spend/ }).waitFor();
    await measure(pat, alerts(pat, "turn"), "Thorn's turn card with a pool's amount field at 390 x 844 at 100%");
    await shots.take(pat, "cu-b-thorn-turn-amount");
    await alerts(pat, "turn").getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("cu-b-9. every new screen in line at each size", async () => {
    // The dragon's turn again, with its breath used, for its cards.
    await ops.send({ t: "actor.use", target: { tokenId: run.dragon }, use: { kind: "ability", key: BREATH, name: "Fire Breath", limit: "recharge", max: 1, min: 5, ifReady: true } });
    await turnTo(namedId("e-dragon"));
    for (const [page, cdp, view] of [
      [desk, deskCdp, DESK],
      [desk, deskCdp, { ...DESK, scale: 1.3 }],
      [phone, phoneCdp, PHONE],
      [phone, phoneCdp, { ...PHONE, scale: 1.3 }],
      [phone, phoneCdp, SMALL],
      [phone, phoneCdp, { ...SMALL, scale: 1.3 }],
    ] as const) {
      const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await setUp(page, cdp, view);
      const recharge = page.getByRole("group", { name: `Fire Breath can recharge (5–6). ${DRAGON}` });
      await recharge.waitFor();
      await measure(page, recharge, `the recharge card at ${at}`);
      const turn = alerts(page, "turn");
      await turn.waitFor();
      if ((await turn.getAttribute("data-turn-folded")) !== null) {
        await measure(page, turn, `the folded turn card at ${at}`);
        await turn.getByRole("button", { name: `Show ${DRAGON}'s turn` }).click();
      }
      await measure(page, alerts(page, "turn"), `the turn card at ${at}`);
      await shots.take(page, `cu-b-turn-${view.width}-${Math.round(view.scale * 100)}`);
      // Dismissed on this page alone, so the dragon's token is free for the bar's tap. The next size opens the room again.
      await recharge.getByRole("button", { name: "Dismiss", exact: true }).click();
      await pressSettled();
      await alerts(page, "turn").getByRole("button", { name: `Dismiss ${DRAGON}'s turn` }).click();
      const group = await rowUses(page, DRAGON);
      await measure(page, group, `the row's Uses group at ${at}`);
      await closeSheets(page);
      const drawer = await barUses(page);
      await measure(page, drawer, `the bar's Uses drawer at ${at}`);
      await shots.take(page, `cu-b-drawer-${view.width}-${Math.round(view.scale * 100)}`);
      await closeBar(page);
    }
    assert.deepEqual([...measured].sort(), [
      "Thorn's turn card with a pool's amount field",
      "Thorn's turn card with his class resources",
      "the bar's Uses drawer",
      "the folded turn card",
      "the recharge card",
      "the row's Uses group",
      "the turn card",
    ]);
    assert.deepEqual(sweep, [], "out of line by more than 1 px");
    assert.ok(restoreSeen > 0, "the sweep met a Restore button to check for wrapping");
  });

  test("cu-b-10. a toast on the DM's phone at 390 x 844 starts under a lone turn card, folded and open", async () => {
    await setUp(phone, phoneCdp, PHONE);
    // The dragon's turn from cu-b-9: its recharge card put away on this page, the turn card stands alone.
    const recharge = phone.getByRole("group", { name: `Fire Breath can recharge (5–6). ${DRAGON}` });
    await recharge.waitFor();
    await recharge.getByRole("button", { name: "Dismiss", exact: true }).click();
    await recharge.waitFor({ state: "detached" });
    await alerts(phone, "turn").waitFor();
    assert.equal(await phone.locator("[data-alert]").filter({ visible: true }).count(), 1, "the turn card stands alone");
    const patOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: (await patContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ") });
    try {
      for (const form of ["folded", "open"] as const) {
        if (form === "open") await alerts(phone, "turn").getByRole("button", { name: `Show ${DRAGON}'s turn` }).click();
        await waitFor(`the turn card ${form}`, async () => (((await alerts(phone, "turn").getAttribute("data-turn-folded")) !== null) === (form === "folded") ? true : null));
        const words = `A whisper over the ${form} turn card.`;
        await patOps.send({ t: "log.whisper", to: [deskSocket.you!.memberId], text: words });
        const toast = phone.locator("[data-toast]").filter({ hasText: words }).filter({ visible: true }).first();
        await toast.waitFor();
        const card = await alerts(phone, "turn").boundingBox();
        const box = await toast.boundingBox();
        assert.ok(card && box && box.y >= card.y + card.height, `the toast starts at ${box?.y}, over the ${form} turn card, whose foot is at ${card ? card.y + card.height : "?"}`);
        assert.ok((await toastsUnderCards(phone)) > 0, `no toast stood under the ${form} turn card`);
        await shots.take(phone, `cu-b-toast-under-turn-${form}`);
        await dismissToasts(phone);
      }
    } finally {
      patOps.close();
    }
  });

  test("cu-b-11. on the DM's phone held sideways, a notice or the time-up line stays whole above the dragon's docked bar and the column's fade, with a turn card or a second notice under it, and where the turn band leaves too little under the line, the bar stands beside the column", async () => {
    const bar = phone.getByRole("dialog", { name: `${DRAGON} actions` });
    // The dragon's turn brings its turn card. The goblin's brings none, so there two notices stack alone.
    const cases = [
      { view: SIDEWAYS_HOME_BAR, lead: "notice", turnOf: namedId("e-dragon"), before: namedId("e-thorn") },
      { view: SIDEWAYS_HOME_BAR, lead: "timeUp", turnOf: namedId("e-dragon"), before: namedId("e-thorn") },
      { view: SIDEWAYS_HOME_BAR, lead: "notice", turnOf: namedId("e-goblin"), before: namedId("e-troll") },
      { view: SIDEWAYS, lead: "notice", turnOf: namedId("e-dragon"), before: namedId("e-thorn") },
    ] as const;
    let shown: View | null = null;
    try {
      for (const { view, lead, turnOf, before } of cases) {
        const beside = view === SIDEWAYS;
        const what = `${lead} on ${turnOf}${beside ? ", with the turn band" : ""}`;
        if (shown !== view) await setUp(phone, phoneCdp, view);
        shown = view;
        await turnTo(before);
        // Fire Breath ready, so no recharge card comes: the line is the column's first card, and the turn card the only other.
        if (dragon()?.uses?.[BREATH]) {
          await ops.send({ t: "actor.use", target: { tokenId: run.dragon }, use: { kind: "ability", key: BREATH, name: "Fire Breath", limit: "recharge", max: 1, min: 5 }, back: true });
          await waitFor("Fire Breath ready", () => (dragon()?.uses?.[BREATH] === undefined ? true : null));
        }
        // Effects that end as the turn starts give the DM a notice each. A 4 s turn timer gives the time-up line 4 s into the turn.
        const ending = turnOf === namedId("e-goblin") ? (["blessed", "hasted"] as const) : (["blessed"] as const);
        if (lead === "notice") for (const key of ending) await ops.send({ t: "actor.effect.add", target: { tokenId: run.goblin }, effect: { id: uuidv7(), key, duration: { mode: "turnStart", of: { entryId: turnOf } } } });
        else await ops.send({ t: "room.update", settings: { turnTimerSec: 4 } });
        // The bar opens before the turn, since a notice lasts only 6 s.
        await closeSheets(phone);
        await tapCell(phone, run.bounds, DRAGON_AT);
        await bar.waitFor();
        await turnTo(turnOf);
        const line = alerts(phone, lead).first();
        await line.waitFor({ timeout: 15_000 });
        const next = turnOf === namedId("e-goblin") ? alerts(phone, "notice").nth(1) : alerts(phone, "turn");
        await next.waitFor({ state: "attached" });
        if (turnOf === namedId("e-goblin")) assert.equal(await alerts(phone, "turn").count(), 0, "the goblin's turn brought a turn card");
        // The column takes the bar's place once both are drawn.
        await phone.waitForTimeout(400);
        const box = await line.boundingBox();
        const after = await next.boundingBox();
        const barBox = await bar.boundingBox();
        // How much of the line its column's scroll box cuts off, and where the column's "Scroll for more" fade stands, if it shows.
        const { cut, fade } = await line.evaluate((node) => {
          type Rect = { top: number; bottom: number };
          type El = { getBoundingClientRect(): Rect; parentElement: El | null; querySelectorAll(s: string): ArrayLike<El & { textContent: string | null; childElementCount: number }> };
          const style = (n: El) => (globalThis as unknown as { getComputedStyle(n: El): { overflowY: string } }).getComputedStyle(n);
          const el = node as unknown as El;
          const full = el.getBoundingClientRect().bottom;
          let bottom = full;
          let scroller: El | null = null;
          for (let n = el.parentElement; n; n = n.parentElement) {
            if (style(n).overflowY === "visible") continue;
            scroller ??= n;
            bottom = Math.min(bottom, n.getBoundingClientRect().bottom);
          }
          const label = scroller ? Array.from(scroller.querySelectorAll("div")).find((d) => d.childElementCount === 0 && d.textContent?.trim() === "Scroll for more") : undefined;
          const rect = label?.getBoundingClientRect();
          return { cut: full - bottom, fade: rect ? { top: rect.top, bottom: rect.bottom } : null };
        });
        assert.ok(box && after && barBox, `${what}: no box for the line, the card after it or the bar`);
        const foot = box.y + box.height;
        console.log(`${what}: the line ${box.y}-${foot}, the card after it from ${after.y}, the bar from ${barBox.y}, the fade ${fade ? `${fade.top}-${fade.bottom}` : "not shown"}`);
        if (beside) assert.ok(barBox.x + barBox.width <= box.x, `${what}: the bar at ${JSON.stringify(barBox)} does not stand beside the column at x ${box.x}`);
        else {
          assert.ok(barBox.x < box.x + box.width && barBox.x + barBox.width > box.x, `${what}: the bar at ${JSON.stringify(barBox)} is not docked across the column`);
          assert.ok(foot <= barBox.y, `${what}: the line's foot at ${foot} is under the bar's top at ${barBox.y}`);
        }
        assert.ok(cut <= 1, `${what}: the column cuts ${cut} px off the line`);
        // The fade's whole box at or below the line's foot, so it covers none of its words or its Dismiss (review CCB-ASTRA-08).
        assert.ok(fade === null || fade.top >= foot - 0.5, `${what}: the column's fade at ${fade?.top}-${fade?.bottom} lies over the line, whose foot is at ${foot}`);
        assert.ok(box.y < after.y, `${what}: the line at ${box.y} is not drawn above the card after it at ${after.y}`);
        await measure(phone, line, `${lead} above ${turnOf === namedId("e-goblin") ? "a second notice" : "the turn card"} at 844x390`);
        await shots.take(phone, `cu-b-${lead}-${turnOf}-sideways${beside ? "-band" : ""}`);
        await closeBar(phone);
        if (lead === "timeUp") await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } });
      }
    } finally {
      await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } });
    }
    assert.deepEqual(sweep, [], "out of line by more than 1 px");
  });

  test("cu-b-12. dragons placed in their lair join with In lair on through the group bar's Start a fight and Add to the fight, and the tracker's", async () => {
    const m = srd.find((x) => x.srdId === "adult-red-dragon")!;
    const placed: Actor = { ...srdActor("adult-red-dragon"), legendary: { actionsMax: 4, actionsUsed: 0, resistMax: 4, resistUsed: 0 }, xp: m.xpInLair! };
    for (const [i, id] of run.lair.entries()) {
      await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, visibility: "all", kind: "monster", name: lairName(i), size: "huge", ...LAIR_AT[i]!, disposition: "hostile", actor: { inline: placed } } });
    }
    await ops.send({ t: "encounter.end" });
    await waitFor("no fight", () => (deskSocket.state?.encounter ? null : true));
    await setUp(desk, deskCdp, DESK);

    // The group bar starts a fight with two of them.
    let group = await groupOf(desk, [0, 1]);
    await group.getByRole("button", { name: "Start a fight", exact: true }).click();
    await waitFor("the group bar's start", () => (lairRows().join() === "true,true," ? true : null));
    // The tracker adds the third, selected.
    await deselect(desk);
    await tapCell(desk, run.bounds, lairCell(2));
    await desk.getByRole("dialog", { name: `${lairName(2)} actions` }).waitFor();
    await (await trackerSection(desk, "More creatures")).getByRole("button", { name: `Selected: ${lairName(2)}`, exact: true }).click();
    await waitFor("the tracker's add", () => (lairRows().join() === "true,true,true" ? true : null));
    await shots.take(desk, "cu-b-lair-joins");

    // Again the other way round: the tracker starts it, and the group bar adds.
    await ops.send({ t: "encounter.end" });
    await waitFor("no fight", () => (deskSocket.state?.encounter ? null : true));
    await deselect(desk);
    await tapCell(desk, run.bounds, lairCell(2));
    await desk.getByRole("dialog", { name: `${lairName(2)} actions` }).waitFor();
    await (await trackerSection(desk, "New fight")).getByRole("button", { name: `Selected: ${lairName(2)}`, exact: true }).click();
    await waitFor("the tracker's start", () => (lairRows().join() === ",,true" ? true : null));
    group = await groupOf(desk, [0, 1]);
    await group.getByRole("button", { name: "Add to the fight", exact: true }).click();
    await waitFor("the group bar's add", () => (lairRows().join() === "true,true,true" ? true : null));
    await deselect(desk);
  });

  test("cu-b-13. the Dice panel's X/Day Use with none left says so on a tap, and sends nothing", async () => {
    const m = srd.find((x) => x.srdId === "dretch")!;
    const cloud = limitedUses(m).find((u) => u.kind === "day")!;
    assert.ok(cloud.kind === "day");
    await ops.send({ t: "token.create", token: { id: run.dretch, sceneId: run.sceneId, visibility: "all", kind: "monster", name: "Dretch", size: "small", x: 24, y: 14, disposition: "hostile", actor: { inline: srdActor("dretch") } } });
    for (let i = 0; i < cloud.max; i++) await ops.send({ t: "actor.use", target: { tokenId: run.dretch }, use: { kind: "ability", key: cloud.key, name: cloud.name, limit: "day", max: cloud.max } });
    await waitFor("its uses spent", () => (actorOf(deskSocket.state, run.dretch)?.uses?.[cloud.key]?.used === cloud.max ? true : null));
    await deselect(desk);
    await tapCell(desk, run.bounds, { x: 24, y: 14 });
    const bar = desk.getByRole("dialog", { name: "Dretch actions" });
    await bar.waitFor();
    await bar.getByRole("button", { name: "Roll", exact: true }).click();
    const use = desk.getByRole("button", { name: `Use ${cloud.name}, 0 of ${cloud.max} left` });
    await use.waitFor();
    assert.equal(await use.getAttribute("aria-disabled"), "true");
    const seq = deskSocket.state?.log.length;
    // A real tap, which a chip that is only aria-disabled still takes.
    await use.click({ force: true });
    await desk.getByRole("status").filter({ hasText: "No uses left" }).filter({ visible: true }).first().waitFor();
    await shots.take(desk, "cu-b-day-none-left");
    assert.equal(deskSocket.state?.log.length, seq, "nothing was sent");
    assert.equal(actorOf(deskSocket.state, run.dretch)?.uses?.[cloud.key]?.used, cloud.max);
    await deselect(desk);
  });

  test("cu-b-14. where the SRD's stat blocks did not load, In lair and every join stay off beside the failure's reload", async () => {
    // A third lair dragon out of the fight, for the joins.
    await ops.send({ t: "encounter.remove", entryIds: deskSocket.state!.encounter!.entries.filter((e) => e.tokenId === run.lair[2]).map((e) => e.id) });
    await waitFor("the third out of the fight", () => (lairRows()[2] === null ? true : null));
    const context = await browser.newContext({ viewport: DESK });
    try {
      const page = await context.newPage();
      await page.route(/\/assets\/monsters-[^/]*\.js$/, (route) => route.abort());
      // A third device of the DM's, signed in by the DM link as the phone is (cu-b-1), so its loads count against a session of its own, never the desk's (design 10.4).
      await page.goto(run.dmLink);
      await page.getByRole("button", { name: /Dana the DM/ }).click();
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      const before = JSON.stringify(deskSocket.state?.encounter?.entries);

      const tracker = await openTracker(page);
      const toggle = tracker.getByRole("button", { name: `${lairName(0)} options` });
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      const lair = tracker.getByRole("switch", { name: /^In lair/ });
      await page.getByText("Its stat block did not load. Reload to try again.", { exact: true }).first().waitFor();
      assert.ok(await lair.isDisabled(), "In lair is off while the block is unread");
      const add = await trackerSection(page, "More creatures");
      await add.getByText("The stat blocks did not load. Reload to try again.", { exact: true }).waitFor();
      assert.ok(await add.getByRole("button", { name: /^Everyone here/ }).isDisabled(), "the tracker's join is off");
      // What this changed in the row's options and the tracker's adds: the switch off, and the failure's line with its reload.
      await measure(page, lair, "In lair off with its block not loaded at 1440 x 900 at 100%");
      await measure(page, tracker.getByRole("alert").filter({ hasText: "Its stat block did not load" }), "In lair's failure line at 1440 x 900 at 100%");
      await measure(page, add.getByRole("alert"), "the tracker's join failure line at 1440 x 900 at 100%");
      await shots.take(page, "cu-b-srd-failed-tracker");

      // The third dragon and Thorn, both out of the fight, on the map's left, clear of a bar docked at its right.
      await tapCell(page, run.bounds, lairCell(2));
      const bar = page.getByRole("dialog", { name: `${lairName(2)} actions` });
      await bar.waitFor();
      await bar.getByRole("button", { name: "Multi-select", exact: true }).click();
      await tapCell(page, run.bounds, THORN_AT);
      const group = page.getByRole("dialog", { name: "2 selected tokens" });
      await group.waitFor();
      await group.getByText("The stat blocks did not load. Reload to try again.", { exact: true }).waitFor();
      assert.ok(await group.getByRole("button", { name: "Add to the fight", exact: true }).isDisabled(), "the group bar's join is off");
      await measure(page, group, "the group bar with its blocks not loaded at 1440 x 900 at 100%");
      assert.deepEqual(sweep, [], "out of line by more than 1 px");
      await shots.take(page, "cu-b-srd-failed-group");
      assert.equal(JSON.stringify(deskSocket.state?.encounter?.entries), before, "nothing joined and no In lair changed");
    } finally {
      await context.close();
    }
  });

  test("fu26-a. Previous takes back only the turn: the goblin the DM added on Thorn's turn, the troll's new value and the dragon's In lair stay", async () => {
    await ops.send({ t: "encounter.end" });
    await waitFor("no fight", () => (deskSocket.state?.encounter ? null : true));
    await ops.send({ t: "actor.hp", target: { characterId: run.thorn }, change: { kind: "heal", amount: 30 } });
    await ops.send({
      t: "encounter.start",
      entries: [
        { id: namedId("fu26-dragon"), tokenId: run.dragon, value: 19 },
        { id: namedId("fu26-thorn"), tokenId: run.thornToken, value: 15 },
        { id: namedId("fu26-troll"), tokenId: run.troll, value: 10 },
      ],
    });
    await waitFor("the fight", () => (deskSocket.state?.encounter?.entries.length === 3 ? true : null));
    await turnTo(namedId("fu26-thorn"));
    await ops.send({ t: "encounter.add", entries: [{ id: namedId("fu26-goblin"), tokenId: run.goblin, value: 12 }] });
    await ops.send({ t: "encounter.setValue", entryId: namedId("fu26-troll"), value: 8 });
    const tracker = await openTracker(desk);
    const toggle = tracker.getByRole("button", { name: `${DRAGON} options` });
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await tracker.getByRole("switch", { name: /^In lair/ }).click();
    await waitFor("the lair's counts", () => (dragon()?.legendary?.actionsMax === 4 ? true : null));
    const m = srd.find((x) => x.srdId === "adult-red-dragon")!;

    await desk.locator("[data-round-header]").first().getByRole("button", { name: "Previous turn" }).click();
    await waitFor("the dragon's turn again", () => (deskSocket.state?.encounter?.activeEntryId === namedId("fu26-dragon") ? true : null));
    const rows = (state: RoomState | null) => state?.encounter?.entries.map((e) => `${e.id}:${e.value}${e.inLair ? ":lair" : ""}`);
    const want = [`${namedId("fu26-dragon")}:19:lair`, `${namedId("fu26-thorn")}:15`, `${namedId("fu26-goblin")}:12`, `${namedId("fu26-troll")}:8`];
    assert.deepEqual(rows(deskSocket.state), want);
    assert.equal(deskSocket.state?.encounter?.round, 1);
    assert.equal(dragon()?.legendary?.actionsMax, 4, "the lair's counts stay with the switch");
    assert.equal(dragon()?.xp, m.xpInLair);
    await waitFor("the phone sees the same", () => (phoneSocket.state?.encounter?.activeEntryId === namedId("fu26-dragon") && JSON.stringify(rows(phoneSocket.state)) === JSON.stringify(want) ? true : null));
    await tracker.getByRole("button", { name: "Goblin options" }).waitFor();
    // The options closed, so the shot shows the four rows.
    if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
    await shots.take(desk, "fu26-previous-keeps-the-rows");
  });

  test("cu-b-15. no console errors on any page", () => {
    assert.deepEqual(deskConsole.errors, [], "the desk");
    assert.deepEqual(phoneConsole.errors, [], "the DM's phone");
    assert.deepEqual(patConsole.errors, [], "Pat's page");
  });

  test("mu-a. the dragon's row shows its counts as pips on their title lines, to read only: a most of 1 to 6 as pips at the line's right end and on its buttons' right edge, beside the name where its longest word fits and as one part on the next line where not, and 7 in words, in line at 320 x 568 and 390 x 844 at 130% (docs/design/design-v1-monster-uses.md 3.1)", async () => {
    const before = dragon()!.legendary!;
    const seen: string[] = [];
    try {
      for (const view of [{ ...SMALL, scale: 1.3 }, { ...PHONE, scale: 1.3 }]) {
        const at = `${view.width} x ${view.height} at 130%`;
        await setUp(phone, phoneCdp, view);
        const group = await rowUses(phone, DRAGON);
        for (let max = 1; max <= 7; max++) {
          await ops.send({ t: "token.update", tokenId: run.dragon, patch: { actor: { legendary: { actionsMax: max, actionsUsed: 1, resistMax: max, resistUsed: 0 } } } });
          await countShows(group, "legendary", `${max - 1} of ${max}`);
          await countShows(group, "resist", `${max} of ${max}`);
          assert.equal(await group.locator("[data-use-pips]").count(), 3, "both counts and Fire Breath's state at the right end");
          assert.equal(await group.locator("[data-use-pips] [data-pip]").count(), max > 6 ? 0 : 2 * max, max > 6 ? "words past 6" : "a pip for each use");
          assert.equal(await group.locator("[data-use-pips] button, [data-pips]").count(), 0, "nothing among the pips to tap, and no pips block");
          await titlesInLine(group, `the row at a most of ${max} at ${at}`, seen);
          await measure(phone, group, `the row's counts at a most of ${max} at ${at}`);
          if (max >= 5) {
            await group.locator('[data-use-row="resist"]').scrollIntoViewIfNeeded();
            await shots.take(phone, `mu-row-counts-${max}-${view.width}`);
          }
        }
        await closeSheets(phone);
      }
    } finally {
      await ops.send({ t: "token.update", tokenId: run.dragon, patch: { actor: { legendary: before } } });
    }
    console.log(`mu row counts:\n${seen.join("\n")}`);
    assert.deepEqual(sweep, [], "out of line by more than 1 px");
  });

  test("s1-cu-b. a dying goblin's death save skipped and its turn card dismissed: Uses with Reopen in its bar and its row while the turn lasts, Reopen hands focus to the card it brings back, and both go after Next (D-261024-40, D-261024-43)", async () => {
    await setUp(desk, deskCdp, DESK);
    await ops.send({ t: "room.update", settings: { monstersDieAtZero: false } });
    await ops.send({ t: "actor.hp", target: { tokenId: run.goblin }, change: { kind: "set", cur: 0 } });
    await waitFor("the goblin dying", () => (actorOf(deskSocket.state, run.goblin)?.life === "dying" ? true : null));
    const GOBLIN_AT = { x: 22, y: 5 };
    const goblinBar = desk.getByRole("dialog", { name: "Goblin actions" });
    const openDrawer = async () => {
      await deselect(desk);
      await tapCell(desk, run.bounds, GOBLIN_AT);
      await goblinBar.waitFor();
      const uses = await barControl(goblinBar, "Uses");
      await waitFor("the goblin's Uses ready", async () => ((await uses.isEnabled()) ? true : null));
      if ((await uses.getAttribute("aria-pressed")) !== "true") await uses.click();
      const drawer = goblinBar.locator("[data-uses-drawer]");
      await drawer.waitFor();
      return drawer;
    };
    const skip = async () => {
      const card = desk.getByRole("group", { name: "Death save for Goblin" });
      await card.getByRole("button", { name: "Skip", exact: true }).click();
      await waitFor("skipped for every device", () => (actorOf(deskSocket.state, run.goblin)?.turnRecord?.settled?.deathSave?.state === "skipped" ? true : null));
      await card.waitFor({ state: "detached" });
    };
    try {
      await turnTo(namedId("fu26-goblin"));
      await skip();
      // Dismissed on this device, the turn card takes its Reopen with it: the bar and the row still hold one.
      const turn = alerts(desk, "turn");
      await turn.getByText("Death save skipped", { exact: true }).waitFor();
      await pressSettled();
      await turn.getByRole("button", { name: "Dismiss Goblin's turn" }).click();
      await turn.waitFor({ state: "detached" });
      const drawer = await openDrawer();
      await drawer.getByText("Death save skipped", { exact: true }).waitFor();
      await measure(desk, drawer, "the goblin's drawer with its skipped death save at 1440 x 900 at 100%");
      await shots.take(desk, "s1-cu-skipped-drawer");
      await goblinBar.getByRole("button", { name: "Close", exact: true }).first().click();
      await goblinBar.waitFor({ state: "detached" });
      const group = await rowUses(desk, "Goblin");
      await group.getByRole("button", { name: "Reopen: Death save skipped" }).waitFor();
      await measure(desk, group, "the goblin's row Uses with its skipped death save at 1440 x 900 at 100%");
      await shots.take(desk, "s1-cu-skipped-row");

      // Reopen by keyboard from the drawer, its only button: the list goes with it, and focus goes to the card it brought back.
      const again = await openDrawer();
      await again.getByRole("button", { name: "Reopen: Death save skipped" }).focus();
      await desk.keyboard.press("Enter");
      const card = desk.getByRole("group", { name: "Death save for Goblin" });
      await card.waitFor();
      await waitFor("focus in the reopened card", async () => ((await card.evaluate((el) => el.contains(el.ownerDocument.activeElement))) ? true : null), 3_000);
      await waitFor("the Uses button gone with its list", async () => ((await goblinBar.getByRole("button", { name: "Uses", exact: true }).count()) === 0 ? true : null));

      // Skipped again, then Next: its record is no longer current, so the row and the bar hold no Uses.
      await skip();
      await turnTo(namedId("fu26-troll"));
      const tracker = await openTracker(desk);
      const toggle = tracker.getByRole("button", { name: "Goblin options" });
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      await tracker.getByRole("switch", { name: /^Row hidden from players/ }).first().waitFor();
      assert.equal(await tracker.locator('[data-uses-group][aria-label="Goblin\'s uses"]').count(), 0, "the row's Uses went with the turn");
      await toggle.click();
      // From its row's own button: the troll's turn brings cards that may stand over the goblin's cell.
      await deselect(desk);
      await tracker.getByRole("button", { name: /^Goblin\. Show it on the map/ }).click();
      await goblinBar.waitFor();
      await expandBar(goblinBar);
      assert.equal(await goblinBar.getByRole("button", { name: "Uses", exact: true }).count(), 0, "the bar's Uses went with the turn");
    } finally {
      await deselect(desk);
      await ops.send({ t: "actor.hp", target: { tokenId: run.goblin }, change: { kind: "set", cur: 7 } });
      await ops.send({ t: "room.update", settings: { monstersDieAtZero: true } });
    }
    assert.deepEqual(sweep, [], "out of line by more than 1 px");
  });

  test("s1-cu-z. no console errors after the s1 steps", () => {
    assert.deepEqual(deskConsole.errors, [], "the desk");
    assert.deepEqual(phoneConsole.errors, [], "the DM's phone");
    assert.deepEqual(patConsole.errors, [], "Pat's page");
  });

  test("s2-cu-a. the DM on the dragon's Token panel: Combat runs Hit Points, Conditions, Uses with Fiery Rays and its counts as pips, Reaction, Range rings and Rest; its Uses waits under Loading the uses while the block loads; Fiery Rays from there spends a Legendary Action the row and the bar's drawer show; counts of 3, 6 and 7 at 320 x 568 and 390 x 844 at 130%; and Combat in line, with its heights (docs/design/design-v1-token-sections.md 3, docs/design/design-v1-monster-uses.md 3.1)", async () => {
    const before = dragon()!.legendary!;
    const seen: string[] = [];
    try {
      // The SRD chunk waits, so the panel's Uses holds the list's loading line before the dragon's block lists its rows.
      await desk.route(/\/assets\/monsters-[^/]*\.js$/, async (route) => {
        await new Promise((r) => setTimeout(r, 8_000));
        await route.continue();
      });
      await setUp(desk, deskCdp, DESK);
      let panel = await creaturePanel(desk, DRAGON, DRAGON_AT);
      const uses = sectionIn(panel, "Uses");
      await uses.getByText("Loading the uses…", { exact: true }).waitFor();
      await uses.scrollIntoViewIfNeeded();
      await shots.take(desk, "s2-cu-dragon-uses-loading");
      await uses.getByRole("button", { name: /^Use Fiery Rays, Legendary Action, / }).waitFor();
      await uses.getByText("Loading the uses…", { exact: true }).waitFor({ state: "detached" });
      await desk.unroute(/\/assets\/monsters-[^/]*\.js$/);
      assert.deepEqual(await combatSections(panel), ["Hit Points", "Conditions", "Uses", "Reaction", "Range rings", "Rest"]);
      assert.ok((await uses.locator("[data-use-pips] [data-pip]").count()) > 0, "its counts as pips on their rows");
      assert.equal(await uses.locator("[data-pips]").count(), 0, "no pips block under the list");
      await uses.scrollIntoViewIfNeeded();
      await shots.take(desk, "s2-cu-dragon-combat");

      // Fiery Rays from the panel spends a Legendary Action, which the panel's pips, the row's and the bar's drawer's read too.
      const spent = dragon()!.legendary!.actionsUsed;
      await uses.getByRole("button", { name: /^Use Fiery Rays, Legendary Action, / }).click();
      await waitFor("a pip spent", () => (dragon()?.legendary?.actionsUsed === spent + 1 ? true : null));
      const max = dragon()!.legendary!.actionsMax;
      const left = `${max - spent - 1} of ${max}`;
      await countShows(uses, "legendary", left);
      const drawer = await barUses(desk);
      await countShows(drawer, "legendary", left);
      await closeBar(desk);
      const row = await rowUses(desk, DRAGON);
      await countShows(row, "legendary", left);
      await closeSheets(desk);
      // Restore from the panel frees Fiery Rays for the steps after.
      panel = await creaturePanel(desk, DRAGON, DRAGON_AT);
      await sectionIn(panel, "Uses").getByRole("button", { name: "Restore one Legendary Action", exact: true }).click();
      await waitFor("the pip back", () => (dragon()?.legendary?.actionsUsed === spent ? true : null));

      // A phone's column folds the troll's open Regeneration into a row over the dragon's cells, so it is settled first.
      await ops.send({ t: "actor.prompt", target: { tokenId: run.troll }, record: troll()!.turnRecord!.id, what: "regeneration", state: "skipped" });
      await waitFor("the troll's Regeneration skipped", () => (troll()?.turnRecord?.settled?.regeneration?.state === "skipped" ? true : null));

      // Combat open, and folded with its summary, at the three sizes the design measured.
      for (const view of [{ width: 1280, height: 800, scale: 1 }, { ...PHONE, scale: 1.3 }, { ...SMALL, scale: 1.3 }]) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(desk, deskCdp, view);
        await dismissTurnCard(desk);
        panel = await creaturePanel(desk, DRAGON, DRAGON_AT);
        await sectionIn(panel, "Uses").getByRole("button", { name: /^Use Fiery Rays/ }).waitFor();
        const combat = groupIn(panel, "Combat");
        const open = await combat.boundingBox();
        assert.ok(open, "Combat drawn");
        await measure(desk, sectionIn(panel, "Uses"), `the dragon's panel Uses at ${at}`);
        await measure(desk, sectionIn(panel, "Reaction"), `the dragon's panel Reaction at ${at}`);
        await measure(desk, combat, `the dragon's Combat at ${at}`);
        await panel.getByRole("button", { name: "Combat", exact: true }).click();
        await sectionIn(panel, "Uses").waitFor({ state: "detached" });
        const folded = await foldedSummary(panel, "Combat");
        seen.push(`${at}: Combat ${Math.round(open.height)} px open, ${Math.round(folded.row)} px folded, summary "${folded.text}" in ${Math.round(folded.width)} of ${Math.round(folded.needs)} px${folded.cut ? ", cut" : ""}, its floor ${Math.round(folded.floor)} px`);
        assert.ok(folded.width >= folded.floor - 0.5, `${at}: the summary under its 4em floor`);
        await measure(desk, groupIn(panel, "Combat"), `the dragon's Combat folded at ${at}`);
        await shots.take(desk, `s2-cu-dragon-combat-folded-${view.width}-${Math.round(view.scale * 100)}`);
        await panel.getByRole("button", { name: "Combat", exact: true }).click();
        await sectionIn(panel, "Uses").waitFor();
      }

      // The panel's counts at a most of 3, 6 and 7: pips at the title line's right end, beside the name where they fit, and words past 6.
      for (const view of [{ ...SMALL, scale: 1.3 }, { ...PHONE, scale: 1.3 }]) {
        const at = `${view.width} x ${view.height} at 130%`;
        await setUp(desk, deskCdp, view);
        await dismissTurnCard(desk);
        panel = await creaturePanel(desk, DRAGON, DRAGON_AT);
        const list = sectionIn(panel, "Uses");
        for (const most of [3, 6, 7]) {
          await ops.send({ t: "token.update", tokenId: run.dragon, patch: { actor: { legendary: { actionsMax: most, actionsUsed: 1, resistMax: most, resistUsed: 0 } } } });
          await countShows(list, "legendary", `${most - 1} of ${most}`);
          await countShows(list, "resist", `${most} of ${most}`);
          await titlesInLine(list, `the panel at a most of ${most} at ${at}`, seen);
          await measure(desk, list, `the panel's counts at a most of ${most} at ${at}`);
          await list.scrollIntoViewIfNeeded();
          await shots.take(desk, `mu-panel-counts-${most}-${view.width}`);
        }
      }
    } finally {
      await desk.unroute(/\/assets\/monsters-[^/]*\.js$/).catch(() => {});
      await ops.send({ t: "token.update", tokenId: run.dragon, patch: { actor: { legendary: before } } });
      await setUp(desk, deskCdp, DESK);
    }
    console.log(`s2 Combat:\n${seen.join("\n")}`);
    assert.deepEqual(sweep, [], "out of line by more than 1 px");
  });

  test("s2-cu-b. a dying goblin's death save skipped with its cards dismissed on the desk: its Token panel's Uses holds Reopen, which by keyboard leaves focus on Combat's fold as the list goes with nothing else to take it, and Uses goes after Next (D-261024-40, D-261024-43, S1-NOTE-1)", async () => {
    await setUp(desk, deskCdp, DESK);
    await ops.send({ t: "room.update", settings: { monstersDieAtZero: false } });
    await ops.send({ t: "actor.hp", target: { tokenId: run.goblin }, change: { kind: "set", cur: 0 } });
    await waitFor("the goblin dying", () => (actorOf(deskSocket.state, run.goblin)?.life === "dying" ? true : null));
    const GOBLIN_AT = { x: 22, y: 5 };
    try {
      await turnTo(namedId("fu26-goblin"));
      // The desk puts both cards away, the death save's among them, so a Reopen brings back no card here.
      const save = desk.getByRole("group", { name: "Death save for Goblin" });
      await save.getByRole("button", { name: "Dismiss", exact: true }).click();
      await save.waitFor({ state: "detached" });
      const record = actorOf(deskSocket.state, run.goblin)!.turnRecord!.id;
      await ops.send({ t: "actor.prompt", target: { tokenId: run.goblin }, record, what: "deathSave", state: "skipped" });
      await waitFor("skipped for every device", () => (actorOf(deskSocket.state, run.goblin)?.turnRecord?.settled?.deathSave?.state === "skipped" ? true : null));
      // The skipped save is the goblin's turn card's one row, so the card comes with it.
      const turn = alerts(desk, "turn");
      await turn.getByText("Death save skipped", { exact: true }).waitFor();
      await pressSettled();
      await turn.getByRole("button", { name: "Dismiss Goblin's turn" }).click();
      await turn.waitFor({ state: "detached" });

      const panel = await creaturePanel(desk, "Goblin", GOBLIN_AT);
      const uses = sectionIn(panel, "Uses");
      await uses.getByText("Death save skipped", { exact: true }).waitFor();
      assert.deepEqual(await combatSections(panel), ["Hit Points", "Conditions", "Uses", "Reaction", "Range rings", "Rest"]);
      await measure(desk, uses, "the goblin's panel Uses with its skipped death save at 1440 x 900 at 100%");
      await shots.take(desk, "s2-cu-skipped-panel");

      await uses.getByRole("button", { name: "Reopen: Death save skipped" }).focus();
      await desk.keyboard.press("Enter");
      await waitFor("open again", () => (actorOf(deskSocket.state, run.goblin)?.turnRecord?.settled?.deathSave === undefined ? true : null));
      await uses.waitFor({ state: "detached" });
      assert.equal(await save.count(), 0, "no card here: the desk dismissed it");
      const fold = panel.getByRole("button", { name: "Combat", exact: true });
      await waitFor("focus on Combat's fold", async () => ((await fold.evaluate((el) => el === el.ownerDocument.activeElement)) ? true : null), 3_000).catch(async () =>
        assert.fail(`focus is on ${await desk.evaluate(() => (globalThis as unknown as { document: { activeElement: { tagName: string } | null } }).document.activeElement?.tagName ?? "nothing")}, not Combat's fold`),
      );
      assert.equal(await fold.getAttribute("aria-expanded"), "true", "Combat stays open");

      // Skipped again, then Next: the record is no longer current, and the panel's Uses goes.
      await ops.send({ t: "actor.prompt", target: { tokenId: run.goblin }, record, what: "deathSave", state: "skipped" });
      await uses.getByText("Death save skipped", { exact: true }).waitFor();
      await turnTo(namedId("fu26-troll"));
      await uses.waitFor({ state: "detached" });
      assert.deepEqual(await combatSections(panel), ["Hit Points", "Conditions", "Reaction", "Range rings", "Rest"]);
    } finally {
      await deselect(desk);
      await ops.send({ t: "actor.hp", target: { tokenId: run.goblin }, change: { kind: "set", cur: 7 } });
      await ops.send({ t: "room.update", settings: { monstersDieAtZero: true } });
    }
    assert.deepEqual(sweep, [], "out of line by more than 1 px");
  });

  test("mu-b. Restore is the hand correction: off while full and saying why on a tap, keeping its focus after the last restore; on another creature's turn it frees a spent Fiery Rays first, as before, and Undo takes back exactly the mis-tap; on the dragon's own turn it gives back one (docs/design/design-v1-monster-uses.md 3.3)", async () => {
    await setUp(desk, deskCdp, DESK);
    // The dragon's turn starts with its actions back and its marks gone, then another creature's turn lets it take them.
    await turnTo(namedId("fu26-dragon"));
    await turnTo(namedId("fu26-thorn"));
    await ops.send({ t: "token.update", tokenId: run.dragon, patch: { actor: { legendary: { ...dragon()!.legendary!, actionsUsed: 0, resistUsed: 0 } } } });
    const panel = await creaturePanel(desk, DRAGON, DRAGON_AT);
    const uses = sectionIn(panel, "Uses");
    const resist = uses.locator('[data-use-row="resist"]');
    const restoreResist = resist.getByRole("button", { name: "Restore one Legendary Resistance", exact: true });
    await countShows(uses, "resist", "4 of 4");
    assert.equal(await restoreResist.getAttribute("aria-disabled"), "true", "off while full");
    // Off, it keeps its tap, which says why: Playwright takes aria-disabled for disabled, so the tap is forced.
    await restoreResist.click({ force: true });
    await uses.getByRole("status").getByText("Legendary Resistance is full.", { exact: true }).waitFor();
    await shots.take(desk, "mu-restore-full");

    // Spent, then restored by keyboard: Restore turns off and keeps the focus, since it stays where it was.
    await resist.getByRole("button", { name: /^Use Legendary Resistance/ }).click();
    await waitFor("a Resistance spent", () => (dragon()?.legendary?.resistUsed === 1 ? true : null));
    await waitFor("Restore on", async () => ((await restoreResist.getAttribute("aria-disabled")) === null ? true : null));
    await restoreResist.focus();
    await desk.keyboard.press("Enter");
    await waitFor("the Resistance back", () => (dragon()?.legendary?.resistUsed === 0 ? true : null));
    // The count the old pips wrote, now with its line in the log, which the pips never wrote.
    await waitFor("the restore's log line", () => (useLines(deskSocket.state).some((l) => l.what === "resist" && l.back === true && l.left === 4 && l.max === 4) ? true : null));
    await waitFor("Restore off", async () => ((await restoreResist.getAttribute("aria-disabled")) === "true" ? true : null));
    // A focus hand-off would move focus within a few frames of the answer, so it is read after them.
    await desk.waitForTimeout(500);
    assert.ok(await restoreResist.evaluate((el) => el === el.ownerDocument.activeElement), "focus stays on Restore");

    // Fiery Rays taken, then Pounce mis-tapped: Restore frees Fiery Rays, as before, and Undo takes back exactly what was pressed.
    const actions = uses.locator('[data-use-row="legendary"]');
    const RAYS = "legendaryActions:fiery-rays";
    await actions.getByRole("button", { name: /^Use Fiery Rays, Legendary Action, / }).click();
    await waitFor("Fiery Rays spent", () => (dragon()?.uses?.[RAYS]?.kind === "turn" && dragon()?.legendary?.actionsUsed === 1 ? true : null));
    await actions.getByRole("button", { name: /^Use Pounce, Legendary Action, / }).click();
    await waitFor("Pounce spent", () => (dragon()?.legendary?.actionsUsed === 2 ? true : null));
    await countShows(uses, "legendary", "2 of 4");
    await actions.getByRole("button", { name: "Restore one Legendary Action", exact: true }).click();
    await waitFor("Fiery Rays freed", () => (dragon()?.uses?.[RAYS] === undefined && dragon()?.legendary?.actionsUsed === 1 ? true : null));
    assert.equal(await actions.getByRole("button", { name: /^Use Fiery Rays/ }).getAttribute("aria-disabled"), null, "Fiery Rays can be taken again");
    await desk.keyboard.press("Control+z");
    await waitFor("the Restore taken back", () => (dragon()?.uses?.[RAYS]?.kind === "turn" && dragon()?.legendary?.actionsUsed === 2 ? true : null));
    await desk.keyboard.press("Control+z");
    await waitFor("Pounce taken back, Fiery Rays still spent", () => (dragon()?.uses?.[RAYS]?.kind === "turn" && dragon()?.legendary?.actionsUsed === 1 ? true : null));
    await countShows(uses, "legendary", "3 of 4");
    assert.equal(await actions.getByRole("button", { name: /^Use Fiery Rays/ }).getAttribute("aria-disabled"), "true", "Fiery Rays waits for the dragon's turn again");

    // On its own turn its actions are off, and Restore still corrects a count set by hand, one at a time (MU-OPUS-09).
    await turnTo(namedId("fu26-dragon"));
    await ops.send({ t: "token.update", tokenId: run.dragon, patch: { actor: { legendary: { ...dragon()!.legendary!, actionsUsed: 1 } } } });
    await countShows(uses, "legendary", "3 of 4");
    assert.equal(await actions.getByRole("button", { name: /^Use Pounce/ }).getAttribute("aria-disabled"), "true", "no legendary action on its own turn");
    const back = actions.getByRole("button", { name: "Restore one Legendary Action", exact: true });
    assert.equal(await back.getAttribute("aria-disabled"), null, "Restore on");
    await back.click();
    await waitFor("one back on its own turn", () => (dragon()?.legendary?.actionsUsed === 0 ? true : null));
    await countShows(uses, "legendary", "4 of 4");
    assert.equal(await back.getAttribute("aria-disabled"), "true", "and off once full");
    await shots.take(desk, "mu-restore-own-turn");
    await closeSheets(desk);
    await deselect(desk);
  });

  test("mu-c. Pat, lent an Aboleth in the fight, reads its rows as the DM does: its counts as pips, with Use and Restore, and his Restore lands (docs/design/design-v1-monster-uses.md 3.5)", async () => {
    await ops.send({ t: "token.create", token: { id: run.aboleth, sceneId: run.sceneId, visibility: "all", kind: "monster", name: "Aboleth", size: "large", x: ABOLETH_AT.x, y: ABOLETH_AT.y, disposition: "hostile", ownerIds: [run.patId], actor: { inline: srdActor("aboleth") } } });
    await ops.send({ t: "token.create", token: { id: run.tarrasque, sceneId: run.sceneId, visibility: "all", kind: "monster", name: "Tarrasque", size: "gargantuan", x: TARRASQUE_AT.x, y: TARRASQUE_AT.y, disposition: "hostile", actor: { inline: srdActor("tarrasque") } } });
    await ops.send({ t: "encounter.add", entries: [{ id: namedId("mu-aboleth"), tokenId: run.aboleth, value: 6 }, { id: namedId("mu-tarrasque"), tokenId: run.tarrasque, value: 4 }] });
    await waitFor("both in the fight", () => (deskSocket.state?.encounter?.entries.length === 6 ? true : null));
    const blockOf = (id: string) => limitedUses(srd.find((x) => x.srdId === id)! as never);
    const lash = blockOf("aboleth").find((u) => u.name === "Lash")!;
    const dominate = blockOf("aboleth").find((u) => u.name === "Dominate Mind")!;
    assert.ok(lash.kind === "legendary" && dominate.kind === "day");
    // The dragon acts now, so the Aboleth may take a Legendary Action.
    await ops.send({ t: "actor.use", target: { tokenId: run.aboleth }, use: { kind: "resist" } });
    await ops.send({ t: "actor.use", target: { tokenId: run.aboleth }, use: { kind: "legendary", cost: 1, key: lash.key, name: lash.name } });
    await ops.send({ t: "actor.use", target: { tokenId: run.aboleth }, use: { kind: "ability", key: dominate.key, name: dominate.name, limit: "day", max: dominate.max } });
    await ops.send({ t: "actor.use", target: { tokenId: run.tarrasque }, use: { kind: "resist" } });
    await waitFor("the uses spent", () => (actorOf(deskSocket.state, run.aboleth)?.uses?.[dominate.key] && actorOf(deskSocket.state, run.tarrasque)?.legendary?.resistUsed === 1 ? true : null));

    await setUp(pat, patCdp, PHONE);
    const panel = await creaturePanel(pat, "Aboleth", { x: ABOLETH_AT.x + 1, y: ABOLETH_AT.y + 1 });
    const uses = sectionIn(panel, "Uses");
    await countShows(uses, "resist", "2 of 3");
    await countShows(uses, "legendary", "2 of 3");
    await countShows(uses, "ability", "1 of 2");
    for (const name of ["Use Legendary Resistance, 2 left", "Restore one Legendary Resistance", "Restore one Legendary Action", "Restore one use of Dominate Mind"]) {
      assert.equal(await uses.getByRole("button", { name, exact: true }).getAttribute("aria-disabled"), null, `${name} on`);
    }
    await uses.scrollIntoViewIfNeeded();
    await measure(pat, uses, "the Aboleth's panel Uses for Pat at 390 x 844 at 100%");
    await shots.take(pat, "mu-pat-aboleth-uses");
    await uses.getByRole("button", { name: "Restore one Legendary Resistance", exact: true }).click();
    await waitFor("Pat's Restore lands", () => (actorOf(deskSocket.state, run.aboleth)?.legendary?.resistUsed === 0 ? true : null));
    await countShows(uses, "resist", "3 of 3");
    await closeSheets(pat);
    await deselect(pat);
    await pat.goto("about:blank");
  });

  test("mu-d. every Uses title line in line at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%: the Aboleth's, the dragon's, the Tarrasque's 6 and Thorn's class resources (a count over 6 and a pool, in words at the right end) in their Token panels, and the Tarrasque's, the Aboleth's and Thorn's with Rage at 6 in their tracker rows, and at 320 x 568 at 130% Thorn's turn card and his bar's Uses drawer with Lay on Hands on Pat's phone (docs/design/design-v1-monster-uses.md 3.1, 3.7, XOFY-OPUS-03)", async () => {
    const resources = deskSocket.state!.characters[run.thorn]!.resources!;
    const legendary = dragon()!.legendary!;
    const seen: string[] = [];
    try {
      // Second Wind and Action Surge as a fighter has them, beside Rage and Lay on Hands. Rage at 6 is a short name beside 6 pips.
      await ops.send({
        t: "character.update",
        characterId: run.thorn,
        patch: {
          resources: [
            { id: "rage", name: "Rage", max: 6, used: 1, reset: "shortOne" },
            { id: "sw", name: "Second Wind", max: 3, used: 1, reset: "shortOne" },
            { id: "as", name: "Action Surge", max: 1, used: 0, reset: "short" },
            { id: "loh", name: "Lay on Hands", max: 25, used: 5, reset: "long", pool: true },
            { id: "sd", name: "Superiority Dice", max: 8, used: 2, reset: "short" },
            { id: "fp", name: "Focus Points", max: 5, used: 1, reset: "short", pool: true },
          ],
        },
      });
      // The dragon's counts past 6 stand in words, the monster rows' own, beside Thorn's.
      await ops.send({ t: "token.update", tokenId: run.dragon, patch: { actor: { legendary: { actionsMax: 7, actionsUsed: 1, resistMax: 7, resistUsed: 0 } } } });
      await turnTo(namedId("fu26-thorn"));
      for (const view of [DESK, { ...DESK, scale: 1.3 }, PHONE, { ...PHONE, scale: 1.3 }, SMALL, { ...SMALL, scale: 1.3 }]) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        const tag = `${view.width}-${Math.round(view.scale * 100)}`;
        await setUp(desk, deskCdp, view);
        if (view.width === SMALL.width && view.scale === 1.3) {
          // The narrowest line Thorn's uses take beyond panels and rows, on Pat's phone, whose turn card holds them: the card, open, and his bar's drawer, Lay on Hands' pool in words in each (XOFY-OPUS-03).
          // Mu-c left his page blank, where the interface size cannot be stored, so it opens on the app first.
          await pat.goto(server.origin);
          await setUp(pat, patCdp, view);
          const turn = alerts(pat, "turn");
          await turn.waitFor();
          const show = turn.getByRole("button", { name: "Show Thorn's turn" });
          if (await show.isVisible()) await show.click();
          const card = alerts(pat, "turn");
          await card.locator("[data-use-pips]").first().waitFor();
          await titlesInLine(card, `Thorn's turn card at ${at}`, seen, ["Lay on Hands"]);
          await measure(pat, card, `Thorn's turn card at ${at}`);
          await shots.take(pat, `mu-turn-thorn-${tag}`);
          await dismissTurnCard(pat);
          const drawer = await barUses(pat, "Thorn", THORN_AT);
          await drawer.locator("[data-use-pips]").first().waitFor();
          await titlesInLine(drawer, `Thorn's bar drawer at ${at}`, seen, ["Lay on Hands"]);
          await measure(pat, drawer, `Thorn's bar drawer at ${at}`);
          await shots.take(pat, `mu-drawer-thorn-${tag}`);
          await closeBar(pat, "Thorn");
          // Off the room again, as mu-c left it, so his page loads nothing while the desk's sizes run.
          await pat.goto("about:blank");
        }
        for (const [name, cell] of [
          ["Aboleth", { x: ABOLETH_AT.x + 1, y: ABOLETH_AT.y + 1 }],
          [DRAGON, DRAGON_AT],
          ["Tarrasque", { x: TARRASQUE_AT.x + 1, y: TARRASQUE_AT.y + 1 }],
          ["Thorn", THORN_AT],
        ] as const) {
          const panel = await creaturePanel(desk, name, cell);
          const uses = sectionIn(panel, "Uses");
          await uses.locator("[data-use-pips]").first().waitFor();
          await uses.scrollIntoViewIfNeeded();
          await titlesInLine(uses, `${name}'s panel at ${at}`, seen, EXPECTED_TITLES[name]);
          await measure(desk, uses, `${name}'s panel Uses at ${at}`);
          await shots.take(desk, `mu-panel-${name.split(" ").pop()!.toLowerCase()}-${tag}`);
        }
        await closeSheets(desk);
        await deselect(desk);
        for (const name of ["Tarrasque", "Aboleth", "Thorn"]) {
          const group = await rowUses(desk, name);
          await group.scrollIntoViewIfNeeded();
          await titlesInLine(group, `${name}'s row at ${at}`, seen, EXPECTED_TITLES[name]);
          await measure(desk, group, `${name}'s row Uses at ${at}`);
          await shots.take(desk, `mu-row-${name.toLowerCase()}-${tag}`);
          await closeSheets(desk);
        }
      }
    } finally {
      await ops.send({ t: "character.update", characterId: run.thorn, patch: { resources } });
      await ops.send({ t: "token.update", tokenId: run.dragon, patch: { actor: { legendary } } });
      await setUp(desk, deskCdp, DESK);
    }
    console.log(`mu title lines:\n${seen.join("\n")}`);
    assert.deepEqual(sweep, [], "out of line by more than 1 px");
  });

  test("lair46-a. a line ticked In its lair for a block with lair actions alone, placed with no fight on, joins the fight the tracker's New fight begins with In lair on, and the Monsters place card offers the box too, each in line at every size (LAIR-TICK-CARRY)", async () => {
    const keeper = uuidv7();
    const from = sweep.length;
    await ops.send({ t: "monster.create", monster: { id: keeper, ...blockOf(customMonster(keeper, { name: "Crypt Keeper", traits: [{ name: "Lair Actions", text: "On initiative count 20, the dead stir." }] })) } });
    await waitFor("the room's monster", () => deskSocket.state?.monsters?.[keeper] ?? null);
    await ops.send({ t: "encounter.end" });
    await waitFor("no fight", () => (deskSocket.state?.encounter ? null : true));
    await setUp(desk, deskCdp, DESK);
    await closeSheets(desk);
    await deselect(desk);

    // The place card offers In its lair for lair actions alone, saying what it does.
    const card = await keeperCard(desk);
    assert.equal(await described(card.getByRole("checkbox", { name: "In its lair", exact: true })), LAIR_ACTIONS_HELP);
    await desk.getByRole("button", { name: "Back to Monsters", exact: true }).click();

    // A new encounter's line offers it too: ticked, saved and placed with no fight on.
    const encounters = await panelOf(desk, "Encounters");
    await encounters.getByRole("button", { name: "New encounter", exact: true }).click();
    await encounters.getByRole("textbox", { name: "Encounter name" }).fill("Crypt");
    await encounters.getByRole("button", { name: "Add one Crypt Keeper" }).click();
    const tick = encounters.getByRole("checkbox", { name: "In its lair", exact: true });
    assert.equal(await described(tick), LAIR_ACTIONS_HELP);
    await tick.check();
    await encounters.getByRole("button", { name: "Save encounter", exact: true }).click();
    await waitFor("the encounter saved in its lair", () => (Object.values(deskSocket.state?.savedEncounters ?? {}).find((e) => e.name === "Crypt")?.monsters[0]?.inLair === true ? true : null));
    await shots.take(desk, "lair46-a-line");
    await encounters.getByRole("button", { name: "Place in the middle of the view", exact: true }).click();
    const placed = await waitFor("the keeper placed", () => Object.values(deskSocket.state?.tokens ?? {}).find((t) => t.name === "Crypt Keeper") ?? null);
    assert.equal(actorOf(deskSocket.state, placed.id)?.inLair, true, "the token keeps the tick");
    assert.equal(deskSocket.state?.encounter, null, "no fight to join yet");
    assert.equal(patSocket.state?.tokens[placed.id] !== undefined && "inLair" in ((patSocket.state.tokens[placed.id]!.actor as { inline?: object }).inline ?? {}), false, "Pat's copy holds no tick");

    // The tracker's New fight with the selected keeper: its row has In lair on, though its block's counts say nothing of a lair.
    await (await trackerSection(desk, "New fight")).getByRole("button", { name: "Selected: Crypt Keeper", exact: true }).click();
    await waitFor("the keeper's row in its lair", () => (deskSocket.state?.encounter?.entries.find((e) => e.tokenId === placed.id)?.inLair === true ? true : null));
    await shots.take(desk, "lair46-a-row");

    // The place card and the line, each with its box, in line at every size.
    for (const view of [DESK, PHONE, SMALL]) {
      for (const scale of [1, 1.3]) {
        const at = `${view.width} x ${view.height} at ${Math.round(scale * 100)}%`;
        await setUp(desk, deskCdp, { ...view, scale });
        await closeSheets(desk);
        await deselect(desk);
        const shown = await keeperCard(desk);
        const box = shown.getByRole("checkbox", { name: "In its lair", exact: true });
        await box.scrollIntoViewIfNeeded();
        // The card itself, from its CR line to Place on the map, as the sweep measures a place card's rows.
        await measure(desk, box.locator("xpath=ancestor::div[.//button[starts-with(normalize-space(.), 'Place')]][1]"), `lair46 place card at ${at}`);
        await desk.getByRole("button", { name: "Back to Monsters", exact: true }).click();
        const panel = await panelOf(desk, "Encounters");
        await panel.getByRole("button", { name: /^Crypt/ }).first().click();
        const line = panel.getByRole("checkbox", { name: "In its lair", exact: true }).locator("xpath=ancestor::div[.//button[starts-with(@aria-label, 'Remove')]][1]");
        await line.scrollIntoViewIfNeeded();
        await measure(desk, line, `lair46 encounter line at ${at}`);
        await shots.take(desk, `lair46-a-line-${view.width}-${Math.round(scale * 100)}`);
        await desk.getByRole("button", { name: "Back to Encounters", exact: true }).click();
        await closeSheets(desk);
      }
    }
    await setUp(desk, deskCdp, DESK);
    assert.deepEqual(sweep.slice(from), [], "out of line by more than 1 px");
  });

  test("s2-cu-z. no console errors after the s2 steps", () => {
    assert.deepEqual(deskConsole.errors, [], "the desk");
    assert.deepEqual(phoneConsole.errors, [], "the DM's phone");
    assert.deepEqual(patConsole.errors, [], "Pat's page");
  });
});

/** The help under In its lair for a block with lair actions alone (tokens/factory.ts lairHelp). */
const LAIR_ACTIONS_HELP = "Joins a fight with In lair on, a reminder that its lair acts.";

/** A control's description, the text its aria-describedby names. */
async function described(control: Locator): Promise<string> {
  const ids = (await control.getAttribute("aria-describedby")) ?? "";
  const parts: string[] = [];
  for (const id of ids.split(/\s+/).filter(Boolean)) parts.push(((await control.page().locator(`[id="${id}"]`).textContent()) ?? "").trim());
  return parts.join(" ");
}

/** A panel: the side panel's tab where the page has tabs, else its sheet from the Panels picker (alignmentRoom.ts openPanelOf). */
async function panelOf(page: Page, title: string): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if (await tabs.isVisible()) {
    await openSideTab(page, title);
    return page.getByRole("tabpanel", { name: sideTabName(title) });
  }
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  if (await sheet.isVisible()) return sheet;
  await closeSheets(page);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await sheet.waitFor();
  return sheet;
}

/** The Crypt Keeper's place card in the Monsters panel. */
async function keeperCard(page: Page): Promise<Locator> {
  const monsters = await panelOf(page, "Monsters");
  const back = page.getByRole("button", { name: "Back to Monsters", exact: true });
  if (await back.isVisible()) await back.click();
  await monsters.getByRole("searchbox", { name: "Search monsters" }).fill("Crypt Keeper");
  await monsters.getByRole("button", { name: /^Crypt Keeper/ }).first().click();
  await monsters.getByRole("checkbox", { name: "In its lair", exact: true }).waitFor();
  return monsters;
}

/** The counts mu-d must see a title line for: words past 6 on a monster and on a character, and a pool's at any size. */
const EXPECTED_TITLES: Record<string, string[]> = {
  [DRAGON]: ["Legendary Resistance", "Legendary Actions"],
  Thorn: ["Rage", "Superiority Dice", "Lay on Hands", "Focus Points"],
};

/** A row's count as its pips show it, "2 of 3" for two of three filled, or its words where it shows no pips ("7 of 7"). */
function shownCount(scope: Locator, kind: string): Promise<string | null> {
  return scope
    .locator(`[data-use-row="${kind}"]`)
    .first()
    .evaluate((el) => {
      type E = { querySelector(s: string): E | null; querySelectorAll(s: string): ArrayLike<E>; textContent: string | null };
      const pips = (el as unknown as E).querySelector("[data-use-pips]");
      if (!pips) return null;
      const all = pips.querySelectorAll("[data-pip]").length;
      return all === 0 ? pips.textContent : `${pips.querySelectorAll('[data-pip="left"]').length} of ${all}`;
    });
}

/** Waits for a row's count to show `count`, as its pips and the words spoken after its name both say (docs/design/design-v1-monster-uses.md 3.1). */
async function countShows(scope: Locator, kind: string, count: string): Promise<void> {
  const row = scope.locator(`[data-use-row="${kind}"]`).first();
  await waitFor(`${kind} shows ${count}`, async () => ((await shownCount(scope, kind)) === count && ((await row.textContent()) ?? "").includes(`, ${count} left`) ? true : null), 10_000).catch(async () =>
    assert.fail(`${kind} shows ${await shownCount(scope, kind).catch(() => "nothing")}, reading "${await row.textContent().catch(() => "")}", not ${count}`),
  );
}

/**
 * Each counted row's title line under `root` as laid out
 * (docs/design/design-v1-monster-uses.md 3.1): its name, its pips' count and
 * width, whether they share the name's line or stand on the next, how far
 * their right end stands from the title line's and from the row's
 * buttons', and whether they should share it: the name's longest word,
 * the gap and the pips side by side within the line.
 */
function titleLines(root: Locator): Promise<{ name: string; pips: number; shares: boolean; fits: boolean; endOff: number; buttonsOff: number | null; under: number; words: boolean; broken: boolean; text: string }[]> {
  return root.first().evaluate((el) => {
    type R = { left: number; right: number; top: number; bottom: number; width: number; height: number };
    type E = {
      getBoundingClientRect(): R;
      querySelector(s: string): E | null;
      querySelectorAll(s: string): ArrayLike<E>;
      textContent: string | null;
      previousElementSibling: E | null;
      parentElement: E | null;
      closest(s: string): E | null;
      firstElementChild: E | null;
      childNodes: ArrayLike<{ nodeType: number; textContent: string | null }>;
    };
    const doc = (el as unknown as { ownerDocument: { createRange(): { setStart(n: unknown, o: number): void; setEnd(n: unknown, o: number): void; getBoundingClientRect(): R } } }).ownerDocument;
    const style = (e: E) => (globalThis as unknown as { getComputedStyle(e: E): { columnGap: string; width: string; whiteSpace: string; fontSize: string } }).getComputedStyle(e);
    const out: { name: string; pips: number; shares: boolean; fits: boolean; endOff: number; buttonsOff: number | null; under: number; words: boolean; broken: boolean; text: string }[] = [];
    for (const pips of Array.from((el as unknown as E).querySelectorAll("[data-use-pips]"))) {
      const nameBox = pips.previousElementSibling!;
      const nameEl = nameBox.firstElementChild!;
      const line = pips.parentElement!;
      const name = nameEl.textContent ?? "";
      // The name's longest word, laid out as it stands: what it needs beside the pips before it wraps them. A part kept on one line, such as "Recharge 5–6", is one word.
      let longest = 0;
      const measureWords = (parent: E) => {
        for (const child of Array.from(parent.childNodes)) {
          if (child.nodeType === 1) {
            const el = child as unknown as E;
            if (style(el).whiteSpace === "nowrap") longest = Math.max(longest, el.getBoundingClientRect().width);
            else measureWords(el);
            continue;
          }
          const text = child.textContent ?? "";
          let at = 0;
          for (const word of text.split(" ")) {
            if (word) {
              const range = doc.createRange();
              range.setStart(child, at);
              range.setEnd(child, at + word.length);
              longest = Math.max(longest, range.getBoundingClientRect().width);
            }
            at += word.length + 1;
          }
        }
      };
      measureWords(nameEl);
      const p = pips.getBoundingClientRect();
      // The interface size zooms the page, so its boxes are scaled and its styles' lengths are not.
      const scale = p.width / parseFloat(style(pips).width) || 1;
      const n = nameBox.getBoundingClientRect();
      const l = line.getBoundingClientRect();
      // The row's item, which holds the buttons: a monster row's title line is its child, a class resource's sits in its words' column.
      const row = line.closest("li")!;
      const buttons = Array.from(row.querySelectorAll("button")).map((b) => b.getBoundingClientRect().right);
      out.push({
        name,
        pips: pips.querySelectorAll("[data-pip]").length,
        shares: p.top < n.bottom - 1,
        fits: longest + parseFloat(style(line).columnGap) * scale + p.width <= l.width + 0.5,
        endOff: Math.abs(p.right - l.right),
        buttonsOff: buttons.length > 0 ? Math.abs(p.right - Math.max(...buttons)) : null,
        under: p.top - n.bottom,
        words: pips.querySelector("[data-pip]") === null,
        // Words are one line tall, so they were not broken inside "20 of 25". The interface size zooms the page, so the font's length is scaled to match the box.
        broken: p.height > parseFloat(style(pips).fontSize) * scale * 1.9,
        text: `${name}: pips ${Math.round(p.width)} px, name's longest word ${Math.round(longest)} px, line ${Math.round(l.width)} px`,
      });
    }
    return out;
  });
}

/** The title lines' rule, as `titleLines` reads them: the pips, or the words of a count past 6 or a pool's, at the line's right end and on the buttons' right edge, sharing the name's line exactly where they fit beside its longest word. */
async function titlesInLine(root: Locator, screen: string, seen: string[], expect: readonly string[] = []): Promise<void> {
  const lines = await titleLines(root);
  // A count the rule never reached is not in line, it is missing: every name the caller expects stands among the lines read.
  for (const name of expect) assert.ok(lines.some((t) => t.name === name), `${screen}: no title line read for ${name} (${lines.map((t) => t.name).join(", ")})`);
  for (const t of lines) {
    const what = `${screen}, ${t.name}`;
    if (t.words) assert.equal(t.broken, false, `${what}: its words broke inside the count`);
    seen.push(`${what}: ${t.shares ? "beside the name" : "on the next line"} (${t.text})`);
    assert.ok(t.endOff <= 1, `${what}: the pips ${t.endOff} px from the line's right end`);
    if (t.buttonsOff !== null) assert.ok(t.buttonsOff <= 1, `${what}: the pips ${t.buttonsOff} px from the buttons' right edge`);
    assert.equal(t.shares, t.fits, `${what}: ${t.shares ? "beside the name where they do not fit" : "on the next line where they fit beside the name"} (${t.text})`);
    // Dropped, they stand right under the name, as its second line would, so the row is as tall as one whose name wraps beside them.
    if (!t.shares) assert.ok(Math.abs(t.under) <= 1, `${what}: ${t.under} px between the name and the pips under it`);
  }
}
