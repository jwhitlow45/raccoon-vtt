import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserContext, Locator, Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { RISEN_MS } from "../client/lib/pressAgain.ts";
import { ana, anaContext, at, browser, dm, dmContext, doubleTapFile, enter, middleOf, openSheet, ops, run, server, sessionOf, SETTLED_MS, state, TALL, tap, thorn, touch, type Spot } from "./doubleTapRoom.ts";
import { OpSocket, waitFor } from "./harness.ts";

/**
 * A card that comes up by itself takes no press for its first half second,
 * or a finger on its way to what stood there answers a card nobody has read
 * (client/components/rowsInPlace.ts `rises`, D-261225-390). Each step first
 * lets the card come once, to learn where its button stands, and then
 * presses that spot as soon as the card shows again. It says how long the
 * card had stood by then, since a press that came late shows nothing.
 *
 * - UN1: a roll the DM asks for, at a phone's foot, by a finger and by Enter.
 * - UN2: a death save, in the column of alerts.
 * - UN3: the notice of a character who falls, and a whisper's toast.
 * - UN4: the X-card and a handout, whose cross closes them, and Escape. A second handout that takes the first one's place, and one opened from the Library, which takes a press at once.
 * - UN5: a request to join, over the DM panel's groups.
 * - UN6: End turn, as the turn comes, and as the turn goes on between two creatures of one player.
 * - UN7: Dismiss all, as a toast comes that nobody has read.
 * - UN8: the ask that a player adds to a roll's card, which the DM has had before them for a while.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 93. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

/** How long after the card shows the finger comes down: before anybody can see it, and still well before anybody has read it. */
const SOONS_MS = [0, 120, 350];

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Keeps when a card that was not there yet first shows, or what stands there first reads `words`, on the page's own clock, and when each press after it was let go, whatever becomes of it. */
async function watchFor(page: Page, selector: string, words: string): Promise<void> {
  await page.evaluate(`(() => {
    const seen = (window.e2eSeen = { at: null, presses: [] });
    let shows;
    window.e2eShows = new Promise((done) => (shows = done));
    window.e2eStopSeeing?.();
    const drawn = () => [...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.textContent.includes(${JSON.stringify(words)}));
    const stood = new Set(drawn());
    const look = () => {
      const el = drawn().find((e) => !stood.has(e));
      if (seen.at !== null || !el || el.getClientRects().length === 0) return;
      seen.at = performance.now();
      shows();
    };
    const watcher = new MutationObserver(look);
    watcher.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    const heard = (e) => seen.at !== null && seen.presses.push(e.timeStamp - seen.at);
    window.e2eStopSeeing = () => { watcher.disconnect(); window.removeEventListener("pointerup", heard, true); window.removeEventListener("keyup", heard, true); };
    window.addEventListener("pointerup", heard, true);
    window.addEventListener("keyup", heard, true);
    look();
  })()`);
}

/** Presses `spot` the moment what `selector` names shows, or reads `words`, `soon` ms later, and checks that the press came within the card's first half second. */
async function pressAsItComes(page: Page, selector: string, soon: number, bring: () => Promise<unknown>, press: (seconds: number) => Promise<void>, words = ""): Promise<void> {
  await page.waitForTimeout(SETTLED_MS);
  await sessionOf(page);
  await watchFor(page, selector, words);
  const shows = page.evaluate("window.e2eShows");
  await bring();
  await shows;
  await press(Date.now() / 1000 + soon / 1000);
  const after = await page.evaluate<number[]>("window.e2eSeen.presses");
  assert.ok(after.length === 1 && after[0]! > 0 && after[0]! < RISEN_MS, `the press came ${after.join(", ")} ms after the card, so this step shows nothing`);
  // Long enough for a wrong press to reach the room and come back.
  await page.waitForTimeout(600);
}

const finger = (page: Page, spot: Spot) => (seconds: number) => touch(page, spot, seconds);

/** A press once the card can have been read, which counts. */
async function pressRead(control: Locator): Promise<void> {
  await control.page().waitForTimeout(SETTLED_MS);
  const spot = await middleOf(control);
  await touch(control.page(), spot, Date.now() / 1000);
}

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

doubleTapFile("a card that comes up by itself takes no press unread", () => {
  /** A Wisdom save asked of Thorn, whose DC the player does not see, so an answer is final and only an ask changes it. */
  const ask = async (): Promise<string> => {
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dc: 13, dcShown: false, resultShown: true, targets: [{ characterId: run.thorn }] } });
    return id;
  };
  const sent = (id: string) => (state().rolls?.[id]?.targets ?? []).filter((t) => t.noRoll || t.total !== undefined || t.result !== undefined);
  const take = (id: string) => ops.send({ t: "roll.close", rollIds: [id] });

  const turn = { goblin: uuidv7(), thorn: uuidv7() };
  const active = () => state().encounter?.activeEntryId;
  /** A fight that waits for its first turn. */
  const fight = async () => {
    [turn.goblin, turn.thorn] = [uuidv7(), uuidv7()];
    await ops.send({ t: "encounter.start", entries: [{ id: turn.goblin, tokenId: run.goblin, value: 20 }, { id: turn.thorn, tokenId: run.thornToken, value: 5 }] });
    await waitFor("the fight", () => state().encounter ?? null);
  };
  const turnOf = async (entry: string) => {
    for (let i = 0; i < 3 && active() !== entry; i++) {
      const { activeEntryId, round } = state().encounter!;
      await ops.send({ t: "encounter.next", from: { entry: activeEntryId, round } });
      await waitFor("the turn to move", () => (active() !== activeEntryId ? true : null));
    }
    assert.equal(active(), entry);
  };

  test("un-1. a tap on its way elsewhere opens no way to fail a save that has just been asked for, and where the device keeps it open, neither a tap nor Enter fails the save", async () => {
    await at(ana, TALL, 1);
    const card = ana.getByRole("dialog", { name: "The DM asks for a roll" });
    const line = card.getByRole("button", { name: "Fail instead", exact: true });
    const fail = card.getByRole("button", { name: "Fail without rolling", exact: true });
    const first = await ask();
    await line.waitFor();
    const spot = await middleOf(line);
    await take(first);
    await card.waitFor({ state: "detached" });
    const comes = '[role="dialog"][aria-label="The DM asks for a roll"]';
    let last = "";
    for (const soon of SOONS_MS) {
      await pressAsItComes(ana, comes, soon, async () => (last = await ask()), finger(ana, spot));
      assert.deepEqual(sent(last), [], `a press ${soon} ms after the card came sent a failed save`);
      assert.deepEqual([await line.isVisible(), await fail.isVisible()], [true, false], `a press ${soon} ms after the card came opened the way to fail it`);
      if (soon !== SOONS_MS.at(-1)) await take(last);
    }
    await pressRead(line);
    // The device keeps the line open for the next save, whose Fail then stands where this one does.
    const stands = await middleOf(fail);
    await pressRead(fail);
    await waitFor("the save sent as failed once the card was read", () => (sent(last).length === 1 ? true : null), 5_000);
    await take(last);
    await card.waitFor({ state: "detached" });
    for (const press of [finger(ana, stands), async (seconds: number) => (await fail.focus(), await enter(ana, seconds))]) {
      await pressAsItComes(ana, comes, 60, async () => (last = await ask()), press);
      assert.ok(await fail.isVisible(), "setup: the way to fail it is open");
      assert.deepEqual(sent(last), [], "a tap or Enter as the card came sent a failed save");
      await take(last);
      await card.waitFor({ state: "detached" });
    }
  });

  test("un-2. a tap on its way elsewhere rolls no death save that has just come up", async () => {
    await at(ana, { width: 1280, height: 800 }, 1);
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "dying" });
    await fight();
    await turnOf(turn.thorn);
    const save = ana.getByRole("group", { name: "Death save for Thorn", exact: true });
    const roll = save.getByRole("button", { name: /^Roll/ }).first();
    await roll.waitFor();
    const spot = await middleOf(roll);
    for (const soon of SOONS_MS) {
      await turnOf(turn.goblin);
      await save.waitFor({ state: "detached" });
      await pressAsItComes(ana, '[data-alert="deathSave"]', soon, () => turnOf(turn.thorn), finger(ana, spot));
      assert.deepEqual([thorn().actor.deathSaves?.ok ?? 0, thorn().actor.deathSaves?.fail ?? 0, thorn().actor.life], [0, 0, "dying"], `a press ${soon} ms after the card came rolled the save`);
      assert.ok(await roll.isVisible(), "and the card still waits for it");
    }
    await pressRead(roll);
    await waitFor("the save rolled once the card was read", () => ((thorn().actor.deathSaves?.ok ?? 0) + (thorn().actor.deathSaves?.fail ?? 0) > 0 || thorn().actor.life !== "dying" ? true : null), 5_000);
    await ops.send({ t: "encounter.end" });
    await ops.send({ t: "actor.life", target: { characterId: run.thorn }, life: "alive" });
  });

  test("un-3. a tap on its way elsewhere closes no notice and no toast that has just come", async () => {
    await at(ana, TALL, 1);
    const ok = button(ana, "OK: Thorn is dying.");
    const fall = (life: "dying" | "alive") => ops.send({ t: "actor.life", target: { characterId: run.thorn }, life });
    await fall("dying");
    await ok.waitFor();
    const spot = await middleOf(ok);
    for (const soon of SOONS_MS) {
      await fall("alive");
      await ok.waitFor({ state: "detached" });
      await pressAsItComes(ana, "[data-rvtt-life-notice]", soon, () => fall("dying"), finger(ana, spot));
      assert.ok(await ok.isVisible(), `a press ${soon} ms after it came closed the notice unread`);
    }
    await pressRead(ok);
    await ok.waitFor({ state: "detached" });
    await fall("alive");

    const toast = ana.locator("[data-toast]").filter({ hasText: "You hear chanting" });
    const whisper = () => ops.send({ t: "log.whisper", to: [run.ana], text: "You hear chanting." });
    await whisper();
    await toast.waitFor();
    const words = await middleOf(toast);
    for (const soon of SOONS_MS) {
      await pressRead(toast);
      await toast.waitFor({ state: "detached" });
      await pressAsItComes(ana, "[data-toast]", soon, whisper, finger(ana, words));
      assert.ok(await toast.isVisible(), `a press ${soon} ms after it came closed the toast unread`);
    }
  });

  test("un-4. a tap or Escape on its way elsewhere closes no X-card and no handout that has just come up, a second one over the first included, and one that Ana opens closes at once", async () => {
    await at(ana, TALL, 1);
    const xcard = ana.getByRole("dialog", { name: "X-card", exact: true });
    const escape = async (seconds: number) => {
      const cdp = await sessionOf(ana);
      const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, timestamp: seconds };
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    };
    const send = async () => {
      const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/xcard`, { headers: { Origin: server.origin } });
      assert.ok(res.ok(), `the X-card answered ${res.status()}`);
    };
    const dismiss = xcard.getByRole("button", { name: "Dismiss", exact: true });
    const comes = 'dialog[aria-label="X-card"]';
    await pressAsItComes(ana, comes, 60, send, escape);
    assert.ok(await xcard.isVisible(), "Escape closed the X-card unread");
    const spot = await middleOf(dismiss);
    await ana.waitForTimeout(SETTLED_MS);
    await ana.keyboard.press("Escape");
    await xcard.waitFor({ state: "detached" });
    // The server takes a tap of the X-card within 10 s of the last one for the same card (server/http/xcard.ts).
    await ana.waitForTimeout(10_500);
    await pressAsItComes(ana, comes, 60, send, finger(ana, spot));
    assert.ok(await xcard.isVisible(), "the X-card was dismissed unread");
    await pressRead(dismiss);
    await xcard.waitFor({ state: "detached" });

    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: Buffer.from(PIXEL, "base64") });
    assert.ok(res.ok(), `the upload answered ${res.status()}`);
    const { id: assetId } = (await res.json()) as { id: string };
    const show = (title: string) => ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId, title, to: "all" } });
    await show("A letter");
    const letter = ana.getByRole("dialog", { name: "A letter", exact: true });
    const cross = letter.getByRole("button", { name: /^Close/ });
    await cross.waitFor();
    const at2 = await middleOf(cross);
    await pressRead(cross);
    await letter.waitFor({ state: "detached" });
    await pressAsItComes(ana, 'dialog[aria-label="A map"]', 60, () => show("A map"), finger(ana, at2));
    const map = ana.getByRole("dialog", { name: "A map", exact: true });
    assert.ok(await map.isVisible(), "the handout was closed unread");
    // The next ones take its place in the same dialog, whose cross and Escape were meant for the one before.
    await pressAsItComes(ana, 'dialog[aria-label="A song"]', 60, () => show("A song"), finger(ana, at2));
    const song = ana.getByRole("dialog", { name: "A song", exact: true });
    assert.ok(await song.isVisible(), "the second handout was closed unread");
    await pressAsItComes(ana, 'dialog[aria-label="A key"]', 60, () => show("A key"), escape);
    const last = ana.getByRole("dialog", { name: "A key", exact: true });
    assert.ok(await last.isVisible(), "Escape closed the third handout unread");
    for (const one of [last, song, map]) {
      await pressRead(one.getByRole("button", { name: /^Close/ }));
      await one.waitFor({ state: "detached" });
    }
    // One that Ana asks for is what they mean to press next.
    const library = await openSheet(ana, "Library");
    const open = library.getByRole("button", { name: "A song", exact: true });
    await open.waitFor();
    await pressAsItComes(ana, 'dialog[aria-label="A song"]', 200, async () => touch(ana, await middleOf(open), Date.now() / 1000), finger(ana, at2));
    await song.waitFor({ state: "detached" });
    await tap(library.getByRole("button", { name: /^Close/ }).first());
    for (const id of Object.keys(state().handouts ?? {})) await ops.send({ t: "handout.close", handoutId: id });
  });

  test("un-5. a tap on a group of the DM panel lets nobody in who asked that moment", async () => {
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const mode = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers, data: { mode: "ask" } });
    assert.ok(mode.ok(), `the join mode answered ${mode.status()}`);
    const asking: BrowserContext[] = [];
    const asks = async (name: string) => {
      const context = await browser.newContext();
      asking.push(context);
      const res = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join-requests`, { headers, data: { name, color: "#8e4ec6" } });
      assert.equal(res.status(), 201, `${name}'s ask answered ${res.status()}`);
    };
    await at(dm, TALL, 1);
    const sheet = await openSheet(dm, "DM");
    await asks("Quinn");
    const away = sheet.getByRole("button", { name: "Turn Quinn away", exact: true });
    await away.waitFor();
    // Toasts say that someone asks, and none may lie over the sheet.
    await dm.waitForTimeout(6_000);
    const spot = await middleOf(sheet.getByRole("button", { name: "Let Quinn in", exact: true }));
    await pressRead(away);
    // The answered row keeps its place until the panel is next opened.
    await at(dm, TALL, 1);
    await openSheet(dm, "DM");
    const people = () => Object.values(state().members).length;
    const before = people();
    await pressAsItComes(dm, '[role="group"][aria-label="Join request from Rook"]', 60, () => asks("Rook"), finger(dm, spot));
    assert.equal(people(), before, "a stranger was let in unread");
    await pressRead(sheet.getByRole("button", { name: "Let Rook in", exact: true }));
    await waitFor("Rook in, once the DM has read the name", () => (people() === before + 1 ? true : null), 5_000);
    for (const context of asking) await context.close();
  });

  test("un-6. a tap on its way elsewhere ends no turn that has just begun", async () => {
    await at(ana, TALL, 1);
    await fight();
    await turnOf(turn.thorn);
    const end = ana.locator("header[data-rvtt-topbar]").getByRole("button", { name: "End turn", exact: true });
    await end.waitFor();
    const spot = await middleOf(end);
    for (const soon of SOONS_MS) {
      await turnOf(turn.goblin);
      await end.waitFor({ state: "detached" });
      await pressAsItComes(ana, 'header[data-rvtt-topbar] [data-rvtt-action="end-turn"]', soon, () => turnOf(turn.thorn), finger(ana, spot));
      assert.equal(active(), turn.thorn, `a press ${soon} ms after End turn came ended the turn`);
    }
    await pressRead(end);
    await waitFor("the turn to end once it had been seen", () => (active() !== turn.thorn ? true : null), 5_000);
    await ops.send({ t: "encounter.end" });
  });

  test("un-6b. the DM hands the turn from one creature of Ana's to her next: End turn stays where it was, and a tap on its way to it does not end the turn that has just begun", async () => {
    await at(ana, TALL, 1);
    const elm = uuidv7();
    const token = uuidv7();
    await ops.send({ t: "character.create", character: { id: elm, name: "Elm", size: "medium", ownerIds: [run.ana], actor: { ...state().characters[run.thorn]!.actor, effects: [] } } } as never);
    await ops.send({ t: "token.create", token: { id: token, sceneId: run.scene, kind: "pc", name: "Elm", disposition: "ally", actor: { ref: elm }, x: 5, y: 3, size: "medium", visibility: "all" } } as never);
    const rows = { thorn: uuidv7(), elm: uuidv7(), goblin: uuidv7() };
    await ops.send({ t: "encounter.start", entries: [{ id: rows.thorn, tokenId: run.thornToken, value: 20 }, { id: rows.elm, tokenId: token, value: 15 }, { id: rows.goblin, tokenId: run.goblin, value: 5 }] });
    await waitFor("the fight", () => state().encounter ?? null);
    const end = ana.locator("header[data-rvtt-topbar]").getByRole("button", { name: "End turn", exact: true });
    for (const soon of SOONS_MS) {
      await turnOf(rows.thorn);
      await end.waitFor();
      const spot = await middleOf(end);
      await end.evaluate((el) => el.setAttribute("data-e2e-same", ""));
      await pressAsItComes(ana, "header[data-rvtt-topbar] [data-rvtt-strip-name]", soon, () => turnOf(rows.elm), finger(ana, spot), "Elm");
      assert.equal(active(), rows.elm, `a press ${soon} ms after Elm's turn came ended it`);
      assert.equal(await end.getAttribute("data-e2e-same"), "", "setup: End turn is a new button, so this step shows nothing");
    }
    await pressRead(end);
    await waitFor("Elm's turn to end once it had been seen", () => (active() === rows.goblin ? true : null), 5_000);
    await ops.send({ t: "encounter.end" });
    await ops.send({ t: "token.delete", tokenId: token });
  });

  test("un-7. Dismiss all leaves the toast that came just before the press, and the next press takes it", async () => {
    await at(ana, TALL, 1);
    const toast = (n: number) => ana.locator("[data-toast]").filter({ hasText: `Whisper number ${n}.` });
    const all = button(ana, "Dismiss all");
    let n = 0;
    const whisper = async () => {
      n += 1;
      await ops.send({ t: "log.whisper", to: [run.ana], text: `Whisper number ${n}.` });
    };
    for (const soon of SOONS_MS) {
      for (let i = 0; i < 3; i++) await whisper();
      await toast(n).waitFor();
      await all.waitFor();
      // Past the rest that Dismiss all takes itself as it comes and as the toasts push it down.
      await ana.waitForTimeout(SETTLED_MS);
      const spot = await middleOf(all);
      await pressAsItComes(ana, "[data-toast]", soon, whisper, finger(ana, spot));
      assert.ok(await toast(n).isVisible(), `a press ${soon} ms after the toast came took it along unread`);
      assert.equal(await ana.locator("[data-toast]").count(), 1, "and took the three that had been read");
      await pressRead(toast(n));
      await toast(n).waitFor({ state: "detached" });
    }
  });

  test("un-8. a tap on a card of the DM's allows no change that was asked for that moment", async () => {
    const cookie = (await anaContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const anaOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    const target = { characterId: run.thorn };
    const [rollId, on] = [await ask(), uuidv7()];
    await anaOps.send({ t: "roll.answer", rollId, target, total: 9, tag: on });
    await at(dm, { width: 1280, height: 800 }, 1);
    const allow = button(dm, "Allow Thorn's ask");
    const change = () => state().rolls?.[rollId]?.targets[0]?.change?.id;
    const asks = async () => {
      const id = uuidv7();
      await anaOps.send({ t: "roll.change", rollId, target, ask: { id, on, reason: "fix-total" } });
      return id;
    };
    const first = await asks();
    await allow.waitFor();
    const spot = await middleOf(allow);
    await anaOps.send({ t: "roll.change", rollId, target, clear: first });
    await allow.waitFor({ state: "detached" });
    let last = "";
    await pressAsItComes(dm, '[aria-label="Allow Thorn\'s ask"]', 60, async () => (last = await asks()), finger(dm, spot));
    assert.equal(change(), last, "the ask was allowed unread");
    await pressRead(allow);
    await waitFor("the change allowed once it was read", () => (change() === undefined ? true : null), 5_000);
    await take(rollId);
    anaOps.close();
  });
});
