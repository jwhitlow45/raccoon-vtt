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

/*
 * A name over its trap's top edge turns under it where the top bar would
 * cover it, over ground a creature can stand on (LP109-14).
 */
for (const ui of [1, 1.3]) {
  for (const scale of [33, 50, 90]) {
    test(`a trap's name that a bar turns keeps off the creatures there, and stays turned among them on every side, at ${scale} px and ${ui * 100}%`, () => {
      setBoardInterfaceScale(ui);
      try {
        const grid = sceneGrid({});
        const pit = { id: "pit", sceneId: "s", name: "Hidden Pit", zone: { cells: [{ x: 10, y: 10, w: 1, h: 1 }] } } as never;
        const wire = { id: "wire", sceneId: "s", name: "Trip Wire", zone: { wire: { a: [10, 20], b: [11, 20] } } } as never;
        type Box = { x0: number; y0: number; x1: number; y1: number };
        const cell = (x: number, y: number): Box => ({ x0: x, y0: y, x1: x + 1, y1: y + 1 });
        const drawn = (trap: never, view: Box | null, bodies: Box[], badges?: ReadonlyMap<string, Box>) => {
          const spec = trapNamePill(grid, trap, {}, scale, null, true, [], view, badges, () => bodies)!;
          const { box, pointer } = pillPlace({ ...spec, scale, boardPx: null }, view);
          return { spec, box, pointer, covers: bodies.filter((b) => Math.min(b.x1, box.x1) > Math.max(b.x0, box.x0) && Math.min(b.y1, box.y1) > Math.max(b.y0, box.y0)).length };
        };
        // The bar's edge lies 10 px over the trap's top edge, or 10 px under the wire's middle.
        const top = { x0: 0, y0: 10 - 10 / scale, x1: 30, y1: 40 };
        const foot = { x0: 0, y0: 0, x1: 30, y1: 20 + 10 / scale };
        // A creature on the wire's own spot leaves its name no free one.
        for (const [trap, view, home, beside, near] of [[pit, top, "down", 10, [9, 10, 11]], [wire, foot, "up", 19, [9, 11]]] as const) {
          assert.equal(drawn(trap, null, []).pointer, home);
          const alone = drawn(trap, view, []);
          assert.notEqual(alone.pointer, home, "the set-up: the bar turns it");
          for (const x of near) {
            const name = drawn(trap, view, [cell(x, beside)]);
            assert.equal(name.covers, 0, `a creature at ${x}, ${beside}`);
            assert.ok(name.box.y0 >= view.y0 && name.box.y1 <= view.y1, "and none of it lies under the bar");
          }
          const crowd = [7, 8, 9, 10, 11, 12, 13].flatMap((x) => [beside - 1, beside, beside + 1, beside + 2].map((y) => cell(x, y)));
          assert.deepEqual(drawn(trap, view, crowd).spec, alone.spec, "with no free spot it stands as it did");
          // Away from the bars a creature moves no name.
          const open = { x0: 0, y0: 0, x1: 30, y1: 40 };
          for (const others of [undefined, new Map([["far", cell(28, 38)]])]) assert.deepEqual(drawn(trap, open, [cell(10, beside === 10 ? 9 : 20)], others).spec, drawn(trap, null, []).spec);
        }
      } finally {
        setBoardInterfaceScale(1);
      }
    });
  }
}
