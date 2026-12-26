import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Section } = await import("./Panel.tsx");
const { Act, ChooseOne, Fold, TurnOn } = await import("./kinds/index.ts");
const { Checkbox } = await import("./Checkbox.tsx");
const { RadioCards } = await import("./RadioCards.tsx");
const { Field, FieldRow, Input, Select, TextArea } = await import("./Field.tsx");
const ui = await import("../features/tokens/ui.tsx");
const { ConfirmAction } = await import("../features/dm/controls.tsx");

/*
 * The room search's anchors (docs/design/design-v1-qol.md 5, What keeps it
 * current): each control of the kit takes an optional `search` id and draws
 * it as `data-search` on the element the route lands on
 * (features/search/route.ts landOn), never as an attribute of its own, and
 * draws none without it.
 */

const ID = "menu.test.control";

/** The opening tag that carries the anchor, which must be the only one. */
function anchored(markup: string): string {
  const tags = [...markup.matchAll(/<[a-z0-9]+\b[^>]*\bdata-search="([^"]*)"[^>]*>/g)];
  assert.equal(tags.length, 1, markup);
  assert.equal(tags[0]![1], ID);
  assert.doesNotMatch(markup, /\ssearch="/, "the prop never reaches the page as an attribute of its own");
  return tags[0]![0];
}

const draw = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const noop = () => {};

describe("the kit's anchors for the room search", () => {
  test("a fold: on its line's heading, which holds the button, and takes no focus of its own", () => {
    const markup = draw(createElement(Fold, { title: "Sounds", open: false, onToggle: noop, search: ID, children: "inside" }));
    const tag = anchored(markup);
    assert.match(tag, /^<h3/);
    assert.doesNotMatch(tag, /tabindex/);
    assert.match(markup, /data-search="[^"]*"[^>]*><button[^>]*aria-expanded="false"/, "the fold is the heading's control, which the search focuses");
  });

  test("a section: on its label's heading, its fold's or one that takes focus from script", () => {
    const folded = draw(createElement(Section, { label: "Up next", fold: { open: false, onToggle: noop }, search: ID, children: "inside" }));
    assert.match(anchored(folded), /^<h3/);
    assert.match(folded, /data-search="[^"]*"[^>]*><button[^>]*aria-expanded/);
    const plain = anchored(draw(createElement(Section, { label: "Combat", search: ID, children: "inside" })));
    assert.match(plain, /^<h3[^>]*tabindex="-1"/);
    const withAction = anchored(draw(createElement(Section, { label: "Combat", action: createElement("span", null, "act"), search: ID, children: "inside" })));
    assert.match(withAction, /^<h3[^>]*tabindex="-1"/);
  });

  test("a switch: on its own button", () => {
    assert.match(anchored(draw(createElement(TurnOn, { on: false, onChange: noop, search: ID, children: "Turn sound" }))), /^<button[^>]*role="switch"/);
  });

  test("a checkbox: on its whole row, which holds the box", () => {
    const markup = draw(createElement(Checkbox, { label: "Include sounds", checked: true, onChange: noop, search: ID }));
    assert.match(anchored(markup), /^<label/);
    assert.match(markup, /data-search="[^"]*"[^>]*>(?:(?!<\/label>).)*<input[^>]*type="checkbox"/);
  });

  test("a choice: on its radio group", () => {
    const choices = [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ];
    assert.match(anchored(draw(createElement(ChooseOne<string>, { label: "Theme", value: "a", choices, onChange: noop, search: ID }))), /^<div[^>]*role="radiogroup"/);
  });

  test("cards: on their fieldset, or their radio group", () => {
    const options = [
      { value: "a", label: "A", help: "first" },
      { value: "b", label: "B" },
    ];
    assert.match(anchored(draw(createElement(RadioCards, { legend: "Map images", value: "a", options, onChange: noop, search: ID }))), /^<fieldset/);
    assert.match(anchored(draw(createElement(RadioCards, { legend: "Show to", value: "a", options, radiogroup: true, onChange: noop, search: ID }))), /^<div[^>]*role="radiogroup"/);
  });

  test("a button: on the button, an icon alone included", () => {
    assert.match(anchored(draw(createElement(Act, { search: ID, children: "Add a TV" }))), /^<button/);
    assert.match(anchored(draw(createElement(Act, { search: ID, alone: "bare", icon: "retry", children: "Load again" }))), /^<button/);
  });

  test("fields: on the control, or a labeled field's and a row's whole box", () => {
    assert.match(anchored(draw(createElement(Input, { search: ID, "aria-label": "Room name" }))), /^<input/);
    assert.match(anchored(draw(createElement(Select, { search: ID, "aria-label": "Handle" }, createElement("option", { value: "a" }, "A")))), /^<select/);
    assert.match(anchored(draw(createElement(TextArea, { search: ID, "aria-label": "Notes" }))), /^<textarea/);
    const field = draw(createElement(Field, { label: "New player password", search: ID }));
    assert.match(anchored(field), /^<div/);
    assert.match(field, /data-search="[^"]*"[^>]*><label[^>]*>New player password<\/label><div[^>]*><input/);
    assert.match(anchored(draw(createElement(FieldRow, { label: "Speed", search: ID, children: createElement("input") }))), /^<div/);
  });

  test("the token panel's fields: on the input or the select", () => {
    assert.match(anchored(draw(createElement(ui.TextField, { label: "Name", value: "", onCommit: noop, search: ID }))), /^<input/);
    assert.match(anchored(draw(createElement(ui.NumberField, { label: "AC", value: 15, min: 0, max: 99, onCommit: noop, search: ID }))), /^<input/);
    assert.match(anchored(draw(createElement(ui.Select, { label: "Size", value: "m", options: [{ value: "m", label: "Medium" }], onChange: noop, search: ID }))), /^<select/);
  });

  test("an action that waits for a confirm: on its first button, with the field that turns it on named while it is off (route.ts landOn)", () => {
    const action = (searchOff?: string) => draw(createElement(ConfirmAction, { about: "password", label: "Change the password", warning: "Sure?", disabled: true, search: ID, ...(searchOff ? { searchOff } : null), onConfirm: noop }));
    const tag = anchored(action("menu.test.field"));
    assert.match(tag, /^<button/);
    assert.match(tag, /\sdata-search-off="menu\.test\.field"/);
    assert.match(tag, /\sdisabled=""/);
    assert.doesNotMatch(action(), /data-search-off/);
  });

  test("without an id, none of them draws an anchor", () => {
    const markup = [
      draw(createElement(Fold, { title: "Sounds", open: true, onToggle: noop, children: "inside" })),
      draw(createElement(Section, { label: "Combat", children: "inside" })),
      draw(createElement(TurnOn, { on: false, onChange: noop, children: "Turn sound" })),
      draw(createElement(Checkbox, { label: "Include sounds", checked: true, onChange: noop })),
      draw(createElement(Act, { children: "Add a TV" })),
      draw(createElement(Field, { label: "Password" })),
      draw(createElement(ui.NumberField, { label: "AC", value: 15, min: 0, max: 99, onCommit: noop })),
    ].join("");
    assert.doesNotMatch(markup, /search=/);
    assert.doesNotMatch(markup, /<h3[^>]*tabindex/, "a heading takes focus from script only as an anchor");
  });
});
