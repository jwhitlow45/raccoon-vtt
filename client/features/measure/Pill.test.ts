import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setBoardInterfaceScale } from "../../lib/boardScale.ts";
import type { Box } from "../../lib/boardText.ts";

const { BoardViewContext, boardViewOf, boardViewsOf } = await import("../../canvas/boardView.ts");
const { MarkPill } = await import("../../canvas/IsoParts.tsx");
const { IsoGroundContext } = await import("../../canvas/relief/context.ts");
const { isometric, toWorld } = await import("../../lib/view.ts");
const { measurePill } = await import("../../canvas/measureText.ts");
const { Pill, PillStack, leaningTag, pillGeometry, pillPlace, pillReach, pillStackPlace } = await import("./Pill.tsx");
const { theme } = await import("../../lib/theme.ts");

/*
 * The board's readouts (docs/design/design-v1-look-pass-2.md 2.11): one size at
 * every zoom, grown with the interface size, kept inside the map the bars
 * leave clear, and a drag's label and its warnings placed as one stack.
 */

/** Runs `fn` at an interface size, then puts 100% back. */
function at<T>(ui: number, fn: () => T): T {
  setBoardInterfaceScale(ui);
  try {
    return fn();
  } finally {
    setBoardInterfaceScale(1);
  }
}

const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} against ${b}`);
const inside = (box: Box, view: Box, what: string) =>
  assert.ok(box.x0 >= view.x0 - 1e-9 && box.y0 >= view.y0 - 1e-9 && box.x1 <= view.x1 + 1e-9 && box.y1 <= view.y1 + 1e-9, `${what}: ${JSON.stringify(box)} leaves ${JSON.stringify(view)}`);
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

describe("a readout's size", () => {
  test("a ruler's total grows with the interface size and keeps one size at every zoom", () => {
    const base = pillGeometry({ value: "30 ft", scale: 40, size: "screen", boardPx: null });
    for (const ui of [0.85, 1.15, 1.3]) {
      const g = at(ui, () => pillGeometry({ value: "30 ft", scale: 40, size: "screen", boardPx: null }));
      const zoomed = at(ui, () => pillGeometry({ value: "30 ft", scale: 90, size: "screen", boardPx: null }));
      assert.equal(g.fontSize, Math.round(15 * ui * 2) / 2, `the text at ${ui}`);
      assert.ok(Math.abs(g.height / base.height - ui) < 0.03, `the height at ${ui}: ${g.height} against ${base.height}`);
      assert.ok(Math.abs(g.width / base.width - ui) < 0.06, `the width at ${ui}: ${g.width} against ${base.width}`);
      assert.deepEqual(zoomed, g, "the zoom changes nothing");
    }
  });

  test("a small readout's padding and a pointed pill's pointer grow with it", () => {
    const base = pillGeometry({ value: "No way through", scale: 40, size: "screen", small: true, above: true, boardPx: null });
    const big = at(1.3, () => pillGeometry({ value: "No way through", scale: 40, size: "screen", small: true, above: true, boardPx: null }));
    assert.equal(base.padding, 4);
    assert.equal(big.padding, 5);
    assert.equal(base.pointer, 6);
    assert.equal(big.pointer, 8);
    // The box token labels keep off is the box drawn: the pointer counts in it.
    const box = at(1.3, () => pillPlace({ x: 10, y: 10, scale: 40, value: "No way through", size: "screen", small: true, above: true, boardPx: null }, null).box);
    near((box.y1 - box.y0) * 40, big.height + big.pointer, "the pointed box's height");
  });

  test("a map pill keeps following the map, its size already holding the interface size", () => {
    const base = pillGeometry({ name: "Fireball", scale: 40, size: "map", small: true, boardPx: null });
    const big = at(1.3, () => pillGeometry({ name: "Fireball", scale: 40, size: "map", small: true, boardPx: null }));
    assert.equal(base.fontSize, 12);
    assert.equal(big.fontSize, 15.5);
  });
});

describe("where a readout slides", () => {
  // A 390 x 844 phone: the map's camera, and the bars over it.
  const cam = { x: 0, y: 100, scale: 20 };
  const size = { width: 390, height: 844 };
  const insets = { top: 52, right: 0, bottom: 113, left: 0 };

  test("the board's view is the canvas less the bars, in cells", () => {
    const view = boardViewOf(cam, size, insets);
    near(view.x0, 0, "left");
    near(view.y0, (52 - 100) / 20, "top: under the top bar");
    near(view.x1, 390 / 20, "right");
    near(view.y1, (844 - 113 - 100) / 20, "bottom: over the toolbar and the tool's options");
    const bare = boardViewOf(cam, size, { top: 0, right: 0, bottom: 0, left: 0 });
    near(bare.y0, -100 / 20, "no bars, the canvas's edge");
  });

  test("a total at the top bar slides under it, not under the bar, at 100% and 130%", () => {
    const view = boardViewOf(cam, size, insets);
    for (const ui of [1, 1.3]) {
      const place = at(ui, () => pillPlace({ x: 5, y: -3.5, scale: 20, value: "45 ft", size: "screen", offsetPx: 18, boardPx: null }, view));
      inside(place.box, view, `at ${ui}`);
      near(place.box.y0, view.y0 + 4 / 20, `its top 4 px under the bar at ${ui}`);
    }
  });
});

describe("a stack of readouts", () => {
  const cam = { x: 0, y: 0, scale: 20 };
  const view = boardViewOf(cam, { width: 390, height: 844 }, { top: 52, right: 0, bottom: 113, left: 0 });
  const label = { value: "35 ft · 5 ft left\n+5 ft for difficult terrain", size: "screen" as const, color: "#fff" };
  const ends = { value: "Ends in Goblin 2's space", size: "screen" as const, color: "#fa0", small: true };
  const crosses = { value: "Crosses Hidden Pit", size: "screen" as const, color: "#fa0", small: true };

  /** Each pill's box in a stack's place, from its corner and its own size. */
  function boxes(input: Parameters<typeof pillStackPlace>[0], ui: number): Box[] {
    return at(ui, () => {
      const place = pillStackPlace(input, view);
      return input.pills.map((p, i) => {
        const g = pillGeometry({ ...p, scale: input.scale, boardPx: null });
        const c = place.places[i]!;
        return { x0: c.x, y0: c.y, x1: c.x + g.width / input.scale, y1: c.y + g.height / input.scale };
      });
    });
  }

  test("stands label first, each warning under the last, all at one left edge", () => {
    const [a, b, c] = boxes({ x: 5, y: 10, scale: 20, offsetPx: 4, pills: [label, ends, crosses], boardPx: null }, 1);
    near(a!.x0, 5 + 4 / 20, "the label's corner is the point and the offset");
    near(b!.y0, a!.y1 + 4 / 20, "a 4 px gap");
    near(c!.y0, b!.y1 + 4 / 20, "a 4 px gap");
    assert.equal(a!.x0, b!.x0);
    assert.equal(b!.x0, c!.x0);
  });

  for (const ui of [1, 1.3]) {
    test(`clamped as one box at the bottom-right corner at ${Math.round(ui * 100)}%: no warning leaves the view or lands on the label`, () => {
      // The drop at the map's bottom-right corner, under the toolbar.
      const corner = { x: view.x1 - 0.2, y: view.y1 - 0.2 };
      const placed = boxes({ ...corner, scale: 20, offsetPx: 4, pills: [label, ends, crosses], boardPx: null }, ui);
      for (const [i, box] of placed.entries()) inside(box, view, `pill ${i}`);
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.ok(!overlaps(placed[i]!, placed[j]!), `pills ${i} and ${j} overlap`);
      const whole = at(ui, () => pillStackPlace({ ...corner, scale: 20, offsetPx: 4, pills: [label, ends, crosses], boardPx: null }, view).box);
      near(whole.y1, view.y1 - 4 / 20, "the stack's foot 4 px over the bars");
      near(whole.x1, Math.max(...placed.map((b) => b.x1)), "as wide as its widest pill");
      near(whole.x1, view.x1 - 4 / 20, "its widest pill 4 px in from the edge");
    });
  }

  test("held at the other edges as one box too", () => {
    for (const point of [
      { x: view.x0 - 3, y: 20 },
      { x: 8, y: view.y0 - 3 },
      { x: view.x0 - 3, y: view.y0 - 3 },
    ]) {
      const placed = boxes({ ...point, scale: 20, offsetPx: 4, pills: [label, ends, crosses], boardPx: null }, 1.3);
      for (const [i, box] of placed.entries()) inside(box, view, `pill ${i} from ${JSON.stringify(point)}`);
      assert.ok(placed[1]!.y0 > placed[0]!.y1 && placed[2]!.y0 > placed[1]!.y1, "the order holds");
    }
  });

  test("a pill with no words takes no room", () => {
    const [a, b] = boxes({ x: 5, y: 10, scale: 20, offsetPx: 4, pills: [label, { size: "screen", color: "#fa0", small: true }, ends], boardPx: null }, 1).filter((_, i) => i !== 1);
    near(b!.y0, a!.y1 + 4 / 20, "the next one keeps the one gap");
  });
});

describe("a pointed pill at the screen's edge (docs/design/design-v1-polish.md R4)", () => {
  // A 390 x 844 phone at 40 px a cell, with its bars over the map.
  const scale = 40;
  const view = boardViewOf({ x: 0, y: 0, scale }, { width: 390, height: 844 }, { top: 52, right: 0, bottom: 113, left: 0 });
  const name = { name: "Poisoned needle in the lock", size: "map" as const, small: true, maxLines: 1 as const, scale };

  /** Where the pointer's tip stands, in cells: the Label's point, leaned along the body's edge. */
  const tipOf = (place: ReturnType<typeof pillPlace>) => place.x + place.lean / scale;

  for (const ui of [1, 1.3]) {
    for (const side of ["left", "right"] as const) {
      for (const way of ["above", "below"] as const) {
        test(`${way} a point 10 px from the ${side} edge at ${Math.round(ui * 100)}%: the body inside the view, the pointer's tip on the point`, () => {
          const point = { x: side === "left" ? view.x0 + 10 / scale : view.x1 - 10 / scale, y: (view.y0 + view.y1) / 2 };
          const place = at(ui, () => pillPlace({ ...name, ...point, [way]: true, boardPx: null }, view));
          const g = at(ui, () => pillGeometry({ ...name, ...point, [way]: true, boardPx: null }));
          inside(place.box, view, "the body");
          near(tipOf(place), point.x, "the tip's x");
          near(place.y, point.y, "the tip's y: a pointed pill never slides up or down");
          near((place.box.x1 - place.box.x0) * scale, g.width, "the name keeps its width");
          // The tip stays on the straight part of the edge, clear of the rounded corners.
          assert.ok(Math.abs(place.lean) <= g.width / 2 - theme.radius.sm + 1e-9, `the lean ${place.lean} reaches into a corner of ${g.width}`);
          assert.ok(Math.abs(place.lean) > 0, "it slid, so the pointer leans");
        });
      }
    }
  }

  test("away from the edges it stands centered on its point, its pointer in the middle", () => {
    const point = { x: (view.x0 + view.x1) / 2, y: (view.y0 + view.y1) / 2 };
    const place = pillPlace({ ...name, ...point, above: true, boardPx: null }, view);
    near((place.box.x0 + place.box.x1) / 2, point.x, "centered");
    near(place.x, point.x, "the Label at the point");
    assert.equal(place.lean, 0);
  });

  test("a point past the edge keeps the pointer on it, the body following it out rather than leaving it", () => {
    const point = { x: view.x1 + 1, y: (view.y0 + view.y1) / 2 };
    const place = pillPlace({ ...name, ...point, above: true, boardPx: null }, view);
    const g = pillGeometry({ ...name, ...point, above: true, boardPx: null });
    near(tipOf(place), point.x, "the tip's x");
    near(place.box.x1, point.x + theme.radius.sm / scale, "the body stops a corner past it");
    near(place.lean, g.width / 2 - theme.radius.sm, "the pointer at the straight edge's end");
  });

  test("with no view it stays centered", () => {
    const place = pillPlace({ ...name, x: view.x1, y: 5, above: true, boardPx: null }, null);
    near((place.box.x0 + place.box.x1) / 2, view.x1, "centered");
    assert.equal(place.lean, 0);
  });

  test("a side puts the body beside its point, the pointer at the body's near end, and the view still slides it in (LP48-ISO-1)", () => {
    const point = { x: (view.x0 + view.x1) / 2, y: (view.y0 + view.y1) / 2 };
    const g = pillGeometry({ ...name, ...point, below: true, boardPx: null });
    const corner = theme.radius.sm / scale;
    // Where the view leaves room on that side, and with no view.
    for (const [v, x] of [[null, point.x], [view, view.x1 - 10 / scale]] as const) {
      const left = pillPlace({ ...name, x, y: point.y, below: true, side: "left", boardPx: null }, v);
      near(left.box.x1, x + corner, "left: the body stops a corner past the point");
      near(tipOf(left), x, "left: the tip on the point");
    }
    for (const [v, x] of [[null, point.x], [view, view.x0 + 10 / scale]] as const) {
      const right = pillPlace({ ...name, x, y: point.y, below: true, side: "right", boardPx: null }, v);
      near(right.box.x0, x - corner, "right: the body starts a corner before the point");
      near(right.lean, -(g.width / 2 - theme.radius.sm), "right: the pointer at the straight edge's start");
    }
    const atEdge = { x: view.x0 + 10 / scale, y: point.y };
    const place = pillPlace({ ...name, ...atEdge, above: true, side: "left", boardPx: null }, view);
    inside(place.box, view, "a left body at the left edge slides back in");
    near(tipOf(place), atEdge.x, "its tip still on the point");
    const reach = pillReach({ ...name, ...point, below: true, boardPx: null });
    for (const side of ["left", "right"] as const) {
      const box = pillPlace({ ...name, ...point, below: true, side, boardPx: null }, null).box;
      assert.ok(box.x0 >= reach.x0 - 1e-9 && box.x1 <= reach.x1 + 1e-9, `${side} lies inside the reach that labels keep off`);
    }
  });

  test("its reach spans every place a view can slide it to, and a plain pill's is its box", () => {
    const point = { x: 8, y: 20 };
    const reach = pillReach({ ...name, ...point, below: true, boardPx: null });
    const w = pillGeometry({ ...name, ...point, below: true, boardPx: null }).width / scale;
    const corner = theme.radius.sm / scale;
    near(reach.x0, point.x - w + corner, "slid left to its end");
    near(reach.x1, point.x + w - corner, "slid right to its end");
    assert.deepEqual([reach.y0, reach.y1], [pillPlace({ ...name, ...point, below: true, boardPx: null }, null).box.y0, pillPlace({ ...name, ...point, below: true, boardPx: null }, null).box.y1], "never up or down");
    for (const edge of [point.x - 1, point.x + 1]) {
      const v = edge < point.x ? { ...view, x0: edge, x1: edge + 50 } : { ...view, x0: edge - 50, x1: edge };
      const box = pillPlace({ ...name, ...point, below: true, boardPx: null }, v).box;
      assert.ok(box.x0 >= reach.x0 - 1e-9 && box.x1 <= reach.x1 + 1e-9, `slid to ${JSON.stringify(box)}, past ${JSON.stringify(reach)}`);
    }
    const plain = { value: "30 ft", size: "screen" as const, scale, x: 3, y: 4, offsetPx: 18 };
    assert.deepEqual(pillReach({ ...plain, boardPx: null }), pillPlace({ ...plain, boardPx: null }, null).box);
  });
});

describe("a pointed pill at the bars", () => {
  const scale = 40;
  const view = boardViewOf({ x: 0, y: 0, scale }, { width: 390, height: 844 }, { top: 52, right: 0, bottom: 113, left: 0 });
  const name = { name: "Poisoned needle in the lock", size: "map" as const, small: true, maxLines: 1 as const, scale, offsetPx: 4, boardPx: null };
  const x = (view.x0 + view.x1) / 2;
  const tall = (() => {
    const g = pillGeometry(name);
    return (g.height + g.pointer + 4) / scale;
  })();

  test("flips over its point rather than lie under a bar, its pointer turned with it, and only where the other side fits", () => {
    for (const [what, way, y, pointer] of [
      ["over a point with room above", { above: true }, view.y0 + tall + 0.01, "down"],
      ["over a point just under the top bar", { above: true }, view.y0 + tall - 0.01, "up"],
      ["under a point with room below", { below: true }, view.y1 - tall - 0.01, "up"],
      ["under a point just over the toolbar", { below: true }, view.y1 - tall + 0.01, "down"],
      ["over a point under the top bar itself", { above: true }, view.y0 - 0.2, "down"],
      ["under a point under the toolbar itself", { below: true }, view.y1 + 0.2, "up"],
    ] as const) {
      const place = pillPlace({ ...name, x, y, ...way }, view);
      assert.equal(place.pointer, pointer, what);
      near(place.y, pointer === "down" ? y - 4 / scale : y + 4 / scale, `${what}: its tip by the point`);
      near(pointer === "down" ? place.box.y1 : place.box.y0, place.y, `${what}: its box from the tip`);
      if (y > view.y0 && y < view.y1) inside(place.box, view, what);
    }
  });

  test("keeps its side in a map too low for either, and with no view", () => {
    const low = { ...view, y0: 5, y1: 5 + tall * 1.5 };
    for (const v of [low, null]) {
      assert.equal(pillPlace({ ...name, x, y: 5.6, above: true }, v).pointer, "down");
      assert.equal(pillPlace({ ...name, x, y: 5.6, below: true }, v).pointer, "up");
    }
  });

  test("its reach, which labels keep off, stays on the side it asks for, or in a view on the side it has there", () => {
    const y = view.y0 + 0.1;
    const pill = { ...name, x, y, above: true };
    assert.ok(pillReach(pill).y1 <= y);
    const turned = pillReach(pill, view);
    const { box } = pillPlace(pill, view);
    assert.deepEqual([turned.y0, turned.y1], [box.y0, box.y1]);
    assert.ok(box.y0 >= y && turned.x0 <= box.x0 && turned.x1 >= box.x1);
    // Wherever along the bar it slides.
    assert.deepEqual([turned.x0, turned.x1], [pillReach(pill).x0, pillReach(pill).x1]);
  });

  test("in Isometric it keeps its side", () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      const views = boardViewsOf({ x: 0, y: 0, scale }, { width: 390, height: 844 }, { top: 52, right: 0, bottom: 113, left: 0 });
      const ground = (all: boolean) => ({ turn: 0, fog: { all }, place: "upright", ground: () => 0 }) as never;
      // A point whose place in the turned view lies just under the top bar.
      const at = toWorld(isometric(0), { x, y: view.y0 + 0.2 } as never, 0);
      const drawn = (all: boolean) => renderToStaticMarkup(createElement(IsoGroundContext.Provider, { value: ground(all) }, createElement(BoardViewContext.Provider, { value: views }, createElement(MarkPill, { ...name, ...at, color: "#fff", above: true }))));
      for (const all of [true, false]) assert.match(drawn(all), /pointer-?direction="down"/i);
    } finally {
      console.error = quiet;
    }
  });

  test("is drawn pointing the way it was placed", () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      const views = boardViewsOf({ x: 0, y: 0, scale }, { width: 390, height: 844 }, { top: 52, right: 0, bottom: 113, left: 0 });
      const drawn = (y: number) => renderToStaticMarkup(createElement(BoardViewContext.Provider, { value: views }, createElement(Pill, { ...name, color: "#fff", x, y, above: true })));
      assert.match(drawn(view.y0 + tall + 1), /pointer-?direction="down"/i);
      assert.match(drawn(view.y0 + 0.2), /pointer-?direction="up"/i);
    } finally {
      console.error = quiet;
    }
  });
});

describe("a pointed pill's outline", () => {
  /** The outline's points as leaningTag draws them, from a context that records them. */
  function outline(attrs: { width: number; height: number; pointerDirection: "up" | "down"; lean: number }) {
    const points: { x: number; y: number }[] = [];
    const context = { beginPath() {}, moveTo: (x: number, y: number) => points.push({ x, y }), lineTo: (x: number, y: number) => points.push({ x, y }), arc() {}, closePath() {}, fillStrokeShape() {} };
    const all: Record<string, unknown> = { pointerWidth: 10, pointerHeight: 6, ...attrs };
    const shape = { width: () => attrs.width, height: () => attrs.height, getAttr: (key: string) => all[key] };
    leaningTag(context as never, shape as never);
    return points;
  }

  for (const pointerDirection of ["up", "down"] as const) {
    test(`pointing ${pointerDirection}, its tip stands \`lean\` from the middle, its base on the straight edge`, () => {
      const height = 24;
      const edgeY = pointerDirection === "up" ? 0 : height;
      const tipY = pointerDirection === "up" ? -6 : height + 6;
      for (const lean of [0, 20, -20, 44, -44]) {
        const points = outline({ width: 100, height, pointerDirection, lean });
        const i = points.findIndex((p) => p.y === tipY);
        assert.ok(i > 0, `no tip at ${lean}`);
        near(points[i]!.x, 50 + lean, `the tip at ${lean}`);
        // The pointer is drawn base end, tip, base end.
        const base = [points[i - 1]!, points[i + 1]!];
        for (const p of base) {
          assert.equal(p.y, edgeY, `the base end ${JSON.stringify(p)} is off the edge at ${lean}`);
          assert.ok(p.x >= theme.radius.sm - 1e-9 && p.x <= 100 - theme.radius.sm + 1e-9, `the base end ${p.x} leaves the straight edge at ${lean}`);
        }
        near(Math.abs(base[0]!.x - base[1]!.x), 10, `the base keeps its width at ${lean}`);
      }
    });
  }
});

describe("a pill's text fits the visible board", () => {
  // The boards of the design's cases: a 320 px phone at 130%, a 375 px phone at 150%, the narrowest 200% window, and the display's 390 px window at 200%.
  const boards = [
    { px: 320, ui: 1.3 },
    { px: 375, ui: 1.5 },
    { px: 493, ui: 2 },
    { px: 390, ui: 2 },
  ];
  const scale = 40;
  const long = "Poisoned Needle Gauntlet of the Sunless Citadel";
  const size = (px: number) => ({ width: px, height: 640 });
  const bars = { top: 0, right: 0, bottom: 0, left: 0 };
  const EDGE = 4;

  /** What a pill's markup draws, read back from the static render: each label's x and the width its text and padding take. */
  function drawn(node: ReturnType<typeof createElement>, views: ReturnType<typeof boardViewsOf>): { x: number; width: number }[] {
    const quiet = console.error;
    console.error = () => {};
    try {
      const html = renderToStaticMarkup(createElement(BoardViewContext.Provider, { value: views }, node));
      return [...html.matchAll(/<Label x="([^"]+)"[\s\S]*?<Text text="([^"]*)" font-size="([^"]+)"[^>]* padding="([^"]+)"/g)].map((m) => {
        const text = m[2]!.replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
        const px = Number(m[3]);
        return { x: Number(m[1]), width: Math.max(...text.split("\n").map((l) => measurePill(l, px, theme.font.body))) + 2 * Number(m[4]) };
      });
    } finally {
      console.error = quiet;
    }
  }

  for (const { px, ui } of boards) {
    const label = `a ${px} px board at ${Math.round(ui * 100)}%`;
    const views = boardViewsOf({ x: 0, y: 0, scale }, size(px), bars);
    const view = views.clear;
    const name = { name: long, size: "map" as const, small: true, maxLines: 1 as const };

    test(`${label}: a capped name's box keeps its edge room inside the board, wherever it hangs`, () => {
      at(ui, () => {
        // A pointed pill keeps its pointer on its point, so its body can leave the board only where the point is within a corner of the edge. Its points stay 24 px in.
        const inner = 24 / scale;
        for (const x of [view.x0 + inner, (view.x0 + view.x1) / 2, view.x1 - inner]) {
          for (const way of [{}, { above: true }, { below: true }]) {
            const place = pillPlace({ ...name, x, y: 5, scale, boardPx: views.boardPx, ...way }, view);
            const edge = EDGE / scale;
            assert.ok(place.box.x0 >= view.x0 + edge - 1e-9 && place.box.x1 <= view.x1 - edge + 1e-9, `${JSON.stringify(way)} at ${x}: ${place.box.x0} to ${place.box.x1} leaves ${view.x0 + edge} to ${view.x1 - edge}`);
          }
        }
      });
    });

    test(`${label}: the pill drawn is the box placed, for a pill and for a stack`, () => {
      at(ui, () => {
        for (const way of [{}, { above: true }]) {
          const props = { ...name, x: (view.x0 + view.x1) / 2, y: 5, scale, ...way };
          const placed = pillPlace({ ...props, boardPx: views.boardPx }, view);
          const [shape] = drawn(createElement(Pill, { ...props, color: "#fff" }), views);
          near(shape!.width, (placed.box.x1 - placed.box.x0) * scale, `the width of ${JSON.stringify(way)}`);
          near(shape!.x, placed.x, `the left of ${JSON.stringify(way)}`);
        }
        const pills = [{ name: long, value: "30 ft", size: "map" as const, small: true, stacked: true, color: "#fff" }, { value: "Crosses Hidden Pit", size: "screen" as const, small: true, color: "#fff" }];
        const stack = { x: view.x0, y: 5, scale, pills };
        const placed = pillStackPlace({ ...stack, boardPx: views.boardPx }, view);
        const shapes = drawn(createElement(PillStack, stack), views);
        assert.equal(shapes.length, pills.length);
        for (const [i, shape] of shapes.entries()) near(shape.x, placed.places[i]!.x, `pill ${i}'s left`);
        near(Math.max(...shapes.map((sh) => sh.width)), (placed.box.x1 - placed.box.x0) * scale, "the stack as wide as its widest drawn pill");
        const edge = EDGE / scale;
        assert.ok(placed.box.x0 >= view.x0 + edge - 1e-9 && placed.box.x1 <= view.x1 - edge + 1e-9, "the stack keeps its edge room inside the board");
      });
    });

    test(`${label}: the box token labels keep off is the box placed`, () => {
      at(ui, () => {
        const props = { ...name, x: (view.x0 + view.x1) / 2, y: 5, scale, above: true };
        const reach = pillReach({ ...props, boardPx: views.boardPx });
        const body = pillPlace({ ...props, boardPx: views.boardPx }, null).box;
        assert.ok(reach.x0 <= body.x0 + 1e-9 && reach.x1 >= body.x1 - 1e-9, "the reach holds the body");
        assert.ok((body.x1 - body.x0) * scale <= views.boardPx - 2 * EDGE + 1e-9, "the body fits the board less its edge room");
      });
    });
  }

  test("a board that holds the old cap changes nothing, and no board keeps today's cap", () => {
    for (const ui of [1, 1.3]) {
      const wide = at(ui, () => pillGeometry({ ...{ name: long, size: "map" as const, small: true, maxLines: 1 as const }, scale, boardPx: 1200 }));
      const none = at(ui, () => pillGeometry({ ...{ name: long, size: "map" as const, small: true, maxLines: 1 as const }, scale, boardPx: null }));
      assert.deepEqual(wide, none, `at ${ui}`);
    }
  });
});
