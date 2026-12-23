import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LIMITS } from "#shared/limits.ts";
import type { RoomState } from "#shared/model.ts";
import { room, scene } from "#shared/testutil.ts";

const { copyFits } = await import("./SceneMenu.tsx");

/** A room of `records` scenes, the first two of them the floors of Tower. */
function held(records: number): RoomState {
  const scenes: RoomState["scenes"] = {
    g: scene("g", { name: "Tower", floor: { of: "g", level: 0, name: "Ground floor" } }),
    a: scene("a", { name: "Tower", floor: { of: "g", level: 1, name: "Attic", height: 10 } }),
  };
  for (let i = 2; i < records; i++) scenes[`s${i}`] = scene(`s${i}`);
  return room({ scenes });
}

describe("Duplicate in a room near its limit", () => {
  test("a scene of one floor fits up to the last place", () => {
    assert.equal(copyFits(held(LIMITS.scenesPerRoom - 1), "s2"), true);
    assert.equal(copyFits(held(LIMITS.scenesPerRoom), "s2"), false);
  });

  test("each floor of the copy takes a place, whichever floor asks", () => {
    for (const id of ["g", "a"]) {
      assert.equal(copyFits(held(LIMITS.scenesPerRoom - 2), id), true);
      assert.equal(copyFits(held(LIMITS.scenesPerRoom - 1), id), false);
    }
  });
});
