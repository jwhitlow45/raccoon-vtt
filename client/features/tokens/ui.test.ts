import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { numberCommit, NumberField, Stepper, TextField } = await import("./ui.tsx");

describe("what a number field's commit does", () => {
  const hp = { value: 10, min: 1, max: 100 };
  test("a new number in bounds is sent, rounded, and the same number sends nothing", () => {
    assert.deepEqual(numberCommit("20", hp), { shows: "20", sends: 20 });
    assert.deepEqual(numberCommit(" 19.6 ", hp), { shows: "20", sends: 20 });
    assert.deepEqual(numberCommit("10", hp), { shows: "10" });
  });
  test("a number out of bounds is clamped, and a typed minus sign counts", () => {
    assert.deepEqual(numberCommit("500", hp), { shows: "100", sends: 100 });
    assert.deepEqual(numberCommit("−5", { value: 0, min: -20, max: 40 }), { shows: "-5", sends: -5 });
  });
  test("text that is no number snaps back, and so does empty unless the field may be unset", () => {
    assert.deepEqual(numberCommit("ten", hp), { shows: "10" });
    assert.deepEqual(numberCommit("", hp), { shows: "10" });
    assert.deepEqual(numberCommit("", { ...hp, nullable: true }), { shows: "", sends: null });
    assert.deepEqual(numberCommit("", { value: undefined, min: 1, max: 100, nullable: true }), { shows: "" });
  });
});

describe("the value a field's draft follows", () => {
  // The swipe guards compare a focused field against it, so a field that followed another device's change never reads as typed (lib/sheetSwipe.ts).
  const saved = (html: string) => [...html.matchAll(/data-saved-value="([^"]*)"/g)].map((m) => m[1]);
  const none = () => {};
  test("is named on every field built on the draft", () => {
    assert.deepEqual(saved(renderToStaticMarkup(createElement(TextField, { label: "Notes", value: "Goblin", onCommit: none }))), ["Goblin"]);
    assert.deepEqual(saved(renderToStaticMarkup(createElement(TextField, { label: "Notes", value: "a", multiline: true, onCommit: none }))), ["a"]);
    assert.deepEqual(saved(renderToStaticMarkup(createElement(NumberField, { label: "Max HP", value: 24, min: 1, max: 99, onCommit: none }))), ["24"]);
    assert.deepEqual(saved(renderToStaticMarkup(createElement(NumberField, { label: "Counter", value: undefined, min: 0, max: 99, nullable: true, onCommit: none }))), [""]);
    assert.deepEqual(saved(renderToStaticMarkup(createElement(Stepper, { label: "Level", value: 3, step: 1, min: 1, max: 6, onChange: none }))), ["3"]);
  });
});
