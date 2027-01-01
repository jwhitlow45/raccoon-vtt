import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Konva from "konva";
import { createStore } from "zustand/vanilla";
import type { Token } from "#shared/model.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { member, room, token } from "#shared/testutil.ts";
import { boardTheme } from "../../lib/theme.ts";

/*
 * The rings of a creature seen through an opening on the floor below. It
 * renders through react-konva's own reconciler into a bare Konva group, and
 * its ring's shape draws on a context that only records it.
 */

Object.assign(globalThis, { Path2D: class {}, Image: class { decode = () => new Promise(() => {}) } });

const { createElement } = await import("react");
const { KonvaRenderer } = await import("react-konva");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { FlatToken } = await import("./OpeningWindow.tsx");

const CONCURRENT_ROOT = 1;
const mounted: (() => void)[] = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));

type Stroke = { color: string; px: number; path: number[] };
type Turned = { a: number; b: number; c: number; d: number };

/** Cells drawn from above at 40 px. */
const ABOVE: Turned = { a: 40, b: 0, c: 0, d: 40 };
/** The same zoom on Isometric's ground at its first turn. */
const GROUND: Turned = { a: 20 * Math.SQRT2, b: 10 * Math.SQRT2, c: -20 * Math.SQRT2, d: 10 * Math.SQRT2 };

/** What the creature's ring strokes at a zoom, in canvas pixels about the creature's middle, its cells drawing by `t`. */
function strokes(t: Token, scale: number, turned: Turned = { a: scale, b: 0, c: 0, d: scale }): Stroke[] {
  const view = room({ members: { p1: member("p1", "player") } });
  const store = createStore(() => ({ view, floorView: view, you: { memberId: "p1", role: "player" }, roomId: "r1", sceneId: t.sceneId, connection: "open", pending: [], local: { tool: "select", selectedIds: [], multi: false } }));
  const errors: unknown[] = [];
  const caught = (error: unknown) => void errors.push(error);
  const root = new Konva.Group({ scaleX: scale, scaleY: scale });
  const container = KonvaRenderer.createContainer(root, CONCURRENT_ROOT, null, false, null, "", caught, caught, caught, () => {}, null);
  const tree = createElement(RoomProvider, {
    store: store as never,
    actions: {} as never,
    ui: {} as never,
    assets: { url: () => "" },
    children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(FlatToken, { token: t, grid: sceneGrid({}), scale }) }),
  });
  KonvaRenderer.updateContainerSync(tree, container, null, null);
  KonvaRenderer.flushSyncWork();
  assert.deepEqual(errors, [], "the creature threw as it rendered");
  mounted.push(() => {
    KonvaRenderer.updateContainerSync(null, container, null, null);
    KonvaRenderer.flushSyncWork();
  });
  const shape = (root.find("Shape") as Konva.Shape[]).find((n) => n.getClassName() === "Shape")!;
  const out: Stroke[] = [];
  let path: number[] = [];
  const g = {
    lineWidth: 0,
    strokeStyle: "",
    save() {},
    restore() {},
    closePath() {},
    getTransform: () => ({ ...turned, e: 300, f: 200 }),
    setTransform: (...m: number[]) => assert.deepEqual(m, [1, 0, 0, 1, 300, 200]),
    beginPath: () => void (path = []),
    lineTo: (x: number, y: number) => void path.push(x, y),
    ellipse: (...at: number[]) => void (path = at.slice(0, 4)),
    stroke: () => void out.push({ color: g.strokeStyle, px: g.lineWidth, path }),
  };
  assert.deepEqual([shape.x(), shape.y()], [t.x + 0.5, t.y + 0.5], "about the creature's middle");
  shape.sceneFunc()({ _context: g, getCanvas: () => ({ getPixelRatio: () => 1 }) } as never, shape);
  return out;
}

const enemy = (over: Partial<Token> = {}) => token("g", { disposition: "hostile", x: 2, y: 3, ...over });
const near = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-9);

test("a hostile creature below wears two rings with black between, as on the board", () => {
  const { hostile, textHalo } = boardTheme.color;
  const drawn = strokes(enemy(), 40, ABOVE);
  assert.deepEqual(drawn.map((s) => s.color), [textHalo, hostile, hostile]);
  assert.ok(near(drawn.map((s) => s.px), [3.5, 1.5, 2]), JSON.stringify(drawn));
  for (const s of drawn.slice(0, 2)) assert.ok(near(s.path, [0, 0, 16.5, 16.5]), JSON.stringify(s));
  assert.ok(near(drawn[2]!.path, [0, 0, 20, 20]), JSON.stringify(drawn[2]));
});

test("through an opening in Isometric its rings keep their widths and the black between them at the front too", () => {
  const drawn = strokes(enemy(), 40, GROUND);
  assert.ok(near(drawn.map((s) => s.px), [3.5, 1.5, 2]), JSON.stringify(drawn));
  for (const s of drawn.slice(0, 2)) assert.ok(near(s.path, [0, 0, 16.5, 6.5]), JSON.stringify(s));
  assert.ok(near(drawn[2]!.path, [0, 0, 20, 10]), JSON.stringify(drawn[2]));
  assert.equal(strokes(enemy(), 33, GROUND).length, 3, "from the same zoom on as the board");
});

test("a hostile object below wears squares", () => {
  const drawn = strokes(enemy({ kind: "object" }), 40, ABOVE);
  const corners = (r: number) => [-r, -r, r, -r, r, r, -r, r];
  assert.ok(near(drawn[1]!.path, corners(16.5)), JSON.stringify(drawn[1]));
  assert.ok(near(drawn[2]!.path, corners(20)), JSON.stringify(drawn[2]));
});

test("an ally, a neutral creature and a small enemy below keep one ring", () => {
  for (const [t, scale] of [[enemy({ disposition: "ally" }), 40], [enemy({ disposition: "neutral" }), 40], [enemy(), 31]] as const) {
    const drawn = strokes(t, scale);
    assert.equal(drawn.length, 1);
    assert.ok(near([drawn[0]!.px], [2]));
  }
});
