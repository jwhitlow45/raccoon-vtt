import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import Konva from "konva";
import { createStore } from "zustand/vanilla";
import type { Token } from "#shared/model.ts";
import { member, room, scene, token } from "#shared/testutil.ts";
import { boardSizes } from "../lib/boardScale.ts";
import { boardTheme } from "../lib/theme.ts";

/*
 * A hostile creature's second ring as the board draws it, on a token seen
 * from above and on the isometric view's standees. The components render
 * through react-konva's own reconciler into a bare Konva group, and the
 * ring's shape draws on a context that only records it, so the test reads
 * what the canvas would stroke.
 */

Object.assign(globalThis, { Path2D: class {}, Image: class { decode = () => new Promise(() => {}) } });

const { createElement } = await import("react");
const { KonvaRenderer } = await import("react-konva");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { TokenGhost, TokenNode } = await import("./TokenNode.tsx");

// Konva measures the initials and picks its hit colors on a canvas of its own. Nothing here reads either.
const answers: Record<string, unknown> = { measureText: (text: string) => ({ width: text.length * 7 }), getImageData: () => ({ data: new Uint8ClampedArray(4) }) };
const scratch = new Proxy({}, { get: (_t, key: string) => answers[key] ?? (() => {}), set: () => true });
Object.assign(globalThis, { document: { createElement: () => ({ style: {}, getContext: () => scratch }) } });

const CONCURRENT_ROOT = 1;
const mounted: (() => void)[] = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));

const enemy = (over: Partial<Token> = {}) => token("g", { name: "Goblin", disposition: "hostile", x: 0, y: 0, ...over });

function render(t: Token, part: (t: Token) => ReturnType<typeof createElement>): Konva.Group {
  const view = room({ members: { p1: member("p1", "player") } });
  const s = scene(t.sceneId);
  view.scenes[s.id] = s;
  view.tokens[t.id] = t;
  const store = createStore(() => ({ view, floorView: view, you: { memberId: "p1", role: "player" }, roomId: "r1", sceneId: s.id, connection: "open", pending: [], local: { tool: "select", selectedIds: [], multi: false } }));
  const errors: unknown[] = [];
  const caught = (error: unknown) => void errors.push(error);
  const root = new Konva.Group();
  const container = KonvaRenderer.createContainer(root, CONCURRENT_ROOT, null, false, null, "", caught, caught, caught, () => {}, null);
  const tree = createElement(RoomProvider, {
    store: store as never,
    actions: {} as never,
    ui: {} as never,
    assets: { url: () => "" },
    children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: part(t) }),
  });
  KonvaRenderer.updateContainerSync(tree, container, null, null);
  KonvaRenderer.flushSyncWork();
  assert.deepEqual(errors, [], "the token threw as it rendered");
  mounted.push(() => {
    KonvaRenderer.updateContainerSync(null, container, null, null);
    KonvaRenderer.flushSyncWork();
  });
  return root;
}

const node = (scale: number, over: Record<string, unknown> = {}) => (t: Token) =>
  createElement(TokenNode, { token: t, scale, selected: false, active: false, draggable: false, decor: false, text: undefined, lockMark: false, ...over } as never);

const rings = (root: Konva.Group) => root.find(".hostileRing") as Konva.Shape[];

type Path = { kind: "ellipse" | "corners"; at: number[] };
type Stroke = { color: string; px: number; path: Path };
type Turned = { a: number; b: number; c: number; d: number };

/** What a ring's shape strokes, in order, in canvas pixels about its own middle, its cells drawing by `t` on a canvas of two pixels to a CSS pixel. */
function strokes(shape: Konva.Shape, t: Turned): Stroke[] {
  const out: Stroke[] = [];
  let path: Path = { kind: "corners", at: [] };
  let moved = false;
  const g = {
    lineWidth: 0,
    strokeStyle: "",
    save() {},
    restore() {},
    closePath() {},
    getTransform: () => ({ ...t, e: 300, f: 200 }),
    setTransform(...m: number[]) {
      assert.deepEqual(m, [1, 0, 0, 1, 300, 200]);
      moved = true;
    },
    beginPath: () => void (path = { kind: "corners", at: [] }),
    lineTo: (x: number, y: number) => void path.at.push(x, y),
    ellipse: (...at: number[]) => void (path = { kind: "ellipse", at }),
    stroke: () => void out.push({ color: g.strokeStyle, px: g.lineWidth, path }),
  };
  shape.sceneFunc()({ _context: g, getCanvas: () => ({ getPixelRatio: () => 2 }) } as never, shape);
  assert.ok(moved, "the rings draw in the canvas's own pixels about the token's middle");
  return out;
}

/** The path a ring's shape takes a press in, in cells. */
function press(shape: Konva.Shape): Path {
  let path: Path | null = null;
  const ctx = { beginPath() {}, fillStrokeShape() {}, ellipse: (...at: number[]) => void (path = { kind: "ellipse", at }), rect: (...at: number[]) => void (path = { kind: "corners", at }) };
  shape.hitFunc()(ctx as never, shape);
  assert.ok(path);
  return path;
}

/** Cells drawn from above at 80 px, on that canvas. */
const ABOVE: Turned = { a: 160, b: 0, c: 0, d: 160 };
/** The same on Isometric's ground at its first turn. */
const GROUND: Turned = { a: 80 * Math.SQRT2, b: 40 * Math.SQRT2, c: -80 * Math.SQRT2, d: 40 * Math.SQRT2 };
/** The first ring's width on that canvas. */
const RING = 2 * boardSizes(80).ringPx;

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("a hostile creature's second ring on the board", () => {
  test("is the first ring's color over a black band, inside the token's edge", () => {
    const root = render(enemy(), node(80));
    assert.equal(rings(root).length, 1);
    const drawn = strokes(rings(root)[0]!, ABOVE);
    assert.deepEqual(drawn.map((s) => s.color), [boardTheme.color.textHalo, boardTheme.color.hostile, boardTheme.color.hostile]);
    for (const [i, widths] of [1.75, 0.75, 1].entries()) assert.ok(near(drawn[i]!.px, widths * RING), JSON.stringify(drawn[i]));
    for (const [i, inset] of [1.75, 1.75, 0].entries()) {
      const { kind, at } = drawn[i]!.path;
      assert.equal(kind, "ellipse");
      assert.ok(near(80 - at[2]!, inset * RING) && near(80 - at[3]!, inset * RING), JSON.stringify(at));
    }
    assert.equal(root.find("Ellipse").length, 0, "the first ring drew twice");
  });

  test("lying flat on Isometric's ground, both rings keep their widths and the distance between them at the front too", () => {
    const drawn = strokes(rings(render(enemy(), node(80)))[0]!, GROUND);
    for (const [i, widths] of [1.75, 0.75, 1].entries()) assert.ok(near(drawn[i]!.px, widths * RING), JSON.stringify(drawn[i]));
    for (const [i, inset] of [1.75, 1.75, 0].entries()) {
      const { at } = drawn[i]!.path;
      assert.ok(near(80 - at[2]!, inset * RING) && near(40 - at[3]!, inset * RING), JSON.stringify(at));
    }
  });

  test("lies over the picture and under the initials", () => {
    const shape = rings(render(enemy(), node(80)))[0]!;
    assert.deepEqual(shape.getParent()!.getChildren().map((n) => n.name() || n.getClassName()), ["Group", "hostileRing", "Group"]);
  });

  test("takes a press as far out as one ring does, and fills the same box", () => {
    const shape = rings(render(enemy(), node(80)))[0]!;
    const one = render(enemy({ disposition: "ally" }), node(80)).findOne("Ellipse") as Konva.Ellipse;
    const reach = one.radiusX() + one.strokeWidth() / 2 / 80;
    assert.equal(shape.listening(), true);
    const { at } = press(shape);
    assert.ok(near(at[2]!, reach) && near(at[3]!, reach), JSON.stringify(at));
    const box = shape.getSelfRect();
    assert.ok(near(box.x, -reach) && near(box.y, -reach) && near(box.width, 2 * reach) && near(box.height, 2 * reach), JSON.stringify(box));
    assert.ok(press(rings(render(enemy({ kind: "object" }), node(80)))[0]!).at.every((v, i) => near(v, [-reach, -reach, 2 * reach, 2 * reach][i]!)));
  });

  test("a hostile object wears squares", () => {
    const shape = rings(render(enemy({ kind: "object" }), node(80)))[0]!;
    for (const [i, s] of strokes(shape, ABOVE).entries()) {
      const r = 80 - (i < 2 ? 1.75 * RING : 0);
      assert.equal(s.path.kind, "corners");
      assert.ok([-r, -r, r, -r, r, r, -r, r].every((v, k) => near(v, s.path.at[k]!)), JSON.stringify(s.path));
    }
  });

  test("a long enemy's second ring follows its own sides", () => {
    const shape = rings(render(enemy({ size: "custom", w: 3, h: 1 }), node(80)))[0]!;
    for (const s of strokes(shape, ABOVE).slice(0, 2)) assert.ok(near(s.path.at[2]!, 240 - 1.75 * RING) && near(s.path.at[3]!, 80 - 1.75 * RING) && near(s.path.at[4]!, 0), JSON.stringify(s.path));
  });

  test("a small token, an ally and a neutral creature keep one ring", () => {
    assert.equal(rings(render(enemy(), node(31))).length, 0);
    assert.equal(rings(render(enemy({ size: "tiny" }), node(80))).length, 0);
    assert.equal(rings(render(enemy({ disposition: "ally" }), node(80))).length, 0);
    assert.equal(rings(render(enemy({ disposition: "neutral" }), node(80))).length, 0);
  });

  test("a rider drawn inset is read at the size it draws", () => {
    assert.equal(rings(render(enemy(), node(44, { inset: true }))).length, 0, "31 px across");
    assert.equal(rings(render(enemy(), node(47, { inset: true }))).length, 1, "33 px across");
  });

  test("another member's drag of an enemy wears it too", () => {
    assert.equal(rings(render(enemy(), (t) => createElement(TokenGhost, { token: t, x: 1, y: 1, scale: 80, color: "#fff" } as never))).length, 1);
  });
});

describe("a hostile creature's second ring in Isometric", () => {
  const standing = { turn: 0, base: 0, ground: 0, drawn: 0, capped: false, rise: 0, inset: 1, pits: [], dim: false, pressOnly: false, press: [] };
  const model = { image: { width: 2048, height: 1024 }, frame: 0, shape: { side: 2, anchorY: 0.9, box: [30, 20, 70, 90] } };

  test("a picture's upright disc wears it, and its base keeps one ring", () => {
    const root = render(enemy(), node(80, { iso: standing }));
    assert.equal(root.find(".standeeRing").length, 1);
    assert.equal(rings(root).length, 1);
    assert.equal(strokes(rings(root)[0]!, ABOVE).length, 3, "the disc's own two rings and their band");
  });

  test("a 3D model's base wears it under the model, about the base's middle", () => {
    const root = render(enemy(), node(80, { iso: { ...standing, model } }));
    assert.equal(root.find(".standeeModel").length, 1);
    assert.equal(rings(root).length, 1);
    const order = (root.find((n: Konva.Node) => ["standeeRing", "hostileRing", "standeeModel"].includes(n.name())) as Konva.Node[]).map((n) => n.name());
    assert.deepEqual(order, ["standeeRing", "hostileRing", "standeeModel"]);
    const [shape, base] = [rings(root)[0]!, root.findOne(".standeeRing") as Konva.Ellipse];
    assert.equal(shape.getParent(), base.getParent(), "the two lie on the same ground");
    assert.deepEqual([shape.x(), shape.y()], [base.x(), base.y()]);
    assert.equal(shape.listening(), false, "the base takes the press");
    const drawn = strokes(shape, GROUND);
    assert.equal(drawn.length, 2, "the base draws the first ring itself");
    for (const s of drawn) assert.ok(near(s.path.at[2]!, 80 - 1.75 * RING) && near(s.path.at[3]!, 40 - 1.75 * RING), JSON.stringify(s.path));
  });

  test("an ally's model and a small enemy's keep one ring at the base", () => {
    assert.equal(rings(render(enemy({ disposition: "ally" }), node(80, { iso: { ...standing, model } }))).length, 0);
    assert.equal(rings(render(enemy(), node(30, { iso: { ...standing, model } }))).length, 0);
  });
});
