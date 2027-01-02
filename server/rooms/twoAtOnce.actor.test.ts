import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { PIN_CHANGED, pinExpect } from "#shared/pinReaders.ts";
import type { Op, OpOf } from "#shared/protocol.ts";
import { scopeActor, scopeFixture, type ScopeClient } from "./undoScopeTesting.ts";

/**
 * Two DMs who change one thing at once, over the real actor: what stands
 * after both, what each is told, and what a player's page was sent on the
 * way (docs/design/design-v1-two-at-once.md 6).
 */

async function table(t: TestContext) {
  const f = scopeFixture();
  const at = { sceneId: f.sceneId, x: 2, y: 2 };
  f.state.pins.pin1 = { id: "pin1", rev: 0, ...at, label: "Secret door", color: "#ff0000", visibility: "all" };
  f.state.stamps.st1 = { id: "st1", rev: 0, ...at, art: { key: "barrel" }, w: 1, h: 1, rotation: 0, z: 0, visibility: "all" };
  const h = await scopeActor(t, f.state);
  const [a, b, player] = [await h.connect(f.dm), await h.connect(f.otherDm), await h.connect(f.player)];
  const state = (): RoomState => h.actor.committed.state;
  const pin = (patch: object, only: string[]): OpOf<"pin.put"> => {
    const { rev: _rev, ...shown } = { ...state().pins.pin1!, ...patch };
    const op = { t: "pin.put", pin: shown, only } as OpOf<"pin.put">;
    return { ...op, expect: pinExpect(state(), op)! };
  };
  const turn = (patch: object): Op => {
    const { rev: _rev, sceneId, ...shown } = { ...state().stamps.st1!, ...patch };
    return { t: "build.stamps", sceneId, put: [shown], only: Object.keys(patch) } as Op;
  };
  return { f, h, a, b, player, state, pin, turn };
}
const heard = (page: ScopeClient) => JSON.stringify(page.sent);

describe("two DMs at one pin", () => {
  test("a new name that lands on a pin hidden first reaches no player, and both changes stay", async (t) => {
    const { a, b, player, state, pin } = await table(t);
    const name = pin({ label: "The baron's vault" }, ["label"]);
    await b.apply(pin({ visibility: "dm" }, ["visibility"]));
    await a.apply(name);
    assert.deepEqual([state().pins.pin1!.label, state().pins.pin1!.visibility], ["The baron's vault", "dm"]);
    await b.apply({ t: "log.chat", text: "done" });
    assert.ok(heard(b).includes("The baron's vault") && !heard(player).includes("The baron's vault"));
  });

  test("a new name for DMs' eyes that lands on a pin shown to players first is refused, reaches no player and leaves no step", async (t) => {
    const { a, b, player, state, pin } = await table(t);
    await b.apply(pin({ visibility: "dm" }, ["visibility"]));
    const name = pin({ label: "The baron's vault" }, ["label"]);
    await b.apply(pin({ visibility: "all" }, ["visibility"]));
    const late = await a.send(name);
    assert.deepEqual(late.rejects?.map((r) => [r.code, r.message]), [["invalid", PIN_CHANGED]]);
    assert.equal(state().pins.pin1!.label, "Secret door");
    assert.equal(a.history().setup?.undo.depth, 0);
    await b.apply({ t: "log.chat", text: "done" });
    assert.ok(!heard(player).includes("The baron's vault"));
    // The next Done is made from what the pane shows by now.
    await a.apply(pin({ label: "The baron's vault" }, ["label"]));
    assert.ok(heard(player).includes("The baron's vault"));
  });

  test("a Done pressed offline after another DM hid the pin is refused and sends players nothing of it, and one pressed before is hidden with it", async (t) => {
    const { a, b, player, state, pin } = await table(t);
    /** The whole pin, as the pane puts it that names no field. */
    const whole = (patch: object) => {
      const { only: _only, ...op } = pin(patch, ["label"]);
      return { ...op, expect: pinExpect(state(), op)! };
    };
    const [late, hide] = [whole({ label: "Gate" }), pin({ visibility: "dm" }, ["visibility"])];
    await b.apply(hide);
    const before = player.sent.length;
    assert.deepEqual((await a.send(late)).rejects?.map((r) => r.message), [PIN_CHANGED]);
    await b.apply({ t: "log.chat", text: "done" });
    assert.ok(!JSON.stringify(player.sent.slice(before)).includes("pin:pin1"));
    assert.deepEqual([state().pins.pin1!.label, state().pins.pin1!.visibility], ["Secret door", "dm"]);

    await b.apply(pin({ visibility: "all" }, ["visibility"]));
    const [first, second] = [whole({ label: "Gate" }), pin({ visibility: "dm" }, ["visibility"])];
    await a.apply(first);
    await b.apply(second);
    assert.deepEqual([state().pins.pin1!.label, state().pins.pin1!.visibility], ["Gate", "dm"]);
    assert.ok(player.sent.some((m) => m.t === "ev" && m.changes.some((c) => c.key === "pin:pin1" && "deleted" in c)), "and the player's page drops it");
  });
});

test("a whole pin saved from its pane after another DM deleted it stays deleted, and reaches no player", async (t) => {
  const { a, b, player, state, pin } = await table(t);
  const { only: _only, ...op } = pin({ label: "The baron's vault" }, ["label"]);
  const late = { ...op, expect: pinExpect(state(), op)! };
  await b.apply({ t: "pin.remove", pinId: "pin1" });
  assert.deepEqual((await a.send(late)).rejects?.map((r) => [r.code, r.message]), [["invalid", "That pin was deleted."]]);
  await b.apply({ t: "log.chat", text: "done" });
  assert.deepEqual(state().pins, {});
  assert.ok(!heard(player).includes("The baron's vault"));
});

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
  const [turned, named] = [turn({ rotation: 90 }), pin({ label: "Gate" }, ["label"])];
  await b.apply({ t: "build.stamps", sceneId: state().stamps.st1!.sceneId, remove: ["st1"] });
  await b.apply({ t: "pin.remove", pinId: "pin1" });
  for (const [op, what] of [[turned, "stamp"], [named, "pin"]] as const) assert.deepEqual((await a.send(op)).rejects?.map((r) => [r.code, r.message]), [["invalid", `That ${what} was deleted.`]]);
  assert.deepEqual([state().stamps, state().pins], [{}, {}]);
});
