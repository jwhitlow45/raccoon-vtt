import assert from "node:assert/strict";
import { test } from "node:test";
import { selectedWhole } from "./selectAgain.ts";

const field = (value: string, selectionStart: number | null, selectionEnd: number | null = selectionStart) => ({ value, selectionStart, selectionEnd });

test("only a whole selection is made again, never a caret or a part", () => {
  for (const number of [false, true]) {
    assert.equal(selectedWhole(field("20", 0, 2), number), true);
    assert.equal(selectedWhole(field("20", 0), number), false, "a caret at the start");
    assert.equal(selectedWhole(field("20", 2), number), false, "a caret at the end");
    assert.equal(selectedWhole(field("20", 0, 1), number), false, "from the start");
    assert.equal(selectedWhole(field("20", 1, 2), number), false, "to the end");
    assert.equal(selectedWhole(field("on", null), number), false, "no selection to speak of");
    assert.equal(selectedWhole({ value: "" }, number), false, "a button");
  }
  assert.equal(selectedWhole(field("", 0), true), true, "an empty number box");
  assert.equal(selectedWhole(field("", 0), false), false, "an empty text box");
});
