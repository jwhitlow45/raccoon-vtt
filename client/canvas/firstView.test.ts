import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fitRect, type Camera, type Insets, type Rect, type Size } from "../lib/camera.ts";
import { fitTarget } from "../lib/fitTarget.ts";
import { isometric, TOP_DOWN, viewBox, type View } from "../lib/view.ts";
import { tokenRect } from "../features/find/findToken.ts";
import { firstCamera, firstFocus, focusOn, focusOnToken, focusBox, type First, type FocusInput } from "./firstView.ts";

/*
 * The view a scene opens on, on the canvases the room gives: the bars at
 * each interface size, and a laptop's canvas beside its 360 px side panel.
 */

type Place = { viewport: Size; clear: Insets; ui: number };
const bars = (ui: number) => ({ top: 52 * ui, right: 0, bottom: 60 * ui, left: 0 });
const at = (width: number, height: number, ui = 1): Place => ({ viewport: { width, height }, clear: bars(ui), ui });
const PHONE = at(390, 844);
const START = { x: 0, y: 0, width: 30, height: 20 };
const DOWN: View = TOP_DOWN;

const middleOf = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** The first view of a scene with nothing on it that counts, or on `focus`. */
function open(place: Place, whole: Rect, opts: { target?: Rect; first?: First; view?: View } = {}) {
  const view = opts.view ?? DOWN;
  const target = opts.target ?? whole;
  const first = opts.first ?? firstFocus({ role: "dm", bounds: { w: whole.width, h: whole.height }, target, tokens: [], actingId: null, party: () => false, owns: () => false });
  return firstCamera({ ...place, box: (r) => viewBox(view, r), target, whole, first, iso: view.kind === "isometric" });
}

/** Where a rectangle draws, in screen px. */
function drawn(cam: Camera, r: Rect, view: View = DOWN) {
  const b = viewBox(view, r);
  return { x0: b.x * cam.scale + cam.x, y0: b.y * cam.scale + cam.y, x1: (b.x + b.width) * cam.scale + cam.x, y1: (b.y + b.height) * cam.scale + cam.y };
}

function inClear(place: Place, cam: Camera, r: Rect, view: View = DOWN): boolean {
  const d = drawn(cam, r, view);
  const { viewport: v, clear: c } = place;
  return d.x0 >= c.left - 1e-6 && d.y0 >= c.top - 1e-6 && d.x1 <= v.width - c.right + 1e-6 && d.y1 <= v.height - c.bottom + 1e-6;
}

const today = (place: Place, target: Rect) => fitRect(place.viewport, viewBox(DOWN, target), 24, place.clear, 14);

describe("the zoom a scene opens at", () => {
  test("an upright phone opens the starting scene at 33 px a square, its middle in the middle and every row showing", () => {
    const { cam, zoomed } = open(PHONE, START);
    assert.equal(zoomed, true);
    assert.deepEqual(cam, { x: 195 - 15 * 33, y: 52 + 366 - 10 * 33, scale: 33 });
    const map = drawn(cam, START);
    assert.ok(map.y0 >= 52 && map.y1 <= 784, "every row");
  });

  test("the readable zoom follows the interface size", () => {
    assert.equal(open(at(390, 844, 1.5), START).cam.scale, 49.5);
    assert.equal(open(at(1440, 900, 2), START).cam.scale, 66);
    assert.equal(open(at(844, 390), START).cam.scale, 33);
  });

  test("a map that shows whole at three quarters of the readable zoom or more opens as a fit always did", () => {
    for (const [what, place, whole, px] of [
      ["a laptop beside its panel", at(1080, 900), START, 34.4],
      ["a small laptop beside its panel", at(920, 800), START, 29.07],
      ["a tablet on its side", at(820, 820), START, 25.73],
      ["a battle mat on a phone", PHONE, { x: 0, y: 0, width: 10, height: 8 }, 34.2],
    ] as const) {
      const { cam, zoomed } = open(place, whole);
      assert.equal(zoomed, false, what);
      assert.deepEqual(cam, today(place, whole), what);
      assert.ok(Math.abs(cam.scale - px) < 0.01, `${what}: ${cam.scale}`);
    }
  });

  test("the line lies at a clear map 790.5 px wide for the starting scene", () => {
    const above = open(at(791, 1000), START);
    assert.equal(above.zoomed, false);
    assert.ok(Math.abs(above.cam.scale - 24.77) < 0.01);
    const below = open(at(790, 1000), START);
    assert.equal(below.zoomed, true);
    assert.equal(below.cam.scale, 33);
  });

  test("a side kept stays, on either side of the line", () => {
    const first = focusOn({ x: 14, y: 9, width: 1, height: 1 });
    const whole = open(PHONE, START, { first: { ...first, zoomed: false } });
    assert.equal(whole.zoomed, false);
    assert.deepEqual(whole.cam, today(PHONE, START));
    const zoomed = open(at(1080, 900), START, { first: { ...first, zoomed: true } });
    assert.equal(zoomed.zoomed, true);
    assert.ok(Math.abs(zoomed.cam.scale - 34.4) < 0.01, "never under the fit, which shows it all");
  });

  test("a player under fog with little revealed opens at twice the readable zoom, not at what fills the screen", () => {
    const target = fitTarget({ bounds: { w: 30, h: 20 }, revealed: { width: 0, height: 0, revealed: new Uint8Array() }, tokens: [{ x: 12, y: 8, width: 1, height: 1 }] });
    assert.deepEqual(target, { x: 11, y: 7, width: 3, height: 3 });
    assert.equal(today(PHONE, target).scale, 114);
    const { cam } = open(PHONE, START, { target, first: focusOn({ x: 12, y: 8, width: 1, height: 1 }) });
    assert.equal(cam.scale, 66);
    assert.deepEqual(middleOf({ x: cam.x, y: cam.y, width: 25 * 66, height: 17 * 66 }), { x: 195, y: 418 }, "its token in the middle");
  });

  test("a small scene is not held under its own fit by that cap", () => {
    const { cam } = open(PHONE, { x: 0, y: 0, width: 3, height: 3 });
    assert.equal(cam.scale, 114);
  });

  test("an isometric view is readable where its diamonds are as wide", () => {
    const { cam } = open(PHONE, START, { view: isometric(0) });
    assert.ok(Math.abs(cam.scale * Math.SQRT2 - 33) < 1e-9, `${cam.scale}`);
  });

  test("raised ground counts at the zoom asked for", () => {
    const view = isometric(0);
    const lift = (scale: number) => (scale >= 12 ? 4 : 0);
    const place = at(1080, 900);
    const whole = { x: 0, y: 0, width: 20, height: 14 };
    const { cam } = firstCamera({ ...place, box: (r, scale) => viewBox(view, r, lift(scale)), target: whole, whole, first: focusOn(whole), iso: true });
    assert.deepEqual(cam, fitRect(place.viewport, viewBox(view, whole, 4), 24, place.clear, 14));
  });
});

describe("where a first view lands", () => {
  const token = (x: number, y: number) => ({ x, y, width: 1, height: 1 });

  test("a group that fits with a square round it is centered whole", () => {
    const group = { x: 10, y: 15, width: 9, height: 6 };
    const { cam, at: held } = open(PHONE, { x: 0, y: 0, width: 60, height: 40 }, { first: { group, anchor: token(10, 15) } });
    assert.equal(held, group);
    assert.deepEqual({ x: cam.x + 14.5 * 33, y: cam.y + 18 * 33 }, { x: 195, y: 418 });
  });

  test("one that fits only edge to edge centers its first token instead", () => {
    // 390 px hold 11.8 squares: a group 11 wide would touch both sides.
    const group = { x: 10, y: 15, width: 11, height: 2 };
    const { cam, at: held } = open(PHONE, { x: 0, y: 0, width: 60, height: 40 }, { first: { group, anchor: token(10, 15) } });
    assert.deepEqual(held, token(10, 15));
    assert.equal(cam.x + 10.5 * 33, 195);
  });

  test("one too wide for that centers its first token, and so does the same screen on its side", () => {
    const group = { x: 1, y: 8, width: 28, height: 2 };
    const anchor = token(28, 9);
    for (const place of [PHONE, at(844, 390)]) {
      const { cam, at: held } = open(place, START, { first: { group, anchor } });
      assert.equal(held, anchor);
      assert.ok(inClear(place, cam, anchor));
      assert.ok(Math.abs(cam.x + 30 * 33 - (place.viewport.width - 24)) < 1e-9, "no more than 24 px past the map's edge");
    }
  });

  test("a token in a corner shows whole, the map's corner 24 px from the bars", () => {
    const whole = { x: 0, y: 0, width: 60, height: 60 };
    const { cam } = open(PHONE, whole, { first: focusOn(token(0, 59)) });
    assert.deepEqual(cam, { x: 24, y: 784 - 24 - 60 * 33, scale: 33 });
    assert.ok(inClear(PHONE, cam, token(0, 59)));
  });

  test("a token on a hex of either orientation lands in the middle, at the readable zoom", () => {
    for (const hex of [{ x: 17.5, y: 13.856, width: 1, height: 1 }, { x: 14.722, y: 21.5, width: 1, height: 1 }]) {
      const { cam } = open(PHONE, { x: 0, y: 0, width: 40, height: 40 }, { first: focusOn(hex) });
      const d = drawn(cam, hex);
      assert.equal(cam.scale, 33);
      assert.ok(Math.abs((d.x0 + d.x1) / 2 - 195) < 1e-9 && Math.abs((d.y0 + d.y1) / 2 - 418) < 1e-9, JSON.stringify(d));
    }
  });

  test("an axis the target fits on is centered on the target, whatever the focus", () => {
    const { cam } = open(PHONE, START, { first: focusOn(token(14, 0)) });
    assert.equal(cam.y, 52 + 366 - 10 * 33);
  });

  test("a creature in the air is what lands in the middle, not the ground under it", () => {
    const view = isometric(0);
    const whole = { x: 0, y: 0, width: 60, height: 60 };
    const seat = (r: Rect) => ({ ...viewBox(view, r), y: viewBox(view, r).y - 5 }) as ReturnType<typeof viewBox>;
    const land = (x: number, y: number) => {
      const bat = { ...token(x, y), size: "medium" as const, elevation: 30 };
      const { cam } = firstCamera({ ...PHONE, box: (r) => viewBox(view, r), seat: ([body]) => seat(tokenRect(body!)), target: whole, whole, first: focusOnToken(bat), iso: true });
      const b = seat(token(x, y));
      return { y: (b.y + b.height / 2) * cam.scale + cam.y, top: b.y * cam.scale + cam.y };
    };
    assert.ok(Math.abs(land(30, 30).y - 418) < 1e-9);
    assert.ok(land(0, 0).top >= 52 + 24 - 1e-9, "nor does it slip under the top bar over the map's far corner");
  });
});

describe("what a first view centers", () => {
  type T = { id: string; kind: "pc" | "npc" | "monster" | "object"; x: number; y: number; elevation: number; size: "medium"; party?: boolean; own?: boolean };
  const t = (id: string, kind: T["kind"], x: number, y: number, more: Partial<T> = {}): T => ({ id, kind, x, y, elevation: 0, size: "medium", ...more });
  const bounds = { w: 30, h: 20 };
  const found = (role: "dm" | "player", tokens: T[], more: Partial<FocusInput<T>> = {}) => firstFocus<T>({ role, bounds, target: START, tokens, actingId: null, party: (x) => x.party === true, owns: (x) => x.own === true, ...more });
  /** Its boxes alone. */
  const focus = (...ask: Parameters<typeof found>) => {
    const { group, anchor } = found(...ask);
    return { group, anchor };
  };
  const boxAt = (x: number, y: number) => ({ x, y, width: 1, height: 1 });

  test("a DM in a fight: whoever acts", () => {
    assert.deepEqual(focus("dm", [t("a", "pc", 2, 2, { party: true }), t("b", "monster", 20, 9)], { actingId: "b" }), focusOn(boxAt(20, 9)));
  });

  test("a DM else: the party as the players and the party mark make it, never by kind", () => {
    const tokens = [t("npc", "npc", 4, 4, { party: true }), t("marked", "pc", 8, 9, { party: true }), t("unplayed", "pc", 25, 18)];
    assert.deepEqual(focus("dm", tokens), { group: { x: 4, y: 4, width: 5, height: 6 }, anchor: boxAt(8, 9) }, "a player character stands for the group first");
  });

  test("a player: their own tokens, and never who acts", () => {
    const tokens = [t("cat", "npc", 1, 9, { own: true }), t("roc", "monster", 15, 4), t("sol", "pc", 28, 9, { own: true }), t("axe", "object", 3, 3, { own: true })];
    assert.deepEqual(focus("player", tokens, { actingId: "roc" }), { group: { x: 1, y: 3, width: 28, height: 7 }, anchor: boxAt(28, 9) });
    assert.deepEqual(focus("player", [tokens[1]!], { actingId: "roc" }).group, START);
  });

  test("it keeps the tokens it centers, the one that stands for them first, and none where it centers a spot", () => {
    const [cat, sol] = [t("cat", "npc", 1, 9, { party: true }), t("sol", "pc", 28, 9, { party: true })];
    const both = found("dm", [cat, sol, t("roc", "monster", 15, 4)]);
    assert.deepEqual(both.bodies, [sol, cat]);
    assert.deepEqual(found("dm", [cat, sol], { actingId: "cat" }).bodies, [cat]);
    assert.equal(found("dm", []).bodies, undefined);
    const asked: unknown[] = [];
    const board = { box: (r: Rect) => viewBox(DOWN, r), seat: (bodies: readonly unknown[]) => { asked.push(bodies); return viewBox(DOWN, START); } };
    focusBox(board, both, both.group, 33);
    focusBox(board, both, both.anchor, 33);
    focusBox(board, focusOn(START), START, 33);
    assert.deepEqual(asked, [[sol, cat], [sol]]);
  });

  test("with none, the middle of what Fit the map frames", () => {
    assert.deepEqual(focus("dm", [t("roc", "monster", 15, 4)]), { group: START, anchor: { x: 14.5, y: 9.5, width: 1, height: 1 } });
  });

  test("a token parked wholly off the map counts for nothing, acting or not", () => {
    for (const [x, y] of [[-5, 4], [30, 4], [4, -1], [4, 20]] as const) {
      assert.deepEqual(focus("dm", [t("p", "pc", x, y, { party: true }), t("q", "npc", 6, 6, { party: true })], { actingId: "p" }), focusOn(boxAt(6, 6)), `${x}, ${y}`);
      const target = fitTarget({ bounds, revealed: { width: 0, height: 0, revealed: new Uint8Array() }, tokens: [boxAt(x, y)] });
      assert.deepEqual(focus("player", [t("p", "pc", x, y, { own: true })], { target }), { group: START, anchor: { x: 14.5, y: 9.5, width: 1, height: 1 } });
    }
  });

  test("a token drawn between squares counts where it draws", () => {
    assert.deepEqual(focus("player", [{ ...t("sol", "pc", 5, 5, { own: true }), nudge: { x: 2, y: -2 } } as T]).anchor, { x: 5.25, y: 4.75, width: 1, height: 1 });
  });
});
