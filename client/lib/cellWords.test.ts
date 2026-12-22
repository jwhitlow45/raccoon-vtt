import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SQUARES, gridOfShape } from "#shared/rules/grid.ts";
import { hexCenter, sceneHexSpan, type HexGrid } from "#shared/rules/hex.ts";
import { anchorOfHex, placedOnHex, tokenRefHex } from "#shared/rules/footprint.ts";
import { cellName, cellNameAt, cellWords, columnIndex, edgeWords, columnLetters, elevationWords, frameWords, OFF_MAP, positionWords } from "./cellWords.ts";

const ROWS = gridOfShape("hexRows") as HexGrid;
const COLUMNS = gridOfShape("hexColumns") as HexGrid;
const B = { w: 24, h: 16 };

const at = (x: number, y: number, extra: Record<string, unknown> = {}) => ({ size: "medium" as const, x, y, elevation: 0, ...extra });

describe("column letters", () => {
  test("run A to Z, then AA, AB and on, in spreadsheet order", () => {
    assert.equal(columnLetters(0), "A");
    assert.equal(columnLetters(25), "Z");
    assert.equal(columnLetters(26), "AA");
    assert.equal(columnLetters(51), "AZ");
    assert.equal(columnLetters(52), "BA");
    assert.equal(columnLetters(199), "GR");
    assert.equal(columnLetters(229), "HV");
    assert.equal(columnLetters(701), "ZZ");
    assert.equal(columnLetters(702), "AAA");
  });

  test("an index with no letters reads as empty, and letters read back to their index", () => {
    assert.equal(columnLetters(-1), "");
    assert.equal(columnLetters(1.5), "");
    assert.equal(columnIndex("HV"), 229);
    assert.equal(columnIndex("a"), null);
    assert.equal(columnIndex(""), null);
  });

  test("a cell is its letters then its row from 1", () => {
    assert.equal(cellName(3, 4), "D5");
    assert.equal(cellName(26, 0), "AA1");
  });
});

describe("square cells", () => {
  test("a Medium creature reads one cell, a Large or Huge one its first and last", () => {
    assert.equal(cellWords(SQUARES, B, at(3, 4)), "D5");
    assert.equal(cellWords(SQUARES, B, at(3, 4, { size: "large" })), "D5 through E6");
    assert.equal(cellWords(SQUARES, B, at(3, 4, { size: "huge" })), "D5 through F7");
  });

  test("a squeezed Large creature reads the one cell it stands in", () => {
    assert.equal(cellWords(SQUARES, B, at(2.5, 3.5, { size: "large", squeeze: true })), "D5");
  });

  test("a Tiny creature reads the cell it lies in, nudged or not", () => {
    assert.equal(cellWords(SQUARES, B, at(3.5, 4, { size: "tiny" })), "D5");
    assert.equal(cellWords(SQUARES, B, at(3.5, 4.5, { size: "tiny" })), "D5");
    assert.equal(cellWords(SQUARES, B, at(4, 4, { size: "tiny" })), "E5");
  });

  test("a size change on the same spot is the only thing that changes the words", () => {
    assert.equal(cellWords(SQUARES, B, at(3, 4, { size: "medium" })), cellWords(SQUARES, B, at(3, 4, { size: "medium", rotation: 90 })));
  });

  test("any cell past an edge reads off the map", () => {
    assert.equal(cellWords(SQUARES, B, at(-2, 4)), OFF_MAP);
    assert.equal(cellWords(SQUARES, B, at(3, -1)), OFF_MAP);
    assert.equal(cellWords(SQUARES, B, at(23, 4)), "X5");
    assert.equal(cellWords(SQUARES, B, at(24, 4)), OFF_MAP);
    assert.equal(cellWords(SQUARES, B, at(23, 4, { size: "large" })), OFF_MAP);
    assert.equal(cellWords(SQUARES, B, at(3, 15)), "D16");
    assert.equal(cellWords(SQUARES, B, at(3, 16)), OFF_MAP);
  });

  test("a cell holding a point is named, and a point off the scene has none", () => {
    assert.equal(cellNameAt(SQUARES, B, { x: 3.5, y: 6.9 }), "D7");
    assert.equal(cellNameAt(SQUARES, B, { x: 0, y: 0 }), "A1");
    assert.equal(cellNameAt(SQUARES, B, { x: -0.1, y: 0 }), null);
    assert.equal(cellNameAt(SQUARES, B, { x: 24, y: 0 }), null);
  });
});

describe("hex cells", () => {
  test("the frame counts the columns and rows the hex keys run over", () => {
    assert.equal(frameWords(ROWS, { w: 30, h: 20 }), "30 columns and 22 rows of hexes, columns A to AD from left to right and rows 1 to 22 from top to bottom.");
    assert.deepEqual(sceneHexSpan(ROWS, { w: 24, h: 16 }), { cols: 24, rows: 18 });
    assert.deepEqual(sceneHexSpan(COLUMNS, { w: 24, h: 16 }), { cols: 27, rows: 16 });
    assert.equal(frameWords(COLUMNS, { w: 24, h: 16 }), "27 columns and 16 rows of hexes, columns A to AA from left to right and rows 1 to 16 from top to bottom.");
  });

  test("a hex is named by its offset key, on either orientation", () => {
    const b = { w: 30, h: 20 };
    const tok = (g: HexGrid, col: number, row: number) => {
      const p = placedOnHex(g, { size: "medium", x: 0, y: 0 }, { col, row });
      return at(p.x, p.y);
    };
    assert.equal(cellWords(ROWS, b, tok(ROWS, 3, 4)), "D5");
    assert.equal(cellWords(COLUMNS, b, tok(COLUMNS, 26, 0)), "AA1");
    assert.equal(cellNameAt(ROWS, b, hexCenter(ROWS, { col: 3, row: 4 })), "D5");
  });

  test("a Large creature reads one name, its reference hex", () => {
    const b = { w: 30, h: 20 };
    const p = placedOnHex(ROWS, { size: "large", x: 0, y: 0 }, { col: 5, row: 6 });
    const t = at(p.x, p.y, { size: "large" });
    assert.deepEqual(tokenRefHex(ROWS, t), { col: 5, row: 6 });
    assert.equal(cellWords(ROWS, b, t), "F7");
    assert.ok(anchorOfHex(ROWS, "large", { col: 5, row: 6 }));
  });

  test("a hex past the edge, or past the short odd row, reads off the map", () => {
    const b = { w: 30, h: 20 };
    const edge = placedOnHex(ROWS, { size: "medium", x: 0, y: 0 }, { col: 29, row: 1 });
    assert.equal(cellWords(ROWS, b, at(edge.x, edge.y)), OFF_MAP);
    const even = placedOnHex(ROWS, { size: "medium", x: 0, y: 0 }, { col: 29, row: 0 });
    assert.equal(cellWords(ROWS, b, at(even.x, even.y)), "AD1");
  });

  test("a Large hex creature partly past the edge reads off the map", () => {
    const b = { w: 30, h: 20 };
    const p = placedOnHex(ROWS, { size: "large", x: 0, y: 0 }, { col: 29, row: 0 });
    assert.equal(cellWords(ROWS, b, at(p.x, p.y, { size: "large" })), OFF_MAP);
    const inside = placedOnHex(ROWS, { size: "large", x: 0, y: 0 }, { col: 10, row: 5 });
    assert.equal(cellWords(ROWS, b, at(inside.x, inside.y, { size: "large" })), "K6");
  });
});

describe("height, floor and frame", () => {
  test("height reads up or down, and ground level says nothing", () => {
    assert.equal(elevationWords(10), "10 ft up");
    assert.equal(elevationWords(-5), "5 ft down");
    assert.equal(elevationWords(0), null);
  });

  test("a position adds its height and then its floor", () => {
    assert.equal(positionWords(SQUARES, B, at(3, 4)), "D5");
    assert.equal(positionWords(SQUARES, B, at(3, 4, { elevation: 10 })), "D5, 10 ft up");
    assert.equal(positionWords(SQUARES, B, at(3, 4, { elevation: -5 })), "D5, 5 ft down");
    assert.equal(positionWords(SQUARES, B, at(3, 4, { elevation: 10 }), "Upper floor"), "D5, 10 ft up on Upper floor");
    assert.equal(positionWords(SQUARES, B, at(-3, 4), "Upper floor"), "off the map on Upper floor");
  });

  test("a square frame names its size and last column, and Isometric adds the turn note", () => {
    assert.equal(frameWords(SQUARES, B), "24 by 16 squares, columns A to X from left to right and rows 1 to 16 from top to bottom.");
    assert.equal(frameWords(SQUARES, B, true), "24 by 16 squares, columns A to X from left to right and rows 1 to 16 from top to bottom. Columns and rows follow the map seen from above, before any turn.");
  });
});

describe("where a wall, door or window lies", () => {
  test("a grid edge between two cells reads both, the upper or left one first", () => {
    assert.equal(edgeWords(SQUARES, B, { x: 3, y: 7 }, { x: 4, y: 7 }), "between D7 and D8");
    assert.equal(edgeWords(SQUARES, B, { x: 4, y: 7 }, { x: 3, y: 7 }), "between D7 and D8");
    assert.equal(edgeWords(SQUARES, B, { x: 4, y: 6 }, { x: 4, y: 7 }), "between D7 and E7");
  });

  test("a grid edge on the scene's edge reads the one cell in", () => {
    assert.equal(edgeWords(SQUARES, B, { x: 3, y: 0 }, { x: 4, y: 0 }), "at the edge of D1");
    assert.equal(edgeWords(SQUARES, B, { x: 0, y: 2 }, { x: 0, y: 3 }), "at the edge of A3");
    assert.equal(edgeWords(SQUARES, B, { x: 24, y: 2 }, { x: 24, y: 3 }), "at the edge of X3");
    assert.equal(edgeWords(SQUARES, B, { x: 3, y: 16 }, { x: 4, y: 16 }), "at the edge of D16");
  });

  test("a free wall or a diagonal reads the cell holding its middle", () => {
    assert.equal(edgeWords(SQUARES, B, { x: 3.2, y: 6.3 }, { x: 3.8, y: 6.9 }), "at D7");
    assert.equal(edgeWords(SQUARES, B, { x: 3, y: 6 }, { x: 4, y: 7 }), "at D7");
    assert.equal(edgeWords(SQUARES, B, { x: 3.5, y: 6.5 }, { x: 3.5, y: 6.9 }), "at D7");
  });

  test("a segment off the scene reads off the map", () => {
    assert.equal(edgeWords(SQUARES, B, { x: 30, y: 2.2 }, { x: 30, y: 2.8 }), OFF_MAP);
  });

  test("a hex edge reads the two hexes it lies between, or its one hex", () => {
    const b = { w: 30, h: 20 };
    const left = hexCenter(ROWS, { col: 2, row: 3 });
    const right = hexCenter(ROWS, { col: 3, row: 3 });
    // The upright side of two hexes on one row: a vertical segment through the middle of both centers.
    const x = (left.x + right.x) / 2;
    assert.equal(edgeWords(ROWS, b, { x, y: left.y - 0.2 }, { x, y: left.y + 0.2 }), "between C4 and D4");
    assert.equal(edgeWords(ROWS, b, { x: left.x - 0.05, y: left.y }, { x: left.x + 0.05, y: left.y + 0.01 }), "at C4");
  });
});
