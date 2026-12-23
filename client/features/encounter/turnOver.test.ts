import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FanoutTable } from "#server/rooms/fanoutTesting.ts";
import type { RoomState } from "#shared/model.ts";
import { withCellVision } from "#shared/perPlayerTestutil.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, DM, entry, P1, P2, reveal, room, token } from "#shared/testutil.ts";
import { tower, TOWER, UPPER } from "../floors/testing.ts";
import { turnOp } from "./logic.ts";
import { createTurnOver } from "./turnOver.ts";
import { Page } from "./turnOver.testutil.ts";

/*
 * "Morgan's turn is over.", for P1, who plays Morgan. P2 plays Wren. Every
 * state is the real reducer's, projected and sent by the server's own
 * fan-out (server/rooms/fanoutTesting.ts).
 */

const OVER = "Morgan's turn is over.";
const NEXT: ClientOp = { t: "encounter.next" };
const PREVIOUS: ClientOp = { t: "encounter.prev" };

/** Morgan, then a goblin, then Wren, before the first turn. */
function fight(change: (state: RoomState) => void = () => undefined): RoomState {
  const state = room();
  state.characters.morgan = character("morgan", { name: "Morgan", ownerIds: ["p1"] });
  state.characters.wren = character("wren", { name: "Wren", ownerIds: ["p2"] });
  state.tokens.mor = token("mor", { name: "Morgan", kind: "pc", disposition: "ally", actor: { ref: "morgan" }, x: 3, y: 3 });
  state.tokens.wre = token("wre", { name: "Wren", kind: "pc", disposition: "ally", actor: { ref: "wren" }, x: 4, y: 3 });
  state.tokens.gob = token("gob", { name: "Goblin", x: 5, y: 3 });
  state.encounter = {
    rev: 0,
    round: 1,
    activeEntryId: null,
    entries: [entry("e-mor", { tokenId: "mor", value: 20 }), entry("e-gob", { tokenId: "gob", value: 15 }), entry("e-wre", { tokenId: "wre", value: 10 })],
  };
  change(state);
  return state;
}

/** End turn as this page's own button sends it. */
const endTurn = (page: Page): ClientOp => turnOp("encounter.next", page.room.store.getState());

/** A table with Morgan's turn under way, Pat's page, Wren's player's and the DM's. */
function started(change?: (state: RoomState) => void) {
  const pat = new Page(P1);
  const other = new Page(P2);
  const dm = new Page(DM);
  const table = new FanoutTable(fight(change), [pat, other, dm]);
  assert.equal(table.play(DM, NEXT), "ok");
  assert.equal(table.state.encounter!.activeEntryId, "e-mor");
  assert.equal(pat.acting, "e-mor");
  return { table, pat, other, dm };
}

describe("a player's turn that ended", () => {
  test("is told once to its player, by the DM's Next, their own End turn and a press on another of their devices", () => {
    for (const how of ["the DM's Next", "End turn"] as const) {
      const { table, pat, other, dm } = started();
      const second = new Page(P1);
      table.connect(second);
      const answer: string = how === "End turn" ? table.play(P1, endTurn(pat)) : table.play(DM, NEXT);
      assert.equal(answer, "ok", how);
      assert.equal(table.state.encounter!.activeEntryId, "e-gob", how);
      assert.deepEqual(pat.notices, [OVER], how);
      assert.deepEqual(second.notices, [OVER], `${how}, on the other device`);
      assert.deepEqual(other.notices, [], `${how}, to another player`);
      assert.deepEqual(dm.notices, [], `${how}, to the DM`);
      table.play(DM, NEXT);
      assert.deepEqual(other.notices, [], "Wren's turn begins");
      table.play(DM, NEXT);
      assert.deepEqual(other.notices, ["Wren's turn is over."], "each player's own");
      assert.deepEqual(second.standing, [], "Morgan acts again");
    }
  });

  test("an End turn that crosses the DM's Next is one notice, and the late press moves nothing", () => {
    const { table, pat } = started();
    const late = endTurn(pat);
    table.play(DM, NEXT);
    table.play(P1, late);
    assert.equal(table.state.encounter!.activeEntryId, "e-gob");
    assert.deepEqual(pat.notices, [OVER]);
  });

  const farAway = (state: RoomState) => {
    state.tokens.gob = { ...state.tokens.gob!, x: 30, y: 20 };
  };
  const unseen: [string, (state: RoomState) => void][] = [
    ["a row the DM hid", (s) => (s.encounter!.entries[1]!.hidden = true)],
    ["a hidden token", (s) => (s.tokens.gob!.visibility = "dm")],
    [
      "a goblin under fog",
      (s) => {
        s.scenes.s1!.fogEnabled = true;
        reveal(s, "s1", { x: 0, y: 0, w: 5, h: 6 });
      },
    ],
    [
      "one out of the party's sight",
      (s) => {
        s.scenes.s1!.vision = { on: true, light: "dark" };
        farAway(s);
      },
    ],
    [
      "one only Wren sees",
      (s) => {
        s.scenes.s1!.vision = { on: true, light: "dark", perPlayer: true };
        s.holders.s1 = { sceneId: "s1", rev: 0, entries: [{ memberId: "p1", on: true }, { memberId: "p2", on: true }] };
        farAway(s);
        s.tokens.wre = { ...s.tokens.wre!, x: 30, y: 21 };
      },
    ],
  ];

  test("says the same words whoever is next, and names no creature the player cannot see", () => {
    withCellVision(() => {
      const seen = started();
      seen.table.play(DM, NEXT);
      assert.equal(seen.pat.acting, "e-gob");
      for (const [what, hide] of unseen) {
        const { table, pat, other } = started((s) => {
          s.meta.settings.revealHiddenOnTurn = false;
          hide(s);
        });
        const lines = pat.room.store.getState().confirmed!.log.length;
        table.play(DM, NEXT);
        assert.equal(table.state.encounter!.activeEntryId, "e-gob", what);
        assert.equal(pat.acting, null, `${what} is not in Pat's copy`);
        assert.equal(pat.room.store.getState().confirmed!.log.length, lines, `${what} sends Pat no turn line`);
        assert.equal(other.acting, what === "one only Wren sees" ? "e-gob" : null, what);
        assert.deepEqual(pat.notices, seen.pat.notices, what);
        assert.deepEqual(pat.standing, seen.pat.standing, what);
      }
    });
  });

  test("says the same into a creature on a floor players do not see", () => {
    const state = tower();
    state.tokens.gob = token("gob", { sceneId: UPPER, name: "Goblin" });
    state.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e-thorn", { tokenId: "thorn", value: 20 }), entry("e-gob", { tokenId: "gob", value: 15 })] };
    assert.equal(state.meta.playerSceneId, TOWER);
    const pat = new Page(P1);
    const table = new FanoutTable(state, [pat]);
    table.play(DM, NEXT);
    table.play(DM, NEXT);
    assert.equal(table.state.encounter!.activeEntryId, "e-gob");
    assert.equal(pat.acting, null);
    assert.deepEqual(pat.notices, ["Thorn's turn is over."]);
  });

  test("is told again for the same round after a Previous, which itself is no end of a turn and takes a false notice away", () => {
    const { table, pat } = started();
    table.play(DM, NEXT);
    assert.deepEqual(pat.standing, [OVER]);
    table.play(DM, PREVIOUS);
    assert.equal(pat.acting, "e-mor");
    assert.deepEqual(pat.standing, [], "Morgan acts, so the notice would be false");
    table.play(DM, NEXT);
    assert.deepEqual(pat.notices, [OVER, OVER]);
    assert.deepEqual(pat.standing, [OVER]);
  });

  test("a Previous that takes the turn away from Morgan is silent, whoever it goes back to", () => {
    for (const hidden of [false, true]) {
      const { table, pat } = started((s) => {
        s.meta.settings.revealHiddenOnTurn = false;
        s.encounter!.entries[0]!.value = 5;
        s.encounter!.entries[1]!.hidden = hidden;
        s.encounter!.entries[2]!.value = 1;
        s.encounter!.activeEntryId = "e-gob";
      });
      table.play(DM, PREVIOUS);
      assert.equal(table.state.encounter!.activeEntryId, "e-gob");
      assert.equal(pat.acting, hidden ? null : "e-gob");
      assert.deepEqual(pat.notices, [], hidden ? "back to a hidden goblin" : "back to the goblin");
    }
  });

  test("the newest of several presses in one message decides", () => {
    const first = started();
    first.table.play(DM, NEXT);
    first.table.play(DM, NEXT);
    first.table.play(DM, NEXT);
    first.pat.notices = [];
    first.table.batch((t) => t.play(DM, PREVIOUS), (t) => t.play(DM, NEXT), (t) => t.play(DM, NEXT));
    assert.equal(first.pat.acting, "e-gob");
    assert.deepEqual(first.pat.notices, [OVER], "taken back, begun again and ended");
    const second = started();
    second.table.play(DM, NEXT);
    second.table.play(DM, NEXT);
    second.table.play(DM, NEXT);
    second.pat.notices = [];
    second.table.batch((t) => t.play(DM, NEXT), (t) => t.play(DM, PREVIOUS), (t) => t.play(DM, PREVIOUS));
    assert.equal(second.pat.acting, "e-wre");
    assert.deepEqual(second.pat.notices, [], "ended, taken up again and taken back");
  });

  test("a Next that brings Morgan's own next turn leaves no notice standing", () => {
    const { table, pat } = started((s) => (s.encounter!.entries = [s.encounter!.entries[0]!]));
    table.play(DM, NEXT);
    assert.equal(table.state.encounter!.round, 2);
    assert.equal(pat.acting, "e-mor");
    assert.deepEqual(pat.notices, []);
  });

  test("the DM's Undo of the Next that began it ends it too", () => {
    const state = fight((s) => (s.encounter!.entries[1]!.value = 25));
    const pat = new Page(P1);
    const table = new FanoutTable(state, [pat]);
    table.play(DM, NEXT);
    table.play(DM, NEXT);
    assert.equal(pat.acting, "e-mor");
    assert.equal(table.undo(DM), "ok");
    assert.equal(pat.acting, "e-gob");
    assert.deepEqual(pat.notices, [OVER]);
  });
});

describe("no notice", () => {
  test("for a row or a token the DM hides in the middle of its turn, which goes on", () => {
    for (const [op, kept] of [
      [{ t: "encounter.update", entryId: "e-mor", patch: { hidden: true } }, false],
      [{ t: "token.update", tokenId: "mor", patch: { visibility: "dm" } }, true],
    ] satisfies [ClientOp, boolean][]) {
      const { table, pat } = started();
      assert.equal(table.play(DM, op), "ok", op.t);
      assert.equal(table.state.encounter!.activeEntryId, "e-mor");
      assert.equal(pat.room.store.getState().confirmed!.encounter!.entries.some((e) => e.id === "e-mor"), kept, op.t);
      assert.deepEqual(pat.notices, [], op.t);
    }
  });

  test("for a creature taken out of the fight in its turn, whether the next one is seen or not", () => {
    for (const hidden of [false, true]) {
      const { table, pat } = started((s) => {
        s.meta.settings.revealHiddenOnTurn = false;
        s.encounter!.entries[1]!.hidden = hidden;
      });
      assert.equal(table.play(DM, { t: "encounter.remove", entryIds: ["e-mor"] }), "ok");
      assert.equal(pat.acting, hidden ? null : "e-gob");
      assert.deepEqual(pat.notices, [], hidden ? "the next unseen" : "the next seen");
    }
  });

  test("for the last row taken out, which leaves a fight not started", () => {
    const { table, pat } = started((s) => (s.encounter!.entries = [s.encounter!.entries[0]!]));
    assert.equal(table.play(DM, { t: "encounter.remove", entryIds: ["e-mor"] }), "ok");
    assert.ok(table.state.encounter);
    assert.equal(table.state.encounter.activeEntryId, null);
    assert.deepEqual(pat.notices, []);
  });

  test("for the fight's end, a blackout, a value or a notice's page opened late", () => {
    const over = started();
    over.table.play(DM, { t: "encounter.end" });
    assert.deepEqual(over.pat.notices, [], "the fight's end");
    const dark = started();
    dark.table.play(DM, { t: "view.blackout", blackout: true });
    dark.table.play(DM, NEXT);
    dark.table.play(DM, { t: "view.blackout", blackout: false });
    assert.equal(dark.pat.acting, "e-gob");
    assert.deepEqual(dark.pat.notices, [], "a turn that ended behind the pause screen");
    const value = started();
    value.table.play(DM, { t: "encounter.setValue", entryId: "e-mor", value: 3 });
    assert.deepEqual(value.pat.notices, [], "a changed value");
    const late = started();
    late.pat.unwatch();
    late.table.play(DM, NEXT);
    late.pat.watch();
    assert.deepEqual(late.pat.notices, [], "a turn over before the page watched");
    late.pat.unwatch();
    late.table.play(DM, PREVIOUS);
    late.pat.watch();
    late.table.play(DM, NEXT);
    assert.deepEqual(late.pat.notices, [OVER], "the turn under way as it began to watch");
  });

  test("for a turn that ended while the page was offline, and one stands down when a snapshot brings the row back", () => {
    const { table, pat } = started();
    table.table.play(DM, NEXT);
    table.connect(pat);
    assert.equal(pat.acting, "e-gob");
    assert.deepEqual(pat.notices, []);
    table.play(DM, PREVIOUS);
    table.play(DM, NEXT);
    assert.deepEqual(pat.standing, [OVER]);
    table.table.play(DM, PREVIOUS);
    table.connect(pat);
    assert.equal(pat.acting, "e-mor");
    assert.deepEqual(pat.standing, []);
  });

  test("where nothing is confirmed, as in the DM's view as a player, or the member changed", () => {
    const { table, pat } = started();
    const before = pat.room.store.getState();
    table.play(DM, NEXT);
    const after = pat.room.store.getState();
    const live = createTurnOver();
    live.read(before);
    assert.equal(live.read(after).over?.text, OVER, "the two states tell of the turn");
    const preview = createTurnOver();
    preview.read({ ...before, confirmed: null });
    assert.deepEqual(preview.read({ ...after, confirmed: null }), { over: null, acting: null });
    const dm = createTurnOver();
    const asDm = { memberId: "p1", role: "dm" } as const;
    dm.read({ ...before, you: asDm });
    assert.deepEqual(dm.read({ ...after, you: asDm }), { over: null, acting: null }, "a DM who plays a creature moves the turn themselves");
    const member = createTurnOver();
    member.read(before);
    assert.equal(member.read({ ...after, you: P2 }).over, null);
  });
});
