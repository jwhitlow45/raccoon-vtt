import "./testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { theme } from "../lib/theme.ts";
import { ACCENT_EDGE, ACCENT_FILL, buttonLook, choiceLook, EDGE_SHADOW, FOCUS_ON_ACCENT, PRESSED } from "./looks.ts";

/*
 * The focus ring of a control with an accent fill or an accent edge is the
 * text color, and a chosen option's edge is 2 px (a 1 px border and a 1 px
 * inset line). Every control that takes its look from looks.ts gets both.
 */

const ring = (look: object) => (look as Record<string, unknown>)["--rvtt-focus"];
const edge = (look: object) => (look as Record<string, unknown>)["--rvtt-edge"];

describe("the ring on an accent fill or edge", () => {
  test("is the text color unless a container picks its own", () => {
    assert.equal(FOCUS_ON_ACCENT, `var(--rvtt-focus-edge, ${theme.color.text})`);
    assert.equal(ring(ACCENT_FILL), FOCUS_ON_ACCENT);
    assert.equal(ring(ACCENT_EDGE), FOCUS_ON_ACCENT);
  });

  test("a primary button, whose fill is the accent, takes it", () => {
    assert.equal(ring(buttonLook("primary")), FOCUS_ON_ACCENT);
    assert.equal(edge(buttonLook("primary")), undefined, "its fill hides an edge, and its border is the fill's own");
  });

  test("every chosen look takes it, with the second pixel of edge", () => {
    for (const look of [PRESSED, choiceLook(true), buttonLook("secondary", { pressed: true }), buttonLook("quiet", { pressed: true })]) {
      assert.equal(ring(look), FOCUS_ON_ACCENT);
      assert.equal(edge(look), theme.color.accent);
      assert.equal(look.boxShadow, EDGE_SHADOW);
      assert.equal(look.border, `${theme.line.border}px solid ${theme.color.accent}`, "the border is 1 px, so the line is 2 px with the shadow");
    }
  });

  test("an unchosen, disabled or danger control keeps the accent ring", () => {
    for (const look of [
      buttonLook("secondary"),
      buttonLook("quiet"),
      buttonLook("danger"),
      buttonLook("danger", { armed: true }),
      buttonLook("primary", { disabled: true }),
      buttonLook("secondary", { disabled: true, pressed: true }),
      choiceLook(false),
      choiceLook(true, true),
    ]) {
      assert.equal(ring(look), undefined);
      assert.equal(edge(look), undefined);
      assert.equal(look.boxShadow, undefined);
    }
  });
});

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Notice } = await import("./Notice.tsx");
const { RadioCards } = await import("./RadioCards.tsx");
const { Row } = await import("./Row.tsx");
const { Switch } = await import("./Switch.tsx");
const { Checkbox } = await import("./Checkbox.tsx");
const { tileStyle } = await import("../features/device/DiceSetPicker.tsx");

const RING = `--rvtt-focus:${FOCUS_ON_ACCENT}`;

describe("controls that draw their own accent look", () => {
  test("a chosen radio card has the 2 px edge and the text ring, an unchosen one neither", () => {
    const markup = renderToStaticMarkup(createElement(RadioCards, { legend: "Theme", value: "a", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }], onChange() {} }));
    const cards = markup.split("<label").slice(1);
    assert.equal(cards.length, 2);
    assert.ok(cards[0]!.includes(RING) && cards[0]!.includes("--rvtt-edge:") && cards[0]!.includes(EDGE_SHADOW), "chosen");
    assert.ok(!cards[1]!.includes("--rvtt-focus") && !cards[1]!.includes("--rvtt-edge"), "not chosen");
    const off = renderToStaticMarkup(createElement(RadioCards, { legend: "Theme", value: "a", disabled: true, options: [{ value: "a", label: "A" }], onChange() {} }));
    assert.ok(!off.includes("--rvtt-focus"), "a disabled group wears no accent");
  });

  test("a chosen or pressed row has them, a plain row does not", () => {
    for (const props of [{ chosen: true }, { pressed: true }]) assert.ok(renderToStaticMarkup(createElement(Row, { title: "Cave", onClick() {}, ...props })).includes(RING), JSON.stringify(props));
    assert.ok(!renderToStaticMarkup(createElement(Row, { title: "Cave", onClick() {} })).includes("--rvtt-focus"));
  });

  test("a switch that is on rings in the text color, an off or disabled one keeps the accent ring", () => {
    const sw = (checked: boolean, extra: object = {}) => renderToStaticMarkup(createElement(Switch, { label: "Fog", checked, onChange() {}, ...extra }));
    assert.ok(sw(true).includes(RING));
    assert.ok(!sw(false).includes("--rvtt-focus"));
    assert.ok(!sw(true, { disabled: true }).includes("--rvtt-focus"));
    assert.ok(!sw(true, { ariaDisabled: true }).includes("--rvtt-focus"));
  });

  test("a picked dice tile keeps its 2 px edge and takes the ring", () => {
    assert.equal((tileStyle(true) as Record<string, unknown>)["--rvtt-focus"], FOCUS_ON_ACCENT);
    assert.equal((tileStyle(false) as Record<string, unknown>)["--rvtt-focus"], undefined);
  });

  test("the highlight notice picks ink for both rings, so a primary button inside it rings in ink", () => {
    const markup = renderToStaticMarkup(createElement(Notice, { tone: "highlight", children: "Viewing as Pat" }));
    assert.ok(markup.includes(`--rvtt-focus:${theme.color.ink}`) && markup.includes(`--rvtt-focus-edge:${theme.color.ink}`));
    assert.ok(!renderToStaticMarkup(createElement(Notice, { tone: "info", children: "Hi" })).includes("--rvtt-focus-edge"));
  });
});

describe("tiles that cannot be rendered under node", () => {
  // Both draw their own 2 px accent border, so the ring is the only part of looks.ts they need. Their wiring is read from the source.
  test("the icon picker's chosen tile and the action bar's status chips ring in the text color", () => {
    const icons = readFileSync(new URL("../features/images/IconsTab.tsx", import.meta.url), "utf8");
    assert.match(icons, /\.\.\.\(props\.selected && !disabled \? ACCENT_FILL : null\),/);
    const bar = readFileSync(new URL("../canvas/TokenActionBar.tsx", import.meta.url), "utf8");
    assert.match(bar, /\.\.\.\(active \|\| some \? ACCENT_FILL : null\),/);
    assert.match(bar, /border: `\$\{theme\.line\.border\}px dashed \$\{theme\.color\.accent\}`, color: theme\.color\.text, \.\.\.ACCENT_FILL/, "the half-chosen button's dashed edge too");
  });
});

describe("other controls with an accent fill or edge", () => {
  test("a ticked or mixed checkbox rings in the text color, an empty or disabled one keeps the accent ring", () => {
    const box = (checked: boolean, extra: object = {}) => renderToStaticMarkup(createElement(Checkbox, { label: "Fog", checked, onChange() {}, ...extra }));
    assert.ok(box(true).includes(RING));
    assert.ok(box(false, { indeterminate: true }).includes(RING));
    assert.ok(!box(false).includes("--rvtt-focus"));
    assert.ok(!box(true, { disabled: true }).includes("--rvtt-focus"));
    assert.ok(!box(true, { "aria-disabled": true }).includes("--rvtt-focus"));
  });

  test("the shape radios, the panel edge's grip under keys and the pressed Edit rooms button on the board", () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(read("../features/pcstats/ShapePicker.tsx"), /\.\.\.\(props\.value === o\.value \? ACCENT_FILL : null\)/);
    assert.match(read("../pages/PanelEdge.tsx"), /borderColor: theme\.color\.accent, \.\.\.ACCENT_FILL \}/);
    const generate = read("../features/dungeon/GenerateDialog.tsx");
    assert.match(generate, /const editOnBoard = picked !== null && !locked && facts\.length > 0 \? \{ \.\.\.ON_BOARD_STYLE, \.\.\.ACCENT_EDGE_STYLE \} : ON_BOARD_STYLE;/);
    assert.match(generate, /style=\{onBoard \? editOnBoard : undefined\}/);
  });
});

