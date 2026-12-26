import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUND, UPPER, withStairs } from "#shared/floorLinksTestutil.ts";
import type { RoomState } from "#shared/model.ts";
import { reveal } from "#shared/testutil.ts";

const { goThrough } = await import("./LinkPane.tsx");

/** What Go to on the stairs l1 asks for, in the tower as `change` leaves it. */
function pressed(change: (s: RoomState) => void): unknown[] {
  const state = withStairs();
  change(state);
  const asked: unknown[] = [];
  goThrough(state.floorLinks!.l1!, state, { showFloor: (...to) => void asked.push(to) });
  return asked;
}

test("Go to on stairs is for everyone at the table where every player has them, and for the DM alone where one may not", () => {
  const fogged = (s: RoomState) => void (s.scenes[GROUND] = { ...s.scenes[GROUND]!, fogEnabled: true });
  assert.deepEqual(pressed(() => {}), [[UPPER, "floor"]]);
  assert.deepEqual(pressed((s) => void (s.floorLinks!.l1 = { ...s.floorLinks!.l1!, hidden: true })), [[UPPER, undefined]]);
  assert.deepEqual(pressed(fogged), [[UPPER, undefined]]);
  assert.deepEqual(pressed((s) => (fogged(s), reveal(s, GROUND, { x: 0, y: 0, w: 20, h: 20 }))), [[UPPER, "floor"]]);
  assert.deepEqual(pressed((s) => void (s.meta = { ...s.meta, playerSceneId: "s2" })), [[UPPER, undefined]]);
});
