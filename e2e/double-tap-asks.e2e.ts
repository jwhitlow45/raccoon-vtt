import assert from "node:assert/strict";
import { test } from "node:test";
import type { Locator } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { activateTwice, actor, ana, answersInPlace, asksTwice, at, browser, cancelAsks, deleteAsksUnder, deskWatch, dm, dmContext, doubleTapFile, enter, openSetTime, openSheet, openThorn, ops, reached, run, server, SETTLED_MS, shots, SMALL, state, TALL, tap, TAPS_APART_S, tapTwice, thorn } from "./doubleTapRoom.ts";
import { openGroup } from "./helpers/groups.ts";
import { barControl, expandBar, openPage, openSceneMenu, openSideTab, movePlayersLine, waitFor } from "./harness.ts";

/**
 * A question asked in place, such as "Tap again to delete", takes no answer
 * from the second half of a double tap (client/components/kinds/asking.ts
 * and useAnswers.ts), and one a moment later in the same spot, since a
 * Remove keeps its question's room. The rest of the double tap's steps are
 * in double-tap-over.e2e.ts.
 *
 * - DO6: Cancel in a changed Set the date and time stops at its question,
 *   whose Discard comes up clear of the finger, and never presses Set.
 * - DO17: Finish in the party's Long Rest rests once, leaves its card shut and
 *   tells the players, and Enter twice on what opens the card rests nobody.
 * - DO22 to DO25: a question asked in place, such as "Tap again: remove all fog",
 *   takes no answer from the second half of a double tap: on Remove all fog and
 *   End the fight, on a move that warns, and by Enter in the search. Nor does
 *   the question that Delete opens under itself, on a token's bar and a
 *   character's page, or over the page, on a scene's menu.
 * - DO26: a question in a line beside its button takes none either, where
 *   another's stood there before or a screen reader makes both presses.
 * - DO27: a trash can that asks in the Journal still stands under the finger,
 *   however little room its line has, so a second tap a moment later answers.
 *   The question that Delete page opens has its red button clear of the finger.
 * - DO28: Cancel in New character, in the clock's dialogs and in Add a
 *   companion turns the row into the question's own two buttons, and a double
 *   tap on Cancel answers neither.
 * - DO30: nor does End the fight or a menu's Delete encounter from two quick
 *   presses of Enter, and a press a moment later answers each.
 * - DO29: at the foot of a panel Drop it asks in its own box, and so does a
 *   trash can at the foot of a dialog.
 * - DO34: Save in Classes asks before it lowers a character's level, with its
 *   red button clear of the finger on a phone and at a computer.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 93. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

/** What lies under the second tap on a menu's line: the panel behind the menu, which closed. */
const UNDER_THE_LINE = /^(?!Move players here)/;

doubleTapFile("double tap: a question asked in place waits for a tap that is meant, under the finger that asked", () => {
  test("do-6. two taps on Cancel in a changed Set the date and time stop at its question", async () => {
    for (const [size, scale] of [[SMALL, 1.3], [TALL, 1]] as const) {
      await at(dm, size, scale);
      const dialog = await openSetTime();
      await dialog.getByLabel("Day", { exact: true }).fill("9");
      // The question takes the place of both buttons, and a tap of its own answers it.
      await tap(await cancelAsks(dm, dialog, `do-6-${size.width}`));
      await dialog.waitFor({ state: "detached" });
    }
  });

  test("do-17. two taps on Finish in the party's Long Rest rest once and leave its card shut, and Enter twice on what opens it rests nobody", async () => {
    // A list longer than its sheet, which scrolls up as the card at its end goes.
    const others = ["Bree", "Cade", "Dorn", "Elia", "Finn"].map((name) => ({ name, id: uuidv7() }));
    for (const { id, name } of others) await ops.send({ t: "character.create", character: { id, name, size: "medium", ownerIds: name === "Bree" ? [run.ana] : [], actor: { ...actor(20), effects: [] } } });
    await at(ana, TALL, 1);
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "Characters");
    const open = sheet.getByRole("button", { name: "Long Rest for the party", exact: true });
    await tap(open);
    const finish = sheet.getByRole("button", { name: "Finish the Long Rest", exact: true });
    await finish.evaluate((el) => {
      const scroller = (el as unknown as { closest(s: string): { scrollTop: number; scrollHeight: number } | null }).closest("[data-pane-body]");
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    await tapTwice(dm, finish, /^(Long Rest for the party|) @/);
    assert.equal(thorn().actor.hp.cur, thorn().actor.hp.max, "the party rested");
    assert.equal(await open.count(), 1, "and its card is shut");
    // Ana, whose two characters are all of the party, is told of it in the DM's words.
    await ana.locator("[data-toast]").filter({ hasText: /^2 characters finished a Long Rest\./ }).waitFor({ timeout: 5_000 });
    assert.equal(await dm.locator("[data-toast]").filter({ hasText: /finished a Long Rest\./ }).count(), 1, "and the DM who finished it only by their own");
    await open.focus();
    await dm.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await enter(dm, first);
    await waitFor("Finish to have the focus", async () => ((await finish.count()) === 1 && (await finish.evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(":focus"))) ? true : null));
    await enter(dm, first + TAPS_APART_S);
    await dm.waitForTimeout(800);
    assert.equal(await finish.count(), 1, "the card still waits for its answer");
    for (const { id } of others) await ops.send({ t: "character.delete", characterId: id });
  });

  test("do-22. two taps on Delete, on a token's bar, a character's page or a scene's menu, delete nothing", async () => {
    await at(dm, TALL, 1);
    const outliner = await openSheet(dm, "Outliner");
    await tap(outliner.getByRole("treeitem", { name: /^Goblin/ }).first());
    const bar = dm.locator('[role="dialog"][data-bar-mode]').filter({ visible: true });
    await expandBar(bar);
    await barControl(bar, "Delete\u2026");
    await deleteAsksUnder(dm, bar, /^Delete Goblin\?/);
    assert.ok(state().tokens[run.goblin], "the goblin stays");

    const tempo = uuidv7();
    await ops.send({ t: "character.create", character: { id: tempo, name: "Tempo", size: "medium", ownerIds: [run.ana], actor: { ...actor(20), effects: [] } } });
    await at(ana, TALL, 1);
    const characters = await openSheet(ana, "Characters");
    await tap(characters.getByRole("button", { name: /^Tempo/ }).first());
    const question = await deleteAsksUnder(ana, characters, /^Delete Tempo\?/);
    assert.ok(state().characters[tempo], "Tempo, who could not come back, stays");
    await tap(question.getByRole("button", { name: "Delete", exact: true }));
    await waitFor("one more tap, a second later, to delete it", () => (state().characters[tempo] ? null : true));

    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 20, h: 20 } } });
    await at(dm, TALL, 1);
    await openSheet(dm, "Scenes");
    await tapTwice(dm, (await openSceneMenu(dm, "Vault")).getByRole("menuitem", { name: /^Delete scene…/ }), / @ /);
    assert.ok(await dm.getByRole("dialog", { name: "Delete Vault?", exact: true }).isVisible(), "it still waits for its answer");
    assert.ok(state().scenes[vault], "the scene stays");
    await ops.send({ t: "scene.delete", sceneId: vault });
  });

  test("do-23. two taps on Remove all fog show the players nothing, and two on End the fight go on fighting", async () => {
    await ops.send({ t: "scene.update", sceneId: run.scene, patch: { fogEnabled: true } });
    await at(dm, TALL, 1);
    await tap(dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Fog/ }));
    await tap(dm.getByRole("toolbar", { name: "Fog options" }).getByRole("button", { name: "More options" }));
    const covered = JSON.stringify(state().fogTiles);
    await asksTwice(dm, dm.getByRole("dialog", { name: "More Fog options" }).getByRole("button", { name: "Remove all fog", exact: true }), /^Remove all fog\? @ More Fog options/);
    assert.equal(JSON.stringify(state().fogTiles), covered, "the fog lies as it did");
    await ops.send({ t: "scene.update", sceneId: run.scene, patch: { fogEnabled: false } });

    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.thornToken, value: 20 }, { id: uuidv7(), tokenId: run.goblin, value: 5 }] });
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "Initiative");
    await asksTwice(dm, sheet.getByRole("button", { name: "End the fight", exact: true }), /^End the fight\? @/);
    assert.ok(state().encounter, "the fight goes on");
    await ops.send({ t: "encounter.end" });
  });

  test("do-24. two taps on Move players here in a scene's menu, onto a scene whose fog is off, ask and move nobody", async () => {
    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 20, h: 20 }, fogEnabled: false } });
    await at(dm, TALL, 1);
    const scenes = await openSheet(dm, "Scenes");
    await tapTwice(dm, await movePlayersLine(dm, "Vault"), UNDER_THE_LINE);
    assert.ok(await scenes.getByRole("button", { name: "Move anyway", exact: true }).isVisible(), "it still waits for its answer");
    assert.equal(state().meta.playerSceneId, run.scene);
    await ops.send({ t: "scene.delete", sceneId: vault });
  });

  test("do-25. at a computer, Enter twice on Move players here in the search asks and moves nobody", async () => {
    const vault = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: vault, name: "Vault", bounds: { w: 20, h: 20 }, fogEnabled: false } });
    const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await dmContext.storageState() })).newPage();
    deskWatch.attach(desk);
    await openPage(desk, `${server.origin}/r/${run.roomId}`);
    await at(desk, { width: 1440, height: 900 }, 1);
    await openSideTab(desk, "Scenes");
    await desk.getByRole("button", { name: /^Vault/ }).first().click();
    await desk.getByRole("button", { name: "More for Vault", exact: true }).waitFor();
    await desk.keyboard.press("Control+k");
    const search = desk.locator("dialog[data-search-sheet]");
    await search.locator("[data-search-field]").fill("move players here");
    const row = search.locator('[data-search-row="item:movePlayers"]');
    await row.waitFor();
    for (let i = 0; i < 20 && (await row.getAttribute("aria-selected")) !== "true"; i++) await desk.keyboard.press("ArrowDown");
    await desk.waitForTimeout(SETTLED_MS);
    const first = Date.now() / 1000;
    await enter(desk, first);
    await row.getByText("Move players anyway").waitFor();
    await enter(desk, first + TAPS_APART_S);
    await desk.waitForTimeout(800);
    assert.ok(await row.getByText("Move players anyway").isVisible(), "it still asks");
    assert.equal(state().meta.playerSceneId, run.scene);
    // An arrow puts the question away.
    await desk.keyboard.press("ArrowUp");
    await row.getByText("Move players anyway").waitFor({ state: "detached" });
    await activateTwice(row);
    assert.ok(await row.getByText("Move players anyway").isVisible(), "and asks a screen reader's double press");
    assert.equal(state().meta.playerSceneId, run.scene);
    await desk.context().close();
    await ops.send({ t: "scene.delete", sceneId: vault });
  });

  test("do-30. at a computer, two quick presses of Enter end no fight and delete no encounter, however short the time between them, and one a moment later does", async () => {
    const crypt = uuidv7();
    await ops.send({ t: "savedEncounter.create", encounter: { id: crypt, name: "Crypt", monsters: [{ srdId: "goblin-warrior", count: 2 }] } });
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.thornToken, value: 20 }, { id: uuidv7(), tokenId: run.goblin, value: 5 }] });
    const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await dmContext.storageState() })).newPage();
    deskWatch.attach(desk);
    await openPage(desk, `${server.origin}/r/${run.roomId}`);
    await at(desk, { width: 1440, height: 900 }, 1);

    /** Enter twice by the keyboard itself, since `keyboard.press` waits out the half second between two presses (helpers/pace.ts). */
    const asksEach = async (what: string, button: Locator, asking: Locator, stands: () => boolean) => {
      for (const apart of [0.03, 0.15, 0.4]) {
        await button.focus();
        await desk.waitForTimeout(SETTLED_MS);
        const first = Date.now() / 1000;
        await enter(desk, first);
        await reached(desk, first + apart);
        await enter(desk, first + apart);
        await asking.waitFor();
        await desk.waitForTimeout(800);
        assert.ok(stands() && (await asking.isVisible()), `${what}: still asks after two presses ${apart * 1000} ms apart`);
        await desk.keyboard.press("Escape");
        await asking.waitFor({ state: "detached" });
      }
      await button.focus();
      await desk.keyboard.press("Enter");
      await asking.waitFor();
      await desk.waitForTimeout(SETTLED_MS);
      await desk.keyboard.press("Enter");
      await waitFor(`${what}: done by a press of its own`, () => !stands() || null);
    };

    await openSideTab(desk, "Initiative");
    await asksEach("End the fight", desk.getByRole("button", { name: "End the fight", exact: true }), desk.getByRole("button", { name: "End the fight?", exact: true }), () => state().encounter !== null);

    await openSideTab(desk, "Encounters");
    await desk.getByRole("tabpanel").getByRole("button", { name: /^Crypt/ }).click();
    await desk.getByRole("button", { name: "More for this encounter", exact: true }).click();
    await asksEach("Delete encounter", desk.getByRole("menuitem", { name: "Delete encounter", exact: true }), desk.getByRole("menuitem", { name: /^Delete encounter\?/ }), () => crypt in state().savedEncounters);
    await desk.context().close();
  });

  test("do-26. two presses on Move players here ask and move nobody, though another scene's question stood there, nor do a screen reader's, and its two on a changed dialog's cross throw nothing away", async () => {
    const [vault, crypt] = [uuidv7(), uuidv7()];
    for (const [id, name] of [[vault, "Vault"], [crypt, "Crypt"]] as const) await ops.send({ t: "scene.create", scene: { id, name, bounds: { w: 20, h: 20 }, fogEnabled: false } });
    await at(dm, TALL, 1);
    const scenes = await openSheet(dm, "Scenes");
    const anyway = (scene: string) => scenes.locator(`[data-search-page="scene:${scene}"]`).getByRole("button", { name: "Move anyway", exact: true });
    await tap(await movePlayersLine(dm, "Crypt"));
    await anyway(crypt).waitFor();
    await tapTwice(dm, await movePlayersLine(dm, "Vault"), UNDER_THE_LINE);
    assert.ok(await anyway(vault).isVisible(), "it asks about Vault");
    assert.equal(state().meta.playerSceneId, run.scene, "and nobody moved");
    await activateTwice(await movePlayersLine(dm, "Crypt"));
    assert.ok(await anyway(crypt).isVisible(), "it asks about Crypt");
    assert.equal(state().meta.playerSceneId, run.scene, "and nobody moved");
    for (const sceneId of [vault, crypt]) await ops.send({ t: "scene.delete", sceneId });

    await at(dm, TALL, 1);
    const dialog = await openSetTime();
    await dialog.getByLabel("Day", { exact: true }).fill("9");
    await activateTwice(dialog.getByRole("button", { name: /^Close/ }));
    assert.ok(await dialog.getByText("Throw away your changes?").isVisible(), "the change stays");
    await tap(dialog.getByRole("button", { name: "Discard", exact: true }));
    await dialog.waitFor({ state: "detached" });
  });

  test("do-27. a block's trash can in the Journal asks under the finger, and Delete page's red button comes up clear of it, at 390 px at 100%, 130% and 200%, and a tap a moment later answers", async () => {
    for (const scale of [1, 1.3, 2]) {
      const page = uuidv7();
      const block = (n: number) => ({ id: page.replaceAll("-", "").slice(-11) + n, text: `Part ${n}` });
      await ops.send({ t: "journal.create", page: { id: page, title: "Lost letter", access: "dm", blocks: [block(1), block(2)] } });
      await at(dm, TALL, scale);
      const journal = await openSheet(dm, "Journal");
      await tap(journal.getByRole("button", { name: /^Lost letter/ }));
      const editor = dm.getByRole("dialog", { name: "Edit Lost letter", exact: true });
      await tap(journal.getByRole("button", { name: "Edit", exact: true }));
      await answersInPlace(dm, editor.getByRole("button", { name: "Delete block 1", exact: true }), "Delete block 1?", `do-27-block-${scale * 100}`);
      await editor.getByRole("region", { name: "Block 2" }).waitFor({ state: "detached" });
      await tap(editor.getByRole("button", { name: "Save", exact: true }));
      await editor.waitFor({ state: "detached" });
      const remove = journal.getByRole("button", { name: "Delete page…", exact: true });
      await tapTwice(dm, remove, /^(Delete page…|) @/);
      await shots.take(dm, `do-27-page-${scale * 100}`);
      assert.ok(state().journal[page], "the page stays");
      await tap(journal.getByRole("group", { name: "Delete Lost letter?" }).getByRole("button", { name: "Delete page", exact: true }));
      await waitFor("the page to go", () => (state().journal[page] ? null : true));
    }
  });

  test("do-28. Cancel in New character, in a dialog and in a companion's form asks with Discard clear of the finger, and Discard leaves", async () => {
    const characters = Object.keys(state().characters).length;
    const tokens = Object.keys(state().tokens).length;
    for (const scale of [1, 1.3, 2]) {
      await at(dm, TALL, scale);
      const dialog = await openSetTime();
      const time = JSON.stringify(state().clock);
      await dialog.getByLabel("Day", { exact: true }).fill("9");
      await tap(await cancelAsks(dm, dialog, `do-28-time-${scale * 100}`));
      await dialog.waitFor({ state: "detached" });
      assert.equal(JSON.stringify(state().clock), time, "the time stands");

      await at(dm, TALL, scale);
      const sheet = await openSheet(dm, "Characters");
      await tap(sheet.getByRole("button", { name: /^New character/ }).first());
      await sheet.getByLabel("Name", { exact: true }).fill("Nobody");
      await tap(await cancelAsks(dm, sheet, `do-28-character-${scale * 100}`));
      await sheet.getByLabel("Name", { exact: true }).waitFor({ state: "detached" });

      await at(ana, TALL, scale);
      const thorn = await openThorn();
      await openGroup(thorn, "Companions");
      await tap(thorn.getByRole("button", { name: "Add a companion", exact: true }));
      await thorn.getByLabel("Name", { exact: true }).fill("Wolf");
      const discard = await cancelAsks(ana, thorn, `do-28-companion-${scale * 100}`);
      await tap(thorn.getByRole("button", { name: "Keep editing", exact: true }));
      assert.equal(await thorn.getByLabel("Name", { exact: true }).inputValue(), "Wolf", "Keep editing keeps what was typed");
      await tap(thorn.getByRole("button", { name: "Cancel", exact: true }));
      await tap(discard);
      await thorn.getByRole("button", { name: "Add a companion", exact: true }).waitFor();
    }
    assert.equal(Object.keys(state().characters).length, characters, "nobody was made");
    assert.equal(Object.keys(state().tokens).length, tokens, "nor placed");
  });

  test("do-29. Drop it at the foot of the Initiative panel, and a trash can at the foot of the Journal's editor, ask where they stand, in their own boxes", async () => {
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.thornToken, value: 20 }, { id: uuidv7(), tokenId: run.goblin, value: 5 }] });
    const fight = await waitFor("the fight", () => state().encounter);
    const readied = uuidv7();
    await ops.send({ t: "actor.effect.add", target: { tokenId: run.goblin }, effect: { id: readied, key: "readied", duration: { mode: "turnStart", of: { entryId: fight.entries.find((e) => e.tokenId === run.goblin)!.id } } } } as never);
    await at(dm, TALL, 1);
    const tracker = await openSheet(dm, "Initiative");
    await tap(tracker.getByRole("button", { name: "Goblin options", exact: true }));
    await answersInPlace(dm, tracker.getByRole("button", { name: "Drop it", exact: true }), "Drop it?", "do-29-drop-it");
    await waitFor("the Ready action dropped", () => (JSON.stringify(state().tokens[run.goblin]).includes(readied) ? null : true));
    await ops.send({ t: "encounter.end" });

    const page = uuidv7();
    const block = (n: number) => ({ id: page.replaceAll("-", "").slice(-11) + n, text: `Part ${n}` });
    await ops.send({ t: "journal.create", page: { id: page, title: "Lost letter", access: "dm", blocks: [1, 2, 3].map(block) } });
    await at(dm, TALL, 1);
    const journal = await openSheet(dm, "Journal");
    await tap(journal.getByRole("button", { name: /^Lost letter/ }));
    await tap(journal.getByRole("button", { name: "Edit", exact: true }));
    const editor = dm.getByRole("dialog", { name: "Edit Lost letter", exact: true });
    const trash = editor.getByRole("button", { name: "Delete block 2", exact: true });
    await trash.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "end" }));
    const can = (await trash.elementHandle())!;
    const was = (await can.boundingBox())!;
    await tap(trash);
    await editor.getByRole("button", { name: "Delete block 2?", exact: true }).waitFor();
    await trash.waitFor();
    const now = (await can.boundingBox())!;
    assert.ok(Math.abs(now.y - was.y) <= 1, `the trash can stood at ${was.y} and, its question gone, at ${now.y}`);
    await answersInPlace(dm, trash, "Delete block 2?", "do-29-block-at-the-foot");
    await editor.getByRole("region", { name: "Block 3" }).waitFor({ state: "detached" });
    await tap(editor.getByRole("button", { name: "Save", exact: true }));
    await editor.waitFor({ state: "detached" });
    await ops.send({ t: "journal.delete", pageId: page });
  });

  test("do-34. two taps on Save in Classes with a lower level ask and lower nothing, the red button stands clear of the finger at 390 px at 100%, 130% and 200%, at 320 px and at a computer, and its own tap a moment later lowers it", async () => {
    const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await dmContext.storageState() })).newPage();
    deskWatch.attach(desk);
    await openPage(desk, `${server.origin}/r/${run.roomId}`);
    const levels = { level: 7, classes: [{ id: "paladin", level: 5 }, { id: "warlock", level: 2 }] } as const;
    const views = [[TALL, 1], [TALL, 1.3], [TALL, 2], [SMALL, 1.3], [{ width: 1440, height: 900 }, 1], [{ width: 1024, height: 500 }, 1]] as const;
    for (const [i, [size, scale]] of views.entries()) {
      const what = `do-34-${size.width}-${scale * 100}`;
      const page = size.width > 900 ? desk : dm;
      await ops.send({ t: "character.update", characterId: run.thorn, patch: { ...levels, classes: [...levels.classes] } });
      await at(page, size, scale);
      if (page === desk) await openSideTab(desk, "Characters");
      const within = page === desk ? desk.getByRole("tabpanel", { name: "Characters" }) : await openSheet(dm, "Characters");
      const press = (button: Locator) => (page === desk ? button.click() : tap(button));
      await page.waitForTimeout(SETTLED_MS);
      if (!(await within.locator("[data-creature-heading]").first().isVisible())) await press(within.getByRole("button", { name: /^Thorn/ }).first());
      await openGroup(within, "Uses and rest");
      await press(within.getByRole("button", { name: "Edit classes", exact: true }));
      const dialog = page.getByRole("dialog", { name: "Classes", exact: true });
      const lower = dialog.getByRole("button", { name: "Paladin level minus 1", exact: true });
      for (let n = 0; n < 2; n += 1) await press(lower);
      const save = dialog.getByRole("button", { name: "Save", exact: true });
      const was = (await save.boundingBox())!;
      if (page === desk) await save.dblclick();
      else await tapTwice(dm, save, / @/);
      const asks = dialog.getByRole("group", { name: "Lower Thorn to level 5?" });
      await asks.waitFor();
      await page.waitForTimeout(300);
      const deed = asks.getByRole("button", { name: "Lower to level 5 and save", exact: true });
      const red = (await deed.boundingBox())!;
      assert.ok(red.y + red.height <= was.y || red.y >= was.y + was.height || red.x >= was.x + was.width || red.x + red.width <= was.x, `${what}: the red button at ${JSON.stringify(red)} lies where Save was pressed, ${JSON.stringify(was)}`);
      await shots.take(page, what);
      assert.equal(thorn().level, 7, `${what}: the level stands`);
      await page.waitForTimeout(SETTLED_MS);
      if (i % 2 === 0) {
        await press(asks.getByRole("button", { name: "Keep editing", exact: true }));
        await asks.waitFor({ state: "detached" });
        await press(save);
      }
      await page.waitForTimeout(SETTLED_MS);
      await press(deed);
      await dialog.waitFor({ state: "detached" });
      await waitFor(`${what}: the level lowered`, () => (thorn().level === 5 ? true : null));
    }
    await desk.context().close();
  });
});
