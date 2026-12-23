import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ALL_KIND_STATES, audienceLooks, besideBox, GAPS, KIND_SIZES, KIND_STATES, kindLooks, reasonLook, type KindColors, type KindLook, type KindName, type KindState, type StateLook } from "./kindLooks.ts";

/*
 * Two palettes of the test's own, a dark and a light one, each with the
 * grounds its controls stand on. An app checks its own colors with a test of
 * its own.
 */
type Palette = { grounds: Record<string, string>; colors: KindColors };
const PALETTES: Record<string, Palette> = {
  dark: {
    grounds: { page: "#16161a", card: "#1f1f25", raised: "#2a2a32" },
    colors: {
      fill: "#2a2a32",
      edge: "#76747f",
      words: "#f1efe9",
      wordsQuiet: "#a7a5ad",
      off: { words: "#7c7a84", edge: "#3a3a44" },
      accent: { fill: "#f7df00", words: "#1a1206", tint: "rgba(247, 223, 0, 0.14)" },
      danger: { words: "#f87171", edge: "#e5484d", tint: "rgba(229, 72, 77, 0.12)" },
      audiences: { private: { edge: "#96782f", words: "#ffe8a3" }, party: { edge: "#76747f", words: "#f1efe9" }, chosen: { edge: "#4a7fc4", words: "#9cc4ff" } },
    },
  },
  light: {
    grounds: { page: "#f3f1ec", card: "#fcfbf8", raised: "#e9e7e1" },
    colors: {
      fill: "#e9e7e1",
      edge: "#7a7781",
      words: "#1b1a1f",
      wordsQuiet: "#55535c",
      off: { words: "#7b7882", edge: "#d3d0c8" },
      accent: { fill: "#6d6200", words: "#ffffff", tint: "rgba(109, 98, 0, 0.14)" },
      danger: { words: "#b4232a", edge: "#d1343a", tint: "rgba(209, 52, 58, 0.1)" },
    },
  },
};

type Rgb = [number, number, number];

function parse(color: string): { rgb: Rgb; alpha: number } {
  if (color === "transparent") return { rgb: [0, 0, 0], alpha: 0 };
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(color);
  if (rgba) return { rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])], alpha: Number(rgba[4]) };
  const n = Number.parseInt(color.slice(1), 16);
  assert.match(color, /^#[0-9a-f]{6}$/, color);
  return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], alpha: 1 };
}

/** A color as it shows on a solid one. */
function over(color: string, ground: string): string {
  const top = parse(color);
  const under = parse(ground).rgb;
  return `#${top.rgb.map((v, i) => Math.round(v * top.alpha + under[i]! * (1 - top.alpha)).toString(16).padStart(2, "0")).join("")}`;
}

/** WCAG relative luminance: a color's lightness alone, as a gray picture would show it. */
function luminance(hex: string): number {
  const [r, g, b] = parse(hex).rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const NAMES = Object.keys(KIND_STATES) as KindName[];
/** The kinds a box outlines. The rest are told by their words and a sign. */
const BOXED: readonly KindName[] = ["main", "act", "remove", "open"];

/** Runs `check` for every kind on every ground of both palettes. */
function everywhere(check: (look: KindLook, at: { name: KindName; ground: string; where: string }) => void) {
  for (const [scheme, { grounds, colors }] of Object.entries(PALETTES)) {
    const looks = kindLooks(colors);
    for (const [place, ground] of Object.entries(grounds)) for (const name of NAMES) check(looks[name], { name, ground, where: `${scheme}, ${name} on the ${place}` });
  }
}

/** The states a kind draws of its own, off apart, which has its own checks. */
const ownStates = (name: KindName): KindState[] => ["rest", "hover", "pressed", "focus", ...KIND_STATES[name]];

describe("every kind", () => {
  test("has every state, each with every color set", () => {
    for (const [name, look] of Object.entries(kindLooks(PALETTES.dark!.colors))) {
      for (const state of ALL_KIND_STATES) for (const key of ["backgroundColor", "borderColor", "color", "outlineColor"] as const) assert.equal(typeof look[state][key], "string", `${name} ${state} ${key}`);
    }
  });

  test("keeps its size in every state: a state sets colors, a line inside the edge and the ring, never a length of the box", () => {
    const free = new Set(["backgroundColor", "borderColor", "color", "outlineColor", "boxShadow", "outlineWidth", "outlineStyle", "outlineOffset"]);
    for (const [name, look] of Object.entries(kindLooks(PALETTES.dark!.colors))) {
      for (const state of ALL_KIND_STATES) {
        for (const key of Object.keys(look[state])) assert.ok(free.has(key), `${name} ${state} sets ${key}`);
        assert.match(look[state].boxShadow ?? "inset", /^inset/, `${name} ${state}: the second pixel lies inside`);
      }
      assert.ok(look.box.minHeight >= 44 && look.box.minWidth >= 44, `${name} can be tapped`);
    }
  });

  test("reads: its words at 4.5:1 in every state it has, on its own fill over any ground", () => {
    everywhere((look, at) => {
      for (const state of ownStates(at.name)) {
        const s = look[state];
        const ratio = contrast(s.color, over(s.backgroundColor, at.ground));
        assert.ok(ratio >= 4.5, `${at.where}, ${state}: ${ratio.toFixed(2)}`);
      }
    });
  });

  test("shows its edge at 3:1 where a box is its sign, or its fill does", () => {
    everywhere((look, at) => {
      if (!BOXED.includes(at.name)) return;
      for (const state of ownStates(at.name)) {
        const s = look[state];
        const ratio = Math.max(contrast(over(s.borderColor, at.ground), at.ground), contrast(over(s.backgroundColor, at.ground), at.ground));
        assert.ok(ratio >= 3, `${at.where}, ${state}: ${ratio.toFixed(2)}`);
      }
    });
  });

  test("shows its ring at 3:1 on the ground around it, and on its own edge where that is the accent", () => {
    everywhere((look, at) => {
      const s = look.focus;
      assert.deepEqual([s.outlineWidth, s.outlineStyle], [2, "solid"], at.where);
      assert.ok(contrast(s.outlineColor, at.ground) >= 3, `${at.where}: ${contrast(s.outlineColor, at.ground).toFixed(2)}`);
      const accent = colorsOf(at.where).accent.fill;
      for (const state of ALL_KIND_STATES) if (look[state].borderColor === accent) assert.notEqual(look[state].outlineColor, accent, `${at.where}, ${state}: the ring would lie on the accent`);
    });
  });

  test("off reads apart from rest without color, and its words still read at 3:1", () => {
    everywhere((look, at) => {
      const { rest, off } = look;
      const words = contrast(off.color, over(off.backgroundColor, at.ground));
      assert.ok(words >= 3, `${at.where}: ${words.toFixed(2)}`);
      const gray = (s: StateLook) => ({ fill: over(s.backgroundColor, at.ground), edge: over(s.borderColor, at.ground), words: s.color });
      const [a, b] = [gray(rest), gray(off)];
      // Lightness alone, as a gray picture or an eye that sees no hue has it.
      const apart = Math.max(contrast(a.fill, b.fill), contrast(a.edge, b.edge), contrast(a.words, b.words));
      assert.ok(apart >= 1.6, `${at.where}: ${apart.toFixed(2)}`);
      assert.notEqual(off.backgroundColor, colorsOf(at.where).accent.fill, `${at.where}: off has no color`);
      assert.equal(off.boxShadow, undefined, `${at.where}: off has no second pixel`);
      assert.ok(contrast(reasonLook(colorsOf(at.where)).color, at.ground) >= 4.5, `${at.where}: the words that say why`);
    });
  });

  test("never moves its words when chosen: one weight for all", () => {
    for (const [name, look] of Object.entries(kindLooks(PALETTES.dark!.colors))) assert.equal(look.box.fontWeight, 600, name);
  });
});

function colorsOf(where: string): KindColors {
  return PALETTES[where.split(",")[0]!]!.colors;
}

describe("what each kind must not look like", () => {
  const { colors } = PALETTES.dark!;
  const looks = kindLooks(colors);

  test("the solid accent is Main's alone", () => {
    for (const name of NAMES) for (const state of ALL_KIND_STATES) if (name !== "main") assert.notEqual(looks[name][state].backgroundColor, colors.accent.fill, `${name} ${state}`);
  });

  test("an open menu is not on: it never wears the accent, and its edge says it is open", () => {
    const worn = Object.entries(looks.open.chosen).filter(([key]) => key !== "outlineColor").map(([, value]) => value);
    assert.ok(!worn.includes(colors.accent.fill) && !worn.includes(colors.accent.tint));
    assert.ok(contrast(looks.open.chosen.borderColor, looks.open.rest.borderColor) >= 3);
  });
});

describe("who can see a thing", () => {
  const { colors, grounds } = PALETTES.dark!;
  const looks = audienceLooks({ ...colors, audiences: colors.audiences! });

  test("is an Open in the audience's own color, with the same box and the same open edge", () => {
    const open = kindLooks(colors).open;
    for (const [name, look] of Object.entries(looks)) {
      assert.deepEqual(look.box, open.box, name);
      assert.equal(look.chosen.borderColor, open.chosen.borderColor, name);
      for (const ground of Object.values(grounds)) {
        assert.ok(contrast(look.rest.borderColor, ground) >= 3, `${name}'s edge on ${ground}: ${contrast(look.rest.borderColor, ground).toFixed(2)}`);
        assert.ok(contrast(look.rest.color, look.rest.backgroundColor) >= 4.5, name);
      }
    }
  });
});

describe("sizes", () => {
  test("come in as an argument, each part on its own, and reach every kind", () => {
    const roomy = kindLooks(PALETTES.dark!.colors, { side: 16, letters: 16 });
    for (const name of NAMES) {
      assert.equal(roomy[name].box.fontSize, 16, name);
      assert.equal(roomy[name].box.minHeight, KIND_SIZES.height, name);
    }
    assert.equal(roomy.act.box.paddingInline, 16);
  });

  test("the room beside a box comes from the hang", () => {
    assert.equal(besideBox(), KIND_SIZES.hang + KIND_SIZES.between);
    assert.equal(besideBox({ hang: 12, between: 8 }), 20);
  });

  test("the gap steps", () => {
    assert.deepEqual(GAPS, { label: 4, group: 8, groups: 16, sections: 24, dense: 4 });
  });
});
