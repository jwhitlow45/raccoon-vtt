import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Icon } = await import("./Icon.tsx");
const { InGroup, Section, SectionLabel } = await import("./Panel.tsx");
const { Part } = await import("./kinds/index.ts");
const { SettingRow } = await import("./SettingRow.tsx");
const { Tag } = await import("./Tag.tsx");

describe("a section's title", () => {
  test("has one look, on a section, on one that folds and on a Part of the kinds", () => {
    const type = (markup: string, tag: string) => {
      const style = new RegExp(`<${tag}[^>]* style="([^"]*)"`).exec(markup)?.[1] ?? "";
      return style.split(";").filter((rule) => /^(font-size|font-weight|line-height|letter-spacing|text-transform):/.test(rule)).sort();
    };
    const part = type(renderToStaticMarkup(createElement(Part, { title: "Basics", children: "inside" })), "h3");
    assert.equal(part.length, 3, "a size, a weight and a line height, and no capitals");
    assert.deepEqual(type(renderToStaticMarkup(createElement(SectionLabel, { children: "All scenes" })), "h3"), part);
    assert.deepEqual(type(renderToStaticMarkup(createElement(Section, { label: "Export", fold: { open: false, onToggle: () => {} }, children: "inside" })), "button"), part);
  });
});

describe("a section", () => {
  test("inside a fold parts by the fold's space alone, with no line and no padding of its own, and its label is a level under the fold's (h4)", () => {
    const markup = renderToStaticMarkup(createElement(InGroup.Provider, { value: true }, createElement(Section, { label: "Hit points", children: "hp" })));
    assert.match(markup, /<h4[^>]*>Hit points<\/h4>/);
    assert.match(markup, /<section style="[^"]*padding-bottom:0/);
    assert.doesNotMatch(markup, /border-top/);
  });

  test("outside any fold keeps its h3, line and padding", () => {
    const alone = renderToStaticMarkup(createElement(Section, { label: "Sight", children: "sight" }));
    assert.match(alone, /<h3[^>]*>Sight<\/h3>/);
    assert.match(alone, /padding-bottom:16px/);
    assert.match(alone, /border-top/);
  });

  test("that folds points its arrow down while it is shut and up while it is open", () => {
    const arrow = (open: boolean) => /<svg.*?<\/svg>/.exec(renderToStaticMarkup(createElement(Section, { label: "Export", fold: { open, onToggle() {} }, children: "inside" })))![0];
    const path = (svg: string) => / d="([^"]*)"/.exec(svg)![1];
    const drawn = (name: "chevronDown" | "chevronUp") => path(renderToStaticMarkup(createElement(Icon, { name })));
    assert.equal(path(arrow(false)), drawn("chevronDown"));
    assert.equal(path(arrow(true)), drawn("chevronUp"));
  });
});

describe("SettingRow", () => {
  test("the words and the control stand in their own boxes, and the row is no button of its own", () => {
    const markup = renderToStaticMarkup(createElement(SettingRow, { name: "Light", help: "Bright", children: "control" }));
    assert.match(markup, /^<div data-setting-row="" style="display:flex;flex-wrap:nowrap;align-items:center;gap:8px 12px;min-height:44px;padding:8px 0"><div style="flex:1 1 auto;min-width:0;display:grid;gap:2px"><span id="[^"]+" style="[^"]*">Light<\/span><span id="[^"]+" style="[^"]*">Bright<\/span><\/div><div style="flex:none;min-width:0;display:flex;justify-content:flex-end">control<\/div><\/div>$/);
    assert.doesNotMatch(markup, /<button/);
  });

  test("a row with no control is a type error", () => {
    // @ts-expect-error: it has nothing to show where its control would sit.
    void createElement(SettingRow, { name: "Nothing" });
    assert.ok(true);
  });
});

describe("Tag", () => {
  test("scenes-reorg 13 (SCN-O-14): an id lands on the tag, so a fold's description resolves to its words, and without one the tag draws as before", () => {
    assert.match(renderToStaticMarkup(createElement(Tag, { id: "no-walls", tone: "warning", children: "No walls" })), /^<span id="no-walls" style="[^"]*">No walls<\/span>$/);
    assert.match(renderToStaticMarkup(createElement(Tag, { tone: "warning", children: "No walls" })), /^<span style="[^"]*">No walls<\/span>$/);
  });
});
