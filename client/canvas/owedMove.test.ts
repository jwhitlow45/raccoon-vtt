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
  owed.drop();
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

/** Any order of presses, pans, scene changes and sheets: what runs is the last move asked for, on its own scene, unframed by nothing, once, and never after the viewer moved the map since. */
test("any order of asks, pans, scene changes and full screens runs only the last ask still wanted, once, on its scene", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    const owed = new OwedMove<{ scene: string }>();
    let scene = "s1";
    let filled = false;
    let wanted: { id: number; sceneId: string } | null = null;
    const ran: number[] = [];
    const log: string[] = [];
    for (let i = 0; i < 40; i++) {
      const roll = r();
      if (roll < 0.35) {
        const sceneId = r() < 0.7 ? scene : r() < 0.5 ? "s1" : "s2";
        wanted = { id: i, sceneId };
        owed.ask({
          sceneId,
          run: (now) => {
            assert.deepEqual(wanted, { id: i, sceneId }, `seed ${seed}: ${log.join(" ")}`);
            assert.equal(now.scene, sceneId, `seed ${seed}: ${log.join(" ")}`);
            assert.equal(filled, false, `seed ${seed}: ${log.join(" ")}`);
            wanted = null;
            ran.push(i);
          },
        });
        log.push(`ask:${sceneId}`);
      } else if (roll < 0.45) {
        owed.drop();
        wanted = null;
        log.push("pan");
      } else if (roll < 0.6) {
        scene = r() < 0.5 ? "s1" : "s2";
        owed.shows(scene);
        if (wanted?.sceneId !== scene) wanted = null;
        log.push(`scene:${scene}`);
      } else if (roll < 0.75) {
        filled = !filled;
        log.push(filled ? "fill" : "clear");
      } else {
        const due: number | null = wanted && wanted.sceneId === scene && !filled ? wanted.id : null;
        const before = ran.length;
        owed.run(scene, () => (filled ? null : { scene }));
        assert.deepEqual(ran.slice(before), due === null ? [] : [due], `seed ${seed}: ${log.join(" ")}`);
        if (wanted?.sceneId !== scene) wanted = null;
        log.push("run");
      }
      assert.equal(owed.owed, wanted !== null, `seed ${seed}: ${log.join(" ")}`);
    }
  }
});
