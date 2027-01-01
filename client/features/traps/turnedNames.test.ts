import { endPages, roomPage } from "../../components/testing/roomPage.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { sceneGrid } from "#shared/rules/grid.ts";
import { DM, room, token } from "#shared/testutil.ts";

/*
 * The creatures that a trap's turned name keeps off (TrapLayer.tsx
 * trapNamePill). Isometric turns no name, so a creature's move there gives
 * the trap marks nothing new to draw. In Top-down the next name that asks
 * reads where the creature stands now.
 */

const { createElement: h } = await import("react");
const { useBodies } = await import("./TrapLayer.tsx");

afterEach(endPages);

test("the creatures a turned name keeps off are read for Top-down alone", async () => {
  const grid = sceneGrid({});
  const standing = (x: number) => room({ tokens: { gob: token("gob", { x, y: 2 }), far: token("far", { sceneId: "s2" }) } });
  for (const turns of [true, false]) {
    const page = roomPage(standing(4), DM);
    const seen: ReturnType<typeof useBodies>[] = [];
    await page.draw(h(() => void seen.push(useBodies(grid, "s1", turns))));
    assert.deepEqual(seen.at(-1)!(), turns ? [{ x0: 4, y0: 2, x1: 5, y1: 3 }] : []);
    await page.changes(standing(7));
    assert.deepEqual(seen.at(-1)!(), turns ? [{ x0: 7, y0: 2, x1: 8, y1: 3 }] : []);
    assert.equal(new Set(seen).size, turns ? 2 : 1);
  }
});
