import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { scopeActor, scopeFixture } from "./undoScopeTesting.ts";

/**
 * Two DMs who change one thing at once, over the real actor: what stands
 * after both, what each is told, and what a player's page was sent on the
 * way.
 */

async function table(t: TestContext) {
  const f = scopeFixture();
  const at = { sceneId: f.sceneId, x: 2, y: 2 };
  f.state.pins.pin1 = { id: "pin1", rev: 0, ...at, label: "Secret door", color: "#ff0000", visibility: "all" };
  f.state.stamps.st1 = { id: "st1", rev: 0, ...at, art: { key: "barrel" }, w: 1, h: 1, rotation: 0, z: 0, visibility: "all" };
  const h = await scopeActor(t, f.state);
  const [a, b, player] = [await h.connect(f.dm), await h.connect(f.otherDm), await h.connect(f.player)];
  const state = (): RoomState => h.actor.committed.state;
  const pin = (patch: object): Op => {
    const { rev: _rev, ...shown } = { ...state().pins.pin1!, ...patch };
    return { t: "pin.put", pin: shown, only: Object.keys(patch) } as Op;
  };
  const turn = (patch: object): Op => {
    const { rev: _rev, sceneId, ...shown } = { ...state().stamps.st1!, ...patch };
    return { t: "build.stamps", sceneId, put: [shown], only: Object.keys(patch) } as Op;
  };
  return { f, h, a, b, player, state, pin, turn };
}

test("a stamp hidden by one DM and turned by another is both, and no player is sent it in between", async (t) => {
  const { a, b, player, state, turn } = await table(t);
  const late = turn({ rotation: 90 });
  await b.apply(turn({ visibility: "dm" }));
  const before = player.sent.length;
  await a.apply(late);
  await b.apply({ t: "log.chat", text: "done" });
  assert.deepEqual([state().stamps.st1!.rotation, state().stamps.st1!.visibility], [90, "dm"]);
  assert.equal(JSON.stringify(player.sent.slice(before)).includes("stamp:st1"), false);
});

test("a thing deleted by one DM stays deleted under another's change, who is told, whatever page made its id", async (t) => {
  const { a, b, state, turn, pin } = await table(t);
  const [turned, named] = [turn({ rotation: 90 }), pin({ label: "Gate" })];
  await b.apply({ t: "build.stamps", sceneId: state().stamps.st1!.sceneId, remove: ["st1"] });
  await b.apply({ t: "pin.remove", pinId: "pin1" });
  for (const [op, what] of [[turned, "stamp"], [named, "pin"]] as const) assert.deepEqual((await a.send(op)).rejects?.map((r) => [r.code, r.message]), [["invalid", `Not saved. That ${what} was deleted.`]]);
  assert.deepEqual([state().stamps, state().pins], [{}, {}]);
});
