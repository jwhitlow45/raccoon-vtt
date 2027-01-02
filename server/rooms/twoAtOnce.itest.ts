import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { OP_VERSION } from "#shared/migrate.ts";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { applyChanges, stableStringify, type ProjectedState } from "#shared/project.ts";
import type { Change, ServerMessage } from "#shared/protocol.ts";
import type { Sound } from "#shared/sound.ts";
import { actor, effect } from "#shared/testutil.ts";
import { solid } from "../assets/images.testutil.ts";
import { formatDisplayCode } from "../auth/displaySessions.ts";
import { loadRoom } from "./persistence.ts";
import { Socket, startEngine, type Engine, type TestClient } from "./testing.ts";

/**
 * Two people at once, through the real server and its database: what two DMs leave, which pages
 * ask a Concentration save, and that stored changes replay to the same room
 * after a restart and come through an export.
 */

/** What an open page holds: its snapshot with every event since folded in. */
class Page {
  view!: ProjectedState;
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
  /** An op the room takes. */
  async ok(op: object): Promise<void> {
    assert.equal((await this.socket.apply(op as Record<string, unknown>)).rejects, undefined, JSON.stringify(op));
  }
  /** What the room says to an op. */
  async told(op: object): Promise<string> {
    return (await this.socket.apply(op as Record<string, unknown>)).rejects?.map((r) => `${r.code}: ${r.message}`).join() ?? "taken";
  }
}

let t: Engine;
before(async () => {
  t = await startEngine({ rooms: { actor: { roomSound: true } } });
});
after(() => t.close());

/** `as` opens a DM's view as a player. */
async function open(roomId: string, client: TestClient, as?: string): Promise<Page> {
  const page = new Page(as === undefined ? await t.connect(roomId, client) : await Socket.open(`${t.url}/ws?room=${roomId}&as=${as}`, { origin: t.config.publicOrigin, cookie: `rvtt=${client.token}`, "cf-connecting-ip": client.ip, "user-agent": "two-at-once-itest" }));
  await page.socket.snapshot(uuidv7());
  return page;
}

async function exported(dm: TestClient, roomId: string): Promise<{ id: string; dm: TestClient }> {
  const file = await dm.request("GET", `/api/rooms/${roomId}/export`);
  assert.equal(file.statusCode, 200, file.body);
  const importer = t.client();
  const imported = await importer.request("POST", "/api/rooms/import", undefined, { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify({ playerPassword: "owlbear-druid-wand", dmName: "Importer" })).toString("base64url") }, file.rawPayload);
  assert.equal(imported.statusCode, 201, imported.body);
  const id = imported.json<{ roomId: string }>().roomId;
  t.track(id);
  return { id, dm: importer };
}

type Snapshot = { seq: string; state: RoomState };

/** The room's snapshot, written by its unload, with `edit` made on it where one is given. */
async function snapshot(roomId: string, edit?: (state: RoomState) => void): Promise<Snapshot> {
  await t.manager.unload(roomId);
  const { rows } = await t.pool.query<Snapshot>("select seq::text, state from room_snapshots where room_id = $1", [roomId]);
  const row = rows[0]!;
  edit?.(row.state);
  await t.pool.query("update room_snapshots set state = $2 where room_id = $1", [roomId, JSON.stringify(row.state)]);
  return row;
}

/** The ops stored since a snapshot make the live room again, as after a crash, each stored at today's version. */
async function replays(roomId: string, from: Snapshot): Promise<void> {
  const live = t.manager.get(roomId)!.committed.state;
  await t.manager.unload(roomId);
  await t.pool.query("update room_snapshots set seq = $2, state = $3 where room_id = $1", [roomId, from.seq, JSON.stringify(from.state)]);
  const { rows } = await t.pool.query<{ op_version: number }>("select distinct op_version from room_ops where room_id = $1 and seq > $2", [roomId, from.seq]);
  assert.deepEqual(rows.map((r) => r.op_version), [OP_VERSION]);
  const loaded = await loadRoom(t.pool, roomId);
  assert.ok(loaded && !loaded.replayFailed);
  for (const part of ["meta", "scenes", "playing", "log"] as const) assert.equal(stableStringify(loaded.state[part] ?? null), stableStringify(live[part] ?? null), part);
}

describe("a concentration save that waits", () => {
  const checkOf = (lines: readonly LogEntry[]) => lines.flatMap((l) => (l.data?.type === "concentration" && !l.data.ended ? [l.data] : [])).at(-1);

  async function table(name: string) {
    const dm = t.client();
    const { roomId } = await dm.createRoom(name);
    const morgan = t.client();
    const morganId = await morgan.join(roomId, "Morgan");
    const page = await open(roomId, dm);
    const wolf = uuidv7();
    const wolfActor = { ...actor({ hp: { cur: 90, max: 90, temp: 0 } }), effects: [effect(uuidv7(), { key: "concentrating", spell: "Hex" })] };
    await page.ok({ t: "token.create", token: { id: wolf, sceneId: page.view.meta.playerSceneId!, kind: "monster", name: "Wolf", size: "medium", x: 2, y: 2, actor: { inline: wolfActor } } });
    await page.ok({ t: "actor.hp", target: { tokenId: wolf }, change: { kind: "damage", amount: 4 } });
    const lend = (ownerIds: string[]) => page.ok({ t: "token.update", tokenId: wolf, patch: { ownerIds } });
    /** Whom a page opened now asks: each by what its own copy of the line says. */
    const asked = async () => {
      const [d, m, v] = [await open(roomId, dm), await open(roomId, morgan), await open(roomId, dm, morganId)];
      const out = { dm: checkOf(d.view.log)?.asks === "dm" && !checkOf(d.view.log)?.gone, morgan: checkOf(m.view.log)?.yours === true, asMorgan: checkOf(v.view.log)?.yours === true };
      for (const p of [d, m, v]) p.socket.close();
      return out;
    };
    return { roomId, dm, morgan, morganId, page, wolf, lend, asked, check: () => page.view.log.findLast((l) => l.data?.type === "concentration")!.id };
  }

  test("is asked on a page opened after the creature was lent, of its player alone, through a restart, and of the DM once it is back", async () => {
    const x = await table("Lent wolf");
    assert.deepEqual(await x.asked(), { dm: true, morgan: false, asMorgan: false });
    await x.lend([x.morganId]);
    const hers = { dm: false, morgan: true, asMorgan: true };
    assert.deepEqual(await x.asked(), hers);
    await t.restart();
    assert.deepEqual(await x.asked(), hers);
    const page = await open(x.roomId, x.dm);
    await page.ok({ t: "token.update", tokenId: x.wolf, patch: { ownerIds: [] } });
    assert.deepEqual(await x.asked(), { dm: true, morgan: false, asMorgan: false });
    page.socket.close();
  });

  test("passed by the DM and taken back is asked again, and no older page of the Log or table display says so", async () => {
    const x = await table("Passed and undone");
    await x.lend([x.morganId]);
    await x.page.ok({ t: "actor.checkPass", check: x.check() });
    assert.deepEqual(await x.asked(), { dm: false, morgan: false, asMorgan: false });
    assert.equal((await x.page.socket.step("undo")).rejects, undefined);
    assert.deepEqual(await x.asked(), { dm: false, morgan: true, asMorgan: true });
    for (const [client, as] of [[x.morgan, ""], [x.dm, `&as=${x.morganId}`]] as const) {
      const res = await client.get(`/api/rooms/${x.roomId}/log?limit=100${as}`);
      assert.equal(res.statusCode, 200);
      assert.ok(checkOf(res.json<{ entries: LogEntry[] }>().entries));
      assert.ok(!res.body.includes("yours") && !res.body.includes("marked"));
    }
    const tv = t.client();
    const { code } = (await x.dm.post(`/api/rooms/${x.roomId}/display/code`)).json<{ code: string }>();
    assert.equal((await tv.post("/api/display/redeem", { code: formatDisplayCode(code) })).statusCode, 200);
    const screen = new Page(await t.connectDisplay(x.roomId, tv));
    await screen.socket.snapshot(uuidv7());
    assert.deepEqual(screen.view.log, []);
    screen.socket.close();
  });

  test("waits in an imported room too", async () => {
    const x = await table("Mid fight");
    const copy = await exported(x.dm, x.roomId);
    const page = await open(copy.id, copy.dm);
    const line = page.view.log.findLast((l) => l.data?.type === "concentration")!;
    assert.deepEqual([checkOf(page.view.log)?.asks, line.parts?.check?.marked], ["dm", true]);
    await page.ok({ t: "actor.checkPass", check: line.id });
    assert.equal(checkOf(page.view.log)?.gone, true);
    page.socket.close();
  });
});

describe("two DMs on one map", () => {
  async function upload(client: TestClient, roomId: string, width: number, height: number, color?: string): Promise<{ assetId: string; widthPx: number; heightPx: number }> {
    const png = await solid(width, height, color).png().toBuffer();
    const res = await client.request("PUT", `/api/rooms/${roomId}/assets?kind=map`, undefined, { "content-type": "image/png" }, png);
    assert.equal(res.statusCode, 200, res.body);
    const { id, width: w, height: h } = res.json<{ id: string; width: number; height: number }>();
    return { assetId: id, widthPx: w, heightPx: h };
  }

  test("both first changes to the phases meet in one list, an image and a grid go where they were meant for, and the list comes through a replay and an import", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom("Phases by two");
    const from = await snapshot(roomId);
    const [a, b] = [await open(roomId, dm), await open(roomId, dm)];
    const sceneId = a.view.meta.playerSceneId!;
    const [day, night, small, square] = [await upload(dm, roomId, 800, 400), await upload(dm, roomId, 400, 200, "#113"), await upload(dm, roomId, 200, 100, "#a30"), await upload(dm, roomId, 300, 300, "#0a0")];
    const fields = { cellPx: 20, originPx: { x: 0, y: 0 } };
    await a.ok({ t: "scene.setMap", sceneId, map: { ...day, ...fields } });
    const phase = (change: object) => ({ t: "scene.update", sceneId, patch: { phase: change } });
    const nightId = uuidv7();
    // The page's own sizes are never trusted: the room reads them from the images.
    await a.ok(phase({ add: { id: nightId, name: "Night", ...night, widthPx: 7, heightPx: 7 } }));
    await b.ok(phase({ id: sceneId, set: { name: "Noon" } }));
    await b.ok(phase({ id: nightId, set: { light: "dark" } }));
    await b.ok({ t: "scene.setPhase", sceneId, phaseId: nightId });
    // Made while Day showed: its new image, and a grid lined up on the old one.
    await a.ok({ t: "scene.setMap", sceneId, map: { ...small, ...fields }, phaseId: sceneId });
    await a.ok({ t: "scene.setGrid", sceneId, cellPx: 40, originPx: { x: 0, y: 0 }, of: { widthPx: 800, heightPx: 400 } });
    const state = () => b.view.scenes[sceneId]!;
    await b.ok({ t: "log.chat", text: "done" });
    assert.deepEqual(state().phases!.map((p) => [p.id, p.name, p.assetId, p.widthPx, p.light ?? null]), [[sceneId, "Noon", small.assetId, 200, null], [nightId, "Night", night.assetId, 400, "dark"]]);
    assert.deepEqual([state().phaseId, state().map!.assetId, state().map!.widthPx / state().map!.cellPx], [nightId, night.assetId, 20]);
    assert.equal(await b.told({ t: "scene.setGrid", sceneId, cellPx: 15, originPx: { x: 0, y: 0 }, of: { widthPx: square.widthPx, heightPx: square.heightPx }, bounds: { w: 20, h: 20 } }), "invalid: Not saved. The map has an image of another shape now.");
    await replays(roomId, from);

    const copy = await exported(dm, roomId);
    const page = await open(copy.id, copy.dm);
    const copied = Object.values(page.view.scenes).find((s) => s.phases)!;
    assert.deepEqual(copied.phases!.map((p) => p.name), ["Noon", "Night"]);
    const [first, second] = copied.phases!;
    await page.ok({ t: "scene.update", sceneId: copied.id, patch: { phase: { swap: [first!.id, second!.id] } } });
    await page.ok({ t: "scene.update", sceneId: copied.id, patch: { phase: { id: first!.id, set: { name: "Dawn" } } } });
    assert.deepEqual(page.view.scenes[copied.id]!.phases!.map((p) => p.name), ["Night", "Dawn"]);
    page.socket.close();
  });
});

test("a move starts the scene's sound in its own step, another DM's track a moment later stays, and both replay", async () => {
  const dm = t.client();
  const { roomId } = await dm.createRoom("Tavern");
  const setup = await open(roomId, dm);
  const tavern = uuidv7();
  await setup.ok({ t: "scene.create", scene: { id: tavern, name: "Tavern", bounds: { w: 20, h: 20 } } });
  setup.socket.close();
  const sound = (id: string, n: number): Sound => ({ id, rev: 0, name: id, assetId: `00000000-0000-7000-8000-00000000000${n}`, ms: 120_000, use: "music" });
  // A library as an upload and its `sound.create` would leave it.
  const from = await snapshot(roomId, (state) => {
    state.sounds = { m1: sound("m1", 1), m2: sound("m2", 2), m3: sound("m3", 3) };
    state.playlists = { night: { id: "night", rev: 0, name: "Night", sounds: ["m1", "m2", "m3"], repeat: "all", fade: 0 } };
    state.scenes[tavern] = { ...state.scenes[tavern]!, sound: { music: { playlistId: "night", repeat: "all", fade: 0, shuffle: true }, loops: [] } };
  });

  const [a, b] = [await open(roomId, dm), await open(roomId, dm)];
  const [run, seed, theirs] = [uuidv7(), uuidv7(), uuidv7()];
  a.socket.op({ t: "room.setPlayerScene", sceneId: tavern, sound: { run, seed } });
  await b.ok({ t: "log.chat", text: "the move is in" });
  assert.equal(b.view.playing?.music?.run, run);
  await b.ok({ t: "music.play", run: theirs, soundId: "m2", order: ["m2"], repeat: "all", fade: 0 });
  await a.ok({ t: "log.chat", text: "done" });
  assert.deepEqual([a.view.meta.playerSceneId, a.view.playing?.music?.run], [tavern, theirs]);
  for (const page of [a, b]) assert.equal(page.frames.some((f) => f.includes(seed)), false, "no page is sent the seed");
  await replays(roomId, from);
});
