import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { Actor, LogEntry } from "#shared/model.ts";
import { isCellFullyFogged } from "#shared/rules/fog.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { actor, companionBlock } from "#shared/testutil.ts";
import type { CorrectionLogEvent, HistoryMessage } from "#shared/undoContract.ts";
import { ConsoleWatch, Shots, SocketWatch, openSideTab, pickTool, startServer, untilReady, waitFor, type Server } from "./harness.ts";
import { UndoWire, historyOf, openMenu, playControl, setupHistory } from "./helpers/undoScope.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { dismissToasts } from "./helpers/toasts.ts";
import { pastVoice } from "./helpers/voice.ts";

const PORT = Number(process.env.E2E_PORT ?? 3100) + 4;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);
const work = mkdtempSync(path.join(tmpdir(), "raccoon-undo-scope-"));
const ids = { bree: uuidv7(), pc: uuidv7(), goblin: uuidv7(), moth: uuidv7() };
const roomName = `Undo scope ${randomUUID()}`;
const password = "undo-scope-owlbear-wand";
let server: Server;
let browser: Browser;
let roomId = "";
let sceneId = "";
let ownId = "";
let dmWire: UndoWire;
let coWire: UndoWire;
const clients: { context: BrowserContext; page: Page; watch: SocketWatch; console: ConsoleWatch }[] = [];
const dm = () => clients[0]!;
const second = () => clients[1]!;
const co = () => clients[2]!;
const owner = () => clients[3]!;
const other = () => clients[4]!;
const cookie = (context: BrowserContext) => context.cookies(server.origin).then((values) => values.map((v) => `${v.name}=${v.value}`).join("; "));
const corrections = (lines: readonly LogEntry[]) => lines.flatMap((line) => {
  const data = line.data as LogEntry["data"] | CorrectionLogEvent;
  return data?.type === "correction" ? [data] : [];
});
const goblin = () => dm().watch.state!.tokens[ids.goblin]!;
const goblinActor = (): Actor => { const held = goblin().actor; assert.ok("inline" in held); return held.inline; };
const bree = () => dm().watch.state!.characters[ids.bree]!;
const gate = { command: false, history: false, commands: [] as (() => void)[], histories: [] as (() => void)[], sent: [] as { t?: string; n?: number; op?: { t?: string; head?: string } }[] };
const stackCommands = () => gate.sent.filter((frame) => frame.t === "op" && (frame.op?.t === "undo" || frame.op?.t === "redo"));
const releaseCommands = () => { gate.command = false; for (const send of gate.commands.splice(0)) send(); };
const releaseHistory = () => { gate.history = false; for (const send of gate.histories.splice(0)) send(); };
const frames = () => clients.map((client) => client.watch.received.length);

/** The seq of the newest snapshot or state event a page received. */
function viewSeq(watch: SocketWatch): number {
  for (const raw of [...watch.received].reverse()) {
    const frame = JSON.parse(raw) as { t?: string; seq?: number };
    if ((frame.t === "ev" || frame.t === "snapshot") && typeof frame.seq === "number") return frame.seq;
  }
  return -1;
}
/**
 * The seq of the newest event with changes among frames: every DM socket gets those, unlike another device's refusal or
 * snapshot, which carries the number of the tick that answered it.
 */
function changeSeq(frames: readonly { t?: string; seq?: number; changes?: readonly unknown[] }[]): number {
  for (const frame of [...frames].reverse()) {
    if (typeof frame.seq === "number" && frame.t === "ev" && (frame.changes?.length ?? 0) > 0) return frame.seq;
  }
  return -1;
}
const parsed = (watch: SocketWatch) => watch.received.map((raw) => JSON.parse(raw) as { t?: string; seq?: number; changes?: unknown[] });
async function settle(here = clients): Promise<HistoryMessage> {
  const latest = await dmWire.history();
  const dms = clients.slice(0, 3).filter((client) => here.includes(client));
  const seq = Math.max(changeSeq(dmWire.received), ...dms.map((client) => changeSeq(parsed(client.watch))));
  // DM pages see every committed change. A refusal moves the room count too, but only its sender gets a frame for it, so
  // a DM page has caught up once its summary covers the newest change and its own newest event. A player's page gets no
  // event, and so no summary, for a change it cannot see, so it has caught up once its summary covers its own newest
  // event. The DM pages arrive first, so a player's event is not still on its way.
  await waitFor("DM pages cover the committed change", () => dms.every((client) => {
    const covered = historyOf(client.watch)?.seq ?? -1;
    return covered >= seq && covered >= viewSeq(client.watch);
  }));
  await waitFor("player pages cover their own view", () => clients.slice(3).every((client) => (historyOf(client.watch)?.seq ?? -1) >= viewSeq(client.watch)));
  return latest;
}
async function clickPlay(direction: "undo" | "redo", here = clients) {
  const button = playControl(dm().page, direction);
  await untilReady(button, direction);
  const count = stackCommands().length;
  await button.click();
  await waitFor("Play command sent", () => stackCommands().length > count);
  const n = stackCommands().at(-1)!.n!;
  await waitFor(`Play ${direction} commits`, () => historyOf(dm().watch)!.watermark >= n);
  await settle(here);
}
/** The co-DM's own Undo. Their page stays on the goblin's scene, whose cards the DM's page may not roll by now. */
async function undoOnCo() {
  const button = playControl(co().page, "undo");
  await untilReady(button, "undo");
  await button.click();
}
async function clickSetup(direction: "undo" | "redo") {
  const { sheet } = await setupHistory(dm().page);
  const button = sheet.getByRole("button", { name: direction === "undo" ? "Undo setup" : "Redo setup", exact: true });
  await untilReady(button, `Setup ${direction}`);
  const count = stackCommands().length;
  await button.click();
  await waitFor("Setup command sent", () => stackCommands().length > count);
  const n = stackCommands().at(-1)!.n!;
  await waitFor(`Setup ${direction} answers`, () => historyOf(dm().watch)!.watermark >= n);
  return sheet;
}
/** Rolls a save of DC 10 on its card for a creature with no stat block: a typed 20 always passes it, a -20 always fails. */
async function rollBy(card: Locator, bonus: "20" | "-20") {
  await card.getByRole("button", { name: "Roll d20" }).click();
  await card.getByLabel(/^Bonus for /).fill(bonus);
  await card.getByRole("button", { name: /^Roll .*20/ }).click();
}
/** A card asks anew: its roll and both answers, and no result of a roll made before. */
async function offersAll(card: Locator) {
  for (const name of ["Roll d20", "Passed", "Failed"]) await card.getByRole("button", { name, exact: true }).waitFor();
  assert.equal(await card.getByText(/^Rolled/).count(), 0, "the old roll is let go");
}
async function closeSheet(page = dm().page) { await page.keyboard.press("Escape"); }

// This file uses tools' port offset and runs on its own, like the other browser files.
describe("undo-scope batch A", { timeout: 300_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    for (const [index, name] of ["DM", "same DM phone", "co-DM", "Bree's player", "unrelated player"].entries()) {
      const phone = index === 1 || index === 3;
      const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: phone, hasTouch: phone });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      if (index === 0) await page.routeWebSocket(/\/ws\?room=/, (socket) => {
        const upstream = socket.connectToServer();
        socket.onMessage((message) => {
          const frame = JSON.parse(String(message)) as (typeof gate.sent)[number];
          gate.sent.push(frame);
          if (gate.command && frame.t === "op" && (frame.op?.t === "undo" || frame.op?.t === "redo")) gate.commands.push(() => upstream.send(message));
          else upstream.send(message);
        });
        upstream.onMessage((message) => {
          const frame = JSON.parse(String(message)) as { t?: string };
          if (gate.history && frame.t === "history") gate.histories.push(() => socket.send(message));
          else socket.send(message);
        });
      });
      const watch = new SocketWatch(name);
      const console = new ConsoleWatch(name);
      await watch.attach(context, page);
      console.attach(page);
      clients.push({ context, page, watch, console });
    }
    const post = async (context: BrowserContext, route: string, data: object) => {
      const response = await context.request.post(`${server.origin}${route}`, { headers: { Origin: server.origin }, data });
      assert.ok(response.ok(), `${route}: ${response.status()}`);
      return response.json();
    };
    const created = await post(dm().context, "/api/rooms", { name: roomName, playerPassword: password, dmName: "Dungeon Master" }) as { roomId: string; dmLink: string };
    roomId = created.roomId;
    await second().context.addCookies(await dm().context.cookies(server.origin));
    await post(co().context, `/api/rooms/${roomId}/dm`, { key: created.dmLink.split("#dm=")[1], name: "Co-DM" });
    for (const [client, name] of [[owner(), "Ana"], [other(), "Cy"]] as const) {
      const { ticket } = await post(client.context, `/api/rooms/${roomId}/join`, { password }) as { ticket: string };
      await post(client.context, `/api/rooms/${roomId}/join/complete`, { ticket, name, color: "#3e8ef7" });
    }
    for (const client of clients) {
      await client.page.goto(`${server.origin}/r/${roomId}`);
      await waitFor("page snapshot and private history", () => client.watch.state && historyOf(client.watch));
    }
    sceneId = dm().watch.state!.meta.playerSceneId!;
    ownId = owner().watch.you!.memberId;
    dmWire = await UndoWire.open({ origin: server.origin, roomId, cookie: await cookie(dm().context) });
    coWire = await UndoWire.open({ origin: server.origin, roomId, cookie: await cookie(co().context) });
    await coWire.apply({ t: "character.create", character: { id: ids.bree, name: "Bree", size: "medium", ownerIds: [ownId], level: 4, stats: structuredClone(EMPTY_PC_STATS), actor: actor({ dmNotes: "", initBonus: 0, passivePerception: 10, hp: { cur: 30, max: 30, temp: 0 } }) } });
    await coWire.apply({ t: "token.create", token: { id: ids.pc, sceneId, kind: "pc", name: "Bree", size: "medium", x: 8, y: 5, actor: { ref: ids.bree } } });
    await coWire.apply({ t: "token.create", token: { id: ids.goblin, sceneId, kind: "monster", name: "Goblin 2", size: "medium", x: 3, y: 3, actor: { inline: actor({ dmNotes: "" }) } } });
    const { rev: _rev, ...block } = companionBlock(ids.moth, ids.bree, { name: "Moth" });
    await coWire.apply({ t: "companionBlock.create", block });
    await settle();
  });

  after(async () => {
    dmWire?.close();
    coWire?.close();
    if (roomId && clients[0]) await dm().context.request.delete(`${server.origin}/api/rooms/${roomId}`, { headers: { Origin: server.origin }, data: { name: roomName } });
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("undo-scope-empty-play: ordinary Undo never falls back to Setup, focused Setup shortcuts use its own history", async () => {
    await dmWire.apply({ t: "token.update", tokenId: ids.goblin, patch: { actor: { ac: 18 } } });
    await settle();
    assert.equal(historyOf(dm().watch)!.play.undo.depth, 0);
    assert.ok(await playControl(dm().page, "undo").isDisabled());
    const commands = stackCommands().length;
    await dm().page.keyboard.press("ControlOrMeta+z");
    assert.equal(stackCommands().length, commands);
    assert.equal(goblinActor().ac, 18);
    const { sheet, opener } = await setupHistory(dm().page);
    await sheet.getByRole("button", { name: "Undo setup", exact: true }).focus();
    await dm().page.keyboard.press("ControlOrMeta+z");
    await waitFor("focused Setup Undo", () => goblinActor().ac === 14);
    await dm().page.keyboard.press("ControlOrMeta+Shift+z");
    await waitFor("focused Setup Redo", () => goblinActor().ac === 18);
    await dm().page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    assert.ok(await opener.evaluate((button) => button === button.ownerDocument.activeElement));
  });

  test("undo-scope-1-pose: toolbar Undo and Redo preserve later AC, and each DM has private histories", async () => {
    await dmWire.apply({ t: "token.move", tokenId: ids.goblin, x: 6, y: 3 });
    await dmWire.apply({ t: "token.update", tokenId: ids.goblin, patch: { actor: { ac: 19 } } });
    const before = await settle();
    assert.ok(before.play.undo.head && before.setup?.undo.head);
    assert.equal(historyOf(second().watch)?.play.undo.head?.id, before.play.undo.head.id);
    assert.notEqual(historyOf(co().watch)?.setup?.undo.head?.id, before.setup.undo.head.id);
    const moved = before.play.undo.head.label;
    await clickPlay("undo");
    assert.equal(goblin().x, 3);
    // The device that undid announces its own result once. Its other device and the co-DM hear the correction (D-261030-440).
    const toast = (page: Page, text: string) => page.locator("[data-toast]").filter({ hasText: text });
    await toast(dm().page, `Undid ${moved}.`).first().waitFor();
    for (const client of [second(), co()]) await toast(client.page, `The DM undid ${moved}.`).first().waitFor();
    assert.equal(await toast(dm().page, `Undid ${moved}.`).count(), 1, "one own result");
    assert.equal(await toast(dm().page, `The DM undid ${moved}.`).count(), 0, "no second announcement of the own correction");
    assert.ok(corrections(dm().watch.state!.log).some((line) => line.label === moved), "the own correction stays in the Log");
    assert.equal(goblinActor().ac, 19);
    await clickPlay("redo");
    assert.equal(goblin().x, 6);
    assert.equal(goblinActor().ac, 19);
    for (const client of [owner(), other()]) {
      assert.equal(historyOf(client.watch)?.setup, undefined);
      assert.ok(!client.watch.everSaw(before.setup.undo.head.id));
      await openMenu(client.page);
      await client.page.getByRole("button", { name: /^Members|^About/ }).first().waitFor();
      assert.equal(await client.page.getByRole("button", { name: /^Setup history/ }).count(), 0);
      await client.page.keyboard.press("Escape");
    }
    await shots.take(dm().page, "undo-scope-pose-preserves-ac");
  });

  test("undo-scope-1-retention: setup behind a hit, then Play Redo behind Setup Redo, keeps its head and names the prerequisite", async () => {
    const stats = { ...bree().stats!, abilities: { ...bree().stats!.abilities, cha: 18 } };
    await dmWire.apply({ t: "character.update", characterId: ids.bree, patch: { stats } });
    await dmWire.apply({ t: "actor.hp", target: { characterId: ids.bree }, change: { kind: "damage", amount: 4 } });
    const before = await settle();
    let sheet = await clickSetup("undo");
    await sheet.getByText(/^Undo the play step first:/).waitFor();
    assert.equal(historyOf(dm().watch)?.setup?.undo.head?.id, before.setup!.undo.head!.id);
    // A retained refusal is one toast, which offers Review step.
    const refusal = dm().page.locator("[data-toast]").filter({ hasText: /^Could not undo .*: Undo the play step first:/ });
    await refusal.getByRole("button", { name: "Review step", exact: true }).first().waitFor();
    assert.equal(await refusal.count(), 1);
    assert.equal(await refusal.getByRole("button", { name: "Review step", exact: true }).count(), 1);
    await shots.take(dm().page, "undo-scope-retained-refusal-toast");
    await sheet.getByRole("button", { name: "Review step", exact: true }).click();
    await sheet.getByRole("button", { name: "Retry", exact: true }).waitFor();
    await shots.take(dm().page, "undo-scope-retained-setup");
    await closeSheet();
    await clickPlay("undo");
    sheet = await clickSetup("undo");
    await closeSheet();
    // An older toast that goes moves those under it, and a toast that has just moved takes no press, so the refusal comes alone.
    await dismissToasts(dm().page);
    await clickPlay("redo");
    const kept = historyOf(dm().watch)!.play.redo.head!;
    assert.equal(kept.retained?.scope, "setup");
    assert.equal(kept.retained?.direction, "redo");
    // It is the newest toast, last on the page and on screen. It came where Dismiss all stood, so for a moment it takes no press.
    const redoRefusal = dm().page.locator("[data-toast]").last();
    await redoRefusal.getByText(/^Could not redo .*: Redo the setup step first:/).waitFor();
    await pressSettled();
    await redoRefusal.getByRole("button", { name: "Review step", exact: true }).click();
    const review = dm().page.getByRole("dialog", { name: "Play history", exact: true });
    await review.getByText(/^Redo the setup step first:/).waitFor();
    await shots.take(dm().page, "undo-scope-play-redo-prerequisite");
    await closeSheet();
    sheet = await clickSetup("redo");
    await closeSheet();
    await clickPlay("redo");
    assert.equal(bree().stats?.abilities.cha, 18);
    assert.equal(bree().actor.hp.cur, 26);
    await clickPlay("undo");
    await dmWire.apply({ t: "character.update", characterId: ids.bree, patch: { stats: { abilities: { ...bree().stats!.abilities, cha: 20 } } } });
    await settle();
    await clickPlay("redo");
    assert.equal(historyOf(dm().watch)!.play.redo.head?.retained?.direction, "undo", "a new still-applied Setup edit blocks Play Redo");
    await clickSetup("undo");
    await closeSheet();
    await clickPlay("redo");
    assert.equal(bree().stats?.abilities.cha, 18);
    await dmWire.apply({ t: "actor.hp", target: { characterId: ids.bree }, change: { kind: "damage", amount: 1 } });
    await dmWire.apply({ t: "character.update", characterId: ids.bree, patch: { actor: { ac: 24 } } });
    await settle();
    await clickPlay("undo");
    assert.equal(historyOf(dm().watch)!.play.undo.head?.retained?.scope, "setup", "damage before setup retains the whole damage step");
    await clickSetup("undo");
    await closeSheet();
    await clickPlay("undo");
    assert.equal(bree().actor.hp.cur, 26);
  });

  test("undo-scope-1-notices: Evasion, formulas and companion action text notify only the owner with Actor unchanged", async () => {
    const patches = [
      { evasion: true },
      { rolls: [{ id: uuidv7(), name: "Arcane bolt", kind: "spell", dice: [{ formula: "2d6+3", type: "fire" }] }] },
    ];
    for (const patch of patches) {
      const actorBefore = structuredClone(bree().actor);
      const marks = frames();
      await dmWire.apply({ t: "character.update", characterId: ids.bree, patch: { stats: { ...bree().stats!, ...patch } } });
      await settle();
      assert.deepEqual(bree().actor, actorBefore);
      const counts = [owner(), other()].map((client) => corrections(client.watch.state!.log).length);
      await clickSetup("undo");
      await closeSheet();
      await settle();
      await waitFor("owner correction", () => corrections(owner().watch.state!.log).length === counts[0]! + 1);
      assert.equal(corrections(other().watch.state!.log).length, counts[1]);
      for (const index of [3, 4]) for (const raw of clients[index]!.watch.received.slice(marks[index])) {
        assert.ok(!/"type":"correction"[^}]*"label":/.test(raw), "player payload never carries the DM's exact phrase");
      }
    }
    const actorBefore = structuredClone(bree().actor);
    const characterBefore = structuredClone(bree());
    await dmWire.apply({ t: "companionBlock.update", blockId: ids.moth, patch: { actions: [{ name: "Flash", text: "The moth emits a spark." }] } });
    await settle();
    assert.deepEqual(bree(), characterBefore);
    const before = corrections(owner().watch.state!.log).length;
    await clickSetup("undo");
    await closeSheet();
    await settle();
    assert.deepEqual(bree().actor, actorBefore);
    await waitFor("companion owner correction", () => corrections(owner().watch.state!.log).length === before + 1);
  });

  test("undo-scope-1-discard: retained step opens a confirmation, stale confirmation preserves the replacement, co-DM conflicts drop", async () => {
    await dmWire.apply({ t: "character.update", characterId: ids.bree, patch: { actor: { ac: 20 } } });
    await dmWire.apply({ t: "actor.hp", target: { characterId: ids.bree }, change: { kind: "damage", amount: 1 } });
    await settle();
    let sheet = await clickSetup("undo");
    await sheet.getByRole("button", { name: "Review step", exact: true }).click();
    await sheet.getByRole("button", { name: "Discard this step…", exact: true }).click();
    const confirm = dm().page.getByRole("dialog", { name: "Discard this step?", exact: true });
    await confirm.getByText("The game stays as it is.", { exact: true }).waitFor();
    await shots.take(dm().page, "undo-scope-discard-confirmation");
    await dmWire.apply({ t: "room.update", settings: { playersApplyDamage: true } });
    const replacement = await settle();
    await pressSettled();
    await confirm.getByRole("button", { name: "Discard step", exact: true }).click();
    await pastVoice(sheet.getByText("Setup history changed. Check the next change.", { exact: true })).waitFor();
    assert.equal(historyOf(dm().watch)?.setup?.undo.head?.id, replacement.setup?.undo.head?.id);
    await closeSheet();
    await dmWire.apply({ t: "character.update", characterId: ids.bree, patch: { actor: { ac: 21 } } });
    await coWire.apply({ t: "character.update", characterId: ids.bree, patch: { actor: { ac: 22 } } });
    await settle();
    const depth = historyOf(dm().watch)!.setup!.undo.depth;
    sheet = await clickSetup("undo");
    assert.equal(historyOf(dm().watch)!.setup!.undo.depth, depth - 1);
    assert.equal(historyOf(dm().watch)!.setup!.undo.head?.retained, undefined);
    assert.equal(bree().actor.ac, 22);
    assert.equal(await sheet.getByRole("button", { name: /^Discard this step/ }).count(), 0);
    await closeSheet();
    await dmWire.apply({ t: "character.update", characterId: ids.bree, patch: { actor: { ac: 23 } } });
    await dmWire.apply({ t: "actor.hp", target: { characterId: ids.bree }, change: { kind: "damage", amount: 1 } });
    await settle();
    sheet = await clickSetup("undo");
    const state = structuredClone(dm().watch.state);
    const count = historyOf(dm().watch)!.setup!.undo.depth;
    await sheet.getByRole("button", { name: "Review step", exact: true }).click();
    await sheet.getByRole("button", { name: "Discard this step…", exact: true }).click();
    const answer = dm().page.getByRole("dialog", { name: "Discard this step?", exact: true }).getByRole("button", { name: "Discard step", exact: true });
    await answer.waitFor();
    await pressSettled();
    await answer.click();
    await pastVoice(sheet.getByText("Discarded this step. The game stays as it is.", { exact: true })).waitFor();
    assert.equal(historyOf(dm().watch)!.setup!.undo.depth, count - 1);
    assert.deepEqual(dm().watch.state, state, "confirmed discard changes no game state or log");
    await closeSheet();
  });

  test("undo-scope-2-boundary: board edits and HP maximum stay Play, scene settings stay Setup, phone access restores focus", async () => {
    const noticeCount = corrections(owner().watch.state!.log).length;
    await dmWire.apply({ t: "build.paint", sceneId, terrain: "stone", cells: ["1,1"] });
    await settle();
    await pickTool(dm().page, "Map builder");
    const builderUndo = dm().page.getByRole("button", { name: "Undo your last play or board change", exact: true });
    await untilReady(builderUndo, "Builder Undo");
    await builderUndo.click();
    await waitFor("Builder Undo removes the paint", () => !Object.values(dm().watch.state!.buildChunks).some((chunk) => chunk.cells["1,1"] === "stone"));
    await settle();
    await dm().page.keyboard.press("ControlOrMeta+Shift+z");
    await waitFor("board Redo", () => Object.values(dm().watch.state!.buildChunks).some((chunk) => chunk.cells["1,1"] === "stone"));
    assert.equal(corrections(owner().watch.state!.log).length, noticeCount);
    await dmWire.apply({ t: "scene.update", sceneId, patch: { name: "Prepared cavern" } });
    await settle();
    await clickPlay("undo");
    assert.equal(dm().watch.state!.scenes[sceneId]!.name, "Prepared cavern");
    const max = bree().actor.hp.max;
    await dmWire.apply({ t: "actor.hp", target: { characterId: ids.bree }, change: { kind: "set", max: max + 5 } });
    await settle();
    await clickPlay("undo");
    assert.equal(bree().actor.hp.max, max);
    const { sheet, opener } = await setupHistory(second().page);
    await sheet.getByRole("button", { name: "Undo setup", exact: true }).waitFor();
    await shots.take(second().page, "undo-scope-phone-setup-history");
    await second().page.keyboard.press("Escape");
    assert.ok(await opener.evaluate((button) => button === button.ownerDocument.activeElement), "Escape restores the opener's focus");
  });

  test("undo-scope-4-delayed: a captured Undo or Redo cannot consume a replacement from the other DM device", async () => {
    for (const direction of ["undo", "redo"] as const) {
      await dmWire.apply({ t: "token.move", tokenId: ids.goblin, x: 11, y: 3 });
      if (direction === "redo") await dmWire.restore("play");
      await settle();
      const captured = historyOf(dm().watch)!.play[direction].head!.id;
      const button = playControl(dm().page, direction);
      await untilReady(button, `delayed ${direction}`);
      gate.command = true;
      try {
        await button.click();
        await waitFor("captured outgoing history command", () => gate.commands.length === 1);
        assert.equal(stackCommands().at(-1)!.op!.head, captured);
        await dmWire.apply({ t: "token.move", tokenId: ids.goblin, x: 12, y: 3 });
        if (direction === "redo") await dmWire.restore("play");
        const replacement = await dmWire.history();
        await settle();
        const pose = { x: goblin().x, y: goblin().y };
        releaseCommands();
        await dm().page.getByText("Play history changed. Check the next change.", { exact: true }).first().waitFor();
        await settle();
        assert.deepEqual(historyOf(dm().watch)!.play, replacement.play);
        assert.deepEqual({ x: goblin().x, y: goblin().y }, pose);
      } finally { releaseCommands(); }
    }
  });

  test("undo-scope-4-activation: pointer double activation across an ack reuses its intent, held keys do not repeat, separate keys wait for history", async () => {
    await dmWire.apply({ t: "token.move", tokenId: ids.goblin, x: 14, y: 3 });
    await dmWire.apply({ t: "token.move", tokenId: ids.goblin, x: 15, y: 3 });
    await settle();
    const undo = playControl(dm().page, "undo");
    await untilReady(undo, "first pointer Undo");
    const before = stackCommands().length;
    await undo.click({ clickCount: 1 });
    await waitFor("first pointer Undo committed", () => goblin().x === 14);
    await settle();
    // The same double click's second tap, landing after the first one's ack. A click with clickCount 2 would be a new double click, whose first tap is deliberate.
    await undo.dispatchEvent("click", { detail: 2 });
    await dmWire.apply({ t: "log.chat", text: "Pointer sequence barrier" });
    await settle();
    assert.equal(stackCommands().length, before + 1, "the platform's second click sends no second Undo");
    assert.equal(goblin().x, 14);

    await dmWire.apply({ t: "token.move", tokenId: ids.goblin, x: 16, y: 3 });
    await dmWire.apply({ t: "token.move", tokenId: ids.goblin, x: 17, y: 3 });
    await settle();
    await undo.focus();
    gate.history = true;
    const start = stackCommands().length;
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    try {
      await dm().page.keyboard.down(modifier);
      await dm().page.keyboard.down("z");
      await dm().page.keyboard.down("z");
      await dm().page.keyboard.up("z");
      await dm().page.keyboard.up(modifier);
      await waitFor("ack delivered while history waits", () => goblin().x === 16 && gate.histories.length > 0);
      assert.equal(stackCommands().length, start + 1, "repeated keydown does not repeat Undo");
      await dm().page.keyboard.press("ControlOrMeta+z");
      assert.equal(stackCommands().length, start + 1, "a separate keydown waits for the preceding command's summary");
      await dm().page.getByText("Loading undo history…", { exact: true }).first().waitFor();
      await shots.take(dm().page, "undo-scope-waiting-for-history");
      releaseHistory();
      await waitFor("second deliberate Undo", () => stackCommands().length === start + 2 && goblin().x === 14);
      await settle();
      const last = stackCommands().slice(-2).map((frame) => frame.op!.head);
      assert.notEqual(last[0], last[1], "separate activations capture consecutive heads");
    } finally {
      releaseHistory();
      await dm().page.keyboard.up("z");
      await dm().page.keyboard.up(modifier);
    }
  });

  test("undo-scope-2-native: typing in a text field uses native Undo without changing either history", async () => {
    await openSideTab(dm().page, "Menu");
    await dm().page.getByRole("button", { name: /^Room settings/ }).click();
    const name = dm().page.getByRole("textbox", { name: "Room name", exact: true });
    await name.waitFor();
    const before = await dmWire.history();
    const commands = stackCommands().length;
    await name.focus();
    await name.press("End");
    const typed = " temporary";
    await name.pressSequentially(typed);
    // Chrome starts a new step where anything on the page goes between two keys, such as a toast, so one Undo may take back only the end.
    for (let i = 0; i < typed.length && (await name.inputValue()) !== roomName; i++) await name.press("ControlOrMeta+z");
    assert.equal(await name.inputValue(), roomName);
    assert.equal(stackCommands().length, commands);
    assert.deepEqual((await dmWire.history()).play, before.play);
    assert.deepEqual((await dmWire.history()).setup, before.setup);
    await name.press("Escape");
  });

  test("undo-scope-4-offline: another device changes history, reconnect takes its current head and never another member's", async () => {
    const retired = historyOf(dm().watch)!;
    const room = dm().page.url();
    dm().console.allow = [/WebSocket/, /ERR_INTERNET_DISCONNECTED/, /ERR_NETWORK_CHANGED/];
    try {
      // The page's socket is routed through the test (gate), which going offline would not drop, so the page leaves instead.
      await dm().page.goto("about:blank");
      const { sheet } = await setupHistory(second().page);
      const undo = sheet.getByRole("button", { name: "Undo setup", exact: true });
      await untilReady(undo, "second device Setup Undo");
      await undo.click();
      await waitFor("second device advances history", () => historyOf(second().watch)!.serial > retired.serial);
      const next = historyOf(second().watch)!;
      await closeSheet(second().page);
      await dm().page.goto(room);
      await waitFor("reconnected history", () => historyOf(dm().watch)?.serial === next.serial);
      assert.deepEqual(historyOf(dm().watch)?.setup, next.setup);
      assert.equal(historyOf(dm().watch)?.epoch, next.epoch);
      assert.equal(historyOf(owner().watch)?.setup, undefined);
    } finally {
      if (dm().page.url() !== room) await dm().page.goto(room);
      await dm().page.getByRole("status", { name: "Connected" }).first().waitFor();
      dm().console.allow = [];
    }
  });

  test("undo-scope-2-player: an owner's sheet save preserves movement Redo without adding Setup history", async () => {
    const wire = await UndoWire.open({ origin: server.origin, roomId, cookie: await cookie(owner().context) });
    try {
      await wire.apply({ t: "token.move", tokenId: ids.pc, x: 10, y: 5 });
      await wire.restore("play");
      const before = await wire.history();
      await wire.apply({ t: "character.update", characterId: ids.bree, patch: { actor: { ac: 23 } } });
      const after = await wire.history();
      assert.deepEqual(after.play.redo, before.play.redo);
      assert.equal(after.setup, undefined);
      await settle();
      // A player has no top-bar Redo. Their Redo is the shortcut, here from the phone's hardware keyboard.
      await owner().page.keyboard.press("ControlOrMeta+Shift+z");
      await waitFor("player Redo restores only the pose", () => owner().watch.state!.tokens[ids.pc]?.x === 10);
      assert.equal(owner().watch.state!.characters[ids.bree]!.actor.ac, 23);
    } finally { wire.close(); }
  });

  test("undo-scope-2-forget: Setup Undo and Redo ask against current map memory, cancel and stale yes preserve it", async () => {
    for (const direction of ["undo", "redo"] as const) {
      const cavern = uuidv7();
      const tokenId = uuidv7();
      const name = `Remembered cavern ${direction}`;
      await coWire.apply({ t: "scene.create", scene: { id: cavern, name, bounds: { w: 80, h: 64 }, fogEnabled: true, autoWalls: "all", blockMovement: true, vision: { on: true, light: "bright" } } });
      for (let y = 0; y < 64; y += 16) await coWire.apply({ t: "build.rect", sceneId: cavern, terrain: "stone", x: 0, y, w: 80, h: 16 });
      await coWire.apply({ t: "token.create", token: { id: tokenId, sceneId: cavern, kind: "pc", name: "Bree", size: "medium", x: 40, y: 32, disposition: "ally", actor: { ref: ids.bree } } });
      const visitAndLeave = async () => {
        await coWire.apply({ t: "room.setPlayerScene", sceneId: cavern });
        await waitFor("the whole cavern is explored", () => { const state = owner().watch.state; return state?.meta.playerSceneId === cavern && !isCellFullyFogged(state.fogTiles, cavern, { x: 79, y: 63 }); });
        await coWire.apply({ t: "room.setPlayerScene", sceneId });
        await waitFor("players leave the remembered cavern", () => owner().watch.state?.meta.playerSceneId === sceneId);
      };
      await visitAndLeave();
      await dmWire.apply({ t: "build.rect", sceneId: cavern, terrain: "wood", x: 0, y: 0, w: 80, h: 16 }, { g: uuidv7(), groupScope: "setup" });
      if (direction === "redo") await dmWire.restore("setup");
      // Refresh the remembered baseline without changing the target's guarded build chunk.
      await visitAndLeave();
      for (let y = 16; y < 64; y += 16) await coWire.apply({ t: "build.rect", sceneId: cavern, terrain: "grass", x: 0, y, w: 80, h: 16 });
      await openSideTab(dm().page, "Scenes");
      await dm().page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
      await waitFor("DM's cavern view", () => dm().watch.you?.sceneId === cavern);
      await settle();
      const head = historyOf(dm().watch)!.setup![direction].head!.id;
      const before = structuredClone({ chunks: dm().watch.state!.buildChunks, memory: dm().watch.state!.memory, explored: dm().watch.state!.exploredTiles });
      let sheet = await clickSetup(direction);
      await sheet.getByText("Players' remembered map here will be forgotten. Go ahead?", { exact: true }).waitFor();
      assert.equal(historyOf(dm().watch)!.setup![direction].head!.id, head);
      await shots.take(dm().page, `undo-scope-setup-${direction}-forget`);
      await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.deepEqual({ chunks: dm().watch.state!.buildChunks, memory: dm().watch.state!.memory, explored: dm().watch.state!.exploredTiles }, before);
      await closeSheet();
      sheet = await clickSetup(direction);
      const question = stackCommands().at(-1)!.n!;
      const wrongClient = await dmWire.send({ t: direction, scope: "setup", head, forget: question });
      assert.equal(wrongClient.rejects?.[0]?.code, "invalid", "a different device cannot answer this question's command number");
      if (direction === "undo") {
        await dmWire.apply({ t: "room.update", settings: { playersApplyDamage: !dm().watch.state!.meta.settings.playersApplyDamage } });
        const replacement = await settle();
        await sheet.getByRole("button", { name: "Forget and undo", exact: true }).click();
        await pastVoice(sheet.getByText("Setup history changed. Check the next change.", { exact: true })).waitFor();
        assert.equal(historyOf(dm().watch)!.setup!.undo.head!.id, replacement.setup!.undo.head!.id);
        assert.deepEqual({ chunks: dm().watch.state!.buildChunks, memory: dm().watch.state!.memory, explored: dm().watch.state!.exploredTiles }, before);
        await closeSheet();
        await dmWire.restore("setup");
        await settle();
        sheet = await clickSetup(direction);
      }
      await sheet.getByRole("button", { name: direction === "undo" ? "Forget and undo" : "Forget and redo", exact: true }).click();
      await waitFor("confirmed Setup restore", () => historyOf(dm().watch)!.setup![direction].head?.id !== head);
      await settle();
      assert.equal(dm().watch.state!.buildChunks[`${cavern}:0,0`]?.cells["0,0"], direction === "undo" ? "stone" : "wood");
      assert.notDeepEqual(dm().watch.state!.exploredTiles, before.explored, "confirmed restore forgets part of the remembered map");
      await closeSheet();
    }
  });

  test("undo-scope-7-legacy: queued raw commands refuse and later chat proceeds without consuming any head", async () => {
    const old = await UndoWire.open({ origin: server.origin, roomId, cookie: await cookie(dm().context) });
    try {
      const before = await old.history();
      for (const op of [{ t: "undo" }, { t: "redo" }, { t: "undo", of: 1 }]) {
        const refused = await old.send(op);
        assert.equal(refused.rejects?.[0]?.message, "Reload to use Undo");
      }
      await old.apply({ t: "log.chat", text: "The old queue continued." });
      const after = await old.history();
      assert.deepEqual(after.play, before.play);
      assert.deepEqual(after.setup, before.setup);
      await settle();
      assert.ok(dm().watch.state!.log.some((line) => line.text === "The old queue continued."));
    } finally { old.close(); }
  });

  test("undo-scope-8-concentration: Undo takes back the Concentration save of the hit it undoes, on the player's page and through a reload, and Redo asks again", async () => {
    const target = { characterId: ids.bree };
    await dmWire.apply({ t: "character.update", characterId: ids.bree, patch: { actor: { hp: { cur: 30, max: 30, temp: 0 } } } });
    await dmWire.apply({ t: "actor.effect.add", target, effect: { id: uuidv7(), key: "concentrating", spell: "Bless" } });
    await dmWire.apply({ t: "actor.hp", target, change: { kind: "damage", amount: 22 } });
    await dmWire.apply({ t: "actor.hp", target, change: { kind: "damage", amount: 4 } });
    await settle();
    const saves = owner().page.locator('[data-alert="concentration"]');
    const asks = async (why: string, dcs: readonly number[]) => {
      await waitFor(why, async () => (await saves.count()) === dcs.length);
      const texts = await saves.allInnerTexts();
      for (const dc of dcs) assert.ok(texts.some((text) => text.includes(`DC ${dc}`)), `${why}: DC ${dc} in ${texts.join(" | ")}`);
    };
    await asks("one save for each hit", [11, 10]);
    await clickPlay("undo");
    assert.equal(bree().actor.hp.cur, 8);
    await asks("the first hit still stands, so its save does", [11]);
    await clickPlay("redo");
    await asks("the redone hit asks again", [11, 10]);
    await clickPlay("undo");
    await clickPlay("undo");
    assert.equal(bree().actor.hp.cur, 30);
    await asks("no damage, no save", []);
    await shots.take(owner().page, "undo-scope-concentration-taken-back");
    await owner().page.reload();
    await owner().page.getByRole("navigation", { name: "Tools" }).first().waitFor();
    await asks("a reload brings neither save back", []);
    await clickPlay("redo");
    await asks("a redo after the reload asks for the first hit's save", [11]);
    assert.ok(bree().actor.effects.some((effect) => effect.key === "concentrating"), "Undo and Redo of damage leave the concentration");
    await clickPlay("undo");
    await asks("and Undo takes it back again", []);

    // Failed pressed while the page is offline waits, and the DM takes the damage back meanwhile.
    await clickPlay("redo");
    await asks("the hit stands again", [11]);
    const connected = owner().page.getByRole("status", { name: "Connected" });
    // The page's socket logs each reconnect that fails.
    owner().console.allow = [/ERR_INTERNET_DISCONNECTED/];
    await owner().context.setOffline(true);
    try {
      await waitFor("the player's page is offline", async () => (await connected.count()) === 0);
      await clickPlay("undo");
      await asks("the page offline has not heard of the Undo", [11]);
      await saves.first().getByRole("button", { name: "Failed" }).click();
      await asks("Failed is answered on the page at once", []);
    } finally {
      await owner().context.setOffline(false);
    }
    await owner().page.getByText("Not saved. The damage was undone.", { exact: true }).first().waitFor({ timeout: 30_000 });
    owner().console.allow = [];
    await shots.take(owner().page, "undo-scope-concentration-late-answer");
    assert.ok(bree().actor.effects.some((effect) => effect.key === "concentrating"), "an answer to damage taken back ends nothing");
    await clickPlay("redo");
    await asks("and a Redo asks again, since the answer was refused", [11]);
    await clickPlay("undo");
    await asks("nothing is left to ask", []);

    // A concentration begun after the damage is none the save asked about, so Failed keeps it.
    await clickPlay("redo");
    await asks("the hit stands once more", [11]);
    const later = uuidv7();
    await dmWire.apply({ t: "actor.effect.add", target, effect: { id: later, key: "concentrating", spell: "Bane" } });
    await settle();
    await saves.first().getByRole("button", { name: "Failed" }).click();
    await waitFor("Failed ends the first concentration alone", () => {
      const held = [bree(), owner().watch.state!.characters[ids.bree]!].map((c) => c.actor.effects.filter((effect) => effect.key === "concentrating").map((effect) => effect.id));
      return held.every((list) => list.length === 1 && list[0] === later);
    });
    await asks("the answered save is gone", []);
    assert.equal(await owner().page.getByText(/another concentration/).count(), 0, "and the page says nothing of the one it kept");
  });

  test("undo-scope-9-settled: a Concentration save passed on one DM device goes from the others, a later answer is refused, and the save follows whoever has the creature", async () => {
    const target = { tokenId: ids.goblin };
    const hex = uuidv7();
    await coWire.apply({ t: "actor.effect.add", target, effect: { id: hex, key: "concentrating", spell: "Hex" } });
    await dmWire.apply({ t: "actor.hp", target, change: { kind: "damage", amount: 1 } });
    await settle();
    const saves = (client: (typeof clients)[number]) => client.page.locator('[data-alert="concentration"]');
    const asked = async (why: string, ...by: typeof clients) => {
      for (const client of [dm(), second(), co(), owner(), other()]) await waitFor(`${why}: ${client.watch.label}`, async () => (await saves(client).count()) === (by.includes(client) ? 1 : 0));
    };
    await asked("every DM device asks", dm(), second(), co());

    // The co-DM's page is offline as the save passes elsewhere, and answers it too.
    const connected = co().page.getByRole("status", { name: "Connected" });
    co().console.allow = [/ERR_INTERNET_DISCONNECTED/];
    await co().context.setOffline(true);
    try {
      await waitFor("the co-DM's page is offline", async () => (await connected.count()) === 0);
      await saves(dm()).getByRole("button", { name: "Passed" }).click();
      await asked("the DM's other device is done with it", co());
      await saves(co()).getByRole("button", { name: "Failed" }).click();
    } finally {
      await co().context.setOffline(false);
    }
    await co().page.getByText("Not saved. That save already passed.", { exact: true }).first().waitFor({ timeout: 30_000 });
    co().console.allow = [];
    await asked("no device asks");
    await shots.take(co().page, "undo-scope-concentration-already-passed");
    // The DM's page may be on another scene by now, where its copy lacks the goblin.
    const holds = () => (co().watch.state!.tokens[ids.goblin]!.actor as { inline: { effects: { id: string }[] } }).inline.effects.some((effect) => effect.id === hex);
    assert.ok(holds(), "the late Failed ends nothing");
    await settle();
    await clickPlay("undo");
    await asked("Undo of Passed asks again", dm(), second(), co());
    await clickPlay("redo");
    await asked("Redo settles it again");
    await clickPlay("undo");
    await asked("and Undo opens it once more", dm(), second(), co());

    await rollBy(saves(co()), "20");
    await asked("the card's own roll passes it for all");
    assert.ok(holds(), "a pass ends nothing");
    await settle();
    await undoOnCo();
    await asked("Undo of a rolled pass asks again", dm(), second(), co());
    await offersAll(saves(co()));
    await settle();

    const give = (ownerIds: string[]) => coWire.apply({ t: "token.update", tokenId: ids.goblin, patch: { ownerIds } });
    await give([ownId]);
    await asked("the player who has it now is asked", owner());
    await give([]);
    await asked("taken back, the DMs are", dm(), second(), co());
    await saves(co()).getByRole("button", { name: "Failed" }).click();
    await asked("Failed settles it for all");
    await waitFor("and ends the concentration", () => !holds());
  });

  test("undo-scope-10-save-ends: Undo of a condition that the card's own roll ended brings the card back with every button", async () => {
    const target = { tokenId: ids.goblin };
    const fear = uuidv7();
    await coWire.apply({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: ids.goblin, value: 20 }, { id: uuidv7(), tokenId: ids.pc, value: 10 }] });
    await coWire.apply({ t: "encounter.next" });
    await coWire.apply({ t: "actor.effect.add", target, effect: { id: fear, key: "frightened", save: { ability: "wis", dc: 10 } } });
    await coWire.apply({ t: "encounter.next" });
    await settle();
    const card = co().page.locator('[data-alert-id^="saveEnds:"]');
    const afraid = () => (co().watch.state!.tokens[ids.goblin]!.actor as { inline: { effects: { id: string }[] } }).inline.effects.some((effect) => effect.id === fear);
    await rollBy(card, "20");
    await waitFor("the pass ends the condition", async () => !afraid() && (await card.count()) === 0);
    await settle();
    await undoOnCo();
    await waitFor("Undo brings it back", afraid);
    await offersAll(card);
    await shots.take(co().page, "undo-scope-save-ends-asked-again");

    // A fail waits here for Legendary Resistance as another device answers, and that device's Undo asks anew.
    await coWire.apply({ t: "token.update", tokenId: ids.goblin, patch: { actor: { legendary: { resistMax: 2, resistUsed: 0, actionsMax: 0, actionsUsed: 0 } } } });
    await rollBy(card, "-20");
    await card.getByText(/^Rolled .*: a fail\.$/).waitFor();
    await dmWire.apply({ t: "actor.effect.remove", target, effectId: fear });
    await waitFor("answered on the other device", async () => !afraid() && (await card.count()) === 0);
    await settle();
    await clickPlay("undo");
    await waitFor("its Undo brings the condition back", afraid);
    await offersAll(card);
    await coWire.apply({ t: "encounter.end" });
  });

  test("undo-scope-11-away: a page offline through an answer and its Undo asks anew, and its late Failed after another Failed says so", async () => {
    const target = { tokenId: ids.goblin };
    const [fear, hex] = [uuidv7(), uuidv7()];
    for (const { id } of (co().watch.state!.tokens[ids.goblin]!.actor as { inline: Actor }).inline.effects) await coWire.apply({ t: "actor.effect.remove", target, effectId: id });
    await coWire.apply({ t: "token.update", tokenId: ids.goblin, patch: { actor: { legendary: { resistMax: 2, resistUsed: 0, actionsMax: 0, actionsUsed: 0 } } } });
    await coWire.apply({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: ids.goblin, value: 20 }, { id: uuidv7(), tokenId: ids.pc, value: 10 }] });
    await coWire.apply({ t: "encounter.next" });
    await coWire.apply({ t: "actor.effect.add", target, effect: { id: fear, key: "frightened", save: { ability: "wis", dc: 10 } } });
    await coWire.apply({ t: "encounter.next" });
    await coWire.apply({ t: "actor.effect.add", target, effect: { id: hex, key: "concentrating", spell: "Hex" } });
    await coWire.apply({ t: "actor.hp", target, change: { kind: "damage", amount: 1 } });
    await settle();
    const saveEnds = co().page.locator('[data-alert-id^="saveEnds:"]');
    const check = co().page.locator('[data-alert="concentration"]');
    const due = () => (co().watch.state!.tokens[ids.goblin]!.actor as { inline: Actor }).inline.effects.find((effect) => effect.id === fear)?.due;
    // Both fails wait on this page for Legendary Resistance.
    for (const card of [saveEnds, check]) {
      await rollBy(card, "-20");
      await card.getByText(/^Rolled .*: a fail\.$/).waitFor();
    }
    const online = clients.filter((client) => client !== co());
    const connected = co().page.getByRole("status", { name: "Connected" });
    const away = async (meanwhile: () => Promise<void>) => {
      co().console.allow = [/ERR_INTERNET_DISCONNECTED/];
      await co().context.setOffline(true);
      try {
        await waitFor("the co-DM's page is offline", async () => (await connected.count()) === 0);
        await meanwhile();
      } finally {
        await co().context.setOffline(false);
      }
      await connected.first().waitFor();
      await settle();
      co().console.allow = [];
    };
    await away(async () => {});
    for (const card of [saveEnds, check]) await card.getByText(/^Rolled .*: a fail\.$/).waitFor();
    await away(async () => {
      await dmWire.apply({ t: "actor.saveDue", target, effectId: fear, due: due()!.id, state: "resolved" });
      await settle(online);
      await clickPlay("undo", online);
      await dmWire.apply({ t: "actor.checkPass", check: (await check.getAttribute("data-alert-id"))! });
      await settle(online);
      await clickPlay("undo", online);
    });
    // The cards never went, so each still has the bonus typed on it, and nothing of the roll.
    for (const card of [saveEnds, check]) {
      for (const name of [/^Roll d20.20$/, "Passed", "Failed"]) await card.getByRole("button", { name, exact: true }).waitFor();
      assert.equal(await card.getByText(/^Rolled/).count(), 0, "the old roll is let go");
    }
    await shots.take(co().page, "undo-scope-away-asked-again");

    await away(async () => {
      await dmWire.apply({ t: "actor.effect.remove", target, effectId: hex, check: (await check.getAttribute("data-alert-id"))! });
      await check.getByRole("button", { name: "Failed" }).click();
      await pressSettled();
      await check.getByRole("button", { name: "Accept failure" }).click();
      await waitFor("the page took its own answer", async () => (await check.count()) === 0);
    });
    await co().page.getByText("Not saved. That concentration already ended.", { exact: true }).first().waitFor({ timeout: 30_000 });
    await shots.take(co().page, "undo-scope-concentration-already-ended");
    await waitFor("no device asks", async () => (await check.count()) === 0);
    await coWire.apply({ t: "encounter.end" });
  });

  test("undo-scope-console: no unexpected browser errors", () => {
    for (const client of clients) assert.deepEqual(client.console.errors, [], client.watch.label);
  });
});
