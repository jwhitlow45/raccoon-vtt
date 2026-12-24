import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { RoomView } from "../../state/types.ts";

const { RoomScope } = await import("../../state/scope.ts");
const { pressTurn } = await import("./turnPress.ts");

/** A fight of a, b, c and d whose server answers when told to, and moves the turn only for the press that names it. */
function fight() {
  const order = ["a", "b", "c", "d"];
  const state = { view: { encounter: { rev: 0, round: 1, activeEntryId: null as string | null, entries: [] } }, pending: [] as { n: number; op: ClientOp }[] };
  let n = 0;
  let takes = true;
  const room = {
    scope: new RoomScope(),
    getState: () => state as unknown as RoomView,
    actions: {
      dispatch(op: unknown) {
        if (!takes) return null;
        state.pending = [...state.pending, { n: ++n, op: op as ClientOp }];
        return n;
      },
    },
  };
  const answer = () => {
    for (const { op } of state.pending) {
      const { encounter } = state.view;
      if ((op.t !== "encounter.next" && op.t !== "encounter.prev") || op.from?.entry !== encounter.activeEntryId) continue;
      const at = encounter.activeEntryId === null ? -1 : order.indexOf(encounter.activeEntryId);
      state.view = { encounter: { ...encounter, activeEntryId: order[at + (op.t === "encounter.next" ? 1 : -1)] ?? null } };
    }
    state.pending = [];
  };
  return {
    turn: () => state.view.encounter.activeEntryId,
    press: (t: "encounter.next" | "encounter.prev", at: number) => pressTurn(room as never, t, at),
    /** A press the server answers at once. */
    answered(t: "encounter.next" | "encounter.prev", at: number) {
      const sent = pressTurn(room as never, t, at);
      answer();
      return sent;
    },
    answer,
    refuse: () => (takes = false),
    takeAgain: () => (takes = true),
  };
}

describe("a press on Start, Next, End turn or Previous", () => {
  test("a double tap whose first half is already answered moves one turn, at Start as at Next and Previous", () => {
    const f = fight();
    f.answered("encounter.next", 1000);
    assert.equal(f.answered("encounter.next", 1180), null, "nothing goes out for the second half");
    assert.equal(f.turn(), "a", "the first creature keeps its turn");
    f.answered("encounter.next", 3000);
    f.answered("encounter.next", 3000 + PRESS_AGAIN_MS - 1);
    assert.equal(f.turn(), "b");
    f.answered("encounter.prev", 5000);
    f.answered("encounter.prev", 5180);
    assert.equal(f.turn(), "a");
  });

  test("a press half a second after the one that moved the turn counts, and refused ones in between do not hold it off", () => {
    const f = fight();
    f.answered("encounter.next", 1000);
    f.answered("encounter.next", 1300);
    f.answered("encounter.next", 1000 + PRESS_AGAIN_MS);
    assert.equal(f.turn(), "b");
  });

  test("Previous right after Next is a change of mind, and so is Next after it", () => {
    const f = fight();
    f.answered("encounter.next", 1000);
    f.answered("encounter.next", 2000);
    f.answered("encounter.prev", 2200);
    assert.equal(f.turn(), "a");
    f.answered("encounter.next", 2400);
    assert.equal(f.turn(), "b");
  });

  test("on a slow line a second press names the waiting one's turn, and the half second runs from the press that moved it", () => {
    const f = fight();
    f.press("encounter.next", 1000);
    assert.notEqual(f.press("encounter.next", 1000 + PRESS_AGAIN_MS + 100), null);
    f.answer();
    assert.equal(f.turn(), "a", "the two moved one turn");
    f.answered("encounter.next", 1000 + PRESS_AGAIN_MS + 300);
    assert.equal(f.turn(), "b", "a third press is no double tap's half: the one before it moved nothing");
  });

  test("a press that went nowhere holds no other off", () => {
    const f = fight();
    f.refuse();
    assert.equal(f.answered("encounter.next", 1000), null);
    f.takeAgain();
    f.answered("encounter.next", 1100);
    assert.equal(f.turn(), "a");
  });
});
