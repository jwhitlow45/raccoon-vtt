import { previewAs } from "./helpers/groups.ts";
import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { after, before, describe, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { mapCanvasBox, openSideTab, pagePoint, pickTool, showCells, Touches, waitFor, wholeInReach } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import {
  assertNoConsoleErrors,
  closeAll,
  closePopover,
  closeShownSheet,
  createRoom,
  DESK,
  dm,
  dmCdp,
  dmSocket,
  dragCellsTouch,
  key,
  openBrowsers,
  ops,
  options,
  type PageDoc,
  pick,
  type Size,
  player,
  playerCdp,
  playerSocket,
  pressSlot,
  reloadAt,
  run,
  selectTool,
  shots,
  SIZES,
  STATES,
  tapCellAt,
  tools,
  view,
} from "./optionsRoom.ts";

/**
 * Tool options in one row (docs/design/design-v1-tool-options.md section 14): the
 * rules that keep things still under the finger, the popovers, the
 * toolbar's Setup, pair and tuck, the measured box and the names. Case 2,
 * the reach sweep over every tool state at every size, runs in the files
 * options-*.e2e.ts, one sweep each, on this file's room and browsers
 * (optionsRoom.ts).
 *
 * It and the sweep files run on E2E_PORT plus fifteen, one file after
 * another as the others.
 *
 * Not always here, and why:
 * - The side panel's More comes with docs/design/design-v1-panel-tabs.md. Case 4
 *   presses it only where that build has made it. Until then the base's
 *   one-open-popover rule across consumers is tested in
 *   client/components/popover.test.ts.
 * - Safari's own focus on a tapped button, and the on-screen keyboard over
 *   a popover's field, are checked by hand on an iPhone (14).
 */

/** A box the board draws, in page px: a pill (a Konva Label) or one line of a token's label. */
type BoardBox = { text: string; left: number; top: number; right: number; bottom: number; height: number };

/** The board's pills and the lines of token labels (Konva Texts outside a Label), each with its box on the page. */
function boardBoxes(page: Page): Promise<{ pills: BoardBox[]; lines: BoardBox[] }> {
  return page.evaluate(() => {
    type Node = {
      getClassName(): string;
      getParent(): Node | null;
      isVisible(): boolean;
      getClientRect(): { x: number; y: number; width: number; height: number };
      text?(): string;
      getText?(): { text(): string } | undefined;
    };
    const g = globalThis as unknown as { Konva: { stages: { find(selector: string): Node[]; container(): { getBoundingClientRect(): { left: number; top: number } } }[] } };
    const stage = g.Konva.stages[0]!;
    const at = stage.container().getBoundingClientRect();
    const box = (n: Node, text: string) => {
      const r = n.getClientRect();
      return { text, left: at.left + r.x, top: at.top + r.y, right: at.left + r.x + r.width, bottom: at.top + r.y + r.height, height: r.height };
    };
    return {
      pills: stage
        .find("Label")
        .filter((l) => l.isVisible())
        .map((l) => box(l, l.getText?.()?.text() ?? "")),
      lines: stage
        .find("Text")
        .filter((t) => t.isVisible() && t.getParent()?.getClassName() !== "Label")
        .map((t) => box(t, t.text?.() ?? "")),
    };
  });
}

function overlap(a: BoardBox, b: BoardBox): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** The pills drawn now that were not in `before`: what a gesture added, such as a ruler's total beside the kept rulers' own. */
async function newPills(page: Page, before: readonly BoardBox[]): Promise<BoardBox[]> {
  const key = (b: BoardBox) => `${b.text}@${Math.round(b.left)},${Math.round(b.top)}`;
  const had = new Set(before.map(key));
  return (await boardBoxes(page)).pills.filter((p) => !had.has(key(p)));
}

describe("raccoon-vtt tool options in one row", { timeout: 3_600_000 }, () => {
  before(openBrowsers);
  after(closeAll);

  test("1. a DM's room with Pat's Thorn, goblins, ten of Pat's kept rulers, a map image, a stamp and a journal page", createRoom);

  test("3. nothing moves under the finger", async () => {
    await reloadAt(dm, 1);
    await view(dm, dmCdp, SIZES[1]!);
    // A tool's first frame already stands in its arrangement: read before any paint after the key.
    const firstFrame = await dm.evaluate(async () => {
      const g = globalThis as unknown as { document: PageDoc; requestAnimationFrame(cb: () => void): number; KeyboardEvent: new (type: string, init: object) => unknown };
      const seen: (string | null)[] = [];
      const read = () => seen.push(g.document.querySelector('[role="toolbar"][data-rvtt-arrangement]')?.getAttribute("data-rvtt-arrangement") ?? null);
      g.document.dispatchEvent(new g.KeyboardEvent("keydown", { key: "d", code: "KeyD", bubbles: true }));
      await new Promise<void>((resolve) => g.requestAnimationFrame(() => (read(), resolve())));
      return seen;
    });
    assert.deepEqual(firstFrame, ["stacked"], "Draw's first frame is already stacked");

    // Picking Eraser in the drawing tool popover leaves Undo where it was.
    const undo = options(dm).locator('[data-options-row] [data-rvtt-slot="undo"]');
    const before = await undo.boundingBox();
    await pick(dm, "Draw", "Drawing tool", "Eraser");
    assert.deepEqual(await undo.boundingBox(), before, "Undo stays put");
    await pick(dm, "Draw", "Drawing tool", "Pen");

    // Keeping a ruler leaves Keep and Clear where they were.
    await selectTool(dm, "r");
    const keep = options(dm).locator('[data-rvtt-slot="keep"]');
    const clear = options(dm).locator('[data-rvtt-slot="clear"]');
    await dragCellsTouch(dm, { x: 18, y: 2 }, { x: 22, y: 2 });
    const keepAt = await keep.boundingBox();
    const clearAt = await clear.boundingBox();
    await keep.locator("button").tap();
    await dm.waitForTimeout(300);
    assert.deepEqual([await keep.boundingBox(), await clear.boundingBox()], [keepAt, clearAt], "Keep and Clear stay put");

    // The first tap on a stamp's Delete leaves its box.
    await view(dm, dmCdp, DESK);
    await selectTool(dm, "b");
    await pick(dm, "Map builder", "Builder mode", "Stamp");
    await tapCellAt(dm, { x: 14, y: 3 });
    const del = options(dm).locator('[data-options-row] [data-rvtt-slot="delete"] button');
    await del.waitFor();
    const delAt = await del.boundingBox();
    await del.tap();
    assert.deepEqual(await del.boundingBox(), delAt, "the armed Delete keeps its box");
    await pressSlot(dm, "stampDone");

    // The first tap on Clear build in ⋯ leaves its box.
    await options(dm).locator("[data-rvtt-more] button").first().tap();
    const clearBuild = dm.getByRole("dialog", { name: "More Map builder options" }).getByRole("button", { name: "Clear build" });
    const clearBuildAt = await clearBuild.boundingBox();
    await clearBuild.tap();
    const armed = dm.getByRole("dialog", { name: "More Map builder options" }).getByRole("button", { name: "Clear build?", exact: true });
    assert.deepEqual(await armed.boundingBox(), clearBuildAt, "the armed Clear build keeps its box");
    await closePopover(dm);
    await pick(dm, "Map builder", "Builder mode", "Brush");

    // A popover's controls stay put while Area's reminders grow it.
    await selectTool(dm, "a");
    await tapCellAt(dm, { x: 20, y: 12 });
    await options(dm).locator("[data-rvtt-more] button").first().tap();
    const more = dm.getByRole("dialog", { name: "More Area options" });
    const enters = more.getByRole("switch", { name: "Enters", exact: true });
    const boxBefore = await more.boundingBox();
    const entersAt = await enters.boundingBox();
    await enters.tap();
    await dm.waitForTimeout(200);
    assert.deepEqual(await more.boundingBox(), boxBefore, "the popover's box stays as it was");
    assert.deepEqual(await enters.boundingBox(), entersAt, "the reminder stays under the finger");
    await closePopover(dm);
    await key(dm, "v");
  });

  test("4. popovers open and close as the base says", async () => {
    await view(dm, dmCdp, SIZES[1]!);
    await selectTool(dm, "d");
    const stroke = options(dm).getByRole("button", { name: /^Stroke:/ });
    // A tap opens, a second closes.
    await stroke.tap();
    await dm.getByRole("dialog", { name: "Stroke" }).waitFor();
    await stroke.tap();
    await dm.getByRole("dialog", { name: "Stroke" }).waitFor({ state: "detached" });
    // A tap puts focus on the chip, and Enter puts it inside, on the chosen option.
    await stroke.tap();
    assert.equal(await stroke.evaluate((b) => b === b.ownerDocument.activeElement), true, "a tap focuses the chip");
    await dm.keyboard.press("Escape");
    await dm.getByRole("dialog", { name: "Stroke" }).waitFor({ state: "detached" });
    assert.equal(await stroke.evaluate((b) => b === b.ownerDocument.activeElement), true, "Escape returns focus to the chip");
    await dm.keyboard.press("Enter");
    await dm.getByRole("dialog", { name: "Stroke" }).waitFor();
    assert.equal(await dm.evaluate(() => (globalThis as unknown as { document: PageDoc }).document.activeElement?.getAttribute("value")), "4", "Enter moves focus to the chosen width, Mid");
    await dm.keyboard.press("Escape");

    // Two fingers pan with the popover open, arriving 50 ms apart, and it stays open, also when one lifts first.
    await stroke.tap();
    const map = await mapCanvasBox(dm);
    assert.ok(map);
    const cx = map.x + map.width / 2;
    const cy = map.y + map.height / 3;
    const touches = new Touches(dmCdp);
    await touches.start([{ x: cx, y: cy, id: 1 }]);
    await touches.start([{ x: cx, y: cy, id: 1 }, { x: cx + 60, y: cy, id: 2 }], 50);
    await touches.move([{ x: cx + 20, y: cy + 10, id: 1 }, { x: cx + 80, y: cy + 10, id: 2 }]);
    await touches.end([{ x: cx + 80, y: cy + 10, id: 2 }]);
    await touches.end();
    await dm.waitForTimeout(200);
    assert.ok(await dm.getByRole("dialog", { name: "Stroke" }).isVisible(), "a pinch leaves the popover open");

    // One finger on the map closes it as the finger lifts, and draws nothing.
    const drawings = Object.keys(dmSocket.state?.drawings ?? {}).length;
    await touches.start([{ x: cx, y: cy, id: 3 }]);
    for (let i = 1; i <= 4; i++) await touches.move([{ x: cx + i * 10, y: cy + i * 10, id: 3 }]);
    assert.ok(await dm.getByRole("dialog", { name: "Stroke" }).isVisible(), "still open while the finger is down");
    await touches.end();
    await dm.getByRole("dialog", { name: "Stroke" }).waitFor({ state: "detached" });
    await dm.waitForTimeout(300);
    assert.equal(Object.keys(dmSocket.state?.drawings ?? {}).length, drawings, "the press drew nothing");

    // The wheel leaves it open, and a tool key closes it.
    await stroke.tap();
    await dm.mouse.move(cx, cy);
    await dm.mouse.wheel(0, 120);
    await dm.waitForTimeout(150);
    assert.ok(await dm.getByRole("dialog", { name: "Stroke" }).isVisible(), "the wheel leaves it open");
    await dm.keyboard.press("r");
    await dm.getByRole("dialog", { name: "Stroke" }).waitFor({ state: "detached" });

    // The arrows in the drawing tool popover change the tool without closing it.
    await selectTool(dm, "d");
    const chip = options(dm).getByRole("button", { name: /^Drawing tool:/ });
    await chip.focus();
    await dm.keyboard.press("Enter");
    const tiles = dm.getByRole("dialog", { name: "Drawing tool" });
    await tiles.waitFor();
    await dm.keyboard.press("ArrowRight");
    await dm.waitForTimeout(100);
    assert.ok(await tiles.isVisible(), "an arrow keeps it open");
    assert.equal(await chip.getAttribute("aria-label"), "Drawing tool: Line", "and changes the tool");
    await dm.keyboard.press("Enter");
    await tiles.waitFor({ state: "detached" });
    await pick(dm, "Draw", "Drawing tool", "Pen");

    // With Ping and the Tools menu, a tap on the map sends no ping: here Setup at 390, which stands where Tools does.
    await selectTool(dm, "p");
    const pings = playerSocket.received.length;
    await tools(dm).getByRole("button", { name: "Setup tools" }).tap();
    await dm.getByRole("menu", { name: "Setup tools" }).waitFor();
    await dm.touchscreen.tap(cx, cy);
    await dm.getByRole("menu", { name: "Setup tools" }).waitFor({ state: "detached" });
    await dm.waitForTimeout(400);
    assert.ok(!playerSocket.received.slice(pings).some((m) => JSON.stringify(m).includes('"k":"ping"')), "the press that closed the menu sent no ping");

    // Back closes it before the room.
    await selectTool(dm, "d");
    await stroke.tap();
    await dm.goBack();
    await dm.getByRole("dialog", { name: "Stroke" }).waitFor({ state: "detached" });
    assert.ok(dm.url().includes(`/r/`), "Back stayed in the room");

    // A phone sheet opening closes it.
    await stroke.tap();
    await tools(dm).getByRole("button", { name: "Panels" }).tap();
    await dm.getByRole("dialog", { name: "Stroke" }).waitFor({ state: "detached" });
    await closeShownSheet(dm);

    // Turning the phone places it again where its button stays, and closes it where the button is gone (Setup in the pair, at 130%).
    const setupMenu = dm.getByRole("menu", { name: "Setup tools" });
    await tools(dm).getByRole("button", { name: "Setup tools" }).tap();
    await setupMenu.waitFor();
    await view(dm, dmCdp, SIZES[2]!);
    await waitFor("the Setup menu above its button once turned", async () => {
      const [menu, button] = [await setupMenu.boundingBox(), await tools(dm).getByRole("button", { name: "Setup tools" }).boundingBox()];
      return menu && button && menu.y >= 0 && menu.y + menu.height <= button.y + 1 && menu.x < button.x + button.width && menu.x + menu.width > button.x ? true : null;
    });
    await dm.keyboard.press("Escape");
    await setupMenu.waitFor({ state: "detached" });
    await view(dm, dmCdp, SIZES[1]!);
    await reloadAt(dm, 1.3);
    await tools(dm).getByRole("button", { name: "Setup tools" }).tap();
    await setupMenu.waitFor();
    await view(dm, dmCdp, SIZES[2]!);
    await setupMenu.waitFor({ state: "detached" });
    await view(dm, dmCdp, SIZES[1]!);
    await reloadAt(dm, 1);

    // Across consumers, one popover in the room (7.1): the side panel's More, where the panel tabs build has made it, closes a tool popover and the other way round, and a tap on the map with More open sends no ping.
    await view(dm, dmCdp, DESK);
    // More is the tab with a menu, named "More panels" or by the panel it holds that is open.
    const moreTab = dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]');
    if ((await moreTab.count()) > 0) {
      await selectTool(dm, "d");
      await options(dm).getByRole("button", { name: /^Stroke:/ }).click();
      await dm.getByRole("dialog", { name: "Stroke" }).waitFor();
      await moreTab.click();
      const menu = dm.getByRole("menu", { name: "More panels" });
      await menu.waitFor();
      await dm.getByRole("dialog", { name: "Stroke" }).waitFor({ state: "detached" });
      await options(dm).getByRole("button", { name: /^Stroke:/ }).click();
      await menu.waitFor({ state: "detached" });
      await closePopover(dm);
      await selectTool(dm, "p");
      await moreTab.click();
      await menu.waitFor();
      const before = playerSocket.received.length;
      const desk = await mapCanvasBox(dm);
      assert.ok(desk);
      await dm.mouse.click(desk.x + desk.width / 2, desk.y + desk.height / 3);
      await menu.waitFor({ state: "detached" });
      await dm.waitForTimeout(400);
      assert.ok(!playerSocket.received.slice(before).some((m) => JSON.stringify(m).includes('"k":"ping"')), "the click that closed More sent no ping");
      await key(dm, "v");
    } else console.error("the side panel has no More in this build: its popover cases wait for the panel tabs build");

    // At 480 x 320 at 130% in a fight, the shape popover still shows its title and a row.
    await reloadAt(dm, 1.3);
    await view(dm, dmCdp, SIZES[4]!);
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblins[0]!, value: 12 }] });
    await selectTool(dm, "a");
    await options(dm).getByRole("button", { name: /^Shape:/ }).tap();
    const shape = dm.getByRole("dialog", { name: "Shape" });
    await shape.waitFor();
    const title = await shape.getByText("Shape", { exact: true }).first().boundingBox();
    const tile = await shape.getByRole("radio").first().boundingBox();
    const box = await shape.boundingBox();
    assert.ok(title && tile && box && title.y >= box.y && tile.y + tile.height <= box.y + box.height + 1, "the title and a row show");
    await shots.take(dm, "options-480x320-130-fight-shape");
    await closePopover(dm);
    await ops.send({ t: "encounter.end" });
    await reloadAt(dm, 1);
  });

  test("4b. dismissed spell results stay closed until the words change, the field is pressed or Down asks", async () => {
    await reloadAt(dm, 1);
    await view(dm, dmCdp, SIZES[1]!);
    await selectTool(dm, "a");
    const field = options(dm).locator('[data-options-row] input[aria-label="Spell"]');
    const results = dm.getByRole("dialog", { name: "Spells" });
    const stayClosed = async (how: string) => {
      await results.waitFor({ state: "detached" });
      await dm.waitForTimeout(400);
      assert.equal(await results.count(), 0, `${how}: the results opened again by themselves`);
    };
    await field.tap();
    await field.fill("fire");
    await results.waitFor();
    // Escape in the field.
    await dm.keyboard.press("Escape");
    await stayClosed("Escape in the field");
    assert.equal(await field.evaluate((e) => e === e.ownerDocument.activeElement), true, "the field keeps focus");
    // New words ask for them again.
    await dm.keyboard.type("b");
    await results.waitFor();
    // Escape from a result puts focus back on the field and leaves them closed.
    await results.getByRole("button").first().focus();
    await dm.keyboard.press("Escape");
    await stayClosed("Escape from a result");
    assert.equal(await field.evaluate((e) => e === e.ownerDocument.activeElement), true, "focus is back on the field");
    // Down asks for them, and Back dismisses them too.
    await dm.keyboard.press("ArrowDown");
    await results.waitFor();
    await dm.goBack();
    await stayClosed("Back");
    // Shift+Tab from the first result puts focus back on the field and leaves them closed.
    await dm.keyboard.press("ArrowDown");
    await results.waitFor();
    await results.getByRole("button").first().focus();
    await dm.keyboard.press("Shift+Tab");
    await stayClosed("Shift+Tab from a result");
    assert.equal(await field.evaluate((e) => e === e.ownerDocument.activeElement), true, "Shift+Tab put focus on the field");
    // Tab out past the last result, then back to the field: still closed.
    await dm.keyboard.press("ArrowDown");
    await results.waitFor();
    await results.getByRole("button").last().focus();
    await dm.keyboard.press("Tab");
    await stayClosed("Tab out");
    await field.focus();
    await stayClosed("focus back after Tab out");
    // A press outside, on the top bar's room name, then focus back by key: still closed.
    await dm.keyboard.press("ArrowDown");
    await results.waitFor();
    await dm.locator("header h1").first().tap();
    await stayClosed("a press outside");
    await field.focus();
    await stayClosed("focus back after a press outside");
    // A press on the field asks for them.
    await field.tap();
    await results.waitFor();
    await field.fill("");
    await results.waitFor({ state: "detached" });
    await key(dm, "v");
  });

  test("4c. a scene change closes an open popover: a chip's and ⋯", async () => {
    const other = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: other, name: "Elsewhere", bounds: { w: 10, h: 10 }, background: "#2b2b31", fogEnabled: false, autoWalls: "off" } });
    await reloadAt(player, 1);
    await view(player, playerCdp, SIZES[1]!);
    await selectTool(player, "d");
    const moveTo = async (sceneId: string) => {
      await ops.send({ t: "room.setPlayerScene", sceneId });
      await waitFor("the player on the scene", () => (playerSocket.state?.meta.playerSceneId === sceneId ? true : null));
    };
    await options(player).getByRole("button", { name: /^Color:/ }).tap();
    const color = player.getByRole("dialog", { name: "Color" });
    await color.waitFor();
    await moveTo(other);
    await color.waitFor({ state: "detached" });
    await selectTool(player, "d");
    await options(player).locator("[data-rvtt-more] button").first().tap();
    const more = player.getByRole("dialog", { name: "More Draw options" });
    await more.waitFor();
    await moveTo(run.sceneId);
    await more.waitFor({ state: "detached" });
    await key(player, "v");
    await ops.send({ t: "scene.delete", sceneId: other });
  });

  test("5. the toolbar: Setup, the pair and keys", async () => {
    await view(dm, dmCdp, SIZES[1]!);
    await key(dm, "v");
    // Seven buttons and Panels, and no sideways scroll.
    const strip = tools(dm).locator("button");
    assert.equal(await strip.count(), 8);
    assert.ok(
      await dm.evaluate(() => {
        const s = (globalThis as unknown as { document: PageDoc }).document.querySelector('nav[aria-label="Tools"] div[style*="overflow"]')!;
        return s.scrollWidth <= s.clientWidth;
      }),
      "the tools do not scroll",
    );
    const setup = tools(dm).getByRole("button", { name: "Setup tools" });
    // A tap opens the menu with focus on Setup.
    await setup.tap();
    const menu = dm.getByRole("menu", { name: "Setup tools" });
    await menu.waitFor();
    assert.equal(await setup.evaluate((b) => b === b.ownerDocument.activeElement), true);
    await dm.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    // Enter opens it with focus on the checked tile, else the first.
    await setup.focus();
    await dm.keyboard.press("Enter");
    await menu.waitFor();
    const focused = () => dm.evaluate(() => (globalThis as unknown as { document: PageDoc }).document.activeElement?.textContent ?? "");
    assert.equal(await focused(), "Add token");
    await dm.keyboard.press("ArrowDown");
    assert.equal(await focused(), "Pin");
    await dm.keyboard.press("ArrowRight");
    assert.equal(await focused(), "Trap");
    await dm.keyboard.press("ArrowUp");
    assert.equal(await focused(), "Pin");
    await dm.keyboard.press("ArrowLeft");
    assert.equal(await focused(), "Add token");
    // New map image ends the menu, under the tools.
    await dm.keyboard.press("End");
    assert.equal(await focused(), "New map image");
    await dm.keyboard.press("Home");
    assert.equal(await focused(), "Add token");
    await dm.keyboard.press("m");
    assert.equal(await focused(), "Map builder");
    // Shift+Tab closes it with focus on Setup, and Tab with focus on Panels.
    await dm.keyboard.press("Shift+Tab");
    await menu.waitFor({ state: "detached" });
    assert.equal(await setup.evaluate((b) => b === b.ownerDocument.activeElement), true);
    await dm.keyboard.press("Enter");
    await menu.waitFor();
    await dm.keyboard.press("Tab");
    await menu.waitFor({ state: "detached" });
    assert.equal(await tools(dm).getByRole("button", { name: "Panels" }).evaluate((b) => b === b.ownerDocument.activeElement), true);
    // Picking Map builder shows Builder on Setup.
    await setup.tap();
    await menu.getByRole("menuitemradio", { name: "Map builder" }).tap();
    await menu.waitFor({ state: "detached" });
    const named = tools(dm).getByRole("button", { name: "Setup tools: Map builder" });
    await named.waitFor();
    assert.match((await named.textContent()) ?? "", /Builder/);
    // T, M, X, B and G pick directly, outside the menu, and Setup then names the tool each one picked.
    for (const [letter, name] of [["t", "Add token"], ["m", "Pin"], ["x", "Trap"], ["g", "Line up grid"], ["b", "Map builder"]] as const) {
      await key(dm, letter);
      await tools(dm).getByRole("button", { name: `Setup tools: ${name}` }).waitFor({ timeout: 5_000 });
    }
    await key(dm, "v");

    // Setup over the token's bar (7.5): spanning at 390 x 844, docked at 820 x 1180. Escape closes Setup first and leaves the bar, and a press on the docked window's Conditions closes Setup and opens Conditions. The spanning bar's Conditions stands under the menu, and the window's may too where it docks at the foot, so the window first moves up by its grip and its Reset puts it back after. One that docks at the top stays there and has no Reset.
    for (const size of [SIZES[1]!, { width: 820, height: 1180, insets: {} }]) {
      await view(dm, dmCdp, size);
      await selectTool(dm, "v");
      const goblin = dmSocket.state!.tokens[run.goblins[1]!]!;
      await tapCellAt(dm, { x: goblin.x, y: goblin.y });
      const bar = dm.getByRole("dialog", { name: "Goblin 2 actions" });
      await bar.waitFor();
      await setup.tap();
      await menu.waitFor();
      await dm.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
      assert.ok(await bar.isVisible(), `${size.width} x ${size.height}: Escape closed the bar with Setup`);
      if (size.width === 820) {
        await bar.getByRole("button", { name: "Move window", exact: true }).focus();
        await dm.keyboard.press("Shift+ArrowUp");
        await dm.keyboard.press("Shift+ArrowUp");
        await setup.tap();
        await menu.waitFor();
        await bar.getByRole("button", { name: "Conditions", exact: true }).click();
        await menu.waitFor({ state: "detached" });
        await bar.getByRole("button", { name: "Conditions", exact: true, expanded: true }).waitFor();
        const reset = bar.getByRole("button", { name: "Reset window position and size", exact: true });
        if ((await reset.count()) > 0) await reset.click();
      }
      await dm.keyboard.press("Escape");
      await bar.waitFor({ state: "detached" });
      await key(dm, "v");
    }

    // 844 x 390 at 100%: every tool stays on the toolbar, Setup's behind its button, and the Ruler's options stack above it.
    await view(dm, dmCdp, SIZES[2]!);
    await key(dm, "r");
    assert.equal(await options(dm).getAttribute("data-rvtt-arrangement"), "stacked");
    assert.equal(await tools(dm).locator("button[data-active]").count(), 8, "seven tools and Panels");
    assert.equal(await tools(dm).getByRole("button", { name: "Setup tools" }).isVisible(), true, "Setup tools stays on the toolbar");
    await key(dm, "v");

    // 844 x 390 at 130%: the pair. Ruler, the last tool used, is the second button. A tap on it while active opens Tools, Fog takes its place, and R puts Ruler back.
    await reloadAt(dm, 1.3);
    await key(dm, "r");
    await key(dm, "v");
    // A tool's tooltip names its key as this device has it, so the pair reads Select (V) and Ruler (R).
    assert.deepEqual(await tools(dm).locator("button[data-active]").evaluateAll((bs) => bs.map((b) => b.getAttribute("title"))), ["Select (V)", "Ruler (R)", "Panels"]);
    const ruler = tools(dm).getByRole("button", { name: "Ruler" });
    // Its caret shows before its tool is active, and once active its description says it is in use, in place of a pressed state.
    const described = (b: Locator) => b.evaluate((el) => {
      const doc = (globalThis as unknown as { document: { getElementById(id: string): { textContent: string | null } | null } }).document;
      return (el.getAttribute("aria-describedby") ?? "").split(" ").map((id: string) => doc.getElementById(id)?.textContent ?? "").join(" ");
    });
    // The mark stands in the button's corner, the button's own last child.
    assert.equal(await ruler.locator(":scope > span[aria-hidden] > svg").count(), 1, "the caret shows while Select is active");
    assert.equal(await described(ruler), "Tap it, then again for all tools.");
    await ruler.tap();
    assert.match(await described(ruler), /^In use\. Tap again for all tools\./);
    await ruler.tap();
    const all = dm.getByRole("menu", { name: "Tools" });
    await all.waitFor();
    await all.getByRole("menuitemradio", { name: "Fog" }).tap();
    await tools(dm).getByRole("button", { name: "Fog" }).waitFor();
    await key(dm, "r");
    await tools(dm).getByRole("button", { name: "Ruler" }).waitFor();
    await key(dm, "v");
    await reloadAt(dm, 1);

    // The player at 844 x 390: five tools and the options in one row, and at 130% the pair.
    await reloadAt(player, 1);
    await view(player, playerCdp, SIZES[2]!);
    await key(player, "r");
    assert.equal(await options(player).getAttribute("data-rvtt-arrangement"), "merged");
    assert.equal(await tools(player).locator("button[data-active]").count(), 6, "five tools and Panels");
    await reloadAt(player, 1.3);
    await view(player, playerCdp, SIZES[2]!);
    await key(player, "r");
    assert.equal(await options(player).getAttribute("data-rvtt-arrangement"), "pair");
    await reloadAt(player, 1);
  });

  test("6. tuck", async () => {
    await view(dm, dmCdp, SIZES[1]!);
    // A DM with Map builder active picks its tile again: the options hide, the tool stays and still paints, and the tile shows them again.
    await selectTool(dm, "b");
    await pick(dm, "Map builder", "Builder mode", "Brush");
    const setup = () => tools(dm).getByRole("button", { name: /^Setup tools/ });
    await setup().tap();
    await dm.getByRole("menuitemradio", { name: "Map builder" }).tap();
    await options(dm).locator("[data-rvtt-tucked]").first().waitFor({ state: "attached" }).catch(() => undefined);
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), "", "tucked");
    assert.match((await setup().getAttribute("aria-label")) ?? "", /Map builder/, "the tool stays");
    assert.ok(await setup().getAttribute("aria-describedby"), "Setup carries the tucked line");
    const built = () => JSON.stringify(dmSocket.state?.buildChunks ?? {});
    const unpainted = built();
    await dragCellsTouch(dm, { x: 12, y: 8 }, { x: 14, y: 8 });
    await waitFor("a stroke painted while tucked", () => (built() !== unpainted ? true : null));
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), "", "still tucked after painting");
    await setup().tap();
    await dm.getByRole("menuitemradio", { name: "Map builder" }).tap();
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), null, "shown again");
    // Enter on that tile does the same.
    await setup().focus();
    await dm.keyboard.press("Enter");
    await dm.keyboard.press("Enter");
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), "", "tucked by Enter");
    await setup().focus();
    await dm.keyboard.press("Enter");
    await dm.keyboard.press("Enter");
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), null);
    await key(dm, "v");

    // In the pair, at 130%, the same holds through Tools for the Ruler, and the tuck holds after turning the phone upright.
    await view(dm, dmCdp, SIZES[2]!);
    await reloadAt(dm, 1.3);
    await key(dm, "r");
    await tools(dm).getByRole("button", { name: "Ruler" }).tap();
    await dm.getByRole("menu", { name: "Tools" }).getByRole("menuitemradio", { name: "Ruler" }).tap();
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), "");
    await view(dm, dmCdp, SIZES[1]!);
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), "", "the tuck holds upright");
    await tools(dm).getByRole("button", { name: "Ruler" }).tap();
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), null, "the Ruler's own button shows them again");
    await reloadAt(dm, 1);

    // A second tap on Draw tucks: still pressed, described, marked, the map gains 53 px stacked, and the pen still draws.
    await key(dm, "d");
    await pick(dm, "Draw", "Drawing tool", "Pen");
    const draw = tools(dm).getByRole("button", { name: "Draw" });
    const headerBottom = async () => (await dm.locator("header").boundingBox())!;
    const mapFoot = async () => (await options(dm).boundingBox())!.y;
    const footBefore = await mapFoot();
    await draw.tap();
    assert.equal(await draw.getAttribute("aria-pressed"), "true");
    const described = await draw.getAttribute("aria-describedby");
    assert.ok(described);
    assert.equal(await dm.locator(`[id="${described}"]`).textContent(), "Its options are hidden. Press again to show them.");
    const footAfter = await mapFoot();
    assert.ok(Math.abs(footAfter - footBefore - 53) <= 2, `the map gains 53 px (${footAfter - footBefore})`);
    void headerBottom;
    const drawings = () => Object.keys(dmSocket.state?.drawings ?? {}).length;
    const drawn = drawings();
    await dragCellsTouch(dm, { x: 18, y: 6 }, { x: 22, y: 8 });
    await waitFor("a stroke drawn while tucked", () => (drawings() > drawn ? true : null));
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), "", "still tucked after drawing");
    // D brings them back and moves to the next drawing tool (docs/design/design-v1-tool-cycle.md), Shift+D goes back to Pen, and picking Ruler shows the Ruler's options.
    await key(dm, "d");
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), null);
    await options(dm).getByRole("button", { name: "Drawing tool: Line" }).waitFor();
    await key(dm, "Shift+D");
    await options(dm).getByRole("button", { name: "Drawing tool: Pen" }).waitFor();
    await draw.tap();
    await key(dm, "r");
    assert.equal(await options(dm).getAttribute("data-rvtt-tucked"), null, "a new tool shows its options");

    // Merged, the map's height does not change.
    await reloadAt(player, 1);
    await view(player, playerCdp, SIZES[2]!);
    await key(player, "d");
    const toolbarTop = async () => (await tools(player).boundingBox())!.y;
    const before = await toolbarTop();
    await tools(player).getByRole("button", { name: "Draw" }).tap();
    assert.equal(await toolbarTop(), before);
    await tools(player).getByRole("button", { name: "Draw" }).tap();

    // With an area waiting for Place, a tuck leaves "Area options hidden. Tap to show.", whose tap brings Place back.
    await key(dm, "a");
    await tapCellAt(dm, { x: 20, y: 12 });
    await tools(dm).getByRole("button", { name: "Area" }).tap();
    const pill = dm.getByRole("button", { name: "Area options hidden. Tap to show." });
    assert.ok(await wholeInReach(pill), "the pill is in reach");
    // The whole pill takes the tap, so a thumb just under its words still lands (LP7-CHROME-3).
    const pillBox = (await dm.locator('[data-options-line="shown"]').boundingBox())!;
    await pressSettled(); // The pill came up beside the tile just tapped.
    await dm.touchscreen.tap(pillBox.x + pillBox.width / 2, pillBox.y + pillBox.height - 3);
    await options(dm).getByRole("button", { name: "Place", exact: true }).waitFor();
    await key(dm, "v");
  });

  test("7. the box: Fit, the summary row, the roll card and a lasting notice", async () => {
    await view(dm, dmCdp, SIZES[1]!);
    await key(dm, "d");
    await dm.getByRole("button", { name: "Fit the map to the screen" }).tap();
    await dm.waitForTimeout(400);
    // The fitted scene stands clear of the row and the line.
    const line = await options(dm).locator("[data-options-line]").boundingBox();
    assert.ok(line);
    const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;
    const foot = await pagePoint(dm, bounds, { x: 0, y: bounds.h });
    assert.ok(foot.y <= line.y + 1, `the scene's foot (${Math.round(foot.y)}) stands above the line (${Math.round(line.y)})`);

    // A very short sheet opening closes an open popover.
    await view(dm, dmCdp, SIZES[4]!);
    await reloadAt(dm, 1.3);
    await key(dm, "d");
    await options(dm).getByRole("button", { name: /^Drawing tool:/ }).tap();
    await dm.getByRole("dialog", { name: "Drawing tool" }).waitFor();
    await tools(dm).getByRole("button", { name: "Panels" }).tap();
    await dm.getByRole("dialog", { name: "Drawing tool" }).waitFor({ state: "detached" });
    await closeShownSheet(dm);
    await reloadAt(dm, 1);
    await key(dm, "v");
  });

  test("8. names and roles", async () => {
    await view(dm, dmCdp, SIZES[1]!);
    await key(dm, "d");
    await options(dm).getByRole("button", { name: "Drawing tool: Pen" }).waitFor();
    await options(dm).getByRole("button", { name: "Drawing tool: Pen" }).tap();
    const dialog = dm.getByRole("dialog", { name: "Drawing tool" });
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute("aria-modal"), null, "a popover is not modal");
    await dialog.getByRole("radiogroup", { name: "Drawing tool" }).waitFor();
    // The line stays one polite live region while a popover covers it.
    const line = options(dm).locator("[data-options-line]");
    assert.equal(await line.getAttribute("aria-live"), "polite");
    assert.equal(await line.getAttribute("data-options-line"), "hidden");
    await closePopover(dm);

    // A focused control is not moved into ⋯ by a resize.
    await view(dm, dmCdp, DESK);
    const redo = options(dm).locator('[data-options-row] [data-rvtt-slot="redo"] button');
    // Redo takes the focus only while there is something to bring back.
    const before = Object.keys(dmSocket.state?.drawings ?? {}).length;
    const from = await pagePoint(dm, dmSocket.state!.scenes[run.sceneId]!.bounds, { x: 4, y: 4 });
    await dm.mouse.move(from.x, from.y);
    await dm.mouse.down();
    await dm.mouse.move(from.x + 60, from.y + 20, { steps: 6 });
    await dm.mouse.up();
    await waitFor("a stroke to take back", () => (Object.keys(dmSocket.state?.drawings ?? {}).length > before ? true : null));
    await options(dm).locator('[data-options-row] [data-rvtt-slot="undo"] button').click();
    await waitFor("the stroke taken back", () => (Object.keys(dmSocket.state?.drawings ?? {}).length === before ? true : null));
    await waitFor("Redo on", async () => ((await redo.isEnabled()) ? true : null));
    await redo.focus();
    await view(dm, dmCdp, SIZES[0]!);
    assert.equal(await options(dm).locator('[data-options-row] [data-rvtt-slot="redo"]').count(), 1, "Redo held focus, so it stays in the row");

    // After Discard by keyboard, focus is on the next control in the row where Discard stands there (6.4). At 622 px it waits in ⋯ (13.2), and as a button that ends the task it closes ⋯, so focus goes back to ⋯ (7.2). It never falls to the page.
    await view(dm, dmCdp, DESK);
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: true } });
    await selectTool(dm, "f");
    await options(dm).getByRole("button", { name: "Turn fog on" }).waitFor({ state: "detached" });
    await dragCellsTouch(dm, { x: 1, y: 1 }, { x: 3, y: 3 });
    await waitFor("the fog draft", () => (dmSocket.state?.fogDrafts[run.sceneId]?.ops.length ?? 0) > 0 || null);
    await options(dm).locator('[data-rvtt-slot="discard"], [data-rvtt-more]').first().waitFor();
    const inline = options(dm).locator('[data-options-row] [data-rvtt-slot="discard"] button');
    const inMore = (await inline.count()) === 0;
    if (inMore) {
      await options(dm).locator("[data-rvtt-more] button").first().focus();
      await dm.keyboard.press("Enter");
      await dm.getByRole("dialog", { name: "More Fog options" }).waitFor();
      await dm.locator('[role="dialog"] [data-rvtt-slot="discard"] button').first().focus();
    } else await inline.focus();
    await dm.keyboard.press("Enter");
    await dm.locator('[data-rvtt-slot="discard"]').first().waitFor({ state: "detached" });
    const focused = await dm.evaluate(() => {
      const active = (globalThis as unknown as { document: PageDoc }).document.activeElement;
      return {
        slot: active?.closest("[data-rvtt-slot]")?.getAttribute("data-rvtt-slot") ?? null,
        more: active?.closest("[data-rvtt-more]") !== null && active?.closest("[data-rvtt-more]") !== undefined,
        body: active?.tagName === "BODY",
        what: `${active?.tagName} ${active?.getAttribute("aria-label") ?? ""} ${active?.textContent?.slice(0, 40) ?? ""}`,
      };
    });
    assert.ok(!focused.body && (focused.more || (focused.slot !== null && focused.slot !== "discard")), `focus went to the next control${inMore ? " in ⋯" : " in the row"} (${focused.what})`);
    await closePopover(dm);
    await key(dm, "v");
  });

  test("8b. focus in a popover stays there when its control goes, and the row keeps focus in its own room", async () => {
    /** The focused element: its name, and whether it stands inside `within`. */
    const focusIn = (page: Page, within: string) =>
      page.evaluate((sel) => {
        const active = (globalThis as unknown as { document: PageDoc }).document.activeElement;
        return { name: active?.getAttribute("aria-label") ?? active?.textContent ?? "", inside: active?.closest(sel) !== null && active?.closest(sel) !== undefined, body: active?.tagName === "BODY" };
      }, within);

    // A key open puts focus on the first kept ruler's Remove: removing it hands focus to the next one, inside, and so does one reached by Tab.
    await reloadAt(player, 1);
    await view(player, playerCdp, SIZES[1]!);
    await selectTool(player, "r");
    // Beside Measure the chip stands in its short words ("Kept (3)").
    const chip = options(player).getByRole("button", { name: /^Kept( rulers)? \(/ });
    await chip.focus();
    await player.keyboard.press("Enter");
    const kept = player.getByRole("dialog", { name: "Kept rulers" });
    await kept.waitFor();
    const removes = kept.getByRole("button", { name: /^Remove the kept ruler/ });
    const count = await removes.count();
    assert.ok(count >= 3, `${count} kept rulers to remove`);
    assert.match((await focusIn(player, "[data-rvtt-popover]")).name, /^Remove the kept ruler/, "the key open put focus on the first ruler");
    await player.keyboard.press("Enter");
    await waitFor("one ruler fewer", async () => ((await removes.count()) === count - 1 ? true : null));
    let at = await focusIn(player, "[data-rvtt-popover]");
    assert.ok(at.inside && /^Remove the kept ruler/.test(at.name), `focus went to the next ruler in the popover, not behind it (${at.name})`);
    await player.keyboard.press("Tab");
    await player.keyboard.press("Enter");
    await waitFor("two rulers fewer", async () => ((await removes.count()) === count - 2 ? true : null));
    at = await focusIn(player, "[data-rvtt-popover]");
    assert.ok(at.inside && !at.body, `focus stayed in the popover after a ruler reached by Tab went (${at.name})`);
    await closePopover(player);
    await key(player, "v");

    // In "Viewing as Pat", over the DM's room with Draw active, ending a text drawing moves focus to the preview's own next control.
    await view(dm, dmCdp, DESK);
    await selectTool(dm, "d");
    await openSideTab(dm, "DM");
    await previewAs(dm);
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.waitFor();
    await pickTool(dm, "Draw", preview);
    const previewOptions = preview.getByRole("toolbar", { name: "Draw options" });
    await previewOptions.getByRole("button", { name: /^Drawing tool:/ }).click();
    await dm.getByRole("dialog", { name: "Drawing tool" }).getByRole("radio", { name: "Text", exact: true }).click();
    const map = await preview.locator(".konvajs-content").first().boundingBox();
    assert.ok(map);
    await dm.mouse.click(map.x + map.width / 2, map.y + map.height / 2);
    const text = previewOptions.getByRole("textbox", { name: "Text" });
    await text.waitFor();
    await previewOptions.getByRole("button", { name: "Cancel", exact: true }).focus();
    await dm.keyboard.press("Enter");
    await text.waitFor({ state: "detached" });
    at = await focusIn(dm, 'dialog[aria-label="Viewing as Pat"]');
    assert.ok(at.inside && !at.body, `focus went to the preview's next control, not the room behind it (${at.name})`);
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
    await key(dm, "v");
  });

  test("8c. focus that leaves a chip through its popover leaves no pin, so a narrower row fits as if it never held focus", async () => {
    await reloadAt(dm, 1.3);
    const inlineIds = () => options(dm).locator("[data-options-row] > [data-rvtt-slot]").evaluateAll((els) => els.map((e) => e.getAttribute("data-rvtt-slot")));
    // The DM's Ruler at 320 x 568 at 130% (230 px) with no focus in the row: Shared and Keep inline, the rest behind ⋯.
    await view(dm, dmCdp, SIZES[0]!);
    await selectTool(dm, "r");
    await dm.waitForTimeout(300);
    const unpinned = await inlineIds();
    // Wider, the kept rulers' chip stands inline: open it by key, then leave straight to a control outside the options.
    await view(dm, dmCdp, DESK);
    const chip = options(dm).getByRole("button", { name: /^Kept rulers/ });
    await chip.focus();
    await dm.keyboard.press("Enter");
    const kept = dm.getByRole("dialog", { name: "Kept rulers" });
    await kept.waitFor();
    await dm.getByRole("button", { name: "Fit the map to the screen" }).focus();
    await kept.waitFor({ state: "detached" });
    await view(dm, dmCdp, SIZES[0]!);
    await dm.waitForTimeout(300);
    assert.deepEqual(await inlineIds(), unpinned, "the chip it left is not pinned, so nothing of higher priority waits for it");
    await key(dm, "v");
    await reloadAt(dm, 1);
  });

  test("lp8-ruler-a. a DM's Ruler with kept rulers on a 375 px phone keeps every control in the row, Shared and Clear as their icons alone", async () => {
    await view(dm, dmCdp, { width: 375, height: 812, insets: {} });
    await selectTool(dm, "r");
    await dm.waitForTimeout(300);
    const row = options(dm).locator("[data-options-row]");
    const inlineIds = () => row.locator("> [data-rvtt-slot]").evaluateAll((els) => els.map((e) => e.getAttribute("data-rvtt-slot")));
    assert.deepEqual(await inlineIds(), ["shared", "measure", "keep", "clear", "kept"], "the kept rulers' chip waits behind ⋯");
    assert.equal(await options(dm).locator("[data-rvtt-more]").count(), 0, "⋯ shows");
    for (const [slot, name] of [["shared", "Shared"], ["clear", "Clear"]] as const) {
      const button = row.locator(`[data-rvtt-slot="${slot}"] button`).first();
      assert.equal(await button.getAttribute("aria-label"), name);
      assert.equal(((await button.textContent()) ?? "").trim(), "", `${name} shows its words`);
      const box = await button.boundingBox();
      assert.ok(box && Math.abs(box.width - 44) < 1, `${name} is ${box?.width ?? 0} px wide`);
    }
    await shots.take(dm, "lp8-ruler-375");
    // At 360 px Measure's short words, "Line" or "Walk", keep all five in the row (MV-360).
    await view(dm, dmCdp, { width: 360, height: 780, insets: {} });
    await dm.waitForTimeout(300);
    assert.deepEqual(await inlineIds(), ["shared", "measure", "keep", "clear", "kept"]);
    assert.equal(await options(dm).locator("[data-rvtt-more]").count(), 0, "⋯ shows");
    const measure = row.locator('[data-rvtt-slot="measure"] button').first();
    // The chip stacks every value's words to keep its width, the others hidden from sight.
    const shows = (await measure.innerText()).trim();
    assert.match(shows, /^(Line|Walk)$/);
    // Its name holds the words it shows and the choice's own (FU20B-OP-1).
    assert.equal(await measure.getAttribute("aria-label"), shows === "Line" ? "Measure: Line (Straight)" : "Measure: Walking");
    await shots.take(dm, "lp8-ruler-360-measure");
    await key(dm, "v");
  });

  test("lp2-2a. at 390 x 844 the ruler's total and a drag's label grow 1.3 times at 130%, and slide under the top bar", async () => {
    const heights: Record<string, number> = {};
    // A straight ruler, whatever this browser last measured with, so its total reads "N ft".
    await player.evaluate(() => localStorage.setItem("rvtt.ruler.measure", "straight"));
    for (const ui of [1, 1.3]) {
      await reloadAt(player, ui);
      await view(player, playerCdp, { width: 390, height: 844, insets: {} });
      const bar = (await player.locator("header").first().boundingBox())!;
      const barFoot = bar.y + bar.height;
      // From the whole scene, past what Fit the map shows a player, closer in over Thorn, so the map runs on under the top bar.
      const bounds = playerSocket.state!.scenes[run.sceneId]!.bounds;
      await showCells(player, bounds, [{ x: 0, y: 0 }, { x: bounds.w - 1, y: bounds.h - 1 }]);
      await key(player, "v");
      const thorn = await pagePoint(player, { w: 0, h: 0 }, { x: 8.5, y: 8.5 });
      await player.mouse.move(thorn.x, thorn.y);
      for (let i = 0; i < 3; i++) {
        await player.mouse.wheel(0, -200);
        await player.waitForTimeout(100);
      }
      const pct = Math.round(ui * 100);

      await selectTool(player, "r");
      // The hint names no diagonal rule, which follows a reading only (D29).
      const line = options(player).locator("[data-options-line]");
      assert.equal((await line.innerText()).trim(), "Drag to measure. Tap to add a waypoint. Double-tap to keep a ruler on the map.");
      // It wraps to show every word, so it takes no tap.
      const hint = await line.locator("[data-options-words]").evaluate((el) => {
        const e = el as unknown as { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number };
        return { cut: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1, height: e.clientHeight };
      });
      assert.ok(!hint.cut && hint.height > 26, `the hint stands whole on its lines: ${JSON.stringify(hint)}`);
      assert.equal(await line.getByRole("button").count(), 0, "a whole line is no button");
      // A ruler measured up under the top bar: its total, 18 px down and right of its end, would stand under the bar.
      const start = await pagePoint(player, { w: 0, h: 0 }, { x: 11.5, y: 8.5 });
      const beforeRuler = (await boardBoxes(player)).pills;
      await player.mouse.move(start.x, start.y);
      await player.mouse.down();
      await player.mouse.move(start.x, bar.y + bar.height / 2, { steps: 10 });
      await player.mouse.up();
      const reading = ((await options(player).locator("[data-options-line]").innerText()).split(" · ")[0] ?? "").trim();
      assert.match(reading, /^\d+ ft$/, `the line reads the ruler (${reading})`);
      const total = await waitFor("the ruler's total", async () => (await newPills(player, beforeRuler)).find((p) => p.text === reading));
      assert.ok(total.top >= barFoot - 0.5, `the total's top ${total.top} stands under the top bar's foot ${barFoot} at ${pct}%`);
      heights[`total${pct}`] = total.height;
      await shots.take(player, `lp2-2a-ruler-390-${pct}`);
      await key(player, "v");

      // Thorn dragged up under the top bar: the drag's label, 4 px down and right of the token, would stand under it too.
      const from = await pagePoint(player, { w: 0, h: 0 }, { x: 8.5, y: 8.5 });
      const beforeDrag = (await boardBoxes(player)).pills;
      await player.mouse.move(from.x, from.y);
      await player.mouse.down();
      await player.mouse.move(from.x, bar.y + 4, { steps: 12 });
      const label = await waitFor("the drag's label", async () => (await newPills(player, beforeDrag)).find((p) => /^\d+ ft/.test(p.text)));
      assert.ok(label.top >= barFoot - 0.5, `the drag's label's top ${label.top} stands under the top bar's foot ${barFoot} at ${pct}%`);
      heights[`drag${pct}`] = label.height;
      await shots.take(player, `lp2-2a-drag-390-${pct}`);
      await player.mouse.up();
      await ops.send({ t: "token.move", tokenId: run.thorn.id, x: 8, y: 8, elevation: 0 });
      await waitFor("Thorn back at (8, 8)", () => {
        const t = playerSocket.state?.tokens[run.thorn.id];
        return t?.x === 8 && t.y === 8 ? true : null;
      });
    }
    for (const what of ["total", "drag"]) {
      const ratio = heights[`${what}130`]! / heights[`${what}100`]!;
      assert.ok(ratio > 1.25 && ratio < 1.35, `the ${what === "total" ? "ruler's total" : "drag's label"} at 130% is ${ratio.toFixed(3)} times its 100% height`);
    }
    await reloadAt(player, 1);
  });

  test("fd-13b. on a phone an area's live reading keeps to one line, and where that cuts it a tap anywhere 44 px tall around it opens it and another folds it", async () => {
    await reloadAt(dm, 1);
    await view(dm, dmCdp, { width: 390, height: 844, insets: {} });
    const [first, middle] = run.goblins.map((id) => dmSocket.state!.tokens[id]!);
    const name = "Goblin with a name longer than a phone is wide";
    await ops.send({ t: "token.update", tokenId: first!.id, patch: { name } });
    try {
      await selectTool(dm, "a");
      await pick(dm, "Area", "Shape", "Sphere");
      await tapCellAt(dm, { x: middle!.x, y: middle!.y + 2 });
      const line = options(dm).locator("[data-options-line]");
      await line.filter({ hasText: name }).waitFor();
      const button = line.getByRole("button");
      await button.waitFor();
      const at = (await line.boundingBox())!;
      const reach = (await line.locator("[data-touch-reach]").boundingBox())!;
      assert.ok(at.height < 44, `the line stands ${at.height} px tall, on one line`);
      assert.ok(reach.height >= 44 - 0.5, `the line takes taps ${reach.height} px tall`);
      await dm.touchscreen.tap(at.x + at.width / 2, at.y - 3);
      assert.equal(await button.getAttribute("aria-expanded"), "true", "a tap just over the cut line opens it");
      await button.tap();
      assert.equal(await button.getAttribute("aria-expanded"), "false");
    } finally {
      await ops.send({ t: "token.update", tokenId: first!.id, patch: { name: first!.name } });
      await key(dm, "v");
    }
  });

  test("lp2-2d. a kept ruler's remove is a line across the popover, with its bin on the edge the heading starts on", async () => {
    await reloadAt(player, 1);
    await view(player, playerCdp, DESK);
    await selectTool(player, "r");
    await options(player).getByRole("button", { name: /^Kept rulers/ }).click();
    const kept = player.getByRole("dialog", { name: "Kept rulers" });
    await kept.waitFor();
    const removes = kept.getByRole("button", { name: /^Remove the kept ruler: / });
    const group = (await kept.getByRole("group", { name: "Kept rulers" }).boundingBox())!;
    const frame = (await kept.boundingBox())!;
    assert.ok((await removes.count()) > 0);
    for (const row of [...(await removes.all()), kept.getByRole("button", { name: "Remove all" })]) {
      const box = (await row.boundingBox())!;
      const icon = (await row.locator("svg").first().boundingBox())!;
      assert.ok(box.x >= frame.x && box.x + box.width <= frame.x + frame.width && box.width >= group.width, `the line spans the popover: ${box.width} of ${group.width}`);
      assert.ok(Math.abs(icon.x - group.x) < 1, `the bin stands ${icon.x - group.x} px off the edge`);
    }
    await shots.take(player, "lp2-2d-kept-rulers");
    await closePopover(player);
    await key(player, "v");
  });

  test("lp2-2e. at 130% a phone's row keeps the player's Measure, Keep, Clear and ten kept rulers, and Undo, Cancel and Add while a text is typed", async () => {
    const slotsOf = (row: Locator) => row.locator("> [data-rvtt-slot]").evaluateAll((els) => els.map((e) => e.getAttribute("data-rvtt-slot")!));
    try {
      await reloadAt(player, 1.3);
      const row = options(player).locator("[data-options-row]");
      await selectTool(player, "r");
      await view(player, playerCdp, { width: 390, height: 844, insets: { top: 47, bottom: 34 } });
      assert.deepEqual(await slotsOf(row), ["measure", "keep", "clear", "kept"]);

      const typing = STATES.find((s) => s.name === "Draw, text entry")!;
      await view(player, playerCdp, DESK);
      // Fit the map shows a player what they see, here Thorn in the dark, and the text goes on a cell beyond that.
      const bounds = playerSocket.state!.scenes[run.sceneId]!.bounds;
      await showCells(player, bounds, [{ x: 0, y: 0 }, { x: bounds.w - 1, y: bounds.h - 1 }]);
      await typing.enter(player);
      await view(player, playerCdp, { width: 844, height: 390, insets: { side: 47, bottom: 21 } });
      assert.deepEqual(await slotsOf(row), ["text", "undo", "textCancel", "add"]);
      // Beside them the field is too narrow for its whole hint, so it shows the short one and keeps its whole name.
      assert.equal(await row.getByRole("textbox", { name: "Text on the map", exact: true }).getAttribute("placeholder"), "Text");
      await view(player, playerCdp, DESK);
      await typing.leave!(player);
    } finally {
      await reloadAt(player, 1);
      await view(player, playerCdp, DESK);
      await key(player, "v");
    }
  });

  test("lp2-2f. at 130% on a phone, Cancel stands in the row while an area is placed or a text is typed, as its word or as a cross with that name, and one tap ends the task", async () => {
    const PHONES: Size[] = [{ width: 390, height: 844, insets: {} }, { width: 320, height: 568, insets: {} }];
    const TASKS = [
      { role: "dm", state: "Area placing", ends: ["cancel", "place"], rows: ["shape cancel place", "shape cancel place"] },
      { role: "dm", state: "Area placing, from a goblin", ends: ["cancel", "place"], rows: ["from shape cancel place", "shape cancel place"] },
      { role: "player", state: "Draw, text entry", ends: ["textCancel", "add"], rows: ["text textCancel add", "text textCancel add"] },
    ] as const;
    try {
      for (const page of [dm, player]) await reloadAt(page, 1.3);
      for (const task of TASKS) {
        const page = task.role === "dm" ? dm : player;
        const cdp = task.role === "dm" ? dmCdp : playerCdp;
        const row = options(page).locator("[data-options-row]");
        for (const [i, phone] of PHONES.entries()) {
          const where = `${task.state} at ${phone.width}`;
          const state = STATES.find((s) => s.name === task.state)!;
          await view(page, cdp, DESK);
          // Fit the map shows a player what they see, here Thorn in the dark, and the text goes on a cell beyond that.
          const bounds = playerSocket.state!.scenes[run.sceneId]!.bounds;
          if (page === player) await showCells(player, bounds, [{ x: 0, y: 0 }, { x: bounds.w - 1, y: bounds.h - 1 }]);
          await state.enter(page);
          await view(page, cdp, phone);
          const slots = await row.locator("> [data-rvtt-slot]").evaluateAll((els) => els.map((e) => e.getAttribute("data-rvtt-slot")!));
          assert.equal(slots.join(" "), task.rows[i], where);
          const cancel = row.getByRole("button", { name: "Cancel", exact: true });
          const box = await cancel.boundingBox();
          assert.ok(box && Math.min(box.width, box.height) >= 44 * 1.3 - 0.5, `${where}: ${JSON.stringify(box)}`);
          await shots.take(page, `lp2-2f-${task.role}-${task.state.replace(/[^a-z]+/gi, "-").toLowerCase()}-${phone.width}`);
          await cancel.tap();
          await row.locator(`> [data-rvtt-slot="${task.ends[0]}"]`).waitFor({ state: "detached" });
          assert.equal(await row.locator(`> [data-rvtt-slot="${task.ends[1]}"]`).count(), 0, `${where}: the task is over`);
          await view(page, cdp, DESK);
          await state.leave!(page);
        }
      }
    } finally {
      for (const [page, cdp] of [[dm, dmCdp], [player, playerCdp]] as const) {
        await reloadAt(page, 1);
        await view(page, cdp, DESK);
        await key(page, "v");
      }
    }
  });

  test("lp2-2c. a creature's label keeps off the name of a trap beside it", async () => {
    await reloadAt(dm, 1);
    await view(dm, dmCdp, DESK);
    await key(dm, "v");
    // Off the map, so no hovered token shows its plate.
    await dm.mouse.move(1, 1);
    const trapId = uuidv7();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false };
    // Goblin 3 stands at (16, 9). The trap's top edge is two rows under it, so its name stands where the goblin's label would hang ("Pois30/30arts").
    await ops.send({ t: "trap.create", trap: { id: trapId, sceneId: run.sceneId, name: "Poison darts", zone: { cells: [{ x: 15, y: 11, w: 3, h: 2 }] }, rig } });
    const seen = await waitFor("the trap's name and Goblin 3's label", async () => {
      const b = await boardBoxes(dm);
      const name = b.pills.find((p) => p.text === "Poison darts");
      const goblin = b.lines.filter((l) => l.text === "Goblin 3");
      return name && goblin.length > 0 ? { name, goblin } : null;
    });
    await dm.waitForTimeout(300);
    const after = await boardBoxes(dm);
    const name = after.pills.find((p) => p.text === "Poison darts") ?? seen.name;
    const lines = after.lines.filter((l) => l.text === "Goblin 3" || /^\d+\/\d+$/.test(l.text));
    for (const line of lines) assert.ok(!overlap(line, name), `"${line.text}" is drawn over the trap's name`);
    await shots.take(dm, "lp2-2c-trap-name");
    await ops.send({ t: "trap.delete", trapId });
  });

  test("dp-3b. a walking ruler's search past the shared delay says Finding the way… in the small loading line, muted, the line keeping a reading's place, measured at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%", async () => {
    const sizesHere: Size[] = [
      { width: 1440, height: 900, insets: {} },
      { width: 390, height: 844, insets: {} },
      { width: 320, height: 568, insets: {} },
    ];
    const lines: string[] = [];
    // A wall between the ruler's two points, open at its foot, that blocks moves, so the walk searches its way round: open ground needs no search.
    const scene = dmSocket.state!.scenes[run.sceneId]!;
    const bounds = scene.bounds;
    const blocked = scene.blockMovement === true;
    // With the scene under fog and nothing revealed, the notice that players see only black stands over the rows measured here on a small phone.
    const fogged = scene.fogEnabled;
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { blockMovement: true, fogEnabled: false } });
    const toX = Math.min(16, bounds.w - 2);
    const wallX = Math.floor((2 + toX) / 2);
    // A leg already walked is kept (features/measure/walkRuler.ts), so each size measures a row of its own.
    let leg = 0;
    const wall = Array.from({ length: Math.min(10, bounds.h - 2) }, (_, y) => `${wallX},${y},w`);
    await ops.send({ t: "build.edge", sceneId: run.sceneId, edges: wall.map((key) => ({ key, feature: { kind: "wall" as const } })) });
    try {
      for (const scale of [1, 1.3]) {
        await reloadAt(dm, scale);
        for (const size of sizesHere) {
          await view(dm, dmCdp, size);
          await selectTool(dm, "r");
          await pick(dm, "Ruler", "Measure", "Walking");
          await dm.getByRole("button", { name: "Fit the map to the screen" }).click();
          // One unit of route work a frame (features/movement/boardWork.ts), so the walk's search outlasts the shared delay on any machine.
          await dm.evaluate(() => void ((globalThis as unknown as { rvttRouteUnitsPerFrame?: number }).rvttRouteUnitsPerFrame = 1));
          const y = 1 + leg++;
          await tapCellAt(dm, { x: 2, y });
          await tapCellAt(dm, { x: toX, y });
          const line = options(dm).locator("[data-options-line]");
          const wait = line.locator("[data-options-wait]").filter({ hasText: "Finding the way…" });
          const at = `${size.width}x${size.height} at ${scale * 100}%`;
          await wait.waitFor({ timeout: 10_000 }).catch(async () => {
            await shots.take(dm, `dp-3b-no-wait-${size.width}x${size.height}-${scale * 100}`);
            assert.fail(`${at}: the walk's search showed no wait, its line reading "${await line.innerText().catch(() => "")}"`);
          });
          assert.equal(await line.getAttribute("data-options-reading"), "", `${at}: the wait gave up the line's place as a reading`);
          assert.equal(await line.getAttribute("data-finding"), "", `${at}: the wait is not marked as a search`);
          const look = await wait.evaluate((el) => {
            const g = globalThis as unknown as { getComputedStyle(e: unknown): { fontSize: string; color: string } };
            const words = el.querySelector("span > span") as unknown as { currentCSSZoom?: number } | null;
            const spinner = el.querySelector("svg") as unknown as { getAttribute(n: string): string | null } | null;
            return { px: words ? parseFloat(g.getComputedStyle(words).fontSize) : 0, spinner: spinner?.getAttribute("width") ?? null, color: g.getComputedStyle(el.firstElementChild).color };
          });
          assert.equal(look.px, 13, `${at}: the wait's words are not the small line's 13 px`);
          assert.equal(look.spinner, "16", `${at}: the wait's spinner is not the small line's`);
          lines.push(...alignmentLines(await measureAlignment(line), `dp-3b ${at}`));
          await shots.take(dm, `dp-3b-ruler-finding-${size.width}x${size.height}-${scale * 100}`);
          await dm.evaluate(() => void delete (globalThis as unknown as { rvttRouteUnitsPerFrame?: number }).rvttRouteUnitsPerFrame);
          await waitFor(`${at}: the walk found`, async () => ((await line.getAttribute("data-finding")) === null ? true : null), 20_000);
          await pressSlot(dm, "clear");
        }
      }
    } finally {
      await dm.evaluate(() => void delete (globalThis as unknown as { rvttRouteUnitsPerFrame?: number }).rvttRouteUnitsPerFrame);
      await ops.send({ t: "build.edge", sceneId: run.sceneId, edges: wall.map((key) => ({ key, feature: null })) });
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { blockMovement: blocked, fogEnabled: fogged } });
      await pick(dm, "Ruler", "Measure", "Straight").catch(() => undefined);
      await reloadAt(dm, 1);
      await view(dm, dmCdp, DESK);
      await key(dm, "v");
    }
    assert.deepEqual(lines, []);
  });

  test("dp-3c. a press on Stairs point's compact chip opens its popover and leaves the row as it stood, wherever the row compacts it, at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130% (HX8-FITROW-PIN)", async () => {
    const sizesHere: Size[] = [
      { width: 1440, height: 900, insets: {} },
      { width: 390, height: 844, insets: {} },
      { width: 320, height: 568, insets: {} },
    ];
    const compacted: string[] = [];
    try {
      for (const scale of [1, 1.3]) {
        await reloadAt(dm, scale);
        for (const size of sizesHere) {
          await view(dm, dmCdp, size);
          await selectTool(dm, "b");
          await pick(dm, "Map builder", "Builder mode", "Heights and stairs");
          // Focus stays where the pick left it, on Paint, as after any pick: the row stands around that pin.
          await pick(dm, "Map builder", "Paint", "Mark stairs");
          const row = options(dm).locator("[data-options-row]");
          const chip = row.getByRole("button", { name: /^Stairs point:/ });
          if ((await chip.count()) === 0) continue;
          const at = `${size.width}x${size.height} at ${scale * 100}%`;
          compacted.push(at);
          const slotsInRow = () => row.locator("> [data-rvtt-slot]").evaluateAll((els) => els.map((e) => e.getAttribute("data-rvtt-slot")));
          const resting = await slotsInRow();
          await chip.click();
          const popover = dm.getByRole("dialog", { name: "Stairs point" });
          await popover.waitFor({ timeout: 3_000 }).catch(() => assert.fail(`${at}: the press on Stairs point's chip opened no popover`));
          assert.deepEqual(await slotsInRow(), resting, `${at}: the row refit around the pressed chip`);
          await shots.take(dm, `dp-3c-stairs-point-${size.width}x${size.height}-${scale * 100}`);
          await closePopover(dm);
        }
      }
    } finally {
      await pick(dm, "Map builder", "Builder mode", "Brush").catch(() => undefined);
      await reloadAt(dm, 1);
      await view(dm, dmCdp, DESK);
      await key(dm, "v");
    }
    assert.ok(compacted.length > 0, "Stairs point stood in full at every size, so nothing here was tested");
    console.log(`dp-3c: Stairs point compact at ${compacted.join(", ")}`);
  });

  test("LP25-B-CHIP-1. a press on Builder mode's chip, its glyph or its words, while the row stands around Paint focused from its pick, opens its popover and leaves the row as it stood, at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%", async () => {
    const sizesHere: Size[] = [
      { width: 1440, height: 900, insets: {} },
      { width: 390, height: 844, insets: {} },
      { width: 320, height: 568, insets: {} },
    ];
    const moved: string[] = [];
    let pressedAt = 0;
    try {
      for (const scale of [1, 1.3]) {
        await reloadAt(dm, scale);
        for (const size of sizesHere) {
          await view(dm, dmCdp, size);
          await selectTool(dm, "b");
          await pick(dm, "Map builder", "Builder mode", "Heights and stairs");
          // The pick leaves focus on Paint, so the row stands around that pin, Paint's choices inline where they fit.
          await pick(dm, "Map builder", "Paint", "Mark stairs");
          const row = options(dm).locator("[data-options-row]");
          const chip = row.getByRole("button", { name: /^Builder mode:/ });
          const at = `${size.width}x${size.height} at ${scale * 100}%`;
          if ((await chip.count()) === 0) continue;
          pressedAt++;
          const slotsInRow = () => row.locator("> [data-rvtt-slot]").evaluateAll((els) => els.map((e) => e.getAttribute("data-rvtt-slot")));
          const resting = await slotsInRow();
          await chip.click();
          const popover = dm.getByRole("dialog", { name: "Builder mode" });
          await popover.waitFor({ timeout: 3_000 }).catch(() => assert.fail(`${at}: the press on Builder mode's chip opened no popover`));
          const pressed = await slotsInRow();
          if (JSON.stringify(pressed) !== JSON.stringify(resting)) moved.push(`${at}: ${resting.join(" ")} became ${pressed.join(" ")}`);
          await shots.take(dm, `lp25-b-chip-1-${size.width}x${size.height}-${scale * 100}`);
          await closePopover(dm);
        }
      }
    } finally {
      await pick(dm, "Map builder", "Builder mode", "Brush").catch(() => undefined);
      await reloadAt(dm, 1);
      await view(dm, dmCdp, DESK);
      await key(dm, "v");
    }
    assert.ok(pressedAt > 0, "Builder mode stood in no row as a chip, so nothing here was tested");
    assert.deepEqual(moved, [], "the row refit around the pressed chip");
  });

  test("9. nothing went wrong in the browsers", assertNoConsoleErrors);
});
