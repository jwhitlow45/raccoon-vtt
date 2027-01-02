import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { SQUARES } from "#shared/rules/grid.ts";
import { after, before, describe, test } from "node:test";
import type { BrowserContext, Page } from "playwright-core";
import { screenToView } from "../client/lib/camera.ts";
import { flatHeights, isometric, pickWalk, toView, toWorld } from "../client/lib/view.ts";
import { mapCanvasBox, openSideTab, pickTool, pressOption, readCamera, restingCamera, Touches, waitFor } from "./harness.ts";
import { opensAnew } from "./helpers/opensAnew.ts";
import { outlinerRow } from "./helpers/outliner.ts";
import { actor, assertNoConsoleErrors, browser, chrome, closeAll, createRoom, dm, dmCdp, dmContext, dmSocket, openBrowsers, ops, player, playerCdp, playerSocket, run, server, setUp, shots, sidePanelChoice, type Rect } from "./bardockRoom.ts";
import { openView, shownFloor } from "./helpers/viewMenu.ts";

/**
 * The view a scene opens on and the names on it (client/canvas/firstView.ts,
 * client/lib/boardText.ts): a map too large to read opens closer, on whoever
 * matters to the viewer, a table display never paints that view, and no
 * name lies under a bar or a plate over another creature where it can help
 * it. All of it is read from the page as drawn: the camera, and the boxes of
 * the words and plates on the canvas.
 */

const PHONE = { width: 390, height: 844, scale: 1 };
const LAPTOP = { width: 1280, height: 800, scale: 1 };
type Cell = { x: number; y: number };

const scenes = { hall: uuidv7(), waste: uuidv7(), dark: uuidv7(), crowd: uuidv7(), later: uuidv7(), night: uuidv7(), moor: uuidv7(), keep: uuidv7(), loft: uuidv7(), pit: uuidv7() };
const WASTE = { w: 60, h: 40 };

const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a.toFixed(2)}, not ${b.toFixed(2)}`);

/** The part of the page the bars and the side panel leave the map. */
async function clearOf(page: Page): Promise<Rect> {
  const map = await mapCanvasBox(page, { visible: true });
  const c = await chrome(page);
  return { left: map.x, top: c.top, right: map.x + map.width, bottom: c.toolbar };
}

/** Where a cell of the map draws, in page px, by the camera at rest. */
async function cellRect(page: Page, cell: Cell, size = 1): Promise<Rect> {
  const cam = await restingCamera(page);
  const box = await mapCanvasBox(page);
  const left = box.x + cam.x + cell.x * cam.scale;
  const top = box.y + cam.y + cell.y * cam.scale;
  return { left, top, right: left + size * cam.scale, bottom: top + size * cam.scale };
}

const within = (a: Rect, b: Rect, by = 0.5) => a.left >= b.left - by && a.top >= b.top - by && a.right <= b.right + by && a.bottom <= b.bottom + by;
const meets = (a: Rect, b: Rect, by = 0.5) => a.left < b.right - by && b.left < a.right - by && a.top < b.bottom - by && b.top < a.bottom - by;

async function assertCentered(page: Page, cell: Cell, what: string): Promise<void> {
  const clear = await clearOf(page);
  const r = await cellRect(page, cell);
  near((r.left + r.right) / 2, (clear.left + clear.right) / 2, 1.5, `${what}, across`);
  near((r.top + r.bottom) / 2, (clear.top + clear.bottom) / 2, 1.5, `${what}, down`);
}

type Words = { text: string; box: Rect; opacity: number; plate: boolean };

/** Every token label and plate on the canvas as Konva drew it, in page px. */
async function wordsOn(page: Page): Promise<Words[]> {
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    type Node = { getClassName(): string; getClientRect(o?: object): { x: number; y: number; width: number; height: number }; getAbsoluteOpacity(): number; getAttr(n: string): unknown; children?: Node[]; getStage(): { container(): { getBoundingClientRect(): { left: number; top: number } } } };
    // The stage of the view that shows: the isometric board has two of its own.
    const stage = (globalThis as unknown as { Konva: { stages: (Node & { find(f: (n: Node) => boolean): Node[]; width(): number; visible(): boolean; listening(): boolean })[] } }).Konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening())!;
    const at = stage.getStage().container().getBoundingClientRect();
    // A token's initials share the names' weight, and sit in the middle of their box.
    const isName = (n: Node) => n.getClassName() === "Text" && n.getAttr("fontStyle") === "600" && n.getAttr("verticalAlign") !== "middle";
    return stage
      .find((n) => n.getClassName() === "Group" && !!n.children?.some(isName))
      .map((g) => {
        const lines = g.children!.filter(isName);
        const plate = g.children!.find((n) => n.getClassName() === "Rect");
        const boxes = (plate ? [plate] : lines).map((n) => n.getClientRect({ skipShadow: true, skipStroke: !plate }));
        const left = Math.min(...boxes.map((b) => b.x));
        const top = Math.min(...boxes.map((b) => b.y));
        return {
          text: lines.map((l) => l.getAttr("text") as string).join(" "),
          box: { left: at.left + left, top: at.top + top, right: at.left + Math.max(...boxes.map((b) => b.x + b.width)), bottom: at.top + Math.max(...boxes.map((b) => b.y + b.height)) },
          opacity: lines[0]!.getAbsoluteOpacity(),
          plate: plate !== undefined,
        };
      });
  });
}

const token = (sceneId: string, id: string, name: string, at: Cell, extra: Record<string, unknown> = {}) =>
  ops.send({ t: "token.create", token: { id, sceneId, kind: "monster", name, size: "medium", visibility: "all", disposition: "hostile", ...at, actor: { inline: actor(7) }, ...extra } });

const thornOn = (sceneId: string, id: string, at: Cell) => token(sceneId, id, "Thorn", at, { kind: "pc", disposition: "ally", actor: { ref: run.thorn.characterId } });

/** Everyone on a scene, and the next page load opens it. */
async function show(sceneId: string): Promise<void> {
  await ops.send({ t: "room.setPlayerScene", sceneId });
  await waitFor("the players' scene", () => dmSocket.state?.meta.playerSceneId === sceneId || null);
}

async function open(page: Page, sceneId: string, view: { width: number; height: number; scale: number }): Promise<void> {
  await show(sceneId);
  await setUp(page, view);
  await restingCamera(page);
}

/** The view this device picks for the room (client/features/view/store.ts), or none with null, and a page that opens in it. */
async function viewChoice(page: Page, pick: "topDown" | "isometric" | null): Promise<void> {
  await page.evaluate(
    ([key, value]) => {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    },
    [`rvtt.view.${run.roomId}`, pick && JSON.stringify({ v: 1, pick, turns: [] })] as const,
  );
  await opensAnew(page);
  await page.reload();
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
}

/** The camera at rest of the board that shows, whichever view it is. */
async function shownCamera(page: Page): Promise<{ x: number; y: number; scale: number }> {
  let last = "";
  return waitFor("a board at rest", async () => {
    await page.waitForTimeout(300);
    const cam = await page.evaluate(() => {
      type Stage = { width(): number; visible(): boolean; listening(): boolean; x(): number; y(): number; scaleX(): number };
      const main = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
      return main ? { x: main.x(), y: main.y(), scale: main.scaleX() } : null;
    });
    const was = last;
    last = JSON.stringify(cam);
    return cam && was === last ? cam : null;
  });
}

/** Turns the map to the other view in the View menu, as the DM does. */
async function lookIn(page: Page, view: "Top-down" | "Isometric"): Promise<void> {
  await openView(page);
  const menu = page.getByRole("dialog", { name: "View", exact: true });
  await menu.getByRole("radio", { name: view, exact: true }).check();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await shownCamera(page);
}

/** Presses Follow me on a DM's phone, whose view the players' maps then follow. */
async function pressFollow(page: Page): Promise<void> {
  await page.locator('nav[aria-label="Tools"] button[title="Panels"]').click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: "DM", exact: true }).click();
  const sheet = page.locator('section[aria-label="DM"]');
  await sheet.getByRole("switch", { name: /^Follow me/ }).click();
  await waitFor("Follow me on", () => dmSocket.state?.meta.view.follow || null);
  await page.getByRole("button", { name: /^Close DM/ }).first().click();
  await sheet.waitFor({ state: "detached" });
}

type Sent = { k: string; x: number; y: number; zoom?: number; w?: number; h?: number; iso?: { turn: number } };

/** What the DM's page has sent the players' maps (`focus`) and the table displays (`view`) since its frame `from`, each once. */
function sentSince(from: number): Sent[] {
  const events = dmSocket.sent.slice(from).flatMap((text) => {
    const m = JSON.parse(text) as { t: string; e?: Sent };
    return m.t === "eph" && (m.e?.k === "focus" || m.e?.k === "view") ? [JSON.stringify(m.e)] : [];
  });
  return [...new Set(events)].map((e) => JSON.parse(e) as Sent);
}

/** The DM's "Show my view on the table display" switch, as their page reads it when it next loads. */
function showView(on: boolean): Promise<void> {
  return dm.evaluate(([key, value]) => localStorage.setItem(key, value), [`rvtt.showView.${run.roomId}`, on ? "on" : "off"] as const);
}

/** Connects a new page as a table display. */
async function pairDisplay(tv: Page): Promise<void> {
  const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
  assert.equal(res.status(), 201, await res.text());
  const { code } = (await res.json()) as { code: string };
  await tv.goto(`${server.origin}/display`);
  await tv.getByLabel("Code from the DM's screen").fill(code);
  await tv.getByRole("button", { name: "Connect" }).click();
  await tv.locator(".konvajs-content").first().waitFor();
}

/** Signs a table display out and closes it. A room takes four, and one that only closes keeps its place. */
async function closeDisplay(context: BrowserContext): Promise<void> {
  const left = await context.request.delete(`${server.origin}/api/display/session`, { headers: { Origin: server.origin } });
  assert.equal(left.status(), 204, "the display's place in the room");
  await context.close();
}

/** The same, set to follow the DM. */
async function pairFollowing(tv: Page): Promise<void> {
  await pairDisplay(tv);
  await tv.mouse.click(640, 360);
  await tv.getByRole("menu").getByRole("menuitemradio", { name: "Follow the DM" }).click();
  await tv.mouse.click(640, 360);
  await tv.getByRole("menu").waitFor({ state: "detached" });
}

/** Waits until a page shows the floor. */
const showsFloor = (page: Page, floor: string) => waitFor(`${floor} shown`, async () => ((await shownFloor(page)) === floor ? true : null));

/** "Camera follows the turn", as the DM's page reads it when it next loads. */
const followTurn = (on: boolean) => dm.evaluate((v) => localStorage.setItem("rvtt.followTurn", v), on ? "on" : "off");

/** Both on a scene on a phone. The DM's camera there. */
async function openedOn(sceneId: string) {
  await open(player, sceneId, PHONE);
  await setUp(dm, PHONE);
  return restingCamera(dm);
}

/** Drags the map by so many px, whatever lies under the point. */
async function pan(page: Page, dx: number, dy: number, from: Cell): Promise<void> {
  const was = await restingCamera(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up({ button: "middle" });
  const now = await restingCamera(page);
  assert.equal(now.scale, was.scale);
  near(now.x - was.x, dx, 2, "the map went with the drag, across");
  near(now.y - was.y, dy, 2, "the map went with the drag, down");
}

/** A DM's page whose clock runs 20 times slower, so a scene's first second lasts through the steps on any machine. */
async function slowPage(): Promise<Page> {
  const page = await dmContext.newPage();
  await page.goto(server.origin);
  await page.addInitScript(() => {
    const now = performance.now.bind(performance);
    performance.now = () => now() / 20;
  });
  return page;
}

const crowd = [
  { id: uuidv7(), name: "Goblin Warrior", x: 14, y: 9 },
  { id: uuidv7(), name: "Goblin Archer", x: 13, y: 10 },
  { id: uuidv7(), name: "Goblin Boss", x: 14, y: 10 },
  { id: uuidv7(), name: "Goblin Shaman", x: 15, y: 10 },
  { id: uuidv7(), name: "Wolf", x: 13, y: 8 },
  { id: uuidv7(), name: "Worg", x: 15, y: 8 },
];
/** Mid-map, since the map stops at the screen's edge with its last rows still on it. */
const lone = { id: uuidv7(), name: "Lone Scout", x: 19, y: 11 };
const foot = { id: uuidv7(), name: "Gate Warden", x: 14, y: 19 };
const ghost = { id: uuidv7(), name: "Unseen Stalker", x: 40, y: 26 };
const boss = { id: uuidv7(), name: "Dust Drake", x: 45, y: 9 };
const wasteThorn = { id: uuidv7(), x: 20, y: 21 };

describe("raccoon-vtt: the view a scene opens on, and the names on it", { timeout: 900_000 }, () => {
  before(async () => {
    await openBrowsers();
    await createRoom();
    const scene = (id: string, name: string, bounds: { w: number; h: number }, more: Record<string, unknown> = {}) => ops.send({ t: "scene.create", scene: { id, name, bounds, fogEnabled: false, ...more } });
    await scene(scenes.hall, "Empty hall", { w: 30, h: 20 });
    await scene(scenes.waste, "The waste", WASTE);
    await scene(scenes.dark, "The dark", { w: 30, h: 20 }, { fogEnabled: true });
    await scene(scenes.crowd, "The gate", { w: 30, h: 20 });
    await scene(scenes.later, "The road", WASTE);
    await scene(scenes.night, "The night", WASTE, { fogEnabled: true });
    await scene(scenes.moor, "The moor", WASTE);
    // Small enough that a phone's fit of it in Isometric is close enough for heights to stand (client/lib/view.ts STAND_MIN_PX).
    await scene(scenes.pit, "The pit", { w: 16, h: 12 }, { fogEnabled: true });
    await scene(scenes.keep, "The keep", WASTE);
    await ops.send({ t: "scene.create", scene: { id: scenes.loft, name: "The keep", bounds: WASTE }, floor: { beside: scenes.keep, side: "above", besideName: "Ground floor", name: "Loft" } });
    await thornOn(scenes.waste, wasteThorn.id, wasteThorn);
    await token(scenes.waste, boss.id, boss.name, boss);
    await token(scenes.waste, ghost.id, ghost.name, ghost, { visibility: "dm" });
    await thornOn(scenes.dark, uuidv7(), { x: 12, y: 8 });
    for (const c of [...crowd, foot, lone]) await token(scenes.crowd, c.id, c.name, c);
  });
  after(closeAll);

  test("1. an empty scene opens on an upright phone at 33 px a square, its middle in the middle, every row on the map", async () => {
    await open(dm, scenes.hall, PHONE);
    near((await readCamera(dm))!.scale, 33, 0.01, "px a square");
    await assertCentered(dm, { x: 14.5, y: 9.5 }, "the middle of the map");
    const clear = await clearOf(dm);
    const map = await cellRect(dm, { x: 0, y: 0 });
    assert.ok(map.top >= clear.top && map.top + 20 * 33 <= clear.bottom, `every row: ${JSON.stringify({ map, clear })}`);
    await shots.take(dm, "boardnames-first-390");
  });

  test("2. a tool's options leave it where it is, and Fit the map still shows the whole map", async () => {
    const before = await readCamera(dm);
    await pickTool(dm, "Ruler");
    await dm.waitForTimeout(500);
    assert.deepEqual(await readCamera(dm), before, "the Ruler moved the map");
    await pickTool(dm, "Select");
    await dm.waitForTimeout(500);
    assert.deepEqual(await readCamera(dm), before, "Select moved the map");
    await dm.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
    near((await restingCamera(dm)).scale, 11.4, 0.05, "the whole map");
  });

  test("2a. Fit the map pressed while the scene still opens is a fit like any other: a tool's options move it no more than they do later", async () => {
    const page = await slowPage();
    try {
      await open(page, scenes.hall, PHONE);
      await page.getByRole("button", { name: "Fit the map to the screen" }).click();
      const fitted = await restingCamera(page);
      near(fitted.scale, 11.4, 0.1, "the whole map");
      await pickTool(page, "Area");
      await page.getByRole("toolbar", { name: "Area options" }).waitFor();
      assert.deepEqual(await restingCamera(page), fitted);
    } finally {
      await page.close();
    }
  });

  test("2b. a tool picked while the scene still opens leaves the map where it stands, on a phone and a laptop", async () => {
    const page = await slowPage();
    try {
      for (const [sceneId, view] of [[scenes.hall, PHONE], [scenes.waste, PHONE], [scenes.waste, LAPTOP]] as const) {
        await open(page, sceneId, view);
        const opened = await restingCamera(page);
        await pickTool(page, "Area");
        await page.getByRole("toolbar", { name: "Area options" }).waitFor();
        await page.waitForTimeout(300);
        assert.deepEqual(await restingCamera(page), opened, `${view.width} px`);
      }
      // A map that shows whole gives way to a row that covers its edge, the same then as long after it opened.
      const underTheRow = async (at: Page, wait: number) => {
        await open(at, scenes.hall, LAPTOP);
        await at.waitForTimeout(wait);
        const opened = await restingCamera(at);
        await pickTool(at, "Area");
        await at.getByRole("toolbar", { name: "Area options" }).waitFor();
        await at.waitForTimeout(300);
        return { opened, under: await restingCamera(at) };
      };
      assert.deepEqual(await underTheRow(page, 0), await underTheRow(dm, 2000));
    } finally {
      await page.close();
    }
  });

  test("3. at 200% it opens at 66 px a square, and a laptop at 100% still shows all of it", async () => {
    await open(dm, scenes.hall, { width: 1440, height: 900, scale: 2 });
    near((await readCamera(dm))!.scale, 66, 0.01, "px a square at 200%");
    await sidePanelChoice(dm, "shown");
    await open(dm, scenes.hall, LAPTOP);
    const clear = await clearOf(dm);
    const cam = (await readCamera(dm))!;
    assert.ok(within(await cellRect(dm, { x: 0, y: 0 }), clear) && within(await cellRect(dm, { x: 29, y: 19 }), clear), "both corners on the map");
    near(cam.scale, (clear.right - clear.left - 48) / 30, 0.05, "as wide as the map has room for");
    await sidePanelChoice(dm, null);
  });

  test("4. a player opens on their own token, a DM on the party, and in a fight on whoever acts", async () => {
    await open(player, scenes.waste, PHONE);
    near((await readCamera(player))!.scale, 33, 0.01, "px a square");
    await assertCentered(player, wasteThorn, "Thorn for Pat");
    await shots.take(player, "boardnames-own-token-390");
    await setUp(dm, PHONE);
    await assertCentered(dm, wasteThorn, "the party for the DM");
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: ghost.id, value: 20 }, { id: uuidv7(), tokenId: boss.id, value: 10 }] });
    try {
      await ops.send({ t: "encounter.next" });
      await waitFor("the stalker's turn", () => dmSocket.state?.encounter?.activeEntryId ?? null);
      // A turn that starts shows its creature to everyone. The DM hides it again.
      await ops.send({ t: "token.update", tokenId: ghost.id, patch: { visibility: "dm" } });
      await waitFor("the stalker hidden", () => dmSocket.state?.tokens[ghost.id]?.visibility === "dm" || null);
      await setUp(dm, PHONE);
      await assertCentered(dm, ghost, "whoever acts, for the DM alone");
      await setUp(player, PHONE);
      await assertCentered(player, wasteThorn, "Thorn for Pat, who is told nothing of the stalker");
      // While the players' screens follow the DM's map, its middle must not say where a hidden creature stands.
      await ops.send({ t: "view.follow", follow: true });
      await setUp(dm, PHONE);
      await assertCentered(dm, wasteThorn, "the party again under Follow me");
    } finally {
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "encounter.end" });
    }
  });

  test("4a. a map the players' screens come to follow opens anew where nobody has moved it, and nothing hidden moves its middle, in Isometric too", async () => {
    const cameraWith = async (view: "topDown" | "isometric", follow: boolean) => {
      await ops.send({ t: "view.follow", follow });
      await waitFor("Follow me", () => dmSocket.state?.meta.view.follow === follow || null);
      await viewChoice(dm, view);
      return shownCamera(dm);
    };
    // Up in the air over Thorn's own square, and next to it a stranger who plays one of the party without a name.
    const over = uuidv7();
    const mask = uuidv7();
    await open(dm, scenes.waste, PHONE);
    try {
      const known = { topDown: await cameraWith("topDown", true), isometric: await cameraWith("isometric", true) };
      await token(scenes.waste, over, "Roc", { x: wasteThorn.x, y: wasteThorn.y }, { visibility: "dm", elevation: 60 });
      await token(scenes.waste, mask, "Nobody", { x: wasteThorn.x + 6, y: wasteThorn.y }, { nameHidden: true, ownerIds: [playerSocket.you!.memberId] });
      for (const view of ["topDown", "isometric"] as const) assert.deepEqual(await cameraWith(view, true), known[view], `${view}, with the Roc over Thorn`);
      // With nobody following it opens on the party as the DM has it, and on Thorn alone as Follow me goes on.
      const own = await cameraWith("topDown", false);
      assert.notDeepEqual(own, known.topDown, "the DM's own copy counts the nameless one");
      await ops.send({ t: "view.follow", follow: true });
      await waitFor("the map opened anew", async () => (JSON.stringify(await shownCamera(dm)) === JSON.stringify(known.topDown) ? true : null));
      // A map the DM has moved is theirs, and goes as it is.
      await cameraWith("topDown", false);
      await pan(dm, 40, 60, { x: 60, y: 200 });
      const moved = await restingCamera(dm);
      await ops.send({ t: "view.follow", follow: true });
      await dm.waitForTimeout(500);
      assert.deepEqual(await restingCamera(dm), moved);
    } finally {
      await ops.send({ t: "view.follow", follow: false });
      for (const tokenId of [over, mask]) if (dmSocket.state?.tokens[tokenId]) await ops.send({ t: "token.delete", tokenId });
      await viewChoice(dm, null);
    }
  });

  test("4b. a player on a scene with nothing of theirs sees all of it, until their token comes or the first ground is revealed", async () => {
    const whole = (390 - 48) / WASTE.w;
    await open(player, scenes.later, PHONE);
    near((await readCamera(player))!.scale, whole, 0.05, "the whole road");
    await token(scenes.later, uuidv7(), "Bandit", { x: 5, y: 5 });
    await player.waitForTimeout(400);
    near((await readCamera(player))!.scale, whole, 0.05, "a bandit is nothing of theirs");
    const mine = uuidv7();
    await thornOn(scenes.later, mine, { x: 40, y: 24 });
    await waitFor("the map opens on Thorn", async () => ((await restingCamera(player)).scale > 32 ? true : null));
    await assertCentered(player, { x: 40, y: 24 }, "Thorn");
    await shots.take(player, "boardnames-token-came-390");
    // Once: the next one is found with Find my token.
    const opened = await restingCamera(player);
    await ops.send({ t: "token.update", tokenId: mine, patch: { x: 12, y: 12 } });
    await player.waitForTimeout(400);
    assert.deepEqual(await restingCamera(player), opened);

    await open(player, scenes.night, PHONE);
    near((await readCamera(player))!.scale, whole, 0.05, "all of the night");
    // Under a finger it waits for the lift.
    await player.mouse.move(195, 420);
    await player.mouse.down();
    await ops.send({ t: "fog.live", sceneId: scenes.night, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 44, y: 28, w: 8, h: 8 } }] });
    await player.waitForTimeout(500);
    near((await readCamera(player))!.scale, whole, 0.05, "all of the night, with a finger on it");
    await player.mouse.up();
    await waitFor("the map opens on the room", async () => ((await restingCamera(player)).scale > 32 ? true : null));
    await assertCentered(player, { x: 47.5, y: 31.5 }, "the revealed room");
    await shots.take(player, "boardnames-ground-came-390");
  });

  test("4c. a map the viewer has moved stays where it is as their token comes, and a DM's stays whether they have moved it or not", async () => {
    const opened = await openedOn(scenes.hall);
    await pan(player, 30, 60, { x: 60, y: 200 });
    const moved = await restingCamera(player);
    const mine = uuidv7();
    await thornOn(scenes.hall, mine, { x: 24, y: 3 });
    try {
      await waitFor("Thorn on the player's map", () => playerSocket.state?.tokens[mine] ?? null);
      await dm.waitForTimeout(500);
      assert.deepEqual(await restingCamera(player), moved);
      assert.deepEqual(await restingCamera(dm), opened);
    } finally {
      await ops.send({ t: "token.delete", tokenId: mine });
    }
  });

  test("4d. the first token the DM places on a large empty scene lands under the click and slides no map, so the next click lands beside it", async () => {
    await sidePanelChoice(dm, "shown");
    await open(dm, scenes.moor, LAPTOP);
    const placed = () => Object.values(dmSocket.state?.tokens ?? {}).find((t) => t?.sceneId === scenes.moor);
    try {
      const opened = await restingCamera(dm);
      const party = dm.getByRole("region", { name: "Party", exact: true });
      const heading = party.getByRole("button", { name: "Party", exact: true });
      if ((await heading.getAttribute("aria-expanded")) === "false") await heading.click();
      await party.getByRole("button", { name: "Place Thorn here", exact: true }).click();
      const at = { x: 200, y: 150 };
      await dm.mouse.click(at.x, at.y);
      const thorn = await waitFor("Thorn on the moor", () => placed() ?? null);
      await dm.waitForTimeout(500);
      assert.deepEqual(await restingCamera(dm), opened);
      const r = await cellRect(dm, thorn);
      assert.ok(at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom, JSON.stringify({ at, r }));
    } finally {
      const thorn = placed();
      if (thorn) await ops.send({ t: "token.delete", tokenId: thorn.id });
      await sidePanelChoice(dm, null);
    }
  });

  test("4e. Follow me over an empty scene sends nothing, so a player's phone waits, and opens on their token as the party is placed", async () => {
    const mine = uuidv7();
    try {
      await openedOn(scenes.moor);
      const from = dmSocket.sent.length;
      await pressFollow(dm);
      const opened = await restingCamera(dm);
      await player.waitForTimeout(400);
      assert.deepEqual(sentSince(from), []);
      near((await readCamera(player))!.scale, (390 - 48) / WASTE.w, 0.05, "the whole moor");
      await thornOn(scenes.moor, mine, { x: 14, y: 24 });
      await waitFor("the player's map opens on Thorn", async () => ((await restingCamera(player)).scale > 32 ? true : null));
      const [sent] = await waitFor("the DM's page sends the party", () => (sentSince(from).length > 0 ? sentSince(from) : null));
      near(sent!.x, 14.5, 0.1, "Thorn, across");
      near(sent!.y, 24.5, 0.1, "Thorn, down");
      await assertCentered(player, { x: 14, y: 24 }, "Thorn");
      assert.deepEqual(await restingCamera(dm), opened, "the DM's own map stays");
    } finally {
      await ops.send({ t: "view.follow", follow: false });
      if (dmSocket.state?.tokens[mine]) await ops.send({ t: "token.delete", tokenId: mine });
    }
  });

  test("4f. a hidden creature the DM picks and turns the map around is on their screen alone: the players' maps and the table display are sent the party", async () => {
    const roc = uuidv7();
    const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ops.send({ t: "view.follow", follow: true });
    await showView(true);
    try {
      await open(dm, scenes.waste, PHONE);
      await pairDisplay(await tvContext.newPage());
      const turned = async () => {
        const from = dmSocket.sent.length;
        await lookIn(dm, "Isometric");
        await lookIn(dm, "Top-down");
        await dm.waitForTimeout(300);
        return { sent: sentSince(from), stands: await restingCamera(dm) };
      };
      const party = await turned();
      assert.deepEqual([...new Set(party.sent.map((e) => e.k))].toSorted(), ["focus", "view"], JSON.stringify(party.sent));
      for (const e of party.sent) assert.ok(Math.abs(e.x - wasteThorn.x - 0.5) < 0.5 && Math.abs(e.y - wasteThorn.y - 0.5) < 0.5, `${JSON.stringify(e)} has Thorn in the middle`);
      await token(scenes.waste, roc, "Roc", { x: wasteThorn.x + 3, y: wasteThorn.y + 4 }, { visibility: "dm", elevation: 60 });
      await waitFor("the Roc", () => dmSocket.state?.tokens[roc] ?? null);
      const r = await cellRect(dm, { x: wasteThorn.x + 3, y: wasteThorn.y + 4 });
      await dm.mouse.click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      await dm.locator('[role="dialog"][data-bar-mode]').first().waitFor();
      const picked = await turned();
      assert.notDeepEqual(picked.stands, party.stands, "the DM's own map turned around the Roc");
      assert.deepEqual(picked.sent, party.sent);
    } finally {
      await ops.send({ t: "view.follow", follow: false });
      if (dmSocket.state?.tokens[roc]) await ops.send({ t: "token.delete", tokenId: roc });
      await showView(false);
      await closeDisplay(tvContext);
      await viewChoice(dm, null);
    }
  });

  test("4g. a switch of floor keeps the camera in Isometric, however high the other floor's ground lies under what the map opened on", async () => {
    // With nobody on the scene the map opens on the ground in its middle, as high as that stands.
    const cells = Array.from({ length: 144 }, (_, i) => `${24 + (i % 12)},${14 + Math.floor(i / 12)}`);
    await ops.send({ t: "build.height", sceneId: scenes.loft, cells, height: 100 });
    try {
      await open(dm, scenes.keep, PHONE);
      await viewChoice(dm, "isometric");
      const opened = await shownCamera(dm);
      await showsFloor(dm, "Ground floor");
      await dm.keyboard.press("]");
      await showsFloor(dm, "Loft");
      assert.deepEqual(await shownCamera(dm), opened);
      await dm.keyboard.press("[");
      await showsFloor(dm, "Ground floor");
      assert.deepEqual(await shownCamera(dm), opened);
    } finally {
      await viewChoice(dm, null);
    }
  });

  test("4h. a DM's switch of floor, by itself, takes the players' maps and the table display along, to one with nobody of the party on it too", async () => {
    const [ground, up] = [uuidv7(), uuidv7()];
    const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ops.send({ t: "floor.open", sceneId: scenes.loft, open: true });
    await thornOn(scenes.keep, ground, { x: 14, y: 24 });
    await thornOn(scenes.loft, up, { x: 40, y: 10 });
    await ops.send({ t: "view.follow", follow: true });
    await showView(true);
    try {
      await openedOn(scenes.keep);
      const tv = await tvContext.newPage();
      await pairFollowing(tv);
      const go = async (key: string, floor: string) => {
        const stood = await restingCamera(dm);
        const from = dmSocket.sent.length;
        await dm.keyboard.press(key);
        await tv.locator("[data-rvtt-view-status]").filter({ hasText: `Showing ${floor}.` }).first().waitFor({ state: "attached" });
        await showsFloor(player, floor);
        assert.deepEqual(await restingCamera(dm), stood, "the DM's own map stays");
        return sentSince(from);
      };
      for (const e of await go("]", "Loft")) near(e.x, 40.5, 0.5, `${e.k}: Thorn on the loft`);
      await go("[", "Ground floor");
      await ops.send({ t: "token.delete", tokenId: up });
      await waitFor("nobody on the loft", () => (dmSocket.state?.tokens[up] ? null : true));
      // A screen far larger than the player's phone, which fits the floor to its own.
      await dm.setViewportSize({ width: 1280, height: 800 });
      for (const e of await go("]", "Loft")) {
        near(e.x, WASTE.w / 2, 0.8, `${e.k}: the middle of the loft, across`);
        near(e.y, WASTE.h / 2, 0.8, `${e.k}: the middle of the loft, down`);
      }
      const { scale } = await restingCamera(tv);
      assert.ok(scale * WASTE.h <= 720, `all of the loft on the TV at ${scale} px a square`);
      near((await restingCamera(player)).scale, (390 - 48) / WASTE.w, 0.05, "all of the loft on the phone");
    } finally {
      await ops.send({ t: "view.follow", follow: false });
      for (const id of [ground, up]) if (dmSocket.state?.tokens[id]) await ops.send({ t: "token.delete", tokenId: id });
      await ops.send({ t: "floor.open", sceneId: scenes.loft, open: false });
      await showView(false);
      await closeDisplay(tvContext);
    }
  });

  test("4i. the turn takes the DM's map to a creature in the fog, on a map nobody has moved and on one the DM has, and the players' maps and the table display stay until the DM moves the map: a zoom of the DM's is theirs where they stand, once the DM's page has sent them a place", async () => {
    const [mine, goblin] = [uuidv7(), uuidv7()];
    const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await thornOn(scenes.night, mine, { x: 10, y: 12 });
    await token(scenes.night, goblin, "Goblin", { x: 50, y: 10 });
    await ops.send({ t: "encounter.start", entries: [mine, goblin].map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 20 - i })) });
    await ops.send({ t: "encounter.next" });
    await ops.send({ t: "view.follow", follow: true });
    await showView(true);
    await followTurn(true);
    try {
      await openedOn(scenes.night);
      const tv = await tvContext.newPage();
      await pairFollowing(tv);
      const others = async () => ({ phone: await restingCamera(player), tv: await restingCamera(tv) });
      const turn = async (to: Cell) => {
        const [stood, from] = [await others(), dmSocket.sent.length];
        await ops.send({ t: "encounter.next" });
        await waitFor("the DM's map on whoever acts", async () => (within(await cellRect(dm, to), await clearOf(dm)) ? true : null));
        await dm.waitForTimeout(400);
        assert.deepEqual(sentSince(from), []);
        assert.deepEqual(await others(), stood);
      };
      /** The spot in the middle of what a page shows. */
      const middleOf = async (page: Page) => {
        const [{ left, top: bar, right, bottom }, cam, box] = [await clearOf(page), await restingCamera(page), await mapCanvasBox(page, { visible: true })];
        // A display's map is framed under the round and whose turn it is.
        const turn = page === tv ? (await tv.getByRole("status").filter({ hasText: /^Round \d/ }).boundingBox())! : null;
        const top = turn ? turn.y + turn.height : bar;
        return { x: ((left + right) / 2 - box.x - cam.x) / cam.scale, y: ((top + bottom) / 2 - box.y - cam.y) / cam.scale };
      };
      /** A zoom of the DM's, over a spot well beside the middle. */
      const wheel = async () => {
        await dm.mouse.move(60, 300);
        await dm.mouse.wheel(0, -120);
      };
      /** The same, and the others zoom in where they are. */
      const zoom = async () => {
        const pages = [player, tv];
        const [stood, from] = [await Promise.all(pages.map(async (page) => ({ at: await middleOf(page), scale: (await restingCamera(page)).scale }))), dmSocket.sent.length];
        await wheel();
        await waitFor("the zoom goes out", () => (new Set(sentSince(from).map((e) => e.k)).size === 2 ? true : null));
        await dm.waitForTimeout(400);
        for (const [i, page] of pages.entries()) {
          const [at, { scale }, was] = [await middleOf(page), await restingCamera(page), stood[i]!];
          assert.ok(scale > was.scale * 1.05, `${scale} after ${was.scale}`);
          for (const k of ["x", "y"] as const) near(at[k], was.at[k], 0.2, `${k} in the middle of ${i ? "the display" : "the phone"}`);
        }
      };
      await turn({ x: 50, y: 10 });
      assert.equal(playerSocket.state?.tokens[goblin], undefined, "the players know nothing of the goblin");
      // The DM's page has only loaded, and has sent them no place that a zoom could be at.
      const [stood, had, was] = [await others(), dmSocket.sent.length, await restingCamera(dm)];
      await wheel();
      assert.ok((await restingCamera(dm)).scale > was.scale * 1.05, "the DM's own map zooms");
      await dm.waitForTimeout(400);
      assert.deepEqual(sentSince(had), []);
      assert.deepEqual(await others(), stood);
      const from = dmSocket.sent.length;
      await pan(dm, -30, 40, { x: 60, y: 300 });
      await waitFor("the DM's own pan goes out", () => (new Set(sentSince(from).map((e) => e.k)).size === 2 ? true : null));
      await turn({ x: 10, y: 12 });
      await turn({ x: 50, y: 10 });
      await zoom();
    } finally {
      await followTurn(false);
      await showView(false);
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "encounter.end" });
      for (const tokenId of [mine, goblin]) await ops.send({ t: "token.delete", tokenId });
      await closeDisplay(tvContext);
    }
  });

  test("4j. the floor the DM's page goes to with the turn, and a hidden pin its pane brings into view, stay on the DM's screen, and a floor the DM picks does not", async () => {
    const [mine, lurker, pin] = [uuidv7(), uuidv7(), uuidv7()];
    const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ops.send({ t: "floor.open", sceneId: scenes.loft, open: true });
    await thornOn(scenes.keep, mine, { x: 14, y: 20 });
    await token(scenes.loft, lurker, "Lurker", { x: 50, y: 10 }, { visibility: "dm" });
    await ops.send({ t: "pin.put", pin: { id: pin, sceneId: scenes.keep, x: 14.5, y: 27.5, color: "#f7df00", label: "Trapdoor", visibility: "dm" } });
    await ops.send({ t: "encounter.start", entries: [mine, lurker].map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 20 - i })) });
    await ops.send({ t: "encounter.next" });
    await ops.send({ t: "view.follow", follow: true });
    await showView(true);
    await followTurn(true);
    try {
      await openedOn(scenes.keep);
      const tv = await tvContext.newPage();
      await pairFollowing(tv);
      const others = async () => ({ phone: await restingCamera(player), tv: await restingCamera(tv) });
      const stood = await others();
      let from = dmSocket.sent.length;
      const nobody = async () => {
        await dm.waitForTimeout(400);
        assert.deepEqual(sentSince(from), []);
        assert.deepEqual(await others(), stood);
        await showsFloor(player, "Ground floor");
      };
      const opened = await restingCamera(dm);
      await ops.send({ t: "encounter.next" });
      await showsFloor(dm, "Loft");
      await nobody();
      await dm.keyboard.press("[");
      await showsFloor(dm, "Ground floor");
      await nobody();
      await setUp(dm, PHONE);
      assert.deepEqual(await restingCamera(dm), opened, "the page loads on its first view again");
      await dm.waitForTimeout(400);
      from = dmSocket.sent.length;
      await pickTool(dm, "Pin");
      const r = await cellRect(dm, { x: 14, y: 27 });
      await dm.mouse.click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      await waitFor("the pin above its pane", async () => ((await restingCamera(dm)).y < opened.y - 10 ? true : null));
      await nobody();
      await dm.keyboard.press("Escape");
      await dm.getByRole("dialog", { name: "Edit pin" }).waitFor({ state: "detached" });
      await dm.keyboard.press("]");
      await showsFloor(player, "Loft");
      await waitFor("the display on the loft", async () => (await tv.locator("[data-rvtt-view-status]").filter({ hasText: "Showing Loft." }).count()) > 0 || null);
    } finally {
      await followTurn(false);
      await showView(false);
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "encounter.end" });
      await ops.send({ t: "pin.remove", pinId: pin });
      for (const tokenId of [mine, lurker]) await ops.send({ t: "token.delete", tokenId });
      await ops.send({ t: "floor.open", sceneId: scenes.loft, open: false });
      await closeDisplay(tvContext);
    }
  });

  test("4k. on a map the DM has moved, a hidden creature's window and a turn of the view around it or around raised ground stay on the DM's screen, and one of the party who changes floor takes the others along", async () => {
    const [mine, lurker] = [uuidv7(), uuidv7()];
    const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ops.send({ t: "floor.open", sceneId: scenes.loft, open: true });
    await thornOn(scenes.keep, mine, { x: 14, y: 20 });
    await token(scenes.keep, lurker, "Lurker", { x: 16, y: 28 }, { visibility: "dm" });
    await ops.send({ t: "view.follow", follow: true });
    await showView(true);
    try {
      await openedOn(scenes.keep);
      const tv = await tvContext.newPage();
      await pairFollowing(tv);
      let from = dmSocket.sent.length;
      await pan(dm, -20, 24, { x: 60, y: 300 });
      const both = () => waitFor("the DM's map goes out to both", () => (new Set(sentSince(from).map((e) => e.k)).size === 2 ? sentSince(from) : null));
      await both();
      await dm.waitForTimeout(400);
      const mineStood = Object.fromEntries(sentSince(from).map((e) => [e.k, e]));
      const tap = async (at: Cell) => {
        const r = await cellRect(dm, at);
        await dm.mouse.click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        await dm.locator('[role="dialog"][data-bar-mode]').first().waitFor();
      };
      const turnsAround = async (what: string) => {
        for (const view of ["Isometric", "Top-down"] as const) {
          from = dmSocket.sent.length;
          await lookIn(dm, view);
          const sent = await both();
          await dm.waitForTimeout(400);
          // The display is sent the middle of the canvas, the map turns around that of its clear part.
          for (const e of [...sent, ...sentSince(from)]) for (const k of ["x", "y"] as const) near(e[k], mineStood[e.k]![k], e.k === "focus" ? 0.05 : 1, `${what}, ${view}: ${e.k} ${k}`);
        }
      };
      const hill = Array.from({ length: 144 }, (_, i) => `${8 + (i % 12)},${14 + Math.floor(i / 12)}`);
      await ops.send({ t: "build.height", sceneId: scenes.keep, cells: hill, height: 100 });
      await turnsAround("over raised ground, with nothing picked");
      await ops.send({ t: "build.height", sceneId: scenes.keep, cells: hill, height: 0 });
      const others = async () => ({ phone: await restingCamera(player), tv: await restingCamera(tv) });
      const stood = await others();
      const opened = await restingCamera(dm);
      from = dmSocket.sent.length;
      await tap({ x: 16, y: 28 });
      await waitFor("the map makes room for the window", async () => ((await restingCamera(dm)).y < opened.y - 4 ? true : null));
      await dm.waitForTimeout(400);
      assert.deepEqual(sentSince(from), [], "the window's room");
      assert.deepEqual(await others(), stood);
      await turnsAround("around the hidden creature");
      await dm.keyboard.press("Escape");
      await dm.keyboard.press("Escape");
      await tap({ x: 14, y: 20 });
      from = dmSocket.sent.length;
      await ops.send({ t: "token.update", tokenId: mine, patch: { sceneId: scenes.loft } });
      await showsFloor(dm, "Loft");
      await showsFloor(player, "Loft");
      await waitFor("the display on the loft", async () => (await tv.locator("[data-rvtt-view-status]").filter({ hasText: "Showing Loft." }).count()) > 0 || null);
      for (const e of await both()) for (const k of ["x", "y"] as const) near(e[k], mineStood[e.k]![k], 0.05, `on the loft: ${e.k} ${k}`);
    } finally {
      await showView(false);
      await ops.send({ t: "view.follow", follow: false });
      for (const tokenId of [mine, lurker]) await ops.send({ t: "token.delete", tokenId });
      await ops.send({ t: "floor.open", sceneId: scenes.loft, open: false });
      await closeDisplay(tvContext);
    }
  });

  test("4l. ground the DM raises under the fog changes nothing that goes out of a saved view, Fit the map or a turn of the view, nor a DM's own map with room for it", async () => {
    const mine = uuidv7();
    const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const hill = Array.from({ length: 25 }, (_, i) => `${9 + (i % 5)},${2 + Math.floor(i / 5)}`);
    await thornOn(scenes.pit, mine, { x: 3, y: 8 });
    await ops.send({ t: "scene.update", sceneId: scenes.pit, patch: { defaultView: { x: 11, y: 4, zoom: 33 } } });
    await ops.send({ t: "view.follow", follow: true });
    await showView(true);
    try {
      const tv = await tvContext.newPage();
      await pairFollowing(tv);
      /** What goes out and where the DM's own map stands, after each step. */
      const goes = async (height: number) => {
        await ops.send({ t: "build.height", sceneId: scenes.pit, cells: hill, height });
        // The room is opened in Top-down, whose board the page's set-up waits for.
        await viewChoice(dm, null);
        await openedOn(scenes.pit);
        let from = dmSocket.sent.length;
        await viewChoice(dm, "isometric");
        const steps: { what: string; own: { x: number; y: number }; sent: Record<string, Sent> }[] = [];
        const step = async (what: string, kinds: number, from: number) => {
          await waitFor(`${what}: the DM's map goes out`, () => (new Set(sentSince(from).map((e) => e.k)).size >= kinds ? true : null));
          await dm.waitForTimeout(400);
          steps.push({ what, own: await shownCamera(dm), sent: Object.fromEntries(sentSince(from).map((e) => [e.k, e])) });
        };
        await shownCamera(dm);
        await step("a saved view", 1, from);
        from = dmSocket.sent.length;
        await dm.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
        await step("Fit the map", 2, from);
        for (const view of ["Top-down", "Isometric"] as const) {
          from = dmSocket.sent.length;
          await lookIn(dm, view);
          await step(view, 2, from);
        }
        return steps;
      };
      const flat = await goes(0);
      const raised = await goes(40);
      assert.deepEqual(raised.map((s) => [s.what, s.sent]), flat.map((s) => [s.what, s.sent]));
      assert.deepEqual(raised.map((s) => [s.what, s.own]), flat.map((s) => [s.what, s.own]));
    } finally {
      await viewChoice(dm, null);
      await showView(false);
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "build.height", sceneId: scenes.pit, cells: hill, height: 0 });
      await ops.send({ t: "scene.update", sceneId: scenes.pit, patch: { defaultView: null } });
      await ops.send({ t: "token.delete", tokenId: mine });
      await closeDisplay(tvContext);
    }
  });

  test("4m. a hand that zooms in on ground raised under the fog and out beside it takes the others to the middle of the DM's map as its camera stands, at the zoom it has over flat ground", async () => {
    const mine = uuidv7();
    const hill = Array.from({ length: 25 }, (_, i) => `${10 + (i % 5)},${6 + Math.floor(i / 5)}`);
    const [low, top] = [{ x: 5.4, y: 9.3 }, { x: 12.4, y: 8.3 }];
    await thornOn(scenes.pit, mine, { x: 4, y: 2 });
    await ops.send({ t: "view.follow", follow: true });
    try {
      const goes = async (height: number) => {
        await ops.send({ t: "build.height", sceneId: scenes.pit, cells: hill, height });
        await viewChoice(dm, null);
        // On a map as wide as this its height sets the fit and the end of the zoom, and so the hill does.
        await open(player, scenes.pit, PHONE);
        await sidePanelChoice(dm, "hidden");
        await setUp(dm, LAPTOP);
        await lookIn(dm, "Isometric");
        const cells = height / 5;
        const middleOf = async () => {
          const { left, top, right, bottom } = await clearOf(dm);
          return { x: (left + right) / 2, y: (top + bottom) / 2 };
        };
        const heights = { ...flatHeights({ w: 16, h: 12 }), high: cells, at: (x: number, y: number) => (hill.includes(`${x},${y}`) ? cells : 0) };
        const steps: { what: string; own: number; sent: Sent }[] = [];
        let onTop = 0;
        const step = async (what: string, act: () => Promise<void>) => {
          const from = dmSocket.sent.length;
          await act();
          await waitFor(`${what}: the DM's map goes out`, () => (sentSince(from).length > 0 ? true : null));
          const camera = await shownCamera(dm);
          await dm.waitForTimeout(400);
          const sent = sentSince(from).filter((e) => e.k === "focus").at(-1)!;
          steps.push({ what, own: camera.scale, sent });
          const [mid, box] = [await middleOf(), await mapCanvasBox(dm, { visible: true })];
          const at = { x: mid.x - box.x, y: mid.y - box.y };
          if (pickWalk({ camera, view: isometric(0), grid: SQUARES, heights }, at).z > 0) onTop++;
          // No height is read: over the hill it is the ground behind it, as the camera has it.
          const point = toWorld(isometric(0), screenToView(camera, at));
          for (const k of ["x", "y"] as const) near(sent[k], point[k], 0.2, `${what}, over ${height} ft: ${k} in the middle`);
        };
        /** The pointer over a spot of the ground, as high as it stands. */
        const point = async (over: Cell, z: number) => {
          const [cam, box, at] = [await shownCamera(dm), await mapCanvasBox(dm, { visible: true }), toView(isometric(0), over, z)];
          await dm.mouse.move(box.x + cam.x + at.x * cam.scale, box.y + cam.y + at.y * cam.scale);
        };
        const wheel = async (over: Cell, z: number, ...turns: number[]) => {
          await point(over, z);
          for (const by of turns) await dm.mouse.wheel(0, by);
        };
        const toMiddle = async (over: Cell, z: number) => {
          await point(over, z);
          await dm.mouse.down({ button: "middle" });
          const mid = await middleOf();
          await dm.mouse.move(mid.x, mid.y, { steps: 6 });
          await dm.mouse.up({ button: "middle" });
        };
        await step("Fit the map", () => dm.getByRole("button", { name: "Fit the map to the screen", exact: true }).click());
        const [cam, box, clear] = [await shownCamera(dm), await mapCanvasBox(dm, { visible: true }), await clearOf(dm)];
        const peak = box.y + cam.y + toView(isometric(0), { x: 10, y: 6 }, cells).y * cam.scale;
        assert.ok(peak > clear.top + 8 && box.y + cam.y + toView(isometric(0), { x: 16, y: 12 }, 0).y * cam.scale < clear.bottom - 8, `the back of the hill's top at ${peak} and the map's front stand clear of the bars`);
        for (let look = 1; look <= 3; look++) {
          await step(`look ${look}, in on the hill`, () => wheel(top, cells, -80, -80));
          await step(`look ${look}, the hill to the middle`, () => toMiddle(top, cells));
          await step(`look ${look}, out beside it`, () => wheel(low, 0, 80, 80));
        }
        await step("the wheel out as far as it goes", () => wheel(low, 0, ...Array.from({ length: 12 }, () => 200)));
        await step("the wheel in again", () => wheel(low, 0, -200, -200));
        await step("a zoom key", () => dm.keyboard.press("+"));
        const [before, after] = steps.slice(-2).map((s) => s.sent);
        for (const k of ["x", "y"] as const) near(after![k], before![k], 0.002, `the zoom key, over ${height} ft: ${k}, about the middle that goes out`);
        if (cells > 0) assert.ok(onTop >= 3, `the hill was in the middle after ${onTop} steps`);
        return steps;
      };
      const flat = await goes(0);
      const raised = await goes(40);
      for (const [i, { what, own, sent }] of raised.entries()) {
        near(sent.zoom! / flat[i]!.sent.zoom!, 1, 0.001, `${what}: the zoom`);
        assert.ok(own < flat[i]!.own * 0.95, `${what}: the DM's own map stands further out over the hill, at ${own} and ${flat[i]!.own}`);
      }
    } finally {
      await sidePanelChoice(dm, null);
      await viewChoice(dm, null);
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "build.height", sceneId: scenes.pit, cells: hill, height: 0 });
      await ops.send({ t: "token.delete", tokenId: mine });
    }
  });

  test("4q. with Follow me and the display's view both on, the display takes the display's alone, and the DM's Fit the map is on a phone and on a display what each one's own Fit the map shows", async () => {
    const [mine, vault] = [uuidv7(), uuidv7()];
    const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ops.send({ t: "scene.create", scene: { id: vault, name: "The vault", bounds: { w: 16, h: 12 }, fogEnabled: true } });
    await ops.send({ t: "fog.live", sceneId: vault, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 2, y: 1, w: 6, h: 5 } }] });
    // Outside the revealed room, so that a fit that leaves the party out shows.
    await thornOn(vault, mine, { x: 12, y: 8 });
    await ops.send({ t: "view.follow", follow: true });
    await showView(true);
    try {
      await open(player, vault, PHONE);
      await setUp(dm, LAPTOP);
      const tv = await tvContext.newPage();
      const got: string[] = [];
      tv.on("websocket", (ws) =>
        ws.on("framereceived", ({ payload }) => {
          const m = JSON.parse(String(payload)) as { t: string; e?: { k: string } };
          if (m.t === "eph") got.push(m.e!.k);
        }),
      );
      await pairFollowing(tv);
      await lookIn(dm, "Isometric");
      const fitMap = (page: Page) => page.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
      /** Presses the DM's Fit the map. The phone and the display are to show these squares, a phone's as wide as `least` px or more. */
      const fits = async (from: Cell, to: Cell, least: number, tvScale: number) => {
        await fitMap(dm);
        await dm.waitForTimeout(600);
        near((await restingCamera(tv)).scale, tvScale, 0.5, "the display's px a square");
        const [first, last, clear] = [await cellRect(player, from), await cellRect(player, to), await clearOf(player)];
        assert.ok(first.left >= clear.left - 1 && first.top >= clear.top - 1 && last.right <= clear.right + 1 && last.bottom <= clear.bottom + 1, `the phone shows ${JSON.stringify([first, last, clear])}`);
        const given = await restingCamera(player);
        assert.ok(given.scale >= least, `${given.scale} px a square on the phone`);
        await fitMap(player);
        const own = await restingCamera(player);
        for (const key of ["x", "y", "scale"] as const) near(given[key], own[key], 0.01, `the phone's own Fit the map, ${key}`);
      };
      // 720 px less 24 at each edge, for the 10 rows of the room, the party and the squares around them.
      const known = () => fits({ x: 1, y: 0 }, { x: 13, y: 9 }, 26, 67.2);
      await known();
      got.length = 0;
      const phone = await restingCamera(player);
      await dm.mouse.move(640, 400);
      await dm.mouse.down({ button: "middle" });
      await dm.mouse.move(560, 360, { steps: 12 });
      await dm.mouse.up({ button: "middle" });
      await waitFor("the phone at the DM's zoom", async () => ((await restingCamera(player)).scale !== phone.scale ? true : null));
      await ops.send({ t: "scene.update", sceneId: vault, patch: { fogEnabled: false } });
      await fits({ x: 0, y: 0 }, { x: 15, y: 11 }, 20, 56);
      assert.deepEqual([...new Set(got)], ["view"], "what reached the display");
      // With the switch for the display off again it goes by Follow me alone.
      await ops.send({ t: "scene.update", sceneId: vault, patch: { fogEnabled: true } });
      await viewChoice(dm, null);
      await showView(false);
      await setUp(dm, LAPTOP);
      // A page that has just loaded has sent nobody a place, so its zoom goes out with the drag.
      await dm.mouse.move(500, 400);
      await dm.mouse.wheel(0, -240);
      await pan(dm, 40, 0, { x: 500, y: 400 });
      await waitFor("the display at the DM's zoom", async () => ((await restingCamera(tv)).scale > 75 ? true : null));
      got.length = 0;
      await known();
      assert.deepEqual([...new Set(got)], ["focus"], "what reached the display");
    } finally {
      await viewChoice(dm, null);
      await showView(false);
      await ops.send({ t: "view.follow", follow: false });
      await show(scenes.pit);
      await ops.send({ t: "scene.delete", sceneId: vault });
      await closeDisplay(tvContext);
    }
  });

  test("4n. a hidden creature's row in the Outliner sends nothing, pressed where the turn has brought the DM's map to it or from elsewhere, a zoom there leaves the players' place alone, and a party member's row takes them along", async () => {
    const [mine, lurker] = [uuidv7(), uuidv7()];
    await thornOn(scenes.night, mine, { x: 10, y: 12 });
    await token(scenes.night, lurker, "Lurker", { x: 30, y: 20 }, { visibility: "dm" });
    await ops.send({ t: "encounter.start", entries: [mine, lurker].map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 20 - i })) });
    await ops.send({ t: "encounter.next" });
    await ops.send({ t: "view.follow", follow: true });
    await followTurn(true);
    try {
      await open(player, scenes.night, PHONE);
      await setUp(dm, LAPTOP);
      await openSideTab(dm, "Outliner");
      const outliner = dm.getByRole("tabpanel", { name: "Outliner" });
      const row = outlinerRow(outliner, /^Lurker/);
      // Its window is open from here on, or the row would move the map to make room for it.
      await row.click();
      await dm.waitForTimeout(700);
      for (let i = 0; i < 3; i++) await pan(dm, 300, 0, { x: 200, y: 400 });
      const opened = await restingCamera(dm);
      await dm.waitForTimeout(400);
      let from = dmSocket.sent.length;
      await ops.send({ t: "encounter.next" });
      await waitFor("the DM's map on the lurker", async () => ((await restingCamera(dm)).x !== opened.x ? true : null));
      const stood = await restingCamera(dm);
      await row.click();
      await dm.waitForTimeout(700);
      assert.deepEqual(await restingCamera(dm), stood, "the row leaves the DM's map where it is");
      assert.deepEqual(sentSince(from), []);
      await outlinerRow(outliner, /^Thorn/).click();
      const taken = await waitFor("the players' maps on Thorn", () => sentSince(from).at(-1) ?? null);
      near(taken.x, 10.5, 0.05, "Thorn's middle, across");
      near(taken.y, 12.5, 0.05, "Thorn's middle, down");
      await dm.waitForTimeout(700);
      const onThorn = await restingCamera(dm);
      from = dmSocket.sent.length;
      await row.click();
      await waitFor("the DM's map on the lurker again", async () => ((await restingCamera(dm)).x !== onThorn.x ? true : null));
      await dm.waitForTimeout(700);
      assert.deepEqual(sentSince(from), [], "the row from elsewhere");
      await dm.mouse.move(400, 400);
      await dm.mouse.wheel(0, -60);
      const zoomed = await waitFor("the zoom goes out", () => sentSince(from).at(-1) ?? null);
      near(zoomed.x, taken.x, 0.05, "the players' place after the zoom, across");
      near(zoomed.y, taken.y, 0.05, "the players' place after the zoom, down");
      assert.ok(zoomed.zoom! > taken.zoom!, "and their zoom");
      // Look here takes them to a spot, where the next zoom finds them.
      await pickTool(dm, "Ping");
      await pressOption(dm, "Ping", "Look here");
      await dm.waitForTimeout(400);
      from = dmSocket.sent.length;
      await dm.mouse.click(480, 420);
      const looks = await waitFor("Look here", () => sentSince(from).at(-1) ?? null);
      assert.ok(Math.hypot(looks.x - taken.x, looks.y - taken.y) > 3, "another spot");
      from = dmSocket.sent.length;
      await dm.mouse.wheel(0, -60);
      const there = await waitFor("the zoom after it", () => sentSince(from).at(-1) ?? null);
      near(there.x, looks.x, 0.05, "the spot after the zoom, across");
      near(there.y, looks.y, 0.05, "the spot after the zoom, down");
      assert.ok(there.zoom! > looks.zoom!, "and closer");
      await pressOption(dm, "Ping", "Look here");
      await pickTool(dm, "Select");
    } finally {
      await sidePanelChoice(dm, null);
      await followTurn(false);
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "encounter.end" });
      for (const tokenId of [mine, lurker]) await ops.send({ t: "token.delete", tokenId });
    }
  });

  test("4o. a zoom out in small steps goes on for the others where ground raised under the fog has the DM's own map at its end first", async () => {
    const hill = Array.from({ length: 25 }, (_, i) => `${9 + (i % 5)},${2 + Math.floor(i / 5)}`);
    const mine = uuidv7();
    await thornOn(scenes.pit, mine, { x: 4, y: 2 });
    await ops.send({ t: "view.follow", follow: true });
    try {
      const goes = async (height: number) => {
        await ops.send({ t: "build.height", sceneId: scenes.pit, cells: hill, height });
        await viewChoice(dm, null);
        await open(player, scenes.pit, PHONE);
        await sidePanelChoice(dm, "hidden");
        await setUp(dm, LAPTOP);
        await lookIn(dm, "Isometric");
        const opened = dmSocket.sent.length;
        await dm.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
        await waitFor("Fit the map goes out", () => (sentSince(opened).some((e) => e.k === "focus") ? true : null));
        const steps: { own: number; sent: number }[] = [];
        const read = async () => {
          await dm.waitForTimeout(400);
          steps.push({ own: (await shownCamera(dm)).scale, sent: sentSince(opened).filter((e) => e.k === "focus").at(-1)!.zoom! });
        };
        await read();
        await dm.mouse.move(LAPTOP.width / 2, LAPTOP.height / 2);
        for (let i = 0; i < 8; i++) {
          await dm.mouse.wheel(0, 52);
          await read();
        }
        return steps;
      };
      const flat = await goes(0);
      const raised = await goes(80);
      for (const [i, { sent }] of raised.entries()) near(sent / flat[i]!.sent, 1, 0.001, `step ${i}: the zoom`);
      const alone = raised.filter(({ own, sent }, i) => i > 0 && own === raised[i - 1]!.own && sent < raised[i - 1]!.sent);
      assert.ok(alone.length > 0, `the DM's own map ends before that of the others: ${JSON.stringify(raised)}`);
    } finally {
      await sidePanelChoice(dm, null);
      await viewChoice(dm, null);
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "build.height", sceneId: scenes.pit, cells: hill, height: 0 });
      await ops.send({ t: "token.delete", tokenId: mine });
    }
  });

  test("4p. the first zoom of a hand leaves the players' maps on the party and goes out alike with a hidden creature selected, which the DM's own map stands by, and with none", async () => {
    const [mine, lurker] = [uuidv7(), uuidv7()];
    await thornOn(scenes.pit, mine, { x: 4, y: 2 });
    await token(scenes.pit, lurker, "Lurker", { x: 15, y: 11 }, { visibility: "dm" });
    await ops.send({ t: "view.follow", follow: true });
    try {
      const goes = async (selected: boolean) => {
        await viewChoice(dm, null);
        await open(player, scenes.pit, PHONE);
        await sidePanelChoice(dm, "hidden");
        await setUp(dm, LAPTOP);
        const { left, top, right, bottom } = await cellRect(dm, { x: 15, y: 11 });
        if (selected) await dm.mouse.click((left + right) / 2, (top + bottom) / 2);
        await lookIn(dm, "Isometric");
        const own = (await shownCamera(dm)).scale;
        await dm.waitForTimeout(400);
        const from = dmSocket.sent.length;
        await dm.mouse.move(LAPTOP.width / 2 + 250, LAPTOP.height / 2 + 150);
        await dm.mouse.wheel(0, -60);
        const sent = await waitFor("the zoom goes out", () => sentSince(from).find((e) => e.k === "focus") ?? null);
        near(sent.x!, 4.5, 0.01, "the party's middle across");
        near(sent.y!, 2.5, 0.01, "and down");
        return { own, sent: sent.zoom! };
      };
      const [none, hidden] = [await goes(false), await goes(true)];
      assert.ok(Math.abs(hidden.own / none.own - 1) > 0.02, `the DM's own map stands by the creature: ${hidden.own} and ${none.own}`);
      near(hidden.sent / none.sent, 1, 0.001, "the zoom");
    } finally {
      await sidePanelChoice(dm, null);
      await viewChoice(dm, null);
      await ops.send({ t: "view.follow", follow: false });
      for (const tokenId of [mine, lurker]) await ops.send({ t: "token.delete", tokenId });
    }
  });

  test("4s. a drag after a turn of the view over ground raised under the fog moves the players' maps by the hand's own squares from where they stand, and later drags bring them to the DM's middle", async () => {
    const hill = Array.from({ length: 25 }, (_, i) => `${7 + (i % 5)},${4 + Math.floor(i / 5)}`);
    const mine = uuidv7();
    await thornOn(scenes.pit, mine, { x: 2, y: 2 });
    await ops.send({ t: "build.height", sceneId: scenes.pit, cells: hill, height: 20 });
    await ops.send({ t: "view.follow", follow: true });
    try {
      await viewChoice(dm, null);
      await open(player, scenes.pit, PHONE);
      await sidePanelChoice(dm, "hidden");
      await setUp(dm, LAPTOP);
      const clear = await clearOf(dm);
      const mid = { x: (clear.left + clear.right) / 2, y: (clear.top + clear.bottom) / 2 };
      /** Drags the map from here, and says where the players' maps are sent and where the DM's own stands. */
      const drag = async (start: Cell, ...path: Cell[]) => {
        const from = dmSocket.sent.length;
        await dm.mouse.move(start.x, start.y);
        await dm.mouse.down({ button: "middle" });
        for (const to of path) await dm.mouse.move(to.x, to.y, { steps: 4 });
        await dm.mouse.up({ button: "middle" });
        await waitFor("the drag goes out", () => (sentSince(from).length > 0 ? true : null));
        const camera = await shownCamera(dm);
        await dm.waitForTimeout(300);
        return { camera, sent: sentSince(from).filter((e) => e.k === "focus").at(-1)! };
      };
      const top = await cellRect(dm, { x: 9, y: 6 });
      const start = await drag({ x: (top.left + top.right) / 2, y: (top.top + top.bottom) / 2 }, mid);
      near(start.sent.x, 9.5, 0.1, "the hill in the middle, across");
      near(start.sent.y, 6.5, 0.1, "the hill in the middle, down");
      await lookIn(dm, "Isometric");
      const box = await mapCanvasBox(dm, { visible: true });
      /** The square of flat ground under the middle of the DM's map. */
      const under = (camera: { x: number; y: number; scale: number }, by = 0) => toWorld(isometric(0), screenToView(camera, { x: mid.x - box.x - by, y: mid.y - box.y }));
      const far = (a: Cell, b: Cell) => Math.hypot(a.x - b.x, a.y - b.y);
      const turned = under(await shownCamera(dm));
      assert.ok(far(turned, start.sent) > 3, `the DM's own middle is at ${turned.x}, ${turned.y}`);
      const first = await drag(mid, { x: mid.x + 12, y: mid.y });
      const own = far(under(first.camera), turned);
      near(far(first.sent, start.sent), own, 0.05, "the first drag");
      let last = first;
      let drags = 0;
      while (far(last.sent, under(last.camera)) > 0.05) {
        assert.ok(drags++ < 12, `the players' maps are still at ${last.sent.x}, ${last.sent.y}, and the DM's at ${under(last.camera).x}, ${under(last.camera).y}`);
        const next = await drag(mid, { x: mid.x + 40, y: mid.y }, mid);
        const went = 2 * far(under(last.camera), under(last.camera, 40));
        assert.ok(far(next.sent, last.sent) <= 2 * went + 0.05, `a drag over ${went} squares took them ${far(next.sent, last.sent)}`);
        last = next;
      }
      assert.ok(drags > 1, "by and by");
    } finally {
      await sidePanelChoice(dm, null);
      await viewChoice(dm, null);
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "build.height", sceneId: scenes.pit, cells: hill, height: 0 });
      await ops.send({ t: "token.delete", tokenId: mine });
    }
  });

  test("4r. Show on a trap that went off takes the DM's map alone to its floor, and to its scene from another one, until the DM moves the map", async () => {
    const [mine, lurker, trapId] = [uuidv7(), uuidv7(), uuidv7()];
    await ops.send({ t: "floor.open", sceneId: scenes.loft, open: true });
    await thornOn(scenes.keep, mine, { x: 14, y: 20 });
    await token(scenes.loft, lurker, "Lurker", { x: 48, y: 10 }, { visibility: "dm" });
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: false, hits: "trigger", save: { ability: "dex", dc: 12, onPass: "half" }, damage: [{ formula: "1d4", type: "piercing" }], actions: [], find: [], notice: false };
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: scenes.loft, name: "Hidden Pit", zone: { cells: [{ x: 50, y: 10, w: 1, h: 1 }] }, rig } });
    await ops.send({ t: "view.follow", follow: true });
    try {
      await openedOn(scenes.keep);
      const stood = await restingCamera(player);
      /** The trap goes off and the DM presses Show, which takes nobody along. */
      const shown = async () => {
        await ops.send({ t: "token.move", tokenId: lurker, x: 48, y: 10 });
        await ops.send({ t: "trap.update", trapId, patch: { state: "armed" } });
        const from = dmSocket.sent.length;
        // Not the DM's own Set it off, which toasts nothing.
        await ops.send({ t: "token.move", tokenId: lurker, x: 50, y: 10 });
        await dm.locator("[data-toast]").filter({ hasText: "Hidden Pit went off" }).getByRole("button", { name: "Show" }).click();
        await showsFloor(dm, "Loft");
        await restingCamera(dm);
        await dm.waitForTimeout(400);
        assert.deepEqual(sentSince(from), []);
        await showsFloor(player, "Ground floor");
        assert.deepEqual(await restingCamera(player), stood);
      };
      await shown();
      // The DM on the empty hall while the players are on the keep.
      await ops.send({ t: "room.setPlayerScene", sceneId: scenes.hall });
      await setUp(dm, PHONE);
      await open(player, scenes.keep, PHONE);
      assert.deepEqual(await restingCamera(player), stood);
      await shown();
      await pan(dm, -30, 40, { x: 60, y: 300 });
      await showsFloor(player, "Loft");
    } finally {
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "trap.delete", trapId });
      for (const tokenId of [mine, lurker]) await ops.send({ t: "token.delete", tokenId });
      await ops.send({ t: "floor.open", sceneId: scenes.loft, open: false });
    }
  });

  test("4u. a scene that gets its first other floor while it is on screen keeps the DM's map to itself on a press for a hidden creature up there, until the DM moves the map", async () => {
    const [tower, attic, mine, lurker] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    await ops.send({ t: "scene.create", scene: { id: tower, name: "The tower", bounds: WASTE, fogEnabled: false } });
    await thornOn(tower, mine, { x: 14, y: 20 });
    await ops.send({ t: "view.follow", follow: true });
    await showView(true);
    const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    try {
      await open(player, tower, PHONE);
      await setUp(dm, LAPTOP);
      const tv = await tvContext.newPage();
      await pairFollowing(tv);
      // As another of the DM's pages adds it.
      await ops.send({ t: "scene.create", scene: { id: attic, name: "The tower", bounds: WASTE }, floor: { beside: tower, side: "above", besideName: "Ground floor", name: "Attic" } });
      await ops.send({ t: "floor.open", sceneId: attic, open: true });
      await token(attic, lurker, "Lurker", { x: 44, y: 30 }, { visibility: "dm" });
      await showsFloor(player, "Ground floor");
      await pan(dm, -60, 20, { x: 400, y: 300 });
      await dm.waitForTimeout(400);
      const [stood, onTv, { scale }] = [await restingCamera(player), await restingCamera(tv), await restingCamera(dm)];
      const [sent, got] = [dmSocket.sent.length, playerSocket.received.length];
      const focuses = () => playerSocket.received.slice(got).filter((text) => text.includes('"k":"focus"'));
      await openSideTab(dm, "Outliner");
      await outlinerRow(dm.getByRole("tabpanel", { name: "Outliner" }), /^Lurker/).click();
      await showsFloor(dm, "Attic");
      near((await restingCamera(dm)).scale, scale, 0.01, "the DM's map keeps its zoom upstairs");
      await dm.waitForTimeout(700);
      assert.deepEqual(sentSince(sent), []);
      assert.deepEqual(focuses(), []);
      await showsFloor(player, "Ground floor");
      assert.deepEqual([await restingCamera(player), await restingCamera(tv)], [stood, onTv]);
      await pan(dm, -40, 30, { x: 400, y: 300 });
      await showsFloor(player, "Attic");
      assert.ok(focuses().length > 0, "the DM's own move takes the player there");
    } finally {
      await sidePanelChoice(dm, null);
      await ops.send({ t: "view.follow", follow: false });
      await showView(false);
      await closeDisplay(tvContext);
      await ops.send({ t: "room.setPlayerScene", sceneId: scenes.hall });
      await ops.send({ t: "scene.delete", sceneId: tower });
    }
  });

  test("4t. two fingers that travel together take the players' maps along as one pointer does, with the Fog tool in hand, which paints with one, and a pinch with a finger resting before that moves nobody", async () => {
    const mine = uuidv7();
    await thornOn(scenes.night, mine, { x: 10, y: 12 });
    await ops.send({ t: "view.follow", follow: true });
    try {
      await openedOn(scenes.night);
      await pickTool(dm, "Fog");
      const [opened, stood] = [await restingCamera(dm), await restingCamera(player)];
      const touches = new Touches(dmCdp);
      /** What goes out to the players' maps as the DM's hand does this, and the DM's camera after it. */
      const after = async (hand: () => Promise<void>) => {
        const from = dmSocket.sent.length;
        await hand();
        const cam = await restingCamera(dm);
        await dm.waitForTimeout(600);
        return { cam, sent: sentSince(from).filter((e) => e.k === "focus").at(-1) };
      };
      /** Two fingers go from one spot to another each, in many small steps. */
      const fingers = async (a: [Cell, Cell], b: [Cell, Cell]) => {
        const on = ([p, q]: [Cell, Cell], f: number, id: number) => ({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, id });
        await touches.start([on(a, 0, 1)]);
        await touches.start([on(a, 0, 1), on(b, 0, 2)]);
        for (let i = 1; i <= 20; i++) await touches.move([on(a, i / 20, 1), on(b, i / 20, 2)]);
        await touches.end();
      };
      const rests = { x: 90, y: 300 };
      const pinched = await after(() => fingers([rests, rests], [{ x: 190, y: 380 }, { x: 120, y: 490 }]));
      assert.ok(pinched.cam.scale > opened.scale * 1.2, `the pinch zooms: ${pinched.cam.scale} after ${opened.scale}`);
      assert.equal(pinched.sent, undefined);
      assert.deepEqual(await restingCamera(player), stood);
      const went = await after(() => fingers([{ x: 250, y: 320 }, { x: 150, y: 330 }], [{ x: 330, y: 400 }, { x: 230, y: 410 }]));
      near(went.cam.scale, pinched.cam.scale, 0.01, "no zoom");
      near(went.cam.x - pinched.cam.x, -100, 2, "the DM's map goes with the fingers");
      assert.ok(went.sent, "the drag goes out");
      await waitFor("the players' map with it", async () => (await restingCamera(player)).x !== stood.x || null);
      const { sent } = await after(() => pan(dm, 40, 0, { x: 200, y: 300 }));
      near(went.sent.x! - sent!.x!, 40 / went.cam.scale, 0.1, "the DM's own middle, as the next drag has it, across");
      near(went.sent.y!, sent!.y!, 0.1, "and down");
    } finally {
      await ops.send({ t: "view.follow", follow: false });
      await ops.send({ t: "token.delete", tokenId: mine });
      // The tool a page has in hand is gone with the page.
      await setUp(dm, PHONE);
    }
  });

  test("5. a phone turned just after opening keeps its token on the map at a readable zoom", async () => {
    const hold = (width: number, height: number, type: "portraitPrimary" | "landscapePrimary") =>
      playerCdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height, screenOrientation: { type, angle: type === "portraitPrimary" ? 0 : 90 } });
    await open(player, scenes.waste, PHONE);
    try {
      await hold(390, 844, "portraitPrimary");
      await hold(844, 390, "landscapePrimary");
      await player.waitForTimeout(400);
      near((await restingCamera(player)).scale, 33, 0.01, "px a square on its side");
      assert.ok(within(await cellRect(player, wasteThorn), await clearOf(player)), "Thorn still shows");
    } finally {
      await playerCdp.send("Emulation.clearDeviceMetricsOverride");
    }
  });

  test("6. a player in the dark opens at 66 px a square on the one square they see, not at 114", async () => {
    await open(player, scenes.dark, PHONE);
    near((await readCamera(player))!.scale, 66, 0.01, "px a square");
    await assertCentered(player, { x: 12, y: 8 }, "Thorn");
    await shots.take(player, "boardnames-fog-390");
  });

  test("7. the viewer's own pan and zoom are never taken back: not by a tool, a panel, a turn of the bars or a token", async () => {
    await open(player, scenes.waste, PHONE);
    await pan(player, -60, 90, { x: 60, y: 200 });
    const panned = await restingCamera(player);
    await ops.send({ t: "token.update", tokenId: wasteThorn.id, patch: { x: 22, y: 21 } });
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: wasteThorn.id, value: 10 }] });
    try {
      await waitFor("the fight on Pat's page", () => playerSocket.state?.encounter ?? null);
      await player.waitForTimeout(1_300);
      assert.deepEqual(await readCamera(player), panned, "a token's move and the turn band moved the map");
    } finally {
      await ops.send({ t: "encounter.end" });
      await ops.send({ t: "token.update", tokenId: wasteThorn.id, patch: { x: wasteThorn.x, y: wasteThorn.y } });
    }
  });

  test("8. a table display never paints the view a DM's page opens on, over a connect, a reload and a scene change", async () => {
    // Read as each layer is wiped for its next draw, which is the camera that draw paints at.
    const record = () => {
      const g = globalThis as unknown as { painted: number[]; Konva?: { stages: { scaleX(): number }[] }; CanvasRenderingContext2D: { prototype: { clearRect(...a: number[]): void } } };
      g.painted = [];
      const wipe = g.CanvasRenderingContext2D.prototype.clearRect;
      g.CanvasRenderingContext2D.prototype.clearRect = function (...a) {
        const scale = g.Konva?.stages[0]?.scaleX();
        // A stage with no camera yet stands at 1 and draws nothing.
        if (scale !== undefined && scale !== 1 && g.painted.at(-1) !== scale) g.painted.push(scale);
        wipe.apply(this, a);
      };
    };
    const painted = (page: Page) => page.evaluate(() => (globalThis as unknown as { painted: number[] }).painted);
    const TV = { width: 1280, height: 720 };
    await show(scenes.waste);
    const desk = await dmContext.newPage();
    const tvContext = await browser.newContext({ viewport: TV });
    const tv = await tvContext.newPage();
    try {
      await desk.setViewportSize(TV);
      await desk.addInitScript(record);
      await desk.goto(`${server.origin}/r/${run.roomId}`);
      await desk.getByRole("status", { name: "Connected" }).first().waitFor();
      await restingCamera(desk);
      const seen = await painted(desk);
      assert.ok(seen.some((s) => Math.abs(s - 33) < 0.01), `this check sees no first view on the DM's own page: ${JSON.stringify(seen)}`);

      await tv.addInitScript(record);
      await pairDisplay(tv);
      const only = async (what: string) => {
        const { scale } = await restingCamera(tv);
        await tv.waitForTimeout(1_200);
        const all = await painted(tv);
        assert.ok(all.length > 0, `${what}: nothing was painted`);
        assert.ok(all.every((s) => s < 30), `${what}: painted at ${JSON.stringify(all)}, resting at ${scale}`);
      };
      await only("a connect");
      await shots.take(tv, "boardnames-tv");
      await tv.reload();
      await tv.locator(".konvajs-content").first().waitFor();
      await only("a reload");
      await show(scenes.crowd);
      await tv.waitForTimeout(500);
      await tv.evaluate(() => ((globalThis as unknown as { painted: number[] }).painted = []));
      await show(scenes.waste);
      await waitFor("the waste on the TV", async () => ((await restingCamera(tv)).scale < 20 ? true : null));
      await only("a scene change");
    } finally {
      await desk.close();
      await closeDisplay(tvContext);
    }
  });

  test("9. a goblin picked in a crowd shows its plate beside the crowd's bodies and names, on a phone and a laptop", async () => {
    for (const view of [PHONE, LAPTOP]) {
      await open(dm, scenes.crowd, view);
      for (const c of crowd) {
        const r = await cellRect(dm, c);
        await dm.mouse.click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        await dm.mouse.move(5, 300);
        const words = await wordsOn(dm);
        const plate = words.find((w) => w.plate);
        assert.ok(plate && plate.text.startsWith(c.name), `${c.name}'s plate at ${view.width} px: ${JSON.stringify(words)}`);
        assert.ok(within(plate.box, await clearOf(dm)), `${c.name}'s plate leaves the map at ${view.width} px`);
        for (const w of words) if (!w.plate) assert.ok(!meets(w.box, plate.box), `${c.name}'s plate over "${w.text}" at ${view.width} px`);
        // The middle goblin has a body on every side but one, so all of them have a clear one.
        const free = c.name !== "Goblin Boss" && c.name !== "Goblin Warrior";
        if (free) for (const o of crowd) if (o !== c) assert.ok(!meets(await cellRect(dm, o), plate.box, 1.5), `${c.name}'s plate over ${o.name} at ${view.width} px`);
        if (c.name === "Goblin Archer") await shots.take(dm, `boardnames-crowd-${view.width}`);
      }
      await dm.keyboard.press("Escape");
    }
  });

  test("10. the picked token's plate stays between the bars as the map is panned, and goes with its token past each edge", async () => {
    await open(dm, scenes.crowd, PHONE);
    const r = await cellRect(dm, lone);
    await dm.mouse.click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    await dm.mouse.move(5, 300);
    const step = async (dx: number, dy: number) => {
      await pan(dm, dx, dy, { x: 60, y: 260 });
      const clear = await clearOf(dm);
      const plate = (await wordsOn(dm)).find((w) => w.plate);
      const body = await cellRect(dm, lone);
      assert.equal(plate !== undefined, meets(body, clear, 0), `a plate only by a body that shows: ${JSON.stringify({ body, clear, plate })}`);
      if (plate) assert.ok(within(plate.box, clear, 1), `the plate leaves the map: ${JSON.stringify({ plate, clear })}`);
      return plate !== undefined;
    };
    for (const [dx, dy] of [[0, 45], [45, 0], [-45, 0], [0, -45]] as const) {
      let gone = false;
      for (let n = 0; n < 20 && !gone; n++) gone = !(await step(dx, dy));
      assert.ok(gone, `never left the map going ${dx}, ${dy}`);
      await dm.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
      await dm.waitForTimeout(200);
      // Close enough again to have a name beside it.
      for (let i = 0; i < 6; i++) await dm.keyboard.press("+");
      await dm.waitForTimeout(200);
    }
    await dm.keyboard.press("Escape");
  });

  test("11. a hidden creature's plate is solid while its body stays dim", async () => {
    await open(dm, scenes.waste, LAPTOP);
    await ops.send({ t: "token.update", tokenId: ghost.id, patch: { x: 24, y: 21 } });
    await dm.waitForTimeout(300);
    const r = await cellRect(dm, { x: 24, y: 21 });
    await dm.mouse.click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    await dm.mouse.move(5, 300);
    const plate = (await wordsOn(dm)).find((w) => w.plate);
    assert.ok(plate && plate.text.startsWith(ghost.name));
    assert.equal(plate.opacity, 1);
    await shots.take(dm, "boardnames-hidden-plate");
    await dm.keyboard.press("Escape");
    await dm.mouse.move(5, 300);
    const label = (await wordsOn(dm)).find((w) => w.text.startsWith("Unseen"));
    assert.ok(label && !label.plate, "a label once it is let go");
    assert.equal(label.opacity, 0.5, "its label is dim with it");
    await ops.send({ t: "token.update", tokenId: ghost.id, patch: { x: ghost.x, y: ghost.y } });
  });

  test("12. at 200%, a token in the map's bottom row keeps its name out from under the toolbar", async () => {
    await open(dm, scenes.crowd, { width: 1440, height: 900, scale: 2 });
    await dm.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
    await restingCamera(dm);
    const clear = await clearOf(dm);
    for (const w of await wordsOn(dm)) assert.ok(within(w.box, clear, 1), `"${w.text}" leaves the map: ${JSON.stringify({ box: w.box, clear })}`);
    const name = (await wordsOn(dm)).find((w) => w.text.startsWith(foot.name));
    assert.ok(name, "the Gate Warden has a name");
    // Down until the toolbar covers the foot of its row.
    const body = await cellRect(dm, foot);
    await pan(dm, 0, clear.bottom - body.bottom + 8, { x: 200, y: 300 });
    const moved = (await wordsOn(dm)).find((w) => w.text.startsWith(foot.name));
    assert.ok(moved, "it still has its name");
    assert.ok(moved.box.bottom <= (await cellRect(dm, foot)).top + 1, "over the token, since the toolbar is under it");
    await shots.take(dm, "boardnames-toolbar-200");
  });

  test("mt-1. in Isometric no name lies under a bar once the map rests, the picked token's plate and a phone at 130% too", async () => {
    try {
      for (const view of [LAPTOP, { width: 320, height: 568, scale: 1.3 }]) {
        await viewChoice(dm, null);
        await open(dm, scenes.crowd, view);
        await viewChoice(dm, "isometric");
        await shownCamera(dm);
        const size = `${view.width} x ${view.height} at ${view.scale * 100}%`;
        /** Every word that shows, and whether the bars leave it whole. A body under a bar keeps its name there, where nobody looks for it. */
        const check = async (what: string) => {
          const clear = await clearOf(dm);
          const shown = (await wordsOn(dm)).filter((w) => meets(w.box, clear, 0));
          for (const w of shown) assert.ok(within(w.box, clear, 1), `${size}, ${what}: "${w.text}" lies under a bar: ${JSON.stringify({ box: w.box, clear })}`);
          return shown.length;
        };
        const drag = async (dy: number) => {
          const clear = await clearOf(dm);
          const at = { x: clear.left + 8, y: (clear.top + clear.bottom) / 2 - dy / 2 };
          await dm.mouse.move(at.x, at.y);
          await dm.mouse.down({ button: "middle" });
          await dm.mouse.move(at.x, at.y + dy, { steps: 8 });
          await dm.mouse.up({ button: "middle" });
          await shownCamera(dm);
        };
        // Close enough that the map goes past the bars either way.
        if (view === LAPTOP) for (let i = 0; i < 3; i++) await dm.keyboard.press("+");
        // The Lone Scout picked, so that its plate is among the words.
        const [cam, map] = [await shownCamera(dm), await mapCanvasBox(dm, { visible: true })];
        const feet = toView(isometric(0), { x: lone.x + 0.5, y: lone.y + 0.5 });
        await dm.mouse.click(map.x + cam.x + feet.x * cam.scale, map.y + cam.y + feet.y * cam.scale);
        await dm.mouse.move(5, 300);
        await waitFor("the picked plate", async () => ((await wordsOn(dm)).some((w) => w.plate) ? true : null));
        let named = await check("as it opens");
        // The plate hangs under its token and the Wolf's name stands over it, so the one meets the toolbar and the other the top bar.
        for (const [way, edge, whose] of [[1, "toolbar", lone.name], [-1, "top bar", "Wolf"]] as const) {
          const clear = await clearOf(dm);
          const word = async () => (await wordsOn(dm)).find((w) => w.text.startsWith(whose))?.box;
          const was = await word();
          assert.ok(was, `${size}: ${whose}'s words`);
          // Its own edge to the bar's, and then half of a name's height at a time.
          const dy = way > 0 ? clear.bottom - was.bottom : clear.top - was.top;
          await drag(dy);
          for (let n = 1; n <= 5; n++) {
            await drag(way * 9);
            named += await check(`${n * 9} px past the ${edge}`);
            if (n !== 2) continue;
            const now = await word();
            assert.ok(!now || Math.abs(now.top - was.top - dy - way * 18) > 15, `${size}: ${whose}'s words leave the side the ${edge} covers`);
            await shots.take(dm, `mt-1-iso-names-${view.width}-${way > 0 ? "foot" : "head"}`);
          }
          await drag(-dy - way * 45);
        }
        assert.ok(named > 20, `${size}: names were there to judge, ${named}`);
        await dm.keyboard.press("Escape");
      }
    } finally {
      await viewChoice(dm, null);
    }
  });

  test("mt-2. a fitted map keeps its place on a floor of another size as a tool's options and a panel open", async () => {
    const [hall, cellar, yard] = [uuidv7(), uuidv7(), uuidv7()];
    await ops.send({ t: "scene.create", scene: { id: hall, name: "The mill", bounds: { w: 30, h: 20 }, fogEnabled: false } });
    await ops.send({ t: "scene.create", scene: { id: cellar, name: "The mill", bounds: { w: 30, h: 20 } }, floor: { beside: hall, side: "above", besideName: "Mill floor", name: "Hayloft" } });
    await ops.send({ t: "scene.create", scene: { id: yard, name: "The mill", bounds: { w: 30, h: 20 } }, floor: { beside: cellar, side: "above", besideName: "Hayloft", name: "Treetops" } });
    await ops.send({ t: "scene.update", sceneId: cellar, patch: { bounds: { w: 12, h: 10 } } });
    await ops.send({ t: "scene.update", sceneId: yard, patch: { bounds: { w: 50, h: 44 } } });
    for (const view of [LAPTOP, { ...PHONE, scale: 1.3 }]) {
      await open(dm, hall, view);
      await showsFloor(dm, "Mill floor");
      await dm.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
      for (const floor of ["Hayloft", "Treetops"]) {
        const fitted = await restingCamera(dm);
        await dm.keyboard.press("]");
        await showsFloor(dm, floor);
        assert.deepEqual(await restingCamera(dm), fitted, `${floor}: the switch keeps the camera`);
        await pickTool(dm, "Draw");
        const drawn = await restingCamera(dm);
        near(drawn.scale, fitted.scale, 0.15 * fitted.scale, `${view.width} px, ${floor}: a tool's options, the zoom`);
        await pickTool(dm, "Select");
        await restingCamera(dm);
      }
      await shots.take(dm, `mt-2-floor-fit-${view.width}`);
    }
  });

  test("13. nothing went wrong in either browser", () => assertNoConsoleErrors());
});
