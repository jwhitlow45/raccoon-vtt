import assert from "node:assert/strict";
import { test } from "node:test";
import { clearBox, markerFrame, revealShift, type Box } from "./reveal.ts";

const box = (x0: number, y0: number, w: number, h = w): Box => ({ x0, y0, x1: x0 + w, y1: y0 + h });
const moved = (b: Box, by: { dx: number; dy: number }): Box => ({ x0: b.x0 + by.dx, y0: b.y0 + by.dy, x1: b.x1 + by.dx, y1: b.y1 + by.dy });
const CLEAR = clearBox({ width: 400, height: 700 }, { top: 60, right: 0, bottom: 140, left: 0 });

test("a marker that stands clear by a cell moves nothing", () => {
  assert.deepEqual(CLEAR, { x0: 0, y0: 60, x1: 400, y1: 560 });
  assert.deepEqual(revealShift(CLEAR, box(40, 100, 80), box(40, 100, 40)), { dx: 0, dy: 0 });
});

test("one near an edge or past it pans just enough to stand a cell inside", () => {
  const aim = box(10, 100, 40);
  assert.deepEqual(revealShift(CLEAR, aim, aim), { dx: 30, dy: 0 });
  assert.deepEqual(revealShift(CLEAR, box(330, 540, 80), box(330, 540, 40)), { dx: -50, dy: -100 });
  assert.deepEqual(revealShift(CLEAR, box(900, 2000, 40), box(900, 2000, 40)), { dx: -580, dy: -1520 }, "off screen altogether, as a start pulled into the scene may be");
});

test("the room round it is cut to what the clear map has", () => {
  // 380 px of ghosts in 400 px of map leave 10 px a side, not a 40 px cell.
  const ghosts = box(100, 200, 380, 80);
  const at = moved(ghosts, revealShift(CLEAR, ghosts, box(100, 200, 40)));
  assert.deepEqual([at.x0, at.x1], [10, 390]);
  assert.deepEqual(revealShift(CLEAR, at, box(at.x0, 200, 40)), { dx: 0, dy: 0 }, "and stands still from then on");
});

test("ghosts larger than the clear map give way to the cell aimed at, which is ringed and kept in view", () => {
  const ghosts = box(-100, 0, 600);
  const aim = box(380, 300, 40);
  assert.deepEqual(markerFrame(CLEAR, ghosts, aim), { keeps: "cell", ring: aim });
  assert.deepEqual(revealShift(CLEAR, ghosts, aim), { dx: -60, dy: 0 });
});

test("a cell larger than the clear map is centered on its aim, with a ring that fits", () => {
  const phone = clearBox({ width: 320, height: 568 }, { top: 60, right: 0, bottom: 200, left: 0 });
  const aim = box(-50, 40, 400);
  const frame = markerFrame(phone, aim, aim);
  assert.equal(frame.keeps, "point");
  assert.equal(frame.ring.x1 - frame.ring.x0, 292, "the clear map's 308 px of height, its shorter side, less 16");
  // A phone on its side: too short for the cell and wide enough for it, where the cell's own room would do off the middle.
  const sideways = clearBox({ width: 1400, height: 390 }, { top: 60, right: 0, bottom: 60, left: 0 });
  const at = moved(aim, revealShift(sideways, aim, aim));
  assert.deepEqual([(at.x0 + at.x1) / 2, (at.y0 + at.y1) / 2], [700, 195], "both ways");
});

test("every marker ends up in view, and a second look moves nothing", () => {
  let seed = 7;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2000; i++) {
    const clear = clearBox({ width: 200 + r() * 1400, height: 200 + r() * 900 }, { top: r() * 90, right: r() * 60, bottom: r() * 100, left: 0 });
    const cell = 4 + r() * 396;
    const aim = box(r() * 4000 - 2000, r() * 4000 - 2000, cell);
    const n = 1 + Math.floor(r() * 8);
    const ghosts = { x0: aim.x0 - cell * Math.floor(r() * n), y0: aim.y0 - cell * Math.floor(r() * n), x1: aim.x1 + cell * Math.floor(r() * n), y1: aim.y1 + cell * Math.floor(r() * n) };
    const by = revealShift(clear, ghosts, aim);
    const { ring } = markerFrame(clear, moved(ghosts, by), moved(aim, by));
    const eps = 1e-6;
    assert.ok(ring.x0 >= clear.x0 - eps && ring.x1 <= clear.x1 + eps && ring.y0 >= clear.y0 - eps && ring.y1 <= clear.y1 + eps, `run ${i}: ${JSON.stringify({ clear, ring })}`);
    const again = revealShift(clear, moved(ghosts, by), moved(aim, by));
    assert.ok(Math.hypot(again.dx, again.dy) < 1e-6, `run ${i}: a second look`);
  }
});
