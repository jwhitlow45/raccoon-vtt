import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Field, fieldRoom, FieldRow, Input, Page, RowHintScope } = await import("./Field.tsx");
const { setUiScale } = await import("../features/device/settings.ts");
const { Step } = await import("./kinds/index.ts");
const { NumberField, TextField } = await import("../features/tokens/ui.tsx");

const html = renderToStaticMarkup;

/** Each `<input>` in some markup, with its attributes. */
function inputs(markup: string): string[] {
  return [...markup.matchAll(/<input[^>]*>/g)].map((m) => m[0]);
}

function describedBy(tag: string | undefined): string | undefined {
  return tag ? /aria-describedby="([^"]+)"/.exec(tag)?.[1] : undefined;
}

/** An id from useId, safe inside a RegExp. */
function re(id: string | undefined): string {
  return (id ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

describe("FieldRow", () => {
  test("the hint runs under the row, outside the label, and describes a control that names itself", () => {
    const markup = html(createElement(FieldRow, { label: "Level", hint: "Sets the Proficiency Bonus too.", children: createElement(Input, { "aria-label": "Character level" }) }));
    assert.match(markup, /<label[^>]*>Level<\/label>/, "the label holds its name alone");
    const ids = describedBy(inputs(markup)[0]);
    assert.ok(ids, "the control has no description");
    assert.match(markup, new RegExp(`<div id="${re(ids)}"[^>]*flex-basis:100%[^>]*>Sets the Proficiency Bonus too\\.</div>`));
  });

  test("a row named through htmlFor keeps the label as the name and the hint as the description", () => {
    const markup = html(createElement(FieldRow, { label: "Name on the map", htmlFor: "kit-label", hint: "Up to 40 letters.", children: createElement(Input, { id: "kit-label" }) }));
    assert.match(markup, /<label for="kit-label"[^>]*>Name on the map<\/label>/);
    const ids = describedBy(inputs(markup)[0]);
    assert.match(markup, new RegExp(`id="${re(ids)}"[^>]*>Up to 40 letters\\.<`));
  });

  test("a control's own description comes first, then the row's hint", () => {
    const markup = html(createElement(FieldRow, { label: "AC", hint: "Optional", children: createElement(Input, { "aria-label": "AC", "aria-describedby": "why-off" }) }));
    const ids = describedBy(inputs(markup)[0])?.split(" ");
    assert.equal(ids?.length, 2);
    assert.equal(ids?.[0], "why-off");
  });

  test("a row with no hint describes nothing", () => {
    const markup = html(createElement(FieldRow, { label: "HP", children: createElement(Input, { "aria-label": "HP" }) }));
    assert.equal(describedBy(inputs(markup)[0]), undefined);
    assert.doesNotMatch(markup, /flex-basis/);
  });

  test("the token panel's text and number fields and a Step's read the hint, and a Step's buttons do not", () => {
    const controls = [
      ["TextField", createElement(TextField, { label: "Name players see", value: "", onCommit() {} })],
      ["NumberField", createElement(NumberField, { label: "Height", value: undefined, min: 0, max: 100, onCommit() {} })],
      ["Step", createElement(Step, { label: "Elevation", value: 0, by: 5, min: -100, max: 100, onChange() {} })],
    ] as const;
    for (const [name, control] of controls) {
      const markup = html(createElement(FieldRow, { label: "Some row", hint: "A hint.", children: control }));
      const ids = describedBy(inputs(markup)[0]);
      assert.ok(ids, `${name} has no description`);
      assert.match(markup, new RegExp(`id="${re(ids)}"[^>]*>A hint\\.<`));
      assert.doesNotMatch(markup, /<button[^>]*aria-describedby/, `${name}'s buttons are described`);
    }
  });

  /*
   * A row wraps only where its label and its controls do not fit
   * (docs/design/design-v1-polish.md R2): the controls ask for their own width up
   * to 160 px, and the label for 110 px or 40% of the row, so "DC" and a
   * 96 px field share a line too narrow for 110 and 160. The caps keep what
   * a text field and its label ask where it was, and the inner box's least
   * width of the whole cell lets a stretching field fill it as it did.
   */
  test("the controls take their own width up to 160 px as their basis, the label 110 px or 40%, and the controls fill their cell", () => {
    const markup = html(createElement(FieldRow, { label: "DC", children: createElement(Input, { "aria-label": "Save DC", type: "number" }) }));
    assert.match(markup, /<label[^>]*flex:1 1 min\(110px, 40%\)/);
    const cell = /<\/label><div style="([^"]*)"><div style="([^"]*)"><input/.exec(markup);
    assert.ok(cell, "the controls are not a cell holding one inner box");
    assert.match(cell[1]!, /(^|;)flex:1 1 auto(;|$)/);
    assert.match(cell[1]!, /min-width:0/);
    assert.match(cell[2]!, /min-width:100%/);
    assert.match(cell[2]!, /max-width:160px/);
    assert.match(cell[2]!, /justify-content:flex-end/);
  });

  /*
   * A control that stretches asks for its own width too, which is its widest
   * option or its default size, so a Size select over a Name field started
   * 15 px further right. With `fill` its cell asks for 160 px whatever it
   * holds, so stretching controls share one left edge.
   */
  test("a fill row's cell asks for 160 px whatever it holds, and its controls still fill it", () => {
    const markup = html(createElement(FieldRow, { label: "Size", fill: true, children: createElement(Input, { "aria-label": "Size", style: { flex: 1 } }) }));
    const cell = /<\/label><div style="([^"]*)"><div style="([^"]*)"><input/.exec(markup);
    assert.ok(cell, "the controls are not a cell holding one inner box");
    assert.match(cell[1]!, /(^|;)flex:1 1 160px(;|$)/);
    assert.match(cell[2]!, /min-width:100%/);
    assert.match(markup, /<label[^>]*flex:1 1 min\(110px, 40%\)/, "the label's basis is the same with fill");
  });

  /*
   * A Step is wider than the 160 px cap, and "Elevation" narrower than
   * the label's 110 px or 40%, so both bases wrapped Position's rows at
   * 390 x 844 at 130% where the words and the stepper fit (S2-POS-1).
   */
  test("a fixed row's label asks for no more than its words, and its cell for the whole control, kept at the row's end", () => {
    const markup = html(createElement(FieldRow, { label: "Elevation", fixed: true, children: createElement(Input, { "aria-label": "Elevation", style: { width: 172 } }) }));
    assert.match(markup, /<label[^>]*flex:1 1 min\(110px, 40%\);max-width:max-content/);
    const cell = /<\/label><div style="([^"]*)"><div style="([^"]*)"><input/.exec(markup);
    assert.ok(cell, "the controls are not a cell holding one inner box");
    assert.match(cell[1]!, /(^|;)flex:none(;|$)/);
    assert.match(cell[1]!, /margin-inline-start:auto/);
    assert.doesNotMatch(cell[2]!, /max-width/, "the cap still holds the control's basis");
    assert.doesNotMatch(cell[2]!, /min-width/);
  });

  test("a row that is not fixed keeps its label's basis free of its words", () => {
    for (const fill of [false, true]) {
      const markup = html(createElement(FieldRow, { label: "DC", fill, children: createElement(Input, { "aria-label": "Save DC", type: "number" }) }));
      assert.doesNotMatch(/<label[^>]*>/.exec(markup)![0], /max-width/, `fill ${fill}`);
    }
  });

  test("a dialog's scope ends the hint, so a picker a row opens is not described by it", () => {
    const markup = html(createElement(FieldRow, { label: "Image", hint: "They differ.", children: createElement(RowHintScope, { children: createElement(Input, { "aria-label": "Image address" }) }) }));
    assert.equal(describedBy(inputs(markup)[0]), undefined);
  });
});

describe("Page", () => {
  /** The page's outer box and its column. */
  function boxes(markup: string): { main: string; column: string } {
    const found = /^<main style="([^"]*)"><div([^>]*)>/.exec(markup);
    assert.ok(found, markup.slice(0, 200));
    return { main: found[1]!, column: found[2]! };
  }

  test("its column draws at the interface size the device shows, and the padding around it stays", () => {
    try {
      setUiScale(1);
      const plain = boxes(html(createElement(Page, { children: "Words" })));
      assert.doesNotMatch(plain.column, /zoom|rvtt/, "at 100% the page is exactly as it was");
      setUiScale(1.5);
      const large = boxes(html(createElement(Page, { children: "Words" })));
      assert.match(large.column, /zoom:1\.5;--rvtt-ui:1\.5/);
      assert.match(large.column, /max-width:480px/, "480 of its own px, so 960 px drawn at 200%");
      assert.equal(large.main, plain.main);
      setUiScale(0.85);
      assert.match(boxes(html(createElement(Page, { children: "Words" }))).column, /data-rvtt-small-ui/, "fields keep 16 px as drawn, or iOS zooms into them");
    } finally {
      setUiScale(1);
    }
  });

  test("a table display's page keeps 100% whatever the device's size", () => {
    try {
      setUiScale(2);
      assert.doesNotMatch(html(createElement(Page, { zoom: false, children: "Words" })), /zoom|--rvtt-ui/);
    } finally {
      setUiScale(1);
    }
  });
});

describe("Field", () => {
  const trailing = createElement("button", { type: "button" }, "New");

  test("wrapTrailing lets the button go under a field that would be narrower than 12em, and other fields keep it beside them", () => {
    const wraps = html(createElement(Field, { label: "Player password", wrapTrailing: true, trailing }));
    assert.match(wraps, /flex-wrap:wrap"><input[^>]*style="flex:1 1 12em;/);
    assert.doesNotMatch(wraps, /wrapTrailing/i, "the setting does not reach the input");
    const beside = html(createElement(Field, { label: "Player password", trailing }));
    assert.doesNotMatch(beside, /flex-wrap/);
    assert.match(beside, /<input[^>]*style="flex:1;/);
  });
});

test("a field's room is the same whether the browser has the padding in its clientWidth or not", () => {
  const before = globalThis.getComputedStyle;
  Object.assign(globalThis, { getComputedStyle: () => ({ paddingLeft: "12px", paddingRight: "12px", borderLeftWidth: "1px", borderRightWidth: "1px" }) });
  try {
    for (const clientWidth of [174, 198]) assert.equal(fieldRoom({ offsetWidth: 200, clientWidth } as HTMLInputElement), 174);
  } finally {
    Object.assign(globalThis, { getComputedStyle: before });
  }
});
