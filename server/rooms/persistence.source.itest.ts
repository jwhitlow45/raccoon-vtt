import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sourceRefs } from "#shared/limits.ts";
import { HP_SOURCE_OP_VERSION, OP_VERSION, SNAPSHOT_VERSION } from "#shared/migrate.ts";
import type { LogEntry, RoomState, Viewer } from "#shared/model.ts";
import { projectEntity, sourceNormalize } from "#shared/project.ts";
import { keys } from "#shared/keys.ts";
import type { Op } from "#shared/protocol.ts";
import { SourceTable, sourceTable } from "#shared/sourceTestutil.ts";
import { DM, member, P1, token } from "#shared/testutil.ts";
import { loadRoom } from "./persistence.ts";
import { startEngine, type Engine } from "./testing.ts";

/*
 * A room this build wrote at change format 72, changed by an older build
 * after a rollback (docs/design/design-v1-damage-source.md 3.6, D-261222-277):
 * the older build's removals keep every HP line whole, so a kept line holds
 * the views of members who left and the creatures only they named. Opened
 * here again, the load prunes them on the snapshot, after each replayed op
 * stored before 72 and at the end, so every line is within the roster's
 * bound before any reserve is counted, and no reader's words change.
 */

const SERVER: Viewer = { memberId: "server", role: "dm" };
const P2: Viewer = { memberId: "p2", role: "player" };
const OLDER = HP_SOURCE_OP_VERSION - 1;
const SNAPSHOT_SEQ = 1_000;

/** P2's own member again, as a join writes it. */
const rejoin: Op = { t: "sys.memberJoin", member: { id: "p2", name: "Back again", color: "#123456", kind: "player", createdAt: "2026-12-22T20:00:00.000Z" } } as Op;
const remove = (memberId: string): Op => ({ t: "sys.memberRemove", memberId }) as Op;

/**
 * The DM's HP change citing one roll for the Shadow, a wolf and a bat only
 * P2 sees, Skeleton 1 and an owl only P3 sees: the DM's pair is the Shadow
 * and the wolf, any player's view Skeleton 1, P2's the wolf and the bat,
 * P3's Skeleton 1 and the owl.
 */
function written(): { state: RoomState; lineId: string } {
  const state = sourceTable();
  state.members.p3 = member("p3");
  state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
  state.tokens.bat = token("bat", { name: "Bat", x: 5, y: 6, visibility: "dm", ownerIds: ["p2"] });
  state.tokens.owl = token("owl", { name: "Owl", x: 5, y: 7, visibility: "dm", ownerIds: ["p3"] });
  const t = new SourceTable(state);
  const roll = t.roll(DM, "all", ["shadow", "wolf", "bat", "sk1", "owl"].map((tokenId) => ({ formula: "1d4", creature: { tokenId } })));
  const [line] = t.hp(DM, { characterId: "morgan-c" }, { kind: "damage", amount: 4 }, roll);
  assert.deepEqual(line!.parts?.source, { "": [3], p2: [1, 2], p3: [3, 4] });
  return { state: t.state, lineId: line!.id };
}

/** The same room after an older build removed P2 and P3: the line kept whole. */
function rolledBack(): { state: RoomState; lineId: string } {
  const { state, lineId } = written();
  const older = new SourceTable(state, OLDER, 50);
  older.apply(remove("p2"), SERVER);
  older.apply(remove("p3"), SERVER);
  const line = older.state.log.find((l) => l.id === lineId)!;
  assert.deepEqual(line.parts?.source, { "": [3], p2: [1, 2], p3: [3, 4] }, "the older build keeps the line whole");
  return { state: older.state, lineId };
}

/** The line `id` as `viewer` reads it. */
function seen(state: RoomState, id: string, viewer: Viewer): LogEntry | null {
  return projectEntity(keys.log(id), state, viewer, { sceneId: "s1" }) as LogEntry | null;
}

/** The source of the line `id` as `viewer` reads it. */
function sourceSeen(state: RoomState, id: string, viewer: Viewer): unknown {
  const data = seen(state, id, viewer)?.data;
  return data?.type === "hp" ? data.source : null;
}

/** The DM's words of a line: its first two creatures and the count of the rest, and whether it was rolled. */
function dmWords(state: RoomState, id: string): unknown {
  const data = seen(state, id, DM)?.data;
  const source = data?.type === "hp" ? data.source : undefined;
  return { first: source?.creatures?.slice(0, 2), more: source?.more, rolled: source?.rolled };
}

describe("a room an older build changed opens within its roster's bound (D-261222-277)", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine({ rooms: { idleUnloadMs: 60_000 } });
  });
  after(() => t.close());

  /** A room whose snapshot is `state` at today's format and whose stored ops are `rows`, each at its version, after it. */
  async function stored(name: string, state: RoomState, rows: { op: Op; version: number; who: Viewer }[]): Promise<string> {
    const { roomId } = await t.client().createRoom(name);
    await t.pool.query("delete from room_ops where room_id = $1", [roomId]);
    await t.pool.query("update room_snapshots set seq = $2, state = $3::jsonb, schema_version = $4 where room_id = $1", [roomId, SNAPSHOT_SEQ, JSON.stringify(state), SNAPSHOT_VERSION]);
    await t.pool.query("update rooms set pub = null where id = $1", [roomId]);
    for (const [i, row] of rows.entries()) {
      const seq = SNAPSHOT_SEQ + i + 1;
      await t.pool.query(
        "insert into room_ops (room_id, seq, at, actor_member_id, actor_role, op, op_version, pub) values ($1, $2, now(), $3, $4, $5::jsonb, $6, $2)",
        [roomId, seq, row.who.memberId, row.who.role, JSON.stringify(row.op), row.version],
      );
    }
    return roomId;
  }

  async function load(roomId: string, failing = false): Promise<RoomState> {
    const reasons: string[] = [];
    const loaded = await loadRoom(t.pool, roomId, (_seq, reason) => reasons.push(reason));
    assert.ok(loaded);
    assert.equal(loaded.replayFailed, failing, reasons.join("; "));
    return loaded.state;
  }

  /** Every kept HP line holds views of members alone, each within the line's creatures, and no more creatures than the roster's bound. */
  function withinBound(state: RoomState): void {
    const bound = sourceRefs(Object.keys(state.members).length);
    for (const line of state.log) {
      if (line.data?.type !== "hp" || line.data.source === undefined) continue;
      const creatures = line.data.source.creatures ?? [];
      assert.ok(creatures.length <= bound, `${line.id}: ${creatures.length} creatures against ${bound}`);
      for (const [key, at] of Object.entries(line.parts?.source ?? {})) {
        assert.ok(key === "" || Object.hasOwn(state.members, key), `${line.id} keeps a view of ${key}`);
        assert.ok(at.every((i) => i < creatures.length));
      }
    }
  }

  test("its snapshot loses the views of the members who left and the creatures only they named, and no reader's words change", async () => {
    const { state, lineId } = rolledBack();
    const loaded = await load(await stored("Source rollback snapshot", state, []));
    const line = loaded.log.find((l) => l.id === lineId)!;
    assert.deepEqual(line.data?.type === "hp" && line.data.source?.creatures, [{ tokenId: "shadow" }, { tokenId: "wolf" }, { tokenId: "sk1" }], "the bat and the owl go, the wolf stays in the DM's pair");
    assert.deepEqual(line.parts?.source, { "": [2] });
    withinBound(loaded);
    assert.deepEqual(seen(loaded, lineId, P1), seen(state, lineId, P1), "P1 reads what they read");
    assert.deepEqual(dmWords(loaded, lineId), dmWords(state, lineId), "the DM reads the same two and count");
    assert.equal(sourceNormalize(loaded), loaded, "a second pass changes nothing");
  });

  test("a member who joins again under a removed member's id never reads the view kept from before, the snapshot's", async () => {
    const { state, lineId } = rolledBack();
    const loaded = await load(await stored("Source rollback rejoin", state, [{ op: rejoin, version: OP_VERSION, who: SERVER }]));
    const line = loaded.log.find((l) => l.id === lineId)!;
    assert.equal(Object.hasOwn(line.parts?.source ?? {}, "p2"), false);
    assert.deepEqual(sourceSeen(loaded, lineId, P2), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "sk1" }] }, "any player's view");
    withinBound(loaded);
  });

  test("the removals an older build stored as ops are pruned as each replays, before a later op of this build meets the room", async () => {
    const { state, lineId } = written();
    const rows = [
      { op: remove("p2"), version: OLDER, who: SERVER },
      { op: remove("p3"), version: OLDER, who: SERVER },
      { op: rejoin, version: OP_VERSION, who: SERVER },
    ];
    const loaded = await load(await stored("Source rollback ops", state, rows));
    const line = loaded.log.find((l) => l.id === lineId)!;
    assert.deepEqual(line.parts?.source, { "": [2] }, "neither P2's nor P3's view is left, though P2 is a member again");
    assert.deepEqual(sourceSeen(loaded, lineId, P2), { by: "dm1", dm: true, rolled: true, creatures: [{ tokenId: "sk1" }] });
    withinBound(loaded);
    assert.equal(sourceNormalize(loaded), loaded);
  });

  test("a room whose replay fails is still within its bound, as far as it got", async () => {
    const { state, lineId } = rolledBack();
    const rows = [{ op: { t: "actor.hp", target: { tokenId: "gone" }, change: { kind: "damage", amount: 1 } } as Op, version: OLDER, who: { memberId: "dm1", role: "dm" as const } }];
    const loaded = await load(await stored("Source rollback failed replay", state, rows), true);
    assert.deepEqual(loaded.log.find((l) => l.id === lineId)!.parts?.source, { "": [2] });
    withinBound(loaded);
  });
});
