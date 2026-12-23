import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ATTIC, GROUND, UPPER, thornToken, tower, withStairs } from "../floorLinksTestutil.ts";
import { PARTY_OP_VERSION, migrateOp } from "../migrate.ts";
import type { RoomState, Viewer } from "../model.ts";
import { opSchema, type Op } from "../protocol.ts";
import { applyOp } from "../reducer.ts";
import { DM, actor, character, env, token, trap } from "../testutil.ts";

/*
 * The party mark on replay (docs/design/design-v1-prepared-party.md 5): no
 * rule asks an op's version, so what a mark did live, the floors it opened
 * and the traps a walk set off, it does again from the stored ops. A room
 * from before the mark has none, so its ops replay to the state they made.
 */

const SERVER: Viewer = { memberId: "server", role: "dm" };
const mark = (party: boolean): Op => ({ t: "character.update", characterId: "thorn", patch: { party } });
const climb: Op = { t: "token.climb", tokenId: "thorn", linkId: "l1" };

/** The tower with stairs under Thorn, whom nobody plays. */
function prepared(): RoomState {
  const state = withStairs(tower({ characters: { thorn: character("thorn", { name: "Thorn", ownerIds: [], actor: actor({ speeds: { walk: 30 } }) }) }, tokens: { thorn: thornToken({ ownerIds: [] }) } }));
  state.tokens.gob = token("gob", { name: "Goblin", sceneId: GROUND, x: 3, y: 9 });
  return state;
}

/** Runs the ops in turn: live, or as stored at a version and read back by this build. */
function play(state: RoomState, ops: readonly Op[], stored?: number): RoomState {
  let next = state;
  for (const [i, op] of ops.entries()) {
    const read = stored === undefined ? opSchema.parse(op) : opSchema.parse(migrateOp(JSON.parse(JSON.stringify(op)), stored));
    const r = applyOp(next, read, op.t.startsWith("sys.") ? SERVER : DM, { ...env(200 + i), ...(stored !== undefined ? { opVersion: stored } : {}) });
    assert.ok(r.ok, r.ok ? "" : `${op.t}: ${r.message}`);
    next = r.state;
  }
  return next;
}

const open = (state: RoomState) => Object.keys(state.openFloors ?? {}).sort();

describe("ops stored at 73 replay to what they did", () => {
  test("a mark, then a climb, opens the floor climbed to, live and from the stored ops", () => {
    const state = prepared();
    const ops = [mark(true), climb];
    const live = play(state, ops);
    assert.deepEqual(open(live), [GROUND, UPPER].sort());
    assert.deepEqual(play(state, ops, PARTY_OP_VERSION), live);
  });

  test("a mark opens every floor an unhidden token of the character stands on, and taking it off closes none", () => {
    const state = prepared();
    state.tokens.up = thornToken({ id: "up", ownerIds: [], sceneId: UPPER });
    state.tokens.attic = thornToken({ id: "attic", ownerIds: [], sceneId: ATTIC, visibility: "dm" });
    for (const stored of [undefined, PARTY_OP_VERSION]) {
      assert.deepEqual(open(play(state, [mark(true)], stored)), [GROUND, UPPER].sort());
      assert.deepEqual(open(play(state, [mark(true), mark(false)], stored)), [GROUND, UPPER].sort());
      assert.deepEqual(open(play(state, [mark(true), { t: "token.update", tokenId: "attic", patch: { visibility: "all" } }], stored)), [ATTIC, GROUND, UPPER].sort());
    }
  });

  test("a marked character's walk over a Party trap sets it off, and over an Others trap does not", () => {
    for (const who of ["party", "others"] as const) {
      const state = prepared();
      state.traps.plate = trap("plate", { zone: { cells: [{ x: 6, y: 3, w: 1, h: 1 }] }, rig: { ...trap("plate").rig!, who } });
      const ops: Op[] = [mark(true), { t: "token.move", tokenId: "thorn", x: 9, y: 3 }];
      const live = play(state, ops);
      assert.equal(live.traps.plate!.state, who === "party" ? "sprung" : "armed");
      assert.deepEqual(play(state, ops, PARTY_OP_VERSION), live);
    }
  });
});

describe("ops stored before 73 replay as they ran", () => {
  test("a character nobody plays opens no floor and counts for no trap as one of the party", () => {
    const state = prepared();
    state.traps.plate = trap("plate", { zone: { cells: [{ x: 6, y: 9, w: 1, h: 1 }] }, rig: { ...trap("plate").rig!, who: "party" } });
    const ops: Op[] = [{ t: "character.update", characterId: "thorn", patch: { name: "Thornwood" } }, { t: "token.move", tokenId: "thorn", x: 3, y: 9 }, { t: "token.move", tokenId: "thorn", x: 9, y: 9 }, { t: "token.move", tokenId: "thorn", x: 3, y: 3 }, climb];
    for (const stored of [71, 72]) {
      const replayed = play(state, ops, stored);
      assert.deepEqual(open(replayed), [GROUND]);
      assert.equal(replayed.traps.plate!.state, "armed");
      assert.equal("party" in replayed.characters.thorn!, false);
    }
  });
});
