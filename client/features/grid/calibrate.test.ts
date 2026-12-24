import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { SceneMap } from "#shared/model.ts";
import { HEX_R, HEX_S, hexInScene, sceneHexes, type HexGrid } from "#shared/rules/hex.ts";
import { cameWithGrid, gridOfShape, isHex, SQUARES } from "#shared/rules/grid.ts";
import { mapWorldRect } from "../../lib/scene.ts";
import {
  boxAtCell,
  boxFromDrag,
  calibrationFromBox,
  calibrationFromCounts,
  calibrationFromFind,
  canonicalToWorld,
  fitBounds,
  imageSquares,
  MIN_CELL_PX,
  MAX_CELL_PX,
  nudgeBox,
  standingBox,
  steppedBox,
  stoppedAtEdge,
  nearestLines,
  boxSides,
  boxAt,
  resizeBox,
  sameCalibration,
  worldToCanonical,
  type Calibration,
} from "./calibrate.ts";

// The dev fixture's map: an 80 px grid printed 40 px in and 50 px down.
const TRUTH = { cellPx: 80, originPx: { x: 40, y: 50 } };
const SIZE = { widthPx: 2440, heightPx: 1690 };
// A first guess from the upload, before anyone aligned anything.
const GUESS: SceneMap = { assetId: "a", ...SIZE, cellPx: 70, originPx: { x: 0, y: 0 } };

function near(actual: number, expected: number, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

describe("grid calibration", () => {
  test("world and canonical pixels convert both ways through the calibration", () => {
    const p = worldToCanonical(TRUTH, { x: 2, y: 3 });
    assert.deepEqual(p, { x: 200, y: 290 });
    assert.deepEqual(canonicalToWorld(TRUTH, p), { x: 2, y: 3 });
  });

  test("a 3x3 box dragged over printed squares gives cellPx and originPx", () => {
    // Under the wrong guess, the printed squares at canonical (200, 290) to
    // (440, 530) sit at these world points.
    const from = canonicalToWorld(GUESS, { x: 200, y: 290 });
    const to = canonicalToWorld(GUESS, { x: 440, y: 530 });
    const box = boxFromDrag(GUESS, from, to);
    near(box.x, 200);
    near(box.y, 290);
    near(box.size, 240);
    const cal = calibrationFromBox(box);
    assert.equal(cal.cellPx, 80);
    // The origin moves to the first intersection inside the image.
    assert.deepEqual(cal.originPx, { x: 40, y: 50 });
  });

  test("a drag up and to the left draws the same box", () => {
    const from = canonicalToWorld(GUESS, { x: 440, y: 530 });
    const to = canonicalToWorld(GUESS, { x: 200, y: 290 });
    const cal = calibrationFromBox(boxFromDrag(GUESS, from, to));
    assert.ok(sameCalibration(cal, TRUTH));
  });

  test("the box stays square, sized by the longer side of the drag", () => {
    const box = boxFromDrag(TRUTH, { x: 0, y: 0 }, { x: 3, y: 2 });
    assert.equal(box.size, 240);
    assert.deepEqual({ x: box.x, y: box.y }, { x: 40, y: 50 });
  });

  test("the math is in canonical pixels when the phone shows the mobile variant", () => {
    // The mobile variant is half size, 1220 x 845, and is stretched to the
    // same world rectangle as the full image. Its printed squares are 40 of
    // its own pixels, at (100, 145) for the one canonical (200, 290) holds.
    const rect = mapWorldRect(GUESS);
    assert.ok(rect);
    const mobile = { width: 1220, height: 845 };
    const onScreen = (q: { x: number; y: number }) => ({
      x: rect.x + (q.x / mobile.width) * rect.width,
      y: rect.y + (q.y / mobile.height) * rect.height,
    });
    const box = boxFromDrag(GUESS, onScreen({ x: 100, y: 145 }), onScreen({ x: 220, y: 265 }));
    const cal = calibrationFromBox(box);
    assert.ok(sameCalibration(cal, TRUTH), JSON.stringify(cal));
    // Not the mobile image's own 40 px.
    assert.notEqual(cal.cellPx, 40);
  });

  test("dragging a corner keeps the opposite corner fixed and the box square", () => {
    const box = boxAtCell(TRUTH, 2, 3);
    assert.deepEqual(box, { x: 200, y: 290, size: 240 });
    const grown = resizeBox(TRUTH, box, "se", { x: 6, y: 5.5 });
    assert.equal(grown.x, 200);
    assert.equal(grown.y, 290);
    assert.equal(grown.size, 320);
    const fromNw = resizeBox(TRUTH, box, "nw", { x: 1, y: 2 });
    assert.equal(fromNw.x + fromNw.size, 440);
    assert.equal(fromNw.y + fromNw.size, 530);
    assert.equal(fromNw.size, 320);
  });

  test("nudges move by canonical pixels and grow about the center", () => {
    const box = { x: 200, y: 290, size: 240 };
    assert.deepEqual(nudgeBox(box, 1, -1), { x: 201, y: 289, size: 240 });
    assert.deepEqual(nudgeBox(box, 0, 0, 2), { x: 199, y: 289, size: 242 });
    // Never smaller than one pixel per square.
    assert.equal(nudgeBox({ x: 0, y: 0, size: 3 }, 0, 0, -10).size, 3);
  });

  test("cells across by cells down fit the squares edge to edge", () => {
    const cal = calibrationFromCounts({ widthPx: 3000, heightPx: 2000 }, 30, 20);
    assert.equal(cal.cellPx, 100);
    assert.deepEqual(cal.originPx, { x: 0, y: 0 });
    assert.equal(cal.mismatch, 0);
    const off = calibrationFromCounts({ widthPx: 3000, heightPx: 2000 }, 30, 25);
    assert.equal(off.cellPx, 90);
    assert.ok(off.mismatch > 0.15);
  });

  test("the scene size covers the whole squares after the origin", () => {
    assert.deepEqual(fitBounds({ ...SIZE, ...TRUTH }), { w: 30, h: 20 });
    // Float error short of a whole square still counts it.
    assert.deepEqual(fitBounds({ widthPx: 2999.5, heightPx: 2000, cellPx: 100, originPx: { x: 0, y: 0 } }), { w: 30, h: 20 });
    // Never past the 200-cell limit, never below one cell.
    assert.deepEqual(fitBounds({ widthPx: 8192, heightPx: 10, cellPx: 20, originPx: { x: 0, y: 0 } }), { w: 200, h: 1 });
  });

  test("the counts start from the image's squares, not the scene's", () => {
    // A 20 x 14 square import whose origin falls half a square into the grid: its scene is 21 x 15.
    const imported = { widthPx: 1400, heightPx: 980, cellPx: 70, originPx: { x: -35, y: -35 } };
    const seed = imageSquares(imported);
    assert.deepEqual(seed, { across: 20, down: 14 });
    assert.equal(calibrationFromCounts(imported, seed.across, seed.down).mismatch, 0);
    assert.deepEqual(imageSquares({ widthPx: 8192, heightPx: 10, cellPx: 20, originPx: { x: 0, y: 0 } }), { across: 200, down: 1 });
  });

  test("after lining up the grid, the counts are the squares it covers from its first line (LP3-TABLE-3)", () => {
    // 24 x 16 squares of 70 px printed 20 px in and 12 px down, with a 15 px and a 9 px margin after them.
    const aligned = { widthPx: 1715, heightPx: 1141, cellPx: 70, originPx: { x: 20, y: 12 } };
    assert.deepEqual(imageSquares(aligned), { across: 24, down: 16 });
    assert.deepEqual(imageSquares(aligned), (({ w, h }) => ({ across: w, down: h }))(fitBounds(aligned)));
  });

  test("a box a hair off the lines of art whose squares start at its edge keeps every square (LP5-OPS-4)", () => {
    // 20 x 14 squares of 70 px, edge to edge. The box should cover the squares from (140, 140) to (350, 350).
    const map = { widthPx: 1400, heightPx: 980 };
    for (const corner of [139.5, 140.5]) {
      const cal = calibrationFromBox({ x: corner, y: corner, size: 210 });
      assert.deepEqual(cal, { cellPx: 70, originPx: { x: 0, y: 0 } }, `a box at ${corner}`);
      assert.deepEqual(fitBounds({ ...map, ...cal }), { w: 20, h: 14 });
    }
    // Rounding that lands exactly on a whole cell is 0 too.
    assert.deepEqual(calibrationFromBox({ x: 139.996, y: 140, size: 210 }).originPx, { x: 0, y: 0 });
  });

  test("an origin a tenth of a cell in is a real margin, and is kept (LP5-OPS-4)", () => {
    const cal = calibrationFromBox({ x: 147, y: 140 + 63, size: 210 });
    assert.deepEqual(cal.originPx, { x: 7, y: 63 });
    assert.deepEqual(fitBounds({ widthPx: 1400, heightPx: 980, ...cal }), { w: 19, h: 13 });
  });

  test("a found grid keeps its measured origin, and only one just under a whole square folds to the edge", () => {
    // 140 px squares on a 2000 x 1600 map, found at each of these origins.
    const map = { widthPx: 2000, heightPx: 1600 };
    const kept = (o: number) => calibrationFromFind({ cellPx: 140, originPx: { x: o, y: o } }).originPx;
    for (const o of [1, 6, 7.5, 133]) assert.deepEqual(kept(o), { x: o, y: o }, `an origin of ${o} stays on its lines`);
    assert.deepEqual(kept(6.0006), { x: 6, y: 6 }, "rounded as the app stores it");
    // 1.4 px is 1% of a square here. A line that close before the edge starts the first square at the edge.
    for (const o of [139, 139.9, -0.5]) assert.deepEqual(kept(o), { x: 0, y: 0 }, `an origin of ${o} is on the edge`);
    assert.deepEqual(fitBounds({ ...map, ...calibrationFromFind({ cellPx: 140, originPx: { x: 139.9, y: 139.9 } }) }), { w: 14, h: 11 }, "the first column and row stay in the scene");
    // A small square still folds a whole pixel: 1% of 40 px is less.
    assert.deepEqual(calibrationFromFind({ cellPx: 40, originPx: { x: 39.2, y: 38.9 } }).originPx, { x: 0, y: 38.9 });
    // Where a box the DM drew snaps, a find does not.
    assert.deepEqual(calibrationFromBox({ x: 6, y: 133, size: 420 }).originPx, { x: 0, y: 0 });
  });

  test("a calibration from a box stays inside the schema", () => {
    const tiny: Calibration = calibrationFromBox({ x: -5, y: -5, size: 0.5 });
    assert.equal(tiny.cellPx, 1);
    assert.ok(tiny.originPx.x >= 0 && tiny.originPx.x < 1);
  });

  describe("the scene size on hexes (LP28-B-HEX-1)", () => {
    const ROWS: HexGrid = { shape: "hex", orient: "rows" };
    const COLUMNS: HexGrid = { shape: "hex", orient: "columns" };
    const at = (widthPx: number, heightPx: number, cellPx = 70) => ({ widthPx, heightPx, cellPx, originPx: { x: 0, y: 0 } });
    /** How many hexes of each row, in order, a scene of these bounds holds on hex rows. */
    const rowLengths = (bounds: { w: number; h: number }) => {
      const lengths: number[] = [];
      for (const hex of sceneHexes(ROWS, bounds)) lengths[hex.row] = (lengths[hex.row] ?? 0) + 1;
      return lengths;
    };

    test("art named 12 x 8 on hex rows holds all 8 rows and 12 hexes in every row", () => {
      // fen_12x8.png: 12.5 hexes of 70 px wide, 2R + 7S = 7.217 tall (505 px reads 7.214).
      const fit = fitBounds(at(875, 505), ROWS);
      assert.deepEqual(fit, { w: 13, h: 8 });
      assert.deepEqual(rowLengths(fit).slice(0, 8), [13, 12, 13, 12, 13, 12, 13, 12]);
      // The squares' count leaves out the last row and the last hex of every odd row.
      assert.deepEqual(fitBounds(at(875, 505)), { w: 12, h: 7 });
      assert.equal(rowLengths({ w: 12, h: 7 }).length, 7);
    });

    test("art named 30 x 20 holds all 20 rows", () => {
      const fit = fitBounds(at(30.5 * 70, (2 * HEX_R + 19 * HEX_S) * 70), ROWS);
      assert.deepEqual(fit, { w: 31, h: 18 });
      assert.equal(rowLengths(fit).length, 20);
      assert.equal(rowLengths(fit)[19], 30);
    });

    test("hex columns count the other way", () => {
      // The mirror of 12 x 8 rows: 12.5 hexes tall, 7.217 wide.
      const fit = fitBounds(at(505, 875), COLUMNS);
      assert.deepEqual(fit, { w: 8, h: 13 });
      const cells = sceneHexes(COLUMNS, fit);
      assert.equal(cells.filter((c) => c.col === 7).length, 12);
      assert.equal(Math.max(...cells.map((c) => c.col)), 7);
      assert.deepEqual(fitBounds(at(505, 875)), { w: 7, h: 12 });
    });

    test("a single row or column has no half hex", () => {
      // 12 x 1 on rows: 12 hexes wide, one row tall, and a row needs 2R of height to hold a hex at all.
      assert.deepEqual(fitBounds(at(840, 81), ROWS), { w: 12, h: 2 });
      assert.equal(sceneHexes(ROWS, { w: 12, h: 2 }).length, 12);
      assert.deepEqual(fitBounds(at(81, 840), COLUMNS), { w: 2, h: 12 });
      assert.equal(sceneHexes(COLUMNS, { w: 2, h: 12 }).length, 12);
    });

    test("art smaller than a hex still gets a scene of one cell, and the largest is the schema's", () => {
      assert.deepEqual(fitBounds(at(30, 30), ROWS), { w: 1, h: 1 });
      assert.deepEqual(fitBounds(at(40_000, 40_000), ROWS), { w: 200, h: 200 });
    });

    test("the origin starts the count, as for squares", () => {
      assert.deepEqual(fitBounds({ widthPx: 875 + 35, heightPx: 505 + 70, cellPx: 70, originPx: { x: 35, y: 70 } }, ROWS), { w: 13, h: 8 });
    });

    test("any art: the scene holds every hex wholly inside it, and drops one when a cell shrinks", () => {
      // The oracle is the hex geometry itself: a hex is inside the art when its box is, within the same float slack.
      const slack = 0.02;
      let seed = 7;
      const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      for (let i = 0; i < 400; i++) {
        const cellPx = 20 + Math.floor(next() * 100);
        const across = 1 + next() * 40;
        const down = 1 + next() * 40;
        for (const grid of [ROWS, COLUMNS]) {
          const rows = grid.orient === "rows";
          const [along, deep] = rows ? [across, down] : [down, across];
          const art = [];
          for (let r = 0; r < 300; r++) {
            for (let c = 0; c < 300; c++) {
              const right = c + 1 + 0.5 * (r % 2);
              const bottom = HEX_R + r * HEX_S + HEX_R;
              if (right <= along + slack && bottom <= deep + slack) art.push({ c, r });
            }
          }
          const hexes = art.map(({ c, r }) => (rows ? { col: c, row: r } : { col: r, row: c }));
          const fit = fitBounds(at(Math.round(across * cellPx * 1000) / 1000, Math.round(down * cellPx * 1000) / 1000, cellPx), grid);
          const say = `${grid.orient} ${across.toFixed(3)} x ${down.toFixed(3)}`;
          if (fit.w >= 200 || fit.h >= 200) continue;
          for (const hex of hexes) assert.ok(hexInScene(grid, fit, hex), `${say}: ${JSON.stringify(hex)} is outside ${JSON.stringify(fit)}`);
          if (hexes.length === 0) continue;
          // Smallest: one cell less on either side loses a hex of the art (or the scene is one cell already).
          for (const less of [{ w: fit.w - 1, h: fit.h }, { w: fit.w, h: fit.h - 1 }]) {
            if (less.w < 1 || less.h < 1) continue;
            assert.ok(hexes.some((hex) => !hexInScene(grid, less, hex)), `${say}: ${JSON.stringify(less)} would hold it too`);
          }
        }
      }
    });
  });
});

describe("a box placed by a calibration stands for it", () => {
  // Two hundredths off the image's edge, as a hex find measures it, and well within the hand-drawn box's snap.
  const cal = { cellPx: 72, originPx: { x: 0.02, y: 0.01 } };

  test("the scene's own grid is no change, on squares and on hexes", () => {
    for (const g of [SQUARES, gridOfShape("hexRows"), gridOfShape("hexColumns")]) {
      const box = standingBox(cal, boxAt(cal, g, { x: 4.2, y: 3.1 }));
      assert.deepEqual(calibrationFromBox(box, g), cal);
    }
    // A negative origin, or one past a whole cell, as a map file gives, is kept too.
    const file = { cellPx: 70, originPx: { x: -35, y: 145 } };
    assert.deepEqual(calibrationFromBox(standingBox(file, boxAt(file, SQUARES, { x: 4, y: 4 }))), file);
  });

  test("a box moved from there is drawn by hand again", () => {
    const box = standingBox(cal, boxAt(cal, SQUARES, { x: 4, y: 4 }));
    assert.deepEqual(calibrationFromBox(nudgeBox(box, 0, 0)).originPx, { x: 0, y: 0 });
    assert.deepEqual(calibrationFromBox({ ...box }).originPx, { x: 0, y: 0 });
  });
});

/*
 * A nudge is a step from the grid on screen. Lines alone do not say which
 * cell is which: an origin a whole cell along draws the same ones, and every
 * token and wall would then stand a cell off the art.
 */
describe("a run of nudges from a saved grid", () => {
  const SHAPES = [SQUARES, gridOfShape("hexRows"), gridOfShape("hexColumns")];
  const near = (a: number, b: number, tol = 1e-4) => Math.abs(a - b) < tol;

  function run(seed: number) {
    let n = seed;
    const random = () => (n = (n * 48_271) % 2_147_483_647) / 2_147_483_647;
    const int = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
    const g = SHAPES[seed % 3]!;
    const cellPx = int(20, 200);
    // Within 3 px of either end of a cell, never before the image, in thirds, as a file can hold more digits than the box writes.
    const end = () => Math.abs((random() < 0.5 ? 0 : cellPx) + int(-900, 900) / 300);
    const saved = { cellPx, originPx: { x: end(), y: end() } };
    const box = standingBox(saved, boxAt(saved, g, { x: int(0, 30), y: int(0, 30) }));
    return { g, saved, int, box };
  }

  const MOVES = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

  test("a move adds its step and leaves the other axis as it was, and an ordinary map stops at the edge", () => {
    for (let seed = 1; seed <= 1500; seed++) {
      const t = run(seed);
      const edge = (["stop", "reduce", "free"] as const)[t.int(0, 2)]!;
      let box = t.box;
      for (let i = t.int(1, 12); i > 0; i--) {
        const was = calibrationFromBox(box, t.g);
        const [dx, dy] = MOVES[t.int(0, 3)]!;
        const far = t.int(0, 4) === 0 ? t.saved.cellPx : 1;
        box = steppedBox(was, box, dx * far, dy * far, 0, t.g, edge);
        const cal = calibrationFromBox(box, t.g);
        const at = `seed ${seed} ${edge}: ${JSON.stringify(cal)} from ${JSON.stringify(was)} by ${dx * far},${dy * far}`;
        const stops = edge !== "free" || isHex(t.g);
        for (const [axis, d] of [["x", dx * far], ["y", dy * far]] as const) {
          const want = stops ? Math.max(0, was.originPx[axis] + d) : was.originPx[axis] + d;
          if (d === 0) assert.equal(cal.originPx[axis], was.originPx[axis], at);
          else assert.ok(near(cal.originPx[axis], want), at);
        }
        assert.equal(cal.cellPx, was.cellPx, at);
        if (stops) assert.ok(!cameWithGrid({ map: cal as never }), at);
        const past = [was.originPx.x + dx * far, was.originPx.y + dy * far];
        // Right on the hundredth is rounding either way.
        if (past.every((v) => Math.abs(v + 0.01) > 1e-6)) assert.equal(stoppedAtEdge(box), stops && past.some((v) => v < -0.01), at);
      }
    }
  });

  test("a size step never moves the box's middle against the lines, except where it stops at the edge", () => {
    let stopped = 0;
    for (let seed = 1; seed <= 1800; seed++) {
      const t = run(seed);
      const edge = seed % 2 ? "stop" : "reduce";
      const ds = t.int(0, 1) ? 1 : -1;
      let box = t.box;
      for (let i = t.int(1, 40); i > 0; i--) {
        const was = calibrationFromBox(box, t.g);
        const { w, h } = boxSides(box, t.g);
        const mid = { x: box.x + w / 2, y: box.y + h / 2 };
        box = steppedBox(was, box, 0, 0, ds, t.g, edge);
        const cal = calibrationFromBox(box, t.g);
        const at = `seed ${seed} ${edge} ${ds}: ${JSON.stringify(cal)} from ${JSON.stringify(was)}`;
        assert.ok(cal.originPx.x >= 0 && cal.originPx.y >= 0, at);
        if (stoppedAtEdge(box)) {
          assert.equal(edge, "stop", at);
          assert.ok(cal.originPx.x === 0 || cal.originPx.y === 0, at);
          stopped++;
          continue;
        }
        const before = canonicalToWorld(was, mid);
        const after = canonicalToWorld(cal, mid);
        const d = { x: after.x - before.x, y: after.y - before.y };
        if (edge === "stop") assert.ok(near(d.x, 0, 0.02) && near(d.y, 0, 0.02), at);
        else {
          // The same spot among the lines: whole cells away, or on hexes whole rows, each half a hex along, then whole hexes.
          // An axis held at the corner may be up to ORIGIN_SNAP off.
          const slack = cal.originPx.x === 0 || cal.originPx.y === 0 ? 0.11 : 0.02;
          const whole = (v: number) => near(v, Math.round(v), slack);
          if (!isHex(t.g)) assert.ok(whole(d.x) && whole(d.y), at);
          else {
            const [along, across] = t.g.orient === "rows" ? [d.x, d.y] : [d.y, d.x];
            const down = across / HEX_S;
            assert.ok(whole(down) && whole(along - Math.round(down) / 2), at);
          }
          assert.ok(cal.originPx.x < cal.cellPx && cal.originPx.y < cal.cellPx, at);
        }
      }
    }
    assert.ok(stopped > 0, "no run reached the edge");
  });

  test("on an empty scene a size step near the corner holds the origin there, each axis on squares and both on hexes", () => {
    for (const g of SHAPES) {
      const saved = { cellPx: 70, originPx: { x: 0, y: 0 } };
      const box = standingBox(saved, boxAt(saved, g, { x: 2, y: 2 }));
      assert.deepEqual(calibrationFromBox(steppedBox(saved, box, 0, 0, 1, g, "reduce"), g).originPx, { x: 0, y: 0 });
    }
    const saved = { cellPx: 70, originPx: { x: 0, y: 0 } };
    const far = standingBox(saved, boxAt(saved, SQUARES, { x: 15, y: 2 }));
    const { x, y } = calibrationFromBox(steppedBox(saved, far, 0, 0, 1, SQUARES, "reduce")).originPx;
    assert.ok(x > 60 && y === 0, `${x},${y}`);
  });

  test("the nearest origin with the same lines, never before the image", () => {
    const at = (x: number, to: number) => nearestLines({ cellPx: 100, originPx: { x, y: 0 } }, { x: to, y: 0 }).originPx.x;
    assert.deepEqual([at(20, 120), at(80, 0), at(180, 0), at(20, 0)], [120, 80, 80, 20]);
    for (const g of SHAPES.slice(1)) {
      const saved = { cellPx: 100, originPx: { x: 30, y: 20 } };
      const rows = (g as { orient: string }).orient === "rows";
      const over = { cellPx: 100, originPx: { x: rows ? 80 : 30 + 100 * HEX_S, y: rows ? 20 + 100 * HEX_S : 70 } };
      const got = nearestLines(over, saved.originPx, g).originPx;
      assert.ok(Math.abs(got.x - 30) < 1e-4 && Math.abs(got.y - 20) < 1e-4, JSON.stringify(got));
    }
  });

  test("on hexes a candidate a hair before the image is refused", () => {
    const cal = { cellPx: 100, originPx: { x: 80, y: 100 * HEX_S - 0.00254 } };
    assert.deepEqual(nearestLines(cal, { x: 30, y: 0 }, gridOfShape("hexRows")), cal);
  });

  test("six size steps and six back are the box they started from, on squares and hexes", () => {
    for (const g of SHAPES) {
      const saved = { cellPx: 70, originPx: { x: 0, y: 0 } };
      const start = standingBox(saved, boxAt(saved, g, { x: 5, y: 4 }));
      for (const way of [1, -1]) {
        let box = start;
        const step = (d: number) => (box = steppedBox(calibrationFromBox(box, g), box, 0, 0, d, g, "stop"));
        for (let i = 0; i < 6; i++) step(way);
        for (let i = 0; i < 6; i++) step(-way);
        assert.equal(box, start);
        assert.deepEqual(calibrationFromBox(box, g), saved);
      }
      // A move between them forgets the way back.
      let box = steppedBox(saved, start, 0, 0, 1, g, "stop");
      box = steppedBox(calibrationFromBox(box, g), box, 1, 0, 0, g, "stop");
      assert.notEqual(steppedBox(calibrationFromBox(box, g), box, 0, 0, -1, g, "stop"), start);
    }
  });

  test("a size step at the smallest or largest cell is not one to go back over", () => {
    for (const [cellPx, way] of [[MIN_CELL_PX, -1], [MAX_CELL_PX, 1]] as const) {
      const saved = { cellPx, originPx: { x: 0, y: 0 } };
      const start = standingBox(saved, boxAt(saved, SQUARES, { x: 2, y: 2 }));
      let box = start;
      const step = (d: number) => (box = steppedBox(calibrationFromBox(box), box, 0, 0, d, SQUARES, "stop"));
      step(way);
      step(way);
      assert.equal(box, start);
      step(-way);
      step(-way);
      assert.notEqual(calibrationFromBox(box).cellPx, cellPx);
    }
  });

  test("on a map that came with its grid a size step keeps the cells, before the image too", () => {
    const saved = { cellPx: 70, originPx: { x: 0, y: 0 } };
    const box = standingBox(saved, boxAt(saved, SQUARES, { x: 15, y: 10 }));
    const cal = calibrationFromBox(steppedBox(saved, box, 0, 0, 3));
    assert.equal(cal.cellPx, 71);
    assert.ok(cal.originPx.x < -15 && cal.originPx.y < -10, JSON.stringify(cal));
  });

  test("the reviewed case: a nudge down leaves an origin 2 px under a whole cell across", () => {
    const saved = { cellPx: 100, originPx: { x: 98, y: 0 } };
    const box = standingBox(saved, boxAt(saved, SQUARES, { x: 4, y: 4 }));
    assert.deepEqual(calibrationFromBox(steppedBox(saved, box, 0, 1, 0)).originPx, { x: 98, y: 1 });
    assert.deepEqual(calibrationFromBox(steppedBox(saved, box, 2, 0, 0)).originPx, { x: 100, y: 0 });
  });

  test("a box dragged a few pixels off steps with its corner on the lines it shows", () => {
    const box = { x: 264, y: 258, size: 261 };
    const moved = steppedBox(calibrationFromBox(box), box, 1, 0, 0);
    assert.deepEqual([moved, calibrationFromBox(moved)], [{ x: 262, y: 261, size: 261 }, { cellPx: 87, originPx: { x: 1, y: 0 } }]);
  });

  test("past where a move stops, a dragged box starts the grid", () => {
    const dragged = { x: 331, y: 261, size: 261 };
    assert.deepEqual(calibrationFromBox(dragged).originPx, { x: 70, y: 0 });
    assert.deepEqual(calibrationFromBox(steppedBox(calibrationFromBox(dragged), dragged, -1, 0, 0, SQUARES, "stop")).originPx, { x: 69, y: 0 });
  });

  test("the box stays on the lines where a grid stops", () => {
    for (const g of SHAPES) {
      const saved = { cellPx: 100, originPx: { x: 0, y: 0 } };
      const box = standingBox(saved, boxAt(saved, g, { x: 4, y: 3 }));
      for (const [dx, dy] of [[-1, 0], [0, -1]] as const) {
        const held = steppedBox(saved, box, dx, dy, 0, g, "stop");
        assert.ok(near(held.x, box.x) && near(held.y, box.y) && stoppedAtEdge(held), `${held.x},${held.y}`);
        assert.deepEqual(calibrationFromBox(held, g), saved);
      }
    }
  });
});
