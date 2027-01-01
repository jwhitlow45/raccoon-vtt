import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { accentFor, contrast, mix } from "../lib/accent.ts";
import { MEMBER_COLORS, PALETTES, SCHEMES, theme } from "../lib/theme.ts";
import { NOTICE_TONES, TAG_TONES, type TagTone } from "./tones.ts";
import { tokenPattern, tokenValue } from "./testing/tokenPattern.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Swatches } = await import("./Swatches.tsx");
const { Checkbox } = await import("./Checkbox.tsx");
const { ChooseOne, Pill, TurnOn } = await import("./kinds/index.ts");
const { Field, Input, Select } = await import("./Field.tsx");
const { Row } = await import("./Row.tsx");
const { SettingRow } = await import("./SettingRow.tsx");
const { Tag } = await import("./Tag.tsx");
const { INK_UNDER_MORE } = await import("./Notice.tsx");
const { RadioCards } = await import("./RadioCards.tsx");
const { PlayersSeeChoice } = await import("../features/vision/PlayersSee.tsx");

const html = renderToStaticMarkup;

/** The radio inputs in some markup, with their attributes. */
function radios(markup: string): string[] {
  return [...markup.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0]);
}

/** A tint, "rgba(247, 223, 0, 0.14)", as it draws over a ground. */
function tinted(ground: string, tint: string): string {
  const [r, g, b, a] = tint.match(/[\d.]+/g)!.map(Number);
  return mix(ground, `#${[r!, g!, b!].map((v) => v.toString(16).padStart(2, "0")).join("")}`, a!);
}

/** A seeded generator, as accent.test.ts uses, so a failing case comes back the same every run. */
function mulberry32(seed: number): () => number {
  let t = seed;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

describe("choices are native radios", () => {
  test("ChooseOne: one named radiogroup, every option a radio sharing one name, one checked", () => {
    const markup = html(
      createElement(ChooseOne<string>, {
        label: "Ability",
        value: "dex",
        choices: [
          { value: "str", label: "Str" },
          { value: "dex", label: "Dex" },
          { value: "con", label: "Con" },
        ],
        onChange() {},
      }),
    );
    assert.match(markup, /^<div role="radiogroup" aria-label="Ability"/);
    const inputs = radios(markup);
    assert.equal(inputs.length, 3);
    const names = new Set(inputs.map((i) => /name="([^"]+)"/.exec(i)?.[1]));
    assert.equal(names.size, 1, "the radios share one name, so the group is one Tab stop");
    assert.ok([...names][0], "the name is set");
    assert.equal(inputs.filter((i) => / checked=""/.test(i)).length, 1);
    assert.match(inputs[1]!, / checked=""/);
    assert.equal([...markup.matchAll(/class="rvtt-choice"/g)].length, 3, "each option carries the focus ring rule");
  });

  test("two ChooseOne groups get different names", () => {
    const one = { label: "A", value: "x", choices: [{ value: "x", label: "X" }], onChange() {} };
    const markup = html(createElement("div", null, createElement(ChooseOne<string>, one), createElement(ChooseOne<string>, { ...one, label: "B" })));
    const names = new Set(radios(markup).map((i) => /name="([^"]+)"/.exec(i)?.[1]));
    assert.equal(names.size, 2);
  });

  test("ChooseOne: lines placed elsewhere describe the group, and without one nothing does", () => {
    const choices = [{ value: "c", label: "Controlled" }, { value: "i", label: "Independent" }];
    const group = (describedBy?: string) => /role="radiogroup"[^>]*>/.exec(html(createElement(ChooseOne<string>, { label: "Ride", value: "c", choices, describedBy, onChange() {} })))![0];
    assert.match(group("ride-help"), /aria-describedby="ride-help"/);
    assert.doesNotMatch(group(), /aria-describedby/);
  });

  test("Swatches: named by color, never by hex, one checked, in a named radiogroup", () => {
    const markup = html(
      createElement(Swatches, {
        label: "Your color",
        value: "#30A46C",
        options: [...MEMBER_COLORS.slice(0, 3), { color: "#123456", name: "Current color" }, { color: "#e93d82", name: "Pink, used by Pat", badge: "P" }],
        onChange() {},
      }),
    );
    assert.match(markup, /^<div role="radiogroup" aria-label="Your color"/);
    const inputs = radios(markup);
    assert.deepEqual(
      inputs.map((i) => /aria-label="([^"]+)"/.exec(i)?.[1]),
      ["Yellow", "Green", "Blue", "Current color", "Pink, used by Pat"],
    );
    assert.equal(new Set(inputs.map((i) => /name="([^"]+)"/.exec(i)?.[1])).size, 1);
    assert.equal(inputs.filter((i) => / checked=""/.test(i)).length, 1);
    assert.match(inputs[1]!, / checked=""/, "the value matches whatever its case");
    assert.match(markup, />P<\/span>/);
    assert.doesNotMatch(markup, /opacity:0\.\d/);
  });
});

describe("disabled controls swap colors and never fade", () => {
  const cases = {
    TurnOn: createElement(TurnOn, { on: true, help: "Hides the map", disabled: true, onChange() {}, children: "Fog" }),
    ChooseOne: createElement(ChooseOne<string>, { label: "Light", value: "a", disabled: true, choices: [{ value: "a", label: "A" }, { value: "b", label: "B" }], onChange() {} }),
    Swatches: createElement(Swatches, { label: "Color", value: "#30a46c", disabled: true, options: [...MEMBER_COLORS], onChange() {} }),
    Checkbox: createElement(Checkbox, { label: "Secret", checked: false, disabled: true, onChange() {} }),
    Pill: createElement(Pill, { picked: true, disabled: true, onClick() {}, children: "Monsters" }),
    Field: createElement(Field, { label: "Name", disabled: true, defaultValue: "Pat" }),
    Input: createElement(Input, { "aria-label": "HP", type: "number", disabled: true }),
    Select: createElement(Select, { "aria-label": "Size", disabled: true }),
    Row: createElement(Row, { title: "Cave", detail: "30 x 20", disabled: true, onClick() {} }),
  };
  for (const [name, element] of Object.entries(cases)) {
    test(name, () => {
      const markup = html(element);
      // The radios lie unseen over their options at opacity 0, which is not a fade.
      assert.doesNotMatch(markup.replace(/opacity:0;/g, ""), /opacity/, `${name} fades by opacity`);
      assert.match(markup, new RegExp(tokenPattern(theme.color.textDisabled)), `${name} uses the disabled color`);
    });
  }
});

describe("Checkbox", () => {
  test("a tick held by aria-disabled keeps its place in the focus order, with the disabled look and its reason as the description", () => {
    const markup = html(createElement(Checkbox, { label: "A creature steps onto it", help: "A trap on squares goes off at least one way.", checked: true, "aria-disabled": true, onChange() {} }));
    const input = /<input[^>]*>/.exec(markup)?.[0] ?? "";
    assert.match(input, /aria-disabled="true"/);
    assert.doesNotMatch(input, /\sdisabled=""/, "a native disabled drops it from the focus order");
    assert.match(input, /aria-describedby="[^"]+"/);
    assert.match(markup, new RegExp(tokenPattern(theme.color.textDisabled)), "it looks unavailable");
  });

  test("a plain checkbox has no aria-disabled", () => {
    const input = /<input[^>]*>/.exec(html(createElement(Checkbox, { label: "Secret", checked: false, onChange() {} })))?.[0] ?? "";
    assert.doesNotMatch(input, /aria-disabled/);
  });

  /*
   * With help under its label, the box marks the label's first line: it
   * stands centered in a slot, where a 2 px margin set it 3.5 px under the
   * line's middle (docs/design/design-v1-polish.md R1). The box is taller
   * than the line, so the slot is a band as tall as the box, and the label
   * stands down by half what the band adds to its line. Centered on the
   * line alone, the box rose 1.2 px over the row's padding, which 200%
   * drew 2.4 px over (docs/design/design-v1-interface-sizes.md).
   */
  test("with help, the box stands centered in a band as tall as itself or its label's first line, and the label's first line shares the band's middle", () => {
    const markup = html(createElement(Checkbox, { label: "A creature steps onto it", help: "A trap on squares goes off at least one way.", checked: true, onChange() {} }));
    const slot = /<span style="([^"]*)"><input[^>]*><\/span>/.exec(markup)?.[1];
    assert.ok(slot, "the box has no slot of its own");
    assert.match(slot, /(^|;)height:max\(22px, 1lh\)(;|$)/);
    assert.match(slot, /align-items:center/);
    assert.match(slot, /flex:none/);
    assert.match(/<input[^>]*>/.exec(markup)?.[0] ?? "", /margin:0[;"]/);
    assert.match(/<input[^>]*>/.exec(markup)?.[0] ?? "", /width:22px;height:22px/);
    // The band's `lh` is the label's own line: its 14 px text at body leading, which the slot takes too.
    const type = `font-size:${theme.font.body14}px;line-height:${theme.leading.body}`;
    assert.ok(slot.includes(type), `the slot's type is not the label's: ${slot}`);
    assert.match(markup, new RegExp(`${type};padding-top:calc\\(\\(max\\(22px, 1lh\\) - 1lh\\) / 2\\)">A creature steps onto it<`));
  });

  test("with no help, the box sits on the row's middle in a slot of its own height", () => {
    const markup = html(createElement(Checkbox, { label: "Secret", checked: false, onChange() {} }));
    assert.match(markup, /^<label[^>]*align-items:center[^>]*><span style="[^"]*"><input/);
    const slot = /<span style="([^"]*)"><input[^>]*><\/span>/.exec(markup)?.[1] ?? "";
    assert.doesNotMatch(slot, /(^|;)height:/, "the slot sets a height with no help to fit");
  });

  /*
   * Another device can leave a focused tick the last one, which gives it
   * help (TrapPane.tsx). The input keeps its place in the tree either way,
   * so React keeps the element and its focus. The page's own rerender of
   * the focused tick is e2e/traps.e2e.ts pl1-c's.
   */
  test("the input stands at the same place in the tree with help and without, so help that comes or goes keeps the element", () => {
    const shape = (markup: string) => markup.replace(/ [a-z-]+="[^"]*"/g, "").replace(/>[^<]+</g, "><");
    const path = (markup: string) => /^<label><span><input\/?>/.test(shape(markup));
    const without = html(createElement(Checkbox, { label: "A creature steps onto it", checked: true, onChange() {} }));
    const withHelp = html(createElement(Checkbox, { label: "A creature steps onto it", help: "A trap on squares goes off at least one way.", checked: true, onChange() {} }));
    assert.ok(path(without), shape(without));
    assert.ok(path(withHelp), shape(withHelp));
  });
});

describe("a switch's track", () => {
  test("the knob reads on the accent for every member color and any color at all", () => {
    const random = mulberry32(20261014);
    const colors = [...MEMBER_COLORS, ...Array.from({ length: 4000 }, () => `#${Math.floor(random() * 0x1000000).toString(16).padStart(6, "0")}`)];
    for (const color of colors) {
      const { accent, onAccent } = accentFor(color);
      assert.ok(contrast(onAccent, accent) >= 4.5, `${color}: knob ${onAccent} on track ${accent} reads ${contrast(onAccent, accent).toFixed(2)}`);
    }
  });

  for (const scheme of SCHEMES) {
    test(`the off track's outline reads at 3:1 on every surface it sits on, ${scheme}`, () => {
      const p = PALETTES[scheme];
      for (const surface of [p.bg, p.surface, p.surfaceRaised]) assert.ok(contrast(p.controlBorder, surface) >= 3, `${p.controlBorder} on ${surface}`);
    });
  }
});

// The tones are tokens, CSS variables, so each check reads the color the token shows in each scheme.
for (const scheme of SCHEMES) {
  describe(`tones, ${scheme}`, () => {
    const value = (token: string) => tokenValue(token, scheme);
    const { bg, surface, surfaceRaised } = PALETTES[scheme];
    for (const [tone, colors] of Object.entries(TAG_TONES)) {
      test(`a ${tone} tag's text reads at 4.5:1 on the page, a panel and a raised card, since it has no fill of its own`, () => {
        for (const ground of [bg, surface, surfaceRaised]) {
          const ratio = contrast(value(colors.text), ground);
          assert.ok(ratio >= 4.5, `${tone}: ${value(colors.text)} on ${ground} reads ${ratio.toFixed(2)}`);
        }
      });
    }

    test("the tags of a chosen row, Players here on a scene and a known form's mark, read at 4.5:1 on any member's tint", () => {
      for (const tone of ["turn", "muted"] as const) {
        for (const color of MEMBER_COLORS) {
          const ground = tinted(surface, accentFor(color, scheme).tint);
          const ratio = contrast(value(TAG_TONES[tone].text), ground);
          assert.ok(ratio >= 4.5, `${tone} on ${color}'s tint, ${ground}, reads ${ratio.toFixed(2)}`);
        }
      }
    });

    test("a tag is words in its tone, with no outline and no fill", () => {
      for (const tone of Object.keys(TAG_TONES) as TagTone[]) {
        const markup = html(createElement(Tag, { tone, icon: "locked", children: "Locked" }));
        assert.match(markup, new RegExp(`^<span style="[^"]*;color:${TAG_TONES[tone].text.replace(/[()]/g, "\\$&")};`));
        assert.doesNotMatch(markup, /border|background|padding|box-shadow/);
        assert.match(markup, /<svg/);
      }
    });

    for (const [tone, colors] of Object.entries(NOTICE_TONES)) {
      test(`a ${tone} notice's text reads at 4.5:1 on its fill`, () => {
        const ratio = contrast(value(colors.text), value(colors.fill));
        assert.ok(ratio >= 4.5, `${tone}: ${value(colors.text)} on ${value(colors.fill)} reads ${ratio.toFixed(2)}`);
      });
    }

    for (const [tone, colors] of Object.entries(NOTICE_TONES)) {
      test(`a ${tone} notice's More reads at 4.5:1 under a mouse and a press, on a fill that shows on the notice's`, () => {
        const [text, fill] = [value(colors.text), value(colors.fill)];
        const under = mix(fill, text, INK_UNDER_MORE / 100);
        assert.ok(contrast(text, under) >= 4.5, `${text} on ${under} reads ${contrast(text, under).toFixed(2)}`);
        assert.ok(contrast(under, fill) >= 1.2, `${under} on ${fill} shows at ${contrast(under, fill).toFixed(2)}`);
      });
    }

    test("the highlight notice's focus ring reads on cream, where the accent would not", () => {
      const fill = value(NOTICE_TONES.highlight.fill);
      assert.ok(contrast(value(NOTICE_TONES.highlight.focus!), fill) >= 3);
      assert.ok(contrast(theme.color.crest, fill) < 3);
    });
  });
}

describe("radio cards (docs/design/design-v1-design-pass.md 4.2)", () => {
  const OPTIONS = [
    { value: "phone", label: "Phone size", help: "Loads faster and needs less memory." },
    { value: "full", label: "Full size", help: "Sharper on a large screen." },
  ];
  const cards = (extra: Record<string, unknown> = {}) => html(createElement(RadioCards<string>, { legend: "Map images", value: "full", options: OPTIONS, onChange() {}, ...extra }));
  /** The text of the element with an id, in some markup. */
  const textOf = (markup: string, id: string | undefined) => (id ? new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(markup)?.[1] : undefined);

  test("one radio per option sharing one name, each named by its label alone and described by its help", () => {
    const markup = cards();
    const inputs = radios(markup);
    assert.equal(inputs.length, 2);
    assert.equal(new Set(inputs.map((i) => /name="([^"]+)"/.exec(i)?.[1])).size, 1);
    inputs.forEach((input, i) => {
      assert.equal(textOf(markup, /aria-labelledby="([^"]+)"/.exec(input)?.[1]), OPTIONS[i]!.label);
      assert.equal(textOf(markup, /aria-describedby="([^"]+)"/.exec(input)?.[1]), OPTIONS[i]!.help);
    });
    assert.match(inputs[1]!, / checked=""/);
  });

  test("a fieldset under its legend, described by its help and then the chosen card's help", () => {
    const markup = cards({ help: "For this device only." });
    assert.match(markup, /^<fieldset aria-describedby="([^"]+)"/);
    assert.match(markup, /<legend[^>]*>Map images<\/legend>/);
    const ids = /^<fieldset aria-describedby="([^"]+)"/.exec(markup)![1]!.split(" ");
    assert.deepEqual(ids.map((id) => textOf(markup, id)), ["For this device only.", "Sharper on a large screen."]);
    assert.doesNotMatch(markup, /role="status"/, "no status line unless asked");
  });

  test("a disabled group keeps its shape with dim words, never a fade, and every radio is off", () => {
    const markup = cards({ disabled: true });
    assert.match(markup, /^<fieldset[^>]* disabled=""/);
    assert.ok(radios(markup).every((i) => / disabled=""/.test(i)));
    assert.match(markup, new RegExp(`<legend[^>]*color:${escape(theme.color.textDisabled)}`));
    assert.doesNotMatch(markup, new RegExp(escape(theme.color.accentTint)), "the chosen card wears no accent while off");
    assert.doesNotMatch(markup, /opacity/);
  });

  test("Players see: a radio group under its name, its Like card fourth, described by the chosen help", () => {
    const like = { name: "Crypt", summary: "Explore, Dark, Per player" };
    const markup = html(createElement(PlayersSeeChoice, { value: "like", like, onChange() {} }));
    const group = /<div role="radiogroup" aria-labelledby="([^"]+)" aria-describedby="([^"]+)"/.exec(markup);
    assert.ok(group, "a named, described radio group");
    assert.equal(textOf(markup, group[1]), "Players see");
    assert.equal(textOf(markup, group[2]), like.summary);
    const inputs = radios(markup);
    assert.equal(inputs.length, 4);
    assert.equal(textOf(markup, /aria-labelledby="([^"]+)"/.exec(inputs[3]!)?.[1]), "Like Crypt");
    assert.match(inputs[3]!, / checked=""/);
    assert.doesNotMatch(markup, /<fieldset/);
  });

  test("Players see's status line is mounted while empty, and says the work in hand with the small wait, no div inside", () => {
    const quiet = html(createElement(PlayersSeeChoice, { value: "explore", onChange() {} }));
    assert.match(quiet, /<div role="status" style="display:grid;min-width:0">/, "mounted, taking no room");
    const working = html(createElement(PlayersSeeChoice, { value: "explore", busy: true, working: "Working out who sees what…", onChange() {} }));
    assert.match(working, /<div role="radiogroup"[^>]* aria-busy="true"/);
    const status = /<div role="status"[^>]*>(.*)<\/div>/.exec(working)?.[1] ?? "";
    assert.match(status, /^<span style="[^"]*display:inline-flex[^"]*"><svg[^>]*width="16"/, "the small wait, saying nothing of its own inside the status");
    assert.ok(status.includes("Working out who sees what…"));
    assert.doesNotMatch(status, /<div|role=/);
  });

  test("both forms, with a help and without, stand the help space(1) under the name and the cards space(2) under what stands above them, with no fieldset gap (docs/design/design-v1-spacing-pass.md S1)", () => {
    /** The style attribute of the first element that `open` finds. */
    const styleOf = (markup: string, open: RegExp) => new RegExp(`${open.source}[^>]*?style="([^"]*)"`).exec(markup)?.[1] ?? null;
    for (const radiogroup of [false, true]) {
      for (const help of [undefined, "For this device only."]) {
        const at = `${radiogroup ? "the radio group" : "the fieldset"} ${help ? "with" : "without"} a help`;
        const markup = cards({ radiogroup, help });
        // A fieldset's gap never reaches its rendered legend, which is no grid item, and left the cards on it.
        if (!radiogroup) assert.doesNotMatch(styleOf(markup, /^<fieldset/) ?? "", /(^|;)(row-)?gap:/, `${at}: the fieldset sets no gap`);
        const name = markup.indexOf(radiogroup ? ">Map images</span>" : ">Map images</legend>");
        const line = help ? markup.indexOf(`>${help}</p>`) : -1;
        const group = markup.search(/<div[^>]*data-card-group=""/);
        assert.ok(name >= 0 && group > name && (!help || (line > name && line < group)), `${at}: the name, then the help, then the cards`);
        if (help) assert.match(styleOf(markup, /<p/) ?? "", new RegExp(`(^|;)margin-top:${theme.space(1)}px`), `${at}: the help stands space(1) under the name`);
        assert.match(styleOf(markup, /<div[^>]*data-card-group=""/) ?? "", new RegExp(`(^|;)margin-top:${theme.space(2)}px`), `${at}: the cards stand space(2) under what stands above them`);
      }
    }
  });

  test("under a title that says it, both forms keep their name for a screen reader, draw none, and start where the title leaves off", () => {
    for (const radiogroup of [false, true]) {
      const markup = cards({ radiogroup, titled: true });
      assert.match(markup, radiogroup ? /<span id="[^"]+" style="position:absolute;[^"]*clip:[^"]*">Map images<\/span>/ : /<legend style="position:absolute;[^"]*clip:[^"]*">Map images<\/legend>/);
      if (radiogroup) assert.equal(textOf(markup, /role="radiogroup" aria-labelledby="([^"]+)"/.exec(markup)?.[1]), "Map images");
      assert.match(markup, /<div[^>]*data-card-group=""[^>]*margin-top:0/, "no room for a name that is not drawn");
      const helped = cards({ radiogroup, titled: true, help: "For this device only." });
      assert.match(helped, /<p[^>]*margin-top:0/);
      assert.match(helped, new RegExp(`<div[^>]*data-card-group=""[^>]*margin-top:${theme.space(2)}px`), "the help keeps its distance to the cards");
    }
  });

  test("the name over the cards has the look of a field's label, under the size of a section's title", () => {
    for (const radiogroup of [false, true]) {
      const [, style] = (radiogroup ? /<span id="[^"]+" style="([^"]*)">Map images</ : /<legend style="([^"]*)">Map images</).exec(cards({ radiogroup })) ?? [];
      assert.ok(style?.includes(`font-size:${theme.font.body14}px`) && theme.font.body14 < theme.font.input, style);
    }
  });

  test("with nothing chosen the group is described by the none line, in the warning tone", () => {
    const markup = html(createElement(PlayersSeeChoice, { value: null, none: "Custom: this scene's own settings.", onChange() {} }));
    const id = /<div role="radiogroup"[^>]* aria-describedby="([^"]+)"/.exec(markup)?.[1];
    assert.equal(textOf(markup, id), "Custom: this scene&#x27;s own settings.");
    assert.match(markup, new RegExp(`id="${id}" style="[^"]*color:${escape(theme.color.warning)}`));
    assert.equal(radios(markup).filter((i) => / checked=""/.test(i)).length, 0);
  });
});

describe("SettingRow", () => {
  test("the control is named by the setting and described by its help", () => {
    const markup = html(
      createElement(SettingRow, {
        name: "Interface size",
        help: "For this device only.",
        wide: true,
        children: (ids) => createElement(ChooseOne<string>, { labelledBy: ids.nameId, value: "100", choices: [{ value: "100", label: "100%" }], onChange() {} }),
      }),
    );
    const labelledBy = /role="radiogroup" aria-labelledby="([^"]+)"/.exec(markup)?.[1];
    assert.ok(labelledBy);
    assert.match(markup, new RegExp(`id="${labelledBy}"[^>]*>Interface size<`));
  });
});

describe("panel sections", () => {
  test("a labelled section is no landmark unless asked, and its label is a heading either way", async () => {
    const { Section } = await import("./Panel.tsx");
    const plain = html(createElement(Section, { label: "Undo", children: "x" }));
    assert.doesNotMatch(plain, /aria-labelledby/);
    assert.match(plain, /<h3[^>]*>Undo<\/h3>/);
    const region = html(createElement(Section, { label: "Delete this room", region: true, children: "x" }));
    const id = /<section aria-labelledby="([^"]+)"/.exec(region)?.[1];
    assert.ok(id);
    assert.match(region, new RegExp(`<h3 id="${id}"[^>]*>Delete this room</h3>`));
  });
});

describe("rows carry their callers' states and marks", () => {
  test("a row that discloses what is under it says whether it is open", () => {
    const open = html(createElement(Row, { title: "Thorn", expanded: true, onClick() {} }));
    assert.match(open, /<button[^>]* aria-expanded="true"/);
    assert.doesNotMatch(html(createElement(Row, { title: "Thorn", onClick() {} })), /aria-expanded/);
  });
});

/** A string as a literal in a RegExp: the tints carry parentheses and dots. */
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
