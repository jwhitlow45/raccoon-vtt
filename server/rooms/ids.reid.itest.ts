import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { SEALED_IDS_SNAPSHOT_VERSION } from "#shared/migrate.ts";
import type { RoomState } from "#shared/model.ts";
import type { ServerMessage } from "#shared/protocol.ts";
import { Connection } from "./connection.ts";
import { startEngine, type Engine } from "./testing.ts";

/**
 * A device's ids ask after the room's first load on this build gave ids anew
 * (reid.ts): a DM's old id reads as held through the rename map, as the DM's
 * ops read through it (actor.ts #named), even once its gate row expired. A
 * player's ask reads only their own rows. The map holds what no player's copy
 * holds, so it never answers a player.
 */
describe("an ids ask over ids a load gave anew", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine({ rooms: { idleUnloadMs: 60_000, actor: { snapshotOps: 1_000, snapshotIdleMs: 60_000 } } });
  });
  after(() => t.close());

  const inline = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 2, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };

  /** A room whose DM created a Goblin under an old id that its gate row no longer holds, loaded again on a build that gives ids anew. */
  async function renamedRoom() {
    const owner = t.client();
    const { roomId } = await owner.createRoom("Old ids ask");
    const p1Id = await t.client().join(roomId, "Ayla");
    const dm = await t.connect(roomId, owner);
    const first = (await dm.snapshot("dm")).state as RoomState;
    const dmId = Object.values(first.members).find((m) => m.kind === "dm")!.id;
    const old = uuidv7();
    const goblin = { id: old, sceneId: first.meta.playerSceneId!, kind: "monster", name: "Goblin", size: "medium", x: 8, y: 4, visibility: "dm", actor: { inline } };
    assert.equal((await dm.apply({ t: "token.create", token: goblin })).rejects, undefined);
    dm.close();
    await dm.waitClosed();
    await t.manager.unload(roomId);
    // Staged: the row is gone, as it is 12 hours after the create while the rename map lasts 12 hours from the load.
    // Narrow in play, since a pending op older than 12 hours is dropped at hello and a create settles within 2 minutes.
    assert.equal((await t.pool.query("delete from room_ids where room_id = $1 and id = $2", [roomId, old])).rowCount, 1);
    await t.pool.query("update room_snapshots set schema_version = $2 where room_id = $1", [roomId, SEALED_IDS_SNAPSHOT_VERSION - 1]);
    const actor = await t.manager.acquire(roomId);
    assert.equal(actor.committed.state.tokens[old], undefined, "the Goblin has a new id");
    const ask = async (memberId: string, role: "dm" | "player", k: number) => {
      const sent: ServerMessage[] = [];
      const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
      const conn = new Connection(socket as never, { sessionId: uuidv7(), roomId, memberId, role }, "203.0.113.9");
      assert.ok(actor.attach(conn));
      await actor.hello(conn, { clientId: uuidv7(), resumeFrom: 1 });
      actor.ids(conn, { k, ids: [old] });
      for (let i = 0; i < 400 && !sent.some((m) => m.t === "ids"); i++) await new Promise((resolve) => setTimeout(resolve, 5));
      actor.detach(conn);
      return sent.find((m): m is Extract<ServerMessage, { t: "ids" }> => m.t === "ids");
    };
    // What the device does with the answer: a create read as not held is made again under a new id, as the page does.
    const resend = async (memberId: string, answer: Extract<ServerMessage, { t: "ids" }> | undefined) => {
      if (answer?.notHeld.includes(old) !== true) return;
      const sent: ServerMessage[] = [];
      const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
      const conn = new Connection(socket as never, { sessionId: uuidv7(), roomId, memberId, role: "dm" }, "203.0.113.9");
      assert.ok(actor.attach(conn));
      await actor.hello(conn, { clientId: uuidv7(), resumeFrom: 1 });
      await actor.op(conn, 1, { t: "token.create", token: { ...goblin, id: uuidv7() } });
      for (let i = 0; i < 400 && !sent.some((m) => m.t === "ev" && m.acks?.includes(1) === true); i++) await new Promise((resolve) => setTimeout(resolve, 5));
      actor.detach(conn);
    };
    const goblins = () => Object.values(actor.committed.state.tokens).filter((x) => x.name === "Goblin").length;
    return { actor, dmId, p1Id, old, ask, resend, goblins };
  }

  test("a DM's ask after the reload reads its renamed create as held, so no second copy is made", async () => {
    const r = await renamedRoom();
    const answer = await r.ask(r.dmId, "dm", 1);
    await r.resend(r.dmId, answer);
    assert.deepEqual(answer, { t: "ids", k: 1, held: [r.old], notHeld: [], pending: [] });
    assert.equal(r.goblins(), 1);
    await t.manager.unload(r.actor.roomId, undefined, false);
  });

  test("a player's ask never reads the rename map: the old id is not theirs", async () => {
    const r = await renamedRoom();
    assert.deepEqual(await r.ask(r.p1Id, "player", 1), { t: "ids", k: 1, held: [], notHeld: [r.old], pending: [] });
    await t.manager.unload(r.actor.roomId, undefined, false);
  });
});
