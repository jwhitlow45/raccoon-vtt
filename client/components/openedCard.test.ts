import assert from "node:assert/strict";
import { test } from "node:test";
import { PRESS_AGAIN_MS, UNSEEN_MS } from "../lib/pressAgain.ts";
import { secondTapOnOpener } from "./openedCard.ts";

const opening = { id: "r1", x: 200, y: 100, at: 1000 };

test("a press in a card that a press elsewhere opened counts at once", () => {
  assert.equal(secondTapOnOpener(opening, { x: 200, y: 700, at: 1050 }), false);
  assert.equal(secondTapOnOpener(opening, { x: 200, y: 145, at: 1050 }), false, "just past a button's height");
});

test("the second tap on what opened it presses nothing in a card that came up under the finger", () => {
  assert.equal(secondTapOnOpener(opening, { x: 200, y: 100, at: 1250 }), true);
  assert.equal(secondTapOnOpener(opening, { x: 210, y: 120, at: 1000 + PRESS_AGAIN_MS - 1 }), true, "a finger never lands twice on one point");
  assert.equal(secondTapOnOpener(opening, { x: 200, y: 100, at: 1000 + PRESS_AGAIN_MS }), false, "later it is a press of its own");
});

test("a press a little way off is the second tap only until the card may have been seen", () => {
  assert.equal(secondTapOnOpener(opening, { x: 200, y: 140, at: 1000 + UNSEEN_MS - 1 }), true);
  assert.equal(secondTapOnOpener(opening, { x: 200, y: 140, at: 1000 + UNSEEN_MS }), false);
});

test("a tap made before a slow page drew the card is the opener's too", () => {
  assert.equal(secondTapOnOpener(opening, { x: 200, y: 100, at: 900 }), true);
});

test("a card not drawn yet refuses nothing", () => {
  assert.equal(secondTapOnOpener({ ...opening, at: null }, { x: 200, y: 100, at: 1050 }), false);
});
