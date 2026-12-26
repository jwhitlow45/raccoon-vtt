import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { EdgeFeature, RoomState } from "#shared/model.ts";
import { barControl, ConsoleWatch, openPage, openSceneGroup, openSideTab, OpSocket, pagePoint, pressFit, Shots, sideTabName, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup, sectionIn } from "./helpers/groups.ts";
import { rowPast } from "./helpers/rowPast.ts";

/**
 * A character the DM keeps out of the party
 * (docs/design/design-v1-prepared-party.md), as the DM sets it up and as the
 * table reads it, with Pat who plays Thorn, Bo who plays nobody, a table
 * display, and Sam, who played Ilse before becoming a DM:
 *
 * - DC1: its token starts as an NPC with HP in words, and the DM gives the
 *   token a name of its own.
 * - DC2: every line and control about it lines up at every size, for the DM
 *   and for a player whose condition waits for a turn they can't see.
 * - DC3: in view, the token reads as any creature does: its name, its HP in
 *   words and its lines in the Log, and no character beside it.
 * - DC4 and DC5: its lines go as it leaves view and come back with it, under
 *   the name the token has then.
 * - DC6: a player lent the token reads the character's name, and nobody else.
 * - DC7: a party member's token that hides its name reads as a stranger, and
 *   the party's list keeps the member without its HP meanwhile.
 * - DC8: a DM who owns a character shows in its Players list and can be taken
 *   off, which takes the character out of the party.
 * - DC9: In the party gives everyone the character by its own name.
 * - DC10: at 0 HP it dies, as the room has its monsters do.
 * - DC11: with its token deleted, its lines leave the players' Logs.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 40, as fe-party does, since
 * the runs never overlap. The other environment variables are the smoke
 * run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 40;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-dm-characters-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SMALL = { width: 320, height: 568 };
const BOUNDS = { w: 20, h: 14 };
const SIZES = [[WIDE, 1], [WIDE, 1.3], [WIDE, 2], [PHONE, 1], [PHONE, 1.3], [SMALL, 1], [SMALL, 1.3]] as const;

/** Thorn, and past the wall's door the spy, in line with it. */
const HERE = { x: 3, y: 6 };
const THERE = { x: 12, y: 6 };
/** On Thorn's side, in Pat's view. */
const BESIDE = { x: 5, y: 6 };
const DOOR = "8,6,w";

let server: Server;
let browser: Browser;
let ops: OpSocket;

/** One person's browser, or the display's. */
type Seat = { context: BrowserContext; page: Page; socket: SocketWatch; console: ConsoleWatch };
const seats = {} as Record<"dm" | "pat" | "bo" | "tv", Seat>;

const run = {
  roomId: "",
  roomName: `E2E DM characters ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  dmKey: "",
  scene: "",
  patId: "",
  boId: "",
  samId: "",
  thorn: uuidv7(),
  thornToken: uuidv7(),
  hooded: uuidv7(),
  ilse: uuidv7(),
  spy: "",
  spyToken: "",
  sailor: uuidv7(),
  lurker: uuidv7(),
  lurkerRow: uuidv7(),
};

const SPY = "Korvath the Spy";
const FACE = "Harbor master";
/** A creature with an actor of its own, which stands beside the spy and takes the same hits. */
const SAILOR = "Sailor";

type El = { textContent: string | null; scrollWidth: number; clientWidth: number; getAttribute(n: string): string | null };
type Doc = { activeElement: El | null; body: unknown; getElementById(id: string): El | null };

const state = (): RoomState => seats.dm.socket.state as RoomState;
const copyOf = (seat: Seat): RoomState => seat.socket.state as RoomState;
/** What a seat's copy of the room says anywhere, as text. */
const said = (seat: Seat): string => JSON.stringify(seat.socket.state);

function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

/** What describes a control, as a screen reader reads it after its name. */
function descriptionOf(control: Locator): Promise<string> {
  return control.evaluate((el) => {
    const d = (globalThis as unknown as { document: Doc }).document;
    const ids = (el as unknown as El).getAttribute("aria-describedby")?.split(" ") ?? [];
    return ids.map((id) => d.getElementById(id)?.textContent?.trim() ?? "").join(" ").replace(/\s+/g, " ");
  });
}

async function reopenAt(seat: Seat, size: { width: number; height: number }, scale = 1): Promise<void> {
  const { page } = seat;
  await page.setViewportSize(size);
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
  await pressFit(page);
}

/** A panel, as a tab beside the map or as a sheet, whichever this layout has. */
async function openPanel(page: Page, title: string): Promise<Locator> {
  if (await page.getByRole("tablist", { name: "Panels" }).isVisible()) {
    await openSideTab(page, title);
    return page.getByRole("tabpanel", { name: sideTabName(title) });
  }
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  if (await sheet.isVisible()) return sheet;
  // With another sheet open, Panels puts it away rather than listing the panels.
  const open = page.locator("dialog[data-rvtt-sheet]").filter({ visible: true });
  if (await open.count()) {
    await open.first().getByRole("button", { name: /^Close / }).first().click();
    await open.first().waitFor({ state: "detached" });
  }
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await sheet.waitFor();
  return sheet;
}

/** The Characters panel on its list, whichever page it was left on. */
async function characterList(page: Page): Promise<Locator> {
  const panel = await openPanel(page, "Characters");
  const back = page.getByRole("button", { name: "Back to Characters" });
  const row = panel.locator('[data-opener^="character:"]').first();
  // A player who plays one character starts on its page.
  await row.or(back).first().waitFor();
  if (await back.isVisible()) await back.click();
  await row.waitFor();
  return panel;
}

async function characterPage(page: Page, name: string): Promise<Locator> {
  const panel = await characterList(page);
  await panel.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
  await page.getByRole("button", { name: "Back to Characters" }).waitFor();
  return panel;
}

/** A group of a panel, by its name, opened. */
async function group(panel: Locator, name: string): Promise<Locator> {
  await openGroup(panel, name);
  return panel.locator("[data-panel-group]").filter({ has: panel.page().getByRole("button", { name, exact: true }) }).first();
}

/** The DM's Token panel on the token standing at `at`. */
async function tokenPanel(at: { x: number; y: number }, name: string): Promise<Locator> {
  const { page } = seats.dm;
  const open = page.locator("dialog[data-rvtt-sheet]").filter({ visible: true });
  if (await open.count()) {
    await open.first().getByRole("button", { name: /^Close / }).first().click();
    await open.first().waitFor({ state: "detached" });
  }
  await page.keyboard.press("Escape");
  const p = await pagePoint(page, BOUNDS, { x: at.x + 0.5, y: at.y + 0.5 });
  await page.mouse.click(p.x, p.y);
  const bar = page.getByRole("dialog", { name: `${name} actions` });
  await bar.waitFor();
  await (await barControl(bar, "Details")).click();
  const panel = page.getByRole("tabpanel", { name: "Token", exact: true }).or(page.getByRole("region", { name: "Token", exact: true }));
  await panel.getByRole("heading", { name }).first().waitFor();
  return panel;
}

/** The name's field: a token's opens from the name in its header, and a character's stands in Stats. */
async function nameField(panel: Locator, name: string, label: "Character name" | "Token name"): Promise<Locator> {
  if (label === "Token name") await panel.getByRole("button", { name: `${name}, rename`, exact: true }).click();
  else await openGroup(panel, "Stats");
  const field = panel.getByRole("textbox", { name: label, exact: true });
  await field.waitFor();
  return field;
}

/** The lines of a wide page's Log, as text. */
async function logOf(seat: Seat): Promise<string> {
  await openSideTab(seat.page, "Chat");
  return (await seat.page.getByRole("tabpanel", { name: sideTabName("Chat") }).innerText()).replace(/\s+/g, " ");
}

async function logHas(seat: Seat, words: string): Promise<void> {
  let last = "";
  await waitFor(`"${words}" in ${seat.socket.label}'s Log`, async () => ((last = await logOf(seat)).includes(words) ? true : null), 8_000).catch(() => assert.fail(`${seat.socket.label}'s Log lacks "${words}": ${last}`));
}

/** The line of the first hit, seen through the open door, as a player reads it. The second, behind it, leaves the token Bloodied. */
const seenHit = (name: string) => `The DM applied damage to ${name} (Healthy).`;

/** The Log as the file its member saves. */
async function exportOf(seat: Seat): Promise<string> {
  const res = await seat.context.request.get(`${server.origin}/api/rooms/${run.roomId}/log/export?tz=UTC`);
  assert.ok(res.ok(), `the export answered ${res.status()}`);
  return res.text();
}

/** The party as a player's Characters panel lists it. */
async function partyOf(seat: Seat): Promise<string> {
  const panel = await openPanel(seat.page, "Characters");
  const back = seat.page.getByRole("button", { name: "Back to Characters" });
  const party = panel.getByRole("heading", { name: "The party", exact: true });
  await party.or(back).first().waitFor();
  if (await back.isVisible()) await back.click();
  await party.waitFor();
  return (await panel.innerText()).replace(/\s+/g, " ");
}

async function setDoor(open: boolean): Promise<void> {
  await ops.send({ t: "door.set", sceneId: run.scene, door: { edge: DOOR }, state: open ? "open" : "closed" });
  for (const seat of [seats.pat, seats.bo, seats.tv]) await waitFor(`the spy ${open ? "in" : "out of"} ${seat.socket.label}'s view`, () => (copyOf(seat).tokens[run.spyToken] !== undefined) === open || null);
}

/** The same hit on the spy's token and on the sailor. */
async function hit(amount: number): Promise<void> {
  for (const tokenId of [run.spyToken, run.sailor]) await ops.send({ t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount } });
}

/** A player reads the hits on the spy's token as they read the sailor's: as many, each in the same words but for its name. */
async function readsAsTheSailor(seat: Seat, face: string, hits: number): Promise<void> {
  const text = await logOf(seat);
  const lines = [...text.matchAll(/The DM applied damage to (.+?) \((\w+)\)\./g)].map((m) => `${m[1] === face || m[1] === SAILOR ? "it" : m[1]}, ${m[2]}`);
  assert.equal(lines.length, 2 * hits, text);
  for (let i = 0; i < lines.length; i += 2) assert.equal(lines[i], lines[i + 1], text);
}

async function join(context: BrowserContext, name: string, color: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return waitFor(`${name} in the room`, () => Object.values(state().members).find((m) => m?.name === name)?.id);
}

describe("dm-characters: a character the DM keeps out of the party", { timeout: 1_200_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    for (const [id, label, viewport] of [["dm", "dm", WIDE], ["pat", "Pat", WIDE], ["bo", "Bo", WIDE], ["tv", "display", { width: 1920, height: 1080 }]] as const) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      const seat: Seat = { context, page, socket: new SocketWatch(label), console: new ConsoleWatch(label) };
      seat.console.attach(page);
      await seat.socket.attach(context, page);
      seats[id] = seat;
    }
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const s of Object.values(seats)) console.error(`[${s.console.label}] errors`, s.console.errors, "warnings", s.console.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    if (run.roomId && seats.dm) {
      try {
        const res = await seats.dm.context.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("dm-characters-0. a harbor split by a wall with a closed door, Thorn on this side, and Sam, a DM who played Ilse", async () => {
    const { page: dm, context, socket } = seats.dm;
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=(\S+)/.exec((await dm.locator("code").first().textContent()) ?? "");
    assert.ok(match, "the DM link names the room");
    run.roomId = match[1]!.replace("-", "");
    run.dmKey = match[2]!;
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => socket.state);
    run.scene = state().meta.playerSceneId!;
    const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

    run.patId = await join(seats.pat.context, "Pat", "#30a46c");
    run.boId = await join(seats.bo.context, "Bo", "#3e63dd");
    const sam = await browser.newContext();
    run.samId = await join(sam, "Sam", "#8e4ec6");

    const wall: EdgeFeature = { kind: "wall" };
    const edges = Array.from({ length: BOUNDS.h }, (_, y) => ({ key: `8,${y},w`, feature: `8,${y},w` === DOOR ? ({ kind: "door", state: "closed", secret: false, discovered: false } as const) : wall }));
    await ops.send({ t: "scene.update", sceneId: run.scene, patch: { name: "Harbor", bounds: BOUNDS, fogEnabled: true, autoWalls: "off", vision: { on: true, light: "bright" } } });
    await ops.send({ t: "build.edge", sceneId: run.scene, edges });
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor(24) } });
    await ops.send({ t: "character.create", character: { id: run.ilse, name: "Ilse", size: "medium", ownerIds: [run.samId], actor: actor(18) } });
    await ops.send({ t: "token.create", token: { id: run.thornToken, sceneId: run.scene, kind: "pc", name: "Thorn", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.thorn }, ...HERE } });
    await ops.send({ t: "token.create", token: { id: run.lurker, sceneId: run.scene, kind: "monster", name: "Lurker", size: "medium", visibility: "dm", disposition: "hostile", actor: { inline: actor(11) }, x: 12, y: 10 } });

    const claimed = await sam.request.post(`${server.origin}/api/rooms/${run.roomId}/dm`, { headers: { Origin: server.origin, "content-type": "application/json" }, data: { key: run.dmKey } });
    assert.ok(claimed.ok(), `Sam's claim answered ${claimed.status()}: ${await claimed.text()}`);
    await waitFor("Sam a DM", () => state().members[run.samId]?.kind === "dm" || null);
    await sam.close();

    for (const seat of [seats.pat, seats.bo]) {
      seat.console.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
      await seat.page.goto(`${server.origin}/r/${run.roomId}`);
      await waitFor(`${seat.socket.label}'s snapshot`, () => seat.socket.state);
      seat.console.allow = [];
    }
    await openSideTab(dm, "DM");
    await openGroup(dm, "Table display");
    await dm.getByRole("button", { name: "Add a TV" }).click();
    const code = (await dm.locator('[aria-label^="Display code "]').textContent()) ?? "";
    await dm.getByRole("button", { name: "Done" }).click();
    const tv = seats.tv.page;
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await waitFor("the display's snapshot", () => seats.tv.socket.state);
  });

  test("dm-characters-1. New character with In the party unticked, placed past the door: an NPC with HP in words, which the DM calls the Harbor master", async () => {
    const { page: dm } = seats.dm;
    const panel = await characterList(dm);
    await panel.getByRole("button", { name: "New character…" }).click();
    await panel.getByLabel("Name", { exact: true }).fill(SPY);
    const box = panel.getByRole("checkbox", { name: /^In the party/ });
    await box.uncheck();
    await shots.take(dm, "new-character");
    await panel.getByRole("button", { name: "Create", exact: true }).click();
    run.spy = (await waitFor(SPY, () => Object.values(state().characters).find((c) => c?.name === SPY))).id;
    assert.equal(state().characters[run.spy]?.party, undefined);
    await characterPage(dm, SPY);
    await panel.getByRole("button", { name: "Place a token", exact: true }).click();
    // Placed where players look, it would show them its own name, so it goes down hidden unless the DM turns that off.
    const bar = dm.getByRole("toolbar", { name: "Add token options" });
    const hidden = bar.getByRole("switch", { name: "Hidden from players", exact: true });
    await bar.getByText(`Click the map to place ${SPY}, hidden.`).first().waitFor();
    assert.equal(await hidden.getAttribute("aria-checked"), "true");
    assert.equal(await bar.getByText("Players will see this name.").count(), 0);
    await tapCell(dm, BOUNDS, BESIDE);
    const unseen = await waitFor("the hidden token", () => Object.values(state().tokens).find((t) => t !== undefined && "ref" in t.actor && t.actor.ref === run.spy));
    assert.equal(unseen.visibility, "dm");
    assert.ok(!said(seats.pat).includes(SPY), "Pat's copy holds nothing of it");
    await ops.send({ t: "token.delete", tokenId: unseen.id });
    await characterPage(dm, SPY);
    await panel.getByRole("button", { name: "Place a token", exact: true }).click();
    assert.equal(await hidden.getAttribute("aria-checked"), "true");
    await hidden.click();
    await bar.getByText("Players will see this name.").first().waitFor();
    assert.equal(await hidden.getAttribute("aria-checked"), "false");
    await tapCell(dm, BOUNDS, THERE);
    const token = await waitFor("the token", () => Object.values(state().tokens).find((t) => t !== undefined && "ref" in t.actor && t.actor.ref === run.spy));
    run.spyToken = token.id;
    const settings = await group(await tokenPanel(THERE, SPY), "Token settings");
    const name = settings.getByRole("textbox", { name: "Name", exact: true });
    await name.fill(FACE);
    await name.press("Enter");
    await waitFor("the token's new name", () => state().tokens[run.spyToken]?.name === FACE || null);
    await shots.take(dm, "token-settings");
    assert.deepEqual([token.kind, token.hpVisibility], ["npc", "label"]);
    assert.equal(await settings.getByRole("combobox", { name: "Kind", exact: true }).inputValue(), "npc");
    assert.equal(await settings.getByRole("combobox", { name: "Players see HP as", exact: true }).inputValue(), "label");
  });

  test("dm-characters-2. the page's Players, the token's Owners and Sight, the form and a player's conditions line up at every size, and nothing runs past the panel at 200%", async () => {
    // A condition of Thorn's waits for a creature the players can't see.
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.thornToken, value: 20 }, { id: run.lurkerRow, tokenId: run.lurker, value: 10 }] });
    for (const duration of [{ mode: "turnEnd", of: { entryId: run.lurkerRow } }, { mode: "rounds", rounds: 3, of: { entryId: run.lurkerRow } }] as const) {
      await ops.send({ t: "actor.effect.add", target: { characterId: run.thorn }, effect: { id: uuidv7(), key: duration.mode === "turnEnd" ? "frightened" : "blessed", duration } });
    }
    const lines: string[] = [];
    const measure = async (page: Page, root: Locator, place: string, at: string) => {
      await root.scrollIntoViewIfNeeded();
      lines.push(...alignmentLines(await measureAlignment(root), `${place}, ${at}`));
      const past = await root.evaluate((el) => {
        // The bar of a token about to be placed stands over the map, in no panel.
        const pane = (el as unknown as { closest(s: string): El | null }).closest("[data-pane-body]") ?? (el as unknown as El);
        return pane.scrollWidth - pane.clientWidth;
      });
      if (past > 1) lines.push(`${place}, ${at}: ${past} px past its side`);
      await shots.take(page, `${place}-${at}`);
    };
    const { page: dm } = seats.dm;
    const { page: pat } = seats.pat;
    for (const [size, scale] of SIZES) {
      const at = `${size.width}-${Math.round(scale * 100)}`;
      await reopenAt(seats.dm, size, scale);
      const token = await tokenPanel(THERE, FACE);
      const tokenName = await nameField(token, FACE, "Token name");
      await measure(dm, token.locator("[data-creature-header]").first(), "token-name", at);
      await tokenName.press("Escape");
      await measure(dm, await group(token, "Owners"), "owners", at);
      const position = await group(token, "Position");
      await position.getByRole("switch", { name: /^In the party/ }).scrollIntoViewIfNeeded();
      await measure(dm, position.locator("section").filter({ has: dm.getByRole("heading", { name: "Sight", exact: true }) }).last(), "sight", at);
      for (const [name, place] of [[SPY, "page-dms-own"], ["Ilse", "page-dm-owner"]] as const) {
        const page = await characterPage(dm, name);
        if (name === SPY) {
          await nameField(page, SPY, "Character name");
          await measure(dm, await group(page, "Stats"), "page-name", at);
        }
        const players = await group(page, "Players");
        const control = players.getByRole("switch", { name: /^In the party/ });
        await control.scrollIntoViewIfNeeded();
        await measure(dm, players, place, at);
        // With a warning in it, or a long name, the row may be taller, and the warning stands first.
        if (name === "Ilse") {
          const over = await rowPast(control);
          if (over > 0) lines.push(`${place}, ${at}: the switch's row is ${over} px taller than what the panel shows`);
        }
      }
      const placing = await characterPage(dm, SPY);
      await placing.getByRole("button", { name: "Place a token", exact: true }).click();
      const bar = dm.getByRole("toolbar", { name: "Add token options" });
      await bar.getByText(`${SPY}, hidden.`).first().waitFor();
      await measure(dm, bar, "placing-hidden", at);
      const hidden = bar.getByRole("switch", { name: /^Hidden/ });
      if ((await hidden.count()) === 0) lines.push(`placing, ${at}: Hidden from players waits in the bar's More`);
      else {
        await hidden.click();
        await bar.getByText("Players will see this name.").first().waitFor();
        await measure(dm, bar, "placing", at);
      }
      await bar.getByRole("button", { name: "Cancel", exact: true }).click();
      const sources = (await openSceneGroup(await openPanel(dm, "Scenes"), "Fog and vision")).locator("[data-sight-sources]");
      await sources.getByRole("button", { name: `Add to the party, ${SPY}` }).scrollIntoViewIfNeeded();
      await measure(dm, sources, "sources", at);
      const list = await characterList(dm);
      await list.getByRole("button", { name: "New character…" }).click();
      const box = list.getByRole("checkbox", { name: /^In the party/ });
      await box.scrollIntoViewIfNeeded();
      await measure(dm, box.locator("xpath=ancestor::section[1]"), "new-character", at);
      await dm.getByRole("button", { name: "Back to Characters" }).click();

      await reopenAt(seats.pat, size, scale);
      const own = await characterPage(pat, "Thorn");
      await measure(pat, sectionIn(own, "Conditions").first(), "condition", at);
    }
    await reopenAt(seats.dm, WIDE);
    await reopenAt(seats.pat, WIDE);
    assert.deepEqual(lines, []);
  });

  test("dm-characters-2b. a new name in the token's header or in the page's Stats stays there, and the field says which name does", async () => {
    const { page: dm } = seats.dm;
    const names = () => [state().tokens[run.spyToken]?.name, state().characters[run.spy]?.name];
    const type = async (panel: Locator, from: string, label: "Character name" | "Token name", to: string, says: string) => {
      const field = await nameField(panel, from, label);
      assert.equal(await descriptionOf(field), says);
      await field.fill(to);
      await field.press("Enter");
      await panel.getByRole(label === "Token name" ? "button" : "heading", { name: label === "Token name" ? `${to}, rename` : to, exact: true }).first().waitFor();
      await waitFor(to, () => names().includes(to) || null);
    };
    const token = await tokenPanel(THERE, FACE);
    await type(token, FACE, "Token name", "Old sailor", `Its character stays ${SPY}.`);
    assert.deepEqual(names(), ["Old sailor", SPY]);
    await type(token, "Old sailor", "Token name", SPY, `Its character stays ${SPY}.`);
    // The two go by one name now, and still part.
    await type(token, SPY, "Token name", FACE, `Its character stays ${SPY}.`);
    assert.deepEqual(names(), [FACE, SPY]);
    const page = await characterPage(dm, SPY);
    await type(page, SPY, "Character name", FACE, "Its tokens keep their own names.");
    await type(page, FACE, "Character name", SPY, "Its tokens keep their own names.");
    assert.deepEqual(names(), [FACE, SPY]);
  });

  test("dm-characters-2c. a new picture on the page stays there, and the line under Image says so", async () => {
    const { page: dm } = seats.dm;
    const pictures = () => [state().characters[run.spy]?.defaultImage ?? null, state().tokens[run.spyToken]?.image ?? null];
    const before = pictures();
    const image = await group(await characterPage(dm, SPY), "Image");
    await image.getByText("Its tokens keep their own pictures.", { exact: true }).waitFor();
    await image.getByRole("button", { name: /^(Add|Change) image…$/ }).click();
    const picker = dm.getByRole("dialog").filter({ has: dm.getByRole("tab", { name: "Icons" }) });
    await picker.getByRole("tab", { name: "Icons", exact: true }).click();
    await picker.getByRole("list", { name: "Icons" }).getByRole("button").first().click();
    await picker.getByRole("button", { name: "Use", exact: true }).click();
    await waitFor("the page's picture", () => (pictures()[0] && JSON.stringify(pictures()[0]) !== JSON.stringify(before[0])) || null);
    assert.deepEqual(pictures()[1], before[1]);
    const other = await group(await characterPage(dm, "Thorn"), "Image");
    await other.getByRole("button", { name: /^(Add|Change) image…$/ }).waitFor();
    assert.equal(await other.getByText(/keeps? (its|their) own/).count(), 0);
    await ops.send({ t: "character.update", characterId: run.spy, patch: { defaultImage: before[0] } });
  });

  test("dm-characters-3. the switches say what players read, and a condition says no more than how long is left", async () => {
    const { page: dm } = seats.dm;
    const { page: pat } = seats.pat;
    const control = (scope: Locator) => scope.getByRole("switch", { name: /^In the party/ });
    const SAYS = /^Players then know Harbor master as Korvath the Spy\. On, players know Korvath the Spy by name, .* Off, they know only its token, by its own name and picture\. /;
    assert.match(await descriptionOf(control(await group(await characterPage(dm, SPY), "Players"))), SAYS);
    const token = await tokenPanel(THERE, FACE);
    assert.match(await descriptionOf(control(await group(token, "Position"))), SAYS);
    await (await group(token, "Owners")).getByText("An owner sees that it is Korvath the Spy, by name and picture. Everyone else sees only this token.").waitFor();
    const scene = await openSceneGroup(await openPanel(dm, "Scenes"), "Fog and vision");
    assert.equal(
      await descriptionOf(scene.getByRole("button", { name: `Add to the party, ${SPY}` })),
      "Players then know Harbor master as Korvath the Spy. In the party, players know a character by name. What it shows them stays shown if you take it out later.",
    );
    const conditions = sectionIn(await characterPage(pat, "Thorn"), "Conditions").first();
    await conditions.getByText("Until the end of another creature's turn", { exact: true }).waitFor();
    await conditions.getByText("3 rounds left, ending at the start of another creature's turn", { exact: true }).waitFor();
    await ops.send({ t: "encounter.end" });
  });

  test("dm-characters-4. in view it reads as any creature: the token's name, NPC, HP in words and a line in the Log, and nobody finds a character", async () => {
    await ops.send({ t: "token.create", token: { id: run.sailor, sceneId: run.scene, kind: "npc", name: SAILOR, size: "medium", visibility: "all", disposition: "neutral", hpVisibility: "label", actor: { inline: actor(10) }, x: THERE.x, y: THERE.y + 1 } });
    await setDoor(true);
    for (const seat of [seats.pat, seats.bo, seats.tv]) {
      const token = copyOf(seat).tokens[run.spyToken]!;
      assert.deepEqual([token.name, token.kind, "inline" in token.actor], [FACE, "npc", true], seat.socket.label);
      assert.equal(copyOf(seat).characters[run.spy], undefined, seat.socket.label);
    }
    const party = await partyOf(seats.pat);
    assert.match(party, /Ilse/, "played by Sam, who is a DM now");
    assert.doesNotMatch(party, /Korvath|Harbor/);
    await hit(4);
    await logHas(seats.pat, seenHit(FACE));
    await logHas(seats.dm, `The DM applied 4 damage to ${FACE}, 6/10 left.`);
    assert.doesNotMatch(await logOf(seats.pat), /\d\/10|\d damage/, "no HP in numbers");
    await readsAsTheSailor(seats.pat, FACE, 1);
    const { page: pat } = seats.pat;
    await pat.keyboard.press("Control+k");
    const field = pat.locator("[data-search-field]");
    await field.fill("harbor master");
    await pat.locator(`[data-search-row*="${run.spyToken}"]`).first().waitFor();
    await field.fill("korvath");
    await waitFor("no row for the character", async () => ((await pat.locator("[data-search-row]").filter({ hasText: /Korvath|Harbor/ }).count()) === 0 ? true : null));
    await shots.take(pat, "player-search");
    await pat.keyboard.press("Escape");
    await pat.locator("dialog[data-search-sheet]").waitFor({ state: "detached" });
    await shots.take(pat, "player-in-view");
    await shots.take(seats.tv.page, "display-in-view");
  });

  test("dm-characters-5. behind the door a hit is the DM's line alone, a Log opened then has none of its lines, and the door brings the first one back", async () => {
    await setDoor(false);
    await hit(1);
    await logHas(seats.dm, `The DM applied 1 damage to ${FACE}, 5/10 left.`);
    await waitFor("the first line gone from Pat's open Log", async () => !(await logOf(seats.pat)).includes("applied") || null);
    await reopenAt(seats.pat, WIDE);
    assert.doesNotMatch(await logOf(seats.pat), /applied/);
    assert.doesNotMatch(await exportOf(seats.pat), /applied|Korvath|Harbor/);
    await setDoor(true);
    await reopenAt(seats.pat, WIDE);
    await logHas(seats.pat, seenHit(FACE));
    assert.doesNotMatch(await logOf(seats.pat), /Bloodied/, "nobody saw that one");
    await readsAsTheSailor(seats.pat, FACE, 1);
    assert.ok((await exportOf(seats.pat)).includes(seenHit(FACE)));
  });

  test("dm-characters-6. its line follows the token's name, hidden or changed", async () => {
    await ops.send({ t: "token.update", tokenId: run.spyToken, patch: { nameHidden: true } });
    await logHas(seats.pat, seenHit("Unknown creature"));
    await ops.send({ t: "token.update", tokenId: run.spyToken, patch: { nameHidden: false, name: "Dock guard" } });
    await logHas(seats.pat, seenHit("Dock guard"));
    for (const seat of [seats.pat, seats.tv]) assert.equal(seat.socket.everSaw("Korvath"), false, `${seat.socket.label} never got the character's name`);
  });

  test("dm-characters-7. lent the token alone, Bo reads the character's name, and Pat and the display still read the token", async () => {
    await ops.send({ t: "token.update", tokenId: run.spyToken, patch: { ownerIds: [run.boId] } });
    await waitFor("the character in Bo's copy", () => copyOf(seats.bo).characters[run.spy]?.name === SPY || null);
    await logHas(seats.pat, seenHit("Dock guard"));
    for (const seat of [seats.pat, seats.tv]) assert.doesNotMatch(said(seat), /Korvath/, seat.socket.label);
    await ops.send({ t: "token.update", tokenId: run.spyToken, patch: { ownerIds: [] } });
    await waitFor("the character gone from Bo's copy", () => copyOf(seats.bo).characters[run.spy] === undefined || null);
  });

  test("dm-characters-8. Thorn under a hood reads as a stranger to Bo, and The party keeps Thorn, without his HP while the stranger stands there", async () => {
    const thornRow = seats.bo.page.getByRole("tabpanel", { name: sideTabName("Characters") });
    assert.match(await partyOf(seats.bo), /Thorn ?(\d+\/\d+|Healthy)/);
    await ops.send({ t: "token.update", tokenId: run.thornToken, patch: { visibility: "dm" } });
    await ops.send({ t: "token.create", token: { id: run.hooded, sceneId: run.scene, kind: "pc", name: "Thorn", size: "medium", visibility: "all", disposition: "neutral", actor: { ref: run.thorn }, x: 3, y: 8 } });
    await ops.send({ t: "token.update", tokenId: run.hooded, patch: { nameHidden: true, publicName: "Hooded figure" } });
    for (const seat of [seats.bo, seats.tv]) {
      const token = await waitFor(`the stranger for ${seat.socket.label}`, () => (copyOf(seat).tokens[run.hooded]?.name === "Hooded figure" ? copyOf(seat).tokens[run.hooded] : null));
      const shown = "inline" in token.actor ? (token.actor.inline as { hp?: unknown; hpLabel?: string }) : null;
      assert.deepEqual([token.kind, shown?.hp, shown?.hpLabel], ["npc", undefined, "Healthy"], `${seat.socket.label} reads its HP in words`);
    }
    await waitFor("Thorn's row without HP", async () => (/Thorn/.test(await thornRow.innerText()) && !/\d+\/\d+|Healthy|Bloodied/.test((/Thorn[\s\S]*?(?=Ilse|$)/.exec(await thornRow.innerText()) ?? [""])[0]) ? true : null));
    await shots.take(seats.bo.page, "party-with-stranger");
    await ops.send({ t: "token.delete", tokenId: run.hooded });
    await ops.send({ t: "token.update", tokenId: run.thornToken, patch: { visibility: "all" } });
    await waitFor("Thorn's HP back", async () => /Thorn\s*(\d+\/\d+|Healthy)/.test(await thornRow.innerText()) || null);
  });

  test("dm-characters-9. Sam, who played Ilse, comes off the Players list, which takes Ilse out of the party, and can be ticked again", async () => {
    const { page: dm } = seats.dm;
    const players = await group(await characterPage(dm, "Ilse"), "Players");
    const sam = players.getByRole("checkbox", { name: /^Sam/ });
    assert.equal(await sam.isChecked(), true);
    assert.equal(await players.getByRole("checkbox", { name: /^Dana/ }).count(), 0, "no other DM is offered");
    const control = players.getByRole("switch", { name: /^In the party/ });
    assert.match(await descriptionOf(control), /^Players know Ilse by name while Sam \(DM\) owns it\. /);
    await sam.focus();
    await dm.keyboard.press("Space");
    await waitFor("Ilse gone from Pat's copy", () => copyOf(seats.pat).characters[run.ilse] === undefined || null);
    assert.equal(await sam.isChecked(), false);
    assert.equal(await sam.evaluate((el) => (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement === (el as unknown)), true, "focus stays on the box");
    assert.match(await descriptionOf(control), /^On, players know Ilse by name,/);
    await dm.keyboard.press("Space");
    await waitFor("Ilse back for Pat", () => copyOf(seats.pat).characters[run.ilse]?.name === "Ilse" || null);
    await sam.uncheck();
    await waitFor("Ilse out of the party again", () => copyOf(seats.pat).characters[run.ilse] === undefined || null);
  });

  test("dm-characters-10. In the party gives everyone the character by its own name, and its old line keeps the token's while a new one says the character's", async () => {
    const { page: dm } = seats.dm;
    const control = (await group(await characterPage(dm, SPY), "Players")).getByRole("switch", { name: /^In the party/ });
    await control.click();
    for (const seat of [seats.pat, seats.bo, seats.tv]) await waitFor(`the character for ${seat.socket.label}`, () => copyOf(seat).characters[run.spy]?.name === SPY || null);
    assert.match(await partyOf(seats.pat), /Korvath the Spy/);
    await logHas(seats.pat, seenHit("Dock guard"));
    await hit(1);
    await logHas(seats.pat, `The DM applied 1 damage to ${SPY}, 4/10 left.`);
    await shots.take(seats.pat.page, "player-in-the-party");
    await control.click();
    for (const seat of [seats.pat, seats.bo, seats.tv]) await waitFor(`no character for ${seat.socket.label}`, () => copyOf(seat).characters[run.spy] === undefined || null);
  });

  test("dm-characters-11. at 0 HP it dies, as the sailor does", async () => {
    await hit(4);
    const lifeOf = (seat: Seat, tokenId: string) => {
      const token = copyOf(seat).tokens[tokenId];
      return token !== undefined && "inline" in token.actor ? token.actor.inline.life : undefined;
    };
    for (const seat of [seats.pat, seats.tv]) for (const tokenId of [run.spyToken, run.sailor]) await waitFor(`dead for ${seat.socket.label}`, () => lifeOf(seat, tokenId) === "dead" || null);
    await logHas(seats.pat, "The DM applied damage to Dock guard (Dead).");
    await shots.take(seats.pat.page, "player-dead");
  });

  test("dm-characters-12. with its token deleted a Log opened then has none of its lines, and the DM's names the character", async () => {
    for (const tokenId of [run.spyToken, run.sailor]) await ops.send({ t: "token.delete", tokenId });
    await reopenAt(seats.pat, WIDE);
    assert.doesNotMatch(await logOf(seats.pat), /applied/);
    assert.doesNotMatch(await exportOf(seats.pat), /applied/);
    await logHas(seats.dm, `The DM applied 4 damage to ${SPY}, 6/10 left.`);
  });

  test("dm-characters-13. no console errors", () => {
    for (const s of Object.values(seats)) assert.deepEqual(s.console.errors, [], s.console.label);
  });
});
