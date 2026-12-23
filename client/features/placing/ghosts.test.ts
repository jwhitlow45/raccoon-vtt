import assert from "node:assert/strict";
import { test } from "node:test";
import { CHUNK_CELLS, type RoomState } from "#shared/model.ts";
import type { TokenInput } from "#shared/protocol.ts";
import { encodeHeights } from "#shared/rules/heights.ts";
import { room, scene, token } from "#shared/testutil.ts";
import { boardPickFor, DrawnHeightsMemo, screenAt } from "../../canvas/boardPick.ts";
import type { Camera } from "../../lib/camera.ts";
import { isometric, TOP_DOWN, type View } from "../../lib/view.ts";
import { ghostShapes } from "./ghosts.ts";

const CAM: Camera = { x: 400, y: 120, scale: 40 };

function pickOn(view: View, over: Parameters<typeof scene>[1] = {}) {
  const state: RoomState = room();
  state.scenes.s1 = scene("s1", { bounds: { w: 16, h: 16 }, ...over });
  const feet = new Array<number>(CHUNK_CELLS * CHUNK_CELLS).fill(0);
  feet[6 * CHUNK_CELLS + 6] = 10;
  state.buildChunks["s1:0,0"] = { sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, heights: encodeHeights(feet) };
  return boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view, camera: CAM, lowPower: false }, new DrawnHeightsMemo());
}

const ghost = (over: Partial<TokenInput>) => ({ kind: "token" as const, token: { ...token("g"), ...over } as TokenInput });
const middle = (b: { x0: number; y0: number; x1: number; y1: number }) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
const near = (a: { x: number; y: number }, b: { x: number; y: number }, why: string) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6, `${why}: ${JSON.stringify([a, b])}`);

test("in Top-down a ghost is the token's circle, and the aim is its cell", () => {
  const pick = pickOn(TOP_DOWN);
  const shapes = ghostShapes(pick, CAM, [ghost({ x: 4, y: 5, size: "large" })], { x: 4.5, y: 5.5 });
  assert.equal(shapes.rings.length, 1);
  for (const [got, want] of [[shapes.box.x0, 560], [shapes.box.y0, 320], [shapes.box.x1, 640], [shapes.box.y1, 400], [shapes.aim.x0, 560], [shapes.aim.x1, 600]] as const) assert.ok(Math.abs(got - want) < 0.01, `${got} ${want}`);
});

test("in Isometric a ghost lies where its token's base will: on a 10 ft platform's top, at every turn", () => {
  for (const turn of [0, 1, 2, 3] as const) {
    const pick = pickOn(isometric(turn));
    const up = ghostShapes(pick, CAM, [ghost({ x: 6, y: 6, elevation: 10 })], { x: 6.5, y: 6.5 });
    near(middle(up.box), screenAt(pick, { x: 6.5, y: 6.5 }, 2), `turn ${turn} on top`);
    near(middle(up.aim), screenAt(pick, { x: 6.5, y: 6.5 }, 2), `turn ${turn} its cell`);
    const flat = ghostShapes(pick, CAM, [ghost({ x: 2, y: 2, elevation: undefined })], { x: 2.5, y: 2.5 });
    near(middle(flat.box), screenAt(pick, { x: 2.5, y: 2.5 }, 0), `turn ${turn} flat, with no elevation named`);
  }
});

test("on hexes the aim is the hex's own box, and with nothing to draw the marker keeps to it", () => {
  const pick = pickOn(TOP_DOWN, { gridShape: "hexRows" });
  const { box, aim, rings } = ghostShapes(pick, CAM, [], { x: 5.5, y: 0.6 });
  assert.deepEqual([box, rings], [aim, []]);
  assert.ok(Math.abs(aim.x1 - aim.x0 - 40) < 1 && aim.y1 - aim.y0 > 45, "a pointy hex is one cell wide and taller than that");
});

test("a pin's ghost keeps its size on screen at every zoom", () => {
  const pick = pickOn(TOP_DOWN);
  for (const scale of [10, 160]) {
    const { box } = ghostShapes(pick, { ...CAM, scale }, [{ kind: "point", at: { x: 3, y: 3 } }], { x: 3.5, y: 3.5 });
    assert.ok(Math.abs(box.x1 - box.x0 - 18) < 0.1, String(box.x1 - box.x0));
  }
});
