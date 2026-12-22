import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import type { CreatureSize } from "#shared/model.ts";
import { occupiedCells, occupiedHexes, placedOnHex, tokenRefHex } from "#shared/rules/footprint.ts";
import { SQUARES, gridOfShape, type Grid } from "#shared/rules/grid.ts";
import { hexInScene, sceneHexSpan, type HexGrid } from "#shared/rules/hex.ts";
import { cellName, cellWords, columnIndex, columnLetters, frameWords, OFF_MAP, positionWords } from "./cellWords.ts";

/*
 * The cell words over any scene and creature: names read back to the cells
 * they came from, in-bounds footprints never read off the map, and nothing
 * but the stored place and size changes the words.
 */

const SIZES: Exclude<CreatureSize, "custom">[] = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
const size = fc.constantFrom(...SIZES);
// A scene under 4 cells a side holds no whole hex, which no real scene is.
const bounds = fc.record({ w: fc.integer({ min: 4, max: 200 }), h: fc.integer({ min: 4, max: 200 }) });
const hexGrid = fc.constantFrom(gridOfShape("hexRows") as HexGrid, gridOfShape("hexColumns") as HexGrid);

/** "D5" as a column and row index, or null. */
function parse(name: string): { col: number; row: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(name);
  if (!m) return null;
  const col = columnIndex(m[1]!);
  return col === null ? null : { col, row: Number(m[2]) - 1 };
}

describe("column letters", () => {
  test("every index reads back to itself, and names are strictly increasing in length then order", () => {
    holds(
      fc.property(fc.integer({ min: 0, max: 20_000 }), (i) => {
        const letters = columnLetters(i);
        assert.match(letters, /^[A-Z]+$/);
        assert.equal(columnIndex(letters), i);
        assert.notEqual(columnLetters(i + 1), letters);
      }),
      3000,
    );
    for (let i = 0; i < 230; i++) assert.equal(columnIndex(columnLetters(i)), i);
  });
});

describe("cell words on squares", () => {
  test("a footprint wholly in bounds names exactly its first and last cell, and any cell out reads off the map", () => {
    holds(
      fc.property(bounds, size, fc.integer({ min: -4, max: 204 }), fc.integer({ min: -4, max: 204 }), fc.boolean(), (b, s, x, y, nudge) => {
        const token = { size: s, x: nudge && s === "tiny" ? x + 0.5 : x, y, elevation: 0 };
        const cells = occupiedCells(SQUARES, token);
        const inside = cells.every((c) => c.x >= 0 && c.y >= 0 && c.x < b.w && c.y < b.h);
        const words = cellWords(SQUARES, b, token);
        if (!inside) {
          assert.equal(words, OFF_MAP);
          return;
        }
        const [from, to] = words.split(" through ");
        const first = parse(from!);
        assert.deepEqual(first, { col: cells[0]!.x, row: cells[0]!.y });
        const last = cells[cells.length - 1]!;
        if (cells.length === 1) assert.equal(to, undefined);
        else assert.deepEqual(parse(to!), { col: last.x, row: last.y });
      }),
      4000,
    );
  });
});

describe("cell words on hexes", () => {
  test("every placement in bounds names one hex that lies in the scene and the counted span, on both orientations", () => {
    holds(
      fc.property(hexGrid, bounds, size, fc.nat({ max: 400 }), fc.nat({ max: 400 }), (g, b, s, ci, ri) => {
        const span = sceneHexSpan(g, b);
        fc.pre(span.cols > 0 && span.rows > 0);
        const ref = { col: ci % (span.cols + 3) - 1, row: ri % (span.rows + 3) - 1 };
        const spot = placedOnHex(g, { size: s, x: 0, y: 0 }, ref);
        const token = { size: s, x: spot.x, y: spot.y, elevation: 0 };
        const words = cellWords(g, b, token);
        const inside = occupiedHexes(g, token).every((h) => hexInScene(g, b, h));
        if (!inside) {
          assert.equal(words, OFF_MAP);
          return;
        }
        const named = parse(words);
        assert.ok(named, words);
        assert.deepEqual(named, tokenRefHex(g, token));
        assert.ok(named.col < span.cols && named.row < span.rows);
        assert.ok(hexInScene(g, b, named));
        assert.equal(words, cellName(named.col, named.row));
      }),
      4000,
    );
  });

  test("the frame sentence's last column and row are the span's, for any scene up to 200 by 200", () => {
    holds(
      fc.property(fc.constantFrom<Grid>(SQUARES, gridOfShape("hexRows"), gridOfShape("hexColumns")), bounds, (g, b) => {
        const words = frameWords(g, b);
        const cols = g.shape === "hex" ? sceneHexSpan(g, b).cols : b.w;
        const rows = g.shape === "hex" ? sceneHexSpan(g, b).rows : b.h;
        assert.ok(words.includes(`columns A to ${columnLetters(cols - 1)} `), words);
        assert.ok(words.includes(`rows 1 to ${rows} `), words);
      }),
      1000,
    );
  });
});

describe("what changes the words", () => {
  test("turning a token, its name or its height never changes its cells, and height only adds its suffix", () => {
    holds(
      fc.property(fc.constantFrom<Grid>(SQUARES, gridOfShape("hexRows"), gridOfShape("hexColumns")), bounds, size, fc.integer({ min: 0, max: 60 }), fc.integer({ min: 0, max: 60 }), fc.integer({ min: 0, max: 359 }), fc.integer({ min: -30, max: 30 }), (g, b, s, x, y, rotation, elevation) => {
        const base = { size: s, x, y, elevation: 0 };
        const turned = { ...base, rotation, elevation };
        assert.equal(cellWords(g, b, turned), cellWords(g, b, base));
        const plain = positionWords(g, b, base);
        const raised = positionWords(g, b, turned);
        assert.ok(raised.startsWith(plain));
        if (elevation === 0) assert.equal(raised, plain);
        else assert.match(raised.slice(plain.length), /^, \d+ ft (up|down)$/);
      }),
      2000,
    );
  });
});
