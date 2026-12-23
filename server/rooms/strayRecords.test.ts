import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { PLAYER_LIMITS_OP_VERSION, SNAPSHOT_VERSION } from "#shared/migrate.ts";
import type { RoomState } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { env, randomState, rng, token } from "#shared/testutil.ts";
import { withoutStrays } from "./persistence.ts";
import { scopeFixture, scopeObserver, storedActor, StoredRoomDb, restartStored, type StoredRow } from "./undoScopeTesting.ts";

/**
 * Records with no id of their own, which stored ops of version 40 or lower
 * that name a member of Object.prototype still write as they replay
 * (shared/records.ts readsOwnKeys): a room's load drops them after its
 * stored ops (persistence.ts withoutStrays), so its devices load and its
 * ops go through.
 */

/** A stored op that writes such a record, by the kind it writes. */
const WRITES: Record<string, { op: Op; kind: keyof RoomState; key: string }> = {
  "a token": { op: { t: "token.move", tokenId: "__proto__", x: 3, y: 3 }, kind: "tokens", key: "undefined" },
  "a token, by another name": { op: { t: "token.move", tokenId: "constructor", x: 3, y: 3 }, kind: "tokens", key: "undefined" },
  "a character": { op: { t: "character.update", characterId: "toString", patch: { name: "Nobody" } }, kind: "characters", key: "undefined" },
  "a scene": { op: { t: "scene.setMap", sceneId: "__proto__", map: null }, kind: "scenes", key: "undefined" },
  "a scene under the name itself": { op: { t: "scene.reorder", order: ["constructor"] }, kind: "scenes", key: "constructor" },
  "a journal page": { op: { t: "journal.update", pageId: "__proto__", patch: { access: "all" } } as Op, kind: "journal", key: "undefined" },
};

const row = (op: Op, who: string): StoredRow => ({ seq: 1, at: new Date(Date.UTC(2026, 8, 1)).toISOString(), actorMemberId: who, actorRole: "dm", op, opVersion: 40, pub: null });
const held = (state: RoomState, { kind, key }: { kind: keyof RoomState; key: string }) => Object.hasOwn(state[kind] as object, key);

/** A chat line, a token's move and its undo reach the DM, both players and a table display, and a restart loads the same room. */
async function plays(t: TestContext, f: ReturnType<typeof scopeFixture>, db: StoredRoomDb): Promise<void> {
  const h = await storedActor(t, db);
  const dm = await h.connect(f.dm);
  const seats = [dm, await h.connect(f.player), await h.connect(f.unrelated), await scopeObserver(h.actor, { memberId: "display:abcdefghijkl", role: "player", display: true })];
  const reached = async (what: string, act: () => Promise<{ seq: number }>, key: string, shown = seats) => {
    const { seq } = await act();
    for (const [i, seat] of shown.entries()) {
      const changes = seat.sent.flatMap((m) => (m.t === "ev" && m.seq === seq ? (m.changes as { key: string }[]) : []));
      assert.ok(changes.some((c) => c.key.startsWith(key)), `${what} reaches seat ${i}`);
    }
  };
  // A table display gets no chat line.
  await reached("a chat line", () => dm.apply({ t: "log.chat", text: "hello" }), "log:", seats.slice(0, 3));
  await reached("a move", () => dm.apply({ t: "token.move", tokenId: f.goblin, x: 6, y: 5 }), `token:${f.goblin}`);
  await reached("its undo", () => dm.restore(), `token:${f.goblin}`);
  await dm.apply({ t: "character.update", characterId: f.bree, patch: { name: "Bree of the Hill" } });
  const live = h.actor.committed.state;
  assert.equal(live.tokens[f.goblin]!.x, f.state.tokens[f.goblin]!.x, "the undo put it back");
  const again = await restartStored(t, h, { snapshot: false });
  assert.equal(again.actor.replayFailed, false);
  assert.deepEqual(JSON.parse(JSON.stringify(again.actor.committed.state)), JSON.parse(JSON.stringify(live)), "a restart loads the room as it was");
}

describe("a record with no id of its own, as a stored op of version 40 writes", () => {
  for (const [what, write] of Object.entries(WRITES)) {
    test(`${what}, by a stored op: the load drops it, and the room plays`, async (t) => {
      const f = scopeFixture();
      const result = applyOp(f.state, write.op, { memberId: f.dm.id, role: "dm" }, { ...env(1), opVersion: 40 });
      assert.ok(result.ok && held(result.state, write), "the op writes one");
      const db = new StoredRoomDb(f.state, { version: 43, rows: [row(write.op, f.dm.id)] });
      await plays(t, f, db);
      assert.equal(held(db.snapshot.state as RoomState, write), false);
    });

    test(`${what}, in a snapshot of today's format: the load drops it, and the first commit stores the room without it`, async (t) => {
      const f = scopeFixture();
      const result = applyOp(f.state, write.op, { memberId: f.dm.id, role: "dm" }, { ...env(1), opVersion: 40 });
      assert.ok(result.ok);
      const db = new StoredRoomDb(JSON.parse(JSON.stringify(result.state)) as RoomState, { version: SNAPSHOT_VERSION, seq: 1, pub: 1 });
      await plays(t, f, db);
      assert.equal(db.snapshotWrites, 1, "with the first commit, and no later one");
      assert.equal(held(db.snapshot.state as RoomState, write), false);
    });
  }

  test("one written before a stored op of player limits' version is gone as the automatic upgrade reads the room", async (t) => {
    const f = scopeFixture();
    const chat: StoredRow = { ...row({ t: "log.chat", text: "later" }, f.dm.id), seq: 2, opVersion: PLAYER_LIMITS_OP_VERSION, pub: 2 };
    const db = new StoredRoomDb(f.state, { version: 43, rows: [row(WRITES["a token"]!.op, f.dm.id), chat] });
    const { actor } = await storedActor(t, db);
    assert.equal(actor.replayFailed, false);
    assert.equal(held(actor.committed.state, WRITES["a token"]!), false);
    assert.equal(actor.committed.state.log.at(-1)?.text, "later");
  });

  test("a room with none keeps its state as it is, and its commits carry no snapshot", async (t) => {
    for (let seed = 1; seed <= 200; seed++) {
      const state = randomState(rng(seed));
      assert.equal(withoutStrays(state), state, `seed ${seed}`);
    }
    const other = scopeFixture().state;
    other.tokens = { ...other.tokens, ["constructor" as string]: token("t0") };
    assert.equal(withoutStrays(other), other, "a whole record under another name stays, since a restore could write one");
    const f = scopeFixture();
    const db = new StoredRoomDb(f.state);
    const h = await storedActor(t, db);
    await (await h.connect(f.dm)).apply({ t: "log.chat", text: "hello" });
    assert.equal(db.snapshotWrites, 0);
  });
});
