import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PRESS_AGAIN_MS, RISEN_MS } from "../../lib/pressAgain.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { RoomView } from "../../state/types.ts";

const { RoomScope } = await import("../../state/scope.ts");
const { pressTurn, turnCameUp, turnShown } = await import("./turnPress.ts");

/** A fight of a, b, c and d whose server answers when told to, and moves the turn only for the press that names it. */
function fight() {
  const order = ["a", "b", "c", "d"];
  const state = { view: { encounter: { rev: 0, round: 1, activeEntryId: null as string | null, entries: [] } }, pending: [] as { n: number; op: ClientOp; onAnswer?: (answer: string) => void }[] };
  let n = 0;
  let takes = true;
  const room = {
    scope: new RoomScope(),
    getState: () => state as unknown as RoomView,
    actions: {
      dispatch(op: unknown, options?: { onAnswer?: (answer: string) => void }) {
        if (!takes) return null;
        state.pending = [...state.pending, { n: ++n, op: op as ClientOp, onAnswer: options?.onAnswer }];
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
    /** The server refuses what waits. */
    refuses() {
      for (const { onAnswer } of state.pending) onAnswer?.("refused");
      state.pending = [];
    },
    /** The page draws the turn it was told of, at `at`. */
    shows: (at: number) => turnCameUp(room.scope, turnShown(state as unknown as RoomView), at),
    /** Another device hands the turn to `entry`. */
    handedOn(entry: string | null, round = state.view.encounter.round) {
      state.view = { encounter: { ...state.view.encounter, activeEntryId: entry, round } };
    },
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

  test("a turn that another device began takes no press for half a second, on End turn and Next as on Previous", () => {
    const f = fight();
    f.shows(0);
    f.handedOn("a");
    f.shows(1000);
    f.handedOn("b");
    f.shows(5000);
    assert.equal(f.answered("encounter.next", 5000 + RISEN_MS - 1), null, "End turn was on its way to the turn before");
    assert.equal(f.answered("encounter.prev", 5000 + RISEN_MS - 1), null);
    assert.equal(f.answered("encounter.next", 4990), null, "nor one made just before the page drew it");
    assert.equal(f.turn(), "b");
    f.answered("encounter.next", 5000 + RISEN_MS);
    assert.equal(f.turn(), "c");
  });

  test("the same creature's turn in the next round is another turn", () => {
    const f = fight();
    f.handedOn("a", 1);
    f.shows(0);
    f.handedOn("a", 2);
    f.shows(3000);
    assert.equal(f.answered("encounter.next", 3100), null);
  });

  test("a turn that a press here began takes the next press after the double tap's half second, however late the page drew it", () => {
    const f = fight();
    f.shows(0);
    f.answered("encounter.next", 1000);
    f.shows(1400);
    assert.notEqual(f.answered("encounter.next", 1000 + PRESS_AGAIN_MS), null);
    assert.equal(f.turn(), "b");
  });

  test("a turn that somebody else began from the one a press here ended before is news again", () => {
    const f = fight();
    f.handedOn("a");
    f.shows(0);
    f.answered("encounter.next", 1000);
    f.shows(1050);
    assert.equal(f.turn(), "b");
    f.handedOn("a");
    f.shows(5000);
    f.handedOn("b");
    f.shows(9000);
    assert.equal(f.answered("encounter.next", 9100), null, "b's turn is 100 ms old and began elsewhere");
    assert.equal(f.turn(), "b");
    assert.notEqual(f.answered("encounter.next", 9000 + RISEN_MS), null);
    assert.equal(f.turn(), "c");
    f.shows(9000 + RISEN_MS + 50);
    f.answered("encounter.prev", 9000 + RISEN_MS + 100);
    assert.equal(f.turn(), "b", "and a press here begins one of its own again");
  });

  test("a press the server refused moved no turn, so the next one that somebody else begins is news", () => {
    const f = fight();
    f.handedOn("a");
    f.shows(0);
    f.press("encounter.next", 1000);
    f.refuses();
    f.handedOn("b");
    f.shows(5000);
    assert.equal(f.answered("encounter.next", 5100), null);
    assert.equal(f.turn(), "b");
  });

  test("the first look at a running fight, and a fight that has just come up, hold no press off", () => {
    const running = fight();
    running.handedOn("a");
    running.shows(1000);
    assert.notEqual(running.answered("encounter.next", 1010), null);
    const scope = new RoomScope();
    turnCameUp(scope, null, 0);
    turnCameUp(scope, "1|", 2000);
    const start = { scope, getState: () => ({ view: { encounter: { rev: 0, round: 1, activeEntryId: null, entries: [] } }, pending: [] }), actions: { dispatch: () => 1 } };
    assert.equal(pressTurn(start as never, "encounter.next", 2010), 1);
  });
});
