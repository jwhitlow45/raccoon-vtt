import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { after, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import { mapCanvasBox, pickTool, readCamera, restingCamera, waitFor } from "./harness.ts";
import { actor, assertNoConsoleErrors, browser, chrome, closeAll, createRoom, dm, dmContext, dmSocket, openBrowsers, ops, player, playerCdp, playerSocket, run, server, setUp, shots, sidePanelChoice, type Rect } from "./bardockRoom.ts";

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

const scenes = { hall: uuidv7(), waste: uuidv7(), dark: uuidv7(), crowd: uuidv7() };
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
    const stage = (globalThis as unknown as { Konva: { stages: (Node & { find(f: (n: Node) => boolean): Node[] })[] } }).Konva.stages[0]!;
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
    const page = await dmContext.newPage();
    try {
      await page.goto(server.origin);
      // The page's clock runs 20 times slower, so its first second lasts through the steps on any machine.
      await page.addInitScript(() => {
        const { performance } = globalThis as unknown as { performance: { now(): number } };
        const now = performance.now.bind(performance);
        performance.now = () => now() / 20;
      });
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
      const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
      assert.equal(res.status(), 201, await res.text());
      const { code } = (await res.json()) as { code: string };
      await tv.goto(`${server.origin}/display`);
      await tv.getByLabel("Code from the DM's screen").fill(code);
      await tv.getByRole("button", { name: "Connect" }).click();
      await tv.locator(".konvajs-content").first().waitFor();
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
      await tvContext.close();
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

  test("13. nothing went wrong in either browser", () => assertNoConsoleErrors());
});
