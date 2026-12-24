import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { askFitsExpand, headerStacks, SHEET_HEADER, SHEET_HEADER_STACKED, SHEET_MAX_WIDTH, SHEET_MIN_HEIGHT, sheetCap, sheetMaxHeight, sheetMode, sheetNoticesCap, sheetNoticesRoom, sheetRest, sheetRestHeight, sheetRoom, sheetWidth, sideSheetWidth, type SheetSpace } from "./sheetCap.ts";

/** A 390 x 844 phone at 100%: the 52 px top bar and the 60 px toolbar, no safe areas. */
const PHONE = { height: 844, safeTop: 0, safeBottom: 0, insetTop: 52, insetBottom: 60 };

describe("the lasting notices' room in an upright sheet (D-261222-885)", () => {
  test("they leave a resting sheet's body 120 px, and one line always shows", () => {
    // 320 x 568 in a fight: at 100% two one-line notices fit, and at 130% (437 px tall) one and half of a second.
    for (const height of [568, 568 / 1.3, 667, 667 / 1.3, 667 / 1.5, 844, 844 / 1.3, 844 / 1.5]) {
      const rest = sheetRest({ height, safeTop: 0, safeBottom: 0, insetTop: 100, insetBottom: 60 });
      assert.ok(rest - 2 - 60 - sheetNoticesCap(rest) >= 120 - 0.01, `the body at ${height} px`);
      assert.ok(sheetNoticesCap(rest) >= 54);
    }
    assert.equal(sheetNoticesCap(SHEET_MIN_HEIGHT), 54, "the smallest sheet still shows a notice whole, with its OK");
  });

  test("one whose buttons have a row of their own shows it on every phone with no fight, and leaves the body 88 px at least", () => {
    const rest = (height: number, insetTop = 52) => sheetRest({ height, safeTop: 0, safeBottom: 0, insetTop, insetBottom: 60 });
    // Its two rows, their gap, its padding and edges.
    const notice = 44 + 8 + 44 + 8 + 2;
    for (const height of [568, 568 / 1.3, 667, 667 / 1.3, 667 / 1.5, 844, 844 / 1.3, 844 / 1.5]) {
      const cap = sheetNoticesCap(rest(height), true);
      assert.ok(cap >= notice, `${cap} px at ${height} px`);
      assert.ok(rest(height) - 2 - 60 - cap >= 88 - 0.01, `the body at ${height} px`);
    }
    assert.ok(sheetNoticesCap(rest(568 / 1.3)) < notice, "which 120 px of body did not leave it at 320 x 568 and 130%");
    assert.equal(sheetNoticesCap(rest(844), true), sheetNoticesCap(rest(844)), "where the body keeps 120 px beside it, nothing changes");
    assert.equal(sheetNoticesCap(SHEET_MIN_HEIGHT, true), 54);
  });

  test("one opened with More takes all but 60 px of the body (LP95-NOTICE-4)", () => {
    // 320 x 568 at 130%, where "Thistle is dying." opened is 121 px high with its OK and the box had 80.
    const rest = sheetRest({ height: 568 / 1.3, safeTop: 0, safeBottom: 0, insetTop: 52, insetBottom: 60 });
    const beside = sheetNoticesCap(rest);
    const room = rest - 2 - 60;
    const fit = sheetNoticesRoom({ room, beside, keyboard: false });
    assert.ok(beside < 121, `${beside}`);
    assert.equal(fit.cap, beside);
    assert.equal(fit.opened, room - 60);
    assert.ok(fit.opened! >= 121, `${fit.opened}`);
    assert.equal(fit.waits, false);
  });

  test("a full sheet has a cap only over the keyboard, and one that is not measured yet has its own", () => {
    assert.deepEqual(sheetNoticesRoom({ room: 186, beside: null, keyboard: false }), { cap: null, opened: 126, waits: false });
    assert.deepEqual(sheetNoticesRoom({ room: 186, beside: null, keyboard: true }), { cap: 126, opened: 126, waits: false });
    assert.deepEqual(sheetNoticesRoom({ room: null, beside: 80, keyboard: true }), { cap: 80, opened: 80, waits: false });
  });

  test("over the keyboard they show only where one line leaves a field its 60 px, and without one always (LP95-NOTICE-2)", () => {
    // 568 x 320 at 130% over a 150 px keyboard: 71 px under the header, where the field went under the notice.
    assert.equal(sheetNoticesRoom({ room: 71, beside: null, keyboard: true }).waits, true);
    assert.equal(sheetNoticesRoom({ room: 113, beside: 54, keyboard: true }).waits, true);
    assert.deepEqual(sheetNoticesRoom({ room: 114, beside: 54, keyboard: true }), { cap: 54, opened: 54, waits: false });
    assert.deepEqual(sheetNoticesRoom({ room: 71, beside: 80, keyboard: false }), { cap: 54, opened: 54, waits: false }, "one line at least");
    for (let room = 114; room < 600; room += 7) for (const beside of [null, 54, 80, 200]) {
      const fit = sheetNoticesRoom({ room, beside, keyboard: true });
      assert.ok(room - fit.cap! >= 60 && room - fit.opened! >= 60, `the body of ${room} px`);
    }
  });
});

describe("the sheet's height cap", () => {
  test("without a reserve it takes 60% of the screen when that fits under the bars", () => {
    assert.equal(sheetCap(PHONE), 844 * 0.6);
  });

  test("on a short screen it keeps 24 px of map between the bars and its top", () => {
    const space = { ...PHONE, height: 300 };
    assert.equal(sheetRoom(space), 300 - 52 - 60 - 24);
    assert.equal(sheetCap(space), SHEET_MIN_HEIGHT + 44);
  });

  test("a reserve wider than the 24 px gap keeps room for what docks there", () => {
    // 320 x 480 at 130% in a fight: 369 px tall, the bars and the turn band 100, the toolbar 60, the dock 48 and its 8 px gap (3.2.1).
    const space = { height: 480 / 1.3, safeTop: 0, safeBottom: 0, insetTop: 100, insetBottom: 60 };
    assert.equal(Math.round(sheetCap({ ...space, reserveTop: 56 })), 153);
    assert.equal(Math.round(sheetCap(space)), 185);
    assert.equal(sheetRoom({ ...space, reserveTop: 10 }), sheetRoom(space), "a reserve under the gap changes nothing");
  });

  test("it never goes below 120 px, even when the dock does not fit", () => {
    // The forced case of 3.2.1: 44 and 34 px safe areas leave 131 px between the bars and the toolbar.
    const space = { height: 480 / 1.3, safeTop: 44, safeBottom: 34, insetTop: 100, insetBottom: 60 };
    assert.ok(sheetRoom({ ...space, reserveTop: 56 }) < SHEET_MIN_HEIGHT, "the dock does not fit, so its buttons go to the header");
    assert.equal(sheetCap({ ...space, reserveTop: 56 }), SHEET_MIN_HEIGHT);
    assert.equal(sheetCap(space), SHEET_MIN_HEIGHT);
  });

  test("the CSS says the same: a 120 px floor, 60% of the screen, and the larger of the gap and the reserve", () => {
    const css = sheetMaxHeight({ top: 52, bottom: 60 });
    assert.match(css, /^max\(120px, min\(calc\(60dvh \/ var\(--rvtt-ui, 1\)\), calc\(100% - var\(--rvtt-safe-top, env\(safe-area-inset-top, 0px\)\) - env\(safe-area-inset-bottom, 0px\) - 136px\)\)\)$/);
    assert.match(sheetMaxHeight({ top: 52, bottom: 60 }, 56), / - 168px\)\)\)$/);
    assert.match(sheetMaxHeight({ top: 52, bottom: 60 }, 8), / - 136px\)\)\)$/);
  });
});

/** A bottom sheet's CSS worked out in px for one space at 100%, as the browser does. */
function cssPx(css: string, space: SheetSpace): number {
  const js = css
    .replaceAll("var(--rvtt-safe-top, env(safe-area-inset-top, 0px))", String(space.safeTop))
    .replaceAll("env(safe-area-inset-bottom, 0px)", String(space.safeBottom))
    .replaceAll("var(--rvtt-ui, 1)", "1")
    .replace(/([\d.]+)dvh/g, (_, share: string) => String((Number(share) * space.height) / 100))
    .replaceAll("100%", String(space.height))
    .replaceAll("px", "")
    .replaceAll("calc", "")
    .replace(/\b(min|max)\(/g, "Math.$1(");
  return new Function(`return ${js}`)() as number;
}

describe("the one height every panel rests at (docs/design/design-v1-sheet-swipe.md 3.1)", () => {
  const at = (width: number, height: number, scale: number, more: Partial<SheetSpace> = {}) => Math.round(sheetRest({ ...PHONE, height: height / scale, ...more }));

  test("half the screen, or 300 px where that is taller, under the cap", () => {
    assert.equal(at(390, 844, 1), 422);
    assert.equal(at(390, 844, 1.3), 325);
    assert.equal(at(390, 844, 1.5), 300, "half is 281");
    assert.equal(at(375, 667, 1), 334);
    assert.equal(at(375, 667, 1.3), 300, "half is 257");
    assert.equal(at(375, 667, 1.5), 267, "the cap, under 300");
    assert.equal(at(320, 568, 1), 300, "half is 284");
    assert.equal(at(320, 568, 1.3), 262, "the cap, under 300");
    assert.equal(at(820, 1180, 1), 590, "an upright tablet");
  });

  test("a dock row, the turn band and the keyboard bring it down with the cap, never under 120 px", () => {
    assert.equal(at(320, 568, 1, { insetTop: 100, reserveTop: 56 }), 300, "still room for both");
    assert.equal(at(320, 568, 1.3, { insetTop: 100, reserveTop: 56 }), 221);
    assert.equal(at(390, 844, 1, { keyboard: { top: 0, inset: 300 } }), 422, "on the keyboard, as tall as at rest");
    assert.equal(at(375, 667, 1, { keyboard: { top: 0, inset: 300 } }), 667 - 52 - 24 - 300);
    assert.equal(at(320, 568, 1.3, { insetTop: 100, reserveTop: 56, keyboard: { top: 0, inset: 200 } }), SHEET_MIN_HEIGHT);
  });

  test("over every phone and tablet, interface size, bar, dock and keyboard: never over the cap, never under 120 px, never under half where the cap allows it, and the CSS comes to the same", () => {
    let spaces = 0;
    for (const screen of [480, 568, 667, 740, 844, 932, 1024, 1180, 1366])
      for (const scale of [0.85, 1, 1.15, 1.3, 1.5, 2])
        for (const [safeTop, safeBottom] of [[0, 0], [59, 34]] as const)
          for (const insetTop of [52, 100])
            for (const reserveTop of [undefined, 56])
              for (const keyboard of [null, { top: 0, inset: 216 / scale }, { top: 90 / scale, inset: 210 / scale }]) {
                const space = { height: screen / scale, safeTop, safeBottom, insetTop, insetBottom: 60, reserveTop, keyboard };
                const rest = sheetRest(space);
                const say = JSON.stringify(space);
                assert.ok(rest <= sheetCap(space), `over the cap: ${say}`);
                assert.ok(rest >= SHEET_MIN_HEIGHT, `under 120 px: ${say}`);
                assert.ok(rest >= Math.min(space.height / 2, sheetCap(space)) - 0.01, `under half with room for it: ${say}`);
                assert.ok(Math.abs(cssPx(sheetRestHeight({ top: insetTop, bottom: 60 }, reserveTop, keyboard), space) - rest) < 0.01, `the CSS differs: ${say}`);
                spaces++;
              }
    assert.equal(spaces, 9 * 6 * 2 * 2 * 2 * 3);
  });
});

describe("the sheet's width cap (docs/design/design-v1-look-pass.md 2.8)", () => {
  test("a medium dialog's width", () => {
    assert.equal(SHEET_MAX_WIDTH, 560);
  });

  test("an upright tablet's sheet stops at 560 px: 820 and 744 across, 820 at 130%, 600, and one past the cap", () => {
    for (const width of [820, 744, 820 / 1.3, 600, 561]) assert.equal(sheetWidth("bottom", width), 560, `${width} px`);
  });

  test("a phone's sheet spans its width as before, 560 px and under", () => {
    for (const width of [560, 430, 390, 360, 320, 320 / 1.3]) assert.equal(sheetWidth("bottom", width), width, `${width} px`);
  });

  test("no cap on a phone held sideways: the sheet on the right keeps its own width, and the very short mode the whole screen", () => {
    assert.equal(sheetWidth("side", 844), 340);
    assert.equal(sheetWidth("side", 932), 340);
    assert.equal(Math.round(sheetWidth("side", 513)), 308);
    for (const width of [844, 932, 480 / 1.3]) assert.equal(sheetWidth("full", width), width, `${width} px`);
  });
});

describe("a sideways sheet's header", () => {
  /** The header's width: the sheet less the safe area it holds on each side and its two 1 px borders. */
  const inside = (sheet: number, safeLeft: number, safeRight: number) => sheet - safeLeft - safeRight - 2;

  test("Back, Hide and Close keep one row from 200 px of header, 192 with actions", () => {
    assert.equal(headerStacks({ width: 200, buttons: 3, actions: false }), false);
    assert.equal(headerStacks({ width: 199, buttons: 3, actions: false }), true);
    assert.equal(headerStacks({ width: 192, buttons: 3, actions: true }), false);
    assert.equal(headerStacks({ width: 191, buttons: 3, actions: true }), true);
  });

  test("every sideways sheet in the doc's sizes keeps one row", () => {
    // 844 x 390 with 47 px insets, at 100% and 130%: the 340 px sheet holds the right inset.
    assert.equal(inside(sideSheetWidth(844), 0, 47), 291);
    assert.equal(headerStacks({ width: inside(sideSheetWidth(844), 0, 47), buttons: 3, actions: false }), false);
    assert.equal(headerStacks({ width: inside(sideSheetWidth(649), 0, 47), buttons: 3, actions: false }), false);
    // 667 x 375 at 130% (513 x 288): the 60% cap, 308 px.
    assert.equal(Math.round(sideSheetWidth(513)), 308);
    assert.equal(headerStacks({ width: inside(sideSheetWidth(513), 0, 0), buttons: 3, actions: false }), false);
    // 480 x 320 at 100%: 288 px, 239 inside.
    assert.equal(Math.round(inside(sideSheetWidth(480), 0, 47)), 239);
    assert.equal(headerStacks({ width: inside(sideSheetWidth(480), 0, 47), buttons: 3, actions: false }), false);
  });

  test("the very short mode at 480 x 320 at 130% has 275 px, with no borders, where five buttons stack and three do not", () => {
    const width = Math.round(480 / 1.3 - 47 - 47);
    assert.equal(width, 275);
    assert.equal(headerStacks({ width, buttons: 3, actions: false }), false);
    assert.equal(headerStacks({ width, buttons: 5, actions: true }), true, "Back, Hide, Close and the dock's two buttons");
    assert.equal(headerStacks({ width, buttons: 4, actions: true }), false, "one dock button still fits");
  });
});

describe("an upright sheet's header with Expand sheet (docs/design/design-v1-sheet-swipe.md 4.7)", () => {
  /** The header's width on a phone `screen` px across at an interface size: the sheet less its 1 px borders. */
  const width = (screen: number, scale: number) => screen / scale - 2;

  test("Back, Expand sheet and Close keep one row on every phone at every size it shows", () => {
    for (const [screen, scale] of [[320, 1], [320, 1.3], [375, 1.5], [390, 1.5]] as const) assert.equal(headerStacks({ width: width(screen, scale), buttons: 3, actions: false }), false, `${screen} at ${scale}`);
  });

  test("with the dock's two buttons in it too, it stacks at 320 px at 130% and at 390 px at 150%, and not at 390 px at 100%", () => {
    assert.equal(headerStacks({ width: width(320, 1.3), buttons: 5, actions: true }), true);
    assert.equal(headerStacks({ width: width(390, 1.5), buttons: 5, actions: true }), true);
    assert.equal(headerStacks({ width: width(390, 1), buttons: 5, actions: true }), false);
  });

  test("beside Back asking its question it stays where all three fit, and steps aside where Close would leave the sheet", () => {
    for (const [screen, scale] of [[320, 1], [375, 1], [390, 1], [390, 1.3]] as const) assert.equal(askFitsExpand(width(screen, scale)), true, `${screen} at ${scale}`);
    for (const [screen, scale] of [[320, 1.3], [375, 1.5], [390, 1.5]] as const) assert.equal(askFitsExpand(width(screen, scale)), false, `${screen} at ${scale}`);
  });
});

describe("a sideways sheet's mode", () => {
  const mode = (height: number, topBars: number, safeBottom = 21, header = SHEET_HEADER) => sheetMode({ height, safeTop: 0, safeBottom, topBars, header });

  test("the doc's sizes, band or not: the very short mode exactly where the body would be under 88 px", () => {
    // Bodies inside the sheet's borders. 844 x 390: 199, 151 with the band.
    assert.equal(mode(390, 52), "side");
    assert.equal(mode(390, 100), "side");
    // 844 x 390 at 130% (300 tall): 109, or 61 with the band.
    assert.equal(mode(300, 52), "side");
    assert.equal(mode(300, 100), "full");
    // 667 x 375, no insets: 205 and 157. At 130% (288): 118, and 70 with the band.
    assert.equal(mode(375, 52, 0), "side");
    assert.equal(mode(375, 100, 0), "side");
    assert.equal(mode(288, 52, 0), "side");
    assert.equal(mode(288, 100, 0), "full");
    // 932 x 430 at 130% (331): 139, and 91 with the band, still a sheet.
    assert.equal(mode(331, 52), "side");
    assert.equal(mode(331, 100), "side");
    // 480 x 320: 129, and 81 with the band. At 130% (246), 55 with no band: always the very short mode.
    assert.equal(mode(320, 52), "side");
    assert.equal(mode(320, 100), "full");
    assert.equal(mode(246, 52), "full");
    assert.equal(mode(246, 100), "full");
  });

  test("88 px of body inside the sheet's borders is enough, 87 is not, and a stacked header counts its 78 px", () => {
    // 52 + 60 + 56 + the 1 px border above and below + 88 = 258.
    assert.equal(mode(258, 52, 0), "side");
    assert.equal(mode(257, 52, 0), "full");
    assert.equal(mode(258, 52, 0, SHEET_HEADER_STACKED), "full");
  });
});
