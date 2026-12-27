import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type Route } from "playwright-core";
import sharp from "sharp";
import type { RoomState, Scene } from "#shared/model.ts";
import { ConsoleWatch, OpSocket, openSceneGroup, openSideTab, pickOption, pickTool, reopenRoom, sceneGroup, sceneGroupFold, Shots, sideTabName, SocketWatch, startServer, movePlayersLine, waitFor, openNewScene, type Server, newSceneFromVtt } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { foldLine, openGroup } from "./helpers/groups.ts";
import { pressScene } from "./helpers/pressAgain.ts";
import { SCENE_GROUP_NAMES } from "./helpers/sceneGroups.ts";
import { historyOf, playControl, setupHistory } from "./helpers/undoScope.ts";
import { chooseStarterWork, starterWork } from "./starterPick.ts";

/**
 * Scene setup (docs/design/design-v1-map-discovery.md 8): what players
 * see of a scene, chosen once. The real server serves the production build
 * to a DM on a computer, in a room made as a DM makes one, so it starts on
 * Explore for new scenes.
 *
 * - ss-1: the room's first Battle mat shows Everything, a new Battle mat
 *   starts on Explore, and a new Map image on Reveal by hand, while
 *   Explore's and Like's cards warn, whatever is picked. Room
 *   settings' New scenes shows the room's Explore with no "As before". On a
 *   scene with explored ground, Reveal by hand and the Party vision switch
 *   ask first, Escape and Cancel answer no, and Change goes on. Fog off in
 *   the fold makes Custom.
 * - ss-2: "Like Crypt" on a new map image copies fog, party vision with its
 *   light and Sight, and movement, and keeps "floor" walls. A Universal VTT
 *   import starts on Explore in place of its old fog box, and Like brings
 *   Crypt's light to its light row.
 * - ss-3: Cave's settings used on 3 scenes in one step, the sheet naming
 *   the players' scene, the reset of remembered maps and per-player maps
 *   joining, its ticks cleared after, then one Undo, named for Cave, puts
 *   all 3 back.
 * - ss-4: a question builds its change as it is answered, so Light and a
 *   phase's light changed while it was open stay, and gives focus back to
 *   the control that asked last, or keeps it on the fold's header when the
 *   fold closes over it.
 * - ss-5: Like reads its scene once a map upload, a starter copy or an
 *   import is done, each held by the test: changed meanwhile, the new scene
 *   copies the change, and deleted, it starts on the room's choice and a
 *   toast says so.
 * - dp-1a, on a DM session of its own (docs/design/design-v1-design-pass.md 4.1
 *   and 6): the scene settings page's groups as the panel kit's groups,
 *   each folded with its summary, on the line under its name at 320 x 568
 *   and 130% and on its line at 390 x 844, the chevron by the name's first
 *   line, the name under This scene, the folds kept through a reload, Fog
 *   and party vision chevron first and closed on another scene, and the
 *   map image's sentence above its buttons.
 * - wx-ui-1 and wx-ui-2 (docs/design/design-v1-weather.md 12), before dp-1a so its sign-ins have not spent the DM's snapshot
 *   budget for the minute: Light and weather on Arena sets rain, wind and its direction and one Undo in Play puts
 *   the old weather back, and fog, a sandstorm and Weather rules on rolls off compose as the picker says.
 * - ss-a, last on a DM session of its own: every new control measured
 *   with the alignment helper at 1440 x 900, 390 x 844 and 320 x 568, at
 *   100% and 130%, in light and dark: the form's Players see, the
 *   Universal VTT dialog's, the scene's Fog and vision with its fold
 *   open and a question asked, the copy sheet, and Room settings' New
 *   scenes.
 *
 * It runs with `pnpm test:e2e` on its own port: E2E_PORT plus
 * thirty-eight. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 38;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-scenesetup-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1280, height: 800 };
const LEAVE = "Players will see the build as it is now on everything they explored. Undo setup in Setup history does not bring back what they remembered.";
const WALLLESS = "This map has no walls yet, so party vision shows players all of it at once. Add walls first, or choose Reveal by hand.";
/** The same on New scene's cards, where Reveal by hand stands right under it. */
const WALLLESS_NEW = "No walls yet, so players see the whole map.";
const EXPLORE_HELP = "Players see what their characters see. Unseen ground stays dark, walls and all, and what they explored stays as they last saw it.";
const CUSTOM = "Custom: party vision is on and fog is off, so players see the whole map, dimmed outside what their characters see.";

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const consoles: ConsoleWatch[] = [];

// The guide's pictures of scene setup come from this run, so the room has a name a table would give it.
const run = { roomId: "", roomName: "The Sunken Keep", matId: "", arenaId: "", caveId: "", cryptId: "", dmLink: "" };

function scenes(state: RoomState | null): Scene[] {
  return Object.values(state?.scenes ?? {}).filter((s): s is Scene => s !== undefined);
}

function sceneOf(id: string): Scene | undefined {
  return dmSocket.state?.scenes[id];
}

/** Whether focus is on the element. */
function focused(target: Locator): Promise<boolean> {
  return target.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement);
}

/** Whether the party explored ground on a scene the DM views. */
function explored(sceneId: string): true | null {
  return Object.values(dmSocket.state?.exploredTiles ?? {}).some((t) => t?.sceneId === sceneId) || null;
}

/** The DM's uploads of a map image, from the new scene form or an import. */
const MAP_UPLOAD = /\/api\/rooms\/[^/]+\/assets\?kind=map/;
/** The DM's copy of a starter work into the room. */
const STARTER_COPY = /\/api\/rooms\/[^/]+\/assets\/starter$/;

/**
 * Presses `start`, holds the DM's request to `url` it sends, runs `step`
 * while it waits, then lets it go on, so the room changes during an
 * upload or a copy.
 */
async function whileHeld(url: RegExp, start: () => Promise<void>, step: () => Promise<void>): Promise<void> {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  let reached!: () => void;
  const held = new Promise<void>((resolve) => (reached = resolve));
  let finished: Promise<void> = Promise.resolve();
  const handler = (route: Route) => {
    finished = (async () => {
      reached();
      await gate;
      await route.continue();
    })();
    return finished;
  };
  await dm.route(url, handler);
  try {
    await start();
    await held;
    await step();
  } finally {
    open();
    await finished;
    await dm.unroute(url, handler);
  }
}

/** A scene's two switches and its Sight, as the settings set them. */
function seeOf(id: string): { fog: boolean; vision: boolean; light: string; perPlayer: boolean } | null {
  const s = sceneOf(id);
  return s ? { fog: s.fogEnabled, vision: s.vision?.on === true, light: s.vision?.light ?? "bright", perPlayer: s.vision?.perPlayer === true } : null;
}

/** A plain map image whose name gives its squares, so no grid is searched for and Line up grid stays shut. */
async function mapFile(name: string): Promise<string> {
  const file = path.join(work, name);
  await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 90, g: 80, b: 70 } } }).png().toFile(file);
  return file;
}

/** A Universal VTT file with one room of walls, as Dungeondraft writes one (maps.e2e.ts has the whole format). */
async function uvttFile(): Promise<string> {
  const image = await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 120, g: 110, b: 100 } } }).png().toBuffer();
  const content = {
    format: 0.3,
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 50 },
    line_of_sight: [
      [
        { x: 1, y: 1 },
        { x: 9, y: 1 },
        { x: 9, y: 7 },
        { x: 1, y: 7 },
        { x: 1, y: 1 },
      ],
    ],
    objects_line_of_sight: [],
    portals: [],
    environment: { baked_lighting: true, ambient_light: "ff404040" },
    lights: [],
    image: image.toString("base64"),
  };
  const file = path.join(work, "Barrow.dd2vtt");
  writeFileSync(file, JSON.stringify(content));
  return file;
}

/** The Scenes panel: a side tab on a computer, a sheet from the Panels button on a phone. */
async function scenesPanel(page: Page): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if ((await tabs.count()) > 0 && (await tabs.isVisible())) {
    await openSideTab(page, "Scenes");
    return page.getByRole("tabpanel", { name: sideTabName("Scenes") });
  }
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]');
  if ((await sheet.count()) > 0 && (await sheet.isVisible())) return sheet;
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Scenes/ }).click();
  await sheet.waitFor();
  return sheet;
}

/** Between a fold's words and its arrow (client/components/kinds/Open.tsx), in px at 100%. */
const FOLD_GAP = 8;

/** A panel's section or group by its label: the nearest around the heading, since a sheet is a section around them all, and a group is no section (components/Panel.tsx). */
function section(panel: Locator, label: string): Locator {
  return panel.getByRole("heading", { name: label, exact: true }).or(sceneGroupFold(panel, label)).first().locator("xpath=ancestor::*[self::section or @data-panel-group][1]");
}

function playersSee(within: Locator): Locator {
  return within.getByRole("radiogroup", { name: "Players see", exact: true });
}

/** The help on a Players see card, which describes the card's radio. */
async function cardHelp(group: Locator, name: string): Promise<string> {
  const id = await group.getByRole("radio", { name, exact: true }).getAttribute("aria-describedby");
  return (await group.page().locator(`[id="${id}"]`).textContent()) ?? "";
}

async function checked(group: Locator): Promise<string | null> {
  const radios = group.getByRole("radio");
  await radios.first().waitFor();
  for (let i = 0; i < (await radios.count()); i++) {
    const radio = radios.nth(i);
    if (await radio.isChecked()) return radio.getAttribute("value");
  }
  return null;
}

/** Shows the DM a scene from its row in the list, and waits for its settings to name it. */
async function view(sceneId: string, page: Page = dm): Promise<void> {
  const name = sceneOf(sceneId)!.name;
  const panel = await scenesPanel(page);
  // The row's button is named by the scene's name, then its size and kind.
  await pressScene(panel.getByRole("button", { name: new RegExp(`^${name}(?![A-Za-z])`) }).first());
  // The scene's name heads its settings with no section of its own, after New scene's (docs/design/design-v1-map-discovery.md 8.4).
  const field = panel.getByRole("textbox", { name: "Scene name" }).last();
  await waitFor(`${name}'s settings`, async () => ((await field.inputValue()) === name ? true : null));
  if (page === dm) await waitFor(`the DM on ${name}`, () => dmSocket.you?.sceneId === sceneId || null);
}

/** Makes a scene from the New scene form, Players see as `see` when given, and waits for it. `shot` is taken just before the scene is made. */
async function newScene(kind: "Battle mat" | "Map image", name: string, opts: { see?: string; file?: string; shot?: string } = {}): Promise<Scene> {
  const known = new Set(scenes(dmSocket.state).map((s) => s.id));
  const panel = await scenesPanel(dm);
  const form = await openNewScene(panel);
  await form.getByRole("radio", { name: kind, exact: true }).click();
  await form.getByRole("textbox", { name: "Scene name" }).fill(name);
  if (opts.see) await playersSee(form).getByRole("radio", { name: opts.see, exact: true }).check();
  if (opts.file) {
    await form.locator('input[type="file"][accept="image/*"]').first().setInputFiles(opts.file);
    if (opts.shot) {
      await form.getByRole("textbox", { name: "Scene name" }).scrollIntoViewIfNeeded();
      await shots.take(dm, opts.shot);
    }
    await form.getByRole("button", { name: "Upload and create" }).click();
  } else await form.getByRole("button", { name: "Create", exact: true }).click();
  const made = await waitFor(`the scene ${name}`, () => scenes(dmSocket.state).find((s) => s.name === name && !known.has(s.id)), 30_000);
  await waitFor(`the DM on ${name}`, () => dmSocket.you?.sceneId === made.id || null);
  return made;
}

describe("raccoon-vtt scene setup run", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: WIDE });
    dm = await dmContext.newPage();
    const watch = new ConsoleWatch("dm");
    watch.attach(dm);
    consoles.push(watch);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error(server?.output().split("\n").slice(-40).join("\n"));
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

  test("ss-1. the first mat shows Everything, a new mat starts on Explore, a new map image on Reveal by hand, warned, and leaving Explore asks first", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    run.dmLink = link;
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    run.matId = dmSocket.state!.meta.playerSceneId!;
    assert.equal(dmSocket.state!.meta.settings.newScenePlayers, "explore", "a new room starts new scenes on Explore");

    // The room's first mat: Everything, so players who join see a mat.
    let panel = await scenesPanel(dm);
    const shown = await openSceneGroup(panel, "Fog and vision");
    assert.equal(await checked(playersSee(shown)), "all");
    assert.deepEqual(seeOf(run.matId), { fog: false, vision: false, light: "bright", perPlayer: false });

    // A new mat starts on the room's Explore.
    const form = await openNewScene(panel);
    await form.getByRole("radio", { name: "Battle mat", exact: true }).click();
    assert.equal(await checked(playersSee(form)), "explore");
    assert.equal(await form.getByText(WALLLESS_NEW).count(), 0, "a mat warns of nothing");
    assert.equal(await form.getByText(/^\d+ × \d+ hexes$/).filter({ visible: true }).count(), 0, "on squares the two fields say what the mat holds");
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    const arena = await newScene("Battle mat", "Arena");
    run.arenaId = arena.id;
    assert.deepEqual(seeOf(arena.id), { fog: true, vision: true, light: "bright", perPlayer: false });
    assert.equal(arena.blockMovement, true);

    // A new map image starts on Reveal by hand. Explore's card warns, and Like Arena's, which copies Explore. A pick changes no words and moves nothing.
    panel = await scenesPanel(dm);
    const mapForm = await openNewScene(panel);
    await mapForm.getByRole("radio", { name: "Map image", exact: true }).click();
    const group = playersSee(mapForm);
    assert.equal(await checked(group), "reveal");
    const helps = async () => Promise.all(["Explore", "Reveal by hand", "Everything", "Like Arena"].map((name) => cardHelp(group, name)));
    const start = await helps();
    assert.deepEqual(start, [
      `${EXPLORE_HELP} ${WALLLESS_NEW}`,
      "Players see what you reveal with Fog.",
      "Players see the whole scene.",
      `Explore, Bright, Whole party, players' moves blocked. ${WALLLESS_NEW}`,
    ]);
    const gridTop = async () => (await mapForm.getByRole("radiogroup", { name: "Grid", exact: true }).boundingBox())!.y - (await group.boundingBox())!.y;
    const top = await gridTop();
    for (const name of ["Everything", "Like Arena", "Explore"]) {
      await group.getByRole("radio", { name, exact: true }).check();
      assert.deepEqual(await helps(), start, `the cards with ${name} picked`);
      assert.ok(Math.abs((await gridTop()) - top) < 0.25, `Grid moved with ${name} picked`);
    }
    await mapForm.scrollIntoViewIfNeeded();
    await shots.take(dm, "ss-1-new-map-explore-warned");
    // Each option is a radio named by its name and described by its help, and the group by the chosen help.
    const explore = group.getByRole("radio", { name: "Explore", exact: true });
    const described = await explore.getAttribute("aria-describedby");
    assert.equal(await group.getAttribute("aria-describedby"), described);
    await group.getByRole("radio", { name: "Reveal by hand", exact: true }).check();
    await mapForm.getByRole("button", { name: "Cancel", exact: true }).click();
    const cave = await newScene("Map image", "Cave", { file: await mapFile("cave_10x8.png"), shot: "ss-1-guide-new-map" });
    run.caveId = cave.id;
    assert.deepEqual(seeOf(cave.id), { fog: true, vision: false, light: "bright", perPlayer: false });
    assert.equal(cave.autoWalls, "floor");
    panel = await scenesPanel(dm);
    assert.equal(await checked(playersSee(await openSceneGroup(panel, "Fog and vision"))), "reveal");

    // Room settings: New scenes at the end, on the room's Explore, with no As before to go back to.
    await openSideTab(dm, "Menu");
    await dm.getByRole("button", { name: /^Room settings/ }).click();
    await openGroup(dm, "Players see on new scenes");
    const settings = dm.getByRole("group", { name: "Players see on new scenes" });
    await settings.waitFor();
    assert.equal(await settings.getByRole("radio", { name: /^Explore/ }).isChecked(), true);
    assert.equal(await settings.getByRole("radio", { name: /^As before/ }).count(), 0);
    await settings.scrollIntoViewIfNeeded();
    await shots.take(dm, "ss-1-room-settings-new-scenes");

    // The players move to Arena, where a creature that lends the party its sight explores.
    await ops.send({ t: "room.setPlayerScene", sceneId: arena.id });
    await ops.send({
      t: "token.create",
      token: {
        id: uuidv7(),
        sceneId: arena.id,
        kind: "npc",
        name: "Lantern bearer",
        size: "medium",
        x: 5,
        y: 5,
        visibility: "all",
        partyVision: true,
        light: { bright: 20, dim: 20 },
        actor: { inline: { hp: { cur: 10, max: 10, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" } },
      },
    });
    await view(arena.id);
    await waitFor("the party's explored ground on Arena", () => Object.values(dmSocket.state?.exploredTiles ?? {}).some((t) => t?.sceneId === arena.id) || null, 15_000);

    // Reveal by hand asks first. Focus stays on the radio, Explore stays chosen, and Escape answers no.
    panel = await scenesPanel(dm);
    const what = await openSceneGroup(panel, "Fog and vision");
    const see = playersSee(what);
    assert.equal(await checked(see), "explore");
    const reveal = see.getByRole("radio", { name: "Reveal by hand", exact: true });
    await reveal.click();
    const question = what.getByRole("group", { name: "Change what players see?" });
    await question.waitFor();
    assert.equal((await question.getByRole("status").filter({ hasText: /\S/ }).innerText()).trim(), LEAVE);
    assert.equal(await checked(see), "explore", "the question is answered before anything changes");
    await question.scrollIntoViewIfNeeded();
    await shots.take(dm, "ss-1-leave-explore-asks");
    await dm.keyboard.press("Escape");
    await question.waitFor({ state: "detached" });
    assert.deepEqual(seeOf(arena.id), { fog: true, vision: true, light: "bright", perPlayer: false });
    // Change goes on.
    await reveal.click();
    await question.getByRole("button", { name: "Change", exact: true }).click();
    await waitFor("Arena on Reveal by hand", () => (seeOf(arena.id)?.vision === false ? true : null));
    assert.equal(seeOf(arena.id)?.fog, true);
    await see.getByRole("radio", { name: "Explore", exact: true }).click();
    await waitFor("Arena on Explore again, asking nothing", () => (seeOf(arena.id)?.vision === true ? true : null));
    assert.equal(await what.getByRole("group", { name: "Change what players see?" }).count(), 0);

    // The fold of the two switches starts closed. Party vision off from it asks too, and Cancel answers no.
    const fold = foldLine(what, "Switches");
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
    assert.equal(await what.getByRole("switch", { name: "Fog", exact: true }).count(), 0);
    await fold.click();
    assert.equal(await fold.getAttribute("aria-expanded"), "true");
    await waitFor("the explored ground still there", () => Object.values(dmSocket.state?.exploredTiles ?? {}).some((t) => t?.sceneId === arena.id) || null, 15_000);
    await what.getByRole("switch", { name: "Party vision", exact: true }).click();
    const asked = what.getByRole("group", { name: "Change what players see?" });
    await asked.waitFor();
    await asked.getByRole("button", { name: "Cancel", exact: true }).click();
    await asked.waitFor({ state: "detached" });
    assert.equal(seeOf(arena.id)?.vision, true);

    // Fog off from the fold is Custom: no option chosen, its line, and the fold stays open. Explore puts it back.
    await what.getByRole("switch", { name: "Fog", exact: true }).click();
    await what.getByRole("group", { name: "Change what players see?" }).getByRole("button", { name: "Change", exact: true }).click();
    await waitFor("Arena's fog off", () => (seeOf(arena.id)?.fog === false ? true : null));
    await what.getByText(CUSTOM).waitFor();
    assert.equal(await checked(see), null);
    assert.equal(await fold.getAttribute("aria-expanded"), "true");
    await what.scrollIntoViewIfNeeded();
    await shots.take(dm, "ss-1-custom");
    await see.getByRole("radio", { name: "Explore", exact: true }).click();
    await waitFor("Arena on Explore", () => (seeOf(arena.id)?.fog === true && seeOf(arena.id)?.vision === true ? true : null));

    // The guide's picture: Arena dark, its lantern bearer lending the party its sight, the fold put away.
    await fold.click();
    await section(panel, "Light and weather").getByRole("radiogroup", { name: "Light level" }).getByRole("radio", { name: "Dark", exact: true }).check();
    await waitFor("Arena dark", () => (seeOf(arena.id)?.light === "dark" ? true : null));
    await what.getByText("Lends the party its sight").waitFor();
    await what.getByRole("heading", { name: "Fog and vision" }).evaluate((el) => (el as unknown as { scrollIntoView(o: unknown): void }).scrollIntoView({ block: "start" }));
    await shots.take(dm, "ss-1-guide-what-players-see");
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });

  test("ss-2. Like Crypt on a map image copies fog, party vision with its light and Sight, and movement, keeping floor walls, and a Universal VTT import starts on Explore", async () => {
    run.cryptId = uuidv7();
    await ops.send({
      t: "scene.create",
      scene: { id: run.cryptId, name: "Crypt", bounds: { w: 20, h: 14 }, fogEnabled: true, vision: { on: true, light: "dark", perPlayer: true }, blockMovement: false },
    });
    await waitFor("Crypt in the DM's state", () => sceneOf(run.cryptId));
    await view(run.cryptId);
    const panel = await scenesPanel(dm);
    const form = await openNewScene(panel);
    await form.getByRole("radio", { name: "Map image", exact: true }).click();
    // Crypt is on Explore, and a new map image has no walls.
    assert.equal(await cardHelp(playersSee(form), "Like Crypt"), `Explore, Dark, Per player, players' moves not blocked. ${WALLLESS_NEW}`);
    await playersSee(form).getByRole("radio", { name: "Like Crypt", exact: true }).check();
    await form.scrollIntoViewIfNeeded();
    await shots.take(dm, "ss-2-like-crypt");
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    const ossuary = await newScene("Map image", "Ossuary", { see: "Like Crypt", file: await mapFile("ossuary_10x8.png") });
    assert.deepEqual(seeOf(ossuary.id), { fog: true, vision: true, light: "dark", perPlayer: true });
    assert.equal(ossuary.blockMovement, false, "movement comes with it");
    assert.equal(ossuary.autoWalls, "floor", "a map image keeps its own walls rule");
    assert.equal(dmSocket.state?.holders?.[ossuary.id], undefined, "a per-player copy starts with no holder list");

    // A Universal VTT import: Players see in place of Start under fog, on the room's Explore, and Like brings Crypt's light.
    await view(run.cryptId);
    const uvttPanel = await scenesPanel(dm);
    await (await newSceneFromVtt(uvttPanel)).setInputFiles(await uvttFile());
    const dialog = dm.getByRole("dialog", { name: "Import a Universal VTT map" });
    const group = playersSee(dialog);
    await group.waitFor({ timeout: 30_000 });
    assert.equal(await checked(group), "explore");
    assert.equal(await dialog.getByLabel("Start under fog").count(), 0);
    assert.equal(await dialog.getByText(/stays off until you turn it on/).count(), 0, "the light's help is the file's reason alone");
    assert.equal(await dialog.getByText(WALLLESS).count(), 0, "the file brings walls");
    assert.equal(await cardHelp(group, "Like Crypt"), "Explore, Dark, Per player, players' moves not blocked");
    await group.getByRole("radio", { name: "Like Crypt", exact: true }).check();
    assert.equal(await dialog.getByRole("radio", { name: "Dark", exact: true }).isChecked(), true, "Like brings Crypt's light");
    await shots.take(dm, "ss-2-uvtt-like-crypt");
    const known = new Set(scenes(dmSocket.state).map((s) => s.id));
    await dialog.getByRole("button", { name: "Create scene" }).click();
    await dialog.waitFor({ state: "detached", timeout: 60_000 });
    const barrow = await waitFor("the imported scene", () => scenes(dmSocket.state).find((s) => !known.has(s.id)), 30_000);
    assert.deepEqual(seeOf(barrow.id), { fog: true, vision: true, light: "dark", perPlayer: true });
    assert.equal(barrow.autoWalls, "off", "an import keeps its own walls rule");
    assert.equal(barrow.blockMovement, false);
  });

  test("ss-3. Cave's settings used on 3 scenes in one step name what each will do, and one Undo setup in Setup history puts all 3 back", async () => {
    await view(run.caveId);
    const panel = await scenesPanel(dm);
    const opener = (await openSceneGroup(panel, "Fog and vision")).getByRole("button", { name: "Copy to other scenes…" });
    assert.match((await dm.locator(`[id="${await opener.getAttribute("aria-describedby")}"]`).textContent()) ?? "", /^Copies Players see, Light and Sight\.$/);
    await opener.click();
    const sheet = dm.getByRole("dialog", { name: "Copy Cave's settings to…" });
    await sheet.waitFor();
    await sheet.getByText("Copies Players see, Light and Sight. Movement and walls stay as they are.").waitFor();
    const line = async (name: string) => {
      const box = sheet.getByRole("checkbox", { name, exact: true });
      return (await dm.locator(`[id="${await box.getAttribute("aria-describedby")}"]`).textContent()) ?? "";
    };
    assert.equal(await line("Arena"), "Explore. The players are here. They see the change at once. Players' remembered maps here reset.");
    assert.equal(await line("Crypt"), "Explore. Players' remembered maps here reset. Each player's own map here joins the party's.");
    assert.equal(await line("Battle mat"), "Everything.");
    const copy = sheet.getByRole("button", { name: /^Copy to/ });
    assert.equal(await copy.isDisabled(), true, "nothing ticked, nothing to copy");
    for (const name of ["Arena", "Crypt", "Battle mat"]) await sheet.getByRole("checkbox", { name, exact: true }).check();
    assert.equal(await copy.innerText(), "Copy to 3 scenes");
    await shots.take(dm, "ss-3-copy-sheet");
    const before = { arena: seeOf(run.arenaId), crypt: seeOf(run.cryptId), mat: seeOf(run.matId) };
    await copy.click();
    await sheet.getByRole("status").filter({ hasText: "Copied to 3 scenes." }).waitFor();
    // Copying scene configuration is Setup (docs/design/design-v1-undo-scope.md 2), so the save says where its Undo is.
    await dm.getByText("Saved. To undo it, open Setup history in the Menu.", { exact: true }).first().waitFor();
    const cave = { fog: true, vision: false, light: "bright", perPlayer: false };
    await waitFor("all 3 copied", () => ([run.arenaId, run.cryptId, run.matId].every((id) => JSON.stringify(seeOf(id)) === JSON.stringify(cave)) ? true : null));
    assert.equal(sceneOf(run.cryptId)?.blockMovement, false, "movement stays as it was");
    // A full copy clears the ticks, so Copy is not offered again for nothing, and focus left on it moves to Close.
    for (const name of ["Arena", "Crypt", "Battle mat"]) assert.equal(await sheet.getByRole("checkbox", { name, exact: true }).isChecked(), false, name);
    assert.equal(await copy.isDisabled(), true);
    assert.equal(await focused(sheet.getByRole("button", { name: "Close", exact: true })), true, "focus moved to Close");
    await shots.take(dm, "ss-3-copied");
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    assert.equal(await opener.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement), true, "focus went back to the button");

    // One Undo setup, named for the copy, puts every scene back. The top bar's Undo is for play and board changes.
    const { sheet: history } = await setupHistory(dm);
    await history.getByText("using Cave's vision settings on 3 scenes", { exact: true }).waitFor();
    await history.getByRole("button", { name: "Undo setup", exact: true }).click();
    await dm.getByText("Undid setup: using Cave's vision settings on 3 scenes.", { exact: true }).first().waitFor();
    await waitFor("all 3 back", () => (JSON.stringify([seeOf(run.arenaId), seeOf(run.cryptId), seeOf(run.matId)]) === JSON.stringify([before.arena, before.crypt, before.mat]) ? true : null));
    await dm.keyboard.press("Escape");
    await history.waitFor({ state: "detached" });
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });

  test("ss-4. a question builds its change as it is answered, keeping a light changed meanwhile, and gives focus back to the control that asked last", async () => {
    await view(run.arenaId);
    const panel = await scenesPanel(dm);
    const what = await openSceneGroup(panel, "Fog and vision");
    const see = playersSee(what);
    const question = what.getByRole("group", { name: "Change what players see?" });
    const explore = see.getByRole("radio", { name: "Explore", exact: true });
    const toExplore = async () => {
      await explore.click();
      await waitFor("Arena on Explore", () => (seeOf(run.arenaId)?.fog === true && seeOf(run.arenaId)?.vision === true ? true : null));
      await waitFor("the party's explored ground on Arena", () => explored(run.arenaId), 15_000);
    };
    assert.deepEqual(seeOf(run.arenaId), { fog: true, vision: true, light: "dark", perPlayer: false });
    await waitFor("the party's explored ground on Arena", () => explored(run.arenaId), 15_000);

    // Explore and Dark, Reveal by hand asks, Light goes to Bright meanwhile, and Change keeps Bright (MS1-ASTRA-01).
    await see.getByRole("radio", { name: "Reveal by hand", exact: true }).click();
    await question.waitFor();
    await section(panel, "Light and weather").getByRole("radiogroup", { name: "Light level" }).getByRole("radio", { name: "Bright", exact: true }).check();
    await waitFor("Arena bright", () => (seeOf(run.arenaId)?.light === "bright" ? true : null));
    assert.equal(await question.count(), 1, "the question is still open");
    await question.scrollIntoViewIfNeeded();
    await shots.take(dm, "ss-4-light-changed-asking");
    await question.getByRole("button", { name: "Change", exact: true }).click();
    await waitFor("Arena on Reveal by hand", () => (seeOf(run.arenaId)?.vision === false ? true : null));
    assert.deepEqual(seeOf(run.arenaId), { fog: true, vision: false, light: "bright", perPlayer: false }, "the light changed while the question was open stays");
    await toExplore();

    // By keyboard: Reveal by hand asks, then Everything asks again, and Change gives focus back to Everything, the control that asked last (MS1-F-2).
    await explore.focus();
    await dm.keyboard.press("ArrowDown");
    await question.waitFor();
    assert.equal(await focused(see.getByRole("radio", { name: "Reveal by hand", exact: true })), true);
    await dm.keyboard.press("ArrowDown");
    const everything = see.getByRole("radio", { name: "Everything", exact: true });
    await waitFor("focus on Everything", async () => (await focused(everything)) || null);
    const change = question.getByRole("button", { name: "Change", exact: true });
    for (let i = 0; i < 6 && !(await focused(change)); i++) await dm.keyboard.press("Tab");
    assert.equal(await focused(change), true, "Tab reaches the question's Change");
    await dm.keyboard.press("Enter");
    await waitFor("Arena on Everything", () => (seeOf(run.arenaId)?.fog === false && seeOf(run.arenaId)?.vision === false ? true : null));
    await question.waitFor({ state: "detached" });
    await waitFor("focus back on Everything", async () => (await focused(everything)) || null);
    await toExplore();

    // By keyboard: Party vision off in the fold asks, and closing the fold over the question keeps focus on its header (MS1-F-1).
    const fold = foldLine(what, "Switches");
    if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
    const party = what.getByRole("switch", { name: "Party vision", exact: true });
    await party.focus();
    await dm.keyboard.press("Space");
    await question.waitFor();
    assert.equal(await focused(party), true, "focus stays on the switch through the question");
    for (let i = 0; i < 6 && !(await focused(fold)); i++) await dm.keyboard.press("Shift+Tab");
    assert.equal(await focused(fold), true, "Shift+Tab reaches the fold's header");
    await dm.keyboard.press("Enter");
    await question.waitFor({ state: "detached" });
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
    assert.equal(await focused(fold), true, "focus stays on the fold's header");
    await shots.take(dm, "ss-4-fold-closed-focus");
    assert.equal(seeOf(run.arenaId)?.vision, true, "closing the fold answers no");

    // A phase's light changed while the question is open stays too. Arena takes Cave's image as two phases.
    const image = sceneOf(run.caveId)!.map!;
    await ops.send({ t: "scene.setMap", sceneId: run.arenaId, map: image });
    const phase = { assetId: image.assetId, widthPx: image.widthPx, heightPx: image.heightPx };
    await ops.send({ t: "scene.update", sceneId: run.arenaId, patch: { phases: [{ id: uuidv7(), name: "Day", ...phase }, { id: uuidv7(), name: "Night", ...phase }] } });
    await waitFor("Arena's two phases", () => (sceneOf(run.arenaId)?.phases?.length === 2 ? true : null));
    await waitFor("the party's explored ground on Arena", () => explored(run.arenaId), 15_000);
    assert.equal(seeOf(run.arenaId)?.light, "bright");
    await see.getByRole("radio", { name: "Everything", exact: true }).click();
    await question.waitFor();
    // Day is the phase showing, so its light is the scene's at once.
    await section(panel, "Light and weather").getByRole("combobox", { name: "Light with Day" }).selectOption({ label: "Dark" });
    await waitFor("Arena dark from its phase", () => (seeOf(run.arenaId)?.light === "dark" ? true : null));
    await question.getByRole("button", { name: "Change", exact: true }).click();
    await waitFor("Arena on Everything", () => (seeOf(run.arenaId)?.fog === false ? true : null));
    assert.deepEqual(seeOf(run.arenaId), { fog: false, vision: false, light: "dark", perPlayer: false }, "the phase's light stays");

    // Arena back as ss-a measures it: a mat on Explore and Dark, with explored ground.
    await ops.send({ t: "scene.setMap", sceneId: run.arenaId, map: null });
    await ops.send({ t: "scene.update", sceneId: run.arenaId, patch: { fogEnabled: true, vision: { on: true, light: "dark" } } });
    await waitFor("Arena a mat on Explore", () => (sceneOf(run.arenaId)?.map === undefined && seeOf(run.arenaId)?.vision === true ? true : null));
    await waitFor("the party's explored ground on Arena", () => explored(run.arenaId), 15_000);
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });

  test("ss-5. Like reads its scene once a map upload, a starter copy or an import is done: a change made meanwhile comes with it, and a scene deleted meanwhile leaves the room's choice, said in a toast", async () => {
    /** A scene to be Like, made on Explore and Dark, whole party, moves not blocked. */
    const source = async (name: string): Promise<string> => {
      const id = uuidv7();
      await ops.send({ t: "scene.create", scene: { id, name, bounds: { w: 12, h: 10 }, fogEnabled: true, vision: { on: true, light: "dark" }, blockMovement: false } });
      await waitFor(`${name} in the DM's state`, () => sceneOf(id));
      return id;
    };
    const changeIt = async (id: string) => {
      await ops.send({ t: "scene.update", sceneId: id, patch: { vision: { on: true, light: "bright", perPlayer: true } } });
      await ops.send({ t: "scene.update", sceneId: id, patch: { blockMovement: true } });
      await waitFor("the change on the DM's device", () => (sceneOf(id)?.blockMovement === true && sceneOf(id)?.vision?.perPlayer === true ? true : null));
    };
    const deleteIt = async (id: string) => {
      await ops.send({ t: "scene.delete", sceneId: id });
      await waitFor("the scene gone from the DM's device", () => (sceneOf(id) === undefined ? true : null));
    };
    const made = async (known: Set<string>, what: string) => waitFor(what, () => scenes(dmSocket.state).find((s) => !known.has(s.id)), 30_000);
    /** The scene, and the toast of its deleted Like read as it comes: a toast stands 5 s, and an import's goes before a busy machine has sent its walls. */
    const andTold = async (making: Promise<Scene>, name: string, preset: string, shot?: string): Promise<Scene> => {
      const told = async () => {
        await dm.getByText(`${name} was deleted before the new scene was made, so the new scene starts on ${preset}.`, { exact: true }).first().waitFor({ timeout: 90_000 });
        if (shot) await shots.take(dm, shot);
      };
      return (await Promise.all([making, told()]))[0];
    };

    /** A map image from the new scene form, Like `name`, with `step` run while it uploads. */
    const upload = async (name: string, step: (id: string) => Promise<void>): Promise<Scene> => {
      const id = await source(name);
      await view(id);
      const form = await openNewScene(await scenesPanel(dm));
      await form.getByRole("radio", { name: "Map image", exact: true }).click();
      await form.getByRole("textbox", { name: "Scene name" }).fill(`${name} copy`);
      await playersSee(form).getByRole("radio", { name: `Like ${name}`, exact: true }).check();
      await form.locator('input[type="file"][accept="image/*"]').first().setInputFiles(await mapFile(`${name.toLowerCase()}_10x8.png`));
      const known = new Set(scenes(dmSocket.state).map((s) => s.id));
      await whileHeld(MAP_UPLOAD, () => form.getByRole("button", { name: "Upload and create" }).click(), () => step(id));
      return made(known, `the scene ${name} copy`);
    };
    const changed = await upload("Vault", changeIt);
    assert.deepEqual(seeOf(changed.id), { fog: true, vision: true, light: "bright", perPlayer: true }, "an upload copies Vault as it is once done");
    assert.equal(changed.blockMovement, true);
    const fallback = await andTold(upload("Tomb", deleteIt), "Tomb", "Reveal by hand", "ss-5-like-gone-toast");
    assert.deepEqual(seeOf(fallback.id), { fog: true, vision: false, light: "bright", perPlayer: false }, "a map image's start under the room's Explore");

    /** A starter map, Like `name`, with `step` run while it is copied into the room. */
    const work = starterWork("map", (w) => w.grid?.originPx !== undefined);
    const starter = async (name: string, step: (id: string) => Promise<void>): Promise<Scene> => {
      const id = await source(name);
      await view(id);
      const form = await openNewScene(await scenesPanel(dm));
      await form.getByRole("radio", { name: "Map image", exact: true }).click();
      await playersSee(form).getByRole("radio", { name: `Like ${name}`, exact: true }).check();
      await form.getByRole("button", { name: "From starter packs" }).click();
      const dialog = dm.getByRole("dialog", { name: "Starter maps" });
      await chooseStarterWork(dialog, work, "browse", false);
      const known = new Set(scenes(dmSocket.state).map((s) => s.id));
      await whileHeld(STARTER_COPY, () => dialog.getByRole("button", { name: "Use", exact: true }).click(), () => step(id));
      const scene = await made(known, "the starter map's scene");
      await dialog.waitFor({ state: "detached" });
      return scene;
    };
    const copied = await starter("Chapel", changeIt);
    assert.deepEqual(seeOf(copied.id), { fog: true, vision: true, light: "bright", perPlayer: true }, "a starter copy copies Chapel as it is once done");
    assert.equal(copied.blockMovement, true);
    const plain = await andTold(starter("Shrine", deleteIt), "Shrine", "Reveal by hand");
    assert.deepEqual(seeOf(plain.id), { fog: true, vision: false, light: "bright", perPlayer: false });

    /** A Universal VTT import, Like `name`, with `step` run while its image uploads. */
    const file = await uvttFile();
    const imported = async (name: string, step: (id: string) => Promise<void>): Promise<Scene> => {
      const id = await source(name);
      await view(id);
      await (await newSceneFromVtt(await scenesPanel(dm))).setInputFiles(file);
      const dialog = dm.getByRole("dialog", { name: "Import a Universal VTT map" });
      const group = playersSee(dialog);
      await group.waitFor({ timeout: 30_000 });
      await group.getByRole("radio", { name: `Like ${name}`, exact: true }).check();
      const known = new Set(scenes(dmSocket.state).map((s) => s.id));
      await whileHeld(MAP_UPLOAD, () => dialog.getByRole("button", { name: "Create scene" }).click(), () => step(id));
      await dialog.waitFor({ state: "detached", timeout: 60_000 });
      return made(known, "the imported scene");
    };
    const barrow = await imported("Catacomb", changeIt);
    // The dialog's light row took Catacomb's Dark when Like was picked, and stands over the copy's.
    assert.deepEqual(seeOf(barrow.id), { fog: true, vision: true, light: "dark", perPlayer: true }, "an import copies Catacomb as it is once done");
    assert.equal(barrow.blockMovement, true);
    const tunnel = await andTold(imported("Sewer", deleteIt), "Sewer", "Explore");
    assert.deepEqual(seeOf(tunnel.id), { fog: true, vision: true, light: "dark", perPlayer: false }, "an import's start under the room's Explore");
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });

  /** Arena's weather as the DM's socket holds it. */
  const weatherOf = (id: string) => sceneOf(id)?.weather;
  /** Arena clear again, so a step that failed halfway leaves the next test its scene. */
  const clearWeather = async () => {
    if (weatherOf(run.arenaId) === undefined) return;
    await ops.send({ t: "scene.update", sceneId: run.arenaId, patch: { weather: null } });
    await waitFor("Arena clear again", () => (weatherOf(run.arenaId) === undefined ? true : null));
  };

  test("wx-ui-1. Light and weather sets rain, wind and its direction under the light with no fold of its own, shows the rules as the rules switch's help, and one Undo in Play puts the old weather back, named for the scene", async () => {
    try {
      await view(run.arenaId);
      const panel = await scenesPanel(dm);
      const what = section(panel, "Light and weather");
      const fold = sceneGroupFold(panel, "Light and weather");
      assert.equal(weatherOf(run.arenaId), undefined, "Arena starts clear");
      // No Weather fold: its rows stand under the light (docs/design/design-v1-scenes-reorg.md 4.1).
      assert.equal(await what.getByRole("button", { name: "Weather", exact: true }).count(), 0);
      assert.equal(await fold.getAttribute("aria-expanded"), "true", "open on every width");
      assert.ok((await what.getByRole("radiogroup", { name: "Light level" }).boundingBox())!.y < (await what.getByRole("combobox", { name: "Weather", exact: true }).boundingBox())!.y, "the light first");
      const kind = what.getByRole("combobox", { name: "Weather", exact: true });
      await kind.selectOption({ label: "Rain" });
      await waitFor("light rain", () => (weatherOf(run.arenaId)?.kind === "rain" ? true : null));
      await what.getByRole("radiogroup", { name: "Strength" }).getByRole("radio", { name: "Heavy", exact: true }).check();
      await waitFor("heavy rain", () => (weatherOf(run.arenaId)?.heavy === true ? true : null));
      await what.getByText("Perception checks here roll with Disadvantage.").waitFor();
      const rules = what.getByRole("switch", { name: "Weather rules on rolls", exact: true });
      assert.equal(await rules.getAttribute("aria-checked"), "true");
      // pe1: the switch is described by what rolls here do, in one sentence said once, and a line under it per weather part says what the SRD says, its name first (docs/design/design-v1-polish-pass.md 3.2).
      assert.equal((await dm.locator(`[id="${await rules.getAttribute("aria-describedby")}"]`).textContent()) ?? "", "Perception checks here roll with Disadvantage.");
      assert.equal(await what.getByText(/Perception checks here roll with Disadvantage\./).count(), 1);
      await what.getByText("Heavy rain: Lightly Obscured, and Disadvantage on all Wisdom (Perception) checks. Puts out open flames.", { exact: true }).waitFor();
      assert.equal(await what.getByRole("radiogroup", { name: "Wind blows toward" }).count(), 0, "calm has no compass");
      await what.getByRole("radiogroup", { name: "Wind", exact: true }).getByRole("radio", { name: "Strong", exact: true }).check();
      const compass = what.getByRole("radiogroup", { name: "Wind blows toward" });
      await compass.waitFor();
      assert.equal(await compass.getByRole("radio", { name: "Toward the bottom right" }).isChecked(), true, "a wind starts toward the bottom right");
      assert.equal(await compass.getByRole("radio").count(), 8);
      await compass.getByRole("radio", { name: "Toward the left" }).check();
      await waitFor("the wind toward the left", () => (weatherOf(run.arenaId)?.toward === 270 ? true : null));
      assert.deepEqual(weatherOf(run.arenaId), { kind: "rain", heavy: true, wind: "strong", toward: 270 });
      await what.getByText("Perception checks and ranged weapon attacks here roll with Disadvantage. Other ranged attacks here get a reminder.", { exact: true }).waitFor();
      await what.getByText("Strong wind: Disadvantage on ranged attack rolls with weapons. Puts out open flames, and a flying creature must land at the end of its turn or fall.", { exact: true }).waitFor();
      // The compass's row is Direction, its help saying the wind blows toward the edge picked, and the compass keeps its own name (4.2).
      await what.getByText("Direction", { exact: true }).waitFor();
      await what.getByText("Where it blows toward, by the map's edges as Top-down shows them.", { exact: true }).waitFor();
      assert.equal(await what.getByText("Blows toward", { exact: true }).count(), 0, "the old name is gone");
      // The guide's picture of the weather (docs/dm-guide/weather-settings.webp): its group at the top of the panel.
      // Earlier steps' toasts and the scene's loading notice are gone by then.
      await dm.getByText(/^Loading Arena/).waitFor({ state: "detached", timeout: 30_000 });
      await dm.getByText(/^(Sewer was deleted|Saved\. To undo it)/).first().waitFor({ state: "detached", timeout: 30_000 }).catch(() => undefined);
      await fold.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shots.take(dm, "wx-ui-1-fold-open");

      // Folded, the group names the weather after the light beside its name, then opens again as the DM left it.
      await fold.click();
      await what.getByText(/^(Bright|Dim|Dark) · Heavy rain · Strong wind$/).waitFor();
      await fold.click();
      assert.equal(await fold.getAttribute("aria-expanded"), "true");

      // The newest Play step is the last pick, named for the scene, and one Undo puts the wind back where it was.
      const head = historyOf(dmSocket)?.play.undo.head;
      assert.equal(head?.label, "changing the weather of the scene Arena");
      await playControl(dm, "undo").click();
      await waitFor("the direction undone", () => (weatherOf(run.arenaId)?.toward === undefined ? true : null));
      assert.deepEqual(weatherOf(run.arenaId), { kind: "rain", heavy: true, wind: "strong" });

      // Clear keeps the wind, and Clear with Calm stores nothing.
      await kind.selectOption({ label: "Clear" });
      await waitFor("a clear day with wind", () => (weatherOf(run.arenaId)?.kind === "clear" ? true : null));
      assert.deepEqual(weatherOf(run.arenaId), { kind: "clear", wind: "strong" });
      assert.equal(await what.getByRole("radiogroup", { name: "Strength" }).count(), 0, "a clear day has no strength");
      await what.getByRole("radiogroup", { name: "Wind", exact: true }).getByRole("radio", { name: "Calm", exact: true }).check();
      await waitFor("no weather", () => (weatherOf(run.arenaId) === undefined ? true : null));
      assert.deepEqual(consoles.flatMap((c) => c.errors), []);
    } finally {
      await clearWeather();
    }
  });

  test("wx-ui-2. fog drops a strong wind and says why until the weather moves on, a sandstorm raises it, Strong is off in fog, and Weather rules on rolls off keeps the look", async () => {
    try {
      await view(run.arenaId);
      const panel = await scenesPanel(dm);
      const what = section(panel, "Light and weather");
      const kind = what.getByRole("combobox", { name: "Weather", exact: true });
      const wind = what.getByRole("radiogroup", { name: "Wind", exact: true });
      const strength = what.getByRole("radiogroup", { name: "Strength" });
      await ops.send({ t: "scene.update", sceneId: run.arenaId, patch: { weather: { kind: "rain", wind: "strong" } } });
      await waitFor("light rain in strong wind", () => (weatherOf(run.arenaId)?.wind === "strong" ? true : null));

      await kind.selectOption({ label: "Fog" });
      await waitFor("fog", () => (weatherOf(run.arenaId)?.kind === "fog" ? true : null));
      assert.deepEqual(weatherOf(run.arenaId), { kind: "fog", wind: "moderate" });
      const moderated = what.getByText("The wind is moderate now: strong wind disperses fog.");
      await moderated.waitFor();
      // Another device puts the strong wind back, as an Undo or a co-DM would, and the reason goes with the weather it was about.
      await ops.send({ t: "scene.update", sceneId: run.arenaId, patch: { weather: { kind: "rain", wind: "strong" } } });
      await waitFor("rain again", () => (weatherOf(run.arenaId)?.kind === "rain" ? true : null));
      await moderated.waitFor({ state: "detached" });
      await kind.selectOption({ label: "Fog" });
      await waitFor("fog again", () => (weatherOf(run.arenaId)?.kind === "fog" ? true : null));
      await moderated.waitFor();
      assert.equal(await wind.getByRole("radio", { name: "Strong", exact: true }).isDisabled(), true, "strong wind disperses fog");
      await strength.getByRole("radio", { name: "Heavy", exact: true }).check();
      // pe1: heavy fog's switch says it reminds, and its line is a Note in the warning color, its name first, then the SRD's words and the app's advice (docs/design/design-v1-polish-pass.md 3.2).
      await what.getByText("Perception checks and attacks here get a reminder.", { exact: true }).waitFor();
      const fogLine = what.getByText("Heavy fog: Heavily Obscured, so a creature trying to see something in it has the Blinded condition. The map still shows what light and walls allow, so hide what the party could not see.", { exact: true });
      await fogLine.waitFor();
      const warned = await fogLine.evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { color: string } }).getComputedStyle(el).color);
      const muted = await what.getByText("Players see it at once. Each device can show it still or turn it off in This device.").evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { color: string } }).getComputedStyle(el).color);
      assert.notEqual(warned, muted, "heavy fog's rules in the warning color");
      await shots.take(dm, "wx-ui-2-heavy-fog");

      await kind.selectOption({ label: "Sand" });
      await waitFor("sand", () => (weatherOf(run.arenaId)?.kind === "sand" ? true : null));
      await strength.getByRole("radio", { name: "Sandstorm", exact: true }).check();
      await waitFor("a sandstorm", () => (weatherOf(run.arenaId)?.heavy === true ? true : null));
      assert.deepEqual(weatherOf(run.arenaId), { kind: "sand", heavy: true, wind: "strong" });
      await what.getByText("The wind is strong now: a sandstorm is a strong wind.").waitFor();
      assert.equal(await wind.getByRole("radio", { name: "Calm", exact: true }).isDisabled(), true);
      assert.equal(await wind.getByRole("radio", { name: "Moderate", exact: true }).isDisabled(), true);

      // Weather rules on rolls off keeps the look, and stays off as the kind changes.
      const rules = what.getByRole("switch", { name: "Weather rules on rolls", exact: true });
      await rules.click();
      await waitFor("rules off", () => (weatherOf(run.arenaId)?.rules === false ? true : null));
      await what.getByText("Rolls here ignore these rules.", { exact: true }).waitFor();
      // The SRD still says its words with the rules off, so the lines stay.
      await what.getByText("Sandstorm: Disadvantage on Wisdom (Perception) checks.", { exact: true }).waitFor();
      await kind.selectOption({ label: "Snow" });
      await waitFor("snow", () => (weatherOf(run.arenaId)?.kind === "snow" ? true : null));
      assert.deepEqual(weatherOf(run.arenaId), { kind: "snow", wind: "strong", rules: false });
      await ops.send({ t: "scene.update", sceneId: run.arenaId, patch: { weather: null } });
      await waitFor("Arena clear again", () => (weatherOf(run.arenaId) === undefined ? true : null));
      assert.deepEqual(consoles.flatMap((c) => c.errors), []);
    } finally {
      await clearWeather();
    }
  });

  test("dp-1a. the scene settings groups fold as the panel kit's groups, their summaries under the name where a phone's row is too narrow, and the scene's settings read in order", async () => {
    const SUMMARIES =
      /^((Bright|Dim|Dark) · )?(Clear|.+)$|^(Explore|Reveal by hand|Everything|Custom)( · Per player)?$|^(No map image|\d+ × \d+ px( · \d+ phases)?)$|^(Squares|Hex rows|Hex columns)(, [\d.]+ px)?( · Lines off)?$|^Walls (do not )?block moves$|^\d+ × \d+ (squares|hexes)( · Isometric)?$|^(One floor|\d+ floors( · .+ shown)?)$|^Image or VTT file$/;
    // This run's server offers no sound files, so Scene sound is not drawn (docs/design/design-v1-scenes-reorg.md 5).
    const GROUPS: string[] = SCENE_GROUP_NAMES.filter((g) => g !== "Scene sound");
    const state = await signInAsDm();
    const lines: string[] = [];
    for (const at of [
      { name: "320x568@1.3", width: 320, height: 568, scale: 1.3, wrapped: true },
      { name: "390x844@1", width: 390, height: 844, scale: 1, wrapped: false },
    ]) {
      const context = await browser.newContext({ viewport: { width: at.width, height: at.height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: state });
      try {
        const page = await context.newPage();
        const watch = new ConsoleWatch(`dp-1a ${at.name}`);
        watch.attach(page);
        consoles.push(watch);
        await page.goto(`${server.origin}/`);
        await page.evaluate((s) => {
          const storage = (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void; removeItem(k: string): void } }).localStorage;
          storage.setItem("rvtt.uiScale", String(s));
          storage.removeItem("rvtt.sceneSettingsFolds");
        }, at.scale);
        await page.goto(`${server.origin}/r/${run.roomId}`);
        await page.getByRole("status", { name: "Connected" }).first().waitFor();
        await view(run.arenaId, page);
        let panel = await scenesPanel(page);
        const fold = (group: string) => sceneGroupFold(panel, group);

        // The scene on screen's settings start under This scene, apart from New scene above it.
        const name = panel.getByRole("textbox", { name: "Scene name" }).last();
        assert.equal(await name.evaluate((el) => (el as unknown as { closest(s: string): { querySelector(s: string): { textContent: string | null } | null } | null }).closest("section")?.querySelector("h3")?.textContent), "This scene", `${at.name}: Scene name under This scene`);

        // A phone opens Light and weather alone, the group used in play, then the DM folds it too.
        for (const group of GROUPS) assert.equal(await fold(group).getAttribute("aria-expanded"), group === "Light and weather" ? "true" : "false", `${at.name}: ${group} on a phone`);
        await fold("Light and weather").click();
        const heads = await panel.evaluate((root) => {
          type R = { top: number; bottom: number; left: number; right: number; width: number; height: number };
          type E = { getAttribute(n: string): string | null; getBoundingClientRect(): R; querySelector(s: string): E | null; querySelectorAll(s: string): ArrayLike<E>; textContent: string | null; scrollWidth: number; clientWidth: number };
          const doc = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: E): void; getClientRects(): ArrayLike<R> } } }).document;
          const textRects = (el: E) => {
            const range = doc.createRange();
            range.selectNodeContents(el);
            return Array.from(range.getClientRects()).filter((r) => r.width > 0);
          };
          // The settings' groups, after New scene's, which says nothing folded.
          return Array.from((root as unknown as E).querySelectorAll("[data-panel-group]")).map((group) => {
            const button = group.querySelector('[data-kind="openLine"]')!;
            const [name, summary = null] = Array.from(button.querySelectorAll("[data-words]")) as [E, E?];
            const words = textRects(name);
            const box = button.getBoundingClientRect();
            const arrow = Array.from(button.querySelectorAll("svg")).at(-1)!.getBoundingClientRect();
            const s = summary?.getBoundingClientRect() ?? null;
            return {
              name: name.textContent ?? "",
              summary: summary?.textContent ?? null,
              nameLines: new Set(words.map((r) => Math.round(r.top))).size,
              nameLeft: name.getBoundingClientRect().left,
              nameBottom: name.getBoundingClientRect().bottom,
              nameMiddle: words[0] ? (words[0].top + words[0].bottom) / 2 : 0,
              arrowMiddle: (arrow.top + arrow.bottom) / 2,
              buttonMiddle: (box.top + box.bottom) / 2,
              arrowLeft: arrow.left,
              summaryBox: s ? { top: s.top, left: s.left, right: s.right, middle: (s.top + s.bottom) / 2 } : null,
              summaryCut: summary ? summary.scrollWidth > summary.clientWidth : false,
            };
          });
        });
        assert.deepEqual(heads.map((h) => h.name), GROUPS);
        for (const h of heads) {
          const off = (what: string, a: number, b: number) => {
            if (Math.abs(a - b) > 1) lines.push(`${at.name} ${h.name}: ${what} off by ${Math.abs(a - b).toFixed(1)} px`);
          };
          assert.match(h.summary ?? "", SUMMARIES, `${at.name} ${h.name}: says what it holds`);
          if (h.nameLines !== 1) lines.push(`${at.name} ${h.name}: its name takes ${h.nameLines} lines`);
          off("the arrow against its line's middle", h.arrowMiddle, h.buttonMiddle);
          const s = h.summaryBox!;
          // What it holds ends at the arrow, on the name's line where both fit whole, else under the name from its start (client/components/kinds/Open.tsx).
          if (s.top < h.nameBottom - 1) off("what it holds against the arrow", s.right, h.arrowLeft - FOLD_GAP * at.scale);
          else if (!at.wrapped) lines.push(`${at.name} ${h.name}: what it holds wrapped under the name`);
          else off("what it holds against the name's start", s.left, h.nameLeft);
          if (h.summaryCut) lines.push(`${at.name} ${h.name}: what it holds is cut`);
        }
        await panel.locator("[data-panel-group]").first().scrollIntoViewIfNeeded();
        lines.push(...alignmentLines(await measureAlignment(panel.locator("[data-panel-group] > div:first-child")), `dp-1a ${at.name} folded groups`));
        await shots.take(page, `dp-1a-${at.name}-groups-folded`);
        if (!at.wrapped) continue;

        // A fold the DM taps lasts through a reload on this device.
        await fold("Map image").click();
        await reopenRoom(page);
        await page.getByRole("status", { name: "Connected" }).first().waitFor();
        panel = await scenesPanel(page);
        await waitFor("Map image open after the reload", async () => ((await fold("Map image").getAttribute("aria-expanded")) === "true" ? true : null));
        assert.equal(await fold("Light and weather").getAttribute("aria-expanded"), "false", "Light and weather stays folded");
        assert.equal(await fold("Fog and vision").getAttribute("aria-expanded"), "false", "Fog and vision is setup now");
        assert.equal(await fold("Walls and movement").getAttribute("aria-expanded"), "false");

        // The map image's question reads first, then its ways, Cancel and Remove under them.
        const players = dmSocket.state!.meta.playerSceneId!;
        await view(players, page);
        panel = await scenesPanel(page);
        const map = section(panel, "Map image");
        await map.getByRole("button", { name: /^(Add a|Replace) map image…$/ }).click();
        const note = map.getByText(/^The players are on this scene\./);
        await note.waitFor();
        const choose = map.locator("label").filter({ hasText: "Choose the image" });
        const cancel = map.getByRole("button", { name: "Cancel", exact: true });
        const y = async (l: Locator) => (await l.boundingBox())!.y;
        assert.ok((await y(note)) < (await y(choose)) && (await y(choose)) < (await y(cancel)), "the sentence, then the ways, then Cancel");
        const remove = map.getByRole("button", { name: "Remove map image" });
        if ((await remove.count()) > 0) assert.ok((await y(cancel)) < (await y(remove)), "Remove map image last");
        await note.scrollIntoViewIfNeeded();
        lines.push(...alignmentLines(await measureAlignment(map), `dp-1a ${at.name} map image question`));
        await shots.take(page, `dp-1a-${at.name}-map-image-question`);
        await cancel.click();

        // Switches folds as a part does, its arrow last on the line, saying both switches while folded, and starts closed on another scene.
        if ((await fold("Fog and vision").getAttribute("aria-expanded")) === "false") await fold("Fog and vision").click();
        const what = await openSceneGroup(panel, "Fog and vision");
        const fog = foldLine(what, "Switches");
        assert.equal(await fog.getAttribute("aria-expanded"), "false");
        assert.equal(await fog.evaluate((el) => (el as unknown as { lastElementChild: { tagName: string } | null }).lastElementChild?.tagName.toLowerCase()), "svg", "the arrow last");
        assert.equal(await fog.evaluate((el) => (el as unknown as { parentElement: { tagName: string } }).parentElement.tagName), "H4", "a level under the group's heading");
        await what.getByText(/^Fog (on|off) · Party vision (on|off)$/).waitFor();
        await fog.click();
        await what.getByRole("switch", { name: /^Fog/ }).waitFor();
        await fog.scrollIntoViewIfNeeded();
        await shots.take(page, `dp-1a-${at.name}-fog-and-party-vision`);
        // Custom opens the fold, so the other scene is any that is not Custom.
        const other = [run.matId, run.caveId, run.arenaId, run.cryptId].find((id) => id !== players && sceneOf(id) && !(sceneOf(id)!.fogEnabled === false && sceneOf(id)!.vision?.on === true))!;
        await view(other, page);
        panel = await scenesPanel(page);
        if ((await fold("Fog and vision").getAttribute("aria-expanded")) === "false") await fold("Fog and vision").click();
        assert.equal(await foldLine(section(panel, "Fog and vision"), "Switches").getAttribute("aria-expanded"), "false", "closed on another scene");
      } finally {
        await context.close();
      }
    }
    assert.deepEqual(lines, []);
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });

  test("scr-1. Fog and vision folded on a phone keeps the no-walls warning in sight: its line says No walls first, whole and in view at 320 x 568 and 130%, on Explore and on Per player", async () => {
    const before = sceneOf(run.caveId)!;
    const state = await signInAsDm();
    const context = await browser.newContext({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: state });
    const lines: string[] = [];
    try {
      // Cave is a map image with no walls. On Explore the warning holds.
      await ops.send({ t: "scene.update", sceneId: run.caveId, patch: { fogEnabled: true, vision: { on: true, light: "bright" } } });
      await waitFor("Cave on Explore", () => (sceneOf(run.caveId)?.vision?.on === true ? true : null));
      const page = await context.newPage();
      const watch = new ConsoleWatch("scr-1");
      watch.attach(page);
      consoles.push(watch);
      await page.goto(`${server.origin}/`);
      await page.evaluate(() => {
        const storage = (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void; removeItem(k: string): void } }).localStorage;
        storage.setItem("rvtt.uiScale", "1.3");
        storage.removeItem("rvtt.sceneSettingsFolds");
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await view(run.caveId, page);
      const panel = await scenesPanel(page);
      const fold = sceneGroupFold(panel, "Fog and vision");
      const tag = fold.getByText(/^No walls · Explore/).filter({ visible: true });
      for (const perPlayer of [false, true]) {
        if (perPlayer) {
          await ops.send({ t: "scene.update", sceneId: run.caveId, patch: { vision: { on: true, light: "bright", perPlayer: true } } });
          await waitFor("Cave per player", () => (sceneOf(run.caveId)?.vision?.perPlayer === true ? true : null));
          await sceneGroup(panel, "Fog and vision").getByText("No walls · Explore · Per player", { exact: true }).waitFor();
        }
        assert.equal(await fold.getAttribute("aria-expanded"), "false", "Fog and vision starts folded on a phone");
        await tag.waitFor();
        await fold.evaluate((el) => el.scrollIntoView({ block: "center" }));
        // Whole and in view: inside the viewport, and as wide as its words, never cut.
        const box = (await tag.boundingBox())!;
        const viewport = page.viewportSize()!;
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, `the tag in view at ${JSON.stringify(box)}`);
        assert.equal(await tag.evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth <= (el as unknown as { clientWidth: number }).clientWidth), true, "the tag's words whole");
        assert.equal(await fold.getAttribute("aria-label"), null, "its words are its name");
        lines.push(...alignmentLines(await measureAlignment(sceneGroup(panel, "Fog and vision")), `scr-1 folded with No walls${perPlayer ? ", per player" : ""}`));
        await shots.take(page, `scr-1-no-walls-folded${perPlayer ? "-per-player" : ""}`);
      }
      // Open, the warning itself shows and the line says the name alone.
      await fold.click();
      await sceneGroup(panel, "Fog and vision").getByText(WALLLESS).waitFor();
      assert.equal(await tag.count(), 0);
      await fold.click();
    } finally {
      await context.close();
      await ops.send({ t: "scene.update", sceneId: run.caveId, patch: { fogEnabled: before.fogEnabled, vision: { on: before.vision?.on === true, light: before.vision?.light ?? "bright", perPlayer: before.vision?.perPlayer === true } } });
    }
    assert.deepEqual(lines, []);
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });

  test("ss-a. every new control is centered within 1 px at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%, light and dark", async () => {
    const lines: string[] = [];
    const sizes = [
      { name: "1440x900", width: 1440, height: 900, touch: false },
      { name: "390x844", width: 390, height: 844, touch: true },
      { name: "320x568", width: 320, height: 568, touch: true },
    ];
    /*
     * The sweep's pages sign in as the DM on sessions of their own, so
     * their loads spend those sessions' snapshot budgets for the minute
     * (server/rooms/budgets.ts), not the one ss-1 to ss-5 spent switching
     * scenes. It runs last, so no test after it meets a budget it spent.
     * Its twelve screens take turns on two sessions, which keeps each
     * under the budget's count for the minute, so no load waits.
     */
    const sessions = [await signInAsDm(), await signInAsDm()];
    let screens = 0;
    const uvtt = await uvttFile();
    for (const size of sizes) {
      for (const scale of [1, 1.3]) {
        for (const scheme of ["light", "dark"] as const) {
          const screen = `${size.name}@${scale}-${scheme}`;
          const state = sessions[screens++ % sessions.length];
          const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, isMobile: size.touch, hasTouch: size.touch, colorScheme: scheme, storageState: state });
          try {
            const page = await context.newPage();
            const watch = new ConsoleWatch(screen);
            watch.attach(page);
            consoles.push(watch);
            await page.goto(`${server.origin}/`);
            await page.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), scale);
            await page.goto(`${server.origin}/r/${run.roomId}`);
            await page.getByRole("status", { name: "Connected" }).first().waitFor();
            const measure = async (name: string, root: Locator) => {
              await root.first().scrollIntoViewIfNeeded();
              const found = alignmentLines(await measureAlignment(root), `${screen} ${name}`);
              if (found.length > 0) await shots.take(page, `ss-a-${screen}-${name}`);
              lines.push(...found);
            };
            // The players' scene, Arena, with explored ground: Fog and vision with the Switches fold open and a question asked.
            await view(run.arenaId, page);
            const panel = await scenesPanel(page);
            await openSceneGroup(panel, "Fog and vision");
            const what = await openSceneGroup(panel, "Fog and vision");
            await playersSee(what).waitFor();
            await foldLine(what, "Switches").click();
            await playersSee(what).getByRole("radio", { name: "Everything", exact: true }).click();
            await what.getByRole("group", { name: "Change what players see?" }).waitFor();
            await measure("what-players-see", what);
            await page.keyboard.press("Escape");
            // The new scene form's Players see on a map image, with Like.
            const form = await openNewScene(panel);
            await form.getByRole("radio", { name: "Map image", exact: true }).click();
            await playersSee(form).getByRole("radio", { name: "Explore", exact: true }).check();
            await measure("new-scene-players-see", playersSee(form).locator("xpath=../.."));
            // The Builder kind on squares and on hex rows, and DG-C: the Dungeon kind on both, where DG3 has Generate a dungeon on too.
            await form.getByRole("radio", { name: "Builder", exact: true }).check();
            await waitFor("the builder's own size", async () => ((await form.getByLabel("Squares across", { exact: true }).inputValue()) === "40" ? true : null));
            assert.equal(await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).count(), 0, `${screen}: Builder makes an empty scene alone`);
            await measure("new-scene-builder", form);
            await form.getByRole("radio", { name: "Hex rows", exact: true }).check();
            await form.getByText(/^\d+ × \d+ hexes$/).filter({ visible: true }).waitFor();
            await measure("new-scene-builder-hex", form);
            await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
            for (const grid of ["Hex rows", "Squares"]) {
              await form.getByRole("radio", { name: grid, exact: true }).check();
              assert.equal(await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).isDisabled(), false, `${screen}: DG3: Generate a dungeon is on on ${grid}`);
              await measure(`new-scene-dungeon-${grid.toLowerCase().replace(" ", "-")}`, form);
            }
            await form.getByRole("button", { name: "Cancel", exact: true }).click();
            // The copy sheet.
            await openSceneGroup(panel, "Fog and vision");
            await what.getByRole("button", { name: "Copy to other scenes…" }).click();
            const sheet = page.getByRole("dialog", { name: "Copy Arena's settings to…" });
            await sheet.waitFor();
            await sheet.getByRole("checkbox", { name: "Crypt", exact: true }).check();
            await measure("copy-sheet", sheet);
            await page.keyboard.press("Escape");
            await sheet.waitFor({ state: "detached" });
            // The Universal VTT dialog's Players see.
            await (await newSceneFromVtt(await scenesPanel(page))).setInputFiles(uvtt);
            const dialog = page.getByRole("dialog", { name: "Import a Universal VTT map" });
            await playersSee(dialog).waitFor({ timeout: 30_000 });
            await measure("uvtt-players-see", playersSee(dialog).locator("xpath=../.."));
            await page.keyboard.press("Escape");
            await dialog.waitFor({ state: "detached" });
            // Room settings' New scenes.
            await reopenRoom(page);
            await page.getByRole("status", { name: "Connected" }).first().waitFor();
            const menu = await menuPanel(page);
            await menu.getByRole("button", { name: /^Room settings/ }).click();
            await openGroup(menu, "Players see on new scenes");
            const newScenes = page.getByRole("group", { name: "Players see on new scenes" });
            await newScenes.waitFor();
            // Room settings' radio cards stand in one block under their line and help (components/RadioCards.tsx), so the whole group is held to the checks.
            await measure("room-new-scenes", newScenes.locator("xpath=ancestor::section[1]"));
          } finally {
            await context.close();
          }
        }
      }
    }
    assert.deepEqual(lines, []);
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });

  test("fu35b-1. the Scenes list's row says a scene's size as its Size and view summary does, on squares, hex rows and hex columns", async () => {
    // 30 × 20 steps each: 30 × 20 squares, and on hexes the whole hexes they hold, never the steps.
    const made: { id: string; name: string; unit: string }[] = [];
    for (const [name, gridShape, unit] of [["Sizes squares", "squares", "squares"], ["Sizes hex rows", "hexRows", "hexes"], ["Sizes hex columns", "hexColumns", "hexes"]] as const) {
      const id = uuidv7();
      await ops.send({ t: "scene.create", scene: { id, name, bounds: { w: 30, h: 20 }, gridShape, fogEnabled: true, blockMovement: false } });
      await waitFor(`${name} in the DM's state`, () => sceneOf(id));
      made.push({ id, name, unit });
    }
    for (const scene of made) {
      await view(scene.id);
      const panel = await scenesPanel(dm);
      const fold = sceneGroupFold(panel, "Size and view");
      // A group says its summary while folded.
      if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
      const said = fold.locator("[data-words]");
      const size = await waitFor(`${scene.name}: Size and view folded with its summary`, async () => ((await said.count()) === 2 ? said.last().textContent() : null));
      assert.match(size, new RegExp(`^\\d+ × \\d+ ${scene.unit}$`), `${scene.name}: ${size}`);
      const row = panel.getByRole("button", { name: new RegExp(`^${scene.name}(?![A-Za-z])`) }).first();
      const detail = (await row.textContent()) ?? "";
      // Squares go unnamed in the row, as they always did.
      const rowSize = scene.unit === "squares" ? size.replace(/ squares$/, "") : size;
      assert.ok(detail.includes(`Grid, ${rowSize}, fog on`), `${scene.name}: the row says "${detail}" where Size and view says "${size}"`);
    }
    await shots.take(dm, "fu35b-1-scene-rows-sizes");

    // The row's waits are Loading's small line: a spinner on a scene's row while its contents come, and "Moving players…"
    // under it until the server confirms the move. Each is held by keeping the server's frames back from the page, and
    // measured at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%, on two sessions as ss-a takes turns on them. The
    // pages ask for reduced motion, so the spinner holds still: a turning spinner's box grows with its angle, not the layout.
    const sessions = [await signInAsDm(), await signInAsDm()];
    const lines: string[] = [];
    let screens = 0;
    for (const size of [
      { name: "1440x900", width: 1440, height: 900, touch: false },
      { name: "390x844", width: 390, height: 844, touch: true },
      { name: "320x568", width: 320, height: 568, touch: true },
    ]) {
      for (const scale of [1, 1.3]) {
        const screen = `${size.name}@${scale}`;
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, isMobile: size.touch, hasTouch: size.touch, reducedMotion: "reduce", storageState: sessions[screens++ % sessions.length] });
        try {
          const page = await context.newPage();
          const watch = new ConsoleWatch(`fu35b-1 ${screen}`);
          watch.attach(page);
          consoles.push(watch);
          const held: { frames: (() => void)[] | null } = { frames: null };
          await page.routeWebSocket(/\/ws\?room=/, (ws) => {
            const upstream = ws.connectToServer();
            upstream.onMessage((m) => (held.frames ? held.frames.push(() => ws.send(m)) : ws.send(m)));
          });
          const release = () => {
            const frames = held.frames ?? [];
            held.frames = null;
            for (const send of frames) send();
          };
          await page.goto(`${server.origin}/`);
          await page.evaluate((v) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(v)), scale);
          await page.goto(`${server.origin}/r/${run.roomId}`);
          await page.getByRole("status", { name: "Connected" }).first().waitFor();
          const rowOf = (panel: Locator, name: string) => panel.getByRole("button", { name: new RegExp(`^${name}(?![A-Za-z])`) }).first();
          const compareRows = async (state: string) => {
            const panel = await scenesPanel(page);
            const rows = [];
            for (const scene of made) {
              const row = rowOf(panel, scene.name);
              rows.push(await row.evaluate((node) => {
                type Box = { left: number; right: number; top: number; width: number; height: number };
                type El = { children: ArrayLike<El>; parentElement: El; getBoundingClientRect(): Box };
                const button = node as unknown as El;
                // The button and what a screen reader hears of it share the first half of the line, the dots or the arrows have the other.
                const line = button.parentElement.parentElement;
                const origin = line.getBoundingClientRect();
                const thumb = button.children[0]!.getBoundingClientRect();
                const text = button.children[1]!.getBoundingClientRect();
                const action = line.children[1]!.getBoundingClientRect();
                // A row is as high as its words, so a picture and the words stand level by the middle of the row.
                const card = button.getBoundingClientRect();
                const off = (box: Box) => box.top + box.height / 2 - (card.top + card.height / 2);
                // A row too narrow for a picture and a name has no picture, and then no row has one.
                const pictured = thumb.width > 0;
                return { thumbLeft: pictured ? thumb.left - origin.left : 0, thumbMiddle: pictured ? off(thumb) : 0, textLeft: text.left - origin.left, textMiddle: off(text), actionRight: action.right - origin.right };
              }));
              lines.push(...alignmentLines(await measureAlignment(row.locator("xpath=ancestor::li[1]")), `FU40-B ${screen} ${state} ${scene.name}`));
            }
            for (const key of ["thumbLeft", "thumbMiddle", "textLeft", "textMiddle", "actionRight"] as const) {
              const positions = rows.map((row) => row[key]);
              if (key.endsWith("Middle")) assert.ok(positions.every((at) => Math.abs(at) <= 1), `FU40-B ${screen} ${state}: ${key} is off the row's middle: ${positions.join(", ")}`);
              assert.ok(Math.max(...positions) - Math.min(...positions) <= 1, `FU40-B ${screen} ${state}: ${key} differs across DM, player and ordinary rows: ${positions.join(", ")}`);
            }
          };
          await ops.send({ t: "room.setPlayerScene", sceneId: made[2]!.id });
          await view(made[0]!.id, page);
          await rowOf(await scenesPanel(page), made[2]!.name).locator("xpath=ancestor::li[1]").getByText("Players here", { exact: true }).waitFor();
          await compareRows("normal");
          await (await scenesPanel(page)).getByRole("button", { name: "Reorder", exact: true }).click();
          await compareRows("arranging");
          await (await scenesPanel(page)).getByRole("button", { name: "Done", exact: true }).click();
          // A scene loading.
          held.frames = [];
          await rowOf(await scenesPanel(page), made[1]!.name).click();
          const loadingRow = rowOf(await scenesPanel(page), made[1]!.name);
          await waitFor(`${screen}: the row says it is loading`, async () => ((await loadingRow.getAttribute("aria-busy")) === "true" || null));
          const found = alignmentLines(await measureAlignment(loadingRow.locator("xpath=ancestor::li[1]")), `${screen} scene-row-loading`);
          if (found.length > 0 || screens === 1) await shots.take(page, `fu35b-1-${screen}-row-loading`);
          lines.push(...found);
          await compareRows("loading");
          release();
          await waitFor(`${screen}: ${made[1]!.name} loaded`, async () => ((await loadingRow.getAttribute("aria-busy")) === null || null));
          // Players moved, waiting for the server.
          const target = made.find((m) => m.id !== dmSocket.state?.meta.playerSceneId)!;
          const panel = await scenesPanel(page);
          held.frames = [];
          await (await movePlayersLine(page, target.name)).click();
          // A scene the party may see nothing on asks first.
          const anyway = panel.getByRole("button", { name: "Move anyway", exact: true });
          const goal = rowOf(panel, target.name);
          const moving = goal.getByText("Moving players…", { exact: true });
          await waitFor(`${screen}: the move waiting for the server`, async () => {
            if (await anyway.isVisible()) await anyway.click();
            return (await moving.isVisible()) || null;
          });
          // The words stand where "Players here" comes, so the rows below stay as the server answers.
          const waiting = (await goal.boundingBox())!.height;
          const movingFound = alignmentLines(await measureAlignment(goal.locator("xpath=ancestor::li[1]")), `${screen} scene-row-moving`);
          if (movingFound.length > 0 || screens === 1) await shots.take(page, `fu35b-1-${screen}-row-moving`);
          lines.push(...movingFound);
          release();
          await waitFor(`${screen}: the players on ${target.name}`, () => dmSocket.state?.meta.playerSceneId === target.id || null);
          await goal.getByText("Players here", { exact: true }).waitFor();
          assert.ok(Math.abs((await goal.boundingBox())!.height - waiting) <= 0.5, `${screen}: the row changed its height as the players came`);
        } finally {
          await context.close();
        }
      }
    }
    assert.deepEqual(lines, []);
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });

  test("fu37b-2. a hex scene whose fog draft holds a Builder room keeps Squares off, naming the Fog tool's Builder room as its control does (GP4-GRIDSHAPE-WORDS)", async () => {
    const id = uuidv7();
    await ops.send({ t: "scene.create", scene: { id, name: "Drafted hexes", bounds: { w: 20, h: 16 }, gridShape: "hexRows", fogEnabled: true, blockMovement: false } });
    await waitFor("the drafted hexes in the DM's state", () => sceneOf(id));
    // Hex keys in a draft, as a Builder room tap on a hex scene drafts them (client/features/fog/shapes.ts).
    await ops.send({ t: "fog.draft", sceneId: id, add: [{ id: uuidv7(), mode: "reveal", shape: { kind: "cells", cells: ["5,5", "6,5"] } }] });
    // The DM's copy holds the draft of the scene they view.
    await view(id);
    await waitFor("the room in the draft", () => (dmSocket.state?.fogDrafts[id]?.ops.length === 1 ? true : null));
    const panel = await scenesPanel(dm);
    const fold = sceneGroupFold(panel, "Grid");
    if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
    // Squares and hex columns are both off, each reason said once under the group.
    const why = [
      "This scene has Builder room in its fog draft on its hexes, which can't stand on squares. Remove them to change the grid.",
      "This scene has Builder room in its fog draft on its hex rows, which can't stand on hex columns. Remove them to change the grid.",
    ].join(" ");
    await panel.getByText(why, { exact: true }).waitFor();
    const shape = panel.getByRole("radiogroup", { name: "Grid shape", exact: true });
    assert.equal(await shape.getByRole("radio", { name: "Squares" }).isDisabled(), true);
    assert.equal(await shape.getByRole("radio", { name: "Hex columns" }).isDisabled(), true);
    await panel.getByText(why, { exact: true }).scrollIntoViewIfNeeded();
    await shots.take(dm, "fu37b-2-grid-shape-builder-room");
    await dm.keyboard.press("Escape");
    // The control the words name: the Fog tool's shape.
    await pickTool(dm, "Fog");
    await pickOption(dm, "Fog", "Shape", "Builder room");
    await shots.take(dm, "fu37b-2-fog-builder-room");
    await pickTool(dm, "Select");
    await ops.send({ t: "fog.discard", sceneId: id });
    assert.deepEqual(consoles.flatMap((c) => c.errors), []);
  });
});

/** A new DM session, signed in by the DM link on a device of its own, as the storage state its pages start from. */
async function signInAsDm(): Promise<Awaited<ReturnType<BrowserContext["storageState"]>>> {
  const context = await browser.newContext({ viewport: WIDE });
  try {
    const page = await context.newPage();
    const watch = new ConsoleWatch("DM sign-in");
    // Signing in by the DM link first asks who this is, which the server answers with these two.
    watch.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/, /status of 409 .*\/api\/rooms\/[0-9A-Z]{8}\/dm\)$/];
    watch.attach(page);
    consoles.push(watch);
    await page.goto(run.dmLink);
    await page.getByRole("button", { name: /Dana the DM/ }).click();
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    return await context.storageState();
  } finally {
    await context.close();
  }
}

/** The Menu panel, as scenesPanel finds the Scenes panel. */
async function menuPanel(page: Page): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if ((await tabs.count()) > 0 && (await tabs.isVisible())) {
    await openSideTab(page, "Menu");
    return page.getByRole("tabpanel", { name: sideTabName("Menu") });
  }
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Menu"]');
  await sheet.waitFor();
  return sheet;
}
