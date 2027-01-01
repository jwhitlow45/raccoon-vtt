import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import yauzl from "yauzl";
import { CRITICAL_SPENT, criticalAttack, criticalSpent } from "#shared/criticals.ts";
import { uuidv7 } from "#shared/ids.ts";
import { ALREADY_APPLIED } from "#shared/landings.ts";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { PRESS_CHANGED, pressValue } from "#shared/presses.ts";
import { applyChanges, stableStringify, type ProjectedState } from "#shared/project.ts";
import type { Change, ServerMessage } from "#shared/protocol.ts";
import { actor } from "#shared/testutil.ts";
import { formatDisplayCode } from "../auth/displaySessions.ts";
import type { RoomExport } from "./exportRoom.ts";
import { Socket, startEngine, type Engine, type TestClient } from "./testing.ts";

/**
 * One roll lands once, through the real server
 * (docs/design/design-v1-one-roll-once.md): who is told which roll a hit
 * came from, on an open page, a reloaded one, an older page of the Log, a
 * DM's view as a player, a table display and an export, across a restart.
 */

/** What an open page holds: its snapshot with every event since folded in, and the raw frames. */
class Page {
  view: ProjectedState | null = null;
  frames: string[] = [];
  readonly socket: Socket;
  constructor(socket: Socket) {
    this.socket = socket;
    socket.ws.on("message", (data) => {
      const text = data.toString();
      const msg = JSON.parse(text) as ServerMessage;
      this.frames.push(text);
      if (msg.t === "snapshot") this.view = msg.state as ProjectedState;
      else if (msg.t === "ev" && this.view) this.view = applyChanges(this.view, msg.changes as Change[]);
    });
  }
  hp(): LogEntry[] {
    return this.view!.log.filter((l) => l.data?.type === "hp");
  }
}

const batchOf = (line: LogEntry | undefined) => (line?.data?.type === "hp" ? line.data.batch : undefined);

async function roomJson(zipBytes: Buffer): Promise<RoomExport> {
  const zip = await yauzl.fromBufferPromise(zipBytes);
  for await (const entry of zip.eachEntry()) {
    if (entry.fileName !== "room.json") continue;
    const chunks: Buffer[] = [];
    for await (const chunk of (await zip.openReadStreamPromise(entry)) as AsyncIterable<Buffer>) chunks.push(chunk);
    zip.close();
    return JSON.parse(Buffer.concat(chunks).toString()) as RoomExport;
  }
  assert.fail("export has room.json");
}

describe("which roll a hit came from, over the wire", () => {
  let t: Engine;
  before(async () => {
    // Every die at its highest, so an attack is a natural 20.
    t = await startEngine({ rooms: { actor: { draw: (sides) => sides } } });
  });
  after(() => t.close());

  /** A page of the client's, or a DM's view: `as` is `as=` and a player's id, or `preview=party` or `preview=tv`. */
  async function open(roomId: string, client: TestClient, as?: string): Promise<Page> {
    const socket = as === undefined
      ? await t.connect(roomId, client)
      : await Socket.open(`${t.url}/ws?room=${roomId}&${as}`, { origin: t.config.publicOrigin, cookie: `rvtt=${client.token}`, "cf-connecting-ip": client.ip, "user-agent": "one-roll-itest" });
    const page = new Page(socket);
    await socket.snapshot(uuidv7());
    return page;
  }

  async function table(name: string) {
    const dm = t.client();
    const { roomId } = await dm.createRoom(name);
    const pip = t.client();
    const pipId = await pip.join(roomId, "Pip");
    const quin = t.client();
    await quin.join(roomId, "Quin");
    const tv = t.client();
    const { code } = (await dm.post(`/api/rooms/${roomId}/display/code`)).json<{ code: string }>();
    assert.equal((await tv.post("/api/display/redeem", { code: formatDisplayCode(code) })).statusCode, 200);
    const page = { dm: await open(roomId, dm), pip: await open(roomId, pip), quin: await open(roomId, quin), asPip: await open(roomId, dm, `as=${pipId}`), asParty: await open(roomId, dm, "preview=party"), asTv: await open(roomId, dm, "preview=tv"), tv: new Page(await t.connectDisplay(roomId, tv)) };
    await page.tv.socket.snapshot(uuidv7());
    const sceneId = page.dm.view!.meta.playerSceneId!;
    const ok = async (op: object) => {
      const ev = await page.dm.socket.apply(op as Record<string, unknown>);
      assert.equal(ev.rejects, undefined, JSON.stringify(ev.rejects));
      return ev;
    };
    const create = async (over: object): Promise<string> => {
      const id = uuidv7();
      await ok({ t: "token.create", token: { id, sceneId, kind: "monster", size: "medium", x: 2, y: 2, actor: { inline: actor() }, ...over } });
      return id;
    };
    const skeleton = await create({ name: "Skeleton" });
    const hero = await create({ name: "Hero", kind: "npc", x: 4, ownerIds: [pipId] });
    const lines = (type: string) => page.dm.view!.log.filter((l) => l.data?.type === type);
    const roll = async () => {
      await ok({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d8", creature: { tokenId: skeleton } }] });
      return lines("dice").at(-1)!;
    };
    const press = (rollId: string, landed: string[] | null = [], target = hero) => ({ t: "actor.hp", target: { tokenId: target }, change: { kind: "damage", amount: 1 }, roll: rollId, ...(landed ? { landed } : {}) });
    const show = (visibility: "all" | "dm") => ({ t: "token.update", tokenId: skeleton, patch: { visibility } });
    /** Every page has what the room's last op left, as an op of Quin's that changes nothing else reaches them all. */
    const settled = async () => {
      const text = uuidv7();
      await page.dm.socket.apply({ t: "log.chat", text });
      for (const p of [page.pip, page.quin, page.asPip]) await until(() => p.view!.log.some((l) => l.text === text));
    };
    const logPage = async (client: TestClient, as = "") => {
      const res = await client.get(`/api/rooms/${roomId}/log?limit=100${as}`);
      assert.equal(res.statusCode, 200);
      return res.json<{ entries: LogEntry[] }>().entries;
    };
    return { roomId, dm, pip, pipId, quin, page, ok, hero, skeleton, roll, press, show, settled, logPage, lines };
  }

  async function until(done: () => boolean): Promise<void> {
    for (let i = 0; i < 400; i++) {
      if (done()) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.fail("timed out");
  }

  test("an open page, a reloaded one, an older page of the Log and a DM's view as the player say it alike, and a display and a DM's views as the party and the TV nothing", async () => {
    const x = await table("One roll, every page");
    const roll = await x.roll();
    const batch = roll.data?.type === "dice" ? roll.data.batch! : "";
    await x.ok(x.press(roll.id));
    await x.settled();
    const hit = x.lines("hp").at(-1)!.id;
    /** Whether each way to read the hit names its roll, after the live page is compared with a reload. */
    const told = async () => {
      const again = await open(x.roomId, x.pip);
      assert.equal(stableStringify(x.page.pip.view!.log), stableStringify(again.view!.log), "the open page's log is a reloaded one's");
      again.socket.close();
      const in_ = (lines: readonly LogEntry[]) => batchOf(lines.find((l) => l.id === hit)) === batch;
      return { dm: in_(x.page.dm.hp()), pip: in_(x.page.pip.hp()), quin: in_(x.page.quin.hp()), asPip: in_(x.page.asPip.hp()), older: in_(await x.logPage(x.pip)), olderAs: in_(await x.logPage(x.dm, `&as=${x.pipId}`)), olderDm: in_(await x.logPage(x.dm)) };
    };
    const all = { dm: true, pip: true, quin: true, asPip: true, older: true, olderAs: true, olderDm: true };
    assert.deepEqual(await told(), all);
    await x.ok(x.show("dm"));
    await x.settled();
    const hidden = { dm: true, pip: false, quin: false, asPip: false, older: false, olderAs: false, olderDm: true };
    assert.deepEqual(await told(), hidden);
    await x.ok(x.show("all"));
    await x.settled();
    assert.deepEqual(await told(), all);
    for (const [who, page] of [["the display", x.page.tv], ["a DM's view as the party", x.page.asParty], ["and as the TV", x.page.asTv]] as const) {
      assert.ok(page.frames.length > 0 && !page.frames.some((f) => f.includes(batch)), `${who} is sent nothing of it`);
      assert.deepEqual(page.view!.log, [], who);
    }
  });

  test("an attacker shown, hitting and hidden again inside one batch leaves the roll on no frame a player gets, and none of its pages", async () => {
    const x = await table("Shown inside one batch");
    await x.ok(x.show("dm"));
    await x.settled();
    let batch = "";
    let from: number[] = [];
    let hits = 0;
    // Sent at once, they land in one batch, which the DM's own answers show, unless a tick of the server's clock falls between them. Then players rightly see the attacker for that while, so another roll tries again.
    for (let tries = 1, one = false; !one; tries++) {
      assert.ok(tries <= 20, "20 tries and never one batch");
      const roll = await x.roll();
      batch = roll.data?.type === "dice" ? roll.data.batch! : "";
      await x.settled();
      from = [x.page.pip.frames.length, x.page.asPip.frames.length];
      hits = x.page.pip.hp().length;
      const ns = [x.show("all"), x.press(roll.id), x.show("dm")].map((op) => x.page.dm.socket.op(op));
      const answer = await x.page.dm.socket.next("ev", (m) => m.acks?.includes(ns[2]!) ?? false);
      one = answer.acks?.length === ns.length;
      await x.settled();
    }
    assert.equal(x.page.pip.hp().length, hits + 1);
    for (const [i, page] of [x.page.pip, x.page.asPip].entries()) assert.ok(!page.frames.slice(from[i]).some((f) => f.includes(batch)));
    assert.ok(!JSON.stringify(await x.logPage(x.pip)).includes(batch));
    const fresh = await open(x.roomId, x.pip);
    assert.ok(!JSON.stringify(fresh.view).includes(batch));
    fresh.socket.close();
  });

  test("a second landing is refused to a player and a DM alike, an older page's lands, and a restart replays it all to the same room", async () => {
    const x = await table("Twice by one roll");
    const roll = await x.roll();
    await x.settled();
    const answers = async (page: Page, op: object) => (await page.socket.apply(op as Record<string, unknown>)).rejects?.map((r) => r.message) ?? "taken";
    assert.equal(await answers(x.page.pip, x.press(roll.id)), "taken");
    assert.deepEqual(await answers(x.page.dm, x.press(roll.id)), [ALREADY_APPLIED]);
    assert.deepEqual(await answers(x.page.pip, x.press(roll.id)), [ALREADY_APPLIED]);
    assert.equal(await answers(x.page.pip, x.press(roll.id, null)), "taken", "an older page says nothing of its landings");
    await x.settled();
    const landed = x.page.dm.hp().map((l) => l.id);
    assert.equal(await answers(x.page.dm, x.press(roll.id, landed)), "taken");
    const save = { t: "actor.outcome", plan: uuidv7(), roll: roll.id, landed, targets: [{ target: { tokenId: x.hero }, amount: 1 }] };
    assert.deepEqual(await answers(x.page.dm, save), [ALREADY_APPLIED]);
    await x.settled();
    const held = { pip: stableStringify(x.page.pip.view!.log), dm: stableStringify(x.page.dm.view!.log) };
    await t.restart();
    const [pip, dm] = [await open(x.roomId, x.pip), await open(x.roomId, x.dm)];
    assert.deepEqual({ pip: stableStringify(pip.view!.log), dm: stableStringify(dm.view!.log) }, held);
    assert.equal(dm.hp().length, 3);
    assert.ok(dm.hp().every((l) => batchOf(l) !== undefined));
    pip.socket.close();
    dm.socket.close();
  });

  test("an export keeps the roll on its hits and an import takes them, and a player's own export and log file say nothing of it", async () => {
    const x = await table("Exported");
    const roll = await x.roll();
    const batch = roll.data?.type === "dice" ? roll.data.batch! : "";
    await x.ok(x.press(roll.id));
    await x.ok(x.show("dm"));
    await x.settled();
    const file = await x.dm.request("GET", `/api/rooms/${x.roomId}/export`);
    assert.equal(file.statusCode, 200, file.body);
    const kept = (await roomJson(file.rawPayload)).state.log.filter((l) => l.data?.type === "hp");
    assert.deepEqual(kept.map(batchOf), [batch]);
    const importer = t.client();
    const imported = await importer.request("POST", "/api/rooms/import", undefined, { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify({ playerPassword: "owlbear-druid-wand", dmName: "Importer" })).toString("base64url") }, file.rawPayload);
    assert.equal(imported.statusCode, 201, imported.body);
    const copyId = imported.json<{ roomId: string }>().roomId;
    t.track(copyId);
    const copy = await open(copyId, importer);
    assert.deepEqual(copy.hp().map(batchOf), [batch]);
    copy.socket.close();
    const text = await x.pip.get(`/api/rooms/${x.roomId}/log/export?tz=UTC`);
    assert.equal(text.statusCode, 200);
    assert.ok(!text.body.includes(batch));
  });

  test("a damage roll keeps the attack it spent for the DM and its roller alone, from two pages once, through a restart, an export and an import", async () => {
    const x = await table("One critical hit");
    const second = await open(x.roomId, x.pip);
    const send = async (page: Page, op: object) => (await page.socket.apply({ t: "dice.roll", tag: uuidv7(), to: "all", ...op })).rejects?.map((r) => r.message) ?? "taken";
    assert.equal(await send(x.page.pip, { rolls: [{ formula: "1d20+5", label: "Longsword" }] }), "taken");
    await x.settled();
    const attack = x.page.pip.view!.log.find((l) => criticalAttack(l) !== null)!;
    const batch = criticalAttack(attack)!;
    const damage = { spends: attack.id, rolls: [{ formula: "1d8", label: "Longsword critical damage", critical: true }] };
    const from = [x.page.quin.frames.length, x.page.tv.frames.length];
    assert.equal(await send(x.page.pip, damage), "taken");
    assert.deepEqual(await send(second, damage), [CRITICAL_SPENT]);
    assert.deepEqual(await send(x.page.dm, damage), [CRITICAL_SPENT]);
    await x.settled();
    second.socket.close();
    for (const [i, page] of [x.page.quin, x.page.tv].entries()) assert.ok(!page.frames.slice(from[i]).some((f) => f.includes(batch) || f.includes("spent")), "no frame of anybody else's says it");
    const told = async () => {
      const pages = [await open(x.roomId, x.dm), await open(x.roomId, x.pip), await open(x.roomId, x.dm, `as=${x.pipId}`), await open(x.roomId, x.quin)];
      const live = pages.map((p) => criticalSpent(p.view!.log, batch));
      for (const p of pages) p.socket.close();
      const older = [await x.logPage(x.dm), await x.logPage(x.pip), await x.logPage(x.dm, `&as=${x.pipId}`), await x.logPage(x.quin)].map((lines) => criticalSpent(lines, batch));
      return { live, older };
    };
    const right = { live: [true, true, true, false], older: [true, true, true, false] };
    assert.deepEqual(await told(), right);
    const file = await x.dm.request("GET", `/api/rooms/${x.roomId}/export`);
    assert.equal(file.statusCode, 200, file.body);
    assert.equal(criticalSpent((await roomJson(file.rawPayload)).state.log, batch), true);
    const importer = t.client();
    const imported = await importer.request("POST", "/api/rooms/import", undefined, { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify({ playerPassword: "owlbear-druid-wand", dmName: "Importer" })).toString("base64url") }, file.rawPayload);
    assert.equal(imported.statusCode, 201, imported.body);
    const copyId = imported.json<{ roomId: string }>().roomId;
    t.track(copyId);
    const copy = await open(copyId, importer);
    const again = copy.view!.log.find((l) => criticalAttack(l) !== null)!;
    assert.deepEqual(await send(copy, { ...damage, spends: again.id }), [CRITICAL_SPENT], "a copy of the room knows it too");
    copy.socket.close();
    await t.restart();
    assert.deepEqual(await told(), right);
  });
});

describe("a press that names what it was pressed on, over the wire", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine();
  });
  after(() => t.close());

  test("Show players that another device's move and fog overtook is refused, and the next one moves and lifts in one step that Undo takes back", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom("Show players");
    const [one, two] = [await t.connect(roomId, dm), await t.connect(roomId, dm)];
    const first = new Page(one);
    const second = new Page(two);
    await one.snapshot(uuidv7());
    await two.snapshot(uuidv7());
    const ok = async (socket: Socket, op: object) => assert.equal((await socket.apply(op as Record<string, unknown>)).rejects, undefined);
    const sceneId = uuidv7();
    await ok(one, { t: "scene.create", scene: { id: sceneId, name: "Crypt", bounds: { w: 20, h: 20 } } });
    await ok(one, { t: "scene.update", sceneId, patch: { fogEnabled: true } });
    await ok(one, { t: "view.blackout", blackout: true });
    const press = (page: Page) => ({ t: "room.setPlayerScene", sceneId, lift: true, expect: pressValue(page.view as unknown as RoomState, { t: "room.setPlayerScene", sceneId })! });
    const stale = press(first);
    await ok(two, { t: "room.setPlayerScene", sceneId });
    await ok(two, { t: "scene.update", sceneId, patch: { fogEnabled: false } });
    assert.deepEqual((await one.apply(stale)).rejects?.map((r) => r.message), [PRESS_CHANGED["room.setPlayerScene"]]);
    assert.equal(first.view!.meta.view.blackout, true);
    await ok(one, press(first));
    assert.equal(first.view!.meta.view.blackout, false);
    assert.equal((await one.step("undo")).rejects, undefined);
    assert.equal(first.view!.meta.view.blackout, true);
    assert.ok(second.view);
    one.close();
    two.close();
  });
});
