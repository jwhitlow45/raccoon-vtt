import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cutName, endPx, nameFits, nameLines, nameRoom, rowBuild, rowName, type RowParts } from "./rowBuild.ts";

/** Every letter and every space 10 px wide. */
const tens = (text: string) => text.length * 10;
const DOTS = 32;
const parts = (over: Partial<RowParts> = {}): RowParts => ({ linePx: 356, picturePx: 36, handle: false, end: endPx(DOTS, false), ...over });

describe("how a creature's row is built", () => {
  test("a name wraps between its words, and one wider than the room fits in no number of lines", () => {
    assert.equal(nameLines("Goblin Warrior 1", 160, tens), 1);
    assert.equal(nameLines("Goblin Warrior 1", 159, tens), 2);
    assert.equal(nameLines("Odo of the Marsh", 60, tens), 3);
    assert.equal(nameLines("Odo of the Marsh", 49, tens), Infinity);
    assert.equal(nameLines("  Ox  ", 20, tens), 1);
  });

  test("a number at a name's end never stands alone on a line", () => {
    assert.equal(rowName("Goblin Warrior 12"), "Goblin Warrior\u00a012");
    assert.equal(rowName("Goblin 3 of 9 scouts"), "Goblin 3 of 9 scouts");
    assert.equal(nameLines("Goblin Warrior 1", 90, tens), 2);
    assert.equal(nameLines("Goblin Warrior 1", 89, tens), Infinity, "it would have to leave the word before it");
  });

  test("a name fits with every word whole on at most two lines, and a pixel to spare for the browser's rounding", () => {
    assert.ok(nameFits("Goblin Warrior 1", 91, 16, tens));
    assert.ok(!nameFits("Goblin Warrior 1", 90, 16, tens));
    assert.ok(!nameFits("Doppelganger", 120, 16, tens));
    assert.ok(nameFits("Doppelganger", 121, 16, tens));
  });

  test("the room beside a name is the line less the button's own box, its picture and what stands around it", () => {
    // 356 px, less 64 of the box and the picture, a gap, the value, a gap and the dots.
    assert.equal(nameRoom(parts()), 356 - 64 - 8 - 52 - 8 - 32);
    assert.equal(nameRoom(parts({ handle: true })), nameRoom(parts()) - 32);
    assert.equal(nameRoom(parts({ end: endPx(DOTS, true) })), nameRoom(parts()) - 48);
  });

  test("a tie's row puts its name over the rest on a phone with large text, and keeps it beside where there is room", () => {
    const at = (linePx: number, handle: boolean) => rowBuild("Goblin Warrior 1", parts({ linePx, handle }), 16, (text) => text.length * 9);
    // A 390 px phone, then a 320 px one at 130%, in layout px.
    assert.equal(at(356, true), "beside");
    assert.equal(at(212, true), "over");
    assert.equal(at(212, false), "over");
    assert.equal(at(286, false), "beside");
  });

  test("a name whose longest word all but fills its room stands over the rest, so the words of its state keep their lines", () => {
    // At 9 px a letter "Hobgoblin" is 81 px wide.
    const at = (room: number) => rowBuild("Hobgoblin Warlord", parts({ linePx: room + 156, end: endPx(24, false) }), 16, (text) => text.length * 9);
    assert.equal(nameRoom(parts({ linePx: 85 + 156, end: endPx(24, false) })), 85);
    assert.equal(at(85), "over");
    assert.equal(at(89), "over");
    assert.equal(at(90), "beside");
    // A name of one line has a line less over those words, so it needs no more than its own width.
    const alone = (room: number) => rowBuild("Hobgoblin", parts({ linePx: room + 156, end: endPx(24, false) }), 16, (text) => text.length * 9);
    assert.equal(alone(82), "beside");
    assert.equal(alone(81), "over");
  });

  test("a line not measured yet has its name beside", () => {
    assert.equal(rowBuild("Doppelganger", parts({ linePx: 0 }), 16, tens), "beside");
  });

  test("a name too long for its room ends in dots right after a letter, never after a space", () => {
    assert.equal(cutName("Goblin Warrior 1", 160, tens), "Goblin Warrior 1");
    assert.equal(cutName("Goblin Warrior 1", 100, tens), "Goblin Wa…");
    assert.equal(cutName("Goblin Warrior 1", 80, tens), "Goblin…");
    assert.equal(cutName("Goblin Warrior 1", 5, tens), "…");
  });
});
