import assert from "node:assert/strict";
import { test } from "node:test";
import { noteSelection, selectedWhole } from "./selectAgain.ts";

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

/** A box holding "20", which records what is selected again. */
function box() {
  const events = new EventTarget();
  const selected: [number, number][] = [];
  const field = {
    value: "20",
    setSelectionRange: (from: number, to: number) => void selected.push([from, to]),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  return { field, selected, type: () => events.dispatchEvent(new Event("input")) };
}

test("a note is drawn as a whole selection once, on the box still focused and holding a new value", () => {
  const drawn = box();
  const note = noteSelection(drawn.field);
  drawn.field.value = "300";
  note.draw(drawn.field);
  assert.deepEqual(drawn.selected, [[0, 3]]);
  for (const [focused, value] of [[false, "300"], [true, "20"]] as const) {
    const other = box();
    const unused = noteSelection(other.field);
    other.field.value = value;
    unused.draw(focused ? other.field : null);
    assert.deepEqual(other.selected, []);
  }
});

test("a key typed between the note and the draw is not selected, so the next key does not replace it", () => {
  const drawn = box();
  const note = noteSelection(drawn.field);
  drawn.field.value = "7";
  drawn.type();
  note.draw(drawn.field);
  assert.deepEqual(drawn.selected, []);
});
