import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { RasterCanvas } from "./rasterCanvas.ts";

const put: number[][] = [];
let context = true;
const held = globalThis as unknown as Record<string, unknown>;

describe("a raster copied into its canvas", () => {
  beforeEach(() => {
    put.length = 0;
    context = true;
    held.ImageData = class {};
    held.document = { createElement: () => ({ getContext: () => (context ? { putImageData: (_image: unknown, ...at: number[]) => put.push(at) } : null) }) };
  });
  afterEach(() => {
    delete held.ImageData;
    delete held.document;
  });

  const made = () => new RasterCanvas({ width: 40, height: 40, rgba: new Uint8ClampedArray(40 * 40 * 4) });
  const places = (n: number) => Array.from({ length: n }, (_, i) => ({ x: 2 * i + 1, y: 30 - i, w: 3, h: 2 }));

  test("the whole of it once, then few changed places one by one and many as the one box around them", () => {
    const drawn = made();
    assert.deepEqual(put.splice(0), [[0, 0]]);
    assert.equal(drawn.copy([]), 0);
    assert.deepEqual(put, [], "nothing changed, nothing copied");
    assert.equal(drawn.copy(places(7)), 1);
    assert.deepEqual(put.splice(0), places(7).map((r) => [0, 0, r.x, r.y, r.w, r.h]));
    assert.equal(drawn.copy(places(8)), 2);
    assert.deepEqual(put, [[0, 0, 1, 23, 17, 9]]);
  });

  test("with no 2D context it says so, copies nothing and still counts the change", () => {
    context = false;
    const drawn = made();
    assert.equal(drawn.ok, false);
    assert.equal(drawn.copy(places(1)), 1);
    assert.deepEqual(put, []);
  });
});
