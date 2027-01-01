import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { rng } from "#shared/testutil.ts";
import { UI_SCALES } from "../device/fit.ts";
import { barButtonWidth, barGap, handoutFit, handoutTitleLines, titleLines } from "./handoutFit.ts";
import { BAR_BUTTONS } from "./logic.ts";
import { BAR, tvLooksAt } from "./tvLooks.ts";
import { TV_SIGN } from "./tvType.ts";

/** Half its size a letter, which is about what Inter takes. */
const half = (text: string, px: number) => [...text].length * px * 0.5;
const fit = (width: number, height: number, over: Partial<Parameters<typeof handoutFit>[0]> = {}) =>
  handoutFit({ page: { width, height }, picked: 1, title: "Sketch of the Rusty Flagon", under: ["Handout shown by the DM"], pages: 1, measure: half, ...over });
const LONG = "The last will and testament of Baron Osric Vandermeer, signed in his own hand";
const PAGES = { under: ["Handout shown by the DM", "Page 2 of 5"], pages: 5 };

describe("how many lines of title a handout has room for", () => {
  test("as many as leave the picture 40% of the page, four at most, then one, then none", () => {
    // 21.6 px of the line under it and a bar of 56.
    for (const [height, lines] of [[2000, 4], [454, 4], [453, 3], [342, 2], [341, 1], [286, 1], [285, 0], [180, 0]] as const) assert.equal(handoutTitleLines(height, 77.6, 1), lines, `${height} px`);
  });

  test("a higher bar leaves it less", () => {
    for (const [height, lines] of [[372, 2], [371, 1], [316, 1], [315, 0]] as const) assert.equal(handoutTitleLines(height, 95.6, 1), lines, `${height} px`);
  });
});

describe("a title on its lines", () => {
  const lines = (title: string, most: number, letters: number) => titleLines(title, most, letters, 2, half);

  test("whole where it fits, in lines of about one length", () => {
    assert.deepEqual(lines("Map of the crypt", 2, 20), ["Map of the crypt"]);
    assert.deepEqual(lines("Map of the crypt", 2, 12), ["Map of", "the crypt"]);
  });

  test("cut with dots on its last line where it does not", () => {
    assert.deepEqual(lines("The last will of Baron Osric", 2, 13), ["The last will", "of Baron Osr…"]);
    assert.deepEqual(lines("The last will of Baron Osric", 1, 13), ["The last wil…"]);
    assert.deepEqual(lines("Map of the crypt", 0, 20), []);
  });

  test("with a word longer than the line, and with no space in it at all", () => {
    assert.deepEqual(lines("Llanfairpwllgwyngyll and back", 2, 10), ["Llanfairpw", "llgwyngyl…"]);
    assert.deepEqual(lines("古い地図と失われた都市の記録", 2, 5), ["古い地図と", "失われた…"]);
  });

  test("over any words and widths is the start of the title and no wider than its line", () => {
    const random = rng(25);
    for (let round = 0; round < 2_000; round++) {
      const title = Array.from({ length: 1 + Math.floor(random() * 9) }, () => "abcdefghijklmnop".slice(0, 1 + Math.floor(random() * 16))).join(" ");
      const [most, width] = [1 + Math.floor(random() * 2), 2 + Math.floor(random() * 30)];
      const drawn = lines(title, most, width);
      const at = `"${title}" on ${most} of ${width}: ${JSON.stringify(drawn)}`;
      assert.ok(drawn.length >= 1 && drawn.length <= most, at);
      for (const line of drawn) assert.ok(half(line, 2) <= width, at);
      // A word broken over two lines has a hyphen.
      assert.ok(title.replaceAll(" ", "").startsWith(drawn.join("").replace(/…$/, "").replaceAll(/[ -]/g, "")), at);
    }
  });
});

describe("a handout on its page", () => {
  test("a TV draws it at the size picked, and a low or a narrow screen at the largest it has room for", () => {
    assert.equal(fit(1920, 1080, { picked: 2 }).size, 2);
    assert.equal(fit(1920, 1080, { picked: 1.5 }).size, 1.5);
    assert.equal(fit(1920, 980, { picked: 1.5 }).size, 1.5);
    assert.equal(fit(1280, 720, { picked: 2 }).size, 1.3);
    assert.equal(fit(390, 844, { picked: 2 }).size, 1.5);
    assert.equal(fit(390, 844, { picked: 2, ...PAGES }).size, 1.5);
    assert.equal(fit(375, 844, { picked: 2, ...PAGES }).size, 1.3, "the three buttons stand on one line");
    assert.equal(fit(844, 390, { picked: 2, ...PAGES }).size, 1);
    assert.equal(fit(1920, 300, { picked: 0.85 }).size, 0.85, "a size under 100% is a pick of its own");
  });

  test("Previous page and Next page lose their words where the three do not fit one line", () => {
    assert.equal(fit(1920, 1080, { picked: 2, ...PAGES }).iconsAlone, false);
    assert.equal(fit(844, 390, PAGES).iconsAlone, false);
    assert.equal(fit(390, 844, PAGES).iconsAlone, true);
    assert.equal(fit(390, 844).iconsAlone, false);
  });

  test("the title gives way before the picture, and without one the rows stand closer", () => {
    const long = { title: LONG, ...PAGES };
    assert.deepEqual([fit(390, 844, long).title.length, fit(844, 180, long).title.length], [4, 0]);
    assert.equal(fit(844, 390, long).title.length, 2);
    const low = fit(844, 330, long);
    assert.ok(low.title.length === 1 && low.title[0]!.endsWith("…"));
    assert.deepEqual([fit(844, 330, long).side, fit(844, 330, long).gap], [16, 12]);
    assert.deepEqual([fit(844, 180, long).side, fit(844, 180, long).gap], [8, 8]);
  });

  test("on every page the bar stands on one line inside it, and with the words and what is around them leaves the picture its 40%, or has no title", () => {
    for (const picked of UI_SCALES) {
      for (const pages of [1, 5]) {
        for (let width = 300; width <= 1920; width += 30) {
          for (let height = 180; height <= 1100; height += 20) {
            const under = pages > 1 ? PAGES.under : ["Handout shown by the DM"];
            const at = `${width} x ${height}, ${picked}, ${pages} pages`;
            const { size, title, side, gap, iconsAlone } = fit(width, height, { picked, pages, under, title: LONG });
            const button = (is: "previous" | "next" | "close") => barButtonWidth(is, size, half);
            const steps = iconsAlone ? 112 * size : button("previous") + button("next");
            assert.ok((pages > 1 ? steps + 16 * size : 0) + button("close") <= width - 32, at);
            const words = title.length * 28 * size * 1.2 + (title.length ? 4 : 0) + Math.ceil(half(under.join(" · "), 18 * size) / (width - 32)) * 18 * size * 1.2;
            const picture = height - 2 * side - 2 * gap - words - 56 * size;
            if (title.length > 0) assert.ok(picture >= height * 0.4 - 1e-9, `${at}: ${picture}`);
            assert.ok(picture > 0, `${at}: no picture`);
          }
        }
      }
    }
  });

  test("who showed it and the page stand on a line each where one line has no room for both", () => {
    assert.deepEqual([fit(390, 844, { ...PAGES, picked: 2 }).twoUnder, fit(844, 390, PAGES).twoUnder, fit(390, 844).twoUnder], [true, false, false]);
  });

  test("each button counts as wide as its own look draws it", () => {
    for (const size of UI_SCALES) {
      for (const is of BAR_BUTTONS) {
        const { box } = tvLooksAt(size)[BAR[is].kind];
        const drawn = 2 * (box.paddingInline + box.borderWidth) + TV_SIGN * size + barGap(size) + Math.ceil(half(BAR[is].words, box.fontSize!));
        assert.ok(Math.abs(barButtonWidth(is, size, half) - drawn) < 1e-9, `${is} at ${size}: ${barButtonWidth(is, size, half)}, drawn ${drawn}`);
      }
    }
  });

  test("before it is laid out it draws whole", () => {
    assert.deepEqual(handoutFit({ page: null, picked: 1.5, title: LONG, under: [], pages: 5, measure: half }), { size: 1.5, title: [LONG], twoUnder: false, side: 16, gap: 12, iconsAlone: false });
  });
});
