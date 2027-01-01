import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, Viewer } from "./model.ts";
import { canApply } from "./permissions.ts";
import { PRESS_CHANGED, pressStands, pressValue, type PressOp, type PressRoom, type PressTarget } from "./presses.ts";
import { projectState } from "./project.ts";
import { clientOpSchema, type Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { apply, DM, env, P1, refused, room, scene, token } from "./testutil.ts";

/** Presses that name what they were pressed on (docs/design/design-v1-one-roll-once.md 2). */

const deps = { canUseAsset: () => true };
let seq = 100;
const run = (state: RoomState, ...ops: object[]): RoomState => ops.reduce((s: RoomState, op) => apply(s, op as Op, DM, ++seq), state);
const draft = (id: string, x: number) => ({ t: "fog.draft", sceneId: "s2", add: [{ id, mode: "reveal", shape: { kind: "rect", x, y: 0, w: 4, h: 4 } }] });
const clock = (id: string) => ({ t: "clock.start", id, at: 8 * 3_600, shown: true, calendar: { kind: "months", months: [{ name: "Month 1", days: 30 }], era: "AF" } });
const start = { t: "encounter.start", entries: [{ id: "e1", tokenId: "g1", value: 12 }] };
const floor = (id: string, beside = "s2") => ({ t: "scene.create", scene: { id, name: "Two", bounds: { w: 10, h: 10 } }, floor: { beside, side: "above" } });

/** Players on s1, a fogged s2 with a draft, a fight and a clock, all a DM who views s2 holds. */
function table(): RoomState {
  return run(room({ scenes: { s1: scene("s1", { name: "One" }), s2: scene("s2", { name: "Two", order: 1, fogEnabled: true }), s3: scene("s3", { name: "Three", order: 2 }) }, tokens: { g1: token("g1", { x: 2, y: 2 }) } }), start, clock("c1"), draft("f1", 0), { t: "view.blackout", blackout: true });
}

const TARGETS: Record<PressOp["t"], PressTarget> = {
  "room.setPlayerScene": { t: "room.setPlayerScene", sceneId: "s2" },
  "encounter.end": { t: "encounter.end" },
  "scene.delete": { t: "scene.delete", sceneId: "s2" },
  "fog.publish": { t: "fog.publish", sceneId: "s2" },
  "clock.stop": { t: "clock.stop" },
};
/** The press as a page that holds `held` makes it, its value included. */
function pressed(t: PressOp["t"], held: PressRoom, over: object = {}): PressOp {
  const value = pressValue(held, TARGETS[t]);
  return { ...TARGETS[t], ...(value === null ? {} : { expect: value }), ...over } as PressOp;
}
/** What the room answers a press: taken, nothing to do, or the refusal's words. */
function answer(state: RoomState, op: Op, who: Viewer = DM): { said: string; state: RoomState } {
  assert.ok(clientOpSchema.safeParse(op).success, JSON.stringify(op));
  if (who.role === "dm" && pressStands(state, op)) return { said: "nothing to do", state };
  const allowed = canApply(op, who, state, deps);
  if (!allowed.ok) return { said: allowed.message, state };
  const result = applyOp(state, op, who, env(++seq));
  return result.ok ? { said: "taken", state: result.state } : { said: result.message, state };
}

/** Each press, what another DM did meanwhile that it must not land on, and what they did that is none of its business. */
const CASES: [PressOp["t"], string, object[], object[]][] = [
  ["room.setPlayerScene", "the players moved on", [{ t: "room.setPlayerScene", sceneId: "s3" }], [draft("f2", 9)]],
  ["room.setPlayerScene", "the blackout was lifted", [{ t: "view.blackout", blackout: false }], [{ t: "scene.update", sceneId: "s3", patch: { fogEnabled: true } }]],
  ["room.setPlayerScene", "the fog there was switched off", [{ t: "scene.update", sceneId: "s2", patch: { fogEnabled: false } }], [{ t: "scene.update", sceneId: "s2", patch: { name: "Crypt" } }]],
  ["room.setPlayerScene", "party vision there was switched on", [{ t: "scene.update", sceneId: "s2", patch: { vision: { on: true, light: "bright" } } }], [{ t: "view.follow", follow: true }]],
  ["room.setPlayerScene", "a floor with no fog joined that map", [floor("up"), { t: "scene.update", sceneId: "up", patch: { fogEnabled: false } }], []],
  ["encounter.end", "the fight ended and another began", [{ t: "encounter.end" }, start], [{ t: "encounter.next" }, { t: "encounter.remove", entryIds: ["e1"] }]],
  ["scene.delete", "a floor was added", [floor("up")], [{ t: "scene.update", sceneId: "s2", patch: { name: "Crypt" } }, { t: "scene.reorder", order: ["s3", "s2", "s1"] }]],
  ["fog.publish", "one more edit", [draft("f2", 9)], [{ t: "scene.update", sceneId: "s2", patch: { name: "Crypt" } }]],
  ["fog.publish", "another draft of as many edits", [{ t: "fog.discard", sceneId: "s2" }, draft("f1", 9)], [{ t: "fog.discard", sceneId: "s2" }, draft("f7", 0)]],
  ["clock.stop", "the clock stopped and another runs", [{ t: "clock.stop" }, clock("c2")], [{ t: "clock.advance", by: 60 }, { t: "clock.update", shown: false }]],
];

describe("a press that names what it was pressed on", () => {
  for (const [t, what, meanwhile, beside] of CASES) {
    test(`${t}: refused once ${what}, with nothing changed, and taken after anything else`, () => {
      const held = table();
      const op = pressed(t, held);
      const now = run(held, ...meanwhile);
      const late = answer(now, op);
      assert.equal(late.said, PRESS_CHANGED[t]);
      assert.equal(late.state, now);
      assert.equal(answer(now, pressed(t, now)).said, "taken", "the next press, on what stands there");
      assert.equal(answer(run(held, ...beside), op).said, "taken");
      assert.equal(answer(now, TARGETS[t] as Op).said, "taken", "an older page says nothing and lands as it did");
      assert.equal(answer(now, op, P1).said, "only the DM can do that", "a player hears nothing of it");
    });
  }

  test("every DM's page works out what the room does, from its own copy", () => {
    const states = CASES.flatMap(([, , meanwhile, beside]) => [table(), run(table(), ...meanwhile), run(table(), ...beside)]);
    for (const state of states) {
      const page = (sceneId: string) => projectState(state, DM, { sceneId }) as unknown as PressRoom;
      for (const target of Object.values(TARGETS)) assert.equal(pressValue(page("s2"), target), pressValue(state, target), target.t);
      // All but a draft, which only the scene it is on shows, from any scene.
      for (const target of Object.values(TARGETS)) if (target.t !== "fog.publish") assert.equal(pressValue(page("s1"), target), pressValue(state, target), target.t);
    }
  });

  test("the same press from two devices is nothing to do the second time, and a reveal says there is nothing to publish", () => {
    for (const t of Object.keys(TARGETS) as PressOp["t"][]) {
      const held = table();
      const op = pressed(t, held);
      const first = answer(held, op);
      assert.equal(first.said, "taken", t);
      assert.equal(answer(first.state, op).said, t === "fog.publish" ? "nothing to publish" : "nothing to do", t);
    }
    const moved = run(table(), { t: "room.setPlayerScene", sceneId: "s2" });
    assert.equal(answer(moved, pressed("room.setPlayerScene", table())).said, "nothing to do", "the players are there, whoever moved them");
    assert.equal(answer(moved, pressed("room.setPlayerScene", table(), { lift: true })).said, PRESS_CHANGED["room.setPlayerScene"], "but behind a blackout a Show still has to lift");
    assert.notEqual(answer(moved, { t: "room.setPlayerScene", sceneId: "s2" } as Op).said, "nothing to do", "an older page's move is stored as before");
  });

  test("a fight from before it kept its start ends as it stands, and not once another one runs", () => {
    const { startSeq: _seq, ...old } = table().encounter!;
    const held: RoomState = { ...table(), encounter: old };
    const op = pressed("encounter.end", held);
    assert.equal(answer(held, op).said, "taken");
    assert.equal(answer(run(held, { t: "encounter.end" }, start), op).said, PRESS_CHANGED["encounter.end"]);
  });

  test("the players' own map is refused for that before anything else, and a scene that is gone is the move's to say", () => {
    const held = run(table(), { t: "room.setPlayerScene", sceneId: "s2" });
    const op = pressed("scene.delete", held);
    const now = run(held, floor("up"));
    assert.match(answer(now, op).said, /players/i);
    assert.notEqual(answer(now, op).said, PRESS_CHANGED["scene.delete"]);
    assert.equal(answer(now, { ...op, leavePlayers: true } as Op).said, PRESS_CHANGED["scene.delete"]);
    const gone = run(table(), { t: "scene.delete", sceneId: "s2" });
    assert.equal(answer(gone, pressed("room.setPlayerScene", table())).said, "scene is not here");
  });
});

describe("a move that lifts the blackout", () => {
  const show = (held: RoomState) => pressed("room.setPlayerScene", held, { lift: true });

  test("moves the players and ends the blackout in one write, which one Undo takes back whole", () => {
    const held = table();
    const result = applyOp(held, show(held), DM, env(++seq));
    assert.ok(result.ok);
    assert.deepEqual([result.state.meta.playerSceneId, result.state.meta.view.blackout], ["s2", false]);
    const back = applyOp(result.state, { t: "sys.restore", entries: result.inverse!, from: "undo" } as Op, DM, env(++seq));
    assert.ok(back.ok);
    assert.deepEqual([back.state.meta.playerSceneId, back.state.meta.view], ["s1", held.meta.view]);
    assert.equal(run(held, TARGETS["room.setPlayerScene"]).meta.view.blackout, true, "a plain move keeps it");
  });

  test("is refused whole while another DM has moved the players there and changed its fog, so their screens stay black", () => {
    const held = table();
    const now = run(held, { t: "room.setPlayerScene", sceneId: "s2" }, { t: "scene.update", sceneId: "s2", patch: { fogEnabled: false } });
    const late = answer(now, show(held));
    assert.equal(late.said, PRESS_CHANGED["room.setPlayerScene"]);
    assert.equal(late.state.meta.view.blackout, true);
    const next = answer(now, show(now));
    assert.deepEqual([next.said, next.state.meta.view.blackout], ["taken", false]);
  });

  test("an older page's lift, in an op of its own, keeps its guard", () => {
    const moved = run(table(), { t: "room.setPlayerScene", sceneId: "s3" });
    assert.equal(refused(moved, { t: "view.blackout", blackout: false, whilePlayersOn: "s2" } as Op).code, "invalid");
  });
});
