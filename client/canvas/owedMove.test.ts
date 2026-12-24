import assert from "node:assert/strict";
import { test } from "node:test";
import { rng } from "#shared/testutil.ts";
import { OwedMove } from "./owedMove.ts";

const setup = () => {
  const owed = new OwedMove<string>();
  const ran: string[] = [];
  const move = (sceneId: string, name: string) => owed.ask({ sceneId, run: (now) => void ran.push(`${name}@${now}`) });
  return { owed, ran, move };
};

test("a move runs once, on what the canvas knows as it runs", () => {
  const { owed, ran, move } = setup();
  move("s1", "find");
  assert.equal(owed.owed, true);
  owed.run("s1", () => "now");
  owed.run("s1", () => "later");
  assert.deepEqual(ran, ["find@now"]);
  assert.equal(owed.owed, false);
});

test("a move waits while the map cannot be framed, and runs once it can", () => {
  const { owed, ran, move } = setup();
  move("s1", "find");
  owed.run("s1", () => null);
  assert.equal(owed.owed, true);
  owed.run("s1", () => "clear");
  assert.deepEqual(ran, ["find@clear"]);
});

test("the last move asked for is the one that runs", () => {
  const { owed, ran, move } = setup();
  move("s1", "turn");
  move("s1", "find");
  owed.run("s1", () => "now");
  assert.deepEqual(ran, ["find@now"]);
});

test("the viewer's own pan ends a move that waits, and so does another scene, but a switch to its own scene keeps it", () => {
  const { owed, ran, move } = setup();
  move("s1", "find");
  owed.press();
  owed.gesture(true);
  owed.lift();
  owed.run("s1", () => "now");
  move("s1", "find");
  owed.shows("s2");
  owed.run("s1", () => "now");
  move("s1", "find");
  owed.run("s2", () => "now");
  owed.run("s1", () => "now");
  assert.deepEqual(ran, []);
  move("s2", "row");
  owed.shows("s2");
  owed.run("s2", () => "now");
  assert.deepEqual(ran, ["row@now"]);
});

test("a move that asks for another as it runs leaves that one owed", () => {
  const { owed, ran, move } = setup();
  owed.ask({ sceneId: "s1", run: () => move("s1", "second") });
  owed.run("s1", () => "now");
  assert.equal(owed.owed, true);
  owed.run("s1", () => "now");
  assert.deepEqual(ran, ["second@now"]);
});

test("a move asked for under a press runs as it lifts, and not at all once that press has moved the map", () => {
  const { owed, ran, move } = setup();
  owed.press();
  move("s1", "look here");
  owed.run("s1", () => "pressed");
  assert.deepEqual(ran, []);
  owed.lift();
  owed.run("s1", () => "lifted");
  assert.deepEqual(ran, ["look here@lifted"]);
  owed.press();
  owed.gesture(true);
  move("s1", "look here again");
  owed.lift();
  owed.run("s1", () => "lifted");
  assert.deepEqual(ran, ["look here@lifted"]);
  // The next press starts anew.
  owed.press();
  move("s1", "turn");
  owed.lift();
  owed.run("s1", () => "lifted");
  assert.deepEqual(ran, ["look here@lifted", "turn@lifted"]);
});

test("a press ends a window's own clearing move, and leaves the others to its lift", () => {
  const { owed, ran, move } = setup();
  owed.ask({ sceneId: "s1", endsAtPress: true, run: () => void ran.push("clear the window") });
  owed.press();
  owed.lift();
  owed.run("s1", () => "lifted");
  move("s1", "turn");
  owed.press();
  owed.press();
  owed.lift();
  owed.run("s1", () => "lifted");
  assert.deepEqual(ran, ["turn@lifted"]);
});

test("a token's drag ends the clearing move its own press asked for, and leaves a Look here to the lift", () => {
  const { owed, ran, move } = setup();
  owed.press();
  owed.ask({ sceneId: "s1", endsAtPress: true, run: () => void ran.push("clear the window") });
  owed.dragged();
  assert.equal(owed.owed, false);
  move("s1", "look here");
  owed.dragged();
  owed.lift();
  owed.run("s1", () => "lifted");
  assert.deepEqual(ran, ["look here@lifted"]);
});

/** Any order of presses, pans, a wheel's steps, scene changes and sheets: what runs is the last move asked for, on its own scene, unframed by nothing, once, never under a press or between a zoom's steps, and never after the viewer moved the map since. */
test("any order of asks, presses, pans, zooms, scene changes and full screens runs only the last ask still wanted, once, on its scene", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    const owed = new OwedMove<{ scene: string }>();
    let scene = "s1";
    let filled = false;
    let pressed = false;
    let moved = false;
    let stepping = false;
    let wanted: { id: number; sceneId: string } | null = null;
    const ran: number[] = [];
    const log: string[] = [];
    for (let i = 0; i < 40; i++) {
      const roll = r();
      if (roll < 0.35) {
        const sceneId = r() < 0.7 ? scene : r() < 0.5 ? "s1" : "s2";
        const heard = !(pressed && moved);
        if (heard) wanted = { id: i, sceneId };
        owed.ask({
          sceneId,
          run: (now) => {
            assert.deepEqual(wanted, { id: i, sceneId }, `seed ${seed}: ${log.join(" ")}`);
            assert.equal(now.scene, sceneId, `seed ${seed}: ${log.join(" ")}`);
            assert.equal(filled || pressed || stepping, false, `seed ${seed}: ${log.join(" ")}`);
            wanted = null;
            ran.push(i);
          },
        });
        log.push(`ask:${sceneId}`);
      } else if (roll < 0.45) {
        // The rest are at the zoom's limit, or against the map's edge.
        const moves = r() < 0.7;
        owed.gesture(moves);
        if (moves) {
          moved = pressed;
          wanted = null;
        }
        if (!pressed) stepping = true;
        log.push(`${pressed ? "pan" : "wheel"}${moves ? "" : ":held"}`);
      } else if (roll < 0.49) {
        owed.rests();
        stepping = false;
        log.push("rest");
      } else if (roll < 0.56) {
        pressed = !pressed;
        if (pressed) {
          owed.press();
          moved = false;
        } else owed.lift();
        log.push(pressed ? "press" : "lift");
      } else if (roll < 0.64) {
        scene = r() < 0.5 ? "s1" : "s2";
        owed.shows(scene);
        if (wanted?.sceneId !== scene) wanted = null;
        log.push(`scene:${scene}`);
      } else if (roll < 0.75) {
        filled = !filled;
        log.push(filled ? "fill" : "clear");
      } else {
        const due: number | null = wanted && wanted.sceneId === scene && !filled && !pressed && !stepping ? wanted.id : null;
        const before = ran.length;
        owed.run(scene, () => (filled ? null : { scene }));
        assert.deepEqual(ran.slice(before), due === null ? [] : [due], `seed ${seed}: ${log.join(" ")}`);
        if (wanted?.sceneId !== scene) wanted = null;
        log.push("run");
      }
      assert.deepEqual([owed.owed, owed.pressed], [wanted !== null, pressed], `seed ${seed}: ${log.join(" ")}`);
    }
  }
});

test("a move asked for in the middle of a wheel's zoom waits until the zoom has rested, and its next step ends it", () => {
  const { owed, ran, move } = setup();
  const step = () => owed.gesture(true);
  step();
  move("s1", "turn");
  owed.run("s1", () => "now");
  assert.deepEqual(ran, [], "the zoom may go on");
  step();
  owed.rests();
  owed.run("s1", () => "now");
  assert.deepEqual(ran, [], "it went on, so the map stays with the viewer");
  step();
  move("s1", "turn");
  owed.rests();
  owed.run("s1", () => "rested");
  assert.deepEqual(ran, ["turn@rested"]);
});

test("a wheel turned on at the zoom's limit, and a pan the map's edge stops, end no move: it runs once they have rested", () => {
  const { owed, ran, move } = setup();
  owed.gesture(true);
  move("s1", "look here");
  owed.gesture(false);
  owed.run("s1", () => "now");
  assert.deepEqual(ran, [], "the wheel still turns");
  owed.rests();
  owed.run("s1", () => "rested");
  assert.deepEqual(ran, ["look here@rested"]);
  move("s1", "turn");
  owed.press();
  owed.gesture(false);
  move("s1", "find");
  owed.lift();
  owed.run("s1", () => "lifted");
  assert.deepEqual(ran, ["look here@rested", "find@lifted"]);
});
