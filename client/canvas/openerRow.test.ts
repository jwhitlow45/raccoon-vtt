import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { OPENER_ROW_ATTR, SecondPress, showListWithOpener } from "./openerRow.ts";

const TILE = 50;
const GAP = 4;
const HEADER = 60;
const FADE = 40;

/**
 * A list of `rows` rows of 50 px tiles, three in a row, right under the
 * 44 px row that opened it, in a card `room` px high whose header and fade
 * cover its ends. Returns where the row and the list's first tile and second
 * row stand in it, from the card's top, once it has scrolled as a browser does.
 */
function opened(rows: number, room: number, stays: "" | "sticky" = "") {
  let scrolled = 0;
  const padding = HEADER + (stays ? 44 : 0);
  const el = (offsetTop: number, offsetHeight: number, firstElementChild: object | null = null) => {
    const box = {
      offsetTop,
      offsetHeight,
      firstElementChild,
      style: { position: "", scrollMarginTop: "" },
      scrollIntoView(how: object) {
        assert.deepEqual(how, { block: "nearest" });
        const margin = Number.parseFloat(box.style.scrollMarginTop) || 0;
        const [over, under] = [scrolled + padding - (offsetTop - margin), offsetTop + offsetHeight - (scrolled + room - FADE)];
        const larger = offsetHeight + margin > room - FADE - padding;
        if (over > 0 !== under > 0) scrolled += over > 0 !== larger ? -over : under;
      },
    };
    return box;
  };
  const tiles = Array.from({ length: rows * 3 }, (_, i) => el(400 + Math.floor(i / 3) * (TILE + GAP), TILE));
  const opener = el(400 - GAP - 44, 44);
  opener.style.position = stays;
  const list = {
    ...el(400, rows * (TILE + GAP) - GAP, tiles[0]),
    querySelectorAll: () => tiles,
    parentElement: { querySelector: (what: string) => (what === `[${OPENER_ROW_ATTR}]` ? opener : null) },
  };
  showListWithOpener(list as never);
  assert.equal(tiles[0]!.style.scrollMarginTop, "", "only for the scroll");
  return { opener: opener.offsetTop - scrolled, first: tiles[0]!.offsetTop - scrolled, second: tiles[3]!.offsetTop - scrolled };
}

test("opening a long list brings its button and its first rows into view and stops there, so the button is not scrolled away", () => {
  // Three rows of tiles end where the card's fade begins.
  assert.deepEqual(opened(8, 400), { opener: 154, first: 202, second: 256 });
});

test("a list as short as that comes into view whole", () => {
  assert.deepEqual(opened(2, 400), { opener: 208, first: 256, second: 310 });
});

test("in a card too short for those rows the list starts right under the row with its button, whether that row stays there already or not", () => {
  assert.deepEqual(opened(8, 260), { opener: HEADER, first: HEADER + 48, second: HEADER + 102 });
  assert.equal(opened(8, 260, "sticky").first, HEADER + 48);
});

test("where not even the first row fits under the button's, it shows whole all the same", () => {
  for (const room of [150, 170, 190]) {
    const { first } = opened(8, room);
    assert.ok(first >= HEADER && first + TILE <= room - FADE, `${room}: ${first}`);
  }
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
