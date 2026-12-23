import assert from "node:assert/strict";
import { test } from "node:test";
import { numberRest } from "./numberRest.ts";

const press = (key: string, target: unknown, mods: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean } = {}) => ({ key, target, ctrlKey: false, metaKey: false, altKey: false, ...mods });

/** A number field with "1" typed into it, and the control that has focus once the field is gone. */
function typed() {
  const rest = numberRest();
  const field = { tagName: "INPUT", type: "text", isConnected: true };
  const tab = { tagName: "BUTTON", isConnected: true };
  assert.equal(rest.key(press("1", field)), false, "the field has its own keys");
  return { rest, field, tab, gone: () => (field.isConnected = false) };
}

test("once its field is gone the rest of a number does nothing, up to the Enter that ends it", () => {
  const { rest, tab, gone } = typed();
  gone();
  for (const key of ["8", "0", "-", "Shift", "+", "Backspace", "Delete", "5"]) assert.equal(rest.key(press(key, tab)), key !== "Shift", key);
  assert.equal(rest.key(press("Enter", tab)), false, "Enter is the focused control's");
  assert.equal(rest.key(press("8", tab)), false, "the next digit starts an HP change again");
});

test("any other key, a click or a tap ends it too, and a letter's own key works at once", () => {
  for (const key of ["n", " ", "ArrowRight", "Tab", "Escape"]) {
    const { rest, tab, gone } = typed();
    gone();
    assert.equal(rest.key(press(key, tab)), false, key);
    assert.equal(rest.key(press("8", tab)), false, `a digit after ${key}`);
  }
  const { rest, tab, gone } = typed();
  gone();
  rest.pointer(tab);
  assert.equal(rest.key(press("8", tab)), false, "after a click");
});

test("a number finished in its field, or one whose field still stands, leaves the next digit alone", () => {
  for (const last of ["Enter", "Escape", "Tab"]) {
    const { rest, field, tab, gone } = typed();
    rest.key(press(last, field));
    gone();
    assert.equal(rest.key(press("8", tab)), false, last);
  }
  const { rest, tab, gone } = typed();
  assert.equal(rest.key(press("8", tab)), false, "focus went on from the field");
  gone();
  assert.equal(rest.key(press("8", tab)), false, "and the field went later");
});

test("a field that goes before its first digit keeps the number, from the focus it took, and through the hand-over to the tab", () => {
  for (const key of ["1", "Backspace"]) {
    const rest = numberRest();
    const field = { tagName: "INPUT", type: "text", isConnected: true };
    const tab = { tagName: "BUTTON", isConnected: true };
    rest.pointer({ tagName: "BUTTON", isConnected: true });
    rest.focus(field);
    field.isConnected = false;
    rest.focus(tab);
    assert.equal(rest.key(press(key, tab)), true, key);
  }
});

test("a click in the field that has focus already keeps it", () => {
  const { rest, field, tab, gone } = typed();
  rest.pointer(field);
  gone();
  assert.equal(rest.key(press("8", tab)), true);
});

test("the Enter that goes on to the next box starts that box's number", () => {
  const { rest, field, tab } = typed();
  const next = { tagName: "INPUT", type: "text", isConnected: true };
  rest.key(press("Enter", field));
  rest.focus(next);
  field.isConnected = false;
  next.isConnected = false;
  rest.focus(tab);
  assert.equal(rest.key(press("8", tab)), true);
});

test("focus that goes on from a field still on the page ends its number, though the field goes later", () => {
  const { rest, tab, gone } = typed();
  rest.focus(tab);
  gone();
  assert.equal(rest.key(press("8", tab)), false);
});

test("leaving the window ends it, so the next digit after a switch to another program and back is heard", () => {
  const { rest, tab, gone } = typed();
  gone();
  rest.away();
  assert.equal(rest.key(press("8", tab)), false);
});

test("a shortcut with Ctrl or Cmd is no part of a number", () => {
  for (const mod of ["ctrlKey", "metaKey"] as const) {
    const { rest, tab, gone } = typed();
    gone();
    assert.equal(rest.key(press("0", tab, { [mod]: true })), false, mod);
  }
});
