import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { MAP_DISCOVERY_OP_VERSION, MAP_DISCOVERY_SNAPSHOT_VERSION, NUMBERING_OP_VERSION, OP_VERSION, PLAYER_LIMITS_OP_VERSION, SNAPSHOT_VERSION } from "#shared/migrate.ts";
import type { RoomState, Scene } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { env, randomState, rng, scene, token } from "#shared/testutil.ts";
import { exportableState } from "./exportRoom.ts";
import { withoutStrays } from "./persistence.ts";
import { parseRoomState } from "./stateSchema.ts";
import { scopeFixture, scopeObserver, storedActor, StoredRoomDb, restartStored, type StoredRow } from "./undoScopeTesting.ts";

/**
 * Records with no id of their own, which stored ops of version 40 or lower
 * that name a member of Object.prototype still write as they replay
 * (shared/records.ts readsOwnKeys): a room's load drops them after its
 * stored ops (persistence.ts withoutStrays), so its devices load and its
 * ops go through. With them goes what they leave behind: a number for a
 * creature the room lacks, a players' scene it lacks, and a scene's order
 * that is no number.
 */

/** A stored op that writes such a record, by the kind it writes. */
const WRITES: Record<string, { op: Op; kind: keyof RoomState; key: string }> = {
  "a token": { op: { t: "token.move", tokenId: "__proto__", x: 3, y: 3 }, kind: "tokens", key: "undefined" },
  "a token, by another name": { op: { t: "token.move", tokenId: "constructor", x: 3, y: 3 }, kind: "tokens", key: "undefined" },
  "a character": { op: { t: "character.update", characterId: "toString", patch: { name: "Nobody" } }, kind: "characters", key: "undefined" },
  "a scene": { op: { t: "scene.setMap", sceneId: "__proto__", map: null }, kind: "scenes", key: "undefined" },
  "a scene under the name itself": { op: { t: "scene.reorder", order: ["constructor"] }, kind: "scenes", key: "constructor" },
  "a copy of a scene, with an id and no size": { op: { t: "scene.duplicate", sceneId: "constructor", newSceneId: "copy", name: "Copy", include: { creatures: true, characters: true, fog: true, drawings: true } }, kind: "scenes", key: "copy" },
  "a journal page": { op: { t: "journal.update", pageId: "__proto__", patch: { access: "all" } } as Op, kind: "journal", key: "undefined" },
};

const row = (op: Op, who: string): StoredRow => ({ seq: 1, at: new Date(Date.UTC(2026, 8, 1)).toISOString(), actorMemberId: who, actorRole: "dm", op, opVersion: 40, pub: null });
/** Stored ops in order, each of version 40 unless it says another. */
const rowsOf = (who: string, ops: readonly (Op | { op: Op; opVersion: number })[]): StoredRow[] =>
  ops.map((o, i) => ("op" in o ? { ...row(o.op, who), seq: i + 1, opVersion: o.opVersion, pub: i + 1 } : { ...row(o, who), seq: i + 1 }));
/** The room as ops of version 40 left it, as a snapshot stores it. */
function after(state: RoomState, who: string, ops: readonly Op[]): RoomState {
  for (const [i, op] of ops.entries()) {
    const result = applyOp(state, op, { memberId: who, role: "dm" }, { ...env(i + 1), opVersion: 40 });
    assert.ok(result.ok, op.t);
    state = result.state;
  }
  return JSON.parse(JSON.stringify(state)) as RoomState;
}
/** The two ways a load meets what ops of version 40 wrote: as stored ops past an older snapshot, and in a snapshot. */
const MET: Record<string, (f: ReturnType<typeof scopeFixture>, ops: readonly Op[]) => StoredRoomDb> = {
  "by stored ops": (f, ops) => new StoredRoomDb(f.state, { version: 43, rows: rowsOf(f.dm.id, ops) }),
  "in a snapshot of version 43": (f, ops) => new StoredRoomDb(after(f.state, f.dm.id, ops), { version: 43, seq: ops.length, pub: ops.length }),
  "in a snapshot of today's format": (f, ops) => new StoredRoomDb(after(f.state, f.dm.id, ops), { version: SNAPSHOT_VERSION, seq: ops.length, pub: ops.length }),
};
const imports = (state: RoomState, dm: string) => {
  const parsed = parseRoomState(JSON.parse(JSON.stringify(exportableState(state, { memberId: dm, role: "dm" }))));
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.message);
};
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
  for (const [i, seat] of seats.entries()) assert.equal(seat.sent.filter((m) => m.t === "resync").length, 0, `seat ${i} is sent nowhere`);
  imports(live, f.dm.id);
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

  describe("a creature of a name the party meets", () => {
    const STRAY: Op = { t: "token.update", tokenId: "constructor", patch: { kind: "monster", name: "Goblin", visibility: "all", size: "medium", x: 3, y: 3 } };
    /** The room with one Goblin on the players' scene, from before the table gave numbers. */
    const older = () => {
      const f = scopeFixture();
      f.state.tokens[f.goblin] = { ...token(f.goblin, { sceneId: f.sceneId, name: "Goblin", actor: f.state.tokens[f.goblin]!.actor }) };
      const { numbers: _numbers, ...plain } = f.state.scenes[f.sceneId]!;
      f.state.scenes[f.sceneId] = plain;
      delete f.state.numbering;
      return { f, stray: { ...STRAY, patch: { ...(STRAY as { patch: object }).patch, sceneId: f.sceneId } } as Op };
    };
    const reads = (state: RoomState, f: ReturnType<typeof scopeFixture>) => {
      assert.equal(state.tokens[f.goblin]!.number, undefined, "met alone, it reads Goblin");
      assert.deepEqual(state.scenes[f.sceneId]!.numbers?.names, { Goblin: [1, 1] });
      assert.equal(state.numbering?.groups, 1);
      assert.deepEqual(Object.keys(state.tokens).sort(), [f.goblin, f.pc].sort());
    };

    for (const [how, met] of Object.entries(MET).slice(0, 2)) {
      test(`${how}: the numbering upgrade counts the room's own creatures alone`, async (t) => {
        const { f, stray } = older();
        const { actor } = await storedActor(t, met(f, [stray]));
        reads(actor.committed.state, f);
      });
    }

    test("before stored ops of the numbering upgrade's version: it counts the room's own alone, and an op that names the stray still replays", async (t) => {
      const { f, stray } = older();
      const later = (opVersion: number, op: Op) => ({ op, opVersion });
      const rows = rowsOf(f.dm.id, [stray, later(NUMBERING_OP_VERSION, { t: "token.move", tokenId: "undefined", x: 5, y: 5 }), later(PLAYER_LIMITS_OP_VERSION, { t: "token.move", tokenId: "undefined", x: 6, y: 5 }), later(OP_VERSION, { t: "log.chat", text: "later" })]);
      const { actor } = await storedActor(t, new StoredRoomDb(f.state, { version: 43, rows }));
      assert.equal(actor.replayFailed, false);
      assert.equal(actor.committed.state.log.at(-1)?.text, "later");
      reads(actor.committed.state, f);
    });
  });

  describe("a scene the players were sent to", () => {
    const GONE: Record<string, readonly Op[]> = {
      "a scene with no id": [{ t: "scene.setMap", sceneId: "constructor", map: null }, { t: "room.setPlayerScene", sceneId: "undefined" }],
      "a name the room holds no scene under": [{ t: "room.setPlayerScene", sceneId: "constructor" }],
    };
    for (const [what, ops] of Object.entries(GONE)) {
      for (const [how, met] of Object.entries(MET)) {
        test(`${what}, ${how}: the players stand on no scene, and no page is sent back`, async (t) => {
          const f = scopeFixture();
          const h = await storedActor(t, met(f, ops));
          assert.equal(h.actor.committed.state.meta.playerSceneId, null);
          const dm = await h.connect(f.dm);
          const seats = [dm, await h.connect(f.player)];
          for (const text of ["one", "two"]) await dm.apply({ t: "log.chat", text });
          for (const seat of seats) assert.equal(seat.sent.filter((m) => m.t === "resync").length, 0);
          imports(h.actor.committed.state, f.dm.id);
          await dm.apply({ t: "room.setPlayerScene", sceneId: f.sceneId });
          assert.equal(h.actor.committed.state.meta.playerSceneId, f.sceneId);
          const again = await restartStored(t, h, { snapshot: false });
          assert.equal(again.actor.committed.state.meta.playerSceneId, f.sceneId);
        });
      }
    }
  });

  describe("scenes made beside a scene with no id", () => {
    const made = (id: string): Op => ({ t: "scene.create", scene: { id, name: id, bounds: { w: 10, h: 10 } } });
    for (const [how, met] of Object.entries(MET)) {
      test(`${how}: each has a place after the others, and the room's backup imports`, async (t) => {
        const f = scopeFixture();
        const h = await storedActor(t, met(f, [{ t: "scene.setMap", sceneId: "constructor", map: null }, made("s-b"), made("s-a")]));
        const orders = (state: RoomState) => Object.fromEntries(Object.values(state.scenes).map((s) => [s.id, s.order]));
        assert.deepEqual(orders(h.actor.committed.state), { [f.sceneId]: 0, "s-a": 1, "s-b": 2 });
        imports(h.actor.committed.state, f.dm.id);
        const dm = await h.connect(f.dm);
        const id = dm.newId();
        await dm.apply(made(id));
        const live = { [f.sceneId]: 0, "s-a": 1, "s-b": 2, [id]: 3 };
        assert.deepEqual(orders(h.actor.committed.state), live);
        const again = await restartStored(t, h, { snapshot: false });
        assert.deepEqual(orders(again.actor.committed.state), live);
      });
    }

    test("the floors of one scene keep one place", () => {
      const floor = (id: string, order: number, level: number): Scene => scene(id, { order, floor: { of: "m", level, name: id } } as Partial<Scene>);
      const state = { ...scopeFixture().state, meta: { ...scopeFixture().state.meta, playerSceneId: null } };
      state.scenes = { m: floor("m", Number.NaN, 0), up: floor("up", Number.NaN, 1), b: scene("b", { order: null as never }), z: scene("z", { order: 4 }) };
      const { scenes } = withoutStrays(state);
      assert.deepEqual(Object.fromEntries(Object.values(scenes).map((s) => [s.id, s.order])), { z: 4, b: 5, m: 6, up: 6 });
    });
  });

  test("one written before a stored op of the map memory's version takes no mark of a scene the party played", async (t) => {
    const f = scopeFixture();
    delete (f.state as Partial<RoomState>).playedScenes;
    const rows = rowsOf(f.dm.id, [{ op: WRITES["a scene"]!.op, opVersion: MAP_DISCOVERY_OP_VERSION - 1 }, { op: { t: "log.chat", text: "later" }, opVersion: MAP_DISCOVERY_OP_VERSION }]);
    const { actor } = await storedActor(t, new StoredRoomDb(f.state, { version: MAP_DISCOVERY_SNAPSHOT_VERSION - 1, rows }));
    assert.equal(actor.replayFailed, false);
    assert.deepEqual(Object.keys(actor.committed.state.playedScenes ?? {}), [f.sceneId]);
  });

  test("a stamp placed on a scene with no id goes with it", async (t) => {
    const f = scopeFixture();
    const stamps: Op = { t: "build.stamps", sceneId: "undefined", put: [{ id: "crate", art: { key: "crate" }, x: 2, y: 2, w: 1, h: 1, rotation: 0, z: 1, visibility: "all" }] };
    const { actor } = await storedActor(t, MET["by stored ops"]!(f, [{ t: "scene.setMap", sceneId: "constructor", map: null }, stamps]));
    assert.deepEqual(actor.committed.state.stamps, {});
    imports(actor.committed.state, f.dm.id);
  });
});
