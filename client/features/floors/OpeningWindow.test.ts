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

/** What the creature's ring strokes at a zoom, widths in screen px and paths in cells. */
function strokes(t: Token, scale: number): Stroke[] {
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
    children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(FlatToken, { token: t, grid: sceneGrid({}) }) }),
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
  const ctx = {
    lineWidth: 0,
    strokeStyle: "",
    beginPath: () => void (path = []),
    ellipse: (...at: number[]) => void (path = at.slice(0, 4)),
    rect: (...at: number[]) => void (path = at),
    stroke: () => void out.push({ color: ctx.strokeStyle, px: ctx.lineWidth * scale, path }),
  };
  shape.sceneFunc()(ctx as never, shape);
  return out;
}

const enemy = (over: Partial<Token> = {}) => token("g", { disposition: "hostile", x: 2, y: 3, ...over });
const near = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-9);

test("a hostile creature below wears two rings with black between, as on the board", () => {
  const { hostile, textHalo } = boardTheme.color;
  const drawn = strokes(enemy(), 40);
  assert.deepEqual(drawn.map((s) => s.color), [textHalo, hostile, hostile]);
  assert.ok(near(drawn.map((s) => s.px), [3.5, 1.5, 2]), JSON.stringify(drawn));
  const inset = 3.5 / 40;
  for (const s of drawn.slice(0, 2)) assert.ok(near(s.path, [2.5, 3.5, 0.5 - inset, 0.5 - inset]), JSON.stringify(s));
  assert.ok(near(drawn[2]!.path, [2.5, 3.5, 0.5, 0.5]), JSON.stringify(drawn[2]));
});

test("a hostile object below wears squares", () => {
  const inset = 3.5 / 40;
  const drawn = strokes(enemy({ kind: "object" }), 40);
  assert.ok(near(drawn[1]!.path, [2 + inset, 3 + inset, 1 - 2 * inset, 1 - 2 * inset]), JSON.stringify(drawn[1]));
  assert.ok(near(drawn[2]!.path, [2, 3, 1, 1]), JSON.stringify(drawn[2]));
});

test("an ally, a neutral creature and a small enemy below keep one ring", () => {
  for (const [t, scale] of [[enemy({ disposition: "ally" }), 40], [enemy({ disposition: "neutral" }), 40], [enemy(), 31]] as const) {
    const drawn = strokes(t, scale);
    assert.equal(drawn.length, 1);
    assert.ok(near([drawn[0]!.px], [2]));
  }
});
