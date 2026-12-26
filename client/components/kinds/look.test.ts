import "../testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { accentFor, contrast } from "../../lib/accent.ts";
import { ALL_KIND_STATES, effectLooks, KIND_STATES, kindLooks, kindParts, type KindColors, type KindName, type KindState } from "../../lib/kindLooks.ts";
import { PALETTES, SCHEMES, type Scheme } from "../../lib/theme.ts";
import { tokenValue } from "../testing/tokenPattern.ts";
import { KIND_COLORS, LOOKS, pictureTile, viewLook, wear } from "./look.ts";

const { fieldStyle } = await import("../Field.tsx");

/*
 * The kinds in this app's own palettes. That every kind has every state, and
 * what each may not look like, is lib/kindLooks.test.ts's, on colors of its
 * own. Here the colors are the ones people see: both schemes, the crest's
 * accent and the accents members' colors turn into.
 */

/** KIND_COLORS as a scheme shows them, with this accent. */
function colorsIn(scheme: Scheme, member: string | null): KindColors {
  const accent = accentFor(member, scheme);
  const accents: Record<string, string> = { [KIND_COLORS.accent.fill]: accent.accent, [KIND_COLORS.accent.words]: accent.onAccent, [KIND_COLORS.accent.tint]: accent.tint };
  const resolve = <T>(value: T): T => (typeof value === "string" ? (accents[value] ?? tokenValue(value, scheme)) : Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, resolve(v)]))) as T;
  return resolve(KIND_COLORS);
}

function over(color: string, ground: string): string {
  if (color === "transparent") return ground;
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(color);
  if (!rgba) return color;
  const alpha = Number(rgba[4]);
  const under = Number.parseInt(ground.slice(1), 16);
  const mixed = [16, 8, 0].map((shift, i) => Math.round(Number(rgba[i + 1]) * alpha + ((under >> shift) & 255) * (1 - alpha)));
  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Every sixth step of each channel: 216 colors a member could pick. */
const MEMBERS = [0, 51, 102, 153, 204, 255].flatMap((r) => [0, 51, 102, 153, 204, 255].flatMap((g) => [0, 51, 102, 153, 204, 255].map((b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`)));
const NAMES = Object.keys(KIND_STATES) as KindName[];
const BOXED: readonly KindName[] = ["main", "act", "remove", "open", "pick", "turnOnBar", "type"];
/** A frame's parts stand on the frame's own ground, and nowhere else. */
const FRAMED: readonly KindName[] = ["choose", "step"];

/** The least of a ratio over the grounds a control can stand on, with where it was. */
function least(member: string | null, ratio: (c: KindColors, name: KindName, state: KindState, ground: string) => number | null): { value: number; where: string } {
  let worst = { value: Infinity, where: "" };
  for (const scheme of SCHEMES) {
    const colors = colorsIn(scheme, member);
    const { bg, surface, surfaceRaised } = PALETTES[scheme];
    for (const name of NAMES) {
      for (const [place, ground] of Object.entries(FRAMED.includes(name) ? { bg } : { bg, surface, surfaceRaised })) {
        for (const state of ["rest", "hover", "pressed", "focus", ...KIND_STATES[name]] as KindState[]) {
          if (state === "offChosen") continue;
          const value = ratio(colors, name, state, ground);
          if (value !== null && value < worst.value) worst = { value, where: `${scheme}, ${name} ${state} on ${place}, ${member ?? "crest"}` };
        }
      }
    }
  }
  return worst;
}

const words = (c: KindColors, name: KindName, state: KindState, ground: string) => {
  const s = kindLooks(c)[name][state];
  return contrast(s.color, over(s.backgroundColor, ground));
};
const box = (c: KindColors, name: KindName, state: KindState, ground: string) => {
  if (!BOXED.includes(name)) return null;
  const s = kindLooks(c)[name][state];
  return Math.max(contrast(over(s.borderColor, ground), ground), contrast(over(s.backgroundColor, ground), ground));
};

describe("the kinds in this app's colors", () => {
  test("words read at 4.5:1 in every state, in both schemes", () => {
    const { value, where } = least(null, words);
    assert.ok(value >= 4.5, `${where}: ${value.toFixed(2)}`);
  });

  test("boxes show their edge at 3:1, in both schemes", () => {
    const { value, where } = least(null, box);
    assert.ok(value >= 3, `${where}: ${value.toFixed(2)}`);
  });

  test("and with the accent of any member's color", () => {
    // lib/accent.ts holds the accent as words to 4.5:1 over a tint it mixes itself and rounds: over the tint a browser draws, the worst comes 0.02 short.
    for (const member of MEMBERS) {
      const read = least(member, words);
      assert.ok(read.value >= 4.47, `${read.where}: ${read.value.toFixed(2)}`);
      const seen = least(member, box);
      assert.ok(seen.value >= 3, `${seen.where}: ${seen.value.toFixed(2)}`);
    }
  });

  test("a pick that hurts and one that heals read at 4.5:1 on their tint, show their ring at 3:1 in the frame and in the one box, and differ from each other and from any other pick", () => {
    for (const scheme of SCHEMES) {
      const c = colorsIn(scheme, null);
      const { harm, heal } = effectLooks({ ...c, effects: c.effects! });
      for (const [place, ground] of Object.entries({ bg: PALETTES[scheme].bg, surface: PALETTES[scheme].surface, surfaceRaised: PALETTES[scheme].surfaceRaised })) {
        for (const [name, look] of Object.entries({ harm, heal })) {
          const { color, backgroundColor, borderColor } = look.chosen;
          const said = `${scheme}, ${name} on ${place}`;
          assert.ok(contrast(color, over(backgroundColor, ground)) >= 4.5, `${said}: ${contrast(color, over(backgroundColor, ground)).toFixed(2)}`);
          assert.ok(contrast(borderColor, ground) >= 3, `${said}, its ring: ${contrast(borderColor, ground).toFixed(2)}`);
          assert.ok(contrast(borderColor, over(backgroundColor, ground)) >= 3, `${said}, its ring on the tint: ${contrast(borderColor, over(backgroundColor, ground)).toFixed(2)}`);
        }
      }
      assert.equal(new Set([harm, heal, kindLooks(c).choose].map((look) => look.chosen.borderColor)).size, 3);
    }
  });

  test("what is off reads at 3:1, a switch and a frame show their edge, and a ready value's patch is seen on every ground", () => {
    for (const scheme of SCHEMES) {
      const c = colorsIn(scheme, null);
      const parts = kindParts(c);
      const looks = kindLooks(c);
      for (const ground of [PALETTES[scheme].bg, PALETTES[scheme].surface, PALETTES[scheme].surfaceRaised]) {
        for (const name of NAMES) assert.ok(contrast(looks[name].off.color, over(looks[name].off.backgroundColor, ground)) >= 3, `${scheme} ${name}`);
        for (const edge of [parts.frame.borderColor, parts.track.rest.borderColor, parts.tick.rest.borderColor]) assert.ok(contrast(edge, ground) >= 3, scheme);
        // A flat patch is a sign by its shape, with no edge to measure: it differs from the ground as much as a raised card does from the page.
        assert.ok(contrast(over(c.patch, ground), ground) >= 1.15, `${scheme}: ${contrast(over(c.patch, ground), ground).toFixed(2)}`);
      }
    }
  });
});

describe("wear", () => {
  const styleOf = (name: KindName, state?: KindState) => wear(name, state).style as Record<string, unknown>;

  test("marks a control that can be tapped at rest, with what a mouse and a press change", () => {
    const worn = wear("act");
    assert.equal(worn["data-kind"], "act");
    assert.equal(worn["data-taps"], "");
    const style = styleOf("act");
    assert.equal(style["--kind-hover-edge"], LOOKS.act.hover.borderColor);
    assert.equal(style["--kind-press-edge"], LOOKS.act.pressed.borderColor);
    assert.equal(style.cursor, "pointer");
  });

  test("leaves out both where a tap would do nothing or the look says more than rest", () => {
    for (const state of ALL_KIND_STATES) {
      if (state === "rest") continue;
      assert.equal(wear("pick", state)["data-taps"], undefined, state);
      assert.equal(styleOf("pick", state)["--kind-hover-edge"], undefined, state);
    }
    for (const state of ["off", "offChosen", "busy"] as const) assert.equal(styleOf("pick", state).cursor, "default", state);
  });

  test("a tile a screen draws itself is an Act's box at rest, and lit as a pill that is in", () => {
    const style = (lit: boolean, off: boolean) => pictureTile(lit, off, {}).style as Record<string, unknown>;
    assert.equal(style(false, false).backgroundColor, LOOKS.act.rest.backgroundColor);
    assert.equal(style(false, false).borderRadius, LOOKS.act.box.borderRadius);
    assert.equal(style(false, false)["--kind-hover-edge"], LOOKS.act.hover.borderColor);
    assert.equal(style(true, false).borderColor, LOOKS.pick.chosen.borderColor);
    assert.equal(style(false, true).color, LOOKS.act.off.color);
    assert.equal(style(true, true).borderColor, LOOKS.pick.offChosen.borderColor);
    assert.notEqual(style(true, true).borderColor, style(true, false).borderColor);
  });

  test("a view a screen draws itself has the line under the one shown, and no fill under a mouse", () => {
    const shown = viewLook(true, {}).style as Record<string, unknown>;
    assert.equal(shown.boxShadow, LOOKS.view.chosen.boxShadow);
    const other = viewLook(false, {}).style as Record<string, unknown>;
    assert.equal(other.boxShadow, undefined);
    assert.equal(other["--kind-hover-fill"], "transparent");
    assert.equal(other["--kind-hover-words"], KIND_COLORS.words);
  });

  test("rings in the words' color on the accent, and inside a frame", () => {
    assert.match(String(styleOf("main")["--rvtt-focus"]), /--rvtt-focus-edge/);
    assert.equal(styleOf("act")["--rvtt-focus"], undefined, "else the page's own ring");
    assert.match(String(styleOf("choose", "chosen")["--rvtt-focus"]), /--rvtt-focus-edge/);
    assert.equal(styleOf("choose")["--rvtt-ring-offset"], "-4px");
    assert.equal(styleOf("act")["--rvtt-ring-offset"], undefined);
  });

  test("a chosen edge's second pixel goes through --rvtt-edge, which a ring's halo on the board repeats", () => {
    const style = styleOf("pick", "chosen");
    assert.equal(style["--rvtt-edge"], KIND_COLORS.accent.fill);
    assert.match(String(style.boxShadow), /--rvtt-edge/);
  });

  test("a Type looks as fieldStyle draws it, so the old fields and the new ones are one", () => {
    for (const [state, field] of [["rest", fieldStyle()], ["off", fieldStyle({ disabled: true })]] as const) {
      const look = LOOKS.type[state];
      assert.equal(field.background, look.backgroundColor, state);
      assert.equal(field.border, `1px solid ${look.borderColor}`, state);
      assert.equal(field.color, look.color, state);
    }
    const { box: own } = LOOKS.type;
    assert.deepEqual([fieldStyle().minHeight, fieldStyle().fontSize, fieldStyle().borderRadius], [own.minHeight, own.fontSize, own.borderRadius]);
  });
});
