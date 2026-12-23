import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, test } from "node:test";
import { OP_VERSION } from "../migrate.ts";
import type { LogEntry, RoomState, Viewer } from "../model.ts";
import type { Op } from "../protocol.ts";
import { applyOp } from "../reducer.ts";
import { character, DM, env, member, P1, P2, reveal, room, scene, token } from "../testutil.ts";

/**
 * Ops stored at change format 71 replay to the very lines they made
 * (docs/design/design-v1-damage-source.md 3.6): no source, settled as they
 * were, the clock's old date words included, though the ops carry the new
 * `roll` and `origin` a build at 71 ignored. From 72 the same ops record
 * sources. The fixture holds the room, its ops and the log the build at 71
 * stored. Write it again with REPLAY_HP_SOURCE=write only from that build:
 * this file imports nothing it lacks.
 */

const FIXTURE = new URL("./hpSource.replay.fixture.json", import.meta.url);
const STORED = 71;

type Stored = { op: Op; who: Viewer };
type Fixture = { initial: RoomState; ops: Stored[]; log: LogEntry[] };

function initial(): RoomState {
  const state = room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2", { order: 1 }) },
    tokens: {
      sk1: token("sk1", { name: "Skeleton", x: 2, y: 2 }),
      sk2: token("sk2", { name: "Skeleton", x: 3, y: 2 }),
      shadow: token("shadow", { name: "Shadow", x: 4, y: 4, visibility: "dm" }),
      wolf: token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] }),
      morgan: token("morgan", { kind: "pc", name: "Morgan", x: 6, y: 6, ownerIds: ["p1"], actor: { ref: "morgan-c" } }),
      thistle: token("thistle", { kind: "pc", name: "Thistle", x: 7, y: 6, ownerIds: ["p2"], actor: { ref: "thistle-c" } }),
    },
    characters: {
      "morgan-c": character("morgan-c", { name: "Morgan", ownerIds: ["p1"] }),
      "thistle-c": character("thistle-c", { name: "Thistle", ownerIds: ["p2"] }),
    },
  });
  reveal(state, "s1", { x: 0, y: 0, w: 20, h: 30 });
  return state;
}

const dice = (n: number, to: "all" | "dm", rolls: { formula: string; creature?: { tokenId: string } | { characterId: string } }[]): Op =>
  ({ t: "sys.dice", asked: { t: "dice.roll", tag: `tag-${n}`, to, rolls }, batch: `B${String(n).padStart(15, "0")}`, results: rolls.map(() => ({ formula: "1d8", faces: [4], total: 4 })) }) as unknown as Op;

/** The ops as stored, numbered from 1: each HP change cites the roll before it, as a device from change format 72 sends it. */
function ops(): Stored[] {
  return [
    { op: dice(1, "dm", [{ formula: "1d8", creature: { tokenId: "sk2" } }, { formula: "1d8", creature: { tokenId: "shadow" } }, { formula: "1d8", creature: { tokenId: "wolf" } }]), who: DM },
    { op: { t: "actor.hp", target: { characterId: "morgan-c" }, change: { kind: "damage", amount: 9 }, roll: "1:0" } as Op, who: DM },
    { op: dice(3, "all", [{ formula: "1d8+3" }]), who: P1 },
    { op: { t: "actor.hp", target: { tokenId: "sk2" }, change: { kind: "damage", amount: 9 }, roll: "3:0" } as Op, who: DM },
    { op: dice(5, "all", [{ formula: "1d8+3", creature: { tokenId: "thistle" } }]), who: P2 },
    { op: { t: "actor.hp", target: { characterId: "morgan-c" }, change: { kind: "heal", amount: 4 }, roll: "5:0" } as Op, who: P1 },
    { op: { t: "actor.outcome", plan: "plan-breath", origin: { tokenId: "sk1" }, targets: [{ target: { characterId: "morgan-c" }, amount: 6 }, { target: { tokenId: "wolf" }, amount: 3 }] } as Op, who: DM },
    { op: { t: "actor.damageMany", hits: [{ target: { tokenId: "sk1" }, amount: 2 }, { target: { tokenId: "shadow" }, amount: 2 }] }, who: DM },
    { op: { t: "actor.hp", target: { characterId: "morgan-c" }, change: { kind: "temp", amount: 5 }, roll: "1:0" } as Op, who: DM },
    { op: { t: "clock.start", id: "c1", at: 8 * 3_600, shown: true, calendar: { kind: "months", months: [{ name: "Month 1", days: 30 }], era: "AF" } } as Op, who: DM },
    { op: { t: "clock.advance", by: 26 * 3_600 } as Op, who: DM },
    { op: { t: "sys.memberRemove", memberId: "p2" } as Op, who: { memberId: "server", role: "dm" } },
  ];
}

/** The room's log after each op, applied at `opVersion`. */
function replay(start: RoomState, stored: readonly Stored[], opVersion: number | undefined): RoomState {
  let state = start;
  stored.forEach((s, i) => {
    const result = applyOp(state, s.op, s.who, { ...env(i + 1), ...(opVersion === undefined ? {} : { opVersion }) });
    assert.ok(result.ok, `${s.op.t}: ${result.ok ? "" : result.message}`);
    state = result.state;
  });
  return state;
}

describe("ops stored at change format 71 replay to the lines they made (hpSource)", () => {
  if (process.env.REPLAY_HP_SOURCE === "write") {
    const fixture: Fixture = { initial: initial(), ops: ops(), log: replay(initial(), ops(), STORED).log };
    writeFileSync(FIXTURE, `${JSON.stringify(fixture)}\n`);
  }
  const pinned = existsSync(FIXTURE) ? (JSON.parse(readFileSync(FIXTURE, "utf8")) as Fixture) : null;

  test("the pinned room and ops are the ones this file builds", () => {
    assert.ok(pinned, "the fixture is written");
    assert.deepEqual(pinned.initial, JSON.parse(JSON.stringify(initial())));
    assert.deepEqual(pinned.ops, JSON.parse(JSON.stringify(ops())));
  });

  test("at 71 every stored line is whole as the build at 71 wrote it, settling included", () => {
    assert.ok(pinned);
    const log = replay(pinned.initial, pinned.ops, STORED).log;
    assert.deepEqual(JSON.parse(JSON.stringify(log)), pinned.log);
    assert.ok(!JSON.stringify(log).includes('"source"'), "no line holds a source");
  });

  test("from 72 the same ops record where each change came from, and the clock reads the day apart", () => {
    assert.ok(pinned);
    assert.ok(OP_VERSION > STORED);
    for (const version of [OP_VERSION, undefined]) {
      const log: LogEntry[] = replay(pinned.initial, pinned.ops, version).log;
      const hp = log.filter((l: LogEntry) => l.data?.type === "hp" && l.data.source !== undefined);
      assert.ok(hp.length >= 6, `${version}: every applied change holds a source`);
      const outcome: LogEntry | undefined = log.find((l: LogEntry) => l.id.startsWith("7:") && l.data?.type === "hp");
      assert.deepEqual(outcome?.data?.type === "hp" ? outcome.data.source?.creatures : null, [{ tokenId: "sk1" }]);
      const clock: string[] = log.filter((l: LogEntry) => l.data?.type === "clock").map((l: LogEntry) => (l.data?.type === "clock" ? l.data.date : ""));
      assert.deepEqual(clock, ["Day 1 of Month 1, 0 AF, 8:00 AM", "Day 2 of Month 1, 0 AF, 10:00 AM"]);
    }
    const old: string[] = pinned.log.filter((l: LogEntry) => l.data?.type === "clock").map((l: LogEntry) => (l.data?.type === "clock" ? l.data.date : ""));
    assert.deepEqual(old, ["Month 1 1, 0 AF, 8:00 AM", "Month 1 2, 0 AF, 10:00 AM"]);
  });
});
