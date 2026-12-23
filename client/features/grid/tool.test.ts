import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { room } from "#shared/testutil.ts";
import type { ToolContext, ToolPointer } from "../tools.ts";

/*
 * Line up grid's box stands for the scene's own grid wherever the tool puts
 * it on that grid's cells. A found grid can leave the origin a hair off the
 * image's edge, which the box's own snap would take for a change.
 */

const { RoomScope } = await import("../../state/scope.ts");
const { gridOfShape, SQUARES } = await import("#shared/rules/grid.ts");
const { canonicalToWorld, sameCalibration } = await import("./calibrate.ts");
const { boxAround } = await import("./outcome.ts");
const { boxCalibration, gridSlot, shapeChanged } = await import("./store.ts");
const { gridTool } = await import("./tool.tsx");

const map = { assetId: "a1", widthPx: 1500, heightPx: 1000, cellPx: 72, originPx: { x: 0.02, y: 0.01 } };

function opened(gridShape?: "hexRows") {
  const scope = new RoomScope();
  const view = room();
  const scene = { ...view.scenes.s1!, map, bounds: { w: 20, h: 13 }, ...(gridShape ? { gridShape } : {}) };
  const ctx = { scope, scene, camera: () => ({ x: 0, y: 0, scale: 50 }) } as unknown as ToolContext;
  gridTool.activate!(ctx);
  const store = scope.get(gridSlot);
  const grid = gridShape ? gridOfShape(gridShape) : SQUARES;
  const reads = () => boxCalibration(store.getState().box!, null, "s1", grid);
  const at = (x: number, y: number) => ({ world: { x, y }, screen: { x: x * 50, y: y * 50 } }) as ToolPointer;
  return { ctx, store, grid, reads, at };
}

describe("Line up grid's box on the scene's own grid", () => {
  for (const shape of [undefined, "hexRows"] as const) {
    const name = shape ?? "squares";

    test(`${name}: opened, and tapped elsewhere, it is no change`, () => {
      const t = opened(shape);
      assert.ok(sameCalibration(t.reads(), map), "as opened");
      gridTool.pointer!.down!(t.at(2.2, 2.2), t.ctx);
      gridTool.pointer!.up!(t.at(2.2, 2.2), t.ctx);
      assert.ok(sameCalibration(t.reads(), map), "after a tap");
    });
  }

  test("dragged by hand, the box reads as drawn and snaps to the edge", () => {
    const t = opened();
    const from = canonicalToWorld(map, { x: t.store.getState().box!.x + 100, y: t.store.getState().box!.y + 100 });
    gridTool.pointer!.down!(t.at(from.x, from.y), t.ctx);
    gridTool.pointer!.move!(t.at(from.x + 1, from.y), t.ctx);
    gridTool.pointer!.up!(t.at(from.x + 1, from.y), t.ctx);
    assert.deepEqual(t.reads().originPx, { x: 0, y: 0 });
  });

  test("a box put around a point of a calibration, and one switched to another shape at its size, are no change either", () => {
    const around = boxAround(map, { x: 700, y: 500 });
    assert.ok(sameCalibration(boxCalibration(around, null, "s1", SQUARES), map));
    const t = opened();
    const to = gridOfShape("hexRows");
    shapeChanged(t.store, "s1", { map, from: SQUARES, to });
    assert.ok(sameCalibration(boxCalibration(t.store.getState().box!, null, "s1", to), map));
  });
});
