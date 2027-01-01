import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { PRESS_CHANGED, pressValue } from "#shared/presses.ts";
import type { Op } from "#shared/protocol.ts";
import { member, room as roomOf, scene, token } from "#shared/testutil.ts";
import { liveIsFresh, Room } from "./numberingTesting.ts";
import { ScopeClient } from "./undoScopeTesting.ts";

/** Presses that name what they were pressed on, from two DM devices (docs/design/design-v1-one-roll-once.md 2). */

async function table(t: TestContext) {
  const state = roomOf({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1", { name: "One" }), s2: scene("s2", { name: "Two", order: 1, fogEnabled: true }), s3: scene("s3", { name: "Three", order: 2 }) },
    tokens: { g1: token("g1", { sceneId: "s2", x: 2, y: 2 }), here: token("here", { x: 1, y: 1 }) },
  });
  const room = new Room(t, "one", state);
  await room.load();
  await room.apply("dm", { t: "view.blackout", blackout: true } as Op);
  const page = await ScopeClient.open(room.actor, room.member("dm2"), "dm", undefined, true, true);
  const show = (): Op => ({ t: "room.setPlayerScene", sceneId: "s2", lift: true, expect: pressValue(room.state, { t: "room.setPlayerScene", sceneId: "s2" })! }) as Op;
  return { room, page, show, depth: () => page.history().play.undo.depth };
}

describe("a press from a second device", () => {
  test("Show players moves and lifts in one step, and the same Show again is taken with nothing changed and no step", async (t) => {
    const { room, page, show, depth } = await table(t);
    const op = show();
    const first = await page.apply(op);
    assert.deepEqual(first.ackDetails, [{ n: page.n, scope: "play", changed: true, recorded: true }]);
    await room.settle();
    assert.deepEqual([room.state.meta.playerSceneId, room.state.meta.view.blackout, depth()], ["s2", false, 1]);
    liveIsFresh(room, "p1", "the players are on the new map, and see it");
    const stored = room.db.stored.length;
    const again = await page.apply(op);
    assert.deepEqual(again.ackDetails, [{ n: page.n, scope: "play", changed: false, recorded: false }]);
    await room.settle();
    assert.equal(depth(), 1);
    assert.equal(room.db.stored.length, stored, "nothing is stored");
    await page.restore();
    await room.settle();
    assert.deepEqual([room.state.meta.playerSceneId, room.state.meta.view.blackout], ["s1", true]);
    liveIsFresh(room, "p1", "back behind the blackout");
  });

  test("a Show that another DM's move and change of fog overtook is refused, makes no step, and the screens stay black", async (t) => {
    const { room, page, show, depth } = await table(t);
    const op = show();
    await room.apply("dm", { t: "room.setPlayerScene", sceneId: "s2" } as Op);
    await room.apply("dm", { t: "scene.update", sceneId: "s2", patch: { fogEnabled: false } } as Op);
    const before = JSON.stringify(room.state);
    const late = await page.send(op);
    assert.deepEqual(late.rejects, [{ n: page.n, code: "invalid", message: PRESS_CHANGED["room.setPlayerScene"] }]);
    await room.settle();
    assert.equal(JSON.stringify(room.state), before);
    assert.equal(depth(), 0);
  });

  test("an end for a fight that is over is nothing to do, and one for a fight that another replaced is refused", async (t) => {
    const { room, page } = await table(t);
    const start = { t: "encounter.start", entries: [] } as unknown as Op;
    await room.apply("dm", start);
    const end = { t: "encounter.end", expect: pressValue(room.state, { t: "encounter.end" })! } as Op;
    await room.apply("dm", end);
    assert.deepEqual((await page.apply(end)).ackDetails, [{ n: page.n, scope: "play", changed: false, recorded: false }]);
    await room.apply("dm", start);
    assert.equal((await page.send(end)).rejects?.[0]?.message, PRESS_CHANGED["encounter.end"]);
    await room.settle();
    assert.ok(room.state.encounter);
  });
});
