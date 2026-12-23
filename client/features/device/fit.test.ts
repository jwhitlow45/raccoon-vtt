import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { entryFitNote, FIT_FLOOR, fitNote, fitScale, fitSummary, tabRowOffered, UI_SCALES, uiScaleLabel, type UiScale } from "./fit.ts";

/** The size shown for `chosen` on a window `width` x `height` CSS px. */
const at = (chosen: UiScale, width: number, height: number): UiScale => fitScale(chosen, { width, height });

describe("the size a room shows (docs/design/design-v1-interface-sizes.md)", () => {
  test("the floors are the full sweep's narrowest and shortest layouts, a 320 px phone and a 390 px sideways phone at 130%", () => {
    assert.equal(Math.round(FIT_FLOOR.width * 10) / 10, 246.2);
    assert.equal(Math.round(FIT_FLOOR.height * 10) / 10, 300);
  });

  test("by device: 150% and 200% chosen on each window of the table", () => {
    const rows: readonly { window: [number, number]; at150: UiScale; at200: UiScale; why: string }[] = [
      { window: [320, 568], at150: 1.3, at200: 1.3, why: "246 px wide at 130%" },
      { window: [360, 740], at150: 1.3, at200: 1.3, why: "277 px wide at 130%, 240 at 150%" },
      { window: [375, 667], at150: 1.5, at200: 1.5, why: "250 x 445 at 150%, the phone layout" },
      { window: [390, 844], at150: 1.5, at200: 1.5, why: "260 x 563 at 150%" },
      { window: [844, 390], at150: 1.3, at200: 1.3, why: "sideways, 260 px tall at 150%" },
      { window: [932, 430], at150: 1.3, at200: 1.3, why: "sideways, 287 px tall at 150%" },
      { window: [820, 1180], at150: 1.5, at200: 2, why: "an upright tablet, 410 x 590 at 200%" },
      { window: [1180, 820], at150: 1.5, at200: 2, why: "a tablet sideways, 590 x 410 at 200%" },
      { window: [1280, 720], at150: 1.5, at200: 2, why: "a laptop window, 640 x 360 at 200%" },
      { window: [1440, 900], at150: 1.5, at200: 2, why: "a laptop, 720 x 450 at 200%" },
      { window: [1920, 1080], at150: 1.5, at200: 2, why: "a monitor, 960 x 540 at 200%" },
    ];
    for (const row of rows) {
      const [w, h] = row.window;
      assert.equal(at(1.5, w, h), row.at150, `${w} x ${h} at 150%: ${row.why}`);
      assert.equal(at(2, w, h), row.at200, `${w} x ${h} at 200%: ${row.why}`);
    }
  });

  test("85% to 130% show as chosen on any window, the smallest included", () => {
    for (const chosen of [0.85, 1, 1.15, 1.3] as const) {
      for (const [w, h] of [
        [300, 600],
        [480, 320],
        [100, 100],
        [1920, 1080],
      ] as const) {
        assert.equal(at(chosen, w, h), chosen, `${uiScaleLabel(chosen)} on ${w} x ${h}`);
      }
    }
  });

  test("the eight thresholds hold exactly, each side on its own", () => {
    // 150%: 320 x 150 / 130 = 369.2 px wide, and 390 x 150 / 130 = 450 px tall.
    assert.equal(at(1.5, 369, 800), 1.3);
    assert.equal(at(1.5, 370, 800), 1.5);
    assert.equal(at(1.5, 1000, 449), 1.3);
    assert.equal(at(1.5, 1000, 450), 1.5);
    // 200%: 492.3 px wide and 600 px tall. Under either, 150% where it fits.
    assert.equal(at(2, 492, 1000), 1.5);
    assert.equal(at(2, 493, 1000), 2);
    assert.equal(at(2, 1000, 599), 1.5);
    assert.equal(at(2, 1000, 600), 2);
  });

  test("a size past 130% never shows under 130%, even where 130% breaks a floor", () => {
    assert.equal(at(2, 300, 600), 1.3, "246 px is the narrowest; 130% here lays out 231 px wide");
    assert.equal(at(1.5, 480, 320), 1.3, "300 px is the shortest; 130% here lays out 246 px tall");
    assert.equal(at(1.3, 300, 600), 1.3, "a 130% choice there, as today");
    assert.equal(at(2, 0, 0), 1.3, "a window with no size");
  });

  test("a phone turned, and a laptop window made shorter, step between sizes", () => {
    assert.equal(at(2, 390, 844), 1.5);
    assert.equal(at(2, 844, 390), 1.3);
    assert.equal(at(2, 390, 844), 1.5, "turned back");
    assert.equal(at(2, 1440, 900), 2);
    assert.equal(at(2, 1440, 599), 1.5);
    assert.equal(at(2, 1440, 449), 1.3);
    assert.equal(at(2, 1440, 590), 1.5);
    assert.equal(at(2, 1440, 440), 1.3);
  });

  test("browser zoom on a 1440 x 900 laptop with 200% chosen reads as a smaller window", () => {
    assert.equal(at(2, 960, 600), 2, "browser zoom 150%: 300% in all");
    assert.equal(at(2, 823, 514), 1.5, "browser zoom 175%: 262.5% in all");
    assert.equal(at(2, 720, 450), 1.5, "browser zoom 200%: 480 x 300, both floors exactly");
    assert.equal(at(2, 576, 360), 1.3, "browser zoom 250%");
  });

  test("a layout that keeps each floor may still be narrow and short at once", () => {
    // 400 x 460 at 150% lays out 267 x 307, a pair the sweep does not run.
    assert.equal(at(1.5, 400, 460), 1.5);
  });

  test("only the six sizes ever show", () => {
    for (const chosen of UI_SCALES) for (const [w, h] of [[375, 667], [1180, 820], [844, 390], [1, 1]] as const) assert.ok(UI_SCALES.includes(at(chosen, w, h)));
  });
});

describe("the fit's words", () => {
  test("This device's line names both sizes while the room shows another, and is gone otherwise", () => {
    assert.equal(fitNote(2, 1.5), "This screen is too small for 200%, so the room shows at 150%.");
    assert.equal(fitNote(2, 1.3), "This screen is too small for 200%, so the room shows at 130%.");
    assert.equal(fitNote(1.5, 1.3), "This screen is too small for 150%, so the room shows at 130%.");
    assert.equal(fitNote(2, 2), null);
    assert.equal(fitNote(1.15, 1.15), null);
  });

  test("a page outside a room says the same of itself", () => {
    assert.equal(entryFitNote(2, 1.5), "This screen is too small for 200%, so it shows 150%.");
    assert.equal(entryFitNote(1.5, 1.3), "This screen is too small for 150%, so it shows 130%.");
    for (const scale of UI_SCALES) assert.equal(entryFitNote(scale, scale), null, uiScaleLabel(scale));
  });

  test("folded and in the search, the size reads as chosen, with what shows when the fit shows another", () => {
    assert.equal(fitSummary(2, 1.5), "200%, shown at 150%");
    assert.equal(fitSummary(1.5, 1.3), "150%, shown at 130%");
    assert.equal(fitSummary(2, 2), "200%");
    assert.equal(fitSummary(0.85, 0.85), "85%");
  });
});

describe("where This device offers Tab row", () => {
  test("from a 765 px window, whatever size is chosen: a laptop, a tablet held upright and a wide phone held sideways, never an upright phone", () => {
    for (const width of [1440, 1180, 932, 900, 844, 820, 768, 765]) assert.equal(tabRowOffered(width), true, String(width));
    for (const width of [764, 667, 430, 390, 320]) assert.equal(tabRowOffered(width), false, String(width));
  });

  test("exactly where some size the window shows as chosen lays it out 900 px wide or more", () => {
    for (let width = 320; width <= 2000; width++) {
      const reaches = UI_SCALES.some((s) => fitScale(s, { width, height: 390 }) === s && width / s >= 900);
      assert.equal(tabRowOffered(width), reaches, String(width));
    }
  });
});
