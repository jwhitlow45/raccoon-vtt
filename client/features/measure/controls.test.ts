import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { tokenPattern } from "../../components/testing/tokenPattern.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { MeasuringContext } = await import("../../components/measuring.ts");
const { ChooseOne } = await import("../../components/kinds/index.ts");
const { Swatches } = await import("../../components/Swatches.tsx");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ChoiceRows, ChoiceTiles, hintIn, OptInput, OptionsStrip, StableWords, ValueChip } = await import("./controls.tsx");
const { shortName } = await import("./optionKinds.tsx");
const { Held } = await import("../../components/Held.tsx");
const { theme } = await import("../../lib/theme.ts");

/*
 * The options kit's controls (docs/design/design-v1-tool-options.md 6.2 and 11),
 * drawn to static markup. The strip's fit is pages/optionsLayout.ts's,
 * tested there.
 */

function html(element: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(element);
}

function inRoom(element: ReturnType<typeof createElement>): string {
  return html(createElement(RoomScopeProvider, { scope: new RoomScope(), children: element }));
}

describe("a measuring copy", () => {
  test("draws a choice's options with no radio, so it never joins the real group's name", () => {
    const choices = [
      { value: "a", label: "Remove fog" },
      { value: "b", label: "Add fog" },
    ];
    const real = html(createElement(ChooseOne<string>, { label: "Add or remove fog", value: "a", choices, onChange: () => {} }));
    const copy = html(createElement(MeasuringContext.Provider, { value: true }, createElement(ChooseOne<string>, { label: "Add or remove fog", value: "a", choices, onChange: () => {} })));
    assert.match(real, /type="radio"/);
    assert.doesNotMatch(copy, /<input/);
    assert.match(copy, /Remove fog/);
    const swatches = html(createElement(MeasuringContext.Provider, { value: true }, createElement(Swatches, { label: "Color", value: "#f7df00", options: ["#f7df00", "#30a46c"], onChange: () => {} })));
    assert.doesNotMatch(swatches, /<input/);
  });
});

describe("stable widths (6.2)", () => {
  test("every value stands in one cell, hidden from sight and screen readers, and only the current one shows", () => {
    const markup = html(createElement(StableWords, { current: "Mid", all: ["Thin", "Mid", "Thick"] }));
    assert.equal((markup.match(/aria-hidden="true"/g) ?? []).length, 3);
    assert.equal((markup.match(/visibility:hidden/g) ?? []).length, 3);
    assert.match(markup, /white-space:nowrap">Mid<\/span><\/span>$/, "the shown one last, unhidden");
  });
});

describe("a compact choice's name (FU20B-OP-1)", () => {
  test("holds the short words it shows, before the option's own where they are not part of them", () => {
    assert.equal(shortName({ label: "Straight", short: "Line" }), "Line (Straight)");
    assert.equal(shortName({ label: "Walking", short: "Walk" }), "Walking", "Walk is part of Walking");
    assert.equal(shortName({ label: "Remove fog" }), "Remove fog", "no short words, the option's own");
    assert.equal(shortName({ label: "↑", title: "Up to the north" }), "Up to the north", "an arrow says nothing by itself");
    assert.equal(shortName(undefined), undefined);
  });
});

describe("a tile's name (7.2)", () => {
  test("a tile with spoken words is named by them, or by its title where the title holds them, as a tile's shown words are (review FU33-O4)", () => {
    const markup = html(
      createElement(ChoiceTiles, {
        label: "Mode",
        value: "walls",
        onChange: () => {},
        options: [
          { value: "walls", label: "Walls/doors", spoken: "Walls and doors" },
          { value: "heights", label: "Heights/stairs", spoken: "Heights and stairs", title: "Heights and stairs (H)" },
          { value: "ground", label: "Difficult", spoken: "Difficult ground", title: "Slows anyone crossing it" },
          { value: "brush", label: "Brush", title: "Brush (B)" },
        ],
      }),
    );
    const names = [...markup.matchAll(/<input [^>]*>/g)].map(([input]) => [/value="([^"]*)"/.exec(input)?.[1], /aria-label="([^"]*)"/.exec(input)?.[1]]);
    assert.deepEqual(names, [
      ["walls", "Walls and doors"],
      ["heights", "Heights and stairs (H)"],
      ["ground", "Difficult ground"],
      ["brush", "Brush (B)"],
    ]);
  });
});

describe("a value chip (11)", () => {
  test("is named for what it sets and its value, and says it opens a dialog", () => {
    const markup = inRoom(
      createElement(
        ValueChip,
        {
          label: "Drawing tool",
          kind: "choice",
          value: "free",
          options: [
            { key: "free", words: "Pen" },
            { key: "line", words: "Line" },
          ],
          children: "tiles",
        },
      ),
    );
    assert.match(markup, /aria-label="Drawing tool: Pen"/);
    assert.match(markup, /aria-haspopup="dialog"/);
    assert.match(markup, /aria-expanded="false"/);
    assert.doesNotMatch(markup, /tiles/, "its popover's content draws only while it is open");
  });

  test("a chip with no value is named by its visible words", () => {
    const markup = inRoom(createElement(ValueChip, { label: "Nudge", kind: "setting", plain: true, value: "nudge", options: [{ key: "nudge", words: "Nudge" }], title: "Move or size the box a pixel at a time", children: "arrows" }));
    assert.doesNotMatch(markup, /aria-label=/);
    assert.match(markup, /title="Move or size the box a pixel at a time"/);
  });
});

/*
 * The line keeps a 14 px reading's height, so the map's reserve never
 * changes as a hint turns into a reading. A 13 px hint laid at the top of
 * that height stood above its middle, 2 px at 130%. The line is a column
 * that centers its words in its height (docs/design/design-v1-polish.md R8).
 */
describe("a text field's hint (6.1)", () => {
  const hint = { whole: "Text on the map", short: "Text" };

  test("shows whole or in its short form, never cut", () => {
    const measure = (words: string, px: number) => (words.length * px) / 2;
    const sides = 2 * (theme.space(3) + theme.line.border);
    for (const scale of [1, 1.3]) {
      assert.equal(hintIn(15 * 8 + sides, hint, scale, measure), "Text on the map");
      assert.equal(hintIn(15 * 8 + sides - 1, hint, scale, measure), "Text");
    }
    // At 80% its words are 20 px of the field's own.
    assert.equal(hintIn(15 * 10 + sides, hint, 0.8, measure), "Text on the map");
    assert.equal(hintIn(15 * 10 + sides - 1, hint, 0.8, measure), "Text");
  });

  test("leaves the field its whole name at every width", () => {
    for (const [width, shown] of [[400, hint.whole], [theme.layout.options.field, hint.short]] as const) {
      const html = inRoom(createElement(OptInput, { label: hint.whole, placeholder: hint.whole, short: hint.short, value: "", width, onChange: () => {} }));
      assert.match(html, new RegExp(`placeholder="${shown}"`));
      assert.match(html, /aria-label="Text on the map"/);
    }
  });
});

describe("the options line (8)", () => {
  const line = (tone: "hint" | "reading" | "warning" | "status", content: string) => {
    const markup = inRoom(createElement(OptionsStrip, { tool: "Ruler", line: { tone, content }, slots: [] }));
    return /<div[^>]*data-options-line="shown"[^>]*style="([^"]*)"/.exec(markup)?.[1] ?? "";
  };

  test("centers a hint's words in a reading's height", () => {
    const hint = line("hint", "Drag to measure.");
    assert.match(hint, /display:flex/);
    assert.match(hint, /flex-direction:column/);
    assert.match(hint, /justify-content:center/);
    assert.match(hint, new RegExp(`font-size:${theme.font.small}px`));
    // Its least height is a reading's line, its padding and its border, as a reading's is.
    const least = /min-height:([\d.]+)px/.exec(hint)?.[1];
    assert.equal(Number(least), theme.font.body14 * theme.leading.body + 2 * theme.space(1.5) + 2 * theme.line.border);
    assert.equal(/min-height:([\d.]+)px/.exec(line("reading", "30 ft"))?.[1], least, "a hint and a reading stand at different heights");
  });

  test("wraps a hint, a warning and a status whole, and keeps a drag's reading on one line", () => {
    const words = (tone: "hint" | "reading" | "warning" | "status") => {
      const markup = inRoom(createElement(OptionsStrip, { tool: "Fog", line: { tone, content: "Fog is off for this scene, so players see all of it." }, slots: [] }));
      return /data-options-words=""[^>]*style="([^"]*)"/.exec(markup)?.[1] ?? "";
    };
    for (const tone of ["hint", "warning", "status"] as const) assert.doesNotMatch(words(tone), /nowrap/, tone);
    assert.match(words("reading"), /white-space:nowrap/);
  });
});

/*
 * LOCKED-LOOK: the options kit's hand-rolled choices read a held group, as
 * the shared controls do. A tile, a row and a chip each go natively off and
 * draw textDisabled, never a fade.
 */
describe("a held group stops the options kit's choices (LOCKED-LOOK)", () => {
  const options = [
    { value: "a", label: "Wall", detail: "Blocks" },
    { value: "b", label: "Door" },
  ];
  const kit = {
    ChoiceTiles: () => createElement(ChoiceTiles, { label: "Mode", value: "a", options, onChange: () => {} }),
    ChoiceRows: () => createElement(ChoiceRows, { label: "Edge", value: "a", options, onChange: () => {} }),
    ValueChip: () => createElement(ValueChip, { label: "Drawing tool", kind: "choice", value: "free", options: [{ key: "free", words: "Pen" }], children: "tiles" }),
    "a measuring copy of ValueChip": () => createElement(MeasuringContext.Provider, { value: true }, createElement(ValueChip, { label: "Drawing tool", kind: "choice", value: "free", options: [{ key: "free", words: "Pen" }], children: "tiles" })),
  };
  const dim = new RegExp(`color:${tokenPattern(theme.color.textDisabled)}`, "i");
  for (const [name, draw] of Object.entries(kit)) {
    test(name, () => {
      const free = inRoom(draw());
      const held = inRoom(createElement(Held, { held: true, children: draw() }));
      assert.doesNotMatch(free, dim, "free, it never draws dim");
      assert.match(held, dim, "held, it draws textDisabled");
      assert.doesNotMatch(held, /opacity:0\.\d/, "never a fade");
      if (!name.startsWith("a measuring")) assert.match(held.replace(/^<fieldset[^>]*>/, ""), /\sdisabled=""/, "natively off");
    });
  }

  test("a row's detail takes the dim color too", () => {
    const held = inRoom(createElement(Held, { held: true, children: kit.ChoiceRows() }));
    assert.match(held, new RegExp(`color:${tokenPattern(theme.color.textDisabled)}"> Blocks`, "i"));
    assert.doesNotMatch(held, new RegExp(`color:${tokenPattern(theme.color.textMuted)}`, "i"));
  });

  test("the chosen row and tile keep a dim outline, not the accent tint", () => {
    for (const name of ["ChoiceTiles", "ChoiceRows"] as const) {
      const held = inRoom(createElement(Held, { held: true, children: kit[name]() }));
      assert.doesNotMatch(held, /accent/i, name);
    }
  });
});
