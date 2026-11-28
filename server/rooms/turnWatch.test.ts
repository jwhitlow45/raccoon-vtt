import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Encounter, RoomState } from "#shared/model.ts";
import { character, deepClone, entry, room, token } from "#shared/testutil.ts";
import { TURN_DEADLINE_MS, TURN_GRACE_MS, TurnWatch } from "./turnWatch.ts";
import { FakeTimers, recordingSink, T0 } from "./turnWatchTesting.ts";

/**
 * The room's turn watch (docs/design/design-v1-turn-alerts.md 4.5): when a
 * player's turn alerts, the 5 s grace, `turnSeen`, the turn generation and
 * `still()`, on a clock and timers the test moves.
 */

function fight(entries: Encounter["entries"], activeEntryId: string | null, round = 1): Encounter {
  return { rev: 0, round, activeEntryId, entries };
}

/** Bree (p1) with her wolf companion, Cara (p2), and a goblin the DM runs, the goblin acting. */
function table(): RoomState {
  const state = room({ meta: { ...room().meta, name: "Curse of Strahd" } });
  state.characters.bree = character("bree", { ownerIds: ["p1"], name: "Bree" });
  state.characters.cara = character("cara", { ownerIds: ["p2"], name: "Cara" });
  state.tokens.bree = token("bree", { kind: "pc", name: "Bree", disposition: "ally", actor: { ref: "bree" } });
  state.tokens.wolf = token("wolf", { kind: "npc", name: "Wolf", disposition: "ally", companion: { of: "bree", turn: "own" }, ownerIds: ["p1"], x: 4 });
  state.tokens.cara = token("cara", { kind: "pc", name: "Cara", disposition: "ally", actor: { ref: "cara" }, x: 5 });
  state.tokens.gob = token("gob", { x: 8, y: 8 });
  state.encounter = fight(
    [
      entry("e-gob", { tokenId: "gob", value: 20, tieOrder: 0 }),
      entry("e-bree", { tokenId: "bree", value: 15, tieOrder: 1 }),
      entry("e-wolf", { tokenId: "wolf", value: 14, tieOrder: 2 }),
      entry("e-cara", { tokenId: "cara", value: 10, tieOrder: 3 }),
    ],
    "e-gob",
  );
  return state;
}

function acting(state: RoomState, entryId: string, round = state.encounter!.round): RoomState {
  const next = deepClone(state);
  next.encounter!.activeEntryId = entryId;
  next.encounter!.round = round;
  return next;
}

function changed(state: RoomState, edit: (s: RoomState) => void): RoomState {
  const next = deepClone(state);
  edit(next);
  return next;
}

function watch(loaded: RoomState) {
  const timers = new FakeTimers();
  const sink = recordingSink();
  const warnings: string[] = [];
  const w = new TurnWatch({ roomId: "K7QHMXA2", sink, now: () => timers.now, log: { warn: (_o, message) => void warnings.push(message) }, timers }, loaded);
  return { w, timers, sink, warnings };
}

describe("when a turn alerts", () => {
  test("the grace and the deadline are fixed numbers, so their timing tells nothing about the room (design 3)", () => {
    assert.deepEqual([TURN_GRACE_MS, TURN_DEADLINE_MS], [5_000, 30_000]);
  });

  test("Next to Bree alerts her once, after the 5 s grace, with the room's name, the generation and a 30 s deadline", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    timers.advance(TURN_GRACE_MS - 1);
    assert.equal(sink.sent.length, 0, "nothing within the grace");
    timers.advance(1);
    assert.equal(sink.sent.length, 1);
    assert.deepEqual(sink.sent[0]!.alert, { roomId: "K7QHMXA2", memberId: "p1", roomName: "Curse of Strahd", turn: w.generation, deadline: T0 + TURN_GRACE_MS + TURN_DEADLINE_MS });
    assert.equal(w.generation, 1);
    assert.equal(sink.sent[0]!.still(), true);
    timers.advance(60_000);
    assert.equal(sink.sent.length, 1, "one alert a turn");
  });

  test("the room's name is read when the alert goes, so a rename in the grace is the one sent", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const bree = acting(start, "e-bree");
    w.commit(bree);
    w.commit(changed(bree, (s) => (s.meta.name = "Tomb of Annihilation")));
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent[0]!.alert.roomName, "Tomb of Annihilation");
  });

  test("a room loaded on Bree's turn sends nothing, then a later turn of hers alerts", () => {
    const { w, timers, sink } = watch(acting(table(), "e-bree"));
    assert.equal(timers.pending, 0, "the load starts no timer");
    w.commit(changed(acting(table(), "e-bree"), (s) => (s.tokens.gob!.x = 9)));
    timers.advance(60_000);
    assert.equal(sink.sent.length, 0);
    w.commit(acting(table(), "e-cara"));
    w.commit(acting(table(), "e-bree", 2));
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 1);
  });

  test("a commit that leaves the mark alone keeps the generation and the grace already running", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const bree = acting(start, "e-bree");
    w.commit(bree);
    timers.advance(3_000);
    w.commit(changed(bree, (s) => (s.tokens.gob!.x = 9)));
    assert.equal(w.generation, 1);
    timers.advance(2_000);
    assert.equal(sink.sent.length, 1, "the grace ran from the turn's start");
  });

  test("Bree's character and then her companion acting in a row alert twice", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    timers.advance(TURN_GRACE_MS);
    w.commit(acting(start, "e-wolf"));
    timers.advance(TURN_GRACE_MS);
    assert.deepEqual(
      sink.sent.map((s) => s.alert.turn),
      [1, 2],
    );
    assert.equal(sink.sent[0]!.still(), false, "the character's alert is gone with its turn");
    assert.equal(sink.sent[1]!.still(), true);
  });

  test("a round wrapping back to Bree's row alerts again", () => {
    const start = acting(table(), "e-bree");
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree", 2));
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 1);
  });

  test("a row the DM runs, a DM who owns the row, and a fight that ends alert nobody", () => {
    const start = table();
    const { w, timers, sink } = watch(acting(start, "e-cara"));
    w.commit(start);
    w.commit(changed(acting(start, "e-bree"), (s) => (s.members.p1!.kind = "dm")));
    w.commit(changed(start, (s) => (s.encounter = null)));
    timers.advance(60_000);
    assert.equal(sink.sent.length, 0);
  });

  test("a character with two owners alerts each, and one's turnSeen leaves the other's alert", () => {
    const start = changed(table(), (s) => (s.characters.bree!.ownerIds = ["p1", "p2"]));
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    w.seen("p2", { round: 1, entry: "e-bree" });
    timers.advance(TURN_GRACE_MS);
    assert.deepEqual(
      sink.sent.map((s) => s.alert.memberId),
      ["p1"],
    );
  });

  test("the DM handing Bree the acting token alerts her", () => {
    const start = acting(table(), "e-gob");
    const { w, timers, sink } = watch(start);
    w.commit(changed(start, (s) => (s.tokens.gob!.ownerIds = ["p1"])));
    timers.advance(TURN_GRACE_MS);
    assert.deepEqual(
      sink.sent.map((s) => [s.alert.memberId, s.alert.turn]),
      [["p1", 0]],
    );
  });
});

describe("what the strip shows decides (D-261128-261)", () => {
  test("a hidden row alerts nobody until the DM shows it", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const hidden = changed(acting(start, "e-bree"), (s) => (s.encounter!.entries[1]!.hidden = true));
    w.commit(hidden);
    timers.advance(60_000);
    assert.equal(sink.sent.length, 0);
    w.commit(changed(hidden, (s) => (s.encounter!.entries[1]!.hidden = false)));
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 1);
  });

  test("a turn that starts behind a blackout alerts once the blackout lifts", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const dark = changed(acting(start, "e-bree"), (s) => (s.meta.view.blackout = true));
    w.commit(dark);
    timers.advance(60_000);
    assert.equal(sink.sent.length, 0);
    w.commit(changed(dark, (s) => (s.meta.view.blackout = false)));
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 1);
  });

  test("a turn on another scene alerts once the party moves to it", () => {
    const start = changed(table(), (s) => (s.tokens.bree!.sceneId = "s2"));
    const { w, timers, sink } = watch(start);
    const away = acting(start, "e-bree");
    w.commit(away);
    timers.advance(60_000);
    assert.equal(sink.sent.length, 0);
    w.commit(changed(away, (s) => (s.meta.playerSceneId = "s2")));
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 1);
  });

  test("a blackout within the grace drops the alert, and its lift starts a grace of its own", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const bree = acting(start, "e-bree");
    w.commit(bree);
    timers.advance(2_000);
    w.commit(changed(bree, (s) => (s.meta.view.blackout = true)));
    timers.advance(10_000);
    assert.equal(sink.sent.length, 0);
    w.commit(bree);
    timers.advance(TURN_GRACE_MS - 1);
    assert.equal(sink.sent.length, 0);
    timers.advance(1);
    assert.equal(sink.sent.length, 1);
  });

  test("a sent alert's still() goes false once the row leaves the player's sight, and stays false when it comes back", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const bree = acting(start, "e-bree");
    w.commit(bree);
    timers.advance(TURN_GRACE_MS);
    const first = sink.sent[0]!.still;
    w.commit(changed(bree, (s) => (s.meta.view.blackout = true)));
    assert.equal(first(), false);
    w.commit(bree);
    assert.equal(first(), false, "the lift is a rise of its own");
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 2, "and alerts as the page's own notice fires again");
    assert.equal(sink.sent[1]!.still(), true);
  });

  test("losing the row, as a kick that removes the member does, drops a pending alert", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const bree = acting(start, "e-bree");
    w.commit(bree);
    w.commit(changed(bree, (s) => delete s.members.p1));
    timers.advance(60_000);
    assert.equal(sink.sent.length, 0);
  });
});

describe("turnSeen (D-261128-274, 278)", () => {
  test("a seen turn sends nothing, and a blackout toggled after it sends nothing new", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const bree = acting(start, "e-bree");
    w.commit(bree);
    timers.advance(1_000);
    w.seen("p1", { round: 1, entry: "e-bree" });
    w.commit(changed(bree, (s) => (s.meta.view.blackout = true)));
    w.commit(bree);
    timers.advance(60_000);
    assert.equal(sink.sent.length, 0);
  });

  test("turnSeen after the alert went makes its still() false", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    timers.advance(TURN_GRACE_MS);
    w.seen("p1", { round: 1, entry: "e-bree" });
    assert.equal(sink.sent[0]!.still(), false);
  });

  test("an unknown, an old, another round's and another member's turnSeen change nothing", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    w.seen("p1", { round: 1, entry: "e-nobody" });
    w.seen("p1", { round: 1, entry: "e-gob" });
    w.seen("p1", { round: 2, entry: "e-bree" });
    w.seen("p2", { round: 1, entry: "e-bree" });
    w.seen("dm1", { round: 1, entry: "e-bree" });
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 1);
    assert.equal(sink.sent[0]!.still(), true);
  });

  test("a turnSeen while the row is out of the player's sight counts for nothing, and the lift alerts", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    const dark = changed(acting(start, "e-bree"), (s) => (s.meta.view.blackout = true));
    w.commit(dark);
    w.seen("p1", { round: 1, entry: "e-bree" });
    w.commit(changed(dark, (s) => (s.meta.view.blackout = false)));
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 1);
  });

  test("seen lasts one generation: Next then Previous back to Bree alerts her again", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    w.seen("p1", { round: 1, entry: "e-bree" });
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 0);
    w.commit(acting(start, "e-wolf"));
    w.seen("p1", { round: 1, entry: "e-wolf" });
    w.commit(acting(start, "e-bree"));
    timers.advance(TURN_GRACE_MS);
    assert.deepEqual(
      sink.sent.map((s) => s.alert.turn),
      [3],
    );
  });

  test("a late turnSeen naming a mark a Previous brought back mutes the turn now current (D-261128-278)", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    w.commit(acting(start, "e-cara"));
    w.commit(acting(start, "e-bree"));
    w.seen("p1", { round: 1, entry: "e-bree" });
    timers.advance(TURN_GRACE_MS);
    assert.equal(sink.sent.length, 0);
  });
});

describe("the generation and still() (D-261128-270)", () => {
  test("Next and then Previous within the grace sends nothing for the creature passed over", () => {
    const start = acting(table(), "e-bree");
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-cara"));
    timers.advance(2_000);
    w.commit(start);
    timers.advance(60_000);
    assert.deepEqual(
      sink.sent.map((s) => s.alert.memberId),
      ["p1"],
      "Cara gets nothing, and Bree, back on her turn, is alerted as her page would be",
    );
  });

  test("an alert queued for a turn that went A, B, A finds its generation gone", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    timers.advance(TURN_GRACE_MS);
    const first = sink.sent[0]!.still;
    w.commit(acting(start, "e-cara"));
    w.commit(acting(start, "e-bree"));
    assert.equal(first(), false, "the same (round, row) again is a new generation");
    timers.advance(TURN_GRACE_MS);
    assert.deepEqual(
      sink.sent.map((s) => [s.alert.memberId, s.alert.turn]),
      [
        ["p1", 1],
        ["p1", 3],
      ],
      "Cara's turn passed within its grace, and Bree's new one alerts again",
    );
    assert.equal(sink.sent[1]!.still(), true);
    assert.equal(first(), false);
  });

  test("close stops every timer and makes every still() false", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    timers.advance(TURN_GRACE_MS);
    w.commit(acting(start, "e-cara"));
    w.close();
    timers.advance(60_000);
    assert.equal(sink.sent.length, 1);
    assert.equal(sink.sent[0]!.still(), false);
    w.commit(acting(start, "e-bree"));
    w.seen("p1", { round: 1, entry: "e-bree" });
    timers.advance(60_000);
    assert.equal(sink.sent.length, 1, "a closed watch takes no commit");
    assert.equal(timers.pending, 0);
  });

  test("a closed watch's still() stays false for an alert handed out in its last generation", () => {
    const start = table();
    const { w, timers, sink } = watch(start);
    w.commit(acting(start, "e-bree"));
    timers.advance(TURN_GRACE_MS);
    w.close();
    assert.equal(sink.sent[0]!.still(), false);
  });
});

describe("failures stay in the watch", () => {
  test("a sink that throws is logged and the room goes on", () => {
    const start = table();
    const timers = new FakeTimers();
    const warnings: string[] = [];
    const w = new TurnWatch(
      {
        roomId: "K7QHMXA2",
        sink: {
          turn() {
            throw new Error("sender down");
          },
        },
        now: () => timers.now,
        log: { warn: (_o, message) => void warnings.push(message) },
        timers,
      },
      start,
    );
    w.commit(acting(start, "e-bree"));
    timers.advance(TURN_GRACE_MS);
    assert.deepEqual(warnings, ["turn alert hand-off failed"]);
  });

  test("a commit the watch cannot read is logged, never thrown into the commit", () => {
    const start = table();
    const { w, warnings } = watch(start);
    const broken = changed(acting(start, "e-bree"), (s) => ((s as { members: unknown }).members = null));
    assert.doesNotThrow(() => w.commit(broken));
    assert.deepEqual(warnings, ["turn alert watch failed"]);
  });
});
