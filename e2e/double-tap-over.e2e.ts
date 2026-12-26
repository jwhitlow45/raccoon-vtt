import assert from "node:assert/strict";
import { test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { actor, ana, anaContext, at, browser, deskWatch, dm, dmContext, dmSocket, doubleTapFile, enter, goblinUnder, hearClicks, HELD_S, middleOf, openSetTime, openSheet, openThorn, ops, reached, RIG, run, server, sessionOf, SETTLED_MS, shots, SMALL, standsAt, state, TALL, tap, TAPS_APART_S, tapSpotTwice, tapTwice, thorn, touch, type Spot } from "./doubleTapRoom.ts";
import { askSceneDelete, barControl, expandBar, hpApply, multiSelect, openPage, openSideTab, OpSocket, pagePoint, pickOption, pressFit, readCamera, sceneGroupFold, tapCell, waitFor } from "./harness.ts";
import { PRESS_AGAIN_MS } from "../client/lib/pressAgain.ts";
import { pressFast } from "./helpers/pace.ts";
import { foldLine, openGroup } from "./helpers/groups.ts";

/**
 * The second half of a double tap presses nothing in what its first half
 * opened, closed or brought up (client/lib/doubleTap.ts, D-261223-292 to
 * D-261223-303). Each step taps twice in one place and first says what stood
 * under the second tap, since a step where nothing stands there shows
 * nothing.
 *
 * - DO1: End turn on a player's phone leaves the Initiative panel shut,
 *   though the turn band lies where the button was.
 * - DO2: Duplicate in a token's opened bar makes one copy and changes no size.
 * - DO3: Remove in a saved encounter removes one monster and saves nothing.
 * - DO4: Finish the Long Rest takes one rest and opens no part below it.
 * - DO5: a death save pip stays set, and two pips one after another both count.
 * - DO7: Done in the Monster filters presses nothing in the encounter behind.
 * - DO8: the cross of a sheet over the map picks no creature behind it, and
 *   no backdrop's second tap does.
 * - DO9: a row of the Menu opens its page and presses nothing on it.
 * - DO10: at a computer, Enter twice on what opens a dialog leaves the
 *   dialog's form unsent.
 * - DO11: an opened toast's words close it, and leave the newer toast that
 *   takes its row unopened.
 * - DO12: a press half a second after one's own counts, though a slow page
 *   drew the first one's change late.
 * - DO13: a tap half a second after the one that opened a sheet counts on
 *   what came up under the finger.
 * - DO14: Add in Initiative before a fight adds one creature and leaves
 *   Multi-select off.
 * - DO15: Apply in a group save applies once, and its outcome stays.
 * - DO16: Apply in the bar over the map hurts once and leaves Multi-select
 *   off.
 * - DO18: a drag or a pinch that starts where a sheet has just closed moves
 *   the map, though a tap there does nothing.
 * - DO19: a second tap beside the first presses nothing that has only just
 *   come up there, and one further off picks it once it may have been seen.
 * - DO20: quick presses all count on a stepper and on the dice.
 * - DO21: with the eraser on, a double tap on a sheet's cross erases nothing
 *   behind it, nor does one that slips a little aside, and a drag that starts
 *   there does.
 * - DO31: a creature that slides away under the finger as its card opens
 *   stays picked, and neither the ground nor the creature that comes to lie
 *   there takes the second tap. A drag of the map with the second press ends
 *   the wait, so the tap after it counts.
 * - DO32: in Multi-select a double tap adds a creature and does not take it
 *   out again, and quick taps on two side by side add both.
 * - DO33: a creature dragged away with the second press goes, and a tap on the
 *   spot it left counts.
 * - DO35: a tap on the map where a question over the page has just closed by
 *   itself leaves no finger behind there, so the next drag moves the map.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 93. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

/** From the first tap's end to a drag's start, and to the tap after that drag, which is still within the half second. */
const [DRAG_AFTER_S, TAP_AFTER_S] = [0.1, 0.35];

/** Drags by `by` from a spot of the DM's screen, in a tenth of a second by its own times. */
async function dragAt(from: Spot, start: number, by: Spot): Promise<void> {
  const cdp = await sessionOf(dm);
  await reached(dm, start);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...from, id: 1 }], timestamp: start });
  for (const step of [1, 2, 3, 4]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + (by.x * step) / 4, y: from.y + (by.y * step) / 4, id: 1 }], timestamp: start + 0.02 * step });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + 0.1 });
}

doubleTapFile("double tap: nothing that came up under the first tap is pressed by the second", () => {
  test("do-1. two taps on End turn end the turn and leave the Initiative panel shut", async () => {
    const [first, second] = [uuidv7(), uuidv7()];
    await ops.send({ t: "encounter.start", entries: [{ id: first, tokenId: run.thornToken, value: 20 }, { id: second, tokenId: run.goblin, value: 5 }] });
    await ops.send({ t: "encounter.next" });
    const end = ana.locator("header[data-rvtt-topbar]").getByRole("button", { name: "End turn", exact: true });
    await end.waitFor();
    // The turn band, which opens the panel, fills the row that the button stood in.
    await tapTwice(ana, end, /^Initiative, round/);
    assert.equal(state().encounter?.activeEntryId, second, "the turn is over");
    assert.equal(await ana.locator('dialog[aria-label="Initiative"]').count(), 0, "and no panel is over the map");
    await ops.send({ t: "encounter.end" });
  });

  test("do-2. two taps on Duplicate make one copy of the goblin's size, on the ground as it is", async () => {
    // Low enough for the bar to scroll by a row: the copy's comes up at its top, under a finger that was at its foot.
    await at(dm, { width: 390, height: 770 }, 1);
    const sheet = await openSheet(dm, "Outliner");
    await tap(sheet.getByRole("treeitem", { name: /^Goblin/ }).first());
    const bar = dm.locator('[role="dialog"][data-bar-mode]').filter({ visible: true });
    await expandBar(bar);
    const duplicate = await barControl(bar, "Duplicate");
    const scrolled = await bar.locator("[data-bar-scroll]").evaluate((el) => {
      const box = el as unknown as { scrollTop: number; scrollHeight: number };
      box.scrollTop = box.scrollHeight;
      return box.scrollTop;
    });
    assert.ok(scrolled > 30, `the bar scrolls by a row: ${scrolled} px`);
    const goblins = () => Object.values(state().tokens).filter((t) => t.name.startsWith("Goblin"));
    // The copy's Size comes up under the button, its minus under the lower left part.
    await duplicate.scrollIntoViewIfNeeded();
    const box = (await duplicate.boundingBox())!;
    await tapSpotTwice(dm, { x: box.x + 35, y: box.y + box.height - 6 }, /^Size minus/);
    assert.equal(goblins().length, 2, "one copy");
    assert.deepEqual(goblins().map((t) => [t.size, t.elevation ?? 0]), [["medium", 0], ["medium", 0]], "and none changed its size or its height");
    for (const t of goblins()) if (t.id !== run.goblin) await ops.send({ t: "token.delete", tokenId: t.id });
  });

  test("do-3. two taps on the first monster's Remove only ask, and two that answer take that one out and leave the next, which comes up under them", async () => {
    const encounter = uuidv7();
    await ops.send({ t: "savedEncounter.create", encounter: { id: encounter, name: "Crypt", monsters: [{ srdId: "goblin-boss", count: 1 }, { srdId: "goblin-warrior", count: 1 }] } });
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "Encounters");
    await tap(sheet.getByText("Crypt", { exact: true }).first());
    const remove = sheet.getByRole("button", { name: /^Remove / });
    const spot = await middleOf(remove.first());
    await tapSpotTwice(dm, spot, /^Remove Goblin Boss\? @/);
    assert.equal(await remove.count(), 2, "both lines are left");
    await tapSpotTwice(dm, spot, /^Remove Goblin Warrior @/);
    assert.equal(await remove.count(), 1, "one line is left");
    assert.equal(await remove.first().getAttribute("aria-label"), "Remove Goblin Warrior", "and it asks nothing");
    assert.equal(state().savedEncounters?.[encounter]?.monsters.length, 2, "the saved encounter is as it was");
    assert.ok(await sheet.getByRole("button", { name: "Save", exact: true }).isEnabled(), "Save still waits for a press of its own");
  });

  test("do-4. two taps on Finish the Long Rest take one rest and open nothing", async () => {
    await at(ana, TALL, 1);
    const sheet = await openThorn();
    await openGroup(sheet, "Uses and rest");
    await tap(sheet.getByRole("button", { name: "Long Rest…", exact: true }));
    await tapTwice(ana, sheet.getByRole("button", { name: "Finish the Long Rest", exact: true }), /^Notes/);
    assert.equal(await foldLine(sheet, "Notes").getAttribute("aria-expanded"), "false", "the part that came up under the finger stays shut");
  });

  test("do-5. two taps on a death save pip leave it set, and two pips one after another both count", async () => {
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "dying" });
    await waitFor("Thorn dying", () => (thorn().actor.life === "dying" ? true : null));
    await at(ana, TALL, 1);
    const sheet = await openThorn();
    const pips = sheet.getByRole("button", { name: /^Successes: set to/ });
    await tapTwice(ana, pips.first(), /^Successes: set to 0/);
    assert.equal(thorn().actor.deathSaves?.ok, 1, "one success stays");
    // A third tap is measured from the first too, not from the second, which was refused.
    const last = await middleOf(pips.nth(1));
    await ana.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await touch(ana, last, first);
    await waitFor("the second pip to offer the way back", async () => (/^Successes: set to 1/.test(await standsAt(ana, last)) ? true : null));
    for (const after of [0.15, 0.3]) await touch(ana, last, first + after);
    await ana.waitForTimeout(800);
    assert.equal(thorn().actor.deathSaves?.ok, 2, "three quick taps set the second pip once");
    await tap(pips.nth(1));
    await waitFor("one success again", () => (thorn().actor.deathSaves?.ok === 1 ? true : null));
    await ana.waitForTimeout(SETTLED_MS);
    const [second, third] = [await middleOf(pips.nth(1)), await middleOf(pips.nth(2))];
    const from = Date.now() / 1000;
    await touch(ana, second, from);
    await waitFor("the second to be drawn", async () => (/set to 1/.test((await pips.nth(1).getAttribute("aria-label")) ?? "") ? true : null));
    await touch(ana, third, from + TAPS_APART_S);
    await waitFor("both to count", () => (thorn().actor.life === "stable" || thorn().actor.deathSaves?.ok === 3 ? true : null), 3_000);
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "alive" });
  });

  test("do-7. two taps on Done in the Monster filters press nothing in the encounter behind", async () => {
    for (const [size, scale] of [[SMALL, 1.3], [TALL, 1]] as const) {
      await at(dm, size, scale);
      const sheet = await openSheet(dm, "Encounters");
      const open = sheet.getByRole("button", { name: /^Filters/ });
      await dm.waitForTimeout(SETTLED_MS);
      if (!(await open.isVisible())) await tap(sheet.getByText("Crypt", { exact: true }).first());
      await tap(open);
      const filters = dm.getByRole("dialog", { name: "Monster filters" });
      await filters.waitFor();
      const box = await filters.getByRole("button", { name: "Done", exact: true }).boundingBox();
      assert.ok(box, "Done is on screen");
      await tap(filters.getByRole("button", { name: "Done", exact: true }));
      await filters.waitFor({ state: "detached" });
      const spots = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((part) => ({ x: box.x + box.width * part, y: box.y + box.height / 2 }));
      const stands = await Promise.all(spots.map((spot) => standsAt(dm, spot)));
      const over = stands.findIndex((words) => /^\S.* @/.test(words));
      assert.notEqual(over, -1, `no control stands behind Done: ${stands.join(", ")}`);
      await tap(open);
      await filters.waitFor();
      assert.deepEqual(await tapSpotTwice(dm, spots[over]!, /^(?!Done)\S.* @/), ["Done"], `${size.width} px`);
    }
  });

  test("do-8. two taps on the cross of a sheet over the map, or on a dialog's backdrop, pick no creature there", async () => {
    await at(dm, TALL, 1);
    const picked = () => dm.locator('[role="dialog"][data-bar-mode]').filter({ visible: true }).count();
    const sheet = await openSheet(dm, "Dice");
    const cross = sheet.getByRole("button", { name: "Close Dice" });
    const over = await middleOf(cross);
    await goblinUnder(over);
    await tapTwice(dm, cross, / @ the map$/);
    assert.equal(await picked(), 0, "the goblin under the cross was picked");
    // A tap of its own picks it, so the step had something to pick.
    await dm.waitForTimeout(SETTLED_MS);
    await touch(dm, over, Date.now() / 1000);
    await waitFor("the goblin to be picked", async () => ((await picked()) === 1 ? true : null), 5_000);

    const backdrop = { x: 195, y: 180 };
    await goblinUnder(backdrop);
    const dialog = await openSetTime();
    assert.match(await standsAt(dm, backdrop), /^ @ Set the date and time$/, "the dialog's backdrop lies there");
    await tapSpotTwice(dm, backdrop, / @ the map$/);
    await dialog.waitFor({ state: "detached" });
    assert.equal(await picked(), 0, "the goblin under the backdrop was picked");
  });

  test("do-9. two taps on a row of the Menu open its page, and two on Back go back one page", async () => {
    await at(dm, SMALL, 1.3);
    const sheet = await openSheet(dm, "Menu");
    const rows = sheet.getByRole("navigation", { name: "Room menu" });
    const row = rows.getByRole("button", { name: /^This device/ });
    assert.equal((await tapTwice(dm, row, /^Full screen/)).length, 1, "the second tap pressed Full screen, which comes up there on This device");
    await sheet.getByRole("heading", { name: "This device", exact: true }).first().waitFor();
    await tapTwice(dm, sheet.getByRole("button", { name: /^Back/ }).first(), /^All panels/);
    assert.ok(await rows.isVisible(), "Back goes to the Menu and no further");
  });

  test("do-10. at a computer, Enter twice on what opens a dialog sends nothing in it", async () => {
    const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await dmContext.storageState() })).newPage();
    deskWatch.attach(desk);
    await openPage(desk, `${server.origin}/r/${run.roomId}`);
    await at(desk, { width: 1440, height: 900 }, 1);
    await openSideTab(desk, "Time");
    const button = desk.getByRole("tabpanel", { name: "Time" }).getByRole("button", { name: "Set the date and time…", exact: true });
    await button.focus();
    await desk.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await enter(desk, first);
    const dialog = desk.getByRole("dialog", { name: "Set the date and time", exact: true });
    const day = dialog.getByLabel("Day", { exact: true });
    await waitFor("the focus in its first field", async () => ((await day.evaluate((el) => el.matches(":focus"))) ? true : null));
    await enter(desk, first + TAPS_APART_S);
    await desk.waitForTimeout(800);
    assert.ok(await dialog.isVisible(), "the second Enter sent the form");
    // One of its own sends it.
    await enter(desk, Date.now() / 1000);
    await dialog.waitFor({ state: "detached" });
  });

  test("do-11. two taps on an opened toast's words close it and leave the newer one that takes its row as it is", async () => {
    // The goblin back on a square of its own, out of Thorn's way.
    await ops.send({ t: "token.update", tokenId: run.goblin, patch: { size: "medium", x: 14, y: 14 } });
    await ops.send({ t: "token.move", tokenId: run.thornToken, x: 3, y: 3, elevation: 0 });
    // Small enough for a token's bar to leave the toasts one row, over the top bar's.
    await at(dm, { width: 320, height: 440 }, 1.3);
    const sheet = await openSheet(dm, "Outliner");
    await tap(sheet.getByRole("treeitem", { name: /^Thorn/ }).first());
    for (const [name, x, y] of [["Loose stone", 9, 1], ["Tripwire", 9, 2]] as const) {
      await ops.send({ t: "trap.create", trap: { id: uuidv7(), sceneId: run.scene, name, found: false, zone: { cells: [{ x, y, w: 1, h: 1 }] }, rig: RIG } });
    }
    await ops.send({ t: "token.move", tokenId: run.thornToken, x: 7, y: 2, elevation: 0 });
    const row = dm.locator('[data-toast-form="row"]').filter({ visible: true });
    const whole = dm.locator('[data-toast-form="whole"]').filter({ visible: true });
    await row.waitFor();
    // One row for the two hints, with the newest in it.
    await tap(row.getByRole("button").first());
    await whole.waitFor();
    const heard = await tapTwice(dm, whole.getByRole("button").first(), /^(?!Discard)\S.* @/);
    assert.equal(heard.length, 1, `heard: ${heard.join(", ")}`);
    assert.equal(await whole.count(), 0, "the second tap opened the hint that took the row");
    assert.equal(await row.count(), 1, "the other hint waits in the row");
  });

  test("do-12. a press half a second after one's own counts, though a slow page drew its change late", async () => {
    const life = () => thorn().actor.life;
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "dead" });
    await waitFor("Thorn dead", () => (life() === "dead" ? true : null));
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "Characters");
    await tap(sheet.getByRole("button", { name: /^Thorn/ }).first());
    const spot = await middleOf(sheet.getByRole("button", { name: "Revive", exact: true }));
    await dm.waitForTimeout(SETTLED_MS);
    // Keeps the page busy for 150 ms as the first press reaches it, so its change is drawn that much after it.
    await dm.evaluate(`document.addEventListener("click", () => { const until = performance.now() + 150; while (performance.now() < until); }, { capture: true, once: true })`);
    const first = Date.now() / 1000;
    await touch(dm, spot, first);
    await waitFor("Mark dead under the finger", async () => (/^Mark dead/.test(await standsAt(dm, spot)) ? true : null), 3_000);
    await touch(dm, spot, first + HELD_S + 0.51);
    await waitFor("the second press to count", () => (life() === "dead" ? true : null), 3_000);
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "alive" });
  });

  test("do-13. a tap more than half a second after the one that opened a sheet counts on what came up under it", async () => {
    await at(dm, { width: 320, height: 568 }, 1.3);
    await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }));
    const row = await middleOf(dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Scenes/ }));
    await dm.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await touch(dm, row, first);
    const fold = sceneGroupFold(dm.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]'), "Fog and vision");
    const under = await middleOf(fold);
    assert.ok(Math.hypot(under.x - row.x, under.y - row.y) < 44, "the group comes up under the finger, else this step shows nothing");
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
    await touch(dm, under, first + HELD_S + 0.51);
    await waitFor("the group to open", async () => ((await fold.getAttribute("aria-expanded")) === "true" ? true : null));
  });

  test("do-14. two taps on Add Thorn before the fight add Thorn once, and neither Ana's next creature, whose button comes up there, nor Multi-select", async () => {
    const [wren, wrenToken] = [uuidv7(), uuidv7()];
    await ops.send({ t: "character.create", character: { id: wren, name: "Wren", size: "medium", ownerIds: [run.ana], actor: { ...actor(20), effects: [] } } });
    await ops.send({ t: "token.create", token: { id: wrenToken, sceneId: run.scene, kind: "pc", name: "Wren", size: "medium", visibility: "all", disposition: "ally", actor: { ref: wren }, x: 3, y: 9 } });
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblin, value: 5 }] });
    await at(ana, TALL, 1);
    const sheet = await openSheet(ana, "Initiative");
    await tapTwice(ana, sheet.getByRole("button", { name: "Add Thorn", exact: true }), /^Add Wren/);
    assert.deepEqual(Object.values(state().encounter?.entries ?? {}).map((e) => e.tokenId).sort(), [run.goblin, run.thornToken].sort(), "Thorn is in the fight once, and Wren is not");
    assert.equal(await sheet.getByRole("switch", { name: "Multi-select", exact: true }).getAttribute("aria-checked"), "false", "and no row is being picked");
    await ops.send({ t: "encounter.end" });
    await ops.send({ t: "token.delete", tokenId: wrenToken });
    await ops.send({ t: "character.delete", characterId: wren });
  });

  test("do-15. two taps on a group save's Apply apply once and leave the outcome on its page", async () => {
    const orcs = [uuidv7(), uuidv7()];
    for (const [i, id] of orcs.entries()) {
      await ops.send({ t: "token.create", token: { id, sceneId: run.scene, kind: "monster", name: `Orc ${i + 1}`, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: { ...actor(40), effects: [], srdId: "goblin-warrior" } }, x: 12 + 2 * i, y: 3 } });
    }
    await at(dm, TALL, 1);
    await pressFit(dm);
    const spots: Spot[] = [];
    for (const i of [0, 1]) spots.push(await pagePoint(dm, { w: 0, h: 0 }, { x: 12.5 + 2 * i, y: 3.5 }));
    await touch(dm, spots[0]!, Date.now() / 1000);
    const bar = dm.locator('[role="dialog"][data-bar-mode]').filter({ visible: true });
    await bar.waitFor();
    await multiSelect(bar);
    await dm.waitForTimeout(SETTLED_MS);
    await touch(dm, await pagePoint(dm, { w: 0, h: 0 }, { x: 14.5, y: 3.5 }), Date.now() / 1000);
    await bar.getByText("2 selected").first().waitFor();
    await tap(await barControl(bar, "Save"));
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    await sheet.waitFor();
    const dc = sheet.getByLabel("DC", { exact: true });
    await dc.fill("13");
    await dc.press("Enter");
    await sheet.getByLabel("Damage", { exact: true }).fill("2d6 fire");
    await tap(sheet.getByRole("button", { name: "Roll 2 saves and damage", exact: true }));
    // Done is narrow and stands at the row's end, so once Apply is taken no control stands where its middle was.
    const heard = await tapTwice(dm, sheet.getByRole("button", { name: /^Apply: / }), /^ @ Dice$/);
    assert.deepEqual(heard.filter((words) => words === "Done"), [], "Done hears nothing");
    await sheet.getByText("Applied to 2. Undo takes it all back.").waitFor();
    assert.equal(await sheet.getByRole("button", { name: "Done", exact: true }).count(), 1, "and it still stands to be read");
    for (const id of orcs) await ops.send({ t: "token.delete", tokenId: id });
  });

  test("do-16. two taps on a player's Apply in the bar over the map hurt an ogre once and leave Multi-select off", async () => {
    const ogre = uuidv7();
    await ops.send({ t: "token.create", token: { id: ogre, sceneId: run.scene, kind: "monster", name: "Ogre", size: "medium", visibility: "all", disposition: "hostile", actor: { inline: { ...actor(40), effects: [] } }, x: 12, y: 3 } });
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    const cookie = (await anaContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const hers = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await hers.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d4+4", label: "Longsword damage, Slashing", creature: { tokenId: run.thornToken } }] });
    hers.close();
    await at(ana, TALL, 1);
    await tapCell(ana, { w: 0, h: 0 }, { x: 12, y: 3 });
    const bar = ana.locator('[role="dialog"][data-bar-mode]').filter({ visible: true });
    await bar.waitFor();
    // The rolled amount's Use goes with the hit, and the wider Multi-select takes its place.
    await tap(bar.getByRole("button", { name: /^Use / }).first());
    await tapTwice(ana, hpApply(bar), /^Multi-select/);
    const hurt = state().tokens[ogre]!.actor;
    assert.ok("inline" in hurt && hurt.inline.hp.cur >= 32 && hurt.inline.hp.cur <= 35, "one hit");
    assert.equal(await bar.getByRole("switch", { name: "Multi-select", exact: true }).getAttribute("aria-checked"), "false");
    await ops.send({ t: "room.update", settings: { playersApplyDamage: false } });
    await ops.send({ t: "token.delete", tokenId: ogre });
  });

  test("do-18. a drag or a pinch that starts where a sheet has just closed moves the map", async () => {
    await at(dm, TALL, 1);
    const cdp = await sessionOf(dm);
    for (const fingers of [1, 2]) {
      const sheet = await openSheet(dm, "Dice");
      const spot = await middleOf(sheet.getByRole("button", { name: "Close Dice" }));
      await dm.waitForTimeout(SETTLED_MS);
      const first = Date.now() / 1000;
      await touch(dm, spot, first);
      await waitFor("the map there", async () => (/ @ the map$/.test(await standsAt(dm, spot)) ? true : null));
      // The map moves by itself as the sheet that covered it goes.
      await pagePoint(dm, { w: 0, h: 0 }, { x: 0, y: 0 });
      const before = (await readCamera(dm))!;
      const points = (by: number) => [{ x: spot.x - by, y: spot.y, id: 1 }, ...(fingers === 2 ? [{ x: spot.x - 150 + by, y: spot.y, id: 2 }] : [])];
      const start = first + HELD_S + TAPS_APART_S;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0).slice(0, 1), timestamp: start });
      if (fingers === 2) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0), timestamp: start + 0.02 });
      for (const step of [1, 2, 3, 4]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(12 * step), timestamp: start + 0.03 + 0.02 * step });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + 0.2 });
      await dm.waitForTimeout(300);
      const after = (await readCamera(dm))!;
      if (fingers === 1) assert.ok(before.x - after.x > 30, `the map went with the finger: from ${before.x} to ${after.x}`);
      else assert.ok(after.scale < before.scale * 0.9, `the map shrank with the fingers: from ${before.scale} to ${after.scale}`);
    }
  });

  test("do-19. of the options a tool brought up, a second tap 26 px beside the first presses nothing, nor does one 40 px off within 100 ms, and one 350 ms later picks what it lands on", async () => {
    await at(dm, TALL, 1);
    const ruler = dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Ruler/ });
    for (const [off, apart, heard] of [[26, 0.35, ["Ruler"]], [40, 0.1, ["Ruler"]], [40, 0.35, ["Ruler", "Shared"]]] as const) {
      // High on the button, which leaves the options that near.
      const box = (await ruler.boundingBox())!;
      const spot = { x: box.x + box.width / 2, y: box.y + 6 };
      const beside = { x: spot.x, y: spot.y - off };
      await dm.waitForTimeout(SETTLED_MS);
      await hearClicks(dm);
      const first = Date.now() / 1000;
      await touch(dm, spot, first);
      await waitFor("the ruler's Shared above it", async () => (/^Shared/.test(await standsAt(dm, beside)) ? true : null), 5_000);
      assert.match(await standsAt(dm, spot), /^Ruler/, "the opener is still under the first tap");
      await touch(dm, beside, first + HELD_S + apart);
      await dm.waitForTimeout(800);
      assert.deepEqual(await dm.evaluate<string[]>("window.e2eClicks"), heard, `${off} px off, ${apart} s later`);
      if (heard.length > 1) await touch(dm, beside, Date.now() / 1000);
      await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Select/ }));
    }
  });

  test("do-20. quick presses all count on a stepper, on the dice, and on one die after another", async () => {
    await at(dm, TALL, 1);
    const encounters = await openSheet(dm, "Encounters");
    await tap(encounters.getByText("Crypt", { exact: true }).first());
    await dm.waitForTimeout(SETTLED_MS);
    const many = encounters.getByRole("group", { name: "How many Goblin Warrior", exact: true }).locator("input");
    const from = Number(await many.inputValue());
    await pressFast(encounters.getByRole("button", { name: "How many Goblin Warrior plus 1", exact: true }), 3);
    await waitFor("three more", async () => (Number(await many.inputValue()) === from + 3 ? true : null), 3_000);

    await at(dm, TALL, 1);
    const dice = await openSheet(dm, "Dice");
    await dm.waitForTimeout(SETTLED_MS);
    await pressFast(dice.getByRole("button", { name: "Add a d6", exact: true }), 3);
    await pressFast(dice.getByRole("button", { name: "Add a d8", exact: true }), 1);
    await waitFor("the dice", async () => ((await dice.getByLabel("Dice formula", { exact: true }).inputValue()).replaceAll(" ", "") === "3d6+1d8" ? true : null), 3_000);
  });

  test("do-21. with the eraser on, two taps on the cross of a sheet over a drawing leave it, the second a little aside too, and a drag there erases it", async () => {
    await at(dm, TALL, 1);
    await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Draw/ }));
    await pickOption(dm, "Draw", "Drawing tool", "Eraser");
    const sheet = await openSheet(dm, "Dice");
    const cross = sheet.getByRole("button", { name: "Close Dice" });
    const spot = await middleOf(cross);
    const [zero, one] = [await pagePoint(dm, { w: 0, h: 0 }, { x: 0, y: 0 }), await pagePoint(dm, { w: 0, h: 0 }, { x: 1, y: 1 })];
    const [x, y] = [(spot.x - zero.x) / (one.x - zero.x), (spot.y - zero.y) / (one.y - zero.y)];
    // Tall and wide enough to lie there still once the map has moved as the sheet goes.
    const drawing = uuidv7();
    await ops.send({ t: "drawing.create", drawing: { id: drawing, sceneId: run.scene, kind: "rect", points: [x - 12, y - 12, x + 12, y + 12], style: { stroke: "#e5484d", width: 2, opacity: 1, fill: "#e5484d" }, ownerId: dmSocket.you!.memberId, visibility: "all" } });
    await tapTwice(dm, cross, / @ the map$/);
    assert.ok(state().drawings[drawing], "the drawing stays");

    const slipped = await openSheet(dm, "Dice");
    await dm.waitForTimeout(SETTLED_MS);
    const closed = Date.now() / 1000;
    await touch(dm, await middleOf(slipped.getByRole("button", { name: "Close Dice" })), closed);
    const aside = { x: spot.x - 32, y: spot.y };
    await waitFor("the map aside of it", async () => (/ @ the map$/.test(await standsAt(dm, aside)) ? true : null));
    await touch(dm, aside, closed + HELD_S + 0.3);
    await dm.waitForTimeout(800);
    assert.ok(state().drawings[drawing], "and stays under a tap that slipped 32 px");

    const again = await openSheet(dm, "Dice");
    await dm.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await touch(dm, await middleOf(again.getByRole("button", { name: "Close Dice" })), first);
    await waitFor("the map there", async () => (/ @ the map$/.test(await standsAt(dm, spot)) ? true : null));
    const cdp = await sessionOf(dm);
    const start = first + HELD_S + TAPS_APART_S;
    await reached(dm, start);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...spot, id: 1 }], timestamp: start });
    for (const step of [1, 2, 3]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: spot.x - 12 * step, y: spot.y, id: 1 }], timestamp: start + 0.02 * step });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + 0.1 });
    await waitFor("the drag to erase it", () => (state().drawings[drawing] ? null : true), 3_000);
    await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Select/ }));
  });

  test("do-35. a tap on the map where another device's change has just closed a question over the page leaves no finger on it: the next drag moves the map and keeps its zoom", async () => {
    await at(dm, { width: 1280, height: 800 }, 1);
    await openSideTab(dm, "Scenes");
    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 20, h: 20 } } });
    try {
      const question = await askSceneDelete(dm, "Vault");
      // The last press before it goes is on the question itself, over the map.
      const spot = await middleOf(question.getByRole("heading"));
      await touch(dm, spot, Date.now() / 1000);
      await dm.waitForTimeout(200);
      await ops.send({ t: "scene.delete", sceneId: vault });
      await question.waitFor({ state: "detached" });
      const closed = Date.now();
      assert.match(await standsAt(dm, spot), / @ the map$/);
      await touch(dm, spot, Date.now() / 1000);
      assert.ok(Date.now() - closed < PRESS_AGAIN_MS, "the tap came while the place takes none, else this step shows nothing");
      await dm.waitForTimeout(SETTLED_MS);
      await pagePoint(dm, { w: 0, h: 0 }, { x: 0, y: 0 });
      const before = (await readCamera(dm))!;
      await dragAt(spot, Date.now() / 1000, { x: -80, y: 0 });
      await dm.waitForTimeout(300);
      const after = (await readCamera(dm))!;
      assert.equal(after.scale, before.scale, "one finger is no pinch");
      assert.ok(before.x - after.x > 50, `the map went with the finger: from ${before.x} to ${after.x}`);
    } finally {
      if (dmSocket.state!.scenes[vault]) await ops.send({ t: "scene.delete", sceneId: vault });
    }
  });

  test("do-31. two taps on a creature near a phone's lower edge keep it picked, though the map slides up for its card, and a second press that drags still moves the map", async () => {
    // Room under Low for as far as the map slides for a card with an HP entry.
    const bounds = { w: 11, h: 21 };
    const [sceneId, low, other] = [uuidv7(), uuidv7(), uuidv7()];
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "Cellar", bounds, fogEnabled: false } });
    const shown = { sceneId, kind: "monster", disposition: "hostile", visibility: "all" } as const;
    await ops.send({ t: "token.create", token: { id: low, name: "Low", size: "medium", actor: { inline: { ...actor(7), effects: [] } }, x: 5, y: 16, ...shown } });
    await ops.send({ t: "room.setPlayerScene", sceneId });
    await at(dm, TALL, 1);
    const card = (name: string) => dm.getByRole("dialog", { name: `${name} actions` }).filter({ visible: true });
    const letGo = async () => {
      await dm.waitForTimeout(SETTLED_MS);
      await dm.keyboard.press("Escape");
      await waitFor("nothing picked", async () => ((await card("Low").count()) === 0 ? true : null));
      await dm.waitForTimeout(SETTLED_MS);
      return pagePoint(dm, bounds, { x: 5.5, y: 16.5 });
    };
    /** Where the map stands once it has slid up from `before` for Low's card. */
    const slidFrom = async (before: { y: number }) => {
      await card("Low").waitFor();
      return waitFor("the map to slide", async () => {
        const now = await readCamera(dm);
        return now && now.y < before.y - 1 ? now : null;
      });
    };
    const spot = await letGo();
    const fitted = (await readCamera(dm))!;
    await touch(dm, spot, Date.now() / 1000);
    const lent = await slidFrom(fitted);
    const under = 16.5 + (fitted.y - lent.y) / lent.scale;
    assert.ok(under > 17.2 && under < bounds.h, `the map slid so far that the finger is off the creature, on the map still: at ${under}`);

    for (const what of ["open ground", "another creature"]) {
      if (what === "another creature") await ops.send({ t: "token.create", token: { id: other, name: "Other", size: "large", actor: { inline: { ...actor(7), effects: [] } }, x: 5, y: 17, ...shown } });
      const at = await letGo();
      await tapSpotTwice(dm, at, / @ the map$/);
      assert.equal(await card("Low").count(), 1, `on ${what}, Low is still picked`);
      assert.equal(await card("Other").count(), 0, `on ${what}, nobody else is`);
      await shots.take(dm, `do-31-${what.replace(" ", "-")}`);
    }

    // A tap of its own in the same place picks what lies there.
    await dm.waitForTimeout(SETTLED_MS);
    await touch(dm, spot, Date.now() / 1000);
    await card("Other").waitFor();
    await ops.send({ t: "token.delete", tokenId: other });

    const from = await letGo();
    const first = Date.now() / 1000;
    await touch(dm, from, first);
    const slid = await slidFrom(fitted);
    await dragAt(from, first + HELD_S + DRAG_AFTER_S, { x: 0, y: -80 });
    await waitFor("the drag to move the map", async () => ((await readCamera(dm))!.y < slid.y - 40 ? true : null), 3_000);
    await touch(dm, from, first + HELD_S + TAP_AFTER_S);
    await waitFor("the tap after the drag to let go of Low", async () => ((await card("Low").count()) === 0 ? true : null), 3_000);
  });

  test("do-32. in Multi-select two taps on a creature add it once, and quick taps on two side by side add both", async () => {
    const bounds = { w: 11, h: 20 };
    const sceneId = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "Attic", bounds, fogEnabled: false } });
    for (const [name, x, y] of [["Ash", 2, 3], ["Birch", 8, 3], ["Cedar", 4, 7], ["Dill", 5, 7]] as const) {
      await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind: "monster", name, size: "medium", actor: { inline: { ...actor(7), effects: [] } }, x, y, disposition: "hostile", visibility: "all" } });
    }
    await ops.send({ t: "room.setPlayerScene", sceneId });
    await at(dm, TALL, 1);
    const spotOf = (x: number, y: number) => pagePoint(dm, bounds, { x: x + 0.5, y: y + 0.5 });
    const selected = (count: number) => dm.getByRole("dialog", { name: `${count} selected tokens` }).filter({ visible: true });
    await dm.waitForTimeout(SETTLED_MS);
    await touch(dm, await spotOf(2, 3), Date.now() / 1000);
    const card = dm.getByRole("dialog", { name: "Ash actions" }).filter({ visible: true });
    await card.waitFor();
    await multiSelect(card);

    await tapSpotTwice(dm, await spotOf(8, 3), / @ the map$/);
    assert.equal(await selected(2).count(), 1, "Birch is in");

    const [cedar, dill] = [await spotOf(4, 7), await spotOf(5, 7)];
    const first = Date.now() / 1000;
    await touch(dm, cedar, first);
    await touch(dm, dill, first + TAPS_APART_S);
    await selected(4).waitFor({ timeout: 5_000 });
    await shots.take(dm, "do-32-four-selected");
  });

  test("do-33. a creature dragged away with the second press goes there, and a quick tap on the spot it left lets go of it", async () => {
    const bounds = { w: 11, h: 20 };
    const [sceneId, id] = [uuidv7(), uuidv7()];
    await ops.send({ t: "scene.create", scene: { id: sceneId, name: "Loft", bounds, fogEnabled: false } });
    await ops.send({ t: "token.create", token: { id, sceneId, kind: "monster", name: "Elm", size: "medium", actor: { inline: { ...actor(7), effects: [] } }, x: 3, y: 4, disposition: "hostile", visibility: "all" } });
    await ops.send({ t: "room.setPlayerScene", sceneId });
    await at(dm, TALL, 1);
    await dm.waitForTimeout(SETTLED_MS);
    const [from, to] = [await pagePoint(dm, bounds, { x: 3.5, y: 4.5 }), await pagePoint(dm, bounds, { x: 6.5, y: 4.5 })];
    const card = dm.getByRole("dialog", { name: "Elm actions" }).filter({ visible: true });
    const first = Date.now() / 1000;
    await touch(dm, from, first);
    await card.waitFor();
    await dragAt(from, first + HELD_S + DRAG_AFTER_S, { x: to.x - from.x, y: 0 });
    await waitFor("the drag to move Elm", () => (state().tokens[id]?.x === 6 ? true : null), 3_000);
    assert.equal(await card.count(), 1, "still picked where it went");
    await touch(dm, from, first + HELD_S + TAP_AFTER_S);
    await waitFor("the tap on the spot it left to let go of it", async () => ((await card.count()) === 0 ? true : null), 3_000);
  });
});
