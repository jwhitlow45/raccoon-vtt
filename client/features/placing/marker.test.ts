import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { gridOfShape, isHex, type Grid } from "#shared/rules/grid.ts";
import { placedOnHex } from "#shared/rules/footprint.ts";
import { hexAt, hexCenter, hexInScene, type HexGrid } from "#shared/rules/hex.ts";
import { cellNameAt, positionWords } from "../../lib/cellWords.ts";
import { isometric, TOP_DOWN, toView, type View } from "../../lib/view.ts";
import { markerDescription, markerName, markerRecounted, markerShown, markerStart, markerStep, markerWithin, markerWords, type Marker } from "./marker.ts";

const SQUARES = gridOfShape(undefined);
const ROWS = gridOfShape("hexRows") as HexGrid;
const COLUMNS = gridOfShape("hexColumns") as HexGrid;
const ROOM = { w: 30, h: 20 };

const UP = [0, -1] as const;
const RIGHT = [1, 0] as const;
const DOWN = [0, 1] as const;
const LEFT = [-1, 0] as const;
const ARROWS = [UP, RIGHT, DOWN, LEFT] as const;

const start = (grid: Grid, middle: { x: number; y: number }, bounds = ROOM) => markerStart(grid, bounds, middle, "add-token", "s1");
const go = (grid: Grid, m: Marker, arrow: readonly [number, number], by: 1 | 5 = 1, view: View = TOP_DOWN, bounds = ROOM) => markerStep(grid, bounds, view, m, arrow, by);
const hexOf = (g: HexGrid, m: Marker) => hexAt(g, m.at);
/** What the room says of a marker on level ground, its cell named as the host names it. */
const spoken = (g: Grid, m: Marker) => markerWords(m, isHex(g) ? "hex" : "square", 0, cellNameAt(g, ROOM, m.at));

describe("where the marker starts", () => {
  test("on the cell the middle of the view lies in, and on the nearest one inside a scene the view left", () => {
    assert.deepEqual(start(SQUARES, { x: 12.2, y: 7.9 }).at, { x: 12.5, y: 7.5 });
    assert.deepEqual(start(SQUARES, { x: -40, y: 7.9 }).at, { x: 0.5, y: 7.5 });
    assert.deepEqual(start(SQUARES, { x: 30, y: 999 }).at, { x: 29.5, y: 19.5 }, "the far edge itself is the last cell's");
  });

  test("on a hex's middle, a short row's last hex included", () => {
    const h = { col: 4, row: 7 };
    assert.deepEqual(start(ROWS, hexCenter(ROWS, h)).at, hexCenter(ROWS, h));
    for (const g of [ROWS, COLUMNS]) {
      for (const p of [{ x: -9, y: -9 }, { x: 99, y: 99 }, { x: 99, y: 1 }, { x: 1, y: 99 }]) {
        const m = start(g, p);
        assert.ok(hexInScene(g, ROOM, hexOf(g, m)), `${g.orient} ${JSON.stringify(p)}`);
      }
    }
  });
});

describe("an arrow", () => {
  test("moves one square, five with Shift, and counts from the start", () => {
    let m = start(SQUARES, { x: 10, y: 10 });
    m = go(SQUARES, m, RIGHT, 5);
    m = go(SQUARES, m, UP);
    assert.deepEqual(m.at, { x: 15.5, y: 9.5 });
    assert.deepEqual(m.steps, { x: 5, y: -1 });
    assert.equal(spoken(SQUARES, m), "5 squares right and 1 up from where it started, at P10.");
  });

  test("at the scene's edge stops inside, and says so", () => {
    let m = start(SQUARES, { x: 27, y: 10 });
    m = go(SQUARES, m, RIGHT, 5);
    assert.deepEqual(m.at, { x: 29.5, y: 10.5 }, "as far as it can");
    assert.equal(spoken(SQUARES, m), "2 squares right from where it started, at AD11. The map ends here.");
    const held = go(SQUARES, m, RIGHT);
    assert.deepEqual(held.at, m.at);
    assert.deepEqual(held.steps, m.steps, "a press that moved nothing counts nothing");
    assert.equal(spoken(SQUARES, held), "The map ends here.");
    assert.equal(go(SQUARES, held, LEFT).edge, false, "and the next press starts afresh");
  });

  test("on hexes goes one hex along the lattice, and Up then Down comes back", () => {
    for (const g of [ROWS, COLUMNS]) {
      const m = start(g, { x: 12, y: 9 });
      const from = hexOf(g, m);
      for (const [arrow, back] of [[UP, DOWN], [RIGHT, LEFT], [DOWN, UP], [LEFT, RIGHT]] as const) {
        const moved = go(g, m, arrow);
        assert.deepEqual(hexOf(g, moved), { col: from.col + arrow[0], row: from.row + arrow[1] }, g.orient);
        assert.deepEqual(go(g, moved, back).at, m.at);
        assert.deepEqual(go(g, moved, back).steps, { x: 0, y: 0 });
      }
    }
  });

  test("off the last hex of a long line slips into the shorter one beside it, instead of being stuck there", () => {
    // A 30 cell wide scene on hex rows holds 30 hexes in even rows and 29 in odd ones.
    const m = start(ROWS, hexCenter(ROWS, { col: 29, row: 4 }));
    const down = go(ROWS, m, DOWN);
    assert.deepEqual(hexOf(ROWS, down), { col: 28, row: 5 });
    assert.deepEqual(down.steps, { x: -1, y: 1 }, "both steps are counted");
    assert.equal(down.edge, false);
    assert.equal(spoken(ROWS, down), "1 hex left and 1 down from where it started, at AC6.");
    assert.deepEqual(hexOf(ROWS, go(ROWS, m, UP, 5)), { col: 28, row: 0 }, "and Shift goes on past it");
  });

  test("at a hex scene's edges stops inside and says so, on long lines and short ones", () => {
    for (const row of [4, 5]) {
      const last = row % 2 === 0 ? 29 : 28;
      const m = start(ROWS, hexCenter(ROWS, { col: last - 1, row }));
      const there = go(ROWS, m, RIGHT);
      assert.deepEqual(hexOf(ROWS, there), { col: last, row });
      const held = go(ROWS, there, RIGHT);
      assert.deepEqual([held.at, held.steps, held.edge, held.moved], [there.at, there.steps, true, false], `row ${row}`);
    }
  });

  test("in Isometric goes by the screen at every turn: Up is up, Right is right", () => {
    for (const turn of [0, 1, 2, 3] as const) {
      const view = isometric(turn);
      const m = start(SQUARES, { x: 12, y: 9 });
      const at = toView(view, m.at, 0);
      const seen = ARROWS.map((a) => {
        const to = toView(view, go(SQUARES, m, a, 1, view).at, 0);
        return { dx: to.x - at.x, dy: to.y - at.y };
      });
      const [up, right, down, left] = seen as [(typeof seen)[0], (typeof seen)[0], (typeof seen)[0], (typeof seen)[0]];
      // A board's axes lie at 45 degrees there, so each arrow runs along one: Up to the upper right, and so round.
      assert.ok(up.dy < 0 && up.dx > 0, `turn ${turn} up`);
      assert.ok(right.dy > 0 && right.dx > 0, `turn ${turn} right`);
      assert.ok(down.dy > 0 && down.dx < 0, `turn ${turn} down`);
      assert.ok(left.dy < 0 && left.dx < 0, `turn ${turn} left`);
    }
  });

  test("a turn of the view counts the steps anew from where it stands", () => {
    const m = go(SQUARES, start(SQUARES, { x: 12, y: 9 }), RIGHT, 5);
    const again = markerRecounted(m);
    assert.deepEqual(again.at, m.at);
    assert.equal(spoken(SQUARES, go(SQUARES, again, UP)), "1 square up from where it started, at R9.");
  });
});

describe("the words", () => {
  const at = (x: number, y: number, over: Partial<Marker> = {}): Marker => ({ ...start(SQUARES, { x: 1, y: 1 }), steps: { x, y }, moved: true, ...over });

  test("say the steps with their count and their way", () => {
    assert.equal(markerWords(at(3, -1), "square", 0, "G7"), "3 squares right and 1 up from where it started, at G7.");
    assert.equal(markerWords(at(-1, 0), "hex", 0, "G7"), "1 hex left from where it started, at G7.");
    assert.equal(markerWords(at(0, 2), "hex", 0, "G7"), "2 hexes down from where it started, at G7.");
    assert.equal(markerWords(at(0, 0), "square", 0, "G7"), "Back where it started, at G7.");
    assert.equal(markerShown("G7"), "In the middle of the view, at G7.");
  });

  test("name the cell as the Outliner names the creature then placed there", () => {
    for (const g of [SQUARES, ROWS, COLUMNS]) {
      for (const p of [{ x: 0, y: 0 }, { x: 6.4, y: 6.4 }, { x: 28.9, y: 13.2 }, { x: 99, y: 99 }]) {
        const m = go(g, start(g, p), LEFT);
        const size = { size: "medium" as const, elevation: 0, x: 0, y: 0 };
        const spot = isHex(g) ? placedOnHex(g, size, hexOf(g, m)) : { x: m.at.x - 0.5, y: m.at.y - 0.5 };
        assert.equal(cellNameAt(g, ROOM, m.at), positionWords(g, ROOM, { ...size, ...spot }), JSON.stringify(p));
      }
    }
  });

  test("leave the cell out where the map has none", () => {
    assert.equal(markerWords(at(3, 0), "square", 0, null), "3 squares right from where it started.");
    assert.equal(markerShown(null), "In the middle of the view.");
  });

  test("add raised ground, and nothing for level ground or a pit", () => {
    assert.equal(markerWords(at(1, 0), "square", 10, "G7"), "1 square right from where it started, at G7. On ground 10 ft up.");
    assert.equal(markerWords(at(1, 0), "square", 0, "G7"), "1 square right from where it started, at G7.");
    assert.equal(markerWords(at(1, 0), "square", -10, "G7"), "1 square right from where it started, at G7.");
    assert.equal(markerWords(at(2, 0, { edge: true }), "square", 10, "G7"), "2 squares right from where it started, at G7. On ground 10 ft up. The map ends here.");
  });

  test("name the marker and its keys, in the scene's own cells", () => {
    assert.equal(markerName("3 × Goblin Warrior"), "Placement marker for 3 × Goblin Warrior");
    assert.equal(markerDescription(SQUARES), "Arrow keys move it, and Shift with an arrow moves it 5 squares. Enter places, Escape stops placing.");
    assert.equal(markerDescription(ROWS), "Arrow keys move it, and Shift with an arrow moves it 5 hexes. Enter places, Escape stops placing.");
  });
});

describe("a scene changed under it", () => {
  test("keeps it where it stands while that is still a cell of the scene, and moves it in or onto the new grid's cell else", () => {
    const m = go(SQUARES, start(SQUARES, { x: 25, y: 15 }), RIGHT);
    assert.equal(markerWithin(SQUARES, ROOM, m), m);
    assert.deepEqual(markerWithin(SQUARES, { w: 10, h: 8 }, m).at, { x: 9.5, y: 7.5 });
    const onHex = markerWithin(ROWS, ROOM, m);
    assert.deepEqual(onHex.at, hexCenter(ROWS, hexAt(ROWS, m.at)));
    assert.deepEqual(onHex.steps, m.steps);
  });
});

/** A small seeded generator, so a failing run can be run again. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("500 random runs of presses: the marker never leaves the scene or a cell's middle, counts what it moved, and an arrow's opposite brings it back", () => {
  for (let seed = 1; seed <= 500; seed++) {
    const r = random(seed);
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    const grid = [SQUARES, ROWS, COLUMNS][int(0, 2)]!;
    const bounds = { w: int(2, 60), h: int(2, 60) };
    const view = int(0, 1) === 0 ? TOP_DOWN : isometric(int(0, 3) as 0 | 1 | 2 | 3);
    let m = start(grid, { x: r() * 80 - 10, y: r() * 80 - 10 }, bounds);
    const stands = (at: Marker, why: string) => {
      const within = isHex(grid) ? hexInScene(grid, bounds, hexAt(grid, at.at)) : at.at.x > 0 && at.at.y > 0 && at.at.x < bounds.w && at.at.y < bounds.h;
      assert.ok(within, `seed ${seed} ${why}: ${JSON.stringify(at)} in ${JSON.stringify(bounds)}`);
      const middle = isHex(grid) ? hexCenter(grid, hexAt(grid, at.at)) : { x: Math.floor(at.at.x) + 0.5, y: Math.floor(at.at.y) + 0.5 };
      assert.ok(Math.hypot(middle.x - at.at.x, middle.y - at.at.y) < 1e-9, `seed ${seed} ${why}: on a cell's middle`);
      assert.equal(markerWithin(grid, bounds, at), at, `seed ${seed} ${why}: it needs no moving in`);
    };
    stands(m, "start");
    for (let i = int(1, 60); i > 0; i--) {
      const k = int(0, 3);
      const by = r() < 0.2 ? 5 : 1;
      const next = markerStep(grid, bounds, view, m, ARROWS[k]!, by);
      stands(next, `press ${i}`);
      const counted = Math.abs(next.steps.x - m.steps.x) + Math.abs(next.steps.y - m.steps.y);
      const moved = next.at.x !== m.at.x || next.at.y !== m.at.y;
      assert.equal(next.moved, moved, `seed ${seed} press ${i}: it says whether it moved`);
      assert.equal(counted > 0, moved, `seed ${seed} press ${i}: and counts exactly then`);
      // Away from the edge and a short line's end, five steps out are five back.
      if (!next.edge && counted === by) {
        const back = markerStep(grid, bounds, view, next, ARROWS[(k + 2) % 4]!, by);
        if (!back.edge && Math.abs(back.steps.x - next.steps.x) + Math.abs(back.steps.y - next.steps.y) === by) {
          assert.deepEqual([back.at, back.steps], [m.at, m.steps], `seed ${seed} press ${i}: the opposite arrow brings it back`);
        }
      }
      m = next;
    }
  }
});
