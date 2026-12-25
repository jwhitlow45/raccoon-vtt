import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { OPENER_ROW_ATTR, SecondPress, showListWithOpener } from "./openerRow.ts";

/** A list of `rows` rows of 50 px tiles, three in a row, under the row that opened it. */
function opened(rows: number) {
  const shown: string[] = [];
  const el = (name: string, offsetTop: number, offsetHeight: number) => ({ offsetTop, offsetHeight, scrollIntoView: (how: object) => shown.push(`${name} ${JSON.stringify(how)}`) });
  const tiles = Array.from({ length: rows * 3 }, (_, i) => el(`tile ${i}`, 400 + Math.floor(i / 3) * 54, 50));
  const opener = el("opener", 350, 44);
  const list = {
    ...el("list", 400, rows * 54 - 4),
    querySelectorAll: () => tiles,
    parentElement: { querySelector: (what: string) => (what === `[${OPENER_ROW_ATTR}]` ? opener : null) },
  };
  showListWithOpener(list as never);
  return shown;
}

test("opening a long list brings its button and its first rows into view and stops there, so the button is not scrolled away", () => {
  assert.deepEqual(opened(8), ['opener {"block":"nearest"}', 'tile 8 {"block":"nearest"}']);
});

test("a list as short as that comes into view whole", () => {
  assert.deepEqual(opened(2), ['opener {"block":"nearest"}', 'list {"block":"nearest"}']);
});

describe("a second press where the first one opened a list", () => {
  const at = { x: 200, y: 400, at: 1_000 };
  const opened = () => {
    const presses = new SecondPress();
    assert.equal(presses.closes(at, null), false, "the press that opens it");
    return presses;
  };

  test("means the button that stood there, though a condition has its place now", () => {
    assert.equal(opened().closes({ x: 206, y: 392, at: 1_700 }, "conditions"), true);
  });

  test("means what stands there from another spot, after a while, and after any other press", () => {
    assert.equal(opened().closes({ x: 200, y: 454, at: 1_700 }, "conditions"), false);
    assert.equal(opened().closes({ ...at, at: 3_500 }, "conditions"), false);
    const presses = opened();
    assert.equal(presses.closes({ x: 90, y: 300, at: 1_400 }, "conditions"), false);
    assert.equal(presses.closes({ x: 90, y: 300, at: 1_800 }, "conditions"), false, "two conditions in a row on one spot are the tile's");
  });

  test("closes nothing where no list is open", () => {
    assert.equal(opened().closes({ ...at, at: 1_700 }, null), false);
  });
});
