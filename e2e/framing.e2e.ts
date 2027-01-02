import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { after, afterEach, before, describe, test } from "node:test";
import type { Page } from "playwright-core";
import { MAX_SCALE } from "../client/lib/camera.ts";
import { isometric, toView } from "../client/lib/view.ts";
import { loadMonsters, monsterActor, type SrdMonster } from "#shared/srd/monsters.ts";
import { barControl, mapCanvasBox, openSideTab, OpSocket, pagePoint, pickTool, pressOption, readCamera, restingCamera, waitFor } from "./harness.ts";
import { assertNoConsoleErrors, barFrame, browser, closeAll, createRoom, dm, dmSocket, openBrowsers, ops, player, playerContext, rectOf, run, server, setUp, shots, sidePanelChoice, type Rect } from "./bardockRoom.ts";
import { outlinerRow } from "./helpers/outliner.ts";
import { cookieOf } from "./helpers/room.ts";

/**
 * Every move of the map the app makes for the viewer lands in the part of
 * the map nothing covers (client/canvas/clearMap.ts): Fit, Find my token,
 * an Outliner or tracker row, the turn, Look here, Follow me and Bring
 * everyone here, and a tap that opens the token window. Each is read from
 * the page as drawn: the camera, and the boxes of the bars, the open sheet,
 * the row on its edge, the token window and the alert cards.
 */

const PHONE = { width: 390, height: 844, scale: 1 };
const LAPTOP_200 = { width: 1440, height: 900, scale: 2 };
const DESK = { width: 1440, height: 900, scale: 1 };
/** The tokens stand here again before each step. */
const goblins = [
  { id: uuidv7(), x: 6, y: 6 },
  { id: uuidv7(), x: 8, y: 4 },
  { id: uuidv7(), x: 4, y: 9 },
];
const HOME: readonly { id: string; x: number; y: number }[] = [{ id: run.thorn.id, x: run.thorn.x, y: run.thorn.y }, ...goblins, run.far];
const ogre = { id: uuidv7() };

type Cell = { x: number; y: number };

const bounds = () => run.bounds;
const spot = (page: Page, cell: Cell, size = 1) => pagePoint(page, { x: cell.x + size / 2, y: cell.y + size / 2 });
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a.toFixed(1)}, not ${b.toFixed(1)}`);

let srd: readonly SrdMonster[] = [];
function srdActor(id: string) {
  const m = srd.find((x) => x.srdId === id);
  assert.ok(m, `no SRD monster ${id}`);
  return monsterActor(m);
}

/** The boxes that stand over the map now, as drawn, in page px. */
async function over(page: Page): Promise<{ map: Rect; top: number; foot: number; sheet: Rect | null; dock: Rect | null }> {
  const box = await mapCanvasBox(page, { visible: true });
  const read = await page.evaluate(() => {
    type Node = { getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number }; closest(s: string): unknown; parentElement: Node | null; children: ArrayLike<Node>; hasAttribute(n: string): boolean };
    const doc = document;
    const rect = (n: Node | null | undefined) => {
      const r = n?.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
    };
    const sheet = doc.querySelector("dialog[data-rvtt-sheet][open]");
    const dock = sheet ? Array.from(sheet.parentElement?.children ?? []).find((c) => c.hasAttribute("data-rvtt-dock")) : null;
    const header = Array.from(doc.querySelectorAll("header")).find((h) => h.closest("aside") === null && h.closest("dialog") === null);
    return { top: header!.getBoundingClientRect().bottom, foot: doc.querySelector('nav[aria-label="Tools"]')!.getBoundingClientRect().top, sheet: rect(sheet), dock: rect(dock) };
  });
  return { map: { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height }, ...read };
}

/** The middle of the map between the top bars and an upright phone's sheet, or its toolbar with none. */
async function middleOverSheet(page: Page): Promise<Cell & { top: number; foot: number }> {
  const o = await over(page);
  const foot = Math.min(o.foot, o.dock?.top ?? Infinity, o.sheet?.top ?? Infinity);
  return { x: (o.map.left + o.map.right) / 2, y: (o.top + foot) / 2, top: o.top, foot };
}

async function openPanel(page: Page, name: string): Promise<void> {
  await page.locator('nav[aria-label="Tools"] button[title="Panels"]').click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name, exact: true }).click();
  await page.locator(`section[aria-label="${name}"]`).waitFor();
  await page.waitForTimeout(200);
}

async function closeSheet(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: new RegExp(`^Close ${name}`) }).first().click();
  await page.locator(`section[aria-label="${name}"]`).waitFor({ state: "detached" });
}

const fit = async (page: Page) => {
  await page.getByRole("button", { name: "Fit the map to the screen" }).click();
  await page.waitForTimeout(200);
};

/** Zooms at the middle of the screen with the wheel until a cell is about `px` wide. */
async function zoomTo(page: Page, px: number, at?: Cell): Promise<void> {
  const box = await mapCanvasBox(page);
  const p = at ?? { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(p.x, p.y);
  for (let i = 0; i < 60; i++) {
    const cam = (await readCamera(page))!;
    if (Math.abs(Math.log(cam.scale / px)) < 0.08) return;
    await page.mouse.wheel(0, cam.scale < px ? -40 : 40);
    await page.waitForTimeout(40);
  }
  throw new Error(`the wheel never reached ${px} px a cell: ${JSON.stringify(await readCamera(page))}`);
}

/** Moves a token so its top left cell is the one drawn under this point of the page. */
async function putUnder(page: Page, tokenId: string, at: Cell): Promise<Cell> {
  const box = await mapCanvasBox(page);
  const cam = (await readCamera(page))!;
  const cell = { x: Math.floor((at.x - box.x - cam.x) / cam.scale), y: Math.floor((at.y - box.y - cam.y) / cam.scale) };
  await ops.send({ t: "token.update", tokenId, patch: cell });
  await waitFor("the token where it was put", () => {
    const t = dmSocket.state?.tokens[tokenId];
    return t?.x === cell.x && t.y === cell.y ? true : null;
  });
  await page.waitForTimeout(150);
  return cell;
}

/** Puts a token on a cell, wherever that draws. `reset` brings it home. */
async function putAt(tokenId: string, cell: Cell): Promise<Cell> {
  await ops.send({ t: "token.update", tokenId, patch: cell });
  await waitFor("the token where it was put", () => {
    const t = dmSocket.state?.tokens[tokenId];
    return t?.x === cell.x && t.y === cell.y ? true : null;
  });
  return cell;
}

/** What does not change over a moment, for a step that must move nothing. */
async function holds(page: Page, what: string, act: () => Promise<unknown>): Promise<void> {
  const before = await readCamera(page);
  await act();
  await page.waitForTimeout(400);
  assert.deepEqual(await readCamera(page), before, what);
}

async function reset(): Promise<void> {
  await ops.send({ t: "encounter.end" }).catch(() => undefined);
  for (const t of [...HOME, { ...ogre, x: 14, y: 14 }]) await ops.send({ t: "token.update", tokenId: t.id, patch: { x: t.x, y: t.y } });
}

/** A fight in which each creature's turn can be asked for by its place. */
async function fight(ids: readonly string[]): Promise<void> {
  await ops.send({ t: "encounter.start", entries: ids.map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 20 - i })) });
  await nextTurn();
  await waitFor("the fight", () => dmSocket.state?.encounter?.activeEntryId ?? null);
}
const nextTurn = () => ops.send({ t: "encounter.next" });

/** Presses Follow me on a DM's page, whose view is then the one the players are sent. */
async function followFrom(page: Page, on: boolean): Promise<void> {
  await openPanel(page, "DM");
  await page.locator('section[aria-label="DM"]').getByRole("switch", { name: /^Follow me/ }).click();
  await waitFor(`Follow me ${on ? "on" : "off"}`, () => dmSocket.state?.meta.view.follow === on || null);
  await closeSheet(page, "DM");
}

async function turnFollow(on: boolean): Promise<void> {
  await dm.evaluate((v) => localStorage.setItem("rvtt.followTurn", v), on ? "on" : "off");
}

describe("raccoon-vtt: the map lands where it shows", { timeout: 900_000 }, () => {
  before(async () => {
    srd = await loadMonsters();
    await openBrowsers();
    await createRoom();
    // Creatures with a stat block, whose turns bring up the DM's turn card.
    for (const g of run.goblins) await ops.send({ t: "token.delete", tokenId: g.id });
    for (const [i, g] of goblins.entries()) {
      await ops.send({ t: "token.create", token: { id: g.id, sceneId: run.sceneId, kind: "monster", name: `Raider ${i + 1}`, x: g.x, y: g.y, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
    }
    await ops.send({ t: "token.create", token: { id: ogre.id, sceneId: run.sceneId, kind: "monster", name: "Old ogre", x: 14, y: 14, size: "gargantuan", visibility: "all", disposition: "hostile", actor: { inline: srdActor("ogre") } } });
    await waitFor("the ogre", () => dmSocket.state?.tokens[ogre.id]);
  });
  after(closeAll);
  // A case that fails halfway leaves no fight and no moved token to the next.
  afterEach(reset);

  test("1. a laptop at 200%: an Outliner row lands its token in the middle of the map the token window leaves", async () => {
    await setUp(dm, LAPTOP_200);
    await openPanel(dm, "Outliner");
    await outlinerRow(dm.locator('section[aria-label="Outliner"]'), /^Raider 1/).click();
    const bar = barFrame(dm);
    await bar.waitFor();
    await dm.waitForTimeout(300);
    const at = await spot(dm, goblins[0]!);
    const window = await rectOf(bar);
    const o = await over(dm);
    near(at.x, (o.map.left + window.left) / 2, 10, "across, the middle of what the window leaves");
    near(at.y, (o.top + o.foot) / 2, 2, "down, the middle between the bars");
    await shots.take(dm, "framing-outliner-1440-200");
    await bar.getByRole("button", { name: "Close", exact: true }).click();
  });

  test("2. a phone: Find my token lands above the open sheet at 33 px a cell, and keeps a closer zoom", async () => {
    await setUp(player, PHONE);
    await openPanel(player, "Chat");
    await player.getByRole("button", { name: "Find my token" }).click();
    await player.waitForTimeout(300);
    let mid = await middleOverSheet(player);
    let at = await spot(player, run.thorn);
    near((await readCamera(player))!.scale, 33, 0.01, "a cell easy to see");
    near(at.x, mid.x, 1, "across");
    near(at.y, mid.y, 1, "down, over the sheet");
    await shots.take(player, "framing-find-390-log");
    await closeSheet(player, "Chat");
    await zoomTo(player, 60);
    const { scale } = (await readCamera(player))!;
    await player.getByRole("button", { name: "Find my token" }).click();
    await player.waitForTimeout(300);
    assert.equal((await readCamera(player))!.scale, scale, "the zoom it had");
    mid = await middleOverSheet(player);
    at = await spot(player, run.thorn);
    near(at.y, (mid.top + (await rectOf(barFrame(player))).top) / 2, 2, "down, over the strip its pick opened");
    await barFrame(player).getByRole("button", { name: "Close", exact: true }).click();
  });

  test("3. a tracker row moves the map only for a token it cannot show, and reads the map after its sheet has closed", async () => {
    await setUp(dm, PHONE);
    await fight([goblins[0]!.id, goblins[1]!.id]);
    const row = () => dm.locator('section[aria-label="Initiative"]').getByRole("button", { name: /Raider 1/ }).first();
    await fit(dm);
    await openPanel(dm, "Initiative");
    // The goblin shows once the sheet has closed, clear of the strip its tap opens.
    await holds(dm, "a token in plain view moves nothing", async () => {
      await row().click();
      await barFrame(dm).waitFor();
    });
    await barFrame(dm).getByRole("button", { name: "Close", exact: true }).click();
    // Off the screen, it comes to the middle at the zoom the map has.
    await zoomTo(dm, 40);
    await ops.send({ t: "token.update", tokenId: goblins[0]!.id, patch: { x: 1, y: 1 } });
    const { scale } = (await readCamera(dm))!;
    await openPanel(dm, "Initiative");
    await row().click();
    await barFrame(dm).waitFor();
    await dm.waitForTimeout(300);
    const at = await spot(dm, { x: 1, y: 1 });
    const o = await over(dm);
    // On a phone the turn card is a row at the top right, across the token's own column.
    const card = await rectOf(dm.locator('[data-alert="turn"]').first());
    assert.equal((await readCamera(dm))!.scale, scale);
    near(at.x, (o.map.left + o.map.right) / 2, 1, "across");
    near(at.y, (card.bottom + (await rectOf(barFrame(dm))).top) / 2, 2, "down, between the turn's row and the strip");
    await barFrame(dm).getByRole("button", { name: "Close", exact: true }).click();
  });

  test("4. Camera follows the turn brings the acting token out from under the turn card, the sheet and the row on its edge, and leaves one that shows", async () => {
    await turnFollow(true);
    try {
      await setUp(dm, PHONE);
      await zoomTo(dm, 40);
      await fight([goblins[0]!.id, goblins[1]!.id, goblins[2]!.id]);
      const card = dm.locator('[data-alert="turn"]').first();
      await card.waitFor();
      await dm.waitForTimeout(300);
      const under = await rectOf(card);
      await putUnder(dm, goblins[1]!.id, { x: (under.left + under.right) / 2, y: (under.top + under.bottom) / 2 });
      const { scale } = (await readCamera(dm))!;
      await nextTurn();
      await dm.waitForTimeout(500);
      const g2 = dmSocket.state!.tokens[goblins[1]!.id]!;
      let at = await spot(dm, g2);
      const c = await rectOf(card);
      assert.ok(at.y - scale / 2 > c.bottom, `under the card: ${JSON.stringify({ at, c })}`);
      assert.equal((await readCamera(dm))!.scale, scale, "the zoom it had");
      await shots.take(dm, "framing-turn-390-card");

      // With Initiative open, a token just above the sheet stands under the row that rides on it.
      await openPanel(dm, "Initiative");
      const o = await over(dm);
      assert.ok(o.sheet, "the sheet");
      const edge = o.dock ?? o.sheet;
      await putUnder(dm, goblins[2]!.id, { x: 150, y: edge.top + 6 });
      await nextTurn();
      await dm.waitForTimeout(500);
      const mid = await middleOverSheet(dm);
      at = await spot(dm, dmSocket.state!.tokens[goblins[2]!.id]!);
      assert.ok(at.y + scale / 2 <= mid.foot && at.y - scale / 2 >= mid.top, `clear of the sheet and its row: ${JSON.stringify({ at, mid })}`);
      await shots.take(dm, "framing-turn-390-sheet");

      // The DM looks elsewhere in the middle of a turn, and the map stays there.
      await holds(dm, "nothing follows between turns", async () => {
        await ops.send({ t: "actor.hp", target: { tokenId: goblins[2]!.id }, change: { kind: "damage", amount: 1 } });
      });
      // The next one shows already.
      await putUnder(dm, goblins[0]!.id, { x: 195, y: (mid.top + mid.foot) / 2 });
      await holds(dm, "a token that shows moves nothing", nextTurn);
      await closeSheet(dm, "Initiative");
    } finally {
      await turnFollow(false);
      }
  });

  test("5. a Gargantuan token half under the turn card is hidden, by its drawn box and not its middle", async () => {
    await setUp(dm, { width: 1180, height: 820, scale: 1 });
    await fight([goblins[0]!.id, ogre.id]);
    const card = dm.locator('[data-alert="turn"]').first();
    await card.waitFor();
    await zoomTo(dm, 40);
    const c = await rectOf(card);
    // Its middle stands left of the card, its right side under it.
    await putUnder(dm, ogre.id, { x: c.left - 110, y: c.top + 30 });
    const before = (await readCamera(dm))!;
    await openSideTab(dm, "Initiative");
    await dm.getByRole("tabpanel").getByRole("button", { name: /Old ogre/ }).first().click();
    await dm.waitForTimeout(500);
    const after = (await readCamera(dm))!;
    assert.notDeepEqual(after, before, "it moved");
    assert.equal(after.scale, before.scale);
    const t = dmSocket.state!.tokens[ogre.id]!;
    const right = await pagePoint(dm, { x: t.x + 4, y: t.y });
    const nowCard = await rectOf(card);
    assert.ok(right.x <= nowCard.left + 0.5, `clear of the card: ${JSON.stringify({ right, nowCard })}`);
    await barFrame(dm).getByRole("button", { name: "Close", exact: true }).click();
  });

  test("6. a tap that opens the window beside the map shifts it just enough for the token and a cell round it, and a drop there moves nothing", async () => {
    await setUp(dm, LAPTOP_200);
    await fit(dm);
    await zoomTo(dm, 60);
    // Goblin 1 where the window will stand.
    const cell = await putUnder(dm, goblins[0]!.id, { x: 1000, y: 420 });
    const before = (await readCamera(dm))!;
    const p = await spot(dm, cell);
    await dm.mouse.click(p.x, p.y);
    const bar = barFrame(dm);
    await bar.waitFor();
    await dm.waitForTimeout(500);
    const after = (await readCamera(dm))!;
    const window = await rectOf(bar);
    const right = await pagePoint(dm, { x: cell.x + 2, y: cell.y });
    near(right.x, window.left - 8 * LAPTOP_200.scale, 2, "a cell of room beside the band that resizes it, and no more");
    assert.equal(after.y, before.y, "down, it showed already");
    assert.equal(after.scale, before.scale);
    await shots.take(dm, "framing-window-1440-200");
    // Dragged back beside the window, close enough to want room, it stays where it was dropped.
    const from = await spot(dm, cell);
    await dm.mouse.move(from.x, from.y);
    await dm.mouse.down();
    await dm.mouse.move(from.x + 30, from.y, { steps: 4 });
    await dm.mouse.move(from.x + 60, from.y, { steps: 4 });
    const held = await readCamera(dm);
    await dm.mouse.up();
    await dm.waitForTimeout(500);
    assert.deepEqual(await readCamera(dm), held, "a drop moves no map");
    await bar.getByRole("button", { name: "Close", exact: true }).click();
  });

  test("7. a laptop at 200% with Initiative open: a monster's turn card opens as its row and leaves the map, for the whole turn", async () => {
    await setUp(dm, LAPTOP_200);
    await openPanel(dm, "Initiative");
    await fight([goblins[0]!.id, goblins[1]!.id]);
    const card = dm.locator('[data-alert="turn"]').first();
    await card.waitFor();
    await dm.waitForTimeout(400);
    const folded = await rectOf(card);
    assert.ok(folded.bottom - folded.top <= 60 * 2, `the row, not the card: ${JSON.stringify(folded)}`);
    const show = card.getByRole("button", { name: /^Show / });
    await show.waitFor();
    await shots.take(dm, "framing-turn-card-1440-200");
    // Closing the panel mid-turn unfolds nothing under the DM's finger.
    await closeSheet(dm, "Initiative");
    await dm.waitForTimeout(300);
    near((await rectOf(card)).bottom, folded.bottom, 1, "still the row");
    await show.click();
    await dm.waitForTimeout(200);
    assert.ok((await rectOf(card)).bottom - folded.bottom > 80, "Show opens it");
    // A token's window takes the same place, so the card makes way for it and comes back as it was.
    const open = await rectOf(card);
    await fit(dm);
    const raider = await spot(dm, goblins[2]!);
    await dm.mouse.click(raider.x, raider.y);
    const window = barFrame(dm);
    await window.waitFor();
    await card.waitFor({ state: "detached" });
    await shots.take(dm, "framing-window-over-shown-card-1440-200");
    await window.getByRole("button", { name: /^Close/ }).first().click();
    await card.waitFor();
    near((await rectOf(card)).bottom, open.bottom, 1, "open as it was");
    // The next turn starts with room beside the card, and opens whole.
    await nextTurn();
    await dm.waitForTimeout(500);
    const next = await rectOf(card);
    assert.ok(next.bottom - next.top > 200, `open: ${JSON.stringify(next)}`);
  });

  test("7b. fd125-1: an open turn card makes way for a map pane drawn as a card, so its Close takes a tap, and comes back as the pane goes", async () => {
    for (const at of [{ width: 844, height: 390 }, { width: 620, height: 700 }, { width: 1000, height: 640 }]) {
      const size = `${at.width} x ${at.height}`;
      await setUp(dm, { ...at, scale: 1 });
      if (at.width === 844) await fight([goblins[0]!.id, goblins[1]!.id]);
      const card = dm.locator('[data-alert="turn"]').first();
      await card.waitFor();
      await fit(dm);
      const open = await rectOf(card);
      assert.ok(open.bottom - open.top > 200, `${size}: open: ${JSON.stringify(open)}`);
      await pickTool(dm, "Pin");
      const pane = dm.getByRole("dialog", { name: "Edit pin" });
      /** Opens the pin's pane where the map shows, and waits for it to stand still. */
      const pin = async (cell: Cell) => {
        const p = await spot(dm, cell);
        await dm.mouse.click(p.x, p.y);
        await pane.waitFor();
        await dm.waitForTimeout(400);
      };
      await pin({ x: 15, y: 9 });
      const box = await rectOf(pane);
      assert.ok(box.right > open.left && box.bottom > open.top, `${size}: the pane stands where the card stood: ${JSON.stringify({ box, open })}`);
      if (await card.isVisible()) {
        const row = await rectOf(card);
        assert.ok(row.bottom <= box.top || row.right <= box.left, `${size}: the card's row clears the pane: ${JSON.stringify({ box, row })}`);
      }
      await shots.take(dm, `framing-pane-beside-turn-card-${at.width}`);
      await pane.getByRole("button", { name: /^Close/ }).click();
      await pane.waitFor({ state: "detached" });
      await card.waitFor();
      near((await rectOf(card)).bottom, open.bottom, 1, `${size}: open as it was`);
      if (at.width === 620) {
        // Low enough on the map, the pane leaves the card's row its room, and Show opens the card over the pane until the pane goes.
        await pin({ x: 15, y: 17 });
        assert.ok((await rectOf(card)).bottom <= (await rectOf(pane)).top, "the row over the pane");
        await card.getByRole("button", { name: /^Show / }).click();
        near((await rectOf(card)).bottom, open.bottom, 1, "Show opens it");
        // A pan takes the pane out of the card's way and back, and the card stays as Show left it.
        const pan = async (dx: number) => {
          // Under the card and the pane, beside the tool's hint.
          const from = dx < 0 ? 610 : 350;
          await dm.mouse.move(from, 615);
          await dm.mouse.down({ button: "middle" });
          await dm.mouse.move(from + dx, 615, { steps: 10 });
          await dm.mouse.up({ button: "middle" });
          await dm.waitForTimeout(300);
        };
        await pan(-260);
        assert.ok((await rectOf(pane)).right <= open.left, "the pane is clear of the card");
        await pan(260);
        assert.ok((await rectOf(pane)).right > open.left, "the pane is back");
        near((await rectOf(card)).bottom, open.bottom, 1, "still open");
        // Show was for this creature's card: the next one's makes way for the pane again.
        await nextTurn();
        await dm.waitForTimeout(400);
        assert.ok((await rectOf(card)).bottom <= (await rectOf(pane)).top, "the next turn's row over the pane");
        await card.getByRole("button", { name: /^Show / }).click();
        // Shown, it stays in sight where a pan brings the pane up to the card's own place.
        await dm.mouse.move(610, 615);
        await dm.mouse.down({ button: "middle" });
        await dm.mouse.move(610, 555, { steps: 10 });
        await dm.mouse.up({ button: "middle" });
        await dm.waitForTimeout(300);
        assert.ok((await rectOf(pane)).top < open.top + 52, "the pane stands where the card's row would");
        near((await rectOf(card)).bottom, open.bottom, 1, "shown all the same");
        await dm.keyboard.press("Escape");
        await pane.waitFor({ state: "detached" });
        near((await rectOf(card)).bottom, open.bottom, 1, "still open");
        await fit(dm);
        await pin({ x: 15, y: 17 });
        assert.ok((await rectOf(card)).bottom <= (await rectOf(pane)).top, "the next pane finds the row again");
        await dm.keyboard.press("Escape");
        await pane.waitFor({ state: "detached" });
      }
      await pickTool(dm, "Select");
    }
  });

  test("7c. lp126: the turn card, the fitted map and a pane on the map come to rest as the window changes, at 40 sizes, and the room stays", async () => {
    const dragon = uuidv7();
    await ops.send({ t: "token.create", token: { id: dragon, sceneId: run.sceneId, kind: "monster", name: "Adult Red Dragon", x: 2, y: 12, size: "huge", visibility: "all", disposition: "hostile", actor: { inline: srdActor("adult-red-dragon") } } });
    const errors: string[] = [];
    const heard = (e: Error) => void errors.push(e.message);
    dm.on("pageerror", heard);
    const pane = dm.locator("[data-map-pane]");
    const card = dm.locator('[data-alert="turn"]').first();
    /** The window at a size, and what stands in it once it has come to rest. */
    const at = async (width: number, height: number, what: string) => {
      await dm.setViewportSize({ width, height });
      await dm.waitForTimeout(250);
      assert.equal(await dm.getByText("Something went wrong in the room.").count(), 0, `${what}: the room is gone: ${errors[0]}`);
      assert.deepEqual(errors, [], what);
      assert.equal(await pane.count(), 1, `${what}: the pane stands`);
      if (width < 600 || !(await card.isVisible())) return;
      const [p, c] = [await rectOf(pane), await rectOf(card)];
      assert.ok(c.right <= p.left || p.right <= c.left || c.bottom <= p.top || p.bottom <= c.top, `${what}: the card clears the pane: ${JSON.stringify({ p, c })}`);
    };
    try {
      await fight([dragon]);
      // As it was found: 1440 x 900, a pin at (720, 220), then the window at 1000 x 700, and 1280 x 800 made lower.
      for (const [from, to, x, y] of [[[1440, 900], [1000, 700], 720, 220], [[1280, 800], [1280, 720], 500, 300]] as const) {
        await setUp(dm, { width: from[0], height: from[1], scale: 1 });
        await card.waitFor();
        await dm.waitForTimeout(600);
        await fit(dm);
        await pickTool(dm, "Pin");
        await dm.mouse.click(x, y);
        await pane.waitFor();
        await dm.waitForTimeout(600);
        await at(to[0], to[1], `${from.join(" x ")} to ${to.join(" x ")}`);
      }
      const sizes = [1000, 1440, 980, 1280, 1100, 1600, 920, 1200, 760, 1360].flatMap((width, i) => [700, 900, 560, 800].map((height) => [width, i % 2 ? height : 1460 - height] as const));
      for (const [tool, scale, place] of [["Pin", 1, { x: 500, y: 300 }], ["Trap", 1.3, { x: 420, y: 330 }]] as const) {
        await setUp(dm, { width: 1440, height: 900, scale });
        await card.waitFor();
        await dm.waitForTimeout(600);
        await fit(dm);
        await pickTool(dm, tool);
        await dm.mouse.click(place.x, place.y);
        await pane.waitFor();
        await dm.waitForTimeout(400);
        for (const [width, height] of sizes) await at(width, height, `${tool} at ${scale}, ${width} x ${height}`);
      }
      await shots.take(dm, "framing-pane-after-40-sizes");
    } finally {
      dm.off("pageerror", heard);
      await ops.send({ t: "encounter.end" }).catch(() => undefined);
      await ops.send({ t: "token.delete", tokenId: dragon });
    }
  });

  test("7d. a turn card that made way for a pane comes back open where the side panel closes and the map has room for both, and makes way again as it opens", async () => {
    await fight([goblins[0]!.id]);
    await setUp(dm, { width: 1440, height: 900, scale: 1 });
    const card = dm.locator('[data-alert="turn"]').first();
    const pane = dm.locator("[data-map-pane]");
    await card.waitFor();
    await dm.waitForTimeout(600);
    await fit(dm);
    const open = await rectOf(card);
    // Moved by hand, the map keeps its middle as the panel goes, which takes the card 360 px on and the pane 180.
    await dm.mouse.move(300, 600);
    await dm.mouse.down({ button: "middle" });
    await dm.mouse.move(280, 590, { steps: 4 });
    await dm.mouse.up({ button: "middle" });
    await pickTool(dm, "Pin");
    await dm.mouse.click(700, 320);
    await pane.waitFor();
    await dm.waitForTimeout(500);
    const full = open.bottom - open.top;
    /** How tall the card stands, 0 out of sight, and whether the open one would meet the pane. */
    const stands = async () => {
      const p = await rectOf(pane);
      const c = (await card.isVisible()) ? await rectOf(card) : null;
      const right = await dm.evaluate(() => document.querySelector("aside")?.getBoundingClientRect().left || innerWidth);
      return { p, c, right, tall: c ? c.bottom - c.top : 0, room: p.right <= right - 308 || p.top >= open.top + full + 8 };
    };
    const beside = await stands();
    assert.ok(beside.tall < 60 && !beside.room, `it made way: ${JSON.stringify(beside)}`);
    for (const shown of [false, true, false]) {
      // The edge of a field takes no letter for a key.
      await dm.evaluate(() => (document.activeElement as { blur?(): void } | null)?.blur?.());
      await dm.keyboard.press("s");
      await dm.waitForTimeout(700);
      const now = await stands();
      assert.equal(now.room, !shown, `the panel ${shown ? "open" : "closed"}: the pane leaves the card its room or not: ${JSON.stringify(now)}`);
      if (shown) assert.ok(now.tall < 60, `it made way again: ${JSON.stringify(now)}`);
      else near(now.tall, full, 1, "the card is open again, the pane beside it");
      await shots.take(dm, `framing-pane-side-panel-${shown ? "open" : "closed"}`);
    }
    await dm.keyboard.press("s");
    await dm.keyboard.press("Escape");
    await pickTool(dm, "Select");
  });

  test("7e. the toast of a placed pin leaves the pane's title and its Close free, in a fight and out of one", async () => {
    await ops.send({ t: "encounter.end" }).catch(() => undefined);
    const card = dm.locator('[data-alert="turn"]').first();
    const pane = dm.getByRole("dialog", { name: "Edit pin" });
    for (const fights of [false, true]) {
      if (fights) await fight([goblins[0]!.id]);
      for (const [width, height] of [[844, 390], [620, 700], [1280, 800]] as const) {
        await setUp(dm, { width, height, scale: 1 });
        if (fights) await card.waitFor();
        await fit(dm);
        await pickTool(dm, "Pin");
        for (const cell of [{ x: 8, y: 2 }, { x: 15, y: 9 }, { x: 22, y: 3 }, { x: 15, y: 17 }]) {
          const what = `${width} x ${height}, ${fights ? "a fight, " : ""}a pin at ${cell.x}, ${cell.y}`;
          const p = await spot(dm, cell);
          await dm.mouse.click(p.x, p.y);
          await pane.waitFor();
          const toast = dm.locator("[data-toast]").filter({ hasText: "Saved." }).filter({ visible: true }).last();
          await toast.waitFor();
          await dm.waitForTimeout(300);
          const [t, on] = [await rectOf(toast), await rectOf(pane)];
          const close = await rectOf(pane.getByRole("button", { name: /^Close/ }));
          const meets = (r: Rect) => t.left < r.right && r.left < t.right && t.top < r.bottom && r.top < t.bottom;
          assert.ok(!meets({ ...on, bottom: close.bottom }), `${what}: ${JSON.stringify({ t, on, close })}`);
          if (fights && (await card.isVisible())) assert.ok(!meets(await rectOf(card)), `${what}: nor does it cover the turn card: ${JSON.stringify({ t, card: await rectOf(card) })}`);
          if (cell.x === 15 && cell.y === 9) await shots.take(dm, `framing-toast-by-pane-${width}${fights ? "-fight" : ""}`);
          await pane.getByRole("button", { name: /^Close/ }).click();
          await pane.waitFor({ state: "detached" });
          // The next tap at this place opens no old pin, and its toast is read from its own place as it comes.
          for (const id of Object.keys(dmSocket.state?.pins ?? {})) await ops.send({ t: "pin.remove", pinId: id });
          await waitFor("the toasts to go", async () => ((await dm.locator("[data-toast]").count()) === 0 ? true : null), 12_000);
        }
      }
    }
    await pickTool(dm, "Select");
  });

  test("7f. a pane on the map with less room than it needs keeps its title and its Close at its top as it scrolls, as a card and as a sheet", async () => {
    await ops.send({ t: "encounter.end" }).catch(() => undefined);
    const pane = dm.locator("[data-map-pane]");
    for (const [width, height] of [[1000, 420], [390, 460]] as const) {
      await setUp(dm, { width, height, scale: 1 });
      await fit(dm);
      await pickTool(dm, "Pin");
      const p = await spot(dm, { x: 15, y: 9 });
      await dm.mouse.click(p.x, p.y);
      await pane.waitFor();
      await dm.waitForTimeout(400);
      const close = pane.getByRole("button", { name: /^Close/ });
      const before = await rectOf(close);
      const scrolled = await pane.evaluate((el) => ((el.scrollTop = 1e6), el.scrollTop));
      assert.ok(scrolled > 20, `${width}: the pane scrolls: ${scrolled}`);
      near((await rectOf(close)).top, before.top, 1, `${width}: Close stays`);
      assert.equal(await close.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), true, `${width}: nothing lies over it`);
      const gap = await pane.evaluate((el) => el.querySelector("[data-sticky-header]")!.getBoundingClientRect().top - el.getBoundingClientRect().top);
      assert.ok(gap < 1.5, `${width}: nothing scrolls by over the title: ${gap}`);
      await shots.take(dm, `framing-pane-scrolled-${width}`);
      // What the browser brings into view from above stops under the header, step arrows and all.
      await pane.getByLabel("Linked page").evaluate((el) => el.scrollIntoView({ block: "nearest" }));
      const [list, head] = [await rectOf(pane.getByLabel("Linked page")), await rectOf(pane.locator("[data-sticky-header]"))];
      assert.ok(list.top >= head.bottom - 1, `${width}: Linked page under the header: ${JSON.stringify({ list, head })}`);
      for (const id of Object.keys(dmSocket.state?.pins ?? {})) await ops.send({ t: "pin.remove", pinId: id });
      await pane.waitFor({ state: "detached" });
    }
    await pickTool(dm, "Select");
  });

  test("7g. three whispers keep off a pane's title and Close too, and Dismiss all stands under them where it reaches no pane", async () => {
    await ops.send({ t: "encounter.end" }).catch(() => undefined);
    const pat = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(playerContext, server.origin) });
    const pane = dm.getByRole("dialog", { name: "Edit pin" });
    const all = dm.getByRole("button", { name: "Dismiss all", exact: true });
    const toasts = dm.locator("[data-toast]").filter({ visible: true });
    let stood = 0;
    try {
      for (const [width, height] of [[1280, 800], [844, 600], [620, 700]] as const) {
        await setUp(dm, { width, height, scale: 1 });
        await fit(dm);
        for (const cell of [{ x: 3, y: 3 }, { x: 8, y: 6 }, { x: 15, y: 10 }, { x: 24, y: 16 }]) {
          await pickTool(dm, "Pin");
          const p = await spot(dm, cell);
          await dm.mouse.click(p.x, p.y);
          await pane.waitFor();
          for (const text of ["Behind you, by the door!", "I hide.", "Can I take the long way round, past the well and the two guards?"]) await pat.send({ t: "log.whisper", to: [dmSocket.you!.memberId], text });
          await toasts.filter({ hasText: "Can I take" }).waitFor();
          await dm.waitForTimeout(300);
          const what = `${width} x ${height}, a pin at ${cell.x}, ${cell.y}`;
          const close = await rectOf(pane.getByRole("button", { name: /^Close/ }));
          const head = { ...(await rectOf(pane)), bottom: close.bottom };
          const meets = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          for (const toast of await toasts.all()) assert.ok(!meets(await rectOf(toast), head), `${what}: ${JSON.stringify({ toast: await rectOf(toast), head })}`);
          if (await all.isVisible()) {
            stood++;
            assert.ok(!meets(await rectOf(all), await rectOf(pane)), `${what}: Dismiss all lies over the pane`);
            if (stood === 1) await shots.take(dm, "framing-dismiss-all-by-pane");
            await dm.waitForTimeout(600);
            await all.click();
          }
          for (const id of Object.keys(dmSocket.state?.pins ?? {})) await ops.send({ t: "pin.remove", pinId: id });
          await pane.waitFor({ state: "detached" });
          await waitFor("the toasts to go", async () => ((await toasts.count()) === 0 ? true : null), 30_000);
        }
      }
    } finally {
      pat.close();
    }
    assert.ok(stood > 0, "Dismiss all stood beside a pane");
    await pickTool(dm, "Select");
  });

  test("8. Fit keeps clear of the cards, a card that goes moves nothing, and a turned screen with a sheet open fits again", async () => {
    await setUp(dm, { width: 1180, height: 820, scale: 1 });
    await fight([goblins[0]!.id]);
    const card = dm.locator('[data-alert="turn"]').first();
    await card.waitFor();
    await fit(dm);
    const right = await pagePoint(dm, { x: bounds().w, y: 0 });
    assert.ok(right.x <= (await rectOf(card)).left, "the whole map beside the card");
    await holds(dm, "the card's end is no reason to fit again", () => ops.send({ t: "encounter.end" }));

    await setUp(player, PHONE);
    await openPanel(player, "Chat");
    await fit(player);
    let mid = await middleOverSheet(player);
    let low = await pagePoint(player, { x: bounds().w / 2, y: bounds().h });
    assert.ok(low.y <= mid.foot + 0.5, `above the sheet: ${JSON.stringify({ low, mid })}`);
    await player.setViewportSize({ width: 844, height: 390 });
    await player.waitForTimeout(900);
    const o = await over(player);
    assert.ok(o.sheet, "the sheet stands at the right now");
    const side = await pagePoint(player, { x: bounds().w, y: 0 });
    assert.ok(side.x <= o.sheet.left + 0.5, `beside the sheet: ${JSON.stringify({ side, sheet: o.sheet })}`);
    await player.setViewportSize({ width: PHONE.width, height: PHONE.height });
    await player.waitForTimeout(900);
    mid = await middleOverSheet(player);
    low = await pagePoint(player, { x: bounds().w / 2, y: bounds().h });
    assert.ok(low.y <= mid.foot + 0.5, "upright again, above the sheet");
    await closeSheet(player, "Chat");
  });

  test("8b. under fog, a player's Fit shows what was revealed and a friend who stands on ground that was not", async () => {
    await setUp(player, PHONE);
    const bree = uuidv7();
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: true } });
    try {
      await ops.send({ t: "fog.reset", sceneId: run.sceneId, to: "hidden" });
      await ops.send({ t: "fog.live", sceneId: run.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 2, y: 2, w: 6, h: 6 } }] });
      // One of the party, as another player's character is: Pat's page has it, and the ground round it stays black.
      await ops.send({ t: "token.create", token: { id: bree, sceneId: run.sceneId, kind: "pc", name: "Bree", x: bounds().w - 3, y: 3, size: "medium", visibility: "all", disposition: "ally", partyVision: true, actor: { inline: srdActor("goblin-warrior") } } });
      await player.waitForTimeout(400);
      await fit(player);
      await shots.take(player, "framing-8b-fit-with-a-friend");
      const [at, o] = [await spot(player, { x: bounds().w - 3, y: 3 }), await over(player)];
      assert.ok(at.x > o.map.left && at.x < o.map.right && at.y > o.top && at.y < o.foot, `Bree is at ${at.x.toFixed(0)}, ${at.y.toFixed(0)}, off the map`);
    } finally {
      await ops.send({ t: "token.delete", tokenId: bree }).catch(() => undefined);
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: false } });
    }
  });

  test("8c. under fog, a player with no token of their own opens on what was revealed, however far off a friend stands", async () => {
    const bree = uuidv7();
    const owners = dmSocket.state!.characters[run.thorn.characterId]!.ownerIds;
    await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { ownerIds: [] } });
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: true } });
    try {
      await ops.send({ t: "fog.reset", sceneId: run.sceneId, to: "hidden" });
      await ops.send({ t: "fog.live", sceneId: run.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 2, y: 2, w: 6, h: 6 } }] });
      await ops.send({ t: "token.create", token: { id: bree, sceneId: run.sceneId, kind: "pc", name: "Bree", x: bounds().w - 3, y: 3, size: "medium", visibility: "all", disposition: "ally", partyVision: true, actor: { inline: srdActor("goblin-warrior") } } });
      await setUp(player, PHONE);
      await player.waitForTimeout(600);
      await shots.take(player, "framing-8c-opens-on-what-is-revealed");
      const [at, o] = [await spot(player, { x: 4, y: 4 }, 2), await over(player)];
      assert.ok(at.x > o.map.left && at.x < o.map.right && at.y > o.top && at.y < o.foot, `the middle of what was revealed is at ${at.x.toFixed(0)}, ${at.y.toFixed(0)}, off the map`);
    } finally {
      await ops.send({ t: "token.delete", tokenId: bree }).catch(() => undefined);
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: false } });
      await ops.send({ t: "character.update", characterId: run.thorn.characterId, patch: { ownerIds: owners } });
    }
  });

  test("9. Look here lands the DM's spot at the middle of the map a player's own panel leaves", async () => {
    await setUp(dm, { width: 1280, height: 800, scale: 1 });
    await setUp(player, PHONE);
    const opened = await restingCamera(player);
    await openPanel(player, "Chat");
    await pickTool(dm, "Ping");
    await pressOption(dm, "Ping", "Look here");
    const target = { x: 22, y: 5 };
    const p = await pagePoint(dm, target);
    await dm.mouse.click(p.x, p.y);
    await player.waitForTimeout(700);
    const mid = await middleOverSheet(player);
    const at = await pagePoint(player, target);
    near(at.x, mid.x, 3, "across");
    near(at.y, mid.y, 3, "down, over the Log");
    await shots.take(player, "framing-look-here-390-log");
    // A pause and its end draw the map anew, and repeat no old Look here.
    await closeSheet(player, "Chat");
    await fit(player);
    await ops.send({ t: "view.blackout", blackout: true });
    await player.getByText("The DM has paused the game.").first().waitFor();
    await ops.send({ t: "view.blackout", blackout: false });
    await player.locator(".konvajs-content").first().waitFor();
    await player.waitForTimeout(500);
    const again = await restingCamera(player);
    for (const k of ["x", "y", "scale"] as const) near(again[k], opened[k], 1, `the map as it opens, not on the old spot: ${k}`);
    await pressOption(dm, "Ping", "Look here");
    await pickTool(dm, "Select");
  });

  test("10. Bring everyone here sends the middle of what the DM's own panel leaves, and the panel alone moves nobody", async () => {
    await setUp(dm, PHONE);
    await setUp(player, { width: 1180, height: 820, scale: 1 });
    await zoomTo(dm, 40);
    await holds(player, "the DM's panel moves no player", () => openPanel(dm, "DM"));
    const mid = await middleOverSheet(dm);
    const box = await mapCanvasBox(dm);
    const cam = (await readCamera(dm))!;
    const ground = { x: (mid.x - box.x - cam.x) / cam.scale, y: (mid.y - box.y - cam.y) / cam.scale };
    await dm.getByRole("button", { name: "Bring everyone here" }).click();
    await player.waitForTimeout(600);
    const at = await pagePoint(player, ground);
    const o = await over(player);
    near(at.x, (o.map.left + o.map.right) / 2, 3, "across, the player's own middle");
    near(at.y, (o.top + o.foot) / 2, 3, "down");
    await closeSheet(dm, "DM");
  });

  test("11. Follow me sends as the DM's map moves: no panel, no arrival and no leaving pulls back a player who looked elsewhere", async () => {
    await setUp(dm, PHONE);
    await setUp(player, { width: 1180, height: 820, scale: 1 });
    await zoomTo(dm, 40);
    await followFrom(dm, true);
    await player.waitForTimeout(700);
    near((await readCamera(player))!.scale, (await readCamera(dm))!.scale, 0.5, "following");
    // Pat looks elsewhere.
    await player.mouse.move(500, 400);
    await player.mouse.wheel(0, 300);
    await player.waitForTimeout(300);
    await holds(player, "the DM's panel sends nothing", async () => {
      await openPanel(dm, "Chat");
      await closeSheet(dm, "Chat");
    });
    const second = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const joiner = await second.newPage();
    try {
      await holds(player, "nor does a table display or a page that opens", async () => {
        await second.addCookies(await player.context().cookies());
        await joiner.goto(`${server.origin}/r/${run.roomId}`);
        await joiner.getByRole("status", { name: "Connected" }).first().waitFor();
        await joiner.waitForTimeout(800);
      });
      near((await readCamera(joiner))!.scale, (await readCamera(dm))!.scale, 0.5, "the new page opens on the DM's place");
      await holds(player, "nor its leaving", () => second.close());
    } finally {
      await second.close().catch(() => undefined);
    }
    // The DM's own next move is what everyone follows.
    await dm.mouse.move(200, 400);
    await dm.mouse.wheel(0, -80);
    await player.waitForTimeout(700);
    near((await readCamera(player))!.scale, (await readCamera(dm))!.scale, 0.5, "the DM moved");
    await ops.send({ t: "view.follow", follow: false });
  });

  test("12. a phone's Token panel moves nothing as it opens and closes with nothing selected, and a fitted map is whole again once the token picked under it is let go", async () => {
    await setUp(dm, PHONE);
    await fit(dm);
    const fitted = (await readCamera(dm))!;
    const opensAndCloses = async (what: string) => {
      await holds(dm, `${what}: opening it`, () => openPanel(dm, "Token"));
      await holds(dm, `${what}: closing it`, () => closeSheet(dm, "Token"));
    };
    await opensAndCloses("a fitted map");
    // Pinched in: the zoom the DM chose stays theirs.
    await zoomTo(dm, 34);
    await opensAndCloses("a map the DM moved");
    // One tap picks a creature through the panel that asks for it.
    await fit(dm);
    await openPanel(dm, "Token");
    const mid = await middleOverSheet(dm);
    const p = await spot(dm, goblins[1]!);
    assert.ok(p.y > mid.top && p.y < mid.foot, `Raider 2 shows over the panel: ${JSON.stringify({ p, mid })}`);
    await dm.mouse.click(p.x, p.y);
    await dm.locator('section[aria-label="Token"]').getByText("Raider 2").first().waitFor();
    await holds(dm, "closing it, with a token selected", () => closeSheet(dm, "Token"));
    await dm.keyboard.press("Escape");
    await dm.waitForTimeout(400);
    assert.deepEqual(await readCamera(dm), fitted, "the whole map again");
  });

  test("13. on a phone, Find my token lands clear of a roll card at the screen's foot", async () => {
    await setUp(player, PHONE);
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
    const card = player.getByRole("dialog", { name: "The DM asks for a roll" });
    await card.waitFor();
    await player.getByRole("button", { name: "Find my token" }).click();
    await player.waitForTimeout(500);
    const at = await spot(player, run.thorn);
    const c = await rectOf(card);
    const o = await over(player);
    assert.ok(at.y + 16 < c.top, `over the card: ${JSON.stringify({ at, c })}`);
    assert.ok(at.y - 16 > o.top);
    await shots.take(player, "framing-find-390-roll-card");
    await ops.send({ t: "roll.close", rollIds: [id] });
    await barFrame(player).getByRole("button", { name: "Close", exact: true }).click().catch(() => undefined);
  });

  test("14. in Isometric, an Outliner row lands the token's ring in the middle of the clear map", async () => {
    await setUp(dm, LAPTOP_200);
    await dm.getByRole("button", { name: /^View: / }).click();
    await dm.getByRole("radio", { name: "Isometric" }).first().check();
    await dm.keyboard.press("Escape");
    await dm.getByRole("button", { name: "View: Isometric" }).waitFor();
    await openPanel(dm, "Outliner");
    await outlinerRow(dm.locator('section[aria-label="Outliner"]'), /^Raider 1/).click();
    const bar = barFrame(dm);
    await bar.waitFor();
    await dm.waitForTimeout(500);
    // The ring lies on the ground, under the standee, on the board that shows.
    const cam = await dm.evaluate(() => {
      type Main = { x(): number; y(): number; scaleX(): number; width(): number; visible(): boolean; listening(): boolean; container(): { getBoundingClientRect(): { left: number; top: number } } };
      const stage = (globalThis as unknown as { Konva: { stages: Main[] } }).Konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening())!;
      const box = stage.container().getBoundingClientRect();
      return { x: box.left + stage.x(), y: box.top + stage.y(), scale: stage.scaleX() };
    });
    const ring = toView(isometric(0), { x: goblins[0]!.x + 0.5, y: goblins[0]!.y + 0.5 });
    const at = { x: cam.x + ring.x * cam.scale, y: cam.y + ring.y * cam.scale };
    const window = await rectOf(bar);
    const o = await over(dm);
    near(at.x, (o.map.left + window.left) / 2, 12, "across");
    near(at.y, (o.top + o.foot) / 2, 4, "down");
    await shots.take(dm, "framing-outliner-isometric-1440-200");
    await bar.getByRole("button", { name: "Close", exact: true }).click();
    await dm.getByRole("button", { name: "View: Isometric" }).click();
    await dm.getByRole("radio", { name: "Top-down" }).first().check();
    await dm.keyboard.press("Escape");
  });

  test("15. on a phone held sideways, a death save card and a toast that come together with no room for both come to rest, the card clear of the toast", async () => {
    const moss = { id: uuidv7(), characterId: uuidv7() };
    const { ownerIds, actor } = dmSocket.state!.characters[run.thorn.characterId]!;
    await ops.send({ t: "character.create", character: { id: moss.characterId, name: "Moss", size: "medium", ownerIds, actor } });
    await ops.send({ t: "token.create", token: { id: moss.id, sceneId: run.sceneId, size: "medium", kind: "pc", name: "Moss", x: run.thorn.x + 2, y: run.thorn.y, visibility: "all", disposition: "ally", actor: { ref: moss.characterId } } });
    const max = actor.hp.max;
    const hp = (kind: "damage" | "heal") => ops.send({ t: "actor.hp", target: { characterId: run.thorn.characterId }, change: { kind, amount: max } });
    const drawn = async () => {
      const read = (selector: string) => player.locator(selector).evaluateAll((all) => all.map((el) => (el as unknown as { getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; height: number } }).getBoundingClientRect()).filter((r) => r.height > 2).map((r) => [r.left, r.top, r.right, r.bottom].map(Math.round)));
      return { toasts: await read("[data-toast]"), cards: await read("[data-alert]") };
    };
    try {
      for (const view of [{ width: 568, height: 320, scale: 1 }, { width: 667, height: 375, scale: 1 }, { width: 480, height: 320, scale: 1.3 }, { width: 390, height: 844, scale: 1 }]) {
        const at = `${view.width} x ${view.height} at ${view.scale * 100}%`;
        await setUp(player, view);
        await fight([moss.id, run.thorn.id]);
        await hp("damage");
        const down = player.locator("[data-rvtt-life-notice]").first();
        await down.getByRole("button", { name: "OK" }).click();
        await down.waitFor({ state: "detached" });
        await nextTurn();
        await player.locator("[data-toast]").filter({ hasText: "Moss's turn is over." }).first().waitFor();
        await player.waitForTimeout(500);
        assert.equal(await player.getByText("Something went wrong in the room.").count(), 0, `${at}: the room stopped`);
        const once = await drawn();
        await player.waitForTimeout(300);
        assert.deepEqual(await drawn(), once, `${at}: the cards or the toast still move`);
        assert.ok(once.toasts.length > 0, `${at}: no toast is left to clear`);
        for (const t of once.toasts) for (const c of once.cards) assert.ok(t[2]! <= c[0]! || c[2]! <= t[0]! || t[3]! <= c[1]! || c[3]! <= t[1]!, `${at}: the toast ${t} covers the card ${c}`);
        await shots.take(player, `framing-death-save-and-toast-${view.width}x${view.height}-${view.scale * 100}`);
        await ops.send({ t: "encounter.end" });
        await hp("heal");
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => undefined);
      await hp("heal").catch(() => undefined);
      await ops.send({ t: "token.delete", tokenId: moss.id });
      await ops.send({ t: "character.delete", characterId: moss.characterId }).catch(() => undefined);
    }
  });

  test("16. on a fitted map the token window's shift is only lent: the whole map is back as the window closes, each window's shift counts from the fit, and Multi-select starts from it", async () => {
    await setUp(dm, DESK);
    const edge = await putAt(goblins[0]!.id, { x: bounds().w - 1, y: 10 });
    const low = await putAt(goblins[2]!.id, { x: bounds().w - 3, y: bounds().h - 2 });
    const left = await putAt(run.thorn.id, { x: 0, y: 10 });
    await fit(dm);
    const fitted = (await readCamera(dm))!;
    const bar = barFrame(dm);
    const tap = async (cell: Cell) => {
      const p = await spot(dm, cell);
      await dm.mouse.click(p.x, p.y);
      await bar.waitFor();
      await dm.waitForTimeout(400);
      return (await readCamera(dm))!;
    };
    const close = async () => {
      await bar.getByRole("button", { name: "Close", exact: true }).click();
      await bar.waitFor({ state: "detached" });
      await dm.waitForTimeout(300);
    };
    const lent = await tap(edge);
    assert.ok(lent.x < fitted.x - 100, `the window moved the map: ${JSON.stringify({ fitted, lent })}`);
    const window = await rectOf(bar);
    assert.ok((await spot(dm, edge)).x < window.left, "its token shows beside it");
    await close();
    assert.deepEqual(await readCamera(dm), fitted, "the whole map again");
    await shots.take(dm, "framing-lent-closed-1440-100");

    // One window after another: each counts from the fit, and one that needs no shift stands on it.
    await tap(edge);
    const second = await tap(low);
    const right = await pagePoint(dm, { x: low.x + 2, y: low.y });
    near(right.x, (await rectOf(bar)).left - 8, 2, "a cell of room beside the second, and no more");
    assert.ok(second.x > lent.x, `not one shift on top of the other: ${JSON.stringify({ lent, second })}`);
    assert.deepEqual(await tap({ x: goblins[1]!.x, y: goblins[1]!.y }), fitted, "a token that shows needs none");
    await tap(edge);
    await (await barControl(bar, "Multi-select")).click();
    await dm.waitForTimeout(400);
    // Its own line of options takes some height, which a fitted map makes room for.
    near((await readCamera(dm))!.scale, fitted.scale, 1, "Multi-select starts on the fitted map");
    for (const cell of [left, low]) {
      const at = await spot(dm, cell);
      assert.ok(at.x > 0 && at.y > 52 && at.y < 840, `in view for the next tap: ${JSON.stringify({ cell, at })}`);
    }

    // On an upright phone the strip stays over the map's foot, so there Multi-select moves nothing.
    await setUp(dm, PHONE);
    await fit(dm);
    const upright = (await readCamera(dm))!;
    await tap(goblins[1]!);
    await bar.getByRole("button", { name: "Expand" }).first().click();
    await dm.waitForTimeout(400);
    const raised = (await readCamera(dm))!;
    assert.ok(raised.y < upright.y - 20, `the expanded bar moved the map up: ${JSON.stringify({ upright, raised })}`);
    await (await barControl(bar, "Multi-select")).click();
    await dm.waitForTimeout(500);
    assert.deepEqual(await readCamera(dm), raised, "Multi-select under the strip");
    await dm.keyboard.press("Escape");
    await dm.keyboard.press("Escape");
    await dm.waitForTimeout(500);
    assert.deepEqual(await readCamera(dm), upright, "the whole map again");

    // A drag of the token, which hides the window for as long, gives nothing back.
    await setUp(dm, DESK);
    await fit(dm);
    const whole = (await readCamera(dm))!;
    const held = await tap(edge);
    const grab = await spot(dm, edge);
    await dm.mouse.move(grab.x, grab.y);
    await dm.mouse.down();
    await dm.mouse.move(grab.x - 30, grab.y + 40, { steps: 4 });
    await dm.waitForTimeout(400);
    assert.deepEqual(await readCamera(dm), held, "during the drag");
    await dm.mouse.up();
    await dm.waitForTimeout(500);
    assert.deepEqual(await readCamera(dm), held, "after the drop");
    await close();
    assert.deepEqual(await readCamera(dm), whole);
    await putAt(goblins[0]!.id, edge);

    // One held still first, which opens its window under the press, moves the map neither then nor as it is put down.
    await dm.waitForTimeout(300);
    const still = await spot(dm, edge);
    await dm.mouse.move(still.x, still.y);
    await dm.mouse.down();
    await bar.waitFor();
    await dm.waitForTimeout(300);
    assert.deepEqual(await readCamera(dm), whole, "under the press");
    await dm.mouse.move(still.x - 30, still.y + 40, { steps: 4 });
    await dm.waitForTimeout(200);
    await dm.mouse.up();
    await bar.waitFor();
    await dm.waitForTimeout(500);
    assert.deepEqual(await readCamera(dm), whole, "after the drop of a token held first");
    await close();
    await putAt(goblins[0]!.id, edge);

    // The viewer's own pan ends the loan.
    await setUp(dm, DESK);
    await fit(dm);
    await tap(edge);
    const from = await pagePoint(dm, { x: 12, y: 16 });
    await dm.mouse.move(from.x, from.y);
    await dm.mouse.down();
    await dm.mouse.move(from.x + 40, from.y - 30, { steps: 4 });
    await dm.mouse.up();
    await dm.waitForTimeout(200);
    const panned = (await readCamera(dm))!;
    // The tap off that ends a pan closes nothing, so the window is still there to close.
    if ((await bar.count()) > 0) await close();
    assert.deepEqual(await readCamera(dm), panned, "the map stays where the viewer put it");
    // Even one that comes back to the very spot it left.
    await setUp(dm, DESK);
    await fit(dm);
    const loan = await tap(edge);
    const start = await pagePoint(dm, { x: 12, y: 16 });
    await dm.mouse.move(start.x, start.y);
    await dm.mouse.down();
    await dm.mouse.move(start.x + 40, start.y - 30, { steps: 4 });
    await dm.waitForTimeout(100);
    assert.notDeepEqual(await readCamera(dm), loan, "the pan moved the map");
    await dm.mouse.move(start.x, start.y, { steps: 4 });
    await dm.mouse.up();
    await dm.waitForTimeout(200);
    const back = (await readCamera(dm))!;
    near(back.x, loan.x, 0.01, "back where it was");
    if ((await bar.count()) > 0) await close();
    assert.deepEqual(await readCamera(dm), back, "and there it stays");
    // So does one they had moved before the tap: its shift stays, as it was asked for.
    const shifted = await tap(edge);
    await close();
    assert.deepEqual(await readCamera(dm), shifted);
  });

  test("17. Follow me sends nothing for what the DM's own screen does to the map: the side panel, and a token window opening and closing", async () => {
    const edge = await putAt(goblins[0]!.id, { x: bounds().w - 1, y: 10 });
    await setUp(player, { width: 1180, height: 820, scale: 1 });
    const looksElsewhere = async () => {
      await player.waitForTimeout(900);
      await player.mouse.move(500, 400);
      await player.mouse.wheel(0, 300);
      await player.waitForTimeout(300);
    };
    /** The DM's map must move here, or the step shows nothing. */
    const moves = async (what: string, act: () => Promise<unknown>) => {
      const before = await readCamera(dm);
      await holds(player, what, act);
      assert.notDeepEqual(await readCamera(dm), before, `${what}: the DM's map never moved`);
    };
    try {
      await ops.send({ t: "view.follow", follow: true });
      await setUp(dm, DESK);
      await fit(dm);
      await looksElsewhere();
      const bar = barFrame(dm);
      const p = await spot(dm, edge);
      await moves("a token window", async () => {
        await dm.mouse.click(p.x, p.y);
        await bar.waitFor();
      });
      await moves("its closing", () => bar.getByRole("button", { name: "Close", exact: true }).click());
      await moves("the side panel, on a fitted map", () => dm.getByRole("button", { name: "Hide panels" }).click());
      await zoomTo(dm, 60);
      await looksElsewhere();
      await moves("the side panel, on a map the DM moved", () => dm.getByRole("button", { name: "Panels", exact: true }).first().click());
      // The DM's own next move is what everyone follows.
      const own = await pagePoint(dm, { x: 12, y: 8 });
      await dm.mouse.move(own.x, own.y);
      await dm.mouse.wheel(0, -80);
      await player.waitForTimeout(700);
      near((await readCamera(player))!.scale, (await readCamera(dm))!.scale, 0.5, "the DM moved");
    } finally {
      await ops.send({ t: "view.follow", follow: false });
    }
  });

  test("18. Look here waits for a hand on the map: it runs as a press that moved nothing lifts, and a pan keeps the map where it went", async () => {
    await setUp(dm, { width: 1280, height: 800, scale: 1 });
    await setUp(player, { width: 1180, height: 820, scale: 1 });
    await zoomTo(player, 40);
    await pickTool(dm, "Ping");
    await pressOption(dm, "Ping", "Look here");
    const look = async (target: Cell) => {
      const p = await pagePoint(dm, target);
      await dm.mouse.click(p.x, p.y);
      await player.waitForTimeout(500);
    };
    // Empty map under the player's hand.
    await player.mouse.move(420, 620);
    await player.mouse.down();
    const pressed = await readCamera(player);
    await look({ x: 25, y: 3 });
    assert.deepEqual(await readCamera(player), pressed, "nothing moves under a press");
    await player.mouse.up();
    await player.waitForTimeout(300);
    const looked = (await readCamera(player))!;
    assert.notDeepEqual(looked, pressed, "the DM's spot, as the press lifts");
    await player.mouse.down();
    await player.mouse.move(460, 600, { steps: 4 });
    await player.waitForTimeout(100);
    const panned = (await readCamera(player))!;
    near(panned.x, looked.x + 40, 1, "the pan");
    await pressOption(dm, "Ping", "Look here");
    await look({ x: 3, y: 17 });
    assert.deepEqual(await readCamera(player), panned, "a pan under way");
    await player.mouse.up();
    await player.waitForTimeout(300);
    assert.deepEqual(await readCamera(player), panned, "and once it ends");
    await pickTool(dm, "Select");
  });

  test("19. a turn card first drawn as an upright phone's row opens on that phone turned sideways, where it fits", async () => {
    await setUp(dm, PHONE);
    await fight([goblins[0]!.id, goblins[1]!.id]);
    const card = dm.locator('[data-alert="turn"]').first();
    await card.waitFor();
    await dm.waitForTimeout(500);
    const row = await rectOf(card);
    assert.ok(row.bottom - row.top <= 60, `the row: ${JSON.stringify(row)}`);
    await dm.setViewportSize({ width: 844, height: 390 });
    await dm.waitForTimeout(900);
    const open = await rectOf(card);
    assert.ok(open.bottom - open.top > 100, `open: ${JSON.stringify(open)}`);
    await shots.take(dm, "framing-turn-card-turned-844x390");
  });

  test("20. a turn band that comes while a finger is on a fitted map fits it again as the finger lifts, and not under it", async () => {
    // Held sideways, where the map is as tall as the bars let it be.
    await setUp(dm, { width: 844, height: 390, scale: 1 });
    await fit(dm);
    const fitted = (await readCamera(dm))!;
    const p = await pagePoint(dm, { x: 12, y: 16 });
    await dm.mouse.move(p.x, p.y);
    await dm.mouse.down();
    await fight([goblins[0]!.id, goblins[1]!.id]);
    await dm.waitForTimeout(700);
    assert.deepEqual(await readCamera(dm), fitted, "under the finger");
    await dm.mouse.up();
    await dm.waitForTimeout(500);
    const after = (await readCamera(dm))!;
    assert.notDeepEqual(after, fitted, "fitted again under the band");
    // The same press that pans keeps the map where it went.
    await reset();
    await dm.waitForTimeout(700);
    await fit(dm);
    await dm.mouse.move(p.x, p.y);
    await dm.mouse.down();
    await dm.mouse.move(p.x + 20, p.y - 40, { steps: 4 });
    await dm.waitForTimeout(200);
    const panned = await readCamera(dm);
    await fight([goblins[0]!.id, goblins[1]!.id]);
    await dm.waitForTimeout(700);
    await dm.mouse.up();
    await dm.waitForTimeout(500);
    assert.deepEqual(await readCamera(dm), panned, "where the finger put it");
  });

  test("21. on a small phone, whose open sheet leaves about 100 px of map, Find my token still shows the token there and not under the sheet", async () => {
    for (const { fights, ...view } of [
      { width: 320, height: 568, scale: 1, fights: true },
      { width: 320, height: 568, scale: 1.3, fights: false },
      { width: 375, height: 667, scale: 1.3, fights: true },
      { width: 375, height: 667, scale: 1.3, fights: false },
      { width: 390, height: 664, scale: 1.3, fights: true },
    ]) {
      const at = `${view.width} x ${view.height} at ${view.scale * 100}%${fights ? " in a fight" : ""}`;
      await setUp(player, view);
      if (fights) await fight([goblins[0]!.id, run.thorn.id]);
      await openPanel(player, "Chat");
      const { sheet, map } = await over(player);
      assert.ok(sheet && sheet.right - sheet.left > map.right - map.left - 1, `${at}: a sheet at the foot`);
      const edge = sheet.top;
      await player.getByRole("button", { name: "Find my token" }).click();
      await player.waitForTimeout(400);
      const cell = (await readCamera(player))!.scale;
      near(cell, 33 * view.scale, 0.01, `${at}: a cell easy to see`);
      const p = await spot(player, run.thorn);
      const half = cell / 2 - 2;
      const seen = await player.evaluate(
        (points) => points.map(([x, y]) => document.elementFromPoint(x!, y!)?.tagName),
        [[p.x, p.y], [p.x - half, p.y - half], [p.x + half, p.y - half], [p.x - half, p.y + half], [p.x + half, p.y + half]],
      );
      assert.deepEqual(seen, Array(5).fill("CANVAS"), `${at}: nothing stands over the token: ${JSON.stringify({ p, cell, edge })}`);
      assert.ok(p.y + cell / 2 < edge, `${at}: over the sheet`);
      await shots.take(player, `framing-find-${view.width}x${view.height}-${view.scale * 100}${fights ? "-fight" : ""}`);
      await closeSheet(player, "Chat");
      await ops.send({ t: "encounter.end" }).catch(() => undefined);
    }
  });

  test("22. a DM's page that reloads or opens moves nobody, a player who joins after it still starts where the others are, and of two DM's pages the one that turns Follow me on sends its view", async () => {
    await setUp(dm, PHONE);
    await setUp(player, { width: 1180, height: 820, scale: 1 });
    await zoomTo(dm, 60);
    const looksElsewhere = async () => {
      await player.mouse.move(500, 400);
      await player.mouse.wheel(0, 300);
      await player.waitForTimeout(300);
    };
    const others: { close(): Promise<void> }[] = [];
    try {
      await followFrom(dm, true);
      await player.waitForTimeout(700);
      const { scale } = (await readCamera(dm))!;
      near((await readCamera(player))!.scale, scale, 0.5, "following");
      await looksElsewhere();
      await holds(player, "the DM's page reloads", async () => {
        await dm.reload();
        await dm.getByRole("status", { name: "Connected" }).first().waitFor();
        await dm.waitForTimeout(1000);
      });
      assert.ok(Math.abs((await readCamera(dm))!.scale - scale) > 10, "the reload came back to a fit, which would show if it were sent");

      const joins = await browser.newContext({ viewport: { width: 1000, height: 700 } });
      others.push(joins);
      await joins.addCookies(await player.context().cookies());
      const joiner = await joins.newPage();
      await joiner.goto(`${server.origin}/r/${run.roomId}`);
      await joiner.getByRole("status", { name: "Connected" }).first().waitFor();
      await joiner.waitForTimeout(800);
      near((await readCamera(joiner))!.scale, scale, 0.5, "where the DM last took the others");

      const opens = await browser.newContext({ viewport: { width: 1000, height: 700 } });
      others.push(opens);
      await opens.addCookies(await dm.context().cookies());
      const second = await opens.newPage();
      await holds(player, "another page of the DM's opens", async () => {
        await second.goto(`${server.origin}/r/${run.roomId}`);
        await second.getByRole("status", { name: "Connected" }).first().waitFor();
        await second.waitForTimeout(1000);
      });
      await zoomTo(dm, 60);
      await zoomTo(second, 25);
      // Each page turns it on in turn, the other's map standing elsewhere.
      await followFrom(dm, false);
      await looksElsewhere();
      await followFrom(dm, true);
      await player.waitForTimeout(700);
      near((await readCamera(player))!.scale, (await readCamera(dm))!.scale, 0.5, "the view of the page that was pressed");
      await followFrom(dm, false);
      await looksElsewhere();
      await openSideTab(second, "DM");
      await second.getByRole("tabpanel").getByRole("switch", { name: /^Follow me/ }).click();
      await waitFor("Follow me on", () => dmSocket.state?.meta.view.follow || null);
      await player.waitForTimeout(700);
      near((await readCamera(player))!.scale, (await readCamera(second))!.scale, 0.5, "and of the other one, pressed there");
    } finally {
      for (const c of others) await c.close();
      await ops.send({ t: "view.follow", follow: false });
    }
  });

  test("23. a turn that comes in the middle of a wheel's zoom moves nothing, and one that comes as it ends brings its creature once the zoom has rested", async () => {
    await turnFollow(true);
    try {
      await setUp(dm, DESK);
      await fight([goblins[0]!.id, goblins[1]!.id, goblins[2]!.id]);
      await dm.waitForTimeout(500);
      const hand = await pagePoint(dm, { x: 6, y: 8 });
      await zoomTo(dm, 60, hand);
      // Both far off the screen.
      const off = await putAt(goblins[1]!.id, { x: bounds().w - 2, y: bounds().h - 2 });
      const last = await putAt(goblins[2]!.id, { x: bounds().w - 4, y: bounds().h - 2 });
      const box = await mapCanvasBox(dm);
      const under = async () => {
        const cam = (await readCamera(dm))!;
        return { x: (hand.x - box.x - cam.x) / cam.scale, y: (hand.y - box.y - cam.y) / cam.scale };
      };
      const shows = async (cell: Cell) => {
        const at = await spot(dm, cell);
        return at.x > box.x && at.x < box.x + box.width && at.y > box.y && at.y < box.y + box.height;
      };
      const held = await under();
      assert.equal(await shows(off), false);
      for (let i = 0; i < 10; i++) {
        await dm.mouse.wheel(0, -8);
        if (i === 3) void nextTurn();
        await dm.waitForTimeout(50);
        const at = await under();
        near(at.x, held.x, 0.05, `across, step ${i}: the zoom keeps the spot under the pointer`);
        near(at.y, held.y, 0.05, `down, step ${i}`);
      }
      await dm.waitForTimeout(600);
      near((await under()).x, held.x, 0.05, "and the map stays where the zoom left it");
      assert.equal(await shows(last), false);
      await dm.mouse.wheel(0, -8);
      await nextTurn();
      await dm.waitForTimeout(700);
      assert.equal(await shows(last), true, "the next turn's creature, once the zoom has rested");
      // The wheel turned on at the zoom's limit changes nothing, so the turn that comes meanwhile is not the viewer's to end.
      const first = await putAt(goblins[0]!.id, { x: 1, y: 1 });
      const scale = async () => (await readCamera(dm))!.scale;
      for (let i = 0; i < 40 && (await scale()) < MAX_SCALE; i++) {
        await dm.mouse.wheel(0, -100);
        await dm.waitForTimeout(40);
      }
      assert.equal(await scale(), MAX_SCALE);
      await dm.waitForTimeout(500);
      const still = await readCamera(dm);
      assert.equal(await shows(first), false);
      for (let i = 0; i < 10; i++) {
        await dm.mouse.wheel(0, -8);
        if (i === 3) void nextTurn();
        await dm.waitForTimeout(50);
      }
      assert.deepEqual(await readCamera(dm), still, "nothing moves while the wheel turns");
      await dm.waitForTimeout(600);
      assert.equal(await shows(first), true, "the creature whose turn came, once the wheel has rested");
    } finally {
      await turnFollow(false);
    }
  });

  test("24. nothing went wrong in the browsers", async () => {
    await sidePanelChoice(dm, null);
    assertNoConsoleErrors();
  });
});
