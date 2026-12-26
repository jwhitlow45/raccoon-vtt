import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState, Viewer } from "#shared/model.ts";
import { lift } from "#shared/discoveryTestutil.ts";
import { ANA, BREE, GROUND, thornToken, tower, UPPER, withStairs } from "#shared/floorLinksTestutil.ts";
import { playersOf, withCellVision } from "#shared/perPlayerTestutil.ts";
import { projectState } from "#shared/project.ts";
import { chance, DM, int, member, pick, rng } from "#shared/testutil.ts";
import { openlyLinked } from "./firstSight.ts";

/*
 * Go to on stairs takes the screens that follow the DM through them only
 * where every one of them has that end (firstSight.ts openlyLinked). The
 * DM's device judges it from its own copy, and here every player's copy and
 * a table display's say what they have, as the server makes them.
 */

const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };

test("stairs that take the others along are on every player's map and the display's, whatever the fog, the sight and the open floors", () => {
  const seen = { along: 0, held: 0, some: 0 };
  for (let seed = 1; seed <= 600; seed++) {
    withCellVision(() => {
      const r = rng(seed * 7919);
      const at = () => ({ x: int(r, 0, 17), y: int(r, 0, 18) });
      const state: RoomState = withStairs(tower({ members: { dm1: member("dm1", "dm"), [ANA.memberId]: member(ANA.memberId), [BREE.memberId]: member(BREE.memberId) } }), { rect: { ...at(), w: 2, h: 1 } });
      state.tokens.thorn = thornToken(at());
      state.meta = { ...state.meta, playerSceneId: chance(r, 0.9) ? GROUND : "s2", view: { follow: true, blackout: chance(r, 0.1) } };
      if (chance(r, 0.6)) state.openFloors = { [UPPER]: { sceneId: UPPER, rev: 0 } };
      for (const id of [GROUND, UPPER]) {
        const sight = pick(r, [undefined, { on: true, light: "bright" }, { on: true, light: "bright", perPlayer: true }, { on: true, light: "bright", perPlayer: true }] as const);
        Object.assign(state.scenes[id]!, { fogEnabled: chance(r, 0.8), ...(sight ? { vision: sight } : {}) });
        for (const [layer, often] of [["dm", 0.3], ["party", 0.4], [{ holder: ANA.memberId }, 0.8]] as const) if (chance(r, often)) lift(state, layer, chance(r, 0.4) ? { x: 0, y: 0, w: 20, h: 20 } : { ...at(), w: int(r, 1, 14), h: int(r, 1, 14) }, id);
        if (chance(r, 0.7)) state.holders[id] = { sceneId: id, rev: 0, entries: [{ memberId: ANA.memberId, on: true }] };
      }
      for (const link of Object.values(state.floorLinks!)) if (chance(r, 0.25)) link.hidden = true;
      const dm = projectState(state, DM, { sceneId: GROUND }) as unknown as RoomState;
      const copies = [...playersOf(state), DISPLAY].map((v) => projectState(state, v, { sceneId: GROUND }));
      for (const id of ["l1", "l2"]) {
        const have = copies.filter((copy) => copy.floorLinks?.[id] !== undefined).length;
        const along = openlyLinked(dm, id);
        if (along) assert.equal(have, copies.length, `seed ${seed}: ${id}`);
        seen[along ? "along" : have > 0 ? "some" : "held"]++;
      }
    });
  }
  assert.ok(seen.along > 200 && seen.held > 200 && seen.some > 20, JSON.stringify(seen));
});

test("no stairs, or no room yet, take nobody along", () => {
  assert.equal(openlyLinked(null, "l1"), false);
  assert.equal(openlyLinked(tower(), "l1"), false);
});
