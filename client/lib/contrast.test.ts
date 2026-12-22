import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { accentFor, contrast } from "./accent.ts";
import { PALETTES, SCHEMES, boardTheme } from "./theme.ts";

/*
 * The ratios behind the focus ring and the chosen edge (design note
 * fresh-eyes announce, appendix A), measured over both palettes with the
 * crest accent. Each is held to the floor the design chose, so a palette
 * change that loses a ring or an edge fails here before a keyboard user
 * finds it.
 */

for (const scheme of SCHEMES) {
  const p = PALETTES[scheme];
  const a = accentFor(null, scheme);
  describe(`${scheme}: rings and edges`, () => {
    test("the text-color ring reads on the page's grounds, far over the 3:1 a ring needs", () => {
      for (const ground of [p.bg, p.surface, p.surfaceRaised]) assert.ok(contrast(p.text, ground) >= 10, `${ground}: ${contrast(p.text, ground).toFixed(2)}`);
    });

    test("the accent ring lies on the accent, the fault the text ring replaces", () => {
      assert.equal(contrast(a.accent, a.accent), 1);
    });

    test("the accent still reads on the grounds, so every other control keeps it", () => {
      for (const ground of [p.bg, p.surface, p.surfaceRaised]) assert.ok(contrast(a.accent, ground) >= 3, `${ground}`);
    });

    test("a chosen option's accent edge stands apart from a raised option's border", () => {
      // Appendix A: 8.30 in dark, 4.38 in light.
      assert.ok(contrast(a.accent, p.border) >= (scheme === "dark" ? 8 : 4.3), `${contrast(a.accent, p.border).toFixed(2)}`);
    });
  });
}

describe("on the board", () => {
  test("the board's ring color reads on the halo and the board's ground in both schemes", () => {
    assert.ok(contrast(boardTheme.color.text, "#0d0d12") >= 15);
    assert.ok(contrast(boardTheme.color.text, boardTheme.color.bg) >= 15);
  });
});
