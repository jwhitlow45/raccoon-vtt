import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { after, before, describe, test } from "node:test";
import { type BrowserContext, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import { CRITICAL_SPENT } from "#shared/criticals.ts";
import { FORMULA_ERRORS } from "#shared/dice/formula.ts";
import { keptD20 } from "#shared/dice/roll.ts";
import type { DiceRoll } from "#shared/model.ts";
import { applyHp, barControl, ConsoleWatch, diceFoldsOpen, openSideTab, pressFit, reopenRoom, sideTabName, sleep, SocketWatch, tapCell, waitFor } from "./harness.ts";
import { nextRoll, nextRollOf } from "./helpers/nextRoll.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup, previewAs, foldPart } from "./helpers/groups.ts";
import { dismissNextStep } from "./helpers/nextStep.ts";
import { PRESS_AGAIN_MS } from "../client/lib/pressAgain.ts";
import { chipsReady, pressSettled } from "./helpers/pressAgain.ts";
import { browser, closeAll, closeDiceRoom, createDiceRoom, type DiceLine, diceLines, diceReady, dm, dmConsole, dmContext, dmSocket, field, headerOf, js, landedFace, makeThorn, needsWebGL, openBrowsers, openDicePhone, ops, PHONE, player, playerConsole, playerContext, playerSocket, rollWithEnter, run, seen, server, settled, shots, sideways, stageHook, THORN_ACTOR, THORN_STATS, watched, watchThrow } from "./diceRoom.ts";

/**
 * Dice on the server (docs/design/design-v1-dice.md 13), on the real server serving
 * the production build: a player rolls 2d6+3 on a phone and the DM's
 * computer shows the same dice, as a toast while its Dice panel is closed,
 * a DM's free formula starts in the open and, hidden with one tap, reads
 * "rolled in secret" for the player, a roll
 * survives a reload, Enter and Up in the field, Advantage taken by one tap
 * and pressed again before it lands, at 375 x 667 at 100% and 130% the
 * sticky line, the field and the choices in view, Dice in the bottom
 * one of two panels, rolling there and counting as on screen, and a roll
 * of 100 dice keeping the sticky line to one line on a phone, and Roll
 * waiting in the DM's view as a player. Then Pat's Thorn with a stat block
 * (docs/design/design-v1-dice-ui.md): a weapon row's controls on one line at
 * 390 px, a result in the header line and never in its row, a save
 * spell's DC in its row, the header line inside its column at 100% and
 * 130%, and an answer's line with no Again. Last, the two faults the
 * project owner met on an iPhone: a roll option's words run past its
 * button (the Aboleth's group save), and the header line cut through a
 * die (a long critical damage with three riders), each at 390 x 844 at
 * 100% and 130%, and the header line at 320 x 568 at 130% as well.
 *
 * Then the roll animation (docs/design/design-v1-roll-animation.md 10), its steps
 * labeled `ra-`: Pat's own roll throws dice that land on the result, and
 * reduced motion, no WebGL, Low power, the switch, a tap during a throw,
 * the tracker's Roll, a secret roll, the DM's toast of Pat's attack, a
 * small phone and a roll still in the air as its sheet closes, by a tap or
 * by Escape, each do as the design says. The browser draws WebGL in
 * software (SwiftShader), as CI has no GPU, and the steps that measure the
 * header line do so once the dice have gone.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus twenty, one file after
 * another as the others. The other environment variables are the smoke
 * run's (smoke.e2e.ts).
 */

/** The dice land this long after the answer (client/features/dice/throw/store.ts). */
const LAND_MS = 1000;

/** Flame Tongue's long name and three riders: a critical hit with all three makes the longest header line a weapon can. */
const LONG_WEAPON = {
  id: "r-dawn",
  name: "Flame Tongue Greatsword of the Burning Dawn",
  kind: "weapon",
  ability: "str",
  attack: { prof: true, bonus: 1 },
  dice: [
    { formula: "2d6", type: "slashing", mod: true },
    { formula: "2d6", type: "fire", optional: true, name: "Flame Tongue" },
    { formula: "2d8", type: "radiant", optional: true, name: "Divine Smite" },
    { formula: "1d6", type: "force", optional: true, name: "Hunter's Mark" },
  ],
};

/**
 * What runs past its box in the roll options: a button whose words are
 * wider than it, a part of a button outside it, or a button outside the
 * options' column. Empty when nothing does.
 */
function overflowing(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    type Box = { left: number; right: number; width: number };
    type El = { getBoundingClientRect(): Box; scrollWidth: number; clientWidth: number; querySelectorAll(s: string): ArrayLike<El>; getAttribute(n: string): string | null; textContent: string | null };
    // The empty room in a sign's picture hangs past the padding on purpose (components/kinds/signs.ts atTheEnd), and is no word.
    const hang = (button: El) => {
      const sign = Array.from(button.querySelectorAll("svg")).at(-1);
      return sign ? Math.max(0, -parseFloat((globalThis as unknown as { getComputedStyle(el: El): { marginInlineEnd: string } }).getComputedStyle(sign).marginInlineEnd) || 0) : 0;
    };
    const column = (root as unknown as El).getBoundingClientRect();
    const out: string[] = [];
    for (const button of Array.from((root as unknown as El).querySelectorAll("button"))) {
      const box = button.getBoundingClientRect();
      if (box.width === 0) continue;
      const name = button.getAttribute("aria-label") ?? button.textContent ?? "";
      if (button.scrollWidth > button.clientWidth + 1 + hang(button)) out.push(`${name}: its words are ${button.scrollWidth} px in ${button.clientWidth}`);
      if (box.left < column.left - 1 || box.right > column.right + 1) out.push(`${name}: outside the column`);
      for (const part of Array.from(button.querySelectorAll("span"))) {
        const r = part.getBoundingClientRect();
        if (r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1)) out.push(`${name}: "${part.textContent}" outside its button`);
      }
    }
    return out;
  });
}

/**
 * The header line's faults. Each piece of words or die is judged by every
 * box above it that clips: it shows whole, or it is gone whole, never cut
 * through. Words may also end in their own "…" (the label). A die gone
 * needs a whole "+N" for it while the label shows, as the label goes
 * before it (Roller.tsx ResultRest), and each of `keep` must show whole.
 * Empty when it holds.
 */
function headerFaults(line: Locator, keep: string[]): Promise<string[]> {
  return line.evaluate((root, keep) => {
    type Box = { left: number; right: number; top: number; bottom: number; width: number };
    type El = {
      getBoundingClientRect(): Box;
      scrollWidth: number;
      clientWidth: number;
      parentElement: El | null;
      childNodes: ArrayLike<{ nodeType: number; textContent: string | null }>;
      textContent: string | null;
      closest(s: string): El | null;
      matches(s: string): boolean;
      querySelectorAll(s: string): ArrayLike<El>;
      ownerDocument: { defaultView: { getComputedStyle(e: El): { overflowX: string; textOverflow: string } } };
    };
    const r = root as unknown as El;
    const style = (el: El) => el.ownerDocument.defaultView.getComputedStyle(el);
    const seen = (el: El): "whole" | "gone" | "cut" => {
      const b = el.getBoundingClientRect();
      let whole = true;
      for (let p = el.parentElement; p && p !== r.parentElement; p = p.parentElement) {
        if (style(p).overflowX === "visible") continue;
        const c = p.getBoundingClientRect();
        if (b.right <= c.left + 0.5 || b.left >= c.right - 0.5 || b.bottom <= c.top + 0.5 || b.top >= c.bottom - 0.5) return "gone";
        if (b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5) whole = false;
      }
      return whole ? "whole" : "cut";
    };
    const out: string[] = [];
    const shown = new Set<string>();
    let gone = 0;
    let label = false;
    for (const el of Array.from(r.querySelectorAll("*"))) {
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim();
      // A screen reader's words, drawn 1 px square, are not on the line.
      if (own === "" || el.closest('[role="status"]') || el.getBoundingClientRect().width < 2) continue;
      const words = (el.textContent ?? "").trim();
      const v = seen(el);
      if (v === "cut") out.push(`"${words}" is cut through`);
      if (v === "whole" && el.scrollWidth > el.clientWidth + 1 && style(el).textOverflow !== "ellipsis") out.push(`"${words}" runs past its own box`);
      if (v === "whole") shown.add(words);
      if (v === "whole" && style(el).textOverflow === "ellipsis") label = true;
      if (v === "gone" && el.matches("[data-face]")) gone++;
    }
    if (gone > 0 && label && !shown.has(`+${gone}`)) out.push(`${gone} dice are gone with no whole "+${gone}"`);
    for (const words of keep) if (!shown.has(words)) out.push(`"${words}" does not show whole`);
    return out;
  }, keep);
}

/** Thorn's roll options in the phone's Dice sheet. */
function thornRolls(page: Page): Locator {
  return page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]').getByRole("region", { name: "Rolls for Thorn" });
}

/** A named roll's row, from one of its controls: the header line, then the controls line. */
function namedRow(control: Locator): Locator {
  return control.locator("xpath=ancestor::*[@data-named-roll][1]");
}

/** Whether a box lies whole inside the window. */
async function inView(page: Page, selector: string): Promise<boolean> {
  const box = await page.locator(selector).first().boundingBox();
  const viewport = page.viewportSize();
  return box !== null && viewport !== null && box.y >= 0 && box.x >= 0 && box.y + box.height <= viewport.height && box.x + box.width <= viewport.width;
}

/** Rolls with Enter, as `rollWithEnter`, and hands back the new line with its log id. */
async function rollLine(page: Page, watch: SocketWatch, text: string): Promise<{ id: string; data: DiceLine }> {
  const before = diceLines(watch).length;
  await field(page).fill(text);
  await field(page).press("Enter");
  return waitFor(`the line of ${text}`, () => diceLines(watch).slice(before).at(-1) ?? null);
}

/** A roll's one-roll menu (docs/design/design-v1-roll-mode-menu.md 3.3), by its source's name. */
function rollMenu(page: Page, name: RegExp): Locator {
  return page.getByRole("menu", { name });
}

/**
 * Brings `button` to its scroller's middle and focuses it, once the scroll
 * has settled, so no scroll moves the source under its menu (3.3).
 */
async function focusStill(button: Locator): Promise<void> {
  await button.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "center" }));
  let last = "";
  await waitFor("the scroll to settle", async () => {
    await sleep(120);
    const box = JSON.stringify(await button.boundingBox());
    const still = box === last;
    last = box;
    return still || null;
  });
  await button.evaluate((el) => (el as unknown as { focus(o: object): void }).focus({ preventScroll: true }));
}

/** Opens `button`'s one-roll menu by its ContextMenu key and picks `pick`, then hands back the dice line that lands. */
async function menuRoll(page: Page, watch: SocketWatch, button: Locator, menu: RegExp, pick: string): Promise<DiceLine> {
  const before = diceLines(watch).length;
  await focusStill(button);
  await page.keyboard.press("ContextMenu");
  await rollMenu(page, menu).getByRole("menuitem", { name: pick }).click();
  return waitFor(`the line of ${pick}`, () => diceLines(watch).slice(before).at(-1)?.data ?? null);
}

async function setPanelModes(page: Page, want: { adv: boolean; secret: boolean }): Promise<void> {
  const { adv, secret } = nextRoll(page);
  const now = await nextRollOf(page);
  if (now.adv !== want.adv) await adv.click();
  if (now.secret !== want.secret) await secret.click();
  await waitFor("the panel's modes", async () => {
    const m = await nextRollOf(page);
    return m.adv === want.adv && m.secret === want.secret ? true : null;
  });
}

/** What the sticky line's result says beside its total: the mode the server rolled, and Secret (rollMode.ts effectiveRollMode). */
async function resultWords(page: Page): Promise<string | null> {
  const result = page.locator('[data-dice-last] [data-dice-open]').filter({ visible: true });
  await result.waitFor();
  return result.getAttribute("aria-description");
}

/**
 * Apply to chips under a damage roll (docs/design/design-v1-qol.md 3, Q2), its steps
 * labeled `qe-`: Thorn's token with a hidden Lurker beside him and two
 * goblins farther along his row, and a second DM computer whose socket is
 * routed, so an apply can wait on the wire or reach the server spoiled.
 */
const qe = {
  thorn: uuidv7(),
  lurker: uuidv7(),
  goblinA: uuidv7(),
  goblinB: uuidv7(),
  row: 0,
  context: null as BrowserContext | null,
  desk: null as Page | null,
  wire: null as Wire | null,
  console: new ConsoleWatch("dm-desk"),
};

/**
 * A page's room socket run through a route: every frame it sends is kept
 * in `sent`, one that matches `hold` waits in `held` until released, and
 * `spoil` rewrites the frames it is given, so the server refuses them.
 */
type Wire = { hold: RegExp | null; held: string[]; sent: string[]; spoil: ((frame: string) => string) | null; up: WebSocketRoute | null };

async function routedSocket(page: Page): Promise<Wire> {
  const wire: Wire = { hold: null, held: [], sent: [], spoil: null, up: null };
  await page.routeWebSocket(/\/ws\?room=/, (ws) => {
    const upstream = ws.connectToServer();
    wire.up = upstream;
    ws.onMessage((m) => {
      const text = typeof m === "string" ? m : m.toString("utf8");
      wire.sent.push(text);
      if (wire.hold?.test(text)) wire.held.push(text);
      else upstream.send(wire.spoil ? wire.spoil(text) : text);
    });
    upstream.onMessage((m) => ws.send(m));
  });
  return wire;
}

/** Sends what waited, and holds nothing more. */
function release(wire: Wire): void {
  wire.hold = null;
  for (const m of wire.held.splice(0)) wire.up!.send(m);
}

/** How many ops of type `t` a page has sent, from its route or its watch. */
function sentOps(frames: readonly string[], t: string): number {
  return frames.filter((m) => m.includes(`"t":"${t}"`)).length;
}

/** The names on a row of Apply to chips, in order. */
async function chipNames(row: Locator): Promise<string[]> {
  return (await row.getByRole("group", { name: "Apply to" }).getByRole("button").allInnerTexts()).map((t) => t.trim());
}

function hpOf(tokenId: string): number {
  const t = dmSocket.state!.tokens[tokenId]!;
  return "inline" in t.actor ? t.actor.inline.hp.cur : dmSocket.state!.characters[t.actor.ref]!.actor.hp.cur;
}

function qeDesk(): { page: Page; wire: Wire } {
  assert.ok(qe.desk && qe.wire, "qe-1 opened no routed DM computer");
  return { page: qe.desk, wire: qe.wire };
}

/** Pat's Longsword damage from his Dice sheet, and the new line's total. */
async function patDamage(): Promise<number> {
  await openDicePhone(player);
  const count = diceLines(playerSocket).length;
  // A natural 20 on an earlier Attack names the damage a Critical Hit.
  await thornRolls(player).getByRole("button", { name: /^Damage, Longsword/ }).tap();
  const line = await waitFor("Pat's Longsword damage", () => diceLines(playerSocket).slice(count).find((l) => l.data.by === run.patId && l.data.rolls.length > 0)?.data ?? null);
  return line.rolls.reduce((n, r) => n + r.total, 0);
}

describe("raccoon-vtt dice", { timeout: 600_000 }, () => {
  before(openBrowsers);

  after(closeDiceRoom);

  test("1. the DM makes a room on a computer and a player joins on a phone", createDiceRoom);

  test("2. Pat rolls 2d6+3 on the phone, the DM reads the same dice, and its toast comes while the DM's Dice panel is closed", async () => {
    await openDicePhone(player);
    await field(player).fill("2d6+3 fire");
    await player.getByText("2d6+3, fire: 5 to 15").waitFor();
    await shots.take(player, "dice-reading");
    const mine = await rollWithEnter(player, playerSocket, "2d6+3 fire");
    assert.equal(mine.by, run.patId);
    assert.equal(mine.rolls[0]?.label, "fire");
    assert.equal(mine.rolls[0]?.faces.length, 2);
    const theirs = await waitFor("the DM's line", () => diceLines(dmSocket).find((l) => l.data.tag === mine.tag)?.data ?? null);
    assert.deepEqual(theirs.rolls[0]?.faces, mine.rolls[0]?.faces);
    assert.equal(theirs.rolls[0]?.total, mine.rolls[0]?.total);
    assert.equal(theirs.rolls[0]?.type, "fire", "a player's typed roll carries the damage type its words name");
    const total = mine.rolls[0]!.total;
    await dm.locator("[data-toast]").getByText(`Pat rolled ${total} for fire.`).waitFor();
    await shots.take(dm, "dice-toast-on-dm");
    const sticky = player.locator("[data-dice-last]");
    await sticky.getByText(String(total), { exact: true }).waitFor();
    await shots.take(player, "dice-rolled-phone");
    await openSideTab(dm, "Dice");
    await dm.getByRole("tabpanel", { name: sideTabName("Dice") }).getByText("fire", { exact: true }).first().waitFor();
    // The tab names the panel, and nothing inside it is a second region called Dice (LP7-CHROME-2).
    assert.equal(await dm.getByRole("region", { name: "Dice" }).count(), 0, "a region named Dice inside the Dice tab");
    await shots.take(dm, "dice-panel-dm");
  });

  test("3. a DM's free formula starts in the open, one tap hides it, and Pat reads only that the DM rolled in secret", async () => {
    const { secret } = nextRoll(dm);
    // Only a DM's roll for a monster starts secret (docs/design/design-v1-dice.md 17).
    assert.equal(await secret.isChecked(), false, "a DM's free formula starts in the open");
    await secret.click();
    assert.equal(await secret.isChecked(), true);
    const line = await rollWithEnter(dm, dmSocket, "1d20+4 Perception");
    assert.equal(line.to, "dm");
    const bare = await waitFor("the bare line on Pat's phone", () => diceLines(playerSocket).find((l) => l.data.by === run.dmId)?.data ?? null);
    assert.deepEqual(bare, { type: "dice", by: run.dmId, to: "dm", rolls: [] });
    assert.ok(!playerSocket.everSaw("Perception"), "the secret roll's label never reached the phone");
    await player.getByText("Dana the DM rolled in secret.").filter({ visible: true }).first().waitFor();
    assert.equal(await secret.isChecked(), false, "and the choice is back to its start for the next roll");
    await shots.take(player, "dice-secret-for-player");
  });

  test("4. Enter rolls the field, Up and Down walk this device's formulas, and a roll survives a reload", async () => {
    const line = await rollWithEnter(player, playerSocket, "1d8+2");
    assert.equal(line.rolls[0]?.formula, "1d8+2");
    await field(player).fill("3d4");
    await field(player).press("ArrowUp");
    assert.equal(await field(player).inputValue(), "1d8+2");
    await field(player).press("ArrowUp");
    assert.equal(await field(player).inputValue(), "2d6+3 fire");
    await field(player).press("ArrowDown");
    await field(player).press("ArrowDown");
    assert.equal(await field(player).inputValue(), "3d4", "back to what was being typed");
    await field(player).fill("");
    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await openDicePhone(player);
    // The sheet's own region names the panel, once (LP7-CHROME-2).
    assert.equal(await player.getByRole("region", { name: "Dice" }).count(), 1, "the phone's Dice sheet holds a second region of its name");
    const recent = player.getByRole("region", { name: "Dice" }).locator("[data-roll-row]");
    await waitFor("Recent rolls after the reload", async () => (await recent.count()) >= 3 || null);
    await field(player).press("ArrowUp");
    assert.equal(await field(player).inputValue(), "1d8+2", "the history is this device's");
    await field(player).fill("");
  });

  test("5. Advantage goes with the one roll that took it, and a press made before that roll lands stays for the next", async () => {
    const { adv } = nextRoll(player);
    await adv.tap();
    assert.equal(await adv.isChecked(), true);
    const before = diceLines(playerSocket).length;
    await field(player).fill("1d20+5 Stealth");
    await field(player).press("Enter");
    // Taken at the tap: the chip is back to its start at once, then pressed again before the roll lands.
    assert.equal(await adv.isChecked(), false);
    await adv.tap();
    const first = await waitFor("the first roll", () => diceLines(playerSocket).slice(before)[0]?.data ?? null);
    assert.equal(first.rolls[0]?.mode, "adv");
    assert.equal(await adv.isChecked(), true, "a late answer never clears a newer choice");
    const second = await rollWithEnter(player, playerSocket, "1d20+5 Stealth");
    assert.equal(second.rolls[0]?.mode, "adv");
    const third = await rollWithEnter(player, playerSocket, "1d20+5 Stealth");
    assert.equal(third.rolls[0]?.mode, undefined);
    assert.equal((third.rolls[0] as DiceRoll).faces.length, 1);
  });

  test("6. at 375 x 667, at 100% and 130%, the sticky line, the field, Roll, the quick dice with the d20 first and the Next roll group's Adv, Dis and Secret are in view", async () => {
    for (const scale of [1, 1.3]) {
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      // Pat has no token here, so the next step would stand in the sheet and take a row of the room measured below.
      await dismissNextStep(player);
      await openDicePhone(player);
      await rollWithEnter(player, playerSocket, "1d20+3");
      await settled(player);
      const modes = '[role="group"][aria-label="For the next roll"]';
      const secret = `${modes} button[aria-label="Secret, Only the DM sees it"]`;
      const sheetView = await player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-pane-body]').boundingBox();
      assert.ok(sheetView, "the Dice sheet's body");
      for (const selector of ["[data-dice-last]", 'input[aria-label="Dice formula"]', 'button:has-text("Roll")', '[aria-label="Quick dice"]', 'button[aria-label="Add a d20"]', `${modes} input[aria-label="Adv, Advantage"]`, `${modes} input[aria-label="Dis, Disadvantage"]`, secret]) {
        assert.ok(await inView(player, selector), `${selector} in view at ${Math.round(scale * 100)}%`);
        // Inside the sheet's first screen too, where nothing covers it. At 130% the row has no room for Secret beside the pair, so it wraps under them, one short scroll down (docs/design/design-v1-dice-pass.md 4).
        if (scale !== 1 && selector === secret) continue;
        const box = (await player.locator(selector).first().boundingBox())!;
        assert.ok(box.y >= sheetView.y - 1 && box.y + box.height <= sheetView.y + sheetView.height + 1, `${selector} inside the sheet's view at ${Math.round(scale * 100)}%: ${box.y}-${box.y + box.height} in ${sheetView.y}-${sheetView.y + sheetView.height}`);
      }
      const pair = (await player.locator(`${modes} input[aria-label="Adv, Advantage"]`).boundingBox())!;
      const own = (await player.locator(secret).boundingBox())!;
      const row = (await player.locator(modes).boundingBox())!;
      if (scale === 1) assert.ok(Math.abs(own.y - pair.y) <= 1, "at 100% Secret shares the pair's line");
      else assert.ok(own.y >= pair.y + pair.height && own.x >= row.x - 1 && own.x + own.width <= row.x + row.width + 1, `at 130% Secret stands whole under the pair: ${JSON.stringify({ own, row })}`);
      await shots.take(player, `dice-phone-${Math.round(scale * 100)}`);
    }
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("fe15-dice. with a result showing in the resting Dice sheet, the d20 row is whole at 320 x 568 at 130%, and Adv and Dis with it at 390 x 844 at 200% and 320 x 568 at 100%", async () => {
    const modes = '[role="group"][aria-label="For the next roll"]';
    const pair = [`${modes} input[aria-label="Adv, Advantage"]`, `${modes} input[aria-label="Dis, Disadvantage"]`];
    try {
      for (const { width, height, scale, whole } of [
        { width: 320, height: 568, scale: 1.3, whole: [] },
        // 200% comes down to 150% on this phone.
        { width: 390, height: 844, scale: 2, whole: pair },
        { width: 320, height: 568, scale: 1, whole: pair },
      ]) {
        const where = `${width} x ${height} at ${Math.round(scale * 100)}%`;
        await player.setViewportSize({ width, height });
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await player.goto(`${server.origin}/r/${run.roomId}`);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        // The next step's row would take its room from the sheet's body, as in step 6.
        await dismissNextStep(player);
        await openDicePhone(player);
        await rollWithEnter(player, playerSocket, "1d20+3");
        await settled(player);
        await shots.take(player, `fe15-dice-${width}-${Math.round(scale * 100)}`);
        const body = await player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-pane-body]').boundingBox();
        assert.ok(body, `${where}: the Dice sheet's body`);
        for (const selector of ['button[aria-label="Add a d20"]', ...whole]) {
          const box = (await player.locator(selector).first().boundingBox())!;
          assert.ok(box.y >= body.y - 1 && box.y + box.height <= body.y + body.height + 1, `${selector} at ${where}: ${box.y}-${box.y + box.height} in ${body.y}-${body.y + body.height}`);
        }
      }
    } finally {
      await player.setViewportSize({ width: 375, height: 667 });
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
    }
  });

  test("ds-1. the newest roll's line stands in the Dice sheet before the first roll, which then moves nothing, and where the next step's row leaves the smallest phone at 130% no room for it over the quick dice, it waits for a roll", async () => {
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    const last = sheet.locator("[data-dice-last]");
    const d20 = sheet.getByRole("button", { name: "Add a d20", exact: true });
    const words = last.getByText("Your rolls show here.", { exact: true });
    const at = async (width: number, height: number, scale: number) => {
      await player.setViewportSize({ width, height });
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
    };
    const d20Whole = async (when: string) => {
      const [box, body] = [(await d20.boundingBox())!, (await sheet.locator("[data-pane-body]").boundingBox())!];
      assert.ok(box.y >= body.y && box.y + box.height <= body.y + body.height + 0.5, `${when}: the d20 is cut, ${box.y}-${box.y + box.height} in ${body.y}-${body.y + body.height}`);
    };
    try {
      await at(390, 844, 1);
      await words.waitFor();
      assert.equal(await last.getByRole("button").count(), 0, "the empty line has nothing to press");
      await last.locator('[role="status"][aria-live="polite"]').waitFor({ state: "attached" });
      await shots.take(player, "ds-1-before-the-first-roll");
      assert.deepEqual(alignmentLines(await measureAlignment(last), "the empty line 390x844 100%"), []);
      const before = (await d20.boundingBox())!.y;
      await rollWithEnter(player, playerSocket, "1d20+3");
      await settled(player);
      assert.equal((await d20.boundingBox())!.y, before, "the first roll moved the quick dice");
      assert.equal(await words.count(), 0);
      await shots.take(player, "ds-1-first-roll");

      await at(320, 568, 1.3);
      await player.locator("[data-rvtt-next-step]").waitFor();
      await waitFor("no empty line over the quick dice", async () => ((await last.count()) === 0 ? true : null), 3_000);
      await d20Whole("with the next step's row");
      await shots.take(player, "ds-1-next-step-row");
      await dismissNextStep(player);
      await words.waitFor();
      await d20Whole("with the line");
      assert.deepEqual(alignmentLines(await measureAlignment(last), "the empty line 320x568 130%"), []);
    } finally {
      await player.setViewportSize({ width: 375, height: 667 });
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
    }
  });

  test("ds-2. a reading too long for the line under the field takes a second one, which stays while the sheet is open, so the quick dice move once; one too long for two lines ends in … before its range", async () => {
    await openDicePhone(player);
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    const note = sheet.locator("[data-dice-note]");
    const d20 = async () => (await sheet.getByRole("button", { name: "Add a d20", exact: true }).boundingBox())!.y;
    const shows = (words: Locator) => words.evaluate((el) => {
      type El = { getBoundingClientRect(): { top: number; bottom: number; right: number }; closest(s: string): El | null };
      const [r, line] = [(el as unknown as El).getBoundingClientRect(), (el as unknown as El).closest("[data-dice-note]")!.getBoundingClientRect()];
      return r.top >= line.top - 0.5 && r.bottom <= line.bottom + 0.5 && r.right <= line.right + 0.5;
    });
    const one = (await note.boundingBox())!.height;
    const empty = await d20();
    await field(sheet).fill("1d20+5 Stealth behind the old mill with the whole party in tow");
    await sheet.getByText("1d20+5, Stealth behind the old mill with the whole party in tow", { exact: true }).waitFor();
    assert.ok(await shows(sheet.getByText(/^: 6 to 25$/)), "the range is out of sight");
    const moved = (await d20()) - empty;
    assert.ok(Math.abs(moved - one) <= 1, `the second line moved the quick dice by ${moved} px, not by a line's ${one}`);
    await shots.take(player, "ds-2-two-lines");
    await field(sheet).fill("1d20+5 Stealth");
    await sheet.getByText("1d20+5, Stealth", { exact: true }).waitFor();
    const held = async (when: string) => assert.ok(Math.abs((await d20()) - empty - moved) <= 0.5, `${when} moved the quick dice again: ${await d20()}, not ${empty + moved}`);
    await held("a shorter reading");
    const types = ["fire", "cold", "radiant", "poison", "thunder", "necrotic", "psychic", "force", "lightning", "acid"];
    await field(sheet).fill(types.map((type) => `1d8 ${type}`).join(" + "));
    await waitFor("the range after the cut words", async () => ((await shows(sheet.getByText(/^: 10 to 80$/))) ? true : null), 3_000);
    await held("a reading past two lines");
    for (const type of types) assert.match((await note.textContent()) ?? "", new RegExp(type, "i"), "the field's description holds all of it");
    await shots.take(player, "ds-2-past-two-lines");
    await field(sheet).fill("");
    await held("an empty field");
    await closeAll(player);
    await openDicePhone(player);
    assert.equal(await d20(), empty, "opened again, the line is one line");
  });

  test("7. with two panels, Dice rolls in the bottom pane, and Pat's roll makes no toast while Dice shows there", async () => {
    // The bottom pane counts as on screen (docs/design/design-v1-split-panel.md 3, docs/design/design-v1-dice.md 8.5).
    await openSideTab(dm, "Initiative");
    await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
    await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
    const bar = dm.locator("[data-pane-bar]");
    await bar.getByRole("button", { name: / below$/ }).click();
    await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName("Dice") }).click();
    const below = dm.getByRole("group", { name: "Dice below", exact: true });
    await below.waitFor();
    const mine = await rollWithEnter(dm, dmSocket, "1d20+2 Below");
    await below.locator("[data-dice-last]").getByText(String(mine.rolls[0]!.total), { exact: true }).waitFor();
    await shots.take(dm, "dice-bottom-pane");

    await openDicePhone(player);
    const quiet = await rollWithEnter(player, playerSocket, "1d6 Quiet");
    await waitFor("the DM's line", () => diceLines(dmSocket).find((l) => l.data.tag === quiet.tag) ?? null);
    await below.getByText("Quiet", { exact: true }).first().waitFor();
    await dm.waitForTimeout(1_000);
    assert.equal(await dm.locator("[data-toast]").getByText(`Pat rolled ${quiet.rolls[0]!.total} for Quiet.`).count(), 0, "no toast while Dice shows below");

    // With the split closed and Initiative on top, Dice is off screen again, so the next roll toasts.
    await bar.getByRole("button", { name: "Close Dice", exact: true }).click();
    await bar.waitFor({ state: "detached" });
    const loud = await rollWithEnter(player, playerSocket, "1d6 Loud");
    await dm.locator("[data-toast]").getByText(`Pat rolled ${loud.rolls[0]!.total} for Loud.`).waitFor();
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("8. a roll of 100 dice with a long label keeps the sticky line to one line with Again in reach, and the panel never scrolls sideways (LP7-DICE-1)", async () => {
    await openDicePhone(player);
    await rollWithEnter(player, playerSocket, `100d1000 ${"z".repeat(60)}`);
    await settled(player);
    const sticky = player.locator("[data-dice-last]");
    await sticky.getByRole("button", { name: "Again" }).waitFor();
    const fit = await sticky.evaluate((el) => {
      type Box = { getBoundingClientRect(): { height: number }; parentElement: Box | null; scrollWidth: number; clientWidth: number; currentCSSZoom?: number };
      const g = globalThis as unknown as { getComputedStyle(el: Box): { overflowY: string; getPropertyValue(name: string): string } };
      const line = el as unknown as Box;
      let scroller = line.parentElement;
      while (scroller && g.getComputedStyle(scroller).overflowY !== "auto") scroller = scroller.parentElement;
      return { height: line.getBoundingClientRect().height, padTop: parseFloat(g.getComputedStyle(line).getPropertyValue("--pane-pad-top")) || 0, zoom: line.currentCSSZoom ?? 1, sideways: scroller ? scroller.scrollWidth - scroller.clientWidth : -1 };
    });
    // One line: the pane's top padding, Again's 44 px touch target and the line's 1 px rule, and 3 px for rounding. A second line of words would add 20 px more (review LP2L3-OPUS-03).
    const oneLine = (fit.padTop + 44 + 1) * fit.zoom + 3;
    assert.ok(fit.padTop > 0, "the pane's top padding was read");
    assert.ok(fit.height <= oneLine, `the sticky line is ${fit.height} px tall, over one line's ${oneLine}`);
    assert.equal(fit.sideways, 0, "the Dice sheet scrolls sideways");
    assert.ok(await inView(player, '[data-dice-last] button:has-text("Again")'), "Again is on screen");
    // Again is a whole touch target, as every button is (docs/design/design-v1-look-pass-2.md D37).
    const again = (await sticky.getByRole("button", { name: "Again" }).boundingBox())!;
    assert.ok(again.height >= 44, `Again is ${again.height} px tall`);
    await shots.take(player, "dice-hundred-dice-sticky");
  });

  test("9. a tap on the sticky line opens its roll in Recent rolls with the row's head in sight below the line (LP7-DICE-5)", async () => {
    const sticky = player.locator("[data-dice-last]");
    await sticky.locator("[data-dice-open]").tap();
    const row = player.getByRole("region", { name: "Dice" }).locator("[data-roll-row]").first();
    // The row of 100 dice is taller than the sheet, so it scrolls to its head.
    await waitFor("the row's head below the sticky line", async () => {
      const line = await sticky.boundingBox();
      const head = await row.boundingBox();
      return line && head && head.y >= line.y + line.height - 1 && head.y < line.y + line.height + 40 ? true : null;
    });
    await shots.take(player, "dice-sticky-opens-row");
  });

  test("dp-9b. a tap on the sticky line opens a folded Recent rolls for the page with the row in view, writing nothing, and again after Pat folds it once more", async () => {
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    const sticky = player.locator("[data-dice-last]");
    const fold = sheet.locator("[data-dice-recent] [data-kind=openLine]");
    const stored = () => player.evaluate(() => (JSON.parse(localStorage.getItem("rvtt.diceFolds") ?? "{}") as Record<string, boolean>).recent);
    for (const round of [1, 2]) {
      await fold.scrollIntoViewIfNeeded();
      await fold.tap();
      await waitFor(`Recent rolls folded (${round})`, async () => ((await fold.getAttribute("aria-expanded")) === "false" ? true : null));
      assert.equal(await sheet.locator("[data-roll-row]").count(), 0, "folded, no row is drawn");
      assert.equal(await stored(), false, "Pat's own fold is stored");
      await sheet.locator("[data-pane-body]").evaluate((el) => (el.scrollTop = 0));
      await sticky.locator("[data-dice-open]").tap();
      await waitFor(`Recent rolls open again (${round})`, async () => ((await fold.getAttribute("aria-expanded")) === "true" ? true : null));
      const row = sheet.locator("[data-roll-row]").first();
      // Its head under the sticky line and in sight, or the whole row in view where it fits.
      await waitFor(`the row in view (${round})`, async () => {
        const line = await sticky.boundingBox();
        const head = await row.boundingBox();
        const body = await sheet.locator("[data-pane-body]").boundingBox();
        if (!line || !head || !body) return null;
        const under = head.y >= line.y + line.height - 1;
        const shows = head.y + head.height <= body.y + body.height + 1 || head.y < line.y + line.height + 40;
        return under && shows ? true : null;
      });
      assert.equal(await stored(), false, "the app's opening writes nothing");
      await shots.take(player, `dp-dice-sticky-opens-folded-${round}`);
    }
  });

  test("10. viewing as Pat, Roll waits and says a preview sends no rolls, as the options do, not that it needs a connection (LP7-DICE-7)", async () => {
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.getByRole("dialog", { name: "Viewing as Pat" });
    await preview.waitFor();
    // At 1280 px the preview's row holds Token, Initiative and Dice once it has measured itself. Until then Dice sits in More, so wait for its tab.
    const diceTab = preview.getByRole("tablist", { name: "Panels" }).getByRole("tab", { name: sideTabName("Dice") });
    await diceTab.waitFor();
    await diceTab.click();
    await preview.getByRole("tabpanel", { name: sideTabName("Dice") }).waitFor();
    const before = diceLines(dmSocket).length;
    await field(preview).fill("1d20 Preview");
    const roll = preview.getByRole("button", { name: "Roll", exact: true });
    assert.equal(await roll.isDisabled(), true, "Roll waits in a preview");
    await preview.getByText("Rolls are not sent from a preview.", { exact: true }).first().waitFor();
    await field(preview).press("Enter");
    await dm.waitForTimeout(500);
    assert.equal(diceLines(dmSocket).length, before, "nothing rolled");
    await shots.take(dm, "dice-preview-waits");
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
  });

  test("11. Pat's Thorn with a stat block: at 390 x 844 the Longsword row's Attack and Damage share one line under its numbers, and what changes the damage, Critical and its rider, the next", async () => {
    await makeThorn();
    await player.setViewportSize({ width: 390, height: 844 });
    await openDicePhone(player);
    const rolls = thornRolls(player);
    const attack = rolls.getByRole("button", { name: /^Attack, Longsword$/ });
    await attack.scrollIntoViewIfNeeded();
    // By their middles, since a chip and a button may differ in height on one line.
    const changes = rolls.getByRole("group", { name: "What changes the next damage of Longsword", exact: true });
    const middles = await Promise.all(
      [attack, rolls.getByRole("button", { name: "Damage, Longsword", exact: true }), changes.getByRole("button", { name: "Critical Hit for Longsword's next damage", exact: true }), changes.getByRole("button", { name: /^Divine Smite/ })].map(async (l) => {
        const box = (await l.boundingBox())!;
        return box.y + box.height / 2;
      }),
    );
    const [rollsAt, damageAt, criticalAt, riderAt] = middles as [number, number, number, number];
    assert.ok(Math.abs(rollsAt - damageAt) < 1 && Math.abs(criticalAt - riderAt) < 1 && criticalAt > rollsAt, `the row's controls take more than two lines: ${middles.join(", ")}`);
    // The numbers stand in the row's header, after its name, as a stat block prints them (docs/design/design-v1-dice-ui.md 4.4).
    const header = (await namedRow(attack).locator("div").first().innerText()).replace(/\s+/g, " ");
    assert.match(header, /^Longsword ?\+6 to hit, 1d8\+3 Slashing/);
    await shots.take(player, "dice-weapon-row-390");
  });

  test("12. Attack's result lands in the header line, and its row neither grows nor shows it", async () => {
    const rolls = thornRolls(player);
    const attack = rolls.getByRole("button", { name: /^Attack, Longsword$/ });
    const row = namedRow(attack);
    const before = { box: (await row.boundingBox())!, text: await row.innerText() };
    const count = diceLines(playerSocket).length;
    await attack.tap();
    const line = await waitFor("Longsword's roll", () => diceLines(playerSocket).slice(count).find((l) => l.data.rolls[0]?.label === "Longsword")?.data ?? null);
    const total = String(line.rolls[0]!.total);
    const sticky = player.locator("[data-dice-last]");
    await sticky.getByText(total, { exact: true }).waitFor();
    await waitFor("the row at rest", async () => ((await attack.getAttribute("aria-busy")) === null ? true : null));
    const after = { box: (await row.boundingBox())!, text: await row.innerText() };
    assert.equal(after.box.height, before.box.height, "the row grew as the roll landed");
    assert.equal(after.text, before.text, "the row shows something of the roll");
    await shots.take(player, "dice-attack-in-header-line");
  });

  test("13. a save spell's row says its DC where an attack's bonus stands: Hold Person DC 14 Wis, Sacred Flame DC 14 Dex and its damage", async () => {
    const rolls = thornRolls(player);
    const headerOf = async (name: string) => {
      const header = rolls.locator("div").filter({ has: player.getByText(name, { exact: true }) }).last();
      return (await header.innerText()).replace(/\s+/g, " ").trim();
    };
    assert.match(await headerOf("Hold Person"), /^Hold Person ?DC 14 WIS$/);
    assert.match(await headerOf("Sacred Flame"), /^Sacred Flame ?DC 14 DEX, \dd8 Radiant/);
    await rolls.getByText("Hold Person", { exact: true }).scrollIntoViewIfNeeded();
    await shots.take(player, "dice-save-spells-dc");
  });

  test("14. the header line keeps to its column, at 100% and at 130%", async () => {
    for (const scale of [1, 1.3]) {
      if (scale !== 1) {
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await reopenRoom(player);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        await openDicePhone(player);
        await rollWithEnter(player, playerSocket, "1d20+3");
        await settled(player);
      }
      const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const line = (await sheet.locator("[data-dice-last]").boundingBox())!;
      const column = (await sheet.locator("[data-roll-options]").boundingBox())!;
      const label = `${Math.round(scale * 100)}%`;
      assert.ok(line.x >= column.x - 0.5, `${label}: the line starts ${column.x - line.x} px left of its column`);
      assert.ok(line.x + line.width <= column.x + column.width + 0.5, `${label}: the line ends ${line.x + line.width - column.x - column.width} px right of its column`);
      await shots.take(player, `dice-header-line-column-${Math.round(scale * 100)}`);
    }
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("15. an answer sent from the panel shows in the header line with its label and no Again (LP7-DICE-10)", async () => {
    await ops!.send({ t: "roll.ask", request: { id: uuidv7(), test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thornId }] } });
    await openDicePhone(player);
    const cell = thornRolls(player).getByRole("button", { name: /^DEX [^,]*, Dexterity save, answers the DM's request/ });
    await cell.scrollIntoViewIfNeeded();
    await cell.tap();
    const sticky = player.locator("[data-dice-last]");
    await sticky.locator("[data-result-label]").filter({ hasText: /^Dexterity save$/ }).waitFor();
    // Its roll has no label of its own, so what the line says takes the option's name too (LP27-A-BLOCK-3).
    await sticky.locator('[role="status"][aria-live="polite"]').filter({ hasText: /: Dexterity save/ }).waitFor({ state: "attached" });
    assert.equal(await sticky.getByRole("button", { name: "Again" }).count(), 0, "an answer cannot go again as it went");
    await shots.take(player, "dice-answer-header-line");
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("16. the DM's Aboleth at 390 x 844, at 100% and 130%: no roll option's words run past its button, the group save's among them, and none leaves the panel", async () => {
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    await ops!.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind: "monster", name: "Aboleth", size: "large", x: 2, y: 2, visibility: "all", disposition: "hostile", actor: { inline: { ...THORN_ACTOR, srdId: "aboleth" } } } });
    for (const scale of [1, 1.3]) {
      const label = `390 x 844 at ${Math.round(scale * 100)}%`;
      await dm.setViewportSize({ width: 390, height: 844 });
      await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(dm);
      await dm.getByRole("status", { name: "Connected" }).first().waitFor();
      await dm.locator(".konvajs-content").first().waitFor();
      await pressFit(dm);
      await tapCell(dm, bounds, { x: 2.5, y: 2.5 });
      const bar = dm.getByRole("dialog", { name: "Aboleth actions" });
      await (await barControl(bar, "Roll")).click();
      const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const options = sheet.locator("[data-roll-options]");
      const group = options.getByRole("button", { name: /^Group save, DC 16 WIS/ });
      await group.waitFor();
      assert.deepEqual(await overflowing(options), [], `${label}: words run past their buttons`);
      await group.scrollIntoViewIfNeeded();
      await shots.take(dm, `dice-aboleth-group-save-${Math.round(scale * 100)}`);
      await sheet.getByRole("button", { name: "Close Dice" }).click();
      await dm.keyboard.press("Escape");
    }
    await dm.setViewportSize({ width: 1280, height: 800 });
    await dm.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("17. a critical Flame Tongue with its three riders under Max plus a roll: at 390 x 844 at 100% and 130% the header line keeps its total, its sum and Again whole and drops whole dice for a +N, and at 320 x 568 at 130% nothing on it is cut", async () => {
    await ops!.send({ t: "room.update", settings: { critRule: "maxPlusRoll" } });
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, rolls: [...THORN_STATS.rolls, LONG_WEAPON] } } });
    // 320 at 130% stands for a small iPhone with Safari's text made larger, which narrows the page as much. There the sum may go, whole.
    for (const [width, height, scale] of [[390, 844, 1], [390, 844, 1.3], [320, 568, 1.3]] as const) {
      const label = `${width} x ${height} at ${Math.round(scale * 100)}%`;
      await player.setViewportSize({ width, height });
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      const rolls = thornRolls(player);
      const name = LONG_WEAPON.name;
      // Longsword has a Divine Smite of its own, so the chips are found in this weapon's row.
      const row = namedRow(rolls.getByRole("button", { name: `Attack, ${name}`, exact: true }));
      for (const rider of ["Flame Tongue", "Divine Smite", "Hunter's Mark"]) {
        const chip = row.getByRole("button", { name: new RegExp(`^${rider}: add \\d+d\\d+ to the next damage`) });
        await chip.scrollIntoViewIfNeeded();
        await chip.tap();
      }
      await rolls.getByRole("button", { name: `Critical Hit for ${name}'s next damage` }).tap();
      const count = diceLines(playerSocket).length;
      await rolls.getByRole("button", { name: new RegExp(`^Damage, ${name}, Critical: max plus a roll`) }).tap();
      const line = await waitFor("the critical damage's line", () => diceLines(playerSocket).slice(count).find((l) => l.data.rolls[0]?.crit !== undefined)?.data ?? null);
      const sticky = player.locator("[data-dice-last]");
      await sticky.getByText(String(line.rolls[0]!.total), { exact: true }).waitFor();
      await settled(player);
      const sum = (await sticky.getByText(/^\(\d+ max \+ \d+\)$/).textContent())!;
      const keep = [String(line.rolls[0]!.total), "Again", ...(width === 390 ? [sum] : [])];
      assert.deepEqual(await headerFaults(sticky, keep), [], `${label}: the header line`);
      assert.deepEqual(await overflowing(player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-roll-options]')), [], `${label}: words run past their buttons`);
      await shots.take(player, `dice-long-crit-header-${width}-${Math.round(scale * 100)}`);
    }
    await ops!.send({ t: "room.update", settings: { critRule: "rollTwice" } });
    await player.setViewportSize({ width: 390, height: 844 });
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("18-readline. the line under the field takes a second line once at most and keeps it, so the quick dice hold still as a reading, a question, a refusal or nothing shows there, and no refusal is cut", async () => {
    const refusals: Record<string, string> = {
      dice: "101d6",
      sides: "1d1001",
      number: "d20+1001",
      keep: "2d6kh3",
      terms: Array.from({ length: 21 }, () => "1").join("+"),
      sign: "1d20+",
      long: `${Array.from({ length: 15 }, () => "100d1000").join("+")}`,
      label: `1d20 ${"x".repeat(61)}`,
      other: "xyz",
      unread: "2d6 fire + 1d8 cold + dQ acid with more",
      apart: "1d20+5 to hit, 2d6+3 slashing",
      list: "1d6 goblins, 1d4 wolves",
      slip: "1d8 cold + 2d6 bludgening",
      short: "100d100 drop the lowest and the highest 50",
      often: "4d6 drop lowest 100 times",
      twoD20: "10d20 Stealth best",
      type: "1d8+3 longsword of warning + 1d6 fire",
      flat: "1d6 cold + 1000 bludgeoning",
    };
    const blockedWords = ["Rolls are not sent from a preview.", "Rolling needs a connection.", FORMULA_ERRORS.mode];
    for (const [width, height, scale] of [[390, 844, 1], [390, 844, 1.3], [320, 568, 1.3], [320, 568, 1]] as const) {
      const label = `${width} x ${height} at ${Math.round(scale * 100)}%`;
      await player.setViewportSize({ width, height });
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      const d20 = player.locator('button[aria-label="Add a d20"]');
      const top = async () => (await d20.boundingBox())!.y;
      const empty = await top();
      const signs = player.locator("[data-dice-note]").getByText("> Advantage, < Disadvantage", { exact: true });
      const [signsBox, signsLine] = [(await signs.boundingBox())!, (await player.locator("[data-dice-note]").boundingBox())!];
      assert.ok(signsBox.x + signsBox.width <= signsLine.x + signsLine.width + 1 && signsBox.y + signsBox.height <= signsLine.y + signsLine.height + 1, `${label}: the empty field's line names both signs whole`);
      await shots.take(player, `dice-readline-empty-${width}-${Math.round(scale * 100)}`);
      // Words that need a second line take it, and it stays, so the quick dice move by that line once at most.
      let held = empty;
      const still = async (what: string) => {
        const now = await top();
        if (held === empty && Math.abs(now - empty - signsLine.height) <= 0.5) held = now;
        assert.ok(Math.abs(now - held) <= 0.5, `${label}: ${what} moved the quick dice by ${now - held} px`);
      };
      await field(player).fill("1d20+5 Stealth >");
      await player.getByText("1d20+5 with Advantage, Stealth", { exact: true }).waitFor();
      await still("a sign's reading");
      await field(player).fill("4d20+2d4");
      await player.getByText(/^4d20\+2d4: [\d,]+ to [\d,]+$/).waitFor();
      await still("a reading");
      if (width === 390 && scale === 1) await shots.take(player, "dice-readline-reading");
      await field(player).fill("2d6+3 bludgening");
      const asked = player.locator("[data-dice-note]").getByText("Did you mean bludgeoning?", { exact: true });
      await asked.waitFor();
      const [question, line] = [(await asked.boundingBox())!, (await player.locator("[data-dice-note]").boundingBox())!];
      assert.ok(question.x + question.width <= line.x + line.width + 1 && question.y + question.height <= line.y + line.height + 1, `${label}: the question about a slip is whole`);
      await still("a question");
      await shots.take(player, `dice-readline-asks-${width}-${Math.round(scale * 100)}`);
      await field(player).fill("1d20+");
      await field(player).press("Enter");
      await player.locator("[data-dice-note] [role=alert]").waitFor();
      await still("a refusal");
      await field(player).fill("");
      await still("an empty field");
      // Each refusal must fit the two lines whole, and each blocked note one.
      const cut: string[] = [];
      for (const [name, text] of Object.entries(refusals)) {
        await field(player).fill(text);
        await field(player).press("Enter");
        const alert = player.locator("[data-dice-note] [role=alert]");
        await alert.waitFor();
        const sizes = await player.locator("[data-dice-note]").evaluate((el) => ({ need: (el as unknown as { scrollHeight: number }).scrollHeight, have: (el as unknown as { clientHeight: number }).clientHeight, words: el.textContent ?? "" }));
        if (name === "apart") await shots.take(player, `dice-readline-two-rolls-${width}-${Math.round(scale * 100)}`);
        if (sizes.need > sizes.have + 1) cut.push(`${name}: "${sizes.words}" needs ${sizes.need}, line is ${sizes.have}`);
        await still(`the ${name} refusal`);
      }
      const noteWidths = await player.locator("[data-dice-note]").evaluate((el, words) => {
        type Box = { clientWidth: number; style: { fontSize: string; cssText: string }; textContent: string | null; getBoundingClientRect(): { width: number }; remove(): void };
        type Doc = { createElement(tag: string): Box; body: { append(e: Box): void } };
        const line = el as unknown as Box & { ownerDocument: Doc };
        const doc = line.ownerDocument;
        const probe = doc.createElement("span");
        probe.style.cssText = `position:absolute;white-space:nowrap;font-size:${line.style.fontSize}`;
        doc.body.append(probe);
        const out = words.map((w) => {
          probe.textContent = w;
          return { w, need: probe.getBoundingClientRect().width, have: line.clientWidth };
        });
        probe.remove();
        return out;
      }, blockedWords);
      for (const n of noteWidths) if (n.need > n.have + 1) cut.push(`note "${n.w}" needs ${Math.round(n.need)}, line is ${n.have}`);
      assert.deepEqual(cut, [], `${label}: words cut`);
      await field(player).fill("");
    }
    await player.setViewportSize({ width: 390, height: 844 });
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.deepEqual(playerConsole.errors, []);
  });

  test("ra-1. Pat rolls 1d20 at 390 x 844: the dice fly with no total in the header line, land on the chip's face within 1,100 ms, and no loop runs by 2.5 s", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await openDicePhone(player);
    await diceReady(player, playerSocket);
    await watchThrow(player);
    const line = await rollWithEnter(player, playerSocket, "1d20 ra-1");
    const w = await seen(player, "the total after the throw", (w) => w.totalAt !== null);
    assert.ok(w.canvasAt !== null, "the dice canvas showed");
    assert.equal(w.totalAtCanvas, false, "the header line held no total as the dice flew");
    const land = w.totalAt! - w.canvasAt!;
    assert.ok(land >= 900 && land <= 1_100, `the total showed ${Math.round(land)} ms after the dice`);
    const chip = await player.locator("[data-dice-last] [data-face]").first().textContent();
    assert.equal(chip, String(line.rolls[0]!.faces[0]));
    assert.equal(await landedFace(player), chip, "the die landed on the face its chip shows");
    // By 2.5 s the dice are gone, and the frame count stands still: no loop runs.
    await waitFor("2.5 s after the throw", () => js<boolean>(player, `return performance.now() - ${w.canvasAt} > 2_500 || null;`));
    const rest = (await stageHook(player))!;
    await player.waitForTimeout(400);
    const later = (await stageHook(player))!;
    assert.equal(rest.shown, false, "the canvas is hidden");
    assert.equal(later.frames, rest.frames, "frames were drawn after the throw ended");

    // A throw pictured as it lands: four d6 with their scrim.
    await watchThrow(player);
    await rollWithEnter(player, playerSocket, "4d6 ra-1");
    const four = await seen(player, "the four dice", (w) => w.canvasAt !== null);
    await waitFor("the landing", () => js<boolean>(player, `return performance.now() - ${four.canvasAt} > 1_150 || null;`));
    // The scrim stands until the dice fade at 1.8 s, whatever React drew in between.
    const scrim = await js<number>(player, `return Number(getComputedStyle(document.querySelector("[data-dice-tray]").firstElementChild).opacity);`);
    assert.ok(scrim > 0.9, `the scrim is at ${scrim} as the dice land`);
    // Square under the header line's straight edge, rounded at its foot (docs/design/design-v1-look-pass-2.md D37).
    const corners = await js<string[]>(player, `const s = getComputedStyle(document.querySelector("[data-dice-tray]").firstElementChild); return [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomLeftRadius];`);
    assert.deepEqual(corners.slice(0, 2), ["0px", "0px"], "the scrim rounds its top corners");
    assert.notEqual(corners[2], "0px", "the scrim's foot is rounded");
    await shots.take(player, "ra-landed-phone");
    await settled(player);
  });

  test("ra-2. under reduced motion the total shows at once and the canvas shows the landed dice, drawn once", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      await watchThrow(player);
      const line = await rollWithEnter(player, playerSocket, "1d20 ra-2");
      const w = await seen(player, "the total", (w) => w.totalAt !== null);
      assert.ok(w.canvasAt !== null, "the landed dice showed");
      assert.ok(Math.abs(w.totalAt! - w.canvasAt!) < 100, `the total showed ${Math.round(w.totalAt! - w.canvasAt!)} ms after the dice`);
      await player.waitForTimeout(600);
      const hook = (await stageHook(player))!;
      assert.equal(hook.frames, "1", "one frame, at rest");
      assert.equal(hook.landed, String(line.rolls[0]!.faces[0]));
      await shots.take(player, "ra-reduced-motion");
      await settled(player);
    } finally {
      await player.emulateMedia({ reducedMotion: null });
    }
  });

  test("ra-3. with no WebGL, with Low power and with the switch off, the total shows at once, no canvas is made and nothing is logged", async () => {
    // No WebGL: every WebGL context refused, in a page of Pat's own.
    const page = await playerContext.newPage();
    const quiet = new ConsoleWatch("pat-no-webgl");
    quiet.attach(page);
    try {
      await page.addInitScript(() => {
        const proto = (globalThis as unknown as { HTMLCanvasElement: { prototype: { getContext(type: string, ...rest: unknown[]): unknown } } }).HTMLCanvasElement.prototype;
        const real = proto.getContext;
        proto.getContext = function (this: unknown, type: string, ...rest: unknown[]) {
          return /webgl/.test(type) ? null : real.call(this, type, ...rest);
        };
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(page);
      // The dice's chunk loads in the background some seconds after the room does, so a roll after that is the real test.
      await page.waitForTimeout(3_000);
      await watchThrow(page);
      const before = diceLines(playerSocket).length;
      await field(page).fill("1d20 ra-3 no webgl");
      await field(page).press("Enter");
      await waitFor("the no WebGL line", () => diceLines(playerSocket).length > before || null);
      const w = await seen(page, "the total", (w) => w.totalAt !== null);
      assert.equal(w.canvasAt, null);
      assert.equal(await page.locator("[data-dice-stage]").count(), 0, "no canvas without WebGL");
      assert.deepEqual([...quiet.errors, ...quiet.warnings], [], "no console message without WebGL");
    } finally {
      await page.close();
    }

    // Low power, then the switch off: each read as the room loads, so the dice never load.
    for (const [key, value] of [["rvtt.lowPower", "on"], ["rvtt.rollAnimation", "off"]] as const) {
      await player.evaluate((kv) => localStorage.setItem(kv.key, kv.value), { key, value });
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      await player.waitForTimeout(3_000);
      const messages = playerConsole.errors.length + playerConsole.warnings.length;
      await watchThrow(player);
      await rollWithEnter(player, playerSocket, `1d20 ra-3 ${key}`);
      const w = await seen(player, "the total", (w) => w.totalAt !== null);
      assert.equal(w.canvasAt, null, `${key} ${value}: no throw`);
      assert.equal(await player.locator("[data-dice-stage]").count(), 0, `${key} ${value}: no canvas`);
      assert.equal(playerConsole.errors.length + playerConsole.warnings.length, messages, `${key} ${value}: no console message`);
      await player.evaluate((k) => localStorage.removeItem(k), key);
      // The switch's old "off" also hid Dice animation in the parts store as the room loaded (features/modules/store.ts migratedChoices), so that goes too.
      await player.evaluate(() => localStorage.removeItem("rvtt.features"));
    }
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("ra-4. a tap during a throw: Again shows the first result at once and rolls again, Recent rolls' second row sends its own roll, and the formula field takes focus", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await openDicePhone(player);
    const sticky = player.locator("[data-dice-last]");
    const again = sticky.getByRole("button", { name: "Again" });
    await diceReady(player, playerSocket);

    // The header line's Again during a throw.
    await watchThrow(player);
    const first = await rollLine(player, playerSocket, "1d20 ra-4 first");
    await seen(player, "the throw", (w) => w.canvasAt !== null);
    assert.equal(await player.locator(`[data-roll-row~="${first.id}"]`).count(), 0, "the row waits for the dice");
    const count = diceLines(playerSocket).length;
    await again.tap();
    const a = await seen(player, "the first result", (w) => w.newRowAt !== null && w.downAt !== null);
    assert.ok(a.downAt! - a.canvasAt! < 1_000, "the tap came while the dice flew");
    assert.ok(a.newRowAt! - a.downAt! < 400, `the first result showed ${Math.round(a.newRowAt! - a.downAt!)} ms after the tap`);
    assert.ok(a.newRowAt! < a.canvasAt! + 1_000, "before the dice would have landed");
    await player.locator(`[data-roll-row~="${first.id}"]`).waitFor({ state: "attached" });
    const rerolled = await waitFor("the roll again", () => diceLines(playerSocket).slice(count).at(-1) ?? null);
    assert.equal(rerolled.data.rolls[0]?.label, "ra-4 first");
    await settled(player);

    // Recent rolls' second row during a throw sends that row's roll.
    await rollWithEnter(player, playerSocket, "1d6+2 ra-4 older");
    await settled(player);
    await rollWithEnter(player, playerSocket, "1d8+1 ra-4 newer");
    await settled(player);
    const rows = player.getByRole("region", { name: "Dice" }).locator("[data-roll-row]");
    await rows.nth(1).scrollIntoViewIfNeeded();
    await watchThrow(player);
    await again.tap();
    await seen(player, "the throw of the newer roll", (w) => w.canvasAt !== null);
    const second = rows.nth(1).getByRole("button", { name: /^Roll again: / });
    assert.equal(await second.getAttribute("aria-label"), "Roll again: 1d6+2 ra-4 older", "the second row is the older roll while the newer one flies");
    const before = diceLines(playerSocket).length;
    await second.tap();
    const b = await watched(player);
    assert.ok(b.downAt! - b.canvasAt! < 1_000, "the tap came while the dice flew");
    const sent = await waitFor("the second row's roll", () => diceLines(playerSocket).slice(before).at(-1)?.data ?? null);
    assert.equal(sent.rolls[0]?.formula, "1d6+2");
    assert.equal(sent.rolls[0]?.label, "ra-4 older");
    await settled(player);

    // The formula field during a throw.
    await watchThrow(player);
    await again.tap();
    await seen(player, "the throw", (w) => w.canvasAt !== null);
    await field(player).tap();
    const c = await seen(player, "the result", (w) => w.totalAt !== null && w.downAt !== null);
    assert.ok(c.downAt! - c.canvasAt! < 1_000, "the tap came while the dice flew");
    assert.ok(c.totalAt! - c.downAt! < 400, "the result showed at once");
    assert.equal((await stageHook(player))?.shown, false, "the dice are gone");
    assert.equal(await js<string | null>(player, `return document.activeElement?.getAttribute("aria-label") ?? null;`), "Dice formula", "the field took focus");
    await field(player).blur();
  });

  test("ra-5. the tracker's Roll throws nothing, with Dice open in the pane above it", async (t) => {
    if (!(await needsWebGL(dm, t))) return;
    await openSideTab(dm, "Dice");
    await dm.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]').click();
    await dm.getByRole("menu", { name: "More panels" }).getByRole("menuitemcheckbox", { name: "Two panels" }).click();
    const bar = dm.locator("[data-pane-bar]");
    await bar.getByRole("button", { name: / below$/ }).click();
    await dm.getByRole("menu", { name: "Panel below" }).getByRole("menuitemradio", { name: sideTabName("Initiative") }).click();
    const aboleth = Object.values(dmSocket.state!.tokens).find((tk) => tk.name === "Aboleth")!;
    await ops!.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: aboleth.id }] });
    // Dice above throws a roll of its own, so the pane can hold the dice.
    await diceReady(dm, dmSocket);
    await watchThrow(dm);
    const before = diceLines(dmSocket).length;
    // Roll sits beside the value box where the row has room, else in its options (combat.e2e.ts 5b).
    const roll = dm.getByRole("button", { name: /^Roll [+−-]\d+ Initiative for Aboleth$/ }).first();
    await dm.getByRole("button", { name: "Aboleth options" }).waitFor();
    if (!(await roll.isVisible())) await dm.getByRole("button", { name: "Aboleth options" }).click();
    await roll.click();
    const line = await waitFor("the initiative line", () => diceLines(dmSocket).slice(before).find((l) => l.data.rolls[0]?.label === "Initiative")?.data ?? null);
    assert.ok(line.rolls[0]!.total > 0);
    await dm.waitForTimeout(1_500);
    assert.equal((await watched(dm)).canvasAt, null, "the tracker's Roll threw dice");
    await shots.take(dm, "ra-tracker-roll-no-dice");
    await ops!.send({ t: "encounter.end" });
    await bar.getByRole("button", { name: "Close Initiative", exact: true }).click();
    await bar.waitFor({ state: "detached" });
  });

  test("ra-6. the DM's secret roll throws on the DM's computer, and Pat's phone makes no dice", async (t) => {
    if (!(await needsWebGL(dm, t))) return;
    await openSideTab(dm, "Dice");
    await openDicePhone(player);
    await watchThrow(dm);
    await watchThrow(player);
    const before = diceLines(playerSocket).length;
    await nextRoll(dm).secret.click();
    const line = await rollWithEnter(dm, dmSocket, "1d20+4 ra-6 secret");
    assert.equal(line.to, "dm");
    await seen(dm, "the DM's throw", (w) => w.canvasAt !== null);
    await waitFor("the bare line on Pat's phone", () => diceLines(playerSocket).slice(before).find((l) => l.data.by === run.dmId) ?? null);
    await player.waitForTimeout(1_500);
    assert.equal((await watched(player)).canvasAt, null, "Pat's phone threw the DM's secret roll");
    await settled(dm);
  });

  test("ra-7. Pat's attack makes the DM's toast lead with a d20 showing Pat's face", async () => {
    // The DM's Dice panel off screen, so Pat's roll toasts.
    await openSideTab(dm, "DM");
    await openDicePhone(player);
    const attack = thornRolls(player).getByRole("button", { name: /^Attack, Longsword$/ });
    await attack.scrollIntoViewIfNeeded();
    const count = diceLines(playerSocket).length;
    await attack.tap();
    const line = await waitFor("Longsword's roll", () => diceLines(playerSocket).slice(count).find((l) => l.data.rolls[0]?.label === "Longsword")?.data ?? null);
    const face = String(keptD20(line.rolls[0]!)!.face);
    const toast = dm.locator("[data-toast]").filter({ hasText: `Pat rolled ${line.rolls[0]!.total} for` }).filter({ hasText: "Longsword" });
    await toast.waitFor();
    const die = toast.locator("[data-toast-die]");
    assert.equal(await die.getAttribute("data-toast-die"), face);
    assert.equal(await die.locator("svg text").textContent(), face, "the icon shows Pat's face");
    assert.equal(await die.locator("svg").getAttribute("aria-hidden"), "true");
    await shots.take(dm, "ra-toast-d20");
    await settled(player);
  });

  test("ra-8. at 320 x 568 at 100% and 130%, a 20d6 throw and the dice set picker never scroll sideways, the tiles are 44 px, and the canvas is drawn at its screen size", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await player.setViewportSize({ width: 320, height: 568 });
    /** The "+N" disc's number against its disc, at each size. */
    const discs: number[] = [];
    for (const scale of [1, 1.3]) {
      const label = `320 x 568 at ${Math.round(scale * 100)}%`;
      await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(player);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      await diceReady(player, playerSocket);
      await watchThrow(player);
      await rollWithEnter(player, playerSocket, "20d6 ra-8");
      await seen(player, "the throw", (w) => w.canvasAt !== null);
      const hook = (await stageHook(player))!;
      assert.equal(await sideways(player, "[data-dice-last]"), 0, `${label}: the pane scrolls sideways during the throw`);
      const backing = hook.cssWidth * hook.ratio * hook.zoom;
      assert.ok(Math.abs(hook.width - backing) <= 1, `${label}: the canvas is ${hook.width} px wide, not ${backing} (${hook.cssWidth} CSS px, ratio ${hook.ratio}, zoom ${hook.zoom})`);
      // The "+N" disc's number is in the tray's own pixels, as the disc is, so it keeps one size inside it at every interface size (docs/design/design-v1-look-pass-2.md D37).
      const disc = await js<{ font: number; box: number } | null>(player, `const d = document.querySelector("[data-dice-more]"); if (!d) return null; return { font: parseFloat(getComputedStyle(d).fontSize), box: parseFloat(getComputedStyle(d).width) };`);
      assert.ok(disc, `${label}: 20d6 shows no +N disc`);
      discs.push(disc.font / disc.box);
      await shots.take(player, `ra-20d6-${Math.round(scale * 100)}`);
      await settled(player);
      const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      await sheet.getByRole("button", { name: "Close Dice" }).tap();
      await sheet.waitFor({ state: "detached" });
      // The closed sheet steps back off its Back entry a moment later (harness.ts openPage), which would close the next sheet too.
      await player.waitForTimeout(500);

      await player.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
      await player.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).tap();
      await player.getByRole("button", { name: /^This device/ }).tap();
      // This device's parts start folded: Rolls holds the dice sets.
      await openGroup(player.locator('dialog[data-rvtt-sheet][aria-label="Menu"]'), "Rolls");
      const tiles = player.locator("[data-dice-set]");
      await tiles.first().scrollIntoViewIfNeeded();
      assert.equal(await tiles.count(), 8);
      for (const box of await Promise.all((await tiles.all()).map((tile) => tile.boundingBox()))) {
        assert.ok(box && box.width >= 44 && box.height >= 44, `${label}: a tile is ${box?.width} x ${box?.height}`);
      }
      assert.equal(await sideways(player, "[data-dice-set]"), 0, `${label}: This device scrolls sideways`);
      await shots.take(player, `ra-dice-picker-${Math.round(scale * 100)}`);
      await player.keyboard.press("Escape");
    }
    assert.ok(Math.abs(discs[1]! / discs[0]! - 1) < 0.01, `the +N disc's number grows inside its disc: ${discs.map((d) => d.toFixed(3)).join(" at 100%, ")} at 130%`);
    await player.setViewportSize({ width: 390, height: 844 });
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(playerConsole.errors, []);
  });

  test("ra-9. a roll still in the air as Pat closes the Dice sheet lands as a toast", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    await openDicePhone(player);
    await diceReady(player, playerSocket);
    await watchThrow(player);
    const line = await rollWithEnter(player, playerSocket, "1d20 ra-9");
    await seen(player, "the throw", (w) => w.canvasAt !== null);
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    await sheet.getByRole("button", { name: "Close Dice" }).tap();
    const w = await seen(player, "the close", (w) => w.downAt !== null);
    assert.ok(w.downAt! - w.canvasAt! < LAND_MS, "the sheet closed while the dice flew");
    await sheet.waitFor({ state: "detached" });
    await player.locator("[data-toast]").getByText(`Rolled ${line.rolls[0]!.total}: ra-9.`).waitFor();
    await shots.take(player, "ra-closed-mid-throw-toast");
  });

  test("ra-10. Escape during a throw shows the result and closes the Dice sheet in one event, so the result lands as a toast", async (t) => {
    if (!(await needsWebGL(player, t))) return;
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    let total: number | null = null;
    // The key must come while the dice fly. A slow runner tries again rather than test a roll that has landed.
    for (let attempt = 0; attempt < 3 && total === null; attempt++) {
      await openDicePhone(player);
      await watchThrow(player);
      const line = await rollWithEnter(player, playerSocket, `1d20 ra-10 ${attempt}`);
      const w = await seen(player, "the throw", (w) => w.canvasAt !== null);
      // Escape in the formula field only leaves the field, so the key goes to the header line's Again.
      await player.locator("[data-dice-last]").getByRole("button", { name: "Again" }).focus();
      const flying = await js<number>(player, `return performance.now() - ${w.canvasAt};`);
      if (flying > LAND_MS - 300) {
        await settled(player);
        continue;
      }
      await player.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });
      total = line.rolls[0]!.total;
      await player.locator("[data-toast]").getByText(`Rolled ${total}: ra-10 ${attempt}.`).waitFor();
    }
    assert.ok(total !== null, "Escape never came while the dice flew");
    await shots.take(player, "ra-escape-mid-throw-toast");
  });

  test("fu22b-rolling. a roll whose answer waits past 200 ms says \"Rolling…\" on the sticky line, in no live region, since the result's own says it once it lands (review LP2L3)", async () => {
    // Another of Pat's phones, whose rolls never leave it while `hold` is on, so the panel waits on an answer that never comes.
    const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    try {
      await context.addCookies(await playerContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("pat-held").attach(page);
      const route = { hold: false, held: 0 };
      await page.routeWebSocket(/\/ws\?room=/, (ws) => {
        const upstream = ws.connectToServer();
        ws.onMessage((m) => {
          if (route.hold && typeof m === "string" && m.includes('"dice.roll"')) route.held++;
          else upstream.send(m);
        });
        upstream.onMessage((m) => ws.send(m));
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(page);
      route.hold = true;
      await field(page).fill("1d20 Held");
      await field(page).press("Enter");
      await waitFor("the roll held on the phone", () => (route.held === 1 ? true : null));
      const rolling = page.locator("[data-dice-last]").getByText("Rolling…", { exact: true });
      await rolling.waitFor({ timeout: 3_000 });
      const live = await rolling.evaluate((el) => (el as unknown as { closest(s: string): { outerHTML: string } | null }).closest('[role="status"], [role="alert"], [aria-live]:not([aria-live="off"])')?.outerHTML.slice(0, 120) ?? null);
      assert.equal(live, null, `"Rolling…" is in a live region: ${live}`);
      await shots.take(page, "dice-rolling-held");
    } finally {
      await context.close();
    }
  });

  test("dpf1-d1. a one-roll pick sends its own mode, the result line says what the server rolled, and the panel's Adv and Secret stay pressed", async () => {
    await player.setViewportSize({ width: 390, height: 844 });
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      await openDicePhone(player);
      await setPanelModes(player, { adv: true, secret: true });
      const roll = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]').getByRole("button", { name: "Roll", exact: true });

      await field(player).fill("1d20+1 Normal pick");
      let line = await menuRoll(player, playerSocket, roll, /^Roll options for Dice formula$/, "Roll normally");
      assert.deepEqual([line.to, line.rolls[0]?.mode, line.rolls[0]?.cancelled], ["all", undefined, undefined], "Normal drops the pressed Adv and Secret for this roll, to a player's default, public");
      assert.equal(await resultWords(player), "Normal");
      assert.deepEqual(await nextRollOf(player), { adv: true, dis: false, secret: true }, "and leaves both pressed");

      await field(player).fill("1d20+2 Dis pick");
      line = await menuRoll(player, playerSocket, roll, /^Roll options for Dice formula$/, "Roll with Disadvantage");
      assert.deepEqual([line.to, line.rolls[0]?.mode], ["dm", "dis"], "Disadvantage in place of the pressed Adv, keeping the pressed Secret");
      assert.equal(await resultWords(player), "Disadvantage, Secret");
      assert.deepEqual(await nextRollOf(player), { adv: true, dis: false, secret: true });

      // Restrained gives Disadvantage on Dexterity saves: the menu's Advantage cancels it, and the line says so.
      const effectId = uuidv7();
      await ops!.send({ t: "actor.effect.add", target: { characterId: run.thornId }, effect: { id: effectId, key: "restrained" } });
      try {
        const save = thornRolls(player).getByRole("button", { name: /^DEX [^,]*, Dexterity save/ });
        await waitFor("Restrained on Pat's Thorn", () => playerSocket.state?.characters[run.thornId]?.actor.effects.some((e) => e.id === effectId) || null);
        await sleep(300);
        line = await menuRoll(player, playerSocket, save, /^Roll options for Dexterity save/, "Roll with Advantage");
        assert.deepEqual([line.rolls[0]?.mode, line.rolls[0]?.cancelled, line.to], [undefined, true, "dm"], "Advantage and Restrained's Disadvantage cancel");
        assert.equal(await resultWords(player), "Normal: Advantage and Disadvantage cancelled, Secret");
        line = await menuRoll(player, playerSocket, save, /^Roll options for Dexterity save/, "Roll normally");
        assert.deepEqual([line.rolls[0]?.mode, line.rolls[0]?.cancelled, line.to], ["dis", undefined, "all"], "Normal drops the pressed Adv, never Restrained");
        assert.equal(await resultWords(player), "Disadvantage");
      } finally {
        await ops!.send({ t: "actor.effect.remove", target: { characterId: run.thornId }, effectId });
      }
      assert.deepEqual(await nextRollOf(player), { adv: true, dis: false, secret: true }, "four picks pressed nothing and used nothing up");
      await shots.take(player, "dpf1-d1-result-words");
    } finally {
      await setPanelModes(player, { adv: false, secret: false });
      await player.emulateMedia({ reducedMotion: null });
    }
  });

  test("wx-ui-3. weather presets Disadvantage on Thorn's rolls only once his token stands on the weathered scene: heavy rain on Perception, strong wind on a ranged weapon and not a melee one, nothing with Weather rules on rolls off, and a roll sent with it rolls two dice", async () => {
    await player.setViewportSize({ width: 390, height: 844 });
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const weatherOn = (id: string) => playerSocket.state?.scenes[id]?.weather;
    const longbow = { id: "r-longbow", name: "Longbow", kind: "weapon", ability: "dex", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "piercing", mod: true }] };
    const javelin = { id: "r-javelin", name: "Javelin", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d6", type: "piercing", mod: true }] };
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, rolls: [...THORN_STATS.rolls, longbow, javelin] } } });
    const tokenId = uuidv7();
    try {
      await openDicePhone(player);
      const rolls = thornRolls(player);
      const perception = rolls.getByRole("button", { name: /^Perception/ });
      const bow = rolls.getByRole("button", { name: /^Attack[^,]*, Longbow/ });
      const sword = rolls.getByRole("button", { name: /^Attack[^,]*, Longsword/ });
      await ops!.send({ t: "scene.update", sceneId, patch: { weather: { kind: "rain", heavy: true, wind: "strong" } } });
      await waitFor("the weather on Pat's phone", () => weatherOn(sceneId)?.kind === "rain" || null);
      await sleep(300);
      assert.doesNotMatch((await perception.getAttribute("aria-label")) ?? (await perception.innerText()), /Heavy rain/, "Thorn has no token on the scene, so the rain does not bear on him");

      await ops!.send({ t: "token.create", token: { id: tokenId, sceneId, kind: "pc", name: "Thorn", size: "medium", x: 3, y: 3, visibility: "all", disposition: "ally", actor: { ref: run.thornId } } });
      await waitFor("Thorn's token on Pat's phone", () => playerSocket.state?.tokens[tokenId] ?? null);
      await waitFor("Perception names heavy rain", async () => (/Dis: Heavy rain/.test((await perception.getAttribute("aria-label")) ?? "") ? true : null));
      const names = async (button: Locator) => (await button.getAttribute("aria-label")) ?? (await button.innerText());
      await shots.take(player, "wx-ui-3-heavy-rain-strong-wind");
      // A thrown weapon's reminder and the bow's own Disadvantage, where the weapons' group shows them (WXB-3).
      await bow.scrollIntoViewIfNeeded();
      await sleep(200);
      await shots.take(player, "wxfix-dice-strong-wind");
      const WIND_NOTE = "Strong wind: Disadvantage on ranged attack rolls with weapons.";
      assert.match(await names(bow), /Dis: Strong wind/, "a ranged weapon takes strong wind's Disadvantage");
      assert.match(await bow.innerText(), /Dis/, "and shows it on its button");
      assert.doesNotMatch(await names(sword), /Dis: Strong wind/, "a melee weapon does not");
      const jav = rolls.getByRole("button", { name: /^Attack[^,]*, Javelin/ });
      assert.equal(await names(jav), `Attack, Javelin, ${WIND_NOTE}`, "a thrown weapon names the reminder, with no preset");
      await rolls.getByText(`Longbow Dis: Strong wind. ${WIND_NOTE}`, { exact: true }).waitFor();
      // The weapons' line and the bow's tag in line on a phone, at 100% and 130%.
      const lines: string[] = [];
      for (const scale of [1, 1.3]) {
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await player.goto(`${server.origin}/r/${run.roomId}`);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        await openDicePhone(player);
        for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
          await player.setViewportSize(size);
          await sleep(200);
          const weapons = rolls.getByRole("group", { name: "Actions", exact: true });
          await bow.scrollIntoViewIfNeeded();
          await sleep(200);
          lines.push(...alignmentLines(await measureAlignment(weapons), `weapons in strong wind ${size.width}x${size.height} ${Math.round(scale * 100)}%`));
        }
      }
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await player.setViewportSize({ width: 390, height: 844 });
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      assert.deepEqual(lines, [], "the weapons' line and the bow's tag out of line");

      const before = diceLines(playerSocket).length;
      await perception.tap();
      const sent = await waitFor("Perception's roll", () => diceLines(playerSocket).slice(before).find((l) => /Perception/.test(l.data.rolls[0]?.label ?? ""))?.data ?? null);
      assert.equal(sent.rolls[0]?.mode, "dis", "heavy rain's Disadvantage rolled two dice");
      assert.equal(sent.rolls[0]?.faces.length, 2);

      await ops!.send({ t: "scene.update", sceneId, patch: { weather: { kind: "rain", heavy: true, wind: "strong", rules: false } } });
      await waitFor("Perception without the rule", async () => (!/Dis: Heavy rain/.test(await names(perception)) && !/Dis: Strong wind/.test(await names(bow)) ? true : null));
    } finally {
      await ops!.send({ t: "scene.update", sceneId, patch: { weather: null } });
      await ops!.send({ t: "token.delete", tokenId }).catch(() => undefined);
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: THORN_STATS } });
    }
  });

  test("wxfix-r2-3. what patchy fog and Frightened remind Thorn's rolls of shows before he rolls, once under each group it bears on and under Initiative on his card, in line on a phone at 100% and 130% and at 1440 x 900", async () => {
    await player.setViewportSize({ width: 390, height: 844 });
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    const FOG = "Patchy fog: Lightly Obscured. Disadvantage on Perception checks that rely on sight.";
    const CHECKS = "Frightened: Disadvantage on ability checks while the source of fear is within line of sight.";
    const INITIATIVE = "Frightened: Disadvantage on Initiative, a Dexterity check, while the source of fear is within line of sight.";
    // Clear of the Large Aboleth test 16 leaves at (2,2): the board draws tokens of one layer in id order, so a tap on both picks either.
    const at = { x: 5, y: 3 };
    const tokenId = uuidv7();
    const effectId = uuidv7();
    const group = (rolls: Locator, name: string) => foldPart(rolls, name);
    // Said where a sighted player reads it before a tap, once in each group: never only in a button's name.
    const shown = async (rolls: Locator, where: string) => {
      const card = rolls.locator("[data-dice-card]");
      const saves = group(rolls, "Saves and checks");
      const skills = group(rolls, "Skills");
      for (const [inside, text, label] of [[skills, FOG, "fog under Skills"], [saves, CHECKS, "Frightened under Saves and checks"], [skills, CHECKS, "Frightened under Skills"], [card, INITIATIVE, "Frightened under Initiative"]] as const) {
        // A group's reminders share its one line, as an attacks group's do.
        const line = inside.locator("p").filter({ hasText: text });
        await line.first().waitFor();
        assert.equal(await line.count(), 1, `${where}: ${label} said once`);
        await line.scrollIntoViewIfNeeded();
        assert.ok(await line.isVisible(), `${where}: ${label} shows`);
      }
      assert.equal(await saves.locator("p").filter({ hasText: FOG }).count(), 0, `${where}: fog bears on no save and no ability check`);
    };
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await diceFoldsOpen(context);
    try {
      await ops!.send({ t: "token.create", token: { id: tokenId, sceneId, kind: "pc", name: "Thorn", size: "medium", ...at, visibility: "all", disposition: "ally", actor: { ref: run.thornId } } });
      await ops!.send({ t: "actor.effect.add", target: { characterId: run.thornId }, effect: { id: effectId, key: "frightened" } });
      await ops!.send({ t: "scene.update", sceneId, patch: { weather: { kind: "fog" } } });
      await waitFor("the fog on Pat's phone", () => playerSocket.state?.scenes[sceneId]?.weather?.kind === "fog" || null);
      await openDicePhone(player);
      const rolls = thornRolls(player);
      const perception = rolls.getByRole("button", { name: /^Perception/ });
      await waitFor("Perception names the fog", async () => ((await perception.getAttribute("aria-label"))?.includes(FOG) ? true : null));
      // Where the Skills start, the top of the list a player scrolls down to Perception.
      await rolls.getByRole("button", { name: /^Acrobatics/ }).scrollIntoViewIfNeeded();
      await sleep(200);
      await shots.take(player, "wxfix-r2-fog-skills");
      await rolls.getByRole("button", { name: /^Initiative/ }).scrollIntoViewIfNeeded();
      await sleep(200);
      await shots.take(player, "wxfix-r2-frightened-card");
      await shown(rolls, "390 x 844");

      // Each line in line with its group on a phone, at 100% and 130%.
      const lines: string[] = [];
      for (const scale of [1, 1.3]) {
        await player.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await player.goto(`${server.origin}/r/${run.roomId}`);
        await player.getByRole("status", { name: "Connected" }).first().waitFor();
        await openDicePhone(player);
        for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
          const screen = `${size.width}x${size.height} ${Math.round(scale * 100)}%`;
          await player.setViewportSize(size);
          await sleep(200);
          await shown(rolls, screen);
          for (const [name, part] of [["card", rolls.locator("[data-dice-card]")], ["Saves and checks", group(rolls, "Saves and checks")], ["Skills", group(rolls, "Skills")]] as const) {
            await part.scrollIntoViewIfNeeded();
            await sleep(200);
            lines.push(...alignmentLines(await measureAlignment(part), `${name} in fog, Frightened, ${screen}`));
          }
        }
      }
      await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1"));
      await player.setViewportSize({ width: 390, height: 844 });
      await player.goto(`${server.origin}/r/${run.roomId}`);
      await player.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);

      // The DM's computer at 1440 x 900, Thorn picked on the map.
      await context.addCookies(await dmContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("dm-pick").attach(page);
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      await tapCell(page, bounds, at);
      await openSideTab(page, "Dice");
      const there = page.getByRole("tabpanel", { name: sideTabName("Dice") }).getByRole("region", { name: "Rolls for Thorn" });
      await shown(there, "1440 x 900");
      for (const [name, part] of [["card", there.locator("[data-dice-card]")], ["Saves and checks", group(there, "Saves and checks")], ["Skills", group(there, "Skills")]] as const) {
        await part.scrollIntoViewIfNeeded();
        await sleep(200);
        lines.push(...alignmentLines(await measureAlignment(part), `${name} in fog, Frightened, 1440x900 100%`));
      }
      await there.locator("p").filter({ hasText: FOG }).scrollIntoViewIfNeeded();
      await sleep(200);
      await shots.take(page, "wxfix-r2-fog-1440");
      assert.deepEqual(lines, [], "a reminder's line out of line");
    } finally {
      await context.close();
      await ops!.send({ t: "scene.update", sceneId, patch: { weather: null } });
      await ops!.send({ t: "actor.effect.remove", target: { characterId: run.thornId }, effectId }).catch(() => undefined);
      await ops!.send({ t: "token.delete", tokenId }).catch(() => undefined);
    }
  });

  test("dpf1-d2. Again's menu repeats a secret roll's formula with the chosen mode, still secret and with its label", async () => {
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      await openDicePhone(player);
      await setPanelModes(player, { adv: false, secret: true });
      const first = await rollWithEnter(player, playerSocket, "1d20+3 Perception");
      assert.equal(first.to, "dm");
      const again = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-dice-last]').getByRole("button", { name: "Again", exact: true });
      await focusStill(again);
      await player.keyboard.press("ContextMenu");
      const menu = rollMenu(player, /^Roll options for Again$/);
      await menu.waitFor();
      assert.equal(await menu.getByRole("menuitem", { name: "Roll secretly" }).getAttribute("aria-disabled"), "true", "a repeat keeps its recorded visibility");
      const before = diceLines(playerSocket).length;
      await menu.getByRole("menuitem", { name: "Roll with Disadvantage" }).click();
      const line = await waitFor("the repeat", () => diceLines(playerSocket).slice(before).at(-1)?.data ?? null);
      assert.deepEqual([line.to, line.rolls[0]?.mode, line.rolls[0]?.label], ["dm", "dis", "Perception"], "secret as recorded, Disadvantage, its own label");
      assert.match(line.rolls[0]!.formula, /^2d20kl1\+3$/, "the recorded 1d20+3 with Disadvantage");
      assert.equal(await resultWords(player), "Disadvantage, Secret");
      assert.deepEqual(await nextRollOf(player), { adv: false, dis: false, secret: false }, "the first roll used the pressed Secret, the repeat nothing");
    } finally {
      await setPanelModes(player, { adv: false, secret: false });
      await player.emulateMedia({ reducedMotion: null });
    }
  });

  test("dpf1-d3. the damage menu offers no Advantage, and its Secret sends a critical with its rider once, the Critical going as after a tap", async () => {
    await player.emulateMedia({ reducedMotion: "reduce" });
    try {
      await openDicePhone(player);
      const rolls = thornRolls(player);
      const critical = rolls.getByRole("button", { name: "Critical Hit for Longsword's next damage", exact: true });
      // The Longsword's own rider: the long weapon of step 17 has one of the same name.
      const smite = namedRow(rolls.getByRole("button", { name: /^Attack, Longsword$/ })).getByRole("button", { name: "Divine Smite: add 2d8 to the next damage", exact: true });
      await critical.click();
      await smite.click();
      assert.equal(await critical.getAttribute("aria-pressed"), "true");
      assert.equal(await smite.getAttribute("aria-pressed"), "true");
      const damage = rolls.getByRole("button", { name: /^Damage, Longsword/ });
      await focusStill(damage);
      await player.keyboard.press("ContextMenu");
      const menu = rollMenu(player, /^Roll options for Damage, Longsword/);
      // No Roll normally either, with nothing pressed in the panel: a tap already rolls it so (D-261031-078).
      assert.deepEqual(await menu.getByRole("menuitem").allInnerTexts(), ["Roll secretly"], "no d20 choice for damage");
      const before = diceLines(playerSocket).length;
      await menu.getByRole("menuitem", { name: "Roll secretly" }).click();
      const line = await waitFor("the damage", () => diceLines(playerSocket).slice(before).at(-1)?.data ?? null);
      await sleep(400);
      assert.equal(diceLines(playerSocket).length, before + 1, "one damage line");
      assert.equal(line.to, "dm");
      assert.deepEqual(line.rolls.map((r) => [r.type, r.crit !== undefined, r.mode]), [["slashing", true, undefined], ["radiant", true, undefined]], "the weapon's and the rider's dice, both critical, no mode");
      await waitFor("the Critical let go", async () => ((await critical.getAttribute("aria-pressed")) === "false" ? true : null));
      if ((await smite.getAttribute("aria-pressed")) === "true") await smite.click();
    } finally {
      await player.emulateMedia({ reducedMotion: null });
    }
  });

  test("dpf1-d4. a pick the server refuses, one whose answer never comes, and one lost with its socket each leave the panel's Adv pressed", async () => {
    const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    try {
      await context.addCookies(await playerContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("pat-lost").attach(page);
      const route: { spoil: boolean; hold: boolean; held: number; socket: { close(): Promise<void> } | null } = { spoil: false, hold: false, held: 0, socket: null };
      await page.routeWebSocket(/\/ws\?room=/, (ws) => {
        const upstream = ws.connectToServer();
        route.socket = ws;
        ws.onMessage((m) => {
          if (typeof m === "string" && m.includes('"dice.roll"')) {
            if (route.hold) {
              route.held++;
              return;
            }
            // A die of no sides, which the server refuses in its own words.
            if (route.spoil) return upstream.send(m.replace(/"formula":"1d20/, '"formula":"1d0'));
          }
          upstream.send(m);
        });
        upstream.onMessage((m) => ws.send(m));
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(page);
      await setPanelModes(page, { adv: true, secret: false });
      const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const roll = sheet.getByRole("button", { name: "Roll", exact: true });
      const line = sheet.locator("[data-dice-last]");
      const pick = async (formula: string) => {
        await field(page).fill(formula);
        await focusStill(roll);
        await page.keyboard.press("ContextMenu");
        await rollMenu(page, /^Roll options for Dice formula$/).getByRole("menuitem", { name: "Roll with Disadvantage" }).click();
      };

      route.spoil = true;
      await pick("1d20+1 Refused");
      await line.getByRole("alert").waitFor();
      route.spoil = false;
      assert.deepEqual(await nextRollOf(page), { adv: true, dis: false, secret: false }, "a refusal left Adv pressed");

      route.hold = true;
      await pick("1d20+2 Held");
      await waitFor("the pick held", () => (route.held === 1 ? true : null));
      await line.getByText("Rolling…", { exact: true }).waitFor({ timeout: 3_000 });
      assert.deepEqual(await nextRollOf(page), { adv: true, dis: false, secret: false }, "a pick waiting on its answer left Adv pressed");
      // The socket goes with the pick unanswered. The page sends it again or finds it never landed, and either way takes nothing from the panel.
      await route.socket!.close();
      route.hold = false;
      await line.getByText(/^This may have happened|^\d/).first().waitFor({ timeout: 15_000 });
      assert.deepEqual(await nextRollOf(page), { adv: true, dis: false, secret: false }, "a pick lost with its socket left Adv pressed");
      await shots.take(page, "dpf1-d4-unknown");
    } finally {
      await context.close();
    }
  });

  test("fu42b-hidden. a group save rolled in the side panel and hidden before its answer: a toast says it, and shown again the page holds the results and says nothing more (HIDDEN-WATCHERS)", async () => {
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    const goblins = [{ id: uuidv7(), x: 6, y: 2 }, { id: uuidv7(), x: 8, y: 2 }];
    for (const [i, g] of goblins.entries()) {
      await ops!.send({ t: "token.create", token: { id: g.id, sceneId, kind: "monster", name: `Hidden goblin ${i + 1}`, size: "medium", x: g.x, y: g.y, visibility: "all", disposition: "hostile", actor: { inline: { ...THORN_ACTOR, srdId: "goblin-warrior" } } } });
    }
    // A second DM computer, its socket routed from the start so the save's roll can wait on the wire.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    try {
      await context.addCookies(await dmContext.cookies(server.origin));
      const page = await context.newPage();
      new ConsoleWatch("dm-hidden").attach(page);
      const wire: { hold: boolean; held: string[]; up: WebSocketRoute | null } = { hold: false, held: [], up: null };
      await page.routeWebSocket(/\/ws\?room=/, (ws) => {
        const upstream = ws.connectToServer();
        wire.up = upstream;
        ws.onMessage((m) => {
          if (wire.hold && typeof m === "string" && m.includes('"dice.roll"')) wire.held.push(m);
          else upstream.send(m);
        });
        upstream.onMessage((m) => ws.send(m));
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      await tapCell(page, bounds, goblins[0]!);
      await page.keyboard.down("Shift");
      await tapCell(page, bounds, goblins[1]!);
      await page.keyboard.up("Shift");
      await page.getByRole("dialog", { name: "2 selected tokens" }).waitFor();
      await openSideTab(page, "Dice");
      const rolls = page.locator('section[aria-label="Group rolls"]');
      await rolls.waitFor();
      const toasts = () => page.locator("[data-toast]").filter({ hasText: /^Rolled / }).count();
      const before = await toasts();
      wire.hold = true;
      await rolls.getByRole("button", { name: "DEX save for 2", exact: true }).click();
      await waitFor("the save's roll held on the wire", () => (wire.held.length > 0 ? true : null), 10_000);
      const creatures = page.getByRole("group", { name: "Creatures" });
      await creatures.waitFor();
      await page.getByRole("button", { name: "Hide panels" }).click();
      await creatures.waitFor({ state: "hidden" });
      wire.hold = false;
      for (const m of wire.held.splice(0)) wire.up?.send(m);
      // The page's rows and its watcher of the roll are mounted but hidden, so they watch nothing and the toast says it.
      await waitFor("a toast for the roll nobody sees", async () => ((await toasts()) > before ? true : null), 5_000);
      const heard = (await toasts()) - before;
      await shots.take(page, "fu42b-hidden-group-save-toast");
      await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
      await creatures.waitFor();
      // Shown again, the page takes the results it deferred.
      await waitFor("both rows rolled", async () => ((await creatures.getByText(/^Rolled \d/).count()) === 2 ? true : null), 5_000);
      await sleep(600);
      assert.equal((await toasts()) - before, heard, "no second toast once shown");
      await shots.take(page, "fu42b-hidden-group-save-shown");
    } finally {
      await context.close();
      for (const g of goblins) await ops!.send({ t: "token.delete", tokenId: g.id }).catch(() => undefined);
    }
  });

  test("qe-1. a damage roll typed with no words offers no chips with nothing selected and one, Thorn, with Thorn alone selected, and Pat's toast of the DM's roll carries none (QOL audit Q2)", async () => {
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    qe.row = Math.min(12, bounds.h - 2);
    // A plain creature's numbers, with HP enough that no roll here kills it.
    const goblin = { ...THORN_ACTOR, hp: { cur: 30, max: 30, temp: 0 }, ac: 12 };
    await ops!.send({ t: "token.create", token: { id: qe.thorn, sceneId, kind: "pc", name: "Thorn", size: "medium", x: 8, y: qe.row, visibility: "all", disposition: "ally", actor: { ref: run.thornId } } });
    await ops!.send({ t: "token.create", token: { id: qe.lurker, sceneId, kind: "monster", name: "Lurker", size: "medium", x: 9, y: qe.row, visibility: "dm", disposition: "hostile", actor: { inline: goblin } } });
    await ops!.send({ t: "token.create", token: { id: qe.goblinA, sceneId, kind: "monster", name: "Goblin A", size: "medium", x: 6, y: qe.row, visibility: "all", disposition: "hostile", actor: { inline: goblin } } });
    await ops!.send({ t: "token.create", token: { id: qe.goblinB, sceneId, kind: "monster", name: "Goblin B", size: "medium", x: 3, y: qe.row, visibility: "all", disposition: "hostile", actor: { inline: goblin } } });
    await waitFor("the goblins on Pat's phone", () => playerSocket.state?.tokens[qe.goblinB] ?? null);
    // A second DM computer, its socket routed from the start so an apply can wait on the wire.
    qe.context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    await qe.context.addCookies(await dmContext.cookies(server.origin));
    qe.desk = await qe.context.newPage();
    qe.console.attach(qe.desk);
    qe.wire = await routedSocket(qe.desk);
    const { page } = qeDesk();
    await page.goto(`${server.origin}/r/${run.roomId}`);
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    await page.locator(".konvajs-content").first().waitFor();
    await closeAll(player);
    await player.setViewportSize({ width: 390, height: 844 });

    await openSideTab(page, "Dice");
    const last = page.locator("[data-dice-last]");
    const none = await rollWithEnter(page, dmSocket, "2d6");
    await last.getByText(String(none.rolls[0]!.total), { exact: true }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await last.locator("[data-apply-to]").count(), 0, "chips under a roll for no creature with nothing selected");

    await tapCell(page, bounds, { x: 8, y: qe.row });
    await page.getByRole("dialog", { name: "Thorn actions" }).waitFor();
    const one = await rollWithEnter(page, dmSocket, "2d6");
    await last.getByText(String(one.rolls[0]!.total), { exact: true }).waitFor();
    await last.getByRole("group", { name: "Apply to" }).waitFor();
    assert.deepEqual(await chipNames(last), ["Thorn"], "a roll for no creature offers the selection alone");
    assert.equal(await last.getByRole("button", { name: `Apply ${one.rolls[0]!.total} damage to Thorn`, exact: true }).count(), 1, "the chip's name");
    // A roll of the DM's that Pat sees comes to him as a toast with no chips: a player's chips are for his own rolls.
    const patToast = player.locator("[data-toast]").filter({ hasText: new RegExp(`Dana the DM rolled ${one.rolls[0]!.total}`) });
    await patToast.first().waitFor();
    assert.equal(await player.locator("[data-toast-sends], [data-apply-to]").count(), 0, "Pat's toast of the DM's roll carries chips");
    await shots.take(page, "qe-1-typed-roll-thorn-chip");
  });

  test("qe-2. a chip the server refuses says why under the roll and stays offered, and Thorn's HP stands (QOL audit Q2)", async () => {
    const { page, wire } = qeDesk();
    const last = page.locator("[data-dice-last]");
    const chip = last.getByRole("button", { name: /^Apply \d+ damage to Thorn$/ });
    const before = hpOf(qe.thorn);
    // An amount below 0, which the server's own check refuses in its words.
    wire.spoil = (frame) => (frame.includes('"t":"actor.hp"') ? frame.replace(/"amount":\d+/, '"amount":-1') : frame);
    await chipsReady(last);
    try {
      await chip.click();
      const said = last.locator("[data-apply-to] p");
      await said.waitFor();
      const words = (await said.innerText()).trim();
      assert.ok(words.length > 0 && words !== "Applied to Thorn.", `the row's words: ${words}`);
      assert.equal(await chip.count(), 1, "a refused chip left the row");
      assert.equal(hpOf(qe.thorn), before, "a refused apply changed Thorn's HP");
      await shots.take(page, "qe-2-refused-in-row");
    } finally {
      wire.spoil = null;
    }
  });

  test("qe-2b. a typed roll carries the damage type its words name, so its chip halves it on Thorn, who resists it; a double tap whose answer comes between its halves reads as one press; and a chip turned away while another waits keeps its words once that one lands", async () => {
    const { page, wire } = qeDesk();
    const bounds = dmSocket.state!.scenes[dmSocket.state!.meta.playerSceneId!]!.bounds;
    const last = page.locator("[data-dice-last]");
    const line = (words: string) => last.locator("[data-apply-to] p").filter({ hasText: words });
    const full = THORN_ACTOR.hp.max;
    /** A typed roll with its chips ready, and its total. Thorn is at full HP again. */
    const typed = async (text: string): Promise<number> => {
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.thorn }, change: { kind: "set", cur: full } });
      const { rolls } = await rollWithEnter(page, dmSocket, text);
      assert.equal(rolls[0]!.type, "slashing");
      await last.getByText(String(rolls[0]!.total), { exact: true }).waitFor();
      await chipsReady(last);
      return rolls[0]!.total;
    };
    const chip = (total: number, name: string) => last.getByRole("button", { name: new RegExp(`^(Apply|Applied) ${total} Slashing damage to ${name}$`) });
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, defenses: { slashing: "resistant" } } } });
    try {
      // The second half goes as soon as the page shows the hit, which has to be within a double tap's time of the first.
      let gap = Infinity;
      for (let i = 0; i < 5 && gap >= PRESS_AGAIN_MS; i++) {
        const total = await typed("4d6 slashing damage");
        const applies = sentOps(wire.sent, "actor.hp");
        gap = await chip(total, "Thorn").evaluate((el) => {
          const page = globalThis as unknown as { requestAnimationFrame(run: () => void): void };
          const button = el as unknown as { click(): void; getAttribute(name: string): string | null };
          const first = performance.now();
          button.click();
          return new Promise<number>((done) => {
            const look = () => {
              if (button.getAttribute("aria-disabled") !== "true") return page.requestAnimationFrame(look);
              button.click();
              done(performance.now() - first);
            };
            page.requestAnimationFrame(look);
          });
        });
        await waitFor("Thorn hurt by half the roll", () => (hpOf(qe.thorn) === full - Math.floor(total / 2) ? true : null));
        assert.equal(sentOps(wire.sent, "actor.hp"), applies + 1, "a double tap sent the damage twice");
      }
      assert.ok(gap < PRESS_AGAIN_MS, `the case under test: the answer came between two halves of a double tap, ${Math.round(gap)} ms apart`);
      await line("Applied to Thorn.").waitFor();
      await page.waitForTimeout(300);
      assert.equal((await last.locator("[data-apply-to] p").innerText()).trim(), "Applied to Thorn.", "the second half of a double tap spoke");
      await shots.take(page, "qe-2b-typed-type-and-double-tap");

      await page.keyboard.down("Shift");
      await tapCell(page, bounds, { x: 6, y: qe.row });
      await page.keyboard.up("Shift");
      const total = await typed("2d6 slashing damage");
      assert.deepEqual(await chipNames(last), ["Thorn", "Goblin A"]);
      const goblin = hpOf(qe.goblinA);
      wire.hold = /"t":"actor\.hp"/;
      try {
        await chip(total, "Thorn").click();
        await waitFor("the apply on the wire", () => (wire.held.length === 1 ? true : null));
        await chip(total, "Goblin A").click();
        await line("Already applying this roll.").waitFor();
      } finally {
        release(wire);
      }
      await waitFor("Thorn hurt", () => (hpOf(qe.thorn) === full - Math.floor(total / 2) ? true : null));
      await waitFor("Thorn's chip checked", async () => ((await chip(total, "Thorn").getAttribute("aria-disabled")) === "true" ? true : null));
      await pressSettled();
      assert.equal((await last.locator("[data-apply-to] p").innerText()).trim(), "Already applying this roll.", "the first chip's answer took the second's words");
      assert.equal(hpOf(qe.goblinA), goblin, "the chip that was turned away hit Goblin A");
      await shots.take(page, "qe-2b-turned-away-words-stay");
      await chip(total, "Goblin A").click();
      await line("Applied to Thorn and Goblin A.").waitFor();
      await waitFor("Goblin A hurt by the next press", () => (hpOf(qe.goblinA) === goblin - total ? true : null));
    } finally {
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: THORN_STATS } });
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.thorn }, change: { kind: "set", cur: full } });
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.goblinA }, change: { kind: "set", cur: 30 } });
    }
  });

  test("qe-2c. a typed roll that names a damage type and not the word damage has its chip under Apply to and in an HP entry, and a d20's has neither", async () => {
    const { page } = qeDesk();
    const bounds = dmSocket.state!.scenes[dmSocket.state!.meta.playerSceneId!]!.bounds;
    const last = page.locator("[data-dice-last]");
    await tapCell(page, bounds, { x: 6, y: qe.row });
    const win = page.getByRole("dialog", { name: "Goblin A actions" });
    await win.waitFor();
    const use = win.getByRole("button", { name: /^Use \d+ \((fire|cold)\)$/ });
    const typed = async (text: string): Promise<number> => {
      const { rolls } = await rollWithEnter(page, dmSocket, text);
      await last.getByText(String(rolls[0]!.total), { exact: true }).waitFor();
      return rolls[0]!.total;
    };
    try {
      await typed("1d20+3 cold");
      await page.waitForTimeout(300);
      assert.deepEqual([await last.locator("[data-apply-to]").count(), await use.count()], [0, 0], "a d20's roll offers itself as damage");

      let hp = hpOf(qe.goblinA);
      const first = await typed("2d6+3 fire");
      await chipsReady(last);
      assert.deepEqual(await chipNames(last), ["Goblin A"]);
      await last.getByRole("button", { name: `Apply ${first} Fire damage to Goblin A`, exact: true }).click();
      await waitFor("Goblin A hurt by the chip", () => (hpOf(qe.goblinA) === hp - first ? true : null));

      hp = hpOf(qe.goblinA);
      const second = await typed("2d6+3 fire");
      await win.getByRole("button", { name: `Use ${second} (fire)`, exact: true }).click();
      await shots.take(page, "qe-2c-typed-fire");
      await applyHp(win, "Damage");
      await waitFor("Goblin A hurt by the entry", () => (hpOf(qe.goblinA) === hp - second ? true : null));
    } finally {
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.goblinA }, change: { kind: "set", cur: 30 } });
    }
  });

  test("qe-2d. two damage types typed roll both, each with its type, as one damage with one chip; dice that cannot be read roll nothing and say so; and dmg says damage", async () => {
    const { page } = qeDesk();
    const last = page.locator("[data-dice-last]");
    const note = page.locator("[data-dice-note]");
    const full = THORN_ACTOR.hp.max;
    const bounds = dmSocket.state!.scenes[dmSocket.state!.meta.playerSceneId!]!.bounds;
    await tapCell(page, bounds, { x: 8, y: qe.row });
    await page.getByRole("dialog", { name: "Thorn actions" }).waitFor();
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, defenses: { fire: "immune" } } } });
    await ops!.send({ t: "actor.hp", target: { tokenId: qe.thorn }, change: { kind: "set", cur: full } });
    try {
      await field(page).fill("2d6 fire + 1d8 cold");
      assert.equal(await note.textContent(), "2d6 Fire + 1d8 Cold: 3 to 20", "both parts read before the roll");
      await shots.take(page, "qe-2d-both-read");
      const { rolls } = await rollWithEnter(page, dmSocket, "2d6 fire + 1d8 cold");
      assert.deepEqual(rolls.map((r) => [r.formula, r.type]), [["2d6", "fire"], ["1d8", "cold"]]);
      const [fire, cold] = rolls.map((r) => r.total) as [number, number];
      await last.getByText(String(fire + cold), { exact: true }).waitFor();
      await chipsReady(last);
      await shots.take(page, "qe-2d-both-rolled");
      await last.getByRole("button", { name: `Apply ${fire} Fire damage + ${cold} Cold damage to Thorn`, exact: true }).click();
      await waitFor("Thorn, immune to Fire, hurt by the Cold alone", () => (hpOf(qe.thorn) === full - cold ? true : null));

      const before = diceLines(dmSocket).length;
      for (const [text, words] of [["1d20+5 to hit, 2d6+3 slashing", "Two rolls. Roll the d20 first."], ["1d6 goblins, 1d4 wolves", "Roll these one at a time."], ["2d6 fire + 1d8 cld", "Did you mean cold?"], ["4d6 keep 3", "Keep: 4d6kh3. Drop: 4d6dl1."], ["2d6 fire + dX cold", "Not understood: + dX cold"]] as const) {
        await field(page).fill(text);
        await field(page).press("Enter");
        await note.getByRole("alert").waitFor();
        assert.equal((await note.innerText()).trim(), words);
        assert.equal(await field(page).inputValue(), text, "the words stay to be put right");
        await page.waitForTimeout(PRESS_AGAIN_MS);
      }
      await shots.take(page, "qe-2d-not-understood");
      assert.equal(diceLines(dmSocket).length, before, "nothing rolled");

      // A slip of a type is asked about before the roll, which goes out as typed.
      await field(page).fill("2d6 frie");
      assert.equal((await note.innerText()).replace(/\s+/g, " ").trim(), "Did you mean fire? 2d6, frie: 2 to 12");
      await shots.take(page, "qe-2d-did-you-mean");
      const frie = (await rollWithEnter(page, dmSocket, "2d6 frie")).rolls;
      assert.deepEqual(frie.map((r) => [r.formula, r.label, r.type]), [["2d6", "frie", undefined]]);
      const stats = (await rollWithEnter(page, dmSocket, "4d6, drop the lowest one")).rolls;
      assert.deepEqual(stats.map((r) => [r.formula, r.label]), [["4d6kh3", undefined]], "the lowest die is dropped");

      const save = (await rollWithEnter(page, dmSocket, "1d20+3 save vs 8d6 fire")).rolls;
      assert.deepEqual(save.map((r) => [r.formula, r.label, r.type]), [["1d20+3", "save vs 8d6 fire", undefined]], "dice that only say what the save is for");
      await last.getByText("save vs 8d6 fire", { exact: true }).waitFor();

      const named = (await rollWithEnter(page, dmSocket, "1d10 force + 1d6 necrotic hex")).rolls;
      assert.deepEqual(named.map((r) => [r.formula, r.label, r.type]), [["1d10", "Force and Necrotic damage (hex), Force", "force"], ["1d6", "Force and Necrotic damage (hex), Necrotic", "necrotic"]], "a word after a type names its dice");
      const [force, necrotic] = named.map((r) => r.total) as [number, number];
      await last.getByRole("button", { name: `Apply ${force} Force damage + ${necrotic} Necrotic damage to Thorn`, exact: true }).waitFor();
      await page.getByRole("button", { name: `Use ${force + necrotic} (Force and Necrotic damage, hex)`, exact: true }).waitFor();
      await shots.take(page, "qe-2d-named-part");

      await field(page).fill("1d8+3 longsword + 2d6 sneak attack");
      assert.equal(await note.textContent(), "1d8+3+2d6, longsword, sneak attack: 6 to 23", "added dice with no damage type read as one sum");
      const sum = (await rollWithEnter(page, dmSocket, "1d8+3 longsword + 2d6 sneak attack")).rolls;
      assert.deepEqual(sum.map((r) => [r.formula, r.label, r.type, r.faces.length]), [["1d8+3+2d6", "longsword, sneak attack", undefined, 3]]);
      await last.getByText("longsword, sneak attack", { exact: true }).waitFor();
      await shots.take(page, "qe-2d-sum");

      const plain = (await rollWithEnter(page, dmSocket, "2d6+3 Fire dmg")).rolls[0]!;
      assert.equal(plain.type, "fire");
      await last.getByRole("button", { name: `Apply ${plain.total} Fire damage to Thorn`, exact: true }).waitFor();
    } finally {
      await field(page).fill("");
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: THORN_STATS } });
      await ops!.send({ t: "actor.hp", target: { tokenId: qe.thorn }, change: { kind: "set", cur: full } });
    }
  });

  test("ds-3. a damage roll's chips move the field once: the rolls after it leave it where it is, with the rolls before them in the room the chips took, and scrolled to the attacks nothing under the newest roll moves as chips come and go, in a browser that holds a scrolled panel still by itself and in one that does not", async () => {
    const { page } = qeDesk();
    await openSideTab(page, "Dice");
    const pane = page.getByRole("tabpanel", { name: sideTabName("Dice") });
    const last = pane.locator("[data-dice-last]");
    const rolls = page.getByRole("region", { name: "Rolls for Thorn" });
    const attack = rolls.getByRole("button", { name: /^Attack, Longsword$/ });
    const damage = rolls.getByRole("button", { name: /^Damage, Longsword$/ });
    await attack.waitFor();
    // Not the attack itself, whose natural 20 would light Critical and rename Damage.
    await rollWithEnter(page, dmSocket, "1d20 Luck");
    const luck = pane.getByRole("button", { name: /^Roll again: 1d20 Luck/ }).first();
    await luck.waitFor();
    // The formula field keeps the focus from here on, scrolled out of sight too, as after a roll by Enter.
    await field(page).focus();
    type Scroller = { scrollTop: number; clientHeight: number; style: { overflowAnchor: string }; getBoundingClientRect(): { top: number } };
    const places = () =>
      last.evaluate((el) => {
        type El = { getBoundingClientRect(): { top: number; bottom: number }; closest(s: string): El | null; querySelector(s: string): El; nextElementSibling: El };
        const box = el as unknown as El;
        return { foot: box.getBoundingClientRect().bottom, field: box.nextElementSibling.getBoundingClientRect().top };
      });
    const newLine = async (press: Locator, chips: boolean) => {
      await waitFor("the button at rest", async () => ((await press.getAttribute("aria-busy")) === null ? true : null));
      await pressSettled();
      const before = diceLines(dmSocket).length;
      // Not a click, which would scroll the button into view.
      await press.dispatchEvent("click");
      const line = await waitFor("the roll's line", () => diceLines(dmSocket).slice(before).at(-1)?.data ?? null);
      await last.locator("[data-dice-open]").getByText(String(line.rolls[0]!.total), { exact: true }).first().waitFor();
      if (chips) await last.locator("[data-apply-chips]").waitFor();
      else await last.locator("[data-apply-chips]").waitFor({ state: "detached" });
    };
    const scroll = (to: "top" | "attacks") =>
      attack.evaluate((el, where) => {
        const body = (el as unknown as { closest(s: string): Scroller }).closest("[data-pane-body]");
        const top = (el as unknown as Scroller).getBoundingClientRect().top - body.getBoundingClientRect().top;
        body.scrollTop = where === "top" ? 0 : body.scrollTop + top - body.clientHeight / 2;
      }, to);
    for (const anchoring of ["", "none"]) {
      const which = anchoring === "" ? "as the browser is" : "with no scroll anchoring";
      await attack.evaluate((el, value) => ((el as unknown as { closest(s: string): Scroller }).closest("[data-pane-body]").style.overflowAnchor = value), anchoring);
      await scroll("top");
      await newLine(damage, true);
      const grown = await places();
      assert.ok(Math.abs(grown.field - grown.foot - 8) <= 1, `${which}: room was left under the chips: ${JSON.stringify(grown)}`);
      await shots.take(page, `ds-3-top-damage${anchoring}`);
      await newLine(luck, false);
      const after = await places();
      assert.ok(after.foot < grown.foot - 20, `${which}: the box is as tall as what it shows`);
      // Attack and damage so stand together, and the results end right at the field.
      const list = pane.locator("[data-earlier-rolls]");
      const rows = list.locator("li");
      const labels = list.locator("[data-result-label]");
      await waitFor("the damage under the newest roll", async () => ((await labels.first().textContent()) === "Longsword damage, Slashing" ? true : null), 3_000);
      assert.equal(await labels.nth(1).textContent(), "Luck", `${which}: the roll before the damage is second`);
      const held = (await list.boundingBox())!;
      assert.ok(Math.abs(held.y - after.foot) <= 1 && Math.abs(after.field - held.y - held.height - 8) <= 1, `${which}: an empty room stands by the earlier rolls: ${JSON.stringify({ held, after })}`);
      for (const row of await rows.all()) {
        const box = (await row.boundingBox())!;
        assert.ok(box.height >= 32 && box.y + box.height <= held.y + held.height + 0.5, `${which}: an earlier roll is cut: ${JSON.stringify({ box, held })}`);
      }
      assert.equal(await list.getAttribute("aria-hidden"), "true", "a reader hears the newest roll alone");
      assert.deepEqual(alignmentLines(await measureAlignment(list), "the earlier rolls 1280x800 100%"), []);
      assert.equal(after.field, grown.field, `${which}: the next roll moved the field`);
      await shots.take(page, `ds-3-top-then-luck${anchoring}`);
      await newLine(damage, true);
      assert.equal((await places()).field, grown.field, `${which}: chips that had room moved the field`);
      await newLine(luck, false);

      await scroll("attacks");
      await page.waitForTimeout(300);
      const button = (await attack.boundingBox())!.y;
      for (const [press, chips] of [[damage, true], [luck, false], [damage, true], [luck, false]] as const) {
        await newLine(press, chips);
        const now = (await attack.boundingBox())!.y;
        assert.ok(Math.abs(now - button) <= 0.5, `${which}: ${chips ? "chips coming" : "chips going"} moved the attacks by ${now - button} px`);
      }
      await shots.take(page, `ds-3-scrolled${anchoring}`);
      await scroll("top");
      const back = await places();
      assert.equal(await pane.locator("[data-earlier-rolls] li").count(), 0, `${which}: back at the top the earlier rolls still stood`);
      assert.ok(Math.abs(back.field - back.foot - 8) <= 1, `${which}: back at the top an empty room still stood: ${JSON.stringify(back)}`);
    }
    await attack.evaluate((el) => ((el as unknown as { closest(s: string): Scroller }).closest("[data-pane-body]").style.overflowAnchor = ""));

    // A panel made shorter at the same width, as by the bar between two panels, keeps no more room than leaves the quick dice whole.
    await scroll("top");
    await newLine(damage, true);
    await newLine(luck, false);
    const body = last.locator("xpath=ancestor::*[@data-pane-body]");
    const tall = (px: string) => body.evaluate((el, height) => ((el as unknown as { style: { maxHeight: string } }).style.maxHeight = height), px);
    const d20 = pane.getByRole("button", { name: "Add a d20", exact: true });
    const cut = async () => {
      const [die, view] = [(await d20.boundingBox())!, (await body.boundingBox())!];
      return die.y + die.height - view.y - view.height;
    };
    // Dice still in the air would end with the panel's new size, and the panel then draws again for them.
    await settled(page);
    await tall("230px");
    await waitFor("the quick dice whole in the shorter panel", async () => ((await cut()) <= 0.5 ? true : null), 3_000);
    await tall("");
  });

  test("ds-4. on a small sideways phone an attack's comparison with long names lets its box go of the panel's top, as chips do, so the attacks under it stay in reach, and each new attack brings the panel back to its result", async () => {
    const { page } = qeDesk();
    // Creatures of its own beside Thorn, since one renamed and named back would keep a number.
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const guards = ["Halberdier", "Crossbowman", "Standard bearer", "Quartermaster"].map((name, i) => ({ id: uuidv7(), name: `${name} of the Seventh Lantern Company`, x: 7 + (i % 3), y: qe.row - 1 + 2 * Math.floor(i / 3) }));
    for (const g of guards) await ops!.send({ t: "token.create", token: { id: g.id, sceneId, kind: "monster", name: g.name, size: "medium", x: g.x, y: g.y, visibility: "all", disposition: "hostile", actor: { inline: { ...THORN_ACTOR, ac: 12 } } } });
    await openSideTab(page, "Dice");
    const rolls = page.getByRole("region", { name: "Rolls for Thorn" });
    const attack = rolls.getByRole("button", { name: /^Attack, Longsword$/ });
    const critical = rolls.getByRole("button", { name: "Critical Hit for Longsword's next damage", exact: true });
    await attack.waitFor();
    try {
      await page.setViewportSize({ width: 480, height: 320 });
      const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const body = sheet.locator("[data-pane-body]");
      const last = sheet.locator("[data-dice-last]");
      const words = last.locator("[data-attack-line]");
      await attack.scrollIntoViewIfNeeded();
      // A natural 1 or 20 is compared with nobody.
      let compared = false;
      for (let i = 0; i < 20 && !compared; i++) {
        await pressSettled();
        const before = diceLines(dmSocket).length;
        await attack.click();
        const line = await waitFor("the attack's line", () => diceLines(dmSocket)[before]?.data ?? null);
        await last.locator("[data-dice-open]").getByText(String(line.rolls[0]!.total), { exact: true }).first().waitFor();
        compared = /^Against /.test(await words.innerText());
      }
      assert.ok(compared, "no attack in 20 was compared");
      const look = () => body.evaluate((el) => {
        type El = { scrollTop: number; clientHeight: number; querySelector(s: string): El; offsetHeight: number };
        const pane = el as unknown as El;
        const box = pane.querySelector("[data-dice-last]");
        return { top: pane.scrollTop, room: pane.clientHeight - box.offsetHeight, position: (globalThis as unknown as { getComputedStyle(e: unknown): { position: string } }).getComputedStyle(box).position };
      });
      const landed = await look();
      assert.ok(landed.room < 48, `the case under test: the box leaves ${landed.room} px`);
      assert.deepEqual([landed.top, landed.position], [0, "relative"], "the result is pinned, or out of sight");
      await shots.take(page, "ds-4-long-comparison");
      await attack.scrollIntoViewIfNeeded();
      const [button, view] = [(await attack.boundingBox())!, (await body.boundingBox())!];
      assert.ok(button.y >= view.y - 0.5 && button.y + button.height <= view.y + view.height + 0.5, "Attack is out of reach");
      assert.ok((await last.boundingBox())!.y + landed.room < view.y, "the box still stands over the attacks");
    } finally {
      await page.setViewportSize({ width: 1280, height: 800 });
      if ((await critical.getAttribute("aria-pressed")) === "true") await critical.click();
      for (const g of guards) await ops!.send({ t: "token.delete", tokenId: g.id });
    }
  });

  test("crit-1. in a fight a critical attack's Critical waits for its damage, through the turn's later Attack, Again and shared attack and through Next, and each of them a round later takes it back", async () => {
    const { page } = qeDesk();
    const sceneId = dmSocket.state!.meta.playerSceneId!;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    const last = page.locator("[data-dice-last]");
    const rolls = page.getByRole("region", { name: "Rolls for Thorn" });
    const attack = rolls.getByRole("button", { name: /^Attack, Longsword$/ });
    const critical = rolls.getByRole("button", { name: "Critical Hit for Longsword's next damage", exact: true });
    // Critical on 18 to 20, so the few critical attacks this needs come soon. The DM rolls them, since a player may roll only 20 at once.
    const stats = { ...THORN_STATS, critOn: 18 as const };
    const cass = { character: uuidv7(), token: uuidv7() };
    const [thornTurn, goblinTurn] = [uuidv7(), uuidv7()];
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats } });
    await ops!.send({ t: "character.create", character: { id: cass.character, name: "Cass", size: "medium", ownerIds: [], actor: THORN_ACTOR, level: 5, stats } });
    await ops!.send({ t: "token.create", token: { id: cass.token, sceneId, kind: "pc", name: "Cass", size: "medium", x: 7, y: qe.row, visibility: "all", disposition: "ally", actor: { ref: cass.character } } });
    await ops!.send({ t: "encounter.start", entries: [{ id: thornTurn, tokenId: qe.thorn, value: 20 }, { id: goblinTurn, tokenId: qe.goblinA, value: 10 }] });
    await ops!.send({ t: "encounter.next" });
    try {
      const nextTurn = page.locator("header[data-rvtt-topbar]").getByRole("button", { name: "Next turn", exact: true });
      const next = async (to: string) => {
        await nextTurn.click();
        await waitFor("the next turn", () => (dmSocket.state?.encounter?.activeEntryId === to ? true : null));
        await pressSettled();
      };
      const aRoundLater = async () => {
        await next(goblinTurn);
        await next(thornTurn);
      };
      await nextTurn.waitFor();
      await waitFor("the wider range on the DM's computer", () => (dmSocket.state?.characters[run.thornId]?.stats?.critOn === 18 ? true : null));

      /** The critical attacks whose damage is still to roll. */
      let waiting = 0;
      let rolled = 0;
      const chipIs = (when: string, on = waiting > 0) => waitFor(`the Critical ${on ? "on" : "off"} ${when}`, async () => ((await critical.getAttribute("aria-pressed")) === String(on) ? true : null));
      const newLine = async (what: string, press: Locator): Promise<DiceLine> => {
        // The DM may roll 100 at once, then two a second.
        if (++rolled > 80) await sleep(600);
        // This socket can hear a line before the page does, whose button takes no press until then.
        await waitFor(`${what} at rest`, async () => ((await press.getAttribute("aria-busy")) === null ? true : null));
        // Nor does one pressed a moment ago (features/dice/rollPress.ts).
        await pressSettled();
        const before = diceLines(dmSocket).length;
        await press.click();
        return waitFor(`the line of ${what}`, () => diceLines(dmSocket).slice(before).at(-1)?.data ?? null);
      };
      const swings = {
        Attack: () => newLine("the Attack", attack),
        Again: () => newLine("Again", last.getByRole("button", { name: "Again", exact: true })),
        "the shared attack": async () => {
          await page.keyboard.down("Shift");
          await tapCell(page, bounds, { x: 7, y: qe.row });
          await page.keyboard.up("Shift");
          const shared = page.locator('section[aria-label="Group rolls"]').getByRole("group", { name: "Longsword for 2", exact: true });
          const line = await newLine("the shared attack", shared.getByRole("button", { name: /^Longsword for 2(, |$)/ }));
          assert.equal(line.rolls.length, 2, "Thorn's and Cass's");
          await tapCell(page, bounds, { x: 8, y: qe.row });
          await attack.waitFor();
          return line;
        },
      };
      /** One attack, with the chip read after it, and whether it was a critical of Thorn's alone. */
      const swing = async (how: keyof typeof swings): Promise<boolean> => {
        const line = await swings[how]();
        assert.equal(line.rolls[0]!.label, "Longsword");
        const crit = line.rolls.length === 1 && line.rolls[0]!.faces[0]! >= 18;
        if (crit) waiting++;
        await chipIs(`after ${how} rolled ${line.rolls.map((r) => r.faces[0]).join(" and ")}`);
        return crit;
      };
      const criticalAttack = async () => {
        for (let i = 0; i < 150; i++) if (await swing("Attack")) return;
        assert.fail("no critical attack in 150");
      };
      /** Damage rolls until one is plain: a critical one for each critical attack that waits, then the next hit's own. */
      const damages = async () => {
        for (;;) {
          const crit = waiting > 0;
          const line = await newLine("the damage", rolls.getByRole("button", { name: crit ? /^Damage, Longsword, Critical/ : /^Damage, Longsword$/ }));
          assert.deepEqual(line.rolls.map((r) => [r.formula, r.crit !== undefined]), [[crit ? "2d8+3" : "1d8+3", crit]]);
          if (!crit) return;
          waiting--;
          await chipIs("after its damage");
        }
      };

      await criticalAttack();
      for (const how of ["Again", "the shared attack", "Attack"] as const) await swing(how);
      await critical.scrollIntoViewIfNeeded();
      await shots.take(page, "crit-1-waits-through-the-turn");
      await damages();

      await criticalAttack();
      await next(goblinTurn);
      await chipIs("after Next");
      await damages();
      await next(thornTurn);

      for (const how of ["Attack", "Again", "the shared attack"] as const) {
        do {
          await criticalAttack();
          await aRoundLater();
          await chipIs("on his next turn");
          waiting = 0;
        } while (await swing(how));
        await damages();
      }

      await critical.click();
      await newLine("the attack under a Critical pressed by hand", attack);
      await waitFor("the row at rest", async () => ((await attack.getAttribute("aria-busy")) === null ? true : null));
      await chipIs("pressed by hand", true);
      await aRoundLater();
      await newLine("his next turn's attack", attack);
      await waitFor("the row at rest", async () => ((await attack.getAttribute("aria-busy")) === null ? true : null));
      await chipIs("a round later, pressed by hand", true);
      await critical.scrollIntoViewIfNeeded();
      await shots.take(page, "crit-1-by-hand");
      const doubled = await newLine("the critical damage", rolls.getByRole("button", { name: /^Damage, Longsword, Critical/ }));
      assert.ok(doubled.rolls[0]!.crit !== undefined, "and doubles the damage");
      await chipIs("after the damage", false);
    } finally {
      await ops!.send({ t: "encounter.end" });
      await ops!.send({ t: "token.delete", tokenId: cass.token });
      await ops!.send({ t: "character.delete", characterId: cass.character });
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, critOn: null } } });
      // Pat's phone tells of each roll, and the next steps read its toasts.
      await waitFor("Pat's toasts gone", async () => ((await player.locator("[data-toast]").count()) === 0 ? true : null), 30_000);
    }
  });

  test("crit-2. a critical attack of Pat's lights the Critical on both his pages and after a reload, either one's damage puts it out on both, and of two pressed at once one is rolled and the other refused", async () => {
    // Pat's tablet, whose roll can wait on the wire while his phone rolls.
    const context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, critOn: 18 as const } } });
    try {
      await context.addCookies(await playerContext.cookies(server.origin));
      const tablet = await context.newPage();
      const watch = new ConsoleWatch("pat-tablet");
      watch.attach(tablet);
      const wire = await routedSocket(tablet);
      await tablet.goto(`${server.origin}/r/${run.roomId}`);
      await tablet.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(player);
      await openDicePhone(tablet);
      await waitFor("the wider range on Pat's phone", () => (playerSocket.state?.characters[run.thornId]?.stats?.critOn === 18 ? true : null));

      const chip = (page: Page) => thornRolls(page).getByRole("button", { name: "Critical Hit for Longsword's next damage", exact: true });
      const damage = (page: Page) => thornRolls(page).getByRole("button", { name: /^Damage, Longsword/ });
      const lit = async (when: string, on: boolean) => {
        for (const [who, page] of [["phone", player], ["tablet", tablet]] as const) await waitFor(`the Critical ${on ? "on" : "off"} on the ${who} ${when}`, async () => ((await chip(page).getAttribute("aria-pressed")) === String(on) ? true : null));
      };
      let rolled = 0;
      const newLine = async (what: string, press: Locator): Promise<DiceLine> => {
        // A player may roll 20 at once, then one a second.
        if (++rolled > 10) await sleep(1_100);
        await waitFor(`${what} at rest`, async () => ((await press.getAttribute("aria-busy")) === null ? true : null));
        await pressSettled();
        const before = diceLines(dmSocket).length;
        await press.tap();
        return waitFor(`the line of ${what}`, () => diceLines(dmSocket).slice(before).at(-1)?.data ?? null);
      };
      const criticalAttack = async (page: Page): Promise<DiceLine> => {
        for (let i = 0; i < 80; i++) {
          const line = await newLine("the attack", thornRolls(page).getByRole("button", { name: /^Attack, Longsword$/ }));
          if (line.rolls[0]!.faces[0]! >= 18) return line;
        }
        assert.fail("no critical attack in 80");
      };

      // Whatever the steps before left waiting is rolled.
      for (const page of [player, tablet]) while ((await chip(page).getAttribute("aria-pressed")) === "true") await newLine("an earlier 20's damage", damage(page));
      const attack = await criticalAttack(player);
      await lit("after the phone's attack", true);
      await tablet.reload();
      await tablet.getByRole("status", { name: "Connected" }).first().waitFor();
      await openDicePhone(tablet);
      await lit("after a reload", true);
      await chip(tablet).scrollIntoViewIfNeeded();
      await shots.take(tablet, "crit-2-other-page-after-reload");
      const doubled = await newLine("the tablet's damage", damage(tablet));
      assert.deepEqual([doubled.rolls[0]!.formula, doubled.spent], ["2d8+3", attack.batch], "it names the attack it spent");
      await lit("after the tablet's damage", false);
      const plain = await newLine("the phone's damage", damage(player));
      assert.deepEqual([plain.rolls[0]!.formula, plain.spent], ["1d8+3", undefined]);

      await criticalAttack(tablet);
      await lit("after the tablet's attack", true);
      wire.hold = /"dice\.roll"/;
      await pressSettled();
      await damage(tablet).tap();
      await waitFor("the tablet's damage on the wire", () => (wire.held.length === 1 ? true : null));
      const first = await newLine("the phone's critical damage", damage(player));
      assert.equal(first.rolls[0]!.formula, "2d8+3");
      const lines = diceLines(dmSocket).length;
      release(wire);
      const last = tablet.locator("[data-dice-last]");
      await last.getByText(CRITICAL_SPENT, { exact: true }).waitFor();
      assert.equal(await last.getByRole("button", { name: "Again", exact: true }).count(), 0, "Again would roll it with no attack to spend");
      await lit("once both were pressed", false);
      await shots.take(tablet, "crit-2-refused");
      assert.equal(diceLines(dmSocket).length, lines, "the refused damage rolled no die");
      assert.equal((await newLine("the tablet's next damage", damage(tablet))).rolls[0]!.formula, "1d8+3");
      assert.deepEqual(watch.errors, [], "the tablet logged errors");
    } finally {
      await context.close();
      await closeAll(player);
      await ops!.send({ t: "character.update", characterId: run.thornId, patch: { stats: { ...THORN_STATS, critOn: null } } });
      // The DM's computer tells of Pat's rolls too, and the next steps count the toasts on both.
      for (const page of [player, qeDesk().page]) await waitFor("the toasts gone", async () => ((await page.locator("[data-toast]").count()) === 0 ? true : null), 30_000);
    }
  });

  test("qe-3. Pat's Longsword damage toasts on the DM's computer with Apply to naming Thorn's enemies nearest first, the hidden Lurker among them: held on the wire, the toast stays with its chip busy and the others off, and a tap on its words closes nothing; taken, it closes with Goblin A's HP down by the roll; refused, it stays and says why (QOL audit Q2)", async () => {
    const { page, wire } = qeDesk();
    // Toasts come while the Dice panel is not on screen.
    await openSideTab(page, "Initiative");
    const toast = (total: number) => page.locator("[data-toast]").filter({ hasText: new RegExp(`^Pat rolled ${total} for (Thorn, )?Longsword damage`) });
    const total = await patDamage();
    const shown = toast(total);
    await shown.getByRole("group", { name: "Apply to" }).waitFor();
    const names = await chipNames(shown);
    assert.deepEqual(names.slice(0, 3), ["Lurker", "Goblin A", "Goblin B"], `the toast's chips: ${names.join(", ")}`);
    assert.ok(!names.includes("Thorn"), "the roller among his own chips");
    const chip = shown.getByRole("button", { name: `Apply ${total} Slashing damage to Goblin A`, exact: true });
    const before = hpOf(qe.goblinA);
    const applies = sentOps(wire.sent, "actor.hp");
    wire.hold = /"t":"actor\.hp"/;
    try {
      await chip.click();
      await waitFor("the apply on the wire", () => (wire.held.length === 1 ? true : null));
      await waitFor("the toast's chip busy", async () => ((await chip.getAttribute("aria-busy")) === "true" ? true : null), 3_000);
      for (const name of names.filter((n) => n !== "Goblin A")) assert.equal(await shown.getByRole("button", { name: new RegExp(`to ${name}$`) }).isDisabled(), true, `${name}'s chip takes a tap while another waits`);
      // The words close a toast, but not one that waits.
      await shown.getByRole("button", { name: /^Pat rolled/ }).click();
      await page.waitForTimeout(400);
      assert.equal(await shown.count(), 1, "the toast closed while its chip waited");
      await shots.take(page, "qe-3-toast-busy");
    } finally {
      release(wire);
    }
    await shown.waitFor({ state: "detached" });
    await waitFor("Goblin A hurt by the roll", () => (hpOf(qe.goblinA) === before - total ? true : null));
    assert.equal(sentOps(wire.sent, "actor.hp"), applies + 1, "more than one apply went");

    const again = await patDamage();
    const refused = toast(again);
    await refused.getByRole("group", { name: "Apply to" }).waitFor();
    wire.spoil = (frame) => (frame.includes('"t":"actor.hp"') ? frame.replace(/"amount":\d+/, '"amount":-1') : frame);
    try {
      await refused.getByRole("button", { name: `Apply ${again} Slashing damage to Goblin B`, exact: true }).click();
      await refused.getByRole("alert").waitFor();
      assert.ok((await refused.getByRole("alert").innerText()).trim().length > 0, "the refusal says nothing");
      assert.equal(await refused.count(), 1, "a refused toast closed");
      await shots.take(page, "qe-3-toast-refused");
    } finally {
      wire.spoil = null;
    }
    await refused.getByRole("button", { name: /^Pat rolled/ }).click();
    await refused.waitFor({ state: "detached" });
  });

  test("qe-3b. Goblin A's HP entry applies Pat's roll, and then the toast's chip for Goblin A sends nothing, says so and keeps the toast, whose chip for Goblin B still applies and closes it", async () => {
    const { page, wire } = qeDesk();
    const bounds = dmSocket.state!.scenes[dmSocket.state!.meta.playerSceneId!]!.bounds;
    await openSideTab(page, "Initiative");
    await tapCell(page, bounds, { x: 6, y: qe.row });
    const win = page.getByRole("dialog", { name: "Goblin A actions" });
    await win.waitFor();
    const [a, b] = [hpOf(qe.goblinA), hpOf(qe.goblinB)];
    const total = await patDamage();
    const toast = page.locator("[data-toast]").filter({ hasText: new RegExp(`^Pat rolled ${total} for (Thorn, )?Longsword damage`) });
    await toast.getByRole("group", { name: "Apply to" }).waitFor();
    // By its roller: the DM's own last damage has a Use too, which can be for the same amount.
    const uses = win.getByRole("button", { name: new RegExp(`^Use ${total} \\(Pat's `) });
    const offered = await uses.count();
    await uses.first().click();
    await applyHp(win, "Damage");
    await waitFor("Goblin A hurt by the entry", () => (hpOf(qe.goblinA) === a - total ? true : null));
    // The entry offers an amount until the page has its own answer that it applied. The socket read above may hear of it first, and the toast's chip would then send.
    await waitFor("the page knows the roll as applied", async () => ((await uses.count()) < offered ? true : null));
    const applies = sentOps(wire.sent, "actor.hp");
    await toast.getByRole("button", { name: `Apply ${total} Slashing damage to Goblin A`, exact: true }).click();
    await toast.getByText("Already applied to Goblin A. Type the amount in its HP entry to apply it again.").waitFor();
    await page.waitForTimeout(400);
    assert.equal(await toast.count(), 1, "the toast closed on a creature its roll already hit");
    assert.equal(sentOps(wire.sent, "actor.hp"), applies, "the toast's chip sent the roll to Goblin A again");
    await shots.take(page, "qe-3b-toast-already-applied");
    await toast.getByRole("button", { name: `Apply ${total} Slashing damage to Goblin B`, exact: true }).click();
    await toast.waitFor({ state: "detached" });
    await waitFor("Goblin B hurt by the toast", () => (hpOf(qe.goblinB) === b - total ? true : null));
    assert.equal(hpOf(qe.goblinA), a - total, "Goblin A was hit twice");
  });

  test("qe-3c. with the Dice panel on screen Pat's damage still toasts with Apply to, beside the panel and over none of it, and his attack, which nothing applies, does not (LP103-DICE-OPEN)", async () => {
    const { page } = qeDesk();
    await openSideTab(page, "Dice");
    const dice = page.locator("[data-dice-panel]");
    await dice.waitFor();
    const before = diceLines(playerSocket).length;
    await openDicePhone(player);
    await thornRolls(player).getByRole("button", { name: /^Attack, Longsword$/ }).tap();
    await waitFor("Pat's attack", () => (diceLines(playerSocket).length > before ? true : null));
    const total = await patDamage();
    const toast = page.locator("[data-toast]").filter({ hasText: new RegExp(`^Pat rolled ${total} for (Thorn, )?Longsword damage`) });
    await toast.getByRole("group", { name: "Apply to" }).waitFor();
    assert.equal(await page.locator("[data-toast]").filter({ hasText: /^Pat rolled \d+ for (Thorn, )?Longsword(?! damage)/ }).count(), 0, "the attack toasted over the panel that shows it");
    const [at, panel] = [(await toast.boundingBox())!, (await dice.boundingBox())!];
    assert.ok(at.x + at.width <= panel.x || at.x >= panel.x + panel.width || at.y + at.height <= panel.y || at.y >= panel.y + panel.height, `the toast stands over the panel: ${JSON.stringify({ at, panel })}`);
    await shots.take(page, "qe-3c-toast-beside-the-panel");
    const was = hpOf(qe.goblinB);
    await toast.getByRole("button", { name: `Apply ${total} Slashing damage to Goblin B`, exact: true }).click();
    await toast.waitFor({ state: "detached" });
    await waitFor("Goblin B hurt by the toast", () => (hpOf(qe.goblinB) === was - total ? true : null));
  });

  test("qe-4. at 480 x 320 at 130%, where an open sheet stands over the whole screen, Pat's damage toast stands in the sheet as one row with its chips hidden, and a tap shows it whole with them (QOL audit Q2)", async () => {
    const { page } = qeDesk();
    const open = async (scale: number, size: { width: number; height: number }) => {
      await page.setViewportSize(size);
      await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
      await reopenRoom(page);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
    };
    await open(1.3, { width: 480, height: 320 });
    try {
      await closeAll(page);
      await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
      await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).click();
      await page.locator('dialog[data-rvtt-sheet][aria-label="Chat"]').waitFor();
      await closeAll(player);
      const total = await patDamage();
      const row = page.locator('[data-toast-form="row"]').filter({ has: page.getByRole("button", { name: new RegExp(`^Pat rolled ${total} for (Thorn, )?Longsword damage`) }) });
      await row.waitFor();
      // Mounted and hidden in the one row, which has no room for them.
      const sends = row.locator("[data-toast-sends]");
      assert.equal(await sends.count(), 1, "the row's chips are not mounted");
      assert.equal(await sends.isVisible(), false, "the one row shows its chips");
      await shots.take(page, "qe-4-toast-row");
      await row.getByRole("button", { name: /^Pat rolled/ }).click();
      const whole = page.locator('[data-toast-form="whole"]');
      await whole.locator("[data-toast-sends]").getByRole("button", { name: /to Goblin A$/ }).waitFor();
      assert.ok(await whole.locator("[data-toast-sends]").isVisible(), "the whole toast hides its chips");
      await shots.take(page, "qe-4-toast-whole");
      await whole.getByRole("button", { name: "Close", exact: true }).click();
    } finally {
      await closeAll(page);
      await open(1, { width: 1280, height: 800 });
    }
  });

  test("qe-5. with Players can apply damage and healing on, Pat's chips under his own Longsword damage name the goblins nearest Thorn and never the hidden Lurker; a chip closes the Dice sheet and fills Goblin A's HP entry with the roll and its preview, sending nothing until Apply (QOL audit Q2, D-261106-174)", async () => {
    await ops!.send({ t: "room.update", settings: { playersApplyDamage: true } });
    try {
      await waitFor("the setting on Pat's phone", () => playerSocket.state?.meta.settings.playersApplyDamage || null);
      const total = await patDamage();
      const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const last = sheet.locator("[data-dice-last]");
      await chipsReady(last);
      const names = await chipNames(last);
      assert.deepEqual(names.slice(0, 2), ["Goblin A", "Goblin B"], `Pat's chips: ${names.join(", ")}`);
      assert.ok(!names.includes("Lurker"), "Pat's chips name the hidden Lurker");
      assert.equal(playerSocket.everSaw(qe.lurker), false, "the hidden Lurker reached Pat's phone");
      const sent = playerSocket.sent.length;
      const before = hpOf(qe.goblinA);
      await js(player, `globalThis.focused = []; document.addEventListener("focusin", ({ target }) => focused.push(target.getAttribute("aria-label") || target.id || target.textContent.slice(0, 40) || target.tagName), true);`);
      await last.getByRole("button", { name: `Fill ${total} Slashing damage for Goblin A`, exact: true }).tap();
      await sheet.waitFor({ state: "hidden" });
      const entry = player.getByLabel("HP change", { exact: true }).first();
      await waitFor("the entry filled", async () => ((await entry.inputValue()) === String(total) ? true : null));
      await player.getByText(`${total} Slashing damage`).first().waitFor();
      // A phone keeps the keyboard down.
      const focus = await js<string>(player, `return \`focus went to \${focused.join(", then ") || "nothing"}, with a \${matchMedia("(pointer: coarse)").matches ? "coarse" : "fine"} pointer\`;`);
      assert.equal(await entry.evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement), false, `the filled field took focus on a phone: ${focus}`);
      await player.waitForTimeout(400);
      assert.equal(sentOps(playerSocket.sent.slice(sent), "actor.hp"), 0, "the chip sent the damage before Apply was pressed");
      await shots.take(player, "qe-5-pat-chip-filled");
      await applyHp(player.getByRole("dialog", { name: "Goblin A actions", exact: true }), "Damage");
      await waitFor("Goblin A hurt by Pat's Apply", () => (hpOf(qe.goblinA) === before - total ? true : null));
    } finally {
      await ops!.send({ t: "room.update", settings: { playersApplyDamage: false } });
    }
  });

  test("qe-5b. a chip for a party member's character token is checked once Apply lands, so a second tap fills nothing and says so (LP34-HP-1)", async () => {
    const wren = { character: uuidv7(), token: uuidv7() };
    await ops!.send({ t: "room.update", settings: { playersApplyDamage: true } });
    try {
      const sceneId = dmSocket.state!.meta.playerSceneId!;
      await ops!.send({ t: "character.create", character: { id: wren.character, name: "Wren", size: "medium", ownerIds: [], actor: THORN_ACTOR, level: 3, stats: THORN_STATS } });
      await ops!.send({ t: "token.create", token: { id: wren.token, sceneId, kind: "pc", name: "Wren", size: "medium", x: 7, y: qe.row, visibility: "all", disposition: "ally", actor: { ref: wren.character } } });
      await waitFor("Wren on Pat's phone", () => playerSocket.state?.tokens[wren.token] ?? null);
      await closeAll(player);
      const total = await patDamage();
      const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      const last = sheet.locator("[data-dice-last]");
      await chipsReady(last);
      const fill = last.getByRole("button", { name: `Fill ${total} Slashing damage for Wren`, exact: true });
      assert.ok((await chipNames(last)).includes("Wren"), "Wren's chip is offered before Apply");
      const before = hpOf(wren.token);
      await fill.tap();
      await sheet.waitFor({ state: "hidden" });
      await applyHp(player.getByRole("dialog", { name: "Wren actions", exact: true }), "Damage");
      await waitFor("Wren hurt by Pat's Apply", () => (hpOf(wren.token) === Math.max(0, before - total) ? true : null));
      await openDicePhone(player);
      await last.getByText(String(total), { exact: true }).first().waitFor();
      await chipsReady(last);
      const done = last.getByRole("button", { name: `Applied ${total} Slashing damage to Wren`, exact: true });
      assert.equal(await done.getAttribute("aria-disabled"), "true", "Wren's chip is not checked after Apply landed");
      assert.equal(await fill.count(), 0, "a second tap could fill Wren again");
      const sent = playerSocket.sent.length;
      // Forced, since a tap waits for a control that is not aria-disabled, and the checked chip answers all the same.
      await done.tap({ force: true });
      await last.getByText("Already applied to Wren. Type the amount in its HP entry to apply it again.").first().waitFor();
      assert.ok(await sheet.isVisible(), "a tap on a checked chip left the Dice panel to fill an entry");
      assert.equal(sentOps(playerSocket.sent.slice(sent), "actor.hp"), 0, "a tap on a checked chip sent damage");
    } finally {
      await ops!.send({ t: "room.update", settings: { playersApplyDamage: false } });
      await closeAll(player);
      await ops!.send({ t: "token.delete", tokenId: wren.token }).catch(() => undefined);
      await ops!.send({ t: "character.delete", characterId: wren.character }).catch(() => undefined);
    }
  });

  test("qe-6. with the setting off, Pat's own damage roll offers no chips (QOL audit Q2)", async () => {
    await waitFor("the setting off on Pat's phone", () => (playerSocket.state?.meta.settings.playersApplyDamage === false ? true : null));
    await closeAll(player);
    const total = await patDamage();
    const last = player.locator('dialog[data-rvtt-sheet][aria-label="Dice"] [data-dice-last]');
    await last.getByText(String(total), { exact: true }).waitFor();
    await player.waitForTimeout(400);
    assert.equal(await last.locator("[data-apply-to]").count(), 0, "chips for a player with the setting off");
    try {
      assert.deepEqual(qe.console.errors, [], "the routed DM computer logged errors");
    } finally {
      await closeAll(player);
      await qe.context?.close();
      qe.context = null;
      qe.desk = null;
      for (const id of [qe.thorn, qe.lurker, qe.goblinA, qe.goblinB]) await ops!.send({ t: "token.delete", tokenId: id }).catch(() => undefined);
    }
  });
});
