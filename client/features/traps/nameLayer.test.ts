import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

/*
 * A found trap's name draws on the overlay layer, above the fog and the dark
 * (LP33-B polish note). The e2e step tr-5 reads the real stage.
 */

const { LAYERS, isoPlacesOf } = await import("../layers.ts");
const { nameStands } = await import("./TrapLayer.tsx");

test("the trap names stand in an overlay entry the isometric view leaves to the traps layer, and the board layer's mark draws no name in Top-down", () => {
  const names = LAYERS.find((l) => l.id === "trapNames");
  const traps = LAYERS.find((l) => l.id === "traps");
  assert.ok(names && traps, "both entries are registered");
  assert.equal(names.layer, "overlay");
  assert.deepEqual([...isoPlacesOf(names)], ["off"], "the isometric view leaves the names to the traps layer");
  assert.equal(traps.layer, "board");
  assert.equal(traps.order, 35);
  assert.deepEqual([...isoPlacesOf(traps)], ["ground", "upright"]);
  assert.ok(names.order > traps.order, "the names draw above the marks");
  const name = { x: 1, y: 1, text: "Pit", anchor: { x: 1, y: 1 } } as never;
  assert.equal(nameStands(name, null, 40), false, "Top-down: the mark draws no name");
});

/*
 * A badge stays 20 px at every interface size while a name grows, so a name
 * that cleared another trap's badge at 130% can touch it at 150% (390 x 844:
 * "Trip Wire" by 1.1 px). The rule reads the box as drawn at the size shown.
 */
const { setBoardInterfaceScale } = await import("../../lib/boardScale.ts");
const { pillPlace } = await import("../measure/pillPlace.ts");
const { trapBadgeBoxes, trapNamePill } = await import("./TrapLayer.tsx");
const { sceneGrid } = await import("#shared/rules/grid.ts");

for (const ui of [1.5, 2]) {
  test(`a wire's name keeps off another trap's badge by its box as drawn at ${ui * 100}%`, () => {
    setBoardInterfaceScale(ui);
    try {
      const scale = 17;
      const grid = sceneGrid({});
      const pit = { id: "pit", sceneId: "s", name: "Pit", zone: { cells: [{ x: 10, y: 10, w: 2, h: 2 }] } } as never;
      const probe = { id: "wire", sceneId: "s", name: "Trip Wire", zone: { wire: { a: [0, 0], b: [0, 0] } } } as never;
      const at = (x: number, y: number) => ({ ...(probe as object), zone: { wire: { a: [x, y], b: [x, y] } } }) as never;
      // Put the wire where the name under it has its bottom left corner inside the pit's badge, by 1 px.
      const home = trapNamePill(grid, at(0, 0), {}, scale, null, true)!;
      const base = pillPlace({ ...home, scale, boardPx: null }, null).box;
      const badge = trapBadgeBoxes(grid, "s", { pit }, {}, scale, true).get("pit")!;
      const wx = badge.x1 - 1 / scale - base.x0;
      const wy = badge.y0 + 2 / scale - base.y1;
      const wire = at(wx, wy);
      const badges = trapBadgeBoxes(grid, "s", { pit, wire }, {}, scale, true);
      const meets = (b: { x0: number; y0: number; x1: number; y1: number }, o: typeof b) => Math.min(b.x1, o.x1) > Math.max(b.x0, o.x0) && Math.min(b.y1, o.y1) > Math.max(b.y0, o.y0);
      const under = trapNamePill(grid, wire, {}, scale, null, true)!;
      assert.ok(meets(pillPlace({ ...under, scale, boardPx: null }, null).box, badge), "the set-up: its first spot touches the badge");
      const name = trapNamePill(grid, wire, {}, scale, null, true, [], null, badges)!;
      assert.ok(!meets(pillPlace({ ...name, scale, boardPx: null }, null).box, badge), "the spot it takes keeps off the badge");
    } finally {
      setBoardInterfaceScale(1);
    }
  });
}

/*
 * A square trap names itself over its top edge, and leans or drops under it
 * where that spot meets another trap's badge, judged by the box as drawn at
 * the size shown (A11YF4-OPUS-05).
 */
test("a square trap's name over its top edge keeps off another trap's badge by its box as drawn at 150%", () => {
  setBoardInterfaceScale(1.5);
  try {
    const scale = 17;
    const grid = sceneGrid({});
    const pit = { id: "pit", sceneId: "s", name: "Spiked Pit", zone: { cells: [{ x: 10, y: 10, w: 2, h: 2 }] } } as never;
    const probe = { id: "wire", sceneId: "s", name: "Trip Wire", zone: { wire: { a: [0, 0], b: [0, 0] } } } as never;
    const at = (x: number, y: number) => ({ ...(probe as object), zone: { wire: { a: [x, y], b: [x, y] } } }) as never;
    const over = trapNamePill(grid, pit, {}, scale, null, true)!;
    assert.equal(over.above, true, "with no badge near, the name stands over the top edge");
    const box = pillPlace({ ...over, scale, boardPx: null }, null).box;
    // A wire whose badge's top left corner stands 1 px inside the name's bottom right corner.
    const home = trapBadgeBoxes(grid, "s", { wire: at(0, 0) }, {}, scale, true).get("wire")!;
    const wire = at(box.x1 - 1 / scale - home.x0, box.y1 - 1 / scale - home.y0);
    const badges = trapBadgeBoxes(grid, "s", { pit, wire }, {}, scale, true);
    const badge = badges.get("wire")!;
    const meets = (b: { x0: number; y0: number; x1: number; y1: number }, o: typeof b) => Math.min(b.x1, o.x1) > Math.max(b.x0, o.x0) && Math.min(b.y1, o.y1) > Math.max(b.y0, o.y0);
    assert.ok(meets(box, badge), "the set-up: the spot over the top edge touches the wire's badge");
    const name = trapNamePill(grid, pit, {}, scale, null, true, [], null, badges)!;
    assert.ok(!meets(pillPlace({ ...name, scale, boardPx: null }, null).box, badge), "the spot it takes keeps off the badge");
    for (const [id, b] of badges) if (id !== "pit") assert.ok(!meets(pillPlace({ ...name, scale, boardPx: null }, null).box, b), `clear of ${id}'s badge`);
  } finally {
    setBoardInterfaceScale(1);
  }
});
