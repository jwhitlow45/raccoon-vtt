import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LIMITS } from "./limits.ts";
import { MAX_LOG, lineAudience } from "./logRings.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { projectArchivedLog, projectState } from "./project.ts";
import { named, sourceOf, SourceTable, sourceTable } from "./sourceTestutil.ts";
import { DM, P1, P2, token } from "./testutil.ts";

/**
 * A source never moves a ring (docs/design/design-v1-damage-source.md S7,
 * D-261222-268): two rooms that differ only in whether the last HP line's
 * readers read its source alike or apart keep every player's lines, their
 * ids, their order and the oldest dropped the same, at the edge of the
 * shared ring and of a player's own copies, live, after a reconnect and on
 * an archive page.
 */

const PLAYERS = [P1, P2];
const damage = { kind: "damage", amount: 4 } as const;
const chat = (t: SourceTable, i: number) => t.apply({ t: "log.chat", text: `line ${i}` });
const ids = (lines: readonly LogEntry[]) => lines.map((l) => l.id);
/** A device's log after a reconnect: its state as the server projects it from what storage gives back. */
const reconnected = (state: RoomState, v: Viewer): LogEntry[] => projectState(structuredClone(state), v, { sceneId: "s1" }).log;
const unsourced = (lines: readonly LogEntry[]) =>
  lines.map((l) => {
    if (l.data?.type !== "hp") return l;
    const { source: _source, ...data } = l.data;
    return { ...l, data };
  });

/** A wolf only P2 sees, so a roll for it and Skeleton 1 reads apart, and one for Skeleton 1 alone alike. */
function table(): SourceTable {
  const state = sourceTable();
  state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
  return new SourceTable(state);
}

describe("a sourced line at the edge of a ring", () => {
  test("the shared ring's 200: every player keeps the same lines and loses the same oldest, whoever the source's views part", () => {
    const run = (apart: boolean) => {
      const t = table();
      const roll = t.roll(DM, "all", [{ formula: "1d4", creature: { tokenId: "sk1" } }, ...(apart ? [{ formula: "1d4", creature: { tokenId: "wolf" } }] : [])]);
      for (let i = 0; i < MAX_LOG - 1; i++) chat(t, i);
      assert.equal(t.state.log.length, MAX_LOG, "the ring is full to its last line");
      const [line] = t.hp(DM, { characterId: "morgan-c" }, damage, roll);
      return { t, line: line!, all: [...t.state.log] };
    };
    const [alike, parted] = [run(false), run(true)];
    assert.equal(alike.line.parts?.source, undefined);
    assert.ok(parted.line.parts?.source, "P2 reads the wolf too");
    for (const r of [alike, parted]) {
      assert.equal(lineAudience(r.line), "shared");
      assert.equal(r.t.state.log.length, MAX_LOG);
      assert.equal(r.t.state.log.some((l) => l.data?.type === "dice"), false, "the oldest, the roll, went");
    }
    for (const v of PLAYERS) {
      const [a, b] = [alike.t.log(v), parted.t.log(v)];
      assert.deepEqual(ids(b), ids(a), `${v.memberId}'s lines`);
      assert.equal(a.length, MAX_LOG);
      assert.deepEqual(unsourced(b), unsourced(a), `${v.memberId}'s log but for the source`);
      assert.deepEqual(reconnected(parted.t.state, v), b, `${v.memberId} after a reconnect`);
      assert.deepEqual(projectArchivedLog(parted.t.state, parted.all, v, { sceneId: "s1" }), b, `${v.memberId}'s archive page`);
    }
    assert.deepEqual(parted.t.log(P1), alike.t.log(P1), "P1's log whole, source included");
    assert.deepEqual(named(sourceOf(parted.t.log(P2).at(-1))), ["sk1", "wolf"]);
  });

  test("a player's own ring of copies: a party HP line drops the same oldest copy with a source or without", () => {
    const run = (cites: boolean) => {
      const t = table();
      const roll = t.roll(DM, "all", [{ formula: "1d4", creature: { tokenId: "wolf" } }, { formula: "1d4", creature: { tokenId: "shadow" } }, { formula: "1d4", creature: { tokenId: "sk1" } }]);
      // Copies alone fill P2's ring: an HP line on the wolf reaches P2 and no other player.
      for (let i = 0; i < LIMITS.partyLinesKept + 3; i++) t.apply({ t: "actor.hp", target: { tokenId: "wolf" }, change: { kind: "set", temp: i } });
      t.hp(DM, { tokenId: "wolf" }, damage, cites ? roll : undefined);
      return t;
    };
    const [typed, cited] = [run(false), run(true)];
    const copies = (t: SourceTable) => t.state.log.filter((l) => lineAudience(l) === "party" && l.to?.[0] === "p2");
    assert.ok(copies(typed).length <= LIMITS.partyLinesKept && copies(typed).length > LIMITS.partyLinesKept / 2, `${copies(typed).length} copies kept`);
    assert.ok(typed.state.log.filter((l) => l.data?.type === "hp" && l.copyOf === undefined).length > copies(typed).length, "older copies went");
    for (const v of PLAYERS) {
      assert.deepEqual(ids(cited.log(v)), ids(typed.log(v)), `${v.memberId}'s lines`);
      assert.deepEqual(unsourced(cited.log(v)), unsourced(typed.log(v)));
      assert.deepEqual(reconnected(cited.state, v), cited.log(v), `${v.memberId} after a reconnect`);
    }
    assert.deepEqual(named(sourceOf(cited.log(P2).at(-1))), ["wolf", "sk1"], "P2's copy holds P2's view");
    assert.deepEqual(cited.log(P1), typed.log(P1), "P1, who reads no line of the wolf's, holds the same log whole");
  });
});
