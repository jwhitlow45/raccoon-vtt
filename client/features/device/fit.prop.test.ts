import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { fitScale, UI_SCALES, type UiScale } from "./fit.ts";

/*
 * The fit's rule over any window and choice (docs/design/design-v1-interface-sizes.md):
 * one of the six, never above the choice, as chosen up to 130%, never
 * under 130% past it, keeping both floors whenever it shows more than 130%,
 * the largest that does, and never smaller on a larger window or choice.
 */

/** Both floors, in whole numbers as the rule states them: a size of p% keeps them where width x 130 >= 320 x p and height x 130 >= 390 x p. */
function keepsFloors(scale: UiScale, screen: { width: number; height: number }): boolean {
  const p = Math.round(scale * 100);
  return screen.width * 130 >= 320 * p && screen.height * 130 >= 390 * p;
}

const scale = fc.constantFrom(...UI_SCALES);
// Whole px as a window reports them, and fractions as a browser's zoom can leave them, around every threshold.
const side = fc.oneof(fc.integer({ min: 0, max: 2600 }), fc.double({ min: 0, max: 2600, noNaN: true }), fc.constantFrom(369, 370, 449, 450, 492, 493, 599, 600));
const screen = fc.record({ width: side, height: side });

describe("the fit's properties", () => {
  test("one of the six, never above the choice, as chosen up to 130%, and at least 130% past it", () => {
    holds(
      fc.property(scale, screen, (chosen, s) => {
        const shown = fitScale(chosen, s);
        assert.ok(UI_SCALES.includes(shown));
        assert.ok(shown <= chosen);
        if (chosen <= 1.3) assert.equal(shown, chosen);
        else assert.ok(shown >= 1.3);
      }),
      2000,
    );
  });

  test("past 130% it keeps both floors, and is the largest size at or under the choice that does", () => {
    holds(
      fc.property(scale, screen, (chosen, s) => {
        const shown = fitScale(chosen, s);
        if (shown > 1.3) assert.ok(keepsFloors(shown, s));
        if (chosen <= 1.3) return;
        const larger = UI_SCALES.filter((u) => u > shown && u <= chosen);
        for (const u of larger) assert.ok(!keepsFloors(u, s), `${u} keeps the floors on ${s.width} x ${s.height} but ${shown} shows`);
      }),
      2000,
    );
  });

  test("it never shrinks as the window grows wider or taller, or as the choice grows", () => {
    holds(
      fc.property(scale, scale, screen, side, side, (a, b, s, dw, dh) => {
        const [low, high] = a <= b ? [a, b] : [b, a];
        assert.ok(fitScale(low, s) <= fitScale(high, s));
        const grown = { width: s.width + dw, height: s.height + dh };
        assert.ok(fitScale(a, s) <= fitScale(a, grown));
      }),
      2000,
    );
  });
});
