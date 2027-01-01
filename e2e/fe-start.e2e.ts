import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import sharp from "sharp";
import type { RoomState, Token } from "#shared/model.ts";
import { STARTS, type DocEntry } from "../client/features/guide/docs.ts";
import { assertCanvasAt, ConsoleWatch, mapCanvasBox, openPage, OpSocket, pagePoint, restingCamera, ROOT, Shots, showCells, sleep, SocketWatch, startServer, touchSwipe, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { Reader } from "./helpers/startWalk.ts";

/**
 * The DM quick start and the player guide, followed step by step
 * (docs/dm-quick-start.md, docs/player-guide.md), on the real server serving
 * the production build. Dana reads the one and Morgan the other, each on a
 * phone, on a computer, on a laptop at 200% and on a phone on its side. They
 * press what their page names, as the screen shows it at that size
 * (helpers/startWalk.ts), from where the step before left them.
 * - fe-start-1: from an empty room to the end of a first fight, a TV and a link for a second DM, at each of the four sizes.
 * - fe-start-2: what the map step says of a map with no grid of its own, a file named with its size and a starter map.
 * - fe-start-3: the pages open in a new tab from Home and every step of joining, with what was typed still there, and the links are in line.
 * - fe-start-4: in the room each role's Menu, empty Initiative and search lead to its own page, and the room stays as it was.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 109.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 109;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-start-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

type Layout = { name: string; width: number; height: number; touch: boolean; scale: number };
const PHONE: Layout = { name: "phone", width: 390, height: 844, touch: true, scale: 2 };
const COMPUTER: Layout = { name: "computer", width: 1440, height: 900, touch: false, scale: 1 };
const LAYOUTS: readonly Layout[] = [PHONE, COMPUTER, { name: "laptop at 200%", width: 720, height: 450, touch: false, scale: 2 }, { name: "phone on its side", width: 932, height: 430, touch: true, scale: 2 }];

let server: Server;
let browser: Browser;

/** What a reader takes to read a result before the next press. Buttons that have just come up under a finger take none sooner. */
const READ_MS = 700;

/** One person's page, with what their device holds of the room and what its console said. */
type Seat = { context: BrowserContext; page: Page; socket: SocketWatch; watch: ConsoleWatch };

async function seat(label: string, layout: Layout): Promise<Seat> {
  const context = await browser.newContext({ viewport: { width: layout.width, height: layout.height }, deviceScaleFactor: layout.scale, ...(layout.touch ? { isMobile: true, hasTouch: true } : {}) });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.origin });
  const page = await context.newPage();
  const watch = new ConsoleWatch(label);
  watch.attach(page);
  const socket = new SocketWatch(label);
  await socket.attach(context, page);
  return { context, page, socket, watch };
}

/** A join page asks who this device is before it has joined, and the browser logs the answer. */
const unexpected = (watch: ConsoleWatch) => watch.errors.filter((e) => !/ 403 .*\/me\)$/.test(e));

const copied = (page: Page) => page.evaluate(() => (globalThis as unknown as { navigator: { clipboard: { readText(): Promise<string> } } }).navigator.clipboard.readText());

/** A room made as the page's first step says. Gives what joining it takes. */
async function makeRoom(dm: Reader, name: string): Promise<{ roomId: string; password: string }> {
  await openPage(dm.page, `${server.origin}/`);
  await dm.type("Room name", name);
  await dm.type("Your name", "Dana");
  const password = await dm.page.getByLabel("Player password").inputValue();
  await dm.press("Create room");
  await dm.press("Copy DM link");
  const dmLink = await copied(dm.page);
  const roomId = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(dmLink)?.[1];
  assert.ok(roomId, "Copy DM link copied the DM link");
  await dm.press("I saved my DM link");
  await dm.press("Continue to the room");
  await dm.page.locator(".konvajs-content").first().waitFor();
  return { roomId: roomId.replace("-", ""), password };
}

async function deleteRoom(context: BrowserContext, roomId: string, name: string): Promise<void> {
  const res = await context.request.delete(`${server.origin}/api/rooms/${roomId}`, { headers: { Origin: server.origin }, data: { name } });
  if (!res.ok()) console.error(`Deleting room ${roomId} answered ${res.status()}`);
}

async function pickMap(dm: Reader, file: string): Promise<void> {
  await dm.open("Scenes");
  await dm.press("New scene…");
  await dm.press("Map image");
  const chooser = dm.page.waitForEvent("filechooser");
  await dm.press("Choose a map image");
  await (await chooser).setFiles(file);
}

const state = (s: Seat): RoomState => s.socket.state!;
const goblins = (s: Seat): Token[] => Object.values(state(s).tokens).filter((t) => t.kind === "monster");
const bree = (s: Seat) => Object.values(state(s).characters).find((c) => c.name === "Bree")!;
const hpOf = (s: Seat, token: Token): number => ("inline" in state(s).tokens[token.id]!.actor ? (state(s).tokens[token.id]!.actor as { inline: { hp: { cur: number } } }).inline.hp.cur : NaN);
const acting = (s: Seat) => state(s).encounter?.entries.find((e) => e.id === state(s).encounter?.activeEntryId) ?? null;

/** Waits until the map itself is in sight at each spot, as a person aims: a few toasts at once cover most of a phone on its side, and a tap on one only puts it away. */
async function inSight(page: Page, ...spots: readonly { x: number; y: number }[]): Promise<void> {
  for (const spot of spots) await waitFor(`the map in sight at ${Math.round(spot.x)}, ${Math.round(spot.y)}`, () => assertCanvasAt(page, spot).then(() => true, () => null));
}

async function drag(layout: Layout, page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  if (layout.touch) {
    const cdp = await page.context().newCDPSession(page);
    await touchSwipe(cdp, from, to, { steps: 12 });
    return cdp.detach();
  }
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

describe("raccoon-vtt: the DM quick start and the player guide, followed", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    // A map with a clear drawn grid, under a name that says no size, as a DM's own file.
    copyFileSync(path.join(ROOT, "public/starter/cavern-battlemap/fe-01.webp"), path.join(work, "cavern.webp"));
    copyFileSync(path.join(ROOT, "public/starter/cavern-battlemap/fe-01.webp"), path.join(work, "cavern_40x40.webp"));
    await sharp({ create: { width: 800, height: 600, channels: 3, background: "#6b705c" } }).png().toFile(path.join(work, "meadow.png"));
  });

  after(async () => {
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  for (const layout of LAYOUTS) {
    test(`fe-start-1. both pages lead from an empty room through a first fight, on a ${layout.name}`, async () => {
      const name = `E2E fe start ${layout.name} ${new Date().toISOString().slice(0, 19)}`;
      const dana = await seat("dana", layout);
      const morgan = await seat("morgan", layout);
      const tv = await seat("tv", { ...COMPUTER, width: 1280, height: 720 });
      const dm = new Reader(dana.page, "dm", layout.touch);
      const player = new Reader(morgan.page, "player", layout.touch);
      const seats = [dana, morgan, tv];
      let roomId = "";
      let ops: OpSocket | null = null;
      /** Does what should put a roll in the room, and waits for it. */
      const rolls = async (what: string, act: () => Promise<void>) => {
        const count = () => state(dana).log.filter((e) => e.data?.type === "dice").length;
        const was = count();
        await act();
        await waitFor(what, () => (count() > was ? true : null));
      };
      const shot = (page: Page, what: string) => shots.take(page, `fe-start-1-${layout.name.replaceAll(/\W+/g, "-")}-${what}`);
      try {
        // The room.
        ({ roomId } = await makeRoom(dm, name));
        await waitFor("the DM's snapshot", () => dana.socket.state);
        const mat = state(dana).meta.playerSceneId!;
        assert.equal(state(dana).scenes[mat]!.fogEnabled, false, "everyone can see the battle mat a room opens on");

        // The map.
        await pickMap(dm, path.join(work, "cavern.webp"));
        await dm.press("Upload and create");
        await dm.page.getByText(/^Found a grid of /).filter({ visible: true }).waitFor();
        if (await dm.shows("Apply")) await dm.press("Apply");
        await dm.press("Done");
        assert.equal(state(dana).meta.playerSceneId, mat, "the players stay where they were");
        await dm.press("Move players here");
        const cavern = await waitFor("the players on the new map", () => (state(dana).meta.playerSceneId === mat ? null : state(dana).meta.playerSceneId));
        await dm.closeIfOver("Scenes");
        await dm.press("Fog");
        const view = { from: { x: layout.width * 0.12, y: layout.height * 0.27 }, to: { x: layout.width * 0.58, y: layout.height * 0.6 } };
        await restingCamera(dm.page);
        await inSight(dm.page, view.from, view.to);
        await drag(layout, dm.page, view.from, view.to);
        const words = await waitFor("the button that reveals it", async () => ((await dm.shows("Reveal to players")) ? "Reveal to players" : (await dm.shows("Reveal")) ? "Reveal" : null));
        await dm.press(words);
        await waitFor("the ground shown to the players", () => Object.keys(state(dana).fogTiles).some((key) => key.startsWith(`${cavern}:`)) || null);
        assert.equal(state(dana).fogDrafts[cavern], undefined, "the draft went with it");
        await shot(dm.page, "fog");

        // The monsters, aimed by a tap where the screen takes one and by keys elsewhere.
        await dm.open("Monsters");
        await dm.page.getByLabel("Search monsters").fill("goblin");
        await dm.tap(dm.page.getByRole("button", { name: /^Goblin Warrior/ }).filter({ visible: true }).first());
        await dm.type("How many", "3");
        await dm.find("Place 3 on the map");
        await dm.press("Hidden from players");
        await dm.press("Place 3 on the map");
        const aim = async () => {
          if (layout.touch) {
            const spot = { x: layout.width * 0.35, y: layout.height * 0.45 };
            await inSight(dm.page, spot);
            return dm.page.touchscreen.tap(spot.x, spot.y);
          }
          await dm.page.keyboard.press("ArrowLeft");
          await dm.page.keyboard.press("Enter");
        };
        await aim();
        await waitFor("three goblins", () => (goblins(dana).length === 3 ? true : null));
        assert.ok(goblins(dana).every((t) => t.visibility === "dm"), "they lie in wait");

        // The players: Morgan joins by the link and makes Bree.
        await dm.open("Menu");
        await dm.press("Copy player link");
        await openPage(player.page, await copied(dm.page));
        await dm.closeIfOver("Menu");
        await player.type("Your name", "Morgan");
        await player.press("Join");
        await player.press("Make your character");
        await player.page.getByLabel("Name", { exact: true }).fill("Bree");
        await player.page.getByLabel("Max HP").fill("24");
        await player.page.getByLabel("Armor Class").fill("10");
        await player.press("Create");
        await player.page.getByText("First steps", { exact: true }).filter({ visible: true }).waitFor();
        await shot(player.page, "first-steps");
        const cookie = (await dana.context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
        ops = await OpSocket.open({ origin: server.origin, roomId, cookie });
        // What First steps fills in, which fe-charstart and dm-characters press through.
        await ops.send({ t: "character.update", characterId: bree(dana).id, patch: { level: 3, classes: [{ id: "cleric", level: 3 }], stats: STATS } } as never);
        await player.closeIfOver("Characters");
        // "To open your character at any time, press your name at the top of the screen and pick its sheet."
        await player.tap(player.page.locator('[data-chip="you"]').first());
        await player.tap(player.page.getByRole("menuitem", { name: "Bree's sheet" }));
        await player.press("Place my token");
        const thief = await waitFor("Bree on the map", () => Object.values(state(dana).tokens).find((t) => t.kind === "pc"));
        assert.equal(thief.sceneId, cavern);
        await player.closeIfOver("Characters");

        // The DM checks what the group sees.
        await dm.press("DM", dm.page.locator("header"));
        await dm.press("View as the party");
        await dm.page.getByText(/^Viewing as the party/).filter({ visible: true }).waitFor();
        await dm.press("Exit");

        // The fight.
        await dm.open("Initiative");
        await dm.press("Everyone here");
        await waitFor("all four in the fight", () => (state(dana).encounter?.entries.length === 4 ? true : null));
        await player.open("Initiative");
        const order = player.page.locator('dialog, [role="tabpanel"]').filter({ has: player.page.getByRole("button", { name: "Bree options" }) });
        if (!(await player.shows("Roll", order))) await player.press("⋯", order);
        await player.press("Roll", order);
        await waitFor("Morgan's Initiative", () => (state(dana).encounter!.entries.every((e) => e.value !== null) ? true : null));
        await player.closeIfOver("Initiative");
        assert.equal(goblins(morgan).length, 0, "the goblins lie hidden from Morgan");
        await dm.press("Start");
        await dm.closeIfOver("Initiative");
        const turnOf = async (who: "monster" | "pc") => {
          for (let i = 0; i < 4 && state(dana).tokens[acting(dana)!.tokenId!]!.kind !== who; i++) {
            await sleep(READ_MS);
            const was = acting(dana)!.id;
            await dm.press("Next", dm.page.locator("header, [data-rvtt-strip]"));
            await waitFor("the next turn", () => (acting(dana)?.id !== was ? true : null));
          }
          return state(dana).tokens[acting(dana)!.tokenId!]!;
        };

        // A goblin's turn: it shows itself, and its attack goes from the card to Bree.
        await waitFor("a turn", () => acting(dana));
        const goblin = await turnOf("monster");
        await waitFor("the goblin in Morgan's sight", () => state(morgan).tokens[goblin.id]);
        const card = await dm.openCard();
        // A natural 1 or 20 compares nothing, so the goblin may attack again.
        const against = card.getByText(/^Against Bree \(AC\s10\):\s(?:hit|miss)/).filter({ visible: true }).first();
        for (let i = 0; i < 6 && !(await against.isVisible()); i++) {
          await dm.press("Attack", card);
          await sleep(READ_MS);
        }
        await against.waitFor();
        await dm.press("Damage", card);
        await card.getByText("Apply to", { exact: true }).waitFor();
        await sleep(READ_MS);
        await dm.tap(card.getByRole("button", { name: /^Apply \d+ .* to Bree$/ }));
        await waitFor("Bree hurt", () => (bree(dana).actor.hp.cur < 24 ? true : null));
        await shot(dm.page, "goblin-turn");
        await dm.press("Undo");
        await waitFor("Bree's HP back", () => (bree(dana).actor.hp.cur === 24 ? true : null));

        // Any other damage, a condition and a creature shown, in the token's action bar.
        // The open card lies over an upright phone's map, and in a small window over the action bar. It folds to its line again, or closes with its X.
        const fold = card.getByRole("button", { name: /^Collapse / });
        await dm.tap((await fold.isVisible()) ? fold : card.getByRole("button", { name: /^Dismiss / }));
        const hidden = await waitFor("a goblin still hidden", () => goblins(dana).find((t) => t.visibility === "dm"));
        if (layout.touch) {
          await showCells(dm.page, { w: 40, h: 40 }, [hidden]);
          const p = await pagePoint(dm.page, { w: 40, h: 40 }, { x: hidden.x + 0.5, y: hidden.y + 0.5 });
          await dm.page.touchscreen.tap(p.x, p.y);
        } else {
          await dm.page.keyboard.press("Control+k");
          await dm.page.getByRole("combobox").fill("goblin");
          await dm.tap(dm.page.locator(`[data-search-row="token:${hidden.id}"]`));
        }
        const bar = dm.page.getByRole("dialog", { name: /actions$/ });
        await bar.waitFor();
        await bar.getByLabel("HP change").fill("7");
        await dm.press("Apply", bar);
        await waitFor("the goblin hurt", () => (hpOf(dana, hidden) === 3 ? true : null));
        await dm.press("Conditions", bar);
        await dm.tap(bar.getByRole("button", { name: /^Prone/ }).first());
        await sleep(READ_MS);
        if (!(await dm.shows("Show", bar))) await dm.press("Expand", bar);
        await dm.press("Show", bar);
        await waitFor("the goblin shown to Morgan", () => state(morgan).tokens[hidden.id]);
        await shot(dm.page, "action-bar");
        await dm.tap(bar.getByRole("button", { name: "Close", exact: true }));

        // Morgan's turn.
        await turnOf("pc");
        await player.page.getByText("Your turn", { exact: true }).filter({ visible: true }).first().waitFor();
        const endTurn = (await (await player.find("End turn", player.page.locator("header, [data-rvtt-strip]"))).elementHandle())!;
        const at = () => state(dana).tokens[thief.id]!;
        const before = { x: at().x, y: at().y };
        await player.press("Find my token");
        if (layout.touch) {
          const cells = { w: 40, h: 40 };
          const [from, to] = [await pagePoint(player.page, cells, { x: before.x + 0.5, y: before.y + 0.5 }), await pagePoint(player.page, cells, { x: before.x + 0.5, y: before.y + 1.5 })];
          for (const p of [from, to]) await assertCanvasAt(player.page, p);
          await drag(layout, player.page, from, to);
        } else await player.page.keyboard.press("ArrowDown");
        await waitFor("Bree a square on", () => (at().x !== before.x || at().y !== before.y ? true : null));
        // "If the card isn't there, close your token's action bar with its X."
        await sleep(READ_MS);
        if (!(await player.page.locator('[data-alert="turn"]').isVisible())) await player.tap(player.page.getByRole("dialog", { name: "Bree actions" }).getByRole("button", { name: "Close", exact: true }));
        const own = await player.openCard();
        await rolls("Morgan's attack", () => player.press("Attack", own));
        await rolls("Morgan's damage", () => player.press("Damage", own));
        // The DM's message offers the same names. The goblin it names is the one hurt, by what it says.
        const offer = dm.page.getByRole("button", { name: /^Apply \d+ .* to Goblin Warrior/ }).filter({ visible: true }).first();
        const [, amount, number] = /^Apply (\d+) .* to Goblin Warrior \(?(\d+)\)?$/.exec((await offer.getAttribute("aria-label")) ?? "") ?? [];
        const struck = goblins(dana).find((t) => t.number === Number(number));
        assert.ok(struck, "the message names one goblin by its number");
        const hp = new Map(goblins(dana).map((t) => [t.id, hpOf(dana, t)]));
        await dm.tap(offer);
        await waitFor("the struck goblin hurt", () => (hpOf(dana, struck) !== hp.get(struck.id) ? true : null));
        for (const t of goblins(dana)) assert.equal(hpOf(dana, t), Math.max(0, hp.get(t.id)! - (t.id === struck.id ? Number(amount) : 0)), `Goblin Warrior ${t.number}`);
        await player.press("Use a slot…", own);
        await player.tap(own.getByRole("button", { name: /^Use a level 1 spell slot/ }));
        await shot(player.page, "own-turn");
        await player.open("Dice");
        await player.page.getByText("Spells", { exact: true }).filter({ visible: true }).first().scrollIntoViewIfNeeded();
        await rolls("the spell's attack", () => player.tap(player.page.getByRole("button", { name: "Attack, Guiding Bolt", exact: true })));
        await player.closeIfOver("Dice");
        // End turn is the button that came up with the turn. One that comes up anew as the flare of "Your turn" ends loses the focus, and a press in the half second after.
        await player.page.locator(".rvtt-turn-notice").waitFor({ state: "detached" });
        await sleep(READ_MS);
        assert.ok(await endTurn.evaluate((el) => (el as unknown as { isConnected: boolean }).isConnected), "End turn came up anew during the turn");
        await player.press("End turn", player.page.locator("header, [data-rvtt-strip]"));
        await player.page.getByText("Bree's turn is over.", { exact: true }).filter({ visible: true }).waitFor();

        // Morgan heals, rolls and whispers.
        await player.press("Find my token");
        const mine = player.page.getByRole("dialog", { name: "Bree actions" });
        await player.press("Damage", mine);
        await mine.getByLabel("HP change").fill("5");
        await player.press("Apply", mine);
        await waitFor("Bree at 19", () => (bree(dana).actor.hp.cur === 19 ? true : null));
        await player.open("Dice");
        const formula = player.page.getByLabel("Dice formula").locator("xpath=ancestor::div[.//button[contains(., 'Roll')]][1]");
        await player.press("d20");
        await rolls("the d20", () => player.press("Roll", formula));
        await player.page.getByLabel("Dice formula").fill("1d20+5 Stealth");
        await rolls("the typed roll", () => player.page.keyboard.press("Enter"));
        await player.closeIfOver("Dice");
        await player.press("Chat", player.page.locator("header"));
        const to = player.page.getByLabel("Send to");
        assert.match((await to.locator("option").first().textContent()) ?? "", /^To: Everyone$/);
        await to.selectOption({ label: "To: The DM (whisper)" });
        await player.page.getByRole("textbox", { name: /^(?:Message|Whisper)/ }).fill("I look behind the rocks.");
        await player.page.keyboard.press("Enter");
        await waitFor("the whisper", () => dana.socket.everSaw("I look behind the rocks.") || null);
        await player.closeIfOver("Chat");
        await player.open("Menu");
        await player.press("This device");
        for (const word of ["Interface size", "Theme"]) await player.find(word);

        // The fight's end.
        await dm.open("Initiative");
        await dm.press("End the fight");
        await dm.tap(dm.page.getByRole("button", { name: "End the fight?" }));
        await waitFor("the fight over", () => (state(dana).encounter === null ? true : null));
        await dm.closeIfOver("Initiative");

        // A character the DM makes, gives to its player and places.
        await dm.open("Characters");
        await dm.press("New character…");
        await dm.page.getByLabel("Name", { exact: true }).fill("Cora");
        await dm.tap(dm.page.getByRole("button", { name: "Create", exact: true }));
        const cora = await waitFor("Cora", () => Object.values(state(dana).characters).find((c) => c.name === "Cora"));
        await dm.press("Place a token");
        await aim();
        await waitFor("Cora on the map", () => Object.values(state(dana).tokens).find((t) => "ref" in t.actor && t.actor.ref === cora.id));
        // Her page is still open where the panel stands beside the map. Elsewhere it is opened again, from the list if need be.
        if (!(await dm.shows("Players"))) await dm.open("Characters");
        if (!(await dm.shows("Players"))) await dm.tap(dm.page.getByRole("button", { name: /\bCora\b/ }).last());
        await dm.press("Players");
        await dm.tap(dm.page.getByText("Morgan", { exact: true }).filter({ visible: true }).last());
        await waitFor("Cora given to Morgan", () => (state(dana).characters[cora.id]!.ownerIds.length === 1 ? true : null));
        await dm.closeIfOver("Characters");
        await player.closeIfOver("Menu");
        await player.tap(player.page.locator('[data-chip="you"]').first());
        await player.page.getByRole("menuitem", { name: "Cora's sheet" }).waitFor();
        await player.page.keyboard.press("Escape");

        // A TV and a second DM.
        await dm.open("DM");
        await dm.press("Table display");
        await dm.press("Add a TV");
        const code = (await dm.page.getByText(/^[0-9A-Z]{4} [0-9A-Z]{4} [0-9A-Z]{2}$/).first().textContent())!;
        const screen = new Reader(tv.page, "dm", false);
        await openPage(tv.page, `${server.origin}/`);
        await screen.press("Set up this screen");
        await tv.page.getByLabel("Code from the DM's screen").fill(code);
        await screen.press("Connect");
        await tv.page.locator(".konvajs-content").first().waitFor();
        await dm.closeIfOver("DM");
        await dm.open("Menu");
        await dm.press("Members");
        await dm.press("DM devices");
        await dm.press("Add a DM device");
        await dm.page.getByText(/#invite=/).first().waitFor();

        for (const s of seats) assert.deepEqual(unexpected(s.watch), [], s.watch.label);
      } catch (err) {
        for (const s of seats) await shot(s.page, `failed-${s.watch.label}`);
        throw err;
      } finally {
        ops?.close();
        if (roomId) await deleteRoom(dana.context, roomId, name);
        for (const s of seats) await s.context.close();
      }
    });
  }

  test("fe-start-2. a map with no grid of its own opens the box to line one up, and a file named with its size and a starter map skip it", async () => {
    const name = `E2E fe start maps ${new Date().toISOString().slice(0, 19)}`;
    const dana = await seat("dana", PHONE);
    const dm = new Reader(dana.page, "dm", true);
    const { roomId } = await makeRoom(dm, name);
    try {
      await waitFor("the DM's snapshot", () => dana.socket.state);
      /** The scene `act` makes, once the DM's page shows it. */
      const made = async (act: () => Promise<void>) => {
        const had = new Set(Object.keys(state(dana).scenes));
        await act();
        const scene = await waitFor("the new scene", () => Object.values(state(dana).scenes).find((x) => !had.has(x.id) && x.map !== undefined));
        await dm.page.getByText(new RegExp(`^Only you see ${scene.name}\\b`)).filter({ visible: true }).first().waitFor();
        return scene;
      };
      await made(async () => {
        await pickMap(dm, path.join(work, "meadow.png"));
        await dm.press("Upload and create");
      });
      await dm.page.getByText(/^Drag a box over 3 by 3 squares of the art/).filter({ visible: true }).waitFor();
      await dm.find("Done");
      await shots.take(dm.page, "fe-start-2-no-grid");
      const sized = await made(async () => {
        await pickMap(dm, path.join(work, "cavern_40x40.webp"));
        await dm.press("Upload and create");
      });
      assert.deepEqual([sized.bounds.w, sized.bounds.h], [40, 40]);
      await restingCamera(dm.page);
      assert.equal(await dm.shows("Done"), false, "a file named with its size skips the grid");
      await made(async () => {
        await dm.open("Scenes");
        await dm.press("New scene…");
        await dm.press("Map image");
        await dm.press("From starter packs…");
        const packs = dm.page.getByRole("dialog", { name: "Starter maps" });
        await dm.tap(packs.getByRole("button", { name: /^Dyson Logos maps/ }));
        await dm.tap(packs.locator("img").first());
        await dm.tap(packs.getByRole("button", { name: "Use", exact: true }));
      });
      await restingCamera(dm.page);
      assert.equal(await dm.shows("Done"), false, "a starter map skips the grid");
      // The number typed is the one placed, also where a tap leaves the field its focus, as on an iPhone.
      await dm.open("Monsters");
      await dm.page.getByLabel("Search monsters").fill("goblin");
      await dm.tap(dm.page.getByRole("button", { name: /^Goblin Warrior/ }).filter({ visible: true }).first());
      await dm.type("How many", "3");
      await (await dm.find("Place 3 on the map")).evaluate((el) => (el as unknown as { click(): void }).click());
      await dm.page.getByText(/ to place 3 × Goblin Warrior/).filter({ visible: true }).first().waitFor();
      await dm.tap(dm.page.getByRole("button", { name: "Cancel", exact: true }));
      // "To uncover all of it, open ⋯ and press Remove all fog twice."
      await dm.press("Move players here");
      const shown = await waitFor("the players on it", () => (state(dana).scenes[state(dana).meta.playerSceneId!]?.map ? state(dana).meta.playerSceneId : null));
      const uncovered = () => Object.keys(state(dana).fogTiles).some((key) => key.startsWith(`${shown}:`));
      assert.equal(uncovered(), false, "the map starts covered for them");
      await dm.closeIfOver("Scenes");
      await dm.press("Fog");
      await dm.press("⋯");
      await dm.press("Remove all fog");
      await dm.tap(dm.page.getByRole("button", { name: "Remove all fog?" }));
      await waitFor("the fog gone", () => uncovered() || null);
      assert.deepEqual(unexpected(dana.watch), []);
    } finally {
      await deleteRoom(dana.context, roomId, name);
      await dana.context.close();
    }
  });

  /** Presses a link into the docs and gives the page it opens in a new tab, which cannot reach back. */
  async function newTab(from: Page, press: () => Promise<void>): Promise<{ title: string; address: string }> {
    const [tab] = await Promise.all([from.context().waitForEvent("page"), press()]);
    await tab.locator("article h1").waitFor();
    const at = { title: await tab.title(), address: new URL(tab.url()).pathname + new URL(tab.url()).hash };
    assert.equal(await tab.evaluate(() => (globalThis as unknown as { opener: unknown }).opener), null, "the new tab has no opener");
    await tab.close();
    return at;
  }

  const tabOf = (doc: DocEntry) => ({ title: `RaccoonVTT · ${doc.title}`, address: doc.path });
  const [QUICK_START, PLAYER_GUIDE] = [tabOf(STARTS.dm), tabOf(STARTS.player)];

  test("fe-start-3. Home and every step of joining lead to the page for who is there, in a new tab, with what was typed still in place", async () => {
    const name = `E2E fe start links ${new Date().toISOString().slice(0, 19)}`;
    const dana = await seat("dana", COMPUTER);
    const { roomId, password } = await makeRoom(new Reader(dana.page, "dm", false), name);
    try {
      for (const layout of [PHONE, { ...PHONE, name: "small phone", width: 320, height: 568 }, COMPUTER]) {
        for (const size of ["1", "1.3"]) {
          const at = `${layout.width}x${layout.height} at ${size}`;
          const visitor = await seat("visitor", layout);
          const { page } = visitor;
          const tap = (target: Locator) => (layout.touch ? target.tap() : target.click());
          const link = (words: string) => page.getByRole("link", { name: `${words} (opens in a new tab)` });
          try {
            await page.addInitScript((size) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", size), size);
            await openPage(page, `${server.origin}/`);
            await page.getByLabel("Room name").fill("Half a room");
            const start = link("DM quick start");
            await start.scrollIntoViewIfNeeded();
            assert.ok((await start.boundingBox())!.height >= 44, `${at}: the link on Home is under 44 px`);
            // On one line, and where it stands under the words before it, at their left edge.
            const edges = await start.evaluate((el) => {
              type Box = { left: number; top: number; height: number };
              type Node = { firstChild: Node | null; getBoundingClientRect(): Box; parentElement: Node | null; querySelector(s: string): Node };
              const g = globalThis as unknown as { document: { createRange(): { selectNodeContents(n: Node): void; getClientRects(): ArrayLike<Box> } } };
              const lines = (n: Node) => {
                const range = g.document.createRange();
                range.selectNodeContents(n);
                return Array.from(range.getClientRects());
              };
              const words = (el as unknown as Node).querySelector("[data-words]");
              const before = (el as unknown as Node).parentElement!.parentElement!.firstChild!;
              return { words: lines(words)[0]!, rows: new Set(lines(words).map((r) => Math.round(r.top))).size, before: lines(before)[0]! };
            });
            assert.equal(edges.rows, 1, `${at}: the link's name wraps`);
            if (edges.words.top > edges.before.top + edges.before.height) assert.ok(Math.abs(edges.words.left - edges.before.left) <= 1, `${at}: the link starts ${edges.words.left - edges.before.left} px off the words over it`);
            assert.deepEqual(alignmentLines(await measureAlignment(page.locator("section").filter({ has: start })), `Create a room at ${at}`), []);
            await shots.take(page, `fe-start-3-home-${layout.width}-${size}`);
            assert.deepEqual(await newTab(page, () => tap(start)), QUICK_START, at);
            assert.equal(await page.getByLabel("Room name").inputValue(), "Half a room", at);

            const guide = link("Player guide");
            await openPage(page, `${server.origin}/r/${roomId}`);
            await page.getByLabel("Player password").fill("half a pass");
            assert.deepEqual(await newTab(page, () => tap(guide)), PLAYER_GUIDE, `${at}, the password step`);
            assert.equal(await page.getByLabel("Player password").inputValue(), "half a pass", at);
            await page.getByLabel("Player password").fill(password);
            await page.getByRole("button", { name: "Next", exact: true }).click();
            await page.getByLabel("Your name").fill("Robin");
            await page.getByRole("radio").nth(4).check({ force: true });
            assert.deepEqual(alignmentLines(await measureAlignment(guide.locator("xpath=../..")), `the link under the join cards at ${at}`), []);
            await shots.take(page, `fe-start-3-join-${layout.width}-${size}`);
            assert.deepEqual(await newTab(page, () => tap(guide)), PLAYER_GUIDE, `${at}, who are you`);
            assert.equal(await page.getByLabel("Your name").inputValue(), "Robin", at);
            assert.ok(await page.getByRole("radio").nth(4).isChecked(), `${at}: the color picked`);
            assert.deepEqual(unexpected(visitor.watch), [], at);
          } finally {
            await visitor.context.close();
          }
        }
      }
      // The wait for the DM's answer goes on behind the new tab.
      const mode = await dana.context.request.post(`${server.origin}/api/rooms/${roomId}/join-mode`, { headers: { Origin: server.origin }, data: { mode: "ask_only" } });
      assert.ok(mode.ok(), `join-mode answered ${mode.status()}`);
      const asker = await seat("asker", PHONE);
      try {
        await openPage(asker.page, `${server.origin}/r/${roomId}`);
        const guide = asker.page.getByRole("link", { name: /^Player guide/ });
        await asker.page.getByLabel("Your name").fill("Sam");
        assert.deepEqual(await newTab(asker.page, () => guide.tap()), PLAYER_GUIDE, "asking to join");
        await asker.page.getByRole("button", { name: /^Ask to join/ }).tap();
        const waits = asker.page.getByText(/^Waiting for the DM/).filter({ visible: true }).first();
        await waits.waitFor();
        assert.deepEqual(await newTab(asker.page, () => guide.tap()), PLAYER_GUIDE, "waiting for the DM");
        assert.ok(await waits.isVisible(), "the request still waits");
      } finally {
        await asker.context.close();
      }
    } finally {
      await deleteRoom(dana.context, roomId, name);
      await dana.context.close();
    }
  });

  test("fe-start-4. in the room each role's Menu, empty Initiative and search lead to its own page, and the room stays as it was", async () => {
    const name = `E2E fe start room ${new Date().toISOString().slice(0, 19)}`;
    const dana = await seat("dana", COMPUTER);
    const morgan = await seat("morgan", COMPUTER);
    const dm = new Reader(dana.page, "dm", false);
    const player = new Reader(morgan.page, "player", false);
    const { roomId, password } = await makeRoom(dm, name);
    /** The Help group of the Menu a page or a preview shows, by each row's first line. */
    const help = async (scope: Page | Locator) => {
      const part = scope.getByRole("region", { name: "Help", exact: true });
      await part.waitFor();
      return { part, rows: (await part.getByRole("button").allInnerTexts()).map((text) => text.split("\n")[0]) };
    };
    const row = (scope: Page | Locator, words: string) => scope.getByRole("button", { name: new RegExp(`^${words}`) });
    try {
      await openPage(morgan.page, `${server.origin}/r/${roomId}#pw=${encodeURIComponent(password)}`);
      await player.type("Your name", "Morgan");
      await player.press("Join");
      await morgan.page.locator(".konvajs-content").first().waitFor();
      await waitFor("both in the room", () => dana.socket.state && morgan.socket.state);

      // The Menu, with a message half written.
      await player.press("Chat", morgan.page.locator("header"));
      const draft = morgan.page.getByRole("textbox", { name: "Message", exact: true });
      await draft.fill("Can I hide behind");
      const sockets = morgan.socket.sockets;
      await player.open("Menu");
      const mine = await help(morgan.page);
      assert.deepEqual(mine.rows, ["Player guide", "About"]);
      assert.deepEqual(await newTab(morgan.page, () => row(mine.part, "Player guide").click()), PLAYER_GUIDE);
      await player.press("Chat", morgan.page.locator("header"));
      assert.equal(await draft.inputValue(), "Can I hide behind");
      assert.equal(morgan.socket.sockets, sockets, "the room stayed connected");
      await dm.open("Menu");
      const hers = await help(dana.page);
      assert.deepEqual(hers.rows, ["DM quick start", "DM guide", "About"]);
      assert.deepEqual(await newTab(dana.page, () => row(hers.part, "DM quick start").click()), QUICK_START);
      assert.equal((await newTab(dana.page, () => row(hers.part, "DM guide").click())).address, "/docs/dm-guide");

      // Initiative before a fight.
      await player.open("Initiative");
      const turn = morgan.page.getByRole("link", { name: "See how a turn goes (opens in a new tab)" });
      assert.deepEqual(await newTab(morgan.page, () => turn.click()), { ...PLAYER_GUIDE, address: `${STARTS.player.path}#your-turn` });
      await dm.open("Initiative");
      assert.deepEqual(await newTab(dana.page, () => dana.page.getByRole("link", { name: "DM quick start (opens in a new tab)" }).click()), { ...QUICK_START, address: `${STARTS.dm.path}#the-fight` });

      // The search, by both of its keys.
      for (const [page, typed, first, to] of [
        [morgan.page, "help", "Player guide", PLAYER_GUIDE],
        [morgan.page, "take my turn", "Player guide", PLAYER_GUIDE],
        [dana.page, "guide", "DM quick start", QUICK_START],
      ] as const) {
        for (const key of ["Enter", "Shift+Enter"]) {
          const opener = page.locator("header").getByRole("button", { name: /^Search/ });
          await opener.click();
          const box = page.getByRole("combobox");
          await box.fill(typed);
          await waitFor(`"${first}" first for "${typed}"`, async () => (await page.locator("[data-search-row]").first().innerText()).startsWith(first) || null);
          await shots.take(page, `fe-start-4-search-${typed.replaceAll(" ", "-")}`);
          assert.deepEqual(await newTab(page, () => page.keyboard.press(key)), to, `${typed}, ${key}`);
          await box.waitFor({ state: "detached" });
          assert.ok(await opener.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement), `${typed}, ${key}: the focus is back on Search`);
        }
      }

      // A fight takes the newcomer's line away, and View as Morgan has Morgan's Menu.
      await dana.page.getByRole("button", { name: "Nobody yet", exact: true }).click();
      await turn.waitFor({ state: "detached" });
      await dm.press("DM", dana.page.locator("header"));
      await dana.page.getByRole("menuitem", { name: "View as Morgan" }).click();
      const preview = dana.page.getByRole("dialog", { name: /^Viewing as Morgan/ });
      await preview.getByRole("tablist", { name: "Panels" }).getByRole("tab").last().click();
      await dana.page.getByRole("menuitemradio", { name: "Menu", exact: true }).last().click();
      assert.deepEqual((await help(preview)).rows, ["Player guide", "About"]);
      for (const s of [dana, morgan]) assert.deepEqual(unexpected(s.watch), [], s.watch.label);

      // The Help group's rows at every size.
      for (const layout of [PHONE, { ...PHONE, width: 320, height: 568 }, COMPUTER]) {
        for (const size of ["1", "1.3"]) {
          const look = await seat("dana again", layout);
          try {
            await look.context.addCookies(await dana.context.cookies(server.origin));
            await look.page.addInitScript((size) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", size), size);
            await openPage(look.page, `${server.origin}/r/${roomId}`);
            await look.page.locator(".konvajs-content").first().waitFor();
            await new Reader(look.page, "dm", layout.touch).open("Menu");
            const { part } = await help(look.page);
            await part.scrollIntoViewIfNeeded();
            assert.deepEqual(alignmentLines(await measureAlignment(part), `Help in the Menu at ${layout.width} at ${size}`), []);
            await shots.take(look.page, `fe-start-4-menu-${layout.width}-${size}`);
          } finally {
            await look.context.close();
          }
        }
      }
    } finally {
      await deleteRoom(dana.context, roomId, name);
      await morgan.context.close();
      await dana.context.close();
    }
  });
});

/** A stat block with one weapon and one spell that has a roll. */
const STATS = {
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
  saves: ["wis", "cha"],
  skills: {},
  spellAbility: "wis",
  adjust: {},
  defenses: {},
  rolls: [
    { id: "ls", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", mod: true, type: "slashing" }] },
    { id: "gb", name: "Guiding Bolt", kind: "spell", ability: "spell", level: 1, attack: { prof: true, bonus: 0 }, dice: [{ formula: "4d6", type: "radiant", upcast: "1d6" }] },
  ],
};
