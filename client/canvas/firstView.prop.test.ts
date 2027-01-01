import assert from "node:assert/strict";
import { test } from "node:test";
import { chance, int, pick, rng } from "#shared/testutil.ts";
import { fitRect, sameCamera, type Camera, type Insets, type Rect, type Size } from "../lib/camera.ts";
import { fitTarget } from "../lib/fitTarget.ts";
import { DECOR_MIN_PX } from "../lib/tokenView.ts";
import { isometric, TOP_DOWN, viewBox, type View } from "../lib/view.ts";
import { firstCamera, firstFocus, focusOn, WHOLE_LINE } from "./firstView.ts";
import { acrossFirst, openFirst, refitted, SETTLE_MS, settleNow, type Board, type Fit, type FirstView, type Settle } from "./sceneCamera.ts";

const RUNS = 3000;
const SLACK = 1e-6;

type T = { id: string; kind: "pc" | "npc" | "monster" | "object"; x: number; y: number; elevation: number; size: "medium" | "large" | "gargantuan" };
type R = ReturnType<typeof rng>;
const SIDE = { medium: 1, large: 2, gargantuan: 4 } as const;
const rectOf = (t: T): Rect => ({ x: t.x, y: t.y, width: SIDE[t.size], height: SIDE[t.size] });

const UIS = [0.85, 1, 1.3, 1.5, 2] as const;

function canvas(r: R, ui: number): { size: Size; bars: Insets } {
  const size = pick(r, [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }, { width: 820, height: 820 }, { width: 1080, height: 900 }, { width: int(r, 320, 1900), height: int(r, 400, 1200) }] as const);
  return { size, bars: { top: Math.round(pick(r, [52, 88]) * ui), right: 0, bottom: Math.round(60 * ui), left: 0 } };
}

function scene(r: R) {
  const bounds = { w: int(r, 6, 80), h: int(r, 6, 80) };
  const tokens = Array.from({ length: int(r, 0, 6) }, (_, i): T => {
    const size = pick(r, ["medium", "medium", "large", "gargantuan"] as const);
    // Some stand wholly off the map, none across its edge.
    const off = chance(r, 0.15);
    return { id: `t${i}`, kind: pick(r, ["pc", "npc", "monster", "object"] as const), size, elevation: 0, x: off ? pick(r, [-20, bounds.w + 3]) : int(r, 0, Math.max(0, bounds.w - SIDE[size])), y: int(r, 0, Math.max(0, bounds.h - SIDE[size])) };
  });
  return { bounds, tokens };
}

const room = (size: Size, clear: Insets) => ({ w: size.width - clear.left - clear.right, h: size.height - clear.top - clear.bottom });

function drawn(cam: Camera, view: View, rect: Rect) {
  const b = viewBox(view, rect);
  return { x0: b.x * cam.scale + cam.x, y0: b.y * cam.scale + cam.y, x1: (b.x + b.width) * cam.scale + cam.x, y1: (b.y + b.height) * cam.scale + cam.y };
}

function shows(cam: Camera, view: View, rect: Rect, size: Size, clear: Insets): boolean {
  const d = drawn(cam, view, rect);
  return d.x0 >= clear.left - SLACK && d.y0 >= clear.top - SLACK && d.x1 <= size.width - clear.right + SLACK && d.y1 <= size.height - clear.bottom + SLACK;
}

/** Whether a rectangle could show whole in the clear map at a zoom. */
const couldShow = (view: View, rect: Rect, scale: number, size: Size, clear: Insets) => {
  const b = viewBox(view, rect);
  const { w, h } = room(size, clear);
  return b.width * scale <= w && b.height * scale <= h;
};

test("the zoom follows the line, a token that counts always shows, and no more than 24 px past the target's edge does", () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const ui = pick(r, UIS);
    const { size, bars } = canvas(r, ui);
    const { bounds, tokens } = scene(r);
    const player = chance(r, 0.5);
    const whole = { x: 0, y: 0, width: bounds.w, height: bounds.h };
    const own = tokens.filter(() => chance(r, 0.6));
    const target = player ? fitTarget({ bounds, revealed: { width: 0, height: 0, revealed: new Uint8Array() }, tokens: own.map(rectOf) }) : whole;
    const view = pick(r, [TOP_DOWN, isometric(0), isometric(3)]);
    const iso = view.kind === "isometric";
    const first = firstFocus<T>({ role: player ? "player" : "dm", bounds, target, tokens, actingId: chance(r, 0.3) ? "t0" : null, party: (t) => own.includes(t), owns: (t) => own.includes(t) });
    const ask = { viewport: size, clear: bars, box: (rect: Rect) => viewBox(view, rect), target, whole, first, ui, iso };
    const { cam, zoomed, at } = firstCamera(ask);
    const label = `seed ${seed}`;

    const fitOf = (rect: Rect) => fitRect(size, viewBox(view, rect), 24, bars, DECOR_MIN_PX);
    const fit = fitOf(target);
    const readable = (33 * ui) / (iso ? Math.SQRT2 : 1);
    assert.equal(zoomed, fit.scale < WHOLE_LINE * readable, label);
    const want = Math.min(zoomed ? Math.max(readable, fit.scale) : fit.scale, Math.max(2 * readable, fitOf(whole).scale));
    assert.ok(Math.abs(cam.scale - want) < SLACK, `${label}: ${cam.scale}, not ${want}`);

    const grouped = at === first.group && first.group !== first.anchor;
    if (grouped || couldShow(view, first.anchor, cam.scale, size, bars)) assert.ok(shows(cam, view, at, size, bars), `${label}: ${grouped ? "the group" : "the anchor"}`);

    const t = drawn(cam, view, target);
    const { w, h } = room(size, bars);
    if (t.x1 - t.x0 > w + SLACK) assert.ok(t.x0 <= bars.left + 24 + SLACK && t.x1 >= size.width - bars.right - 24 - SLACK, `${label}: across`);
    else assert.ok(Math.abs(t.x0 + t.x1 - (bars.left + size.width - bars.right)) < SLACK * 10, `${label}: centered across`);
    if (t.y1 - t.y0 > h + SLACK) assert.ok(t.y0 <= bars.top + 24 + SLACK && t.y1 >= size.height - bars.bottom - 24 - SLACK, `${label}: down`);
    else assert.ok(Math.abs(t.y0 + t.y1 - (bars.top + size.height - bars.bottom)) < SLACK * 10, `${label}: centered down`);

    assert.ok(sameCamera(firstCamera(ask).cam, cam), `${label}: the same bars give the same camera`);
  }
});

/*
 * One untouched first view through whatever the layout does to it. After
 * the opening's own moment the side of the line changes only with a turn of
 * the device or a new interface size, and a switch of the view never loses
 * a selected token that showed.
 */
test("a run of resizes, bar changes, switches and selections keeps the side of the line and the selected token", () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const { bounds, tokens } = scene(r);
    let now = 0;
    let board: Board = { ...canvas(r, 1), bounds, view: TOP_DOWN, ui: 1, held: "portrait", lift: () => 0, known: () => 0 };
    const own = tokens.filter(() => chance(r, 0.5));
    const target = chance(r, 0.4) ? fitTarget({ bounds, revealed: { width: 0, height: 0, revealed: new Uint8Array() }, tokens: own.map(rectOf) }) : null;
    const focus = firstFocus<T>({ role: "player", bounds, target: target ?? { x: 0, y: 0, width: bounds.w, height: bounds.h }, tokens, actingId: null, party: () => false, owns: (t) => own.includes(t) });
    let fit: Fit = openFirst(board, target, focus, []);
    let settle: Settle | null = { until: SETTLE_MS, shows: false, lineUntil: SETTLE_MS };
    let selected: T | null = null;
    now += SETTLE_MS + 1;
    let side = fit.first!.zoomed;
    /** Until when the last turn or interface size may still change the side. */
    let mayTip = -1;
    for (let step = 0; step < 14; step++) {
      const label = `seed ${seed}, step ${step}`;
      now += pick(r, [16, 300, SETTLE_MS + 1]);
      const what = pick(r, ["size", "bars", "turn", "ui", "view", "view", "select"] as const);
      if (what === "select") selected = tokens.length > 0 ? pick(r, tokens) : null;
      else if (what === "view") {
        const was = board.view;
        const box = selected && rectOf(selected);
        const showed = box !== null && shows(fit.cam, was, { x: box.x + box.width / 2, y: box.y + box.height / 2, width: 0, height: 0 }, board.size, board.bars);
        board = { ...board, view: pick(r, [TOP_DOWN, isometric(0), isometric(2)]) };
        if (board.view !== was) {
          const before: FirstView = fit.first!;
          fit = acrossFirst({ ...fit, first: before }, board, showed && box ? focusOn(box) : null, null);
          assert.equal(fit.first!.opened, before.opened, `${label}: what it opened with`);
          if (showed && box && couldShow(board.view, box, fit.cam.scale, board.size, board.bars)) assert.ok(shows(fit.cam, board.view, box, board.size, board.bars), `${label}: the selected token shows`);
        }
      } else {
        if (what === "size") board = { ...board, size: canvas(r, board.ui).size };
        if (what === "bars") board = { ...board, bars: { ...board.bars, top: pick(r, [52, 88, 140]) } };
        if (what === "turn") board = { ...board, held: board.held === "portrait" ? "landscape" : "portrait", size: { width: board.size.height, height: board.size.width } };
        if (what === "ui") board = { ...board, ui: pick(r, UIS) };
        if (what === "turn" || board.ui !== fit.zoom) mayTip = now + SETTLE_MS;
        settle = settleNow(fit, board, settle, now, () => false);
        fit = refitted(fit, board, settle, now, () => []) ?? fit;
      }
      if (now > mayTip) assert.equal(fit.first!.zoomed, side, `${label}: ${what} changed the side`);
      side = fit.first!.zoomed;
    }
  }
});

/*
 * What a view that centers no token says of itself (canvas/ownView.ts): the
 * same steps, on a board without the ground that only the DM knows, end on
 * the camera it names for the others. So the two are one where that ground
 * has no part in where the map stands, and the side of the line it had each
 * of them take is kept apart.
 */
test("a first view that centers no token names the camera that the ground every player knows alone would have given it, through every fit anew", () => {
  const seen = { alike: 0, apart: 0, line: 0 };
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const { bounds } = scene(r);
    const whole = { x: 0, y: 0, width: bounds.w, height: bounds.h };
    const focus = firstFocus<T>({ role: "dm", bounds, target: whole, tokens: [], actingId: null, party: () => false, owns: () => false });
    /** The highest ground of the scene, and in its middle. */
    const heights = () => ({ all: pick(r, [0, 4, 16]), middle: pick(r, [0, 4]) });
    const [known, hidden] = [heights(), chance(r, 0.2) ? { all: 0, middle: 0 } : heights()];
    const lift = (own: boolean) => (rect: Rect) => {
      const at = rect.width === bounds.w && rect.height === bounds.h ? "all" : "middle";
      return own ? Math.max(known[at], hidden[at]) : known[at];
    };
    let board: Board = { ...canvas(r, 1), bounds, view: pick(r, [TOP_DOWN, isometric(0)]), ui: 1, held: "portrait", lift: lift(true), known: lift(false) };
    const plain = () => ({ ...board, lift: lift(false) });
    let fits = [board, plain()].map((b) => openFirst(b, null, focus, []));
    let settle: Settle | null = null;
    let now = 0;
    for (let step = 0; step < 8; step++) {
      const [own, others] = fits as [Fit, Fit];
      assert.ok(sameCamera(own.out, others.cam) && sameCamera(others.out, others.cam), `seed ${seed}, step ${step}`);
      seen[sameCamera(own.cam, own.out) ? "alike" : "apart"]++;
      if (own.first!.zoomed !== others.first!.zoomed) seen.line++;
      now += pick(r, [300, SETTLE_MS + 1]);
      if (chance(r, 0.5)) {
        const was = board.view;
        board = { ...board, view: pick(r, [TOP_DOWN, isometric(0), isometric(2)]) };
        if (board.view !== was) fits = [board, plain()].map((b, i) => acrossFirst({ ...fits[i]!, first: fits[i]!.first! }, b, null, null));
        continue;
      }
      const { width, height } = board.size;
      board = { ...board, size: { width: width + 1, height }, ...(chance(r, 0.3) ? { ui: pick(r, UIS) } : {}) };
      settle = settleNow(own, board, settle, now, () => false);
      fits = [board, plain()].map((b, i) => refitted(fits[i]!, b, settle, now, () => [])!);
    }
  }
  for (const [what, least] of Object.entries({ alike: 5000, apart: 3000, line: 50 })) assert.ok(seen[what as keyof typeof seen] > least, `${what}: ${JSON.stringify(seen)}`);
});
