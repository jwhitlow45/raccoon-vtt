import assert from "node:assert/strict";
import { test } from "node:test";
import { chance, int, pick, rng } from "#shared/testutil.ts";
import { MAX_SCALE, MIN_SCALE, type Insets } from "../lib/camera.ts";
import { TOP_DOWN, toView, viewBox } from "../lib/view.ts";
import { clearBeforeFloor, clearMap, fitScale, frameCamera, readableCellPx, ruleZ, underFloor, type Cover, type Target } from "./clearMap.ts";

const RUNS = 4000;

function layout(r: () => number) {
  const viewport = { width: int(r, 300, 1600), height: int(r, 300, 1000) };
  const bars = { top: int(r, 0, 110), right: chance(r, 0.2) ? int(r, 0, 40) : 0, bottom: int(r, 0, 110), left: chance(r, 0.2) ? int(r, 0, 40) : 0 };
  const covers = Array.from({ length: int(r, 0, 4) }, (): Cover => {
    const width = int(r, 20, viewport.width);
    const height = int(r, 20, viewport.height);
    return { box: { left: int(r, -20, viewport.width), top: int(r, -20, viewport.height), width, height }, edge: pick(r, [null, null, "top", "right", "bottom", "left"] as const) };
  });
  const side = int(r, 5, 120);
  return { viewport, bars, covers, ui: pick(r, [0.85, 1, 1.3, 2]), shows: chance(r, 0.5) ? { width: side, height: side } : undefined };
}

/** What a part is worth to a move: enough to frame in, enough for what it shows, or neither. */
function worth(viewport: { width: number; height: number }, clear: Insets, ui: number, shows: { width: number; height: number } | undefined): number {
  if (!underFloor(viewport, clear, ui)) return 2;
  return shows && viewport.width - clear.left - clear.right >= shows.width && viewport.height - clear.top - clear.bottom >= shows.height ? 1 : 0;
}

test("the clear map meets no cover it kept, holds the least worth framing in, what the move shows, or only the bars, and never shrinks them", () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const { viewport, bars, covers, ui, shows } = layout(r);
    const label = `seed ${seed}`;
    const clear = clearMap(viewport, bars, covers, ui, shows);
    assert.ok(clear !== "wait", label);
    for (const side of ["top", "right", "bottom", "left"] as const) assert.ok(clear[side] >= bars[side], `${label}: ${side}`);
    // The covers it kept are the longest run from the first that gives this answer.
    const kept = [...Array(covers.length + 1).keys()].reverse().find((n) => {
      const c = clearBeforeFloor(viewport, bars, covers.slice(0, n), ui, shows);
      return n === 0 || worth(viewport, c, ui, shows) > 0;
    })!;
    assert.deepEqual(clear, clearBeforeFloor(viewport, bars, covers.slice(0, kept), ui, shows), label);
    if (kept > 0) assert.ok(worth(viewport, clear, ui, shows) > 0, label);
    const right = viewport.width - clear.right;
    const bottom = viewport.height - clear.bottom;
    for (const { box } of covers.slice(0, kept)) {
      const meets: boolean = box.left < right && box.left + box.width > clear.left && box.top < bottom && box.top + box.height > clear.top;
      assert.equal(meets, false, `${label}: ${JSON.stringify({ box, clear })}`);
    }
  }
});

test("no choice of sides leaves more of the map worth framing in, whatever order the covers come in", () => {
  const sides = ["top", "right", "bottom", "left"] as const;
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const { viewport, bars, covers, ui, shows } = layout(r);
    const area = (clear: Insets) => Math.max(0, viewport.width - clear.left - clear.right) * Math.max(0, viewport.height - clear.top - clear.bottom);
    const rank = (clear: Insets) => worth(viewport, clear, ui, shows) * 1e9 + area(clear);
    const every = covers.reduce<Insets[]>(
      (all, { box, edge }) =>
        all.flatMap((c) => {
          const reach = { right: viewport.width - box.left, bottom: viewport.height - box.top, left: box.left + box.width, top: box.top + box.height };
          return (edge === null ? sides : [edge]).map((side) => ({ ...c, [side]: Math.max(c[side], reach[side]) }));
        }),
      [bars],
    );
    const most = Math.max(...every.map(rank));
    assert.equal(rank(clearBeforeFloor(viewport, bars, covers, ui, shows)), most, `seed ${seed}`);
    assert.equal(rank(clearBeforeFloor(viewport, bars, [...covers].reverse(), ui, shows)), most, `seed ${seed}, the other way round`);
  }
});

function target(r: () => number): Target {
  const box = { x: int(r, 0, 40), y: int(r, 0, 40), width: pick(r, [0.5, 1, 2, 3, 4]), height: pick(r, [0.5, 1, 2, 3, 4]) };
  return {
    body: viewBox(TOP_DOWN, box),
    grown: viewBox(TOP_DOWN, { x: box.x - 1, y: box.y - 1, width: box.width + 2, height: box.height + 2 }),
    middle: toView(TOP_DOWN, { x: box.x + box.width / 2, y: box.y + box.height / 2 }),
    cell: pick(r, [1, Math.SQRT2]),
  };
}

test("rule Z stays between the readable zoom and the fit, with less room round the target in a small part, keeps a zoom already there, and never falls as the zoom it starts from grows", () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const { viewport, bars, covers, ui, shows } = layout(r);
    const clear = clearMap(viewport, bars, covers, ui, shows);
    assert.ok(clear !== "wait");
    const t = target(r);
    const zoom = (from: number) => ruleZ(viewport, clear, t, from, ui);
    const fit = zoom(MAX_SCALE);
    const least = zoom(MIN_SCALE);
    const holds = fitScale(viewport, clear, underFloor(viewport, clear, ui) ? { grown: t.body, middle: t.middle } : t);
    assert.ok(Math.abs(least - Math.max(MIN_SCALE, Math.min(readableCellPx(ui) / t.cell, holds))) < 1e-9, `seed ${seed}`);
    assert.ok(fit <= holds, `seed ${seed}: the whole of it shows`);
    let before = 0;
    for (const from of [4, 11, 20, 33, 47, 80, 160, 400]) {
      const to = zoom(from);
      assert.ok(to >= least && to <= fit, `seed ${seed}: from ${from}`);
      if (from >= least && from <= fit) assert.equal(to, from, `seed ${seed}: from ${from}`);
      assert.ok(to >= before, `seed ${seed}: from ${from}`);
      before = to;
    }
  }
});

test("a shift leaves the token as clear as the map allows and does nothing twice, and show if hidden then has nothing to do", () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const { viewport, bars, covers, ui, shows } = layout(r);
    const clear = clearMap(viewport, bars, covers, ui, shows);
    assert.ok(clear !== "wait");
    const t = target(r);
    const from = { x: int(r, -2000, 2000), y: int(r, -2000, 2000), scale: pick(r, [8, 20, 33, 60, 150, 400]) };
    const to = frameCamera(viewport, clear, t, from, "shift");
    assert.equal(to.scale, from.scale);
    const again = frameCamera(viewport, clear, t, to, "shift");
    assert.ok(Math.abs(again.x - to.x) < 1e-6 && Math.abs(again.y - to.y) < 1e-6, `seed ${seed}`);
    const free = { w: viewport.width - clear.left - clear.right, h: viewport.height - clear.top - clear.bottom };
    const fitsBody = t.body.width * to.scale <= free.w && t.body.height * to.scale <= free.h;
    const fitsRoom = t.grown.width * to.scale <= free.w && t.grown.height * to.scale <= free.h;
    if (fitsBody && fitsRoom) assert.equal(frameCamera(viewport, clear, t, to, "showIfHidden"), to, `seed ${seed}`);
  }
});
